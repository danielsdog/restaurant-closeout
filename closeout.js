"use strict";

const DEMO = `store_id,business_date,metric,value
DEMO-101,2026-12-08,net_sales,6400.00
DEMO-101,2026-12-08,food_cost,1920.00
DEMO-101,2026-12-08,actual_labor_hours,82.50
DEMO-101,2026-12-08,scheduled_labor_hours,80.00`;
const $ = id => document.getElementById(id);
const money = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD" });
const hours = amount => amount.toFixed(2) + " h";
const varianceHours = amount => (amount > 0 ? "+" : "") + hours(amount);
let report;
let previousImport;
let approval;
let source = "";
let pending = false;
let manualDraftChanged = false;
let importSequence = 0;
let verificationSequence = 0;
let recentSequence = 0;
let historySequence = 0;
let revisions = [];
let readingHistory = false;
let storageError = false;
let historyChangedElsewhere = false;
let saving = false;
let actionMessage = "";

function expectedScope() {
  return { store: $("expected-store").value.trim(), date: $("expected-date").value };
}

function watchHistoryChanges() {
  if (!window.BroadcastChannel) return;
  try {
    const channel = new BroadcastChannel("restaurant-closeout-history");
    channel.addEventListener("message", async () => {
      const { store, date } = expectedScope();
      if (!validStore(store) || !validDate(date) || readingHistory) return;
      const sequence = historySequence;
      try {
        const history = await readRevisions(store, date);
        if (sequence !== historySequence) return;
        historyChangedElsewhere = history.at(-1)?.id !== revisions.at(-1)?.id;
        if (historyChangedElsewhere) {
          clearVerification();
          $("handoff-message").value = "";
        }
        renderStatus();
      } catch {
        // A notification is advisory. Approval and export independently check storage.
      }
    });
    return channel;
  } catch {
    // Support browsers that block cross-tab broadcasts on local files.
  }
}

const historyChannel = watchHistoryChanges();

function scopeProblem() {
  if (!report?.values) return "";
  const { store, date } = expectedScope();
  if (!validStore(store) && !validDate(date)) return "Enter a valid expected store ID and business date before approving.";
  if (!validStore(store)) return "Enter a valid expected store ID before approving.";
  if (!validDate(date)) return "Enter a valid expected business date before approving.";
  if (report.store !== store || report.date !== date) {
    return "Expected " + store + " / " + date + ", but the file contains " + report.store + " / " + report.date
      + ". Upload the right report, or correct the expected store or date if you entered it incorrectly.";
  }
  return "";
}

function matchesExpectedScope(candidate) {
  const { store, date } = expectedScope();
  return Boolean(candidate?.values && candidate.store === store && candidate.date === date);
}

function canRecoverImport() {
  return !pending && Boolean(report) && !matchesExpectedScope(report) && matchesExpectedScope(previousImport?.report);
}

function canRepairSource() {
  const { store, date } = expectedScope();
  return !pending && !saving && report?.partialValues && report.store === store && report.date === date;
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

function renderRevisionHistory() {
  const history = $("revision-history");
  const entries = $("revision-entries");
  const { store, date } = expectedScope();
  history.hidden = !validStore(store) || !validDate(date);
  const picker = $("archive-revision");
  const selection = picker.value;
  const options = [new Option("Choose a revision", "")];
  $("archive-figures").hidden = revisions.length === 0;
  entries.replaceChildren();
  if (!revisions.length) {
    picker.replaceChildren(...options);
    renderArchivedFigures();
    const item = document.createElement("li");
    item.textContent = storageError ? "History is unavailable." : readingHistory ? "Checking history…" : "No approvals found here.";
    entries.append(item);
    return;
  }
  for (const revision of [...revisions].reverse()) {
    const item = document.createElement("li");
    const label = document.createElement("strong");
    label.textContent = "Revision " + revision.number + (revision === revisions.at(-1)
      ? (historyChangedElsewhere ? " · last reviewed here" : " · current locally") : " · superseded");
    options.push(new Option(label.textContent, revision.id));
    const source = document.createElement("div");
    source.textContent = new Date(revision.approvedAt).toLocaleString() + " · " + revision.source;
    const identity = document.createElement("div");
    identity.textContent = "Report ID " + revision.id;
    item.append(label, source, identity);
    entries.append(item);
  }
  picker.replaceChildren(...options);
  if (options.some(option => option.value === selection)) picker.value = selection;
  renderArchivedFigures();
}

function renderArchivedFigures() {
  const totals = $("archive-totals");
  totals.replaceChildren();
  const revision = revisions.find(entry => entry.id === $("archive-revision").value);
  totals.hidden = !revision;
  const figures = revision ? revisionFigures(revision) : [];
  if (revision) renderFigureList(totals, figures);
  const sourceDetails = $("archive-source-details");
  sourceDetails.hidden = !revision?.sourceTrace;
  if (sourceDetails.hidden) {
    sourceDetails.open = false;
    $("archive-source-rows").replaceChildren();
  } else {
    const traces = Object.values(METRICS).map((label, index) => {
      const { filename, line } = revision.sourceTrace[index];
      return [label, filename + (line === null ? "" : " · CSV line " + line)];
    });
    renderFigureList($("archive-source-rows"), traces);
  }
  renderArchiveComparison(revision, figures);
}

function renderArchiveComparison(selected, figures) {
  const latest = revisions.at(-1);
  const changes = $("archive-changes");
  changes.replaceChildren();
  const enabled = Boolean(selected && latest && selected.id !== latest.id && !historyChangedElsewhere);
  $("archive-comparison").hidden = !enabled;
  if (!enabled) return;
  const latestFigures = revisionFigures(latest);
  for (const [index, [label, value]] of figures.entries()) {
    const [, revisedValue] = latestFigures[index];
    if (revisedValue === value) continue;
    const row = changes.insertRow();
    const heading = document.createElement("th");
    heading.scope = "row";
    heading.textContent = label;
    row.append(heading);
    row.insertCell().textContent = value;
    row.insertCell().textContent = revisedValue;
  }
  const changed = changes.rows.length > 0;
  $("archive-comparison-title").textContent = "Revision " + selected.number + " compared with revision " + latest.number;
  const notes = [];
  if (!changed) notes.push("The approved figures match.");
  if (selected.fingerprint !== latest.fingerprint) notes.push("The manager note changed.");
  $("archive-comparison-note").textContent = notes.join(" ");
  $("archive-comparison-note").hidden = notes.length === 0;
  $("archive-comparison-table").hidden = !changed;
}

function revisionFigures(revision) {
  const [sales, food, actual, scheduled] = JSON.parse(revision.amounts);
  const percent = revisionFoodCostPercent(revision);
  return [
    [METRICS.net_sales, money.format(sales)],
    [METRICS.food_cost, money.format(food)],
    ["Food cost (% of net sales)", percent === "" ? "Unavailable" : percent + "%"],
    [METRICS.actual_labor_hours, hours(actual)],
    [METRICS.scheduled_labor_hours, hours(scheduled)],
    ["Labor variance (hours)", varianceHours(calculateLaborVariance(actual, scheduled))],
  ];
}

function renderFigureList(container, figures) {
  container.replaceChildren();
  for (const [label, value] of figures) {
    const row = document.createElement("div");
    const term = document.createElement("dt");
    term.textContent = label;
    const amount = document.createElement("dd");
    amount.textContent = value;
    row.append(term, amount);
    container.append(row);
  }
}

function renderRevision() {
  const panel = $("revision");
  panel.replaceChildren();
  const latest = revisions.at(-1);
  panel.hidden = !latest;
  if (!latest) return;
  const title = document.createElement("p");
  const { store, date } = expectedScope();
  title.textContent = (historyChangedElsewhere ? "Last reviewed approval for " : "Current local approval for ")
    + store + " / " + date + ": revision " + latest.number
    + " (" + latest.id.slice(0, 8) + "), " + new Date(latest.approvedAt).toLocaleString() + ".";
  panel.append(title);
  if (!report?.values || scopeProblem() || approval) return;
  const description = document.createElement("p");
  const previousPercent = revisionFoodCostPercent(latest);
  const nextPercent = formattedFoodCostPercent(report);
  if (latest.amounts === metricAmounts() && previousPercent === nextPercent) {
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
  if (previousPercent !== nextPercent) {
    const item = document.createElement("li");
    const label = amount => amount === "" ? "Unavailable" : amount + "%";
    item.textContent = "Food cost percentage: " + label(previousPercent) + " → " + label(nextPercent);
    list.append(item);
  }
  const [, , previousActual, previousScheduled] = previous;
  const previousVariance = calculateLaborVariance(previousActual, previousScheduled);
  if (previousVariance !== report.laborVariance) {
    const item = document.createElement("li");
    item.textContent = "Labor variance: " + varianceHours(previousVariance) + " → " + varianceHours(report.laborVariance);
    list.append(item);
  }
  panel.append(description, list);
}

function noteProblem(note, count) {
  if (count > MAX_NOTE_LENGTH) return "Shorten the manager note to " + MAX_NOTE_LENGTH + " characters.";
  if (hasUnsupportedCsvControls(note)) return "Remove unsupported characters from the manager note. Plain text, tabs and line breaks are allowed.";
  return "";
}

function canApprove(noteError = noteProblem($("note").value, [...$("note").value].length)) {
  return !pending && !manualDraftChanged && !readingHistory && !saving && !storageError && report?.values && !scopeProblem()
    && !approval && (!restoresOlderFigures() || $("restore").checked)
    && (!needsFirstApprovalCheck() || $("first-approval").checked) && !noteError;
}

function renderManualFields() {
  for (const metric of Object.keys(METRICS)) {
    const field = $("manual-" + metric);
    const problem = $("error-" + metric);
    const issue = report?.manual ? report.fieldErrors?.[metric] : undefined;
    const invalid = Boolean(issue && issue.value === field.value.trim());
    field.disabled = saving;
    field.setAttribute("aria-invalid", String(invalid));
    problem.hidden = !invalid;
    problem.textContent = invalid ? issue.message : "";
  }
}

function renderStatus() {
  const mismatch = scopeProblem();
  const scope = expectedScope();
  $("approval-context").hidden = !report?.values;
  $("approval-store").textContent = report?.values ? report.store : "";
  $("approval-date").textContent = report?.values ? report.date : "";
  $("approval-source").textContent = report?.values ? source : "";
  $("recover-row").hidden = !canRecoverImport();
  $("manual-recovery").hidden = !canRepairSource();
  if (previousImport) $("recover-import").textContent = "Review previous file (" + previousImport.source + ")";
  $("scope-feedback").hidden = !mismatch;
  $("scope-status").textContent = mismatch;
  $("expected-store").setAttribute("aria-invalid", String(Boolean(report?.values && !validStore(scope.store))));
  $("expected-date").setAttribute("aria-invalid", String(Boolean(report?.values && !validDate(scope.date))));
  $("review-next").hidden = !report?.values || Boolean(mismatch) || readingHistory || storageError;
  $("restore-warning").hidden = !restoresOlderFigures() || Boolean(approval);
  $("first-approval-warning").hidden = !needsFirstApprovalCheck();
  for (const id of ["expected-store", "expected-date", "demo", "upload", "combine-files", "restore", "first-approval"]) $(id).disabled = saving;
  $("note").disabled = saving || pending || !matchesExpectedScope(report);
  const validScope = validStore(scope.store) && validDate(scope.date);
  $("history-backup").hidden = !validScope;
  $("backup-download").disabled = saving || readingHistory || storageError || !revisions.length;
  $("restore-confirm").disabled = !validScope || saving || readingHistory || storageError || Boolean(revisions.length);
  $("backup-restore").disabled = $("restore-confirm").disabled || !$("restore-confirm").checked;
  $("find-recent").disabled = saving || !validStore(scope.store);
  $("download-register").disabled = saving || !validStore(scope.store);
  const recentDate = $("recent-date");
  recentDate.disabled = saving;
  recentDate.value = Array.from(recentDate.options).some(option => option.value === scope.date) ? scope.date : "";
  $("download-template").disabled = !validStore(scope.store) || !validDate(scope.date);
  $("manual-submit").disabled = saving || !validStore(scope.store) || !validDate(scope.date);
  $("download-draft").disabled = $("manual-submit").disabled || !canSaveManualDraft();
  $("load-draft").disabled = $("manual-submit").disabled || pending;
  renderManualFields();
  $("manual-draft-warning").hidden = !manualDraftChanged;
  $("manual-followup").hidden = !report?.manual || (!report.errors.length && !manualDraftChanged);
  $("clear-close").disabled = saving || !(source || scope.store || scope.date || $("note").value);
  const noteField = $("note");
  const noteCount = [...noteField.value].length;
  const noteError = noteProblem(noteField.value, noteCount);
  $("note-count").textContent = noteCount + " / " + MAX_NOTE_LENGTH + " characters";
  $("note-problem").hidden = !noteError;
  $("note-problem").textContent = noteError;
  noteField.setAttribute("aria-invalid", String(Boolean(noteError)));
  $("approve").disabled = !canApprove(noteError);
  $("approve").textContent = revisions.length ? "Approve reviewed closeout" : "Approve closeout";
  const approvalUnavailable = saving || pending || readingHistory || storageError || !approval;
  $("export").disabled = approvalUnavailable;
  $("prepare-handoff").disabled = approvalUnavailable;
  $("print-approved").disabled = approvalUnavailable;
  if (!approval || historyChangedElsewhere) clearPrintReport();
  $("handoff").hidden = approvalUnavailable || !$("handoff-message").value;
  if (!approval) $("handoff-message").value = "";
  $("refresh-history").disabled = saving || pending || readingHistory;
  $("review-newer").disabled = $("refresh-history").disabled;
  $("history-alert").hidden = !historyChangedElsewhere;
  let status = "Import a complete report to approve it.";
  if (storageError) {
    status = "Local revision history is unavailable. Reopen the app in the designated browser, or finish the close in your usual reporting process.";
  } else if (saving) {
    status = "Checking local revision history…";
  } else if (pending || readingHistory) {
    status = "Checking the file and local revision history…";
  } else if (historyChangedElsewhere) {
    status = "Review the latest local revision before handing off a file.";
  } else if (actionMessage) {
    status = actionMessage;
  } else if (approval) {
    status = "Approved revision " + approval.revision.number + ". Download the CSV to share it.";
  } else if (mismatch) {
    status = "Approval blocked until the report matches the expected store and date.";
  } else if (manualDraftChanged) {
    status = "Review the updated manual entries before approving.";
  } else if (noteError) {
    status = noteError;
  } else if (needsFirstApprovalCheck() && !$("first-approval").checked) {
    status = "No approval history for this close in this browser. Check the official archive before creating revision 1.";
  } else if (restoresOlderFigures() && !$("restore").checked) {
    status = "These figures match a superseded revision. Confirm above if you intend to restore them.";
  } else if (report?.values) {
    status = "Ready for review. Approve to enable download.";
  } else if (report?.errors.length) {
    status = "Approval blocked. Correct the source CSV and upload it again.";
  }
  $("status").textContent = status;
  let tone = "neutral";
  if (storageError || mismatch || report?.errors.length) tone = "blocked";
  if (approval && !saving && !storageError) tone = "approved";
  $("status").dataset.tone = tone;
  renderRevision();
  renderRevisionHistory();
}

async function refreshHistory({ checkCurrent = false } = {}) {
  const sequence = ++historySequence;
  const { store, date } = expectedScope();
  const previousId = revisions.at(-1)?.id;
  historyChangedElsewhere = false;
  revisions = [];
  storageError = false;
  $("restore").checked = false;
  $("first-approval").checked = false;
  $("restore-confirm").checked = false;
  readingHistory = validStore(store) && validDate(date);
  renderStatus();
  if (!readingHistory) return;
  try {
    const history = await readRevisions(store, date);
    if (sequence !== historySequence) return;
    revisions = history;
    if (checkCurrent) {
      const currentId = history.at(-1)?.id;
      if (previousId !== currentId) clearVerification();
      if (approval && approval.revision.id !== currentId) approval = undefined;
      actionMessage = previousId === currentId
        ? "Local history checked. No change found."
        : "Local history changed. Review the latest revision before handing off a report.";
    }
  } catch {
    if (sequence === historySequence) {
      storageError = true;
      if (checkCurrent) {
        approval = undefined;
        clearVerification();
      }
    }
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
  $("retry-import-row").hidden = report?.manual || !report?.errors.length;
  $("retry-import").textContent = report?.combined ? "Choose the two source files again" : "Return to file upload";
  $("identity").textContent = report
    ? [report.store && "Store " + report.store, report.date && "Business date " + report.date, "Source: " + source].filter(Boolean).join(" · ")
    : pending ? "Reading " + source + "…" : "Load a demo, upload a CSV, or enter totals to begin.";
  if (report?.errors.length) showNotice(report.manual ? "Correct the manual entries and review again" : "Fix these issues in the source CSV and re-upload", report.errors, true);
  if (report?.values) {
    const { values, foodPct, laborVariance } = report;
    const display = key => key.endsWith("_hours") ? hours(values[key].amount) : money.format(values[key].amount);
    const rows = Object.entries(METRICS).map(([key, label]) => {
      const { filename, line } = values[key];
      const provenance = report.manual ? "Manual entry" : (filename ?? key) + " · CSV line " + line;
      return [label, display(key), provenance];
    });
    rows.splice(2, 0, ["Food cost (% of net sales)", foodPct === null ? "Unavailable" : foodPct.toFixed(2) + "%", foodPct === null ? display("food_cost") + " food cost, " + display("net_sales") + " net sales" : display("food_cost") + " ÷ " + display("net_sales") + " × 100"]);
    rows.push(["Labor variance (hours)", varianceHours(laborVariance), display("actual_labor_hours") + " actual − " + display("scheduled_labor_hours") + " scheduled"]);
    for (const [label, value, calculation] of rows) {
      const tr = $("measures").insertRow();
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = label;
      tr.append(heading);
      tr.insertCell().textContent = value;
      tr.insertCell().textContent = calculation;
    }
    const review = [];
    if (foodPct === null) review.push("Net sales are zero. Food cost percentage is unavailable and will be blank in the export.");
    if (laborVariance > 0) review.push("Actual labor is " + hours(laborVariance) + " over schedule. Check whether the variance needs context.");
    if (review.length) showNotice("Review before approving", review);
  }
  renderStatus();
}

function loadSource(name, read, { manual = false, combined = false, parse = importCloseout } = {}) {
  clearVerification();
  const sequence = ++importSequence;
  if (matchesExpectedScope(report)) previousImport = { report, source };
  source = name;
  pending = true;
  manualDraftChanged = false;
  approval = undefined;
  actionMessage = "";
  report = undefined;
  renderReport();
  return Promise.resolve().then(read).then(text => {
    if (sequence === importSequence) {
      report = manual ? validateCloseoutRows(text, true) : parse(text);
      report.manual = manual;
      report.combined = combined;
    }
  }).catch(error => {
    if (sequence === importSequence) report = { errors: [error.message], combined };
  }).finally(() => {
    if (sequence === importSequence) {
      pending = false;
      const scope = expectedScope();
      if (report?.store !== scope.store || report?.date !== scope.date) $("note").value = "";
      if (matchesExpectedScope(report)) previousImport = undefined;
      refreshHistory();
      renderReport();
      $("review-heading").focus();
    }
  });
}

function clearWorkingClose() {
  clearBackupControls();
  clearRecentDates();
  clearVerification();
  importSequence++;
  pending = false;
  report = undefined;
  previousImport = undefined;
  clearManualEntry();
  approval = undefined;
  source = "";
  actionMessage = "";
  for (const id of ["expected-store", "expected-date", "upload", "combine-files", "note"]) $(id).value = "";
  refreshHistory();
  renderReport();
}

function clearBackupControls() {
  $("backup-restore").value = "";
  $("backup-status").textContent = "";
  $("restore-confirm").checked = false;
}

function clearRecentDates() {
  recentSequence++;
  $("register-status").textContent = "";
  $("recent-label").hidden = true;
  $("recent-date").replaceChildren();
  $("recent-status").textContent = "";
}

$("find-recent").addEventListener("click", async () => {
  const { store } = expectedScope();
  if (saving || !validStore(store)) return;
  clearRecentDates();
  const sequence = recentSequence;
  $("recent-status").textContent = "Checking local history…";
  try {
    const dates = (await recentApprovals(store)).map(entry => entry.date);
    if (sequence !== recentSequence) return;
    $("recent-status").textContent = dates.length ? "" : "No approved dates for this store in this browser.";
    if (!dates.length) return;
    const picker = $("recent-date");
    picker.append(new Option("Choose a date", ""));
    for (const date of dates) picker.append(new Option(date, date));
    const currentDate = expectedScope().date;
    if (dates.includes(currentDate)) picker.value = currentDate;
    $("recent-label").hidden = false;
    if (!picker.disabled) picker.focus();
  } catch {
    if (sequence === recentSequence) $("recent-status").textContent = "Could not read recent dates. You can still enter a date above.";
  }
});
$("recent-date").addEventListener("change", event => {
  if (saving || !validDate(event.target.value)) return;
  $("expected-date").value = event.target.value;
  $("expected-date").dispatchEvent(new Event("input", { bubbles: true }));
});

function clearManualEntry() {
  manualDraftChanged = false;
  for (const metric of Object.keys(METRICS)) $("manual-" + metric).value = "";
  $("draft-status").textContent = "";
}

function manualValues() {
  return Object.keys(METRICS).map(metric => [metric, $("manual-" + metric).value.trim()]);
}

function canSaveManualDraft() {
  const values = manualValues();
  return values.some(([, value]) => value !== "")
    && values.every(([, value]) => value === "" || Number.isFinite(parseAmount(value)));
}

function clearVerification() {
  verificationSequence++;
  $("verify-status").textContent = "";
}

async function checkExport(file, { store, date }) {
  if (!validStore(store) || !validDate(date)) return "Enter the expected store and business date before checking a download.";
  if (file.size > MAX_FILE_BYTES) return "Select one approved closeout CSV under 1 MB.";
  let text;
  try {
    text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
  } catch {
    return "This file could not be read as an approved closeout CSV. Choose the original download.";
  }
  let fields;
  try {
    fields = readApprovalFields(text);
  } catch (error) {
    return error.message;
  }
  const fileStore = fields[0];
  const fileDate = fields[1];
  if (fileStore !== store && fileDate !== date) return "This file is for a different store and business date.";
  if (fileStore !== store) return "This file is for a different store.";
  if (fileDate !== date) return "This file is for a different business date.";

  const note = fields[8];
  const noteCandidates = [note];
  if (note.startsWith("'")) noteCandidates.push(note.slice(1));
  const fingerprints = await Promise.all(noteCandidates.filter(candidate => spreadsheetText(candidate) === note).map(noteFingerprint));
  const history = await readRevisions(store, date);
  const id = fields[12];
  const revision = history.find(entry => entry.id === id);
  if (!revision) return "This report ID is not in this browser’s approval history. Confirm the file with admin.";
  const differences = approvalFieldDifferences(fields, { store, date }, revision, fingerprints.includes(revision.fingerprint));
  if (differences.length) {
    return "The report ID is known, but the file differs in these fields: " + differences.join(", ") + ". Use the original approved download.";
  }
  if (revision !== history.at(-1)) {
    return "This file matches superseded revision " + revision.number + ". Use revision " + history.at(-1).number + " instead.";
  }
  return "Verified: this file matches current local revision " + revision.number + " (" + revision.id + ").";
}

$("verify-file").addEventListener("change", async event => {
  const file = event.target.files[0];
  if (!file) return;
  event.target.value = "";
  const sequence = ++verificationSequence;
  $("verify-status").textContent = "Checking the selected file…";
  let message;
  try {
    message = await checkExport(file, expectedScope());
  } catch {
    message = "Could not verify this file against local history. Confirm it with admin.";
  }
  if (sequence === verificationSequence) $("verify-status").textContent = message;
});

function exportApproval(snapshot) {
  const { report, note, revision } = snapshot;
  const { store, date } = report;
  const filename = "closeout-" + store + "-" + date + "-r" + revision.number + "-" + revision.id.slice(0, 8) + ".csv";
  downloadFile(filename, serializeApproval({ store, date }, revision, note), "text/csv;charset=utf-8");
}

function downloadCsv(filename, header, rows) {
  const text = [header, ...rows].map(row => row.join(",")).join("\r\n") + "\r\n";
  downloadFile(filename, text, "text/csv;charset=utf-8");
}

$("download-register").addEventListener("click", async () => {
  if ($("download-register").disabled) return;
  const { store } = expectedScope();
  saving = true;
  $("register-status").textContent = "Checking local approvals…";
  renderStatus();
  try {
    const entries = await recentApprovals(store, { includeLatest: true });
    if (expectedScope().store !== store) return;
    if (!entries.length) {
      $("register-status").textContent = "No local approvals found for the selected store.";
      return;
    }
    const header = ["store_id", "business_date", "revision", "report_id", "replaces_report_id", "approved_at_utc"];
    const rows = entries.map(({ date, latest }) => [
      csvText(store), csvText(date), String(latest.number), csvText(latest.id), csvText(latest.replaces), csvText(latest.approvedAt),
    ]);
    downloadCsv("closeout-approval-register-" + store + ".csv", header, rows);
    $("register-status").textContent = "Prepared a register for " + entries.length + " approved business dates.";
  } catch {
    $("register-status").textContent = "Could not read the local approvals for this store. Check the admin archive.";
  } finally {
    saving = false;
    renderStatus();
  }
});

function downloadFile(filename, text, type) {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const link = document.createElement("a");
  link.href = url;
  link.download = filename;
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

$("backup-download").addEventListener("click", async () => {
  if ($("backup-download").disabled) return;
  const { store, date } = expectedScope();
  saving = true;
  renderStatus();
  try {
    const history = await readRevisions(store, date);
    if (!history.length) {
      $("backup-status").textContent = "No history found for this close.";
      return;
    }
    const backup = { format: "restaurant-closeout-history-v1", store, date, revisions: history };
    downloadFile("closeout-history-" + store + "-" + date + ".json", JSON.stringify(backup, null, 2), "application/json");
    $("backup-status").textContent = "History backup prepared. Keep it with the approved CSVs.";
  } catch {
    $("backup-status").textContent = "Could not back up this close’s local history.";
  } finally {
    saving = false;
    renderStatus();
  }
});

$("restore-confirm").addEventListener("change", renderStatus);
$("backup-restore").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || $("backup-restore").disabled) return;
  const { store, date } = expectedScope();
  saving = true;
  renderStatus();
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("Select a history backup under 1 MB.");
    const history = parseRevisionBackup(await file.text(), store, date);
    const result = await restoreRevisionBackup(store, date, history);
    if (result.created) historyChannel?.postMessage(null);
    approval = undefined;
    actionMessage = "";
    clearVerification();
    await refreshHistory();
    $("backup-status").textContent = result.created
      ? "History restored. Review the current revision before preparing a replacement."
      : "This close already has local history. Its approvals were kept.";
  } catch (error) {
    $("backup-status").textContent = error instanceof SyntaxError
      ? "Choose a valid closeout history backup made by this app."
      : error.message;
  } finally {
    saving = false;
    renderStatus();
  }
});

$("download-template").addEventListener("click", () => {
  const { store, date } = expectedScope();
  if (!validStore(store) || !validDate(date)) return;
  const rows = Object.keys(METRICS).map(metric => [csvText(store), csvText(date), metric, ""]);
  downloadCsv("closeout-template-" + store + "-" + date + ".csv", HEADER, rows);
});

$("demo").addEventListener("click", () => {
  clearBackupControls();
  clearRecentDates();
  clearManualEntry();
  report = undefined;
  previousImport = undefined;
  $("note").value = "";
  $("expected-store").value = "DEMO-101";
  $("expected-date").value = "2026-12-08";
  $("upload").value = "";
  loadSource("Fictional demo", () => DEMO);
});
$("manual-form").addEventListener("submit", event => {
  event.preventDefault();
  const { store, date } = expectedScope();
  if (saving || !validStore(store) || !validDate(date)) return;
  const rows = Object.keys(METRICS).map(metric => ({ cells: [store, date, metric, $("manual-" + metric).value] }));
  loadSource("Manual entry", () => rows, { manual: true });
});
$("download-draft").addEventListener("click", () => {
  if ($("download-draft").disabled) return;
  const { store, date } = expectedScope();
  const rows = manualValues().map(([metric, value]) => [csvText(store), csvText(date), metric, value]);
  downloadCsv("closeout-draft-" + store + "-" + date + ".csv", HEADER, rows);
  $("draft-status").textContent = "Unapproved draft prepared. Keep it for review with the remaining figures.";
});
$("load-draft").addEventListener("change", async event => {
  const file = event.target.files[0];
  event.target.value = "";
  if (!file || $("load-draft").disabled) return;
  const { store, date } = expectedScope();
  approval = undefined;
  actionMessage = "";
  saving = true;
  renderStatus();
  try {
    if (file.size > MAX_FILE_BYTES) throw new Error("Select a draft under 1 MB.");
    const values = readDraftValues(new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer()), store, date);
    const current = expectedScope();
    if (current.store !== store || current.date !== date) return;
    report = undefined;
    previousImport = undefined;
    source = "";
    $("note").value = "";
    clearVerification();
    clearManualEntry();
    for (const [metric, value] of values) $("manual-" + metric).value = value;
    $("draft-status").textContent = "Draft loaded. Fill any blanks and review the entered totals.";
    renderReport();
  } catch (error) {
    $("draft-status").textContent = error.message;
  } finally {
    saving = false;
    renderStatus();
  }
});
$("manual-form").addEventListener("input", () => {
  $("draft-status").textContent = "";
  if (report?.manual) {
    manualDraftChanged = true;
    approval = undefined;
    actionMessage = "";
  }
  renderStatus();
});
$("manual-return").addEventListener("click", event => {
  event.preventDefault();
  $("manual-entry").open = true;
  const firstInvalid = $("manual-form").querySelector('[aria-invalid="true"]');
  (firstInvalid ?? $("manual-net_sales")).focus();
});
$("repair-source").addEventListener("click", () => {
  if (!canRepairSource()) return;
  const partial = report.partialValues;
  clearManualEntry();
  for (const [metric, { amount }] of Object.entries(partial)) $("manual-" + metric).value = amount.toFixed(2);
  $("manual-entry").open = true;
  $("draft-status").textContent = "Valid figures copied from " + source + ". Check them against the source, fill the blanks and review.";
  const missing = Object.keys(METRICS).find(metric => !Object.hasOwn(partial, metric));
  $("manual-" + missing).focus();
  renderStatus();
});
async function readSourceFile(file) {
  if (!validSourceName(file.name)) throw new Error("Rename the CSV to 255 characters or fewer and remove control characters.");
  if (file.size > MAX_FILE_BYTES) throw new Error("File exceeds 1 MB. Upload a CSV for one store and one business date.");
  const bytes = await file.arrayBuffer().catch(() => {
    throw new Error("Could not read the selected file. Try saving a local copy and uploading it again.");
  });
  try {
    return new TextDecoder("utf-8", { fatal: true }).decode(bytes);
  } catch {
    throw new Error("The file is not valid UTF-8. Save a fresh UTF-8 CSV and upload it again.");
  }
}

function importFile(file) {
  $("upload").value = "";
  loadSource(validSourceName(file.name) ? file.name : "Selected CSV", () => readSourceFile(file));
}

$("upload").addEventListener("change", () => {
  const file = $("upload").files[0];
  if (file) importFile(file);
});
$("combine-files").addEventListener("change", event => {
  const files = Array.from(event.target.files);
  event.target.value = "";
  if (!files.length || saving) return;
  const names = files.map(file => validSourceName(file.name) ? file.name : "Selected CSV");
  const shortNames = names.map(name => name.length <= 115 ? name : name.slice(0, 114) + "…");
  const title = files.length === 2 ? "Combined CSV: " + shortNames.join(" + ") : "Combined CSV";
  loadSource(title, async () => {
    if (files.length !== 2) throw new Error("Select exactly two source CSVs.");
    if (files.reduce((size, file) => size + file.size, 0) > MAX_FILE_BYTES) throw new Error("The two files together exceed 1 MB.");
    return Promise.all(files.map(async (file, index) => {
      try {
        return { name: names[index], text: await readSourceFile(file) };
      } catch (error) {
        throw new Error(names[index] + ": " + error.message);
      }
    }));
  }, { combined: true, parse: importCombinedCloseout });
});

const importDrop = $("import-drop");
document.addEventListener("dragover", event => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  const allowed = !saving && importDrop.contains(event.target);
  event.dataTransfer.dropEffect = allowed ? "copy" : "none";
  importDrop.toggleAttribute("data-dragging", allowed);
});
importDrop.addEventListener("dragleave", event => {
  if (!importDrop.contains(event.relatedTarget)) importDrop.removeAttribute("data-dragging");
});
document.addEventListener("drop", event => {
  if (!event.dataTransfer?.types.includes("Files")) return;
  event.preventDefault();
  importDrop.removeAttribute("data-dragging");
  if (saving || !importDrop.contains(event.target)) return;
  const files = event.dataTransfer.files;
  if (files.length === 1) {
    importFile(files[0]);
  } else {
    loadSource("Dropped files", () => { throw new Error("Drop one CSV file at a time."); });
  }
});
$("note").addEventListener("input", () => {
  const wasApproved = Boolean(approval);
  approval = undefined;
  actionMessage = wasApproved ? "Note changed. Approve again to download." : "";
  renderStatus();
});
for (const id of ["expected-store", "expected-date"]) {
  $(id).addEventListener("input", () => {
    clearBackupControls();
    if (id === "expected-store") clearRecentDates();
    clearVerification();
    clearManualEntry();
    approval = undefined;
    previousImport = undefined;
    actionMessage = "";
    $("note").value = "";
    if (report?.manual) {
      report = undefined;
      source = "";
      renderReport();
    }
    refreshHistory();
  });
}
$("restore").addEventListener("change", renderStatus);
$("refresh-history").addEventListener("click", () => refreshHistory({ checkCurrent: true }));
$("archive-revision").addEventListener("change", renderArchivedFigures);
$("review-newer").addEventListener("click", () => refreshHistory({ checkCurrent: true }));
$("retry-import").addEventListener("click", event => {
  event.preventDefault();
  $(report?.combined ? "combine-files" : "upload").focus();
});
$("check-scope").addEventListener("click", event => {
  event.preventDefault();
  const { store, date } = expectedScope();
  const field = !validStore(store) ? "expected-store" : !validDate(date) ? "expected-date"
    : report?.store !== store ? "expected-store" : "expected-date";
  $(field).focus();
});
$("scope-upload").addEventListener("click", event => {
  event.preventDefault();
  $(report?.combined ? "combine-files" : "upload").focus();
});
$("recover-import").addEventListener("click", () => {
  if (!canRecoverImport()) return;
  ({ report, source } = previousImport);
  if (report.manual) {
    manualDraftChanged = false;
    for (const metric of Object.keys(METRICS)) $("manual-" + metric).value = report.values[metric].amount.toFixed(2);
  }
  previousImport = undefined;
  approval = undefined;
  actionMessage = "Previous file restored. Check that its figures are still correct and approve again before downloading.";
  refreshHistory();
  renderReport();
  $("review-heading").focus();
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
    const sourceTrace = Object.keys(METRICS).map(metric => {
      const { filename, line } = reviewedReport.values[metric];
      return { filename: filename ?? source, line: line ?? null };
    });
    const result = await saveRevision({ store, date, amounts, foodCostPercent: formattedFoodCostPercent(reviewedReport),
      source, sourceTrace, fingerprint, reviewedId });
    if (report !== reviewedReport) return;
    revisions = result.revisions;
    historyChangedElsewhere = false;
    if (result.revision) {
      if (result.created) {
        clearVerification();
        historyChannel?.postMessage(null);
      }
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
async function withCurrentApproval(useApproval, nextAction) {
  if (saving || pending || readingHistory || storageError || !approval || scopeProblem() || approval.note !== $("note").value) return;
  saving = true;
  const snapshot = approval;
  actionMessage = "";
  renderStatus();
  try {
    const { store, date } = snapshot.report;
    const { history, current } = await withRevisionHistory(store, date, "readonly", history => {
      const current = approval === snapshot && snapshot.revision.id === history.at(-1)?.id;
      if (current) useApproval(snapshot);
      return { history, current };
    });
    if (approval !== snapshot) return;
    revisions = history;
    historyChangedElsewhere = false;
    if (!current) {
      approval = undefined;
      clearVerification();
      $("restore").checked = false;
      $("first-approval").checked = false;
      actionMessage = revisions.length
        ? "This approval is no longer current on this device. Review the latest revision before " + nextAction + "."
        : "This browser no longer has the approval history for this close. Use the usual correction process and tell the GM.";
    }
    return current;
  } catch {
    approval = undefined;
    storageError = true;
  } finally {
    saving = false;
    renderStatus();
  }
}

$("export").addEventListener("click", () => withCurrentApproval(exportApproval, "downloading"));
$("print-approved").addEventListener("click", async () => {
  if (await withCurrentApproval(preparePrintReport, "printing")) window.print();
});
window.addEventListener("afterprint", clearPrintReport);

function preparePrintReport({ report, revision, note }) {
  $("print-scope").textContent = "Store " + report.store + " · Business date " + report.date;
  renderFigureList($("print-figures"), revisionFigures(revision));
  const metadata = [
    ["Source", revision.source],
    ["Approved at (UTC)", revision.approvedAt],
    ["Revision", revision.number],
    ["Report ID", revision.id],
  ];
  if (revision.replaces) metadata.push(["Replaces report ID", revision.replaces]);
  renderFigureList($("print-metadata"), metadata);
  $("print-note").textContent = note;
  $("print-note-section").hidden = !note;
  $("printed-close").hidden = false;
}

function clearPrintReport() {
  $("printed-close").hidden = true;
  $("print-scope").textContent = "";
  $("print-figures").replaceChildren();
  $("print-metadata").replaceChildren();
  $("print-note").textContent = "";
}

$("prepare-handoff").addEventListener("click", async () => {
  await withCurrentApproval(({ report, revision }) => {
    const message = [
      "Closeout for " + report.store + " · business date " + report.date,
      "Revision: " + revision.number,
      "Report ID: " + revision.id,
      revision.replaces && "Replaces report ID: " + revision.replaces,
      "Please confirm receipt and which report ID you will use.",
    ];
    $("handoff-message").value = message.filter(Boolean).join("\n");
  }, "preparing the handoff");
  if (!$("handoff").hidden) {
    $("handoff-message").focus();
    $("handoff-message").select();
  }
});
