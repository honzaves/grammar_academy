/**
 * The phone's database, IndexedDB "grammar-offline". `content`, `state` and `settings` hold
 * one record each; `outbox` holds one per result.
 *
 * Every function is one transaction and resolves only once that is complete.
 */
const NAME = "grammar-offline";
const VERSION = 1;
const KEY = "current";

let opening = null;     // the connection in use (a promise)
let content = null;     // the stored content (a promise), kept because it is large

function open() {
  if (opening) return opening;
  const connection = new Promise((resolve, reject) => {
    const request = indexedDB.open(NAME, VERSION);
    request.onupgradeneeded = () => {
      const db = request.result;
      db.createObjectStore("content");
      db.createObjectStore("state");
      db.createObjectStore("settings");
      db.createObjectStore("outbox", { keyPath: "id" });
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
  opening = connection;
  return connection;
}

/** Stop using a connection, unless another call has replaced it already. */
function drop(connection) {
  if (opening === connection) opening = null;
  return connection.then(db => db.close(), () => {});
}

/** Run `work(tx)` in one transaction. It may return a function that gives the result. */
function runOnce(db, stores, mode, work, options) {
  return new Promise((resolve, reject) => {
    const tx = db.transaction(stores, mode, options);
    let result;
    tx.oncomplete = () => resolve(result?.());
    tx.onabort = () => reject(tx.error ?? new Error("The storage transaction was aborted."));
    try {
      result = work(tx);
    } catch (e) {
      reject(e);
      tx.abort();       // or the requests made so far would still be committed
    }
  });
}

/**
 * Run a transaction, and once more on a new connection if it fails: iOS closes the connection
 * of an app in the background, and only the next use shows it. The error it gives varies, so
 * any failure is retried. A failed transaction has changed nothing, so that is safe.
 */
async function transact(stores, mode, work, options) {
  for (let retried = false; ; retried = true) {
    const connection = open();
    try {
      return await runOnce(await connection, stores, mode, work, options);
    } catch (e) {
      drop(connection);
      if (retried) throw e;
    }
  }
}

/** Replace the state by `change(state)`. */
function changeState(tx, change) {
  const store = tx.objectStore("state");
  const request = store.get(KEY);
  request.onsuccess = () => store.put(change(request.result), KEY);
}

/** Everything but the content, as of one moment. State and settings may be undefined. */
export const read = () =>
  transact(["state", "settings", "outbox"], "readonly", tx => {
    const state = tx.objectStore("state").get(KEY);
    const settings = tx.objectStore("settings").get(KEY);
    const outbox = tx.objectStore("outbox").getAll();
    return () => ({ state: state.result, settings: settings.result, outbox: outbox.result });
  });

/** The stored content, or undefined. */
export function readContent() {
  if (content) return content;
  const reading = transact("content", "readonly", tx => {
    const request = tx.objectStore("content").get(KEY);
    return () => request.result;
  });
  content = reading;
  reading.catch(() => { if (content === reading) content = null; });
  return reading;
}

/**
 * Store a result. "strict" means complete only once it is on disk: nothing else has it yet.
 * Browsers that don't know the option ignore it.
 */
export const addResult = (result) =>
  transact("outbox", "readwrite", tx => { tx.objectStore("outbox").put(result); }, { durability: "strict" });

export const updateState = (change) =>
  transact("state", "readwrite", tx => { changeState(tx, change); });

/** Remove results from the outbox and store the state that includes them, both or neither. */
export const commitSync = (ids, change) =>
  transact(["state", "outbox"], "readwrite", tx => {
    for (const id of ids) tx.objectStore("outbox").delete(id);
    changeState(tx, change);
  });

/** Swap in new content, and change the state with it. */
export async function replaceContent(newContent, change) {
  await transact(["content", "state"], "readwrite", tx => {
    tx.objectStore("content").put(newContent, KEY);
    changeState(tx, change);
  });
  content = null;
}

export const putSettings = (settings) =>
  transact("settings", "readwrite", tx => { tx.objectStore("settings").put(settings, KEY); });

/** Store settings only if there are none. */
export const putFirstSettings = (settings) =>
  transact("settings", "readwrite", tx => {
    const store = tx.objectStore("settings");
    const request = store.count(KEY);
    request.onsuccess = () => { if (!request.result) store.put(settings, KEY); };
  });

/** Close the connection and forget what is in memory; for tests. */
export async function closeDb() {
  content = null;
  if (opening) await drop(opening);
}
