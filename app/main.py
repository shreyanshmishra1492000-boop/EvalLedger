import asyncio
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
from app.evaluator import evaluate_output
from app.models import EvalResult, EvalRun, TestCase, TestSuite
from app.runner import execute_llm_call
from app.schemas import (
    CaseDiffResponse,
    EvalResultResponse,
    EvalRunCreate,
    EvalRunResponse,
    RunCompareResponse,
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
        pass_rate=(
            round((passed_cases / total_cases) * 100, 1) if total_cases else 0.0
        ),
        total_cost_usd=round(sum(result.cost_usd for result in results), 6),
        avg_latency_ms=(
            round(sum(result.latency_ms for result in results) / total_cases, 2)
            if total_cases
            else 0.0
        ),
        results=results,
    )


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
    ) -> tuple[TestCase, dict[str, str | int | float], bool, str | None]:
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
                }, False, failure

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
            }, False, failure
        passed, failure_reasons = evaluate_output(raw_output, latency_ms, case)
        return case, result, passed, failure_reasons

    case_results = await asyncio.gather(
        *(evaluate_case(case) for case in suite.cases)
    )
    run = EvalRun(
        suite_id=suite.id,
        run_label=payload.run_label,
        model_name=payload.model_name,
        prompt_template=payload.prompt_template,
    )
    for case, result, passed, failure_reasons in case_results:
        run.results.append(
            EvalResult(
                case=case,
                raw_output=str(result["raw_output"]),
                input_tokens=int(result["input_tokens"]),
                output_tokens=int(result["output_tokens"]),
                cost_usd=float(result["cost_usd"]),
                latency_ms=int(result["latency_ms"]),
                passed=passed,
                failure_reasons=failure_reasons,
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


@app.get("/api/runs/compare", response_model=RunCompareResponse)
def compare_runs(
    baseline_id: int,
    candidate_id: int,
    db: Session = Depends(get_db),
) -> RunCompareResponse:
    def load_run(run_id: int) -> EvalRun | None:
        statement = (
            select(EvalRun)
            .where(EvalRun.id == run_id)
            .options(selectinload(EvalRun.results).selectinload(EvalResult.case))
        )
        return db.scalar(statement)

    baseline_run = load_run(baseline_id)
    candidate_run = load_run(candidate_id)
    if baseline_run is None or candidate_run is None:
        raise HTTPException(status_code=404, detail="Evaluation run not found.")
    if baseline_run.suite_id != candidate_run.suite_id:
        raise HTTPException(
            status_code=400,
            detail="Cannot compare runs from different test suites",
        )

    baseline_map = {result.case_id: result for result in baseline_run.results}
    case_diffs: list[CaseDiffResponse] = []
    for candidate_result in candidate_run.results:
        baseline_result = baseline_map.get(candidate_result.case_id)
        if baseline_result is None:
            case_status = "NEW_CASE"
        elif baseline_result.passed and not candidate_result.passed:
            case_status = "REGRESSED"
        elif not baseline_result.passed and candidate_result.passed:
            case_status = "FIXED"
        elif baseline_result.passed:
            case_status = "UNCHANGED_PASS"
        else:
            case_status = "UNCHANGED_FAIL"

        baseline_cost = baseline_result.cost_usd if baseline_result else 0.0
        baseline_latency = baseline_result.latency_ms if baseline_result else 0
        case_diffs.append(
            CaseDiffResponse(
                case_id=candidate_result.case_id,
                case_name=candidate_result.case.name,
                status=case_status,
                baseline_passed=baseline_result.passed if baseline_result else None,
                candidate_passed=candidate_result.passed,
                baseline_cost_usd=baseline_cost,
                candidate_cost_usd=candidate_result.cost_usd,
                cost_diff_usd=round(candidate_result.cost_usd - baseline_cost, 6),
                baseline_latency_ms=baseline_latency,
                candidate_latency_ms=candidate_result.latency_ms,
                latency_diff_ms=candidate_result.latency_ms - baseline_latency,
                baseline_output=baseline_result.raw_output if baseline_result else None,
                candidate_output=candidate_result.raw_output,
                candidate_failure_reasons=candidate_result.failure_reasons,
            )
        )

    baseline_results = baseline_run.results
    candidate_results = candidate_run.results
    baseline_count = len(baseline_results)
    candidate_count = len(candidate_results)
    baseline_passed_count = sum(result.passed for result in baseline_results)
    candidate_passed_count = sum(result.passed for result in candidate_results)
    baseline_pass_rate = (
        round(baseline_passed_count / baseline_count * 100, 1)
        if baseline_count
        else 0.0
    )
    candidate_pass_rate = (
        round(candidate_passed_count / candidate_count * 100, 1)
        if candidate_count
        else 0.0
    )
    baseline_cost = sum(result.cost_usd for result in baseline_results)
    candidate_cost = sum(result.cost_usd for result in candidate_results)
    baseline_avg_latency = (
        sum(result.latency_ms for result in baseline_results) / baseline_count
        if baseline_count
        else 0.0
    )
    candidate_avg_latency = (
        sum(result.latency_ms for result in candidate_results) / candidate_count
        if candidate_count
        else 0.0
    )

    return RunCompareResponse(
        suite_id=baseline_run.suite_id,
        baseline_run_id=baseline_run.id,
        baseline_label=baseline_run.run_label,
        baseline_model=baseline_run.model_name,
        candidate_run_id=candidate_run.id,
        candidate_label=candidate_run.run_label,
        candidate_model=candidate_run.model_name,
        baseline_pass_rate=baseline_pass_rate,
        candidate_pass_rate=candidate_pass_rate,
        pass_rate_delta=round(candidate_pass_rate - baseline_pass_rate, 1),
        baseline_total_cost_usd=round(baseline_cost, 6),
        candidate_total_cost_usd=round(candidate_cost, 6),
        cost_delta_usd=round(candidate_cost - baseline_cost, 6),
        cost_delta_pct=(
            round(((candidate_cost - baseline_cost) / baseline_cost) * 100, 1)
            if baseline_cost > 0
            else None
        ),
        baseline_avg_latency_ms=round(baseline_avg_latency, 2),
        candidate_avg_latency_ms=round(candidate_avg_latency, 2),
        latency_delta_ms=round(candidate_avg_latency - baseline_avg_latency, 2),
        regressed_count=sum(diff.status == "REGRESSED" for diff in case_diffs),
        fixed_count=sum(diff.status == "FIXED" for diff in case_diffs),
        case_diffs=case_diffs,
    )


@app.delete(
    "/api/suites/{suite_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_suite(suite_id: int, db: Session = Depends(get_db)) -> None:
    suite = db.get(TestSuite, suite_id)
    if suite is None:
        raise HTTPException(status_code=404, detail="Test suite not found.")
    db.delete(suite)
    db.commit()


@app.delete(
    "/api/runs/{run_id}",
    status_code=status.HTTP_204_NO_CONTENT,
)
def delete_run(run_id: int, db: Session = Depends(get_db)) -> None:
    run = db.get(EvalRun, run_id)
    if run is None:
        raise HTTPException(status_code=404, detail="Evaluation run not found.")
    db.delete(run)
    db.commit()
