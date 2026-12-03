"""Tests for practice-day and weekly-activity rules (app/progress.py).

Run from the backend folder:  python -m pytest tests/test_practice_days.py
"""
import unittest
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from app.progress import (
    compute_practice_days,
    longest_streak_days,
    streak_days,
    weekly_attempt_counts,
)

IST = ZoneInfo("Asia/Calcutta")
UTC = ZoneInfo("UTC")
NY = ZoneInfo("America/New_York")


def utc(y, m, d, h=0, mi=0):
    return datetime(y, m, d, h, mi, tzinfo=timezone.utc)


class StreakRules(unittest.TestCase):
    def test_streak_counts_today_and_back(self):
        days = {date(2026, 12, 1), date(2026, 12, 2), date(2026, 12, 3)}
        self.assertEqual(streak_days(days, date(2026, 12, 3)), 3)

    def test_streak_survives_until_today_if_yesterday_was_last(self):
        days = {date(2026, 12, 1), date(2026, 12, 2)}
        self.assertEqual(streak_days(days, date(2026, 12, 3)), 2)

    def test_gap_breaks_streak_and_is_not_backfilled(self):
        days = {date(2026, 11, 28), date(2026, 12, 3)}
        self.assertEqual(streak_days(days, date(2026, 12, 3)), 1)
        self.assertEqual(longest_streak_days(days, date(2026, 12, 3)), 1)


class PracticeDaySources(unittest.TestCase):
    def test_first_attempt_on_unsolved_problem_counts(self):
        days = compute_practice_days([utc(2026, 12, 3, 10)], [], [], UTC)
        self.assertEqual(days, {date(2026, 12, 3)})

    def test_wrong_attempt_on_unsolved_problem_counts(self):
        # Wrong attempts are written as events too, so they count like any unlocked attempt.
        days = compute_practice_days([utc(2026, 12, 3, 10)], [], [], UTC)
        self.assertIn(date(2026, 12, 3), days)

    def test_rerun_of_solved_problem_adds_no_day(self):
        # Re-runs of solved items create no event. Only the event day exists.
        days = compute_practice_days([utc(2026, 12, 1, 10)], [], [], UTC)
        self.assertEqual(days, {date(2026, 12, 1)})

    def test_multiple_attempts_same_day_count_once(self):
        events = [utc(2026, 12, 3, 9), utc(2026, 12, 3, 9, 30), utc(2026, 12, 3, 21)]
        self.assertEqual(compute_practice_days(events, [], [], UTC), {date(2026, 12, 3)})

    def test_legacy_activity_before_first_event_is_kept(self):
        legacy = [date(2026, 11, 20), date(2026, 11, 21)]
        days = compute_practice_days([utc(2026, 11, 25, 10)], legacy, [], UTC)
        self.assertEqual(days, {date(2026, 11, 20), date(2026, 11, 21), date(2026, 11, 25)})

    def test_legacy_activity_after_first_event_is_ignored(self):
        # Legacy rows after the first event may be re-runs of solved problems, so they are dropped.
        legacy = [date(2026, 11, 26), date(2026, 11, 28)]
        days = compute_practice_days([utc(2026, 11, 25, 10)], legacy, [], UTC)
        self.assertEqual(days, {date(2026, 11, 25)})

    def test_legacy_attempt_timestamps_are_filtered_the_same_way(self):
        days = compute_practice_days(
            [utc(2026, 11, 25, 10)],
            [],
            [utc(2026, 11, 20, 10), utc(2026, 11, 29, 10)],
            UTC,
        )
        self.assertEqual(days, {date(2026, 11, 20), date(2026, 11, 25)})

    def test_no_events_keeps_all_legacy_history(self):
        days = compute_practice_days([], [date(2026, 11, 20)], [utc(2026, 11, 21, 10)], UTC)
        self.assertEqual(days, {date(2026, 11, 20), date(2026, 11, 21)})


class MidnightAndTimezones(unittest.TestCase):
    def test_attempt_just_after_local_midnight_counts_for_local_day(self):
        # 00:30 IST on Dec 3 is 19:00 UTC on Dec 2.
        days = compute_practice_days([utc(2026, 12, 2, 19)], [], [], IST)
        self.assertEqual(days, {date(2026, 12, 3)})

    def test_same_instant_is_a_different_day_in_utc(self):
        days = compute_practice_days([utc(2026, 12, 2, 19)], [], [], UTC)
        self.assertEqual(days, {date(2026, 12, 2)})

    def test_users_in_different_timezones_get_different_days(self):
        instant = [utc(2026, 12, 3, 3, 0)]  # 08:30 IST, 22:00 previous day in New York
        self.assertEqual(compute_practice_days(instant, [], [], IST), {date(2026, 12, 3)})
        self.assertEqual(compute_practice_days(instant, [], [], NY), {date(2026, 12, 2)})

    def test_streak_uses_users_local_day(self):
        # An attempt at 23:50 local on Dec 2 and one at 00:10 local on Dec 3 make a 2-day streak.
        events = [datetime(2026, 12, 2, 23, 50, tzinfo=IST), datetime(2026, 12, 3, 0, 10, tzinfo=IST)]
        days = compute_practice_days(events, [], [], IST)
        self.assertEqual(streak_days(days, date(2026, 12, 3)), 2)


class WeeklyBars(unittest.TestCase):
    def test_week_starts_on_monday_and_has_seven_days(self):
        bars = weekly_attempt_counts([], date(2026, 12, 3), UTC)  # Thursday
        self.assertEqual(len(bars), 7)
        self.assertEqual(bars[0]["day"], "2026-11-30")
        self.assertEqual(bars[-1]["day"], "2026-12-06")

    def test_sunday_attempt_belongs_to_the_week_that_ends_on_it(self):
        bars = weekly_attempt_counts([utc(2026, 12, 6, 10)], date(2026, 12, 3), UTC)
        self.assertEqual(bars[6]["attempts"], 1)
        self.assertEqual(sum(b["attempts"] for b in bars), 1)

    def test_previous_sunday_is_outside_this_week(self):
        bars = weekly_attempt_counts([utc(2026, 11, 29, 10)], date(2026, 12, 3), UTC)
        self.assertEqual(sum(b["attempts"] for b in bars), 0)

    def test_week_boundary_uses_local_time(self):
        # 00:10 IST Monday Dec 7 is Sunday Dec 6 18:40 UTC. In IST it belongs to the next week.
        event = datetime(2026, 12, 7, 0, 10, tzinfo=IST)
        this_week = weekly_attempt_counts([event], date(2026, 12, 6), IST)
        self.assertEqual(sum(b["attempts"] for b in this_week), 0)
        next_week = weekly_attempt_counts([event], date(2026, 12, 7), IST)
        self.assertEqual(next_week[0]["attempts"], 1)

    def test_bars_agree_with_streak_days_for_the_same_events(self):
        events = [utc(2026, 12, 1, 10), utc(2026, 12, 2, 10), utc(2026, 12, 2, 11), utc(2026, 12, 3, 10)]
        days = compute_practice_days(events, [], [], UTC)
        bars = weekly_attempt_counts(events, date(2026, 12, 3), UTC)
        active_bar_days = {b["day"] for b in bars if b["attempts"] > 0}
        self.assertEqual(active_bar_days, {d.isoformat() for d in days if d >= date(2026, 11, 30)})


if __name__ == "__main__":
    unittest.main()