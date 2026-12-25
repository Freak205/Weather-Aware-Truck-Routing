"""Weather risk classification. Pure functions; thresholds come from the assessment."""
from math import floor


LOW, MODERATE, HIGH, SEVERE, NO_TRAVEL = range(5)
LEVEL_NAMES = ("Low", "Moderate", "High", "Severe", "No Travel")

HEAVY_LOAD_LBS = 30_000  # 45 to <55 mph wind is No Travel above this
VERY_HEAVY_LOAD_LBS = 40_000  # 35 to <45 mph wind is Severe above this


def wind_level(wind_mph, load_lbs):
    if wind_mph >= 55:
        return NO_TRAVEL
    if wind_mph >= 45:
        return NO_TRAVEL if load_lbs > HEAVY_LOAD_LBS else SEVERE
    if wind_mph >= 35:
        return SEVERE if load_lbs > VERY_HEAVY_LOAD_LBS else HIGH
    if wind_mph >= 25:
        return MODERATE
    return LOW


def _precip_level(rate, moderate, high, severe, no_travel_above):
    """Lower bounds are inclusive; No Travel starts strictly above the Severe range."""
    rate = round(rate, 4)  # rain + showers must not miss a threshold through float noise
    if rate > no_travel_above:
        return NO_TRAVEL
    if rate >= severe:
        return SEVERE
    if rate >= high:
        return HIGH
    if rate >= moderate:
        return MODERATE
    return LOW


def truncate(value, decimals):
    """Round down, so a shown value never crosses into a band the raw value is not in."""
    factor = 10 ** decimals
    return floor(value * factor + 1e-6) / factor


def rain_level(inches_per_hour):
    return _precip_level(inches_per_hour, 0.10, 0.25, 0.50, 1.00)


def snow_level(inches_per_hour):
    return _precip_level(inches_per_hour, 0.5, 1.0, 2.0, 3.0)


def assess(wind_mph, rain_in_hr, snow_in_hr, load_lbs):
    """Return (level, reasons): the worst condition wins; reasons list every non-Low one."""
    wind = wind_level(wind_mph, load_lbs)
    load_raised_it = wind > wind_level(wind_mph, 0)
    load_note = f" with {load_lbs:,.0f} lb load" if load_raised_it else ""
    conditions = (
        (wind, f"Wind {truncate(wind_mph, 1):.1f} mph{load_note}"),
        (rain_level(rain_in_hr), f"Rain {truncate(rain_in_hr, 2):.2f} in/hr"),
        (snow_level(snow_in_hr), f"Snow {truncate(snow_in_hr, 2):.2f} in/hr"),
    )
    reasons = [f"{text}: {LEVEL_NAMES[level]}" for level, text in conditions if level > LOW]
    return max(level for level, _ in conditions), reasons
