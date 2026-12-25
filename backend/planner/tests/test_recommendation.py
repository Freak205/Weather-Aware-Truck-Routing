from django.test import SimpleTestCase

from planner.services.recommendation import explain, rank, summarize


def summary(no_travel=0, severe=0, high=0, average=0.0, hours=10):
    return {
        "miles_by_level": {"low": 0, "moderate": 0, "high": high, "severe": severe,
                           "no_travel": no_travel},
        "average_risk": average,
        "duration_hours": hours,
    }


class RankingTests(SimpleTestCase):
    def assert_first_wins(self, better, worse):
        self.assertEqual(rank([worse, better]), [1, 0])

    def test_each_criterion_outranks_all_later_ones(self):
        self.assert_first_wins(summary(severe=500, high=500, average=3, hours=99),
                               summary(no_travel=1))
        self.assert_first_wins(summary(high=500, average=3, hours=99), summary(severe=1))
        self.assert_first_wins(summary(average=3, hours=99), summary(high=1))
        self.assert_first_wins(summary(average=0.5, hours=99), summary(average=0.6, hours=1))
        self.assert_first_wins(summary(hours=9), summary(hours=10))

    def test_float_noise_does_not_stop_time_deciding(self):
        self.assert_first_wins(summary(severe=10.04, average=1.004, hours=9),
                               summary(severe=10.0, average=1.0, hours=10))

    def test_explanation_names_deciding_criterion(self):
        summaries = [summary(severe=20, hours=8), summary(severe=5, hours=9)]
        text = explain(["Route A", "Route B"], summaries, rank(summaries))
        self.assertIn("Route B has fewer Severe miles (5 against 20) than Route A", text)
        self.assertIn("1 h 00 min more", text)

    def test_explanation_for_time_and_single_route(self):
        summaries = [summary(hours=8), summary(hours=9)]
        self.assertIn("faster", explain(["Route A", "Route B"], summaries, [0, 1]))
        self.assertIn("only route", explain(["Route A"], summaries[:1], [0]))


class SummaryTests(SimpleTestCase):
    def test_miles_by_level_and_distance_weighted_average(self):
        def checkpoint(level, miles, wind):
            return {"level": level, "segment_miles": miles,
                    "weather": {"wind_mph": wind, "rain_in_hr": 0, "snow_in_hr": 0}}

        result = summarize([checkpoint(0, 30, 5), checkpoint(4, 10, 60)], 40, 1, None)
        self.assertEqual(result["miles_by_level"]["no_travel"], 10)
        self.assertEqual(sum(result["miles_by_level"].values()), 40)
        self.assertEqual(result["average_risk"], 1.0)
        self.assertTrue(result["no_travel"])
        self.assertEqual((result["max_level"], result["max_wind_mph"]), (4, 60))
