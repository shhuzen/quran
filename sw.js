// Офлайн-режим. Свои файлы и API: сначала сеть (всегда свежая версия), при обрыве - кэш.
// Шрифты Google: сначала кэш. Аудио чтецов не кэшируется (большие файлы, Range-запросы).
// Пути относительные: сайт работает и в корне домена, и в подпапке (GitHub Pages: /quran/).
// sw.js?static=1 - статическая версия, где API лежит файлами api/*.json.
// Имена кэшей с префиксом "quran-": на shhuzen.github.io Cache Storage общий с другими сайтами,
// при обновлении удаляются только старые кэши Курана.
const VERSION = "quran-56";
const VENDOR_CACHE = "quran-vendor-1";
const STATIC = new URL(location.href).searchParams.has("static");
const API = ["surahs", "juz", "pages", "reciters", "intro", "names99"].map(n => STATIC ? `api/${n}.json` : `api/${n}`);
const SHELL = ["./", "index.html", "style.css?v=56", "app.js?v=56", "logic.js?v=56", "lucide.min.js?v=3",
  "vendor/ionic/dist/ionic.esm.js", "vendor/ionic/css/core.css", "vendor/telegram-web-app.js",
  "manifest.webmanifest", "icon.svg?v=3", "icons/icon-192.png", "icons/icon-512.png", ...API];
const VENDOR = new URL("vendor/", location.href).pathname;

self.addEventListener("install", e => {
  e.waitUntil(caches.open(VERSION).then(c => c.addAll(SHELL)).catch(() => {}).then(() => self.skipWaiting()));
});
self.addEventListener("activate", e => {
  e.waitUntil(caches.keys()
    .then(ks => Promise.all(ks.filter(k => k !== VERSION && k !== VENDOR_CACHE && /^(quran-\d+|q\d+)$/.test(k)).map(k => caches.delete(k))))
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
async function cacheFirst(req, cacheName = VERSION) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const r = await fetch(req);
  if (r.ok || r.type === "opaque") cache.put(req, r.clone());
  return r;
}

// Push из админки: { id, title, body, url, icon, image }. iPhone требует показать уведомление на каждый push.
self.addEventListener("push", e => {
  let d = {};
  try { d = e.data ? e.data.json() : {}; } catch { d = { title: e.data ? e.data.text() : "" }; }
  const icon = d.icon || new URL("icons/icon-192.png", location.href).href;
  e.waitUntil(self.registration.showNotification(d.title || "Священный Куран", {
    body: d.body || "", icon, badge: icon, image: d.image || undefined,
    tag: "quran-" + (d.id || Date.now()), data: { url: new URL(d.url || "./", self.registration.scope).href },
  }));
});
self.addEventListener("notificationclick", e => {
  e.notification.close();
  const url = new URL(e.notification.data && e.notification.data.url || "./", self.registration.scope).href;
  const scope = self.registration.scope;
  e.waitUntil(self.clients.matchAll({ type: "window", includeUncontrolled: true }).then(list => {
    // ссылка внутри приложения - в уже открытом окне, иначе новое окно
    const win = url.startsWith(scope) && list.find(c => c.url.startsWith(scope));
    if (win) return win.navigate(url).then(c => (c || win).focus());
    return self.clients.openWindow(url);
  }));
});

self.addEventListener("fetch", e => {
  const req = e.request;
  if (req.method !== "GET") return;
  const url = new URL(req.url);
  // Ionic и Telegram SDK в vendor/ не меняются между версиями: постоянный кэш VENDOR_CACHE
  if (url.origin === location.origin && url.pathname.startsWith(VENDOR)) { e.respondWith(cacheFirst(req, VENDOR_CACHE)); return; }
  if (url.origin === location.origin) { e.respondWith(networkFirst(req)); return; }
  if (url.hostname === "fonts.googleapis.com" || url.hostname === "fonts.gstatic.com") e.respondWith(cacheFirst(req));
});
