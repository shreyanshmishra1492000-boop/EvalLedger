// Replace this with the exact Render API URL after deployment.
const API_BASE =
  window.location.hostname === "localhost" ||
  window.location.hostname === "127.0.0.1"
    ? ""
    : "https://eval-ledger-api.onrender.com";
const svgNamespace = "http://www.w3.org/2000/svg";
const suiteForm = document.querySelector("#suite-form");
const runForm = document.querySelector("#run-form");
const caseRows = document.querySelector("#case-rows");
const suiteSelect = document.querySelector("#suite-select");
const suiteList = document.querySelector("#suite-list");
const runsList = document.querySelector("#runs-list");
const notice = document.querySelector("#notice");
const categoryRatings = document.querySelector("#category-ratings");
const trendChart = document.querySelector("#trend-chart");
const trendTooltip = document.querySelector("#trend-tooltip");
const trendChartWrap = document.querySelector("#trend-chart-wrap");
const baselineRunSelect = document.querySelector("#baseline-run-select");
const candidateRunSelect = document.querySelector("#candidate-run-select");
const compareButton = document.querySelector("#compare-runs");
const copyReportButton = document.querySelector("#copy-report");
const compareResults = document.querySelector("#compare-results");
const demoButton = document.querySelector("#load-demo");
const copilotFab = document.querySelector("#copilot-fab");
const copilotDrawer = document.querySelector("#copilot-drawer");
const copilotBackdrop = document.querySelector("#copilot-backdrop");
const copilotSuiteSelect = document.querySelector("#copilot-suite-select");
const copilotRunSelect = document.querySelector("#copilot-run-select");
const copilotProviderSelect = document.querySelector("#copilot-provider");
const chatForm = document.querySelector("#chat-form");
const chatMessageInput = document.querySelector("#chat-message");
const chatFeed = document.querySelector("#chat-feed");
const sendChatButton = document.querySelector("#send-chat");

let activeComparison = null;
let chatIsSending = false;
let currentTrendRuns = [];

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
  const response = await fetch(`${API_BASE}${path}`, {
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

function formatCost(value) {
  return `$${Number(value).toFixed(6)}`;
}

function formatSigned(value, digits = 1) {
  const numericValue = Number(value);
  return `${numericValue > 0 ? "+" : ""}${numericValue.toFixed(digits)}`;
}

function formatSignedCost(value) {
  const numericValue = Number(value);
  const sign = numericValue > 0 ? "+" : numericValue < 0 ? "-" : "";
  return `${sign}${formatCost(Math.abs(numericValue))}`;
}

function clearComparison() {
  activeComparison = null;
  compareResults.replaceChildren();
  copyReportButton.disabled = true;
}

function renderStarRating(value, overall = false) {
  const stars = document.createElement("span");
  stars.className = overall ? "overall-stars" : "star-rating";
  if (overall) stars.id = "overall-stars";
  stars.setAttribute("aria-label", `${Number(value).toFixed(1)} out of 5 stars`);
  const fullStars = overall ? 5 : Math.floor(Number(value));
  const hasHalfStar = !overall && Number(value) - fullStars >= 0.5;
  for (let index = 0; index < 5; index += 1) {
    const star = document.createElement("span");
    const state = index < fullStars
      ? "full"
      : index === fullStars && hasHalfStar
        ? "half"
        : "empty";
    star.className = `star ${state}`;
    star.textContent = "★";
    stars.append(star);
  }
  return stars;
}

function renderAnalytics(summary) {
  document.querySelector("#nav-latency").textContent =
    `${Number(summary.avg_latency_ms).toFixed(0)} ms`;
  document.querySelector("#nav-spend").textContent =
    formatCost(summary.total_spend_usd);
  document.querySelector("#nav-tests").textContent =
    Number(summary.total_tests_evaluated).toLocaleString();
  document.querySelector("#quality-score").textContent =
    Number(summary.overall_quality_score).toFixed(2);
  document.querySelector("#overall-stars").replaceWith(
    renderStarRating(summary.overall_quality_score, true),
  );
  const passRate = Math.max(0, Math.min(100, Number(summary.overall_pass_rate)));
  document.querySelector("#pass-rate-percent").textContent = `${passRate.toFixed(1)}%`;
  const circumference = 2 * Math.PI * 48;
  const ring = document.querySelector("#pass-ring-progress");
  ring.style.strokeDasharray = `${circumference}`;
  ring.style.strokeDashoffset = `${circumference * (1 - passRate / 100)}`;
  document.querySelector("#pass-summary").textContent =
    `${summary.total_tests_passed} of ${summary.total_tests_evaluated} tests passed`;

  categoryRatings.replaceChildren();
  summary.category_ratings.forEach((rating) => {
    const row = document.createElement("tr");
    appendText(row, "td", "", rating.category);
    const ratingCell = document.createElement("td");
    ratingCell.append(renderStarRating(rating.stars));
    appendText(
      ratingCell,
      "span",
      "rating-number",
      ` ${Number(rating.stars).toFixed(1)}`,
    );
    row.append(ratingCell);
    appendText(
      row,
      "td",
      "",
      `${rating.passed_count} / ${rating.total_count}`,
    );
    categoryRatings.append(row);
  });

  const points = summary.trend_points;
  document.querySelector("#trend-count").textContent =
    `${points.length} RUN${points.length === 1 ? "" : "S"}`;
  renderTrendChart(points);
  renderDiagnostics(summary, points);
}

function svgElement(tag, attributes = {}) {
  const element = document.createElementNS(svgNamespace, tag);
  Object.entries(attributes).forEach(([name, value]) => {
    element.setAttribute(name, String(value));
  });
  return element;
}

function smoothPath(points, valueKey) {
  if (!points.length) return "";
  let path = `M ${points[0].x} ${points[0][valueKey]}`;
  for (let index = 1; index < points.length; index += 1) {
    const previous = points[index - 1];
    const current = points[index];
    const midpoint = (previous.x + current.x) / 2;
    path += ` C ${midpoint} ${previous[valueKey]}, ${midpoint} ${current[valueKey]}, ${current.x} ${current[valueKey]}`;
  }
  return path;
}

function renderTrendChart(runs) {
  trendChart.replaceChildren();
  trendTooltip.hidden = true;
  const width = 860;
  const height = 280;
  const margins = { top: 16, right: 86, bottom: 42, left: 52 };
  const plotWidth = width - margins.left - margins.right;
  const plotHeight = height - margins.top - margins.bottom;
  const bottom = margins.top + plotHeight;

  if (!runs.length) {
    trendChart.append(
      svgElement("text", {
        x: width / 2,
        y: height / 2,
        class: "chart-empty",
      }),
    );
    trendChart.lastChild.textContent = "Load demo data or run an evaluation to see trends";
    return;
  }

  const definitions = svgElement("defs");
  const gradient = svgElement("linearGradient", {
    id: "pass-gradient",
    x1: "0",
    x2: "0",
    y1: "0",
    y2: "1",
  });
  gradient.append(
    svgElement("stop", {
      offset: "0%",
      "stop-color": "#f59e0b",
      "stop-opacity": ".24",
    }),
    svgElement("stop", {
      offset: "100%",
      "stop-color": "#f59e0b",
      "stop-opacity": "0",
    }),
  );
  definitions.append(gradient);
  trendChart.append(definitions);

  const maxCost = Math.max(...runs.map((run) => Number(run.total_cost_usd)), 0.000001);
  [0, 0.5, 1].forEach((ratio) => {
    const y = margins.top + plotHeight * (1 - ratio);
    trendChart.append(
      svgElement("line", {
        x1: margins.left,
        x2: width - margins.right,
        y1: y,
        y2: y,
        class: "chart-grid",
      }),
    );
    const passLabel = svgElement("text", {
      x: margins.left - 10,
      y: y + 3,
      class: "chart-axis-label",
      "text-anchor": "end",
    });
    passLabel.textContent = `${Math.round(ratio * 100)}%`;
    trendChart.append(passLabel);

    const costLabel = svgElement("text", {
      x: width - margins.right + 10,
      y: y + 3,
      class: "chart-axis-label",
      "text-anchor": "start",
    });
    costLabel.textContent = formatCost(maxCost * ratio);
    trendChart.append(costLabel);
  });

  const points = runs.map((run, index) => {
    const x = runs.length === 1
      ? margins.left + plotWidth / 2
      : margins.left + (plotWidth * index) / (runs.length - 1);
    const passRate = Math.max(0, Math.min(100, Number(run.pass_rate)));
    const cost = Number(run.total_cost_usd);
    return {
      ...run,
      x,
      passY: margins.top + plotHeight * (1 - passRate / 100),
      costY: margins.top + plotHeight * (1 - cost / maxCost),
    };
  });

  const passCurve = smoothPath(points, "passY");
  const costCurve = smoothPath(points, "costY");
  const areaPath = `${passCurve} L ${points[points.length - 1].x} ${bottom} L ${points[0].x} ${bottom} Z`;
  trendChart.append(
    svgElement("path", { d: areaPath, class: "pass-area" }),
    svgElement("path", { d: passCurve, class: "pass-line" }),
    svgElement("path", { d: costCurve, class: "cost-line" }),
  );

  const labelStride = Math.max(1, Math.ceil(points.length / 6));
  points.forEach((point, index) => {
    [ ["passY", "pass-dot"], ["costY", "cost-dot"] ].forEach(([key, className]) => {
      const circle = svgElement("circle", {
        cx: point.x,
        cy: point[key],
        r: 4.5,
        class: `chart-dot ${className}`,
        tabindex: "0",
        "aria-label": `${point.run_label}, ${point.model_name}, ${Number(point.pass_rate).toFixed(1)} percent pass rate, ${formatCost(point.total_cost_usd)} total cost`,
      });
      circle.addEventListener("pointerenter", (event) => showTrendTooltip(index, event));
      circle.addEventListener("focus", () => showTrendTooltip(index));
      circle.addEventListener("pointerleave", () => {
        trendTooltip.hidden = true;
      });
      circle.addEventListener("blur", () => {
        trendTooltip.hidden = true;
      });
      trendChart.append(circle);
    });
    if (index % labelStride === 0 || index === points.length - 1) {
      const label = svgElement("text", {
        x: point.x,
        y: height - 12,
        class: "chart-x-label",
      });
      label.textContent = point.run_label.length > 13
        ? `${point.run_label.slice(0, 12)}…`
        : point.run_label;
      trendChart.append(label);
    }
  });
}

function showTrendTooltip(index, event) {
  const run = currentTrendRuns[index];
  if (!run) return;
  trendTooltip.replaceChildren();
  appendText(trendTooltip, "strong", "tooltip-title", run.run_label);
  appendText(trendTooltip, "span", "", run.model_name);
  appendText(
    trendTooltip,
    "span",
    "",
    ` · ${Number(run.pass_rate).toFixed(1)}% pass · ${formatCost(run.total_cost_usd)}`,
  );
  trendTooltip.hidden = false;
  const wrapRect = trendChartWrap.getBoundingClientRect();
  const tooltipWidth = trendTooltip.offsetWidth;
  const left = event
    ? Math.max(8, Math.min(event.clientX - wrapRect.left + 10, wrapRect.width - tooltipWidth - 8))
    : 12;
  const top = event
    ? Math.max(6, Math.min(event.clientY - wrapRect.top - 18, wrapRect.height - 70))
    : 12;
  trendTooltip.style.left = `${left}px`;
  trendTooltip.style.top = `${top}px`;
}

function renderDiagnostics(summary, points) {
  const anomalyCard = document.querySelector("#anomaly-card");
  const anomalyValue = document.querySelector("#anomaly-value");
  const anomalyDetail = document.querySelector("#anomaly-detail");
  const latest = points[points.length - 1];
  const previous = points[points.length - 2];
  let anomaly = null;
  if (latest && previous) {
    const passDrop = Number(previous.pass_rate) - Number(latest.pass_rate);
    const costIncrease = Number(previous.total_cost_usd) > 0
      ? (Number(latest.total_cost_usd) - Number(previous.total_cost_usd))
        / Number(previous.total_cost_usd)
      : 0;
    if (passDrop >= 10) {
      anomaly = `Pass rate down ${passDrop.toFixed(1)} pts`;
    } else if (costIncrease >= 0.25) {
      anomaly = `Cost up ${(costIncrease * 100).toFixed(0)}%`;
    }
  }
  anomalyValue.textContent = anomaly || (latest ? "Stable" : "No data");
  anomalyDetail.textContent = anomaly
    ? "Review the latest prompt change."
    : latest
      ? "No material regression signal."
      : "Run evaluations to detect changes.";
  anomalyCard.classList.toggle("alert", Boolean(anomaly));
  anomalyCard.classList.toggle("good", Boolean(latest && !anomaly));

  const efficiencyValue = document.querySelector("#cost-efficiency-value");
  const efficiencyDetail = document.querySelector("#cost-efficiency-detail");
  efficiencyValue.classList.remove("good-text", "warn-text");
  if (!latest) {
    efficiencyValue.textContent = "—";
    efficiencyDetail.textContent = "Awaiting a recent run.";
  } else if (previous && Number(previous.total_cost_usd) > 0) {
    const costChange = (
      (Number(latest.total_cost_usd) - Number(previous.total_cost_usd))
      / Number(previous.total_cost_usd)
    ) * 100;
    efficiencyValue.textContent = formatCost(latest.total_cost_usd);
    efficiencyDetail.textContent = `${formatSigned(costChange)}% vs. prior run`;
    efficiencyValue.classList.toggle("good-text", costChange < 0);
    efficiencyValue.classList.toggle("warn-text", costChange > 0);
  } else {
    efficiencyValue.textContent = formatCost(latest.total_cost_usd);
    efficiencyDetail.textContent = "Latest run cost";
  }

  const models = [...new Set(points.map((point) => point.model_name))];
  document.querySelector("#active-models-value").textContent = String(models.length);
  document.querySelector("#active-models-detail").textContent = models.length
    ? models.join(" · ")
    : "No models evaluated yet.";

  const tip = summary.overall_pass_rate < 100 && summary.total_tests_evaluated > 0
    ? "Review failures"
    : "Keep assertions specific";
  document.querySelector("#quick-tip-value").textContent = tip;
  document.querySelector("#quick-tip-detail").textContent =
    summary.overall_pass_rate < 100 && summary.total_tests_evaluated > 0
      ? "Use the case diff and Copilot to isolate the first failing assertion."
      : "Small deterministic checks make regressions easier to explain.";
}

function signedDeltaClass(value, lowerIsBetter = false) {
  const numericValue = Number(value);
  if (numericValue === 0) return "neutral";
  return (numericValue < 0) === lowerIsBetter ? "positive" : "negative";
}

function createDeltaCard(label, value, tone) {
  const card = document.createElement("article");
  card.className = `compare-kpi ${tone}`;
  appendText(card, "span", "metric-label", label);
  appendText(card, "strong", "compare-kpi-value", value);
  return card;
}

function markdownCell(value) {
  return String(value ?? "—")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, " ");
}

function createMarkdownReport(comparison) {
  const costPercent = comparison.cost_delta_pct === null
    ? "N/A"
    : `${formatSigned(comparison.cost_delta_pct)}%`;
  const cases = comparison.case_diffs.map(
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
    `| Cost Delta | ${formatSignedCost(comparison.cost_delta_usd)} (${costPercent}) |`,
    `| Latency Delta | ${formatSigned(comparison.latency_delta_ms, 0)} ms |`,
    "",
    "| Case | Status | Candidate Failure Reasons |",
    "| --- | --- | --- |",
    ...(cases.length ? cases : ["| No cases | — | — |"]),
  ].join("\n");
}

function renderComparison(comparison) {
  activeComparison = comparison;
  copyReportButton.disabled = false;
  compareResults.replaceChildren();
  const kpis = document.createElement("div");
  kpis.className = "compare-kpis";
  const costPercent = comparison.cost_delta_pct === null
    ? "N/A"
    : `${formatSigned(comparison.cost_delta_pct)}%`;
  kpis.append(
    createDeltaCard(
      "Pass Rate Delta",
      `${formatSigned(comparison.pass_rate_delta)}%`,
      signedDeltaClass(comparison.pass_rate_delta, false),
    ),
    createDeltaCard(
      "Regressions Caught",
      String(comparison.regressed_count),
      comparison.regressed_count > 0 ? "regressions" : "neutral",
    ),
    createDeltaCard(
      "Cost Delta",
      `${formatSignedCost(comparison.cost_delta_usd)} / ${costPercent}`,
      signedDeltaClass(comparison.cost_delta_usd, true),
    ),
    createDeltaCard(
      "Latency Delta",
      `${formatSigned(comparison.latency_delta_ms, 0)} ms`,
      signedDeltaClass(comparison.latency_delta_ms, true),
    ),
  );
  compareResults.append(kpis);

  const tableSection = document.createElement("section");
  tableSection.className = "diff-section";
  const heading = document.createElement("div");
  heading.className = "diff-heading";
  appendText(heading, "h3", "", "Case-by-Case Diff Table");
  appendText(
    heading,
    "span",
    "diff-run-labels",
    `${comparison.baseline_label} (${comparison.baseline_model}) → ${comparison.candidate_label} (${comparison.candidate_model})`,
  );
  tableSection.append(heading);

  const wrapper = document.createElement("div");
  wrapper.className = "diff-table-wrapper";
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
    const row = document.createElement("tr");
    const cell = appendText(row, "td", "diff-empty", "No candidate case results to compare.");
    cell.colSpan = 6;
    body.append(row);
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
      `diff-number ${signedDeltaClass(diff.cost_diff_usd, true)}`,
      formatSignedCost(diff.cost_diff_usd),
    );
    appendText(
      row,
      "td",
      `diff-number ${signedDeltaClass(diff.latency_diff_ms, true)}`,
      `${formatSigned(diff.latency_diff_ms, 0)} ms`,
    );
    appendText(row, "td", "diff-failure", diff.candidate_failure_reasons || "—");

    const outputsCell = document.createElement("td");
    const outputDetails = document.createElement("details");
    outputDetails.className = "diff-outputs";
    appendText(outputDetails, "summary", "", "View outputs");
    const outputGrid = document.createElement("div");
    outputGrid.className = "diff-output-grid";
    const baseline = document.createElement("div");
    appendText(baseline, "span", "case-block-label", "Baseline");
    appendText(baseline, "pre", "", diff.baseline_output ?? "No baseline result.");
    const candidate = document.createElement("div");
    appendText(candidate, "span", "case-block-label", "Candidate");
    appendText(candidate, "pre", "", diff.candidate_output ?? "No candidate output.");
    outputGrid.append(baseline, candidate);
    outputDetails.append(outputGrid);
    outputsCell.append(outputDetails);
    row.append(outputsCell);
    body.append(row);
  });

  table.append(body);
  wrapper.append(table);
  tableSection.append(wrapper);
  compareResults.append(tableSection);
}

async function compareRuns() {
  clearNotice();
  compareButton.disabled = true;
  try {
    if (!baselineRunSelect.value || !candidateRunSelect.value) {
      throw new Error("Select both a baseline and candidate run.");
    }
    const comparison = await requestJson(
      `/api/runs/compare?baseline_id=${encodeURIComponent(baselineRunSelect.value)}&candidate_id=${encodeURIComponent(candidateRunSelect.value)}`,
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

  const badges = document.createElement("div");
  badges.className = "token-row";
  appendText(badges, "span", "token-badge", `IN ${result.input_tokens} TOKENS`);
  appendText(badges, "span", "token-badge", `OUT ${result.output_tokens} TOKENS`);
  appendText(badges, "span", "token-badge", `${result.latency_ms} ms`);
  appendText(badges, "span", "cost-badge", formatCost(result.cost_usd));
  card.append(badges);

  if (!result.passed) {
    appendText(
      card,
      "p",
      "failure-banner",
      result.failure_reasons || "No failure details were recorded.",
    );
  }
  if (result.case_input) {
    const inputBlock = document.createElement("div");
    inputBlock.className = "case-block";
    appendText(inputBlock, "span", "case-block-label", "Input");
    appendText(inputBlock, "pre", "", result.case_input);
    card.append(inputBlock);
  }
  const outputBlock = document.createElement("div");
  outputBlock.className = "case-block";
  appendText(outputBlock, "span", "case-block-label", "Raw model response");
  appendText(outputBlock, "pre", "", result.raw_output);
  card.append(outputBlock);
  return card;
}

function renderRun(run, isMostRecent = false) {
  const card = document.createElement("details");
  card.className = "run-card";
  card.open = isMostRecent;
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
  appendText(
    latencyMetric,
    "strong",
    "metric-value",
    `${Number(run.avg_latency_ms).toFixed(0)} ms`,
  );
  summary.append(latencyMetric);
  appendText(summary, "span", "run-chevron", "⌄");
  card.append(summary);

  const details = document.createElement("div");
  details.className = "run-details";
  const detailsHeading = document.createElement("div");
  detailsHeading.className = "details-heading";
  appendText(detailsHeading, "span", "", `${run.results.length} case results`);
  appendText(detailsHeading, "span", "prompt-preview", `Prompt: ${run.prompt_template}`);
  const actions = document.createElement("div");
  actions.className = "detail-actions";
  if (run.results.some((result) => !result.passed)) {
    const askButton = appendText(
      actions,
      "button",
      "button button-outline button-small",
      "Ask AI to Fix",
    );
    askButton.type = "button";
    askButton.addEventListener("click", () => {
      openCopilot({
        suiteId: run.suite_id,
        runId: run.id,
        message: `Diagnose the failed cases in "${run.run_label}". Explain the likely cause and suggest the smallest prompt fix.`,
      });
    });
  }
  const deleteButton = appendText(
    actions,
    "button",
    "button button-outline button-small delete-run",
    "Delete Run",
  );
  deleteButton.type = "button";
  deleteButton.addEventListener("click", async () => {
    if (!window.confirm(`Delete evaluation "${run.run_label}"?`)) return;
    deleteButton.disabled = true;
    try {
      await requestJson(`/api/runs/${run.id}`, { method: "DELETE" });
      await loadDashboardData();
      showNotice(`Evaluation "${run.run_label}" deleted.`);
    } catch (error) {
      showNotice(error.message || "Unable to delete evaluation run.", true);
      deleteButton.disabled = false;
    }
  });
  detailsHeading.append(actions);
  details.append(detailsHeading);
  run.results.forEach((result) => details.append(renderResult(result)));
  card.append(details);
  return card;
}

function createOption(value, label) {
  const option = document.createElement("option");
  option.value = value;
  option.textContent = label;
  return option;
}

function populateSelect(select, options, placeholder, selectedValue = "") {
  select.replaceChildren(createOption("", placeholder));
  options.forEach(({ value, label }) => {
    select.append(createOption(String(value), label));
  });
  select.disabled = options.length === 0;
  if (options.some((option) => String(option.value) === selectedValue)) {
    select.value = selectedValue;
  }
}

async function loadSuites() {
  const suites = await requestJson("/api/suites");
  const selectedSuiteId = suiteSelect.value;
  const selectedCopilotSuiteId = copilotSuiteSelect.value;
  const suiteOptions = suites.map((suite) => ({
    value: suite.id,
    label: `${suite.name} (${suite.cases.length} cases)`,
  }));
  populateSelect(suiteSelect, suiteOptions, suites.length ? "Select a test suite" : "Create or load a suite first", selectedSuiteId);
  populateSelect(copilotSuiteSelect, suiteOptions, "No suite context", selectedCopilotSuiteId);
  if (!suiteSelect.value && suites.length) {
    suiteSelect.value = String(suites[0].id);
  }

  document.querySelector("#suite-count").textContent = String(suites.length);
  suiteList.replaceChildren();
  if (!suites.length) {
    appendText(suiteList, "p", "list-empty", "No suites created yet.");
    return;
  }
  suites.forEach((suite) => {
    const row = document.createElement("div");
    row.className = "suite-row";
    const info = document.createElement("div");
    info.className = "suite-info";
    appendText(info, "strong", "", suite.name);
    appendText(
      info,
      "small",
      "",
      `${suite.cases.length} cases${suite.description ? ` · ${suite.description}` : ""}`,
    );
    const removeButton = appendText(row, "button", "delete-suite", "Delete");
    removeButton.type = "button";
    removeButton.setAttribute("aria-label", `Delete suite ${suite.name}`);
    removeButton.addEventListener("click", async () => {
      if (!window.confirm(`Delete suite "${suite.name}" and its runs?`)) return;
      removeButton.disabled = true;
      try {
        await requestJson(`/api/suites/${suite.id}`, { method: "DELETE" });
        await loadDashboardData();
        showNotice(`Suite "${suite.name}" deleted.`);
      } catch (error) {
        showNotice(error.message || "Unable to delete test suite.", true);
        removeButton.disabled = false;
      }
    });
    row.append(info, removeButton);
    suiteList.append(row);
  });
}

async function loadRuns() {
  const runs = await requestJson("/api/runs");
  const previousBaseline = baselineRunSelect.value;
  const previousCandidate = candidateRunSelect.value;
  const previousCopilotRun = copilotRunSelect.value;
  const runOptions = runs.map((run) => ({
    value: run.id,
    label: `${run.run_label} (${run.model_name} · Suite #${run.suite_id})`,
  }));
  populateSelect(
    baselineRunSelect,
    runOptions,
    runs.length ? "Select baseline run" : "No runs available",
    previousBaseline,
  );
  populateSelect(
    candidateRunSelect,
    runOptions,
    runs.length ? "Select candidate run" : "No runs available",
    previousCandidate,
  );
  populateSelect(
    copilotRunSelect,
    runOptions,
    "No run context",
    previousCopilotRun,
  );
  if (runs.length && !candidateRunSelect.value) {
    candidateRunSelect.value = String(runs[0].id);
  }
  if (runs.length && !baselineRunSelect.value) {
    const candidate = runs.find((run) => String(run.id) === candidateRunSelect.value);
    const baseline = runs.find(
      (run) => String(run.id) !== candidateRunSelect.value
        && run.suite_id === candidate.suite_id,
    ) || candidate;
    baselineRunSelect.value = String(baseline.id);
  }
  compareButton.disabled = !baselineRunSelect.value || !candidateRunSelect.value;
  if (
    activeComparison
    && (
      String(activeComparison.baseline_run_id) !== baselineRunSelect.value
      || String(activeComparison.candidate_run_id) !== candidateRunSelect.value
    )
  ) {
    clearComparison();
  }

  runsList.replaceChildren();
  if (!runs.length) {
    appendText(runsList, "div", "list-empty", "No evaluation runs yet. Run an eval or load demo data.");
    return;
  }
  runs.forEach((run, index) => runsList.append(renderRun(run, index === 0)));
  if (baselineRunSelect.value && candidateRunSelect.value) {
    await compareRuns();
  }
}

async function loadAnalytics() {
  const summary = await requestJson("/api/analytics/summary");
  currentTrendRuns = summary.trend_points;
  renderAnalytics(summary);
}

async function loadDashboardData() {
  await Promise.all([loadAnalytics(), loadSuites(), loadRuns()]);
}

async function refreshDashboard() {
  clearNotice();
  try {
    await loadDashboardData();
  } catch (error) {
    showNotice(error.message || "Unable to load dashboard data.", true);
  }
}

function updateCaseNumbers() {
  [...caseRows.children].forEach((row, index) => {
    row.querySelector(".case-number").textContent =
      `CASE ${String(index + 1).padStart(2, "0")}`;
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

  const assertions = document.createElement("div");
  assertions.className = "assertions-grid";
  const jsonLabel = document.createElement("label");
  jsonLabel.className = "checkbox-label";
  const mustBeJson = document.createElement("input");
  mustBeJson.className = "case-must-be-json";
  mustBeJson.type = "checkbox";
  jsonLabel.append(mustBeJson);
  appendText(jsonLabel, "span", "", "Must be valid JSON");
  assertions.append(jsonLabel);

  const assertionInputs = document.createElement("div");
  assertionInputs.className = "assertion-inputs";
  const requiredKeys = document.createElement("input");
  requiredKeys.className = "case-required-json-keys";
  requiredKeys.placeholder = "Required JSON keys";
  requiredKeys.setAttribute("aria-label", "Required JSON keys");
  const mustContain = document.createElement("input");
  mustContain.className = "case-must-contain";
  mustContain.placeholder = "Must contain";
  mustContain.setAttribute("aria-label", "Must contain text");
  assertionInputs.append(requiredKeys, mustContain);
  assertions.append(assertionInputs);

  const maxLatency = document.createElement("input");
  maxLatency.className = "case-max-latency";
  maxLatency.type = "number";
  maxLatency.min = "1";
  maxLatency.placeholder = "Max latency in ms (optional)";
  maxLatency.setAttribute("aria-label", "Maximum latency in milliseconds");

  row.append(header, caseName, caseInput, assertions, maxLatency);
  caseRows.append(row);
  updateCaseNumbers();
}

async function createSuite(event) {
  event.preventDefault();
  clearNotice();
  const submitButton = suiteForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
  const formData = new FormData(suiteForm);
  const cases = [...caseRows.children].map((row) => ({
    name: row.querySelector(".case-name").value.trim(),
    input_text: row.querySelector(".case-input").value.trim(),
    must_be_json: row.querySelector(".case-must-be-json").checked,
    required_json_keys: row.querySelector(".case-required-json-keys").value.trim() || null,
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
    await loadDashboardData();
    suiteSelect.value = String(suite.id);
    showNotice(`Test suite "${suite.name}" created.`);
  } catch (error) {
    showNotice(error.message || "Unable to create test suite.", true);
  } finally {
    submitButton.disabled = false;
  }
}

async function createRun(event) {
  event.preventDefault();
  clearNotice();
  const submitButton = runForm.querySelector('button[type="submit"]');
  submitButton.disabled = true;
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
    await loadDashboardData();
    showNotice(
      `Evaluation "${run.run_label}" finished: ${Number(run.pass_rate).toFixed(1)}% passed.`,
    );
  } catch (error) {
    showNotice(error.message || "Unable to run evaluation.", true);
  } finally {
    submitButton.disabled = false;
  }
}

function openCopilot({ suiteId, runId, message } = {}) {
  if (suiteId !== undefined) copilotSuiteSelect.value = String(suiteId);
  if (runId !== undefined) copilotRunSelect.value = String(runId);
  if (message) chatMessageInput.value = message;
  copilotDrawer.classList.add("open");
  copilotDrawer.setAttribute("aria-hidden", "false");
  copilotDrawer.removeAttribute("inert");
  copilotBackdrop.hidden = false;
  copilotFab.setAttribute("aria-expanded", "true");
  document.body.classList.add("copilot-open");
  chatMessageInput.focus();
}

function closeCopilot() {
  copilotDrawer.classList.remove("open");
  copilotDrawer.setAttribute("aria-hidden", "true");
  copilotDrawer.setAttribute("inert", "");
  copilotBackdrop.hidden = true;
  copilotFab.setAttribute("aria-expanded", "false");
  document.body.classList.remove("copilot-open");
  copilotFab.focus();
}

function appendChatMessage(role, text, isError = false) {
  const message = document.createElement("article");
  message.className = `chat-message ${role}-message${isError ? " error-message" : ""}`;
  appendText(message, "span", "message-author", role === "user" ? "YOU" : "EVAL COPILOT");
  appendText(message, "p", "", text);
  chatFeed.append(message);
  chatFeed.scrollTop = chatFeed.scrollHeight;
}

async function sendChatMessage(rawMessage) {
  const message = rawMessage.trim();
  if (!message || chatIsSending) return;
  chatIsSending = true;
  clearNotice();
  chatMessageInput.value = "";
  appendChatMessage("user", message);
  sendChatButton.disabled = true;
  try {
    const response = await requestJson("/api/chat", {
      method: "POST",
      body: JSON.stringify({
        message,
        suite_id: copilotSuiteSelect.value ? Number(copilotSuiteSelect.value) : null,
        run_id: copilotRunSelect.value ? Number(copilotRunSelect.value) : null,
        provider: copilotProviderSelect.value,
      }),
    });
    appendChatMessage("assistant", response.reply);
    showNotice(`Copilot response via ${response.provider_used}.`);
  } catch (error) {
    appendChatMessage(
      "assistant",
      error.message || "Unable to get a response from the Eval Copilot.",
      true,
    );
    showNotice(error.message || "Unable to get a response from the Eval Copilot.", true);
  } finally {
    chatIsSending = false;
    sendChatButton.disabled = false;
    chatMessageInput.focus();
  }
}

function initializeDashboard() {
  document.querySelector("#add-case").addEventListener("click", () => addCaseRow());
  document.querySelector("#refresh-dashboard").addEventListener("click", refreshDashboard);
  document.querySelector("#close-copilot").addEventListener("click", closeCopilot);
  document.querySelector("#copilot-backdrop").addEventListener("click", closeCopilot);
  copilotFab.addEventListener("click", () => {
    if (copilotDrawer.classList.contains("open")) {
      closeCopilot();
    } else {
      openCopilot();
    }
  });
  demoButton.addEventListener("click", async () => {
    clearNotice();
    demoButton.disabled = true;
    try {
      await requestJson("/api/demo/seed", { method: "POST" });
      await loadDashboardData();
      showNotice("Demo suite and sample runs are ready.");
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

  suiteForm.addEventListener("submit", createSuite);
  runForm.addEventListener("submit", createRun);
  compareButton.addEventListener("click", compareRuns);
  copyReportButton.addEventListener("click", async () => {
    if (!activeComparison) return;
    const originalLabel = "Copy PR Markdown Report";
    try {
      await navigator.clipboard.writeText(createMarkdownReport(activeComparison));
      copyReportButton.textContent = "Copied!";
      window.setTimeout(() => {
        copyReportButton.textContent = originalLabel;
      }, 1600);
    } catch (error) {
      showNotice(error.message || "Unable to copy the Markdown report.", true);
    }
  });
  [baselineRunSelect, candidateRunSelect].forEach((select) => {
    select.addEventListener("change", () => {
      clearComparison();
      compareButton.disabled = !baselineRunSelect.value || !candidateRunSelect.value;
    });
  });

  document.querySelectorAll("[data-chat-prompt]").forEach((button) => {
    button.addEventListener("click", () => {
      sendChatMessage(button.dataset.chatPrompt || "");
    });
  });
  chatForm.addEventListener("submit", (event) => {
    event.preventDefault();
    sendChatMessage(chatMessageInput.value);
  });
  chatMessageInput.addEventListener("keydown", (event) => {
    if (event.key === "Enter" && !event.shiftKey) {
      event.preventDefault();
      chatForm.requestSubmit();
    }
  });
  document.addEventListener("keydown", (event) => {
    if (event.key === "Escape" && copilotDrawer.classList.contains("open")) {
      closeCopilot();
    }
  });

  addCaseRow();
  refreshDashboard();
}

document.addEventListener("DOMContentLoaded", initializeDashboard);
