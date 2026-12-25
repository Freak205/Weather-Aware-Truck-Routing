"""Orchestrates a trip plan: routes, checkpoints, weather, risk and ranking."""
from datetime import timedelta

from planner.errors import ApiError
from planner.services import risk, routing, weather
from planner.services.geo import simplify
from planner.services.recommendation import explain, rank, summarize
from planner.services.sampling import sample_route

HEATMAP_HOURS = 48


def iso(moment):
    return moment.strftime("%Y-%m-%dT%H:%M:%SZ")


def _beyond_forecast():
    return ApiError(
        "beyond_forecast",
        "The trip runs past the end of the weather forecast. Choose an earlier departure.",
        field="departure",
    )


def assess_checkpoints(checkpoints, series_by_cell, load_lbs):
    for checkpoint in checkpoints:
        series = series_by_cell[weather.cell(checkpoint["lat"], checkpoint["lon"])]
        conditions = weather.conditions(series, checkpoint["eta"])
        if conditions is None:
            raise _beyond_forecast()
        level, reasons = risk.assess(
            conditions["wind_mph"], conditions["rain_in_hr"], conditions["snow_in_hr"], load_lbs
        )
        checkpoint.update(level=level, reasons=reasons, weather=conditions)


def _present_checkpoint(c):
    return {
        "index": c["index"],
        "lat": round(c["lat"], 5),
        "lon": round(c["lon"], 5),
        "mile": round(c["mile"], 1),
        "eta": iso(c["eta"]),
        "level": c["level"],
        "segment_miles": round(c["segment_miles"], 2),
        "weather": {key: risk.truncate(value, 2) for key, value in c["weather"].items()},
        "reasons": c["reasons"],
    }


def _present_summary(s):
    rounded = {key: risk.truncate(value, 2) if key.startswith("max_") else round(value, 2)
               for key, value in s.items()
               if isinstance(value, float)}
    return {
        **s,
        **rounded,
        "arrival": iso(s["arrival"]),
        "miles_by_level": {k: round(v, 2) for k, v in s["miles_by_level"].items()},
    }


def plan_trip(origin, destination, departure, load_lbs, interval_miles):
    routes, warnings = routing.find_routes(
        (origin["lon"], origin["lat"]), (destination["lon"], destination["lat"])
    )
    sampled = [sample_route(route, departure, interval_miles) for route in routes]
    latest_arrival = max(checkpoints[-1]["eta"] for checkpoints in sampled)
    if weather.next_hour(latest_arrival) > weather.horizon():
        raise _beyond_forecast()

    cells = [weather.cell(c["lat"], c["lon"]) for checkpoints in sampled for c in checkpoints]
    # Fetch at least the heatmap's window too, so the heatmap call can reuse the cache.
    end = max(latest_arrival, departure + timedelta(hours=HEATMAP_HOURS + 1))
    series_by_cell = weather.forecasts(cells, departure, end)

    summaries = []
    for route, checkpoints in zip(routes, sampled):
        assess_checkpoints(checkpoints, series_by_cell, load_lbs)
        summaries.append(summarize(
            checkpoints, route.distance_miles, route.duration_seconds / 3600,
            checkpoints[-1]["eta"],
        ))

    ids = [f"r{i + 1}" for i in range(len(routes))]
    names = [f"Route {chr(ord('A') + i)}" for i in range(len(routes))]
    order = rank(summaries)
    best = order[0]
    if all(s["no_travel"] for s in summaries):
        warnings.append("Travel is not advised: every route has No Travel conditions. "
                        "Delay departure if you can.")
    elif any(s["no_travel"] for s in summaries):
        flagged = ", ".join(n for n, s in zip(names, summaries) if s["no_travel"])
        warnings.append(f"No Travel conditions on {flagged}.")

    return {
        "departure": iso(departure),
        "load_lbs": load_lbs,
        "interval_miles": interval_miles,
        "recommended_route_id": ids[best],
        "recommendation_reason": explain(names, summaries, order),
        "warnings": warnings,
        "routes": [
            {
                "id": ids[i],
                "name": names[i],
                "rank": order.index(i) + 1,
                "recommended": i == best,
                "geometry": [[round(lon, 5), round(lat, 5)]
                             for lon, lat in simplify(route.points)],
                "summary": _present_summary(summaries[i]),
                "checkpoints": [_present_checkpoint(c) for c in sampled[i]],
            }
            for i, route in enumerate(routes)
        ],
    }
