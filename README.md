# EvalLedger

EvalLedger is a prompt-evaluation workspace for tracking model quality, latency, and cost as prompts change. Create assertion-backed test suites, run them against mock or hosted models, and compare runs before a prompt revision ships.

## Live Demo

Visit [https://eval-ledger.onrender.com](https://eval-ledger.onrender.com) and click **Load Demo Data** to populate sample runs immediately.

## Product Highlights

- **Dark Fintech dashboard:** An obsidian-and-charcoal ledger interface with warm gold accents, compact monospace metrics, and responsive cards.
- **Quality Scorecard:** A five-point quality score, pass-rate donut, and star ratings for JSON formatting, schema completeness, keyword accuracy, and latency SLAs.
- **Insights Over Time:** A dependency-free SVG chart plots pass rate and cost across the latest runs, with per-run model, rate, and cost tooltips and diagnostic callouts.
- **Regression Compare:** Compare baseline and candidate runs case by case, inspect raw outputs, review cost and latency deltas, and copy a Markdown summary for a pull request.
- **AI Eval Copilot:** Ask for prompt improvements, new edge cases, or failure analysis. Copilot can use OpenAI, Gemini, or an offline mock response and can receive suite/run context.
- **Offline demo and mock models:** Load three sample runs to explore scorecards, trends, and regressions without making model calls. `mock-fast` and `mock-expensive` also run evaluations without API credentials.
- **Repeatable evaluations:** Reusable suites support JSON, required-key, keyword, and latency assertions. Evaluations use bounded asynchronous concurrency.

## Tech Stack

- Python, FastAPI, Pydantic v2
- SQLAlchemy 2.0 and SQLite
- `httpx` for async model-provider requests
- Vanilla JavaScript, HTML, CSS, and inline SVG

## Quickstart

Use Python 3.10 or newer. From the project root:

```bash
python -m venv .venv
```

Activate the environment:

```powershell
.\.venv\Scripts\Activate.ps1
```

On macOS or Linux, use `source .venv/bin/activate`. Then install dependencies and create your local settings file:

```bash
pip install -r requirements.txt
cp .env.example .env
```

In Windows PowerShell, use `Copy-Item .env.example .env` instead of `cp`. Add provider keys to `.env` only if you want to run hosted evaluations or use the corresponding Copilot provider:

```dotenv
OPENAI_API_KEY=
GEMINI_API_KEY=
```

Start the development server from the project root:

```bash
fastapi dev app/main.py
```

Open the local URL printed by FastAPI. Use **Load Demo Data** to populate the dashboard and regression comparison without API credits.

## Using the Dashboard

1. Review the Quality Scorecard and the trend chart; hover chart points for run details.
2. Select baseline and candidate runs to inspect case statuses, outputs, and metric deltas.
3. Create a test suite with one or more assertions per case, then configure a run label, model, and prompt template. The `{input}` marker is replaced with each case's input.
4. Expand recent runs to inspect individual outputs. Select **Ask AI to Fix** on a failed run to open Copilot with that suite and run attached.
5. Use Copilot's context selectors and provider control, or choose a quick-action prompt. Provider selection defaults to OpenAI when configured, then Gemini, and otherwise the offline mock.

## API Overview

| Endpoint | Purpose |
| --- | --- |
| `GET /api/analytics/summary` | Quality totals, assertion category ratings, and the latest 12 chronological run points |
| `POST /api/demo/seed` | Create the sample support suite and three pre-populated runs |
| `GET /api/suites`, `POST /api/suites`, `DELETE /api/suites/{id}` | Manage test suites |
| `GET /api/runs`, `POST /api/runs`, `DELETE /api/runs/{id}` | Inspect, execute, and remove evaluation runs |
| `GET /api/runs/compare` | Compare two runs from the same suite |
| `POST /api/chat` | Get prompt, test-case, or failure-analysis help from the Eval Copilot |

## Architecture & Trade-offs

- **Bounded concurrency:** `asyncio.gather` evaluates cases concurrently while `asyncio.Semaphore` caps simultaneous model calls to avoid unbounded provider load.
- **Deterministic assertions:** The evaluator checks the raw response with `json.loads`, verifies required keys, searches required text, and applies per-case latency limits. It does not repair malformed output, so formatting regressions stay observable.
- **Prompt substitution:** Prompts use `.replace("{input}", case.input_text)` instead of `.format()`. Only the intended marker is substituted; other braces in user-authored prompts remain untouched.
- **Historical cost snapshots:** Each `EvalResult` stores token counts and `cost_usd` at execution time. Changing configured token prices later does not rewrite previously recorded costs.
- **Run comparison:** Case results align by `case_id`; baseline/candidate output, pass status, cost, and latency remain available for post-run diagnosis.
- **Lightweight frontend:** The dashboard uses browser-native DOM APIs, `fetch`, and SVG, avoiding a frontend build step and external chart/CSS libraries.
- **Local-first persistence:** SQLite keeps setup simple for an individual workspace. Set `DATABASE_URL` in `.env` to use another SQLAlchemy-supported database configuration.
