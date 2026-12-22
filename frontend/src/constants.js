export const MLX_MODELS = [
  "mlx-community/gemma-4-26B-A4B-it-qat-mxfp8",
  "mlx-community/gemma-4-31B-it-qat-8bit",
];
export const DEFAULT_MODEL = MLX_MODELS[0];

export const LEVELS = ["A1", "A2", "B1", "B2", "C1", "C2"];

export const LEVEL_INFO = {
  A1: { label: "Beginner",     color: "#4fc3b0" },
  A2: { label: "Elementary",   color: "#52c97a" },
  B1: { label: "Intermediate", color: "#e8b84b" },
  B2: { label: "Upper-Int.",   color: "#f09040" },
  C1: { label: "Advanced",     color: "#e8535a" },
  C2: { label: "Mastery",      color: "#a855f7" },
};

export const LANGS = {
  es: { name: "Spanish",              flag: "🇪🇸", script: "latin" },
  fr: { name: "French",               flag: "🇫🇷", script: "latin" },
  de: { name: "German",               flag: "🇩🇪", script: "latin" },
  pt: { name: "Portuguese",           flag: "🇵🇹", script: "latin" },
  zh: { name: "Chinese (Simplified)", flag: "🇨🇳", script: "logographic" },
  ja: { name: "Japanese",             flag: "🇯🇵", script: "syllabic" },
  ko: { name: "Korean",               flag: "🇰🇷", script: "hangul" },
  ru: { name: "Russian",              flag: "🇷🇺", script: "cyrillic" },
};

export const NATIVE_LANGS = {
  en: "English", fr: "French",  de: "German",
  es: "Spanish", pt: "Portuguese", ru: "Russian",
  zh: "Chinese", ja: "Japanese", ko: "Korean",
};

// Shown on the phone
export const STORAGE_UNREADABLE = "This phone's storage could not be read.";
export const LESSON_MISSING = "This lesson isn't on this phone yet.";

export const ALL_TYPES = [
  { id: "multiple_choice", label: "Multiple Choice",    icon: "◉" },
  { id: "fill_blank",      label: "Fill in the Blank",  icon: "▭" },
  { id: "correction",      label: "Sentence Correction", icon: "✎" },
  { id: "translation",     label: "Translation",         icon: "⇄" },
];

export const SELF_GRADE_TYPES = ["correction", "translation"];

export const XP_BASE = 10;
export const XP_STREAK_BONUS = 5;

export const GRADE_THRESHOLDS = { S: 90, A: 75, B: 60, C: 45 };

export const API_TIMEOUT    = 300_000_000;   // ms — default for all API calls
export const THEORY_TIMEOUT = 3_600_000;    // ms (1 hour) — theory generation on large models can be slow

export const EXERCISE_BULK_TARGET = 50;    // per-topic target of the bulk generation buttons
