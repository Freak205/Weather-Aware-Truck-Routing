"""Place checkpoints along a route and work out when the truck reaches each. Pure."""
from datetime import timedelta

from planner.services.geo import interpolate, point_at


def checkpoint_miles(total_miles, interval_miles):
    """Mile 0, every interval, and the destination."""
    miles = [0.0]
    mile = interval_miles
    while mile < total_miles - 0.1:  # no sliver segment next to the destination
        miles.append(float(mile))
        mile += interval_miles
    miles.append(total_miles)
    return miles


def segment_lengths(miles):
    """Road each checkpoint stands for: midpoint to midpoint. Sums to the route length."""
    bounds = [miles[0]] + [(a + b) / 2 for a, b in zip(miles, miles[1:])] + [miles[-1]]
    return [end - start for start, end in zip(bounds, bounds[1:])]


def sample_route(route, departure, interval_miles):
    miles = checkpoint_miles(route.distance_miles, interval_miles)
    checkpoints = []
    for index, (mile, segment) in enumerate(zip(miles, segment_lengths(miles))):
        lon, lat = point_at(route.points, route.miles, mile)
        seconds = interpolate(route.miles, route.seconds, mile)
        checkpoints.append({
            "index": index,
            "lat": lat,
            "lon": lon,
            "mile": mile,
            "eta": departure + timedelta(seconds=seconds),
            "segment_miles": segment,
        })
    return checkpoints
