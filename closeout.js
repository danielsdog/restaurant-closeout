"use strict";

const METRICS = {
  net_sales: "Net sales (USD)",
  food_cost: "Food cost (USD)",
  actual_labor_hours: "Actual labor (hours)",
  scheduled_labor_hours: "Scheduled labor (hours)",
};
const HEADER = ["store_id", "business_date", "metric", "value"];
const DEMO = `store_id,business_date,metric,value
DEMO-101,2026-12-08,net_sales,6400.00
DEMO-101,2026-12-08,food_cost,1920.00
DEMO-101,2026-12-08,actual_labor_hours,82.50
DEMO-101,2026-12-08,scheduled_labor_hours,80.00`;
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_CSV_RECORDS = 32;
const MAX_CSV_FIELD_LENGTH = 256;
const MAX_SOURCE_NAME_LENGTH = 255;
const MAX_NOTE_LENGTH = 500;

// Decode CSV records and retain their physical starting line for feedback.
function parseCsv(text) {
  const records = [];
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(input)) {
    throw new Error("The CSV contains unsupported control characters. Save a fresh UTF-8 CSV from the source.");
  }
  let line = 1;
  let start = 1;
  let cells = [];
  let value = "";
  let state = "start";
  function finishCell() {
    cells.push(value);
    if (cells.length > HEADER.length) throw new Error("Line " + start + ": expected 4 columns. Check for an extra comma.");
    value = "";
    state = "start";
  }
  function finishRecord() {
    finishCell();
    if (cells.length > 1 || cells[0].trim()) {
      if (records.length === MAX_CSV_RECORDS) throw new Error("Too many CSV records. Upload only the four metrics for one close.");
      records.push({ line: start, cells });
    }
    cells = [];
    start = line + 1;
  }
  for (let index = 0; index < input.length; index++) {
    const char = input[index];
    if (state === "quoted") {
      if (char === '"' && input[index + 1] === '"') {
        value += '"';
        index++;
      } else if (char === '"') {
        state = "closed";
      } else {
        value += char;
      }
    } else if (char === ",") {
      finishCell();
    } else if (char === "\n") {
      finishRecord();
    } else if (char === '"' && state === "start") {
      state = "quoted";
    } else if (char === '"' || state === "closed") {
      throw new Error("Line " + line + ": unexpected character in a CSV field. Check its quotes.");
    } else {
      state = "plain";
      value += char;
    }
    if (value.length > MAX_CSV_FIELD_LENGTH) {
      throw new Error("Line " + start + ": a CSV field exceeds " + MAX_CSV_FIELD_LENGTH + " characters. Check this record in the source file.");
    }
    if (char === "\n") line++;
  }
  if (state === "quoted") throw new Error("Line " + start + ": unclosed quoted CSV field.");
  finishRecord();
  return records;
}

function validDate(value) {
  if (!/^(?!0000)\d{4}-\d{2}-\d{2}$/.test(value)) return false;
  const date = new Date(value + "T00:00:00Z");
  return !Number.isNaN(date.getTime()) && date.toISOString().slice(0, 10) === value;
}

function validStore(value) {
  return /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/.test(value);
}

// Vendor-specific adapters can map rows into this prototype's canonical schema.
function importCloseout(text) {
  const records = parseCsv(text);
  const header = records.shift();
  if (!header || header.cells.length !== HEADER.length || HEADER.some((field, index) => header.cells[index].trim() !== field)) {
    throw new Error("Use the header " + HEADER.join(",") + ". Start with the clean sample.");
  }
  const errors = [];
  const stores = new Map();
  const dates = new Map();
  const seen = new Map();
  const provided = new Set();
  const values = {};
  for (const { line, cells } of records) {
    const prefix = "Line " + line + ": ";
    if (cells.length !== HEADER.length) {
      errors.push(prefix + "expected 4 columns, found " + cells.length + ".");
      continue;
    }
    const [store, date, metric, raw] = cells.map(cell => cell.trim());
    const storeValid = validStore(store);
    const dateValid = validDate(date);
    if (storeValid) {
      if (!stores.has(store)) stores.set(store, line);
    } else {
      errors.push(prefix + "store_id must start with a letter or digit and contain only letters, digits, hyphens or underscores (up to 64 characters).");
    }
    if (dateValid) {
      if (!dates.has(date)) dates.set(date, line);
    } else {
      errors.push(prefix + "business_date must be a real date in YYYY-MM-DD format.");
    }
    if (!Object.hasOwn(METRICS, metric)) {
      errors.push(prefix + "unknown or missing metric. Use one of " + Object.keys(METRICS).join(", ") + ".");
      continue;
    }
    provided.add(metric);
    const key = JSON.stringify([store, date, metric]);
    const duplicate = seen.get(key);
    if (duplicate) {
      errors.push(prefix + "duplicate " + metric + " for " + store + " on " + date + ". Keep one row (first appears on line " + duplicate + ").");
    } else {
      seen.set(key, line);
    }
    const amount = Number(raw);
    if (!/^\d+(?:\.\d{1,2})?$/.test(raw) || amount > 999999999.99) {
      errors.push(prefix + (raw ? "invalid " : "missing ") + metric + " value. Enter a number from 0 to 999999999.99 with up to two decimal places.");
    } else if (storeValid && dateValid && !duplicate) {
      values[metric] = { amount, line };
    }
  }
  function describe(entries) {
    return [...entries].map(([value, line]) => value + " (line " + line + ")").join(", ");
  }
  if (stores.size > 1) errors.push("Mixed store IDs: " + describe(stores) + ". Upload one store per file.");
  if (dates.size > 1) errors.push("Mixed business dates: " + describe(dates) + ". Upload one date per file.");
  for (const metric of Object.keys(METRICS)) {
    if (!provided.has(metric)) errors.push("Missing " + metric + " row. Add one row for this metric.");
  }
  const [store] = stores.keys();
  const [date] = dates.keys();
  if (errors.length) return { errors, store: stores.size === 1 ? store : "", date: dates.size === 1 ? date : "" };
  const sales = values.net_sales.amount;
  const food = values.food_cost.amount;
  const actual = values.actual_labor_hours.amount;
  const scheduled = values.scheduled_labor_hours.amount;
  const laborVariance = (Math.round(actual * 100) - Math.round(scheduled * 100)) / 100;
  return { errors, store, date, values, foodPct: sales === 0 ? null : food / sales * 100, laborVariance };
}

const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const hours = amount => amount.toFixed(2) + " h";
let report;
let approval;
let source = "";
let pending = false;
let importSequence = 0;
let historySequence = 0;
let revisions = [];
let readingHistory = false;
let storageError = false;
let saving = false;
let actionMessage = "";

function expectedScope() {
  return { store: $("expected-store").value.trim(), date: $("expected-date").value };
}

function scopeProblem() {
  if (!report?.values) return "";
  const { store, date } = expectedScope();
  if (!validStore(store) || !validDate(date)) return "Enter a valid expected store ID and business date above before approving.";
  if (report.store !== store || report.date !== date) {
    return "Expected " + store + " / " + date + ", but the file contains " + report.store + " / " + report.date
      + ". Upload the right report, or correct the expected store or date if you entered it incorrectly.";
  }
  return "";
}

function metricAmounts() {
  return JSON.stringify(Object.keys(METRICS).map(metric => report.values[metric].amount));
}

function restoresOlderFigures() {
  if (!report?.values || scopeProblem() || revisions.length < 2) return false;
  const amounts = metricAmounts();
  return revisions.at(-1).amounts !== amounts && revisions.slice(0, -1).some(revision => revision.amounts === amounts);
}

function needsFirstApprovalCheck() {
  return report?.values && !scopeProblem() && !pending && !readingHistory && !storageError && revisions.length === 0;
}

function renderRevision() {
  const panel = $("revision");
  panel.replaceChildren();
  const latest = revisions.at(-1);
  panel.hidden = !latest;
  if (!latest) return;
  const title = document.createElement("p");
  const { store, date } = expectedScope();
  title.textContent = "Current local approval for " + store + " / " + date + ": revision " + latest.number
    + " (" + latest.id.slice(0, 8) + "), " + new Date(latest.approvedAt).toLocaleString() + ".";
  panel.append(title);
  if (!report?.values || scopeProblem() || approval) return;
  const description = document.createElement("p");
  if (latest.amounts === metricAmounts()) {
    description.textContent = "The imported totals match this revision. If the note matches too, review and reopen the same revision. A changed note creates a replacement.";
    panel.append(description);
    return;
  }
  description.textContent = "Changes from revision " + latest.number + ". Approval creates a replacement.";
  const previous = JSON.parse(latest.amounts);
  const list = document.createElement("ul");
  Object.entries(METRICS).forEach(([metric, label], index) => {
    const amount = report.values[metric].amount;
    if (previous[index] === amount) return;
    const format = metric.endsWith("_hours") ? hours : value => money.format(value);
    const item = document.createElement("li");
    item.textContent = label + ": " + format(previous[index]) + " → " + format(amount);
    list.append(item);
  });
  panel.append(description, list);
}

function canApprove() {
  return !pending && !readingHistory && !saving && !storageError && report?.values && !scopeProblem()
    && !approval && (!restoresOlderFigures() || $("restore").checked)
    && (!needsFirstApprovalCheck() || $("first-approval").checked) && $("note").value.length <= MAX_NOTE_LENGTH;
}

function renderStatus() {
  const mismatch = scopeProblem();
  $("scope-status").hidden = !mismatch;
  $("scope-status").textContent = mismatch;
  $("review-next").hidden = !report?.values || Boolean(mismatch) || readingHistory || storageError;
  $("restore-warning").hidden = !restoresOlderFigures() || Boolean(approval);
  $("first-approval-warning").hidden = !needsFirstApprovalCheck();
  for (const id of ["expected-store", "expected-date", "demo", "upload", "note", "restore", "first-approval"]) $(id).disabled = saving;
  const scope = expectedScope();
  $("clear-close").disabled = saving || !(source || scope.store || scope.date || $("note").value);
  $("approve").disabled = !canApprove();
  $("approve").textContent = revisions.length ? "Approve reviewed closeout" : "Approve closeout";
  $("export").disabled = saving || !approval;
  let status = "Import a complete report to approve it.";
  if (storageError) {
    status = "Local revision history is unavailable. Reopen the app in the designated browser, or finish the close in your usual reporting process.";
  } else if (saving) {
    status = "Checking local revision history…";
  } else if (pending || readingHistory) {
    status = "Checking the file and local revision history…";
  } else if (actionMessage) {
    status = actionMessage;
  } else if (approval) {
    status = "Approved revision " + approval.revision.number + ". Download the CSV to share it.";
  } else if (mismatch) {
    status = "Approval blocked until the report matches the expected store and date.";
  } else if ($("note").value.length > MAX_NOTE_LENGTH) {
    status = "Shorten the manager note to 500 characters to approve.";
  } else if (needsFirstApprovalCheck() && !$("first-approval").checked) {
    status = "No approval history for this close in this browser. Check the official archive before creating revision 1.";
  } else if (report?.values) {
    status = "Ready for review. Approve to enable download.";
  } else if (report?.errors.length) {
    status = "Approval blocked. Correct the source CSV and upload it again.";
  }
  $("status").textContent = status;
  renderRevision();
}

async function refreshHistory() {
  const sequence = ++historySequence;
  const { store, date } = expectedScope();
  revisions = [];
  storageError = false;
  $("restore").checked = false;
  $("first-approval").checked = false;
  readingHistory = validStore(store) && validDate(date);
  renderStatus();
  if (!readingHistory) return;
  try {
    const history = await readRevisions(store, date);
    if (sequence === historySequence) revisions = history;
  } catch {
    if (sequence === historySequence) storageError = true;
  } finally {
    if (sequence === historySequence) {
      readingHistory = false;
      renderStatus();
    }
  }
}

function showNotice(title, messages, error = false) {
  const box = document.createElement("div");
  box.className = error ? "notice error" : "notice";
  const heading = document.createElement("strong");
  heading.textContent = title;
  const list = document.createElement("ul");
  for (const message of messages) {
    const item = document.createElement("li");
    item.textContent = message;
    list.append(item);
  }
  box.append(heading, list);
  $("issues").append(box);
}

function renderReport() {
  $("issues").replaceChildren();
  $("measures").replaceChildren();
  $("review").hidden = !report?.values;
  $("retry-import-row").hidden = !report?.errors.length;
  $("identity").textContent = report
    ? [report.store && "Store " + report.store, report.date && "Business date " + report.date, "Source: " + source].filter(Boolean).join(" · ")
    : pending ? "Reading " + source + "…" : "Load a demo or upload a CSV to begin.";
  if (report?.errors.length) showNotice("Fix these issues in the source CSV and re-upload", report.errors, true);
  if (report?.values) {
    const { values, foodPct, laborVariance } = report;
    const display = key => key.endsWith("_hours") ? hours(values[key].amount) : money.format(values[key].amount);
    const rows = Object.entries(METRICS).map(([key, label]) => [label, display(key), key + " · CSV line " + values[key].line]);
    rows.splice(2, 0, ["Food cost (% of net sales)", foodPct === null ? "Unavailable" : foodPct.toFixed(2) + "%", foodPct === null ? display("food_cost") + " food cost, " + display("net_sales") + " net sales" : display("food_cost") + " ÷ " + display("net_sales") + " × 100"]);
    rows.push(["Labor variance (hours)", (laborVariance > 0 ? "+" : "") + hours(laborVariance), display("actual_labor_hours") + " actual − " + display("scheduled_labor_hours") + " scheduled"]);
    for (const row of rows) {
      const tr = $("measures").insertRow();
      for (const value of row) tr.insertCell().textContent = value;
    }
    const review = [];
    if (foodPct === null) review.push("Net sales are zero. Food cost percentage is unavailable and will be blank in the export.");
    if (laborVariance > 0) review.push("Actual labor is " + hours(laborVariance) + " over schedule. Check whether the variance needs context.");
    if (review.length) showNotice("Review before approving", review);
  }
  renderStatus();
}

function loadSource(name, read) {
  const sequence = ++importSequence;
  source = name;
  pending = true;
  approval = undefined;
  actionMessage = "";
  report = undefined;
  $("note").value = "";
  renderReport();
  return Promise.resolve().then(read).then(text => {
    if (sequence === importSequence) report = importCloseout(text);
  }).catch(error => {
    if (sequence === importSequence) report = { errors: [error.message] };
  }).finally(() => {
    if (sequence === importSequence) {
      pending = false;
      refreshHistory();
      renderReport();
      $("review-heading").focus();
    }
  });
}

function clearWorkingClose() {
  importSequence++;
  pending = false;
  report = undefined;
  approval = undefined;
  source = "";
  actionMessage = "";
  for (const id of ["expected-store", "expected-date", "upload", "note"]) $(id).value = "";
  refreshHistory();
  renderReport();
}

function csvText(value) {
  const text = String(value);
  const normalized = text.normalize("NFKC");
  const formulaLike = /^[\s\p{Cc}\p{Cf}]*[=+\-@]/u.test(normalized) || /^[\p{Cc}\p{Cf}]/u.test(text);
  return '"' + (formulaLike ? "'" : "") + text.replace(/"/g, '""') + '"';
}

function exportApproval(snapshot) {
  const { report, note, revision } = snapshot;
  const { store, date, values, foodPct, laborVariance } = report;
  const header = ["store_id", "business_date", "net_sales_usd", "food_cost_usd", "food_cost_percent",
    "actual_labor_hours", "scheduled_labor_hours", "labor_variance_hours", "manager_note", "source_file", "approved_at_utc",
    "revision", "report_id", "replaces_report_id"];
  const data = [csvText(store), csvText(date), values.net_sales.amount.toFixed(2), values.food_cost.amount.toFixed(2),
    foodPct === null ? "" : foodPct.toFixed(2), values.actual_labor_hours.amount.toFixed(2),
    values.scheduled_labor_hours.amount.toFixed(2), laborVariance.toFixed(2), csvText(note), csvText(revision.source), csvText(revision.approvedAt),
    revision.number, csvText(revision.id), csvText(revision.replaces)];
  const url = URL.createObjectURL(new Blob([header.join(",") + "\r\n" + data.join(",") + "\r\n"], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "closeout-" + store + "-" + date + "-r" + revision.number + "-" + revision.id.slice(0, 8) + ".csv";
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("demo").addEventListener("click", () => {
  $("expected-store").value = "DEMO-101";
  $("expected-date").value = "2026-12-08";
  $("upload").value = "";
  loadSource("Fictional demo", () => DEMO);
});
$("upload").addEventListener("change", () => {
  const file = $("upload").files[0];
  if (!file) return;
  $("upload").value = "";
  const validName = file.name.length <= MAX_SOURCE_NAME_LENGTH && !/[\p{Cc}\p{Bidi_Control}]/u.test(file.name);
  loadSource(validName ? file.name : "Selected CSV", async () => {
    if (!validName) throw new Error("Rename the CSV to 255 characters or fewer and remove control characters.");
    if (file.size > MAX_FILE_BYTES) throw new Error("File exceeds 1 MB. Upload a CSV for one store and one business date.");
    const bytes = await file.arrayBuffer().catch(() => {
      throw new Error("Could not read the selected file. Try saving a local copy and uploading it again.");
    });
    try {
      return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
    } catch {
      throw new Error("The file is not valid UTF-8. Save a fresh UTF-8 CSV and upload it again.");
    }
  });
});
$("note").addEventListener("input", () => {
  const wasApproved = Boolean(approval);
  approval = undefined;
  if (wasApproved) actionMessage = "Note changed. Approve again to download.";
  renderStatus();
});
for (const id of ["expected-store", "expected-date"]) {
  $(id).addEventListener("input", () => {
    approval = undefined;
    actionMessage = "";
    $("note").value = "";
    refreshHistory();
  });
}
$("restore").addEventListener("change", renderStatus);
$("retry-import").addEventListener("click", event => {
  event.preventDefault();
  $("upload").focus();
});
$("first-approval").addEventListener("change", renderStatus);
$("clear-close").addEventListener("click", () => {
  clearWorkingClose();
  $("expected-store").focus();
});
window.addEventListener("pageshow", event => {
  if (event.persisted) clearWorkingClose();
});
$("approve").addEventListener("click", async () => {
  if (!canApprove()) return;
  const note = $("note").value;
  const reviewedReport = report;
  const amounts = metricAmounts();
  const { store, date } = report;
  const reviewedId = revisions.at(-1)?.id;
  saving = true;
  actionMessage = "";
  renderStatus();
  try {
    const fingerprint = await noteFingerprint(note);
    if (report !== reviewedReport) return;
    const result = await saveRevision({ store, date, amounts, source, fingerprint, reviewedId });
    if (report !== reviewedReport) return;
    revisions = result.revisions;
    if (result.revision) {
      approval = { report, note, revision: result.revision };
      if (!result.created) actionMessage = "Totals and note match approved revision " + result.revision.number + ". Download that revision again.";
    } else {
      $("restore").checked = false;
      $("first-approval").checked = false;
      actionMessage = "The current approval changed in another tab. Review the updated revision before approving again.";
    }
  } catch {
    storageError = true;
  } finally {
    saving = false;
    renderStatus();
  }
});
$("export").addEventListener("click", async () => {
  if (saving || pending || !approval || scopeProblem() || approval.note !== $("note").value) return;
  saving = true;
  const snapshot = approval;
  actionMessage = "";
  renderStatus();
  try {
    const { store, date } = snapshot.report;
    const { history, downloaded } = await withRevisionHistory(store, date, "readonly", history => {
      const downloaded = approval === snapshot && snapshot.revision.id === history.at(-1)?.id;
      if (downloaded) exportApproval(snapshot);
      return { history, downloaded };
    });
    if (approval !== snapshot) return;
    revisions = history;
    if (!downloaded) {
      approval = undefined;
      $("restore").checked = false;
      $("first-approval").checked = false;
      actionMessage = revisions.length
        ? "This approval is no longer current on this device. Review the latest revision before downloading."
        : "This browser no longer has the approval history for this close. Use the usual correction process and tell the GM.";
    }
  } catch {
    approval = undefined;
    storageError = true;
  } finally {
    saving = false;
    renderStatus();
  }
});
