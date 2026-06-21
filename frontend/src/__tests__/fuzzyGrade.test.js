/**
 * Unit tests for the fuzzyGrade utility.
 * These import from the post-refactor module path.
 * Run: npx vitest run
 */
import { describe, it, expect } from "vitest";
import { fuzzyGrade, levenshtein, norm } from "../utils/fuzzyGrade";

// ── levenshtein ───────────────────────────────────────────────────────────────

describe("levenshtein", () => {
  it("returns 0 for identical strings", () => {
    expect(levenshtein("abc", "abc")).toBe(0);
  });

  it("handles empty string on left", () => {
    expect(levenshtein("", "abc")).toBe(3);
  });

  it("handles empty string on right", () => {
    expect(levenshtein("abc", "")).toBe(3);
  });

  it("counts a single substitution", () => {
    expect(levenshtein("cat", "bat")).toBe(1);
  });

  it("counts a single insertion", () => {
    expect(levenshtein("cat", "cats")).toBe(1);
  });

  it("counts a single deletion", () => {
    expect(levenshtein("cats", "cat")).toBe(1);
  });

  it("is symmetric", () => {
    expect(levenshtein("kitten", "sitting")).toBe(levenshtein("sitting", "kitten"));
  });
});

// ── norm ──────────────────────────────────────────────────────────────────────

describe("norm", () => {
  it("trims whitespace", () => {
    expect(norm("  hello  ")).toBe("hello");
  });

  it("lowercases input", () => {
    expect(norm("HELLO")).toBe("hello");
  });

  it("strips common punctuation", () => {
    expect(norm("hello, world!")).toBe("hello world");
  });

  it("collapses inner whitespace", () => {
    expect(norm("too  many   spaces")).toBe("too many spaces");
  });

  it("handles empty string", () => {
    expect(norm("")).toBe("");
  });
});

// ── fuzzyGrade ────────────────────────────────────────────────────────────────

describe("fuzzyGrade – multiple_choice", () => {
  it("grades correct when letters match", () => {
    const { grade } = fuzzyGrade("B", "B", "multiple_choice");
    expect(grade).toBe("correct");
  });

  it("grades correct when full option text matches first letter", () => {
    const { grade } = fuzzyGrade("A", "a", "multiple_choice");
    expect(grade).toBe("correct");
  });

  it("grades wrong on letter mismatch", () => {
    const { grade } = fuzzyGrade("A", "C", "multiple_choice");
    expect(grade).toBe("wrong");
  });
});

describe("fuzzyGrade – fill_blank / correction", () => {
  it("grades exact match as correct", () => {
    const { grade } = fuzzyGrade("spricht", "spricht", "fill_blank");
    expect(grade).toBe("correct");
  });

  it("grades case-insensitive match as correct", () => {
    const { grade } = fuzzyGrade("Spricht", "spricht", "fill_blank");
    expect(grade).toBe("correct");
  });

  it("grades very similar string as correct (≥0.85 similarity)", () => {
    // 'spricht' vs 'spriche' is one char off in 7 → sim = 1 - 1/7 ≈ 0.857
    const { grade } = fuzzyGrade("spriche", "spricht", "fill_blank");
    expect(grade).toBe("correct");
  });

  it("grades moderately similar string as close (0.55–0.84)", () => {
    // 'habe' vs 'haben' → dist=1, len=5, sim=0.8 — actually correct threshold
    // Use strings with sim clearly in (0.55, 0.85) range
    // 'abc' vs 'axyz' → dist=3, len=4, sim=0.25 → wrong
    // 'lernen' vs 'lernt' → dist=2, len=6, sim=0.667 → close
    const { grade } = fuzzyGrade("lernen", "lernt", "fill_blank");
    expect(grade).toBe("close");
  });

  it("grades very different string as wrong", () => {
    const { grade } = fuzzyGrade("banana", "spricht", "fill_blank");
    expect(grade).toBe("wrong");
  });

  it("returns similarity score for non-multiple-choice", () => {
    const result = fuzzyGrade("spricht", "spricht", "fill_blank");
    expect(result.similarity).toBe(1);
  });
});

describe("fuzzyGrade – translation", () => {
  it("treats translation like fill_blank for grading", () => {
    const { grade } = fuzzyGrade("Ich liebe Sprachen.", "Ich liebe Sprachen.", "translation");
    expect(grade).toBe("correct");
  });
});
