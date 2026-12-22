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
 * A failed topic is reported through onUpdate and does not stop the run.
 */
export async function runBulk({ lang, topics, cfg, wipe, onUpdate, cancelled, interval }) {
  if (wipe) {
    for (const t of topics) {
      if (cancelled()) return;
      await api.del(`/api/cache/${lang}/${t.id}`).catch(() => {});
      await api.del(`/api/theory/${lang}/${t.id}`).catch(() => {});
    }
  }

  for (const t of topics) {
    if (cancelled()) return;

    onUpdate(t.id, { theoryStatus: "running" });
    try {
      // Without `force` this returns a stored lesson without generating.
      await api.post("/api/theory", topicFields(lang, t, cfg), THEORY_TIMEOUT);
      onUpdate(t.id, { theoryStatus: "done" });
    } catch {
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
      if (count < EXERCISE_BULK_TARGET) {
        const res = await requestExercises(lang, t, cfg, EXERCISE_BULK_TARGET - count);
        onUpdate(t.id, { exerciseTarget: res.new_target });
        count = await wait();
        if (cancelled()) return;
      }
      onUpdate(t.id, { exerciseStatus: count > 0 ? "done" : "error", exerciseCount: count });
    } catch {
      onUpdate(t.id, { exerciseStatus: "error" });
    }
  }
}
