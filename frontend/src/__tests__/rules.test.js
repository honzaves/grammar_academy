/**
 * The phone's pure rules: what to serve next, what progress to show, how to describe the copy.
 */
import { describe, it, expect } from "vitest";
import attemptCases from "../../../backend/tests/attempt_cases.json";
import { describeCopy, overlay, pickExercise } from "../data/rules";

// ── overlay ───────────────────────────────────────────────────────────────────

const result = (over = {}) => ({
  id: "r", lang: "es", topic_id: "t1", exercise_id: 1, correct: true, streak: 1, xp: 10,
  at: "2026-12-22T10:00:00.000Z", ...over,
});
const minute = (n) => new Date(Date.UTC(2026, 11, 22, 10, n)).toISOString();

describe("overlay", () => {
  it("matches the Mac for every shared attempt case", () => {
    expect(attemptCases.length).toBeGreaterThan(0);
    for (const { name, before, attempts, after } of attemptCases) {
      const state = { progress: before ? { es: { t1: before } } : {}, xp: {} };
      const outbox = attempts.map((a, i) => result({ ...a, id: `r${i}`, at: minute(i) }));
      expect(overlay(state, outbox).progress.es.t1, name).toMatchObject(after);
    }
  });

  it("applies results in the order they were recorded, not the order they are stored", () => {
    const wrongFirst = result({ id: "b", correct: false, streak: 4, xp: 0, at: minute(1) });
    const thenRight = result({ id: "a", correct: true, streak: 1, at: minute(2) });
    expect(overlay({ progress: {}, xp: {} }, [thenRight, wrongFirst]).progress.es.t1)
      .toMatchObject({ attempts: 2, correct: 1, best_streak: 1 });
  });

  it("adds XP per language, next to what is there", () => {
    const state = { progress: { fr: { x: { attempts: 1, correct: 1, best_streak: 1 } } }, xp: { es: 100, fr: 5 } };
    const out = overlay(state, [result({ xp: 10 }), result({ id: "s", xp: 15 }), result({ id: "u", lang: "de", xp: 0 })]);
    expect(out.xp).toEqual({ es: 125, fr: 5, de: 0 });
    expect(out.progress.fr).toEqual(state.progress.fr);
  });

  it("does not change its inputs", () => {
    const state = { progress: { es: { t1: { attempts: 1, correct: 1, best_streak: 1 } } }, xp: { es: 10 } };
    const outbox = [result({ id: "b", at: minute(2) }), result({ id: "a", at: minute(1) })];
    const before = structuredClone({ state, outbox });
    overlay(state, outbox);
    expect({ state, outbox }).toEqual(before);
  });

  it("works before anything has been synced", () => {
    expect(overlay(undefined, [])).toEqual({ progress: {}, xp: {} });
    expect(overlay(undefined, [result()]).xp).toEqual({ es: 10 });
  });
});

// ── pickExercise ──────────────────────────────────────────────────────────────

const exercises = (n) => Array.from({ length: n }, (_, i) => ({ id: i }));
const usesOf = (list, uses) => Object.fromEntries(list.map(e => [String(e.id), uses(e.id)]));
const picks = (list, uses, seen) =>
  new Set(Array.from({ length: 1000 }, () => pickExercise(list, uses, seen)?.id));
// Every value of the final draw, so that both ends of the 20 are reached.
const eachDraw = (list, uses) =>
  new Set(Array.from({ length: 100 }, (_, i) => pickExercise(list, uses, [], () => i / 100).id));

describe("pickExercise", () => {
  it("never picks a seen exercise", () => {
    expect(picks(exercises(5), {}, [0, 2, 4])).toEqual(new Set([1, 3]));
  });

  it("picks among the 20 least used", () => {
    const list = exercises(25);
    const picked = eachDraw(list, usesOf(list, id => id));
    expect([...picked].sort((a, b) => a - b)).toEqual(exercises(20).map(e => e.id));
  });

  it("chooses the 20 at random among equally used exercises", () => {
    // Always taking the first 20 stored would never serve the last five.
    expect(picks(exercises(25), {}, []).size).toBe(25);
  });

  it("counts an exercise without a use count as never used", () => {
    const list = exercises(25);
    const picked = eachDraw(list, usesOf(list.slice(0, 20), () => 3));
    expect([20, 21, 22, 23, 24].filter(id => !picked.has(id))).toEqual([]);
  });

  it("returns null when nothing is left", () => {
    expect(pickExercise(exercises(2), {}, [0, 1])).toBeNull();
    expect(pickExercise([], {}, [])).toBeNull();
  });
});

// ── describeCopy ──────────────────────────────────────────────────────────────

describe("describeCopy", () => {
  const status = (over = {}) => ({
    exercises: 279, lessons: 8, waiting: 3, reachable: true,
    syncedAt: new Date(2026, 11, 22, 0, 5).getTime(),    // local time, just after midnight
    ...over,
  });

  it("describes the copy", () => {
    expect(describeCopy(status())).toBe("279 exercises, 8 lessons · synced 22 Dec · 3 results waiting");
    expect(describeCopy(status({ exercises: 1, lessons: 1, waiting: 1 })))
      .toBe("1 exercise, 1 lesson · synced 22 Dec · 1 result waiting");
    expect(describeCopy(status({ waiting: 0 }))).toBe("279 exercises, 8 lessons · synced 22 Dec");
    expect(describeCopy(status({ exercises: 0, lessons: 0, waiting: 0 }))).toBe("0 exercises, 0 lessons · synced 22 Dec");
  });

  it("says when the Mac could not be reached, but not before trying", () => {
    expect(describeCopy(status({ waiting: 0, reachable: false })))
      .toBe("279 exercises, 8 lessons · synced 22 Dec · Mac not reachable");
    expect(describeCopy(status({ reachable: false })))
      .toBe("279 exercises, 8 lessons · synced 22 Dec · 3 results waiting · Mac not reachable");
    expect(describeCopy(status({ waiting: 0, reachable: null }))).toBe("279 exercises, 8 lessons · synced 22 Dec");
  });

  it("says how to download before the first sync", () => {
    const text = "Open this once with the Mac running to download your exercises.";
    expect(describeCopy(status({ syncedAt: null }))).toBe(text);
    expect(describeCopy(status({ syncedAt: null, reachable: null }))).toBe(text);
    expect(describeCopy(status({ syncedAt: null, reachable: false }))).toBe(`${text} The Mac is not reachable right now.`);
  });

  it("names the month in three English letters", () => {
    expect(describeCopy(status({ waiting: 0, syncedAt: new Date(2026, 8, 3).getTime() }))).toMatch(/synced 3 Sep$/);
  });
});
