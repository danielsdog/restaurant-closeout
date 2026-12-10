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

export async function runFictionalReconciliation({ scope, fixture, upload, approve, download, click, inspect, note }) {
  assert(source.fictional && accepted.fictional);
  for (const [index, close] of source.closes.entries()) {
    const report = accepted.reports[index];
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

    await approve();
    const original = verifyExport(await download("export"), report.originalFields);
    const corrected = await fixture(label + "-replacement", csvAsOf(close, report.acceptedAt));
    const replacement = await upload(corrected);
    assert.match(replacement.revision, /revision 1/);
    assert.match(replacement.revision, /\$2,040\.00 → \$1,938\.00/);
    assert(!replacement.export);
    await note("Fictional inventory and labor corrections");
    await approve();
    const latest = verifyExport(await download("export"), report.fields);
    assert.equal(latest.number, original.number + 1);
    assert.equal(latest.replaces, original.id);
  }
  console.log("Three fictional closes: deadline match, late-only match with blocked original, and linked correction match the fixture reports.");
}
