"""Download official SQLite documentation pages from sqlite.org and write SOURCES.md."""

from dataclasses import dataclass
from datetime import date
from pathlib import Path
from typing import List, Tuple
import argparse

from bs4 import BeautifulSoup
import httpx

from backend.config import get_settings

SQLITE_BASE_URL = "https://www.sqlite.org"
SQLITE_DOCS_LICENSE = "Public Domain (SQLite Documentation)"

# Minimum required SQLite documentation pages plus core overview pages.
SQLITE_DOC_PAGES: List[Tuple[str, str]] = [
    ("lang_select", "select"),
    ("lang_createtable", "ddl"),
    ("autoinc", "ddl"),
    ("lang_droptable", "ddl"),
    ("lang_altertable", "ddl"),
    ("lang_createview", "ddl"),
    ("lang_insert", "dml"),
    ("lang_upsert", "dml"),
    ("lang_update", "dml"),
    ("lang_delete", "dml"),
    ("lang_aggfunc", "aggregates"),
    ("lang_corefunc", "functions"),
    ("lang_datefunc", "functions"),
    ("lang_expr", "expressions"),
    ("lang_transaction", "transactions"),
    ("lang_savepoint", "transactions"),
    ("lang_createindex", "indexes"),
    ("lang_dropindex", "indexes"),
    ("lang_indexedby", "indexes"),
    ("lang_with", "cte"),
    ("datatype3", "datatypes"),
    ("foreignkeys", "constraints"),
    ("windowfunctions", "window-functions"),
    ("queryplanner", "indexes"),
    ("about", "overview"),
    ("whentouse", "overview"),
    ("omitted", "overview"),
    ("quirks", "overview"),
]


@dataclass
class IngestedSource:
    slug: str
    topic_tag: str
    title: str
    url: str
    license_name: str
    retrieved_date: str
    file_path: Path


def extract_html_title(html: str, fallback: str) -> str:
    """Extract clean page title from HTML <title> or <h1>."""
    soup = BeautifulSoup(html, "html.parser")
    if soup.title and soup.title.string:
        title = " ".join(soup.title.string.split())
        if title:
            return title
    h1 = soup.find("h1")
    if h1:
        title = " ".join(h1.get_text(" ", strip=True).split())
        if title:
            return title
    return fallback


def write_sources_markdown(sources: List[IngestedSource], output_path: Path) -> None:
    """Write SOURCES.md recording real title, URL, license, and retrieval date."""
    lines = [
        "# Documentation Sources",
        "",
        "Official SQLite documentation pages downloaded from `sqlite.org`.",
        "",
        "| Slug | Title | Topic Tag | URL | License | Retrieved |",
        "| :--- | :--- | :--- | :--- | :--- | :--- |",
    ]
    for src in sources:
        safe_title = src.title.replace("|", "\\|")
        lines.append(
            f"| `{src.slug}` | {safe_title} | `{src.topic_tag}` | "
            f"{src.url} | {src.license_name} | {src.retrieved_date} |"
        )
    lines.extend(
        [
            "",
            "## Scope & Limitations",
            "",
            "QueryTutor is a SQLite reference tutor. Only official public-domain SQLite documentation pages are indexed above, and general database concepts or other database engines' features that SQLite's documentation does not cover remain out of scope.",
            "",
        ]
    )
    output_path.write_text("\n".join(lines), encoding="utf-8")


def download_sqlite_docs(
    raw_dir: Path,
    sources_md_path: Path,
    timeout_seconds: float = 60.0,
    force: bool = False,
) -> List[IngestedSource]:
    """Fetch all configured SQLite documentation pages and record SOURCES.md."""
    raw_dir.mkdir(parents=True, exist_ok=True)
    today = date.today().isoformat()
    sources: List[IngestedSource] = []

    with httpx.Client(
        timeout=timeout_seconds,
        follow_redirects=True,
        headers={"User-Agent": "QueryTutor-DocsFetcher/1.0"},
    ) as client:
        for slug, topic_tag in SQLITE_DOC_PAGES:
            url = f"{SQLITE_BASE_URL}/{slug}.html"
            out_file = raw_dir / f"{slug}.html"
            if out_file.exists() and out_file.stat().st_size > 0 and not force:
                html = out_file.read_text(encoding="utf-8")
            else:
                last_exc: Exception | None = None
                html = ""
                for attempt in range(3):
                    try:
                        resp = client.get(url)
                        resp.raise_for_status()
                        html = resp.text
                        out_file.write_text(html, encoding="utf-8")
                        break
                    except httpx.HTTPError as exc:
                        last_exc = exc
                if not html:
                    raise RuntimeError(f"Failed to download {url}: {last_exc}") from last_exc
            title = extract_html_title(html, fallback=slug)
            sources.append(
                IngestedSource(
                    slug=slug,
                    topic_tag=topic_tag,
                    title=title,
                    url=url,
                    license_name=SQLITE_DOCS_LICENSE,
                    retrieved_date=today,
                    file_path=out_file,
                )
            )

    write_sources_markdown(sources, sources_md_path)
    return sources


def main() -> None:
    parser = argparse.ArgumentParser(description="Download SQLite documentation pages.")
    parser.add_argument("--raw-dir", default=None, help="Directory for raw HTML files.")
    parser.add_argument("--sources-md", default=None, help="Path to SOURCES.md.")
    args = parser.parse_args()

    settings = get_settings()
    repo_root = Path(__file__).resolve().parent.parent.parent
    raw_dir = Path(args.raw_dir) if args.raw_dir else settings.resolve_path(settings.raw_docs_dir)
    sources_md = Path(args.sources_md) if args.sources_md else repo_root / "SOURCES.md"

    sources = download_sqlite_docs(raw_dir=raw_dir, sources_md_path=sources_md)
    print(f"Downloaded {len(sources)} SQLite documentation pages to {raw_dir}")
    for src in sources:
        print(f"- {src.slug}: {src.title} ({src.url})")


if __name__ == "__main__":
    main()
