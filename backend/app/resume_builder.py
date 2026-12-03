"""Resume builder (ATS-friendly templates and AI fixes) and PDF resume upload."""

import io
from typing import Literal

from fastapi import APIRouter, Depends, File, HTTPException, UploadFile
from pydantic import BaseModel, Field
from pypdf import PdfReader
from sqlalchemy import Text, select
from sqlalchemy.orm import Mapped, Session as DBSession, mapped_column

from app.db import Base, get_db
from app.llm import LLMError, complete_chat
from app.models import User
from app.resume import store_resume
from app.security import get_current_user

router = APIRouter(prefix="/api")

MAX_PDF_BYTES = 5 * 1024 * 1024
FIX_PROMPT = """You are an honest resume coach for a fresh graduate.
Rewrite the resume section below so it is clear and ATS-friendly.
Rules:
- Use ONLY facts that are in the text. Never invent companies, tools, numbers or results.
- Start each bullet with a strong action verb. Keep each bullet to one line.
- Where a number would strengthen a point but the text has none, add a placeholder in square brackets, such as [number of users], instead of making one up.
- Plain text only. No tables, no emojis, no markdown headings.
- Also follow this instruction from the user: {instruction}
- Return ONLY the rewritten section.

Section: {section}

Text:
{text}"""


class ResumeDraft(Base):
    __tablename__ = "resume_drafts"

    id: Mapped[int] = mapped_column(primary_key=True)
    user_id: Mapped[int] = mapped_column(unique=True, index=True)
    data: Mapped[str] = mapped_column(Text, default="")


class EducationIn(BaseModel):
    school: str = Field(default="", max_length=200)
    degree: str = Field(default="", max_length=200)
    year: str = Field(default="", max_length=40)
    details: str = Field(default="", max_length=1000)


class ExperienceIn(BaseModel):
    company: str = Field(default="", max_length=200)
    role: str = Field(default="", max_length=200)
    dates: str = Field(default="", max_length=80)
    bullets: str = Field(default="", max_length=3000)


class ProjectIn(BaseModel):
    name: str = Field(default="", max_length=200)
    tech: str = Field(default="", max_length=300)
    bullets: str = Field(default="", max_length=3000)


class CertificationIn(BaseModel):
    name: str = Field(default="", max_length=200)
    issuer: str = Field(default="", max_length=200)
    date: str = Field(default="", max_length=40)


SectionName = Literal[
    "summary", "experience", "projects", "education", "skills", "certifications", "achievements", "links"
]
DEFAULT_ORDER: list[str] = [
    "summary", "experience", "projects", "skills", "education", "certifications", "achievements", "links",
]


class ResumeData(BaseModel):
    # Role template id (for example "software-engineer") and visual style. Both are layout only.
    template: str = Field(default="software-engineer", max_length=40)
    style: Literal["classic", "clean", "compact"] = "classic"
    name: str = Field(default="", max_length=120)
    email: str = Field(default="", max_length=200)
    phone: str = Field(default="", max_length=60)
    links: str = Field(default="", max_length=300)
    summary: str = Field(default="", max_length=1000)
    education: list[EducationIn] = Field(default_factory=list, max_length=6)
    experience: list[ExperienceIn] = Field(default_factory=list, max_length=8)
    projects: list[ProjectIn] = Field(default_factory=list, max_length=8)
    certifications: list[CertificationIn] = Field(default_factory=list, max_length=8)
    skills: str = Field(default="", max_length=1000)
    achievements: str = Field(default="", max_length=2000)
    relevant_links: str = Field(default="", max_length=1000)
    order: list[SectionName] = Field(default_factory=lambda: list(DEFAULT_ORDER), max_length=8)


class FixIn(BaseModel):
    section: Literal["summary", "experience", "projects", "achievements"]
    text: str = Field(min_length=1, max_length=3000)
    instruction: str = Field(default="Make it ATS-friendly and clearer.", max_length=300)


def _load(db: DBSession, user_id: int) -> ResumeData:
    row = db.scalar(select(ResumeDraft).where(ResumeDraft.user_id == user_id))
    if row is None or not row.data:
        return ResumeData()
    return ResumeData.model_validate_json(row.data)


def _bullets(text: str) -> list[str]:
    return [line.strip().lstrip("-•* ").strip() for line in text.splitlines() if line.strip()]


def to_plain_text(d: ResumeData) -> str:
    """Plain text with standard headings: the format ATS software reads most reliably."""
    lines: list[str] = []
    if d.name:
        lines.append(d.name)
    contact = " | ".join(x for x in [d.email, d.phone, d.links] if x)
    if contact:
        lines.append(contact)
    if d.summary.strip():
        lines += ["", "SUMMARY", d.summary.strip()]
    if d.experience:
        lines += ["", "EXPERIENCE"]
        for e in d.experience:
            head = " | ".join(x for x in [e.role, e.company, e.dates] if x)
            if head:
                lines.append(head)
            lines += [f"- {b}" for b in _bullets(e.bullets)]
    if d.projects:
        lines += ["", "PROJECTS"]
        for p in d.projects:
            head = p.name + (f" ({p.tech})" if p.tech else "") if p.name else p.tech
            if head:
                lines.append(head)
            lines += [f"- {b}" for b in _bullets(p.bullets)]
    if d.education:
        lines += ["", "EDUCATION"]
        for e in d.education:
            head = " | ".join(x for x in [e.degree, e.school, e.year] if x)
            if head:
                lines.append(head)
            if e.details.strip():
                lines.append(e.details.strip())
    if d.certifications:
        lines += ["", "CERTIFICATIONS"]
        for c in d.certifications:
            line = " | ".join(x for x in [c.name, c.issuer, c.date] if x)
            if line:
                lines.append(line)
    if d.skills.strip():
        lines += ["", "SKILLS", d.skills.strip()]
    if d.achievements.strip():
        lines += ["", "ACHIEVEMENTS"] + [f"- {b}" for b in _bullets(d.achievements)]
    if d.relevant_links.strip():
        lines += ["", "LINKS"] + [line.strip() for line in d.relevant_links.splitlines() if line.strip()]
    return "\n".join(lines).strip()


def _ask_plain(prompt: str) -> str:
    try:
        reply = complete_chat([{"role": "user", "content": prompt}]).strip()
    except LLMError as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    if not reply:
        raise HTTPException(status_code=502, detail="The model didn't return a rewrite. Try again.")
    return reply


@router.get("/resume-builder", response_model=ResumeData)
def get_builder(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    return _load(db, user.id)


@router.patch("/resume-builder", response_model=ResumeData)
def save_builder(body: ResumeData, user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    row = db.scalar(select(ResumeDraft).where(ResumeDraft.user_id == user.id))
    if row is None:
        row = ResumeDraft(user_id=user.id)
        db.add(row)
    row.data = body.model_dump_json()
    db.commit()
    return body


@router.post("/resume-builder/fix")
def fix_section(body: FixIn, user: User = Depends(get_current_user)):
    prompt = FIX_PROMPT.format(instruction=body.instruction, section=body.section, text=body.text)
    return {"text": _ask_plain(prompt)[:3000]}


@router.post("/resume-builder/use", status_code=201)
def use_as_resume(user: User = Depends(get_current_user), db: DBSession = Depends(get_db)):
    text = to_plain_text(_load(db, user.id))
    if len(text) < 20:
        raise HTTPException(status_code=400, detail="Fill in your resume first.")
    count = store_resume(db, user.id, text)
    return {"chunks": count, "text": text}


@router.post("/resume/pdf", status_code=201)
async def upload_pdf(
    file: UploadFile = File(...),
    user: User = Depends(get_current_user),
    db: DBSession = Depends(get_db),
):
    if not (file.filename or "").lower().endswith(".pdf"):
        raise HTTPException(status_code=400, detail="Upload a PDF file.")
    data = await file.read()
    if len(data) > MAX_PDF_BYTES:
        raise HTTPException(status_code=413, detail="The PDF is larger than 5 MB.")
    try:
        reader = PdfReader(io.BytesIO(data))
        text = "\n".join((page.extract_text() or "") for page in reader.pages).strip()
    except Exception as exc:  # pypdf raises several error types for broken files
        raise HTTPException(status_code=422, detail="This PDF can't be read. Try exporting it again.") from exc
    if len(text) < 20:
        raise HTTPException(
            status_code=422,
            detail="No readable text found. If the PDF is a scan or an image, paste the text instead.",
        )
    count = store_resume(db, user.id, text[:20000])
    return {"chunks": count, "characters": len(text)}