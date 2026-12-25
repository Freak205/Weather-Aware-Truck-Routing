from django.test import SimpleTestCase

from planner.services.risk import (HIGH, LOW, MODERATE, NO_TRAVEL, SEVERE, assess, rain_level,
                                   snow_level, wind_level)


class ThresholdTests(SimpleTestCase):
    def check(self, function, cases, *args):
        for value, expected in cases:
            with self.subTest(value=value):
                self.assertEqual(function(value, *args), expected)

    def test_wind_without_load(self):
        self.check(wind_level, [
            (0, LOW), (24.9, LOW), (25, MODERATE), (34.6, MODERATE), (34.99, MODERATE),
            (35, HIGH), (44.99, HIGH), (45, SEVERE), (54.99, SEVERE), (55, NO_TRAVEL),
            (90, NO_TRAVEL),
        ], 0)

    def test_rain(self):
        self.check(rain_level, [
            (0, LOW), (0.099, LOW), (0.10, MODERATE), (0.249, MODERATE), (0.25, HIGH),
            (0.499, HIGH), (0.50, SEVERE), (1.00, SEVERE), (1.01, NO_TRAVEL),
        ])

    def test_rain_plus_showers_float_noise(self):
        self.assertEqual(rain_level(0.07 + 0.03), MODERATE)
        self.assertEqual(rain_level(0.7 + 0.2 + 0.1), SEVERE)

    def test_snow(self):
        self.check(snow_level, [
            (0, LOW), (0.49, LOW), (0.5, MODERATE), (0.99, MODERATE), (1.0, HIGH), (1.99, HIGH),
            (2.0, SEVERE), (3.0, SEVERE), (3.01, NO_TRAVEL),
        ])


class LoadRuleTests(SimpleTestCase):
    def test_no_travel_at_55_for_any_load(self):
        for load in (0, 30_000, 80_000):
            self.assertEqual(wind_level(55, load), NO_TRAVEL)

    def test_45_to_55_is_no_travel_only_above_30000(self):
        for wind in (45, 54.9):
            self.assertEqual(wind_level(wind, 30_000), SEVERE)
            self.assertEqual(wind_level(wind, 30_001), NO_TRAVEL)

    def test_35_to_45_is_severe_only_above_40000(self):
        for wind in (35, 44.9):
            self.assertEqual(wind_level(wind, 40_000), HIGH)
            self.assertEqual(wind_level(wind, 40_001), SEVERE)

    def test_load_does_not_affect_lower_winds(self):
        self.assertEqual(wind_level(34.9, 80_000), MODERATE)


class AssessTests(SimpleTestCase):
    def test_worst_condition_wins_and_all_reasons_listed(self):
        level, reasons = assess(26, 0.6, 1.2, 0)
        self.assertEqual(level, SEVERE)
        self.assertEqual(len(reasons), 3)

    def test_reason_mentions_load_only_when_it_raises_the_level(self):
        self.assertEqual(assess(38, 0, 0, 42_000),
                         (SEVERE, ["Wind 38.0 mph with 42,000 lb load: Severe"]))
        self.assertEqual(assess(26, 0, 0, 42_000), (MODERATE, ["Wind 26.0 mph: Moderate"]))

    def test_calm_weather_has_no_reasons(self):
        self.assertEqual(assess(5, 0, 0, 80_000), (LOW, []))


class ReasonRoundingTests(SimpleTestCase):
    def test_reason_never_shows_the_next_threshold(self):
        _, reasons = assess(54.96, 0, 0, 0)
        self.assertEqual(reasons, ["Wind 54.9 mph: Severe"])
