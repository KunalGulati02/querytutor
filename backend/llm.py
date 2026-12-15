"""Provider-agnostic LLM service interface."""

from abc import ABC, abstractmethod
from dataclasses import dataclass
from typing import Callable, Optional

from backend.config import Settings


@dataclass
class LLMResponse:
    """Structured response from an LLM provider."""

    text: str
    input_tokens: int = 0
    output_tokens: int = 0
    model: str = ""


class LLMProviderError(RuntimeError):
    """Raised when an LLM call fails or returns an empty response."""


class LLMService(ABC):
    """Abstract interface for text generation across LLM providers."""

    @abstractmethod
    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> LLMResponse:
        """Generate a completion given system and user prompts."""


class OpenAILLMService(LLMService):
    """OpenAI (and OpenAI-compatible) chat completions provider."""

    def __init__(self, api_key: str, model: str, base_url: str = "") -> None:
        from openai import OpenAI

        kwargs = {"api_key": api_key}
        if base_url.strip():
            kwargs["base_url"] = base_url.strip()
        self._client = OpenAI(**kwargs)
        self._model = model

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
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
            raise LLMProviderError(f"OpenAI request failed: {exc}") from exc


class GeminiLLMService(LLMService):
    """Google Gemini API provider using google-genai."""

    def __init__(self, api_key: str, model: str) -> None:
        from google import genai

        self._client = genai.Client(api_key=api_key)
        self._model = model

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
    ) -> LLMResponse:
        from google.genai import types

        try:
            cfg_kwargs = {
                "system_instruction": system_prompt,
                "temperature": temperature,
            }
            if temperature == 0.0:
                cfg_kwargs["top_k"] = 1
                cfg_kwargs["seed"] = 0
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
                model=self._model,
            )
        except Exception as exc:  # noqa: BLE001
            raise LLMProviderError(f"Gemini request failed: {exc}") from exc


class AnthropicLLMService(LLMService):
    """Anthropic Claude API provider."""

    def __init__(self, api_key: str, model: str) -> None:
        from anthropic import Anthropic

        self._client = Anthropic(api_key=api_key)
        self._model = model

    def generate(
        self,
        system_prompt: str,
        user_prompt: str,
        temperature: float = 0.1,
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
            raise LLMProviderError(f"Anthropic request failed: {exc}") from exc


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
    if provider in ("openai", "openai_compatible"):
        return OpenAILLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
            base_url=settings.llm_base_url,
        )
    if provider == "gemini":
        return GeminiLLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
        )
    if provider == "anthropic":
        return AnthropicLLMService(
            api_key=settings.llm_api_key,
            model=settings.llm_model,
        )
    raise ValueError(
        f"Unsupported LLM_PROVIDER '{settings.llm_provider}'. "
        "Expected one of: openai, openai_compatible, gemini, anthropic."
    )
