"""CI check that fails if any emoji or emoji-style Unicode symbol appears in frontend source or docs."""

from pathlib import Path
import sys

REPO_ROOT = Path(__file__).resolve().parent.parent
if str(REPO_ROOT) not in sys.path:
    sys.path.insert(0, str(REPO_ROOT))

from backend.sanitizer import find_emojis

SCAN_EXTENSIONS = {
    ".ts",
    ".tsx",
    ".js",
    ".jsx",
    ".css",
    ".html",
    ".md",
    ".sql",
    ".json",
}

EXCLUDE_DIRS = {
    "node_modules",
    ".git",
    "dist",
    ".vite",
    "data",
    "__pycache__",
    ".venv",
    "venv",
    "screenshots",
}


def scan_repo(root: Path) -> int:
    violations = 0
    for path in root.rglob("*"):
        if not path.is_file():
            continue
        if any(part in EXCLUDE_DIRS for part in path.parts):
            continue
        if path.suffix.lower() not in SCAN_EXTENSIONS:
            continue
        try:
            content = path.read_text(encoding="utf-8")
        except UnicodeDecodeError:
            continue

        for line_no, line in enumerate(content.splitlines(), start=1):
            matches = find_emojis(line)
            if matches:
                violations += len(matches)
                chars = ", ".join(repr(m[1]) for m in matches)
                rel = path.relative_to(root)
                print(f"EMOJI VIOLATION: {rel}:{line_no} -> {chars}")
    return violations


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    violations = scan_repo(repo_root)
    if violations:
        print(f"Found {violations} emoji violation(s).")
        return 1
    print("Emoji scan passed: 0 violations found.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
