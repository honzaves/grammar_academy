/**
 * Unit tests for the constants module.
 * Imports from the post-refactor module path.
 */
import { describe, it, expect } from "vitest";
import {
  LEVELS,
  LEVEL_INFO,
  LANGS,
  NATIVE_LANGS,
  ALL_TYPES,
  SELF_GRADE_TYPES,
} from "../constants";

describe("LEVELS", () => {
  it("contains all six CEFR levels", () => {
    expect(LEVELS).toEqual(["A1", "A2", "B1", "B2", "C1", "C2"]);
  });
});

describe("LEVEL_INFO", () => {
  it("has an entry for every level", () => {
    for (const lv of ["A1", "A2", "B1", "B2", "C1", "C2"]) {
      expect(LEVEL_INFO[lv]).toBeDefined();
      expect(LEVEL_INFO[lv].label).toBeTruthy();
      expect(LEVEL_INFO[lv].color).toMatch(/^#/);
    }
  });
});

describe("LANGS", () => {
  it("contains the eight supported languages", () => {
    for (const code of ["es", "fr", "de", "pt", "zh", "ja", "ko", "ru"]) {
      expect(LANGS[code]).toBeDefined();
      expect(LANGS[code].name).toBeTruthy();
      expect(LANGS[code].flag).toBeTruthy();
    }
  });

  it("every entry has a script field", () => {
    for (const code of Object.keys(LANGS)) {
      expect(LANGS[code].script).toBeTruthy();
    }
  });
});

describe("NATIVE_LANGS", () => {
  it("includes English", () => {
    expect(NATIVE_LANGS["en"]).toBe("English");
  });

  it("has at least 5 entries", () => {
    expect(Object.keys(NATIVE_LANGS).length).toBeGreaterThanOrEqual(5);
  });
});

describe("ALL_TYPES", () => {
  it("contains the four exercise types", () => {
    const ids = ALL_TYPES.map((t) => t.id);
    expect(ids).toContain("multiple_choice");
    expect(ids).toContain("fill_blank");
    expect(ids).toContain("correction");
    expect(ids).toContain("translation");
  });

  it("every type has id, label, and icon", () => {
    for (const t of ALL_TYPES) {
      expect(t.id).toBeTruthy();
      expect(t.label).toBeTruthy();
      expect(t.icon).toBeTruthy();
    }
  });
});

describe("SELF_GRADE_TYPES", () => {
  it("contains correction and translation", () => {
    expect(SELF_GRADE_TYPES).toContain("correction");
    expect(SELF_GRADE_TYPES).toContain("translation");
  });

  it("does NOT contain multiple_choice or fill_blank", () => {
    expect(SELF_GRADE_TYPES).not.toContain("multiple_choice");
    expect(SELF_GRADE_TYPES).not.toContain("fill_blank");
  });
});
