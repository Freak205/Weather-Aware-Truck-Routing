from datetime import datetime, timedelta, timezone

from django.test import SimpleTestCase

from planner.services.routing import Route
from planner.services.sampling import checkpoint_miles, sample_route, segment_lengths

DEPARTURE = datetime(2026, 1, 1, 12, tzinfo=timezone.utc)


class SamplingTests(SimpleTestCase):
    def test_includes_start_every_interval_and_destination(self):
        self.assertEqual(checkpoint_miles(60, 25), [0, 25, 50, 60])

    def test_exact_multiple_does_not_duplicate_destination(self):
        self.assertEqual(checkpoint_miles(50, 25), [0, 25, 50])
        self.assertEqual(checkpoint_miles(50.05, 25), [0, 25, 50.05])

    def test_trip_shorter_than_interval(self):
        self.assertEqual(checkpoint_miles(4, 10), [0, 4])

    def test_segments_run_midpoint_to_midpoint_and_sum_to_length(self):
        lengths = segment_lengths([0, 25, 50, 60])
        self.assertEqual(lengths, [12.5, 25, 17.5, 5])
        self.assertEqual(sum(lengths), 60)

    def test_eta_and_position_are_interpolated(self):
        # Slow first half, fast second half.
        route = Route([(0, 0), (1, 0), (2, 0)], [0, 50, 100], [0, 7200, 10800])
        checkpoints = sample_route(route, DEPARTURE, 25)
        hours = [(c["eta"] - DEPARTURE) / timedelta(hours=1) for c in checkpoints]
        self.assertEqual(hours, [0, 1, 2, 2.5, 3])
        self.assertAlmostEqual(checkpoints[1]["lon"], 0.5)
        self.assertEqual(checkpoints[-1]["lon"], 2)
