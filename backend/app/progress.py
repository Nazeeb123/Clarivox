from collections import Counter, defaultdict
from collections.abc import Iterable
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app.models import Answer, InterviewSession, MockInterviewResult, PracticeActivity, User

# A topic below this average score counts as a weak spot.
WEAK_BELOW = 6.0


def streak_days(practice_days: set[date], today: date) -> int:
    """Counts days in a row you practised, ending today (or yesterday, if you haven't yet today)."""
    day = today if today in practice_days else today - timedelta(days=1)
    count = 0
    while day in practice_days:
        count += 1
        day -= timedelta(days=1)
    return count


def longest_streak_days(practice_days: set[date], today: date) -> int:
    days = sorted(day for day in practice_days if day <= today)
    longest = current = 0
    previous = None
    for day in days:
        current = current + 1 if previous and day == previous + timedelta(days=1) else 1
        longest = max(longest, current)
        previous = day
    return longest


def streak_notice(practice_days: set[date], today: date) -> str:
    """Explains a missed day and how to restart without backfilling it."""
    days = sorted(day for day in practice_days if day <= today)
    if not days:
        return "Complete one practice activity today to start your streak."

    latest = days[-1]
    previous = days[-2] if len(days) > 1 else None
    missed = (latest - previous).days - 1 if previous else 0
    if latest == today:
        if missed:
            unit = "day" if missed == 1 else "days"
            return (
                f"You missed {missed} {unit}, but today's practice starts a new streak. "
                "Practice tomorrow to keep it going."
            )
        return "Practice tomorrow to keep your streak going."

    if latest == today - timedelta(days=1):
        if missed:
            unit = "day" if missed == 1 else "days"
            return (
                f"You missed {missed} {unit}; yesterday's practice restarted your streak. "
                "Practice today to keep it going."
            )
        return "Complete one practice today to keep your streak going."

    missed = (today - latest).days - 1
    if missed:
        unit = "day" if missed == 1 else "days"
        return (
            f"You missed {missed} {unit}. Missed days can't be backfilled; "
            "complete one practice today to restart your streak."
        )
    return "Complete one practice today to start or continue your streak."


def record_practice_activity(
    db: DBSession,
    user: User,
    activity_type: str,
    activity_day: date | None = None,
) -> None:
    db.add(
        PracticeActivity(
            user_id=user.id,
            activity_type=activity_type,
            day=activity_day or date.today(),
        )
    )


def _local_day(timestamp: datetime, local_timezone: ZoneInfo) -> date:
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    return timestamp.astimezone(local_timezone).date()


def _timestamp_key(timestamp: datetime) -> float:
    if timestamp.tzinfo is None:
        timestamp = timestamp.replace(tzinfo=timezone.utc)
    return timestamp.timestamp()


def timezone_for_name(timezone_name: str) -> ZoneInfo:
    try:
        return ZoneInfo(timezone_name)
    except (ZoneInfoNotFoundError, ValueError) as exc:
        raise ValueError(f"Unknown timezone: {timezone_name}") from exc


def compute_practice_days(
    event_times: Iterable[datetime],
    legacy_activity_days: Iterable[date],
    legacy_attempt_times: Iterable[datetime],
    local_timezone: ZoneInfo,
) -> set[date]:
    """Days that count toward the streak, in the user's timezone.

    Coding and aptitude days come from PracticeAttemptEvent, which is written only for
    attempts on unsolved items, so re-running a solved problem never adds a day.
    Older records (from before those events existed) count only for days before the
    first event, so nothing is counted twice.
    """
    event_days = {_local_day(ts, local_timezone) for ts in event_times if ts}
    first_event_day = min(event_days) if event_days else None

    legacy_days = set(legacy_activity_days)
    legacy_days.update(_local_day(ts, local_timezone) for ts in legacy_attempt_times if ts)
    if first_event_day is not None:
        legacy_days = {day for day in legacy_days if day < first_event_day}
    return event_days | legacy_days


def _practice_days(db: DBSession, user: User, local_timezone: ZoneInfo) -> set[date]:
    from app.practice import PracticeAttempt, PracticeAttemptEvent

    event_times = db.scalars(
        select(PracticeAttemptEvent.created_at).where(PracticeAttemptEvent.user_id == user.id)
    ).all()
    legacy_activity_days = db.scalars(
        select(PracticeActivity.day).where(PracticeActivity.user_id == user.id)
    ).all()
    legacy_attempt_times = db.scalars(
        select(PracticeAttempt.updated_at).where(PracticeAttempt.user_id == user.id)
    ).all()
    return compute_practice_days(event_times, legacy_activity_days, legacy_attempt_times, local_timezone)


def weekly_attempt_counts(event_times: Iterable[datetime], today: date, local_timezone: ZoneInfo) -> list[dict]:
    """Monday-to-Sunday attempt counts for the week containing today, in the user's timezone."""
    week_start = today - timedelta(days=today.weekday())
    counts = Counter(_local_day(ts, local_timezone) for ts in event_times if ts)
    return [
        {"day": (week_start + timedelta(days=offset)).isoformat(), "attempts": counts.get(week_start + timedelta(days=offset), 0)}
        for offset in range(7)
    ]


def build_progress(
    db: DBSession,
    user: User,
    today: date | None = None,
    timezone_name: str = "UTC",
) -> dict:
    local_timezone = timezone_for_name(timezone_name)
    today = today or datetime.now(local_timezone).date()
    rows = db.execute(
        select(Answer.score, Answer.created_at, InterviewSession.topic)
        .join(InterviewSession, Answer.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id)
        .order_by(Answer.id)
    ).all()
    mock_results = db.scalars(
        select(MockInterviewResult)
        .where(MockInterviewResult.user_id == user.id)
        .order_by(MockInterviewResult.id)
    ).all()

    scores_by_topic: dict[str, list[int]] = defaultdict(list)
    score_events = [(created_at, score) for score, created_at, _ in rows]
    practice_days = _practice_days(db, user, local_timezone)
    for score, created_at, topic in rows:
        scores_by_topic[topic].append(score)
        practice_days.add(_local_day(created_at, local_timezone))
    for result in mock_results:
        for topic in result.topics:
            scores_by_topic[topic].append(result.score)
        score_events.append((result.created_at, result.score))
        practice_days.add(_local_day(result.created_at, local_timezone))

    topics = [
        {
            "topic": topic,
            "answers": len(scores),
            "average": round(sum(scores) / len(scores), 1),
        }
        for topic, scores in sorted(scores_by_topic.items())
    ]
    weak_topics = [t["topic"] for t in topics if t["average"] < WEAK_BELOW]
    activity_calendar = [
        {
            "day": (today - timedelta(days=offset)).isoformat(),
            "active": today - timedelta(days=offset) in practice_days,
        }
        for offset in range(27, -1, -1)
    ]

    return {
        "total_answers": len(rows),
        "mock_interviews": len(mock_results),
        "practice_days": len(practice_days),
        "streak_days": streak_days(practice_days, today),
        "longest_streak_days": longest_streak_days(practice_days, today),
        "weekly_active_days": sum(today - timedelta(days=offset) in practice_days for offset in range(7)),
        "activity_calendar": activity_calendar,
        "streak_notice": streak_notice(practice_days, today),
        "topics": topics,
        "weak_topics": weak_topics,
        "recent_scores": [
            score for _, score in sorted(score_events, key=lambda event: _timestamp_key(event[0]))[-10:]
        ],
    }