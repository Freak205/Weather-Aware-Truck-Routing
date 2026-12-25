"""Way stations for trips longer than the public routing server allows in one request.

The server limits the summed straight-line distance of a request, so long trips are
routed leg by leg through major interstate cities. Different city chains are also how
distinct long routes arise (e.g. I-80 versus I-40). Pure functions.
"""
from heapq import heappop, heappush

from planner.services.geo import PointIndex, haversine_miles, resample

HUB_PENALTY_MILES = 60  # prefer chains with fewer stops
ON_ROUTE_MILES = 40
ENDPOINT_ZONE_MILES = 150  # every route shares the roads this close to its ends

# (lon, lat) of interstate / Trans-Canada junction cities.
HUBS = [
    (-122.33, 47.60), (-122.68, 45.52), (-122.39, 40.59), (-121.49, 38.58), (-119.79, 36.75),
    (-117.02, 34.90), (-117.16, 32.72), (-119.81, 39.53), (-115.14, 36.17), (-117.43, 47.66),
    (-116.20, 43.62), (-111.89, 40.76), (-112.07, 33.45), (-111.65, 35.20), (-110.97, 32.22),
    (-106.65, 35.08), (-106.49, 31.76), (-108.50, 45.78), (-113.99, 46.87), (-106.31, 42.87),
    (-104.82, 41.14), (-104.99, 39.74), (-101.83, 35.22), (-102.08, 31.99), (-98.49, 29.42),
    (-96.80, 32.78), (-95.37, 29.76), (-97.52, 35.47), (-95.99, 36.15), (-97.34, 37.69),
    (-94.58, 39.10), (-96.00, 41.26), (-100.76, 41.13), (-96.73, 43.55), (-103.23, 44.08),
    (-100.78, 46.81), (-96.79, 46.88), (-93.27, 44.98), (-93.62, 41.59), (-89.40, 43.07),
    (-87.63, 41.88), (-86.16, 39.77), (-90.20, 38.63), (-93.29, 37.21), (-92.29, 34.75),
    (-90.05, 35.15), (-90.18, 32.30), (-90.07, 29.95), (-86.80, 33.52), (-84.39, 33.75),
    (-86.78, 36.16), (-85.76, 38.25), (-83.00, 39.96), (-83.05, 42.33), (-81.69, 41.50),
    (-80.00, 40.44), (-78.88, 42.89), (-76.88, 40.27), (-75.17, 39.95), (-74.17, 40.73),
    (-73.75, 42.65), (-71.06, 42.36), (-77.44, 37.54), (-80.84, 35.23), (-83.92, 35.96),
    (-81.66, 30.33), (-81.38, 28.54), (-80.19, 25.77), (-81.03, 34.00),
    (-123.12, 49.28), (-114.07, 51.05), (-113.49, 53.55), (-104.62, 50.45), (-97.14, 49.90),
    (-89.25, 48.38), (-81.00, 46.49), (-79.38, 43.65), (-75.70, 45.42), (-73.57, 45.50),
    (-71.21, 46.81), (-63.57, 44.65),
]


def _shortest_chain(origin, destination, hubs, max_leg_miles):
    """Dijkstra over origin, hubs and destination; None when no chain exists."""
    nodes = [origin, *hubs, destination]
    goal = len(nodes) - 1
    queue = [(0.0, 0, [0])]
    visited = set()
    while queue:
        cost, node, path = heappop(queue)
        if node == goal:
            return [nodes[i] for i in path]
        if node in visited:
            continue
        visited.add(node)
        for other in range(1, len(nodes)):
            if other in visited:
                continue
            leg = haversine_miles(nodes[node], nodes[other])
            if leg <= max_leg_miles:
                penalty = 0 if other == goal else HUB_PENALTY_MILES
                heappush(queue, (cost + leg + penalty, other, path + [other]))
    return None


def next_chain(origin, destination, max_leg_miles, avoid=frozenset(), hubs=HUBS):
    """The shortest chain of waypoints that uses none of the hubs in `avoid`."""
    available = [
        h for h in hubs
        if h not in avoid
        and haversine_miles(origin, h) > 30 and haversine_miles(destination, h) > 30
    ]
    return _shortest_chain(origin, destination, available, max_leg_miles)


def hubs_along(points, origin, destination, hubs=HUBS):
    """Hubs a route passes, so that the next chain can be steered to another corridor."""
    index = PointIndex(ON_ROUTE_MILES)
    for point in resample(points, ON_ROUTE_MILES / 2):
        index.add(point)
    return {
        h for h in hubs
        if haversine_miles(origin, h) > ENDPOINT_ZONE_MILES
        and haversine_miles(destination, h) > ENDPOINT_ZONE_MILES
        and any(True for _ in index.near(h))
    }
