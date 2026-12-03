"""Safety checks for code that runs on this server: code the user submits and solutions the AI writes.

This is defence in depth, not a full sandbox. It blocks the common ways code could read secrets,
touch files or the network, and it runs the code in isolated mode with no secrets in its environment.
Before this app is open to the public, run the code in a container or a hosted judge instead.
"""

import ast
import os

from app.config import settings


class CodeExecutionUnavailable(RuntimeError):
    """Raised when host-side code execution is disabled by configuration."""


def require_code_execution_enabled() -> None:
    if settings.app_environment != "development" or not settings.code_execution_enabled:
        raise CodeExecutionUnavailable(
            "Code execution is disabled. For trusted local development only, set "
            "IC_CODE_EXECUTION_ENABLED=true. Public deployments require an isolated judge."
        )


BLOCKED_MODULES = {
    "os", "sys", "subprocess", "socket", "shutil", "pathlib", "importlib", "ctypes", "builtins",
    "multiprocessing", "threading", "signal", "http", "urllib", "requests", "httpx", "pickle",
    "marshal", "tempfile", "glob", "io", "code", "inspect", "gc", "resource",
}

BLOCKED_NAMES = {
    "eval", "exec", "open", "__import__", "compile", "input", "globals", "locals", "vars",
    "getattr", "setattr", "delattr", "breakpoint",
}

# Only these variables are passed on. API keys and other secrets from the server's environment are not.
SAFE_ENV_KEYS = ("PATH", "SYSTEMROOT", "SYSTEMDRIVE", "TEMP", "TMP")


def find_problem(code: str) -> str | None:
    """Returns the reason the code is not allowed, or None if it passes the checks."""
    try:
        tree = ast.parse(code)
    except SyntaxError:
        return None  # the runner reports syntax errors itself
    for node in ast.walk(tree):
        if isinstance(node, ast.Import):
            for alias in node.names:
                if alias.name.split(".")[0] in BLOCKED_MODULES:
                    return f"importing '{alias.name}' is not allowed"
        elif isinstance(node, ast.ImportFrom):
            if (node.module or "").split(".")[0] in BLOCKED_MODULES:
                return f"importing from '{node.module}' is not allowed"
        elif isinstance(node, ast.Name) and node.id in BLOCKED_NAMES:
            return f"using '{node.id}' is not allowed"
        elif isinstance(node, ast.Attribute) and node.attr.startswith("__"):
            return "using double-underscore attributes is not allowed"
    return None


def clean_env() -> dict:
    return {key: os.environ[key] for key in SAFE_ENV_KEYS if key in os.environ}