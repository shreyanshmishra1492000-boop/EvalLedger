import asyncio
import json
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager
from pathlib import Path

import httpx
from fastapi import Depends, FastAPI, HTTPException, status
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy import select
from sqlalchemy.exc import IntegrityError
from sqlalchemy.orm import Session, selectinload

from app.config import MODEL_PRICING_PER_1M, settings
from app.database import Base, engine, get_db
from app.models import EvalResult, EvalRun, TestCase, TestSuite
from app.runner import execute_llm_call
from app.schemas import (
    EvalResultResponse,
    EvalRunCreate,
    EvalRunResponse,
    TestSuiteCreate,
    TestSuiteResponse,
)

STATIC_DIR = Path(__file__).resolve().parent.parent / "static"


@asynccontextmanager
async def lifespan(_: FastAPI) -> AsyncGenerator[None, None]:
    Base.metadata.create_all(bind=engine)
    yield


app = FastAPI(title=settings.APP_NAME, lifespan=lifespan)
app.mount("/static", StaticFiles(directory=STATIC_DIR), name="static")


@app.get("/", include_in_schema=False)
def dashboard() -> FileResponse:
    return FileResponse(STATIC_DIR / "index.html")


@app.post(
    "/api/suites",
    response_model=TestSuiteResponse,
    status_code=status.HTTP_201_CREATED,
)
def create_suite(
    payload: TestSuiteCreate, db: Session = Depends(get_db)
) -> TestSuite:
    existing_id = db.scalar(
        select(TestSuite.id).where(TestSuite.name == payload.name)
    )
    if existing_id is not None:
        raise HTTPException(
            status_code=400,
            detail="A test suite with this name already exists.",
        )

    suite = TestSuite(
        name=payload.name,
        description=payload.description,
        cases=[TestCase(**case.model_dump()) for case in payload.cases],
    )
    db.add(suite)
    try:
        db.commit()
    except IntegrityError as error:
        db.rollback()
        raise HTTPException(
            status_code=400,
            detail="A test suite with this name already exists.",
        ) from error
    db.refresh(suite)
    return suite


@app.get("/api/suites", response_model=list[TestSuiteResponse])
def list_suites(db: Session = Depends(get_db)) -> list[TestSuite]:
    statement = select(TestSuite).options(selectinload(TestSuite.cases))
    return list(db.scalars(statement).all())


def _run_response(run: EvalRun) -> EvalRunResponse:
    results = [
        EvalResultResponse(
            id=result.id,
            run_id=result.run_id,
            case_id=result.case_id,
            case_name=result.case.name,
            case_input=result.case.input_text,
            raw_output=result.raw_output,
            input_tokens=result.input_tokens,
            output_tokens=result.output_tokens,
            cost_usd=result.cost_usd,
            latency_ms=result.latency_ms,
            passed=result.passed,
            failure_reasons=result.failure_reasons,
        )
        for result in run.results
    ]
    total_cases = len(results)
    passed_cases = sum(result.passed for result in results)
    return EvalRunResponse(
        id=run.id,
        suite_id=run.suite_id,
        run_label=run.run_label,
        model_name=run.model_name,
        prompt_template=run.prompt_template,
        created_at=run.created_at,
        total_cases=total_cases,
        passed_cases=passed_cases,
        pass_rate=passed_cases / total_cases if total_cases else 0.0,
        total_cost_usd=round(sum(result.cost_usd for result in results), 6),
        avg_latency_ms=(
            round(sum(result.latency_ms for result in results) / total_cases, 2)
            if total_cases
            else 0.0
        ),
        results=results,
    )


def _evaluate_output(output: str, case: TestCase, latency_ms: int) -> list[str]:
    reasons: list[str] = []
    parsed_output: object | None = None
    valid_json = True
    try:
        parsed_output = json.loads(output)
    except json.JSONDecodeError:
        valid_json = False

    if case.must_be_json and not valid_json:
        reasons.append("Output is not valid JSON")

    if case.required_json_keys:
        if not valid_json or not isinstance(parsed_output, dict):
            reasons.append("Required JSON keys could not be checked")
        else:
            required_keys = [
                key.strip()
                for key in case.required_json_keys.split(",")
                if key.strip()
            ]
            missing_keys = [key for key in required_keys if key not in parsed_output]
            if missing_keys:
                reasons.append(f"Missing JSON keys: {', '.join(missing_keys)}")

    if case.must_contain and case.must_contain not in output:
        reasons.append(f"Output does not contain: {case.must_contain}")
    if case.max_latency_ms is not None and latency_ms > case.max_latency_ms:
        reasons.append(f"Latency exceeded {case.max_latency_ms} ms")
    return reasons


@app.post(
    "/api/runs",
    response_model=EvalRunResponse,
    status_code=status.HTTP_201_CREATED,
)
async def create_run(
    payload: EvalRunCreate, db: Session = Depends(get_db)
) -> EvalRunResponse:
    if payload.model_name not in MODEL_PRICING_PER_1M:
        raise HTTPException(status_code=400, detail="Unsupported model.")
    if payload.model_name in {"gpt-4o-mini", "gpt-4o"} and not settings.OPENAI_API_KEY:
        raise HTTPException(
            status_code=400,
            detail="OPENAI_API_KEY is required to use OpenAI models.",
        )
    if payload.model_name == "gemini-2.5-flash" and not settings.GEMINI_API_KEY:
        raise HTTPException(
            status_code=400,
            detail="GEMINI_API_KEY is required to use Gemini models.",
        )

    suite = db.scalar(
        select(TestSuite)
        .where(TestSuite.id == payload.suite_id)
        .options(selectinload(TestSuite.cases))
    )
    if suite is None:
        raise HTTPException(status_code=404, detail="Test suite not found.")
    if not suite.cases:
        raise HTTPException(
            status_code=400,
            detail="Cannot run an evaluation for a suite with no cases.",
        )

    semaphore = asyncio.Semaphore(5)

    async def evaluate_case(
        case: TestCase,
    ) -> tuple[TestCase, dict[str, str | int | float], list[str]]:
        prompt = payload.prompt_template.replace("{input}", case.input_text)
        async with semaphore:
            try:
                result = await execute_llm_call(payload.model_name, prompt)
            except (
                httpx.HTTPError,
                ValueError,
                KeyError,
                IndexError,
                TypeError,
            ) as error:
                failure = f"LLM call failed ({type(error).__name__})"
                return case, {
                    "raw_output": failure,
                    "input_tokens": 0,
                    "output_tokens": 0,
                    "latency_ms": 0,
                    "cost_usd": 0.0,
                }, [failure]

        raw_output = result["raw_output"]
        latency_ms = result["latency_ms"]
        if not isinstance(raw_output, str) or not isinstance(latency_ms, int):
            failure = "LLM call returned invalid result data"
            return case, {
                "raw_output": failure,
                "input_tokens": 0,
                "output_tokens": 0,
                "latency_ms": 0,
                "cost_usd": 0.0,
            }, [failure]
        failures = _evaluate_output(raw_output, case, latency_ms)
        return case, result, failures

    case_results = await asyncio.gather(
        *(evaluate_case(case) for case in suite.cases)
    )
    run = EvalRun(
        suite_id=suite.id,
        run_label=payload.run_label,
        model_name=payload.model_name,
        prompt_template=payload.prompt_template,
    )
    for case, result, failures in case_results:
        run.results.append(
            EvalResult(
                case=case,
                raw_output=str(result["raw_output"]),
                input_tokens=int(result["input_tokens"]),
                output_tokens=int(result["output_tokens"]),
                cost_usd=float(result["cost_usd"]),
                latency_ms=int(result["latency_ms"]),
                passed=not failures,
                failure_reasons="; ".join(failures)[:300] if failures else None,
            )
        )

    db.add(run)
    db.commit()
    persisted_run = db.scalar(
        select(EvalRun)
        .where(EvalRun.id == run.id)
        .options(
            selectinload(EvalRun.results).selectinload(EvalResult.case)
        )
    )
    if persisted_run is None:
        raise HTTPException(status_code=500, detail="The evaluation run was not saved.")
    return _run_response(persisted_run)


@app.get("/api/runs", response_model=list[EvalRunResponse])
def list_runs(db: Session = Depends(get_db)) -> list[EvalRunResponse]:
    statement = (
        select(EvalRun)
        .options(selectinload(EvalRun.results).selectinload(EvalResult.case))
        .order_by(EvalRun.created_at.desc())
    )
    return [_run_response(run) for run in db.scalars(statement).all()]
