/**
 * When the page registers the service worker: in a production build, in phone
 * mode, and on the Mac itself only when asked for.
 */
import { describe, it, expect, vi, afterEach } from "vitest";
import { registerWorker } from "../pwa.js";

const browser = (register = vi.fn(async () => ({}))) => ({ serviceWorker: { register } });

describe("registerWorker", () => {
  it.each([
    ["https://mac.ts.net:8444/", true, true],
    ["http://localhost:8001/", true, false],
    ["http://localhost:8001/?phone=1", true, false],
    ["http://localhost:8001/?sw=1", true, false],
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

  describe("with no arguments", () => {
    const address = window.location.href;
    afterEach(() => {
      vi.unstubAllEnvs();
      delete navigator.serviceWorker;          // jsdom has none of its own
      window.history.replaceState(null, "", address);
    });

    // jsdom is at localhost, so only an address with both switches registers.
    it.each([
      ["?phone=1&sw=1", true, true],
      ["?phone=1", true, false],
      ["?phone=1&sw=1", false, false],
    ])("reads the page's address, navigator and build: %s, production %s", async (query, prod, expected) => {
      const register = vi.fn(async () => ({}));
      Object.defineProperty(navigator, "serviceWorker", { configurable: true, value: { register } });
      window.history.replaceState(null, "", query);
      vi.stubEnv("PROD", prod);
      await expect(registerWorker()).resolves.toBe(expected);
      expect(register).toHaveBeenCalledTimes(expected ? 1 : 0);
    });
  });
});
