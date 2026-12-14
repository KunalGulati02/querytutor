"""FastAPI application entrypoint for QueryTutor."""

from contextlib import asynccontextmanager
from typing import List, Optional

from fastapi import FastAPI, HTTPException, Request
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel, Field

from backend.config import (
    Settings,
    StartupConfigError,
    get_settings,
    validate_startup_config,
)
from backend.llm import LLMProviderError, LLMService, create_llm_service
from backend.rag.qa import QAGenerationError, answer_question
from backend.retrieval.query_rewriter import rewrite_query_for_docs
from backend.retrieval.retriever import HybridRetriever


class AskRequest(BaseModel):
    question: str = Field(..., min_length=1, max_length=2000)
    dialect: str = Field(default="sqlite")


class CitationOut(BaseModel):
    index: int
    label: str
    page_title: str
    heading_path: str
    source_url: str
    excerpt: str


class AskResponse(BaseModel):
    covered: bool
    answer: str
    citations: List[CitationOut]
    dialect: str


class IngestedPageOut(BaseModel):
    page_slug: str
    page_title: str
    topic_tag: str
    dialect: str
    chunk_count: int


def create_app(
    settings_override: Optional[Settings] = None,
    llm_override: Optional[LLMService] = None,
    retriever_override: Optional[HybridRetriever] = None,
    skip_startup_validation: bool = False,
) -> FastAPI:
    """Create and configure the QueryTutor FastAPI app."""
    settings = settings_override or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        if not skip_startup_validation:
            validate_startup_config(settings)
            app.state.llm = llm_override or create_llm_service(settings)
        else:
            app.state.llm = llm_override
        app.state.retriever = retriever_override or HybridRetriever(settings)
        yield

    app = FastAPI(title="QueryTutor API", version="0.1.0", lifespan=lifespan)

    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_credentials=True,
        allow_methods=["GET", "POST", "OPTIONS"],
        allow_headers=["Content-Type", "Authorization"],
    )

    @app.get("/health")
    def health() -> dict:
        return {
            "status": "ok",
            "dialect": "sqlite",
            "provider": settings.llm_provider or "unconfigured",
        }

    @app.get("/sources", response_model=List[IngestedPageOut])
    def list_sources(request: Request) -> List[IngestedPageOut]:
        retriever: HybridRetriever = request.app.state.retriever
        try:
            pages = retriever.list_ingested_pages()
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc
        return [IngestedPageOut(**p) for p in pages]

    @app.post("/ask", response_model=AskResponse)
    def ask(payload: AskRequest, request: Request) -> AskResponse:
        if payload.dialect != "sqlite":
            raise HTTPException(
                status_code=400,
                detail=f"Unsupported dialect '{payload.dialect}'. Only 'sqlite' is enabled.",
            )

        retriever: HybridRetriever = request.app.state.retriever
        llm: Optional[LLMService] = request.app.state.llm
        if llm is None:
            raise HTTPException(
                status_code=503, detail="LLM service is not initialized."
            )

        try:
            rewrite_variants = (
                rewrite_query_for_docs(
                    payload.question,
                    llm=llm,
                    cache_path=settings.get_query_rewrite_cache_path(),
                    model_name=settings.llm_model,
                ).queries
                if settings.query_rewrite_enabled
                else []
            )
            retrieve_kwargs = (
                {"query_variants": rewrite_variants}
                if len(rewrite_variants) > 1
                else {}
            )
            chunks = retriever.retrieve(
                query=payload.question,
                dialect=payload.dialect,
                top_k=settings.retrieval_top_k,
                mode="hybrid",
                **retrieve_kwargs,
            )
            result = answer_question(
                question=payload.question,
                chunks=chunks,
                llm=llm,
            )
        except QAGenerationError as exc:
            raise HTTPException(
                status_code=502,
                detail=str(exc),
            ) from exc
        except LLMProviderError as exc:
            raise HTTPException(
                status_code=502,
                detail=f"The language model request could not be completed: {exc}",
            ) from exc
        except RuntimeError as exc:
            raise HTTPException(status_code=503, detail=str(exc)) from exc

        return AskResponse(
            covered=result.covered,
            answer=result.answer,
            citations=[
                CitationOut(
                    index=c.index,
                    label=c.label,
                    page_title=c.page_title,
                    heading_path=c.heading_path,
                    source_url=c.source_url,
                    excerpt=c.excerpt,
                )
                for c in result.citations
            ],
            dialect=payload.dialect,
        )

    return app


app = create_app()


def main() -> None:
    import sys
    import uvicorn

    settings = get_settings()
    try:
        validate_startup_config(settings)
    except StartupConfigError as exc:
        print(str(exc), file=sys.stderr)
        sys.exit(1)

    uvicorn.run(
        "backend.main:app",
        host=settings.backend_host,
        port=settings.backend_port,
        reload=False,
    )


if __name__ == "__main__":
    main()
