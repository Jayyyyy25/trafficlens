"""Optional structured parsing. Network access occurs only on a configured text request."""

import os
from typing import Literal
from pydantic import BaseModel
from openai import OpenAI, OpenAIError


class Intent(BaseModel):
    action: Literal["closure", "unsupported", "unclear"]
    street: str | None
    cross_streets: list[str]
    requested_period: str | None
    period_match: Literal["unspecified", "compatible", "unavailable"]


class Topic(BaseModel):
    topic: Literal["Trip totals", "Largest increases", "Demand", "Method", "Other"]


def parse(text, catalog, period, *, question=False):
    key = os.getenv("OPENAI_API_KEY")
    if not key:
        return None
    instructions = (
        "Classify this question about the saved result."
        if question
        else f"Extract a single full car closure. Available blocks: {catalog}. "
        f"Available profile: {period}. Extract actual requested names, even when unavailable. "
        "Do not silently substitute streets or periods. A request for a different time or day is unavailable."
    )
    try:
        with OpenAI(api_key=key, timeout=15, max_retries=0) as client:
            return client.responses.parse(
                model=os.getenv("TRAFFICLENS_INTENT_MODEL", "gpt-5.4-mini-2026-03-17"),
                instructions=instructions,
                input=text,
                store=False,
                text_format=Topic if question else Intent,
            ).output_parsed
    except (OpenAIError, ValueError):
        return None
