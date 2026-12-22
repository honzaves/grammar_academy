/**
 * The phone's rules, without storage or network. `pickExercise` and `overlay` repeat what the
 * Mac does (routes/exercises.py, store.py), because the phone has to do it alone. Except for
 * `last_played`: nothing shows it, so it is just the UTC time of the last result.
 */

const LEAST_USED = 20;
const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** Results in the order they were recorded; the outbox is keyed by random ids. */
export const inOrder = (outbox) =>
  [...outbox].sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

/** One of the 20 least used exercises not seen yet, or null. `uses`: exercise id → count. */
export function pickExercise(exercises, uses, seenIds, random = Math.random) {
  const seen = new Set(seenIds);
  const candidates = exercises
    .filter(exercise => !seen.has(exercise.id))
    .map(exercise => ({ exercise, uses: uses[exercise.id] ?? 0, tie: random() }))
    .sort((a, b) => a.uses - b.uses || a.tie - b.tie)
    .slice(0, LEAST_USED);
  return candidates.length ? candidates[Math.floor(random() * candidates.length)].exercise : null;
}

/** The state last synced plus the results the Mac hasn't confirmed: what the phone shows. */
export function overlay(state, outbox) {
  const progress = { ...state?.progress };
  const xp = { ...state?.xp };
  for (const { lang, topic_id, correct, streak, xp: earned, at } of inOrder(outbox)) {
    const old = progress[lang]?.[topic_id];
    // A first attempt that is wrong stores no streak; a later one counts it either way.
    const best_streak = old ? Math.max(old.best_streak, streak) : correct ? streak : 0;
    progress[lang] = {
      ...progress[lang],
      [topic_id]: {
        attempts: (old?.attempts ?? 0) + 1,
        correct: (old?.correct ?? 0) + (correct ? 1 : 0),
        best_streak,
        last_played: at,
      },
    };
    xp[lang] = (xp[lang] ?? 0) + earned;
  }
  return { progress, xp };
}

/** "1 exercise", "3 exercises" */
export const count = (n, noun) => `${n} ${noun}${n === 1 ? "" : "s"}`;

/** `status` in words, for the home and settings screens. */
export function describeCopy({ exercises, lessons, syncedAt, waiting, reachable }) {
  if (syncedAt === null) {
    return "Open this once with the Mac running to download your exercises."
      + (reachable === false ? " The Mac is not reachable right now." : "");
  }
  const date = new Date(syncedAt);
  return [
    `${count(exercises, "exercise")}, ${count(lessons, "lesson")}`,
    `synced ${date.getDate()} ${MONTHS[date.getMonth()]}`,
    waiting > 0 && `${count(waiting, "result")} waiting`,
    reachable === false && "Mac not reachable",
  ].filter(Boolean).join(" · ");
}
