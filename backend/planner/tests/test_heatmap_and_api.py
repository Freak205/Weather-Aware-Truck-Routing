"""Heatmap grid and frames, hub chains, geometry, validation and the HTTP endpoints."""
import json
from datetime import datetime, timedelta, timezone
from unittest import mock

from django.test import SimpleTestCase

from planner import validation
from planner.errors import ApiError
from planner.services import heatmap, hubs, planning, weather
from planner.services.geo import haversine_miles, resample, simplify
from planner.services.routing import Route

NOW = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


def calm_series(start, hours=400, wind=10):
    first = weather.nearest_hour(start) - timedelta(hours=3)
    return {first + timedelta(hours=i): (wind, wind, 0, 0, 0) for i in range(hours)}


class GeometryTests(SimpleTestCase):
    def test_simplify_drops_straight_points_keeps_corners(self):
        line = [(0, 0), (1, 0), (2, 0), (2, 1)]
        self.assertEqual(simplify(line), [(0, 0), (2, 0), (2, 1)])

    def test_resample_spacing(self):
        samples = resample([(0, 0), (1, 0)], 10)
        self.assertEqual(len(samples), 8)
        self.assertAlmostEqual(haversine_miles(samples[0], samples[1]), 10, places=2)


class HubTests(SimpleTestCase):
    ORIGIN, DESTINATION = (-87.63, 41.88), (-118.24, 34.05)

    def test_chain_respects_leg_limit(self):
        chain = hubs.next_chain(self.ORIGIN, self.DESTINATION, 870)
        self.assertEqual((chain[0], chain[-1]), (self.ORIGIN, self.DESTINATION))
        self.assertTrue(all(haversine_miles(a, b) <= 870 for a, b in zip(chain, chain[1:])))

    def test_avoiding_hubs_gives_another_chain(self):
        first = hubs.next_chain(self.ORIGIN, self.DESTINATION, 870)
        second = hubs.next_chain(self.ORIGIN, self.DESTINATION, 870, set(first[1:-1]))
        self.assertFalse(set(first[1:-1]) & set(second[1:-1]))

    def test_hubs_along_ignores_the_shared_ends(self):
        westbound = [(-87.63, 41.88), (-100.76, 41.13)]
        passed = hubs.hubs_along(westbound, westbound[0], westbound[1])
        self.assertNotIn((-87.63, 41.88), passed)
        self.assertIn((-93.62, 41.59), passed)  # Des Moines

    def test_no_chain_across_an_ocean(self):
        self.assertIsNone(hubs.next_chain(self.ORIGIN, (2.35, 48.85), 870))


class HeatmapTests(SimpleTestCase):
    def test_grid_covers_corridor_and_respects_cap(self):
        route = [(-87.63, 41.88), (-118.24, 34.05)]
        points, spacing = heatmap.corridor_points([route, route])
        self.assertLessEqual(len(points), heatmap.MAX_POINTS)
        self.assertEqual(len(points), len(set(points)))
        self.assertGreater(spacing, heatmap.MIN_SPACING_MILES)
        for lon, lat in resample(route, 100):
            self.assertLess(min(haversine_miles((lon, lat), (p[1], p[0])) for p in points), spacing)

    def test_49_frames_with_parallel_arrays(self):
        frames = heatmap.build_frames([calm_series(NOW, wind=40)] * 3, NOW, 50_000)
        self.assertEqual([f["hour"] for f in frames], list(range(49)))
        self.assertEqual(frames[0]["levels"], [3, 3, 3])
        self.assertEqual(len(frames[48]["wind"]), 3)

    def test_stops_at_forecast_horizon_with_warning(self):
        short = calm_series(NOW, hours=10)
        with mock.patch.object(weather, "forecasts",
                               lambda cells, *a, **k: {c: short for c in cells}):
            result = heatmap.build(NOW, 0, [[(-87, 40), (-86, 40)]])
        # The last forecast hour has no following hour to take precipitation from.
        self.assertEqual(len(result["frames"]), 6)
        self.assertIn("5 hours", result["warnings"][0])


class ValidationTests(SimpleTestCase):
    def body(self, **changes):
        body = {"origin": {"label": "A", "lat": 40, "lon": -87},
                "destination": {"label": "B", "lat": 40, "lon": -86},
                "departure": "2026-01-02T08:00:00-06:00", "load_lbs": 42000,
                "interval_miles": 25}
        body.update(changes)
        return body

    def test_valid_request_is_converted_to_utc(self):
        parsed = validation.parse_plan(self.body(), NOW)
        self.assertEqual(parsed["departure"], datetime(2026, 1, 2, 14, tzinfo=timezone.utc))

    def test_rejections_name_the_field(self):
        cases = {
            "origin": None,
            "load_lbs": 80_001,
            "interval_miles": 15,
            "departure": "2026-01-01T10:00:00Z",  # two hours ago
        }
        for field, value in cases.items():
            with self.subTest(field=field), self.assertRaises(ApiError) as caught:
                validation.parse_plan(self.body(**{field: value}), NOW)
            self.assertEqual(caught.exception.field, field)

    def test_departure_limits(self):
        validation.parse_departure("2026-01-01T11:30:00Z", NOW)
        for bad in ("2026-01-18T00:00:00Z", "2026-01-02T08:00:00", "tomorrow", None):
            with self.subTest(bad=bad), self.assertRaises(ApiError):
                validation.parse_departure(bad, NOW)

    def test_heatmap_route_shape(self):
        body = {"departure": "2026-01-01T12:00:00Z", "load_lbs": 0, "routes": [[[-87, 40]]]}
        with self.assertRaises(ApiError):
            validation.parse_heatmap(body, NOW)


class ApiTests(SimpleTestCase):
    def post(self, path, body):
        return self.client.post(path, json.dumps(body), content_type="application/json")

    def request_body(self):
        departure = datetime.now(timezone.utc) + timedelta(hours=2)
        return {"origin": {"label": "A", "lat": 40, "lon": -87},
                "destination": {"label": "B", "lat": 40, "lon": -86},
                "departure": departure.isoformat(), "load_lbs": 45000, "interval_miles": 10}

    def plan(self, series_for_cells, seconds=3600):
        route = Route([(-87, 40), (-86, 40)], [0, 53.0], [0, seconds])
        with mock.patch.object(planning.routing, "find_routes", return_value=([route], [])), \
             mock.patch.object(weather, "forecasts", series_for_cells):
            return self.post("/api/plan", self.request_body())

    def test_plan_response_shape_and_invariants(self):
        series = calm_series(datetime.now(timezone.utc), wind=50)
        response = self.plan(lambda cells, *a: {c: series for c in cells})
        self.assertEqual(response.status_code, 200)
        data = response.json()
        route = data["routes"][0]
        self.assertEqual(data["recommended_route_id"], "r1")
        self.assertIn("Travel is not advised", data["warnings"][0])
        self.assertEqual([c["mile"] for c in route["checkpoints"]], [0, 10, 20, 30, 40, 50, 53.0])
        etas = [c["eta"] for c in route["checkpoints"]]
        self.assertEqual(etas, sorted(etas))
        self.assertAlmostEqual(sum(route["summary"]["miles_by_level"].values()), 53, places=1)
        self.assertEqual(route["summary"]["max_level"], 4)

    def test_missing_weather_is_an_error_not_low(self):
        response = self.plan(lambda cells, *a: {c: {} for c in cells})
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "beyond_forecast")

    def test_arrival_past_horizon_is_an_error(self):
        response = self.plan(lambda cells, *a: {}, seconds=30 * 24 * 3600)
        self.assertEqual(response.json()["error"]["code"], "beyond_forecast")

    def test_error_shape(self):
        response = self.client.post("/api/plan", "nope", content_type="application/json")
        self.assertEqual(response.status_code, 400)
        self.assertEqual(response.json()["error"]["code"], "invalid_json")

    def test_wrong_method(self):
        self.assertEqual(self.client.get("/api/plan").status_code, 405)
