"""Parse and check request bodies. Raises ApiError naming the offending field."""
import json
from datetime import datetime, timedelta, timezone

from planner.errors import ApiError
from planner.services.geo import haversine_miles

INTERVALS = (10, 25, 50)
MAX_LOAD_LBS = 80_000
FORECAST_DAYS = 16
MAX_TRIP_CROW_MILES = 3500
MAX_HEATMAP_ROUTES = 5
MAX_ROUTE_VERTICES = 30_000


def _invalid(field, message):
    return ApiError("invalid_input", message, field=field)


def _number(value, field, low, high):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or not low <= value <= high:
        raise _invalid(field, f"{field} must be a number from {low} to {high}.")
    return float(value)


def parse_body(raw):
    try:
        body = json.loads(raw)
    except ValueError:
        body = None
    if not isinstance(body, dict):
        raise ApiError("invalid_json", "The request body must be a JSON object.")
    return body


def parse_departure(value, now):
    try:
        departure = datetime.fromisoformat(value)
    except (TypeError, ValueError):
        raise _invalid("departure", "departure must be an ISO 8601 date and time.") from None
    if departure.tzinfo is None:
        raise _invalid("departure", "departure must include a time zone offset.")
    departure = departure.astimezone(timezone.utc)
    if departure < now - timedelta(hours=1):
        raise _invalid("departure", "Departure is in the past. Choose a current or future time.")
    if departure > now + timedelta(days=FORECAST_DAYS):
        raise _invalid("departure", f"Departure is beyond the {FORECAST_DAYS}-day weather forecast.")
    return departure


def parse_load(value):
    return _number(value, "load_lbs", 0, MAX_LOAD_LBS)


def _place(value, field):
    if not isinstance(value, dict):
        raise _invalid(field, f"Choose the {field}.")
    return {
        "label": str(value.get("label") or field)[:200],
        "lat": _number(value.get("lat"), f"{field}.lat", -90, 90),
        "lon": _number(value.get("lon"), f"{field}.lon", -180, 180),
    }


def parse_plan(body, now=None):
    now = now or datetime.now(timezone.utc)
    origin = _place(body.get("origin"), "origin")
    destination = _place(body.get("destination"), "destination")
    miles = haversine_miles((origin["lon"], origin["lat"]), (destination["lon"], destination["lat"]))
    if miles < 1:
        raise _invalid("destination", "Origin and destination are the same place.")
    if miles > MAX_TRIP_CROW_MILES:
        raise _invalid("destination", f"Trips are limited to {MAX_TRIP_CROW_MILES} miles.")
    interval = body.get("interval_miles")
    if interval not in INTERVALS:
        raise _invalid("interval_miles", "interval_miles must be 10, 25 or 50.")
    return {
        "origin": origin,
        "destination": destination,
        "departure": parse_departure(body.get("departure"), now),
        "load_lbs": parse_load(body.get("load_lbs")),
        "interval_miles": int(interval),
    }


def parse_heatmap(body, now=None):
    now = now or datetime.now(timezone.utc)
    routes = body.get("routes")
    if not isinstance(routes, list) or not 1 <= len(routes) <= MAX_HEATMAP_ROUTES:
        raise _invalid("routes", f"routes must list 1 to {MAX_HEATMAP_ROUTES} route geometries.")
    parsed = []
    for route in routes:
        if not isinstance(route, list) or not 2 <= len(route) <= MAX_ROUTE_VERTICES:
            raise _invalid("routes", "Each route must be a list of [lon, lat] points.")
        points = []
        for point in route:
            if not isinstance(point, list) or len(point) != 2:
                raise _invalid("routes", "Each route point must be [lon, lat].")
            points.append((
                _number(point[0], "routes.lon", -180, 180),
                _number(point[1], "routes.lat", -90, 90),
            ))
        length = sum(haversine_miles(a, b) for a, b in zip(points, points[1:]))
        if length > MAX_TRIP_CROW_MILES * 2:
            raise _invalid("routes", "A route is too long.")
        parsed.append(points)
    return {
        "departure": parse_departure(body.get("departure"), now),
        "load_lbs": parse_load(body.get("load_lbs")),
        "routes": parsed,
    }
