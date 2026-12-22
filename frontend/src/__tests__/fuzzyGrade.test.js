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

  // Escaped, because an editor can turn them into straight ones without anyone noticing.
  it.each(["'", '"', "\u2018", "\u2019", "\u201A", "\u201B", "\u201C", "\u201D", "\u201E", "\u201F", "\u00AB", "\u00BB"])(
    "strips the quote or apostrophe %s", (mark) => {
      expect(norm(`l${mark}eau`)).toBe("leau");
    });

  it.each(["¿", "¡", "…", "。", "、", "，", "！", "？", "：", "；"])("strips the mark %s", (mark) => {
    expect(norm(`${mark}dónde${mark}`)).toBe("dónde");
  });

  it("treats an accent stored as a separate character like the usual one", () => {
    expect(norm("habri\u0301a")).toBe("habr\u00EDa");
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

  it.each([
    ["spriche", "spricht"],          // 86% similar
    ["habrías", "habría"],           // another person
    ["habria", "habría"],            // missing accent
    ["hubiéramos ido", "hubiéremos ido"],
  ])("grades one wrong letter as close, however long the answer: %s for %s", (typed, right) => {
    expect(fuzzyGrade(typed, right, "fill_blank").grade).toBe("close");
  });

  it("grades moderately similar string as close (from 0.55)", () => {
    // 'lernen' vs 'lernt' → dist=2, len=6, sim=0.667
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

describe("fuzzyGrade – curly quotes, as the iPhone keyboard types them", () => {
  const curly = (text) => text.replaceAll("'", "\u2019");

  it.each(["l'", "d'eau", "l'ami", "qu'il", "aujourd'hui"])("%s", (french) => {
    const same = { grade: "correct", similarity: 1 };
    expect(fuzzyGrade(curly(french), french, "fill_blank")).toEqual(same);
    expect(fuzzyGrade(french, curly(french), "fill_blank")).toEqual(same);   // the model stored a curly one
    expect(fuzzyGrade(curly(french), curly(french), "fill_blank")).toEqual(same);
  });

  it("double quotes", () => {
    expect(fuzzyGrade("\u201Cs\u00ED\u201D", '"s\u00ED"', "fill_blank").similarity).toBe(1);
    expect(fuzzyGrade('"ja"', "\u201Eja\u201C", "fill_blank").similarity).toBe(1);
  });
});

describe("fuzzyGrade – translation", () => {
  it("treats translation like fill_blank for grading", () => {
    const { grade } = fuzzyGrade("Ich liebe Sprachen.", "Ich liebe Sprachen.", "translation");
    expect(grade).toBe("correct");
  });
});
