"""Summarise routes and rank them. Pure functions."""
from planner.services.risk import HIGH, NO_TRAVEL, SEVERE

LEVEL_KEYS = ("low", "moderate", "high", "severe", "no_travel")


def summarize(checkpoints, distance_miles, duration_hours, arrival):
    miles = [0.0] * len(LEVEL_KEYS)
    for checkpoint in checkpoints:
        miles[checkpoint["level"]] += checkpoint["segment_miles"]
    total = sum(miles)
    weather = [c["weather"] for c in checkpoints]
    return {
        "distance_miles": distance_miles,
        "duration_hours": duration_hours,
        "arrival": arrival,
        "miles_by_level": dict(zip(LEVEL_KEYS, miles)),
        "average_risk": sum(i * m for i, m in enumerate(miles)) / total if total else 0.0,
        "max_level": max(c["level"] for c in checkpoints),
        "no_travel": miles[NO_TRAVEL] > 0,
        "max_wind_mph": max(w["wind_mph"] for w in weather),
        "max_rain_in_hr": max(w["rain_in_hr"] for w in weather),
        "max_snow_in_hr": max(w["snow_in_hr"] for w in weather),
    }


# In priority order. Rounding stops float noise from hiding the later criteria.
CRITERIA = (
    ("no_travel", lambda s: round(s["miles_by_level"][LEVEL_KEYS[NO_TRAVEL]], 1)),
    ("severe", lambda s: round(s["miles_by_level"][LEVEL_KEYS[SEVERE]], 1)),
    ("high", lambda s: round(s["miles_by_level"][LEVEL_KEYS[HIGH]], 1)),
    ("average", lambda s: round(s["average_risk"], 2)),
    ("time", lambda s: s["duration_hours"]),
)


def rank_key(summary):
    return tuple(value(summary) for _, value in CRITERIA)


def rank(summaries):
    """Indexes of the summaries, best first."""
    return sorted(range(len(summaries)), key=lambda i: rank_key(summaries[i]))


def _duration(hours):
    h, m = divmod(round(hours * 60), 60)
    return f"{h} h {m:02d} min"


def explain(names, summaries, order):
    """Plain-English reason the first route in `order` beats the runner-up."""
    best = summaries[order[0]]
    name = names[order[0]]
    if len(order) == 1:
        return f"{name} is the only route found."
    other = summaries[order[1]]
    other_name = names[order[1]]
    for criterion, value in CRITERIA:
        a, b = value(best), value(other)
        if a == b:
            continue
        if criterion == "time":
            return (f"{name} matches {other_name} on weather risk and is faster: "
                    f"{_duration(a)} against {_duration(b)}.")
        if criterion == "average":
            detail = f"a lower average risk level ({a:.2f} against {b:.2f} on a 0-4 scale)"
        else:
            label = {"no_travel": "No Travel", "severe": "Severe", "high": "High"}[criterion]
            detail = f"fewer {label} miles ({a:g} against {b:g})"
        text = f"{name} has {detail} than {other_name}"
        extra = best["duration_hours"] - other["duration_hours"]
        if extra > 1 / 60:
            text += f", for {_duration(extra)} more driving"
        return text + "."
    return f"{name} and {other_name} are equal on weather risk and travel time."
