from datetime import datetime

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
