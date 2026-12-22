/** The app's data on the Mac: every call goes to the API. */
import api from "../api";
import { NATIVE_LANGS, THEORY_TIMEOUT } from "../constants";

const topicFields = ({ lang, level, topic, nativeLang, model }) => ({
  lang, level,
  topic_id: topic.id, topic_title: topic.title, topic_desc: topic.desc,
  native_lang: NATIVE_LANGS[nativeLang] || "English",
  model,
});

export const serverData = {
  phone: false,

  start: () => () => {},

  /**
   * Call `listener` whenever the tab becomes visible again: the phone may have synced
   * meanwhile. Returns a function that stops it.
   */
  subscribe(listener) {
    const onVisible = () => { if (document.visibilityState === "visible") listener(); };
    document.addEventListener("visibilitychange", onVisible);
    return () => document.removeEventListener("visibilitychange", onVisible);
  },

  /**
   * Never rejects: what could not be loaded is null. `ok` is the health check.
   * `canGenerate`: whether to show the generate buttons (GENERATE_BUTTONS in backend/config.py).
   */
  async load() {
    const get = (url) => api.get(url).catch(() => null);
    const [health, progress, xp, settings] = await Promise.all([
      get("/api/health"),
      get("/api/progress"),
      get("/api/xp"),
      get("/api/settings"),
    ]);
    return {
      ok: health !== null, canGenerate: health?.generate_buttons === true,
      progress, xp, settings, status: null,
    };
  },

  nextExercise: ({ lang, level, topic, cfg, seenIds }) =>
    api.post("/api/exercise", {
      ...topicFields({ lang, level, topic, nativeLang: cfg.nativeLang, model: cfg.model }),
      exercise_types: cfg.types?.length ? cfg.types : ["multiple_choice"],
      exclude_ids: seenIds,
    }),

  theory: ({ force, ...request }) =>
    api.post("/api/theory", { ...topicFields(request), force }, THEORY_TIMEOUT),

  async record({ lang, topicId, correct, streak, xp }) {
    // Sent together: one failing does not stop the other.
    await Promise.all([
      api.post("/api/progress", { lang, topic_id: topicId, correct, streak }),
      xp > 0 && api.post("/api/xp", { lang, amount: xp }),
    ]);
  },

  async saveSettings(cfg) {
    await api.post("/api/settings", { data: cfg });
  },
};
