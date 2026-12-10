"use strict";

const METRICS = {
  net_sales: "Net sales (USD)",
  food_cost: "Food cost (USD)",
  actual_labor_hours: "Actual labor (hours)",
  scheduled_labor_hours: "Scheduled labor (hours)",
};
const HEADER = ["store_id", "business_date", "metric", "value"];
const MAX_FILE_BYTES = 1024 * 1024;
const MAX_CSV_RECORDS = 32;
const MAX_CSV_FIELD_LENGTH = 256;
const MAX_SOURCE_NAME_LENGTH = 255;
const MAX_NOTE_LENGTH = 500;

function hasUnsupportedCsvControls(text) {
  return /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F-\u009F]/.test(text);
}

// Decode CSV records and retain their physical starting line for feedback.
function parseCsv(text, { columns = HEADER.length, fieldLength = MAX_CSV_FIELD_LENGTH, allowUnsupportedControls = false } = {}) {
  const records = [];
  const input = text.replace(/^\uFEFF/, "").replace(/\r\n?/g, "\n");
  if (!allowUnsupportedControls && hasUnsupportedCsvControls(input)) {
    throw new Error("The CSV contains unsupported control characters. Save a fresh UTF-8 CSV from the source.");
  }
  let line = 1;
  let start = 1;
  let cells = [];
  let value = "";
  let state = "start";
  function finishCell() {
    cells.push(value);
    if (cells.length > columns) throw new Error("Line " + start + ": expected " + columns + " columns. Check for an extra comma.");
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
    if (value.length > fieldLength) {
      throw new Error("Line " + start + ": a CSV field exceeds " + fieldLength + " characters. Check this record in the source file.");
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

function validSourceName(value) {
  return typeof value === "string" && value.length > 0 && value.length <= MAX_SOURCE_NAME_LENGTH
    && !/[\p{Cc}\p{Bidi_Control}]/u.test(value);
}

function calculateFoodPercent(food, sales) {
  if (sales === 0) return null;
  const salesCents = BigInt(Math.round(sales * 100));
  const foodCents = BigInt(Math.round(food * 100));
  // Round to hundredths of a percentage point, using integer cents throughout.
  const hundredths = (foodCents * 10000n + salesCents / 2n) / salesCents;
  return Number(hundredths) / 100;
}

function calculateLaborVariance(actual, scheduled) {
  return (Math.round(actual * 100) - Math.round(scheduled * 100)) / 100;
}

function parseAmount(raw) {
  const amount = raw.length <= MAX_CSV_FIELD_LENGTH && /^\d+(?:\.\d{1,2})?$/.test(raw) ? Number(raw) : NaN;
  return amount <= 999999999.99 ? amount : NaN;
}

function readDraftValues(text, store, date) {
  const [header, ...rows] = parseCsv(text);
  if (!header || header.cells.length !== HEADER.length || !HEADER.every((field, index) => field === header.cells[index])
    || rows.length !== Object.keys(METRICS).length) throw new Error("Choose an unapproved draft made by this app.");
  const values = new Map();
  for (const { cells } of rows) {
    const [rowStore, rowDate, metric, raw] = cells;
    if (rowStore !== store || rowDate !== date) throw new Error("This draft is for a different store or business date.");
    if (cells.length !== HEADER.length || !Object.hasOwn(METRICS, metric) || values.has(metric)
      || (raw !== "" && !Number.isFinite(parseAmount(raw)))) {
      throw new Error("The draft contains invalid or duplicate figures.");
    }
    values.set(metric, raw);
  }
  return values;
}

// Vendor-specific adapters can map rows into this prototype's canonical schema.
function readSourceRows(text) {
  const records = parseCsv(text);
  const header = records.shift();
  if (!header || header.cells.length !== HEADER.length || HEADER.some((field, index) => header.cells[index].trim() !== field)) {
    throw new Error("Use the header " + HEADER.join(",") + ". Start with the clean sample.");
  }
  return records;
}

function importCloseout(text) {
  return validateCloseoutRows(readSourceRows(text));
}

function importCombinedCloseout(files) {
  const rows = files.flatMap(({ name, text }) => {
    let records;
    try {
      records = readSourceRows(text);
    } catch (error) {
      throw new Error(name + ": " + error.message);
    }
    if (!records.length) throw new Error(name + ": the file has no data rows.");
    return records.map(record => ({ ...record, filename: name }));
  });
  if (rows.length >= MAX_CSV_RECORDS) throw new Error("Too many combined records. Include only the four metrics for one close.");
  return validateCloseoutRows(rows);
}

function validateCloseoutRows(records, manual = false) {
  const errors = [];
  const fieldErrors = {};
  const stores = new Map();
  const dates = new Map();
  const seen = new Map();
  const provided = new Set();
  const values = {};
  let hasInvalidStructure = false;
  for (const { line, cells, filename } of records) {
    const location = filename ? filename + " · line " + line : "Line " + line;
    const prefix = location + ": ";
    if (cells.length !== HEADER.length) {
      hasInvalidStructure = true;
      errors.push(prefix + "expected 4 columns, found " + cells.length + ".");
      continue;
    }
    const [store, date, metric, raw] = cells.map(cell => cell.trim());
    const storeValid = validStore(store);
    const dateValid = validDate(date);
    if (storeValid) {
      if (!stores.has(store)) stores.set(store, location);
    } else {
      hasInvalidStructure = true;
      errors.push(prefix + "store_id must start with a letter or digit and contain only letters, digits, hyphens or underscores (up to 64 characters).");
    }
    if (dateValid) {
      if (!dates.has(date)) dates.set(date, location);
    } else {
      hasInvalidStructure = true;
      errors.push(prefix + "business_date must be a real date in YYYY-MM-DD format.");
    }
    if (!Object.hasOwn(METRICS, metric)) {
      hasInvalidStructure = true;
      errors.push(prefix + "unknown or missing metric. Use one of " + Object.keys(METRICS).join(", ") + ".");
      continue;
    }
    provided.add(metric);
    const key = JSON.stringify([store, date, metric]);
    const duplicate = seen.get(key);
    if (duplicate) {
      hasInvalidStructure = true;
      errors.push(prefix + "duplicate " + metric + " for " + store + " on " + date + ". Keep one row (first appears at " + duplicate + ").");
    } else {
      seen.set(key, location);
    }
    const amount = parseAmount(raw);
    if (!Number.isFinite(amount)) {
      errors.push((manual ? "" : prefix) + (raw ? "invalid " : "missing ") + (manual ? METRICS[metric] : metric)
        + " value. Enter a number from 0 to 999999999.99 with up to two decimal places.");
      if (manual) fieldErrors[metric] = { value: raw, message: raw
        ? "Enter a number from 0 to 999999999.99 with up to two decimal places."
        : "Enter a value. Use 0 only if the amount is zero." };
    } else if (storeValid && dateValid && !duplicate) {
      values[metric] = filename ? { amount, line, filename } : { amount, line };
    }
  }
  function describe(entries) {
    return [...entries].map(([value, location]) => value + " (" + location + ")").join(", ");
  }
  if (stores.size > 1) errors.push("Mixed store IDs: " + describe(stores) + ". Upload one store per file.");
  if (dates.size > 1) errors.push("Mixed business dates: " + describe(dates) + ". Upload one date per file.");
  for (const metric of Object.keys(METRICS)) {
    if (!provided.has(metric)) errors.push("Missing " + metric + " row. Add one row for this metric.");
  }
  const [store] = stores.keys();
  const [date] = dates.keys();
  if (errors.length) {
    const canRecover = !manual && !hasInvalidStructure && stores.size === 1 && dates.size === 1 && Object.keys(values).length > 0;
    return { errors, fieldErrors, store: stores.size === 1 ? store : "", date: dates.size === 1 ? date : "",
      partialValues: canRecover ? values : undefined };
  }
  const sales = values.net_sales.amount;
  const food = values.food_cost.amount;
  const actual = values.actual_labor_hours.amount;
  const scheduled = values.scheduled_labor_hours.amount;
  return { errors, store, date, values, foodPct: calculateFoodPercent(food, sales),
    laborVariance: calculateLaborVariance(actual, scheduled) };
}

function formattedFoodCostPercent(report) {
  return report.foodPct === null ? "" : report.foodPct.toFixed(2);
}

function spreadsheetText(value) {
  const text = String(value);
  const normalized = text.normalize("NFKC");
  const formulaLike = /^[\s\p{Cc}\p{Cf}]*[=+\-@]/u.test(normalized) || /^[\p{Cc}\p{Cf}]/u.test(text);
  return (formulaLike ? "'" : "") + text;
}

function csvText(value) {
  return quoteCsvCell(spreadsheetText(value));
}

function quoteCsvCell(value) {
  return '"' + value.replace(/"/g, '""') + '"';
}
