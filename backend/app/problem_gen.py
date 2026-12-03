"""Generate coding problems with the configured Gemini/OpenRouter provider.

The model writes the statement, a starter function, a reference solution and some
test inputs. We run the reference solution ourselves to get the expected answers,
so the tests always match the code. Generated problems are saved as drafts in
data/generated_problems.json. Read them before relying on them: a small model can
still write a statement that doesn't match its solution.
"""

import json
import re
import subprocess
import sys
import tempfile
from pathlib import Path

from app import coding, sandbox
from app.llm import LLMError, _chat

GENERATED_FILE = Path(__file__).resolve().parent.parent / "data" / "generated_problems.json"
SOLUTIONS_FILE = Path(__file__).resolve().parent.parent / "data" / "solutions.json"

SOLVE_PROMPT = """Write a correct Python solution for this coding problem.
Title: {title}
Problem: {statement}
Your code must define this function, with exactly this signature: {signature}
Return ONLY a JSON object with keys "solution" and "explanation". "solution" is the full Python code as text.
"explanation" briefly explains the approach, the important data structures or steps, and time/space complexity.
Do not include tests, print calls or input() calls."""

SOLVE_SCHEMA = {
    "type": "object",
    "properties": {"solution": {"type": "string"}, "explanation": {"type": "string"}},
    "required": ["solution", "explanation"],
}
TIMEOUT_SECONDS = 5
REQUIRED_KEYS = ["title", "statement", "examples", "function", "starter", "solution", "test_inputs"]

PROMPT = """You write coding interview problems in the style of LeetCode.
Return ONLY a JSON object with these keys:
- "title": short problem name
- "statement": a clear problem description, 2 to 4 sentences
- "examples": a list of 2 objects, each with "input" and "output" as text
- "function": the name of the Python function to write
- "starter": Python code containing the function definition and a line "    pass"
- "solution": a correct Python implementation of the function
- "test_inputs": a list of 4 strings. Each string is a JSON array of the arguments for one call, for example "[[2, 7, 11, 15], 9]"

Every key above is required, with exactly these names. The key "solution" must hold the Python code of the reference solution as text.
Each list in "test_inputs" must have exactly as many items as the function has parameters.
Topic: {topic}. Difficulty: {difficulty}.
Use only JSON values (lists, numbers, strings, booleans, null)."""

# Validate the provider's JSON against this shape before using generated code.
RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "statement": {"type": "string"},
        "examples": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {"input": {"type": "string"}, "output": {"type": "string"}},
                "required": ["input", "output"],
            },
        },
        "function": {"type": "string"},
        "starter": {"type": "string"},
        "solution": {"type": "string"},
        "test_inputs": {"type": "array", "items": {"type": "string"}},
    },
    "required": ["title", "statement", "examples", "function", "starter", "solution", "test_inputs"],
}

# Other names a model sometimes uses for the same keys.
ALIASES = {
    "solution": ["reference_solution", "code", "answer_code"],
    "starter": ["starter_code"],
    "function": ["function_name"],
    "test_inputs": ["tests", "inputs"],
}

RUNNER = r'''
import json
import importlib.util
import sys

spec = json.load(open("spec.json", encoding="utf-8"))
module_spec = importlib.util.spec_from_file_location("solution", "solution.py")
module = importlib.util.module_from_spec(module_spec)
sys.modules["solution"] = module
module_spec.loader.exec_module(module)
fn = getattr(module, spec["function"])
outputs = [fn(*args) for args in spec["inputs"]]
print("__OUT__" + json.dumps(outputs))
'''


class GenerationError(Exception):
    """A message that is safe to show the user."""


def _ask_model(topic: str, difficulty: str) -> dict:
    return _ask_json(PROMPT.format(topic=topic, difficulty=difficulty), RESPONSE_SCHEMA)


def _ask_json(prompt: str, schema: dict) -> dict:
    structured_prompt = (
        f"{prompt}\n\nReturn only a JSON object matching this schema:\n"
        f"{json.dumps(schema)}"
    )
    try:
        content = _chat(
            [{"role": "user", "content": structured_prompt}],
            json_mode=True,
            response_schema=schema,
        )
    except LLMError as exc:
        raise GenerationError(str(exc)) from exc
    text = content.strip()
    if text.startswith("```"):
        lines = text.splitlines()
        if lines[-1].strip().startswith("```"):
            lines = lines[1:-1]
        text = "\n".join(lines).strip()
    try:
        data = json.loads(text)
    except json.JSONDecodeError as exc:
        raise GenerationError("The model returned something that isn't valid JSON. Try again.") from exc
    if not isinstance(data, dict):
        raise GenerationError("The model returned the wrong shape. Try again.")
    return data


def _run_reference(solution: str, function: str, inputs: list) -> list:
    sandbox.require_code_execution_enabled()
    blocked = sandbox.find_problem(solution)
    if blocked:
        raise GenerationError(f"The model's solution was not allowed ({blocked}). Try again.")
    with tempfile.TemporaryDirectory() as folder:
        path = Path(folder)
        (path / "solution.py").write_text(solution, encoding="utf-8")
        (path / "runner.py").write_text(RUNNER, encoding="utf-8")
        (path / "spec.json").write_text(json.dumps({"function": function, "inputs": inputs}), encoding="utf-8")
        try:
            proc = subprocess.run(
                [sys.executable, "-I", "runner.py"],
                cwd=path,
                capture_output=True,
                text=True,
                timeout=TIMEOUT_SECONDS,
                env=sandbox.clean_env(),
            )
        except subprocess.TimeoutExpired:
            raise GenerationError("The model's solution took too long to run. Try again.")

    line = next((l for l in proc.stdout.splitlines() if l.startswith("__OUT__")), None)
    if line is None:
        last = (proc.stderr or "").strip().splitlines()
        raise GenerationError("The model's solution didn't run: " + (last[-1] if last else "unknown error"))
    return json.loads(line[len("__OUT__"):])


def _normalize(data: dict) -> dict:
    for key, names in ALIASES.items():
        if key not in data:
            for name in names:
                if name in data:
                    data[key] = data[name]
                    break
    return data


def _build_once(topic: str, difficulty: str, existing_ids: set[str]) -> dict:
    # Small models sometimes skip a key, so ask again before giving up.
    for _ in range(3):
        data = _normalize(_ask_model(topic, difficulty))
        missing = [key for key in REQUIRED_KEYS if key not in data]
        if not missing:
            break
    else:
        raise GenerationError(f"The model left out: {', '.join(missing)}. Try again.")

    inputs = data["test_inputs"]
    if not isinstance(inputs, list) or not inputs:
        raise GenerationError("The model gave no test inputs. Try again.")
    parsed = []
    for item in inputs:
        try:
            value = json.loads(item) if isinstance(item, str) else item
        except json.JSONDecodeError:
            continue
        parsed.append(value if isinstance(value, list) else [value])
    inputs = parsed

    solution_code = str(data["solution"])
    function = str(data["function"]).strip()
    # The runner calls the function by name, so use the name the solution actually defines.
    defined = re.findall(r"^def\s+([A-Za-z_]\w*)\s*\(", solution_code, flags=re.MULTILINE)
    if not defined:
        raise GenerationError("The model's solution has no function in it. Try again.")
    if function not in defined:
        function = defined[-1]
    if not function.isidentifier():
        raise GenerationError("The model gave an invalid function name. Try again.")

    # Keep only test inputs with the same number of arguments as the function takes.
    header = re.search(rf"^def\s+{function}\s*\(([^)]*)\)", solution_code, flags=re.MULTILINE)
    params_text = header.group(1).strip() if header else ""
    param_count = len([p for p in params_text.split(",") if p.strip()]) if params_text else 0
    inputs = [args for args in inputs if len(args) == param_count]
    if len(inputs) < 2:
        raise GenerationError("The model's test inputs don't match its function. Try again.")

    expected = _run_reference(solution_code, function, inputs)
    tests = [{"args": args, "expected": result} for args, result in zip(inputs, expected)]

    examples = [
        {"input": str(e.get("input", "")), "output": str(e.get("output", ""))}
        for e in data["examples"]
        if isinstance(e, dict)
    ]
    # Build the starter from the solution's own signature so the two always match.
    starter = f"def {function}({params_text}):\n    # Write your solution here\n    pass\n"

    slug = re.sub(r"[^a-z0-9]+", "-", str(data["title"]).lower()).strip("-") or "problem"
    problem_id = f"gen-{slug}"
    counter = 2
    while problem_id in existing_ids:
        problem_id = f"gen-{slug}-{counter}"
        counter += 1

    return {
        "id": problem_id,
        "title": str(data["title"]),
        "difficulty": difficulty,
        "topic": topic,
        "companies": [],
        "generated": True,
        "statement": str(data["statement"]),
        "examples": examples,
        "function": function,
        "starter": starter,
        "unordered": False,
        "visible_tests": 2,
        "tests": tests,
        "solution": str(data["solution"]),
    }


def generate_problem(topic: str, difficulty: str, existing_ids: set[str]) -> dict:
    # Small models often get one detail wrong, so try the whole problem again before giving up.
    last_error: GenerationError | None = None
    for _ in range(3):
        try:
            return _build_once(topic, difficulty, existing_ids)
        except GenerationError as exc:
            last_error = exc
    raise last_error


def save_generated(problem: dict) -> None:
    items = []
    if GENERATED_FILE.exists():
        items = json.loads(GENERATED_FILE.read_text(encoding="utf-8"))
    items.append(problem)
    GENERATED_FILE.write_text(json.dumps(items, indent=2, ensure_ascii=False), encoding="utf-8")


def stored_solution(problem_id: str) -> str | None:
    """A solution saved earlier for this problem, from the solutions file or the generated problems."""
    if SOLUTIONS_FILE.exists():
        saved = json.loads(SOLUTIONS_FILE.read_text(encoding="utf-8"))
        if saved.get(problem_id):
            return saved[problem_id]
    if GENERATED_FILE.exists():
        for item in json.loads(GENERATED_FILE.read_text(encoding="utf-8")):
            if item.get("id") == problem_id and item.get("solution"):
                return item["solution"]
    return None


def _save_solution(problem_id: str, code: str) -> None:
    saved = {}
    if SOLUTIONS_FILE.exists():
        saved = json.loads(SOLUTIONS_FILE.read_text(encoding="utf-8"))
    saved[problem_id] = code
    SOLUTIONS_FILE.write_text(json.dumps(saved, indent=2, ensure_ascii=False), encoding="utf-8")


def solve_problem(problem: dict) -> dict:
    """Writes a solution for this exact problem and checks it against the problem's own tests.

    Only a solution that passes every test is kept, so the answer always belongs to the problem on the page.
    """
    # Prefer a solution that was previously verified for this exact problem. This makes
    # repeated clicks reliable and avoids sending an already-solved question to the AI again.
    saved = stored_solution(problem["id"])
    if saved and coding.run_code(problem, saved).get("status") == "Accepted":
        return {
            "solution": saved,
            "explanation": "This is a previously verified solution for the selected problem. It passed every available test case.",
        }

    match = re.search(r"^def .*$", problem["starter"], flags=re.MULTILINE)
    signature = match.group(0).strip() if match else f"def {problem['function']}(...):"
    prompt = SOLVE_PROMPT.format(title=problem["title"], statement=problem["statement"], signature=signature)
    examples = "\n".join(f"Input: {item.get('input', '')}\nOutput: {item.get('output', '')}" for item in problem.get("examples", []))
    if examples:
        prompt += f"\nExamples:\n{examples}"

    last_problem = "unknown error"
    retry_note = ""
    for _ in range(3):
        try:
            generated = _ask_json(prompt + retry_note, SOLVE_SCHEMA)
            code = str(generated.get("solution", "")).strip()
        except GenerationError as exc:
            last_problem = str(exc)
            continue
        if not code:
            last_problem = "empty reply"
            continue
        result = coding.run_code(problem, code)
        if result.get("status") == "Accepted":
            _save_solution(problem["id"], code)
            return {"solution": code, "explanation": str(generated.get("explanation", "")).strip()}
        failures = [test.get("error") for test in result.get("tests", []) if test.get("error")]
        last_problem = failures[0] if failures else str(result.get("status", "failed"))
        retry_note = (
            "\nThe previous attempt did not pass verification (" + last_problem + "). "
            "Return a corrected complete Python function only in the required JSON response. "
            "Include any standard-library imports that your code needs."
        )
    raise GenerationError("The AI's solution didn't pass this problem's tests. Try again. Last result: " + last_problem)
