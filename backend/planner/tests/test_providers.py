"""Provider clients with mocked HTTP: no network."""
from datetime import datetime, timedelta, timezone
from unittest import mock

import requests
from django.core.cache import cache
from django.test import SimpleTestCase

from planner.errors import ApiError
from planner.services import geocoding, http, routing, weather

T0 = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


def response(status=200, body=None, headers=None):
    fake = mock.Mock(status_code=status, headers=headers or {})
    fake.json.return_value = body
    return fake


def encode_polyline(points, precision=6):
    result, previous = [], (0, 0)
    for lon, lat in points:
        current = (round(lat * 10 ** precision), round(lon * 10 ** precision))
        for delta in (current[0] - previous[0], current[1] - previous[1]):
            value = ~(delta << 1) if delta < 0 else delta << 1
            while value >= 0x20:
                result.append(chr((0x20 | (value & 0x1F)) + 63))
                value >>= 5
            result.append(chr(value + 63))
        previous = current
    return "".join(result)


def trip(points, seconds=3600, length=69.0):
    return {"legs": [{
        "shape": encode_polyline(points),
        "summary": {"length": length},
        "maneuvers": [{"begin_shape_index": 0, "end_shape_index": len(points) - 1,
                       "time": seconds}],
    }]}


class HttpTests(SimpleTestCase):
    def call(self, outcomes):
        self.sleeps = []
        with mock.patch.object(http._session, "request", side_effect=outcomes) as request:
            self.request = request
            return http.request_json("test", "GET", "http://x", sleep=self.sleeps.append)

    def test_retries_with_backoff_then_succeeds(self):
        result = self.call([requests.Timeout(), response(503), response(200, {"ok": 1})])
        self.assertEqual(result, {"ok": 1})
        self.assertEqual(self.sleeps, [1, 2])

    def test_honours_retry_after_on_429_then_gives_clear_error(self):
        with self.assertRaisesMessage(ApiError, "rate limiting"):
            self.call([response(429, headers={"Retry-After": "5"})] * 3)
        self.assertEqual(self.sleeps, [5, 5])

    def test_client_errors_are_not_retried(self):
        with self.assertRaisesMessage(http.ProviderRejected, "bad input"):
            self.call([response(400, {"error": "bad input"})])
        self.assertEqual(self.request.call_count, 1)


class GeocodingTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_prefers_north_america_and_caches(self):
        def feature(name, code):
            return {"properties": {"name": name, "country": code, "countrycode": code},
                    "geometry": {"coordinates": [1, 2]}}

        body = {"features": [feature("Paris", "FR"), feature("Paris", "US")]}
        with mock.patch.object(http._session, "request", return_value=response(200, body)) as get:
            first = geocoding.search("paris")
            second = geocoding.search("Paris")
        self.assertEqual([r["label"] for r in first], ["Paris, US", "Paris, FR"])
        self.assertEqual(first[0]["lat"], 2)
        self.assertEqual(second, first)
        self.assertEqual(get.call_count, 1)

    def test_short_query_makes_no_request(self):
        with mock.patch.object(http._session, "request") as get:
            self.assertEqual(geocoding.search(" a "), [])
        get.assert_not_called()


@mock.patch.object(routing, "_wait_for_turn", lambda: None)
class RoutingTests(SimpleTestCase):
    def setUp(self):
        cache.clear()

    def test_parses_alternates_and_interpolates_time(self):
        line = [(-87.0, 40.0), (-86.5, 40.0), (-86.0, 40.0)]
        body = {"trip": trip(line), "alternates": [{"trip": trip(line, 4000)}]}
        with mock.patch.object(http._session, "request", return_value=response(200, body)):
            routes = routing.fetch_routes([{"lat": 40, "lon": -87}], alternates=2)
        self.assertEqual(len(routes), 2)
        self.assertEqual(routes[0].points, line)
        self.assertAlmostEqual(routes[0].distance_miles, 69.0)
        self.assertEqual(routes[0].seconds[-1], 3600)
        self.assertAlmostEqual(routes[0].seconds[1], 1800, delta=1)

    def test_unroutable_request_returns_nothing(self):
        rejected = response(400, {"error": "No path"})
        with mock.patch.object(http._session, "request", return_value=rejected):
            self.assertEqual(routing.fetch_routes([{"lat": 1, "lon": 1}]), [])

    def route(self, lat_offset, seconds=3600):
        line = [(-87.0, 40.0), (-86.5, 40.0 + lat_offset), (-86.0, 40.0)]
        return routing.parse_trip(trip(line, seconds))

    def test_rejects_duplicates_and_slow_routes(self):
        direct, copy = self.route(0), self.route(0.001, 3700)
        north, slow = self.route(0.3, 4000), self.route(-0.3, 5500)
        self.assertEqual(routing.select_distinct([direct, copy, north, slow]), [direct, north])

    def test_detects_out_and_back_spur(self):
        spur = routing.parse_trip(trip([(-87, 40), (-86.5, 40), (-86.5, 40.2), (-86.5, 40),
                                        (-86, 40)], length=80))
        self.assertTrue(routing.backtracks(spur))
        self.assertFalse(routing.backtracks(self.route(0.3)))

    def test_detours_fill_up_to_three_routes(self):
        replies = [response(200, {"trip": trip([(-87.0, 40.0), (-86.5, 40.0 + o), (-86.0, 40.0)])})
                   for o in (0, 0.2, -0.2)]
        with mock.patch.object(http._session, "request", side_effect=replies):
            routes, warnings = routing.find_routes((-87.0, 40.0), (-86.0, 40.0))
        self.assertEqual((len(routes), warnings), (3, []))

    def test_warns_instead_of_inventing_routes(self):
        same = response(200, {"trip": trip([(-87.0, 40.0), (-86.0, 40.0)])})
        with mock.patch.object(http._session, "request", return_value=same):
            routes, warnings = routing.find_routes((-87.0, 40.0), (-86.0, 40.0))
        self.assertEqual(len(routes), 1)
        self.assertIn("Only 1", warnings[0])

    def test_long_trips_are_routed_in_legs(self):
        calls = []

        def reply(method, url, json=None, **kwargs):
            calls.append(json["locations"])
            line = [(p["lon"], p["lat"]) for p in json["locations"]]
            return response(200, {"trip": trip(line, length=600)})

        with mock.patch.object(http._session, "request", side_effect=reply):
            routes, _ = routing.find_routes((-87.63, 41.88), (-118.24, 34.05))
        self.assertEqual(len(routes), 3)
        for locations in calls:
            a, b = [(p["lon"], p["lat"]) for p in locations]
            self.assertLessEqual(routing.haversine_miles(a, b), routing.MAX_LEG_CROW_MILES)
        for route in routes:
            self.assertEqual(route.miles, sorted(route.miles))
            self.assertEqual(route.seconds, sorted(route.seconds))

    def test_slice_rebases_distance_and_time(self):
        route = routing.Route([(0, 0), (1, 0), (2, 0)], [0, 50, 100], [0, 1000, 3000])
        part = routing.slice_route(route, 25, 75)
        self.assertEqual(part.points, [(0.5, 0), (1, 0), (1.5, 0)])
        self.assertEqual((part.miles, part.seconds), ([0, 25, 50], [0, 500, 1500]))

    def test_junction_replaced_only_when_the_bypass_is_quicker(self):
        before = routing.Route([(0, 0), (2, 0)], [0, 140], [0, 9000])
        after = routing.Route([(2, 0), (4, 0)], [0, 140], [0, 9000])
        for seconds, expected_total in ((100, None), (99_999, 18_000)):
            bypass = routing.Route([(1.2, 0), (2.8, 0)], [0, 110], [0, seconds])
            with mock.patch.object(routing, "fetch_routes", return_value=[bypass]):
                joined = routing._bypass_waypoint(before, after)
            if expected_total:
                self.assertEqual(joined.duration_seconds, expected_total)
                self.assertEqual(joined.distance_miles, 280)
            else:
                self.assertLess(joined.duration_seconds, 18_000)
                self.assertAlmostEqual(joined.distance_miles, 80 + 110 + 80)


def forecast(first_hour, hours, **values):
    stamps = [(first_hour + timedelta(hours=i)).strftime("%Y-%m-%dT%H:%M") for i in range(hours)]
    defaults = {"wind_speed_10m": 10, "wind_gusts_10m": 20, "rain": 0, "showers": 0,
                "snowfall": 0, "temperature_2m": 0}
    defaults.update(values)
    return {"hourly": {"time": stamps, **{k: [v] * hours for k, v in defaults.items()}}}


class WeatherTests(SimpleTestCase):
    def setUp(self):
        cache.clear()
        patcher = mock.patch.object(weather, "quota", weather.MinuteQuota(10_000))
        patcher.start()
        self.addCleanup(patcher.stop)
        patcher = mock.patch.object(weather, "horizon", lambda now=None: T0 + timedelta(days=10))
        patcher.start()
        self.addCleanup(patcher.stop)

    def test_wind_from_nearest_hour_precipitation_from_next(self):
        series = {T0: (10, 20, 0.1, 0.0, 0), T0 + timedelta(hours=1): (40, 50, 0.3, 0.6, 10)}
        result = weather.conditions(series, T0 + timedelta(minutes=10))
        self.assertEqual((result["wind_mph"], result["rain_in_hr"]), (10, 0.3))
        self.assertEqual(weather.conditions(series, T0 + timedelta(minutes=40))["wind_mph"], 40)
        exact = weather.conditions(series, T0)
        self.assertEqual((exact["rain_in_hr"], exact["temp_f"]), (0.1, 32))

    def test_uncovered_time_is_missing_not_calm(self):
        series = {T0: (10, 20, 0, 0, 0)}
        self.assertIsNone(weather.conditions(series, T0 + timedelta(minutes=5)))
        parsed = weather.parse_location(forecast(T0, 2, wind_speed_10m=None))
        self.assertEqual(parsed, {})

    def test_batches_dedupes_adds_showers_and_caches(self):
        cells = [(400 + i, -870) for i in range(150)]

        def reply(method, url, params=None, **kwargs):
            count = len(params["latitude"].split(","))
            body = [forecast(T0, 48, rain=0.1, showers=0.2) for _ in range(count)]
            return response(200, body if count > 1 else body[0])

        with mock.patch.object(http._session, "request", side_effect=reply) as get:
            result = weather.forecasts(cells + cells[:10], T0, T0 + timedelta(hours=5))
            weather.forecasts(cells, T0, T0 + timedelta(hours=5))
        self.assertEqual(get.call_count, 2)
        self.assertEqual(len(result), 150)
        self.assertAlmostEqual(result[cells[0]][T0][2], 0.3)

    def test_neighbouring_cell_reused_only_when_asked(self):
        reply = response(200, forecast(T0, 48))
        with mock.patch.object(http._session, "request", return_value=reply) as get:
            weather.forecasts([(400, -870)], T0, T0)
            weather.forecasts([(401, -870)], T0, T0, reuse_within=1)
            self.assertEqual(get.call_count, 1)
            weather.forecasts([(401, -870)], T0, T0)
            self.assertEqual(get.call_count, 2)

    def test_quota_waits_for_the_window(self):
        now = [0.0]
        quota = weather.MinuteQuota(100, clock=lambda: now[0],
                                    sleep=lambda s: now.__setitem__(0, now[0] + s))
        quota.acquire(80)
        quota.acquire(30)
        self.assertEqual(now[0], 60)

    def test_quota_gives_up_rather_than_queue_for_too_long(self):
        quota = weather.MinuteQuota(100, clock=lambda: 0.0, sleep=lambda s: None)
        quota.acquire(100)
        with mock.patch.object(weather, "MAX_QUEUE_SECONDS", 30):
            with self.assertRaisesMessage(ApiError, "Try again"):
                quota.acquire(1)
