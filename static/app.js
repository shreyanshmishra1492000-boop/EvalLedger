const suiteForm = document.querySelector("#suite-form");
const runForm = document.querySelector("#run-form");
const caseRows = document.querySelector("#case-rows");
const suiteSelect = document.querySelector("#suite-select");
const runsList = document.querySelector("#runs-list");
const notice = document.querySelector("#notice");
const baselineRunSelect = document.querySelector("#baseline-run-select");
const candidateRunSelect = document.querySelector("#candidate-run-select");
const compareButton = document.querySelector("#compare-runs");
const compareResults = document.querySelector("#compare-results");
const demoButton = document.querySelector("#load-demo");

function showNotice(message, isError = false) {
  notice.textContent = message;
  notice.classList.toggle("error", isError);
  notice.hidden = false;
}

function clearNotice() {
  notice.hidden = true;
  notice.textContent = "";
  notice.classList.remove("error");
}

async function requestJson(path, options = {}) {
  const response = await fetch(path, {
    ...options,
    headers: { "Content-Type": "application/json", ...options.headers },
  });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) {
    throw new Error(body.detail || `Request failed with status ${response.status}`);
  }
  return body;
}

function appendText(parent, tag, className, value) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  element.textContent = value;
  parent.append(element);
  return element;
}

function updateCaseNumbers() {
  [...caseRows.children].forEach((row, index) => {
    row.querySelector(".case-number").textContent = `CASE ${String(index + 1).padStart(2, "0")}`;
  });
}

function addCaseRow(name = "", input = "") {
  const row = document.createElement("div");
  row.className = "case-row";
  const header = document.createElement("div");
  header.className = "case-row-head";
  appendText(header, "span", "case-number", "");
  const remove = appendText(header, "button", "remove-case", "Remove");
  remove.type = "button";
  remove.setAttribute("aria-label", "Remove test case");
  remove.addEventListener("click", () => {
    if (caseRows.children.length > 1) {
      row.remove();
      updateCaseNumbers();
    } else {
      showNotice("A test suite needs at least one test case.", true);
    }
  });

  const caseName = document.createElement("input");
  caseName.className = "case-name";
  caseName.maxLength = 120;
  caseName.placeholder = "Case name";
  caseName.setAttribute("aria-label", "Case name");
  caseName.required = true;
  caseName.value = name;

  const caseInput = document.createElement("textarea");
  caseInput.className = "case-input";
  caseInput.placeholder = "Enter the test input…";
  caseInput.setAttribute("aria-label", "Test input");
  caseInput.required = true;
  caseInput.value = input;

  const jsonAssertion = document.createElement("label");
  jsonAssertion.className = "checkbox-label";
  const mustBeJson = document.createElement("input");
  mustBeJson.className = "case-must-be-json";
  mustBeJson.type = "checkbox";
  jsonAssertion.append(mustBeJson);
  appendText(jsonAssertion, "span", "", "Must be valid JSON");

  const requiredKeys = document.createElement("input");
  requiredKeys.className = "case-required-json-keys";
  requiredKeys.placeholder = "Required JSON keys (e.g., intent, priority)";
  requiredKeys.setAttribute("aria-label", "Required JSON keys");

  const mustContain = document.createElement("input");
  mustContain.className = "case-must-contain";
  mustContain.placeholder = "Must contain text (optional)";
  mustContain.setAttribute("aria-label", "Must contain text");

  const maxLatency = document.createElement("input");
  maxLatency.className = "case-max-latency";
  maxLatency.type = "number";
  maxLatency.min = "1";
  maxLatency.placeholder = "Max latency (ms, optional)";
  maxLatency.setAttribute("aria-label", "Max latency in milliseconds");

  row.append(
    header,
    caseName,
    caseInput,
    jsonAssertion,
    requiredKeys,
    mustContain,
    maxLatency,
  );
  caseRows.append(row);
  updateCaseNumbers();
}

function formatCost(value) {
  return `$${Number(value).toFixed(6)}`;
}

function formatSigned(value, digits = 1) {
  const numericValue = Number(value);
  return `${numericValue > 0 ? "+" : ""}${numericValue.toFixed(digits)}`;
}

function markdownCell(value) {
  return String(value ?? "—")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function createMarkdownReport(comparison) {
  const costSign = comparison.cost_delta_usd > 0
    ? "+"
    : comparison.cost_delta_usd < 0
      ? "-"
      : "";
  const costDelta = `${costSign}${formatCost(Math.abs(comparison.cost_delta_usd))}`;
  const costPercentage = comparison.cost_delta_pct === null
    ? "N/A"
    : `${formatSigned(comparison.cost_delta_pct)}%`;
  const caseRows = comparison.case_diffs.map(
    (diff) => `| ${markdownCell(diff.case_name)} | ${diff.status} | ${markdownCell(diff.candidate_failure_reasons)} |`,
  );
  return [
    "# EvalLedger Regression Report",
    "",
    `**Baseline:** ${markdownCell(comparison.baseline_label)} (${markdownCell(comparison.baseline_model)})`,
    `**Candidate:** ${markdownCell(comparison.candidate_label)} (${markdownCell(comparison.candidate_model)})`,
    "",
    "| Metric | Result |",
    "| --- | ---: |",
    `| Pass Rate Delta | ${formatSigned(comparison.pass_rate_delta)}% |`,
    `| Regressions Caught | ${comparison.regressed_count} |`,
    `| Cost Delta | ${costDelta} (${costPercentage}) |`,
    `| Latency Delta | ${formatSigned(comparison.latency_delta_ms, 0)} ms |`,
    "",
    "| Case | Status | Candidate Failure Reasons |",
    "| --- | --- | --- |",
    ...(caseRows.length ? caseRows : ["| No cases | — | — |"]),
  ].join("\n");
}

function renderComparison(comparison) {
  compareResults.replaceChildren();

  const kpis = document.createElement("div");
  kpis.className = "compare-kpis";
  const passClass = comparison.pass_rate_delta >= 0 ? "positive" : "negative";
  const passCard = createKpiCard(
    "Pass Rate Delta",
    `${formatSigned(comparison.pass_rate_delta)}%`,
    passClass,
  );
  const regressionCard = createKpiCard(
    "Regressions Caught",
    String(comparison.regressed_count),
    comparison.regressed_count > 0 ? "regressions" : "neutral",
  );
  const costClass = comparison.cost_delta_usd > 0
    ? "negative"
    : comparison.cost_delta_usd < 0
      ? "positive"
      : "neutral";
  const costPercentage = comparison.cost_delta_pct === null
    ? "N/A"
    : `${formatSigned(comparison.cost_delta_pct)}%`;
  const costSign = comparison.cost_delta_usd > 0
    ? "+"
    : comparison.cost_delta_usd < 0
      ? "-"
      : "";
  const costCard = createKpiCard(
    "Cost Delta",
    `${costSign}${formatCost(Math.abs(comparison.cost_delta_usd))} / ${costPercentage}`,
    costClass,
  );
  const latencyClass = comparison.latency_delta_ms > 0
    ? "negative"
    : comparison.latency_delta_ms < 0
      ? "positive"
      : "neutral";
  const latencyCard = createKpiCard(
    "Latency Delta",
    `${formatSigned(comparison.latency_delta_ms, 0)} ms`,
    latencyClass,
  );
  kpis.append(passCard, regressionCard, costCard, latencyCard);
  compareResults.append(kpis);

  const tableSection = document.createElement("section");
  tableSection.className = "diff-section";
  const tableHeading = document.createElement("div");
  tableHeading.className = "diff-heading";
  appendText(tableHeading, "h3", "", "Case-by-Case Diff Table");
  const headingActions = document.createElement("div");
  headingActions.className = "diff-heading-actions";
  appendText(
    headingActions,
    "span",
    "diff-run-labels",
    `${comparison.baseline_label} (${comparison.baseline_model}) → ${comparison.candidate_label} (${comparison.candidate_model})`,
  );
  const copyReportButton = appendText(
    headingActions,
    "button",
    "button button-secondary button-small copy-report-button",
    "Copy PR Markdown Report",
  );
  copyReportButton.type = "button";
  copyReportButton.addEventListener("click", async () => {
    try {
      await navigator.clipboard.writeText(createMarkdownReport(comparison));
      copyReportButton.textContent = "Copied!";
      window.setTimeout(() => {
        copyReportButton.textContent = "Copy PR Markdown Report";
      }, 1600);
    } catch (error) {
      showNotice(error.message || "Unable to copy the Markdown report.", true);
    }
  });
  tableHeading.append(headingActions);
  tableSection.append(tableHeading);

  const tableWrapper = document.createElement("div");
  tableWrapper.className = "diff-table-wrapper";
  const table = document.createElement("table");
  table.className = "diff-table";
  const header = document.createElement("thead");
  const headerRow = document.createElement("tr");
  [
    "Case Name",
    "Status",
    "Cost Diff",
    "Latency Diff",
    "Candidate Failure Reasons",
    "Baseline vs. Candidate Outputs",
  ].forEach((label) => appendText(headerRow, "th", "", label));
  header.append(headerRow);
  table.append(header);
  const body = document.createElement("tbody");

  if (!comparison.case_diffs.length) {
    const emptyRow = document.createElement("tr");
    const emptyCell = appendText(emptyRow, "td", "diff-empty", "No candidate case results to compare.");
    emptyCell.colSpan = 6;
    body.append(emptyRow);
  }

  comparison.case_diffs.forEach((diff) => {
    const row = document.createElement("tr");
    appendText(row, "td", "diff-case-name", diff.case_name);
    appendText(
      row,
      "td",
      `diff-status ${diff.status.toLowerCase()}`,
      diff.status.replace(/_/g, " "),
    );
    appendText(
      row,
      "td",
      `diff-number ${diff.cost_diff_usd > 0 ? "negative" : diff.cost_diff_usd < 0 ? "positive" : ""}`,
      `${diff.cost_diff_usd > 0 ? "+" : diff.cost_diff_usd < 0 ? "-" : ""}${formatCost(Math.abs(diff.cost_diff_usd))}`,
    );
    appendText(
      row,
      "td",
      `diff-number ${diff.latency_diff_ms > 0 ? "negative" : diff.latency_diff_ms < 0 ? "positive" : ""}`,
      `${formatSigned(diff.latency_diff_ms, 0)} ms`,
    );
    appendText(row, "td", "diff-failure", diff.candidate_failure_reasons || "—");

    const outputsCell = document.createElement("td");
    const outputs = document.createElement("details");
    outputs.className = "diff-outputs";
    appendText(outputs, "summary", "", "View outputs");
    const outputGrid = document.createElement("div");
    outputGrid.className = "diff-output-grid";
    const baselineBlock = document.createElement("div");
    appendText(baselineBlock, "span", "case-block-label", "Baseline");
    appendText(baselineBlock, "pre", "", diff.baseline_output ?? "No baseline result for this case.");
    const candidateBlock = document.createElement("div");
    appendText(candidateBlock, "span", "case-block-label", "Candidate");
    appendText(candidateBlock, "pre", "", diff.candidate_output ?? "No candidate output recorded.");
    outputGrid.append(baselineBlock, candidateBlock);
    outputs.append(outputGrid);
    outputsCell.append(outputs);
    row.append(outputsCell);
    body.append(row);
  });

  table.append(body);
  tableWrapper.append(table);
  tableSection.append(tableWrapper);
  compareResults.append(tableSection);
}

function createKpiCard(label, value, tone) {
  const card = document.createElement("article");
  card.className = `compare-kpi ${tone}`;
  appendText(card, "span", "metric-label", label);
  appendText(card, "strong", "compare-kpi-value", value);
  return card;
}

async function compareRuns() {
  clearNotice();
  compareResults.replaceChildren();
  compareButton.disabled = true;
  try {
    const baselineId = baselineRunSelect.value;
    const candidateId = candidateRunSelect.value;
    if (!baselineId || !candidateId) {
      throw new Error("Select both a baseline and candidate run.");
    }
    const comparison = await requestJson(
      `/api/runs/compare?baseline_id=${encodeURIComponent(baselineId)}&candidate_id=${encodeURIComponent(candidateId)}`,
    );
    renderComparison(comparison);
  } catch (error) {
    showNotice(error.message || "Unable to compare evaluation runs.", true);
  } finally {
    compareButton.disabled = !baselineRunSelect.value || !candidateRunSelect.value;
  }
}

function renderResult(result) {
  const card = document.createElement("article");
  card.className = "case-result";
  const head = document.createElement("div");
  head.className = "case-result-head";
  appendText(head, "span", "case-title", result.case_name || `Case #${result.case_id}`);
  appendText(
    head,
    "span",
    `case-status ${result.passed ? "passed" : "failed"}`,
    result.passed ? "PASSED" : "FAILED",
  );
  card.append(head);

  const tokens = document.createElement("div");
  tokens.className = "token-row";
  appendText(tokens, "span", "token-badge", `IN ${result.input_tokens} TOKENS`);
  appendText(tokens, "span", "token-badge", `OUT ${result.output_tokens} TOKENS`);
  appendText(tokens, "span", "cost-badge", formatCost(result.cost_usd));
  appendText(tokens, "span", "token-badge", `${result.latency_ms} ms`);
  card.append(tokens);

  if (result.case_input) {
    const inputBlock = document.createElement("div");
    inputBlock.className = "case-block";
    appendText(inputBlock, "span", "case-block-label", "Input");
    appendText(inputBlock, "pre", "", result.case_input);
    card.append(inputBlock);
  }
  if (result.passed === false) {
    appendText(
      card,
      "p",
      "failure-banner",
      result.failure_reasons || "No failure details were recorded.",
    );
  }
  const outputBlock = document.createElement("div");
  outputBlock.className = "case-block";
  appendText(outputBlock, "span", "case-block-label", "Raw model response");
  appendText(outputBlock, "pre", "", result.raw_output);
  card.append(outputBlock);

  return card;
}

function renderRun(run) {
  const card = document.createElement("details");
  card.className = "run-card";
  const summary = document.createElement("summary");
  summary.className = "run-summary";

  const name = document.createElement("div");
  name.className = "run-name";
  appendText(name, "strong", "", run.run_label);
  appendText(name, "span", "", new Date(run.created_at).toLocaleString());
  summary.append(name);
  appendText(summary, "span", "model-badge", run.model_name);

  const passMetric = document.createElement("div");
  passMetric.className = "metric metric-pass";
  appendText(passMetric, "span", "metric-label", "PASS RATE");
  const passClass = run.pass_rate === 100
    ? "pass-good"
    : run.pass_rate === 0
      ? "pass-bad"
      : "pass-warn";
  appendText(
    passMetric,
    "strong",
    `metric-value ${passClass}`,
    `${Number(run.pass_rate).toFixed(1)}% (${run.passed_cases}/${run.total_cases})`,
  );
  summary.append(passMetric);

  const costMetric = document.createElement("div");
  costMetric.className = "metric metric-cost";
  appendText(costMetric, "span", "metric-label", "TOTAL COST");
  appendText(costMetric, "strong", "metric-value", formatCost(run.total_cost_usd));
  summary.append(costMetric);

  const latencyMetric = document.createElement("div");
  latencyMetric.className = "metric metric-latency";
  appendText(latencyMetric, "span", "metric-label", "AVG LATENCY");
  appendText(latencyMetric, "strong", "metric-value", `${Number(run.avg_latency_ms).toFixed(0)} ms`);
  summary.append(latencyMetric);
  appendText(summary, "span", "run-chevron", "⌄");
  card.append(summary);

  const details = document.createElement("div");
  details.className = "run-details";
  const detailsHeading = document.createElement("div");
  detailsHeading.className = "details-heading";
  appendText(detailsHeading, "span", "", `${run.results.length} case results`);
  appendText(detailsHeading, "span", "prompt-preview", `Prompt: ${run.prompt_template}`);
  const deleteButton = appendText(
    detailsHeading,
    "button",
    "button button-danger button-small",
    "Delete Run",
  );
  deleteButton.type = "button";
  deleteButton.addEventListener("click", async () => {
    deleteButton.disabled = true;
    try {
      await requestJson(`/api/runs/${run.id}`, { method: "DELETE" });
      await loadRuns();
      showNotice(`Evaluation "${run.run_label}" deleted.`);
    } catch (error) {
      showNotice(error.message || "Unable to delete evaluation run.", true);
      deleteButton.disabled = false;
    }
  });
  details.append(detailsHeading);
  run.results.forEach((result) => details.append(renderResult(result)));
  card.append(details);
  return card;
}

async function loadSuites() {
  const suites = await requestJson("/api/suites");
  const selectedId = suiteSelect.value;
  suiteSelect.replaceChildren();
  const placeholder = document.createElement("option");
  placeholder.value = "";
  placeholder.textContent = suites.length ? "Select a test suite" : "Create a suite first";
  suiteSelect.append(placeholder);
  suites.forEach((suite) => {
    const option = document.createElement("option");
    option.value = suite.id;
    option.textContent = `${suite.name} (${suite.cases.length} cases)`;
    suiteSelect.append(option);
  });
  suiteSelect.disabled = suites.length === 0;
  if (suites.some((suite) => String(suite.id) === selectedId)) {
    suiteSelect.value = selectedId;
  }
}

async function loadRuns() {
  const runs = await requestJson("/api/runs");
  const previousBaseline = baselineRunSelect.value;
  const previousCandidate = candidateRunSelect.value;
  [baselineRunSelect, candidateRunSelect].forEach((select) => {
    select.replaceChildren();
    const placeholder = document.createElement("option");
    placeholder.value = "";
    placeholder.textContent = runs.length ? "Select a run" : "No runs available";
    select.append(placeholder);
    runs.forEach((run) => {
      const option = document.createElement("option");
      option.value = String(run.id);
      option.textContent = `${run.run_label} (${run.model_name} - Suite #${run.suite_id})`;
      select.append(option);
    });
    select.disabled = runs.length === 0;
  });
  if (runs.some((run) => String(run.id) === previousCandidate)) {
    candidateRunSelect.value = previousCandidate;
  } else if (runs.length) {
    candidateRunSelect.value = String(runs[0].id);
  }
  if (runs.some((run) => String(run.id) === previousBaseline)) {
    baselineRunSelect.value = previousBaseline;
  } else if (runs.length) {
    const candidateRun = runs.find((run) => String(run.id) === candidateRunSelect.value);
    const baselineRun = runs.find(
      (run) => String(run.id) !== candidateRunSelect.value
        && run.suite_id === candidateRun.suite_id,
    ) || candidateRun;
    baselineRunSelect.value = String(baselineRun.id);
  }
  compareButton.disabled = !baselineRunSelect.value || !candidateRunSelect.value;
  runsList.replaceChildren();
  if (!runs.length) {
    const empty = document.createElement("div");
    empty.className = "empty-state";
    appendText(empty, "span", "empty-icon", "⌁");
    appendText(empty, "strong", "", "No evaluations yet");
    appendText(empty, "span", "", "Create a suite and trigger a run to see results here.");
    runsList.append(empty);
    return;
  }
  runs.forEach((run) => runsList.append(renderRun(run)));
}

async function refreshDashboard() {
  clearNotice();
  try {
    await Promise.all([loadSuites(), loadRuns()]);
  } catch (error) {
    showNotice(error.message || "Unable to load dashboard data.", true);
  }
}

document.querySelector("#add-case").addEventListener("click", () => addCaseRow());
document.querySelector("#refresh-runs").addEventListener("click", refreshDashboard);
compareButton.addEventListener("click", compareRuns);
demoButton.addEventListener("click", async () => {
  clearNotice();
  demoButton.disabled = true;
  try {
    await requestJson("/api/demo/seed", { method: "POST" });
    await Promise.all([loadSuites(), loadRuns()]);
    showNotice("Demo suite and sample runs are ready to compare.");
  } catch (error) {
    if (error.message === "Demo suite already exists") {
      showNotice("Demo data is already loaded.");
    } else {
      showNotice(error.message || "Unable to load demo data.", true);
    }
  } finally {
    demoButton.disabled = false;
  }
});
function updateCompareSelection() {
  compareResults.replaceChildren();
  compareButton.disabled = !baselineRunSelect.value || !candidateRunSelect.value;
}
baselineRunSelect.addEventListener("change", updateCompareSelection);
candidateRunSelect.addEventListener("change", updateCompareSelection);

suiteForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearNotice();
  const button = suiteForm.querySelector('button[type="submit"]');
  button.disabled = true;
  const formData = new FormData(suiteForm);
  const cases = [...caseRows.children].map((row) => ({
    name: row.querySelector(".case-name").value.trim(),
    input_text: row.querySelector(".case-input").value.trim(),
    must_be_json: row.querySelector(".case-must-be-json").checked,
    required_json_keys:
      row.querySelector(".case-required-json-keys").value.trim() || null,
    must_contain: row.querySelector(".case-must-contain").value.trim() || null,
    max_latency_ms: row.querySelector(".case-max-latency").value
      ? Number(row.querySelector(".case-max-latency").value)
      : null,
  }));
  try {
    const suite = await requestJson("/api/suites", {
      method: "POST",
      body: JSON.stringify({
        name: String(formData.get("name") || "").trim(),
        description: String(formData.get("description") || "").trim() || null,
        cases,
      }),
    });
    suiteForm.reset();
    caseRows.replaceChildren();
    addCaseRow();
    await loadSuites();
    suiteSelect.value = String(suite.id);
    showNotice(`Test suite "${suite.name}" created with ${suite.cases.length} case(s).`);
  } catch (error) {
    showNotice(error.message || "Unable to create test suite.", true);
  } finally {
    button.disabled = false;
  }
});

runForm.addEventListener("submit", async (event) => {
  event.preventDefault();
  clearNotice();
  const button = runForm.querySelector('button[type="submit"]');
  button.disabled = true;
  const formData = new FormData(runForm);
  try {
    const run = await requestJson("/api/runs", {
      method: "POST",
      body: JSON.stringify({
        suite_id: Number(formData.get("suite_id")),
        run_label: String(formData.get("run_label") || "").trim(),
        model_name: formData.get("model_name"),
        prompt_template: formData.get("prompt_template"),
      }),
    });
    await loadRuns();
    showNotice(`Evaluation "${run.run_label}" finished: ${Number(run.pass_rate).toFixed(1)}% passed.`);
  } catch (error) {
    showNotice(error.message || "Unable to run evaluation.", true);
  } finally {
    button.disabled = false;
  }
});

addCaseRow();
refreshDashboard();
