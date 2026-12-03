import shutil

import pytest

from app import coding, llm, problem_gen, sandbox
from app.config import settings


@pytest.fixture(autouse=True)
def enable_local_code_execution(monkeypatch):
    monkeypatch.setattr(settings, "app_environment", "development")
    monkeypatch.setattr(settings, "code_execution_enabled", True)


def _problem():
    return {
        "id": "test-add",
        "title": "Add",
        "difficulty": "Easy",
        "topic": "Math",
        "companies": [],
        "statement": "Return the sum of two numbers.",
        "examples": [],
        "function": "add",
        "starter": "def add(a, b):\n    pass\n",
        "tests": [
            {"args": [1, 2], "expected": 3},
            {"args": [-1, 5], "expected": 4},
        ],
        "visible_tests": 1,
        "unordered": False,
    }


def test_python_run_uses_requested_language_signature():
    result = coding.run_code(
        _problem(),
        "def add(a, b):\n    return a + b\n",
        "python",
    )

    assert result["status"] == "Accepted"
    assert result["passed"] == 2


def test_code_execution_requires_explicit_local_opt_in(monkeypatch):
    monkeypatch.setattr(settings, "code_execution_enabled", False)

    with pytest.raises(sandbox.CodeExecutionUnavailable, match="IC_CODE_EXECUTION_ENABLED"):
        coding.run_code(_problem(), "def add(a, b):\n    return a + b\n", "python")


def test_code_execution_is_unavailable_in_production(monkeypatch):
    monkeypatch.setattr(settings, "app_environment", "production")

    with pytest.raises(sandbox.CodeExecutionUnavailable):
        coding.run_code(_problem(), "def add(a, b):\n    return a + b\n", "python")


def test_generated_reference_execution_requires_local_opt_in(monkeypatch):
    monkeypatch.setattr(settings, "code_execution_enabled", False)

    with pytest.raises(sandbox.CodeExecutionUnavailable):
        problem_gen._run_reference("def add(a, b):\n    return a + b\n", "add", [[1, 2]])


def test_problem_generation_uses_shared_json_provider_path(monkeypatch):
    seen = {}
    schema = {"type": "object", "properties": {"title": {"type": "string"}}}

    def fake_chat(messages, json_mode=False, options=None, max_output_tokens=None, response_schema=None):
        seen["message"] = messages[-1]["content"]
        seen["json_mode"] = json_mode
        seen["schema"] = response_schema
        return '```json\n{"title":"A problem"}\n```'

    monkeypatch.setattr(problem_gen, "_chat", fake_chat)

    result = problem_gen._ask_json("Create a problem.", schema)

    assert result == {"title": "A problem"}
    assert seen["json_mode"] is True
    assert seen["schema"] == schema
    assert '"title": {"type": "string"}' in seen["message"]


def test_chat_requires_a_configured_cloud_provider(monkeypatch):
    monkeypatch.setattr(llm.gemini_client, "enabled", lambda: False)
    monkeypatch.setattr(llm.openrouter_client, "enabled", lambda: False)

    with pytest.raises(llm.LLMError, match="No AI provider is configured"):
        llm.complete_chat([{"role": "user", "content": "Hello"}])


def test_resume_embedding_is_local_and_deterministic():
    vector = llm.embed("Graph algorithms and interview practice")

    assert len(vector) == 256
    assert vector == llm.embed("Graph algorithms and interview practice")
    assert any(value > 0 for value in vector)


def test_generated_solution_runner_loads_code_in_isolated_mode():
    outputs = problem_gen._run_reference(
        "def add(a, b):\n    return a + b\n",
        "add",
        [[1, 2], [-1, 5]],
    )

    assert outputs == [3, 4]


@pytest.mark.skipif(
    not (shutil.which("javac") and shutil.which("java")),
    reason="Java toolchain is unavailable",
)
def test_java_submission_is_compiled_and_checked():
    result = coding.run_code(
        _problem(),
        "class Solution { public int add(int a, int b) { return a + b; } }",
        "java",
    )

    assert result["status"] == "Accepted"
    assert result["passed"] == 2


@pytest.mark.skipif(
    not (shutil.which("javac") and shutil.which("java")),
    reason="Java toolchain is unavailable",
)
def test_java_array_submission_is_compiled_and_checked():
    problem = {
        **_problem(),
        "function": "first",
        "tests": [
            {"args": [[4, 9]], "expected": 4},
            {"args": [[-3, 5]], "expected": -3},
        ],
    }
    result = coding.run_code(
        problem,
        "class Solution { public int first(int[] values) { return values[0]; } }",
        "java",
    )

    assert result["status"] == "Accepted"
    assert "int[] a" in coding.detail(problem)["starters"]["java"]


@pytest.mark.skipif(
    not (shutil.which("javac") and shutil.which("java")),
    reason="Java toolchain is unavailable",
)
def test_java_string_result_is_serialized_for_comparison():
    value = 'line\nwith "quote" and slash: \\ end'
    problem = {
        **_problem(),
        "function": "echo",
        "starter": "def echo(value):\n    pass\n",
        "tests": [
            {"args": [value], "expected": value},
        ],
    }
    result = coding.run_code(
        problem,
        "class Solution { public String echo(String value) { return value; } }",
        "java",
    )

    assert result["status"] == "Accepted"


@pytest.mark.skipif(
    not (shutil.which("g++") or shutil.which("clang++")),
    reason="C++ toolchain is unavailable",
)
def test_cpp_submission_is_compiled_and_checked():
    result = coding.run_code(
        _problem(),
        "class Solution { public: int add(int a, int b) { return a + b; } };",
        "cpp",
    )

    assert result["status"] == "Accepted"
    assert result["passed"] == 2


def test_detail_includes_java_and_cpp_starters():
    detail = coding.detail(_problem())

    assert "class Solution" in detail["starters"]["java"]
    assert "class Solution" in detail["starters"]["cpp"]


def test_problem_summary_exposes_company_frequency():
    problem = {
        **_problem(),
        "companies": ["Amazon"],
        "company_counts": {"Amazon": 12},
        "company_frequency": 12,
    }

    summary = coding.summary(problem)

    assert summary["companies"] == ["Amazon"]
    assert summary["company_counts"] == {"Amazon": 12}
    assert summary["company_frequency"] == 12
