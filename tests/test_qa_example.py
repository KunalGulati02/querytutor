"""Tests for optional structured SQL examples returned by /ask and QA pipeline."""

from fastapi.testclient import TestClient

from backend.config import Settings
from backend.llm import MockLLMService
from backend.main import create_app
from backend.rag.example_validator import get_dataset_schemas, validate_sql_example
from backend.rag.qa import NOT_COVERED_MESSAGE, QA_SYSTEM_PROMPT, answer_question
from backend.retrieval.retriever import RetrievedChunk


def _select_chunks():
    return [
        RetrievedChunk(
            chunk_id="c_order",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="4. The ORDER BY clause",
            source_url="https://www.sqlite.org/lang_select.html#orderby",
            dialect="sqlite",
            topic_tag="select",
            text="The ORDER BY clause specifies the sort order using ASC or DESC.",
            weight=1.0,
            page_type="reference",
            vector_score=0.85,
            bm25_score=6.0,
            final_score=0.04,
        ),
        RetrievedChunk(
            chunk_id="c_limit",
            page_slug="lang_select",
            page_title="SELECT",
            heading_path="5. The LIMIT clause",
            source_url="https://www.sqlite.org/lang_select.html#limitoffset",
            dialect="sqlite",
            topic_tag="select",
            text="The LIMIT clause places an upper bound on the number of rows returned by SELECT.",
            weight=1.0,
            page_type="reference",
            vector_score=0.82,
            bm25_score=5.5,
            final_score=0.038,
        ),
    ]


class _StubRetriever:
    def retrieve(self, query: str, dialect: str = "sqlite", top_k: int = 6, mode: str = "hybrid", query_variants=None):
        return _select_chunks()


def test_dataset_schemas_include_only_public_create_tables() -> None:
    schemas = get_dataset_schemas()
    assert set(schemas.tables.keys()) == {"school", "shop", "film"}
    assert "CREATE TABLE students" in schemas.ddl_prompt
    assert "CREATE TABLE customers" in schemas.ddl_prompt
    assert "CREATE TABLE films" in schemas.ddl_prompt
    assert "INSERT INTO" not in schemas.ddl_prompt
    assert "gpa" in schemas.tables["school"]["students"]
    assert "students" not in QA_SYSTEM_PROMPT.lower()
    assert "gpa" not in QA_SYSTEM_PROMPT.lower()


def test_valid_sql_examples_pass_validation() -> None:
    schemas = get_dataset_schemas()
    ex1 = validate_sql_example(
        {"dataset_id": "school", "sql": "SELECT full_name, gpa FROM students ORDER BY gpa DESC LIMIT 5"},
        schemas=schemas,
    )
    assert ex1 is not None
    assert ex1.dataset_id == "school"

    ex2 = validate_sql_example(
        {"dataset_id": "film", "sql": "SELECT d.name, f.title FROM directors d LEFT JOIN films f ON d.id = f.director_id"},
        schemas=schemas,
    )
    assert ex2 is not None
    assert ex2.dataset_id == "film"

    ex3 = validate_sql_example(
        {
            "dataset_id": "shop",
            "sql": (
                "SELECT c.full_name, SUM(o.quantity * p.price_cents) AS total_cents "
                "FROM customers c JOIN orders o ON c.id = o.customer_id "
                "JOIN products p ON o.product_id = p.id "
                "GROUP BY c.id, c.full_name ORDER BY total_cents DESC LIMIT 5;"
            ),
        },
        schemas=schemas,
    )
    assert ex3 is not None
    assert ex3.dataset_id == "shop"


def test_qa_returns_valid_example_and_bypasses_citation_pruning() -> None:
    captured_user_prompts = []

    def responder(_sys: str, user_prompt: str) -> str:
        captured_user_prompts.append(user_prompt)
        return (
            '{"covered": true, '
            '"answer": "Sort rows with ORDER BY and DESC [1], then restrict rows with LIMIT [2].", '
            '"used_indices": [1, 2], '
            '"example": {"dataset_id": "school", "sql": "SELECT full_name, gpa FROM students ORDER BY gpa DESC LIMIT 5"}}'
        )

    res = answer_question(
        "how do I print top 5 students by gpa",
        _select_chunks(),
        MockLLMService(responder=responder),
    )
    assert "<schemas>" in captured_user_prompts[0]
    assert "CREATE TABLE students" in captured_user_prompts[0]
    assert res.covered is True
    assert res.example is not None
    assert res.example.dataset_id == "school"
    assert res.example.sql == "SELECT full_name, gpa FROM students ORDER BY gpa DESC LIMIT 5"


def test_qa_missing_example_returns_none() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "Use ORDER BY with DESC [1].", "used_indices": [1]}'
        )
    )
    res = answer_question("how do I sort rows?", _select_chunks(), llm)
    assert res.covered is True
    assert res.example is None


def test_qa_malformed_examples_become_none_without_failing_or_altering_covered() -> None:
    malformed_payloads = [
        '"SELECT * FROM students"',
        '{"dataset_id": "school_hidden", "sql": "SELECT * FROM students"}',
        '{"dataset_id": "unknown", "sql": "SELECT * FROM students"}',
        '{"dataset_id": "school", "sql": ""}',
        '{"dataset_id": "school", "sql": "DELETE FROM students WHERE id = 1"}',
        '{"dataset_id": "school", "sql": "SELECT * FROM students; DROP TABLE students;"}',
        '{"dataset_id": "school", "sql": "PRAGMA table_info(students)"}',
        '{"dataset_id": "school", "sql": "SELECT fake_col FROM students"}',
        '{"dataset_id": "school", "sql": "SELECT * FROM customers"}',
        '{"dataset_id": "school", "sql": "SELECT * FROM sqlite_schema"}',
    ]
    for bad_json in malformed_payloads:
        llm = MockLLMService(
            responder=lambda _s, _u, bj=bad_json: (
                f'{{"covered": true, "answer": "Use ORDER BY with DESC [1].", "used_indices": [1], "example": {bj}}}'
            )
        )
        res = answer_question("how do I sort rows?", _select_chunks(), llm)
        assert res.covered is True
        assert res.example is None, f"Malformed example should be None for {bad_json}"


def test_qa_not_covered_discards_example() -> None:
    llm = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": false, "answer": "Not covered.", "used_indices": [], '
            '"example": {"dataset_id": "school", "sql": "SELECT * FROM students"}}'
        )
    )
    res = answer_question("what is a good pizza topping?", _select_chunks(), llm)
    assert res.covered is False
    assert res.answer == NOT_COVERED_MESSAGE
    assert res.example is None

    # Also discard example if citation pruning removes all sentences and turns covered -> False.
    llm_pruned = MockLLMService(
        responder=lambda _s, _u: (
            '{"covered": true, "answer": "Quantum astrophysics databases synchronize orbits [1].", '
            '"used_indices": [1], '
            '"example": {"dataset_id": "school", "sql": "SELECT full_name FROM students"}}'
        )
    )
    res_pruned = answer_question("nonsense?", _select_chunks(), llm_pruned)
    assert res_pruned.covered is False
    assert res_pruned.example is None


def test_ask_endpoint_includes_example_field_or_null() -> None:
    s = Settings(LLM_PROVIDER="mock", LLM_API_KEY="test-key", LLM_MODEL="test-model", QUERY_REWRITE_ENABLED=False)

    app_valid = create_app(
        settings_override=s,
        llm_override=MockLLMService(
            responder=lambda _s, _u: (
                '{"covered": true, "answer": "Use ORDER BY with DESC [1].", "used_indices": [1], '
                '"example": {"dataset_id": "school", "sql": "SELECT full_name, gpa FROM students ORDER BY gpa DESC LIMIT 5"}}'
            )
        ),
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app_valid) as client:
        r = client.post("/ask", json={"question": "top 5 students", "dialect": "sqlite"})
        assert r.status_code == 200
        data = r.json()
        assert data["covered"] is True
        assert data["example"] == {
            "dataset_id": "school",
            "sql": "SELECT full_name, gpa FROM students ORDER BY gpa DESC LIMIT 5",
        }

    app_bad = create_app(
        settings_override=s,
        llm_override=MockLLMService(
            responder=lambda _s, _u: (
                '{"covered": true, "answer": "Use ORDER BY with DESC [1].", "used_indices": [1], '
                '"example": {"dataset_id": "school", "sql": "DROP TABLE students"}}'
            )
        ),
        retriever_override=_StubRetriever(),  # type: ignore[arg-type]
        skip_startup_validation=True,
    )
    with TestClient(app_bad) as client:
        r = client.post("/ask", json={"question": "top 5 students", "dialect": "sqlite"})
        assert r.status_code == 200
        data = r.json()
        assert data["covered"] is True
        assert data["example"] is None
