/**
 * The Mac's data: the same requests App and TheoryPanel have always made. Also which of the
 * two implementations is used where.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { getData } from "../data/index";
import { isLocalhost, isPhoneMode } from "../data/mode";
import { phoneData } from "../data/phone";
import { serverData } from "../data/server";
import { API_TIMEOUT, THEORY_TIMEOUT } from "../constants";

const TOPIC = { id: "es_a1_1", title: "Ser/Estar", desc: "To be" };

let failing;    // urls that fail
let timeout;

beforeEach(() => {
  failing = [];
  timeout = vi.spyOn(AbortSignal, "timeout");
  global.fetch = vi.fn((url) => failing.includes(url)
    ? Promise.resolve({ ok: false, statusText: "Server Error", json: () => Promise.resolve({}) })
    : Promise.resolve({ ok: true, statusText: "OK", json: () => Promise.resolve({ from: url }) }));
});

afterEach(() => {
  vi.restoreAllMocks();
  history.replaceState({}, "", "/");
});

/** The requests made, as [url, body]. */
const posts = () => fetch.mock.calls.map(([url, { method, body }]) => {
  expect(method).toBe("POST");
  return [url, JSON.parse(body)];
});

describe("mode", () => {
  const at = (url) => new URL(url);

  it("knows the Mac's own addresses", () => {
    for (const url of ["http://localhost:8001/", "http://127.0.0.1:8001/", "http://[::1]:8001/"]) {
      expect(isLocalhost(at(url)), url).toBe(true);
      expect(isPhoneMode(at(url)), url).toBe(false);
    }
  });

  it("is phone mode anywhere else, and on the Mac with ?phone=1", () => {
    expect(isPhoneMode(at("https://mac.example.ts.net:8444/"))).toBe(true);
    expect(isPhoneMode(at("http://localhost.example.com/"))).toBe(true);
    expect(isPhoneMode(at("http://localhost:8001/?phone=1"))).toBe(true);
    expect(isPhoneMode(at("http://localhost:8001/?phone=0"))).toBe(false);
  });

  it("getData decides on each call", () => {
    expect(getData()).toBe(serverData);
    history.replaceState({}, "", "/?phone=1");
    expect(getData()).toBe(phoneData);
    expect([serverData.phone, phoneData.phone]).toEqual([false, true]);
  });
});

describe("serverData", () => {
  it("loads health, progress, XP and settings", async () => {
    expect(await serverData.load()).toEqual({
      ok: true, canGenerate: false, progress: { from: "/api/progress" }, xp: { from: "/api/xp" },
      settings: { from: "/api/settings" }, status: null,
    });
    expect(fetch.mock.calls.map(([url]) => url).sort())
      .toEqual(["/api/health", "/api/progress", "/api/settings", "/api/xp"]);
  });

  it("can generate only if the server says so", async () => {
    const answer = async (health) => {
      fetch.mockImplementation(async (url) => new Response(JSON.stringify(url === "/api/health" ? health : {})));
      return (await serverData.load()).canGenerate;
    };
    expect(await answer({ generate_buttons: true })).toBe(true);
    expect(await answer({ generate_buttons: false })).toBe(false);
    expect(await answer({ status: "ok" })).toBe(false);
  });

  it("one failing request does not spoil the others", async () => {
    failing = ["/api/progress", "/api/settings"];
    expect(await serverData.load()).toEqual({
      ok: true, canGenerate: false, progress: null, xp: { from: "/api/xp" }, settings: null, status: null,
    });
    failing = ["/api/health"];
    expect(await serverData.load()).toMatchObject({ ok: false, progress: { from: "/api/progress" } });
  });

  it("asks for an exercise as before", async () => {
    const cfg = { model: "m", nativeLang: "de", types: ["translation"], perSession: 10 };
    const ask = (over) => serverData.nextExercise({ lang: "es", level: "A1", topic: TOPIC, cfg, seenIds: [4, 5], ...over });
    expect(await ask()).toEqual({ from: "/api/exercise" });
    const body = {
      lang: "es", level: "A1", topic_id: "es_a1_1", topic_title: "Ser/Estar", topic_desc: "To be",
      exercise_types: ["translation"], native_lang: "German", model: "m", exclude_ids: [4, 5],
    };
    await ask({ cfg: { ...cfg, types: [], nativeLang: "xx" } });
    expect(posts()).toEqual([
      ["/api/exercise", body],
      ["/api/exercise", { ...body, exercise_types: ["multiple_choice"], native_lang: "English" }],
    ]);
    expect(timeout.mock.calls).toEqual([[API_TIMEOUT], [API_TIMEOUT]]);

    failing = ["/api/exercise"];
    await expect(ask()).rejects.toThrow("Server Error");
  });

  it("asks for a lesson as before", async () => {
    await serverData.theory({ lang: "es", level: "A1", topic: TOPIC, nativeLang: "en", model: "m", force: true });
    expect(posts()).toEqual([["/api/theory", {
      lang: "es", level: "A1", topic_id: "es_a1_1", topic_title: "Ser/Estar", topic_desc: "To be",
      native_lang: "English", model: "m", force: true,
    }]]);
    expect(timeout.mock.calls).toEqual([[THEORY_TIMEOUT]]);
  });

  it("records progress, and XP when there is some", async () => {
    const result = { lang: "es", topicId: "es_a1_1", exerciseId: 3, correct: true, streak: 2, xp: 15 };
    await serverData.record(result);
    await serverData.record({ ...result, correct: false, streak: 0, xp: 0 });
    expect(posts()).toEqual([
      ["/api/progress", { lang: "es", topic_id: "es_a1_1", correct: true, streak: 2 }],
      ["/api/xp", { lang: "es", amount: 15 }],
      ["/api/progress", { lang: "es", topic_id: "es_a1_1", correct: false, streak: 0 }],
    ]);
  });

  it.each(["/api/progress", "/api/xp"])("record rejects when %s fails, and still sends both", async (url) => {
    failing = [url];
    await expect(serverData.record({ lang: "es", topicId: "t", exerciseId: 3, correct: true, streak: 2, xp: 15 }))
      .rejects.toThrow("Server Error");
    expect(posts().map(([u]) => u)).toEqual(["/api/progress", "/api/xp"]);
  });

  it("saves the settings", async () => {
    await serverData.saveSettings({ perSession: 5 });
    expect(posts()).toEqual([["/api/settings", { data: { perSession: 5 } }]]);
  });

  it("has nothing to start", () => {
    serverData.start()();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("calls a subscriber whenever the tab becomes visible, until it is stopped", () => {
    const visibility = vi.spyOn(document, "visibilityState", "get");
    const become = (state) => {
      visibility.mockReturnValue(state);
      document.dispatchEvent(new Event("visibilitychange"));
    };
    const listener = vi.fn();
    const stop = serverData.subscribe(listener);
    expect(listener).not.toHaveBeenCalled();
    become("hidden");
    expect(listener).not.toHaveBeenCalled();
    become("visible");
    expect(listener).toHaveBeenCalledTimes(1);
    become("hidden");
    become("visible");
    expect(listener).toHaveBeenCalledTimes(2);
    stop();
    become("visible");
    expect(listener).toHaveBeenCalledTimes(2);
    expect(fetch).not.toHaveBeenCalled();       // asking is up to the subscriber
  });
});
