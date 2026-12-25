"""Hourly forecasts from Open-Meteo, batched, cached per 0.1 degree cell and rate limited."""
import threading
import time
from collections import deque
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timedelta, timezone

from django.core.cache import cache

from planner.errors import ApiError
from planner.services.http import request_json

FORECAST_URL = "https://api.open-meteo.com/v1/forecast"
VARIABLES = ("wind_speed_10m", "wind_gusts_10m", "rain", "showers", "snowfall", "temperature_2m")
FORECAST_DAYS = 16
BATCH_SIZE = 100
CONCURRENT_BATCHES = 4
CACHE_SECONDS = 30 * 60
LOCATIONS_PER_MINUTE = 590  # the free limit is 600 and every location counts as a call
MAX_QUEUE_SECONDS = 90


class MinuteQuota:
    """Sliding one-minute window over the number of locations requested."""

    def __init__(self, limit, clock=time.monotonic, sleep=time.sleep):
        self.limit, self.clock, self.sleep = limit, clock, sleep
        self.used = deque()  # (time, count)
        self.lock = threading.Lock()

    def acquire(self, count):
        deadline = self.clock() + MAX_QUEUE_SECONDS
        while True:
            with self.lock:
                now = self.clock()
                while self.used and now - self.used[0][0] >= 60:
                    self.used.popleft()
                if sum(n for _, n in self.used) + count <= self.limit:
                    self.used.append((now, count))
                    return
                wait = self.used[0][0] + 60 - now
            if now + wait > deadline:
                raise ApiError("weather_busy",
                               "The weather service limit is reached. Try again in a minute.",
                               status=502)
            self.sleep(wait)


quota = MinuteQuota(LOCATIONS_PER_MINUTE)


def cell(lat, lon):
    """Coordinates in tenths of a degree: nearby places share one forecast."""
    return round(lat * 10), round(lon * 10)


def nearest_hour(moment):
    return (moment + timedelta(minutes=30)).replace(minute=0, second=0, microsecond=0)


def next_hour(moment):
    floor = moment.replace(minute=0, second=0, microsecond=0)
    return floor if floor == moment else floor + timedelta(hours=1)


def horizon(now=None):
    """Last hour the forecast covers."""
    now = now or datetime.now(timezone.utc)
    last_day = now.date() + timedelta(days=FORECAST_DAYS - 1)
    return datetime(last_day.year, last_day.month, last_day.day, 23, tzinfo=timezone.utc)


def parse_location(payload):
    """One location's reply as {hour: (wind, gust, rain + showers, snow, temp)}."""
    hourly = payload["hourly"]
    series = {}
    rows = zip(hourly["time"], *(hourly[name] for name in VARIABLES))
    for stamp, wind, gust, rain, showers, snow, temp in rows:
        if None in (wind, gust, rain, showers, snow, temp):
            continue  # past the model's range: missing, never zero
        hour = datetime.fromisoformat(stamp).replace(tzinfo=timezone.utc)
        series[hour] = (wind, gust, rain + showers, snow, temp)
    return series


def conditions(series, moment):
    """Weather for a truck passing at `moment`, or None if the forecast does not cover it."""
    wind_row = series.get(nearest_hour(moment))
    precip_row = series.get(next_hour(moment))  # precipitation is for the hour ending then
    if wind_row is None or precip_row is None:
        return None
    return {
        "wind_mph": wind_row[0],
        "gust_mph": wind_row[1],
        "rain_in_hr": precip_row[2],
        "snow_in_hr": precip_row[3],
        "temp_f": wind_row[4] * 9 / 5 + 32,
    }


def _cache_key(c):
    return f"wx:{c[0]}:{c[1]}"


def _cached(c, first_day, last_day, reach):
    """A cached forecast for this cell, or one within `reach` cells, covering the days."""
    offsets = sorted(
        ((dy, dx) for dy in range(-reach, reach + 1) for dx in range(-reach, reach + 1)),
        key=lambda o: o[0] ** 2 + o[1] ** 2,
    )
    for dy, dx in offsets:
        entry = cache.get(_cache_key((c[0] + dy, c[1] + dx)))
        if entry and entry[0] <= first_day and entry[1] >= last_day:
            return entry[2]
    return None


def _fetch_batch(cells, first_day, last_day):
    days = (last_day - first_day).days + 1
    quota.acquire(int(len(cells) * max(1, days / 14) + 0.5))  # >2 weeks costs extra
    payload = request_json(
        "weather", "GET", FORECAST_URL, timeout=30,
        params={
            "latitude": ",".join(f"{c[0] / 10:.1f}" for c in cells),
            "longitude": ",".join(f"{c[1] / 10:.1f}" for c in cells),
            "hourly": ",".join(VARIABLES),
            "wind_speed_unit": "mph",
            "precipitation_unit": "inch",
            "timezone": "UTC",
            "start_date": first_day.isoformat(),
            "end_date": last_day.isoformat(),
        },
    )
    locations = payload if isinstance(payload, list) else [payload]
    result = {}
    for c, location in zip(cells, locations, strict=True):
        series = parse_location(location)
        cache.set(_cache_key(c), (first_day, last_day, series), CACHE_SECONDS)
        result[c] = series
    return result


def forecasts(cells, start, end, reuse_within=0):
    """Forecast series for each cell covering start..end (clipped to the horizon).

    `reuse_within` lets coarse uses (the heatmap) borrow a cached neighbouring cell.
    """
    first_day = (start - timedelta(hours=2)).date()
    last_day = min(end + timedelta(hours=1), horizon()).date()
    last_day = max(last_day, first_day)
    result, missing = {}, []
    for c in dict.fromkeys(cells):
        series = _cached(c, first_day, last_day, reuse_within)
        if series is None:
            missing.append(c)
        else:
            result[c] = series
    batches = [missing[i:i + BATCH_SIZE] for i in range(0, len(missing), BATCH_SIZE)]
    with ThreadPoolExecutor(max_workers=CONCURRENT_BATCHES) as pool:
        for fetched in pool.map(lambda b: _fetch_batch(b, first_day, last_day), batches):
            result.update(fetched)
    return result
