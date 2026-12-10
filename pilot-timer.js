"use strict";

(() => {
  const header = ["store_id", "business_date", "workflow", "prep_seconds", "correction_seconds"];
  const workflow = $("timer-workflow");
  const startPrep = $("timer-start-prep");
  const startCorrection = $("timer-start-correction");
  const pause = $("timer-pause");
  const download = $("timer-download");
  let session;
  let active;
  let startedAt;
  let tick;
  let downloaded = false;

  function matches({ store, date }) {
    return !session || (session.store === store && session.date === date);
  }

  function elapsed(phase) {
    if (session?.durations[phase] == null) return null;
    return Math.floor((session.durations[phase] + (phase === active ? performance.now() - startedAt : 0)) / 1000);
  }

  function showElapsed() {
    for (const phase of ["prep", "correction"]) {
      const seconds = elapsed(phase);
      $("timer-" + phase).textContent = seconds === null
        ? "Untimed" : Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
    }
  }

  function renderTimer() {
    const scope = expectedScope();
    const canStart = validStore(scope.store) && validDate(scope.date) && matches(scope);
    startPrep.disabled = !canStart || active === "prep";
    startCorrection.disabled = !canStart || active === "correction";
    pause.disabled = !active;
    download.disabled = !session || Boolean(active);
    $("timer-next").disabled = !downloaded || Boolean(active);
    workflow.disabled = Boolean(session);
    const label = session ? session.store + " / " + session.date : "";
    $("timer-status").textContent = !matches(scope)
      ? "Timing paused for " + label + ". Download it before clearing the close or return to that store and date."
      : active ? "Timing " + (active === "prep" ? "preparation" : "corrections") + " for " + label + "."
        : session ? "Timing paused for " + label + "."
          : canStart ? "Choose which work to time." : "Set the expected store and date to begin timing.";
    showElapsed();
  }

  function stopTiming() {
    if (!active) return;
    session.durations[active] += performance.now() - startedAt;
    active = undefined;
    clearInterval(tick);
  }

  function startTiming(phase) {
    const scope = expectedScope();
    if (!validStore(scope.store) || !validDate(scope.date) || !matches(scope)) return;
    if (!session) session = { ...scope, workflow: workflow.value, durations: {} };
    stopTiming();
    downloaded = false;
    active = phase;
    session.durations[phase] ??= 0;
    startedAt = performance.now();
    tick = setInterval(showElapsed, 250);
    renderTimer();
  }

  function syncScope() {
    if (!matches(expectedScope())) stopTiming();
    renderTimer();
  }

  function clearTimer() {
    stopTiming();
    session = undefined;
    downloaded = false;
    renderTimer();
  }

  startPrep.addEventListener("click", () => startTiming("prep"));
  startCorrection.addEventListener("click", () => startTiming("correction"));
  pause.addEventListener("click", () => {
    stopTiming();
    renderTimer();
  });
  download.addEventListener("click", () => {
    if (!session || active) return;
    const { store, date } = session;
    const row = [csvText(store), csvText(date), csvText(session.workflow), elapsed("prep") ?? "", elapsed("correction") ?? ""];
    downloadCsv("closeout-timing-" + session.workflow + "-" + store + "-" + date + ".csv", header, [row]);
    downloaded = true;
    renderTimer();
  });
  $("timer-next").addEventListener("click", () => {
    if (downloaded && !active) clearTimer();
  });
  $("expected-store").addEventListener("input", syncScope);
  $("expected-date").addEventListener("input", syncScope);
  $("demo").addEventListener("click", syncScope);
  $("clear-close").addEventListener("click", clearTimer);
  window.addEventListener("pageshow", event => { if (event.persisted) clearTimer(); });
  renderTimer();

  const comparisons = { baseline: {}, prototype: {} };

  function timingRecord(text, expectedWorkflow) {
    const [labels, ...records] = parseCsv(text, { columns: header.length });
    if (!labels || labels.cells.length !== header.length || !header.every((label, index) => label === labels.cells[index])
      || records.length !== 1 || records[0].cells.length !== header.length) throw new Error("Choose a timing CSV saved by the pilot timer.");
    const [store, date, measuredWorkflow, prep, correction] = records[0].cells;
    if (measuredWorkflow !== expectedWorkflow) {
      const label = expectedWorkflow === "baseline" ? "Existing process" : "Closeout app";
      throw new Error("Choose a timing CSV for the " + label + " workflow.");
    }
    if (!validStore(store) || !validDate(date)) throw new Error("The timing CSV has an invalid store or business date.");
    const durations = [prep, correction].map(value => {
      if (!value) return null;
      const seconds = Number(value);
      if (!/^\d+$/.test(value) || !Number.isSafeInteger(seconds)) throw new Error("Timing values must be whole seconds or blank.");
      return seconds;
    });
    const total = durations.includes(null) ? null : durations[0] + durations[1];
    if (total !== null && !Number.isSafeInteger(total)) throw new Error("The timing values are too large.");
    return { store, date, durations: [...durations, total] };
  }

  function renderComparison() {
    const rows = $("timing-comparison-rows");
    const panel = $("timing-comparison");
    const status = $("timing-comparison-status");
    const first = comparisons.baseline;
    const second = comparisons.prototype;
    rows.replaceChildren();
    panel.hidden = true;
    const error = first.error || second.error;
    if (error) {
      status.textContent = error;
      return;
    }
    const baseline = first.record;
    const prototype = second.record;
    if (!baseline || !prototype) {
      status.textContent = baseline || prototype ? "Choose the other workflow’s timing CSV." : "";
      return;
    }
    if (baseline.store !== prototype.store || baseline.date !== prototype.date) {
      status.textContent = "Both timing files must be for the same store and business date.";
      return;
    }
    status.textContent = "Shadow close " + baseline.store + " / " + baseline.date + ". Values reflect this observed pair.";
    const labels = ["Preparation", "Corrections", "Total active time"];
    for (const [index, label] of labels.entries()) {
      const existing = baseline.durations[index];
      const app = prototype.durations[index];
      const difference = existing === null || app === null ? "Unavailable" : (app > existing ? "+" : "") + (app - existing);
      const row = rows.insertRow();
      const heading = document.createElement("th");
      heading.scope = "row";
      heading.textContent = label;
      row.append(heading);
      row.insertCell().textContent = existing ?? "Untimed";
      row.insertCell().textContent = app ?? "Untimed";
      row.insertCell().textContent = difference;
    }
    panel.hidden = false;
  }

  for (const kind of Object.keys(comparisons)) {
    $("compare-" + kind).addEventListener("change", async event => {
      const file = event.target.files[0];
      if (!file) return;
      event.target.value = "";
      const current = {};
      comparisons[kind] = current;
      renderComparison();
      try {
        if (file.size > MAX_FILE_BYTES) throw new Error("Choose a timing CSV under 1 MB.");
        const text = new TextDecoder("utf-8", { fatal: true }).decode(await file.arrayBuffer());
        current.record = timingRecord(text, kind);
      } catch (error) {
        current.error = error.message;
      }
      if (comparisons[kind] === current) renderComparison();
    });
  }
  function clearComparison() {
    comparisons.baseline = {};
    comparisons.prototype = {};
    renderComparison();
  }
  $("clear-close").addEventListener("click", clearComparison);
  window.addEventListener("pageshow", event => { if (event.persisted) clearComparison(); });
})();
