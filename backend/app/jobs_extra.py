import html
import ipaddress
import json
import re
import socket
from typing import Literal
from urllib.parse import urlparse
import httpx
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import String, Text, select
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app.db import Base, get_db
from app.llm import LLMError, complete_chat
from app.models import JobApplication, ResumeChunk, User
from app.security import get_current_user
from app.profile_extra import profile_summary

router = APIRouter(prefix="/api/jobs")


class JobDetail(Base):
    __tablename__ = "job_details"

    id: Mapped[int] = mapped_column(primary_key=True)
    job_id: Mapped[int] = mapped_column(unique=True, index=True)
    url: Mapped[str] = mapped_column(String(500), default="")
    description: Mapped[str] = mapped_column(Text, default="")
    analysis: Mapped[str] = mapped_column(Text, default="")


COACH_CHAT_PROMPT = """You are a friendly, honest career coach helping an entry-level candidate get one specific job.
Answer the candidate's question in short, clear steps. Be specific: name the tools, projects and learning resources to use.
Use the job description, the candidate's profile and resume, and the gaps below. Never invent facts about the candidate. If something is missing from their profile, say what they should add.

Company: {company}
Role: {role}

Job description:
{job}

Candidate:
{candidate}

Gaps and steps found by the match:
{plan}"""


class ChatMsg(BaseModel):
    role: Literal["user", "assistant"]
    content: str = Field(min_length=1, max_length=2000)


class CoachChatIn(BaseModel):
    message: str = Field(min_length=1, max_length=1000)
    history: list[ChatMsg] = Field(default_factory=list, max_length=12)


def _ask_text(messages: list[dict]) -> str:
    try:
        reply = complete_chat(messages).strip()
    except LLMError as exc:
        raise JobAIError(str(exc)) from exc
    if not reply:
        raise JobAIError("The model didn't answer. Try again.")
    return reply


class JobAIError(Exception):
    """A message that is safe to show the user."""


ANALYZE_PROMPT = """You are an honest career coach helping an entry-level candidate.
Compare the resume with the job description. Never invent experience the resume does not show.
Return ONLY a JSON object with these keys:
- "requirements": list of 8 to 12 of the most important requirements from the job description. Each item is an object {{"requirement": short text, "met": true if the candidate's profile or resume clearly shows it, otherwise false}}. Be strict: "met" needs clear evidence.
- "match": integer from 0 to 100, your overall fit estimate
- "strengths": list of short strings, what already matches
- "gaps": list of short strings, what the job asks for that the resume lacks
- "steps_to_100": list of concrete actions the candidate can take to close the gaps (projects, skills, proof), most important first
- "interview_questions": list of 5 questions an interviewer for this role would likely ask

Company: {company}
Role: {role}

Job description:
{job}

Resume:
{resume}"""


COACH_PROMPT = """You are an honest career coach helping an entry-level candidate get hired for one specific job.
Use ONLY facts from the candidate's profile and resume. Never invent companies, dates, projects, numbers or skills the candidate does not have.
Return ONLY a JSON object with these keys:
- "how_to_get_job": list of concrete steps, most important first, to become a strong candidate for this job (what to learn, build and show)
- "skills_to_learn": list of skills this job asks for that the candidate lacks, each with a short hint on how to learn it
- "projects_to_build": list of 2 or 3 small projects that prove the missing skills
- "resume_draft": string, a complete plain-text resume tailored to this job with sections Summary, Skills, Projects, Experience, Education. Put the strongest matching items first. Where the candidate has no real example for something the job asks, write a placeholder in square brackets such as [add a project that uses Docker] instead of making one up.
- "cover_note": string, a short message of 4 to 5 lines to the recruiter for this job

Company: {company}
Role: {role}

Job description:
{job}

Candidate:
{candidate}"""


class ImportIn(BaseModel):
    company: str = Field(min_length=1, max_length=120)
    role: str = Field(min_length=1, max_length=120)
    url: str = Field(default="", max_length=500)
    description: str = Field(default="", max_length=20000)


class DescriptionIn(BaseModel):
    description: str = Field(min_length=1, max_length=20000)


def _is_public_url(url: str) -> bool:
    """True only for http(s) addresses that resolve to public internet addresses."""
    parsed = urlparse(url)
    if parsed.scheme not in ("http", "https") or not parsed.hostname:
        return False
    try:
        addresses = socket.getaddrinfo(parsed.hostname, None)
    except socket.gaierror:
        return False
    for info in addresses:
        ip = ipaddress.ip_address(info[4][0])
        # IPv6 translation addresses (64:ff9b::/96) and mapped IPv4 addresses carry a real IPv4 address.
        # Check that one, not the wrapper, which some networks mark as reserved.
        if ip.version == 6 and ip in ipaddress.ip_network("64:ff9b::/96"):
            ip = ipaddress.IPv4Address(int(ip) & 0xFFFFFFFF)
        elif ip.version == 6 and ip.ipv4_mapped is not None:
            ip = ip.ipv4_mapped
        if (
            ip.is_private
            or ip.is_loopback
            or ip.is_link_local
            or ip.is_multicast
            or ip.is_reserved
            or ip.is_unspecified
        ):
            return False
    return True


BROWSER_HEADERS = {
    "User-Agent": "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36",
    "Accept": "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
    "Accept-Language": "en-US,en;q=0.9",
}


def fetch_text(url: str) -> tuple[str, str]:
    """Downloads a job page and keeps its readable text.

    Returns (text, reason). The reason is "" when the text was read, otherwise it says why not,
    so the user knows whether to paste the description instead.
    """
    current = url
    try:
        with httpx.Client(timeout=15, headers=BROWSER_HEADERS) as client:
            # Follow redirects by hand, so every hop is checked against the public-address rule.
            for _ in range(5):
                if not _is_public_url(current):
                    return "", (
                        "The app blocked this link because the site resolves to an internal address "
                        "or could not be found. If you use a VPN or proxy, turn it off and try again."
                    )
                res = client.get(current, follow_redirects=False)
                if res.is_redirect and res.headers.get("location"):
                    current = str(res.url.join(res.headers["location"]))
                    continue
                if res.status_code >= 400:
                    return "", f"The site answered with an error ({res.status_code}). It may block automated reading."
                break
            else:
                return "", "The link redirects too many times."
    except httpx.HTTPError as exc:
        return "", f"The app could not reach the site ({type(exc).__name__})."
    if len(res.content) > 2_000_000:
        return "", "The page is too large to read."
    text = re.sub(r"(?is)<(script|style|noscript|svg).*?</\1>", " ", res.text)
    text = re.sub(r"(?s)<[^>]+>", " ", text)
    text = html.unescape(re.sub(r"\s+", " ", text)).strip()
    if len(text) < 30:
        return "", "The page has almost no readable text. It is probably loaded by JavaScript."
    return text[:8000], ""


def _ask_json(prompt: str) -> dict:
    try:
        content = complete_chat([{"role": "user", "content": prompt}], json_mode=True)
    except LLMError as exc:
        raise JobAIError(str(exc)) from exc
    try:
        data = json.loads(content)
    except json.JSONDecodeError as exc:
        raise JobAIError(
            "The model returned something that isn't valid JSON. Try again."
        ) from exc
    if not isinstance(data, dict):
        raise JobAIError("The model returned the wrong shape. Try again.")
    return data


def _texts(value) -> list[str]:
    if not isinstance(value, list):
        return []
    return [str(item).strip() for item in value if str(item).strip()][:12]


def _requirements(value) -> list[tuple[str, bool]]:
    if not isinstance(value, list):
        return []
    items = []
    for entry in value[:15]:
        if not isinstance(entry, dict):
            continue
        text = str(entry.get("requirement", "")).strip()
        if text:
            met = entry.get("met")
            items.append((text[:200], met is True or str(met).lower() == "true"))
    return items


def analyse(company: str, role: str, resume: str, description: str) -> dict:
    data = _ask_json(
        ANALYZE_PROMPT.format(
            company=company,
            role=role,
            job=description[:5000],
            resume=resume[:6000],
        )
    )
    requirements = _requirements(data.get("requirements"))
    if requirements:
        # The score is counted here from the checklist, so the model can't just repeat one number.
        met = sum(1 for _, ok in requirements if ok)
        match = round(100 * met / len(requirements))
    else:
        try:
            match = max(
                0, min(100, int(round(float(str(data.get("match", 0)).strip(" %")))))
            )
        except (TypeError, ValueError):
            raise JobAIError("The model didn't return a match score. Try again.")
    return {
        "match": match,
        "requirements": [{"requirement": r, "met": ok} for r, ok in requirements],
        "strengths": _texts(data.get("strengths")),
        "gaps": _texts(data.get("gaps")),
        "steps_to_100": _texts(data.get("steps_to_100")),
        "interview_questions": _texts(data.get("interview_questions")),
    }


def _owned_job(db: DBSession, job_id: int, user: User) -> JobApplication:
    job = db.get(JobApplication, job_id)
    if job is None or job.user_id != user.id:
        raise HTTPException(status_code=404, detail="Job not found")
    return job


def _detail_for(db: DBSession, job_id: int) -> JobDetail | None:
    return db.scalar(select(JobDetail).where(JobDetail.job_id == job_id))


def _resume_text(db: DBSession, user_id: int) -> str:
    return "\n".join(
        db.scalars(
            select(ResumeChunk.text)
            .where(ResumeChunk.user_id == user_id)
            .order_by(ResumeChunk.id)
        ).all()
    )


def _candidate_text(db: DBSession, user_id: int) -> str:
    """What the AI reads about the candidate: profile details first, then the resume."""
    parts = []
    profile = profile_summary(db, user_id)
    if profile:
        parts.append("PROFILE\n" + profile)
    parts.append("RESUME\n" + _resume_text(db, user_id))
    return "\n\n".join(parts)


@router.post("/import", status_code=201)
def import_job(
    body: ImportIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    url = body.url.strip()
    description = body.description.strip()
    fetched = False
    fetch_error = ""
    if url and not description:
        description, fetch_error = fetch_text(url)
        fetched = bool(description)
        if fetch_error:
            print(f"[jobs] could not read the job link: {fetch_error}")

    job = JobApplication(
        user_id=user.id,
        company=body.company.strip(),
        role=body.role.strip(),
        status="saved",
    )
    db.add(job)
    db.flush()
    detail = JobDetail(job_id=job.id, url=url, description=description, analysis="")
    db.add(detail)

    # Run the match right away when we have both a job description and a resume.
    # If the local AI is off, the job is still saved and you can press Analyze later.
    resume = _resume_text(db, user.id)
    if description and resume.strip():
        try:
            analysis = analyse(
                job.company, job.role, _candidate_text(db, user.id), description
            )
            detail.analysis = json.dumps(analysis)
            job.match_score = analysis["match"]
        except JobAIError:
            pass

    db.commit()
    db.refresh(job)
    return {
        "id": job.id,
        "company": job.company,
        "role": job.role,
        "status": job.status,
        "match_score": job.match_score,
        "url": url,
        "has_description": bool(description),
        "fetched": fetched,
        "fetch_error": fetch_error,
    }


@router.get("/{job_id}/detail")
def job_detail(
    job_id: int, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)
):
    job = _owned_job(db, job_id, user)
    detail = _detail_for(db, job.id)
    return {
        "url": detail.url if detail else "",
        "description": detail.description if detail else "",
        "analysis": json.loads(detail.analysis) if detail and detail.analysis else None,
    }


@router.patch("/{job_id}/description")
def set_description(
    job_id: int,
    body: DescriptionIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    job = _owned_job(db, job_id, user)
    detail = _detail_for(db, job.id)
    if detail is None:
        detail = JobDetail(job_id=job.id, url="", description="", analysis="")
        db.add(detail)
    detail.description = body.description.strip()
    detail.analysis = ""
    db.commit()
    return {"ok": True}


@router.post("/{job_id}/analyze")
def analyze_job(
    job_id: int, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)
):
    job = _owned_job(db, job_id, user)
    detail = _detail_for(db, job.id)
    if detail is None or not detail.description.strip():
        raise HTTPException(
            status_code=400,
            detail="Add the job description first: paste it, or use a link the app can read.",
        )

    resume = _resume_text(db, user.id)
    if not resume.strip():
        raise HTTPException(
            status_code=404, detail="Upload your resume in the Resume lab first."
        )

    try:
        analysis = analyse(
            job.company, job.role, _candidate_text(db, user.id), detail.description
        )
    except JobAIError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    detail.analysis = json.dumps(analysis)
    job.match_score = analysis["match"]
    db.commit()
    return analysis


@router.post("/{job_id}/coach")
def coach_job(
    job_id: int, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)
):
    job = _owned_job(db, job_id, user)
    detail = _detail_for(db, job.id)
    if detail is None or not detail.description.strip():
        raise HTTPException(
            status_code=400,
            detail="Add the job description first: paste it, or use a link the app can read.",
        )
    if not _resume_text(db, user.id).strip() and not profile_summary(db, user.id):
        raise HTTPException(
            status_code=404,
            detail="Add your details in Profile or upload your resume first.",
        )

    try:
        data = _ask_json(
            COACH_PROMPT.format(
                company=job.company,
                role=job.role,
                job=detail.description[:5000],
                candidate=_candidate_text(db, user.id)[:7000],
            )
        )
    except JobAIError as exc:
        raise HTTPException(status_code=502, detail=str(exc))

    draft = data.get("resume_draft")
    cover = data.get("cover_note")
    return {
        "how_to_get_job": _texts(data.get("how_to_get_job")),
        "skills_to_learn": _texts(data.get("skills_to_learn")),
        "projects_to_build": _texts(data.get("projects_to_build")),
        "resume_draft": draft.strip()[:8000] if isinstance(draft, str) else "",
        "cover_note": cover.strip()[:1500] if isinstance(cover, str) else "",
    }


@router.post("/{job_id}/chat")
def coach_chat(
    job_id: int,
    body: CoachChatIn,
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    job = _owned_job(db, job_id, user)
    detail = _detail_for(db, job.id)
    if detail is None or not detail.description.strip():
        raise HTTPException(
            status_code=400,
            detail="Add the job description first: paste it, or use a link the app can read.",
        )
    analysis = json.loads(detail.analysis) if detail.analysis else {}
    plan = (
        "Gaps: "
        + "; ".join(analysis.get("gaps", []))
        + "\nSteps: "
        + "; ".join(analysis.get("steps_to_100", []))
    )
    system = COACH_CHAT_PROMPT.format(
        company=job.company,
        role=job.role,
        job=detail.description[:4000],
        candidate=_candidate_text(db, user.id)[:6000],
        plan=plan[:2000],
    )
    messages = [{"role": "system", "content": system}]
    messages += [m.model_dump() for m in body.history]
    messages.append({"role": "user", "content": body.message})
    try:
        reply = _ask_text(messages)
    except JobAIError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    return {"reply": reply[:4000]}