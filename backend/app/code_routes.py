from typing import Literal

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app import coding, problem_gen, sandbox
from app.models import User
from app.security import get_current_user

router = APIRouter(prefix="/api/problems")


class RunIn(BaseModel):
    code: str = Field(min_length=1, max_length=20000)
    language: Literal["python", "java", "cpp"] = "python"


class GenerateIn(BaseModel):
    topic: str = Field(default="Arrays & Hashing", min_length=1, max_length=60)
    difficulty: str = Field(default="Medium", pattern="^(Easy|Medium|Hard)$")


def _require_code_execution() -> None:
    try:
        sandbox.require_code_execution_enabled()
    except sandbox.CodeExecutionUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc


def _find(problem_id: str) -> dict:
    problem = coding.load_problems().get(problem_id)
    if problem is None:
        raise HTTPException(status_code=404, detail="Problem not found")
    return problem


@router.get("")
def list_problems(user: User = Depends(get_current_user)):
    return [coding.summary(p) for p in coding.load_problems().values()]


@router.post("/generate")
def generate_problem(body: GenerateIn, user: User = Depends(get_current_user)):
    _require_code_execution()
    try:
        problem = problem_gen.generate_problem(body.topic, body.difficulty, set(coding.load_problems()))
    except sandbox.CodeExecutionUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except problem_gen.GenerationError as exc:
        raise HTTPException(status_code=502, detail=str(exc))
    problem_gen.save_generated(problem)
    return coding.summary(problem)


@router.post("/{problem_id}/solve")
def solve(problem_id: str, user: User = Depends(get_current_user)):
    """Generate a checked solution only for the requested, currently selected problem."""
    _require_code_execution()
    problem = _find(problem_id)
    saved = problem_gen.stored_solution(problem_id)
    if saved:
        return {"solution": saved}
    try:
        return problem_gen.solve_problem(problem)
    except sandbox.CodeExecutionUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
    except problem_gen.GenerationError as exc:
        raise HTTPException(status_code=502, detail=str(exc))


@router.get("/{problem_id}")
def get_problem(problem_id: str, user: User = Depends(get_current_user)):
    return coding.detail(_find(problem_id))


@router.post("/{problem_id}/run")
def run_problem(problem_id: str, body: RunIn, user: User = Depends(get_current_user)):
    _require_code_execution()
    try:
        return coding.run_code(_find(problem_id), body.code, body.language)
    except sandbox.CodeExecutionUnavailable as exc:
        raise HTTPException(status_code=503, detail=str(exc)) from exc
