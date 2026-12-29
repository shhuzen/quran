// Чистые функции логики (браузер + тесты node --test)
// Ключ сравнения: без регистра, ё=е, без дефисов/пробелов/апострофов («аль бакара» = «Аль-Бакара»)
function norm(s) { return String(s || "").toLowerCase().replace(/ё/g, "е").replace(/[\s\-‐–—'’ʼ`]/g, ""); }
function filterSurahs(surahs, tag, query) {
  let list = surahs;
  if (tag) list = list.filter(s => s.tags.includes(tag));
  const q = String(query || "").trim();
  if (q) {
    const n = norm(q);
    list = list.filter(s => String(s.number) === q || norm(s.translation).includes(n) || norm(s.name).includes(n));
  }
  return list;
}
// Аудио по аяту из EveryAyah: файл SSSAAA.mp3. Сервер отвечает на Range кодом 206 - это нужно Safari на iPhone.
// mirror = зеркало quranicaudio.com на случай, если основной сервер не ответил.
const AUDIO_HOSTS = ["https://everyayah.com/data/", "https://mirrors.quranicaudio.com/everyayah/"];
const HF_RECITATIONS = {
  Ayman_Suwaid_Muallim_HF: {
    base: "https://huggingface.co/datasets/zaibihsn/Quranic-Recitation-Data/resolve/main/Ayman%20Suwaid%20(Muallim)/Verses/",
    mirror: "https://cdn.mualim.app/ayman-suwaid-muallim/",
  },
};
function audioUrl(reciterId, surah, ayah, mirror) {
  const p = n => String(n).padStart(3, "0");
  const hf = HF_RECITATIONS[reciterId];
  if (hf) {
    const s3 = p(surah), a3 = p(ayah);
    return mirror ? `${hf.mirror}${s3}${a3}.opus` : `${hf.base}${s3}/${s3}${a3}.opus`;
  }
  return `${AUDIO_HOSTS[mirror ? 1 : 0]}${reciterId}/${p(surah)}${p(ayah)}.mp3`;
}
// Сохранённый чтец из версий до 2.4 (id alquran.cloud) -> папка EveryAyah
const OLD_RECITERS = {
  "ar.alafasy": "Alafasy_128kbps", "ar.husary": "Husary_128kbps", "ar.husarymujawwad": "Husary_128kbps_Mujawwad",
  "ar.minshawi": "Minshawy_Murattal_128kbps", "ar.mahermuaiqly": "MaherAlMuaiqly128kbps", "ar.muhammadayyoub": "Muhammad_Ayyoub_128kbps",
  "ar.muhammadjibreel": "Muhammad_Jibreel_128kbps", "ar.hudhaify": "Hudhaify_128kbps", "ar.shaatree": "Abu_Bakr_Ash-Shaatree_128kbps",
  "ar.ahmedajamy": "Ahmed_ibn_Ali_al-Ajamy_128kbps_ketaballah.net", "ar.abdulbasitmurattal": "Abdul_Basit_Murattal_64kbps",
  "ar.abdullahbasfar": "Abdullah_Basfar_64kbps",
};
function reciterId(saved) {
  const id = String(saved || "").replace(/-2$/, "");
  return OLD_RECITERS[id] || id || "Alafasy_128kbps";
}
function nextIntroStep(i, total) { return i + 1 < total ? i + 1 : null; }
// Закладки: ключ аята "s:a", добавка/убавка из списка
function toggleBm(list, key) {
  const i = list.indexOf(key);
  if (i >= 0) list.splice(i, 1); else list.push(key);
  return list;
}
// Скорость воспроизведения: значение из select, по умолчанию 1
function speedVal(v) { const x = parseFloat(v); return x > 0 ? x : 1; }
// Сниппет поиска: подсветка совпадения тегами <b> (без учёта регистра и ё)
function snippetHtml(snippet, q) {
  const esc = s => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  const fold = s => s.toLowerCase().replace(/ё/g, "е");
  const i = fold(snippet).indexOf(fold(q));
  if (!q || i < 0) return esc(snippet);
  return esc(snippet.slice(0, i)) + "<b>" + esc(snippet.slice(i, i + q.length)) + "</b>" + esc(snippet.slice(i + q.length));
}
// «2:255», «2 255», «2.255» -> {s, a}; проверка границ по списку сур
function parseRef(text, surahs) {
  const m = String(text || "").trim().match(/^(\d{1,3})\s*[:. ]\s*(\d{1,3})$/);
  if (!m) return null;
  const s = +m[1], a = +m[2];
  const sur = (surahs || []).find(x => x.number === s);
  if (!sur || a < 1 || a > sur.numberOfAyahs) return null;
  return { s, a };
}
// 1 аят, 2 аята, 5 аятов
function plural(n, one, few, many) {
  const m10 = n % 10, m100 = n % 100;
  if (m10 === 1 && m100 !== 11) return one;
  if (m10 >= 2 && m10 <= 4 && (m100 < 12 || m100 > 14)) return few;
  return many;
}
function fmtTime(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
  return m + ":" + String(s).padStart(2, "0");
}
// Поиск без сервера (статическая версия, GitHub Pages): то же, что /api/search в backend/server.py.
// rows: [[сура, аят, перевод, тафсир], ...]
const foldText = s => String(s || "").toLowerCase().replace(/ё/g, "е");
function snippetOf(src, ql, qlen) {
  const i = foldText(src).indexOf(ql);
  if (i < 0) return [src.slice(0, 150).trim(), false, false];
  let s = Math.max(0, i - 60);
  if (s > 0) { const sp = src.lastIndexOf(" ", s - 1); if (sp >= 0 && s - sp < 20) s = sp + 1; }
  let e = Math.min(src.length, i + qlen + 90);
  const sp = src.indexOf(" ", e);
  if (sp >= 0 && sp - e < 20) e = sp;
  return [src.slice(s, e).trim(), s > 0, e < src.length];
}
function searchRows(rows, query, limit = 50) {
  const q = String(query || "").replace(/\s+/g, " ").trim();
  if (q.length < 2) return { query: q, total: 0, results: [] };
  const ql = foldText(q), results = [];
  let total = 0;
  for (const [s, a, tr, tf] of rows) {
    const inTr = foldText(tr).includes(ql);
    if (!inTr && !foldText(tf).includes(ql)) continue;
    total++;
    if (results.length >= limit) continue;
    const [snippet, cutLeft, cutRight] = snippetOf(inTr ? tr : tf, ql, q.length);
    results.push({ surah: s, ayah: a, in: inTr ? "translation" : "tafsir", snippet, cutLeft, cutRight });
  }
  return { query: q, total, results };
}
// Текст экрана введения: убрать первую строку, если она повторяет заголовок экрана
// («Запрет толковать Куран от себя.», «Примечание переводчика:»), и линии-разделители «---»
function introBody(title, text) {
  const key = s => String(s || "").replace(/\*\*/g, "").replace(/[\s.:;!]+$/g, "").replace(/\s+/g, " ").trim().toLowerCase().replace(/ё/g, "е");
  const lines = String(text || "").split("\n").filter(l => !/^\s*([-_*])\1{2,}\s*$/.test(l));
  const first = lines.findIndex(l => l.trim());
  if (first >= 0 && key(lines[first]) === key(title)) lines.splice(first, 1);
  return lines.join("\n").replace(/^\s*\n+/, "").replace(/\n+\s*$/, "");
}
// Цитаты (прямая речь) в тафсире: «...» и "..." с вложенностью. Возвращает внешние пары [начало, конец] включительно.
// Прямая кавычка открывает после начала/пробела/скобки/двоеточия перед буквой, закрывает после буквы/знака перед
// пробелом/знаком/концом; непарные кавычки пропускаются, чтобы цвет не растекался до конца абзаца.
function quoteRanges(t) {
  const stack = [], pairs = [];
  let brace = 0;
  for (let i = 0; i < t.length; i++) {
    const c = t[i];
    // внутри {аята} кавычки - часть аята (речь в самом аяте), не прямая речь толкователя
    if (c === "{") brace++;
    else if (c === "}") brace = Math.max(0, brace - 1);
    if (brace) continue;
    let kind = null;
    if (c === "«") kind = "open";
    else if (c === "»") kind = "close";
    else if (c === '"') {
      const p = i ? t[i - 1] : "", n = t[i + 1] || "";
      if ((!p || /[\s(«:\[{\-–]/.test(p)) && n && !/\s/.test(n)) kind = "open";
      else if (p && !/\s/.test(p) && (!n || /[\s.,;:!?)»…\-–]/.test(n))) kind = "close";
    }
    if (kind === "open") stack.push({ i, ch: c === "«" ? "»" : '"' });
    else if (kind === "close") {
      let k = stack.length - 1;
      while (k >= 0 && stack[k].ch !== c) k--;
      if (k >= 0) { pairs.push([stack[k].i, i]); stack.length = k; }
    }
  }
  pairs.sort((a, b) => a[0] - b[0] || b[1] - a[1]);
  const out = [];
  for (const p of pairs) if (!out.length || p[0] > out[out.length - 1][1]) out.push(p);
  return out;
}
// Арабский текст аята -> куски: слова (w - номер слова) и знаки остановки/пробелы (w = -1).
// Знаки остановки (ۚ ۖ ۗ ...) в тексте Танзиля стоят отдельно и словами не считаются.
function arTokens(text) {
  let k = 0;
  return String(text || "").split(/(\s+)/).filter(Boolean)
    .map(t => ({ t, w: /^\s+$/.test(t) || /^[\u06D6-\u06ED]+$/.test(t) ? -1 : k++ }));
}
// Слова idxs (номера) -> места в нашем переводе tr и текст подсказки.
// w - перевод по словам: [начало, конец] в tr, несколько кусков [[н, к], [н, к]] (слово разорвано в русском:
// «не … последуешь») или строка, если слова в переводе нет.
// Соседние места, между которыми только пробелы и знаки, сливаются: «Сердца наши» + «покрыты» = «Сердца наши покрыты».
function wbwPick(tr, w, idxs) {
  const ranges = [], extra = [];
  for (const i of [...new Set(idxs)].sort((a, b) => a - b)) {
    const x = w && w[i];
    if (Array.isArray(x) && Array.isArray(x[0])) { for (const r of x) if (Array.isArray(r) && r[1] <= tr.length) ranges.push([r[0], r[1]]); }
    else if (Array.isArray(x) && x[1] <= tr.length) ranges.push([x[0], x[1]]);
    else if (typeof x === "string" && x) extra.push(x);
  }
  ranges.sort((a, b) => a[0] - b[0]);
  const merged = [];
  for (const r of ranges) {
    const last = merged[merged.length - 1];
    if (last && r[0] <= last[1]) last[1] = Math.max(last[1], r[1]);
    else if (last && /^[\s,.;:!?«»"'()–—-]*$/.test(tr.slice(last[1], r[0]))) last[1] = r[1];
    else merged.push(r);
  }
  const text = [...merged.map(([a, b]) => tr.slice(a, b)), ...extra].join(" … ");
  return { ranges: merged, text, literal: !merged.length && extra.length > 0 };
}
// Папки закладок и заметки. Хранение: bm - список «сура:аят» (как раньше), bmFolder - {ключ: id папки},
// folders - [{id, name, color}], notes - {ключ: {t: текст, d: время}}. Цвета без зелёного.
const FOLDER_COLORS = ["blue", "amber", "violet", "rose", "cyan", "slate"];
const DEFAULT_FOLDERS = [
  { id: "learn", name: "Выучить", color: "blue" },
  { id: "reread", name: "Перечитать", color: "amber" },
  { id: "lesson", name: "Для урока", color: "violet" },
];
const keyCmp = (x, y) => { const [a, b] = x.split(":").map(Number), [c, d] = y.split(":").map(Number); return a - c || b - d; };
// Строки вкладки «Закладки»: filter = "all" | "notes" | "none" (без папки) | id папки
function savedRows(bm, folderOf, notes, folders, filter) {
  const ids = new Set((folders || []).map(f => f.id));
  const fo = k => (folderOf && ids.has(folderOf[k])) ? folderOf[k] : "";
  const keys = new Set(bm || []);
  if (filter === "all" || filter === "notes") for (const k of Object.keys(notes || {})) if (notes[k] && notes[k].t) keys.add(k);
  return [...keys].filter(k => /^\d+:\d+$/.test(k)).sort(keyCmp)
    .filter(k => filter === "all" ? true
      : filter === "notes" ? !!(notes && notes[k] && notes[k].t)
      : filter === "none" ? (bm || []).includes(k) && !fo(k)
      : fo(k) === filter)
    .map(k => ({ key: k, s: +k.split(":")[0], a: +k.split(":")[1], bm: (bm || []).includes(k), folder: fo(k), note: (notes && notes[k] && notes[k].t) || "" }));
}
// Новая папка: id из имени не нужен - короткий уникальный, цвет - следующий по кругу
function newFolder(folders, name) {
  const n = String(name || "").trim().slice(0, 40);
  if (!n) return null;
  const used = new Set(folders.map(f => f.id));
  let i = folders.length + 1, id = "f" + i;
  while (used.has(id)) id = "f" + ++i;
  return { id, name: n, color: FOLDER_COLORS[folders.length % FOLDER_COLORS.length] };
}
// Чтецы, у которых Quran.com знает время каждого слова (api.quran.com/api/v4/recitations/<id>/by_chapter/<сура>
// ?fields=segments). Их пофайловое аудио - те же записи EveryAyah: длительность совпадает (проверено 20.12.2026
// на 2:5, 2:255, 2:282; у Husary_128kbps у Quran.com файл 64kbps той же записи).
const QC_RECITATIONS = {
  Abdul_Basit_Mujawwad_128kbps: 1, Abdul_Basit_Murattal_64kbps: 2, "Abdurrahmaan_As-Sudais_64kbps": 3,
  "Abu_Bakr_Ash-Shaatree_128kbps": 4, Hani_Rifai_64kbps: 5, Husary_128kbps: 6, Alafasy_128kbps: 7,
  Minshawy_Mujawwad_64kbps: 8, Minshawy_Murattal_128kbps: 9, "Saood_ash-Shuraym_128kbps": 10,
  Mohammad_al_Tablaway_128kbps: 11, Husary_Muallim_128kbps: 12,
};
// Ответ Quran.com -> { номер аята: [[номер слова с 0, начало мс, конец мс], ...] }; битые записи вида [1] пропускаются
function parseSegments(json) {
  const out = {};
  for (const f of (json && json.audio_files) || []) {
    const a = +String(f.verse_key || "").split(":")[1];
    if (!a) continue;
    out[a] = (f.segments || []).filter(x => Array.isArray(x) && x.length >= 4 && x[3] > x[2])
      .map(x => [x[1] - 1, x[2], x[3]]).sort((p, q) => p[1] - q[1]);
  }
  return out;
}
// Ответ Hugging Face (zaibihsn/Quranic-Recitation-Data, SSS.json) -> тот же формат { номер аята: [[индекс слова с 0, начало мс, конец мс], ...] }
function parseHfSegments(json) {
  const out = {};
  for (const v of (json && json.verses) || []) {
    const a = +v.verseId;
    if (!a) continue;
    out[a] = (v.words || []).filter(w => w && w.wordIndex > 0 && w.endTime > w.startTime)
      .map(w => [w.wordIndex - 1, w.startTime, w.endTime]).sort((p, q) => p[1] - q[1]);
  }
  return out;
}
// Какое слово звучит в момент ms: последнее начавшееся; в паузе между словами - предыдущее, до первого - нет (-1)
function segWord(segs, ms) {
  let w = -1;
  for (const [i, s] of segs || []) { if (s <= ms) w = i; else break; }
  return w;
}
// Абзацы тафсира (как на сайте, так и на картинке): перенос строки или «Слово Всевышнего/Его/Аллаха:»
function tafsirParas(t) {
  return String(t || "").split(/\n+|(?=Слово (?:Его|Всевышнего|Аллаха)[^:]{0,25}:)/).map(x => x.trim()).filter(Boolean);
}
// Разбор одного абзаца тафсира на фрагменты с типом подсветки:
// "q" - цитата аята {...}, "quote" - прямая речь «...»/"...", "src" - ссылка в скобках (Тафсир.../с цифрами), "plain" - обычный текст.
function _tafsirPartRuns(s, baseKind, out) {
  const re = /\{([^{}]+)\}|\((Тафсир[^()]*|[^()]*\d[^()]*)\)/g;
  let at = 0, m;
  while ((m = re.exec(s))) {
    if (m.index > at) out.push({ text: s.slice(at, m.index), kind: baseKind });
    out.push({ text: m[0], kind: m[1] !== undefined ? "q" : "src" });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ text: s.slice(at), kind: baseKind });
}
function tafsirRuns(t) {
  const s = String(t || ""), out = [];
  let at = 0;
  for (const [a, b] of quoteRanges(s)) {
    if (a > at) _tafsirPartRuns(s.slice(at, a), "plain", out);
    _tafsirPartRuns(s.slice(a, b + 1), "quote", out);
    at = b + 1;
  }
  if (at < s.length) _tafsirPartRuns(s.slice(at), "plain", out);
  return out;
}
// Другие тафсиры (кроме Ибн Аби Хатима), упомянутые в тексте тафсира в скобках
const OTHER_TAFSIRS = [
  [/табар/i, "ат-Табари"],
  [/яхь[ия]\s+ибн\s+салям/i, "Яхья ибн Салям"],
  [/заманин/i, "Ибн Абу Заманин"],
  [/мукатил/i, "Мукатиль ибн Сулейман"],
  [/багауи/i, "аль-Багауи"],
  [/абду\s*р*аз*ак/i, "АбдуРаззак ас-Санани"],
  [/муджахид/i, "Муджахид"],
  [/масуа?т[ау]\s+тафсир/i, "Маусуа ат-тафсир биль-ма'сур"],
  [/басыт|уахиди/i, "аль-Уахиди"],
  [/суфьян[а-я]*\s+ас-?\s*саури/i, "Суфьян ас-Саури"],
  [/саида?\s+ибн\s+ма[н]?сура/i, "Саид ибн Мансур"],
  [/саляби/i, "ас-Саляби"],
  [/исхак[а-я]*\s+аль-?\s*бусти/i, "Исхак аль-Бусти"],
  [/ибн\s+абу\s+аббас/i, "Ибн Аббас"],
  [/ибн\s+абу\s+талиб/i, "Ибн Абу Талиб"],
];
function tafsirOtherSources(t) {
  const found = [];
  for (const m of String(t || "").matchAll(/\(([^()]*[Тт]афсир[^()]*)\)/g)) {
    const inside = m[1];
    for (const [re, name] of OTHER_TAFSIRS) {
      if (re.test(inside) && !found.includes(name)) found.push(name);
    }
  }
  return found;
}
function tafsirOtherNote(t) {
  const names = tafsirOtherSources(t);
  if (!names.length) return "";
  const list = names.length > 2 ? `${names.slice(0, 2).join(", ")} и др.` : names.join(", ");
  return `Включает асары из других тафсиров (${list})`;
}
// Разбивка списка высот строк на страницы: возвращает массив диапазонов [start, end).
// breaks (опционально) - флаги начала нового абзаца: если новый абзац попадает в последние 1-3 строки
// страницы (при заполнении >= 60% бюджета), переносим его целиком на следующую страницу.
function paginateBlocks(heights, firstBudget, nextBudget, orphanMax = 3, breaks = null) {
  const n = heights.length;
  if (!n) return [];
  const pages = [];
  let i = 0;
  while (i < n) {
    const budget = pages.length === 0 ? firstBudget : nextBudget;
    let sum = 0, j = i;
    while (j < n && (j === i || sum + heights[j] <= budget)) { sum += heights[j]; j++; }
    if (breaks && j < n) {
      for (let k = j - 1; k >= Math.max(i + 1, j - 3); k--) {
        if (breaks[k]) {
          let before = 0;
          for (let m = i; m < k; m++) before += heights[m];
          if (before >= budget * 0.6) { j = k; break; }
        }
      }
    }
    pages.push([i, j]);
    i = j;
  }
  if (pages.length > 1) {
    const last = pages[pages.length - 1];
    if (last[1] - last[0] <= orphanMax) {
      pages[pages.length - 2][1] = last[1];
      pages.pop();
    }
  }
  return pages;
}
// Фильтрация 99 имён по запросу (транскрипция, перевод, арабское имя, название суры)
function filterNames99(groups, query) {
  const q = norm(query);
  let num = 0;
  const out = [];
  for (const g of groups || []) {
    const gMatch = !q || norm(g.title).includes(q) || String(g.surah) === q;
    const items = [];
    for (const it of g.names || []) {
      num++;
      const hit = gMatch || norm(it.tr).includes(q) || norm(it.ru).includes(q) || String(it.ar || "").includes(query.trim()) || String(num) === q;
      if (hit) items.push({ ...it, num });
    }
    if (items.length) out.push({ ...g, names: items });
  }
  return out;
}
// Масштаб всей верстки (для планшетов, ноутбуков и ПК): 70%..150%, точность 5%
const ZOOM_MIN = 0.7, ZOOM_MAX = 1.5;
function zoomVal(cur, delta = 0) {
  const v = Number(cur);
  const base = Number.isFinite(v) ? v : 1;
  return Math.min(ZOOM_MAX, Math.max(ZOOM_MIN, Math.round((base + delta) * 20) / 20));
}
// Русская озвучка (перевод tr/SSSAAA.mp3, тафсир tf/SSSAAA.mp3, название суры surah/SSS.mp3)
const AUDIO_MODES = ["ar", "ar+ru", "ru"];
function ruAudioUrl(base, kind, surah, ayah = 0) {
  const b = String(base || "").replace(/\/+$/, "");
  if (!b) return "";
  const s = String(surah).padStart(3, "0");
  if (kind === "surah") return `${b}/surah/${s}.mp3`;
  if (kind === "timings") return `${b}/timings/${s}.json`;
  if (kind !== "tr" && kind !== "tf") return "";
  return `${b}/${kind}/${s}${String(ayah).padStart(3, "0")}.mp3`;
}
// Единый регекс токенизации русских слов (совпадает с пайплайном генерации timings/SSS.json)
const RU_WORD_RE = /[А-Яа-яЁёA-Za-z0-9]+(?:[-'][А-Яа-яЁёA-Za-z0-9]+)*|ﷺ/g;
// Разбивает текст на куски { t, w }, где w >= 0 - сквозной 0-based индекс слова, w = -1 - пробелы/знаки
function ruTokens(text, startIdx = 0) {
  const s = String(text || ""), out = [];
  let at = 0, w = startIdx;
  RU_WORD_RE.lastIndex = 0;
  let m;
  while ((m = RU_WORD_RE.exec(s))) {
    if (m.index > at) out.push({ t: s.slice(at, m.index), w: -1 });
    out.push({ t: m[0], w: w++ });
    at = m.index + m[0].length;
  }
  if (at < s.length) out.push({ t: s.slice(at), w: -1 });
  return { tokens: out, nextIdx: w };
}
// Строит плоскую очередь шагов { idx, number, stage: "surah"|"ar"|"tr"|"tf" } для суры в выбранном режиме
function buildAudioQueue(ayahs, mode = "ar", withTafsir = false, withSurahTitle = false) {
  const m = AUDIO_MODES.includes(mode) ? mode : "ar";
  const out = [];
  if (withSurahTitle && (m === "ar+ru" || m === "ru") && (ayahs || []).length) {
    out.push({ idx: 0, number: 0, stage: "surah" });
  }
  for (let i = 0; i < (ayahs || []).length; i++) {
    const a = ayahs[i];
    if (m === "ar" || m === "ar+ru") out.push({ idx: i, number: a.number, stage: "ar" });
    if (m === "ar+ru" || m === "ru") {
      if (a.translation) out.push({ idx: i, number: a.number, stage: "tr" });
      if (withTafsir && a.tafsir) out.push({ idx: i, number: a.number, stage: "tf" });
    }
  }
  return out;
}
const QuranLogic = { norm, filterSurahs, audioUrl, reciterId, nextIntroStep, toggleBm, speedVal, snippetHtml, parseRef, plural, fmtTime, searchRows, introBody, quoteRanges, arTokens, wbwPick, QC_RECITATIONS, HF_RECITATIONS, parseSegments, parseHfSegments, segWord, FOLDER_COLORS, DEFAULT_FOLDERS, savedRows, newFolder, tafsirParas, tafsirRuns, tafsirOtherSources, tafsirOtherNote, paginateBlocks, filterNames99, ZOOM_MIN, ZOOM_MAX, zoomVal, AUDIO_MODES, ruAudioUrl, ruTokens, buildAudioQueue };
if (typeof window !== "undefined") window.QuranLogic = QuranLogic;
if (typeof module !== "undefined") module.exports = QuranLogic;
