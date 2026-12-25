"""Truck routes from the public Valhalla server, topped up to three distinct options."""
import hashlib
import json
import logging
import threading
import time
from dataclasses import dataclass
from bisect import bisect_left, bisect_right
from math import atan2, cos, degrees, radians

from django.core.cache import cache

from planner.errors import ApiError
from planner.services import hubs
from planner.services.geo import (METERS_PER_MILE, MILES_PER_DEGREE, PointIndex,
                                  cumulative_miles, haversine_miles, interpolate,
                                  point_at, resample)
from planner.services.http import ProviderRejected, request_json

log = logging.getLogger(__name__)

VALHALLA_URL = "https://valhalla1.openstreetmap.de/route"
ROUTE_COUNT = 3
MAX_TIME_RATIO = 1.5
# The server rejects requests over 1,500 km of straight-line distance between locations.
MAX_REQUEST_CROW_MILES = 1_450_000 / METERS_PER_MILE
MAX_LEG_CROW_MILES = 1_400_000 / METERS_PER_MILE
MAX_CHAINS = 5
JUNCTION_WINDOW_MILES = 60  # road re-routed on each side of a waypoint city
MIN_REQUEST_GAP_SECONDS = 1.1  # the public server asks for at most one request per second
DETOUR_OFFSETS = (0.18, -0.18, 0.35, -0.35, 0.08, -0.08)  # sideways shift as a share of the trip length

_throttle_lock = threading.Lock()
_last_request = 0.0


@dataclass
class Route:
    """A drivable line with distance and elapsed time known at every vertex."""

    points: list  # (lon, lat)
    miles: list
    seconds: list

    @property
    def distance_miles(self):
        return self.miles[-1]

    @property
    def duration_seconds(self):
        return self.seconds[-1]


def decode_polyline(encoded, precision=6):
    factor = 10 ** precision
    points, index, lat, lon = [], 0, 0, 0
    while index < len(encoded):
        deltas = []
        for _ in range(2):
            shift = value = 0
            while True:
                byte = ord(encoded[index]) - 63
                index += 1
                value |= (byte & 0x1F) << shift
                shift += 5
                if byte < 0x20:
                    break
            deltas.append(~(value >> 1) if value & 1 else value >> 1)
        lat += deltas[0]
        lon += deltas[1]
        points.append((lon / factor, lat / factor))
    return points


def parse_trip(trip):
    """Build a Route, spreading each maneuver's time over its vertices by distance."""
    points, miles, seconds = [], [], []
    for leg in trip["legs"]:
        shape = decode_polyline(leg["shape"])
        along = cumulative_miles(shape)
        start_time = seconds[-1] if seconds else 0.0
        times, elapsed = [0.0] * len(shape), 0.0
        for maneuver in leg["maneuvers"]:
            first, last = maneuver["begin_shape_index"], maneuver["end_shape_index"]
            length = along[last] - along[first]
            for i in range(first, last + 1):
                share = (along[i] - along[first]) / length if length else 1.0
                times[i] = elapsed + maneuver["time"] * share
            elapsed += maneuver["time"]
        # Scale straight-segment lengths to the router's own road distance.
        scale = leg["summary"]["length"] / along[-1] if along[-1] else 1.0
        start_mile = miles[-1] if miles else 0.0
        points += shape
        miles += [start_mile + m * scale for m in along]
        seconds += [start_time + t for t in times]
    return Route(points, miles, seconds)


def join(routes):
    result = Route([], [], [])
    for route in routes:
        start_mile = result.miles[-1] if result.miles else 0.0
        start_time = result.seconds[-1] if result.seconds else 0.0
        result.points += route.points
        result.miles += [start_mile + m for m in route.miles]
        result.seconds += [start_time + s for s in route.seconds]
    return result


def slice_route(route, start_mile, end_mile):
    """The part of a route between two mile marks, with distance and time rebased to zero."""
    first = bisect_right(route.miles, start_mile)
    last = bisect_left(route.miles, end_mile)
    miles = [start_mile, *route.miles[first:last], end_mile]
    start_time = interpolate(route.miles, route.seconds, start_mile)
    return Route(
        [point_at(route.points, route.miles, start_mile), *route.points[first:last],
         point_at(route.points, route.miles, end_mile)],
        [m - start_mile for m in miles],
        [interpolate(route.miles, route.seconds, m) - start_time for m in miles],
    )


def _bearing(route, mile):
    """Compass direction of travel at a mile mark."""
    a = point_at(route.points, route.miles, mile - 0.2)
    b = point_at(route.points, route.miles, mile + 0.2)
    east = (b[0] - a[0]) * cos(radians(a[1]))
    return round(degrees(atan2(east, b[1] - a[1]))) % 360


def _wait_for_turn():
    global _last_request
    with _throttle_lock:
        time.sleep(max(0.0, _last_request + MIN_REQUEST_GAP_SECONDS - time.monotonic()))
        _last_request = time.monotonic()


def fetch_routes(locations, alternates=0):
    """One Valhalla request. Returns [] if no truck route exists through the locations."""
    body = {"locations": locations, "costing": "truck", "units": "miles"}
    if alternates:
        body["alternates"] = alternates
    key = "route:" + hashlib.sha256(json.dumps(body, sort_keys=True).encode()).hexdigest()
    routes = cache.get(key)
    if routes is None:
        try:
            payload = request_json("routing", "POST", VALHALLA_URL, json=body, timeout=30,
                                   before_attempt=_wait_for_turn)
        except ProviderRejected as error:  # e.g. a waypoint no truck can reach
            log.info("No route: %s", error.message)
            return []
        trips = [payload["trip"]] + [a["trip"] for a in payload.get("alternates", [])]
        routes = [parse_trip(trip) for trip in trips]
        cache.set(key, routes, 3600)
    return routes


def _location(point, kind="break"):
    return {"lat": round(point[1], 5), "lon": round(point[0], 5), "type": kind}


def overlap_share(route, other):
    """Share of `route` that runs alongside `other`."""
    tolerance = min(2.0, max(0.15, route.distance_miles * 0.02))
    index = PointIndex(tolerance)
    for point in resample(other.points, tolerance / 2):
        index.add(point)
    samples = resample(route.points, tolerance)
    return sum(any(True for _ in index.near(p)) for p in samples) / len(samples)


def backtracks(route):
    """True when a detour drives out to its waypoint and back along the same road."""
    index = PointIndex(0.1)
    samples = resample(route.points, 0.25)
    repeated = 0
    for i, point in enumerate(samples):
        mile = i * 0.25
        repeated += any(mile - earlier > 2 for earlier in index.near(point))
        index.add(point, mile)
    return repeated * 0.25 > max(1.0, route.distance_miles * 0.02)


def select_distinct(candidates, count=ROUTE_COUNT):
    """Pick up to `count` routes in the given order: not too slow, not near-duplicates."""
    if not candidates:
        return []
    fastest = min(route.duration_seconds for route in candidates)
    chosen = []
    for route in candidates:
        if route.duration_seconds > fastest * MAX_TIME_RATIO:
            continue
        if all(overlap_share(route, other) <= 0.8 for other in chosen):
            chosen.append(route)
        if len(chosen) == count:
            break
    return chosen


def detour_waypoint(base, offset_share):
    """A point beside the middle of `base`, perpendicular to the overall direction."""
    start, end = base.points[0], base.points[-1]
    middle = point_at(base.points, base.miles, base.distance_miles / 2)
    scale = max(cos(radians(middle[1])), 0.2)
    east, north = (end[0] - start[0]) * scale, end[1] - start[1]
    length = (east * east + north * north) ** 0.5 or 1.0
    miles = offset_share * max(haversine_miles(start, end), 15)
    degrees = miles / MILES_PER_DEGREE
    return middle[0] - north / length * degrees / scale, middle[1] + east / length * degrees


def _direct_candidates(origin, destination):
    ends = [_location(origin), _location(destination)]
    candidates = fetch_routes(ends, alternates=ROUTE_COUNT - 1)
    if not candidates:
        return []
    base = candidates[0]
    for offset in DETOUR_OFFSETS:
        if len(select_distinct(candidates)) >= ROUTE_COUNT:
            break
        via = detour_waypoint(base, offset)
        crow = haversine_miles(origin, via) + haversine_miles(via, destination)
        if crow > MAX_REQUEST_CROW_MILES:
            continue
        try:
            found = fetch_routes([ends[0], _location(via, "through"), ends[1]])
        except ApiError as error:  # an optional detour must not lose the routes we have
            log.warning("Detour search stopped: %s", error.message)
            break
        candidates += [r for r in found if not backtracks(r)]
    return candidates


def _bypass_waypoint(before, after):
    """Join two legs without the trip into the waypoint city and back out.

    The router is asked for the road from a point before the city to a point after it,
    in the direction of travel. The legs are kept as they are if that is no quicker.
    """
    out = max(before.distance_miles - JUNCTION_WINDOW_MILES, before.distance_miles / 2)
    back = min(JUNCTION_WINDOW_MILES, after.distance_miles / 2)
    ends = [
        {**_location(point_at(leg.points, leg.miles, mile)), "heading": _bearing(leg, mile)}
        for leg, mile in ((before, out), (after, back))
    ]
    try:
        found = fetch_routes(ends)
    except ApiError:  # the bypass is only an improvement
        found = []
    original = (before.duration_seconds - interpolate(before.miles, before.seconds, out)
                + interpolate(after.miles, after.seconds, back))
    if not found or found[0].duration_seconds >= original:
        return join([before, after])
    return join([slice_route(before, 0, out), found[0],
                 slice_route(after, back, after.distance_miles)])


def _route_chain(chain):
    route = None
    for start, end in zip(chain, chain[1:]):
        found = fetch_routes([_location(start), _location(end)])
        if not found:
            return None
        route = _bypass_waypoint(route, found[0]) if route else found[0]
    return route


def _hub_candidates(origin, destination):
    candidates, avoid = [], set()
    for _ in range(MAX_CHAINS):  # some chains turn out too slow or too similar
        if len(select_distinct(candidates)) >= ROUTE_COUNT:
            break
        chain = hubs.next_chain(origin, destination, MAX_LEG_CROW_MILES, avoid)
        if chain is None:
            break
        avoid.update(chain[1:-1])
        try:
            route = _route_chain(chain)
        except ApiError:
            if not candidates:
                raise
            break
        if route:
            candidates.append(route)
            avoid |= hubs.hubs_along(route.points, origin, destination)
    return candidates


def find_routes(origin, destination):
    """Up to three distinct truck routes between (lon, lat) points, plus warnings."""
    if haversine_miles(origin, destination) <= MAX_LEG_CROW_MILES:
        candidates = _direct_candidates(origin, destination)
    else:
        candidates = _hub_candidates(origin, destination)
    chosen = select_distinct(sorted(candidates, key=lambda r: r.duration_seconds))
    if not chosen:
        raise ApiError("no_route", "No truck route was found between these places.")
    warnings = []
    if len(chosen) < ROUTE_COUNT:
        warnings.append(f"Only {len(chosen)} distinct truck route(s) could be found for this trip.")
    return chosen, warnings
