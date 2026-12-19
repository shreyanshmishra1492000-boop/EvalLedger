# EvalLedger

## What EvalLedger Does

LLM prompts can change quality, latency, and spend in ways that are easy to miss when you only inspect a few outputs. EvalLedger turns a reusable test suite into a repeatable evaluation and makes regressions visible across runs.

**One-line summary:** Run prompt evaluations, track their cost and performance, and compare model changes case by case.

## Key Engineering Features

- **Async concurrent execution:** Runs test cases concurrently with `asyncio.gather` and caps in-flight model calls with `asyncio.Semaphore`.
- **Deterministic assertion engine:** Checks JSON validity, required JSON keys, required text, and per-case latency limits.
- **Side-by-side regression diffing:** Compares runs from the same suite, categorizes each case as regressed, fixed, unchanged, or new, and shows output differences.
- **Frozen historical token pricing:** Calculates cost at execution time and stores it on each `EvalResult`, so later pricing changes do not rewrite historical costs.
- **Offline Mock mode:** `mock-fast` and `mock-expensive` simulate model responses locally without API keys or external model calls. Use **Load Demo Data** for a ready-made regression comparison.

## Tech Stack

- Python
- FastAPI
- SQLAlchemy 2.0
- SQLite
- Pydantic v2
- Vanilla JavaScript, HTML, and CSS

## Quickstart

Requires Python 3.10 or newer.

```bash
python -m venv .venv
```

Activate the virtual environment, then install dependencies and create your local environment file:

```powershell
.\.venv\Scripts\Activate.ps1
```

On macOS or Linux, activate it with `source .venv/bin/activate`. Then run:

```bash
pip install -r requirements.txt
cp .env.example .env
```

On Windows PowerShell, copy the environment file with:

```powershell
Copy-Item .env.example .env
```

Start the development server from the project root:

```bash
fastapi dev app/main.py
```

Open the local URL printed by FastAPI. No API keys are needed to load demo data or use either mock model. To run evaluations against OpenAI or Gemini, set `OPENAI_API_KEY` or `GEMINI_API_KEY` in `.env`.

## Architecture & Trade-offs

- **Prompt substitution:** Evaluation prompts use `.replace("{input}", case.input_text)` instead of `.format()`. This substitutes only the intended input marker and leaves other braces in user prompts untouched rather than interpreting them as formatting fields.
- **Execution-time cost snapshots:** Each `EvalResult` stores token counts and the calculated `cost_usd` when the run executes. Historical runs therefore remain consistent if the configured model prices change later.
- **Strict JSON validation:** When a case requires JSON, the evaluator parses the complete model response with `json.loads` and checks required keys on the parsed object. Markdown fences or malformed JSON fail instead of being silently cleaned up, keeping assertions deterministic and exposing formatting regressions.
- **Simple persistence:** SQLite and SQLAlchemy keep local setup lightweight. Evaluation results are persisted with their run and case so past outputs and metrics can be inspected without repeating model calls.
