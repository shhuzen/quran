// Офлайн-режим. Свои файлы и API: сначала сеть (всегда свежая версия), при обрыве - кэш.
// Шрифты Google: сначала кэш. Аудио чтецов не кэшируется (большие файлы, Range-запросы).
// Пути относительные: сайт работает и в корне домена, и в подпапке (GitHub Pages: /quran/).
// sw.js?static=1 - статическая версия, где API лежит файлами api/*.json.
const VERSION = "q23";
const STATIC = new URL(location.href).searchParams.has("static");
const API = ["surahs", "juz", "pages", "reciters", "intro"].map(n => STATIC ? `api/${n}.json` : `api/${n}`);
const SHELL = ["./", "index.html", "style.css?v=23", "app.js?v=23", "logic.js?v=23", "lucide.min.js?v=3",
  "vendor/ionic/dist/ionic.esm.js", "vendor/ionic/css/core.css", "vendor/telegram-web-app.js",
  "manifest.webmanifest", "icon.svg?v=2", ...API];
const VENDOR = new URL("vendor/", location.href).pathname;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION).map(k => caches.delete(k))))
    .then(() => self.clients.claim()));
});

async function networkFirst(req) {
  const cache = await caches.open(VERSION);
  try {
    const r = await fetch(req);
    if (r.ok) cache.put(req, r.clone());
    return r;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: req.mode === "navigate" });
    if (hit) return hit;
    if (req.mode === "navigate") {
      const shell = await cache.match(new URL("./", location.href).href);
      if (shell) return shell;
    }
    throw err;
  }
}
async function cacheFirst(req) {
  const cache = await caches.open(VERSION);
  const hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === "opaque") cache.put(req, r.clone());
  return r;
}

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Ionic и Telegram SDK в vendor/ не меняются между версиями: сначала кэш, включая лениво подгружаемые части
  if (url.origin === location.origin && url.pathname.startsWith(VENDOR)) { e.respondWith(cacheFirst(req)); return; }
  if (url.origin === location.origin) { e.respondWith(networkFirst(req)); return; }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") e.respondWith(cacheFirst(req));
});
