"""Unit tests for HTML documentation chunker."""

from backend.ingestion.chunker import chunk_html_document


SAMPLE_HTML = """
<html>
<head><title>Sample SQLite Topic</title></head>
<body>
<div class="nosearch"><div class="menu">Navigation Menu</div></div>
<div class="fancy">
  <div class="fancy_title">Sample SQLite Topic</div>
  <div class="fancy_toc"><ul><li>1. Overview</li></ul></div>
  <div class="imgcontainer"><button>hide</button><svg><text>railroad</text></svg></div>
  <h1 id="overview">1. Overview</h1>
  <p>SQLite supports B-tree indexes to speed up WHERE clause lookups. Indexes store sorted key values alongside rowids for fast binary search.</p>
  <h2 id="partial_indexes">1.1. Partial Indexes</h2>
  <p>A partial index is an index over a subset of a table defined by a WHERE clause. Partial indexes save space and speed up targeted queries. They require matching predicates at query time.</p>
  <h2 id="pure_examples">1.2. Long Example</h2>
  <pre>
  CREATE TABLE t1(a, b, c);
  INSERT INTO t1 VALUES(1, 2, 3);
  """ + "\n".join(f"INSERT INTO t1 VALUES({i}, {i+1}, {i+2});" for i in range(60)) + """
  </pre>
</div>
<script>console.log('ignored');</script>
</body>
</html>
"""


def test_strips_non_content_and_preserves_hierarchy() -> None:
    chunks = chunk_html_document(
        html=SAMPLE_HTML,
        page_slug="sample_topic",
        base_url="https://www.sqlite.org/sample_topic.html",
        topic_tag="indexes",
        target_tokens=80,
        overlap_sentences=1,
    )
    assert len(chunks) >= 2
    combined = " ".join(c.text for c in chunks)
    assert "Navigation Menu" not in combined
    assert "railroad" not in combined
    assert "console.log" not in combined

    partial = [c for c in chunks if "Partial Indexes" in c.heading_path]
    assert partial
    assert partial[0].heading_path == "1. Overview > 1.1. Partial Indexes"
    assert partial[0].source_url == "https://www.sqlite.org/sample_topic.html#partial_indexes"
    assert partial[0].dialect == "sqlite"
    assert partial[0].topic_tag == "indexes"


def test_skips_long_example_only_sections_and_never_cuts_words() -> None:
    chunks = chunk_html_document(
        html=SAMPLE_HTML,
        page_slug="sample_topic",
        base_url="https://www.sqlite.org/sample_topic.html",
        topic_tag="indexes",
        target_tokens=25,
        overlap_sentences=1,
    )
    assert all("Long Example" not in c.heading_path for c in chunks)
    for ch in chunks:
        # Every prose chunk ends at a sentence terminator.
        assert ch.text.rstrip()[-1] in ".!?"


def test_strips_railroad_labels_and_downweights_example_setup_chunks() -> None:
    html = """
    <html><head><title>SELECT</title></head><body>
    <div class="fancy">
      <h1 id="overview">1. Overview</h1>
      <p><b><a href="syntax/select-stmt.html">select-stmt:</a></b>
      <button id="x1" onclick="hideorshow('x1','x2')">hide</button></p>
      <div id="x2" class="imgcontainer"><svg><text>diagram</text></svg></div>
      <p>The SELECT statement is used to query the database and returns zero or more rows.</p>
      <h1 id="agg">2. Aggregate Functions</h1>
      <p>The examples in this section assume the database is populated as follows:</p>
      <pre>CREATE TABLE t1(a INTEGER PRIMARY KEY, b, c);
INSERT INTO t1 VALUES (1, 'A', 'one'), (2, 'B', 'two'), (3, 'C', 'three'),
(4, 'D', 'four'), (5, 'E', 'five'), (6, 'F', 'six'), (7, 'G', 'seven');</pre>
      <p>Aggregate window functions compute values across a window frame without collapsing rows.
      Each output row retains its identity while summarizing related rows in the partition.
      This behavior differs from standard GROUP BY aggregation which collapses groups into single rows.</p>
    </div></body></html>
    """
    chunks = chunk_html_document(
        html=html,
        page_slug="lang_select",
        base_url="https://www.sqlite.org/lang_select.html",
        topic_tag="select",
        target_tokens=80,
        overlap_sentences=1,
    )
    all_text = "\n".join(c.text for c in chunks)
    assert "select-stmt:" not in all_text
    setup_chunks = [c for c in chunks if "CREATE TABLE t1" in c.text]
    assert setup_chunks
    assert setup_chunks[0].weight < 1.0
    assert setup_chunks[0].is_example_heavy is True


def test_definition_list_splits_one_chunk_per_term_with_term_heading() -> None:
    html = """
    <html><head><title>Aggregate Functions</title></head><body>
    <div class="fancy">
      <h1>1. Syntax</h1>
      <p>Aggregate functions compute scalar summaries over groups of rows in SQLite queries.</p>
      <p>
      <h1>2. Descriptions of built-in aggregate functions</h1>
      <dl>
        <dt><p><b>avg(<i>X</i>)</b></p></dt>
        <dd><p>The avg() function returns the average value of all non-NULL X within a group in SQLite queries and returns NULL if empty.</p></dd>
        <dt><p><b>count(<i>X</i>)<br/>count(*)</b></p></dt>
        <dd><p>The count(X) function returns a count of rows where X is not NULL, while count(*) returns the total number of rows.</p></dd>
      </dl>
    </div></body></html>
    """
    chunks = chunk_html_document(
        html=html,
        page_slug="lang_aggfunc",
        base_url="https://www.sqlite.org/lang_aggfunc.html",
        topic_tag="aggregates",
        target_tokens=450,
        overlap_sentences=2,
    )
    avg_chunks = [c for c in chunks if c.heading_path.endswith("> avg(X)")]
    cnt_chunks = [c for c in chunks if "count(X)" in c.heading_path]
    assert len(avg_chunks) == 1
    assert avg_chunks[0].heading_path == "2. Descriptions of built-in aggregate functions > avg(X)"
    assert len(cnt_chunks) == 1
    assert cnt_chunks[0].heading_path == "2. Descriptions of built-in aggregate functions > count(X), count(*)"
    assert "total number of rows" in cnt_chunks[0].text

