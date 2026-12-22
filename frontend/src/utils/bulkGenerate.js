/**
 * Filling topics with lessons and exercises, following whether the backend's
 * fill task is still running (a count that stands still proves nothing).
 */
import api from "../api";
import { EXERCISE_BULK_TARGET, NATIVE_LANGS, THEORY_TIMEOUT } from "../constants";

const MAX_STATUS_FAILURES = 5;

const sleep = (ms) => new Promise(resolve => setTimeout(resolve, ms));

const topicFields = (lang, topic, cfg) => ({
  lang, level: topic.level,
  topic_id: topic.id, topic_title: topic.title, topic_desc: topic.desc,
  native_lang: NATIVE_LANGS[cfg.nativeLang] || "English",
  model: cfg.model,
});

/** Queue `count` new exercises for a topic. `topic` needs a `level`. */
export const requestExercises = (lang, topic, cfg, count) =>
  api.post("/api/pregenerate", {
    ...topicFields(lang, topic, cfg),
    exercise_types: cfg.types?.length ? cfg.types : ["multiple_choice", "fill_blank"],
    count,
  });

/**
 * Resolves with the topic's exercise count once no fill is running for it, or
 * with the last count seen when cancelled. Rejects after 5 failed checks in a row.
 */
export async function waitForFill({ lang, topicId, onCount, cancelled = () => false, interval = 2000 }) {
  let count = 0, failures = 0;
  while (!cancelled()) {
    try {
      const { running, cached } = await api.get(`/api/pregenerate/${lang}/${topicId}`);
      if (cancelled()) break;
      failures = 0;
      count = cached;
      onCount?.(count);
      if (!running) break;
    } catch (e) {
      if (++failures >= MAX_STATUS_FAILURES) throw e;
    }
    await sleep(interval);
  }
  return count;
}

/**
 * For each topic in turn: a lesson if there is none, then exercises up to
 * EXERCISE_BULK_TARGET. `wipe` deletes the topics' content first.
 * A topic that asked for a fill and gained nothing has failed. A failed topic is
 * reported through onUpdate and does not stop the run.
 */
export async function runBulk({ lang, topics, cfg, wipe, onUpdate, cancelled, interval }) {
  const notWiped = new Set();   // left alone: their old content would pass for new
  if (wipe) {
    for (const t of topics) {
      if (cancelled()) return;
      try {
        await api.del(`/api/cache/${lang}/${t.id}`);
        await api.del(`/api/theory/${lang}/${t.id}`);
      } catch (e) {
        console.warn(`Delete failed for ${t.id}`, e);
        notWiped.add(t.id);
        onUpdate(t.id, { theoryStatus: "error", exerciseStatus: "error", deleteFailed: true });
      }
    }
  }

  for (const t of topics) {
    if (cancelled()) return;
    if (notWiped.has(t.id)) continue;

    onUpdate(t.id, { theoryStatus: "running" });
    try {
      // Without `force` this returns a stored lesson without generating.
      await api.post("/api/theory", topicFields(lang, t, cfg), THEORY_TIMEOUT);
      onUpdate(t.id, { theoryStatus: "done" });
    } catch (e) {
      console.warn(`Theory lesson failed for ${t.id}`, e);
      onUpdate(t.id, { theoryStatus: "error" });
    }
    if (cancelled()) return;

    if (t.writing_system) {
      onUpdate(t.id, { exerciseStatus: "done" });
      continue;
    }

    onUpdate(t.id, { exerciseStatus: "running" });
    try {
      const wait = () => waitForFill({
        lang, topicId: t.id, cancelled, interval,
        onCount: (exerciseCount) => onUpdate(t.id, { exerciseCount }),
      });
      // Also waits out a fill already going for this topic, so the shortfall is exact.
      let count = await wait();
      if (cancelled()) return;
      let failed = false;
      if (count < EXERCISE_BULK_TARGET) {
        const before = count;
        const res = await requestExercises(lang, t, cfg, EXERCISE_BULK_TARGET - count);
        onUpdate(t.id, { exerciseTarget: res.new_target });
        count = await wait();
        if (cancelled()) return;
        // The backend swallows generation errors, so no gain is the only sign of them.
        failed = count <= before;
      }
      onUpdate(t.id, { exerciseStatus: failed ? "error" : "done", exerciseCount: count });
    } catch (e) {
      console.warn(`Generating exercises failed for ${t.id}`, e);
      onUpdate(t.id, { exerciseStatus: "error" });
    }
  }
}

// ── The app's one bulk run ────────────────────────────────────────────────────
// Kept outside the views, so a run can be seen and cancelled after leaving the page.

let bulkRun = null;   // {lang, running, cancelling, cancelled, topics} | null
let activeRun = null; // identifies the loop allowed to write to bulkRun
const listeners = new Set();

const publish = (next) => {
  bulkRun = next;
  listeners.forEach(listener => listener());
};

export const getBulkRun = () => bulkRun;

export function subscribeBulk(listener) {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/** Start a run and publish its progress. Does nothing while another is running. */
export async function startBulk({ lang, topics, cfg, wipe }) {
  if (bulkRun?.running) return;
  const self = activeRun = { cancel: false };
  const update = (patch) => { if (activeRun === self) publish({ ...bulkRun, ...patch }); };

  publish({
    lang, running: true, cancelling: false, cancelled: false,
    topics: topics.map(t => ({
      ...t, theoryStatus: "pending", exerciseStatus: "pending",
      exerciseCount: 0, exerciseTarget: EXERCISE_BULK_TARGET,
    })),
  });
  try {
    await runBulk({
      lang, topics, cfg, wipe,
      cancelled: () => self.cancel,
      onUpdate: (topicId, patch) => update({
        topics: bulkRun?.topics.map(t => t.id === topicId ? { ...t, ...patch } : t),
      }),
    });
  } finally {
    update({ running: false, cancelling: false, cancelled: self.cancel });
  }
}

export function cancelBulk() {
  if (!bulkRun?.running) return;
  activeRun.cancel = true;
  publish({ ...bulkRun, cancelling: true });
}

/** Dismiss a finished run. */
export function closeBulk() {
  if (!bulkRun?.running) publish(null);
}

/** Cancel and forget any run; for tests. */
export function resetBulk() {
  if (activeRun) activeRun.cancel = true;
  activeRun = null;
  publish(null);
}
