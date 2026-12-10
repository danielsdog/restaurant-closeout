"use strict";

const APPROVED_HEADER = ["store_id", "business_date", "net_sales_usd", "food_cost_usd", "food_cost_percent",
  "actual_labor_hours", "scheduled_labor_hours", "labor_variance_hours", "manager_note", "source_file", "approved_at_utc",
  "revision", "report_id", "replaces_report_id"];
const APPROVED_LABELS = ["Store", "Business date", METRICS.net_sales, METRICS.food_cost, "Food cost percentage",
  METRICS.actual_labor_hours, METRICS.scheduled_labor_hours, "Labor variance (hours)", "Manager note", "Source",
  "Approval time", "Revision number", "Report ID", "Replaced report ID"];
const APPROVED_TEXT_COLUMNS = new Set([0, 1, 8, 9, 10, 12, 13]);

function revisionFoodCostPercent(revision) {
  if (revision.foodCostPercent !== undefined) return revision.foodCostPercent;
  // Legacy approvals did not save the displayed percentage. Preserve their original calculation.
  const [sales, food] = JSON.parse(revision.amounts);
  return sales === 0 ? "" : (food / sales * 100).toFixed(2);
}

function approvalFields({ store, date }, revision, note) {
  const [sales, food, actual, scheduled] = JSON.parse(revision.amounts);
  return [
    store, date, sales.toFixed(2), food.toFixed(2), revisionFoodCostPercent(revision),
    actual.toFixed(2), scheduled.toFixed(2), calculateLaborVariance(actual, scheduled).toFixed(2),
    spreadsheetText(note), spreadsheetText(revision.source), revision.approvedAt,
    String(revision.number), revision.id, revision.replaces,
  ];
}

function serializeApproval(scope, revision, note) {
  const fields = approvalFields(scope, revision, note);
  const row = fields.map((value, index) => APPROVED_TEXT_COLUMNS.has(index) ? quoteCsvCell(value) : value);
  return [APPROVED_HEADER.join(","), row.join(",")].join("\r\n") + "\r\n";
}

function readApprovalFields(text) {
  // Older approved files could contain note controls. Verification still requires the approved note digest.
  const records = parseCsv(text, { columns: APPROVED_HEADER.length, fieldLength: MAX_NOTE_LENGTH * 2 + 1,
    allowUnsupportedControls: true });
  const [header, row] = records;
  if (records.length !== 2 || header.cells.length !== APPROVED_HEADER.length
    || !APPROVED_HEADER.every((field, index) => field === header.cells[index]) || row.cells.length !== APPROVED_HEADER.length) {
    throw new Error("This file does not have the approved closeout format. Choose the original approved download.");
  }
  return row.cells;
}

function approvalFieldDifferences(fields, scope, revision, matchesNote) {
  const expected = approvalFields(scope, revision, "");
  return APPROVED_LABELS.filter((_, index) => index === 8 ? !matchesNote : expected[index] !== fields[index]);
}
