"use strict";
const $ = s => document.querySelector(s);
const $$ = s => [...document.querySelectorAll(s)];
const L = window.QuranLogic;
const ESC = { "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" };
const esc = s => String(s ?? "").replace(/[&<>"']/g, c => ESC[c]);
const arDigits = n => String(n).replace(/\d/g, d => "٠١٢٣٤٥٦٧٨٩"[d]);
const ayahsWord = n => `${n} ${L.plural(n, "аят", "аята", "аятов")}`;
const desktop = () => window.matchMedia("(min-width: 1024px)").matches;
const tabletUp = () => window.matchMedia("(min-width: 768px)").matches;
// прокрутку при «назад» и перезагрузке ставит само приложение (иначе браузер возвращал прокрутку списка,
// пока чтение ещё видно, и место чтения перезаписывалось чужим аятом)
if ("scrollRestoration" in history) history.scrollRestoration = "manual";
if (window.CSS && CSS.supports("overflow-anchor", "auto") && CSS.supports("content-visibility", "auto")) document.documentElement.classList.add("cv");

// Иконки: статические <i data-lucide> - через createIcons, динамические - готовой SVG-строкой
function icons() { if (window.lucide) lucide.createIcons({ attrs: { "aria-hidden": "true" } }); }
const iconCache = {};
function svg(name) {
  if (name in iconCache) return iconCache[name];
  let html = "";
  const key = name.replace(/(^|-)(\w)/g, (m, a, b) => b.toUpperCase());
  if (window.lucide && lucide.icons && lucide.icons[key]) {
    const el = lucide.createElement(lucide.icons[key]);
    el.setAttribute("class", "lucide lucide-" + name);
    el.setAttribute("aria-hidden", "true");
    html = el.outerHTML;
  }
  return (iconCache[name] = html);
}

// Ключи с префиксом "quran:": на shhuzen.github.io localStorage общий с другими сайтами (anyworker-status)
const LS_PREFIX = "quran:";
const LS_KEYS = ["arFont", "autoScroll", "bm", "dark", "fontSize", "introSeen", "last", "recent", "recentQ", "reciter", "showTafsir", "showTr", "speed", "trSize"];
try {
  // перенос настроек и закладок из версий до 2.3 (ключи без префикса)
  for (const k of LS_KEYS) {
    const old = localStorage.getItem(k);
    if (old !== null && localStorage.getItem(LS_PREFIX + k) === null) localStorage.setItem(LS_PREFIX + k, old);
    if (old !== null) localStorage.removeItem(k);
  }
} catch { /* localStorage недоступен */ }
const ls = {
  get(k, d) { try { const v = JSON.parse(localStorage.getItem(LS_PREFIX + k)); return v ?? d; } catch { return d; } },
  set(k, v) { try { localStorage.setItem(LS_PREFIX + k, JSON.stringify(v)); } catch { /* приватный режим: настройки живут до перезагрузки */ } }
};
const bms = () => ls.get("bm", []);

const state = { surahs: [], tag: "", query: "", surah: null, intro: [], introI: 0, juz: [], pages: [], names99: null, namesQ: "", namesLang: "ru", loop: false, savedFilter: "all" };
const surahCache = new Map();
const player = $("#player");
let playlist = [], playQueue = [], qi = -1, pi = -1, playSurahInfo = null;
// Базовый URL русской озвучки (tr/SSSAAA.mp3 и tf/SSSAAA.mp3). Пока пусто - кнопки скрыты;
// для локального теста можно передать ?ruAudio=http://127.0.0.1:18080/tts в URL.
const RU_AUDIO_BASE = new URLSearchParams(location.search).get("ruAudio") || "";
const hasRuAudio = () => !!RU_AUDIO_BASE;
const audioMode = () => hasRuAudio() ? (L.AUDIO_MODES.includes(ls.get("audioMode", "ar")) ? ls.get("audioMode", "ar") : "ar") : "ar";
const audioWithTf = () => hasRuAudio() && !!ls.get("audioTf", true);
const curStep = () => playQueue[qi] || null;
let openToken = 0, searchToken = 0, pushedReading = false;

// Статическая версия (GitHub Pages, tools/build_static.py): ответы API лежат файлами api/*.json,
// поиск идёт в браузере по api/search.json. С сервером (uvicorn) - обычные запросы /api/...
const STATIC = !!window.QURAN_STATIC;
const apiUrl = url => STATIC ? url.replace(/^\/api\//, "api/") + ".json" : url;
async function j(url) {
  const r = await fetch(apiUrl(url));
  if (!r.ok) throw new Error(`${url}: ${r.status}`);
  return r.json();
}
let searchRowsP = null;
async function searchApi(q) {
  if (!STATIC) return j("/api/search?q=" + encodeURIComponent(q));
  if (!searchRowsP) searchRowsP = j("/api/search").catch(e => { searchRowsP = null; throw e; });
  return L.searchRows(await searchRowsP, q, 50);
}

let toastT;
function toast(msg, ms = 2600) {
  const t = $("#toast");
  t.textContent = msg; t.hidden = false;
  clearTimeout(toastT); toastT = setTimeout(() => { t.hidden = true; }, ms);
}

// ---------- тема и настройки ----------
// ---------- Telegram Mini App ----------
// SDK лежит локально (vendor/telegram-web-app.js); вне Telegram initData пустая и всё ниже не работает
const tg = window.Telegram && window.Telegram.WebApp;
const inTg = !!(tg && tg.initData);
// Имя бота для ссылок «открыть аят в Telegram» (t.me/<бот>?startapp=2_255); пусто - ссылка на сайт
const TG_BOT = "";
const shareLabel = inTg ? "Отправить в чат" : navigator.share ? "Поделиться" : "Копировать ссылку";
const haptic = kind => { if (inTg && tg.HapticFeedback) kind === "select" ? tg.HapticFeedback.selectionChanged() : tg.HapticFeedback.impactOccurred(kind); };
function tgSync() {
  if (!inTg) return;
  const back = !!openModalId() || (!desktop() && document.body.classList.contains("reading"));
  if (back) tg.BackButton.show(); else tg.BackButton.hide();
}
function tgBack() {
  const sheet = document.querySelector("ion-action-sheet");
  if (sheet) { sheet.dismiss(); return; }
  const m = MODALS.find(id => $("#" + id).hasAttribute("data-open"));
  if (m) { closeModal(m); return; }
  if (document.body.classList.contains("reading")) $("#backBtn").click();
}
function initTelegram() {
  if (!inTg) return;
  document.documentElement.classList.add("in-tg");
  tg.ready();
  tg.expand();
  if (tg.isVersionAtLeast("7.7")) tg.disableVerticalSwipes();
  tg.BackButton.onClick(tgBack);
  tg.onEvent("themeChanged", applyTheme);
}

// ---------- установка на телефон (PWA) ----------
// Android и Chrome на компьютере: системное окно через beforeinstallprompt.
// iPhone такого окна не даёт - показываем, где в Safari «На экран „Домой“».
let installPrompt = null;
const standalone = () => matchMedia("(display-mode: standalone)").matches || navigator.standalone === true;
const isIOS = () => /iP(hone|ad|od)/.test(navigator.userAgent) || (navigator.platform === "MacIntel" && navigator.maxTouchPoints > 1);
function syncInstall() {
  const list = $("#installList");
  if (list) list.hidden = inTg || standalone() || !(installPrompt || isIOS() || matchMedia("(pointer: coarse)").matches);
}
window.addEventListener("beforeinstallprompt", e => { e.preventDefault(); installPrompt = e; syncInstall(); });
window.addEventListener("appinstalled", () => { installPrompt = null; syncInstall(); toast("Приложение установлено"); });
async function installApp() {
  if (installPrompt) {
    const p = installPrompt;
    installPrompt = null;
    await p.prompt();
    syncInstall();
    return;
  }
  const al = document.createElement("ion-alert");
  al.header = "Установить приложение";
  al.message = isIOS()
    ? "В Safari нажмите «Поделиться» (квадрат со стрелкой вверх), затем «На экран „Домой“» и «Добавить»."
    : "Откройте меню браузера (⋮) и выберите «Установить приложение» или «Добавить на главный экран».";
  al.buttons = ["Понятно"];
  document.body.appendChild(al);
  al.addEventListener("ionAlertDidDismiss", () => al.remove());
  await al.present();
}

// ---------- уведомления и объявления (сервер push/, админка /admin) ----------
// Адрес сервера для сайта; пусто - уведомления и объявления выключены (сервер пока не запущен, см. push/README.md).
// Для проверки локально: localStorage["quran:pushApi"] = '"http://127.0.0.1:18100"' (так делает tests/push_e2e.py)
const PUSH_SITE = "";
const PUSH_API = ls.get("pushApi", "") || PUSH_SITE;
const pushApi = (path, body) => fetch(PUSH_API + path, body ? { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) } : {})
  .then(r => { if (!r.ok) throw new Error(String(r.status)); return r.json(); });
const platform = () => isIOS() ? "ios" : /Android/i.test(navigator.userAgent) ? "android" : "desktop";
const pushSupported = () => !!PUSH_API && "PushManager" in window && "Notification" in window && !inTg;
let swReg = null;

function b64urlToBytes(s) {
  const b = atob((s + "=".repeat((4 - s.length % 4) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(b, c => c.charCodeAt(0));
}
async function initPush(reg) {
  swReg = reg;
  const item = $("#pushItem");
  // на iPhone push работает только в приложении с экрана «Домой» (iOS 16.4+)
  const iosBrowser = isIOS() && !standalone();
  item.hidden = !PUSH_API || inTg || (!pushSupported() && !iosBrowser);
  if (item.hidden) return;
  $("#pushNote").textContent = iosBrowser ? "На iPhone - после установки на экран «Домой» (Настройки -> Установить приложение)" : "Новости и обновления приложения";
  $("#pushToggle").disabled = iosBrowser;
  if (iosBrowser) return;
  const sub = await reg.pushManager.getSubscription();
  $("#pushToggle").checked = !!sub && Notification.permission === "granted";
  // сервер мог потерять подписку (переезд): раз в сутки напоминаем о ней
  if (sub && Date.now() - ls.get("pushSync", 0) > 864e5) {
    pushApi("/api/subscribe", { subscription: sub.toJSON(), platform: platform() }).then(() => ls.set("pushSync", Date.now())).catch(() => {});
  }
}
async function setPush(on) {
  const t = $("#pushToggle");
  try {
    if (on) {
      if (await Notification.requestPermission() !== "granted") {
        t.checked = false;
        toast("Уведомления запрещены в настройках браузера.", 3500);
        return;
      }
      const { publicKey } = await pushApi("/api/vapid");
      const sub = await swReg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64urlToBytes(publicKey) });
      await pushApi("/api/subscribe", { subscription: sub.toJSON(), platform: platform() });
      ls.set("pushSync", Date.now());
      haptic("light");
      toast("Уведомления включены");
    } else {
      const sub = await swReg.pushManager.getSubscription();
      if (sub) { await pushApi("/api/unsubscribe", { endpoint: sub.endpoint }).catch(() => {}); await sub.unsubscribe(); }
      toast("Уведомления выключены");
    }
  } catch (e) {
    t.checked = !on;
    toast("Не удалось " + (on ? "включить" : "выключить") + " уведомления. Проверьте интернет.", 3500);
    console.warn("push", e);
  }
}

// Плашка сверху: объявление из админки или «вышла новая версия»
function showBar({ id, icon, title, body, action, onAction, onClose }) {
  $("#" + id)?.remove();
  const bar = document.createElement("div");
  bar.id = id;
  bar.className = "notice-bar";
  bar.setAttribute("role", "status");
  bar.innerHTML = `${icon ? `<img src="${esc(icon)}" alt="" width="36" height="36">` : ""}
    <div class="nb-text"><b>${esc(title)}</b>${body ? `<span>${esc(body)}</span>` : ""}</div>
    ${action ? `<button class="btn primary nb-act">${esc(action)}</button>` : ""}
    <button class="ibtn nb-x" aria-label="Закрыть">${svg("x")}</button>`;
  bar.querySelector(".nb-x").onclick = () => { bar.remove(); onClose && onClose(); };
  if (action) bar.querySelector(".nb-act").onclick = () => { bar.remove(); onAction(); };
  document.body.appendChild(bar);
}
function showUpdateBar() {
  showBar({ id: "updateBar", title: "Вышла новая версия", body: "Обновите, чтобы получить исправления и новое.", action: "Обновить", onAction: () => location.reload() });
}
function openNoticeUrl(url) {
  const u = new URL(url, location.href);
  if (u.origin === location.origin && u.pathname === location.pathname) {
    const m = u.hash.match(/^#(\d{1,3})(?::(\d{1,3}))?$/);
    if (m) openSurah(+m[1], +m[2] || 1);
  } else if (inTg) tg.openLink(u.href);
  else window.open(u.href, "_blank", "noopener");
}
async function checkNotice() {
  if (!PUSH_API || document.visibilityState !== "visible") return;
  const n = await pushApi("/api/notice").catch(() => null);
  if (!n || n.id === ls.get("noticeSeen", 0) || Date.now() - n.ts > 14 * 864e5) return;
  const seen = () => ls.set("noticeSeen", n.id);
  if (n.kind === "update") {
    showBar({ id: "noticeBar", icon: n.icon, title: n.title, body: n.body, action: "Обновить", onAction: () => { seen(); location.reload(); }, onClose: seen });
  } else {
    showBar({ id: "noticeBar", icon: n.icon, title: n.title, body: n.body, action: n.url ? "Открыть" : "", onAction: () => { seen(); openNoticeUrl(n.url); }, onClose: seen });
  }
}
function initNotices() {
  checkNotice();
  document.addEventListener("visibilitychange", checkNotice);
  setInterval(checkNotice, 5 * 60 * 1000);
}

function isDark() {
  const v = ls.get("dark", null);
  if (v !== null) return !!v;
  return inTg ? tg.colorScheme === "dark" : !window.matchMedia("(prefers-color-scheme: light)").matches;
}
// Шрифты арабского текста: у всех есть все 68 знаков нашего текста Усмани (tools/check_ar_fonts.py).
// Amiri и Amiri Quran подключены в index.html, остальные грузятся только при выборе.
const AR_FONTS = [
  { id: "quran", name: "Amiri Quran", family: "Amiri Quran" },
  { id: "hafs", name: "Мусхаф Медины (KFGQPC Hafs)", family: "KFGQPC Hafs", local: true },
  { id: "amiri", name: "Amiri", family: "Amiri" },
  { id: "scheherazade", name: "Scheherazade New", family: "Scheherazade New", google: "Scheherazade+New:wght@400;700" },
  { id: "naskh", name: "Noto Naskh Arabic", family: "Noto Naskh Arabic", google: "Noto+Naskh+Arabic:wght@400;600" },
  { id: "lateef", name: "Lateef", family: "Lateef", google: "Lateef:wght@400;600", scale: 1.3 },
  { id: "harmattan", name: "Harmattan", family: "Harmattan", google: "Harmattan:wght@400;600", scale: 1.12 },
  { id: "kufi", name: "Noto Kufi Arabic (куфи)", family: "Noto Kufi Arabic", google: "Noto+Kufi+Arabic:wght@400;600", scale: 0.86 },
];
function loadArFont(id) {
  const f = AR_FONTS.find(x => x.id === id) || AR_FONTS[0];
  if (f.google && !document.getElementById("gf-" + f.id)) {
    const l = document.createElement("link");
    l.id = "gf-" + f.id; l.rel = "stylesheet";
    l.href = `https://fonts.googleapis.com/css2?family=${f.google}&display=swap`;
    document.head.appendChild(l);
  }
  return f;
}
function applyTheme() {
  const dark = isDark(), root = document.documentElement;
  root.classList.toggle("dark", dark);
  root.style.setProperty("--ar", ls.get("fontSize", "1"));
  root.style.setProperty("--tr", ls.get("trSize", "1"));
  const arf = loadArFont(ls.get("arFont", "quran"));
  root.style.setProperty("--arfont", `"${arf.family}"`);
  root.style.setProperty("--arscale", String(arf.scale || 1));
  root.dataset.arfont = arf.id;
  document.body.classList.toggle("show-tf", ls.get("showTafsir", true));
  document.body.classList.toggle("show-tr", ls.get("showTr", false));
  $('meta[name="theme-color"]').setAttribute("content", dark ? "#000000" : "#ffffff");
  if (inTg && tg.isVersionAtLeast("6.1")) { const c = dark ? "#000000" : "#ffffff"; tg.setHeaderColor(c); tg.setBackgroundColor(c); }
  $("#themeBtn").innerHTML = svg(dark ? "sun" : "moon");
  $("#themeBtn").title = dark ? "Светлая тема" : "Тёмная тема";
  $("#themeSeg").value = dark ? "dark" : "light";
  $("#arSizeOut").textContent = Math.round(ls.get("fontSize", "1") * 100) + "%";
  $("#trSizeOut").textContent = Math.round(ls.get("trSize", "1") * 100) + "%";
  applyZoom();
}
const ZOOM_PRESETS = [0.75, 0.85, 0.9, 1, 1.1, 1.2, 1.35, 1.5];
let zoomPop = null, zoomWheelAt = 0, zoomLocked = false;
function lockTopZoom() {
  if (zoomLocked) return;
  zoomLocked = true;
  const cur = getComputedStyle(document.documentElement).getPropertyValue("--top-zoom").trim()
    || getComputedStyle(document.documentElement).getPropertyValue("--zoom").trim() || "1";
  document.documentElement.style.setProperty("--top-zoom", cur);
}
function unlockTopZoom() {
  if (!zoomLocked || zoomPop) return;
  zoomLocked = false;
  const eff = tabletUp() ? L.zoomVal(ls.get("uiZoom", 1), 0) : 1;
  document.documentElement.style.setProperty("--top-zoom", String(eff));
}
function closeZoomPop() {
  if (!zoomPop) return;
  const box = zoomPop.parentElement;
  if (box) { box.classList.remove("open"); const b = box.querySelector("[data-zoom-menu]"); if (b) b.setAttribute("aria-expanded", "false"); }
  zoomPop.remove(); zoomPop = null;
  unlockTopZoom();
}
function syncZoomPop(z) {
  if (!zoomPop) return;
  const rng = zoomPop.querySelector(".zoom-pop-rng");
  if (rng && Math.abs(+rng.value - z) > 0.001) rng.value = z;
  const rst = zoomPop.querySelector(".zoom-pop-reset");
  if (rst) rst.hidden = z === 1;
  zoomPop.querySelectorAll(".zoom-pop-preset").forEach(b => b.classList.toggle("on", Math.abs(+b.dataset.zoomSet - z) < 0.001));
}
function toggleZoomPop(box) {
  if (zoomPop && zoomPop.parentElement === box) { closeZoomPop(); return; }
  closeZoomPop();
  lockTopZoom();
  const z = L.zoomVal(ls.get("uiZoom", 1), 0);
  zoomPop = document.createElement("div");
  zoomPop.className = "zoom-pop";
  zoomPop.setAttribute("role", "dialog");
  zoomPop.setAttribute("aria-label", "Масштаб интерфейса");
  zoomPop.innerHTML = `<div class="zoom-pop-head">
      <b>Масштаб</b>
      <button class="zoom-pop-reset" data-zoom-set="1"${z === 1 ? " hidden" : ""} type="button">Сбросить</button>
    </div>
    <ion-range class="zoom-pop-rng" min="${L.ZOOM_MIN}" max="${L.ZOOM_MAX}" step="0.05" value="${z}" aria-label="Масштаб"></ion-range>
    <div class="zoom-pop-grid">
      ${ZOOM_PRESETS.map(p => `<button class="zoom-pop-preset${Math.abs(p - z) < 0.001 ? " on" : ""}" data-zoom-set="${p}" type="button">${Math.round(p * 100)}%</button>`).join("")}
    </div>
    <p class="zoom-pop-hint">Можно крутить колёсиком мыши</p>`;
  const rng = zoomPop.querySelector(".zoom-pop-rng");
  rng.addEventListener("ionInput", e => { const v = +(e.detail ? e.detail.value : rng.value); if (Number.isFinite(v)) setZoom(v); });
  rng.addEventListener("ionChange", e => { const v = +(e.detail ? e.detail.value : rng.value); if (Number.isFinite(v)) setZoom(v); });
  box.appendChild(zoomPop);
  box.classList.add("open");
  const btn = box.querySelector("[data-zoom-menu]");
  if (btn) btn.setAttribute("aria-expanded", "true");
}
function applyZoom() {
  const z = L.zoomVal(ls.get("uiZoom", 1), 0);
  const eff = tabletUp() ? z : 1;
  document.documentElement.style.setProperty("--zoom", String(eff));
  if (!zoomLocked) document.documentElement.style.setProperty("--top-zoom", String(eff));
  const pct = Math.round(z * 100) + "%";
  $$(".zoom-ctl").forEach(box => {
    box.classList.toggle("active", z !== 1);
    const v = box.querySelector(".zval"); if (v) v.textContent = pct;
    const minus = box.querySelector('[data-zoom="-0.1"]'); if (minus) minus.disabled = z <= L.ZOOM_MIN;
    const plus = box.querySelector('[data-zoom="0.1"]'); if (plus) plus.disabled = z >= L.ZOOM_MAX;
  });
  syncZoomPop(z);
}
function setZoom(val) {
  const cur = L.zoomVal(ls.get("uiZoom", 1), 0);
  const next = L.zoomVal(val, 0);
  if (next === cur) return;
  ls.set("uiZoom", next);
  applyZoom();
}
function stepZoom(delta) {
  const cur = L.zoomVal(ls.get("uiZoom", 1), 0);
  setZoom(delta === 0 ? 1 : L.zoomVal(cur, delta));
}
function setArSize(v) {
  v = Math.min(2.2, Math.max(0.8, +(+v).toFixed(2)));
  ls.set("fontSize", String(v)); $("#arSize").value = v; applyTheme();
}

// ---------- шторки Ionic (ion-modal) ----------
// Компоненты Ionic грузятся модулем; ждём их, но не дольше 4 с, чтобы приложение не зависло без них
const ION_TAGS = ["ion-modal", "ion-tab-bar", "ion-segment", "ion-searchbar", "ion-toggle", "ion-range", "ion-select", "ion-action-sheet"];
const ionReady = Promise.race([
  Promise.all(ION_TAGS.map(t => customElements.whenDefined(t))),
  new Promise(r => setTimeout(r, 4000))
]);
const MODALS = ["view-intro", "jumpSheet", "settings"];
// Шторки снизу: точки остановки задаются свойством-массивом (атрибут-строку Ionic не разбирает)
const SHEETS = { settings: [[0, 1], 1], jumpSheet: [[0, 1], 1] };
let lastFocus = null;
async function openModal(id) {
  const m = $("#" + id);
  if (m.hasAttribute("data-open")) return;
  lastFocus = document.activeElement;
  m.setAttribute("data-open", "");
  await customElements.whenDefined("ion-modal");
  await m.present();
  tgSync();
}
// до загрузки компонента: Ionic подхватит свойства, выставленные заранее, и сделает из модалок шторки
for (const [id, [bp, ib]] of Object.entries(SHEETS)) { const m = $("#" + id); m.breakpoints = bp; m.initialBreakpoint = ib; }
function closeModal(id) {
  const m = $("#" + id);
  if (m.hasAttribute("data-open")) m.dismiss();
}
function onModalClosed(id) {
  $("#" + id).removeAttribute("data-open");
  if (id === "view-intro") ls.set("introSeen", true);
  if (lastFocus && document.contains(lastFocus)) lastFocus.focus();
  tgSync();
}
const openModalId = () => MODALS.find(id => $("#" + id).hasAttribute("data-open")) || (document.querySelector("ion-action-sheet") ? "sheet" : undefined);

// ---------- список сур ----------
function arName(name) {
  const w = String(name || "").split(" ");
  return w.length > 1 && w[0].replace(/[\u064B-\u065F\u0670]/g, "") === "سورة" ? w.slice(1).join(" ") : name;
}
function surahRowHtml(s) {
  const cur = state.surah && state.surah.number === s.number ? " cur" : "";
  return `<button class="surahRow${cur}" data-n="${s.number}">
      <span class="badge">${s.number}</span>
      <span class="names"><b>${esc(s.translation)}</b><span>${ayahsWord(s.numberOfAyahs)}</span></span>
      <span class="ar" lang="ar" dir="rtl">${esc(arName(s.name))}</span>
    </button>`;
}
function renderList() {
  const list = L.filterSurahs(state.surahs, state.tag, "");
  $("#surahList").innerHTML = list.length ? list.map(surahRowHtml).join("") : `<p class="empty">В этой группе сур нет.</p>`;
  renderContinue();
}
function markCurrentRow() {
  $$("#surahList .surahRow, #searchSurahs .surahRow").forEach(r => r.classList.toggle("cur", !!state.surah && +r.dataset.n === state.surah.number));
}

// Недавно открытые суры (как «Recent» в Quran.com): последние 8, без повторов
function pushRecent(s, a) {
  const list = ls.get("recent", []).filter(x => x.s !== s);
  list.unshift({ s, a });
  ls.set("recent", list.slice(0, 8));
}
function renderRecent() {
  const el = $("#recentBar"), last = lastPos();
  const list = ls.get("recent", []).filter(x => !last || x.s !== last.s).filter(x => state.surahs.some(s => s.number === x.s)).slice(0, 7);
  el.hidden = !list.length;
  el.innerHTML = list.length ? `<div class="sect-label">Недавнее</div><div class="recent">` +
    list.map(x => `<button data-open="${x.s}:${x.a}"><b>${x.s}. ${esc(surahName(x.s))}</b><small>аят ${x.a}</small></button>`).join("") + `</div>` : "";
}

function lastPos() {
  const last = ls.get("last", null);
  if (!last || !last.s) return null;
  const s = state.surahs.find(x => x.number === last.s);
  return s ? { s: last.s, a: Math.min(Math.max(1, last.a || 1), s.numberOfAyahs), sur: s } : null;
}
function renderContinue() {
  const el = $("#continueBar"), last = lastPos();
  const show = last && !(state.surah && desktop());
  renderRecent();
  el.hidden = !show;
  if (show) {
    el.innerHTML = `<button id="contBtn" class="contcard">${svg("history")}
      <span><small>Продолжить чтение</small><b>${esc(last.sur.translation)}</b>, аят ${last.a}</span></button>`;
    $("#contBtn").onclick = () => openSurah(last.s, last.a);
  }
  const wa = $("#welcomeActions");
  wa.innerHTML = (last ? `<button class="btn primary" data-open="${last.s}:${last.a}">${svg("history")}<span>Продолжить: ${esc(last.sur.translation)}, аят ${last.a}</span></button>` : "") +
    `<button class="btn ghost" data-open="1:1">${svg("book-open")}<span>Открыть Аль-Фатиху</span></button>` +
    `<button class="btn ghost" data-intro="1">${svg("book-marked")}<span>Введение к тафсиру</span></button>`;
}

// ---------- джузы, страницы, закладки ----------
function surahName(n) { const s = state.surahs.find(x => x.number === +n); return s ? s.translation : `Сура ${n}`; }
function renderJuz() {
  $("#juzList").innerHTML = state.juz.map(x => `
    <button class="surahRow" data-j="${x.juz}">
      <span class="badge">${x.juz}</span>
      <span class="names"><b>Джуз ${x.juz}</b>
        <span>${esc(surahName(x.start[0]))} ${x.start[0]}:${x.start[1]} - ${esc(surahName(x.end[0]))} ${x.end[0]}:${x.end[1]}</span></span>
      ${svg("chevron-right")}
    </button>`).join("") || `<p class="empty">Список джузов не загрузился.</p>`;
}
function juzOf(s, a) {
  for (let i = state.juz.length - 1; i >= 0; i--) {
    const st = state.juz[i].start;
    if (s > st[0] || (s === st[0] && a >= st[1])) return state.juz[i].juz;
  }
  return 1;
}
function renderPages() {
  let lastJ = 0, html = "";
  for (const p of state.pages) {
    const jz = state.juz.length ? juzOf(p.s, p.a) : 0;
    if (jz && jz !== lastJ) { html += `<div class="juzmark">Джуз ${jz}</div>`; lastJ = jz; }
    html += `<button data-p="${p.page}" title="Страница ${p.page}: ${esc(surahName(p.s))} ${p.s}:${p.a}">${p.page}</button>`;
  }
  $("#pagesList").innerHTML = html || `<p class="empty">Список страниц не загрузился.</p>`;
}
// ---------- закладки по папкам и заметки ----------
const folders = () => { const f = ls.get("folders", null); return Array.isArray(f) ? f : L.DEFAULT_FOLDERS; };
const folderOf = () => ls.get("bmFolder", {});
const notesAll = () => ls.get("notes", {});
const folderById = id => folders().find(f => f.id === id);
const noteOf = key => (notesAll()[key] || {}).t || "";
function renderSaved() {
  const fs = folders(), fo = folderOf(), notes = notesAll(), bm = bms();
  if (!["all", "notes", "none"].includes(state.savedFilter) && !folderById(state.savedFilter)) state.savedFilter = "all";
  const f = state.savedFilter;
  const count = id => L.savedRows(bm, fo, notes, fs, id).length;
  const chip = (id, label, extra = "") => `<button class="chip${f === id ? " on" : ""}" data-filter="${esc(id)}" aria-pressed="${f === id}">${extra}${esc(label)} <small>${count(id)}</small></button>`;
  $("#savedChips").innerHTML = chip("all", "Все") + fs.map(x => chip(x.id, x.name, `<i class="fdot c-${x.color}"></i>`)).join("")
    + chip("notes", "Заметки") + (count("none") ? chip("none", "Без папки") : "")
    + `<button class="chip add" data-newfolder title="Новая папка">${svg("folder-plus")}Папка</button>`;
  const cur = folderById(f);
  $("#savedTools").innerHTML = cur ? `<button class="linkbtn" data-renfolder="${esc(cur.id)}">${svg("pencil")}Переименовать</button>
    <button class="linkbtn danger" data-delfolder="${esc(cur.id)}">${svg("trash-2")}Удалить папку</button>` : "";
  $("#savedTools").hidden = !cur;
  const rows = L.savedRows(bm, fo, notes, fs, f);
  $("#savedList").innerHTML = rows.length ? rows.map(r => {
    const fl = folderById(r.folder);
    return `<div class="surahRow saved" role="button" tabindex="0" data-s="${r.s}" data-a="${r.a}">
      <span class="badge">${r.s}</span>
      <span class="names"><b>${esc(surahName(r.s))}</b><span>аят ${r.a}${fl ? ` · <i class="fdot c-${fl.color}"></i>${esc(fl.name)}` : ""}</span>
        ${r.note ? `<span class="nt">${esc(r.note)}</span>` : ""}</span>
      <button class="ibtn" data-fold="${r.key}" title="Папка" aria-label="Папка для аята ${r.key}">${svg("folder")}</button>
      <button class="ibtn" data-note="${r.key}" title="Заметка" aria-label="Заметка к аяту ${r.key}">${svg("pencil")}</button>
      ${r.bm ? `<button class="ibtn rm" data-rm="${r.key}" title="Убрать из закладок" aria-label="Убрать из закладок">${svg("trash-2")}</button>` : ""}
    </div>`;
  }).join("")
    : f === "all" ? `<p class="empty">Закладок пока нет. Нажмите ${svg("bookmark")} у аята, чтобы сохранить его здесь. Заметку и папку можно добавить в меню аята (${svg("ellipsis")} или нажатие на аят).</p>`
    : f === "notes" ? `<p class="empty">Заметок пока нет. В меню аята выберите «Заметка».</p>`
    : `<p class="empty">В этой папке пока пусто. В меню аята выберите «В папку…».</p>`;
}
// Поле ввода в окне Ionic: {role, value}; role "confirm" | "delete" | "cancel"
async function askText({ header, value = "", placeholder = "", textarea = false, canDelete = false, okText = "Сохранить" }) {
  await customElements.whenDefined("ion-alert");
  const al = document.createElement("ion-alert");
  al.header = header;
  al.inputs = [{ name: "v", type: textarea ? "textarea" : "text", value, placeholder, attributes: { maxlength: textarea ? 2000 : 40, autocapitalize: "sentences" } }];
  al.buttons = [{ text: "Отмена", role: "cancel" }, ...(canDelete ? [{ text: "Удалить", role: "delete", cssClass: "danger" }] : []), { text: okText, role: "confirm" }];
  document.body.appendChild(al);
  await al.present();
  const r = await al.onDidDismiss();
  al.remove();
  return { role: r.role, value: ((r.data && r.data.values && r.data.values.v) || "").trim() };
}
function noteHtml(key) {
  const t = noteOf(key);
  return t ? `<button class="ayah-note" data-note="${key}" title="Изменить заметку">${svg("pencil")}<span>${esc(t)}</span></button>` : "";
}
function refreshAyahMarks(key) {
  const [s, a] = key.split(":").map(Number);
  if (!state.surah || state.surah.number !== s) return;
  const art = $("#ayah-" + a);
  if (!art) return;
  const old = art.querySelector(".ayah-note");
  const html = noteHtml(key);
  if (old) old.outerHTML = html || "";
  else if (html) art.querySelector(".tr").insertAdjacentHTML("afterend", html);
  const btn = art.querySelector(`[data-bm="${key}"]`);
  if (btn) {
    const on = bms().includes(key), fl = folderById(folderOf()[key]);
    btn.classList.toggle("on", on);
    btn.dataset.fc = on && fl ? fl.color : "";
    btn.setAttribute("aria-pressed", String(on));
    btn.title = on ? (fl ? `В папке «${fl.name}». Убрать из закладок` : "Убрать из закладок") : "В закладки";
    btn.innerHTML = svg(on ? "bookmark-check" : "bookmark");
  }
}
function afterSavedChange(key) {
  refreshAyahMarks(key);
  if (!$("#view-saved").hidden) renderSaved();
}
async function editNote(key) {
  const had = noteOf(key);
  const r = await askText({ header: `Заметка к аяту ${key}`, value: had, placeholder: "Ваша мысль, вывод, вопрос к уроку…", textarea: true, canDelete: !!had });
  if (r.role !== "confirm" && r.role !== "delete") return;
  const notes = notesAll();
  if (r.role === "delete" || !r.value) delete notes[key];
  else notes[key] = { t: r.value, d: Date.now() };
  ls.set("notes", notes);
  afterSavedChange(key);
  toast(notes[key] ? "Заметка сохранена" : had ? "Заметка удалена" : "Пустая заметка не сохранена");
}
async function createFolder() {
  const r = await askText({ header: "Новая папка", placeholder: "Например: Тафсир, Дуа, Для детей", okText: "Создать" });
  if (r.role !== "confirm") return null;
  const f = L.newFolder(folders(), r.value);
  if (!f) { toast("Нужно название папки"); return null; }
  ls.set("folders", [...folders(), f]);
  return f;
}
async function chooseFolder(key) {
  await customElements.whenDefined("ion-action-sheet");
  const cur = folderOf()[key];
  const sh = document.createElement("ion-action-sheet");
  sh.header = `Папка для аята ${key}`;
  sh.buttons = [
    ...folders().map(f => ({ text: (f.id === cur ? "✓ " : "") + f.name, icon: "folder-outline", data: f.id })),
    { text: "Без папки", icon: "bookmark-outline", data: "" },
    { text: "Новая папка…", icon: "add-outline", data: "+" },
    { text: "Отмена", role: "cancel" },
  ];
  document.body.appendChild(sh);
  await sh.present();
  const { data, role } = await sh.onDidDismiss();
  sh.remove();
  if (role === "cancel" || role === "backdrop" || data === undefined) return;
  let id = data;
  if (id === "+") { const f = await createFolder(); if (!f) return; id = f.id; }
  const fo = folderOf();
  if (id) fo[key] = id; else delete fo[key];
  ls.set("bmFolder", fo);
  if (!bms().includes(key)) ls.set("bm", [...bms(), key]);
  afterSavedChange(key);
  const fl = folderById(id);
  toast(fl ? `Аят ${key} в папке «${fl.name}»` : `Аят ${key} в закладках без папки`);
}
async function renameFolder(id) {
  const f = folderById(id); if (!f) return;
  const r = await askText({ header: "Переименовать папку", value: f.name });
  if (r.role !== "confirm" || !r.value) return;
  ls.set("folders", folders().map(x => x.id === id ? { ...x, name: r.value.slice(0, 40) } : x));
  renderSaved();
}
async function deleteFolder(id) {
  const f = folderById(id); if (!f) return;
  await customElements.whenDefined("ion-alert");
  const al = document.createElement("ion-alert");
  al.header = `Удалить папку «${f.name}»?`;
  al.message = "Закладки из неё останутся - без папки.";
  al.buttons = [{ text: "Отмена", role: "cancel" }, { text: "Удалить", role: "delete", cssClass: "danger" }];
  document.body.appendChild(al);
  await al.present();
  const { role } = await al.onDidDismiss();
  al.remove();
  if (role !== "delete") return;
  ls.set("folders", folders().filter(x => x.id !== id));
  const fo = folderOf();
  for (const k of Object.keys(fo)) if (fo[k] === id) delete fo[k];
  ls.set("bmFolder", fo);
  state.savedFilter = "all";
  renderSaved();
  if (state.surah) state.surah.ayahs.forEach(a => refreshAyahMarks(`${state.surah.number}:${a.number}`));
  toast("Папка удалена");
}

// ---------- поиск ----------
const SEARCH_EXAMPLES = ["2:255", "36:1", "милостив", "терпение", "Рай", "Ибн Аббас"];
function renderSearchHints() {
  const el = $("#searchHints");
  if (state.query.trim()) { el.innerHTML = ""; return; }
  const recent = ls.get("recentQ", []);
  el.innerHTML = (recent.length ? `<div class="lbl">Недавние запросы</div>` + recent.map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join("") : "") +
    `<div class="lbl">Например</div>` + SEARCH_EXAMPLES.map(q => `<button class="chip" data-q="${esc(q)}">${esc(q)}</button>`).join("");
}
function rememberQuery(q) {
  q = q.trim();
  if (q.length < 2) return;
  ls.set("recentQ", [q, ...ls.get("recentQ", []).filter(x => x !== q)].slice(0, 6));
}
function renderSearchSurahs() {
  const q = state.query.trim();
  const list = q ? L.filterSurahs(state.surahs, "", q) : [];
  $("#searchSurahs").innerHTML = list.length ? `<div class="sect-label">Суры</div>` + list.map(surahRowHtml).join("") : "";
  renderSearchHints();
}
function setQuery(q) {
  state.query = q; $("#search").value = q;
  renderSearchSurahs(); doSearch(q);
}
async function doSearch(q) {
  const box = $("#searchRes"), tok = ++searchToken;
  q = q.trim();
  const ref = L.parseRef(q, state.surahs);
  let head = "";
  if (ref) {
    head = `<button class="resRow" data-s="${ref.s}" data-a="${ref.a}"><div class="ref"><b>${ref.s}:${ref.a}</b><span>${esc(surahName(ref.s))}</span></div>Открыть аят</button>`;
  }
  if (q.length < 2 || /^\d+$/.test(q) || ref) {
    if (!head && q && !$("#searchSurahs").children.length) head = `<p class="empty">Суры с таким номером нет. Для аята введите, например, 2:255.</p>`;
    box.hidden = !head; box.innerHTML = head;
    return;
  }
  let d;
  try { d = await searchApi(q); }
  catch (e) { if (tok === searchToken) { box.hidden = false; box.innerHTML = `<p class="empty">Поиск не ответил. Проверьте, что сервер запущен, и попробуйте снова.</p>`; } return; }
  if (tok !== searchToken) return;
  box.hidden = false;
  const sep = $("#searchSurahs").children.length ? `<div class="res-sep"></div>` : "";
  if (!d.results.length) {
    box.innerHTML = $("#searchSurahs").children.length ? "" : `<p class="empty">По запросу «${esc(q)}» ничего не найдено ни в сурах, ни в переводе, ни в тафсире.</p>`;
    box.hidden = !box.innerHTML;
    return;
  }
  const more = d.total > d.results.length ? `, показаны первые ${d.results.length}` : "";
  box.innerHTML = sep + `<div class="res-head"><span>В тексте: ${ayahsWord(d.total)}${more}</span></div>` +
    d.results.map(r => `<button class="resRow" data-s="${r.surah}" data-a="${r.ayah}">
      <div class="ref"><b>${r.surah}:${r.ayah}</b><span>${esc(surahName(r.surah))} · ${r.in === "tafsir" ? "тафсир" : "перевод"}</span></div>
      ${r.cutLeft ? "… " : ""}${L.snippetHtml(r.snippet, q).replace(/<b>/g, "<mark>").replace(/<\/b>/g, "</mark>")}${r.cutRight ? " …" : ""}</button>`).join("");
}

// ---------- чтение суры ----------
function ruWrap(text, counter) {
  if (!hasRuAudio()) return esc(text);
  const { tokens, nextIdx } = L.ruTokens(text, counter.i);
  counter.i = nextIdx;
  return tokens.map(x => x.w < 0 ? esc(x.t) : `<span class="rw" data-rw="${x.w}">${esc(x.t)}</span>`).join("");
}
function trHtml(t) { return ruWrap(t, { i: 0 }); }
function markTf(t, counter) {
  const c = counter || { i: 0 };
  return L.tafsirRuns(t).map(r => r.kind === "plain" ? ruWrap(r.text, c) : `<span class="${r.kind}">${ruWrap(r.text, c)}</span>`).join("");
}
// Арабские слова в <span class="w"> - нажатие или выделение показывает их место в нашем переводе (a.w)
function arHtml(a) {
  const toks = L.arTokens(a.arabic);
  const n = toks.reduce((m, x) => Math.max(m, x.w + 1), 0);
  if (!a.w || a.w.length !== n) return esc(arFix(a.arabic));
  return toks.map(x => x.w < 0 ? esc(x.t)
    : `<span class="w${/\u06E3/.test(x.t) ? " fb" : ""}" data-w="${x.w}">${esc(arFix(x.t))}</span>`).join("");
}
// Шрифт KFGQPC (Мусхаф Медины) рисует часть знаков текста Танзиля пунктирным кружком. В самом шрифте
// те же знаки под другими кодами: немая буква U+06DF -> U+06E0 (кружок над алифом), ишмам в 12:11 U+06EB -> U+06EC.
// Малый «син» снизу U+06E3 (52:37) шрифт не рисует вовсе - такое слово (.fb) показывается шрифтом Amiri Quran.
// Другим шрифтам замена не нужна. Сломанный знак виден по ширине на canvas: «м»+знак+«м» шире «мм».
const arFix = t => ls.get("arFont", "quran") === "hafs" ? String(t || "").replace(/\u06DF/g, "\u06E0").replace(/\u06EB/g, "\u06EC") : t;
let wordTip = null;
function hideWord() {
  if (!wordTip) return;
  wordTip.remove(); wordTip = null;
  $$(".ayah .tr.hl").forEach(p => { p.classList.remove("hl"); p.innerHTML = trHtml(p.dataset.plain); });
  $$(".ar .w.on").forEach(x => x.classList.remove("on"));
}
function showWord(art, idxs) {
  const s = state.surah, a = s && s.ayahs.find(x => x.number === +art.dataset.a);
  if (!a || !a.w || !idxs.length) return;
  hideWord();
  const pick = L.wbwPick(a.translation || "", a.w, idxs);
  if (!pick.text) return;
  const ws = idxs.map(i => art.querySelector(`.ar .w[data-w="${i}"]`)).filter(Boolean);
  ws.forEach(x => x.classList.add("on"));
  const p = art.querySelector(".tr");
  if (p && pick.ranges.length) {
    const t = a.translation;
    p.dataset.plain = t;
    let html = "", at = 0;
    for (const [x, y] of pick.ranges) { html += esc(t.slice(at, x)) + `<mark>${esc(t.slice(x, y))}</mark>`; at = y; }
    p.innerHTML = html + esc(t.slice(at));
    p.classList.add("hl");
  }
  wordTip = document.createElement("div");
  wordTip.className = "word-tip";
  wordTip.setAttribute("role", "tooltip");
  wordTip.innerHTML = `<div class="wt-ar" lang="ar" dir="rtl">${esc(ws.map(x => x.textContent).join(" "))}</div>
    <div class="wt-ru">${esc(pick.text)}</div>`;
  document.body.appendChild(wordTip);
  const rs = ws.map(x => x.getBoundingClientRect());
  const top = Math.min(...rs.map(r => r.top)), bottom = Math.max(...rs.map(r => r.bottom));
  const cx = (Math.min(...rs.map(r => r.left)) + Math.max(...rs.map(r => r.right))) / 2;
  const tw = wordTip.offsetWidth, th = wordTip.offsetHeight;
  wordTip.style.left = Math.max(8, Math.min(innerWidth - tw - 8, cx - tw / 2)) + "px";
  wordTip.style.top = (top - th - 8 > 60 ? top - th - 8 : bottom + 8) + "px";
  haptic("select");
}
// Выделение 1-6 слов в одном аяте - их перевод. Пока выключено по просьбе владельца (20.12.2026):
// оставлен только перевод одного слова по нажатию. Доработать и включить - README «Отложено».
const WBW_SELECT = false;
let selTimer = 0;
document.addEventListener("selectionchange", () => {
  if (!WBW_SELECT) return;
  clearTimeout(selTimer);
  selTimer = setTimeout(() => {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return;
    const r = sel.getRangeAt(0);
    const start = r.startContainer.parentElement, end = r.endContainer.parentElement;
    const ar = start && start.closest(".ayah .ar");
    if (!ar || !end || end.closest(".ayah .ar") !== ar) return;
    const idxs = [...ar.querySelectorAll(".w")].filter(x => r.intersectsNode(x)).map(x => +x.dataset.w);
    if (idxs.length >= 1 && idxs.length <= 6) showWord(ar.closest(".ayah"), idxs);
  }, 350);
});
document.addEventListener("keydown", e => { if (e.key === "Escape") hideWord(); });
document.addEventListener("click", e => {
  if (wordTip && !e.target.closest(".word-tip") && !String(window.getSelection() || "").trim()) hideWord();
});
window.addEventListener("resize", hideWord);
window.addEventListener("scroll", hideWord, { passive: true });
function tafsirHtml(t, ayahNum) {
  const paras = L.tafsirParas(t);
  const note = L.tafsirOtherNote(t);
  const long = t.length > 700;
  const counter = { i: 0 };
  return `<div class="tf${long ? " clamp" : ""}">
    <div class="tf-label">${svg("book-marked")}Тафсир Ибн Аби Хатима${hasRuAudio() ? `<button class="tf-play" data-play-tf="${ayahNum}" type="button" title="Слушать тафсир">${svg("volume-2")}Слушать</button>` : ""}</div>
    ${note ? `<div class="tf-note">${esc(note)}</div>` : ""}
    <div class="tf-body">${paras.map(p => `<p>${markTf(p, counter)}</p>`).join("")}</div>
    ${long ? `<button class="tf-more">${svg("chevron-down")}Читать полностью</button>` : ""}
  </div>`;
}
function ayahHtml(n, a, bm) {
  const key = n + ":" + a.number, on = bm.includes(key);
  const fl = on ? folderById(folderOf()[key]) : null;
  const meta = [a.page ? `стр. ${a.page}` : "", a.juz ? `джуз ${a.juz}` : ""].filter(Boolean).join(" · ");
  return `<article class="ayah" id="ayah-${a.number}" data-a="${a.number}">
    <div class="ayah-head">
      <span class="ayah-ref">${n}:${a.number}</span>
      <span class="ayah-meta">${meta}</span>
      <div class="ayah-act">
        <button class="play" data-g="${a.audio}" data-a="${a.number}" title="Слушать аят" aria-label="Слушать аят ${key}">${svg("play")}</button>
        <button class="rep" data-rep="${a.number}" title="Повторять аят" aria-label="Повторять аят ${key}">${svg("repeat-1")}</button>
        <button class="bm${on ? " on" : ""}" data-bm="${key}" data-fc="${fl ? fl.color : ""}" title="${on ? (fl ? `В папке «${esc(fl.name)}». Убрать из закладок` : "Убрать из закладок") : "В закладки"}" aria-pressed="${on}">${svg(on ? "bookmark-check" : "bookmark")}</button>
        <button class="cp" data-cp="${a.number}" title="Копировать аят" aria-label="Копировать аят ${key}">${svg("copy")}</button>
        <button class="img" data-img="${a.number}" title="Картинка с аятом" aria-label="Картинка с аятом ${key}">${svg("image")}</button>
        <button class="sh" data-sh="${a.number}" title="${shareLabel}" aria-label="${shareLabel} ${key}">${svg(inTg ? "send" : "share-2")}</button>
        <button class="more" data-more="${a.number}" title="Действия с аятом" aria-label="Действия с аятом ${key}">${svg("ellipsis")}</button>
      </div>
    </div>
    <div class="ar" lang="ar" dir="rtl">${arHtml(a)}<span class="ae">${arDigits(a.number)}</span></div>
    ${a.tr ? `<p class="tr-op">${esc(a.tr)}</p>` : ""}
    <p class="tr">${a.translation ? trHtml(a.translation) : `<span class="muted">Перевода этого аята нет в источнике.</span>`}</p>
    ${noteHtml(key)}
    ${a.tafsir ? tafsirHtml(a.tafsir, a.number) : ""}
  </article>`;
}
function range(vals, label) {
  const v = vals.filter(Boolean);
  if (!v.length) return "";
  const lo = Math.min(...v), hi = Math.max(...v);
  return lo === hi ? `${label} ${lo}` : `${label} ${lo}-${hi}`;
}
function renderSurah(s) {
  const n = s.number, bm = bms();
  $("#surahTitle").textContent = `${n}. ${s.translation}`;
  document.title = `${s.translation} - Священный Куран`;
  const meta = [ayahsWord(s.numberOfAyahs), range(s.ayahs.map(a => a.juz), "джуз"), range(s.ayahs.map(a => a.page), "стр.")].filter(Boolean).join(" · ");
  $("#surahHead").innerHTML = `<div class="sh-ar" lang="ar" dir="rtl">${esc(s.name)}</div>
    <h1>${esc(s.translation)}</h1><div class="sh-meta">Сура ${n} · ${meta}</div>
    ${s.bismillah ? `<p class="bism" lang="ar" dir="rtl">${esc(arFix(s.bismillah))}</p>` : ""}`;
  $("#ayahs").innerHTML = s.ayahs.map(a => ayahHtml(n, a, bm)).join("");
  $("#ayahGrid").innerHTML = s.ayahs.map(a => `<button data-ay="${a.number}" aria-label="Аят ${a.number}">${a.number}</button>`).join("");
  const prev = n > 1 ? `<button class="prev" data-open="${n - 1}:1"><small>Предыдущая сура</small><b>${n - 1}. ${esc(surahName(n - 1))}</b></button>` : "";
  const next = n < 114 ? `<button class="next" data-open="${n + 1}:1"><small>Следующая сура</small><b>${n + 1}. ${esc(surahName(n + 1))}</b></button>` : "";
  $("#surahFoot").innerHTML = prev + next;
  $("#prevSurahTop").disabled = n <= 1;
  $("#nextSurahTop").disabled = n >= 114;
  curAyah = 0;
  markPlaying();
  watchAyahs();
}
function scrollToAyah(a, smooth, keepPin) {
  if (!keepPin) pin = null; // явный переход (сетка, плеер, «Перейти») отпускает удержанный аят
  const el = $("#ayah-" + a);
  if (el) el.scrollIntoView({ behavior: smooth ? "smooth" : "auto", block: "start" });
}
// Держать аят наверху, пока догружаются шрифты и раскладка (иначе ссылка #2:255 открывала 2:254,
// а каждая перезагрузка сдвигала место ещё на аят). Любое действие человека отпускает аят.
let pin = null;
function pinAyah(a) {
  const p = pin = { a };
  const re = () => { if (pin === p) scrollToAyah(a, false, true); };
  requestAnimationFrame(() => requestAnimationFrame(re));
  if (document.fonts) document.fonts.ready.then(re);
  setTimeout(re, 400); setTimeout(re, 1200);
  setTimeout(() => { re(); if (pin === p) { pin = null; syncCurAyah(); } }, 2500);
}
for (const ev of ["wheel", "touchstart", "keydown", "pointerdown"]) addEventListener(ev, () => { if (pin) { pin = null; syncCurAyah(); } }, { passive: true, capture: true });
function scrollReaderTop() {
  pin = null;
  if (desktop()) $("#readerPane").scrollTop = 0; else window.scrollTo(0, 0);
}
function setHash(s, a) {
  const h = `#${s}:${a}`;
  if (location.hash !== h) history.replaceState(history.state, "", h);
}

async function openSurah(n, ayah, opts = {}) {
  n = +n; ayah = +ayah || 0;
  if (!(n >= 1 && n <= 114)) return;
  const tok = ++openToken;
  pin = null; // новый переход отпускает аят, удержанный прошлым открытием
  $("#toTop").hidden = true;
  const wasReading = document.body.classList.contains("reading");
  if (!wasReading && !desktop()) listY[listKey()] = window.scrollY;
  document.body.classList.add("reading");
  $("#welcome").hidden = true;
  $("#view-surah").hidden = false;
  if (!desktop() && !wasReading && opts.push !== false) {
    history.replaceState({ list: 1 }, "", location.pathname + location.search);
    history.pushState({ reading: 1 }, "", `#${n}:${ayah || 1}`);
    pushedReading = true;
  }
  let s = surahCache.get(n);
  if (!s) {
    if (!state.surah || state.surah.number !== n) {
      $("#surahTitle").textContent = `${n}. ${surahName(n)}`;
      $("#ayahs").innerHTML = `<div class="loading">${svg("loader-circle").replace('class="', 'class="spin ')}</div>`;
      $("#surahHead").innerHTML = ""; $("#ayahGrid").innerHTML = ""; $("#surahFoot").innerHTML = "";
    }
    try { s = await j(`/api/surahs/${n}`); }
    catch (e) {
      if (tok === openToken) {
        $("#ayahs").innerHTML = `<p class="empty">Не удалось загрузить суру ${n}. Проверьте соединение с сервером.<br><button class="btn ghost" data-open="${n}:${ayah || 1}" style="margin-top:12px">Повторить</button></p>`;
      }
      return;
    }
    surahCache.set(n, s);
  }
  if (tok !== openToken) return;
  const same = state.surah && state.surah.number === n && $("#ayahs .ayah");
  state.surah = s;
  if (!same) { renderSurah(s); scrollReaderTop(); }
  markCurrentRow();
  renderContinue();
  const a = Math.min(Math.max(ayah, 1), s.numberOfAyahs);
  // возврат во вкладку «Чтение» к тому же месту: ставим прокрутку сразу, без долгой плавной прокрутки от начала
  // pinAyah: после hidden раскладка суры пересчитывается не сразу, и обработчик прокрутки успевал записать аят 1
  if (same && !wasReading && !desktop() && readerY !== null && a === curAyah) { window.scrollTo(0, readerY); pinAyah(a); }
  else if (ayah > 1) { if (same && wasReading) scrollToAyah(a, true); else { scrollToAyah(a, false); pinAyah(a); } }
  else if (same && ayah === 1) scrollReaderTop();
  readerY = null;
  ls.set("last", { s: n, a });
  pushRecent(n, a);
  setHash(n, a);
  setCurAyah(a);
  if (!desktop()) $("#tabs").selectedTab = "read";
  tgSync();
}
function closeReader() {
  document.body.classList.remove("reading", "chrome-hidden");
  $("#tabs").selectedTab = curTab;
  pushedReading = false;
  if (desktop()) {
    state.surah = null;
    $("#view-surah").hidden = true; $("#toTop").hidden = true;
    $("#welcome").hidden = false;
    markCurrentRow();
    document.title = "Священный Куран";
    history.replaceState(null, "", location.pathname + location.search);
  } else {
    // к popstate браузер уже сбрасывает прокрутку (запись без #), window.scrollY здесь неверный.
    // Точное место запоминает кнопка «←» до history.back(); после жеста «назад» readerY нет,
    // и openSurah вернёт к curAyah по номеру аята
    readerY = backY; backY = null;
    $("#view-surah").hidden = true; $("#toTop").hidden = true;
    history.replaceState(null, "", location.pathname + location.search);
    window.scrollTo(0, listY[listKey()] || 0);
  }
  renderContinue();
  tgSync();
}

// Текущий аят при прокрутке: «Продолжить чтение», подсветка в полосе номеров, адрес #s:a
let curAyah = 0;
function setCurAyah(a) {
  if (a === curAyah) return;
  curAyah = a;
  const strip = $("#ayahGrid");
  const b = strip.querySelector(`[data-ay="${a}"]`);
  // сначала читаем раскладку, потом пишем: иначе каждое чтение после записи - принудительный пересчёт
  const dx = b ? (() => { const br = b.getBoundingClientRect(), sr = strip.getBoundingClientRect(); return br.left - sr.left - sr.width / 2 + br.width / 2; })() : 0;
  strip.querySelectorAll("button.cur").forEach(x => x.classList.remove("cur"));
  if (b) { b.classList.add("cur"); strip.scrollLeft += dx; }
  const s = state.surah, ay = s && s.ayahs[a - 1];
  $("#readCtx").textContent = s ? [`аят ${a}/${s.numberOfAyahs}`, ay && ay.juz ? `джуз ${ay.juz}` : "", ay && ay.page ? `стр. ${ay.page}` : ""].filter(Boolean).join(" · ") : "";
}
// Текущий аят ищет IntersectionObserver: браузер сам сообщает, какие аяты лежат ниже шапки чтения.
// Раньше на каждом кадре прокрутки getBoundingClientRect заставлял пересчитывать раскладку прямо
// в скрипте (на ПК владельца 40-55 мс на кадр, «Forced reflow» в консоли).
let ayahIO = null;
const ioVisible = new Set();
function watchAyahs() {
  if (ayahIO) ayahIO.disconnect();
  ayahIO = null; ioVisible.clear();
  if (!state.surah || !("IntersectionObserver" in window)) return;
  const root = desktop() ? $("#readerPane") : null;
  // шапка sticky top:0 - граница «текущего аята» на её высоте + 24 от верха области прокрутки
  const top = Math.round(($(".readbar").offsetHeight || 60) + 24);
  ayahIO = new IntersectionObserver(es => {
    for (const e of es) { const a = +e.target.dataset.a; if (e.isIntersecting) ioVisible.add(a); else ioVisible.delete(a); }
    syncCurAyah();
  }, { root, rootMargin: `-${top}px 0px 0px 0px` });
  for (const el of $("#ayahs").children) if (el.dataset.a) ayahIO.observe(el);
}
// первый аят, чей низ ниже шапки = наименьший из видимых ниже границы
function syncCurAyah() {
  if (!state.surah || $("#view-surah").hidden || pin || !ioVisible.size) return;
  let found = Infinity;
  for (const a of ioVisible) if (a < found) found = a;
  $("#toTop").hidden = !(found > 3);
  if (found === curAyah) return;
  setCurAyah(found);
  ls.set("last", { s: state.surah.number, a: found });
  pushRecent(state.surah.number, found);
  setHash(state.surah.number, found);
}

// На телефоне при чтении панель вкладок уезжает вниз при прокрутке вниз и возвращается при прокрутке вверх
let lastScrollY = 0;
function onChromeScroll() {
  if (desktop()) return;
  const y = window.scrollY, d = y - lastScrollY;
  if (Math.abs(d) < 10) return;
  lastScrollY = y;
  setChromeHidden(d > 0 && y > 160 && document.body.classList.contains("reading"));
}
function setChromeHidden(v) { document.body.classList.toggle("chrome-hidden", v); }

// ---------- плеер ----------
function reciter() { return $("#reciterSel").value || "Alafasy_128kbps"; }
// Чтецы: сначала те, у кого Quran.com знает время слов (подсветка слова), потом остальные
let reciters = [];
const recHl = id => (id in L.QC_RECITATIONS) || (id in L.HF_RECITATIONS);
const recGroups = () => [reciters.filter(r => recHl(r.id)), reciters.filter(r => !recHl(r.id))];
function syncReciterName() {
  const r = reciters.find(x => x.id === reciter());
  $("#reciterName").textContent = r ? r.name + (recHl(r.id) ? " · подсветка слов" : "") : "";
}
function setReciter(id) {
  if (!reciters.some(r => r.id === id)) return;
  $("#reciterSel").value = id;
  ls.set("reciter", id);
  syncReciterName();
  audioMirror = false;
  if (pi >= 0) { const paused = player.paused; playAt(pi); if (paused) player.pause(); }
}
let recSheet = null;
function closeRecSheet() {
  if (!recSheet) return;
  recSheet.remove(); recSheet = null;
  document.removeEventListener("keydown", recSheetKey);
}
function recSheetKey(e) { if (e.key === "Escape") closeRecSheet(); }
function pickReciter() {
  if (!reciters.length) { toast("Список чтецов ещё не загрузился"); return; }
  closeRecSheet();
  const cur = reciter(), [hl, rest] = recGroups();
  const row = r => `<button class="rec-row${r.id === cur ? " on" : ""}" data-rid="${esc(r.id)}" aria-pressed="${r.id === cur}">
    <span>${esc(r.name)}</span>${recHl(r.id) ? `<span class="rec-badge">слова</span>` : ""}${r.id === cur ? svg("check") : ""}</button>`;
  recSheet = document.createElement("div");
  recSheet.className = "imgsheet recsheet";
  recSheet.setAttribute("role", "dialog"); recSheet.setAttribute("aria-modal", "true"); recSheet.setAttribute("aria-label", "Выбор чтеца");
  recSheet.innerHTML = `<div class="imgsheet-box">
    <div class="imgsheet-head"><b>Чтец</b><button class="ibtn" data-x title="Закрыть" aria-label="Закрыть">${svg("x")}</button></div>
    <div class="rec-list">
      <p class="rec-h">Подсвечивают слова · ${hl.length}</p>
      <p class="rec-note muted">Во время чтения выделяется слово, которое сейчас читает чтец.</p>
      ${hl.map(row).join("")}
      <p class="rec-h">Без подсветки слов · ${rest.length}</p>
      ${rest.map(row).join("")}
    </div>
  </div>`;
  document.body.appendChild(recSheet);
  document.addEventListener("keydown", recSheetKey);
  recSheet.querySelector(".rec-row.on")?.scrollIntoView({ block: "center" });
  recSheet.addEventListener("click", e => {
    if (e.target === recSheet || e.target.closest("[data-x]")) { closeRecSheet(); return; }
    const b = e.target.closest("[data-rid]");
    if (b) { setReciter(b.dataset.rid); closeRecSheet(); haptic("select"); }
  });
}
// iPhone: без этого звук молчит, когда на телефоне включён беззвучный режим (Safari 17+)
function audioSessionPlayback() {
  try { if (navigator.audioSession && navigator.audioSession.type !== "playback") navigator.audioSession.type = "playback"; } catch { /* старый Safari: API нет */ }
}
let audioMirror = false;
function startPlaylist(surah, idx, startStage = null) {
  playlist = surah.ayahs; playSurahInfo = { number: surah.number, translation: surah.translation };
  if (startStage === "tf" && hasRuAudio() && playlist[idx] && playlist[idx].tafsir) {
    playQueue = [{ idx, number: playlist[idx].number, stage: "tf" }];
    playStep(0);
    return;
  }
  playQueue = L.buildAudioQueue(playlist, audioMode(), audioWithTf(), hasRuAudio());
  let k = idx === 0 && !startStage && playQueue[0] && playQueue[0].stage === "surah"
    ? 0
    : playQueue.findIndex(x => x.idx === idx && x.stage !== "surah" && (!startStage || x.stage === startStage));
  if (k < 0) k = playQueue.findIndex(x => x.idx >= idx && x.stage !== "surah");
  if (k < 0) k = 0;
  playStep(k);
}
function playStep(k) {
  if (k < 0 || k >= playQueue.length) return;
  qi = k;
  const st = playQueue[qi];
  pi = st.idx;
  audioSessionPlayback();
  if (st.stage === "ar") {
    player.src = L.audioUrl(reciter(), playSurahInfo.number, st.number, audioMirror);
    prepWords();
  } else {
    player.src = L.ruAudioUrl(RU_AUDIO_BASE, st.stage, playSurahInfo.number, st.number);
    prepWords();
  }
  player.playbackRate = L.speedVal($("#speedSel").value);
  player.play().catch(e => { if (e && e.name !== "AbortError") toast("Не удалось включить звук. Нажмите ▶ ещё раз."); });
  markPlaying(true);
  updateBar();
}
function playAt(idx) {
  if (!playSurahInfo || !playlist.length) return;
  const k = playQueue.findIndex(x => x.idx === idx);
  if (k >= 0) playStep(k);
  else startPlaylist({ ...playSurahInfo, ayahs: playlist }, idx);
}
// Подсветка слова, которое сейчас читает чтец: время слов с Quran.com (L.QC_RECITATIONS, 12 чтецов),
// грузится по одной суре только во время воспроизведения; без сети или у других чтецов просто не подсвечивается
const segCache = new Map();
function loadSegs(folder, surah) {
  const hf = L.HF_RECITATIONS[folder];
  if (hf) {
    const k = "hf:" + folder + ":" + surah;
    if (!segCache.has(k)) {
      const s3 = String(surah).padStart(3, "0");
      segCache.set(k, fetch(`${hf.base}${s3}/${s3}.json`)
        .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
        .then(L.parseHfSegments)
        .catch(() => { segCache.delete(k); return null; }));
    }
    return segCache.get(k);
  }
  const rid = L.QC_RECITATIONS[folder];
  if (!rid) return Promise.resolve(null);
  const k = rid + ":" + surah;
  if (!segCache.has(k)) {
    segCache.set(k, fetch(`https://api.quran.com/api/v4/recitations/${rid}/by_chapter/${surah}?per_page=300&fields=segments`)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .then(L.parseSegments)
      .catch(() => { segCache.delete(k); return null; }));
  }
  return segCache.get(k);
}
// Пословные тайминги русской озвучки (timings/SSS.json -> { tr: { "7": [[idx, ms1, ms2], ...] }, tf: { ... } })
const ruSegCache = new Map();
function loadRuSegs(surah) {
  const url = L.ruAudioUrl(RU_AUDIO_BASE, "timings", surah);
  if (!url) return Promise.resolve(null);
  const k = `${RU_AUDIO_BASE}:${surah}`;
  if (!ruSegCache.has(k)) {
    ruSegCache.set(k, fetch(url)
      .then(r => r.ok ? r.json() : Promise.reject(new Error(String(r.status))))
      .catch(() => { ruSegCache.delete(k); return null; }));
  }
  return ruSegCache.get(k);
}
let curSegs = null, wordRaf = 0, litKey = "";
function setLitWord(i) {
  const st = curStep();
  const a = st ? playlist[st.idx] : null;
  const key = st && a && i >= 0 && state.surah && playSurahInfo && playSurahInfo.number === state.surah.number ? `${st.stage}:${a.number}:${i}` : "";
  if (key === litKey) return;
  litKey = key;
  $$("#ayahs .ar .w.rd, #ayahs .rw.rd").forEach(x => x.classList.remove("rd"));
  if (!key) return;
  const sel = st.stage === "ar" ? `#ayah-${a.number} .ar .w[data-w="${i}"]`
    : (st.stage === "tr" ? `#ayah-${a.number} .tr .rw[data-rw="${i}"]`
      : (st.stage === "tf" ? `#ayah-${a.number} .tf .rw[data-rw="${i}"]` : ""));
  if (sel) { const el = $(sel); if (el) el.classList.add("rd"); }
}
function wordTick() {
  wordRaf = 0;
  if (!curSegs || player.paused) return;
  setLitWord(L.segWord(curSegs, player.currentTime * 1000));
  wordRaf = requestAnimationFrame(wordTick);
}
function startWordTick() { if (!wordRaf && curSegs && !player.paused) wordRaf = requestAnimationFrame(wordTick); }
function prepWords() {
  curSegs = null; setLitWord(-1);
  const st = curStep();
  const a = st ? playlist[st.idx] : null;
  if (!st || !a || !ls.get("hlWord", true) || st.stage === "surah") return;
  if (st.stage === "ar") {
    const want = `ar:${reciter()}:${playSurahInfo.number}:${a.number}`;
    loadSegs(reciter(), playSurahInfo.number).then(m => {
      const now = curStep();
      if (!m || !now || `ar:${reciter()}:${playSurahInfo.number}:${now.number}` !== want) return;
      curSegs = m[now.number] || null;
      startWordTick();
    });
  } else {
    const want = `${st.stage}:${playSurahInfo.number}:${a.number}`;
    loadRuSegs(playSurahInfo.number).then(m => {
      const now = curStep();
      if (!m || !now || `${now.stage}:${playSurahInfo.number}:${now.number}` !== want) return;
      const map = m[now.stage];
      curSegs = (map && map[String(now.number)]) || null;
      startWordTick();
    });
  }
}
player.addEventListener("playing", startWordTick);
function stopPlayer() {
  player.pause(); player.removeAttribute("src"); player.load();
  qi = -1; pi = -1; playQueue = []; playlist = []; playSurahInfo = null; state.loop = false;
  curSegs = null; setLitWord(-1);
  markPlaying(); updateBar();
}
function markPlaying(scroll) {
  const st = curStep();
  const a = st ? playlist[st.idx] : null;
  const here = a && state.surah && playSurahInfo && playSurahInfo.number === state.surah.number;
  $$("#ayahs .ayah.playing").forEach(el => {
    if (!here || +el.dataset.a !== a.number) { el.classList.remove("playing"); el.removeAttribute("data-stage"); }
  });
  $$("#ayahs .rep.on").forEach(el => el.classList.remove("on"));
  if (!here) return;
  const el = $("#ayah-" + a.number);
  if (!el) return;
  el.classList.add("playing");
  el.dataset.stage = st.stage;
  if (st.stage === "tf") {
    const tf = el.querySelector(".tf.clamp");
    if (tf) {
      tf.classList.remove("clamp");
      const mb = tf.querySelector(".tf-more");
      if (mb) mb.innerHTML = svg("chevron-up") + "Свернуть";
    }
  }
  const rep = el.querySelector(".rep");
  if (rep) rep.classList.toggle("on", state.loop);
  if (scroll && ls.get("autoScroll", true)) el.scrollIntoView({ behavior: "smooth", block: "start" });
}
const STAGE_LABEL = { surah: " (название суры)", ar: "", tr: " (перевод)", tf: " (тафсир)" };
function syncPlayerModes() {
  const box = $("#playerModes");
  if (!box) return;
  box.hidden = !hasRuAudio();
  if (!hasRuAudio()) return;
  const m = audioMode(), tf = audioWithTf();
  box.querySelectorAll("[data-amode]").forEach(b => b.classList.toggle("on", b.dataset.amode === m));
  const tfb = box.querySelector("[data-atf]");
  if (tfb) { tfb.hidden = m === "ar"; tfb.classList.toggle("on", tf); }
}
function syncMediaPosition() {
  if (!("mediaSession" in navigator) || !navigator.mediaSession.setPositionState) return;
  if (!player.duration || !Number.isFinite(player.duration)) return;
  try {
    navigator.mediaSession.setPositionState({
      duration: player.duration,
      playbackRate: player.playbackRate || 1,
      position: Math.min(player.currentTime || 0, player.duration),
    });
  } catch { /* игнорируем при смене трека */ }
}
// Перетаскивание плеера (>= 768px): смещение в px от штатного места, запоминается, держится в пределах окна
function playerDragOn() { return window.matchMedia("(min-width: 768px)").matches; }
function setPlayerPos(x, y, save) {
  const pi = $(".player-in"), bar = $("#playerBar");
  if (!pi || !bar) return;
  pi.style.setProperty("--pdx", x + "px"); pi.style.setProperty("--pdy", y + "px");
  if (bar.hidden) return;
  const r = pi.getBoundingClientRect(), m = 6;
  let dx = 0, dy = 0;
  if (r.left < m) dx = m - r.left; else if (r.right > innerWidth - m) dx = innerWidth - m - r.right;
  if (r.top < m) dy = m - r.top; else if (r.bottom > innerHeight - m) dy = innerHeight - m - r.bottom;
  if (dx || dy) { x += dx; y += dy; pi.style.setProperty("--pdx", x + "px"); pi.style.setProperty("--pdy", y + "px"); }
  if (save) ls.set("playerPos", { x, y });
  return { x, y };
}
function initPlayerDrag() {
  const pi = $(".player-in");
  if (!pi) return;
  const apply = () => {
    if (!playerDragOn()) { pi.style.removeProperty("--pdx"); pi.style.removeProperty("--pdy"); return; }
    const p = ls.get("playerPos", null);
    if (p) setPlayerPos(p.x || 0, p.y || 0, false);
  };
  let d = null;
  pi.addEventListener("pointerdown", e => {
    if (!playerDragOn() || e.button > 0 || e.target.closest("button, select, input, a")) return;
    const cs = getComputedStyle(pi), tr = new DOMMatrixReadOnly(cs.transform === "none" ? undefined : cs.transform);
    d = { id: e.pointerId, sx: e.clientX, sy: e.clientY, ox: tr.m41, oy: tr.m42 };
    pi.setPointerCapture(e.pointerId);
    document.body.classList.add("pdrag");
  });
  pi.addEventListener("pointermove", e => {
    if (!d || e.pointerId !== d.id) return;
    setPlayerPos(Math.round(d.ox + e.clientX - d.sx), Math.round(d.oy + e.clientY - d.sy), false);
  });
  const end = e => {
    if (!d || e.pointerId !== d.id) return;
    d = null; document.body.classList.remove("pdrag");
    const cs = getComputedStyle(pi), tr = new DOMMatrixReadOnly(cs.transform === "none" ? undefined : cs.transform);
    ls.set("playerPos", { x: Math.round(tr.m41), y: Math.round(tr.m42) });
  };
  pi.addEventListener("pointerup", end);
  pi.addEventListener("pointercancel", end);
  pi.addEventListener("dblclick", e => {
    if (!playerDragOn() || e.target.closest("button, select, input, a")) return;
    ls.set("playerPos", null); setPlayerPos(0, 0, false);
  });
  window.addEventListener("resize", apply);
  apply();
}
function updateBar() {
  const st = curStep();
  const a = st ? playlist[st.idx] : null;
  $("#playerBar").hidden = !a;
  document.body.classList.toggle("playing", !!a);
  syncPlayerModes();
  const suf = st ? (STAGE_LABEL[st.stage] || "") : "";
  if (a) $("#nowPlaying").textContent = st.stage === "surah"
    ? `${playSurahInfo.number}. ${playSurahInfo.translation}`
    : `${playSurahInfo.number}. ${playSurahInfo.translation} - аят ${a.number}${suf}`;
  $("#ppBtn").innerHTML = svg(player.paused ? "play" : "pause");
  $("#ppBtn").title = player.paused ? "Играть" : "Пауза";
  $("#loopBtn").classList.toggle("on", state.loop);
  $("#loopBtn").setAttribute("aria-pressed", String(state.loop));
  $("#prevAyah").disabled = qi <= 0;
  $("#nextAyah").disabled = qi < 0 || qi + 1 >= playQueue.length;
  if ("mediaSession" in navigator) {
    navigator.mediaSession.playbackState = !a ? "none" : (player.paused ? "paused" : "playing");
    if (a && window.MediaMetadata) {
      const artist = st.stage === "ar" ? ($("#reciterSel").selectedOptions[0]?.textContent || "") : "Русский перевод и тафсир";
      navigator.mediaSession.metadata = new MediaMetadata({
        title: `${playSurahInfo.translation}, аят ${a.number}${suf}`,
        artist,
        album: "Священный Куран",
      });
    }
  }
}
function setLoop(v) { state.loop = v; updateBar(); markPlaying(); }
player.addEventListener("play", () => { updateBar(); syncMediaPosition(); });
player.addEventListener("pause", () => { updateBar(); syncMediaPosition(); });
player.addEventListener("loadedmetadata", syncMediaPosition);
player.addEventListener("ended", () => {
  if (state.loop) { player.currentTime = 0; player.play().catch(() => {}); return; }
  if (qi + 1 < playQueue.length) playStep(qi + 1);
  else updateBar();
});
player.addEventListener("error", () => {
  const st = curStep();
  if (!st || !player.getAttribute("src")) return;
  if (st.stage === "ar") {
    // основной сервер не ответил: тот же аят с зеркала, дальше играем с него
    if (!audioMirror) { audioMirror = true; playStep(qi); return; }
    toast("Аудио этого чтеца сейчас недоступно. Выберите другого чтеца или проверьте интернет.", 4000);
  } else {
    toast(`Русская озвучка для ${playSurahInfo.number}:${st.number} пока недоступна`, 3000);
    if (qi + 1 < playQueue.length) playStep(qi + 1);
  }
});
player.addEventListener("timeupdate", () => {
  if (player.duration) $("#prog").value = (player.currentTime / player.duration) * 100;
  $("#ptime").textContent = L.fmtTime(player.currentTime);
});

async function copyText(text) {
  try { await navigator.clipboard.writeText(text); return true; }
  catch {
    const ta = document.createElement("textarea");
    ta.value = text; ta.style.position = "fixed"; ta.style.opacity = "0";
    document.body.appendChild(ta); ta.select();
    const ok = document.execCommand("copy");
    ta.remove();
    return ok;
  }
}

// ---------- действия с аятом ----------
function removeBookmark(key) {
  ls.set("bm", bms().filter(k => k !== key));
  const fo = folderOf();
  if (key in fo) { delete fo[key]; ls.set("bmFolder", fo); }
}
function toggleBookmark(key) {
  if (bms().includes(key)) removeBookmark(key);
  else ls.set("bm", [...bms(), key]);
  const on = bms().includes(key);
  afterSavedChange(key);
  haptic("light");
  toast(on ? `Аят ${key} в закладках` : `Аят ${key} убран из закладок`);
}
async function copyAyah(s, a) {
  const ok = await copyText(`${a.arabic}\n\n${a.translation}\n\n- ${s.translation}, ${s.number}:${a.number}`);
  toast(ok ? `Аят ${s.number}:${a.number} скопирован` : "Не удалось скопировать");
}
const ayahLink = (s, a) => TG_BOT ? `https://t.me/${TG_BOT}?startapp=${s}_${a}` : `${location.origin}${location.pathname}#${s}:${a}`;
async function shareAyah(s, a) {
  const url = ayahLink(s.number, a.number);
  if (inTg) {
    // в Telegram - выбор чата для отправки аята
    const text = `${s.translation}, ${s.number}:${a.number}\n${a.translation}`;
    tg.openTelegramLink(`https://t.me/share/url?url=${encodeURIComponent(url)}&text=${encodeURIComponent(text.slice(0, 900))}`);
    return;
  }
  if (navigator.share) {
    try { await navigator.share({ title: `${s.translation}, ${s.number}:${a.number}`, text: a.translation, url }); }
    catch (e) { if (e && e.name !== "AbortError") toast("Не удалось поделиться"); }
    return;
  }
  toast(await copyText(url) ? "Ссылка на аят скопирована" : "Не удалось скопировать ссылку");
}
// ---------- картинка с аятом (canvas): тёмный/светлый фон, аят, перевод и тафсир на выбор ----------
function wrapLines(ctx, text, maxW) {
  const out = [];
  for (const para of String(text).split(/\n+/)) {
    let line = "";
    for (const w of para.split(/\s+/).filter(Boolean)) {
      const t = line ? line + " " + w : w;
      if (line && ctx.measureText(t).width > maxW) { out.push(line); line = w; } else line = t;
    }
    if (line) out.push(line);
  }
  return out;
}
// Перенос текста тафсира с сохранением подсветки (цитаты аята, прямая речь, источники) и отступов между абзацами
function wrapRichLines(ctx, text, maxW, styleOf) {
  const lines = [];
  const paras = L.tafsirParas(text);
  for (let pi = 0; pi < paras.length; pi++) {
    const runs = L.tafsirRuns(paras[pi]);
    let segs = [], lineW = 0, firstInPara = true;
    const flush = () => {
      while (segs.length && /^\s+$/.test(segs[segs.length - 1].text)) segs.pop();
      if (segs.length) {
        lines.push({ segs, gap: pi > 0 && firstInPara ? 16 : 0 });
        firstInPara = false;
      }
      segs = []; lineW = 0;
    };
    for (const run of runs) {
      const st = styleOf(run.kind);
      ctx.font = st.font;
      const parts = run.text.split(/(\s+)/).filter(Boolean);
      for (let ti = 0; ti < parts.length; ti++) {
        const tok = parts[ti];
        const isSpace = /^\s+$/.test(tok);
        if (isSpace && !segs.length) continue;
        const pad = run.kind === "src" && ti === parts.length - 1 ? 5 : 0;
        const w = ctx.measureText(tok).width + pad;
        if (lineW > 0 && lineW + w > maxW) {
          flush();
          if (isSpace) continue;
        }
        segs.push({ text: tok, kind: run.kind, w });
        lineW += w;
      }
    }
    flush();
  }
  return lines;
}
function drawRichLine(ctx, line, x, y, styleOf) {
  let cx = x;
  for (const seg of line.segs) {
    const st = styleOf(seg.kind);
    ctx.font = st.font;
    ctx.fillStyle = st.color;
    ctx.fillText(seg.text, cx, y);
    cx += seg.w;
  }
}
function appendEllipsis(ctx, line, styleOf) {
  const segs = line.segs.map(s => ({ ...s }));
  while (segs.length) {
    const last = segs[segs.length - 1];
    const clean = last.text.replace(/[,;:\-–\s…]+$/, "");
    if (clean) { last.text = clean; break; }
    segs.pop();
  }
  const st = styleOf("plain");
  ctx.font = st.font;
  segs.push({ text: "…", kind: "plain", w: ctx.measureText("…").width });
  return { ...line, segs };
}
async function drawAyahCards(s, a, o) {
  const W = 1080, P = 80, IW = W - 2 * P;
  const C = o.dark
    ? { bg: "#000000", text: "#ededed", strong: "#ffffff", muted: "#a1a1a1", blue: "#52a8ff", line: "rgba(255,255,255,.14)", box: "#0f0f0f" }
    : { bg: "#ffffff", text: "#171717", strong: "#000000", muted: "#666666", blue: "#0068d6", line: "rgba(0,0,0,.10)", box: "#fafafa" };
  const arf = loadArFont(ls.get("arFont", "quran"));
  const AR = `"${arf.family}", "Amiri Quran", serif`;
  const SANS = getComputedStyle(document.body).getPropertyValue("--sans").trim() || "Geist, system-ui, sans-serif";
  const arText = arFix(a.arabic) + " \uFD3F" + arDigits(a.number) + "\uFD3E";
  const arSize = Math.round(58 * (arf.scale || 1));
  await Promise.all([
    document.fonts.load(`${arSize}px ${AR}`, a.arabic),
    document.fonts.load(`34px ${SANS}`, "Аа"),
    document.fonts.load(`600 28px ${SANS}`, "Аа"),
    document.fonts.load(`italic 26px ${SANS}`, "Аа"),
  ]);
  const styleOf = kind => {
    if (kind === "q") return { font: `600 28px ${SANS}`, color: C.strong };
    if (kind === "quote") return { font: `28px ${SANS}`, color: C.blue };
    if (kind === "src") return { font: `italic 26px ${SANS}`, color: C.muted };
    return { font: `28px ${SANS}`, color: C.text };
  };
  const mctx = document.createElement("canvas").getContext("2d");
  mctx.font = `${arSize}px ${AR}`; mctx.direction = "rtl";
  const arLines = wrapLines(mctx, arText, IW);
  mctx.direction = "ltr";
  mctx.font = `34px ${SANS}`;
  const trLines = o.tr && a.translation ? wrapLines(mctx, a.translation, IW) : [];
  const tfText = o.tf && a.tafsir ? a.tafsir : "";
  const tfNote = tfText ? L.tafsirOtherNote(tfText) : "";
  mctx.font = `23px ${SANS}`;
  const noteLines = tfNote ? wrapLines(mctx, tfNote, IW - 56) : [];
  const allTfLines = tfText ? wrapRichLines(mctx, tfText, IW - 56, styleOf) : [];

  const arLH = Math.round(arSize * 1.95), trLH = 52, tfLH = 44, noteLH = 32;
  const topH = P + 44 + 40 + arLines.length * arLH + 20 + (trLines.length ? 36 + trLines.length * trLH : 0);
  const footH = 48 + 40 + P;
  const firstTfHeadH = 28 + 42 + (noteLines.length ? noteLines.length * noteLH + 14 : 14);
  const nextTfHeadH = 28 + 56;
  const lineHeights = allTfLines.map(l => tfLH + l.gap);
  const paraBreaks = allTfLines.map(l => l.gap > 0);
  const firstBudget = Math.max(540, 2150 - topH - 48 - firstTfHeadH - footH);
  const nextBudget = 1540;
  const allRanges = allTfLines.length ? L.paginateBlocks(lineHeights, firstBudget, nextBudget, 3, paraBreaks) : [];
  const canSplit = allRanges.length > 1;
  const multi = !!(o.multi && canSplit);
  const ranges = !allRanges.length ? [null] : (multi ? allRanges : [allRanges[0]]);
  const totalPages = ranges.length;
  const linkText = ayahLink(s.number, a.number).replace(/^https?:\/\//, "");

  const canvases = ranges.map((range, pi) => {
    const isFirst = pi === 0;
    const cut = !multi && canSplit && isFirst;
    let pageTf = range ? allTfLines.slice(range[0], range[1]) : [];
    if (pageTf.length && !isFirst && pageTf[0].gap) pageTf = [{ ...pageTf[0], gap: 0 }, ...pageTf.slice(1)];
    if (cut && pageTf.length) pageTf = [...pageTf.slice(0, -1), appendEllipsis(mctx, pageTf[pageTf.length - 1], styleOf)];
    const tfBodyH = pageTf.reduce((acc, l) => acc + tfLH + l.gap, 0);
    const tfHeadH = isFirst ? firstTfHeadH : nextTfHeadH;
    const boxH = pageTf.length ? tfHeadH + tfBodyH + 24 + (cut ? 44 : 0) : 0;
    let H = isFirst ? topH : (P + 44 + 24);
    if (boxH) H += (isFirst ? 48 : 12) + boxH;
    H += footH;

    const c = document.createElement("canvas"), ctx = c.getContext("2d");
    c.width = W; c.height = H;
    ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
    let y = P;
    ctx.textBaseline = "top";
    ctx.fillStyle = C.muted; ctx.font = `600 28px ${SANS}`; ctx.textAlign = "left";
    ctx.fillText(`${s.translation} · ${s.number}:${a.number}`, P, y);
    ctx.textAlign = "right"; ctx.font = `28px ${SANS}`;
    ctx.fillText(totalPages > 1 ? `Священный Куран · ${pi + 1}/${totalPages}` : "Священный Куран", W - P, y);
    if (isFirst) {
      y += 44 + 40;
      ctx.fillStyle = C.strong; ctx.font = `${arSize}px ${AR}`; ctx.direction = "rtl"; ctx.textAlign = "right";
      for (const l of arLines) { ctx.fillText(l, W - P, y + (arLH - arSize) / 2); y += arLH; }
      ctx.direction = "ltr"; ctx.textAlign = "left";
      y += 20;
      if (trLines.length) {
        y += 36;
        ctx.fillStyle = C.text; ctx.font = `34px ${SANS}`;
        for (const l of trLines) { ctx.fillText(l, P, y + 8); y += trLH; }
      }
    } else {
      y += 44 + 24;
      ctx.direction = "ltr"; ctx.textAlign = "left";
    }
    if (pageTf.length) {
      y += isFirst ? 48 : 12;
      const top = y;
      ctx.fillStyle = C.box; ctx.strokeStyle = C.line; ctx.lineWidth = 2;
      ctx.beginPath(); ctx.roundRect ? ctx.roundRect(P, top, IW, boxH, 22) : ctx.rect(P, top, IW, boxH); ctx.fill(); ctx.stroke();
      y += 28;
      ctx.fillStyle = C.muted; ctx.font = `600 24px ${SANS}`;
      ctx.fillText(isFirst ? "Тафсир Ибн Аби Хатима" : "Тафсир Ибн Аби Хатима (продолжение)", P + 28, y);
      if (isFirst) {
        y += 42;
        if (noteLines.length) {
          ctx.fillStyle = C.muted; ctx.font = `23px ${SANS}`;
          for (const nl of noteLines) { ctx.fillText(nl, P + 28, y); y += noteLH; }
          y += 14;
        } else y += 14;
      } else {
        y += 56;
      }
      for (const l of pageTf) {
        y += l.gap;
        drawRichLine(ctx, l, P + 28, y, styleOf);
        y += tfLH;
      }
      if (cut) {
        ctx.fillStyle = C.muted; ctx.font = `italic 24px ${SANS}`;
        ctx.fillText("Полностью - по ссылке ниже", P + 28, y + 8);
      }
      y = top + boxH;
    }
    y += 48;
    ctx.strokeStyle = C.line; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(P, y); ctx.lineTo(W - P, y); ctx.stroke();
    y += 28;
    ctx.fillStyle = C.muted; ctx.font = `26px ${SANS}`; ctx.textAlign = "left";
    ctx.fillText(linkText, P, y);
    return c;
  });

  return { canvases, totalPages: allRanges.length || 1, canSplit };
}
let imgSheet = null;
function revokeImgUrls() {
  if (!imgSheet || !imgSheet._urls) return;
  for (const u of imgSheet._urls) URL.revokeObjectURL(u);
  imgSheet._urls = [];
}
function closeImgSheet() {
  if (!imgSheet) return;
  revokeImgUrls();
  imgSheet.remove(); imgSheet = null;
  document.removeEventListener("keydown", imgSheetKey);
}
function imgSheetKey(e) { if (e.key === "Escape") closeImgSheet(); }
async function ayahImage(s, a) {
  if (!a) return;
  closeImgSheet();
  const savedOpts = ls.get("imgOpts", {});
  const o = { dark: isDark(), tr: true, tf: false, multi: false, ...savedOpts };
  if (!("dark" in savedOpts)) o.dark = isDark();
  const key = `${s.number}:${a.number}`;
  imgSheet = document.createElement("div");
  imgSheet.className = "imgsheet";
  imgSheet.setAttribute("role", "dialog"); imgSheet.setAttribute("aria-modal", "true"); imgSheet.setAttribute("aria-label", `Картинка с аятом ${key}`);
  imgSheet.innerHTML = `<div class="imgsheet-box">
    <div class="imgsheet-head"><b>Картинка с аятом ${key}</b><button class="ibtn" data-x title="Закрыть" aria-label="Закрыть">${svg("x")}</button></div>
    <div class="imgsheet-prev"><span class="muted">Рисую…</span></div>
    <div class="chips imgsheet-opts" role="toolbar" aria-label="Вид картинки">
      <button class="chip" data-o="dark" data-v="1">Тёмный</button><button class="chip" data-o="dark" data-v="0">Светлый</button>
      <button class="chip" data-o="tr">Перевод</button>${a.tafsir ? `<button class="chip" data-o="tf">Тафсир</button>` : ""}
      <button class="chip" data-o="multi" data-v="0" hidden>1 фото</button><button class="chip" data-o="multi" data-v="1" hidden>Все части</button>
    </div>
    <p class="imgsheet-note muted"></p>
    <div class="imgsheet-btns">
      <button class="btn primary" data-share>${svg("share-2")}Поделиться</button>
      <button class="btn ghost" data-dl>${svg("download")}Скачать</button>
    </div>
  </div>`;
  document.body.appendChild(imgSheet);
  document.addEventListener("keydown", imgSheetKey);
  let files = [];
  const sync = (canSplit = false, totalPages = 1) => {
    imgSheet.querySelectorAll("[data-o]").forEach(b => {
      const k = b.dataset.o;
      if (k === "multi") {
        b.hidden = !canSplit;
        if (b.dataset.v === "1") b.textContent = `Все части (${totalPages} фото)`;
      }
      const on = (k === "dark" || k === "multi") ? !!o[k] === (b.dataset.v === "1") : !!o[k];
      b.classList.toggle("on", on); b.setAttribute("aria-pressed", String(on));
    });
  };
  const canFiles = fs => !!(fs.length && navigator.canShare && navigator.share && navigator.canShare({ files: fs }));
  const render = async () => {
    const res = await drawAyahCards(s, a, o);
    if (!imgSheet) return;
    sync(res.canSplit, res.totalPages);
    const blobs = await Promise.all(res.canvases.map(c => new Promise(r => c.toBlob(r, "image/png"))));
    if (!imgSheet || blobs.some(b => !b)) return;
    files = blobs.map((blob, i) => new File([blob], blobs.length > 1 ? `quran-${s.number}-${a.number}-${i + 1}.png` : `quran-${s.number}-${a.number}.png`, { type: "image/png" }));
    revokeImgUrls();
    const urls = blobs.map(b => URL.createObjectURL(b));
    imgSheet._urls = urls;
    const prev = imgSheet.querySelector(".imgsheet-prev");
    prev.classList.toggle("multi", urls.length > 1);
    prev.innerHTML = urls.map((u, i) => (urls.length > 1 ? `<div class="imgsheet-cap">Часть ${i + 1} из ${urls.length}</div>` : "") + `<img src="${u}" alt="Картинка с аятом ${key}${urls.length > 1 ? `, часть ${i + 1}` : ""}">`).join("");
    imgSheet.querySelector(".imgsheet-note").textContent = canFiles(files) ? "" : "Если кнопки не сработают: нажмите и удерживайте картинку, чтобы сохранить её.";
    const shBtn = imgSheet.querySelector("[data-share]");
    const dlBtn = imgSheet.querySelector("[data-dl]");
    if (shBtn) shBtn.innerHTML = `${svg("share-2")}${files.length > 1 ? `Поделиться (${files.length})` : "Поделиться"}`;
    if (dlBtn) dlBtn.innerHTML = `${svg("download")}${files.length > 1 ? `Скачать (${files.length})` : "Скачать"}`;
  };
  imgSheet.addEventListener("click", async e => {
    if (e.target === imgSheet || e.target.closest("[data-x]")) { closeImgSheet(); return; }
    const opt = e.target.closest("[data-o]");
    if (opt) {
      const k = opt.dataset.o;
      if (k === "dark" || k === "multi") o[k] = opt.dataset.v === "1"; else o[k] = !o[k];
      ls.set("imgOpts", o); render(); return;
    }
    if (!files.length) return;
    if (e.target.closest("[data-share]")) {
      if (canFiles(files)) {
        try { await navigator.share({ files, title: `${s.translation}, ${key}`, text: ayahLink(s.number, a.number) }); }
        catch (err) { if (err && err.name !== "AbortError") toast("Не удалось поделиться - сохраните картинку"); }
      } else toast("Здесь нельзя поделиться файлом. Нажмите «Скачать» или удерживайте картинку.", 3500);
      return;
    }
    if (e.target.closest("[data-dl]")) {
      const urls = imgSheet._urls || [];
      for (let i = 0; i < files.length; i++) {
        const l = document.createElement("a");
        l.href = urls[i]; l.download = files[i].name;
        document.body.appendChild(l); l.click(); l.remove();
        if (i + 1 < files.length) await new Promise(r => setTimeout(r, 180));
      }
      toast(files.length > 1 ? `Картинки сохранены (${files.length})` : "Картинка сохранена");
    }
  });
  render();
}
function repeatAyah(s, idx) {
  const isCur = playSurahInfo && playSurahInfo.number === s.number && idx === pi;
  if (isCur) setLoop(!state.loop);
  else { state.loop = true; startPlaylist(s, idx); }
  toast(state.loop ? `Аят ${s.number}:${s.ayahs[idx].number} будет повторяться` : "Повтор выключен");
}
// Меню аята как в Ayah и Quran.com: тап по арабскому тексту или «…»
async function ayahActions(num) {
  const s = state.surah;
  const idx = s ? s.ayahs.findIndex(x => x.number === num) : -1;
  if (idx < 0) return;
  const a = s.ayahs[idx], key = `${s.number}:${num}`, on = bms().includes(key);
  await customElements.whenDefined("ion-action-sheet");
  const sh = document.createElement("ion-action-sheet");
  sh.header = `${s.translation}, аят ${key}`;
  sh.buttons = [
    { text: "Слушать с этого аята", icon: "play-outline", handler: () => { startPlaylist(s, idx); } },
    { text: state.loop && idx === pi ? "Выключить повтор" : "Повторять аят", icon: "repeat-outline", handler: () => { repeatAyah(s, idx); } },
    { text: on ? "Убрать из закладок" : "В закладки", icon: on ? "bookmark" : "bookmark-outline", handler: () => { toggleBookmark(key); } },
    { text: noteOf(key) ? "Изменить заметку" : "Заметка", icon: "create-outline", handler: () => { editNote(key); } },
    { text: "В папку…", icon: "folder-outline", handler: () => { chooseFolder(key); } },
    { text: "Копировать текст", icon: "copy-outline", handler: () => { copyAyah(s, a); } },
    { text: "Картинка с аятом", icon: "image-outline", handler: () => { ayahImage(s, a); } },
    { text: shareLabel,
      icon: inTg ? "paper-plane-outline" : navigator.share ? "share-outline" : "link-outline", handler: () => { shareAyah(s, a); } },
    { text: "Отмена", role: "cancel" }
  ];
  sh.addEventListener("ionActionSheetDidDismiss", () => { sh.remove(); tgSync(); });
  document.body.appendChild(sh);
  await sh.present();
  tgSync();
}

// ---------- введение к тафсиру ----------
function introHtml(text) {
  return text.split(/\n\s*\n/).map(block => {
    const lines = block.split("\n").filter(l => l.trim() !== ">");
    if (!lines.length) return "";
    if (lines.every(l => l.startsWith(">"))) return `<blockquote>${lines.map(l => esc(l.replace(/^>\s?/, ""))).join("<br>")}</blockquote>`;
    const body = lines.map(l => esc(l)).join("<br>").replace(/\*\*([^*]+)\*\*/g, "<b>$1</b>");
    return /^\[.*\]$/.test(block.trim()) ? `<p class="muted small">${body}</p>` : `<p>${body}</p>`;
  }).join("");
}
function showIntro() {
  if (!state.intro.length) {
    j("/api/intro").then(d => { state.intro = d; if (d.length) showIntro(); }).catch(() => toast("Введение не загрузилось."));
    return;
  }
  state.introI = 0;
  openModal("view-intro");
  renderIntro();
}
const introTitle = s => s.title.replace(/^Экран \d+\.\s*/, "");
function renderIntro() {
  if (!$("#introNext") || !state.intro.length) return;
  const s = state.intro[state.introI];
  $("#introBox").innerHTML = (s.image ? `<img src="${esc(s.image)}" alt="Титульный лист тафсира Ибн Аби Хатима">` : "") +
    `<h2>${esc(introTitle(s))}</h2>${introHtml(L.introBody(introTitle(s), s.text))}`;
  const ic = $("#introContent");
  if (ic.scrollToTop) ic.scrollToTop(0);
  $("#introNext").textContent = L.nextIntroStep(state.introI, state.intro.length) === null ? "Начать чтение" : "Далее";
  $("#introPrev").hidden = state.introI === 0;
  $("#introDots").innerHTML = state.intro.map((x, i) => `<i class="${i === state.introI ? "on" : ""}"></i>`).join("");
}

// ---------- 99 имён Аллаха ----------
async function renderNames() {
  if (!state.names99) {
    $("#namesList").innerHTML = `<div class="loading">${svg("loader-2", "spin")}</div>`;
    try { state.names99 = await j("/api/names99"); }
    catch { $("#namesList").innerHTML = `<p class="empty">Не удалось загрузить 99 имён.</p>`; return; }
  }
  const d = state.names99;
  const ar = state.namesLang === "ar";
  $("#namesHead").innerHTML = `<p class="names-sub">${esc(d.subtitle || "")}</p>
    <div class="names-hadith">
      <p class="names-hadith-q">«${esc(d.hadith_ru || "")}»</p>
      <details class="names-more">
        <summary>Иснад, история и арабский оригинал ▾</summary>
        <div class="names-more-body">
          <div class="names-lang">
            <button class="chip${!ar ? " on" : ""}" data-nlang="ru" type="button">По-русски</button>
            <button class="chip${ar ? " on" : ""}" data-nlang="ar" type="button">По-арабски</button>
          </div>
          ${ar
            ? `<div class="names-more-ar" lang="ar" dir="rtl"><p>${esc(d.isnad_ar || "")}</p><p>«${esc(d.hadith_ar || "")}»</p><p>${esc(d.story_ar || "")}</p></div>`
            : `<p>${esc(d.isnad_ru || "")}</p><p>${esc(d.story_ru || "")}</p>`}
        </div>
      </details>
    </div>`;
  renderNamesList();
  $("#namesFoot").innerHTML = (d.sources && d.sources.length)
    ? `<div class="names-sources"><b>Источники</b>${d.sources.map(x => `<div>${esc(x)}</div>`).join("")}</div>` : "";
}
function renderNamesList() {
  if (!state.names99) return;
  const groups = L.filterNames99(state.names99.groups, state.namesQ);
  if (!groups.length) {
    $("#namesList").innerHTML = `<p class="empty">Ничего не найдено по запросу «${esc(state.namesQ)}».</p>`;
    return;
  }
  $("#namesList").innerHTML = groups.map(g => `<section class="names-grp">
    <div class="names-grp-head">
      <div class="names-grp-t">
        <b>${g.surah}. ${esc(g.title)}</b>
        <small>${esc(g.ar_title || "")} · ${g.names.length} ${L.plural(g.names.length, "имя", "имени", "имён")}</small>
      </div>
      <button class="names-open" type="button" data-open-surah="${g.surah}">Сура →</button>
    </div>
    <div class="names-cards">
      ${g.names.map(it => `<button class="name-card" type="button" data-copy-name="${esc(`${it.ar} - ${it.tr} (${it.ru}) · ${g.title}`)}">
        <span class="name-num">${it.num}</span>
        <span class="name-info"><div class="name-tr">${esc(it.tr)}</div><div class="name-ru">${esc(it.ru)}</div></span>
        <span class="name-ar" lang="ar" dir="rtl">${esc(it.ar)}</span>
      </button>`).join("")}
    </div>
  </section>`).join("");
}

// ---------- вкладки ----------
// Вкладки: Чтение | Оглавление (Суры/Джузы/Страницы) | Имена | Поиск | Закладки | Настройки (шторка)
let curTab = "surahs", curSeg = "surahs";
// Телефон: у каждого списка и у чтения своя прокрутка окна - запоминаем, чтобы при переходах не прыгать в начало
const listY = {};
let readerY = null, backY = null;
const listKey = () => curTab === "surahs" ? "surahs:" + curSeg : curTab;
function showList() {
  for (const v of ["surahs", "juz", "pages", "names", "search", "saved"]) {
    $("#view-" + v).hidden = curTab === "surahs" ? v !== curSeg : v !== curTab;
  }
  document.body.classList.toggle("tab-surahs", curTab === "surahs");
}
function showSeg(v) {
  curSeg = v;
  $("#seg").value = v;
  if (v === "juz") renderJuz();
  if (v === "pages") renderPages();
  showList();
}
function switchTab(t) {
  if (t === "settings") { openModal("settings"); return; }
  if (t === "read") {
    const p = state.surah ? { s: state.surah.number, a: curAyah || 1 } : (lastPos() || { s: 1, a: 1 });
    openSurah(p.s, p.a);
    return;
  }
  haptic("select");
  const reading = document.body.classList.contains("reading");
  const again = t === curTab && !reading;
  if (!desktop()) { if (reading) readerY = window.scrollY; else listY[listKey()] = window.scrollY; }
  curTab = t;
  $("#tabs").selectedTab = t;
  if (!desktop() && reading) {
    document.body.classList.remove("reading");
    $("#view-surah").hidden = true; $("#toTop").hidden = true;
    if (pushedReading) history.replaceState(null, "", location.pathname + location.search);
    pushedReading = false;
  }
  setChromeHidden(false);
  showList();
  if (t === "saved") renderSaved();
  if (t === "search") renderSearchHints();
  if (t === "names") renderNames();
  tgSync();
  // повторное нажатие на вкладку, как в iOS: наверх списка
  if (again) { $("#listPane").scrollTop = 0; listY[listKey()] = 0; }
  if (!desktop()) window.scrollTo(0, listY[listKey()] || 0);
}
function focusSearch() {
  switchTab("search");
  const s = $("#search");
  if (s.setFocus) s.setFocus(); else s.focus();
}

// ---------- запуск ----------
async function init() {
  await ionReady;
  initTelegram();
  applyTheme();
  icons();
  showList();
  try { state.surahs = await j("/api/surahs"); }
  catch (e) {
    $("#surahList").innerHTML = `<p class="empty">Не удалось загрузить список сур. Запустите сервер и обновите страницу.<br><button class="btn ghost" onclick="location.reload()" style="margin-top:12px">Обновить</button></p>`;
    return;
  }
  const FILTERS = [["","Все"],["seven","Семь длинных"],["сотые","Сотые"],["масани","Масани"],
    ["разделённые","Разделённые"],["длинные_разделённые","Длинные Разделённые"],
    ["средние_разделённые","Средние Разделённые"],["краткие_разделённые","Краткие Разделённые"]];
  $("#filters").innerHTML = FILTERS.map(([t, l]) =>
    `<button data-tag="${t}" class="chip${t === state.tag ? " on" : ""}" aria-pressed="${t === state.tag}">${l}</button>`).join("");
  renderList();

  j("/api/reciters").then(rec => {
    reciters = rec;
    const opt = r => `<option value="${esc(r.id)}">${esc(r.name)}</option>`;
    const [hl, rest] = recGroups();
    $("#reciterSel").innerHTML = `<optgroup label="Подсвечивают слова">${hl.map(opt).join("")}</optgroup>`
      + `<optgroup label="Без подсветки слов">${rest.map(opt).join("")}</optgroup>`;
    let saved = L.reciterId(ls.get("reciter", ""));
    if (!rec.some(r => r.id === saved)) saved = (rec[0] || {}).id;
    $("#reciterSel").value = saved || "";
    if (saved) ls.set("reciter", saved);
    syncReciterName();
  }).catch(() => toast("Список чтецов не загрузился, используется Мишари аль-Афаси."));
  j("/api/juz").then(d => {
    state.juz = d; renderJuz();
    $("#jumpJuz").innerHTML = `<option value="">Выбрать джуз</option>` + d.map(x => `<option value="${x.juz}">Джуз ${x.juz}</option>`).join("");
    if (state.pages.length) renderPages();
  }).catch(() => renderJuz());
  j("/api/pages").then(d => {
    state.pages = d; renderPages();
    $("#jumpPage").innerHTML = `<option value="">Выбрать страницу</option>` + d.map(p => `<option value="${p.page}">Стр. ${p.page}</option>`).join("");
  }).catch(() => renderPages());
  

  // настройки
  $("#speedSel").value = String(L.speedVal(ls.get("speed", "1")));
  $("#arFont").innerHTML = AR_FONTS.map(f => `<ion-select-option value="${f.id}">${esc(f.name)}</ion-select-option>`).join("");
  $("#arFont").value = (AR_FONTS.find(f => f.id === ls.get("arFont", "quran")) || AR_FONTS[0]).id;
  $("#arSize").value = Number(ls.get("fontSize", "1"));
  $("#trSize").value = Number(ls.get("trSize", "1"));
  $("#showTafsir").checked = ls.get("showTafsir", true);
  $("#showTr").checked = ls.get("showTr", false);
  $("#autoScroll").checked = ls.get("autoScroll", true);
  $("#hlWord").checked = ls.get("hlWord", true);

  bindEvents();

  if ("serviceWorker" in navigator && location.protocol !== "file:") {
    // новая версия sw.js включается сразу (skipWaiting); если страница уже работала со старой - предлагаем обновиться
    const hadController = !!navigator.serviceWorker.controller;
    navigator.serviceWorker.addEventListener("controllerchange", () => { if (hadController) showUpdateBar(); });
    navigator.serviceWorker.register(STATIC ? "sw.js?static=1" : "sw.js").then(reg => {
      // установленное приложение может неделями не перезагружаться: проверяем обновление при возврате и раз в 30 минут
      const check = () => reg.update().catch(() => { /* нет сети - проверим позже */ });
      document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") check(); });
      setInterval(check, 30 * 60 * 1000);
      initPush(reg);
    }).catch(() => { /* офлайн-режим недоступен - приложение работает онлайн */ });
  }
  initNotices();

  const hm = location.hash.match(/^#(\d{1,3})(?::(\d{1,3}))?$/);
  // ссылка t.me/<бот>?startapp=2_255 приходит в Mini App как start_param
  const sp = inTg && String((tg.initDataUnsafe || {}).start_param || "").match(/^(\d{1,3})(?:_(\d{1,3}))?$/);
  const last = lastPos();
  if (sp) openSurah(+sp[1], +sp[2] || 1, { push: false });
  else if (hm) openSurah(+hm[1], +hm[2] || 1, { push: false });
  else if (last && desktop()) openSurah(last.s, last.a, { push: false });
  if (!ls.get("introSeen", false)) showIntro();
}

function bindEvents() {
  $("#reciterSel").onchange = e => setReciter(e.target.value);
  $("#reciterItem").addEventListener("click", pickReciter);

  const search = $("#search");
  search.addEventListener("ionInput", () => setQuery(search.value || ""));
  search.addEventListener("ionClear", () => setQuery(""));
  search.addEventListener("keydown", e => {
    if (e.key === "Enter") {
      const q = search.value || "";
      const ref = L.parseRef(q, state.surahs);
      const list = L.filterSurahs(state.surahs, "", q);
      rememberQuery(q);
      if (ref) openSurah(ref.s, ref.a);
      else if (list.length === 1) openSurah(list[0].number, 1);
    } else if (e.key === "Escape" && search.value) {
      e.stopPropagation(); setQuery("");
    }
  });
  $("#searchHints").onclick = e => { const b = e.target.closest("[data-q]"); if (b) { setQuery(b.dataset.q); rememberQuery(b.dataset.q); } };
  $("#searchSurahs").onclick = e => { const r = e.target.closest(".surahRow"); if (r) { rememberQuery(state.query); openSurah(+r.dataset.n, 1); } };
  $("#seg").addEventListener("ionChange", e => showSeg(e.detail.value));
  $("#filters").onclick = e => {
    const b = e.target.closest("button"); if (!b) return;
    $$("#filters button").forEach(x => { x.classList.toggle("on", x === b); x.setAttribute("aria-pressed", String(x === b)); });
    state.tag = b.dataset.tag; renderList();
  };
  $("#surahList").onclick = e => { const r = e.target.closest(".surahRow"); if (r) openSurah(+r.dataset.n, 1); };
  $("#juzList").onclick = e => {
    const b = e.target.closest("[data-j]"); if (!b) return;
    const x = state.juz.find(z => z.juz === +b.dataset.j);
    if (x) openSurah(x.start[0], x.start[1]);
  };
  $("#pagesList").onclick = e => {
    const b = e.target.closest("[data-p]"); if (!b) return;
    const p = state.pages.find(z => z.page === +b.dataset.p);
    if (p) openSurah(p.s, p.a);
  };
  const nSearch = $("#namesSearch");
  if (nSearch) {
    nSearch.addEventListener("ionInput", () => { state.namesQ = nSearch.value || ""; renderNamesList(); });
    nSearch.addEventListener("ionClear", () => { state.namesQ = ""; renderNamesList(); });
  }
  $("#namesHead").onclick = e => {
    const b = e.target.closest("[data-nlang]");
    if (!b) return;
    state.namesLang = b.dataset.nlang;
    const det = $("#namesHead details");
    const wasOpen = det && det.open;
    renderNames();
    if (wasOpen) { const d2 = $("#namesHead details"); if (d2) d2.open = true; }
  };
  $("#namesList").onclick = e => {
    const op = e.target.closest("[data-open-surah]");
    if (op) { openSurah(+op.dataset.openSurah, 1); return; }
    const cp = e.target.closest("[data-copy-name]");
    if (cp) {
      const txt = cp.dataset.copyName;
      if (navigator.clipboard && navigator.clipboard.writeText) {
        navigator.clipboard.writeText(txt).then(() => toast("Имя скопировано")).catch(() => toast("Не удалось скопировать"));
      }
    }
  };
  $("#savedList").onclick = e => {
    const rm = e.target.closest("[data-rm]");
    if (rm) {
      removeBookmark(rm.dataset.rm); afterSavedChange(rm.dataset.rm);
      toast(noteOf(rm.dataset.rm) ? "Закладка удалена, заметка осталась" : "Закладка удалена");
      return;
    }
    const fold = e.target.closest("[data-fold]"); if (fold) { chooseFolder(fold.dataset.fold); return; }
    const note = e.target.closest("[data-note]"); if (note) { editNote(note.dataset.note); return; }
    const b = e.target.closest("[data-s]"); if (b) openSurah(+b.dataset.s, +b.dataset.a);
  };
  $("#savedChips").onclick = async e => {
    const c = e.target.closest("[data-filter]");
    if (c) { state.savedFilter = c.dataset.filter; renderSaved(); return; }
    if (e.target.closest("[data-newfolder]")) { const f = await createFolder(); if (f) { state.savedFilter = f.id; renderSaved(); } }
  };
  $("#savedTools").onclick = e => {
    const r = e.target.closest("[data-renfolder]"); if (r) { renameFolder(r.dataset.renfolder); return; }
    const d = e.target.closest("[data-delfolder]"); if (d) deleteFolder(d.dataset.delfolder);
  };
  $("#savedList").onkeydown = e => {
    if ((e.key === "Enter" || e.key === " ") && e.target.matches(".surahRow")) { e.preventDefault(); openSurah(+e.target.dataset.s, +e.target.dataset.a); }
  };
  $("#searchRes").onclick = e => { const b = e.target.closest(".resRow"); if (b) { rememberQuery(state.query); openSurah(+b.dataset.s, +b.dataset.a); } };
  document.addEventListener("click", e => {
    const o = e.target.closest("[data-open]");
    if (o) { const [s, a] = o.dataset.open.split(":").map(Number); openSurah(s, a); return; }
    if (e.target.closest("[data-intro]")) showIntro();
  });

  $("#backBtn").onclick = () => { if (!desktop()) backY = window.scrollY; if (pushedReading) history.back(); else closeReader(); };
  // Запись списка помечена {list: 1} (openSurah): «назад» на неё - закрыть чтение.
  // Запись без состояния, но с #сура:аят - адрес введён руками в открытом приложении: открыть аят.
  window.addEventListener("popstate", e => {
    const hm = location.hash.match(/^#(\d{1,3})(?::(\d{1,3}))?$/);
    if (e.state && e.state.reading) {
      if (hm) openSurah(+hm[1], +hm[2] || 1, { push: false });
    } else if (!e.state && hm) {
      openSurah(+hm[1], +hm[2] || 1);
    } else if (document.body.classList.contains("reading") && !desktop()) {
      pushedReading = false; closeReader();
    }
  });
  $("#ayahGrid").onclick = e => { const b = e.target.closest("[data-ay]"); if (b) { scrollToAyah(+b.dataset.ay, true); setCurAyah(+b.dataset.ay); } };
  $("#ayahs").onclick = e => {
    const s = state.surah; if (!s) return;
    const btn = e.target.closest("button");
    if (!btn) {
      // тап по арабскому слову - его перевод; мимо слов - меню аята (если не выделяли текст)
      const ar = e.target.closest(".ar");
      if (!ar || String(window.getSelection() || "").trim()) return;
      const w = e.target.closest(".w");
      if (w) {
        if (w.classList.contains("on") && wordTip) hideWord();
        else showWord(ar.closest(".ayah"), [+w.dataset.w]);
        e.stopPropagation();
      } else ayahActions(+ar.closest(".ayah").dataset.a);
      return;
    }
    if (btn.classList.contains("play")) {
      const idx = s.ayahs.findIndex(a => a.audio === +btn.dataset.g);
      if (playSurahInfo && playSurahInfo.number === s.number && idx === pi) { player.paused ? player.play() : player.pause(); }
      else startPlaylist(s, idx);
    } else if (btn.classList.contains("rep")) {
      repeatAyah(s, s.ayahs.findIndex(a => a.number === +btn.dataset.rep));
    } else if (btn.classList.contains("bm")) {
      toggleBookmark(btn.dataset.bm);
    } else if (btn.classList.contains("cp")) {
      copyAyah(s, s.ayahs.find(x => x.number === +btn.dataset.cp));
    } else if (btn.classList.contains("ayah-note")) {
      editNote(btn.dataset.note);
    } else if (btn.classList.contains("img")) {
      ayahImage(s, s.ayahs.find(x => x.number === +btn.dataset.img));
    } else if (btn.classList.contains("sh")) {
      shareAyah(s, s.ayahs.find(x => x.number === +btn.dataset.sh));
    } else if (btn.classList.contains("more")) {
      ayahActions(+btn.dataset.more);
    } else if (btn.classList.contains("tf-play")) {
      startPlaylist(s, s.ayahs.findIndex(a => a.number === +btn.dataset.playTf), "tf");
    } else if (btn.classList.contains("tf-more")) {
      const tf = btn.closest(".tf");
      const open = tf.classList.toggle("clamp") === false;
      btn.innerHTML = svg(open ? "chevron-up" : "chevron-down") + (open ? "Свернуть" : "Читать полностью");
      if (!open) tf.scrollIntoView({ block: "nearest" });
    }
  };
  $("#playSurah").onclick = () => { if (state.surah) startPlaylist(state.surah, Math.max(0, (curAyah || 1) - 1)); };
  $("#stopBtn").onclick = stopPlayer;
  initPlayerDrag();
  $("#ppBtn").onclick = () => { if (player.ended) playStep(qi); else if (player.paused) player.play().catch(() => {}); else player.pause(); };
  $("#loopBtn").onclick = () => setLoop(!state.loop);
  $("#nextAyah").onclick = () => { if (qi + 1 < playQueue.length) playStep(qi + 1); };
  $("#prevAyah").onclick = () => { if (player.currentTime > 3) player.currentTime = 0; else if (qi > 0) playStep(qi - 1); };
  if ($("#playerModes")) $("#playerModes").onclick = e => {
    const mb = e.target.closest("[data-amode]");
    if (mb) {
      ls.set("audioMode", mb.dataset.amode);
      if (playSurahInfo && playlist.length) startPlaylist({ ...playSurahInfo, ayahs: playlist }, Math.max(0, pi));
      else syncPlayerModes();
      return;
    }
    const tb = e.target.closest("[data-atf]");
    if (tb) {
      ls.set("audioTf", !audioWithTf());
      if (playSurahInfo && playlist.length) startPlaylist({ ...playSurahInfo, ayahs: playlist }, Math.max(0, pi));
      else syncPlayerModes();
    }
  };
  $("#speedSel").onchange = e => { player.playbackRate = L.speedVal(e.target.value); ls.set("speed", e.target.value); };
  $("#prog").oninput = e => { if (player.duration) player.currentTime = e.target.value / 100 * player.duration; };
  if ("mediaSession" in navigator) {
    const ms = navigator.mediaSession;
    ms.setActionHandler("play", () => player.play().catch(() => {}));
    ms.setActionHandler("pause", () => player.pause());
    ms.setActionHandler("nexttrack", () => $("#nextAyah").click());
    ms.setActionHandler("previoustrack", () => $("#prevAyah").click());
  }

  const switchSurah = d => { if (!state.surah) return; const n = state.surah.number + d; if (n >= 1 && n <= 114) openSurah(n, 1); };
  $("#prevSurahTop").onclick = () => switchSurah(-1);
  $("#nextSurahTop").onclick = () => switchSurah(1);
  window.addEventListener("scroll", onChromeScroll, { passive: true });
$("#readerPane").addEventListener("scroll", hideWord, { passive: true });

  // свайп влево/вправо по тексту - следующая/предыдущая сура (полоса номеров аятов прокручивается сама)
  let tx = 0, ty = 0, tt = 0;
  const vs = $("#view-surah");
  vs.addEventListener("touchstart", e => { const t = e.touches[0]; tx = t.clientX; ty = t.clientY; tt = Date.now(); }, { passive: true });
  vs.addEventListener("touchend", e => {
    const t = e.changedTouches[0], dx = t.clientX - tx, dy = t.clientY - ty;
    if (Date.now() - tt > 600 || Math.abs(dx) < 90 || Math.abs(dy) > Math.abs(dx) * 0.4) return;
    if (e.target.closest(".ayahstrip, input, select")) return;
    switchSurah(dx < 0 ? 1 : -1);
  }, { passive: true });

  $$("#tabs ion-tab-button").forEach(b => { b.addEventListener("click", () => switchTab(b.dataset.tab)); });
  $("#titleBtn").onclick = () => openJump();

  $("#themeBtn").onclick = () => { ls.set("dark", !isDark()); applyTheme(); };
  $("#themeSeg").addEventListener("ionChange", e => { ls.set("dark", e.detail.value === "dark"); applyTheme(); });
  $("#settingsBtn").onclick = () => openModal("settings");
  $("#closeSettings").onclick = () => closeModal("settings");
  document.addEventListener("click", e => {
    const zMenu = e.target.closest("[data-zoom-menu]");
    if (zMenu) { toggleZoomPop(zMenu.closest(".zoom-ctl")); return; }
    const zSet = e.target.closest("[data-zoom-set]");
    if (zSet) { setZoom(+zSet.dataset.zoomSet); return; }
    const zb = e.target.closest("[data-zoom]");
    if (zb) { stepZoom(+zb.dataset.zoom); return; }
    if (zoomPop && !e.target.closest(".zoom-ctl")) closeZoomPop();
  });
  document.addEventListener("keydown", e => { if (e.key === "Escape" && zoomPop) closeZoomPop(); });
  $$(".zoom-ctl").forEach(box => {
    box.addEventListener("pointerenter", lockTopZoom);
    box.addEventListener("pointerleave", unlockTopZoom);
    box.addEventListener("wheel", e => {
      e.preventDefault();
      lockTopZoom();
      const now = Date.now();
      if (now - zoomWheelAt < 80) return;
      zoomWheelAt = now;
      if (e.deltaY < 0) stepZoom(0.1);
      else if (e.deltaY > 0) stepZoom(-0.1);
    }, { passive: false });
  });
  window.matchMedia("(min-width: 768px)").addEventListener("change", () => { closeZoomPop(); applyZoom(); });
  $("#searchBtn").onclick = focusSearch;
  $("#arFont").addEventListener("ionChange", e => {
    const wasHafs = ls.get("arFont", "quran") === "hafs";
    ls.set("arFont", e.detail.value); applyTheme();
    // знаки для KFGQPC меняются в самом тексте (arFix) - перерисовать суру на том же аяте
    if (state.surah && wasHafs !== (e.detail.value === "hafs")) {
      const keep = curAyah;
      renderSurah(state.surah);
      if (keep) { scrollToAyah(keep); setCurAyah(keep); }
    }
  });
  $("#arSize").addEventListener("ionInput", e => setArSize(e.detail.value));
  $("#trSize").addEventListener("ionInput", e => { ls.set("trSize", String(e.detail.value)); applyTheme(); });
  $("#showTafsir").addEventListener("ionChange", e => { ls.set("showTafsir", e.detail.checked); applyTheme(); });
  $("#showTr").addEventListener("ionChange", e => { ls.set("showTr", e.detail.checked); applyTheme(); });
  $("#autoScroll").addEventListener("ionChange", e => ls.set("autoScroll", e.detail.checked));
  $("#hlWord").addEventListener("ionChange", e => { ls.set("hlWord", e.detail.checked); prepWords(); });
  $("#openIntro").onclick = async () => { await $("#settings").dismiss(); showIntro(); };
  for (const id of MODALS) {
    $("#" + id).addEventListener("ionModalDidDismiss", e => { if (e.target.id === id) onModalClosed(id); });
  }
  const arNow = () => Number(ls.get("fontSize", "1"));
  $("#fMinus").onclick = () => setArSize(arNow() - 0.1);
  $("#fPlus").onclick = () => setArSize(arNow() + 0.1);

  $("#introNext").onclick = () => {
    const nx = L.nextIntroStep(state.introI, state.intro.length);
    if (nx === null) closeModal("view-intro"); else { state.introI = nx; renderIntro(); }
  };
  $("#introPrev").onclick = () => { if (state.introI > 0) { state.introI--; renderIntro(); } };
  $("#introSkip").onclick = () => closeModal("view-intro");
  $("#introClose").onclick = () => closeModal("view-intro");

  const openJump = () => {
    { const cs = state.surahs.find(x => x.number === (state.surah ? state.surah.number : (lastPos() || { s: 1 }).s)); $("#jumpSurah").value = cs ? `${cs.number}. ${cs.translation}` : ""; }
    syncJumpMax();
    $("#jumpN").value = "";
    $("#jumpJuz").value = ""; $("#jumpPage").value = "";
    openModal("jumpSheet");
  };
  $("#fabJump").onclick = openJump;
  $("#installApp").addEventListener("click", () => { closeModal("settings"); installApp(); });
  $("#pushToggle").addEventListener("ionChange", e => setPush(e.detail.checked));
  syncInstall();
  $("#toTop").onclick = () => {
    haptic("light");
    const smooth = matchMedia("(prefers-reduced-motion: reduce)").matches ? "auto" : "smooth";
    if (desktop()) $("#readerPane").scrollTo({ top: 0, behavior: smooth }); else window.scrollTo({ top: 0, behavior: smooth });
    setChromeHidden(false);
  };
  let jumpAl = null, jumpSw = null;
  const jnorm = v => String(v || "").toLowerCase().replace(/[\u044a\u044c'`\u02bc\u2019\-\s]/g, "");
  const jumpSurahNum = () => {
    const raw = $("#jumpSurah").value.trim();
    if (!raw) return 0;
    const m = raw.match(/^(\d+)/);
    if (m && state.surahs.some(x => x.number === +m[1])) return +m[1];
    const q = jnorm(raw);
    const al = x => jnorm(x.translation) + "|" + jnorm(x.translation).replace(/^(al|\u0430\u043b\u044c|\u0430\u043b\u044e|\u0430\u043b\u0438|\u0430\u043b)/, "") + "|" + jnorm(x.englishName) + (x.number === 3 ? "|\u0430\u043b\u0438\u0438\u043c\u0440\u0430\u043d|\u0430\u043b\u0438\u0438\u043c\u0440\u043e\u043d" : "");
    const sw = x => al(x).split("|").some(v => v.startsWith(q));
    const hit = state.surahs.find(x => jnorm(x.translation) === q) || state.surahs.find(sw) || state.surahs.find(x => al(x).includes(q));
    jumpAl = al; jumpSw = sw;
    return hit ? hit.number : 0;
  };
  const syncJumpMax = () => {
    const s = state.surahs.find(x => x.number === jumpSurahNum());
    $("#jumpN").max = s ? s.numberOfAyahs : 286;
    $("#jumpN").placeholder = s ? `1-${s.numberOfAyahs}` : "1";
  };
  const jmenu = $("#jumpSurahMenu"), jinp = $("#jumpSurah");
  let jsel = -1;
  const jshow = (on) => { jmenu.hidden = !on; jinp.setAttribute("aria-expanded", on ? "true" : "false"); };
  const jpick = (n) => { const s = state.surahs.find(x => x.number === n); if (!s) return; jinp.value = `${s.number}. ${s.translation}`; jshow(false); syncJumpMax(); $("#jumpN").focus(); };
  const jrender = (all) => {
    const raw = jinp.value.trim(); const q = all ? "" : jnorm(raw.replace(/^\d+\.\s*/, ""));
    const num = /^\d+$/.test(raw) ? raw : "";
    if (!jumpAl) jumpSurahNum();
    let list = state.surahs.filter(x => !q && !num ? true : (num ? String(x.number).startsWith(num) : jumpAl(x).includes(q)));
    if (q && jumpSw) list.sort((a, b) => (jumpSw(b) ? 1 : 0) - (jumpSw(a) ? 1 : 0));
    jsel = list.length ? 0 : -1;
    jmenu.innerHTML = list.length ? list.map((s, i) => `<button type="button" role="option" data-n="${s.number}" class="${i === 0 ? "on" : ""}"><b>${s.number}</b>${esc(s.translation)}<small>${ayahsWord(s.numberOfAyahs)}</small></button>`).join("") : `<div class="empty">Ничего не найдено</div>`;
    jshow(true);
    const cur = jmenu.querySelector(".on"); if (cur) cur.scrollIntoView({ block: "nearest" });
  };
  jmenu.onmousedown = e => e.preventDefault();
  jmenu.onclick = e => { const b = e.target.closest("button[data-n]"); if (b) jpick(+b.dataset.n); };
  jinp.oninput = () => { syncJumpMax(); jrender(false); };
  jinp.onchange = syncJumpMax;
  jinp.onfocus = e => { e.target.select(); jrender(true); };
  jinp.onblur = () => setTimeout(() => jshow(false), 120);
  jinp.onkeydown = e => {
    const items = [...jmenu.querySelectorAll("button[data-n]")];
    if (e.key === "ArrowDown" || e.key === "ArrowUp") {
      if (jmenu.hidden) jrender(false);
      e.preventDefault(); if (!items.length) return;
      jsel = (jsel + (e.key === "ArrowDown" ? 1 : -1) + items.length) % items.length;
      items.forEach((b, i) => b.classList.toggle("on", i === jsel)); items[jsel].scrollIntoView({ block: "nearest" });
    } else if (e.key === "Enter") {
      if (!jmenu.hidden && items[jsel]) { e.preventDefault(); jpick(+items[jsel].dataset.n); }
    } else if (e.key === "Escape" && !jmenu.hidden) { e.stopPropagation(); jshow(false); }
  };
  $("#jumpClose").onclick = () => closeModal("jumpSheet");
  const jumpGo = () => {
    const s = jumpSurahNum() || (state.surah ? state.surah.number : 1);
    const sur = state.surahs.find(x => x.number === s);
    let n = parseInt($("#jumpN").value, 10) || 1;
    if (sur && n > sur.numberOfAyahs) { toast(`В суре ${s} всего ${ayahsWord(sur.numberOfAyahs)}`); n = sur.numberOfAyahs; }
    closeModal("jumpSheet");
    openSurah(s, Math.max(1, n));
  };
  $("#jumpGo").onclick = jumpGo;
  $("#jumpN").onkeydown = e => { if (e.key === "Enter") jumpGo(); };
  $("#jumpJuz").onchange = e => { const x = state.juz.find(z => z.juz === +e.target.value); if (x) { closeModal("jumpSheet"); openSurah(x.start[0], x.start[1]); } };
  $("#jumpPage").onchange = e => { const p = state.pages.find(z => z.page === +e.target.value); if (p) { closeModal("jumpSheet"); openSurah(p.s, p.a); } };

  // Escape и тап по фону закрывают шторки силами Ionic
  document.addEventListener("keydown", e => {
    const typing = /^(INPUT|SELECT|TEXTAREA)$/.test(document.activeElement?.tagName || "");
    if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") { e.preventDefault(); focusSearch(); return; }
    if (typing || openModalId() || e.ctrlKey || e.metaKey || e.altKey) return;
    if (e.key === "/") { e.preventDefault(); focusSearch(); }
    else if (e.key === " " && pi >= 0 && !e.target.closest("button")) { e.preventDefault(); $("#ppBtn").click(); }
    else if ((e.key === "ArrowLeft" || e.key === "ArrowRight") && state.surah && !$("#view-surah").hidden) {
      e.preventDefault(); switchSurah(e.key === "ArrowRight" ? 1 : -1);
    }
  });
  let wasDesktop = desktop(), ioT = 0;
  window.addEventListener("resize", () => {
    clearTimeout(ioT); ioT = setTimeout(watchAyahs, 200); // другая высота шапки или область прокрутки (ПК/телефон)
    const d = desktop();
    if (d === wasDesktop) return;
    wasDesktop = d;
    // прокрутка переходит между окном (телефон) и панелью чтения (ПК) - вернуть тот же аят
    if (state.surah && curAyah > 1) pinAyah(curAyah);
    if (d && !state.surah) { $("#welcome").hidden = false; $("#view-surah").hidden = true; $("#toTop").hidden = true; }
    if (!d && state.surah && !document.body.classList.contains("reading")) document.body.classList.add("reading");
    renderContinue();
  });
}

init().catch(e => { console.warn("Ошибка запуска", e); toast("Приложение запустилось с ошибкой. Обновите страницу."); });
