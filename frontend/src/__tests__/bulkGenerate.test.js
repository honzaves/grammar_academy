/**
 * The bulk generation loop against a fake backend. `interval: 0` so polls are instant.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { runBulk, waitForFill } from "../utils/bulkGenerate";

const CFG = { model: "m", nativeLang: "en", types: ["fill_blank"] };
const topic = (id, extra = {}) => ({ id, title: `T ${id}`, desc: "d", level: "A1", ...extra });

let calls;    // ["METHOD url", body]
let cached;   // topic id -> exercise count
let status;   // (topicId) => {running, cached} | throws
let failDelete;   // urls whose DELETE answers 500
let warn;

const ok = (body) => Promise.resolve({ ok: true, statusText: "OK", json: () => Promise.resolve(body) });

beforeEach(() => {
  calls = [];
  cached = {};
  failDelete = [];
  warn = vi.spyOn(console, "warn").mockImplementation(() => {});
  status = (id) => ({ running: false, cached: cached[id] ?? 0 });
  global.fetch = vi.fn((url, opts = {}) => {
    const method = opts.method || "GET";
    const body = opts.body ? JSON.parse(opts.body) : undefined;
    calls.push([`${method} ${url}`, body]);
    if (method === "GET") {
      try { return ok(status(url.split("/").pop())); }
      catch (e) { return Promise.reject(e); }
    }
    if (method === "DELETE") {
      if (failDelete.includes(url)) {
        return Promise.resolve({ ok: false, statusText: "Server Error", json: () => Promise.resolve({ detail: "x" }) });
      }
      if (url.startsWith("/api/cache/")) delete cached[url.split("/").pop()];
      return ok({ ok: true });
    }
    if (url === "/api/pregenerate") {
      const current = cached[body.topic_id] ?? 0;
      cached[body.topic_id] = current + body.count;
      return ok({ ok: true, current, new_target: current + body.count });
    }
    return ok({});
  });
});

afterEach(() => vi.restoreAllMocks());

const urls = () => calls.map(c => c[0]);
const posts = (url) => calls.filter(c => c[0] === `POST ${url}`).map(c => c[1]);

async function run(topics, extra = {}) {
  const state = {};
  await runBulk({
    lang: "es", topics, cfg: CFG, wipe: false, interval: 0,
    onUpdate: (id, patch) => { state[id] = { ...state[id], ...patch }; },
    cancelled: () => false,
    ...extra,
  });
  return state;
}

describe("runBulk", () => {
  it("generate missing deletes nothing and asks only for the shortfall", async () => {
    cached.a = 12;
    const state = await run([topic("a")]);
    expect(urls().filter(u => u.startsWith("DELETE"))).toEqual([]);
    expect(posts("/api/theory")[0]).not.toHaveProperty("force");
    expect(posts("/api/pregenerate")[0]).toMatchObject({ topic_id: "a", count: 38 });
    expect(state.a).toMatchObject({ theoryStatus: "done", exerciseStatus: "done", exerciseCount: 50 });
  });

  it("skips generation for a full topic", async () => {
    cached.a = 50;
    const state = await run([topic("a")]);
    expect(posts("/api/pregenerate")).toEqual([]);
    expect(state.a).toMatchObject({ exerciseStatus: "done", exerciseCount: 50 });
  });

  it("script topics get a lesson and no exercises", async () => {
    const state = await run([topic("a", { writing_system: true })]);
    expect(urls()).toEqual(["POST /api/theory"]);
    expect(state.a).toMatchObject({ theoryStatus: "done", exerciseStatus: "done" });
  });

  it("reset deletes first, then asks for 50", async () => {
    cached = { a: 12, b: 50 };
    await run([topic("a"), topic("b")], { wipe: true });
    expect(urls().slice(0, 4)).toEqual([
      "DELETE /api/cache/es/a", "DELETE /api/theory/es/a",
      "DELETE /api/cache/es/b", "DELETE /api/theory/es/b",
    ]);
    expect(urls().slice(4).some(u => u.startsWith("DELETE"))).toBe(false);
    expect(posts("/api/pregenerate").map(b => b.count)).toEqual([50, 50]);
  });

  it("waits while the fill is running even if the count stands still", async () => {
    let polls = 0;
    status = () => {
      if (!posts("/api/pregenerate").length) return { running: false, cached: 0 };
      polls++;
      return polls <= 20 ? { running: true, cached: 3 } : { running: false, cached: 7 };
    };
    const state = await run([topic("a")]);
    expect(polls).toBe(21);
    expect(state.a).toMatchObject({ exerciseStatus: "done", exerciseCount: 7 });
  });

  it.each([0, 12])("marks a topic failed when its fill adds nothing to %i", async (n) => {
    status = () => ({ running: false, cached: n });
    const state = await run([topic("a")]);
    expect(state.a).toMatchObject({ exerciseStatus: "error", exerciseCount: n });
  });

  it("marks a topic done with its real count when its fill stops short", async () => {
    status = () => ({ running: false, cached: posts("/api/pregenerate").length ? 30 : 12 });
    const state = await run([topic("a")]);
    expect(state.a).toMatchObject({ exerciseStatus: "done", exerciseCount: 30 });
  });

  it.each(["/api/cache/es/a", "/api/theory/es/a"])(
    "reset marks a topic failed when DELETE %s fails, and goes on", async (url) => {
      cached = { a: 50, b: 50 };
      failDelete = [url];
      const state = await run([topic("a"), topic("b")], { wipe: true });
      expect(state.a).toMatchObject({ theoryStatus: "error", exerciseStatus: "error", deleteFailed: true });
      expect(posts("/api/theory").map(p => p.topic_id)).toEqual(["b"]);
      expect(posts("/api/pregenerate").map(p => p.topic_id)).toEqual(["b"]);
      expect(state.b.exerciseStatus).toBe("done");
      expect(warn).toHaveBeenCalledWith(expect.stringContaining("a"), expect.any(Error));
    });

  it("marks the topic failed after 5 failed status checks in a row", async () => {
    let failed = 0;
    status = (id) => {
      if (id === "a") { failed++; throw new Error("down"); }
      return { running: false, cached: cached[id] ?? 0 };
    };
    const state = await run([topic("a"), topic("b")]);
    expect(failed).toBe(5);
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("exercises"), expect.any(Error));
    expect(state.a.exerciseStatus).toBe("error");
    expect(state.b.exerciseStatus).toBe("done");
  });

  it("still generates exercises when the lesson fails", async () => {
    const realFetch = global.fetch;
    global.fetch = vi.fn((url, opts) =>
      url === "/api/theory" ? Promise.reject(new Error("bad lesson")) : realFetch(url, opts));
    const state = await run([topic("a")]);
    expect(state.a).toMatchObject({ theoryStatus: "error", exerciseStatus: "done" });
    expect(warn).toHaveBeenCalledWith(expect.stringContaining("lesson"), expect.any(Error));
  });

  it("cancel stops before the next topic", async () => {
    let stop = false;
    await run([topic("a"), topic("b")], {
      onUpdate: (id, patch) => { if (patch.exerciseStatus === "done") stop = true; },
      cancelled: () => stop,
    });
    expect(posts("/api/theory").map(b => b.topic_id)).toEqual(["a"]);
  });

  it("cancel during a fill marks the topic neither done nor failed", async () => {
    let stop = false;
    status = () => {
      if (!posts("/api/pregenerate").length) return { running: false, cached: 0 };
      stop = true;
      return { running: true, cached: 0 };
    };
    const state = await run([topic("a")], { cancelled: () => stop });
    expect(["done", "error"]).not.toContain(state.a.exerciseStatus);
  });
});

describe("waitForFill", () => {
  it("forgets failures after a successful check", async () => {
    let n = 0;
    status = () => {
      n++;
      if (n === 10) return { running: false, cached: 4 };
      if (n === 5) return { running: true, cached: 2 };
      throw new Error("blip");
    };
    await expect(waitForFill({ lang: "es", topicId: "a", interval: 0 })).resolves.toBe(4);
  });
});
