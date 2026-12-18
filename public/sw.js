const CACHE = "tong-yuck-shell-v5";
const OFFLINE = "asad-offline-shell-v2";
const READY = "/offline-v2/shell-ready";
const SHELL = ["/", "/live", "/prep", "/sessions", "/manifest.webmanifest", "/icons/icon-192.png", "/icons/icon-512.png"];
const RUNTIME = new Set([
  "/offline-v2/inference.js",
  "/offline-v2/source-vocab.mjs",
  "/offline-v2/transformers.min.js",
  "/offline-v2/ort-wasm-simd-threaded.jsep.mjs",
  "/offline-v2/ort-wasm-simd-threaded.jsep.wasm",
  "/offline-v2/ko-check.wav",
]);
const asset = (path) => RUNTIME.has(path) || /^\/_next\/static\/[\w./~-]+$/.test(path);

// The first visit loads JS before the worker takes control. Cache the home
// document's own hashed assets during install so Express can reopen offline.
// Never fetch API responses, visitor routes, or the optional speech runtime.
async function prepareLauncher(cache) {
  const page = await fetch("/", { redirect: "error", cache: "reload" });
  if (!page.ok || !page.headers.get("content-type")?.startsWith("text/html")) return;
  const markup = await page.clone().text();
  const assets = new Set();
  for (const match of markup.matchAll(/(?:src|href)="(\/_next\/static\/[\w./~-]+\.(?:css|js))(?:\?[^"]*)?"/g)) {
    assets.add(match[1]);
  }
  if (![...assets].some((path) => path.endsWith(".js"))) return;
  await cache.addAll([...assets]);
  await cache.put("/", page);
}

self.addEventListener("install", (event) => {
  event.waitUntil(caches.open(CACHE)
    .then((cache) => Promise.allSettled([
      prepareLauncher(cache),
      // Keep previously installed offline shells and refresh the worker that
      // resolves pinned model revisions. Leave the prior copy intact on failure.
      (async () => {
        const path = "/offline-v2/inference.js";
        const prepared = await caches.open(OFFLINE);
        if (!(await prepared.match(path))) return;
        // Install the new dependency first. A failed upgrade must not leave
        // the old shell with a worker that imports a missing module.
        const vocab = "/offline-v2/source-vocab.mjs";
        for (const file of [vocab, path]) {
          const updated = await fetch(file, { cache: "reload", redirect: "error" });
          if (!updated.ok || !updated.headers.get("content-type")?.includes("javascript")) return;
          await prepared.put(file, updated);
        }
        const marker = await prepared.match(READY);
        if (marker) {
          const paths = await marker.json();
          if (Array.isArray(paths) && !paths.includes(vocab)) {
            await prepared.put(READY, new Response(JSON.stringify([...paths, vocab])));
          }
        }
      })(),
      ...SHELL.filter((url) => url !== "/").map((url) => cache.add(url)),
    ]))
    .then(() => self.skipWaiting()));
});

self.addEventListener("activate", (event) => {
  event.waitUntil(caches.keys().then((keys) => Promise.all(
    keys.filter((key) => (key.startsWith("tong-yuck-shell-") && key !== CACHE) ||
      (key.startsWith("asad-offline-shell-") && key !== OFFLINE)).map((key) => caches.delete(key)),
  )).then(() => self.clients.claim()));
});

self.addEventListener("message", (event) => {
  if (event.data?.type !== "ASAD_PREPARE_SHELL" || !event.ports[0]) return;
  const respond = (ok) => event.ports[0].postMessage({ ok });
  event.waitUntil((async () => {
    try {
      const paths = event.data.paths;
      if (!Array.isArray(paths) || paths.length > 200 || !paths.every((path) => typeof path === "string" && asset(path))) {
        throw new Error("Invalid offline assets");
      }
      const cache = await caches.open(OFFLINE);
      for (const path of new Set([...RUNTIME, ...paths])) {
        if (await cache.match(path)) continue;
        const response = await fetch(path, { redirect: "error", cache: "reload" });
        if (!response.ok) throw new Error("Cannot cache offline asset");
        await cache.put(path, response);
      }
      const page = await fetch("/live", { redirect: "error", cache: "reload" });
      if (!page.ok || !page.headers.get("content-type")?.startsWith("text/html")) throw new Error("Cannot cache ASAD");
      // Include the assets referenced by the downloaded document, which may
      // belong to a different build than the tab requesting preparation.
      const markup = await page.clone().text();
      const required = [...new Set([...markup.matchAll(/["'](\/_next\/static\/[\w./-]+)/g)].map((match) => match[1]))];
      if (!required.some((path) => path.endsWith(".js"))) throw new Error("ASAD JavaScript assets were not found");
      for (const path of required) {
        if (!(await cache.match(path))) await cache.add(path);
      }
      // Fonts are referenced from the CSS, not the HTML (self-hosted Public
      // Sans since the airmail redesign), so read each cached stylesheet and
      // cache the same-origin media it points at. Without this an offline
      // reload asks the network for the font and the browser logs a failure.
      for (const path of required.filter((item) => item.endsWith(".css"))) {
        const sheet = await cache.match(path);
        if (!sheet) continue;
        const css = await sheet.clone().text();
        // The bundler writes these relative to the stylesheet
        // (url(../media/x.woff2)), so resolve each against the sheet's path.
        for (const match of css.matchAll(/url\((["']?)([^)"']+\.woff2?)\1\)/g)) {
          const media = new URL(match[2], self.location.origin + path).pathname;
          if (!asset(media)) continue;
          if (!(await cache.match(media))) await cache.add(media);
          if (!required.includes(media)) required.push(media);
        }
      }
      await cache.put("/live", page);
      await cache.put(READY, new Response(JSON.stringify(["/live", ...new Set([...RUNTIME, ...paths, ...required])])));
      respond(true);
    } catch {
      respond(false);
    }
  })());
});

self.addEventListener("fetch", (event) => {
  const request = event.request;
  if (request.method !== "GET") return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin || url.pathname.startsWith("/api/")) return;

  if (request.mode === "navigate") {
    event.respondWith((async () => {
      const cached = await caches.open(CACHE);
      try {
        const response = await fetch(request);
        if (response.ok && SHELL.includes(url.pathname) && !url.search) {
          await cached.put(url.pathname, response.clone()).catch(() => {});
        }
        return response;
      } catch {
        const offline = await caches.open(OFFLINE);
        return (url.pathname === "/live" ? await offline.match("/live") : undefined)
          ?? await cached.match(url.pathname) ?? await cached.match("/")
          ?? Response.error();
      }
    })());
    return;
  }

  if (!asset(url.pathname) && !SHELL.includes(url.pathname)) return;
  event.respondWith((async () => {
    const prepared = await caches.open(OFFLINE);
    const offline = await prepared.match(url.pathname);
    if (offline) return offline;
    const shell = await caches.open(CACHE);
    // Vercel can append a deployment query to content-hashed chunks.
    const cached = await shell.match(request) ?? (url.pathname.startsWith("/_next/static/")
      ? await shell.match(url.pathname) : undefined);
    if (cached) return cached;
    const response = await fetch(request);
    if (response.ok && response.type === "basic" && !RUNTIME.has(url.pathname)) {
      await shell.put(request, response.clone()).catch(() => {});
    }
    return response;
  })());
});
