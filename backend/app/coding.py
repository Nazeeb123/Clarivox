"""Coding practice: load problems and run user solutions against tests.

Code execution uses OnlineCompiler.io's hosted run-tests API.
The API key must be configured through IC_ONLINECOMPILER_API_KEY.

Hidden test inputs and expected outputs are sent separately to the
hosted judge. They are not included in the submitted solution code.
"""

import json
import os
import re
import urllib.error
import urllib.request
from pathlib import Path

from app import sandbox


PROBLEMS_FILE = Path(__file__).resolve().parent.parent / "data" / "problems.json"

GENERATED_FILE = PROBLEMS_FILE.parent / "generated_problems.json"

ONLINECOMPILER_URL = "https://api.onlinecompiler.io/api/run-tests/"

TIME_LIMIT_SECONDS = 5

MAX_CODE_LENGTH = 100_000

MAX_TESTS = 32


def _read_problem_file(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))

    if isinstance(raw, dict):
        raw = raw.get("problems", [])

    if not isinstance(raw, list):
        return []

    return [
        p for p in raw
        if isinstance(p, dict) and p.get("id") and p.get("title")
    ]


def _with_defaults(p: dict) -> dict:
    p = dict(p)

    p.setdefault("statement", "")
    p.setdefault("difficulty", "Medium")
    p.setdefault("topic", "")
    p.setdefault("companies", [])
    p.setdefault("examples", [])
    p.setdefault("function", "")
    p.setdefault("starter", "def solve():\n    pass\n")
    p.setdefault("tests", [])
    p.setdefault("visible_tests", 2)
    p.setdefault("unordered", False)

    return p


def load_problems() -> dict:
    items: list[dict] = []

    data_dir = PROBLEMS_FILE.parent

    for path in sorted(
        set(data_dir.glob("problems*.json"))
        | set(data_dir.glob("curated*.json"))
    ):
        try:
            items += _read_problem_file(path)
        except (OSError, ValueError):
            continue

    if GENERATED_FILE.exists():
        try:
            items += _read_problem_file(GENERATED_FILE)
        except (OSError, ValueError):
            pass

    return {
        p["id"]: _with_defaults(p)
        for p in items
    }


def summary(p: dict) -> dict:
    company_counts = p.get("company_counts", {})

    return {
        "id": p["id"],
        "title": p["title"],
        "difficulty": p["difficulty"],
        "topic": p["topic"],
        "companies": p.get("companies", []),
        "company_counts": company_counts,
        "company_frequency": p.get(
            "company_frequency",
            sum(company_counts.values()),
        ),
        "generated": p.get("generated", False),
    }


def detail(p: dict) -> dict:
    visible = p["tests"][:p.get("visible_tests", 2)]

    return {
        **summary(p),
        "statement": p["statement"],
        "examples": p["examples"],
        "function": p["function"],
        "starter": p["starter"],
        "starters": {
            "python": p["starter"],
            "java": _language_starter(p, "java"),
            "cpp": _language_starter(p, "cpp"),
        },
        "visible_tests": [
            {
                "args": t["args"],
                "expected": t["expected"],
            }
            for t in visible
        ],
    }


# ---------------------------------------------------------
# LANGUAGE TYPE HELPERS
# ---------------------------------------------------------


def _infer_type(values: list) -> str:
    non_null = [
        value for value in values
        if value is not None
    ]

    if not non_null:
        raise ValueError(
            "Null values are not supported in Java or C++ test cases."
        )

    first = non_null[0]

    if isinstance(first, bool):
        return "bool"

    if isinstance(first, int):
        return "int"

    if isinstance(first, float):
        return "double"

    if isinstance(first, str):
        return "string"

    if isinstance(first, list):
        children = [
            child
            for value in non_null
            if isinstance(value, list)
            for child in value
        ]

        child_type = _infer_type(children) if children else "int"

        return f"array<{child_type}>"

    raise ValueError(
        f"Unsupported test value type: {type(first).__name__}"
    )


def _value_type(values: list, language: str) -> str:
    value_type = _infer_type(values)

    if value_type.startswith("array<"):
        inner = value_type[6:-1]

        converted = _type_from_name(inner, language)

        return (
            f"vector<{converted}>"
            if language == "cpp"
            else f"{converted}[]"
        )

    return _value_type_from_name(value_type, language)


def _type_from_name(value_type: str, language: str) -> str:
    if value_type.startswith("array<"):
        inner = _type_from_name(
            value_type[6:-1],
            language,
        )

        return (
            f"vector<{inner}>"
            if language == "cpp"
            else f"{inner}[]"
        )

    return _value_type_from_name(value_type, language)


def _value_type_from_name(value_type: str, language: str) -> str:
    names = {
        "cpp": {
            "bool": "bool",
            "int": "int",
            "double": "double",
            "string": "string",
        },
        "java": {
            "bool": "boolean",
            "int": "int",
            "double": "double",
            "string": "String",
        },
    }

    return names[language][value_type]


def _parameter_names(p: dict, count: int) -> list[str]:
    match = re.search(
        r"^\s*def\s+\w+\s*\(([^)]*)\)",
        p.get("starter", ""),
        re.MULTILINE,
    )

    if not match:
        return [
            f"arg{i + 1}"
            for i in range(count)
        ]

    names = []

    for parameter in match.group(1).split(","):
        name = (
            parameter.strip()
            .split(":", 1)[0]
            .split("=", 1)[0]
            .strip()
        )

        if name and name.isidentifier():
            names.append(name)

    return (
        names
        + [
            f"arg{i + 1}"
            for i in range(len(names), count)
        ]
    )[:count]


def _language_starter(p: dict, language: str) -> str:
    tests = p.get("tests", [])

    if not tests:
        return ""

    count = len(tests[0].get("args", []))

    args = [
        test.get("args", [])
        for test in tests
        if len(test.get("args", [])) == count
    ]

    names = _parameter_names(p, count)

    try:
        parameter_types = [
            _value_type(
                [row[index] for row in args],
                language,
            )
            for index in range(count)
        ]

        return_type = _value_type(
            [test["expected"] for test in tests],
            language,
        )

    except (KeyError, ValueError, TypeError):
        return ""

    signature = ", ".join(
        f"{kind} {name}"
        for kind, name in zip(parameter_types, names)
    )

    if language == "java":
        return (
            f"class Solution {{\n"
            f"    public {return_type} {p['function']}({signature}) {{\n"
            f"        // Write your solution here\n"
            f"        return {_default_value(return_type, language)};\n"
            f"    }}\n"
            f"}}\n"
        )

    return (
        f"class Solution {{\n"
        f"public:\n"
        f"    {return_type} {p['function']}({signature}) {{\n"
        f"        // Write your solution here\n"
        f"        return {_default_value(return_type, language)};\n"
        f"    }}\n"
        f"}};\n"
    )


def _default_value(value_type: str, language: str) -> str:
    if value_type in ("boolean", "bool"):
        return "false"

    if value_type in ("String", "string"):
        return '""'

    if value_type.endswith("[]"):
        return f"new {value_type[:-2]}[0]"

    if value_type.startswith("vector<"):
        return f"{value_type}{{}}"

    return "0"


# ---------------------------------------------------------
# ONLINECOMPILER API
# ---------------------------------------------------------


def _build_python_runner(code: str, function: str) -> str:
    """Append a small stdin-based driver to the submitted Python solution."""

    if not function or not function.isidentifier():
        raise ValueError("Invalid problem function name.")

    return (
        code
        + "\n\n"
        + r'''
import json as __clarivox_json
import sys as __clarivox_sys

try:
    __clarivox_args = __clarivox_json.loads(
        __clarivox_sys.stdin.read()
    )

    if not isinstance(__clarivox_args, list):
        raise ValueError("Test input must be a JSON array.")

    __clarivox_function = globals().get("__CLARIVOX_FUNCTION__")

    if not callable(__clarivox_function):
        raise NameError("Required solution function was not found.")

    __clarivox_result = __clarivox_function(*__clarivox_args)

    print(
        __clarivox_json.dumps(
            __clarivox_result,
            separators=(",", ":"),
            ensure_ascii=True
        )
    )

except RecursionError:
    print("CLARIVOX_RECURSION_ERROR", file=__clarivox_sys.stderr)
    raise

except Exception as __clarivox_error:
    print(
        type(__clarivox_error).__name__ + ": " + str(__clarivox_error),
        file=__clarivox_sys.stderr
    )
    raise
'''
        .replace(
            '"__CLARIVOX_FUNCTION__"',
            json.dumps(function),
        )
    )


def _onlinecompiler_request(payload: dict) -> dict:
    # -----------------------------------------------------
    # TEMPORARY RENDER ENVIRONMENT DIAGNOSTIC
    # This logs whether the key exists, never the key itself.
    # -----------------------------------------------------

    raw_key = os.environ.get("IC_ONLINECOMPILER_API_KEY")

    print(
        "CLARIVOX ONLINECOMPILER CONFIG:",
        {
            "key_exists": raw_key is not None,
            "key_not_empty": bool(raw_key and raw_key.strip()),
            "key_length": len(raw_key.strip()) if raw_key else 0,
        },
        flush=True,
    )

    api_key = (raw_key or "").strip()

    if not api_key:
        raise RuntimeError(
            "OnlineCompiler API key is missing. "
            "Configure IC_ONLINECOMPILER_API_KEY in Render."
        )

    request_data = json.dumps(payload).encode("utf-8")

    request = urllib.request.Request(
        ONLINECOMPILER_URL,
        data=request_data,
        headers={
            "Authorization": api_key,
            "Content-Type": "application/json",
        },
        method="POST",
    )

    try:
        with urllib.request.urlopen(
            request,
            timeout=65,
        ) as response:
            response_body = response.read().decode("utf-8")

            return json.loads(response_body)

    except urllib.error.HTTPError as exc:
        try:
            body = exc.read().decode("utf-8")
            details = json.loads(body)

            if isinstance(details, dict):
                message = details.get("error", body)
            else:
                message = body

        except Exception:
            message = str(exc)

        if exc.code == 429:
            raise RuntimeError(
                "OnlineCompiler is busy or the API usage limit was reached. "
                "Please try again shortly."
            )

        if exc.code in (401, 403):
            raise RuntimeError(
                "OnlineCompiler rejected the API key. "
                "Check IC_ONLINECOMPILER_API_KEY in Render."
            )

        raise RuntimeError(
            f"OnlineCompiler API error ({exc.code}): {message}"
        )

    except urllib.error.URLError as exc:
        raise RuntimeError(
            f"Could not connect to OnlineCompiler: {exc.reason}"
        )

    except TimeoutError:
        raise RuntimeError(
            "Code execution timed out while waiting for OnlineCompiler."
        )

    except json.JSONDecodeError:
        raise RuntimeError(
            "OnlineCompiler returned an invalid response."
        )


# ---------------------------------------------------------
# RESULT HELPERS
# ---------------------------------------------------------


def _failure(status: str, p: dict, message: str) -> dict:
    return {
        "status": status,
        "passed": 0,
        "total": len(p.get("tests", [])),
        "tests": [],
        "message": message,
    }


def _map_verdict(verdict: str) -> str:
    mapping = {
        "accepted": "Accepted",
        "wrong_answer": "Wrong Answer",
        "compilation_error": "Compile Error",
        "compile_error": "Compile Error",
        "runtime_error": "Runtime Error",
        "time_limit_exceeded": "Time Limit Exceeded",
        "memory_limit_exceeded": "Memory Limit Exceeded",
        "output_limit_exceeded": "Runtime Error",
        "internal_error": "Runtime Error",
        "incomplete": "Runtime Error",
        "failed": "Runtime Error",
    }

    return mapping.get(
        verdict,
        "Runtime Error",
    )


def _normalize(value, unordered):
    if isinstance(value, list):
        items = [
            _normalize(item, unordered)
            for item in value
        ]

        if unordered:
            items = sorted(
                items,
                key=lambda item: json.dumps(
                    item,
                    sort_keys=True,
                ),
            )

        return items

    return value


def _expected_output(value, unordered):
    normalized = _normalize(value, unordered)

    return json.dumps(
        normalized,
        separators=(",", ":"),
        ensure_ascii=True,
    )


# ---------------------------------------------------------
# MAIN CODE EXECUTION
# ---------------------------------------------------------


def run_code(
    p: dict,
    code: str,
    language: str = "python",
) -> dict:

    language = language.lower().strip()

    # Hosted execution is currently enabled for Python.
    if language != "python":
        return _failure(
            "Runtime Error",
            p,
            "Hosted code execution currently supports Python only. "
            "Java and C++ execution will be added separately.",
        )

    if not isinstance(code, str) or not code.strip():
        return _failure(
            "Compile Error",
            p,
            "Please enter your solution code.",
        )

    if len(code) > MAX_CODE_LENGTH:
        return _failure(
            "Runtime Error",
            p,
            "Your code is too large. Maximum allowed size is 100 KB.",
        )

    if not p.get("tests") or not p.get("function"):
        return _failure(
            "Runtime Error",
            p,
            "This problem has no tests yet, so it cannot be checked.",
        )

    tests = p["tests"]

    if len(tests) > MAX_TESTS:
        return _failure(
            "Runtime Error",
            p,
            f"This problem has {len(tests)} tests. "
            f"The current hosted runner supports up to {MAX_TESTS} tests.",
        )

    # Keep the existing code safety check.
    blocked = sandbox.find_problem(code)

    if blocked:
        return _failure(
            "Runtime Error",
            p,
            f"Blocked: {blocked}.",
        )

    try:
        runner_code = _build_python_runner(
            code,
            p["function"],
        )

        online_tests = []

        visible_count = p.get("visible_tests", 2)

        for index, test in enumerate(tests):

            if "args" not in test or "expected" not in test:
                return _failure(
                    "Runtime Error",
                    p,
                    f"Test case {index + 1} is incomplete.",
                )

            input_data = json.dumps(
                test["args"],
                separators=(",", ":"),
                ensure_ascii=True,
            )

            expected = _expected_output(
                test["expected"],
                p.get("unordered", False),
            )

            online_tests.append({
                "input": input_data,
                "expected_output": expected,
                "hidden": index >= visible_count,
            })

        payload = {
            "compiler": "python-3.14",
            "code": runner_code,
            "tests": online_tests,
            "time_limit": TIME_LIMIT_SECONDS,
            "checker": "trim",
            "scoring": "all_or_nothing",
        }

        response = _onlinecompiler_request(payload)

    except (ValueError, TypeError, RuntimeError) as exc:
        return _failure(
            "Runtime Error",
            p,
            str(exc),
        )

    except Exception as exc:
        return _failure(
            "Runtime Error",
            p,
            f"Could not prepare code execution: {exc}",
        )

    # -----------------------------------------------------
    # CONVERT ONLINECOMPILER RESPONSE TO EXISTING APP FORMAT
    # -----------------------------------------------------

    verdict = response.get("verdict", "failed")

    status = _map_verdict(verdict)

    passed = response.get("passed", 0)
    total = response.get("total", len(tests))

    provider_tests = response.get("tests", [])

    tests_out = []

    for index, test in enumerate(tests):

        visible = index < visible_count

        provider_result = (
            provider_tests[index]
            if index < len(provider_tests)
            else {}
        )

        test_verdict = provider_result.get(
            "verdict",
            "incomplete",
        )

        ok = test_verdict == "accepted"

        item = {
            "index": index,
            "ok": ok,
            "hidden": not visible,
            "error": None,
        }

        if visible:

            item["args"] = test["args"]
            item["expected"] = test["expected"]

            output = provider_result.get("output", "")

            if output:
                try:
                    item["got"] = json.loads(output.strip())
                except (ValueError, TypeError):
                    item["got"] = output.strip()
            else:
                item["got"] = None

            error = provider_result.get("error")

            if error:
                item["error"] = str(error)[:1000]

        else:
            # Never expose hidden test input, expected output or output.
            if test_verdict not in ("accepted", "wrong_answer"):
                item["error"] = "Error on a hidden test."

        tests_out.append(item)

    # Use the provider's compile error if compilation failed.
    compile_error = response.get("compile_error")

    if compile_error and status == "Compile Error":
        return {
            "status": "Compile Error",
            "passed": 0,
            "total": total,
            "tests": tests_out,
            "message": str(compile_error)[:2000],
        }

    # If the provider reports an overall failure, use its verdict.
    if status == "Accepted" and passed != total:
        status = "Wrong Answer"

    result = {
        "status": status,
        "passed": passed,
        "total": total,
        "tests": tests_out,
    }

    if status != "Accepted":
        summary_message = response.get("summary")

        if summary_message:
            result["message"] = summary_message

    return result