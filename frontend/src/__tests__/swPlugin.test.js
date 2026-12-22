// @vitest-environment node
/**
 * The service worker: what the build lists in it, and what the built worker
 * does with that list. The dist folder is a real temporary one.
 */
import { describe, it, expect, beforeEach, afterEach, vi } from "vitest";
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import phoneWorker, { buildWorker } from "../../sw/plugin.js";

const TEMPLATE = readFileSync(resolve(__dirname, "../../sw/worker.js"), "utf8");
const FILES = {
  "index.html": "<html></html>",
  "assets/a.js": "console.log(1)",
  "icons/icon-192.png": "png",
  "manifest.webmanifest": "{}",
};
const LEFT_OUT = {
  "sw.js": "an earlier worker",
  "db-viewer.html": "<html>viewer</html>",
  "assets/dbViewer-1a2b.js": "viewer()",
  ".DS_Store": "junk",
  "icons/.DS_Store": "junk",
};

let dist;
const put = (name, content) => {
  mkdirSync(dirname(join(dist, name)), { recursive: true });
  writeFileSync(join(dist, name), content);
};
const listed = built => JSON.parse(built.match(/const FILES = (\[.*?\]);/s)[1]);
const version = built => built.match(/const VERSION = "([0-9a-f]+)";/)[1];

beforeEach(() => {
  dist = mkdtempSync(join(tmpdir(), "grammar-dist-"));
  Object.entries({ ...FILES, ...LEFT_OUT }).forEach(([name, content]) => put(name, content));
});
afterEach(() => rmSync(dist, { recursive: true, force: true }));

describe("buildWorker", () => {
  it("lists the app's files", () => {
    expect(listed(buildWorker(dist, TEMPLATE))).toEqual(
      ["/", "/assets/a.js", "/icons/icon-192.png", "/manifest.webmanifest"]);
  });

  it("leaves out index.html, sw.js and the DB viewer", () => {
    const list = listed(buildWorker(dist, TEMPLATE));
    ["/index.html", ...Object.keys(LEFT_OUT).map(name => `/${name}`)]
      .forEach(path => expect(list).not.toContain(path));
  });

  it("changes the version when any listed file changes", () => {
    const seen = new Set([version(buildWorker(dist, TEMPLATE))]);
    for (const name of Object.keys(FILES)) {
      put(name, `${FILES[name]} changed`);
      seen.add(version(buildWorker(dist, TEMPLATE)));
    }
    expect(seen.size).toBe(Object.keys(FILES).length + 1);
  });

  it("changes the version when the worker itself changes", () => {
    expect(version(buildWorker(dist, TEMPLATE + "\n// new")))
      .not.toBe(version(buildWorker(dist, TEMPLATE)));
  });

  it("keeps the version when only a left-out file changes", () => {
    const before = buildWorker(dist, TEMPLATE);
    put("db-viewer.html", "another viewer");
    expect(buildWorker(dist, TEMPLATE)).toBe(before);
  });

  it("leaves no placeholder behind", () => {
    const built = buildWorker(dist, TEMPLATE);
    expect(built).not.toContain("__VERSION__");
    expect(built).not.toContain("__PRECACHE__");
  });

  it("is written into the build folder by the plugin", () => {
    rmSync(join(dist, "sw.js"));
    phoneWorker().writeBundle({ dir: dist });
    expect(readFileSync(join(dist, "sw.js"), "utf8")).toBe(buildWorker(dist, TEMPLATE));
  });
});

describe("the built worker", () => {
  const ORIGIN = "https://mac.ts.net:8444";
  let handlers, stores, self, caches, fetch, built;

  class FakeRequest {
    constructor(url, init = {}) {
      this.url = new URL(url, ORIGIN).href;
      this.method = init.method ?? "GET";
      this.mode = init.mode ?? "cors";
      this.cache = init.cache;
    }
  }

  const fire = async (type, event = {}) => {
    let waited;
    handlers[type]({ waitUntil: p => { waited = p; }, ...event });
    await waited;
  };
  /** What the worker answers, or "network" when it leaves the request to the browser. */
  const ask = async (path, init) => {
    let answer = "network";
    handlers.fetch({ request: new FakeRequest(path, init), respondWith: p => { answer = p; } });
    return answer;
  };
  const navigate = path => ask(path, { mode: "navigate" });

  beforeEach(() => {
    handlers = {};
    stores = new Map();
    built = buildWorker(dist, TEMPLATE);
    self = {
      addEventListener: (type, fn) => { handlers[type] = fn; },
      skipWaiting: vi.fn(async () => {}),
    };
    caches = {
      open: async name => {
        if (!stores.has(name)) stores.set(name, new Map());
        const store = stores.get(name);
        return {
          addAll: async requests => {
            const answers = await Promise.all(requests.map(r => fetch(r)));
            if (answers.some(a => !a.ok)) throw new TypeError("Request failed");
            requests.forEach((r, i) => store.set(r.url, answers[i]));
          },
        };
      },
      match: vi.fn(async (path, { cacheName }) => stores.get(cacheName)?.get(new URL(path, ORIGIN).href)),
      keys: async () => [...stores.keys()],
      delete: async name => stores.delete(name),
    };
    fetch = vi.fn(async r => ({ ok: true, from: "mac", url: r.url }));
    new Function("self", "caches", "fetch", "Request", "location", built)(
      self, caches, r => fetch(r), FakeRequest, { origin: ORIGIN });
  });

  const installed = async () => {
    await fire("install");
    fetch.mockClear();
    fetch.mockImplementation(async () => { throw new TypeError("Mac unreachable"); });
  };

  it("stores every listed file, past the browser's cache, then takes over", async () => {
    await fire("install");
    expect([...stores.keys()]).toEqual([`grammar-${version(built)}`]);
    expect(fetch.mock.calls.map(([r]) => [new URL(r.url).pathname, r.cache]))
      .toEqual(listed(built).map(path => [path, "reload"]));
    expect(self.skipWaiting).toHaveBeenCalled();
  });

  it("fails the whole install when one file cannot be fetched", async () => {
    fetch.mockImplementation(async r => ({ ok: !r.url.endsWith("a.js") }));
    await expect(fire("install")).rejects.toThrow();
    expect(self.skipWaiting).not.toHaveBeenCalled();
  });

  it("deletes only other caches of this app", async () => {
    await caches.open("grammar-old");
    await caches.open("someone-elses");
    await fire("install");
    await fire("activate");
    expect([...stores.keys()]).toEqual(["someone-elses", `grammar-${version(built)}`]);
  });

  it("opens the stored app with the Mac unreachable, whatever the query", async () => {
    await installed();
    for (const path of ["/", "/?phone=1", "/index.html"]) {
      expect((await navigate(path)).url).toBe(`${ORIGIN}/`);
    }
    expect((await ask("/assets/a.js")).url).toBe(`${ORIGIN}/assets/a.js`);
    expect(fetch).not.toHaveBeenCalled();
    expect(caches.match).toHaveBeenCalledWith("/", expect.objectContaining({ ignoreVary: true }));
  });

  it("goes to the Mac when the cache has been emptied", async () => {
    await fire("install");
    stores.clear();
    expect((await navigate("/")).from).toBe("mac");
    expect((await ask("/assets/a.js")).from).toBe("mac");
    expect(stores.size).toBe(0);
  });

  it("goes to the Mac when the cache cannot be read", async () => {
    caches.match.mockRejectedValue(new Error("storage"));
    expect((await navigate("/")).from).toBe("mac");
  });

  it.each([
    ["/api/offline/content", {}],
    ["/api/offline/sync", { method: "POST" }],
    ["/db-viewer.html", { mode: "navigate" }],
    ["/assets/dbViewer-1a2b.js", {}],
    ["/sw.js", {}],
    ["/assets/a.js", { method: "HEAD" }],
    ["https://elsewhere.example/assets/a.js", {}],
  ])("leaves %s to the network", async (path, init) => {
    await installed();
    expect(await ask(path, init)).toBe("network");
  });
});
