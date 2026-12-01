const CACHE_PREFIX = "aegispi-static-";
const CACHE_NAME = CACHE_PREFIX + "v1";
const OFFLINE = "/offline.html";
const THEME = "/theme-init.js";
const STATIC_PATH = /^\/(?:assets|icons)\/(?:[a-z0-9_-]+(?:\.[a-z0-9_-]+)*\/)*[a-z0-9_-]+(?:\.[a-z0-9_-]+)*$/i;

async function fetchStatic(pathname) {
  return fetch(new URL(pathname, self.location.origin), {
    credentials: "omit",
    redirect: "error",
    cache: "no-cache",
  });
}

function cacheable(response) {
  return response.status === 200 && response.headers.get("x-aegispi-static") === "1" &&
    /^public(?:,|$)/i.test(response.headers.get("cache-control") ?? "");
}

self.addEventListener("install", (event) => {
  event.waitUntil((async () => {
    const paths = [OFFLINE, THEME];
    const responses = await Promise.all(paths.map(fetchStatic));
    if (!responses.every(cacheable)) throw new Error("Offline assets are unavailable");
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(paths.map((pathname, index) => cache.put(pathname, responses[index])));
    await self.skipWaiting();
  })());
});

self.addEventListener("activate", (event) => {
  event.waitUntil((async () => {
    const names = await caches.keys();
    await Promise.all(names
      .filter((name) => name.startsWith(CACHE_PREFIX) && name !== CACHE_NAME)
      .map((name) => caches.delete(name)));
    await self.clients.claim();
  })());
});

async function navigate(request) {
  let response;
  try {
    response = await fetch(request);
    if (![502, 503, 504].includes(response.status)) return response;
  } catch {
    // Use the static offline page when the host cannot answer.
  }
  const cache = await caches.open(CACHE_NAME);
  return (await cache.match(OFFLINE)) ?? response ?? Response.error();
}

async function serveStatic(pathname) {
  const cache = await caches.open(CACHE_NAME).catch(() => null);
  const cached = await cache?.match(pathname).catch(() => undefined);
  if (cached && (pathname.startsWith("/assets/") || pathname === OFFLINE)) return cached;
  try {
    const response = await fetchStatic(pathname);
    if (cached && [502, 503, 504].includes(response.status)) return cached;
    if (cache && cacheable(response)) {
      await cache.put(pathname, response.clone()).catch(() => {});
    }
    return response;
  } catch {
    return cached ?? Response.error();
  }
}

self.addEventListener("fetch", (event) => {
  const { request } = event;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.search) return;

  if (request.mode === "navigate" && url.pathname === "/") {
    // The HTML shell always comes from the network or the static offline page.
    event.respondWith(navigate(request));
  } else if (STATIC_PATH.test(url.pathname) || url.pathname === "/manifest.json" ||
    url.pathname === THEME || url.pathname === OFFLINE) {
    event.respondWith(serveStatic(url.pathname));
  }
});
