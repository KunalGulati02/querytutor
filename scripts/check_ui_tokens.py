"""Lint frontend source files for hardcoded hex colors and off-scale arbitrary spacing."""

from pathlib import Path
import re
import sys

# Allowed spacing values on the 4px design scale (in px): 0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64
ALLOWED_PX = {0, 1, 2, 4, 8, 12, 16, 24, 32, 48, 64}

HEX_COLOR_RE = re.compile(r"#(?:[0-9a-fA-F]{3}|[0-9a-fA-F]{6}|[0-9a-fA-F]{8})\b")
ARBITRARY_SPACING_RE = re.compile(
    r"\b(?:p|px|py|pt|pb|pl|pr|m|mx|my|mt|mb|ml|mr|gap|gap-x|gap-y|space-x|space-y)-\[(\d+)px\]"
)

# Files allowed to define raw color palette tokens (CSS variables / Tailwind theme).
TOKEN_DEFINITION_FILES = {"index.css", "tailwind.config.ts", "index.html"}


def lint_frontend(src_dir: Path) -> int:
    if not src_dir.exists():
        print(f"Frontend directory not found: {src_dir}")
        return 1

    violations = 0
    for path in sorted(src_dir.rglob("*")):
        if not path.is_file():
            continue
        if path.suffix.lower() not in {".ts", ".tsx", ".css"}:
            continue
        if path.name.endswith(".test.ts") or path.name.endswith(".test.tsx"):
            continue

        content = path.read_text(encoding="utf-8")
        rel = path.relative_to(src_dir.parent)

        for line_no, line in enumerate(content.splitlines(), start=1):
            if path.name not in TOKEN_DEFINITION_FILES:
                for m in HEX_COLOR_RE.finditer(line):
                    violations += 1
                    print(
                        f"HARDCODED COLOR: {rel}:{line_no} -> {m.group(0)} "
                        "(use CSS variable or Tailwind semantic token)"
                    )

            for m in ARBITRARY_SPACING_RE.finditer(line):
                px = int(m.group(1))
                if px not in ALLOWED_PX:
                    violations += 1
                    print(
                        f"OFF-SCALE SPACING: {rel}:{line_no} -> {m.group(0)} "
                        f"({px}px not in 4px design scale)"
                    )

    return violations


def main() -> int:
    repo_root = Path(__file__).resolve().parent.parent
    violations = lint_frontend(repo_root / "frontend" / "src")
    if violations:
        print(f"UI token lint failed with {violations} violation(s).")
        return 1
    print("UI token lint passed: 0 hardcoded colors or off-scale spacing tokens.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
