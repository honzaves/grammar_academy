/**
 * The app's data on the phone. Everything comes from the phone's own database, also when the
 * Mac is reachable. A result waits in the outbox until the Mac has answered for it; the Mac
 * counts each id once, so sending one again is safe and dropping one early is not.
 *
 * These two endpoints are the only ones the phone may call: the others can load the model.
 */
import api from "../api";
import { NATIVE_LANGS } from "../constants";
import * as db from "./db";
import { inOrder, overlay, pickExercise } from "./rules";

const SYNC_URL = "/api/offline/sync";
const CONTENT_URL = "/api/offline/content";
const SYNC_TIMEOUT = 15_000;        // ms
const CONTENT_TIMEOUT = 300_000;    // ms

let running = null;         // the sync in progress (a promise)
let askedAgain = false;     // sync() was called during it
let reachable = null;       // whether the last sync request worked; null before the first
let askedToPersist = false;
const listeners = new Set();

/** Tell every subscriber. One that throws must not make saved data look unsaved. */
function notify() {
  for (const listener of listeners) {
    try {
      listener();
    } catch (e) {
      console.warn("A subscriber failed", e);
    }
  }
}

// ── syncing ───────────────────────────────────────────────────────────────────

const isMap = (value) => typeof value === "object" && value !== null && !Array.isArray(value);

const isSyncAnswer = (body) => isMap(body)
  && Array.isArray(body.applied) && Array.isArray(body.rejected)
  && [body.progress, body.xp, body.uses, body.settings].every(isMap)
  && typeof body.content_version === "string";

const isContent = (body) => isMap(body)
  && typeof body.version === "string" && Array.isArray(body.exercises) && Array.isArray(body.theory);

async function downloadContent() {
  const response = await fetch(CONTENT_URL, { signal: AbortSignal.timeout(CONTENT_TIMEOUT) });
  if (!response.ok) throw new Error(response.statusText);
  const content = await response.json();
  if (!isContent(content)) throw new Error("The Mac sent no usable content.");
  return content;
}

/** Send `results`, store the Mac's state, update the content. True if all of it worked. */
async function exchange(results) {
  let answer;
  try {
    answer = await api.post(SYNC_URL, { results }, SYNC_TIMEOUT);
    if (!isSyncAnswer(answer)) throw new Error("The Mac sent no usable answer.");
  } catch {
    reachable = false;      // normal while travelling
    notify();
    return false;
  }
  reachable = true;

  if (!askedToPersist) {
    askedToPersist = true;
    navigator.storage?.persist?.()?.catch(() => {});
  }

  try {
    const { applied, rejected, progress, xp, uses, settings, content_version } = answer;
    const upToDate = (await db.readContent())?.version === content_version;
    // `syncedAt` moves only when the content is current too, so an old copy never looks new.
    await db.commitSync([...applied, ...rejected], old => ({
      progress, xp, uses, syncedAt: upToDate ? Date.now() : old?.syncedAt ?? null,
    }));
    if (Object.keys(settings).length) await db.putFirstSettings(settings);
    if (!upToDate) {
      notify();             // the download can take minutes
      const content = await downloadContent();
      await db.replaceContent(content, state => ({ ...state, syncedAt: Date.now() }));
    }
    return true;
  } catch (e) {
    console.warn("The sync did not finish", e);
    return false;
  } finally {
    notify();
  }
}

async function runSync() {
  let ok, unsent;
  do {
    askedAgain = false;
    try {
      const { outbox } = await db.read();
      ok = await exchange(inOrder(outbox));
      const sent = new Set(outbox.map(result => result.id));
      unsent = (await db.read()).outbox.some(result => !sent.has(result.id));
    } catch (e) {
      console.warn("The sync could not use the phone's storage", e);
      ok = false;
    }
  } while (askedAgain && (unsent || !ok));
  running = null;       // in the same step as the check above, so no call is missed
  return ok;
}

/**
 * Sync with the Mac; true if everything worked, never rejects. A call during a sync joins it;
 * the sync then runs once more if it failed or if results were recorded since it began. After
 * a failure that matters: the Mac may have become reachable since the request was made.
 */
function sync() {
  if (running) askedAgain = true;
  else running = runSync();
  return running;
}

// ── content ───────────────────────────────────────────────────────────────────

/** A language's lessons in the explanation language `nativeLang` (a code; stored by name). */
function lessonsIn(content, lang, nativeLang) {
  const name = NATIVE_LANGS[nativeLang] || "English";
  return (content?.theory ?? []).filter(t => t.lang === lang && t.native_lang === name);
}

export const phoneData = {
  phone: true,

  /** Sync now, when online again and when the app is visible again. Returns a function that stops it. */
  start() {
    const onOnline = () => { sync(); };
    const onVisible = () => { if (document.visibilityState === "visible") sync(); };
    window.addEventListener("online", onOnline);
    document.addEventListener("visibilitychange", onVisible);
    sync();
    return () => {
      window.removeEventListener("online", onOnline);
      document.removeEventListener("visibilitychange", onVisible);
    };
  },

  /**
   * Call `listener` whenever load() may give something new. Returns a function that stops it.
   * Listeners must not call sync(): every sync calls them, so they would loop without end
   * while the Mac is unreachable.
   */
  subscribe(listener) {
    listeners.add(listener);
    return () => { listeners.delete(listener); };
  },

  /** Never rejects: when the storage cannot be read, `ok` is false and the rest is empty. */
  async load() {
    let content, stored, ok = true;
    try {
      [content, stored] = await Promise.all([db.readContent(), db.read()]);
    } catch (e) {
      console.warn("The phone's storage could not be read", e);
      [content, stored, ok] = [undefined, { outbox: [] }, false];
    }
    const { state, outbox, settings } = stored;
    return {
      ok, ...overlay(state, outbox), settings: settings ?? {},
      status: {
        exercises: content?.exercises.length ?? 0,
        lessons: content?.theory.length ?? 0,
        syncedAt: state?.syncedAt ?? null,
        waiting: outbox.length,
        reachable,
      },
    };
  },

  async nextExercise({ lang, topic, seenIds }) {
    const [content, { state }] = await Promise.all([db.readContent(), db.read()]);
    const pool = (content?.exercises ?? []).filter(e => e.lang === lang && e.topic_id === topic.id);
    const exercise = pickExercise(pool, state?.uses ?? {}, seenIds);
    if (!exercise) return null;
    const { id, type, question, options, correct_answer, explanation } = exercise;
    try {
      await db.updateState(old => ({ ...old, uses: { ...old?.uses, [id]: (old?.uses?.[id] ?? 0) + 1 } }));
    } catch (e) {
      console.warn("The exercise's use was not counted", e);    // no reason to stop practising
    }
    return { source: "cache", exercise_id: id, type, question, options, correct_answer, explanation };
  },

  async theory({ lang, topic, nativeLang }) {
    const lesson = lessonsIn(await db.readContent(), lang, nativeLang).find(t => t.topic_id === topic.id);
    if (!lesson) throw new Error("This lesson isn't on this phone yet.");
    return { source: "cache", ...lesson.content };
  },

  async record({ lang, topicId, exerciseId, correct, streak, xp }) {
    await db.addResult({
      id: crypto.randomUUID(), lang, topic_id: topicId, exercise_id: exerciseId ?? null,
      correct, streak, xp, at: new Date().toISOString(),
    });
    notify();
  },

  async saveSettings(cfg) {
    await db.putSettings(cfg);
    notify();
  },

  sync,

  /** What can be opened, by topic id. Topics with nothing are left out. */
  async counts({ lang, nativeLang }) {
    const content = await db.readContent();
    const counts = {};
    const topic = (id) => (counts[id] ??= { exercises: 0, lesson: false });
    for (const e of content?.exercises ?? []) if (e.lang === lang) topic(e.topic_id).exercises += 1;
    for (const t of lessonsIn(content, lang, nativeLang)) topic(t.topic_id).lesson = true;
    return counts;
  },
};
