"""Coding practice: load problems and run user solutions against tests.

Security: this runs user code in a subprocess on the machine hosting the backend.
That is fine for local development. Do not expose it to the public internet
until every supported runtime is isolated (for example Docker or a hosted judge).
"""

import json
import re
import shutil
import subprocess
import sys
import tempfile
from functools import lru_cache
from pathlib import Path

from app import sandbox

PROBLEMS_FILE = Path(__file__).resolve().parent.parent / "data" / "problems.json"
TIMEOUT_SECONDS = 5

# Runs inside the temp folder next to solution.py and spec.json. The tests live
# only in spec.json, so the user's code never sees the hidden test cases.
RUNNER = r'''
import json
import importlib.util
import sys

MARKER = "__RESULT__"


def normalize(value, unordered):
    if isinstance(value, list):
        items = [normalize(v, unordered) for v in value]
        if unordered:
            items = sorted(items, key=lambda v: json.dumps(v, sort_keys=True))
        return items
    return value


spec = json.load(open("spec.json", encoding="utf-8"))

try:
    module_spec = importlib.util.spec_from_file_location("solution", "solution.py")
    module = importlib.util.module_from_spec(module_spec)
    sys.modules["solution"] = module
    module_spec.loader.exec_module(module)
    fn = getattr(module, spec["function"])
except Exception as exc:
    print(MARKER + json.dumps({"fatal": f"{type(exc).__name__}: {exc}"}))
    raise SystemExit(0)

results = []
for index, test in enumerate(spec["tests"]):
    visible = index < spec["visible_count"]
    try:
        got = fn(*test["args"])
        ok = normalize(got, spec["unordered"]) == normalize(test["expected"], spec["unordered"])
        entry = {"ok": ok, "error": None}
        if visible:
            entry["got"] = json.loads(json.dumps(got, default=str))
    except RecursionError:
        entry = {"ok": False, "error": "RecursionError: recursion too deep"}
    except Exception as exc:
        entry = {"ok": False, "error": f"{type(exc).__name__}: {exc}"}
    if not visible:
        entry["error"] = None if entry["error"] is None else "Error on a hidden test"
        entry.pop("got", None)
    results.append(entry)

print(MARKER + json.dumps({"results": results}, default=str))
'''


GENERATED_FILE = PROBLEMS_FILE.parent / "generated_problems.json"


def _read_problem_file(path: Path) -> list[dict]:
    raw = json.loads(path.read_text(encoding="utf-8"))
    if isinstance(raw, dict):
        raw = raw.get("problems", [])
    if not isinstance(raw, list):
        return []
    return [p for p in raw if isinstance(p, dict) and p.get("id") and p.get("title")]


def _with_defaults(p: dict) -> dict:
    # Missing optional fields get safe defaults so one incomplete entry can't break the whole list.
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
    # Read on every call (the files are small) so new problems show up without a restart.
    # Every file in backend/data named problems*.json or curated*.json is loaded, for example
    # problems.json, problems_batch2.json or curated_problems.json.
    items: list[dict] = []
    data_dir = PROBLEMS_FILE.parent
    for path in sorted(set(data_dir.glob("problems*.json")) | set(data_dir.glob("curated*.json"))):
        try:
            items += _read_problem_file(path)
        except (OSError, ValueError):
            continue  # a broken file is skipped; the rest of the list still loads
    if GENERATED_FILE.exists():
        try:
            items += _read_problem_file(GENERATED_FILE)
        except (OSError, ValueError):
            pass
    return {p["id"]: _with_defaults(p) for p in items}


def summary(p: dict) -> dict:
    company_counts = p.get("company_counts", {})
    return {
        "id": p["id"],
        "title": p["title"],
        "difficulty": p["difficulty"],
        "topic": p["topic"],
        "companies": p.get("companies", []),
        "company_counts": company_counts,
        "company_frequency": p.get("company_frequency", sum(company_counts.values())),
        "generated": p.get("generated", False),
    }


def detail(p: dict) -> dict:
    visible = p["tests"][: p.get("visible_tests", 2)]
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
        "visible_tests": [{"args": t["args"], "expected": t["expected"]} for t in visible],
    }


def _infer_type(values: list) -> str:
    non_null = [value for value in values if value is not None]
    if not non_null:
        raise ValueError("Null values are not supported in Java or C++ test cases.")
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
        children = [child for value in non_null if isinstance(value, list) for child in value]
        child_type = _infer_type(children) if children else "int"
        return f"array<{child_type}>"
    raise ValueError(f"Unsupported test value type: {type(first).__name__}")


def _value_type(values: list, language: str) -> str:
    value_type = _infer_type(values)
    if value_type.startswith("array<"):
        inner = value_type[6:-1]
        converted = _type_from_name(inner, language)
        return f"vector<{converted}>" if language == "cpp" else f"{converted}[]"
    return _value_type_from_name(value_type, language)


def _type_from_name(value_type: str, language: str) -> str:
    if value_type.startswith("array<"):
        inner = _type_from_name(value_type[6:-1], language)
        return f"vector<{inner}>" if language == "cpp" else f"{inner}[]"
    return _value_type_from_name(value_type, language)


def _value_type_from_name(value_type: str, language: str) -> str:
    names = {
        "cpp": {"bool": "bool", "int": "int", "double": "double", "string": "string"},
        "java": {"bool": "boolean", "int": "int", "double": "double", "string": "String"},
    }
    return names[language][value_type]


def _literal(value, language: str, value_type: str) -> str:
    if isinstance(value, list):
        inner_type = value_type[7:-1] if language == "cpp" else value_type[:-2]
        values = ", ".join(_literal(item, language, inner_type) for item in value)
        if language == "cpp":
            return f"vector<{inner_type}>{{{values}}}"
        return f"new {inner_type}[]{{{values}}}"
    if isinstance(value, str):
        encoded = json.dumps(value, ensure_ascii=True)
        return encoded
    if value is None:
        return "null"
    if isinstance(value, bool):
        return str(value).lower()
    return repr(value)


def _parameter_names(p: dict, count: int) -> list[str]:
    match = re.search(r"^\s*def\s+\w+\s*\(([^)]*)\)", p.get("starter", ""), re.MULTILINE)
    if not match:
        return [f"arg{i + 1}" for i in range(count)]
    names = []
    for parameter in match.group(1).split(","):
        name = parameter.strip().split(":", 1)[0].split("=", 1)[0].strip()
        if name and name.isidentifier():
            names.append(name)
    return (names + [f"arg{i + 1}" for i in range(len(names), count)])[:count]


def _language_starter(p: dict, language: str) -> str:
    tests = p.get("tests", [])
    if not tests:
        return ""
    count = len(tests[0].get("args", []))
    args = [test.get("args", []) for test in tests if len(test.get("args", [])) == count]
    names = _parameter_names(p, count)
    try:
        parameter_types = [
            _value_type([row[index] for row in args], language) for index in range(count)
        ]
        return_type = _value_type([test["expected"] for test in tests], language)
    except (KeyError, ValueError, TypeError):
        return ""

    signature = ", ".join(f"{kind} {name}" for kind, name in zip(parameter_types, names))
    if language == "java":
        return f"class Solution {{\n    public {return_type} {p['function']}({signature}) {{\n        // Write your solution here\n        return {_default_value(return_type, language)};\n    }}\n}}\n"
    return f"class Solution {{\npublic:\n    {return_type} {p['function']}({signature}) {{\n        // Write your solution here\n        return {_default_value(return_type, language)};\n    }}\n}};\n"


def _default_value(value_type: str, language: str) -> str:
    if value_type in ("boolean", "bool"):
        return "false"
    if value_type == "String":
        return '""'
    if value_type == "string":
        return '""'
    if value_type.endswith("[]"):
        return f"new {value_type[:-2]}[0]"
    if value_type.startswith("vector<"):
        return f"{value_type}{{}}"
    return "0"


def run_code(p: dict, code: str, language: str = "python") -> dict:
    sandbox.require_code_execution_enabled()
    if language in ("java", "cpp"):
        return _run_compiled(p, code, language)
    if language != "python":
        return _failure("Runtime Error", p, f"Unsupported language: {language}.")
    if not p.get("tests") or not p.get("function"):
        # Without tests nothing can be checked, so it must not count as accepted.
        return _failure("Runtime Error", p, "This problem has no tests yet, so it can't be checked.")
    visible_count = p.get("visible_tests", 2)
    spec = {
        "function": p["function"],
        "tests": p["tests"],
        "visible_count": visible_count,
        "unordered": p.get("unordered", False),
    }
    blocked = sandbox.find_problem(code)
    if blocked:
        return _failure("Runtime Error", p, f"Blocked: {blocked}.")
    with tempfile.TemporaryDirectory() as folder:
        folder_path = Path(folder)
        (folder_path / "solution.py").write_text(code, encoding="utf-8")
        (folder_path / "runner.py").write_text(RUNNER, encoding="utf-8")
        (folder_path / "spec.json").write_text(json.dumps(spec), encoding="utf-8")

        try:
            proc = subprocess.run(
                [sys.executable, "-I", "runner.py"],
                cwd=folder_path,
                capture_output=True,
                text=True,
                timeout=TIMEOUT_SECONDS,
                env=sandbox.clean_env(),
            )
        except subprocess.TimeoutExpired:
            return _failure("Time Limit Exceeded", p, f"Took longer than {TIMEOUT_SECONDS} seconds.")

    marker_line = next((line for line in proc.stdout.splitlines() if line.startswith("__RESULT__")), None)
    if marker_line is None:
        # The code crashed before the runner could report (for example a syntax error).
        message = (proc.stderr or "").strip().splitlines()
        return _failure("Compile Error" if "SyntaxError" in proc.stderr else "Runtime Error", p,
                        message[-1] if message else "Unknown error.")

    data = json.loads(marker_line[len("__RESULT__"):])
    if "fatal" in data:
        status = "Compile Error" if data["fatal"].startswith("SyntaxError") else "Runtime Error"
        return _failure(status, p, data["fatal"])

    results = data["results"]
    tests_out = []
    for index, (test, result) in enumerate(zip(p["tests"], results)):
        visible = index < visible_count
        item = {"index": index, "ok": result["ok"], "hidden": not visible, "error": result.get("error")}
        if visible:
            item["args"] = test["args"]
            item["expected"] = test["expected"]
            item["got"] = result.get("got")
        tests_out.append(item)

    passed = sum(1 for t in tests_out if t["ok"])
    if passed == len(tests_out):
        status = "Accepted"
    elif any(t["error"] for t in tests_out):
        status = "Runtime Error"
    else:
        status = "Wrong Answer"
    return {"status": status, "passed": passed, "total": len(tests_out), "tests": tests_out}


def _run_compiled(p: dict, code: str, language: str) -> dict:
    if not p.get("tests") or not p.get("function"):
        return _failure("Runtime Error", p, "This problem has no tests yet, so it can't be checked.")
    compiler = shutil.which("javac" if language == "java" else "g++") or (
        shutil.which("clang++") if language == "cpp" else None
    )
    runtime = shutil.which("java") if language == "java" else compiler
    if not compiler or not runtime:
        label = "Java (javac/java)" if language == "java" else "C++ (g++ or clang++)"
        return _failure("Runtime Error", p, f"{label} toolchain is not installed on the backend.")

    try:
        args_by_test = [test["args"] for test in p["tests"]]
        count = len(args_by_test[0])
        arg_types = [
            _value_type([row[index] for row in args_by_test], language)
            for index in range(count)
        ]
        calls = [
            ", ".join(
                _literal(value, language, arg_types[index])
                for index, value in enumerate(test["args"])
            )
            for test in p["tests"]
        ]
    except (KeyError, IndexError, ValueError, TypeError) as exc:
        return _failure("Runtime Error", p, f"Cannot prepare {language} tests: {exc}")

    if language == "java":
        source = _java_harness(code, p["function"], calls)
        source_name = "Main.java"
        compile_command = [compiler, source_name]
        run_command = [runtime, "-cp", ".", "Main"]
    else:
        source = _cpp_harness(code, p["function"], calls)
        source_name = "main.cpp"
        executable = "solution.exe" if sys.platform == "win32" else "solution"
        compile_command = [compiler, "-std=c++17", source_name, "-o", executable]
        run_command = [str(Path.cwd() / executable)] if sys.platform == "win32" else [f"./{executable}"]

    with tempfile.TemporaryDirectory() as folder:
        folder_path = Path(folder)
        (folder_path / source_name).write_text(source, encoding="utf-8")
        try:
            compiled = subprocess.run(
                compile_command,
                cwd=folder_path,
                capture_output=True,
                text=True,
                timeout=TIMEOUT_SECONDS,
                env=sandbox.clean_env(),
            )
            if compiled.returncode:
                details = (compiled.stderr or compiled.stdout).strip().splitlines()
                return _failure("Compile Error", p, details[-1] if details else "Compilation failed.")
            if language == "cpp" and sys.platform == "win32":
                run_command = [str(folder_path / executable)]
            proc = subprocess.run(
                run_command,
                cwd=folder_path,
                capture_output=True,
                text=True,
                timeout=TIMEOUT_SECONDS,
                env=sandbox.clean_env(),
            )
        except subprocess.TimeoutExpired:
            return _failure("Time Limit Exceeded", p, f"Took longer than {TIMEOUT_SECONDS} seconds.")
        except OSError as exc:
            return _failure("Runtime Error", p, f"Could not run {language} toolchain: {exc}")

    marker = "__RESULT__"
    lines = [line[len(marker):] for line in proc.stdout.splitlines() if line.startswith(marker)]
    if proc.returncode != 0 or len(lines) != len(p["tests"]):
        details = (proc.stderr or "").strip().splitlines()
        return _failure("Runtime Error", p, details[-1] if details else "Program terminated before returning all test results.")
    try:
        results = [{"value": json.loads(line)} for line in lines]
    except json.JSONDecodeError:
        return _failure("Runtime Error", p, "Program returned an invalid result.")
    return _format_results(p, results)


def _java_harness(code: str, function: str, calls: list[str]) -> str:
    invocations = "\n".join(
        f'            System.out.println("__RESULT__" + toJson(solution.{function}({call})));'
        for call in calls
    )
    return f'''import java.lang.reflect.Array;
import java.util.*;

{code}

public class Main {{
    static String quote(String value) {{
        StringBuilder out = new StringBuilder("\\\"");
        for (char c : value.toCharArray()) {{
            switch (c) {{
                case '\\\\': out.append("\\\\\\\\"); break;
                case '"': out.append("\\\\\\""); break;
                case '\\n': out.append("\\\\n"); break;
                case '\\r': out.append("\\\\r"); break;
                case '\\t': out.append("\\\\t"); break;
                default:
                    if (c < 32) out.append(String.format("\\\\u%04x", (int) c));
                    else out.append(c);
            }}
        }}
        return out.append('"').toString();
    }}
    static String toJson(Object value) {{
        if (value == null) return "null";
        if (value instanceof String) return quote((String) value);
        if (value instanceof Boolean || value instanceof Number) return value.toString();
        if (value.getClass().isArray()) {{
            List<String> items = new ArrayList<>();
            for (int i = 0; i < Array.getLength(value); i++) items.add(toJson(Array.get(value, i)));
            return "[" + String.join(",", items) + "]";
        }}
        return quote(value.toString());
    }}
    public static void main(String[] args) {{
        try {{
            Solution solution = new Solution();
{invocations}
        }} catch (Throwable error) {{
            System.err.println(error.getClass().getSimpleName() + ": " + error.getMessage());
            System.exit(1);
        }}
    }}
}}
'''


def _cpp_harness(code: str, function: str, calls: list[str]) -> str:
    invocations = "\n".join(
        f'        cout << "__RESULT__" << toJson(solution.{function}({call})) << endl;'
        for call in calls
    )
    return f'''    #include <algorithm>
    #include <exception>
    #include <iostream>
    #include <map>
    #include <queue>
    #include <set>
    #include <stack>
    #include <string>
    #include <type_traits>
    #include <unordered_map>
    #include <unordered_set>
    #include <vector>
using namespace std;

template <typename T> string toJson(const vector<T>& values);
string toJson(const vector<bool>& values);
string toJson(const string& value) {{
    string out = "\\\"";
    for (char c : value) {{
        if (c == '\\\\' || c == '"') {{ out += '\\\\'; out += c; }}
        else if (c == '\\n') {{ out += '\\\\'; out += 'n'; }}
        else if (c == '\\r') {{ out += '\\\\'; out += 'r'; }}
        else if (c == '\\t') {{ out += '\\\\'; out += 't'; }}
        else out += c;
    }}
    return out + "\\\"";
}}
string toJson(bool value) {{ return value ? "true" : "false"; }}
template <typename T, enable_if_t<is_arithmetic_v<T> && !is_same_v<T, bool>, int> = 0>
string toJson(T value) {{ return to_string(value); }}
template <typename T> string toJson(const vector<T>& values) {{
    string out = "[";
    for (size_t i = 0; i < values.size(); ++i) {{
        if (i) out += ",";
        out += toJson(values[i]);
    }}
    return out + "]";
}}
string toJson(const vector<bool>& values) {{
    string out = "[";
    for (size_t i = 0; i < values.size(); ++i) {{
        if (i) out += ",";
        out += values[i] ? "true" : "false";
    }}
    return out + "]";
}}
{code}

int main() {{
    try {{
        Solution solution;
{invocations}
    }} catch (const exception& error) {{
        cerr << error.what() << endl;
        return 1;
    }} catch (...) {{
        cerr << "Unknown runtime error" << endl;
        return 1;
    }}
}}
'''


def _format_results(p: dict, results: list[dict]) -> dict:
    visible_count = p.get("visible_tests", 2)
    tests_out = []
    for index, (test, result) in enumerate(zip(p["tests"], results)):
        visible = index < visible_count
        got = result.get("value")
        ok = _normalize(got, p.get("unordered", False)) == _normalize(
            test["expected"], p.get("unordered", False)
        )
        item = {
            "index": index,
            "ok": ok,
            "hidden": not visible,
            "error": None,
        }
        if visible:
            item.update(args=test["args"], expected=test["expected"], got=got)
        tests_out.append(item)
    passed = sum(1 for item in tests_out if item["ok"])
    status = "Accepted" if passed == len(tests_out) else "Wrong Answer"
    return {"status": status, "passed": passed, "total": len(tests_out), "tests": tests_out}


def _normalize(value, unordered):
    if isinstance(value, list):
        items = [_normalize(item, unordered) for item in value]
        if unordered:
            items = sorted(items, key=lambda item: json.dumps(item, sort_keys=True))
        return items
    return value


def _failure(status: str, p: dict, message: str) -> dict:
    return {
        "status": status,
        "passed": 0,
        "total": len(p["tests"]),
        "tests": [],
        "message": message,
    }