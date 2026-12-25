"""Risk on a grid around the routes, for every hour from departure to +48 h."""
from datetime import timedelta
from math import ceil, cos, floor, radians

from planner.errors import ApiError
from planner.services import risk, weather
from planner.services.geo import MILES_PER_DEGREE, haversine_miles, resample
from planner.services.planning import HEATMAP_HOURS, iso

HALF_WIDTH_MILES = 20
MAX_POINTS = 400
MIN_SPACING_MILES = 10


def _grid_near(routes, spacing, lat_step, lon_step):
    """Grid nodes within the corridor around any route."""
    reach = max(HALF_WIDTH_MILES, spacing * 0.75)  # no gaps when spacing is wide
    nodes = set()
    for route in routes:
        for point in resample(route, spacing / 2):
            lon, lat = point
            d_lat = reach / MILES_PER_DEGREE
            d_lon = d_lat / max(cos(radians(lat)), 0.2)
            for i in range(ceil((lat - d_lat) / lat_step), floor((lat + d_lat) / lat_step) + 1):
                for j in range(ceil((lon - d_lon) / lon_step), floor((lon + d_lon) / lon_step) + 1):
                    node = (j * lon_step, i * lat_step)
                    if (i, j) not in nodes and haversine_miles(point, node) <= reach:
                        nodes.add((i, j))
    return nodes


def corridor_points(routes, max_points=MAX_POINTS):
    """((lat, lon) points, spacing): the finest grid that stays within max_points."""
    latitudes = [lat for route in routes for _, lat in route]
    scale = max(cos(radians((min(latitudes) + max(latitudes)) / 2)), 0.2)
    spacing = MIN_SPACING_MILES
    while True:
        lat_step = spacing / MILES_PER_DEGREE
        lon_step = lat_step / scale
        nodes = _grid_near(routes, spacing, lat_step, lon_step)
        if len(nodes) <= max_points:
            points = [(round(i * lat_step, 4), round(j * lon_step, 4)) for i, j in sorted(nodes)]
            return points, spacing
        spacing += 5


def build_frames(series_list, departure, load_lbs):
    """One frame per hour for as long as every point has a forecast."""
    start = weather.nearest_hour(departure)
    frames = []
    for hour in range(HEATMAP_HOURS + 1):
        moment = start + timedelta(hours=hour)
        rows = [series.get(moment) for series in series_list]
        # Precipitation is stamped at the END of its hour: use the hour starting at `moment`.
        precip = [series.get(moment + timedelta(hours=1)) for series in series_list]
        if any(row is None for row in rows + precip):
            break
        frames.append({
            "hour": hour,
            "time": iso(moment),
            "levels": [risk.assess(r[0], p[2], p[3], load_lbs)[0]
                       for r, p in zip(rows, precip)],
            "wind": [round(r[0], 1) for r in rows],
            "rain": [round(p[2], 2) for p in precip],
            "snow": [round(p[3], 2) for p in precip],
        })
    return frames


def build(departure, load_lbs, routes):
    points, spacing = corridor_points(routes)
    cells = [weather.cell(lat, lon) for lat, lon in points]
    end = departure + timedelta(hours=HEATMAP_HOURS + 2)
    # A forecast from about 10 miles away is close enough for a map this coarse.
    series_by_cell = weather.forecasts(cells, departure, end, reuse_within=1)
    frames = build_frames([series_by_cell[c] for c in cells], departure, load_lbs)
    if not frames:
        raise ApiError("beyond_forecast", "No forecast is available for this departure.",
                       field="departure")
    warnings = []
    if len(frames) <= HEATMAP_HOURS:
        warnings.append(f"The forecast ends {len(frames) - 1} hours after departure; "
                        "later hours are not shown.")
    return {
        "points": [{"lat": lat, "lon": lon} for lat, lon in points],
        "frames": frames,
        "spacing_miles": spacing,
        "warnings": warnings,
    }
