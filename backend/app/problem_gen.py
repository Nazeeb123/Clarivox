
"""Generate coding problems and AI solutions using Gemini/OpenRouter.

AI generation does not execute code. Actual code execution remains protected
by the sandbox and requires an isolated judge in public deployments.
"""

import json
import re
from pathlib import Path

from app.llm import LLMError, _chat

GENERATED_FILE = Path(__file__).resolve().parent.parent / "data" / "generated_problems.json"
SOLUTIONS_FILE = Path(__file__).resolve().parent.parent / "data" / "solutions.json"


SOLVE_PROMPT = """Write a correct Python solution for this coding problem.

Title: {title}

Problem:
{statement}

Your code must define this function, with exactly this signature:
{signature}

Return ONLY a JSON object with keys "solution" and "explanation".

"solution" must contain the complete Python code.
"explanation" must briefly explain:
1. The approach.
2. The important data structures or steps.
3. Time complexity.
4. Space complexity.

Do not include tests, print calls or input() calls.
Include any required standard-library imports."""


SOLVE_SCHEMA = {
    "type": "object",
    "properties": {
        "solution": {"type": "string"},
        "explanation": {"type": "string"},
    },
    "required": ["solution", "explanation"],
}


REQUIRED_KEYS = [
    "title",
    "statement",
    "examples",
    "function",
    "starter",
    "solution",
    "test_inputs",
]


PROMPT = """You write coding interview problems in the style of LeetCode.

Return ONLY a JSON object with these keys:

- "title": short problem name
- "statement": a clear problem description, 2 to 4 sentences
- "examples": a list of 2 objects, each with "input" and "output" as text
- "function": the name of the Python function to write
- "starter": Python code containing the function definition and a line "    pass"
- "solution": a correct Python implementation of the function
- "test_inputs": a list of 4 strings. Each string is a JSON array of the arguments for one call.

Example test input:
"[[2, 7, 11, 15], 9]"

Every key above is required, with exactly these names.

The "solution" key must contain complete Python code as text.

Each list in "test_inputs" must have exactly as many items as the function has parameters.

Topic: {topic}
Difficulty: {difficulty}

Use only JSON values (lists, numbers, strings, booleans, null)."""


RESPONSE_SCHEMA = {
    "type": "object",
    "properties": {
        "title": {"type": "string"},
        "statement": {"type": "string"},
        "examples": {
            "type": "array",
            "items": {
                "type": "object",
                "properties": {
                    "input": {"type": "string"},
                    "output": {"type": "string"},
                },
                "required": ["input", "output"],
            },
        },
        "function": {"type": "string"},
        "starter": {"type": "string"},
        "solution": {"type": "string"},
        "test_inputs": {
            "type": "array",
            "items": {"type": "string"},
        },
    },
    "required": [
        "title",
        "statement",
        "examples",
        "function",
        "starter",
        "solution",
        "test_inputs",
    ],
}


ALIASES = {
    "solution": ["reference_solution", "code", "answer_code"],
    "starter": ["starter_code"],
    "function": ["function_name"],
    "test_inputs": ["tests", "inputs"],
}


class GenerationError(Exception):
    """A message that is safe to show the user."""


def _ask_json(prompt: str, schema: dict) -> dict:
    structured_prompt = (
        f"{prompt}\n\n"
        f"Return only a JSON object matching this schema:\n"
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
        raise GenerationError(
            "The model returned invalid JSON. Please try again."
        ) from exc

    if not isinstance(data, dict):
        raise GenerationError(
            "The model returned an invalid response. Please try again."
        )

    return data


def _ask_model(topic: str, difficulty: str) -> dict:
    return _ask_json(
        PROMPT.format(topic=topic, difficulty=difficulty),
        RESPONSE_SCHEMA,
    )


def _normalize(data: dict) -> dict:
    for key, names in ALIASES.items():
        if key not in data:
            for name in names:
                if name in data:
                    data[key] = data[name]
                    break

    return data


def _build_once(topic: str, difficulty: str, existing_ids: set[str]) -> dict:
    data = None
    missing = []

    for _ in range(3):
        data = _normalize(_ask_model(topic, difficulty))
        missing = [key for key in REQUIRED_KEYS if key not in data]

        if not missing:
            break
    else:
        raise GenerationError(
            f"The model left out: {', '.join(missing)}. Please try again."
        )

    # Parse test inputs without executing the generated solution.
    raw_inputs = data["test_inputs"]

    if not isinstance(raw_inputs, list) or not raw_inputs:
        raise GenerationError(
            "The model did not provide test inputs. Please try again."
        )

    inputs = []

    for item in raw_inputs:
        try:
            value = json.loads(item) if isinstance(item, str) else item
        except (json.JSONDecodeError, TypeError):
            continue

        if isinstance(value, list):
            inputs.append(value)

    solution_code = str(data["solution"]).strip()
    function = str(data["function"]).strip()

    defined = re.findall(
        r"^def\s+([A-Za-z_]\w*)\s*\(",
        solution_code,
        flags=re.MULTILINE,
    )

    if not defined:
        raise GenerationError(
            "The generated solution does not contain a valid Python function."
        )

    if function not in defined:
        function = defined[-1]

    if not function.isidentifier():
        raise GenerationError("The generated function name is invalid.")

    # Check the number of parameters without executing the solution.
    header = re.search(
        rf"^def\s+{re.escape(function)}\s*\(([^)]*)\)",
        solution_code,
        flags=re.MULTILINE,
    )

    params_text = header.group(1).strip() if header else ""

    param_count = (
        len([p for p in params_text.split(",") if p.strip()])
        if params_text
        else 0
    )

    inputs = [
        args for args in inputs
        if len(args) == param_count
    ]

    if len(inputs) < 2:
        raise GenerationError(
            "The generated test inputs do not match the function signature."
        )

    # Store test inputs, but do not execute AI-generated code on the server.
    tests = [
        {
            "args": args,
            "expected": None,
        }
        for args in inputs
    ]

    examples = [
        {
            "input": str(item.get("input", "")),
            "output": str(item.get("output", "")),
        }
        for item in data["examples"]
        if isinstance(item, dict)
    ]

    starter = (
        f"def {function}({params_text}):\n"
        "    # Write your solution here\n"
        "    pass\n"
    )

    slug = (
        re.sub(
            r"[^a-z0-9]+",
            "-",
            str(data["title"]).lower(),
        ).strip("-")
        or "problem"
    )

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
        "visible_tests": 0,
        "tests": tests,
        "solution": solution_code,
    }


def generate_problem(
    topic: str,
    difficulty: str,
    existing_ids: set[str],
) -> dict:
    last_error = None

    for _ in range(3):
        try:
            return _build_once(topic, difficulty, existing_ids)
        except GenerationError as exc:
            last_error = exc

    raise last_error


def save_generated(problem: dict) -> None:
    items = []

    if GENERATED_FILE.exists():
        try:
            items = json.loads(
                GENERATED_FILE.read_text(encoding="utf-8")
            )
        except (OSError, json.JSONDecodeError):
            items = []

    # Avoid saving duplicate IDs.
    items = [
        item for item in items
        if item.get("id") != problem["id"]
    ]

    items.append(problem)

    GENERATED_FILE.parent.mkdir(parents=True, exist_ok=True)

    GENERATED_FILE.write_text(
        json.dumps(items, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def stored_solution(problem_id: str) -> str | None:
    """Return a previously saved solution for this problem."""

    if SOLUTIONS_FILE.exists():
        try:
            saved = json.loads(
                SOLUTIONS_FILE.read_text(encoding="utf-8")
            )

            if saved.get(problem_id):
                return saved[problem_id]

        except (OSError, json.JSONDecodeError):
            pass

    if GENERATED_FILE.exists():
        try:
            items = json.loads(
                GENERATED_FILE.read_text(encoding="utf-8")
            )

            for item in items:
                if (
                    item.get("id") == problem_id
                    and item.get("solution")
                ):
                    return item["solution"]

        except (OSError, json.JSONDecodeError):
            pass

    return None


def _save_solution(problem_id: str, code: str) -> None:
    saved = {}

    if SOLUTIONS_FILE.exists():
        try:
            saved = json.loads(
                SOLUTIONS_FILE.read_text(encoding="utf-8")
            )
        except (OSError, json.JSONDecodeError):
            saved = {}

    saved[problem_id] = code

    SOLUTIONS_FILE.parent.mkdir(parents=True, exist_ok=True)

    SOLUTIONS_FILE.write_text(
        json.dumps(saved, indent=2, ensure_ascii=False),
        encoding="utf-8",
    )


def solve_problem(problem: dict) -> dict:
    """Generate an AI solution without executing code on the backend."""

    problem_id = problem["id"]

    saved = stored_solution(problem_id)

    if saved:
        return {
            "solution": saved,
            "explanation": (
                "This is a previously generated solution. "
                "It has not been automatically executed or verified."
            ),
        }

    match = re.search(
        r"^def .*$",
        problem["starter"],
        flags=re.MULTILINE,
    )

    signature = (
        match.group(0).strip()
        if match
        else f"def {problem['function']}(...):"
    )

    prompt = SOLVE_PROMPT.format(
        title=problem["title"],
        statement=problem["statement"],
        signature=signature,
    )

    examples = "\n".join(
        f"Input: {item.get('input', '')}\n"
        f"Output: {item.get('output', '')}"
        for item in problem.get("examples", [])
    )

    if examples:
        prompt += f"\n\nExamples:\n{examples}"

    last_problem = "unknown error"

    for _ in range(3):
        try:
            generated = _ask_json(prompt, SOLVE_SCHEMA)

            code = str(
                generated.get("solution", "")
            ).strip()

            explanation = str(
                generated.get("explanation", "")
            ).strip()

        except GenerationError as exc:
            last_problem = str(exc)
            continue

        if not code:
            last_problem = "The AI returned an empty solution."
            continue

        if not re.search(
            rf"^def\s+{re.escape(problem['function'])}\s*\(",
            code,
            flags=re.MULTILINE,
        ):
            last_problem = (
                "The generated code does not contain the required "
                "function signature."
            )
            continue

        _save_solution(problem_id, code)

        return {
            "solution": code,
            "explanation": explanation,
            "verified": False,
        }

    raise GenerationError(
        "Could not generate a valid solution. Please try again. "
        + last_problem
    )
