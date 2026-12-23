"""Provider-agnostic LLM service interface."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
import logging
import re
from typing import Callable, Optional

from backend.config import Settings


@dataclass
class LLMResponse:
    """Structured response from an LLM provider."""

    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    thoughts_tokens: int = 0
    model: str = ""
    provider_retries: int = 0
    rate_limited: bool = False


class _ProviderRetryObserver(logging.Handler):
    """Lightweight log observer that counts HTTP retries/429s without recording URLs or secrets."""

    def __init__(self) -> None:
        super().__init__(level=logging.INFO)
        self.http_requests = 0
        self.rate_limited = False

    def emit(self, record: logging.LogRecord) -> None:
        msg = record.getMessage()
        if "HTTP Request:" in msg or record.name.startswith("google_genai"):
            if "HTTP/" in msg:
                self.http_requests += 1
            if "429" in msg:
                self.rate_limited = True
        elif "retrying" in msg.lower():
            self.http_requests += 1
            if "429" in msg:
                self.rate_limited = True


class LLMProviderError(RuntimeError):
    """Raised when an LLM call fails or returns an empty response."""

    def __init__(
        self,
        message: str,
        *,
        status_code: int = 502,
        user_message: Optional[str] = None,
        retry_after_seconds: Optional[int] = None,
        provider_retries: int = 0,
        rate_limited: bool = False,
    ) -> None:
        super().__init__(message)
        self.status_code = status_code
        self.user_message = user_message or message
        self.retry_after_seconds = retry_after_seconds
        self.provider_retries = provider_retries
        self.rate_limited = rate_limited


def _format_retry_duration(seconds: int) -> str:
    if seconds >= 3600:
        hours = seconds // 3600
        mins = (seconds % 3600) // 60
        return f"about {hours}h {mins}m" if mins else f"about {hours}h"
    if seconds >= 60:
        mins = max(1, seconds // 60)
        return f"about {mins}m"
    return f"{seconds}s"


def _build_provider_error(provider: str, model: str, exc: Exception) -> LLMProviderError:
    """Convert raw provider SDK exceptions into clean, actionable errors without dumping raw payloads."""
    if isinstance(exc, LLMProviderError):
        return exc

    raw = str(exc)
    low = raw.lower()

    retry_secs: Optional[int] = None
    delay_match = re.search(r"retryDelay['\"]?\s*:\s*['\"](\d+)s", raw)
    if delay_match:
        retry_secs = int(delay_match.group(1))
    else:
        sec_match = re.search(r"retry in (\d+(?:\.\d+)?)s", low)
        if sec_match:
            retry_secs = max(1, int(round(float(sec_match.group(1)))))

    hms_match = re.search(r"retry in (\d+h(?:\d+m)?)", low)
    retry_phrase = (
        f"in {_format_retry_duration(retry_secs)}"
        if retry_secs is not None
        else (f"in {hms_match.group(1)}" if hms_match else "later")
    )

    limit_match = re.search(r"(?:quotaValue['\"]?\s*:\s*['\"]|limit:\s*)(\d+)", raw)
    limit_val = limit_match.group(1) if limit_match else ""

    if any(tok in low for tok in ("429", "resource_exhausted", "rate limit", "rate_limit", "quota")):
        is_daily = any(tok in low for tok in ("perday", "per_day", "per day", "requests per day"))
        if is_daily:
            quota_note = f" ({limit_val} requests/day on {model})" if limit_val else f" for {model}"
            user_msg = (
                f"Daily AI request quota reached{quota_note}. "
                f"Retry {retry_phrase}, or switch to another model."
            )
            internal_msg = f"{provider} request failed: 429 RESOURCE_EXHAUSTED PerDay quota exceeded for {model}."
        else:
            user_msg = f"AI provider rate limit reached for {model}. Please wait a moment and try again."
            internal_msg = f"{provider} request failed: 429 rate limit reached for {model}."
        return LLMProviderError(
            internal_msg,
            status_code=429,
            user_message=user_msg,
            retry_after_seconds=retry_secs,
        )

    if any(tok in low for tok in ("503", "unavailable", "high demand", "overloaded")):
        return LLMProviderError(
            f"{provider} request failed: 503 UNAVAILABLE for {model}.",
            status_code=503,
            user_message=f"The AI service ({model}) is temporarily experiencing high demand. Please try again in a moment.",
        )

    if isinstance(exc, TimeoutError) or any(
        tok in low for tok in ("timed out", "timeout", "deadline exceeded", "504")
    ):
        return LLMProviderError(
            f"{provider} request failed: timed out for {model}.",
            status_code=504,
            user_message="The AI request timed out. Please try again.",
        )

    if any(tok in low for tok in ("401", "403", "invalid_api_key", "api key", "permission_denied", "404")):
        return LLMProviderError(
            f"{provider} request failed: authentication or model configuration error for {model}.",
            status_code=502,
            user_message=f"AI provider configuration error for {provider} ({model}). Check your API key and model name.",
        )

    return LLMProviderError(
        f"{provider} request failed for {model}.",
        status_code=502,
        user_message="The language model request could not be completed. Please try again.",
    )


class LLMService(ABC):
    """Abstract interface for text generation across LLM providers."""

    @abstractmethod
    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        """Generate a completion given system and user prompts."""


class OpenAILLMService(LLMService):
    """OpenAI (and OpenAI-compatible) chat completions provider."""

    def __init__(
        self,
        api_key: str,
        model: str,
        base_url: str = "",
        timeout_seconds: float = 25.0,
    ) -> None:
        from openai import OpenAI

        kwargs: dict = {"api_key": api_key, "timeout": float(timeout_seconds)}
        if base_url.strip():
            kwargs["base_url"] = base_url.strip()
        self._client = OpenAI(**kwargs)
        self._model = model

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        try:
            resp = self._client.chat.completions.create(
                model=self._model,
                temperature=temperature,
                messages=[
                    {"role": "system", "content": system_prompt},
                    {"role": "user", "content": user_prompt},
                ],
            )
            text = (resp.choices[0].message.content or "").strip()
            usage = getattr(resp, "usage", None)
            return LLMResponse(
                text=text,
                input_tokens=getattr(usage, "prompt_tokens", 0) or 0,
                output_tokens=getattr(usage, "completion_tokens", 0) or 0,
                model=self._model,
            )
        except Exception as exc:  # noqa: BLE001
            raise _build_provider_error("OpenAI", self._model, exc) from exc


class GeminiLLMService(LLMService):
    """Google Gemini API provider using google-genai."""

    def __init__(
        self,
        api_key: str,
        model: str,
        thinking_level: Optional[str] = None,
        thinking_budget: Optional[int] = None,
        timeout_seconds: float = 25.0,
    ) -> None:
        from google import genai
        from google.genai import types

        timeout_ms = max(1000, int(round(float(timeout_seconds) * 1000)))
        self._client = genai.Client(
            api_key=api_key,
            http_options=types.HttpOptions(
                retry_options=types.HttpRetryOptions(
                    attempts=2,
                    initial_delay=0.5,
                    max_delay=2.0,
                ),
                timeout=timeout_ms,
            ),
        )
        self._model = model
        self._thinking_level = thinking_level
        self._thinking_budget = thinking_budget

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        from google.genai import types

        observer = _ProviderRetryObserver()
        httpx_logger = logging.getLogger("httpx")
        genai_logger = logging.getLogger("google_genai")
        httpx_prev_level = httpx_logger.level
        httpx_logger.addHandler(observer)
        genai_logger.addHandler(observer)
        if httpx_logger.level == logging.NOTSET or httpx_logger.level > logging.INFO:
            httpx_logger.setLevel(logging.INFO)
        try:
            cfg_kwargs = {
                "system_instruction": system_prompt,
                "temperature": temperature,
            }
            if temperature == 0.0:
                cfg_kwargs["top_k"] = 1
                cfg_kwargs["seed"] = 0
            if json_mode:
                cfg_kwargs["response_mime_type"] = "application/json"
            if self._thinking_budget is not None or self._thinking_level:
                tc_kwargs = {}
                if self._thinking_budget is not None:
                    tc_kwargs["thinking_budget"] = self._thinking_budget
                elif self._thinking_level:
                    tc_kwargs["thinking_level"] = self._thinking_level
                cfg_kwargs["thinking_config"] = types.ThinkingConfig(**tc_kwargs)
            resp = self._client.models.generate_content(
                model=self._model,
                contents=user_prompt,
                config=types.GenerateContentConfig(**cfg_kwargs),
            )
            text = (getattr(resp, "text", None) or "").strip()
            usage = getattr(resp, "usage_metadata", None)
            return LLMResponse(
                text=text,
                input_tokens=getattr(usage, "prompt_token_count", 0) or 0,
                output_tokens=getattr(usage, "candidates_token_count", 0) or 0,
                thoughts_tokens=getattr(usage, "thoughts_token_count", 0) or 0,
                model=self._model,
                provider_retries=max(0, observer.http_requests - 1),
                rate_limited=observer.rate_limited,
            )
        except Exception as exc:  # noqa: BLE001
            err = _build_provider_error("Gemini", self._model, exc)
            err.provider_retries = max(err.provider_retries, max(0, observer.http_requests - 1))
            err.rate_limited = err.rate_limited or observer.rate_limited or err.status_code == 429
            raise err from exc
        finally:
            httpx_logger.removeHandler(observer)
            genai_logger.removeHandler(observer)
            httpx_logger.setLevel(httpx_prev_level)


class AnthropicLLMService(LLMService):
    """Anthropic Claude API provider."""

    def __init__(
        self, api_key: str, model: str, timeout_seconds: float = 25.0
    ) -> None:
        from anthropic import Anthropic

        self._client = Anthropic(api_key=api_key, timeout=float(timeout_seconds))
        self._model = model

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        try:
            resp = self._client.messages.create(
                model=self._model,
                max_tokens=1500,
                temperature=temperature,
                system=system_prompt,
                messages=[{"role": "user", "content": user_prompt}],
            )
            chunks = [
                block.text for block in resp.content if getattr(block, "type", "") == "text"
            ]
            text = "\n".join(chunks).strip()
            usage = getattr(resp, "usage", None)
            return LLMResponse(
                text=text,
                input_tokens=getattr(usage, "input_tokens", 0) or 0,
                output_tokens=getattr(usage, "output_tokens", 0) or 0,
                model=self._model,
            )
        except Exception as exc:  # noqa: BLE001
            raise _build_provider_error("Anthropic", self._model, exc) from exc


class MockLLMService(LLMService):
    """Deterministic mock LLM strictly for automated unit/integration tests."""

    def __init__(
        self,
        responder: Optional[Callable[[str, str], str]] = None,
    ) -> None:
        self._responder = responder

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
        json_mode: bool = False,
    ) -> LLMResponse:
        if self._responder is not None:
            return LLMResponse(
                text=self._responder(system_prompt, user_prompt),
                model="mock-test",
            )
        return LLMResponse(
            text='{"covered": true, "answer": "Mock response citing [1].", "used_indices": [1]}',
            model="mock-test",
        )


def create_llm_service(settings: Settings) -> LLMService:
    """Instantiate the configured non-mock LLM service."""
    provider = settings.llm_provider.strip().lower()
    timeout_s = float(getattr(settings, "llm_timeout_seconds", 25.0))
    if provider in ("openai", "openai_compatible"):
        return OpenAILLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            base_url=settings.llm_base_url,
            timeout_seconds=timeout_s,
        )
    if provider == "gemini":
        return GeminiLLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            thinking_level=settings.llm_thinking_level,
            thinking_budget=settings.llm_thinking_budget,
            timeout_seconds=timeout_s,
        )
    if provider == "anthropic":
        return AnthropicLLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            timeout_seconds=timeout_s,
        )
    raise ValueError(
        f"Unsupported LLM_PROVIDER '{settings.llm_provider}'. "
        "Expected one of: openai, openai_compatible, gemini, anthropic."
    )
