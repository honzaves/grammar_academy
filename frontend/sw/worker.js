/* Keeps the app's own files on the phone, so that it opens with the Mac unreachable.
   sw/plugin.js writes this to dist/sw.js at build time, with the list of files and
   a version hashed from them: every new build is a new worker with its own cache.

   A new version takes over only once all its files are stored; if one cannot be
   fetched, the old version stays. Nothing is added to a cache after that, and
   API answers are never stored: the app's data lives in IndexedDB. */

const VERSION = "__VERSION__";
const FILES = __PRECACHE__;
const PREFIX = "grammar-";
const CACHE = PREFIX + VERSION;
const LISTED = new Set(FILES);

self.addEventListener("install", event => {
  // cache: "reload" skips the browser's HTTP cache, so these are the Mac's current files.
  event.waitUntil(caches.open(CACHE)
    .then(cache => cache.addAll(FILES.map(path => new Request(path, { cache: "reload" }))))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", event => {
  event.waitUntil(caches.keys().then(names => Promise.all(
    names.filter(name => name.startsWith(PREFIX) && name !== CACHE)
      .map(name => caches.delete(name)))));
});

self.addEventListener("fetch", event => {
  const request = event.request;
  const url = new URL(request.url);
  if (request.method !== "GET" || url.origin !== location.origin
      || url.pathname.startsWith("/api/")) return;
  const isApp = request.mode === "navigate"
    && (url.pathname === "/" || url.pathname === "/index.html");
  const path = isApp ? "/" : url.pathname;
  if (!LISTED.has(path)) return;
  // ignoreVary: the server answers with "Vary: Accept-Encoding".
  event.respondWith(caches.match(path, { cacheName: CACHE, ignoreVary: true })
    .catch(() => undefined)
    .then(stored => stored || fetch(request)));
});
