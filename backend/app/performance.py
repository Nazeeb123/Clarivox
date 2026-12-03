"""Deterministic weekly/monthly performance reports and plan suggestions."""

from __future__ import annotations

from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models import Answer, InterviewSession, MockInterviewResult, PlanTask, PracticeActivity, User
from app.practice import PracticeAttempt, PracticeAttemptEvent
from app.progress import timezone_for_name


def period_start(kind: str, today: date) -> date:
    if kind == "weekly":
        return today - timedelta(days=today.weekday())
    if kind == "monthly":
        return today.replace(day=1)
    raise ValueError("period must be weekly or monthly")


def previous_start(kind: str, start: date) -> date:
    if kind == "weekly":
        return start - timedelta(days=7)
    return (start - timedelta(days=1)).replace(day=1)


def period_end(kind: str, start: date) -> date:
    return start + timedelta(days=7 if kind == "weekly" else 32) if kind == "weekly" else (start.replace(day=28) + timedelta(days=4)).replace(day=1)


def _date_of(value: datetime | None, timezone_name: str) -> date | None:
    if value is None:
        return None
    if value.tzinfo is None:
        value = value.replace(tzinfo=timezone.utc)
    return value.astimezone(timezone_for_name(timezone_name)).date()


def _report(db: Session, user: User, kind: str, start: date, today: date, timezone_name: str) -> dict:
    end = period_end(kind, start)
    attempts = list(db.scalars(select(PracticeAttempt).where(PracticeAttempt.user_id == user.id)).all())
    attempts = [row for row in attempts if (day := _date_of(row.updated_at, timezone_name)) and start <= day < end and day <= today]
    attempt_events = list(
        db.scalars(
            select(PracticeAttemptEvent).where(PracticeAttemptEvent.user_id == user.id)
        ).all()
    )
    attempt_events = [
        event for event in attempt_events
        if (day := _date_of(event.created_at, timezone_name)) and start <= day < end and day <= today
    ]
    answers = db.execute(
        select(Answer.score, Answer.created_at, InterviewSession.topic)
        .join(InterviewSession, Answer.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id)
    ).all()
    answers = [row for row in answers if (day := _date_of(row[1], timezone_name)) and start <= day < end and day <= today]
    mocks = list(db.scalars(select(MockInterviewResult).where(MockInterviewResult.user_id == user.id)).all())
    mocks = [row for row in mocks if (day := _date_of(row.created_at, timezone_name)) and start <= day < end and day <= today]
    activities = list(db.scalars(select(PracticeActivity.day).where(PracticeActivity.user_id == user.id)).all())
    active_days = {day for day in activities if start <= day < end}
    active_days.update(_date_of(row.updated_at, timezone_name) for row in attempts if _date_of(row.updated_at, timezone_name))
    active_days.update(_date_of(row[1], timezone_name) for row in answers if _date_of(row[1], timezone_name))
    active_days.update(_date_of(row.created_at, timezone_name) for row in mocks if _date_of(row.created_at, timezone_name))
    active_days.update(_date_of(event.created_at, timezone_name) for event in attempt_events if _date_of(event.created_at, timezone_name))
    active_days = {day for day in active_days if day is not None and day <= today}
    tasks = list(db.scalars(select(PlanTask).where(PlanTask.user_id == user.id)).all())
    tasks = [
        task for task in tasks
        if start <= date.fromisoformat(task.day) <= today and (not task.archived or task.done)
    ]
    parent_ids = {task.parent_task_id for task in tasks if task.parent_task_id is not None}
    tasks = [task for task in tasks if task.id not in parent_ids]

    coding = [row for row in attempts if row.kind == "code"]
    learning = [row for row in attempts if row.kind == "oa"]
    coding_events = [event for event in attempt_events if event.kind == "code"]
    learning_events = [event for event in attempt_events if event.kind == "oa"]

    def problem_results(events: list[PracticeAttemptEvent]) -> dict[str, bool]:
        results: dict[str, bool] = {}
        for event in events:
            results[event.item_id] = results.get(event.item_id, False) or event.correct
        return results

    coding_results = problem_results(coding_events)
    learning_results = problem_results(learning_events)
    if coding_events:
        dsa_attempted = len(coding_results)
        dsa_solved = sum(coding_results.values())
        coding_accuracy = round(dsa_solved / dsa_attempted * 100)
        coding_submissions = len(coding_events)
        coding_history = "attempt_events"
    else:
        dsa_attempted = len(coding)
        dsa_solved = sum(row.solved for row in coding)
        coding_accuracy = round(dsa_solved / dsa_attempted * 100) if coding else None
        coding_submissions = sum(row.attempts for row in coding)
        coding_history = "legacy_item_summary" if coding else "unavailable"
    if learning_events:
        learning_attempted = len(learning_results)
        learning_solved = sum(learning_results.values())
        learning_accuracy = round(learning_solved / learning_attempted * 100)
        learning_submissions = len(learning_events)
        learning_history = "attempt_events"
    else:
        learning_attempted = len(learning)
        learning_solved = sum(row.solved for row in learning)
        learning_accuracy = round(learning_solved / learning_attempted * 100) if learning else None
        learning_submissions = sum(row.attempts for row in learning)
        learning_history = "legacy_item_summary" if learning else "unavailable"
    interview_scores = [score for score, _, _ in answers] + [row.score for row in mocks]
    interview_score = round(sum(interview_scores) / len(interview_scores) * 10) if interview_scores else None
    completion = round(sum(task.done for task in tasks) / len(tasks) * 100) if tasks else None
    available_days = max(1, min((today - start).days + 1, (end - start).days))
    consistency = round(len(active_days) / available_days * 100) if active_days else None
    components = [
        ("coding_accuracy", "Coding accuracy", coding_accuracy, 25),
        ("interview_performance", "Interview performance", interview_score, 25),
        ("learning_accuracy", "Learning accuracy", learning_accuracy, 20),
        ("plan_completion", "Plan completion", completion, 15),
        ("consistency", "Consistency", consistency, 15),
    ]
    measured = [(name, label, value, weight) for name, label, value, weight in components if value is not None]
    score = round(sum(value * weight for _, _, value, weight in measured) / sum(weight for *_, weight in measured)) if measured else None
    observation_counts = {
        "coding_accuracy": dsa_attempted,
        "interview_performance": len(interview_scores),
        "learning_accuracy": learning_attempted,
        "plan_completion": len(tasks),
        "consistency": len(active_days),
    }
    topic_scores: dict[str, list[int]] = defaultdict(list)
    for value, _, topic in answers:
        topic_scores[topic].append(value * 10)
    for result in mocks:
        for topic in result.topics:
            topic_scores[topic].append(result.score * 10)
    areas = sorted(
        ({"area": topic, "score": round(sum(values) / len(values)), "observations": len(values)} for topic, values in topic_scores.items()),
        key=lambda item: item["score"],
    )
    daily = []
    for offset in range((end - start).days):
        day = start + timedelta(days=offset)
        if day > today:
            break
        day_events = [
            event for event in attempt_events
            if _date_of(event.created_at, timezone_name) == day
        ]
        if day_events:
            attempt_count = len(day_events)
            solved_count = sum(event.correct for event in day_events)
        else:
            day_attempts = [row for row in attempts if _date_of(row.updated_at, timezone_name) == day]
            attempt_count = len(day_attempts)
            solved_count = sum(row.solved for row in day_attempts)
        daily.append({"day": day.isoformat(), "attempts": attempt_count, "solved": solved_count, "active": day in active_days})
    priorities = [
        f"Improve {label.lower()} ({value}%)"
        for _, label, value, _ in sorted(
            (item for item in components if item[2] is not None),
            key=lambda item: item[2],
        )
        if value is not None and value < 70
    ]
    if coding_accuracy is not None and coding_accuracy < 70:
        priorities.insert(0, "Review incorrect coding solutions before attempting new problems")
    if not priorities:
        priorities = (
            ["Continue your current preparation routine; all measured areas are at or above 70%."]
            if measured
            else ["Complete a first practice activity to establish a measured baseline"]
        )
    return {
        "period": kind,
        "start": start.isoformat(), "end": (end - timedelta(days=1)).isoformat(),
        "score": score, "has_sufficient_activity": bool(measured),
        "score_methodology": [
            {
                "key": name,
                "label": label,
                "value": value,
                "weight": weight,
                "included": value is not None,
                "applied_weight": round(weight / sum(item[3] for item in measured) * 100, 1) if value is not None else 0,
                "observations": observation_counts[name],
            }
            for name, label, value, weight in components
        ],
        "metrics": {
            "dsa_attempted": dsa_attempted, "dsa_solved": dsa_solved, "dsa_submissions": coding_submissions,
            "coding_accuracy": coding_accuracy, "coding_history": coding_history,
            "learning_attempted": learning_attempted, "learning_solved": learning_solved,
            "learning_submissions": learning_submissions, "learning_accuracy": learning_accuracy,
            "learning_history": learning_history,
            "mock_interviews": len(mocks), "interview_answers": len(answers), "interview_performance": interview_score,
            "active_study_days": len(active_days), "time_spent_minutes": None,
            "tasks_total": len(tasks), "tasks_completed": sum(task.done for task in tasks), "task_completion": completion,
        },
        "areas": areas, "strongest_areas": list(reversed(areas[-2:])), "weakest_areas": areas[:2],
        "priorities": priorities[:3], "daily_activity": daily,
        "note": (
            "Study duration is not tracked. Older practice records contain only per-item summaries, "
            "so exact attempt timing is available only for activity recorded after event tracking was added."
        ),
    }


def performance_report(db: Session, user: User, kind: str, today: date, timezone_name: str = "UTC") -> dict:
    start = period_start(kind, today)
    report = _report(db, user, kind, start, today, timezone_name)
    previous_start_date = previous_start(kind, start)
    previous = _report(db, user, kind, previous_start_date, start - timedelta(days=1), timezone_name)
    report["comparison"] = {
        "previous_score": previous["score"],
        "score_change": report["score"] - previous["score"] if report["score"] is not None and previous["score"] is not None else None,
        "previous_period_has_activity": previous["has_sufficient_activity"],
        "previous_metrics": previous["metrics"],
    }
    if kind == "monthly":
        month_starts = []
        cursor = start
        for _ in range(5):
            cursor = previous_start("monthly", cursor)
            month_starts.append(cursor)
        month_starts.reverse()
        month_starts.append(start)
        report["trend"] = [
            {
                "period": month.strftime("%b %Y"),
                "start": month.isoformat(),
                "score": _report(
                    db,
                    user,
                    "monthly",
                    month,
                    min(today, period_end("monthly", month) - timedelta(days=1)),
                    timezone_name,
                )["score"],
            }
            for month in month_starts
        ]
    return report


def plan_templates(report: dict) -> list[str]:
    priorities = report["priorities"]
    if report["period"] == "weekly":
        return [f"Weekly focus: {priority}" for priority in priorities]
    return [f"Monthly roadmap: {priority}" for priority in priorities]
