"use strict";

let revisionDatabase;

function openRevisionDatabase() {
  if (!revisionDatabase) {
    revisionDatabase = new Promise((resolve, reject) => {
      const request = indexedDB.open("restaurant-closeout", 1);
      let blocked = false;
      request.onupgradeneeded = () => request.result.createObjectStore("approved-revisions");
      request.onerror = () => reject(request.error);
      request.onblocked = () => {
        blocked = true;
        reject(new Error("Close other tabs using the local revision history."));
      };
      request.onsuccess = () => {
        const database = request.result;
        if (blocked) {
          database.close();
          return;
        }
        database.onversionchange = () => {
          database.close();
          revisionDatabase = undefined;
        };
        resolve(database);
      };
    }).catch(error => {
      revisionDatabase = undefined;
      throw error;
    });
  }
  return revisionDatabase;
}

function validateStoredHistory(revisions) {
  if (!Array.isArray(revisions)) throw new Error("Invalid local revision history.");
  const ids = new Set();
  let previous = "";
  for (const [index, revision] of revisions.entries()) {
    if (!revision || revision.number !== index + 1 || revision.replaces !== previous
      || typeof revision.id !== "string" || !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(revision.id)
      || ids.has(revision.id) || !validSourceName(revision.source)
      || typeof revision.approvedAt !== "string" || !Number.isFinite(Date.parse(revision.approvedAt))
      || typeof revision.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(revision.fingerprint)
      || typeof revision.amounts !== "string" || revision.amounts.length > 64) {
      throw new Error("Invalid local revision history.");
    }
    const amounts = JSON.parse(revision.amounts);
    if (!Array.isArray(amounts) || amounts.length !== 4
      || !amounts.every(amount => Number.isFinite(amount) && amount >= 0
        && amount <= 999999999.99 && amount === Number(amount.toFixed(2)))) {
      throw new Error("Invalid local revision amounts.");
    }
    if (new Date(revision.approvedAt).toISOString() !== revision.approvedAt) {
      throw new Error("Invalid local revision timestamp. Use the original history backup.");
    }
    const [sales, food] = amounts;
    const percentage = formattedFoodCostPercent({ foodPct: calculateFoodPercent(food, sales) });
    if (revision.foodCostPercent !== undefined && revision.foodCostPercent !== percentage) {
      throw new Error("A stored food cost percentage does not agree with its sales and food cost. Use the original history backup.");
    }
    if (revision.sourceTrace !== undefined && (!Array.isArray(revision.sourceTrace)
      || revision.sourceTrace.length !== Object.keys(METRICS).length
      || !Array.from(revision.sourceTrace).every(entry => entry && validSourceName(entry.filename)
        && (entry.line === null || (Number.isSafeInteger(entry.line) && entry.line >= 2 && entry.line <= MAX_FILE_BYTES))))) {
      throw new Error("Invalid local revision source details. Use the original history backup.");
    }
    ids.add(revision.id);
    previous = revision.id;
  }
}

async function withRevisionHistory(store, date, mode, visit) {
  const database = await openRevisionDatabase();
  const key = JSON.stringify([store, date]);
  return new Promise((resolve, reject) => {
    const transaction = database.transaction("approved-revisions", mode);
    const records = transaction.objectStore("approved-revisions");
    let result;
    transaction.oncomplete = () => resolve(result);
    transaction.onabort = () => reject(transaction.error ?? new Error("Revision history transaction was interrupted."));
    const request = records.get(key);
    request.onsuccess = () => {
      try {
        const revisions = request.result === undefined ? [] : request.result;
        validateStoredHistory(revisions);
        result = visit(revisions);
        if (mode === "readwrite" && result.created) records.put(revisions, key);
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    };
  });
}

function readRevisions(store, date) {
  return withRevisionHistory(store, date, "readonly", revisions => revisions);
}

function parseRevisionBackup(text, store, date) {
  const backup = JSON.parse(text);
  if (backup?.format !== "restaurant-closeout-history-v1" || !Array.isArray(backup.revisions) || !backup.revisions.length) {
    throw new Error("Choose a closeout history backup made by this app.");
  }
  if (backup.store !== store || backup.date !== date) {
    throw new Error("This backup is for a different store or business date.");
  }
  validateStoredHistory(backup.revisions);
  return backup.revisions.map(({ number, id, replaces, approvedAt, amounts, fingerprint, source, foodCostPercent, sourceTrace }) =>
    ({ number, id, replaces, approvedAt, amounts, fingerprint, source, foodCostPercent,
      sourceTrace: sourceTrace?.map(({ filename, line }) => ({ filename, line })) }));
}

function restoreRevisionBackup(store, date, backup) {
  return withRevisionHistory(store, date, "readwrite", revisions => {
    if (revisions.length) return { created: false };
    for (const revision of backup) revisions.push(revision);
    return { created: true };
  });
}

async function recentApprovals(store, { includeLatest = false } = {}) {
  const database = await openRevisionDatabase();
  const prefix = "[" + JSON.stringify(store) + ",";
  const range = IDBKeyRange.bound(prefix, prefix + "\uFFFF");
  return new Promise((resolve, reject) => {
    const entries = [];
    const transaction = database.transaction("approved-revisions", "readonly");
    transaction.oncomplete = () => resolve(entries);
    transaction.onabort = () => reject(transaction.error ?? new Error("Could not read recent approvals."));
    const records = transaction.objectStore("approved-revisions");
    const request = includeLatest ? records.openCursor(range, "prev") : records.openKeyCursor(range, "prev");
    request.onsuccess = () => {
      const cursor = request.result;
      if (!cursor) return;
      try {
        const match = cursor.key.slice(prefix.length).match(/^"(\d{4}-\d{2}-\d{2})"\]$/);
        if (match && validDate(match[1])) {
          const entry = { date: match[1] };
          if (includeLatest) {
            validateStoredHistory(cursor.value);
            entry.latest = cursor.value.at(-1);
          }
          if (!includeLatest || entry.latest) entries.push(entry);
        }
        if (entries.length < 30) cursor.continue();
      } catch (error) {
        reject(error);
        transaction.abort();
      }
    };
  });
}

async function noteFingerprint(note) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(note));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function saveRevision({ store, date, amounts, foodCostPercent, source, sourceTrace, fingerprint, reviewedId }) {
  return withRevisionHistory(store, date, "readwrite", revisions => {
    const latest = revisions.at(-1);
    if (latest?.id !== reviewedId) return { revisions };
    if (latest?.amounts === amounts && latest.fingerprint === fingerprint
      && revisionFoodCostPercent(latest) === foodCostPercent) {
      return { revisions, revision: latest };
    }
    const revision = {
      number: (latest?.number ?? 0) + 1,
      id: crypto.randomUUID(),
      replaces: latest?.id ?? "",
      approvedAt: new Date().toISOString(),
      amounts,
      foodCostPercent,
      fingerprint,
      source,
      sourceTrace,
    };
    revisions.push(revision);
    return { revisions, revision, created: true };
  });
}
