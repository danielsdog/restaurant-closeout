import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";

const load = async name => JSON.parse(await readFile(new URL("../demo/reconciliation/" + name, import.meta.url), "utf8"));
const source = await load("source-export.json");
const accepted = await load("accepted-reports.json");

// Only the checked-in fictional format is used here. The app still imports its own CSV format.
function csvAsOf(close, time) {
  const snapshot = close.snapshots
    .filter(entry => Date.parse(entry.visibleAt) <= Date.parse(time))
    .sort((left, right) => Date.parse(right.visibleAt) - Date.parse(left.visibleAt))[0];
  assert(snapshot, "Fictional scenario has no visible source snapshot");
  const rows = [
    ["net_sales", snapshot.salesCents, 100],
    ["food_cost", snapshot.foodCostCents, 100],
    ["actual_labor_hours", snapshot.workedQuarterHours, 4],
    ["scheduled_labor_hours", snapshot.scheduledQuarterHours, 4],
  ];
  return [
    "store_id,business_date,metric,value",
    ...rows.map(([metric, value, scale]) => [
      source.store, close.businessDate, metric, value === null ? "" : (value / scale).toFixed(2),
    ].join(",")),
  ].join("\n");
}

function verifyExport(file, expected) {
  const [header, record] = file.text.trimEnd().split("\r\n");
  assert.deepEqual(header.split(",").slice(0, 8), accepted.fieldOrder);
  // These eight fields are restricted identifiers and numbers with no embedded commas.
  assert.deepEqual(record.split(",").slice(0, 8).map(value => value.replace(/^"|"$/g, "")), expected);
  const match = record.match(/,(\d+),"([0-9a-f-]{36})","([0-9a-f-]*)"$/);
  assert(match, "Expected report ID and revision columns in export");
  return { number: Number(match[1]), id: match[2], replaces: match[3] };
}

export async function runFictionalReconciliation({ scope, fixture, upload, approve, download, click, inspect, note, evaluate, until }) {
  assert(source.fictional && accepted.fictional);
  assert.equal(source.closes.length, accepted.reports.length);
  for (const close of source.closes) {
    const matchingReports = accepted.reports.filter(report => report.fields[1] === close.businessDate);
    assert.equal(matchingReports.length,1,"Expected one accepted report for " + close.businessDate);
    const [report] = matchingReports;
    const label = "fictional-close-" + report.case;
    await scope(source.store, close.businessDate);
    const atDeadline = await fixture(label + "-deadline", csvAsOf(close, close.deadline));
    const state = await upload(atDeadline);

    if (report.case === "A") {
      assert.match(state.issues, /over schedule/);
      await approve();
      assert.equal(verifyExport(await download("export"), report.fields).number, 1);
      continue;
    }

    if (report.case === "B") {
      assert.match(state.issues, /Line 3: missing food_cost value/);
      assert(!state.approve && !state.export);
      await click("retry-import");
      assert.match((await inspect()).issues, /missing food_cost/);
      const nextMorning = await fixture(label + "-late", csvAsOf(close, report.acceptedAt));
      await upload(nextMorning);
      await approve();
      assert.equal(verifyExport(await download("export"), report.fields).number, 1);
      continue;
    }

    if (report.case === "D") {
      assert.match(state.issues,/Net sales are zero/);
      assert.match(state.measures,/Unavailable/);
      await scope(source.store, close.deadline.slice(0, 10));
      assert.match((await inspect()).mismatch,/2026-12-05.*2026-12-04/);
      assert(!(await inspect()).approve);
      await scope(source.store, close.businessDate);
      await approve();
      assert.equal(verifyExport(await download("export"), report.fields).number,1);
      continue;
    }

    assert.equal(report.case,"C");
    await note("Fictional inventory and labor corrections");
    await approve();
    const original = verifyExport(await download("export"), report.originalFields);
    const broken = (await readFile(atDeadline,"utf8")).replace(",2040.00", ",");
    const failed = await upload(await fixture(label + "-broken-replacement", broken));
    assert(!failed.approve && !failed.export);
    assert.match(failed.issues,/missing food_cost/);
    assert(await evaluate("document.querySelector('#note').disabled"));
    await click("recover-import");
    const recovered = await inspect();
    assert.match(recovered.identity,/fictional-close-C-deadline/);
    assert.match(recovered.measures,/\$2,040\.00/);
    assert(!recovered.export);
    assert.equal(await evaluate("document.querySelector('#note').value"),"Fictional inventory and labor corrections");
    const corrected = await fixture(label + "-replacement", csvAsOf(close, report.acceptedAt));
    const replacement = await upload(corrected);
    assert.match(replacement.revision, /revision 1/);
    assert.match(replacement.revision, /\$2,040\.00 → \$1,938\.00/);
    assert.match(replacement.revision, /Food cost percentage: 30\.00% → 28\.50%/);
    assert.match(replacement.revision, /Labor variance: \+2\.50 h → \+2\.00 h/);
    assert(!replacement.export);
    assert.equal(await evaluate("document.querySelector('#note').value"),"Fictional inventory and labor corrections");
    await approve();
    const latest = verifyExport(await download("export"), report.fields);
    assert.equal(latest.number, original.number + 1);
    assert.equal(latest.replaces, original.id);
    await click("prepare-handoff");
    await until("!document.querySelector('#handoff').hidden");
    const message = await evaluate("document.querySelector('#handoff-message').value");
    assert(message.includes("DEMO-RECON · business date 2026-12-03"));
    assert(message.includes("Revision: 2"));
    assert(message.includes("Report ID: " + latest.id));
    assert(message.includes("Replaces report ID: " + original.id));
    assert(!message.includes("1938") && !message.includes("Fictional inventory"));
    assert.equal(await evaluate("document.activeElement.id"),"handoff-message");
    const history = await evaluate("document.querySelector('#revision-entries').textContent");
    assert(history.includes("Revision 2 · current locally") && history.includes(latest.id));
    assert(history.includes("Revision 1 · superseded") && history.includes(original.id));
    await scope(source.store, source.closes[0].businessDate);
    assert.equal(await evaluate("document.querySelector('#handoff-message').value"),"");
    assert.equal(await evaluate("document.querySelector('#note').value"),"");
    assert(await evaluate("document.querySelector('#recover-row').hidden"));
  }
  console.log("Four fictional closes: deadline match, late-only data, linked correction, and zero sales at an after-midnight deadline.");
}
