"""Small geometry helpers. Points are (lon, lat) tuples."""
from bisect import bisect_right
from math import asin, cos, floor, radians, sin, sqrt

EARTH_RADIUS_MILES = 3958.8
MILES_PER_DEGREE = 69.09
METERS_PER_MILE = 1609.344


def haversine_miles(a, b):
    lon1, lat1, lon2, lat2 = map(radians, (a[0], a[1], b[0], b[1]))
    h = sin((lat2 - lat1) / 2) ** 2 + cos(lat1) * cos(lat2) * sin((lon2 - lon1) / 2) ** 2
    return 2 * EARTH_RADIUS_MILES * asin(min(1.0, sqrt(h)))


def cumulative_miles(points):
    total, result = 0.0, [0.0]
    for a, b in zip(points, points[1:]):
        total += haversine_miles(a, b)
        result.append(total)
    return result


def interpolate(xs, ys, x):
    """Linear interpolation of ys over non-decreasing xs, clamped at both ends."""
    if x <= xs[0]:
        return ys[0]
    if x >= xs[-1]:
        return ys[-1]
    i = bisect_right(xs, x)
    fraction = (x - xs[i - 1]) / (xs[i] - xs[i - 1])
    return ys[i - 1] + (ys[i] - ys[i - 1]) * fraction


def point_at(points, cumulative, mile):
    lons = [p[0] for p in points]
    lats = [p[1] for p in points]
    return interpolate(cumulative, lons, mile), interpolate(cumulative, lats, mile)


def resample(points, step_miles):
    """Points every step_miles along a line, always including both ends."""
    result = [points[0]]
    travelled, target = 0.0, step_miles
    for a, b in zip(points, points[1:]):
        length = haversine_miles(a, b)
        while length and travelled + length >= target:
            f = (target - travelled) / length
            result.append((a[0] + (b[0] - a[0]) * f, a[1] + (b[1] - a[1]) * f))
            target += step_miles
        travelled += length
    result.append(points[-1])
    return result


class PointIndex:
    """Answers "is any indexed point within `radius` miles?" using a lat/lon hash grid."""

    def __init__(self, radius_miles):
        self.radius = radius_miles
        self.lat_step = radius_miles / MILES_PER_DEGREE
        self.cells = {}

    def _cell(self, point):
        lon_step = self.lat_step / max(cos(radians(point[1])), 0.2)
        return floor(point[0] / lon_step), floor(point[1] / self.lat_step)

    def add(self, point, value=0.0):
        self.cells.setdefault(self._cell(point), []).append((point, value))

    def near(self, point):
        """Yield values of indexed points within the radius."""
        x, y = self._cell(point)
        for dx in (-2, -1, 0, 1, 2):
            for dy in (-1, 0, 1):
                for other, value in self.cells.get((x + dx, y + dy), ()):
                    if haversine_miles(point, other) <= self.radius:
                        yield value


def simplify(points, tolerance_degrees=0.0005):
    """Douglas-Peucker, iterative. Keeps responses small without visible change."""
    if len(points) < 3:
        return list(points)
    scale = cos(radians(points[len(points) // 2][1]))
    xy = [(lon * scale, lat) for lon, lat in points]
    keep = [False] * len(points)
    keep[0] = keep[-1] = True
    stack = [(0, len(points) - 1)]
    while stack:
        first, last = stack.pop()
        (x1, y1), (x2, y2) = xy[first], xy[last]
        dx, dy = x2 - x1, y2 - y1
        length_sq = dx * dx + dy * dy
        worst, worst_index = tolerance_degrees ** 2, None
        for i in range(first + 1, last):
            px, py = xy[i][0] - x1, xy[i][1] - y1
            t = max(0.0, min(1.0, (px * dx + py * dy) / length_sq)) if length_sq else 0.0
            distance = (px - t * dx) ** 2 + (py - t * dy) ** 2
            if distance > worst:
                worst, worst_index = distance, i
        if worst_index is not None:
            keep[worst_index] = True
            stack += [(first, worst_index), (worst_index, last)]
    return [p for p, kept in zip(points, keep) if kept]
