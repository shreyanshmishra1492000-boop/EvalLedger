from datetime import datetime
from typing import Literal

from pydantic import BaseModel, ConfigDict, Field


class TestCaseCreate(BaseModel):
    name: str = Field(max_length=120)
    input_text: str
    must_be_json: bool = False
    required_json_keys: str | None = Field(default=None, max_length=300)
    must_contain: str | None = Field(default=None, max_length=200)
    max_latency_ms: int | None = None


class TestCaseResponse(TestCaseCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    suite_id: int


class TestSuiteCreate(BaseModel):
    name: str = Field(max_length=120)
    description: str | None = Field(default=None, max_length=300)
    cases: list[TestCaseCreate] = Field(default_factory=list)


class TestSuiteResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    name: str
    description: str | None = None
    created_at: datetime
    cases: list[TestCaseResponse] = Field(default_factory=list)


class EvalRunCreate(BaseModel):
    suite_id: int
    run_label: str = Field(max_length=100)
    model_name: str = Field(max_length=80)
    prompt_template: str


class EvalResultResponse(BaseModel):
    model_config = ConfigDict(from_attributes=True)

    id: int
    run_id: int
    case_id: int
    case_name: str = ""
    case_input: str = ""
    raw_output: str
    input_tokens: int = 0
    output_tokens: int = 0
    cost_usd: float = 0.0
    latency_ms: int = 0
    passed: bool = True
    failure_reasons: str | None = None


class EvalRunResponse(EvalRunCreate):
    model_config = ConfigDict(from_attributes=True)

    id: int
    created_at: datetime
    total_cases: int = 0
    passed_cases: int = 0
    pass_rate: float = 0.0
    total_cost_usd: float = 0.0
    avg_latency_ms: float = 0.0
    results: list[EvalResultResponse] = Field(default_factory=list)


class CaseDiffResponse(BaseModel):
    case_id: int
    case_name: str
    status: Literal[
        "REGRESSED",
        "FIXED",
        "UNCHANGED_PASS",
        "UNCHANGED_FAIL",
        "NEW_CASE",
    ]
    baseline_passed: bool | None
    candidate_passed: bool | None
    baseline_cost_usd: float
    candidate_cost_usd: float
    cost_diff_usd: float
    baseline_latency_ms: int
    candidate_latency_ms: int
    latency_diff_ms: int
    baseline_output: str | None
    candidate_output: str | None
    candidate_failure_reasons: str | None


class RunCompareResponse(BaseModel):
    suite_id: int
    baseline_run_id: int
    baseline_label: str
    baseline_model: str
    candidate_run_id: int
    candidate_label: str
    candidate_model: str
    baseline_pass_rate: float
    candidate_pass_rate: float
    pass_rate_delta: float
    baseline_total_cost_usd: float
    candidate_total_cost_usd: float
    cost_delta_usd: float
    cost_delta_pct: float | None
    baseline_avg_latency_ms: float
    candidate_avg_latency_ms: float
    latency_delta_ms: float
    regressed_count: int
    fixed_count: int
    case_diffs: list[CaseDiffResponse]


class DemoSeedResponse(BaseModel):
    message: Literal["Demo suite and sample runs created"]
    suite_id: int


class CategoryRating(BaseModel):
    category: str
    stars: float = Field(ge=0.0, le=5.0)
    passed_count: int
    total_count: int


class TrendPoint(BaseModel):
    run_id: int
    run_label: str
    model_name: str
    pass_rate: float
    total_cost_usd: float
    avg_latency_ms: float
    created_at: datetime


class AnalyticsSummaryResponse(BaseModel):
    overall_quality_score: float = Field(ge=0.0, le=5.0)
    overall_pass_rate: float = Field(ge=0.0, le=100.0)
    total_tests_evaluated: int
    total_tests_passed: int
    total_spend_usd: float
    avg_latency_ms: float
    category_ratings: list[CategoryRating]
    trend_points: list[TrendPoint]


class ChatRequest(BaseModel):
    message: str = Field(min_length=1, max_length=2000)
    suite_id: int | None = None
    run_id: int | None = None
    provider: Literal["auto", "openai", "gemini", "mock"] = "auto"


class ChatResponse(BaseModel):
    reply: str
    provider_used: str
