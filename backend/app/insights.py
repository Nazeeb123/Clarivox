"""Per-topic feedback: where the user stands, what to improve and what to practise next.

Built from the user's own scored answers. The AI writes the wording; if it is unavailable,
the same facts are turned into plain rule-based tips so the page never breaks.
"""

import json
import re
from collections import defaultdict
from datetime import date, datetime, timedelta, timezone

from fastapi import APIRouter, Depends, HTTPException, Query
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session as DBSession

from app import gemini_client, openrouter_client
from app.challenges import overview_router
from app.coding import load_problems
from app.db import get_db
from app.models import Answer, DailyPlanRecord, InterviewSession, PlanTask, ResumeChunk, User, utcnow
from app.performance import performance_report, plan_templates
from app.llm import LLMError, complete_chat
from app.practice import FUNDAMENTAL_SECTIONS, _oa_bank, summary as practice_summary
from app.profile_extra import UserProfile
from app.progress import WEAK_BELOW, build_progress, timezone_for_name
from app.questions import topic_names
from app.security import get_current_user

router = APIRouter(prefix="/api/progress")


class DailyPlanRequest(BaseModel):
    day: date = Field(default_factory=date.today)
    timezone: str = "UTC"
    force_refresh: bool = False


class PeriodPlanRequest(BaseModel):
    timezone: str = "UTC"


@router.post("/{period}/plan")
def create_period_plan(
    period: str,
    body: PeriodPlanRequest | None = None,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """Create deterministic, editable plan tasks from measured priorities only."""
    if period not in {"weekly", "monthly"}:
        raise HTTPException(status_code=404, detail="Plan period must be weekly or monthly")
    body = body or PeriodPlanRequest()
    try:
        zone = timezone_for_name(body.timezone)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    today = datetime.now(zone).date()
    report = performance_report(db, user, period, today, body.timezone)
    # The plan starts on the day it is created and runs for the full period.
    period_begin = date.fromisoformat(report["start"])
    start = today
    end = today + timedelta(days=6 if period == "weekly" else 29)
    existing = db.scalars(
        select(PlanTask).where(
            PlanTask.user_id == user.id,
            PlanTask.period_type == period,
            PlanTask.period_start >= period_begin,
            PlanTask.archived.is_(False),
        )
    ).all()
    if existing:
        period_tasks = db.scalars(
            select(PlanTask).where(
                PlanTask.user_id == user.id,
                PlanTask.period_start >= period_begin,
                PlanTask.archived.is_(False),
            ).order_by(PlanTask.day, PlanTask.id)
        ).all()
        return {"created": False, "tasks": [_task_payload(task) for task in period_tasks], "report": report}
    templates = plan_templates(report)
    tasks = []
    for index, text_value in enumerate(templates):
        scheduled = start + timedelta(days=index * (2 if period == "weekly" else 7))
        goal = PlanTask(
            user_id=user.id,
            day=scheduled.isoformat(),
            text=text_value[:300],
            done=False,
            period_type=period,
            period_start=start,
            archived=False,
        )
        db.add(goal)
        db.flush()
        if period == "weekly":
            offsets = (0, 3)
            for offset, action in zip(offsets, ("Practice", "Review")):
                db.add(PlanTask(
                    user_id=user.id,
                    day=(start + timedelta(days=offset)).isoformat(),
                    text=f"{action}: {text_value.removeprefix('Weekly focus: ')}",
                    done=False,
                    period_type="daily",
                    period_start=start,
                    archived=False,
                    parent_task_id=goal.id,
                ))
        else:
            month_end = end + timedelta(days=1)
            week_count = ((month_end - start).days + 6) // 7
            for week in range(week_count):
                week_start = start + timedelta(days=week * 7)
                weekly_goal = PlanTask(
                    user_id=user.id,
                    day=week_start.isoformat(),
                    text=f"Week {week + 1}: {text_value.removeprefix('Monthly roadmap: ')}",
                    done=False,
                    period_type="weekly",
                    period_start=start,
                    archived=False,
                    parent_task_id=goal.id,
                )
                db.add(weekly_goal)
                db.flush()
                last_day = min(week_start + timedelta(days=6), month_end - timedelta(days=1))
                review_day = min(week_start + timedelta(days=3), last_day)
                for scheduled_day, action in ((week_start, "Practice"), (review_day, "Review")):
                    db.add(PlanTask(
                        user_id=user.id,
                        day=scheduled_day.isoformat(),
                        text=f"{action}: {text_value.removeprefix('Monthly roadmap: ')}",
                        done=False,
                        period_type="daily",
                        period_start=start,
                        archived=False,
                        parent_task_id=weekly_goal.id,
                    ))
        tasks.append(goal)
    db.commit()
    period_tasks = db.scalars(
        select(PlanTask).where(
            PlanTask.user_id == user.id,
            PlanTask.period_start >= period_begin,
            PlanTask.archived.is_(False),
        ).order_by(PlanTask.day, PlanTask.id)
    ).all()
    return {"created": True, "tasks": [_task_payload(task) for task in period_tasks], "report": report}


@router.post("/{period}/feedback")
def period_feedback(
    period: str,
    body: PeriodPlanRequest | None = None,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    """AI may explain deterministic data; it never supplies the metrics or score."""
    if period not in {"weekly", "monthly"}:
        raise HTTPException(status_code=404, detail="Review period must be weekly or monthly")
    body = body or PeriodPlanRequest()
    try:
        zone = timezone_for_name(body.timezone)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    report = performance_report(db, user, period, datetime.now(zone).date(), body.timezone)
    fallback = "Measured results are limited. " + " Next priority: ".join(report["priorities"])
    if not report["has_sufficient_activity"]:
        return {"source": "deterministic", "feedback": fallback}
    prompt = (
        f"Explain this verified {period} interview-preparation report in 3 short sentences. "
        "Do not invent scores, facts, or activities. Give practical next steps only.\n"
        + json.dumps({"score": report["score"], "metrics": report["metrics"], "priorities": report["priorities"]})
    )
    try:
        return {"source": "ai", "feedback": complete_chat([{"role": "user", "content": prompt}])[:1200]}
    except LLMError:
        return {"source": "deterministic", "feedback": fallback}


def _task_payload(task: PlanTask) -> dict:
    return {
        "id": task.id, "day": task.day, "text": task.text, "done": task.done,
        "period_type": task.period_type, "period_start": task.period_start.isoformat() if task.period_start else None,
        "completed_at": task.completed_at.isoformat() if task.completed_at else None,
        "archived": task.archived,
        "parent_task_id": task.parent_task_id,
    }


SAFE_SKILL_TAGS = (
    "Python", "Java", "JavaScript", "TypeScript", "C", "C++", "C#", "SQL",
    "PostgreSQL", "MySQL", "React", "Node.js", "FastAPI", "Django", "Spring Boot",
    "AWS", "Azure", "Docker", "Kubernetes", "Git", "REST APIs", "Machine Learning",
    "TensorFlow", "PyTorch", "HTML", "CSS",
)
SAFE_TARGET_ROLES = (
    "Software Engineer", "Backend Engineer", "Frontend Engineer", "Full Stack Developer",
    "Data Analyst", "Data Scientist", "DevOps Engineer", "QA Engineer", "Cloud Engineer",
    "Mobile Developer", "Machine Learning Engineer", "AI Engineer", "Cybersecurity Analyst",
    "Product Manager",
)


def _matching_tags(text: str, choices: tuple[str, ...]) -> list[str]:
    return [
        choice
        for choice in choices
        if re.search(rf"(?<![a-z0-9]){re.escape(choice.casefold())}(?![a-z0-9])", text.casefold())
    ]


SCHEMA = {
    "type": "object",
    "properties": {
        "overall": {"type": "string"},
        "topics": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "topic": {"type": "string"},
                    "summary": {"type": "string"},
                    "strengths": {"type": "array", "items": {"type": "string"}},
                    "improve": {"type": "array", "items": {"type": "string"}},
                    "practise_next": {"type": "string"},
                },
                "required": ["topic", "summary", "improve", "practise_next"],
            },
        },
    },
    "required": ["overall", "topics"],
}


def _answers_by_topic(db: DBSession, user: User) -> dict[str, list[dict]]:
    rows = db.execute(
        select(Answer.score, Answer.question, Answer.feedback, InterviewSession.topic)
        .join(InterviewSession, Answer.session_id == InterviewSession.id)
        .where(InterviewSession.user_id == user.id)
        .order_by(Answer.id)
    ).all()
    grouped: dict[str, list[dict]] = defaultdict(list)
    for score, question, feedback, topic in rows:
        grouped[topic].append({"score": score, "question": question[:200], "feedback": feedback[:300]})
    return grouped


def _rule_based(topic: str, average: float, answers: list[dict]) -> dict:
    weakest = sorted(answers, key=lambda a: a["score"])[:2]
    improve = [f"Redo this question with a clear structure: {a['question']}" for a in weakest]
    improve.append("Answer in three parts: the situation, what you did, and the result with a number.")
    if average >= WEAK_BELOW:
        summary = f"You average {average}/10 on {topic}. That is a solid base; tighten your answers to go higher."
    else:
        summary = f"You average {average}/10 on {topic}, below {WEAK_BELOW:g}. Focus here before other topics."
    return {
        "topic": topic,
        "summary": summary,
        "strengths": [],
        "improve": improve,
        "practise_next": f"Do two more {topic} questions and aim for 7/10 or higher.",
    }


def _prompt(stats: list[dict]) -> str:
    lines = []
    for t in stats:
        lines.append(f"Topic: {t['topic']} | average {t['average']}/10 | answers {t['answers']}")
        for a in t["weakest"]:
            lines.append(f"  - scored {a['score']}/10 on: {a['question']} | feedback: {a['feedback']}")
    return (
        "You are a friendly interview coach. For each topic below, using ONLY the data given, return:\n"
        "- summary: two short sentences on where the candidate stands, citing the scores\n"
        "- strengths: up to two things they already do well (empty list if nothing clear)\n"
        "- improve: two to four concrete steps to get better on this topic\n"
        "- practise_next: one specific thing to practise next\n"
        "Also return overall: two sentences on the candidate's next priority.\n"
        "Keep the topic names exactly as given.\n\n" + "\n".join(lines)
    )


def _repeated_feedback(grouped: dict[str, list[dict]]) -> list[dict]:
    feedback: dict[str, dict] = {}
    for topic, answers in grouped.items():
        for answer in answers:
            text = " ".join(str(answer.get("feedback", "")).split())
            if not text or answer["score"] >= WEAK_BELOW:
                continue
            key = text.casefold()
            entry = feedback.setdefault(key, {"feedback": text, "count": 0, "topics": set()})
            entry["count"] += 1
            entry["topics"].add(topic)
    repeated = [
        {
            "feedback": item["feedback"],
            "count": item["count"],
            "topics": sorted(item["topics"]),
        }
        for item in feedback.values()
        if item["count"] > 1
    ]
    return sorted(repeated, key=lambda item: (-item["count"], item["feedback"]))[:3]


@router.get("/insights")
def insights(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    progress = build_progress(db, user)
    grouped = _answers_by_topic(db, user)
    if not progress["topics"]:
        return {
            "overall": "Answer a few interview questions and your feedback will appear here.",
            "topics": [],
            "repeated_feedback": [],
        }

    stats = []
    for t in progress["topics"]:
        answers = grouped.get(t["topic"], [])
        weakest = sorted(answers, key=lambda a: a["score"])[:2]
        stats.append({"topic": t["topic"], "average": t["average"], "answers": t["answers"], "weakest": weakest})

    fallback = {
        "overall": "Focus first on the topics below WEAK_BELOW, then keep practising the rest.".replace(
            "WEAK_BELOW", f"{WEAK_BELOW:g}/10"
        ),
        "topics": [_rule_based(s["topic"], s["average"], grouped.get(s["topic"], [])) for s in stats],
        "repeated_feedback": _repeated_feedback(grouped),
    }
    try:
        result = gemini_client.generate_json(_prompt(stats), SCHEMA)
    except Exception:
        return fallback

    by_topic = {str(t.get("topic", "")): t for t in result.get("topics", []) if isinstance(t, dict)}
    topics = []
    for s in stats:
        item = by_topic.get(s["topic"])
        if item is None:
            topics.append(_rule_based(s["topic"], s["average"], grouped.get(s["topic"], [])))
        else:
            topics.append({
                "topic": s["topic"],
                "summary": str(item.get("summary", "")),
                "strengths": [str(x) for x in item.get("strengths", [])][:2],
                "improve": [str(x) for x in item.get("improve", [])][:4],
                "practise_next": str(item.get("practise_next", "")),
            })
    return {
        "overall": str(result.get("overall", fallback["overall"])),
        "topics": topics,
        "repeated_feedback": _repeated_feedback(grouped),
    }


@router.get("/{period}")
def period_review(
    period: str,
    today: date | None = None,
    timezone_name: str = Query("UTC", alias="timezone"),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if period not in {"weekly", "monthly"}:
        raise HTTPException(status_code=404, detail="Review period must be weekly or monthly")
    try:
        zone = timezone_for_name(timezone_name)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return performance_report(db, user, period, today or datetime.now(zone).date(), timezone_name)


def _daily_plan_payload(record: DailyPlanRecord) -> dict:
    return {
        "day": record.day.isoformat(),
        "recommendations": json.loads(record.recommendations_json),
        "message": record.message,
        "generated_at": record.generated_at.isoformat(),
    }


def _daily_plan_topics(record: DailyPlanRecord) -> dict:
    return {
        "day": record.day.isoformat(),
        "recommendations": [
            {"area": item.get("area"), "topic": item.get("topic")}
            for item in json.loads(record.recommendations_json)
            if isinstance(item, dict)
        ],
    }


def _generate_daily_plan_json(prompt: str, schema: dict) -> dict:
    if gemini_client.enabled():
        return gemini_client.generate_json(prompt, schema)
    if not openrouter_client.enabled():
        raise gemini_client.GeminiError("Configure Gemini or OpenRouter credentials for daily plans.")
    try:
        content = openrouter_client.complete(
            [
                {"role": "system", "content": "Return one JSON object matching the supplied schema."},
                {"role": "user", "content": f"{prompt}\n\nJSON schema:\n{json.dumps(schema)}"},
            ],
            json_mode=True,
        )
        result = json.loads(content)
    except openrouter_client.OpenRouterError as exc:
        raise gemini_client.GeminiError(str(exc)) from exc
    except json.JSONDecodeError as exc:
        raise gemini_client.GeminiError("OpenRouter returned invalid JSON for the daily plan.") from exc
    if not isinstance(result, dict):
        raise gemini_client.GeminiError("OpenRouter returned the wrong daily-plan response shape.")
    return result


@overview_router.post("/daily-plan")
def daily_plan(
    body: DailyPlanRequest | None = None,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    body = body or DailyPlanRequest()
    try:
        timezone_for_name(body.timezone)
    except ValueError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    existing_plan = db.scalar(
        select(DailyPlanRecord).where(
            DailyPlanRecord.user_id == user.id,
            DailyPlanRecord.day == body.day,
        )
    )
    if existing_plan and not body.force_refresh:
        return _daily_plan_payload(existing_plan)

    progress = build_progress(db, user, today=body.day, timezone_name=body.timezone)
    practice = practice_summary(user=user, db=db)
    profile = db.scalar(select(UserProfile).where(UserProfile.user_id == user.id))
    resume_chunks = db.scalars(
        select(ResumeChunk.text)
        .where(ResumeChunk.user_id == user.id)
        .order_by(ResumeChunk.id)
    ).all()
    resume_text = "\n".join(resume_chunks)
    safe_resume_skills = _matching_tags(resume_text, SAFE_SKILL_TAGS)
    goals = {
        "target_roles": [
            role
            for role in SAFE_TARGET_ROLES
            if role.casefold() in {
                value.strip().casefold()
                for value in (profile.target_roles if profile else "").split(",")
            }
        ],
        "skills": sorted(set(safe_resume_skills + _matching_tags(
            profile.skills if profile else "",
            SAFE_SKILL_TAGS,
        ))),
    }
    has_history = bool(
        progress["total_answers"]
        or progress["mock_interviews"]
        or practice["code"]["attempted"]
        or practice["fundamentals"]["attempted"]
        or practice["oa"]["attempted"]
        or safe_resume_skills
    )
    if not has_history and not any(goals.values()):
        return {
            "recommendations": [],
            "day": body.day.isoformat(),
            "message": "Add a target role, upload your resume, or complete a practice activity to get a personalized mission.",
            "generated_at": datetime.now(timezone.utc).isoformat(),
        }

    bank = _oa_bank()
    topic_options = {
        "coding": sorted({
            str(problem.get("topic", "")).strip()
            for problem in load_problems().values()
            if str(problem.get("topic", "")).strip()
        }),
        "fundamentals": sorted({
            str(item.get("topic", "")).strip()
            for item in bank.values()
            if item.get("section") in FUNDAMENTAL_SECTIONS and str(item.get("topic", "")).strip()
        }),
        "aptitude": sorted({
            str(item.get("topic", "")).strip()
            for item in bank.values()
            if item.get("section") not in FUNDAMENTAL_SECTIONS and str(item.get("topic", "")).strip()
        }),
        "interview": topic_names(),
    }
    allowed_areas = [area for area, topics in topic_options.items() if topics]
    activity = {
        "plan_day": body.day.isoformat(),
        "goals": goals,
        "resume_skill_tags": safe_resume_skills,
        "interview_topics": progress["topics"],
        "coding": practice["code"],
        "fundamentals": practice["fundamentals"]["by_section"],
        "aptitude_and_reasoning": practice["oa"]["by_topic"],
        "available_topics_by_area": {area: topic_options[area] for area in allowed_areas},
    }
    recent_records = db.scalars(
        select(DailyPlanRecord)
        .where(
            DailyPlanRecord.user_id == user.id,
            DailyPlanRecord.day < body.day,
            DailyPlanRecord.day >= body.day - timedelta(days=7),
        )
        .order_by(DailyPlanRecord.day.desc())
        .limit(7)
    ).all()
    recent_plans = [_daily_plan_topics(record) for record in recent_records]
    if existing_plan:
        recent_plans.insert(0, _daily_plan_topics(existing_plan))
    activity["recent_daily_plans"] = recent_plans
    prompt = (
        "Create one focused, practical skill-improvement plan for the specified day with at most three "
        "recommendations. Use only the non-identifying resume skill tags, target-role categories, and "
        "aggregate practice results provided. Raw resume text and personal answers are intentionally "
        "excluded. Prioritize verified weak "
        "areas. If an area has no recorded performance, do not claim it is weak. Never invent skills, "
        "scores, projects, goals, deadlines, or resume facts. Every area/topic must exactly match "
        "available_topics_by_area. Do not give a generic 'complete a mock interview' recommendation; "
        "interview practice, if useful, must name a specific skill or resume-backed topic. Use "
        "recent_daily_plans to avoid repeating the same plan: a persistent weak topic may recur, but "
        "prefer new topics or practice actions where available, and do not return the same set of "
        "area/topic recommendations as the latest plan. Return only JSON shaped as "
        '{"recommendations":[{"area":"...","topic":"...","title":"...","reason":"..."}]}.\n\n'
        f"Available choices and user context as JSON:\n{json.dumps(activity, ensure_ascii=False)}"
    )
    section_by_topic = {
        str(item.get("topic", "")).casefold(): str(item.get("section", ""))
        for item in bank.values()
        if item.get("section") in FUNDAMENTAL_SECTIONS
    }
    recommendations = None
    validation_error = ""
    topic_schema = {
        "type": "object",
        "properties": {
            "recommendations": {
                "type": "array",
                "items": {
                    "type": "object",
                    "properties": {
                        "area": {"type": "string", "enum": allowed_areas},
                        "topic": {
                            "type": "string",
                            "enum": sorted({topic for topics in topic_options.values() for topic in topics}),
                        },
                        "title": {"type": "string"},
                        "reason": {"type": "string"},
                    },
                    "required": ["area", "topic", "title", "reason"],
                },
            }
        },
        "required": ["recommendations"],
    }
    for generation_attempt in range(2):
        try:
            result = _generate_daily_plan_json(prompt, topic_schema)
        except gemini_client.GeminiError as exc:
            raise HTTPException(status_code=503, detail="Gemini and OpenRouter are unavailable or out of quota.") from exc

        raw_recommendations = result.get("recommendations")
        if not isinstance(raw_recommendations, list):
            validation_error = "Return a JSON object with a recommendations array."
        else:
            candidate_recommendations = []
            seen: set[tuple[str, str]] = set()
            validation_error = ""
            for item in raw_recommendations[:3]:
                if not isinstance(item, dict):
                    validation_error = "Each recommendation must be a JSON object."
                    break
                area_value = item.get("area")
                topic_value = item.get("topic")
                title = item.get("title")
                reason = item.get("reason")
                if not all(
                    isinstance(value, str) and value.strip()
                    for value in (area_value, topic_value, title, reason)
                ):
                    validation_error = "Each recommendation needs non-empty area, topic, title, and reason strings."
                    break
                area = next(
                    (available for available in topic_options if available.casefold() == area_value.strip().casefold()),
                    None,
                )
                if area is None:
                    validation_error = f"Unsupported area {area_value!r}; choose from {allowed_areas}."
                    break
                canonical_topic = next(
                    (
                        available
                        for available in topic_options[area]
                        if available.casefold() == topic_value.strip().casefold()
                    ),
                    None,
                )
                if canonical_topic is None:
                    validation_error = (
                        f"Topic {topic_value!r} is not available in area {area!r}; "
                        f"choose an exact topic from {topic_options[area]}."
                    )
                    break
                key = (area, canonical_topic.casefold())
                if key in seen:
                    continue
                seen.add(key)
                recommendation = {
                    "area": area,
                    "topic": canonical_topic,
                    "title": title.strip()[:140],
                    "reason": reason.strip()[:240],
                }
                if area == "fundamentals":
                    recommendation["section"] = section_by_topic.get(canonical_topic.casefold(), "")
                candidate_recommendations.append(recommendation)
            if not validation_error:
                recommendations = candidate_recommendations

        if recommendations is not None:
            break
        if generation_attempt == 0:
            prompt += (
                "\n\nYour previous response was rejected: "
                f"{validation_error} Return a corrected JSON response using only the supplied exact choices."
            )

    if recommendations is None:
        raise HTTPException(
            status_code=502,
            detail=f"The AI could not create a valid daily plan: {validation_error}",
        )

    if recent_plans and recommendations:
        latest_topics = {
            (item.get("area"), item.get("topic", "").casefold())
            for item in recent_plans[0]["recommendations"]
            if isinstance(item, dict)
        }
        current_topics = {(item["area"], item["topic"].casefold()) for item in recommendations}
        if current_topics == latest_topics:
            raise HTTPException(
                status_code=502,
                detail="The AI repeated the previous plan. Refresh to generate a different plan.",
            )

    message = "" if recommendations else "No focused recommendation was generated from the available history."
    generated_at = datetime.now(timezone.utc)
    if existing_plan:
        existing_plan.recommendations_json = json.dumps(recommendations, ensure_ascii=False)
        existing_plan.message = message
        existing_plan.generated_at = generated_at
        record = existing_plan
    else:
        record = DailyPlanRecord(
            user_id=user.id,
            day=body.day,
            recommendations_json=json.dumps(recommendations, ensure_ascii=False),
            message=message,
            generated_at=generated_at,
        )
        db.add(record)
    db.commit()
    db.refresh(record)
    return _daily_plan_payload(record)