/**
 * When the page registers the service worker: in a production build, in phone
 * mode, and on the Mac itself only when asked for.
 */
import { describe, it, expect, vi } from "vitest";
import { registerWorker } from "../pwa.js";

const browser = (register = vi.fn(async () => ({}))) => ({ serviceWorker: { register } });

describe("registerWorker", () => {
  it.each([
    ["https://mac.ts.net:8444/", true, true],
    ["http://localhost:8001/", true, false],
    ["http://localhost:8001/?phone=1", true, false],
    ["http://localhost:8001/?phone=1&sw=1", true, true],
    ["https://mac.ts.net:8444/", false, false],   // development build
  ])("%s, production %s: registers %s", async (url, prod, expected) => {
    const nav = browser();
    await expect(registerWorker({ loc: new URL(url), nav, prod })).resolves.toBe(expected);
    expect(nav.serviceWorker.register.mock.calls).toEqual(expected ? [["/sw.js"]] : []);
  });

  const phone = new URL("https://mac.ts.net:8444/");

  it("resolves false in a browser without service workers", async () => {
    await expect(registerWorker({ loc: phone, nav: {}, prod: true })).resolves.toBe(false);
  });

  it.each([
    ["rejects", async () => { throw new Error("refused"); }],
    ["throws", () => { throw new Error("refused"); }],
  ])("resolves false when registering %s", async (_, register) => {
    await expect(registerWorker({ loc: phone, nav: browser(register), prod: true }))
      .resolves.toBe(false);
  });

  it("can be called with no arguments", async () => {
    await expect(registerWorker()).resolves.toBe(false);
  });
});
