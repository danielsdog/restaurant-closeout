import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { runInNewContext } from "node:vm";

const script = await readFile(new URL("../closeout-data.js", import.meta.url), "utf8");
const exportScript = await readFile(new URL("../closeout-export.js", import.meta.url), "utf8");
const data = runInNewContext(script + "\n" + exportScript + "\n({parseCsv, importCloseout, validDate, calculateFoodPercent, calculateLaborVariance, csvText, serializeApproval, readApprovalFields, approvalFieldDifferences})");
const clean = await readFile(new URL("../sample-clean.csv", import.meta.url), "utf8");

test("CSV accepts BOM, CRLF, quoted fields and blank lines while retaining physical rows", () => {
  const [header, ...rows] = clean.replace(/^\uFEFF/, "").trimEnd().split(/\r?\n/);
  const csv = "\uFEFF" + [header, "", ...rows.map(row => row.split(",").map(value => '"' + value + '"').join(","))].join("\r\n");
  const report = data.importCloseout(csv);
  assert.equal(report.errors.length, 0);
  assert.equal(report.values.net_sales.line, 3);
  assert.equal(report.foodPct, 30);
  assert.equal(report.laborVariance, 2.5);
});

test("validation keeps blanks distinct from zero and rejects ambiguous numeric formats", () => {
  const zero = data.importCloseout(clean.replace("6400.00", "0"));
  assert.equal(zero.values.net_sales.amount, 0);
  assert.equal(zero.foodPct, null);
  for (const input of ["", "1e3", "1.001", "-1", "1000000000", "000000000000000oops"]) {
    const result = data.importCloseout(clean.replace("1920.00", input));
    assert.equal(result.values, undefined);
    assert.match(result.errors[0], input ? /invalid food_cost/ : /missing food_cost/);
  }
});

test("valid business dates respect leap days and the Gregorian calendar", () => {
  for (const input of ["2024-02-29", "2000-02-29", "2026-12-08"]) assert(data.validDate(input));
  for (const input of ["2026-02-29", "1900-02-29", "0000-01-01", "2026-1-01"]) assert(!data.validDate(input));
});

test("recovery exposes only valid amounts in an unambiguous partial close", () => {
  const missing = data.importCloseout(clean.replace("1920.00", ""));
  assert.equal(missing.values, undefined);
  assert.equal(missing.partialValues.net_sales.amount, 6400);
  assert.equal(missing.partialValues.food_cost, undefined);
  const invalidStructures = [
    clean.trimEnd() + "\nDEMO-101,2026-12-08,net_sales,10\n",
    clean.replace("DEMO-101", "DIFFERENT-STORE"),
    clean.replace("2026-12-08", "2026-12-09"),
    clean.replace("food_cost", "unrecognized_metric"),
  ];
  for (const csv of invalidStructures) assert.equal(data.importCloseout(csv).partialValues, undefined);
});

test("food cost rounds at the nearest hundredth of a point, including the supported maximum", () => {
  assert.equal(data.calculateFoodPercent(2.01, 200), 1.01);
  assert.equal(data.calculateFoodPercent(2.00, 200), 1);
  assert.equal(data.calculateFoodPercent(999999999.99, 0.01).toFixed(2), "9999999999900.00");
  assert.equal(data.calculateFoodPercent(0, 0), null);
  assert.equal(data.calculateLaborVariance(0.1, 0.3), -0.2);
});

test("spreadsheet escaping preserves ordinary text and prefixes formula-like values", () => {
  assert.equal(data.csvText('Counts checked, "ready"'), '"Counts checked, ""ready"""');
  assert.equal(data.csvText("\u200B ＝1+1"), "\"'\u200B ＝1+1\"");
  assert.equal(data.parseCsv('"First\nsecond"')[0].cells[0], "First\nsecond");
});

test("approved CSV formatting and verification use the same figures and metadata", () => {
  const scope = {store:"00017", date:"2026-12-08"};
  const revision = {
    amounts:"[4200,1260,69,70]",
    approvedAt:"2026-12-09T08:30:00.000Z",
    source:"=source.csv",
    number:2,
    id:"b049ddc1-3dfb-4c98-9ae6-ec207fbb764c",
    replaces:"ce6cc2d2-c965-47da-bbd2-95fb303586f9",
  };
  const file = data.serializeApproval(scope,revision,'Checked "first", then second\nline two');
  assert.match(file,/"00017","2026-12-08",4200.00,1260.00,30.00,69.00,70.00,-1.00/);
  const fields = data.readApprovalFields(file);
  assert.equal(fields[8],'Checked "first", then second\nline two');
  assert.equal(fields[9],"'=source.csv");
  assert.equal(fields[13],revision.replaces);
  assert.equal(data.approvalFieldDifferences(fields,scope,revision,true).length,0);
  fields[5] = "68.99";
  fields[13] = "";
  assert.deepEqual(Array.from(data.approvalFieldDifferences(fields,scope,revision,false)),
    ["Actual labor (hours)","Manager note","Replaced report ID"]);
  assert.throws(()=>data.readApprovalFields(clean),/approved closeout format/);
});
