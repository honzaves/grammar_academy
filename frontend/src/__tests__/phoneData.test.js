/**
 * The phone's data against a fake IndexedDB and a fake Mac that remembers which results
 * it has counted. Only Date is faked: fake-indexeddb needs the real timers.
 */
import "fake-indexeddb/auto";
import { IDBFactory, forceCloseDatabase } from "fake-indexeddb";
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";

const SYNC = "/api/offline/sync";
const CONTENT = "/api/offline/content";
const NOW = Date.UTC(2026, 11, 22, 10, 0, 0);

const exercise = (id, over = {}) => ({
  id, lang: "es", level: "A1", topic_id: "es_a1_1", type: "fill_blank", question: `Question ${id}`,
  options: [], correct_answer: "a", explanation: "Because.", ...over,
});
const LESSON = { summary: "Ser and estar.", sections: [], examples: [], mistakes: [] };
const lesson = (over = {}) => ({
  lang: "es", topic_id: "es_a1_1", native_lang: "English", content: LESSON, ...over,
});
const contentOf = (version, exercises, theory = [lesson()]) => ({ version, exercises, theory });
const TOPIC = { id: "es_a1_1", title: "Ser/Estar", desc: "d" };

const json = (body, status = 200) => new Response(JSON.stringify(body), { status });
const html = (status) => new Response("<html><body>Bad Gateway</body></html>", { status });
const networkError = () => Promise.reject(new TypeError("Failed to fetch"));
const deferred = () => {
  let resolve;
  const promise = new Promise(r => { resolve = r; });
  return { promise, resolve };
};

let mac;            // the fake Mac; replace mac.onSync / mac.onContent to make it fail
let phone;          // the app's phoneData
let connections;    // every connection the app has opened
let realOpen;
let expectedWarnings;   // the console warnings a test causes on purpose

function fakeMac() {
  const self = {
    progress: {}, xp: {}, settings: {}, uses: {}, content: contentOf("1-a", [exercise(1), exercise(2)]),
    counted: new Set(), reject: new Set(),      // reject: topic ids whose results are refused
    batches: [],                                // the results of each sync request
    onSync: (answer) => json(answer),
    onContent: () => json(self.content),
    sync(results) {
      self.batches.push(results);
      const applied = [], rejected = [];
      for (const r of results) {
        if (self.reject.has(r.topic_id)) { rejected.push(r.id); continue; }
        applied.push(r.id);
        if (self.counted.has(r.id)) continue;
        self.counted.add(r.id);
        const topics = self.progress[r.lang] ??= {};
        const old = topics[r.topic_id];
        topics[r.topic_id] = {
          attempts: (old?.attempts ?? 0) + 1,
          correct: (old?.correct ?? 0) + (r.correct ? 1 : 0),
          // As in store.record_attempt: a first attempt that is wrong stores no streak.
          best_streak: old ? Math.max(old.best_streak, r.streak) : r.correct ? r.streak : 0,
        };
        self.xp[r.lang] = (self.xp[r.lang] ?? 0) + r.xp;
        self.uses[r.exercise_id] = (self.uses[r.exercise_id] ?? 0) + 1;
      }
      const { progress, xp, settings, uses, content } = self;
      return structuredClone({ applied, rejected, progress, xp, settings, uses, content_version: content.version });
    },
  };
  return self;
}

/** Start the app anew: all its memory is gone, the database stays. */
async function openApp() {
  vi.resetModules();
  phone = (await import("../data/phone")).phoneData;
  return phone;
}

const urls = () => fetch.mock.calls.map(([url]) => url);
const attempts = async (topicId = "es_a1_1") => (await phone.load()).progress.es?.[topicId]?.attempts ?? 0;

/** What is really in one of the database's stores, read without the app's code. */
async function stored(name) {
  const request = (r) => new Promise((resolve, reject) => {
    r.onsuccess = () => resolve(r.result);
    r.onerror = () => reject(r.error);
  });
  const db = await request(realOpen("grammar-offline"));
  try { return await request(db.transaction(name).objectStore(name).getAll()); }
  finally { db.close(); }
}

/** Record one result, a second after the previous one. */
async function record(over = {}) {
  vi.setSystemTime(Date.now() + 1000);
  await phone.record({ lang: "es", topicId: "es_a1_1", exerciseId: 1, correct: true, streak: 1, xp: 10, ...over });
}

beforeEach(async () => {
  vi.useFakeTimers({ toFake: ["Date"], now: NOW });
  vi.spyOn(console, "warn").mockImplementation(() => {});
  expectedWarnings = [];

  globalThis.indexedDB = new IDBFactory();
  connections = [];
  realOpen = indexedDB.open.bind(indexedDB);
  indexedDB.open = vi.fn((...args) => {
    const request = realOpen(...args);
    request.addEventListener("success", () => connections.push(request.result));
    return request;
  });

  mac = fakeMac();
  global.fetch = vi.fn(async (url, options = {}) => {
    if (url === SYNC) return mac.onSync(mac.sync(JSON.parse(options.body).results), options);
    if (url === CONTENT) return mac.onContent(options);
    throw new Error(`The phone must not call ${url}`);
  });
  await openApp();
});

afterEach(() => {
  const otherUrls = urls().filter(url => url !== SYNC && url !== CONTENT);
  const warnings = [...new Set(console.warn.mock.calls.map(([message]) => message))];
  vi.restoreAllMocks();
  vi.useRealTimers();
  delete navigator.storage;
  expect(otherUrls).toEqual([]);
  expect(warnings).toEqual(expectedWarnings);
});

// ── syncing ───────────────────────────────────────────────────────────────────

describe("sync", () => {
  it("first sync downloads content, state and the Mac's settings", async () => {
    mac.progress = { es: { es_a1_1: { attempts: 4, correct: 3, best_streak: 2, last_played: "2026-12-20T09:00:00" } } };
    mac.xp = { es: 45 };
    mac.settings = { nativeLang: "en", perSession: 5 };

    expect(await phone.sync()).toBe(true);
    expect(urls()).toEqual([SYNC, CONTENT]);
    expect(await phone.load()).toEqual({
      ok: true, progress: mac.progress, xp: { es: 45 }, settings: mac.settings,
      status: { exercises: 2, lessons: 1, syncedAt: NOW, waiting: 0, reachable: true },
    });
    expect(await stored("content")).toEqual([mac.content]);

    // Nothing of it was only in memory.
    await openApp();
    expect(await phone.load()).toMatchObject({
      progress: mac.progress, xp: { es: 45 }, settings: mac.settings,
      status: { exercises: 2, lessons: 1, syncedAt: NOW, waiting: 0, reachable: null },
    });
  });

  it("uses the app's defaults when the Mac has no settings", async () => {
    await phone.sync();
    expect((await phone.load()).settings).toEqual({});
    expect(await stored("settings")).toEqual([]);

    // Nothing was stored, so settings saved on the Mac later still arrive.
    mac.settings = { perSession: 7 };
    await phone.sync();
    expect((await phone.load()).settings).toEqual({ perSession: 7 });
  });

  it("does not download content again when the version is the same", async () => {
    await phone.sync();
    vi.setSystemTime(NOW + 60_000);
    expect(await phone.sync()).toBe(true);
    await openApp();
    expect(await phone.sync()).toBe(true);
    expect(urls()).toEqual([SYNC, CONTENT, SYNC, SYNC]);
    expect((await phone.load()).status.syncedAt).toBe(NOW + 60_000);
  });

  it("keeps this phone's settings on later syncs", async () => {
    mac.settings = { perSession: 5 };
    await phone.sync();
    await phone.saveSettings({ perSession: 20, nativeLang: "fr" });
    mac.settings = { perSession: 8 };
    await phone.sync();
    expect((await phone.load()).settings).toEqual({ perSession: 20, nativeLang: "fr" });
  });

  it("keeps settings saved on the phone before the first sync ended", async () => {
    mac.settings = { perSession: 5 };
    const answer = deferred();
    mac.onSync = (body) => answer.promise.then(() => json(body));
    const syncing = phone.sync();
    await phone.saveSettings({ perSession: 20 });
    answer.resolve();
    await syncing;
    expect((await phone.load()).settings).toEqual({ perSession: 20 });
  });

  it("progress is synced state plus outbox, and is not counted twice after a sync", async () => {
    mac.progress = { es: { es_a1_1: { attempts: 4, correct: 3, best_streak: 2 } } };
    mac.xp = { es: 45 };
    await phone.sync();
    await record({ streak: 3, xp: 20 });
    await record({ correct: false, streak: 0, xp: 0 });
    await record({ topicId: "es_a1_2", correct: false, streak: 4, xp: 0 });

    const expected = {
      progress: { es: {
        es_a1_1: { attempts: 6, correct: 4, best_streak: 3 },
        es_a1_2: { attempts: 1, correct: 0, best_streak: 0 },
      } },
      xp: { es: 65 },
    };
    expect(await phone.load()).toMatchObject({ ...expected, status: { waiting: 3 } });
    expect(await phone.sync()).toBe(true);
    expect(await phone.load()).toMatchObject({ ...expected, status: { waiting: 0 } });
  });

  it("sends each result once, in the order they were recorded", async () => {
    for (let i = 1; i <= 8; i++) await record({ exerciseId: i, streak: i, xp: 5 * i });
    await phone.sync();
    await phone.sync();
    expect(mac.batches.map(batch => batch.map(r => r.exercise_id))).toEqual([[1, 2, 3, 4, 5, 6, 7, 8], []]);
    expect(mac.batches[0][0]).toEqual({
      id: expect.stringMatching(/^[0-9a-f-]{36}$/), lang: "es", topic_id: "es_a1_1", exercise_id: 1,
      correct: true, streak: 1, xp: 5, at: "2026-12-22T10:00:01.000Z",
    });
  });

  it("applied and rejected results both leave the outbox", async () => {
    mac.reject.add("bad");
    await record();
    await record({ topicId: "bad" });
    expect(await phone.sync()).toBe(true);
    expect(await stored("outbox")).toEqual([]);
    expect((await phone.load()).status.waiting).toBe(0);
  });

  it("a result the Mac did not answer for stays, without sending in a loop", async () => {
    await record({ exerciseId: 1 });
    await record({ exerciseId: 2 });
    mac.onSync = (answer) => json({ ...answer, applied: answer.applied.slice(0, 1) });
    const first = phone.sync();
    phone.sync();
    await first;
    expect((await stored("outbox")).map(r => r.exercise_id)).toEqual([2]);
    expect(mac.batches).toHaveLength(1);
  });

  it.each([
    ["network error", networkError],
    ["502 HTML page", () => html(502)],
    ["200 with an unexpected body", () => json({ hello: "world" })],
    ["200 with an HTML page", () => html(200)],
    ["200 with null", () => json(null)],
    ["200 without the progress", ({ progress, ...rest }) => json(rest)],
    ["200 without a content version", ({ content_version, ...rest }) => json(rest)],
    ["500 with a usable body", (answer) => json(answer, 500)],
  ])("keeps every result after a %s", async (_, onSync) => {
    mac.progress = { es: { es_a1_1: { attempts: 4, correct: 3, best_streak: 2 } } };
    await phone.sync();
    await record();
    await record();
    const before = await stored("outbox");
    vi.setSystemTime(NOW + 3_600_000);

    mac.onSync = onSync;
    expect(await phone.sync()).toBe(false);
    expect(await stored("outbox")).toEqual(before);
    expect(await phone.load()).toMatchObject({
      progress: { es: { es_a1_1: { attempts: 6 } } },
      status: { waiting: 2, reachable: false, syncedAt: NOW, exercises: 2 },
    });
    expect(urls().filter(url => url === CONTENT)).toHaveLength(1);
  });

  it("counts a result once when the Mac's answer was lost and the app restarted", async () => {
    await phone.sync();
    await record();
    mac.onSync = networkError;      // the Mac has counted it, but the phone never hears
    expect(await phone.sync()).toBe(false);
    expect(mac.progress.es.es_a1_1.attempts).toBe(1);
    expect(await attempts()).toBe(1);

    await openApp();
    mac.onSync = (answer) => json(answer);
    expect(await phone.sync()).toBe(true);
    expect(mac.batches.at(-1)).toHaveLength(1);
    expect(mac.progress.es.es_a1_1.attempts).toBe(1);
    expect(await attempts()).toBe(1);
    expect(await stored("outbox")).toEqual([]);
  });

  it("a result recorded during a sync stays queued and is sent next", async () => {
    await phone.sync();
    await record({ exerciseId: 1 });

    const answer = deferred();
    mac.onSync = (body) => answer.promise.then(() => json(body));
    const syncing = phone.sync();
    await vi.waitFor(() => expect(mac.batches).toHaveLength(2));
    await record({ exerciseId: 2 });
    expect(await attempts()).toBe(2);
    answer.resolve();
    expect(await syncing).toBe(true);
    expect((await stored("outbox")).map(r => r.exercise_id)).toEqual([2]);
    expect(await attempts()).toBe(2);

    await phone.sync();
    expect(mac.batches.map(batch => batch.map(r => r.exercise_id))).toEqual([[], [1], [2]]);
    expect(await stored("outbox")).toEqual([]);
    expect(await attempts()).toBe(2);
  });

  it("a sync asked for during a sync also sends what was recorded meanwhile", async () => {
    const answer = deferred();
    mac.onSync = (body) => answer.promise.then(() => json(body));
    const first = phone.sync();
    await vi.waitFor(() => expect(mac.batches).toHaveLength(1));
    await record();
    const second = phone.sync();
    answer.resolve();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(mac.batches.map(batch => batch.length)).toEqual([0, 1]);
    expect(await stored("outbox")).toEqual([]);
  });

  it("a sync asked for during a failing sync runs after it", async () => {
    await record();
    let fail;
    mac.onSync = () => new Promise((_, reject) => { fail = () => reject(new TypeError("Failed to fetch")); });
    const first = phone.sync();
    await vi.waitFor(() => expect(mac.batches).toHaveLength(1));

    mac.onSync = (answer) => json(answer);      // the Mac can be reached now
    const second = phone.sync();
    fail();
    expect(await Promise.all([first, second])).toEqual([true, true]);
    expect(mac.batches.map(batch => batch.length)).toEqual([1, 1]);
    expect(await stored("outbox")).toEqual([]);
    expect((await phone.load()).status).toMatchObject({ waiting: 0, reachable: true });
    expect(await attempts()).toBe(1);
  });

  it("a sync asked for while the content download fails runs after it", async () => {
    expectedWarnings = ["The sync did not finish"];
    let fail;
    mac.onContent = () => new Promise((_, reject) => { fail = () => reject(new TypeError("Failed to fetch")); });
    const first = phone.sync();
    await vi.waitFor(() => expect(urls()).toEqual([SYNC, CONTENT]));
    mac.onContent = () => json(mac.content);
    phone.sync();
    fail();
    expect(await first).toBe(true);
    expect(urls()).toEqual([SYNC, CONTENT, SYNC, CONTENT]);
  });

  it("a sync asked for while the storage fails runs after it", async () => {
    expectedWarnings = ["The sync could not use the phone's storage"];
    const fail = () => { throw new Error("no storage"); };
    indexedDB.open.mockImplementationOnce(fail).mockImplementationOnce(fail);   // the attempt and its retry
    const first = phone.sync();
    phone.sync();
    expect(await first).toBe(true);
    expect(urls()).toEqual([SYNC, CONTENT]);
  });

  it("asking again while the Mac is down sends one more request, not an endless number", async () => {
    await record();
    mac.onSync = networkError;
    expect(await phone.sync()).toBe(false);
    expect(mac.batches).toHaveLength(1);
    expect(await Promise.all([phone.sync(), phone.sync(), phone.sync()])).toEqual([false, false, false]);
    await phone.load();
    expect(mac.batches).toHaveLength(3);
    expect((await phone.load()).status).toMatchObject({ waiting: 1, reachable: false });
  });

  it("two sync calls at once send one request", async () => {
    expect(await Promise.all([phone.sync(), phone.sync()])).toEqual([true, true]);
    expect(urls()).toEqual([SYNC, CONTENT]);
    await phone.sync();
    expect(urls()).toEqual([SYNC, CONTENT, SYNC]);
  });

  it("a failed content download keeps the old copy and is retried by the next sync", async () => {
    expectedWarnings = ["The sync did not finish"];
    await phone.sync();
    await record();
    const old = mac.content;
    mac.content = contentOf("1-b", [exercise(3)]);
    mac.onContent = networkError;
    vi.setSystemTime(NOW + 60_000);

    expect(await phone.sync()).toBe(false);
    expect(await stored("content")).toEqual([old]);
    // The results did arrive. The date stays: this copy is not up to date.
    expect(await phone.load()).toMatchObject({
      progress: { es: { es_a1_1: { attempts: 1 } } },
      status: { exercises: 2, waiting: 0, reachable: true, syncedAt: NOW },
    });
    expect((await phone.nextExercise({ lang: "es", topic: TOPIC, seenIds: [1] })).exercise_id).toBe(2);

    mac.onContent = () => json(mac.content);
    expect(await phone.sync()).toBe(true);
    expect(await phone.load()).toMatchObject({ status: { exercises: 1, syncedAt: NOW + 60_000 } });
    expect((await phone.nextExercise({ lang: "es", topic: TOPIC, seenIds: [] })).exercise_id).toBe(3);
  });

  it("a failed first download is not shown as a copy", async () => {
    expectedWarnings = ["The sync did not finish"];
    mac.xp = { es: 45 };
    mac.onContent = networkError;
    expect(await phone.sync()).toBe(false);
    expect(await phone.load()).toMatchObject({
      ok: true, xp: { es: 45 },
      status: { exercises: 0, lessons: 0, syncedAt: null, waiting: 0, reachable: true },
    });
  });

  it.each([
    ["an HTML page", () => html(200)],
    ["sent with a 500", () => json(mac.content, 500)],
    ["no version", () => json({ exercises: [], theory: [] })],
    ["no exercises", () => json({ version: "1-b", theory: [] })],
    ["no lessons", () => json({ version: "1-b", exercises: [] })],
  ])("does not store content that is %s", async (_, onContent) => {
    expectedWarnings = ["The sync did not finish"];
    await phone.sync();
    const old = mac.content;
    mac.content = contentOf("1-b", []);
    mac.onContent = onContent;
    expect(await phone.sync()).toBe(false);
    expect(await stored("content")).toEqual([old]);
  });

  it("content replaced mid-session: the open question's result is still recorded", async () => {
    await phone.sync();
    const open = await phone.nextExercise({ lang: "es", topic: TOPIC, seenIds: [2] });
    mac.content = contentOf("1-b", [exercise(7)]);
    await phone.sync();
    await record({ exerciseId: open.exercise_id });
    expect(await attempts()).toBe(1);
    await phone.sync();
    expect(mac.batches.at(-1)).toMatchObject([{ exercise_id: 1 }]);
    expect(await attempts()).toBe(1);
  });

  it("gives up after 15 seconds, or 5 minutes for the content", async () => {
    expectedWarnings = ["The sync did not finish"];
    const controllers = [];
    const timeout = vi.spyOn(AbortSignal, "timeout").mockImplementation(() => {
      controllers.push(new AbortController());
      return controllers.at(-1).signal;
    });
    const hang = ({ signal }) => new Promise((_, reject) => {
      signal.addEventListener("abort", () => reject(signal.reason));
    });
    await record();

    mac.onSync = (_, options) => hang(options);
    let syncing = phone.sync();
    await vi.waitFor(() => expect(controllers).toHaveLength(1));
    controllers[0].abort();
    expect(await syncing).toBe(false);
    expect(await stored("outbox")).toHaveLength(1);

    mac.onSync = (answer) => json(answer);
    mac.onContent = hang;
    syncing = phone.sync();
    await vi.waitFor(() => expect(controllers).toHaveLength(3));
    controllers[2].abort();
    expect(await syncing).toBe(false);
    expect(timeout.mock.calls).toEqual([[15_000], [15_000], [300_000]]);
  });

  it("asks the browser once to keep the storage", async () => {
    let asked = 0;      // not a vi.fn: that would handle the rejection itself
    const persist = () => { asked += 1; return Promise.reject(new Error("denied")); };
    Object.defineProperty(navigator, "storage", { value: { persist }, configurable: true });
    mac.onSync = networkError;
    await phone.sync();
    expect(asked).toBe(0);
    mac.onSync = (answer) => json(answer);
    expect(await phone.sync()).toBe(true);
    await phone.sync();
    expect(asked).toBe(1);
  });
});

// ── the screens' data ─────────────────────────────────────────────────────────

describe("load", () => {
  it("knows whether the Mac was reachable only after trying", async () => {
    const reachable = async () => (await phone.load()).status.reachable;
    expect(await reachable()).toBeNull();
    mac.onSync = networkError;
    await phone.sync();
    expect(await reachable()).toBe(false);
    mac.onSync = (answer) => json(answer);
    await phone.sync();
    expect(await reachable()).toBe(true);
  });

  it("never shows a result twice or not at all while a sync stores it", async () => {
    await phone.sync();
    await record();
    let syncing = true;
    const done = phone.sync().finally(() => { syncing = false; });
    const seen = new Set();
    while (syncing) seen.add(await attempts());
    await done;
    expect(seen).toEqual(new Set([1]));
    expect(await stored("outbox")).toEqual([]);
  });

  it("is not ok when the stored data cannot be read", async () => {
    expectedWarnings = ["The phone's storage could not be read"];
    indexedDB.open.mockImplementation(() => { throw new Error("no storage"); });
    expect(await phone.load()).toEqual({
      ok: false, progress: {}, xp: {}, settings: {},
      status: { exercises: 0, lessons: 0, syncedAt: null, waiting: 0, reachable: null },
    });
    indexedDB.open.mockImplementation((...args) => realOpen(...args));
    expect((await phone.load()).ok).toBe(true);
  });
});

describe("nextExercise", () => {
  const next = (over = {}) => phone.nextExercise({ lang: "es", level: "A1", topic: TOPIC, cfg: {}, seenIds: [], ...over });

  it("serves the topic's exercises until none are left", async () => {
    mac.content = contentOf("1-a", [
      exercise(1), exercise(2, { type: "multiple_choice", options: ["A) x", "B) y"] }),
      exercise(3, { topic_id: "es_a1_2" }), exercise(4, { lang: "fr" }),
    ]);
    await phone.sync();
    expect(await next({ seenIds: [1] })).toEqual({
      source: "cache", exercise_id: 2, type: "multiple_choice", question: "Question 2",
      options: ["A) x", "B) y"], correct_answer: "a", explanation: "Because.",
    });
    expect((await next({ seenIds: [2] })).exercise_id).toBe(1);
    expect(await next({ seenIds: [1, 2] })).toBeNull();
  });

  it("has nothing before the first sync", async () => {
    expect(await next()).toBeNull();
  });

  it("does not filter by the exercise types in the settings", async () => {
    await phone.sync();
    expect(await next({ cfg: { types: ["translation"] } })).not.toBeNull();
  });

  it("counts the use, so that the 20 least used change", async () => {
    mac.content = contentOf("1-a", Array.from({ length: 21 }, (_, i) => exercise(i + 1)));
    mac.uses = Object.fromEntries(mac.content.exercises.map(e => [e.id, e.id === 21 ? 1 : 0]));
    await phone.sync();
    const first = await next();
    const [{ uses }] = await stored("state");
    expect(uses).toEqual({ ...mac.uses, [first.exercise_id]: 1 });
  });

  it("still serves an exercise when the use cannot be stored", async () => {
    expectedWarnings = ["The exercise's use was not counted"];
    await phone.sync();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new Error("full"); });
    expect(await next()).toMatchObject({ source: "cache" });
  });
});

describe("theory and counts", () => {
  beforeEach(async () => {
    mac.content = contentOf("1-a", [exercise(1), exercise(2), exercise(3, { topic_id: "es_a1_2" }), exercise(4, { lang: "fr" })], [
      lesson(),
      lesson({ native_lang: "German", content: { ...LESSON, summary: "Auf Deutsch." } }),
      lesson({ topic_id: "es_a1_3", native_lang: "German" }),
      lesson({ lang: "fr", topic_id: "fr_a1_1" }),
    ]);
    await phone.sync();
  });

  it("returns a stored lesson in the shape the Mac sends", async () => {
    const requests = urls().length;
    for (const force of [false, true]) {
      expect(await phone.theory({ lang: "es", level: "A1", topic: TOPIC, nativeLang: "en", model: "m", force }))
        .toEqual({ source: "cache", ...LESSON });
    }
    expect(urls()).toHaveLength(requests);
  });

  it("looks lessons up by the explanation language, English if it is unknown", async () => {
    expect((await phone.theory({ lang: "es", topic: TOPIC, nativeLang: "de" })).summary).toBe("Auf Deutsch.");
    expect((await phone.theory({ lang: "es", topic: TOPIC, nativeLang: "xx" })).summary).toBe(LESSON.summary);
  });

  it("theory not on the phone rejects with \"This lesson isn't on this phone yet.\"", async () => {
    const message = "This lesson isn't on this phone yet.";
    await expect(phone.theory({ lang: "es", topic: TOPIC, nativeLang: "fr" })).rejects.toThrow(message);
    await expect(phone.theory({ lang: "es", topic: { id: "es_a1_2" }, nativeLang: "en" })).rejects.toThrow(message);
  });

  it("theory before the first sync rejects the same way", async () => {
    // closeDb must drop both the connection and the content held in memory.
    expect(await phone.counts({ lang: "es", nativeLang: "en" })).not.toEqual({});
    await (await import("../data/db")).closeDb();
    globalThis.indexedDB = new IDBFactory();
    await expect(phone.theory({ lang: "es", topic: TOPIC, nativeLang: "en" })).rejects.toThrow("isn't on this phone yet");
    expect(await phone.counts({ lang: "es", nativeLang: "en" })).toEqual({});
  });

  it("counts what can be opened in each topic", async () => {
    expect(await phone.counts({ lang: "es", nativeLang: "en" })).toEqual({
      es_a1_1: { exercises: 2, lesson: true }, es_a1_2: { exercises: 1, lesson: false },
    });
    expect(await phone.counts({ lang: "es", nativeLang: "de" })).toEqual({
      es_a1_1: { exercises: 2, lesson: true }, es_a1_2: { exercises: 1, lesson: false },
      es_a1_3: { exercises: 0, lesson: true },
    });
  });
});

// ── storage failures ──────────────────────────────────────────────────────────

describe("record", () => {
  it("record rejects when storage fails", async () => {
    await phone.load();
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => {
      throw new DOMException("full", "QuotaExceededError");
    });
    await expect(record()).rejects.toThrow("full");
  });

  it("rejects when the database cannot be opened", async () => {
    indexedDB.open.mockImplementation(() => { throw new Error("no storage"); });
    await expect(record()).rejects.toThrow("no storage");
  });

  it("rejects when the write succeeds but its transaction does not", async () => {
    const put = IDBObjectStore.prototype.put;
    const broken = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(function (...args) {
      const request = put.apply(this, args);
      request.addEventListener("success", () => this.transaction.abort());
      return request;
    });
    await expect(record()).rejects.toThrow();
    broken.mockRestore();
    expect(await stored("outbox")).toEqual([]);
  });

  it("asks for a result to be on disk before it counts as saved", async () => {
    await phone.sync();
    const transaction = vi.spyOn(IDBDatabase.prototype, "transaction");
    const durability = () => transaction.mock.results.map(({ value }) => value.durability);
    await record();
    expect(durability()).toEqual(["strict"]);
    transaction.mockClear();
    await phone.saveSettings({ perSession: 5 });
    await phone.sync();
    expect(new Set(durability())).toEqual(new Set(["default"]));
  });

  it("saves a result in a browser that does not know the durability option", async () => {
    const transaction = IDBDatabase.prototype.transaction;
    vi.spyOn(IDBDatabase.prototype, "transaction").mockImplementation(function (stores, mode) {
      return transaction.call(this, stores, mode);
    });
    await record();
    expect(await stored("outbox")).toHaveLength(1);
  });

  it("stores null when there is no exercise id", async () => {
    await record({ exerciseId: undefined });
    expect(await stored("outbox")).toMatchObject([{ exercise_id: null }]);
  });

  it.each([
    ["was closed", (db) => db.close()],
    ["was lost", (db) => forceCloseDatabase(db)],
  ])("saves the result once after the connection %s in the background", async (_, close) => {
    await phone.sync();
    connections.forEach(close);
    await record();
    expect(await stored("outbox")).toHaveLength(1);
    connections.forEach(close);
    expect(await phone.sync()).toBe(true);
    expect(mac.progress.es.es_a1_1.attempts).toBe(1);
  });

  it("saves every result when several calls meet a closed connection", async () => {
    await phone.load();
    connections.forEach(db => db.close());
    await Promise.all([record({ exerciseId: 1 }), phone.load(), record({ exerciseId: 2 }), record({ exerciseId: 3 })]);
    expect((await stored("outbox")).map(r => r.exercise_id).sort()).toEqual([1, 2, 3]);
    expect(connections).toHaveLength(2);
  });

  it("saves the result once when the connection is lost during the write", async () => {
    await phone.load();
    const put = IDBObjectStore.prototype.put;
    vi.spyOn(IDBObjectStore.prototype, "put").mockImplementationOnce(function (...args) {
      const request = put.apply(this, args);
      this.transaction.abort();
      return request;
    });
    await record();
    expect(await stored("outbox")).toHaveLength(1);
  });
});

describe("storage failing during a sync", () => {
  it("keeps the results and the old state together, and counts once in the end", async () => {
    expectedWarnings = ["The sync did not finish"];
    await phone.sync();
    await record();
    const [before] = await stored("state");
    // Results are removed and the state is stored in one transaction: the state's write fails.
    const put = vi.spyOn(IDBObjectStore.prototype, "put").mockImplementation(() => { throw new Error("full"); });
    expect(await phone.sync()).toBe(false);
    put.mockRestore();
    expect(await stored("outbox")).toHaveLength(1);
    expect(await stored("state")).toEqual([before]);
    expect(await phone.load()).toMatchObject({
      progress: { es: { es_a1_1: { attempts: 1 } } }, status: { waiting: 1, reachable: true },
    });

    expect(await phone.sync()).toBe(true);
    expect(mac.progress.es.es_a1_1.attempts).toBe(1);
    expect(await attempts()).toBe(1);
  });

  it("removes nothing when one of the answered ids is unusable", async () => {
    expectedWarnings = ["The sync did not finish"];
    await record();
    mac.onSync = (answer) => json({ ...answer, applied: [...answer.applied, null] });
    expect(await phone.sync()).toBe(false);
    expect(await stored("outbox")).toHaveLength(1);
    expect(await attempts()).toBe(1);
  });

  it("resolves false without a request when the outbox cannot be read", async () => {
    expectedWarnings = ["The sync could not use the phone's storage"];
    indexedDB.open.mockImplementation(() => { throw new Error("no storage"); });
    expect(await phone.sync()).toBe(false);
    expect(fetch).not.toHaveBeenCalled();
    indexedDB.open.mockImplementation((...args) => realOpen(...args));
    expect(await phone.sync()).toBe(true);
  });
});

// ── when it runs, whom it tells ───────────────────────────────────────────────

describe("start and subscribe", () => {
  let stop = () => {};
  let visibility;
  beforeEach(() => { visibility = vi.spyOn(document, "visibilityState", "get").mockReturnValue("visible"); });
  afterEach(() => stop());

  it("syncs at the start, when online again and when visible again, until stopped", async () => {
    const requests = () => urls().filter(url => url === SYNC).length;
    // A sync that has been started has sent its request by the time a later read is done.
    const requestsAfter = async (event, target) => {
      target.dispatchEvent(new Event(event));
      await phone.load();
      const sent = requests();
      if (sent) await phone.sync();     // let it finish; joining sends nothing more
      return sent;
    };

    stop = phone.start();
    expect(await requestsAfter("focus", window)).toBe(1);
    fetch.mockClear();
    expect(await requestsAfter("online", window)).toBe(1);
    fetch.mockClear();
    expect(await requestsAfter("visibilitychange", document)).toBe(1);
    fetch.mockClear();
    visibility.mockReturnValue("hidden");
    expect(await requestsAfter("visibilitychange", document)).toBe(0);

    visibility.mockReturnValue("visible");
    stop();
    expect(await requestsAfter("online", window)).toBe(0);
    expect(await requestsAfter("visibilitychange", document)).toBe(0);
  });

  it("tells subscribers after the data has changed", async () => {
    const waiting = [];
    const listener = vi.fn(() => phone.load().then(({ status }) => waiting.push([status.waiting, status.reachable])));
    const unsubscribe = phone.subscribe(listener);
    await record();
    await vi.waitFor(() => expect(waiting).toEqual([[1, null]]));
    mac.onSync = networkError;
    await phone.sync();
    await vi.waitFor(() => expect(waiting.at(-1)).toEqual([1, false]));
    mac.onSync = (answer) => json(answer);
    await phone.sync();
    await vi.waitFor(() => expect(waiting.at(-1)).toEqual([0, true]));

    const calls = listener.mock.calls.length;
    await phone.saveSettings({ perSession: 5 });
    expect(listener).toHaveBeenCalledTimes(calls + 1);
    unsubscribe();
    await phone.saveSettings({ perSession: 6 });
    expect(listener).toHaveBeenCalledTimes(calls + 1);
  });

  it("a subscriber that throws does not make a saved result look unsaved", async () => {
    expectedWarnings = ["A subscriber failed"];
    const other = vi.fn();
    phone.subscribe(() => { throw new Error("broken screen"); });
    phone.subscribe(other);
    await record();                                 // would reject
    expect(await stored("outbox")).toHaveLength(1);
    expect(other).toHaveBeenCalledTimes(1);
    await phone.saveSettings({ perSession: 5 });    // the same
    expect(await phone.sync()).toBe(true);
    expect(await stored("outbox")).toEqual([]);
  });

  it("shows synced results before a long content download has ended", async () => {
    const download = deferred();
    mac.onContent = () => download.promise.then(() => json(mac.content));
    await record();
    const listener = vi.fn();
    phone.subscribe(listener);
    const syncing = phone.sync();
    await vi.waitFor(() => expect(listener).toHaveBeenCalled());
    expect((await phone.load()).status).toMatchObject({ waiting: 0, syncedAt: null });
    download.resolve();
    await syncing;
    expect((await phone.load()).status).toMatchObject({ exercises: 2, syncedAt: Date.now() });
  });
});
