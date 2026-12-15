"""HTML documentation parser and hierarchy-aware chunker for SQLite docs."""

from dataclasses import dataclass
import hashlib
from pathlib import Path
import re
from typing import Any, Dict, List, Optional, Tuple

from bs4 import BeautifulSoup, Tag

UNCLOSED_P_BREAK_TAGS = {"h1", "h2", "h3", "h4", "dl", "ul", "ol", "table", "pre", "blockquote", "div", "p"}

from backend.ingestion.download_docs import SQLITE_BASE_URL, SQLITE_DOC_PAGES, extract_html_title

NON_CONTENT_TAGS = {"script", "style", "svg", "nav", "header", "footer", "button", "noscript"}
NON_CONTENT_CLASSES = {
    "nosearch",
    "menu",
    "submenu",
    "mainmenu",
    "searchmenu",
    "search",
    "tagline",
    "logo",
    "fancy_toc",
    "fancy_title",
    "imgcontainer",
    "pikchr",
}

HEADING_LEVELS = {"h1": 1, "h2": 2, "h3": 3, "h4": 4}
BLOCK_TAGS = {"p", "pre", "blockquote", "ul", "ol", "dl", "table"}

SENTENCE_SPLIT_RE = re.compile(r"(?<=[.!?])\s+(?=[A-Z0-9`\"'(])")
WHITESPACE_RE = re.compile(r"\s+")
RAILROAD_LABEL_RE = re.compile(r"^[a-z][a-z0-9_-]{1,60}:$")
HIDEORSHOW_RE = re.compile(r"hideorshow")


@dataclass
class DocChunk:
    """A single indexed documentation chunk."""

    chunk_id: str
    page_slug: str
    page_title: str
    heading_path: str
    source_url: str
    dialect: str
    topic_tag: str
    text: str
    weight: float = 1.0
    is_example_heavy: bool = False
    page_type: str = "reference"


EXPLANATORY_SLUGS = {"queryplanner", "windowfunctions"}
OVERVIEW_SLUGS = {"about", "whentouse", "omitted", "quirks"}


def infer_page_type(page_slug: str, topic_tag: str = "") -> str:
    """Classify a page as 'reference', 'overview', or 'explanatory'."""
    if topic_tag == "overview" or page_slug in OVERVIEW_SLUGS:
        return "overview"
    if page_slug in EXPLANATORY_SLUGS:
        return "explanatory"
    return "reference"


def estimate_tokens(text: str) -> int:
    """Approximate token count using word/char heuristic."""
    words = len(text.split())
    chars = len(text)
    return max(words, chars // 4)


def split_sentences(text: str) -> List[str]:
    """Split prose into whole sentences without cutting inside words."""
    normalized = WHITESPACE_RE.sub(" ", text).strip()
    if not normalized:
        return []
    sentences = [s.strip() for s in SENTENCE_SPLIT_RE.split(normalized) if s.strip()]
    return sentences if sentences else [normalized]


def _remove_non_content(root: Tag) -> None:
    """Mutate BeautifulSoup tree to strip navigation, scripts, and railroad diagram controls."""
    # Remove railroad diagram caption paragraphs paired with hideorshow buttons or syntax/ links.
    for p in list(root.find_all("p")):
        if getattr(p, "attrs", None) is None:
            continue
        has_toggle = bool(p.find("button", onclick=HIDEORSHOW_RE))
        text_no_btn = WHITESPACE_RE.sub(
            " ",
            " ".join(
                s for s in p.stripped_strings if s.lower() not in {"hide", "show"}
            ),
        ).strip()
        if has_toggle and (not text_no_btn or RAILROAD_LABEL_RE.match(text_no_btn)):
            p.decompose()
            continue
        if RAILROAD_LABEL_RE.match(text_no_btn):
            p.decompose()

    for tag in list(root.find_all(list(NON_CONTENT_TAGS))):
        tag.decompose()
    for el in list(root.find_all(True)):
        if getattr(el, "attrs", None) is None:
            continue
        classes = set(el.get("class") or [])
        if classes & NON_CONTENT_CLASSES:
            el.decompose()


def _extract_anchor(heading_tag: Tag) -> str:
    """Find the closest HTML anchor ID for a heading element."""
    if heading_tag.get("id"):
        return str(heading_tag["id"]).strip()
    if heading_tag.get("name"):
        return str(heading_tag["name"]).strip()
    a_named = heading_tag.find("a", attrs={"name": True})
    if a_named:
        return str(a_named["name"]).strip()
    a_id = heading_tag.find("a", attrs={"id": True})
    if a_id:
        return str(a_id["id"]).strip()
    prev = heading_tag.find_previous_sibling("a")
    if prev and (prev.get("name") or prev.get("id")):
        return str(prev.get("name") or prev.get("id")).strip()
    return ""


def _extract_block_text(tag: Tag) -> Tuple[str, bool]:
    """Return (clean_text, is_code_block) for a content block."""
    if tag.name == "pre":
        raw = tag.get_text("\n")
        lines = [line.rstrip() for line in raw.splitlines()]
        clean = "\n".join(line for line in lines if line.strip()).strip()
        return clean, True

    if tag.name in ("ul", "ol"):
        items = []
        for li in tag.find_all("li", recursive=False):
            li_text = WHITESPACE_RE.sub(" ", li.get_text(" ", strip=True)).strip()
            if li_text:
                items.append(f"- {li_text}")
        return "\n".join(items), False

    if tag.name == "dl":
        items = []
        for child in tag.find_all(["dt", "dd"], recursive=False):
            txt = WHITESPACE_RE.sub(" ", child.get_text(" ", strip=True)).strip()
            if txt:
                prefix = "Term: " if child.name == "dt" else "  "
                items.append(f"{prefix}{txt}")
        return "\n".join(items), False

    if tag.name == "table":
        rows = []
        for tr in tag.find_all("tr"):
            cells = [
                WHITESPACE_RE.sub(" ", c.get_text(" ", strip=True)).strip()
                for c in tr.find_all(["th", "td"])
            ]
            if any(cells):
                rows.append(" | ".join(cells))
        return "\n".join(rows), False

    text = WHITESPACE_RE.sub(" ", tag.get_text(" ", strip=True)).strip()
    return text, False


def _normalize_unclosed_paragraphs(soup: BeautifulSoup, container: Tag) -> None:
    """Close <p> tags before nested block/heading elements produced by legacy HTML."""
    break_list = list(UNCLOSED_P_BREAK_TAGS)
    changed = True
    while changed:
        changed = False
        for p in list(container.find_all("p")):
            if getattr(p, "attrs", None) is None or not p.find(break_list):
                continue
            changed = True
            new_nodes: List[Any] = []
            inline_buf: List[Any] = []

            def _flush_inline() -> None:
                if not inline_buf:
                    return
                has_text = any(
                    (getattr(n, "name", None) is not None and n.get_text(strip=True))
                    or (getattr(n, "name", None) is None and str(n).strip())
                    for n in inline_buf
                )
                if has_text:
                    frag_p = soup.new_tag("p")
                    for n in inline_buf:
                        frag_p.append(n)
                    new_nodes.append(frag_p)
                inline_buf.clear()

            for ch in list(p.children):
                ch.extract()
                ch_name = getattr(ch, "name", None)
                if ch_name in UNCLOSED_P_BREAK_TAGS or (ch_name is not None and ch.find(break_list)):
                    _flush_inline()
                    new_nodes.append(ch)
                else:
                    inline_buf.append(ch)
            _flush_inline()
            for node in new_nodes:
                p.insert_before(node)
            p.decompose()


def _clean_dt_label(dt: Tag) -> str:
    """Extract a clean single-line term label (e.g., 'count(X), count(*)') from <dt>."""
    parts: List[str] = []
    cur: List[str] = []
    for desc in dt.descendants:
        name = getattr(desc, "name", None)
        if name == "br":
            seg = WHITESPACE_RE.sub(" ", "".join(cur)).strip()
            if seg:
                parts.append(seg)
            cur = []
        elif name is None:
            cur.append(str(desc))
    tail = WHITESPACE_RE.sub(" ", "".join(cur)).strip()
    if tail:
        parts.append(tail)
    cleaned = [re.sub(r"\(\s+|\s+(?=[),])", lambda m: "(" if "(" in m.group(0) else "", p) for p in parts]
    return ", ".join(p for p in cleaned if p)


def _extract_dd_blocks(dd: Tag) -> List[Tuple[str, bool]]:
    """Extract ordered (text, is_code) blocks from a <dd> description element."""
    if not dd.find(list(BLOCK_TAGS)):
        text = WHITESPACE_RE.sub(" ", dd.get_text(" ", strip=True)).strip()
        return [(text, False)] if text else []

    blocks: List[Tuple[str, bool]] = []
    inline_buf: List[str] = []

    def _flush_inline() -> None:
        txt = WHITESPACE_RE.sub(" ", " ".join(inline_buf)).strip()
        if txt:
            blocks.append((txt, False))
        inline_buf.clear()

    for ch in dd.children:
        ch_name = getattr(ch, "name", None)
        if ch_name is None:
            s = str(ch).strip()
            if s:
                inline_buf.append(s)
        elif ch_name in BLOCK_TAGS:
            _flush_inline()
            txt, is_code = _extract_block_text(ch)
            if txt:
                blocks.append((txt, is_code))
        elif ch.find(list(BLOCK_TAGS)):
            _flush_inline()
            blocks.extend(_extract_dd_blocks(ch))
        else:
            s = ch.get_text(" ", strip=True)
            if s:
                inline_buf.append(s)
    _flush_inline()
    return blocks


def _extract_dl_entries(dl: Tag) -> List[Tuple[str, str, List[Tuple[str, bool]]]]:
    """Split a <dl> into one (term_label, anchor, blocks) entry per term group."""
    entries: List[Tuple[str, str, List[Tuple[str, bool]]]] = []
    pending_terms: List[str] = []
    pending_anchor = ""
    pending_blocks: List[Tuple[str, bool]] = []

    def _flush_entry() -> None:
        nonlocal pending_anchor
        if pending_terms and pending_blocks:
            entries.append((", ".join(pending_terms), pending_anchor, list(pending_blocks)))
        pending_terms.clear()
        pending_anchor = ""
        pending_blocks.clear()

    for child in dl.children:
        name = getattr(child, "name", None)
        if name == "dt":
            if pending_blocks:
                _flush_entry()
            label = _clean_dt_label(child)
            if label:
                pending_terms.append(label)
                if not pending_anchor:
                    pending_anchor = _extract_anchor(child)
        elif name == "dd":
            pending_blocks.extend(_extract_dd_blocks(child))
    _flush_entry()
    return entries


def _split_block_units(text: str, is_code: bool, target_tokens: int) -> List[str]:
    """Split an oversized block cleanly at line (code) or sentence (prose) boundaries."""
    if estimate_tokens(text) <= target_tokens:
        return [text]

    if is_code:
        lines = text.splitlines()
        units: List[str] = []
        buf: List[str] = []
        for line in lines:
            candidate = "\n".join(buf + [line])
            if buf and estimate_tokens(candidate) > target_tokens:
                units.append("\n".join(buf))
                buf = [line]
            else:
                buf.append(line)
        if buf:
            units.append("\n".join(buf))
        return units

    return split_sentences(text)


def _pack_units_with_overlap(
    units: List[Tuple[str, bool]],
    target_tokens: int,
    overlap_sentences: int,
) -> List[Tuple[str, int, int]]:
    """Pack blocks into chunks keeping whole sentences, returning (text, prose_tokens, code_tokens)."""
    chunks: List[Tuple[str, int, int]] = []
    current_parts: List[Tuple[str, bool]] = []
    current_tokens = 0

    def _emit_current() -> None:
        if not current_parts:
            return
        joined = "\n\n".join(p[0] for p in current_parts).strip()
        if not joined:
            return
        prose_t = sum(estimate_tokens(t) for t, is_c in current_parts if not is_c)
        code_t = sum(estimate_tokens(t) for t, is_c in current_parts if is_c)
        chunks.append((joined, prose_t, code_t))

    for text, is_code in units:
        sub_units = _split_block_units(text, is_code=is_code, target_tokens=target_tokens)
        for unit in sub_units:
            u_tokens = estimate_tokens(unit)
            if current_parts and current_tokens + u_tokens > target_tokens:
                _emit_current()
                # Carry tail sentences from the last non-code part as overlap.
                overlap_parts: List[Tuple[str, bool]] = []
                if overlap_sentences > 0:
                    tail_sentences: List[str] = []
                    for prev_text, prev_is_code in reversed(current_parts):
                        if not prev_is_code and "\n" not in prev_text:
                            sents = split_sentences(prev_text)
                            tail_sentences = sents[-overlap_sentences:]
                            break
                    if tail_sentences:
                        overlap_parts = [(" ".join(tail_sentences), False)]
                current_parts = overlap_parts + [(unit, is_code)]
                current_tokens = sum(estimate_tokens(p[0]) for p in current_parts)
            else:
                current_parts.append((unit, is_code))
                current_tokens += u_tokens

            # Isolate sample-data setup blocks (short intro + CREATE TABLE/INSERT INTO)
            # so they get down-weighted cleanly instead of diluting conceptual prose.
            if is_code:
                upper_unit = unit.upper()
                prose_so_far = sum(
                    estimate_tokens(t) for t, is_c in current_parts if not is_c
                )
                if (
                    "CREATE TABLE" in upper_unit
                    and "INSERT INTO" in upper_unit
                    and prose_so_far <= 30
                ):
                    _emit_current()
                    current_parts = []
                    current_tokens = 0

    _emit_current()
    return chunks


def chunk_html_document(
    html: str,
    page_slug: str,
    base_url: str,
    topic_tag: str,
    dialect: str = "sqlite",
    target_tokens: int = 450,
    overlap_sentences: int = 2,
) -> List[DocChunk]:
    """Parse an HTML page and emit heading-aware, sentence-safe DocChunks."""
    soup = BeautifulSoup(html, "html.parser")
    page_title = extract_html_title(html, fallback=page_slug)

    container = soup.find("div", class_="fancy") or soup.body or soup
    _remove_non_content(container)
    _normalize_unclosed_paragraphs(soup, container)

    # Walk headings and top-level content blocks in document order.
    heading_stack: List[Tuple[int, str, str]] = []
    sections: List[Tuple[str, str, List[Tuple[str, bool]]]] = []
    current_blocks: List[Tuple[str, bool]] = []
    current_path = page_title
    current_anchor = ""

    def _flush_section() -> None:
        nonlocal current_blocks
        if current_blocks:
            sections.append((current_path, current_anchor, current_blocks))
            current_blocks = []

    target_tags = set(HEADING_LEVELS.keys()) | BLOCK_TAGS
    for el in container.find_all(list(target_tags)):
        # Skip nested blocks (e.g., <p> inside <li> or <blockquote>) to avoid duplication.
        if any(parent.name in BLOCK_TAGS for parent in el.parents if parent != container):
            continue

        if el.name in HEADING_LEVELS:
            _flush_section()
            level = HEADING_LEVELS[el.name]
            title_text = WHITESPACE_RE.sub(" ", el.get_text(" ", strip=True)).strip()
            anchor = _extract_anchor(el)
            while heading_stack and heading_stack[-1][0] >= level:
                heading_stack.pop()
            if title_text:
                heading_stack.append((level, title_text, anchor))
            current_path = (
                " > ".join(item[1] for item in heading_stack)
                if heading_stack
                else page_title
            )
            current_anchor = next(
                (item[2] for item in reversed(heading_stack) if item[2]), ""
            )
        elif el.name == "dl":
            dl_entries = _extract_dl_entries(el)
            if dl_entries:
                _flush_section()
                for term_label, term_anchor, dl_blocks in dl_entries:
                    term_path = f"{current_path} > {term_label}" if current_path else term_label
                    sections.append((term_path, term_anchor or current_anchor, dl_blocks))
            else:
                text, is_code = _extract_block_text(el)
                if text:
                    current_blocks.append((text, is_code))
        elif el.name in BLOCK_TAGS:
            text, is_code = _extract_block_text(el)
            if text:
                current_blocks.append((text, is_code))

    _flush_section()

    doc_chunks: List[DocChunk] = []
    chunk_counter = 0

    for heading_path, anchor, blocks in sections:
        prose_words = sum(len(t.split()) for t, is_code in blocks if not is_code)
        code_words = sum(len(t.split()) for t, is_code in blocks if is_code)
        total_words = prose_words + code_words

        if total_words < 12:
            continue

        # Skip pure long-example-only sections with negligible prose.
        is_example_section = "example" in heading_path.lower()
        if prose_words < 20 and code_words > 120:
            continue

        packed = _pack_units_with_overlap(
            blocks,
            target_tokens=target_tokens,
            overlap_sentences=overlap_sentences,
        )
        source_url = f"{base_url}#{anchor}" if anchor else base_url

        for text, chunk_prose_tokens, chunk_code_tokens in packed:
            if len(text.split()) < 8:
                continue
            chunk_total = max(chunk_prose_tokens + chunk_code_tokens, 1)
            chunk_code_ratio = chunk_code_tokens / chunk_total
            # Skip chunks that are overwhelmingly long setup/example SQL with negligible prose.
            if chunk_prose_tokens < 15 and chunk_code_tokens > 120:
                continue
            is_example_heavy = (
                is_example_section
                or (chunk_code_ratio >= 0.45 and chunk_code_tokens >= 35)
            )
            weight = 0.55 if is_example_heavy else 1.0
            chunk_counter += 1
            digest = hashlib.sha1(
                f"{page_slug}|{heading_path}|{chunk_counter}|{text[:80]}".encode("utf-8")
            ).hexdigest()[:12]
            doc_chunks.append(
                DocChunk(
                    chunk_id=f"{page_slug}_{chunk_counter}_{digest}",
                    page_slug=page_slug,
                    page_title=page_title,
                    heading_path=heading_path,
                    source_url=source_url,
                    dialect=dialect,
                    topic_tag=topic_tag,
                    text=text,
                    weight=weight,
                    is_example_heavy=is_example_heavy,
                    page_type=infer_page_type(page_slug, topic_tag),
                )
            )

    return doc_chunks


def load_and_chunk_all(
    raw_dir: Path,
    target_tokens: int = 450,
    overlap_sentences: int = 2,
) -> List[DocChunk]:
    """Chunk every downloaded SQLite documentation HTML file in raw_dir."""
    topic_by_slug: Dict[str, str] = {slug: tag for slug, tag in SQLITE_DOC_PAGES}
    all_chunks: List[DocChunk] = []

    for slug, topic_tag in SQLITE_DOC_PAGES:
        html_path = raw_dir / f"{slug}.html"
        if not html_path.exists():
            continue
        html = html_path.read_text(encoding="utf-8")
        base_url = f"{SQLITE_BASE_URL}/{slug}.html"
        chunks = chunk_html_document(
            html=html,
            page_slug=slug,
            base_url=base_url,
            topic_tag=topic_tag,
            dialect="sqlite",
            target_tokens=target_tokens,
            overlap_sentences=overlap_sentences,
        )
        all_chunks.extend(chunks)

    # Also include any extra HTML files placed in raw_dir not in default list.
    known_slugs = set(topic_by_slug.keys())
    for html_path in sorted(raw_dir.glob("*.html")):
        slug = html_path.stem
        if slug in known_slugs:
            continue
        html = html_path.read_text(encoding="utf-8")
        chunks = chunk_html_document(
            html=html,
            page_slug=slug,
            base_url=f"{SQLITE_BASE_URL}/{slug}.html",
            topic_tag="general",
            dialect="sqlite",
            target_tokens=target_tokens,
            overlap_sentences=overlap_sentences,
        )
        all_chunks.extend(chunks)

    return all_chunks
