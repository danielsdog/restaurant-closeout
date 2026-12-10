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
      || ids.has(revision.id) || typeof revision.source !== "string" || !revision.source.length || revision.source.length > 255
      || typeof revision.approvedAt !== "string" || !Number.isFinite(Date.parse(revision.approvedAt))
      || typeof revision.fingerprint !== "string" || !/^[0-9a-f]{64}$/.test(revision.fingerprint)
      || typeof revision.amounts !== "string" || revision.amounts.length > 64) {
      throw new Error("Invalid local revision history.");
    }
    const amounts = JSON.parse(revision.amounts);
    if (!Array.isArray(amounts) || amounts.length !== 4
      || !amounts.every(amount => Number.isFinite(amount) && amount >= 0 && amount <= 999999999.99)) {
      throw new Error("Invalid local revision amounts.");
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

async function noteFingerprint(note) {
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(note));
  return Array.from(new Uint8Array(hash), byte => byte.toString(16).padStart(2, "0")).join("");
}

function saveRevision({ store, date, amounts, source, fingerprint, reviewedId }) {
  return withRevisionHistory(store, date, "readwrite", revisions => {
    const latest = revisions.at(-1);
    if (latest?.id !== reviewedId) return { revisions };
    if (latest?.amounts === amounts && latest.fingerprint === fingerprint) {
      return { revisions, revision: latest };
    }
    const revision = {
      number: (latest?.number ?? 0) + 1,
      id: crypto.randomUUID(),
      replaces: latest?.id ?? "",
      approvedAt: new Date().toISOString(),
      amounts,
      fingerprint,
      source,
    };
    revisions.push(revision);
    return { revisions, revision, created: true };
  });
}
