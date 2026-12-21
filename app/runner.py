import asyncio
import time
from collections.abc import Mapping

import httpx

from app.config import MODEL_PRICING_PER_1M, settings


def _mapping(value: object, field_name: str) -> Mapping[str, object]:
    if not isinstance(value, dict):
        raise ValueError(f"LLM response field '{field_name}' must be an object.")
    return value


def _first_item(value: object, field_name: str) -> object:
    if not isinstance(value, list) or not value:
        raise ValueError(f"LLM response field '{field_name}' must be a non-empty list.")
    return value[0]


def _token_count(value: object, field_name: str) -> int:
    if not isinstance(value, int) or value < 0:
        raise ValueError(f"LLM response field '{field_name}' must be a non-negative integer.")
    return value


async def execute_llm_call(
    model_name: str, prompt: str
) -> dict[str, str | int | float]:
    started_at = time.perf_counter()

    if model_name in {"mock-fast", "mock-expensive"}:
        await asyncio.sleep(0.15 if model_name == "mock-fast" else 0.65)
        raw_output = (
            "Sorry, here is the response: {broken"
            if "BREAK_JSON" in prompt
            else '{"intent": "refund", "priority": "high", "summary": "Simulated response"}'
        )
        input_tokens = len(prompt) // 4
        output_tokens = len(raw_output) // 4
    elif model_name in {"gpt-4o-mini", "gpt-4o"}:
        if not settings.OPENAI_API_KEY:
            raise ValueError("OPENAI_API_KEY is required to use OpenAI models.")
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                "https://api.openai.com/v1/chat/completions",
                headers={"Authorization": f"Bearer {settings.OPENAI_API_KEY}"},
                json={
                    "model": model_name,
                    "messages": [{"role": "user", "content": prompt}],
                },
            )
        response.raise_for_status()
        payload = _mapping(response.json(), "response")
        choice = _mapping(_first_item(payload.get("choices"), "choices"), "choices[0]")
        message = _mapping(choice.get("message"), "choices[0].message")
        usage = _mapping(payload.get("usage"), "usage")
        raw_output = message.get("content")
        if not isinstance(raw_output, str):
            raise ValueError("OpenAI returned invalid message content.")
        input_tokens = _token_count(usage.get("prompt_tokens"), "usage.prompt_tokens")
        output_tokens = _token_count(
            usage.get("completion_tokens"), "usage.completion_tokens"
        )
    elif model_name == "gemini-3.5-flash-lite":
        if not settings.GEMINI_API_KEY:
            raise ValueError("GEMINI_API_KEY is required to use Gemini models.")
        async with httpx.AsyncClient(timeout=30.0) as client:
            response = await client.post(
                "https://generativelanguage.googleapis.com/v1beta/models/"
                "gemini-3.5-flash-lite:generateContent",
                params={"key": settings.GEMINI_API_KEY},
                json={"contents": [{"parts": [{"text": prompt}]}]},
            )
        response.raise_for_status()
        payload = _mapping(response.json(), "response")
        candidate = _mapping(
            _first_item(payload.get("candidates"), "candidates"), "candidates[0]"
        )
        content = _mapping(candidate.get("content"), "candidates[0].content")
        part = _mapping(
            _first_item(content.get("parts"), "candidates[0].content.parts"),
            "candidates[0].content.parts[0]",
        )
        usage = _mapping(payload.get("usageMetadata"), "usageMetadata")
        raw_output = part.get("text")
        if not isinstance(raw_output, str):
            raise ValueError("Gemini returned invalid message content.")
        input_tokens = _token_count(
            usage.get("promptTokenCount"), "usageMetadata.promptTokenCount"
        )
        output_tokens = _token_count(
            usage.get("candidatesTokenCount"), "usageMetadata.candidatesTokenCount"
        )
    else:
        raise ValueError(f"Unsupported model: {model_name}")

    rates = MODEL_PRICING_PER_1M[model_name]
    cost_usd = round(
        (input_tokens / 1_000_000) * rates["input"]
        + (output_tokens / 1_000_000) * rates["output"],
        6,
    )
    latency_ms = int((time.perf_counter() - started_at) * 1000)
    return {
        "raw_output": raw_output,
        "input_tokens": input_tokens,
        "output_tokens": output_tokens,
        "latency_ms": latency_ms,
        "cost_usd": cost_usd,
    }
