'use strict';

// ---------- Storage (everything personal stays on this phone) ----------
const STORE_KEY = 'parents-transit-v1';
const TR_KEY = 'parents-transit-translations-v3';
// Colour theme, chosen in 設定 and saved on the phone: '1' (default; theme-sunrise.css on top of style.css)
// or '2' (style.css alone). Kept apart from the other settings, so 還原預設 doesn't change it.
const THEME_KEY = 'parents-transit-theme';
function currentTheme() {
  try { return localStorage.getItem(THEME_KEY) === '2' ? '2' : '1'; } catch (e) { return '1'; }
}
function applyTheme(t) {
  storeSet(THEME_KEY, t);
  const link = document.getElementById('theme1');
  if (link) link.media = t === '2' ? 'not all' : 'all';
}
// ⏰ 提醒我 (calendar reminder) is hidden for now; set to true to bring it back (button + 設定 section).
const FEATURE_REMINDER = false;

function loadSettings() {
  try {
    const s = JSON.parse(localStorage.getItem(STORE_KEY));
    if (s && s.home && Array.isArray(s.places)) return s;
  } catch (e) { /* fall through to defaults */ }
  return { home: { ...DEFAULT_HOME }, places: DEFAULT_PLACES.map((p) => ({ ...p })), remindBefore: 10 };
}
// Saving can fail (full storage, private browsing): the app keeps working, just without saving.
function storeSet(key, value) {
  try { localStorage.setItem(key, value); } catch (e) { /* not saved this time */ }
}
function saveSettings() { storeSet(STORE_KEY, JSON.stringify(settings)); }

let settings = loadSettings();
// when: { mode: 'now' } or { mode: 'later', date: 'YYYY-MM-DD', time: 'HH:MM', arrive: bool }
// from: 'home' | 'here' | place;  to: null | 'home' | place.  The app always opens with from = 家.
let state = { from: 'home', to: null, screen: 'home' };
let timers = [];

// ---------- Helpers ----------
const $app = document.getElementById('app');
const TZ = 'Australia/Sydney';
const WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];

function esc(s) {
  return String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
}
// Run when the app comes back on screen (set by the trip list; every other screen clears it)
let onResume = null;
// Every screen starts with this: stops timers and the 📍 你在 GPS (the main screen starts it again)
function clearTimers() { timers.forEach(clearInterval); timers = []; onResume = null; stopHereWatch(); }

function sydneyParts(d) {
  const p = {};
  new Intl.DateTimeFormat('en-AU', {
    timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }).formatToParts(d).forEach((x) => { p[x.type] = x.value; });
  return p;
}
function fmtTime(d) {
  const p = sydneyParts(d);
  return fmt12(+p.hour, p.minute);
}
// Time of day words: 凌晨 0–4, 清晨 5–6, 早上 7–11, 中午 12, 下午 13–17, 晚上 18–23
function dayPart(h) {
  return h < 5 ? '凌晨' : h < 7 ? '清晨' : h < 12 ? '早上' : h === 12 ? '中午' : h < 18 ? '下午' : '晚上';
}
// 19, '30' -> '晚上 7:30'; 0, '15' -> '凌晨 12:15'; 12, '00' -> '中午 12:00'
function fmt12(h, mm) {
  return `${dayPart(h)} ${h % 12 || 12}:${mm}`;
}
// '09:30' (from the time picker) -> '早上 9:30'
function fmtHHMM(hhmm) {
  const [h, mm] = hhmm.split(':');
  return fmt12(+h, mm);
}
function minutesUntil(d) { return Math.round((d.getTime() - Date.now()) / 60000); }

// Sydney calendar date as 'YYYY-MM-DD', `offset` days from today
function sydneyDate(offset = 0) {
  const p = sydneyParts(new Date());
  const d = new Date(Date.UTC(+p.year, +p.month - 1, +p.day + offset));
  return d.toISOString().slice(0, 10);
}
// 'YYYY-MM-DD' -> '明天 11月1日 (星期六)'
function dayLabel(ymd) {
  const [y, m, d] = ymd.split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(y, m - 1, d)).getUTCDay()];
  const rel = { [sydneyDate(0)]: '今天 ', [sydneyDate(1)]: '明天 ', [sydneyDate(2)]: '後天 ' }[ymd] || '';
  return `${rel}${m}月${d}日 (星期${wd})`;
}
function ymdOf(date) {
  const p = sydneyParts(date);
  return `${p.year}-${p.month}-${p.day}`;
}

// "Hurstville Station, Platform 1, Hurstville" -> "Hurstville"
function baseName(name) {
  return String(name || '').split(',')[0].replace(/\s+(Station|Wharf|Light Rail|Metro Station)$/i, '').trim();
}
// 中央 -> 中央站, but names with a nickname in brackets stay as written: 卡市 (越南城)
function withStation(zh, isStation) { return isStation && !/[()（）]/.test(zh) ? zh + '站' : zh; }
function zhOf(name) { return ZH_NAMES[baseName(name)] || ''; }
// Chinese + English label, e.g. 好市圍站 Hurstville
function placeLabel(name) {
  const en = baseName(name);
  const isStation = /Station/i.test(name || '');
  const zh = ZH_NAMES[en];
  return zh ? `${esc(withStation(zh, isStation))} <span class="en">${esc(en)}</span>` : esc(en);
}
function speakName(name) {
  const zh = zhOf(name);
  return zh ? withStation(zh, /Station/i.test(name || '')) : baseName(name);
}
// Direction for read-aloud, always in English and short, like the station displays:
// "Gordon via City" -> "Gordon", "Rockdale Stn (Railway St)" -> "Rockdale".
function speakDirection(name) {
  return String(name || '').split(',')[0]
    .replace(/\s+via\s+.*$/i, '').replace(/\s*\(.*?\)/g, '').replace(/\s+(Stn|Station)$/i, '').trim();
}
// Direction on screen: Chinese for the main name + the full English, as on the displays:
// "Gordon via City" -> "哥頓 Gordon via City"
function directionLabel(name) {
  const zh = ZH_NAMES[speakDirection(name)];
  const en = String(name || '').split(',')[0].trim();
  return zh ? `${esc(zh)} <span class="en">${esc(en)}</span>` : esc(en);
}
function platformOf(name) {
  const m = String(name || '').match(/Platform\s+(\w+)/i);
  if (m) return { zh: `${m[1]}號月台`, en: `Platform ${m[1]}` };
  const s = String(name || '').match(/Stand\s+(\w+)/i);
  if (s) return { zh: `${s[1]} 號巴士站`, en: `Stand ${s[1]}` };
  const w = String(name || '').match(/Wharf\s+(\w+)/i);
  if (w) return { zh: `${w[1]}號碼頭`, en: `Wharf ${w[1]}` };
  return null;
}

// "Strathfield Station, The Boulevarde, Stand A" -> "The Boulevarde"
function streetOf(name) {
  const part = String(name || '').split(',')[1];
  return part && !/Platform|Stand|Wharf/i.test(part) ? part.trim() : '';
}

// Transport for NSW product classes. Anything that is not public transport or walking
// (e.g. cycling, taxi, car) is marked `other` and those trips are never shown.
function modeOf(leg) {
  const t = leg.transportation;
  if (!t || !t.product) return { key: 'walk', zh: '步行', icon: '🚶', walk: true };
  switch (t.product.class) {
    case 1: return { key: 'train', zh: '火車', icon: '🚆' };
    case 2: return { key: 'metro', zh: '地鐵', icon: '🚇' };
    case 4: return { key: 'lightrail', zh: '輕鐵', icon: '🚊' };
    case 5: case 11: return { key: 'bus', zh: '巴士', icon: '🚌' };
    case 7: return { key: 'coach', zh: '長途巴士', icon: '🚌' };
    case 9: return { key: 'ferry', zh: '渡輪', icon: '⛴️' };
    case 99: case 100: return { key: 'walk', zh: '步行', icon: '🚶', walk: true };
    case 107: return { key: 'other', zh: '單車', icon: '🚲', other: true };
    default: return { key: 'other', zh: t.product.name || '其他交通', icon: '❓', other: true };
  }
}
// Open the app with ?debug=1 to see hidden trips and each leg's raw transport type.
const DEBUG = new URLSearchParams(location.search).has('debug');
function debugTag(leg) {
  if (!DEBUG) return '';
  const p = (leg.transportation && leg.transportation.product) || {};
  return `<div class="small">[debug] class ${esc(p.class)} · ${esc(p.name || '')} · ${esc((leg.transportation || {}).name || '')}</div>`;
}
function lineName(leg) {
  const t = leg.transportation || {};
  return t.disassembledName || t.number || (t.name || '').split(' ')[0] || '';
}
function depTime(stop) { return new Date(stop.departureTimeEstimated || stop.departureTimePlanned); }
function arrTime(stop) { return new Date(stop.arrivalTimeEstimated || stop.arrivalTimePlanned); }
function delayMin(stop, kind) {
  const p = stop[kind + 'TimePlanned'];
  const e = stop[kind + 'TimeEstimated'];
  if (!p || !e) return null;
  return Math.round((new Date(e) - new Date(p)) / 60000);
}

// Service notices on a leg: [{ key, en }]
function stripHtml(s) {
  // DOMParser builds an inert document: nothing in a notice (images, scripts) can load or run
  const doc = new DOMParser().parseFromString(String(s || ''), 'text/html');
  doc.querySelectorAll('script, style').forEach((el) => el.remove());
  return (doc.body.textContent || '').replace(/\s+/g, ' ').trim();
}
function noticesOf(leg) {
  const seen = new Set();
  return (leg.infos || []).map((x) => {
    const title = stripHtml(x.subtitle || x.title);
    const body = stripHtml(x.content);
    const en = (body && body !== title ? `${title}. ${body}` : title).slice(0, 700);
    // Transport for NSW gives each notice a priority (veryLow … veryHigh); only high ones stay open
    const priority = String(x.priority || '');
    return { key: en, en, priority, severe: /^(high|veryhigh|urgent)$/i.test(priority) };
  }).filter((n) => n.en && !seen.has(n.key) && seen.add(n.key))
    .sort((a, b) => b.severe - a.severe).slice(0, 3);   // important ones first, so they are never cut off
}

// ---------- API (through the go-between server, WORKER_URL: Vercel since v1.9.5) ----------
// Every request gives up after 20 seconds, so a weak connection shows 「無法連接」 + 重試
// instead of 「正在搜尋路線…」 forever.
const FETCH_TIMEOUT_MS = 20000;
// `read` turns the response into the result; it runs inside the time limit, so a download that
// stalls half-way is cut off too.
async function fetchWithTimeout(url, read = (res) => res, ms = FETCH_TIMEOUT_MS) {
  const ctrl = new AbortController();
  const t = setTimeout(() => ctrl.abort(), ms);
  try {
    return await read(await fetch(url, { signal: ctrl.signal }));
  } catch (e) {
    throw new Error(e.name === 'AbortError' ? '連線逾時' : e.message);
  } finally {
    clearTimeout(t);
  }
}
const readJson = (res) => { if (!res.ok) throw new Error(`HTTP ${res.status}`); return res.json(); };
// Transport for NSW refuses more than about 5 requests a second (429). Every request to it (two per trip
// search, read-ahead, place lookups) starts at least TRIP_GAP_MS after the one before, so at most 4 a second;
// one that is refused anyway is tried once more after RETRY_429_MS.
const TRIP_GAP_MS = 250;
const RETRY_429_MS = 1500;
let tripNextAt = 0;
async function tripGate() {
  const now = Date.now();
  const at = Math.max(now, tripNextAt);
  tripNextAt = at + TRIP_GAP_MS;
  if (at > now) await new Promise((ok) => setTimeout(ok, at - now));
}
async function api(endpoint, params) {
  const q = new URLSearchParams({ outputFormat: 'rapidJSON', coordOutputFormat: 'EPSG:4326', version: '10.2.1.42', ...params });
  const once = async () => { await tripGate(); return fetchWithTimeout(`${WORKER_URL}/tp/${endpoint}?${q}`, readJson); };
  try {
    return await once();
  } catch (e) {
    if (e.message !== 'HTTP 429') throw e;
    await new Promise((ok) => setTimeout(ok, RETRY_429_MS));
    return once();
  }
}

async function searchPlaces(text) {
  const data = await api('stop_finder', { type_sf: 'any', name_sf: text, TfNSWSF: 'true' });
  return (data.locations || []).slice(0, 10);
}

// A saved place -> trip planner parameters. Looks it up once, then remembers it.
async function resolvePlace(place) {
  if (!place.ref) {
    const found = await searchPlaces(place.query);
    const best = found.find((l) => l.isBest) || found[0];
    if (!best) throw new Error('找不到地點 ' + place.query);
    place.ref = refFromLocation(best);
    saveSettings();
  }
  return place.ref;
}
function refFromLocation(loc) {
  if (loc.type === 'stop' || !loc.coord) return { type: 'any', name: loc.id };
  // coord is [lat, lon]; the trip planner wants lon:lat:EPSG:4326
  return { type: 'coord', name: `${loc.coord[1]}:${loc.coord[0]}:EPSG:4326` };
}

function currentPosition() {
  return new Promise((resolve, reject) => {
    if (!navigator.geolocation) return reject(new Error('這部電話不支援定位'));
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ type: 'coord', name: `${p.coords.longitude}:${p.coords.latitude}:EPSG:4326` }),
      () => reject(new Error('無法取得你的位置。請在「設定 → 私隱 → 定位服務」開啟 Safari 定位。')),
      { enableHighAccuracy: true, timeout: 15000, maximumAge: 60000 },
    );
  });
}

// Transport for NSW gives the fastest trips by default, which can mean a long walk at the end (e.g. Redfern to
// the University of Sydney, 22 minutes). So every search asks twice at the same time: fastest, and least
// walking. Both lists go into the one list in time order (the same trip once), and the parents choose by the
// walking time on each card. If the least-walking request fails (e.g. too many requests), the fastest is enough.
// The result's `edge` is how far both lists reach (see fetchTrips), so read-ahead never skips trips.
async function planTrip(origin, dest, when) {
  let date, time, arrive = false;
  if (when.mode === 'later') {
    date = when.date.replace(/-/g, '');
    time = when.time.replace(':', '');
    arrive = when.arrive;
  } else {
    const p = sydneyParts(new Date());
    date = p.year + p.month + p.day;
    time = p.hour + p.minute;
  }
  const ask = (extra) => api('trip', {
    depArrMacro: arrive ? 'arr' : 'dep',
    itdDate: date,
    itdTime: time,
    type_origin: origin.type, name_origin: origin.name,
    type_destination: dest.type, name_destination: dest.name,
    calcNumberOfTrips: '8',
    TfNSWTR: 'true',
    ...extra,
  }).then((data) => (data.journeys || []).filter((j) => j.legs && j.legs.length));
  const [fast, less] = await Promise.all([ask({}), ask({ routeType: 'leastwalking' }).catch(() => null)]);
  const seen = new Set();
  const all = [...fast, ...(less || [])].filter((j) => {
    const k = tripKey(j);
    if (seen.has(k)) return false;
    seen.add(k);
    return true;
  });
  // Each list covers the stretch up to its last trip (leave-at) or from its first (arrive-by); together they
  // cover only as far as the shorter one
  const reach = (list) => {
    const times = list.map(arrive ? arrMs : depMs).filter((x) => !isNaN(x));
    return times.length ? (arrive ? Math.min(...times) : Math.max(...times)) : null;
  };
  const edges = [reach(fast), less && less.length ? reach(less) : null].filter((x) => x !== null);
  const kept = DEBUG ? all : all.filter((j) => !j.legs.some((l) => modeOf(l).other));   // only public transport + walking
  kept.edge = edges.length ? (arrive ? Math.max(...edges) : Math.min(...edges)) : null;
  kept.partial = less === null;   // the least-walking list is missing this time
  return kept;
}

// Notice translation (English -> Traditional Chinese), remembered on the phone.
let translations = {};
try { translations = JSON.parse(localStorage.getItem(TR_KEY)) || {}; } catch (e) { translations = {}; }
const pendingTr = {};
// Station names are swapped for [[1]], [[2]]… before translating, so the AI cannot
// mistranslate them, then put back as "紅坊 Redfern" (Chinese + English).
const PLACE_KEYS = Object.keys(ZH_NAMES).sort((a, b) => b.length - a.length);
function reEscape(x) { return x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
// Words that start with a capital but are ordinary words, not names (still translated).
const NOT_NAMES = new Set(('Coach Coaches Contact Centre Center Customer Customers Station Stations Platform Platforms ' +
  'Bus Buses Train Trains Metro Light Rail Lift Lifts Please Note Trackwork Service Services Passengers Replacement ' +
  'Update Updates Notice Alert Change Changes Closure Closed Works Work Planned Temporary Delay Delays Information ' +
  'Access Accessibility Entrance Exit Escalator Escalators Stairs Concourse Level Upper Lower Car Park Parking ' +
  'Ticket Tickets Free Wheelchair Toilets Staff Customers Today Tomorrow Weekend Night Morning Evening ' +
  'Monday Tuesday Wednesday Thursday Friday Saturday Sunday January February March April May June July August ' +
  'September October November December I If When Use Opal').split(' '));
const NAME_RE = "[A-Z][a-zA-Z']+(?:\\s+[A-Z][a-zA-Z']+)*";
// "Use Bathurst" -> "Bathurst"; "Coach" -> '' (not a name)
function cleanName(n) {
  const words = n.split(/\s+/);
  while (words.length && NOT_NAMES.has(words[0])) words.shift();
  return words.join(' ');
}
function protectPlaces(en) {
  const places = [];
  const token = (label) => { places.push(label); return `[[${places.length}]]`; };
  let text = en;
  // 1. Stations with a Chinese name: 紅坊 Redfern
  PLACE_KEYS.forEach((name) => {
    text = text.replace(new RegExp(`\\b${reEscape(name)}(\\s+Station)?\\b`, 'g'),
      (m, st) => token(`${withStation(ZH_NAMES[name], !!st)} ${name}`));
  });
  // 2. Opal card -> Opal卡
  text = text.replace(/\bOpal cards?\b/g, () => token('Opal卡')).replace(/\bOpal\b/g, () => token('Opal'));
  // 3. Other stations stay in English: "Bathurst and Lithgow Stations" -> Bathurst站 和 Lithgow站
  text = text.replace(new RegExp(`(${NAME_RE}(?:\\s*(?:,|and|&)\\s*${NAME_RE})*)\\s+[Ss]tations?\\b`, 'g'), (m, list) =>
    list.replace(new RegExp(NAME_RE, 'g'), (n) => {
      const name = cleanName(n);
      return name ? n.slice(0, n.length - name.length) + token(`${name}站`) : n;
    }));
  // 4. Other capitalised names in mid-sentence ("to or from Bathurst") stay in English
  text = text.replace(new RegExp(NAME_RE, 'g'), (n, offset) => {
    const before = text.slice(0, offset).trimEnd();
    const sentenceStart = !before || /[.!?:\-(]$/.test(before);
    const name = cleanName(n);
    // At a sentence start the first capital is ordinary, unless it's followed by a name ("Use Eddy Avenue")
    if (sentenceStart && name === n) return n;
    return name ? n.slice(0, n.length - name.length) + token(name) : n;
  });
  return { text, places };
}
function restorePlaces(zh, places) {
  const used = new Set();
  let out = zh.replace(/[\[［]{2}\s*(\d+)\s*[\]］]{2}/g, (m, i) => {
    const label = places[+i - 1];
    if (!label) return m;
    used.add(+i - 1);
    return ` ${label} `;
  }).replace(/ {2,}/g, ' ').replace(/ ([,。,、:;!?)」])/g, '$1').replace(/([，。、：；（「,]) /g, '$1').trim();
  // Safety net: if the AI dropped or broke a placeholder, list the places separately.
  const missing = places.filter((_, i) => !used.has(i));
  if (missing.length || /\[\[\d+\]\]/.test(out)) {
    out = out.replace(/[\[［]{2}\s*\d+\s*[\]］]{2}/g, '');
    out += ` (提及地點:${[...new Set(places)].join('、')})`;
  }
  return out;
}
function translate(text) {
  if (translations[text]) return Promise.resolve(translations[text]);
  if (!pendingTr[text]) {
    const { text: masked, places } = protectPlaces(text);
    pendingTr[text] = fetchWithTimeout(`${WORKER_URL}/translate?${new URLSearchParams({ text: masked })}`,
      (r) => (r.ok ? r.json() : null))
      .then((d) => {
        const zh = d && d.zh ? restorePlaces(d.zh, places) : null;
        if (zh) {
          translations[text] = zh;
          const keys = Object.keys(translations);
          if (keys.length > 150) keys.slice(0, keys.length - 150).forEach((k) => delete translations[k]);
          storeSet(TR_KEY, JSON.stringify(translations));
        }
        return zh || null;
      })
      .catch(() => null)
      .finally(() => { delete pendingTr[text]; });
  }
  return pendingTr[text];
}
// Severe notices stay open; routine ones (renovations etc.) fold away under one line, like the stop list.
function noticesHtml(list) {
  if (!list || !list.length) return '';
  const severe = list.filter((n) => n.severe), routine = list.filter((n) => !n.severe);
  return severe.map((n) => noticeHtml(n, true)).join('') + (routine.length
    ? `<details class="notices"><summary>⚠️ 服務通知 (${routine.length}) — 按此查看</summary>${routine.map((n) => noticeHtml(n)).join('')}</details>`
    : '');
}
function noticeHtml(n, severe = false) {
  const zh = translations[n.key];
  return `<div class="notice${severe ? ' severe' : ''}" data-notice="${esc(n.key)}" data-severe="${severe ? 1 : ''}">⚠️ <b>${severe ? '重要服務通知' : '服務通知'}</b>:
    ${zh ? esc(zh) : '<span class="small">翻譯中…</span>'}
    <details><summary class="small">英文原文</summary><div class="small">${esc(n.en)}</div></details>
    ${DEBUG ? `<div class="small">[debug] priority=${esc(n.priority || '(none)')}</div>` : ''}</div>`;
}
// Fill in translations after the page is drawn.
function fillNotices() {
  $app.querySelectorAll('[data-notice]').forEach((el) => {
    const key = el.dataset.notice;
    if (translations[key]) return;
    translate(key).then((zh) => {
      if (!el.isConnected) return;
      const open = el.querySelector('details') && el.querySelector('details').open;
      const sev = !!el.dataset.severe;
      el.outerHTML = zh ? noticeHtml({ key, en: key }, sev) : noticeHtml({ key, en: key }, sev).replace('翻譯中…', '暫時無法翻譯,請看英文原文');
      if (open) { const d = $app.querySelector(`[data-notice="${CSS.escape(key)}"] details`); if (d) d.open = true; }
    });
  });
}

// ---------- Screens ----------
function render(html, keepScroll) {
  const y = window.scrollY;
  $app.innerHTML = html;
  window.scrollTo(0, keepScroll ? y : 0);
}

function whenSummary(when) {
  if (when.mode !== 'later') return '現在出發';
  return `${dayLabel(when.date)} ${fmtHHMM(when.time)} ${when.arrive ? '前到達' : '出發'}`;
}

// ---------- 📍 你在: current suburb + street on the main screen ----------
// Live while the main screen is on screen: GPS follows the phone, and the address is looked up again after
// moving HERE_MOVE_M metres (at most every HERE_GAP_MS). GPS stops when another screen opens or the app is
// hidden. Tapping it asks for a brand-new position. If no position comes for HERE_STALE_MS (e.g. underground),
// the last place stays with 「(位置未能更新)」.
// Address lookup: OpenStreetMap (Nominatim) first, Transport for NSW (through our Worker) as fallback.
// Nominatim policy: max 1 request/s overall, identify the app (the browser sends our address), credit OSM.
const HERE_MOVE_M = 150;
const HERE_GAP_MS = 30000;
const HERE_STALE_MS = 60000;
const HERE_STREET_ACCURACY = 100;   // metres; less precise than this -> suburb only
// pos/acc: where the address was looked up; fixAt: when the last GPS position came in
let here = { info: null, at: 0, busy: false, log: null, pos: null, acc: null, fixAt: 0, stale: false, watch: null, probing: false };

function cleanStreet(st) { return String(st || '').replace(/^[\d\-\/]+[A-Za-z]?\s+/, '').trim(); }
async function lookupTfnsw(lat, lon) {
  const data = await api('stop_finder', { type_sf: 'coord', name_sf: `${lon}:${lat}:EPSG:4326`, TfNSWSF: 'true' });
  const loc = (data.locations || []).find((l) => ['singlehouse', 'street', 'address'].includes(l.type));
  if (!loc) return null;
  const parts = String(loc.name || '').split(',').map((x) => x.trim()).filter(Boolean);
  const suburb = (loc.parent && loc.parent.name) || (parts.length > 1 ? parts[parts.length - 1] : '');
  let street = cleanStreet(loc.streetName || parts[0]);
  if (street === suburb) street = '';
  return suburb ? { suburb, street, source: 'tfnsw', raw: loc.name } : null;
}
async function lookupOsm(lat, lon) {
  const q = new URLSearchParams({ format: 'jsonv2', lat, lon, zoom: '18', addressdetails: '1', 'accept-language': 'en' });
  const a = (await fetchWithTimeout(`https://nominatim.openstreetmap.org/reverse?${q}`, readJson)).address || {};
  const suburb = a.suburb || a.city_district || a.town || a.village || a.city || '';
  return suburb ? { suburb, street: a.road || a.pedestrian || '', source: 'osm',
    raw: [a.house_number, a.road, suburb].filter(Boolean).join(' ') } : null;
}
// Location row in the header card: suburb on one line, street on the next (each wraps only if too long).
function hereHtml() {
  const dbg = DEBUG && here.log ? `<div class="here-debug">[debug] ${esc(here.log.join(' · '))}</div>` : '';
  if (here.busy && !here.info) return '<div class="here-line small">📍 更新中…</div>';
  if (!here.info) return here.at ? `<div class="here-line small">📍 按此顯示位置</div>${dbg}` : '';
  const { suburb, street, source, raw } = here.info;
  const zh = ZH_NAMES[suburb];
  return `<div class="here-line">📍 你在 <b>${zh ? `${esc(zh)} <span class="en">${esc(suburb)}</span>` : esc(suburb)}</b>${
      here.busy ? ' <span class="small">(更新中…)</span>' : here.stale ? ' <span class="small">(位置未能更新)</span>' : ''}</div>
    ${street ? `<div class="here-street">${esc(street)}</div>` : ''}
    ${DEBUG ? `<div class="here-debug">[debug] ${esc(source)} ${esc(raw || '')}</div>${dbg}` : ''}`;
}
function updateHereBox() {
  const el = $app.querySelector('#here');
  if (!el) return;
  const html = hereHtml();
  el.innerHTML = html;
  el.style.display = html ? '' : 'none';   // no divider until there is something to show
  el.onclick = () => refreshHere();
}
// Look up the address for a GPS position (OpenStreetMap first, Transport for NSW as backup)
async function lookupHere(pos) {
  const { latitude: lat, longitude: lon, accuracy } = pos.coords;
  here.busy = true;
  here.at = Date.now();
  here.pos = [lat, lon];
  here.acc = accuracy;
  updateHereBox();
  here.log = [`GPS ok, ±${Math.round(accuracy)}m`];
  let place = await lookupOsm(lat, lon).catch((e) => { here.log.push(`osm error: ${e.message}`); return null; });
  if (!place) {
    here.log.push('osm: no address');
    place = await lookupTfnsw(lat, lon).catch((e) => { here.log.push(`tfnsw error: ${e.message}`); return null; });
    if (!place) here.log.push('tfnsw: no address');
  }
  // Keep the last place if this lookup found nothing (e.g. no network for a moment)
  if (place) here.info = { ...place, street: accuracy <= HERE_STREET_ACCURACY ? place.street : '' };
  here.busy = false;
  updateHereBox();
}
function onHerePosition(pos) {
  if (state.screen !== 'home' || document.visibilityState !== 'visible') return stopHereWatch();
  here.fixAt = Date.now();
  here.last = pos;
  here.stale = false;
  const c = [pos.coords.latitude, pos.coords.longitude];
  const moved = !here.pos || metres(c, here.pos) >= HERE_MOVE_M;
  // A first rough fix shows the suburb; look again once it is precise enough for the street
  const sharper = here.acc > HERE_STREET_ACCURACY && pos.coords.accuracy <= HERE_STREET_ACCURACY;
  if (!here.busy && (moved || sharper || !here.info) && Date.now() - here.at >= HERE_GAP_MS) lookupHere(pos);
  else updateHereBox();
}
function onHereError(e) {
  if (e && e.code === 1) {   // permission denied: never show a wrong place
    here.info = null;
    here.log = ['location permission denied'];
    here.at = Date.now();
    stopHereWatch();
    updateHereBox();
  }
  // timeouts: keep the last place; the stale check marks it
}
function startHereWatch() {
  if (!navigator.geolocation || here.watch !== null) return;
  here.watch = navigator.geolocation.watchPosition(onHerePosition, onHereError,
    { enableHighAccuracy: true, maximumAge: 10000, timeout: 30000 });
}
function stopHereWatch() {
  if (here.watch !== null && navigator.geolocation) navigator.geolocation.clearWatch(here.watch);
  here.watch = null;
}
// iPhone may not report a position while standing still, so before calling it stale, ask once more
function checkHereStale() {
  if (state.screen !== 'home' || here.probing || !here.fixAt || Date.now() - here.fixAt < HERE_STALE_MS) return;
  here.probing = true;
  navigator.geolocation.getCurrentPosition((pos) => { here.probing = false; onHerePosition(pos); },
    () => { here.probing = false; here.stale = true; updateHereBox(); },
    { enableHighAccuracy: true, maximumAge: 0, timeout: 20000 });
}
// Tap: the address for a fresh position (GPS from the last 10 seconds, or a brand-new reading)
function refreshHere() {
  if (here.busy || !navigator.geolocation) return;
  if (here.last && Date.now() - here.fixAt < 10000) return lookupHere(here.last);
  here.busy = true;
  updateHereBox();
  navigator.geolocation.getCurrentPosition((pos) => {
    here.busy = false;
    here.fixAt = Date.now();
    here.stale = false;
    lookupHere(pos);
  }, (e) => {
    here.busy = false;
    if (e && e.code === 1) onHereError(e);
    else { here.stale = !!here.info; if (!here.info) here.log = ['location timed out']; here.at = here.at || Date.now(); updateHereBox(); }
  }, { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 });
}
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return stopHereWatch();
  if (state.screen === 'home') startHereWatch();
  if (onResume) onResume();
});

// Time picker: one hour wheel in daily order (清晨 5時 … 晚上 11時, then 凌晨 12時 … 4時) and a minutes
// wheel in 5-minute steps. iPhone's own time picker ignores steps (all 60 minutes), so we use <select>s,
// which open iPhone's wheel.
const MINUTE_STEP = 5;
const HOUR_ORDER = [5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 0, 1, 2, 3, 4];
// limit = [hour, minute] of the earliest allowed time (today only), or null for the full list.
function minuteOptions(h, selected, limit) {
  const start = limit && h === limit[0] ? limit[1] : 0;
  return Array.from({ length: 60 / MINUTE_STEP }, (_, k) => k * MINUTE_STEP).filter((x) => x >= start)
    .map((x) => `<option value="${x}"${x === selected ? ' selected' : ''}>${String(x).padStart(2, '0')}分</option>`).join('');
}
function timePickerHtml(hhmm, limit = null) {
  let [h, m] = hhmm.split(':').map(Number);
  m = Math.round(m / MINUTE_STEP) * MINUTE_STEP;
  if (m === 60) { m = 0; h = (h + 1) % 24; }
  // Today: only the hours still to come, in clock order; other days: daily order from 清晨 5時
  const order = limit ? Array.from({ length: 24 - limit[0] }, (_, k) => limit[0] + k) : HOUR_ORDER;
  const hours = order.map((x) => `<option value="${x}"${x === h ? ' selected' : ''}>${dayPart(x)} ${x % 12 || 12}時</option>`).join('');
  return `<div class="bar timepick">
    <select data-hour aria-label="時">${hours}</select>
    <select data-min aria-label="分">${minuteOptions(h, m, limit)}</select></div>`;
}
function timeFromPicker(tp) {
  const h = +tp.querySelector('[data-hour]').value;
  return `${String(h).padStart(2, '0')}:${String(tp.querySelector('[data-min]').value).padStart(2, '0')}`;
}

// ---------- Choosing 從哪裡出發 / 去哪裡 ----------
const placeKey = (x) => (x === 'home' || x === 'here' ? x : x && (x.query || x.en));
const samePlace = (a, b) => !!a && !!b && placeKey(a) === placeKey(b);
const asPlace = (x) => (x === 'home' ? settings.home : x);   // 'here' stays 'here'
function choiceLabel(x, empty = '') {
  if (!x) return `<span class="placeholder">${esc(empty)}</span>`;
  if (x === 'home') return '<span>🏠 家 <span class="en">Home</span></span>';
  if (x === 'here') return '<span>📍 現在位置 <span class="en">Current location</span></span>';
  return `<span>${esc(x.zh || x.en)} <span class="en">${esc(x.zh ? x.en : '')}</span></span>`;
}
function setChoice(kind, value) {
  if (kind === 'from') {
    state.from = value;
    if (samePlace(state.to, value)) state.to = null;   // can't go from a place to itself
  } else {
    state.to = value;
    if (value === 'home') {
      if (state.from === 'home') state.from = 'here';   // home from home makes no sense: from where they are now
      return showTrips(asPlace(state.from), settings.home, { mode: 'now' });
    }
  }
  showHome();
}
// Full-screen list: 家 / 現在位置 (start) or 回家 (destination), the saved places in 設定 order,
// and 🔍 其他地點 at the bottom of both lists. Every place is always listed, in the same spot in both lists
// (回家 fills the first row, like 家 + 現在位置), so they can be found by position. The place already chosen
// on the other side is greyed out instead of removed. 回家 goes straight to the trip list.
function showPicker(kind) {
  clearTimers();
  state.screen = 'pick';
  const isFrom = kind === 'from';
  const other = isFrom ? state.to : state.from;
  const items = [];
  if (isFrom) {
    items.push({ v: 'home', html: '🏠 家<span class="en">Home</span>', cls: 'home' });
    items.push({ v: 'here', html: '📍 現在位置<span class="en">Current location</span>', cls: 'here' });
  } else {
    items.push({ v: 'home', html: '🏠 回家<span class="en">Home</span>', cls: 'home wide' });
  }
  settings.places.forEach((pl, i) => {
    items.push({ v: i, html: `${esc(pl.zh || pl.en)}<span class="en">${esc(pl.zh ? pl.en : '')}</span>` });
  });
  const valueOf = (v) => (typeof v === 'number' ? settings.places[v] : v);
  // 回家 is never greyed: chosen while the start is 家, it means "home from where I am now"
  const greyed = (v) => !(!isFrom && v === 'home') && samePlace(valueOf(v), other);
  render(`<button class="back" data-back>← 返回</button>
    <h1>${isFrom ? '從哪裡出發?' : '去哪裡?'}</h1>
    <div class="grid picklist">${items.map((it, k) =>
      `<button class="place ${it.cls || ''}" data-pick="${k}"${greyed(it.v) ? ' disabled' : ''}>${it.html}</button>`).join('')}</div>
    <div class="bar"><button class="btn other" data-other>🔍 其他地點<span class="en">Other places</span></button></div>`);
  $app.querySelector('[data-back]').onclick = showHome;
  $app.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => setChoice(kind, valueOf(items[+b.dataset.pick].v)));
  $app.querySelector('[data-other]').onclick = () => showSearchPlace(kind);
}

const SETTINGS_HOLD_MS = 2000;
// 去哪裡 comes first: the start is already 家, so the destination is the one thing they must choose
// (and 🏠 回家, at the top of its list, is then two taps from here).
function showHome() {
  clearTimers();
  state.screen = 'home';
  const now = new Date();
  render(`
    <div class="hdr">
      <h1 class="title">爸媽出行</h1>
      <div class="sub">現在 ${todayLine(now)}</div>
      <button class="herebox" id="here" aria-label="你在"></button>
    </div>
    <h2>去哪裡?</h2>
    <button class="choice ${state.to ? '' : 'empty'}" data-row="to">${choiceLabel(state.to, '請選擇目的地')}<span class="chev">›</span></button>
    <h2>從哪裡出發?</h2>
    <button class="choice" data-row="from">${choiceLabel(state.from)}<span class="chev">›</span></button>
    <div class="bar"><button class="btn primary big" data-search-trip>🔍 搜尋路線</button></div>
    <div class="bar"><button class="btn" data-reset-trip>↺ 重新開始</button></div>
    <button class="setlink" data-settings>⚙️ 設定<span>家人用:按住 2 秒</span></button>
    <div class="version home-version">版本 ${esc(APP_VERSION)} · ${esc(APP_DATE)}</div>
  `, true);
  $app.querySelectorAll('[data-row]').forEach((b) => b.onclick = () => showPicker(b.dataset.row));
  $app.querySelector('[data-search-trip]').onclick = () => {
    if (!state.to) return showPicker('to');
    // The list always starts at "leave now"; the time is changed on the list itself
    showTrips(asPlace(state.from), asPlace(state.to), { mode: 'now' }, { oneOff: !!state.to.searched });
  };
  // 設定 opens only after holding for SETTINGS_HOLD_MS, so a stray tap can't get in
  const set = $app.querySelector('[data-settings]');
  let hold = null;
  const release = () => { clearTimeout(hold); hold = null; set.classList.remove('holding'); };
  set.onpointerdown = () => {
    release();
    set.classList.add('holding');
    hold = setTimeout(() => { if (state.screen === 'home') showSettings(); }, SETTINGS_HOLD_MS);
  };
  set.onpointerup = set.onpointerleave = set.onpointercancel = release;
  set.oncontextmenu = (e) => e.preventDefault();
  // ↺ 重新開始: back to the clean state (家, no destination); saved places are not touched
  $app.querySelector('[data-reset-trip]').onclick = () => {
    state.from = 'home'; state.to = null;
    showHome();
  };
  updateHereBox();
  startHereWatch();
  timers.push(setInterval(() => { checkHereStale(); updateHereBox(); }, 15000));
}

// 「11月2日 星期一・晚上 7:30」 for the header card
function todayLine(now) {
  const [, m, d] = sydneyDate(0).split('-').map(Number);
  const wd = WEEKDAYS[new Date(Date.UTC(...sydneyDate(0).split('-').map((x, k) => (k === 1 ? x - 1 : +x)))).getUTCDay()];
  return `${m}月${d}日 星期${wd}・${fmtTime(now)}`;
}

// ---------- 📅 預先計劃 page ----------
// Short summary for the trip list: 「明天 早上 9:30 出發」 / 「11月20日 晚上 7:00 前到達」
function planShort(w) {
  const rel = { [sydneyDate(0)]: '今天', [sydneyDate(1)]: '明天', [sydneyDate(2)]: '後天' }[w.date];
  const [, m, d] = w.date.split('-').map(Number);
  return `${rel || `${m}月${d}日`} ${fmtHHMM(w.time)} ${w.arrive ? '前到達' : '出發'}`;
}
// Default: today at the next round hour, leaving (late at night that hour is tomorrow).
function defaultPlan() {
  const p = sydneyParts(new Date());
  const h = +p.hour + 1;
  return { mode: 'later', date: sydneyDate(h >= 24 ? 1 : 0), time: `${String(h % 24).padStart(2, '0')}:00`, arrive: false };
}
// Earliest time that can still be chosen today: the next 5-minute slot after now; null if none is left.
function earliestToday() {
  const p = sydneyParts(new Date());
  let h = +p.hour, m = Math.floor(+p.minute / MINUTE_STEP) * MINUTE_STEP + MINUTE_STEP;
  if (m >= 60) { m = 0; h += 1; }
  return h >= 24 ? null : [h, m];
}
// Never plan a time that has already passed today.
function clampPlan(draft) {
  if (draft.date < sydneyDate(0)) draft.date = sydneyDate(0);   // a date in the past -> today
  if (draft.date !== sydneyDate(0)) return draft;
  const e = earliestToday();
  if (!e) { draft.date = sydneyDate(1); return draft; }
  const [h, m] = draft.time.split(':').map(Number);
  if (h * 60 + m < e[0] * 60 + e[1]) draft.time = `${String(e[0]).padStart(2, '0')}:${String(e[1]).padStart(2, '0')}`;
  return draft;
}
// 改時間及日期. Works on a copy: ✕ 取消 discards it (done(null)), ✓ 確定 keeps it (done(plan)).
function showPlanPage(draftIn, done) {
  clearTimers();
  state.screen = 'plan';
  const draft = clampPlan(draftIn || defaultPlan());
  const todayLeft = !!earliestToday();
  const limit = draft.date === sydneyDate(0) ? earliestToday() : null;
  const dayChips = [0, 1, 2].map((o) => {
    const ymd = sydneyDate(o);
    const [, m, d] = ymd.split('-').map(Number);
    const wd = WEEKDAYS[new Date(Date.UTC(...ymd.split('-').map((x, k) => (k === 1 ? x - 1 : +x)))).getUTCDay()];
    const off = o === 0 && !todayLeft;   // nothing left to plan today
    return `<button data-day="${ymd}" class="${draft.date === ymd ? 'on' : ''}"${off ? ' disabled' : ''}>${['今天', '明天', '後天'][o]}<br><span class="small">${m}月${d}日 (${wd})</span></button>`;
  }).join('');
  const otherDay = ![0, 1, 2].some((o) => sydneyDate(o) === draft.date);
  // Fits one iPhone screen: title beside 取消, two-line day buttons, the summary on the 確定 button
  render(`<div class="planhead"><button class="back" data-cancel>✕ 取消</button><h1>改時間及日期</h1></div>
    <h2>哪一天?</h2>
    <div class="toggle three">${dayChips}</div>
    <label class="otherday"><span class="small">或選擇其他日子</span>
      <input type="date" id="otherDate" min="${sydneyDate(0)}" value="${otherDay ? draft.date : ''}"></label>
    <h2>出發還是到達?</h2>
    <div class="toggle">
      <button data-arrive="0" class="${draft.arrive ? '' : 'on'}">🚶 出發時間</button>
      <button data-arrive="1" class="${draft.arrive ? 'on' : ''}">🏁 到達時間</button>
    </div>
    <h2>幾點?</h2>
    ${timePickerHtml(draft.time, limit)}
    <div class="bar"><button class="btn primary big confirm" data-confirm>✓ 確定<span id="whenSummary">${esc(whenSummary(draft))}</span></button></div>`, true);
  $app.querySelector('[data-cancel]').onclick = () => done(null);
  $app.querySelector('[data-confirm]').onclick = () => done({ ...clampPlan(draft), mode: 'later' });
  $app.querySelectorAll('[data-day]').forEach((b) => b.onclick = () => { draft.date = b.dataset.day; showPlanPage(draft, done); });
  $app.querySelectorAll('[data-arrive]').forEach((b) => b.onclick = () => { draft.arrive = b.dataset.arrive === '1'; showPlanPage(draft, done); });
  // iPhone fires a change on every turn of a picker wheel, so only record the value and update the
  // summary; redrawing the page would close the picker before it's confirmed.
  const updateSummary = () => { $app.querySelector('#whenSummary').textContent = whenSummary(draft); };
  const other = $app.querySelector('#otherDate');
  other.onchange = () => { if (other.value) { draft.date = other.value; clampPlan(draft); updateSummary(); } };
  other.onblur = () => showPlanPage(draft, done);   // after the picker closes: refresh the 今天/明天/後天 highlight
  const tp = $app.querySelector('.timepick');
  const minSel = tp.querySelector('[data-min]');
  tp.querySelector('[data-hour]').onchange = () => {
    // Today, the current hour has fewer minutes: refresh only the minutes list (not the whole page)
    const h = +tp.querySelector('[data-hour]').value;
    const keep = +minSel.value;
    minSel.innerHTML = minuteOptions(h, keep, limit);   // keeps the minute if allowed, else the first allowed one
    draft.time = timeFromPicker(tp);
    updateSummary();
  };
  minSel.onchange = () => { draft.time = timeFromPicker(tp); updateSummary(); };
}

// ---------- Time on the trip list: ◀ 早一點 · ⏱️ 現在 · 遲一點 ▶ ----------
const STEP_MS = 30 * 60000;
const SHOW_TRIPS = 8;   // trips shown at a time
const STALE_SOON_MS = 3 * 60000;    // live times older than this get a warning (trips within 90 minutes)
const STALE_LATER_MS = 8 * 60000;   // ... and for later trips, which refresh every 5 minutes
const ARRIVE_WINDOW_MS = 60 * 60000;   // arrive-by lists: trips arriving in the hour before the time
// 'YYYY-MM-DD', 'HH:MM' (Sydney time) -> milliseconds. Two passes settle the daylight-saving offset.
function sydneyEpoch(date, time) {
  const [y, mo, d] = date.split('-').map(Number);
  const [h, mi] = time.split(':').map(Number);
  const wanted = Date.UTC(y, mo - 1, d, h, mi);
  let t = wanted;
  for (let k = 0; k < 2; k++) {
    const p = sydneyParts(new Date(t));
    t += wanted - Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute);
  }
  return t;
}
function isArrive(when) { return when.mode === 'later' && !!when.arrive; }
function whenTime(when) { return when.mode === 'later' ? sydneyEpoch(when.date, when.time) : Date.now(); }
function planAt(ms, arrive) {
  const p = sydneyParts(new Date(ms));
  return { mode: 'later', date: `${p.year}-${p.month}-${p.day}`, time: `${p.hour}:${p.minute}`, arrive };
}
// One tap: move 30 minutes, then round to the nearest :00 or :30 (a tie goes the way of the tap).
// Sydney is a whole number of hours ahead of UTC, so half hours line up. Before now -> back to 現在.
// Arrive-by plans move the arrival time; 現在 is always "leave now".
function stepWhen(when, dir) {
  const target = whenTime(when) + dir * STEP_MS;
  const low = Math.floor(target / STEP_MS) * STEP_MS;
  const rest = target - low;
  const t = rest * 2 < STEP_MS ? low : rest * 2 > STEP_MS ? low + STEP_MS : dir > 0 ? low + STEP_MS : low;
  if (t <= Date.now()) return { mode: 'now' };
  return planAt(t, isArrive(when));
}
function timeBarHtml(when) {
  const now = when.mode !== 'later';
  return `<div class="whenx">${now ? '⏱️ 現在出發' : esc(planShort(when))}</div>
    <div class="tbar">
      <button class="tb-step" data-step="-1"${now ? ' disabled' : ''}>◀ 早一點</button>
      <button class="tb-mid${now ? ' on' : ''}" data-now>⏱️ 現在</button>
      <button class="tb-step" data-step="1">遲一點 ▶</button>
    </div>
    <button class="tb-change" data-change>📅🕘 改時間及日期</button>`;
}

// ---------- Trips kept in memory for one route ----------
// Every trip fetched for this route stays in memory while the list is open (a few hundred KB at most),
// so ◀ ▶ show trips straight away. Each fetch "covers" a stretch of time: for leave-at searches from the
// asked time to the last departure returned; for arrive-by searches from the first arrival to the asked
// time. Trips inside a fresh stretch that are no longer returned (e.g. cancelled) are dropped.
function newTripPool() { return { trips: new Map(), spans: { dep: [], arr: [] }, updated: 0 }; }
const depMs = (j) => depTime(j.legs[0].origin).getTime();
const arrMs = (j) => arrTime(j.legs[j.legs.length - 1].destination).getTime();
// Same trip in two fetches: same first ride (planned time + line), same lines after it and same planned
// arrival (two trips can share the first train and lines but take different connections)
function tripKey(j) {
  const rides = j.legs.filter((l) => !modeOf(l).walk);
  const end = j.legs[j.legs.length - 1].destination.arrivalTimePlanned || '';
  if (!rides.length) return `walk|${j.legs[0].origin.departureTimePlanned || ''}|${end}`;
  return `${rides[0].origin.departureTimePlanned || ''}|${rides.map(lineName).join('>')}|${end}`;
}
async function fetchTrips(pool, origin, dest, when) {
  const arrive = isArrive(when);
  const T = whenTime(when);
  const js = await planTrip(origin, dest, when);
  // Known up to where both the fastest and the least-walking lists reach (planTrip's edge).
  // Nothing found: count the next (or previous) hour as known-empty, so the screen doesn't wait forever
  const edge = js.edge;
  const span = edge !== null && edge !== undefined ? (arrive ? [Math.min(T, edge), T] : [T, Math.max(T, edge)])
    : (arrive ? [T - 3600000, T] : [T, T + 3600000]);
  const keys = new Set(js.map(tripKey));
  // Trips no longer offered are dropped, unless the least-walking list is missing this time (then its trips
  // from the last search stay, rather than vanishing for one refresh)
  if (!js.partial) {
    for (const [k, j] of pool.trips) {
      const x = arrive ? arrMs(j) : depMs(j);
      if (x >= span[0] && x <= span[1] && !keys.has(k)) pool.trips.delete(k);
    }
  }
  js.forEach((j) => pool.trips.set(tripKey(j), j));
  const kind = arrive ? 'arr' : 'dep';
  // Keep the bookkeeping small while a list stays open: drop stretches inside the new one, and
  // trips and stretches that ended more than 2 hours ago
  const old = Date.now() - 2 * 3600000;
  pool.spans[kind] = pool.spans[kind].filter(([a, b]) => !(a >= span[0] && b <= span[1]));
  pool.spans[kind].push([span[0], span[1], Date.now()]);
  for (const key of ['dep', 'arr']) pool.spans[key] = pool.spans[key].filter(([, b]) => b >= old);
  for (const [k, j] of pool.trips) if (arrMs(j) < old) pool.trips.delete(k);
  pool.updated = Date.now();
}
// When the trips around t were last fetched (0 = never)
function fetchedAt(pool, arrive, t) {
  return pool.spans[arrive ? 'arr' : 'dep'].reduce((m, [a, b, at]) => (a <= t + 60000 && b >= t - 60000 ? Math.max(m, at) : m), 0);
}
// How far the known stretch reaches from t: forward for leave-at, backward for arrive-by. null = unknown.
function knownUntil(pool, arrive, t) {
  const spans = pool.spans[arrive ? 'arr' : 'dep'];
  const slack = 60000;
  let edge = null;
  for (let grew = true; grew;) {
    grew = false;
    for (const [a, b] of spans) {
      if (!arrive && a <= (edge ?? t) + slack && b >= (edge ?? t) && (edge === null || b > edge)) { edge = b; grew = true; }
      if (arrive && b >= (edge ?? t) - slack && a <= (edge ?? t) && (edge === null || a < edge)) { edge = a; grew = true; }
    }
  }
  return edge;
}
// The trips to show for `when`, earliest departure first. null = not fetched yet.
function tripsFor(pool, when) {
  const arrive = isArrive(when);
  const t = whenTime(when);
  const edge = knownUntil(pool, arrive, t);
  if (edge === null) return null;
  let list = [...pool.trips.values()];
  if (arrive) {
    // Arrive by: only trips arriving in the hour before the time (the useful ones, all in view);
    // on a quiet line with none in that hour, the one trip that arrives last before it
    list = list.filter((j) => arrMs(j) <= t + 60000 && arrMs(j) >= edge).sort((a, b) => arrMs(b) - arrMs(a));
    const inHour = list.filter((j) => arrMs(j) >= t - ARRIVE_WINDOW_MS);
    list = inHour.length ? inHour : list.slice(0, 1);
  } else if (when.mode !== 'later') {
    // 現在: every trip whose train or bus has not left yet, even if the walk to it should have started
    list = list.filter((j) => rideMs(j) >= t - 30000 && depMs(j) <= edge);
  } else {
    // A few minutes' leeway: Transport for NSW sometimes includes a trip just before the asked time
    list = list.filter((j) => depMs(j) >= t - 5 * 60000 && depMs(j) <= edge);
  }
  const byRide = (a, b) => rideMs(a) - rideMs(b) || arrMs(a) - arrMs(b);
  if (!arrive) list.sort(byRide);
  return list.slice(0, SHOW_TRIPS).sort(byRide);
}

// For 「現在」: trips whose first train or bus left in the last DEPARTED_MIN minutes, so someone who
// jumped on in a rush can still open theirs (stop list, 還有幾個站). Most recent DEPARTED_MAX, earliest first.
const DEPARTED_MIN = 20;
const DEPARTED_MAX = 3;
function firstRideMs(j) {
  const r = j.legs.find((l) => !modeOf(l).walk);
  return r ? depTime(r.origin).getTime() : NaN;
}
// When the trip's first train or bus leaves its stop (a walk-only trip: when the walk starts).
// This is the time shown on the cards and the one the lists are ordered by.
function rideMs(j) { const x = firstRideMs(j); return isNaN(x) ? depMs(j) : x; }
function departedFor(pool) {
  const now = Date.now();
  return [...pool.trips.values()]
    .filter((j) => { const x = firstRideMs(j); return x <= now - 30000 && x >= now - DEPARTED_MIN * 60000; })
    .sort((a, b) => firstRideMs(b) - firstRideMs(a))
    .slice(0, DEPARTED_MAX)
    .sort((a, b) => firstRideMs(a) - firstRideMs(b));
}

// opts.oneOff: a place found with 🔍 其他地點 (not one of the saved buttons)
// opts.pool: trips already fetched for this route (kept when coming back from a trip's details)
let tripsRun = 0;
async function showTrips(originPlace, destPlace, when, opts = {}) {
  clearTimers();
  state.screen = 'trips';
  const run = ++tripsRun;
  const mine = () => state.screen === 'trips' && tripsRun === run;
  // 📍 現在位置 can change between visits, so its trips are never reused
  const pool = (originPlace !== 'here' && opts.pool) || newTripPool();
  const fromLabel = originPlace === 'here' ? '📍 現在位置' : esc(originPlace.zh || originPlace.en);
  const toLabel = esc(destPlace.zh || destPlace.en);
  const isSaved = () => settings.places.some((p) => p.query === destPlace.query);
  const saveBtn = () => (!opts.oneOff ? '' : isSaved()
    ? '<div class="sub ontime">✓ 已加到常去地點</div>'
    : '<div class="bar"><button class="btn" data-save>⭐ 加到常去地點</button></div>');
  // English underneath, e.g. 「家 → 寶活站」 / Home → Burwood
  const fromEn = originPlace === 'here' ? 'Current location' : (originPlace.en || '');
  const toEn = destPlace.en || '';
  const enLine = fromEn && toEn && `${fromEn} → ${toEn}` !== `${originPlace.zh || ''} → ${destPlace.zh || ''}`
    ? `<div class="route-en">${esc(fromEn)} → ${esc(toEn)}</div>` : '';
  const header = () => `<button class="back" data-back>← 返回</button>
    <h1 class="route">${fromLabel} → ${toLabel}</h1>${enLine}${saveBtn()}`;
  const wireSave = () => {
    const b = $app.querySelector('[data-save]');
    if (b) b.onclick = () => {
      const { searched, ...keep } = destPlace;
      settings.places.push(keep);
      saveSettings();
      b.parentElement.outerHTML = '<div class="sub ontime">✓ 已加到常去地點</div>';
    };
  };
  render(header() + `<div class="msg">正在搜尋路線…</div>`);
  $app.querySelector('[data-back]').onclick = showHome;
  wireSave();

  let origin, dest;
  try {
    origin = originPlace === 'here' ? await currentPosition() : (pool.origin || await resolvePlace(originPlace));
    dest = pool.dest || await resolvePlace(destPlace);
    if (originPlace !== 'here') pool.origin = origin;
    pool.dest = dest;
  } catch (e) {
    if (!mine()) return;
    // Our own messages (place not found, no location) are shown as they are; network problems get a clear sentence.
    const ours = /^(找不到|無法取得|這部電話)/.test(e.message);
    return showError(header(), ours ? e.message : `無法連接伺服器,請檢查網絡。(${e.message})`, '',
      () => showTrips(originPlace, destPlace, when, opts));
  }

  let failed = null;   // error text when the current time's trips could not be fetched
  let waiting = false; // the screen shows 「正在搜尋路線…」
  let shownNow = [];   // the trips on screen, in card order (read when a card is tapped)
  let lastHtml = '';
  let goneOpen = false;   // the 「剛開出的班次」 fold
  let backScroll = 0;     // where the list was when a trip was opened
  const again = () => showTrips(originPlace, destPlace, when, { ...opts, pool, scrollY: backScroll });
  // A trip's details page asks for fresh live times: the same trip from a new search, or null
  const refetch = async (j) => {
    await fetchTrips(pool, origin, dest, planAt(depMs(j) - 60000, false));
    return { j: pool.trips.get(tripKey(j)) || null, others: [...pool.trips.values()] };
  };
  // What the list shows now: trips that just left (at 現在 only), then upcoming trips. null = not fetched yet.
  const current = () => {
    const upcoming = tripsFor(pool, when);
    if (!upcoming) return null;
    const upKeys = new Set(upcoming.map(tripKey));
    const departed = when.mode !== 'later'
      ? departedFor(pool).filter((j) => !upKeys.has(tripKey(j))) : [];
    return { upcoming, departed, shown: [...departed, ...upcoming] };
  };
  // The page for the trips on screen: { cur, html }
  const build = () => {
    const cur = current();
    let body;
    if (!cur) {
      body = failed
        ? `<div class="err">無法連接伺服器,請檢查網絡。(${esc(failed)})</div>
           <div class="bar"><button class="btn primary" data-retry>重試</button></div>`
        : '<div class="msg">正在搜尋路線…</div>';
    } else {
      const { upcoming, departed, shown } = cur;
      const uber = uberBlock(destPlace, upcoming);
      // No "updated at" line while all is well; a clear warning when the times on screen may be old
      const updated = fetchedAt(pool, isArrive(when), whenTime(when)) || pool.updated;
      const soon = whenTime(when) - Date.now() < 90 * 60000;
      const stale = failed || Date.now() - updated > (soon ? STALE_SOON_MS : STALE_LATER_MS)
        ? `<div class="stale">⚠️ 未能更新,以下時間可能不準<div>最後更新 ${fmtTime(new Date(updated))}・請檢查網絡</div></div>` : '';
      // Trains and buses that just left: one folded line, so the coming trips keep their place
      const gone = departed.length ? `<details class="gone"${goneOpen ? ' open' : ''}>
        <summary>剛開出的班次 (${departed.length}) — 如已上車按此</summary>
        ${departed.map((j, i) => goneRow(j, i)).join('')}</details>` : '';
      body = stale + gone + (upcoming.length
        ? upcoming.map((j, i) => journeyCard(j, departed.length + i)).join('')
        : '<div class="msg">這段時間找不到路線。<br>請按 ◀ 早一點 / 遲一點 ▶,或改時間。</div>') + uber;
    }
    return { cur, html: header() + timeBarHtml(when) + body };
  };
  const draw = () => {
    if (!mine()) return;
    const { cur, html } = build();
    waiting = !cur;
    shownNow = cur ? cur.shown : [];
    // Nothing changed: keep the page as it is (redrawing under a finger can lose the tap on iPhone)
    if (html === lastHtml) return;
    lastHtml = html;
    render(html, true);
    $app.querySelector('[data-back]').onclick = showHome;
    wireSave();
    $app.querySelectorAll('[data-step]').forEach((b) => b.onclick = () => setWhen(stepWhen(when, +b.dataset.step)));
    $app.querySelector('[data-now]').onclick = () => setWhen({ mode: 'now' });
    $app.querySelector('[data-change]').onclick = () => { backScroll = 0; showPlanPage(when.mode === 'later' ? { ...when } : null, (w) => { if (w) when = w; again(); }); };
    const r = $app.querySelector('[data-retry]');
    if (r) r.onclick = () => { failed = null; draw(); fetchScreen(); };
    const fold = $app.querySelector('details.gone');
    if (fold) fold.ontoggle = () => { goneOpen = fold.open; lastHtml = build().html; };
    $app.querySelectorAll('[data-j]').forEach((b) => b.onclick = () => {
      backScroll = window.scrollY;
      showJourney(shownNow[+b.dataset.j], again, [...pool.trips.values()], refetch);
    });
  };
  // Every 15 seconds: if only the 「X 分鐘後」 headlines changed, update them in place; otherwise redraw
  const withoutLeave = (h) => h.replace(/<div class="leave[^"]*">[\s\S]*?<\/div>/g, '');
  const tick = () => {
    if (!mine()) return;
    const { cur, html } = build();
    if (html === lastHtml) return;
    if (!cur || withoutLeave(html) !== withoutLeave(lastHtml)) return draw();
    const cards = $app.querySelectorAll('[data-j]');
    cur.shown.forEach((j, i) => {
      const el = cards[i] && cards[i].querySelector('.leave');
      const lt = i < cur.departed.length ? { cls: 'gone', text: goneRowText(j) } : journeyLeaveText(j);
      if (el) { el.className = `leave ${lt.cls}`; el.innerHTML = lt.text; }
    });
    shownNow = cur.shown;
    lastHtml = html;
  };
  // ---- Fetching ----
  // The time on screen is fetched straight away if it isn't in memory. In the background, about 3 hours
  // of trips after it are kept ready (each block fetched from the last known departure, so the blocks
  // join up), and 2 steps before it, so ◀ ▶ show trips at once. Live times for the time on screen are
  // refreshed once the taps stop.
  const AHEAD_MS = 3 * 3600000;
  const BEHIND_STEPS = 2;
  let screenBusy = null;   // the time being fetched for the screen
  const fetchScreen = async () => {
    const w = when;
    if (screenBusy === w) return;
    screenBusy = w;
    try {
      await fetchTrips(pool, origin, dest, w);
      if (w === when) failed = null;
    } catch (e) {
      if (w === when) failed = e.message;
    }
    if (screenBusy === w) screenBusy = null;
    if (!mine()) return;
    draw();
    fill();
  };
  // Blocks being fetched in the background: { arrive, T }. Up to 3 at once, so fast tapping is covered
  // even when one block of 8 trips spans less than an hour. A block is assumed to cover at least
  // GUESS_MS, so the next one starts there instead of waiting for the first to come back.
  const inflight = new Set();
  const GUESS_MS = 45 * 60000;
  const PARALLEL = 3;
  const pending = (arrive, x) => (screenBusy && isArrive(screenBusy) === arrive
    && (arrive ? whenTime(screenBusy) >= x && whenTime(screenBusy) - x < GUESS_MS
      : x >= whenTime(screenBusy) && x - whenTime(screenBusy) < GUESS_MS))
    || [...inflight].some((f) => f.arrive === arrive
      && (arrive ? f.T >= x && f.T - x < GUESS_MS : x >= f.T && x - f.T < GUESS_MS));
  // The next block to read ahead (or behind), or null when enough is in memory or on its way
  const nextFetch = () => {
    const arrive = isArrive(when);
    const t = whenTime(when);
    // 「現在」: first the last DEPARTED_MIN minutes, for trains and buses that have just left
    if (when.mode !== 'later') {
      const back = Date.now() - DEPARTED_MIN * 60000;
      if (knownUntil(pool, false, back) === null && !pending(false, back)) return planAt(back, false);
    }
    if (!arrive) {
      let x = t;
      while (x < t + AHEAD_MS) {
        const edge = knownUntil(pool, false, x);
        if (edge !== null) { x = Math.max(edge + 60000, x + 60000); continue; }
        if (!pending(false, x)) return planAt(x, false);
        x += GUESS_MS;
      }
    } else {
      for (let x = t; x <= t + AHEAD_MS; x += STEP_MS) {
        if (knownUntil(pool, true, x) === null && !pending(true, x)) return planAt(x, true);
      }
    }
    let w = when;
    for (let k = 0; k < BEHIND_STEPS && w.mode === 'later'; k++) {
      w = stepWhen(w, -1);
      if (w.mode === 'later' && knownUntil(pool, arrive, whenTime(w)) === null && !pending(arrive, whenTime(w))) return w;
    }
    return null;
  };
  let fetchedInFill = 0;   // safety limit per list
  let pauseUntil = 0;      // after a failed block, wait a little before reading ahead again
  const fill = () => {
    while (mine() && inflight.size < PARALLEL && fetchedInFill < 200 && Date.now() >= pauseUntil) {
      const w = nextFetch();
      if (!w) return;
      const f = { arrive: isArrive(w), T: whenTime(w) };
      inflight.add(f);
      fetchedInFill += 1;
      fetchTrips(pool, origin, dest, w).then(() => {
        inflight.delete(f);
        if (!mine()) return;
        // A block read ahead may already hold the time the screen is waiting for
        if ((waiting && tripsFor(pool, when)) || (when.mode !== 'later' && f.T < Date.now())) draw();
        fill();
      }, () => { inflight.delete(f); pauseUntil = Date.now() + 10000; });
    }
  };
  // Live times matter for trips leaving soon: refresh them when they are more than a minute old
  const refreshScreen = (maxAge) => {
    const t = whenTime(when);
    const soon = t - Date.now() < 90 * 60000;
    if (Date.now() - fetchedAt(pool, isArrive(when), t) > (soon ? maxAge : 5 * 60000)) fetchScreen();
    else fill();
  };
  // A tap shows what is in memory at once
  let busy = null;
  const setWhen = (w) => {
    when = w;
    failed = null;
    draw();
    if (waiting) fetchScreen();
    fill();
    clearTimeout(busy);
    busy = setTimeout(() => mine() && refreshScreen(60000), 800);   // does nothing once the list is closed
  };
  draw();
  if (opts.scrollY) window.scrollTo(0, opts.scrollY);   // back from a trip's details: same place in the list
  await fetchScreen();
  timers.push(setInterval(() => mine() && refreshScreen(55000), 60000));
  timers.push(setInterval(tick, 15000));
  // Back from another app: update at once instead of at the next minute
  onResume = () => { if (mine()) { tick(); refreshScreen(30000); } };
}

// They walk slowly: every walking time from Transport for NSW (worked out for a brisk adult) is shown
// WALK_SLOW times longer, rounded up. Only the walking minutes change; no train or arrival time moves.
const WALK_SLOW = 1.4;
function slowWalkMin(seconds) { return Math.max(1, Math.ceil(((seconds || 0) / 60) * WALK_SLOW)); }
// Changes with less time than their walk needs: [{ leg (the first walk leg of the change), gap, walk }] in minutes
function tightChanges(j) {
  const out = [];
  let prev = null, walkSec = 0, firstWalk = null;
  j.legs.forEach((l) => {
    if (modeOf(l).walk) { walkSec += l.duration || 0; firstWalk = firstWalk || l; return; }
    if (prev && walkSec > 0) {
      const gap = Math.round((depTime(l.origin) - arrTime(prev.destination)) / 60000);
      const walk = slowWalkMin(walkSec);
      if (walk > gap) out.push({ leg: firstWalk, gap, walk });
    }
    prev = l; walkSec = 0; firstWalk = null;
  });
  return out;
}
// The walk before the first train or bus: { to, min } or null (trip starts at the stop, or is all walking)
function firstWalk(j) {
  const k = j.legs.findIndex((l) => !modeOf(l).walk);
  if (k <= 0) return null;
  const walks = j.legs.slice(0, k);
  return { to: walks[k - 1].destination.name, min: slowWalkMin(walks.reduce((x, l) => x + (l.duration || 0), 0)) };
}


// 🚕 Uber: opens the Uber app (or Uber's website) with pickup = the phone's current location and the
// destination filled in, so the real price shows before booking. Nothing is booked automatically.
// Always available: Uber shows today's price from where the phone is now, a guide for planned trips too.
function uberLink(destPlace, journeys) {
  const q = new URLSearchParams({ action: 'setPickup', pickup: 'my_location' });
  const name = destPlace.query || destPlace.en || '';
  // Destination position: from the trip results, or from the saved place
  let coord = null;
  const last = journeys && journeys[0] && journeys[0].legs[journeys[0].legs.length - 1];
  if (last && last.destination && Array.isArray(last.destination.coord)) coord = last.destination.coord; // [lat, lon]
  else if (destPlace.ref && destPlace.ref.type === 'coord') {
    const [lon, lat] = destPlace.ref.name.split(':');
    coord = [lat, lon];
  }
  if (coord) {
    q.set('dropoff[latitude]', coord[0]);
    q.set('dropoff[longitude]', coord[1]);
  }
  q.set('dropoff[nickname]', name);
  q.set('dropoff[formatted_address]', /NSW/.test(name) ? name : `${name}, NSW`);
  return `https://m.uber.com/ul/?${q}`;
}
function uberBlock(destPlace, journeys) {
  return `<a class="btn uber" href="${esc(uberLink(destPlace, journeys))}" target="_blank" rel="noopener">
    🚕 改搭 Uber? 查看價錢
    <span class="small">會打開 Uber app,起點用你現在的位置,目的地已經填好。按確認才會叫車。</span></a>`;
}

// retry: repeats the same search (keeps the chosen start, destination and time)
function showError(header, text, extra = '', retry = null) {
  render(header + `<div class="err">${esc(text)}</div>
    <div class="bar"><button class="btn primary" data-retry>重試</button></div>${extra}`);
  $app.querySelector('[data-back]').onclick = showHome;
  $app.querySelector('[data-retry]').onclick = () => (retry ? retry() : location.reload());
}

// The headline of a trip: when its first train or bus leaves the stop, and how long until then.
// 「晚上 6:21 開車 · 21 分鐘後」; once it has left: 「火車已開出 3 分鐘」 (they may be on it).
function journeyLeaveText(j) {
  const r = j.legs.find((l) => !modeOf(l).walk);
  if (!r) {
    return { cls: '', text: `🚶 全程步行約 ${slowWalkMin(j.legs.reduce((x, l) => x + (l.duration || 0), 0))} 分鐘` };
  }
  const x = rideMs(j);
  if (x <= Date.now() - 30000) {
    const ago = Math.round((Date.now() - x) / 60000);
    return { cls: 'gone', text: `${modeOf(r).zh}${ago ? `已開出 ${ago} 分鐘` : '剛開出'}` };
  }
  const at = new Date(x);
  const verb = modeOf(r).key === 'ferry' ? '開船' : '開車';
  const mins = Math.round((x - Date.now()) / 60000);
  if (mins >= 180) return { cls: '', text: `${dayLabel(ymdOf(at))}<br>${fmtTime(at)} ${verb}` };
  const inText = mins < 1 ? '現在' : mins < 60 ? `${mins} 分鐘後` : `${Math.floor(mins / 60)} 小時 ${mins % 60} 分鐘後`;
  return { cls: '', text: `${fmtTime(at)} ${verb} <span class="in${mins <= 10 ? ' soon' : ''}">· ${inText}</span>` };
}
// 「🚶 步行到 羅德站 Rhodes 約 14 分鐘」 (at their pace), for trips that start with a walk
function walkLineHtml(j) {
  const w = firstWalk(j);
  return w ? `<div class="walkline">🚶 步行到 ${placeLabel(w.to)} 約 ${w.min} 分鐘</div>` : '';
}

function journeyCard(j, i) {
  const last = j.legs[j.legs.length - 1];
  const arrive = arrTime(last.destination);
  const lt = journeyLeaveText(j);
  const rides = j.legs.filter((l) => !modeOf(l).walk);
  const changes = Math.max(0, rides.length - 1);
  const total = Math.max(0, Math.round((arrive - rideMs(j)) / 60000));
  const firstRide = rides[0];
  let delay = '';
  if (firstRide) {
    const d = delayMin(firstRide.origin, 'departure');
    if (d != null) delay = d > 0 ? `<div class="sub late">第一程車延誤 ${d} 分鐘</div>` : `<div class="sub ontime">準時</div>`;
  }
  // The walk takes longer than the time left: still listed (they are the judge), with a hint
  const w = firstWalk(j);
  const tightWalk = w && firstRide && w.min > (rideMs(j) - Date.now()) / 60000
    ? '<div class="tight">⚠️ 步行需時較長,可能趕不及</div>' : '';
  const tightChange = tightChanges(j).length ? '<div class="tight">⚠️ 轉車時間緊迫</div>' : '';
  const allNotices = j.legs.flatMap((l) => noticesOf(l));
  const noticeLine = allNotices.some((n) => n.severe) ? '<div class="sub late">⚠️ 有重要服務通知,請按入查看</div>'
    : allNotices.length ? '<div class="sub">ℹ️ 有一般服務通知</div>' : '';
  const badges = j.legs.map((l) => {
    const m = modeOf(l);
    if (m.walk) return `<span class="badge m-walk">🚶${slowWalkMin(l.duration)}分</span>`;
    return `<span class="badge m-${m.key}">${m.icon} ${esc(lineName(l))}</span>`;
  }).join(' › ');
  return `<button class="card tap" data-j="${i}">
    <div class="leave ${lt.cls}">${lt.text}</div>
    ${walkLineHtml(j)}${tightWalk}
    <div class="times">${fmtTime(arrive)} 到達</div>
    <div class="sub">全程 ${total} 分鐘・${changes ? `轉車 ${changes} 次` : '不用轉車'}</div>
    ${tightChange}
    ${delay}
    ${noticeLine}
    <div class="lines">${badges}</div>
  </button>`;
}
// A train or bus that has just left: one compact row inside the folded 「剛開出的班次」 line
function goneRowText(j) {
  const r = j.legs.find((l) => !modeOf(l).walk);
  const x = rideMs(j);
  const ago = Math.max(0, Math.round((Date.now() - x) / 60000));
  return `${modeOf(r).icon} ${esc(lineName(r))}・${fmtTime(new Date(x))} 開出 (${ago ? `${ago} 分鐘前` : '剛剛'})`;
}
function goneRow(j, i) {
  return `<button class="gone-row departed" data-j="${i}"><div class="leave gone">${goneRowText(j)}</div><span class="chev">›</span></button>`;
}

// Stops a ride passes through, from the trip data: [{ name, coord, time }]
function rideStops(leg) {
  return (Array.isArray(leg.stopSequence) ? leg.stopSequence : []).map((st) => ({
    name: st.disassembledName || st.name || '',
    full: st.name || '',
    coord: Array.isArray(st.coord) ? st.coord : null,
    time: st.arrivalTimeEstimated || st.arrivalTimePlanned || st.departureTimeEstimated || st.departureTimePlanned,
  }));
}
// The 「顯示途經車站」 list: every stop, with 🔔 on the stop before the one to get off at.
function stopListHtml(leg, m) {
  const list = rideStops(leg);
  if (list.length < 2) return '';
  const last = list.length - 1;
  const bell = m.key === 'bus' ? '🔔 下一站下車,請按鐘' : '下一站下車';
  const rows = list.map((st, k) => {
    const label = placeLabel(st.full || st.name);
    const time = st.time ? `<span class="small">${fmtTime(new Date(st.time))}</span>` : '';
    if (k === 0) return `<li class="first">${label} ${time}<div class="small">上車</div></li>`;
    if (k === last) return `<li class="getoff">📍 ${label} ${time}<div>在此下車</div></li>`;
    if (k === last - 1) return `<li class="bell">${label} ${time}<div>${bell}</div></li>`;
    return `<li>${label} ${time}</li>`;
  }).join('');
  return `<details class="stops"><summary>顯示途經車站 (${last} 個站)</summary><ol>${rows}</ol></details>`;
}

// 🗺️ Apple Maps walking directions from where the phone is now to a stop or place.
// https://maps.apple.com/?daddr=<lat,lon>&dirflg=w  (no start given = "here")
function mapLink(stop) {
  const q = new URLSearchParams({ dirflg: 'w' });
  if (stop && Array.isArray(stop.coord)) q.set('daddr', `${stop.coord[0]},${stop.coord[1]}`); // [lat, lon]
  else q.set('daddr', `${String((stop && stop.name) || '')}, NSW`);
  return `https://maps.apple.com/?${q}`;
}

// Turn the journey into plain steps, each with screen text and spoken text.
function journeySteps(j) {
  const steps = [];
  const tight = tightChanges(j);
  j.legs.forEach((leg, i) => {
    const m = modeOf(leg);
    if (m.walk) {
      const mins = slowWalkMin(leg.duration);
      const to = i === j.legs.length - 1 ? '目的地' : speakName(leg.destination.name);
      const t = tight.find((x) => x.leg === leg);
      steps.push({
        icon: m.icon,
        what: `步行約 ${mins} 分鐘`,
        debug: debugTag(leg),
        detail: (i === j.legs.length - 1 ? '步行到目的地' : `步行到 ${placeLabel(leg.destination.name)}`)
          + (t ? `<div class="tight">⚠️ 轉車時間只有 ${t.gap} 分鐘,步行約 ${t.walk} 分鐘,可能趕不及</div>` : ''),
        say: `步行約 ${mins} 分鐘,到${to}。` + (t ? `注意,轉車時間只有 ${t.gap} 分鐘,可能趕不及。` : ''),
        map: mapLink(leg.destination),
      });
      return;
    }
    const line = lineName(leg);
    const towards = leg.transportation && leg.transportation.destination ? leg.transportation.destination.name : '';
    const plat = platformOf(leg.origin.name);
    const dep = depTime(leg.origin);
    const d = delayMin(leg.origin, 'departure');
    const stops = Array.isArray(leg.stopSequence) ? leg.stopSequence.length - 1 : null;
    const notices = noticesOf(leg);
    steps.push({
      icon: m.icon,
      debug: debugTag(leg),
      what: `${fmtTime(dep)} 乘搭 <span class="badge m-${m.key}">${esc(line)}</span> ${m.zh}` +
        (d > 0 ? ` <span class="late">延誤 ${d} 分鐘</span>` : ''),
      detail: `在 ${placeLabel(leg.origin.name)} <span class="nowrap">上車</span>` +
        (plat ? `,<span class="nowrap"><b>${esc(plat.zh)}</b> <span class="en">${esc(plat.en)}</span></span>` : '') +
        (m.key === 'bus' && streetOf(leg.origin.name) ? `<br><span class="en">${esc(streetOf(leg.origin.name))}</span>` : '') +
        (towards ? `<br>往 ${directionLabel(towards)} <span class="nowrap">方向</span>` : '') +
        (stops ? `<br>共 ${stops} 個站` : ''),
      notices,
      leg,
      stopList: stopListHtml(leg, m),
      map: i === 0 ? mapLink(leg.origin) : '',
      say: `${fmtTime(dep)},在${speakName(leg.origin.name)}` + (plat ? `${plat.zh}` : '') +
        `,乘搭${line}${m.zh}` + (towards ? `,往 ${speakDirection(towards)} 方向` : '') +
        (stops ? `,共${stops}個站` : '') + '。',
    });
    const arr = arrTime(leg.destination);
    const isLastRide = !j.legs.slice(i + 1).some((l) => !modeOf(l).walk);
    steps.push({
      icon: isLastRide ? '📍' : '🔄',
      what: `${fmtTime(arr)} 在 ${placeLabel(leg.destination.name)} 下車`,
      detail: isLastRide ? '' : '然後轉車',
      say: `${fmtTime(arr)},在${speakName(leg.destination.name)}下車` + (isLastRide ? '。' : ',然後轉車。'),
    });
  });
  return steps;
}

// 🗺️ 地圖指路 and 📍 還有幾個站 use the phone's location, so they are
// available from LIVE_WINDOW_MIN minutes before departure, however the trip was searched; before that
// they are shown greyed out with the reason, so nothing seems to vanish.
const LIVE_WINDOW_MIN = 30;
const LIVE_NOTE = `開車前 ${LIVE_WINDOW_MIN} 分鐘才可使用`;
function liveNow(leave) { return minutesUntil(leave) <= LIVE_WINDOW_MIN; }

// The ride after `leg` in the same trip, for the 「下一程」 button on the countdown: { leg, text } or null
function nextRide(j, leg) {
  const n = j.legs.slice(j.legs.indexOf(leg) + 1).find((l) => !modeOf(l).walk);
  if (!n) return null;
  const plat = platformOf(n.origin.name);
  return { leg: n, text: `${fmtTime(depTime(n.origin))} ${esc(lineName(n))} ${modeOf(n).zh}${plat ? `,${esc(plat.zh)}` : ''}` };
}
// What can change on a trip between two searches (times, platforms, notices)
function tripSignature(j) {
  return JSON.stringify(j.legs.map((l) => [l.origin.name, l.origin.departureTimeEstimated, l.origin.departureTimePlanned,
    l.destination.arrivalTimeEstimated, l.destination.arrivalTimePlanned, (l.infos || []).length]));
}
// others: all trips in the list, so the countdown can tell which service they actually boarded.
// refetch(j): fresh live times for this trip ({ j, others }), so a delay announced later still shows here.
let journeyRun = 0;
function showJourney(j, goBack, others = [], refetch = null) {
  clearTimers();
  state.screen = 'journey';
  const run = ++journeyRun;
  const mine = () => state.screen === 'journey' && journeyRun === run;
  let steps = journeySteps(j);
  const rideAt = () => new Date(rideMs(j));
  // Read only the trip steps, not the service notices.
  const sayText = () => steps.map((s) => s.say).join(' ');
  const showSaying = () => {
    const b = $app.querySelector('[data-say]');
    if (!b) return;
    b.classList.toggle('primary', isSpeaking());
    b.textContent = isSpeaking() ? '⏹ 停止' : '🔊 朗讀';
  };
  let live = liveNow(rideAt());
  const draw = (keepScroll) => {
    const lt = journeyLeaveText(j);
    const arrive = arrTime(j.legs[j.legs.length - 1].destination);
    live = liveNow(rideAt());
    // A redraw (fresh live times) keeps the folds they had open
    const open = [...$app.querySelectorAll('details')].map((d) => d.open);
    render(`<button class="back" data-back>← 返回</button>
      <div class="card">
        <div class="leave ${lt.cls}">${lt.text}</div>
        ${walkLineHtml(j)}
        <div class="times">${dayLabel(ymdOf(rideAt()))}</div>
        <div class="times">${fmtTime(arrive)} 到達</div>
      </div>
      <div class="bar">
        <button class="btn" data-say>🔊 朗讀</button>
        ${FEATURE_REMINDER ? '<button class="btn" data-remind>⏰ 提醒我</button>' : ''}
      </div>
      <div class="card">${steps.map((s) => `<div class="step"><div class="icon">${s.icon}</div>
        <div><div class="what">${s.what}</div><div class="detail">${s.detail}</div>${s.debug || ''}
        ${!s.map ? '' : live ? `<a class="maplink" href="${esc(s.map)}" target="_blank" rel="noopener">🗺️ 地圖指路</a>`
          : `<span class="maplink off">🗺️ 地圖指路</span><div class="offnote">${LIVE_NOTE}</div>`}
        ${s.stopList || ''}
        ${!(s.leg && canTrack(s.leg)) ? '' : live ? `<button class="btn track" data-track="${steps.indexOf(s)}">📍 上車後按這裡:還有幾個站</button>`
          : `<button class="btn track" disabled>📍 上車後按這裡:還有幾個站</button><div class="offnote">${LIVE_NOTE}</div>`}
        ${noticesHtml(s.notices)}</div></div>`).join('')}
        <div class="step"><div class="icon">🏁</div><div class="what">${fmtTime(arrive)} 到達</div></div>
      </div>`, keepScroll);
    if (keepScroll) $app.querySelectorAll('details').forEach((d, k) => { if (open[k]) d.open = true; });
    $app.querySelector('[data-back]').onclick = () => { stopSpeaking(); goBack(); };
    // White when idle, blue with 「停止」 while reading; tap again to stop.
    $app.querySelector('[data-say]').onclick = () => {
      if (isSpeaking()) return stopSpeaking();
      speak(sayText(), showSaying);
      showSaying();
    };
    showSaying();
    if (FEATURE_REMINDER) $app.querySelector('[data-remind]').onclick = () => remind(j, steps);
    $app.querySelectorAll('[data-track]').forEach((b) => b.onclick = () => {
      stopSpeaking();
      showTracking(steps[+b.dataset.track].leg, () => showJourney(j, goBack, others, refetch), others, (leg) => nextRide(j, leg));
    });
    fillNotices();
  };
  draw(false);
  // Fresh live times once a minute while the trip is near (from 90 minutes before to an hour after it leaves)
  let busy = false;
  const refresh = async () => {
    const mins = minutesUntil(rideAt());
    if (!refetch || busy || !mine() || mins > 90 || mins < -60) return;
    busy = true;
    try {
      const r = await refetch(j);
      if (mine() && r) {
        others = r.others || others;
        if (r.j && tripSignature(r.j) !== tripSignature(j)) { j = r.j; steps = journeySteps(j); draw(true); }
      }
    } catch (e) { /* keep what is on screen; tried again next minute */ }
    busy = false;
  };
  timers.push(setInterval(refresh, 60000));
  onResume = refresh;
  // Redraw only the countdown, so open notices stay open — unless the live buttons just became available.
  timers.push(setInterval(() => {
    if (liveNow(rideAt()) !== live) return draw(true);
    const el = $app.querySelector('.leave');
    if (el) { const lt = journeyLeaveText(j); el.className = `leave ${lt.cls}`; el.innerHTML = lt.text; }
  }, 15000));
}

// ---------- 還有幾個站: live stop countdown on the bus ----------
// Uses the phone's GPS while the app is open on screen (iPhone pauses web apps when the screen locks,
// so we ask iPhone to keep the screen on). The alert is visual: iPhone web apps can't vibrate.
function canTrack(leg) {
  const list = rideStops(leg);
  return list.length >= 2 && list.every((st) => st.coord);
}
function metres(a, b) {   // a, b = [lat, lon]
  const R = 6371000, rad = Math.PI / 180;
  const dLat = (b[0] - a[0]) * rad, dLon = (b[1] - a[1]) * rad;
  const h = Math.sin(dLat / 2) ** 2 + Math.cos(a[0] * rad) * Math.cos(b[0] * rad) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}
// Which stops could the bus have reached by now? Each stop has its expected (live, if available) time;
// stops due more than EARLY_MINUTES from now are not considered, so a winding route that passes near a
// later stop can't jump ahead, but a long GPS gap still catches up fully. Without times: LOOK_AHEAD stops.
const EARLY_MINUTES = 4;
const LOOK_AHEAD = 6;
// Highest stop index the bus has reached or gone past, given the current position.
// accuracy = GPS accuracy in metres: the "near the stop" circle grows when GPS is less precise.
function stopsPassed(list, pos, passed, accuracy = 0, now = Date.now()) {
  let found = passed;
  for (let k = passed + 1; k < list.length; k++) {
    if (list[k].time) {
      if (new Date(list[k].time).getTime() > now + EARLY_MINUTES * 60000) break;
    } else if (k > passed + LOOK_AHEAD) break;
    // Circle: max(80 m, accuracy + 30 m), at most 200 m, and at most half the distance to a neighbouring stop
    const gaps = [metres(list[k].coord, list[k - 1].coord),
      k + 1 < list.length ? metres(list[k].coord, list[k + 1].coord) : Infinity];
    const radius = Math.max(30, Math.min(Math.max(80, accuracy + 30), 200, Math.min(...gaps) / 2));
    const atStop = metres(pos, list[k].coord) < radius;
    // Past stop k: closer to stop k+1 than stop k is, and already away from stop k
    const pastStop = k + 1 < list.length &&
      metres(pos, list[k + 1].coord) < metres(list[k].coord, list[k + 1].coord) && metres(pos, list[k].coord) > 40;
    if (atStop || pastStop) found = k;
  }
  return found;
}
const WORST_USABLE_ACCURACY = 300;   // metres; readings worse than this are ignored

async function keepScreenOn() {
  try { return await navigator.wakeLock.request('screen'); } catch (e) { return null; }
}
// ---------- Which service did they actually board? ----------
// Same line, different time (one train earlier or later). GPS shows when the vehicle really left the
// boarding stop; the stop times are then shifted to match, so the "not due yet" check follows the real
// service. Services are almost never more than 2 minutes early, but can be very late.
const BOARD_SPEED_MS = 4.2;          // about 15 km/h: faster than walking
const MAX_EARLY_MIN = 2;
// Departures of the same line from the same stop, from all trips in the list: [{ planned, expected, selected }]
function sameLineServices(leg, others) {
  const key = (l) => `${lineName(l)}|${baseName(l.origin.name)}|${(l.transportation && l.transportation.destination || {}).name || ''}`;
  const want = key(leg);
  const seen = new Set();
  const out = [];
  [{ legs: [leg] }, ...others].forEach((j) => j.legs.forEach((l) => {
    if (modeOf(l).walk || key(l) !== want) return;
    const planned = new Date(l.origin.departureTimePlanned || l.origin.departureTimeEstimated).getTime();
    if (seen.has(planned)) return;
    seen.add(planned);
    out.push({ planned, expected: depTime(l.origin).getTime(), selected: l === leg });
  }));
  return out;
}
// Which service fits a real departure time best? Rule out any that would be more than 2 minutes early,
// then take the closest expected (live, if known) time. Returns true if it isn't the selected one.
function boardedDifferentService(leftAt, services) {
  const fits = services.filter((sv) => leftAt >= sv.planned - MAX_EARLY_MIN * 60000);
  if (!fits.length) return true;   // earlier than every listed service allows
  const best = fits.reduce((a, b) => (Math.abs(leftAt - b.expected) < Math.abs(leftAt - a.expected) ? b : a));
  return !best.selected;
}

// nextOf(leg): the ride after this one in the same trip (for the 「下一程」 button), or null
const NO_GPS_MS = 45000;   // no position for this long -> warn, and count by the timetable instead
function showTracking(leg, goBack, others = [], nextOf = null) {
  clearTimers();
  state.screen = 'tracking';
  const m = modeOf(leg);
  const list = rideStops(leg);
  const target = list.length - 1;
  const nextUp = nextOf ? nextOf(leg) : null;
  const startAt = Date.now();
  let passed = 0, watchId = null, wake = null, lastFix = null, lastFixAt = 0, denied = false, lastHtml = '';
  // Boarding: when the vehicle leaves the first stop. shiftMs moves the stop times to the real service.
  let boarded = false, shiftMs = 0, otherService = false, firstFix = true;
  const services = sameLineServices(leg, others);
  // Expected (live, if known) departure from the boarding stop, the time the stop list was worked out from
  const firstStopTime = depTime(leg.origin).getTime() || (list[0].time ? new Date(list[0].time).getTime() : null);
  function startWatch() {
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    watchId = navigator.geolocation.watchPosition(onPosition, (e) => {
      if (e && e.code === 1) denied = true;   // location switched off for this app
      lastFix = null;
      draw();
    }, { enableHighAccuracy: true, maximumAge: 5000, timeout: 20000 });
  }
  function onPosition(p) {
    if (state.screen !== 'tracking') return;
    lastFix = p.coords.accuracy;
    denied = false;
    if (lastFix <= WORST_USABLE_ACCURACY) {
      lastFixAt = Date.now();
      const pos = [p.coords.latitude, p.coords.longitude];
      const away = list[0].coord ? metres(pos, list[0].coord) : 0;
      if (!boarded && firstFix && away > 200) {
        boarded = true;   // already riding when the countdown was opened: keep the card's times
      } else if (!boarded && (away > 200 || (away > 100 && (p.coords.speed || 0) > BOARD_SPEED_MS))) {
        boarded = true;
        const leftAt = p.timestamp || Date.now();
        // Only ever move the times earlier: a later service is never held back by the timetable check
        // anyway, and a wrong (late) boarding time must not stop the countdown crossing off stops.
        if (firstStopTime) shiftMs = Math.min(0, leftAt - firstStopTime);
        otherService = boardedDifferentService(leftAt, services);
      }
      firstFix = false;
      passed = stopsPassed(list, pos, passed, lastFix, Date.now() - shiftMs);
    }
    draw();
  }
  // Stops the timetable says have been reached by now. Never the last one: "arrived" is only said from GPS.
  const byTimetable = () => {
    let k = 0;
    while (k + 1 < target && list[k + 1].time && new Date(list[k + 1].time).getTime() + shiftMs <= Date.now()) k += 1;
    return k;
  };
  // iPhone cancels the screen-on request whenever the app goes to the background; ask again on return.
  const askScreenOn = () => keepScreenOn().then((w) => {
    wake = w;
    if (wake) wake.addEventListener('release', draw);
    draw();
  });
  const onVisible = () => {
    if (document.visibilityState !== 'visible') return;
    if (!wake || wake.released) askScreenOn();
    // Back from another app: restart GPS tracking, which delivers a fresh position straight away
    startWatch();
  };
  document.addEventListener('visibilitychange', onVisible);
  const stop = () => {
    document.removeEventListener('visibilitychange', onVisible);
    if (watchId !== null) navigator.geolocation.clearWatch(watchId);
    if (wake) wake.release().catch(() => {});
    document.body.classList.remove('alert-bell', 'alert-off');
  };
  const draw = () => {
    if (state.screen !== 'tracking') return;
    // No position for a while (tunnel, underground platform, location switched off): say so clearly and
    // count by the timetable, marked as an estimate, instead of standing still without a word.
    const quiet = Date.now() - (lastFixAt || startAt);
    const noGps = denied || quiet > NO_GPS_MS;
    const done = noGps ? Math.max(passed, byTimetable()) : passed;
    const left = target - done;
    const started = boarded || done > 0 || (noGps && firstStopTime && Date.now() >= firstStopTime + shiftMs);
    // 🔔 only once they are on the way: a one-stop ride must not flash on the platform
    const bell = left === 1 && started, here = left <= 0;
    document.body.classList.toggle('alert-bell', bell);
    document.body.classList.toggle('alert-off', here);
    const about = noGps && !here ? '大約' : '';
    const big = here ? '📍 到站,請下車!'
      : bell ? (m.key === 'bus' ? `🔔 ${about}下一站下車<br>請按鐘!` : `${about}下一站下車!`) : `${about}還有 ${left} 個站`;
    const next = list[Math.min(done + 1, target)];
    const warn = denied ? `<div class="nogps">⚠️ 未能使用定位<br>請在 iPhone「設定」開啟定位服務 (Safari 網站),並留意車上廣播及顯示屏</div>`
      : noGps ? `<div class="nogps">⚠️ 沒有定位訊號 (例如在隧道內)<br>請留意車上廣播及顯示屏</div>` : '';
    const status = denied ? '未能使用定位'
      : noGps ? `定位訊號已中斷 ${Math.max(1, Math.round(quiet / 60000))} 分鐘`
      : !lastFix ? '定位中…'
      : lastFix > WORST_USABLE_ACCURACY ? `定位不準 (約 ${Math.round(lastFix)} 米),等待中…`
      : `定位準確度約 ${Math.round(lastFix)} 米`;
    const html = `<button class="back" data-back>← 結束</button>
      <div class="track-head">乘搭 <span class="badge m-${m.key}">${esc(lineName(leg))}</span> ${m.zh}${
        boarded ? ' <span class="boarded">✓ 已上車</span>' : ''}</div>
      ${otherService ? `<div class="other-service">⚠️ 可能不是原定班次 — 請看月台或車上顯示屏,確認會停
        <b>${placeLabel(list[target].full || list[target].name)}</b></div>` : ''}
      ${warn}
      <div class="track-big">${big}</div>
      ${noGps && !here ? '<div class="est">按時間表估計,未必準確</div>' : ''}
      ${here && nextUp ? (canTrack(nextUp.leg)
        ? `<button class="btn primary big next" data-next>➡️ 下一程<span>${nextUp.text}</span><span>上車後按這裡繼續</span></button>`
        : `<div class="card next-info">➡️ 下一程:${nextUp.text}</div>`) : ''}
      ${here ? '' : `<div class="track-row">下一站:<b>${placeLabel(next.full || next.name)}</b></div>`}
      <div class="track-row">下車站:<b>${placeLabel(list[target].full || list[target].name)}</b></div>
      <div class="track-status">${status}・${wake && !wake.released
        ? '螢幕會保持開啟' : '請保持此畫面開啟,不要鎖機'}</div>
      <ol class="track-list">${list.map((st, k) => `<li class="${k <= done ? 'done' : ''} ${k === target ? 'getoff' : ''} ${k === target - 1 ? 'bell' : ''}">
        ${k === target ? '📍 ' : ''}${placeLabel(st.full || st.name)}</li>`).join('')}</ol>`;
    if (html === lastHtml) return;   // nothing changed: leave the page (and any finger on it) alone
    lastHtml = html;
    render(html, true);
    $app.querySelector('[data-back]').onclick = () => { stop(); goBack(); };
    const nx = $app.querySelector('[data-next]');
    if (nx) nx.onclick = () => { stop(); showTracking(nextUp.leg, goBack, others, nextOf); };
  };
  if (!navigator.geolocation) { alert('這部電話不支援定位'); return goBack(); }
  startWatch();
  askScreenOn();
  draw();
  timers.push(setInterval(draw, 5000));   // notices a lost signal, and moves the timetable estimate on
}

// ---------- Read aloud in Cantonese ----------
// Same Cantonese voice every time: iPhone may list several Cantonese voices (and loads the list in
// the background), so pick by a fixed rule — premium > enhanced > standard, then by name — and skip
// Apple's novelty/Eloquence voices. The list is loaded at start-up so it's ready when 🔊 is tapped.
let voiceList = [];
function loadVoices() {
  const v = speechSynthesis.getVoices();
  if (v.length) voiceList = v;
}
function cantoneseVoice() {
  if (!voiceList.length) loadVoices();
  const id = (v) => `${v.voiceURI || ''} ${v.name || ''}`;
  const rank = (v) => (/premium/i.test(id(v)) ? 0 : /enhanced/i.test(id(v)) ? 1 : 2);
  return voiceList
    .filter((v) => /^(zh[-_]HK|yue)/i.test(v.lang) && !/eloquence|speech\.synthesis|novelty/i.test(v.voiceURI || ''))
    .sort((a, b) => rank(a) - rank(b) || id(a).localeCompare(id(b)))[0] || null;
}
// speak(text, onDone): onDone runs once when reading ends or is stopped.
let speakDone = null;
function speak(text, onDone) {
  if (!('speechSynthesis' in window)) return alert('這部電話不支援朗讀');
  stopSpeaking();
  const u = new SpeechSynthesisUtterance(text);
  u.lang = 'zh-HK';
  const v = cantoneseVoice();
  if (v) u.voice = v;
  u.rate = 0.9;
  const done = () => { if (speakDone === done) { speakDone = null; if (onDone) onDone(); } };
  speakDone = done;
  u.onend = done;
  u.onerror = done;
  // iPhone often clips the start of the first thing it says: a short pause goes first, so only the pause is lost
  const warm = new SpeechSynthesisUtterance('，，');
  warm.lang = 'zh-HK';
  if (v) warm.voice = v;
  speechSynthesis.speak(warm);
  speechSynthesis.speak(u);
}
function isSpeaking() { return speakDone !== null; }
function stopSpeaking() {
  if ('speechSynthesis' in window) speechSynthesis.cancel();
  if (speakDone) speakDone();
}
if ('speechSynthesis' in window) {
  loadVoices();
  speechSynthesis.onvoiceschanged = loadVoices;
}

// ---------- Reminder: a calendar event with an alarm ----------
function remind(j, steps) {
  const leave = depTime(j.legs[0].origin);
  const before = settings.remindBefore || 10;
  if (minutesUntil(leave) <= 1) return alert('現在就要出門了!');
  const firstRide = j.legs.find((l) => !modeOf(l).walk);
  const title = '出門!' + (firstRide ? `乘搭 ${lineName(firstRide)} ${modeOf(firstRide).zh}` : '');
  const desc = steps.map((s) => s.say).join('\n');
  const q = new URLSearchParams({ title, start: leave.toISOString(), before: String(before), desc });
  location.href = `${WORKER_URL}/ics?${q}`;
}

// ---------- Settings ----------
// deleting: the rows show 「刪除」 instead of the drag handles (a separate mode, so nothing is removed by a slip)
function showSettings(deleting = false, keepScroll = false) {
  clearTimers();
  state.screen = 'settings';
  const shownTheme = currentTheme();
  const rows = settings.places.map((p, i) => `<div class="row" data-i="${i}">
      <div class="grow">${esc(p.zh || p.en)} <span class="en">${esc(p.en || '')}</span></div>
      ${deleting ? `<button class="del" data-del="${i}">刪除</button>`
        : '<button class="grip" data-grip aria-label="拖動排序">☰</button>'}</div>`).join('');
  render(`<button class="back" data-back>← 返回</button>
    <h1>設定</h1>
    <h2>住址</h2>
    <div class="row"><div class="grow">${esc(settings.home.query)}</div><button data-home>更改</button></div>
    <h2>常去地點</h2>
    ${deleting ? `<div class="delbar">刪除模式:按「刪除」移除地點</div>
      <div class="bar"><button class="btn primary" data-done>✓ 完成</button></div>`
      : `<div class="bar"><button class="btn" data-add>➕ 新增地點</button><button class="btn danger" data-delmode>🗑️ 刪除地點…</button></div>
      <div class="small">按住 ☰ 上下拖動,可以更改次序</div>`}
    <div class="places">${rows || '<div class="small">未有地點</div>'}</div>
    ${FEATURE_REMINDER ? `<h2>出門提醒</h2>
    <div class="toggle three">${[5, 10, 15].map((n) =>
      `<button data-before="${n}" class="${settings.remindBefore === n ? 'on' : ''}">提前 ${n} 分鐘</button>`).join('')}</div>` : ''}
    <h2>主題</h2>
    <div class="toggle">${['1', '2'].map((t) =>
      `<button data-theme="${t}" class="${shownTheme === t ? 'on' : ''}">主題 ${t}</button>`).join('')}</div>
    <h2>朗讀</h2>
    <div class="bar"><button class="btn" data-testvoice>🔊 試聽廣東話</button></div>
    <div class="small">如果不是廣東話,請參閱設定說明。</div>
    <div class="bar"><button class="btn danger" data-reset>還原預設</button></div>
    <div class="version"><a href="${esc(CHANGELOG_URL)}" target="_blank" rel="noopener">更新紀錄</a><br>
      地址資料 © <a href="https://www.openstreetmap.org/copyright" target="_blank" rel="noopener">OpenStreetMap</a></div>`, keepScroll);
  const on = (sel, fn) => { const el = $app.querySelector(sel); if (el) el.onclick = fn; };
  $app.querySelectorAll('[data-theme]').forEach((b) => b.onclick = () => { applyTheme(b.dataset.theme); showSettings(deleting, true); });
  on('[data-back]', showHome);
  on('[data-home]', () => showAddPlace(true));
  on('[data-add]', () => showAddPlace(false));
  on('[data-delmode]', () => showSettings(true, true));
  on('[data-done]', () => showSettings(false, true));
  on('[data-testvoice]', () => speak('你好,下一班火車三分鐘後在二號月台開出。'));
  $app.querySelectorAll('[data-before]').forEach((b) => b.onclick = () => {
    settings.remindBefore = +b.dataset.before; saveSettings(); showSettings(deleting, true);
  });
  $app.querySelectorAll('[data-del]').forEach((b) => b.onclick = () => {
    const p = settings.places[+b.dataset.del];
    if (confirm(`刪除「${p.zh || p.en}」?`)) { settings.places.splice(+b.dataset.del, 1); saveSettings(); showSettings(true, true); }
  });
  on('[data-reset]', () => {
    if (confirm('還原所有設定?住址和常去地點都會還原成預設。')) { localStorage.removeItem(STORE_KEY); settings = loadSettings(); showSettings(); }
  });
  $app.querySelectorAll('[data-grip]').forEach((g) => { g.onpointerdown = (e) => dragPlace(e, g); });
}
// Drag a place by its ☰ handle to a new position. The other rows slide out of the way; near the top or
// bottom edge of the screen the list scrolls by itself. The handle has touch-action: none, so the page
// doesn't scroll under the finger.
function dragPlace(e, grip) {
  e.preventDefault();
  const row = grip.closest('.row');
  const rows = [...$app.querySelectorAll('.places .row')];
  const from = rows.indexOf(row);
  // Page positions of every row before anything moves
  const tops = rows.map((r) => r.getBoundingClientRect().top + window.scrollY);
  const heights = rows.map((r) => r.offsetHeight);
  const startY = e.pageY;
  let to = from, lastClientY = e.clientY, scroller = null;
  grip.setPointerCapture(e.pointerId);
  row.classList.add('dragging');
  const place = (pageY) => {
    const dy = pageY - startY;
    row.style.transform = `translateY(${dy}px)`;
    const mid = tops[from] + heights[from] / 2 + dy;
    // New position: before every row whose middle the dragged row's middle has passed
    to = from;
    rows.forEach((r, k) => {
      const m = tops[k] + heights[k] / 2;
      if (k > from && mid > m) to = k;
      if (k < from && mid < m && to >= from) to = Math.min(to, k);
    });
    rows.forEach((r, k) => {
      if (k === from) return;
      const shift = k > from && k <= to ? -heights[from] : k < from && k >= to ? heights[from] : 0;
      r.style.transform = shift ? `translateY(${shift}px)` : '';
    });
  };
  const move = (ev) => { lastClientY = ev.clientY; place(ev.pageY); };
  // Auto-scroll near the edges while the finger is still
  scroller = setInterval(() => {
    const step = lastClientY < 90 ? -14 : lastClientY > window.innerHeight - 90 ? 14 : 0;
    if (!step) return;
    const before = window.scrollY;
    window.scrollBy(0, step);
    if (window.scrollY !== before) place(lastClientY + window.scrollY);
  }, 16);
  const end = (ev) => {
    clearInterval(scroller);
    grip.onpointermove = grip.onpointerup = grip.onpointercancel = null;
    if (ev.type === 'pointerup' && to !== from) {
      const [p] = settings.places.splice(from, 1);
      settings.places.splice(to, 0, p);
      saveSettings();
    }
    if (state.screen === 'settings') showSettings(false, true);
  };
  grip.onpointermove = move;
  grip.onpointerup = grip.onpointercancel = end;
}

// 🔍 其他地點: plan a one-off trip to any place without changing the saved buttons.
// Chinese input is matched first against the app's own lists (stations in ZH_NAMES, places in ZH_PLACES);
// if nothing there fits fully, the server's /place asks the AI, which only chooses among real
// Transport for NSW places. English input goes straight to Transport for NSW, as before.
// The AI place search may take a while: the app waits up to 60 s (v1.9.6; the owner prefers waiting to a
// failed search), with an estimate on screen from how long the last few searches on this phone took
// (10 s until there are some). The server itself gives up after about 30 s.
const PLACE_TIMEOUT_MS = 60000;
const PLACE_MS_KEY = 'parents-transit-place-ms';
function placeEstimateSec() {
  let past = [];
  try { past = JSON.parse(localStorage.getItem(PLACE_MS_KEY)) || []; } catch (e) { /* none yet */ }
  if (!Array.isArray(past) || !past.length) return 10;
  const sorted = past.filter((x) => x > 0).sort((a, b) => a - b);
  const mid = sorted[Math.floor(sorted.length / 2)] || 10000;
  return Math.min(30, Math.max(5, Math.ceil(mid / 5000) * 5));   // rounded up to 5, 10, 15 … seconds
}
function rememberPlaceMs(ms) {
  let past = [];
  try { past = JSON.parse(localStorage.getItem(PLACE_MS_KEY)) || []; } catch (e) { /* start again */ }
  storeSet(PLACE_MS_KEY, JSON.stringify([...(Array.isArray(past) ? past : []), Math.round(ms)].slice(-5)));
}
function waitingText(est, sec) {
  return `<div class="msg">🤖 正在尋找,大約要 ${est} 秒…<br><span class="small">${sec > est
    ? '比平常慢,請再等一下 (最多 1 分鐘)' : `已等 ${sec} 秒`}</span></div>`;
}
const NOT_FOUND = (text) => `<div class="msg">找不到「${esc(text)}」。<br>可以試另一個名稱,或請子女幫忙輸入英文。</div>`;
// Returns { exact, partial }: exact = the typed words are part of the name (伊頻 → 伊頻站);
// partial = the name is part of what was typed (車士活醫院 → 車士活站), so the AI is asked as well.
function localChineseMatches(text) {
  const t = sameSydney(text);
  const exact = [], partial = [];
  const add = (place, names) => {
    const ns = names.map(sameSydney).filter(Boolean);
    if (ns.some((n) => n.includes(t))) exact.push(place);
    else if (ns.some((n) => t.includes(n))) partial.push(place);
  };
  for (const [en, zh] of Object.entries(ZH_NAMES)) {
    const train = !NOT_TRAIN_STATIONS.includes(en);
    add({ zh: withStation(zh, train), en, query: train ? `${en} Station` : en,
      icon: train ? '🚉' : '🚈', note: train ? '火車站' : '輕鐵站' }, [zh, zh.split(' ')[0]]);
  }
  for (const pl of ZH_PLACES) {
    add({ zh: pl.zh, en: pl.en, query: pl.query, icon: pl.icon, note: pl.note }, [pl.zh, ...pl.names]);
  }
  return { exact, partial };
}
const PLACE_KIND = {
  airport: ['✈️', '機場'], shopping: ['🛍️', '商場'], hospital: ['🏥', '醫院'], university: ['🎓', '大學'],
  school: ['🏫', '學校'], club: ['🍽️', '會所'], park: ['🌳', '公園'], beach: ['🏖️', '海灘'], museum: ['🏛️', '博物館'],
  church: ['⛪', '教堂'], temple: ['🛕', '廟宇'], market: ['🧺', '市場'], government: ['🏛️', '政府機構'],
  suburb: ['🏘️', '地區'], zoo: ['🦁', '動物園'], restaurant: ['🍽️', '餐廳'],
};
// A place from the Worker's /place (a Transport for NSW location with zh and kind) -> a search result
function aiPlace(loc) {
  const en = loc.disassembledName || baseName(loc.name);
  const modes = loc.modes || [];
  let icon = '📍', word = '地點';
  if (loc.type === 'stop') {
    [icon, word] = modes.includes(1) ? ['🚉', '火車站'] : modes.includes(2) ? ['🚇', '地鐵站']
      : modes.includes(4) ? ['🚈', '輕鐵站'] : modes.includes(9) ? ['⛴️', '碼頭'] : ['🚌', '巴士站'];
  } else if (loc.type === 'street') [icon, word] = ['🛣️', '街道'];
  else if (loc.type === 'suburb' || loc.type === 'locality') [icon, word] = ['🏘️', '地區'];
  else if (PLACE_KIND[loc.kind]) [icon, word] = PLACE_KIND[loc.kind];
  const known = zhOf(loc.name);   // our own name for a station we know beats the AI's
  const zh = known ? withStation(known, /Station/i.test(loc.name)) : (loc.zh || '');
  const suburb = loc.parent && loc.parent.name ? String(loc.parent.name) : '';
  const where = suburb ? (ZH_NAMES[suburb] ? `${ZH_NAMES[suburb]} ${suburb}` : suburb) : '';
  return { zh, en, query: loc.name, ref: refFromLocation(loc), icon, note: where ? `${word} · ${where}` : word,
    full: loc.name, ai: true };
}
function resultHtml(pl, i) {
  const name = pl.zh || pl.en;
  const en = pl.zh ? (pl.full || pl.en) : (pl.full && pl.full !== pl.en ? pl.full : '');
  return `<button class="result" data-pick="${i}"><span class="rname">${pl.icon ? `${pl.icon} ` : ''}${esc(name)}</span>
    ${pl.note ? `<div class="rnote">${esc(pl.note)}</div>` : ''}${en ? `<div class="small">${esc(en)}</div>` : ''}</button>`;
}
function showSearchPlace(kind) {
  clearTimers();
  state.screen = 'search';
  render(`<button class="back" data-back>← 返回</button>
    <h1>${kind === 'from' ? '從其他地點出發' : '去其他地點'}</h1>
    <div class="small">輸入車站或地點名稱,中文或英文都可以。</div>
    <div class="bar"><input type="text" id="q" placeholder="例如 機場 / 歌劇院 / Eastwood" autocomplete="off"></div>
    <div class="bar"><button class="btn primary" data-search>🔍 搜尋</button></div>
    <div id="results"></div>`);
  $app.querySelector('[data-back]').onclick = () => showPicker(kind);
  const input = $app.querySelector('#q');
  let seq = 0;   // a newer search replaces an older one still waiting for an answer
  const go = async () => {
    const box = $app.querySelector('#results');
    const text = input.value.trim();
    if (!text) return;
    const mine = ++seq;
    let places = [];
    if (/[㐀-鿿]/.test(text)) {
      const { exact, partial } = localChineseMatches(text);
      places = exact.length ? exact : partial;
      if (!exact.length) {
        const est = placeEstimateSec();
        const t0 = Date.now();
        box.innerHTML = waitingText(est, 0);
        const clock = setInterval(() => {
          if (mine !== seq || !box.isConnected) return clearInterval(clock);
          box.innerHTML = waitingText(est, Math.floor((Date.now() - t0) / 1000));
        }, 1000);
        let found = [];
        try {
          const data = await fetchWithTimeout(`${WORKER_URL}/place?${new URLSearchParams({ text })}`, readJson, PLACE_TIMEOUT_MS);
          found = (data.places || []).map(aiPlace);
          rememberPlaceMs(Date.now() - t0);
        } catch (e) { /* no connection, too slow or no AI: show what the app knows, or the not-found message */ }
        clearInterval(clock);
        if (mine !== seq || !box.isConnected) return;
        const have = new Set(places.map((pl) => baseName(pl.query)));
        places = [...places, ...found.filter((pl) => !have.has(baseName(pl.query)))];
      }
      if (!places.length) { box.innerHTML = NOT_FOUND(text); return; }
    } else {
      box.innerHTML = '<div class="msg">搜尋中…</div>';
      try {
        places = (await searchPlaces(text)).map((l) => {
          const zh = zhOf(l.name) ? withStation(zhOf(l.name), /Station/i.test(l.name)) : '';
          return { zh, en: l.disassembledName || baseName(l.name), query: l.name, ref: refFromLocation(l), full: l.name };
        });
      } catch (e) {
        if (mine === seq) box.innerHTML = `<div class="err">無法連接伺服器 (${esc(e.message)})</div>`;
        return;
      }
      if (mine !== seq || !box.isConnected) return;
      if (!places.length) { box.innerHTML = NOT_FOUND(text); return; }
    }
    box.innerHTML = (places.some((pl) => pl.ai) ? '<div class="small aihint">🤖 自動翻譯的結果,請看清楚是否正確</div>' : '')
      + places.map(resultHtml).join('');
    box.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => {
      const { zh, en, query, ref } = places[+b.dataset.pick];
      setChoice(kind, { zh, en, query, ...(ref ? { ref } : {}), searched: true });
    });
  };
  $app.querySelector('[data-search]').onclick = go;
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  input.focus();
}

function showAddPlace(isHome) {
  state.screen = 'add';
  render(`<button class="back" data-back>← 返回</button>
    <h1>${isHome ? '設定住址' : '新增地點'}</h1>
    <div class="small">請用英文輸入地址、車站或地點名稱 (Type an address, station or place in English)</div>
    <div class="bar"><input type="text" id="q" placeholder="e.g. 1 Walker St Rhodes" autocomplete="off"></div>
    <div class="bar"><button class="btn primary" data-search>🔍 搜尋</button></div>
    <div id="results"></div>`);
  $app.querySelector('[data-back]').onclick = () => showSettings();   // not the click event as its first argument
  const input = $app.querySelector('#q');
  const go = async () => {
    const box = $app.querySelector('#results');
    const text = input.value.trim();
    if (!text) return;
    box.innerHTML = '<div class="msg">搜尋中…</div>';
    try {
      const found = await searchPlaces(text);
      if (!found.length) { box.innerHTML = '<div class="msg">找不到</div>'; return; }
      box.innerHTML = found.map((l, i) => `<button class="result" data-pick="${i}">
        ${placeLabel(l.name)}<div class="small">${esc(l.name)}</div></button>`).join('');
      box.querySelectorAll('[data-pick]').forEach((b) => b.onclick = () => {
        const loc = found[+b.dataset.pick];
        const en = loc.disassembledName || baseName(loc.name);
        const ref = refFromLocation(loc);
        if (isHome) {
          settings.home = { zh: '家', en: 'Home', query: loc.name, ref };
        } else {
          const guess = zhOf(loc.name) ? withStation(zhOf(loc.name), /Station/i.test(loc.name)) : '';
          const zh = prompt('輸入中文名稱 (可留空)', guess);
          if (zh === null) return;
          settings.places.push({ zh: zh.trim(), en, query: loc.name, ref });
        }
        saveSettings();
        showSettings();
      });
    } catch (e) {
      box.innerHTML = `<div class="err">無法連接伺服器 (${esc(e.message)})</div>`;
    }
  };
  $app.querySelector('[data-search]').onclick = go;
  input.onkeydown = (e) => { if (e.key === 'Enter') go(); };
  input.focus();
}

// No double-tap zoom: a second tap on plain text within DOUBLE_TAP_MS of the first is ignored, so iPhone
// can't treat the pair as a zoom gesture. Buttons, links, folds and form fields are left alone, so quick
// repeated taps on them (e.g. ◀ ▶) still work. Pinch zoom with two fingers is unaffected.
const DOUBLE_TAP_MS = 350;
let lastTextTap = 0;
document.addEventListener('touchend', (e) => {
  if (e.touches.length || e.changedTouches.length !== 1) return;   // pinch or other multi-finger gestures
  const t = e.target instanceof Element ? e.target : null;
  if (t && t.closest('button, a, summary, input, select, textarea, label, [data-grip]')) { lastTextTap = 0; return; }
  const now = Date.now();
  if (now - lastTextTap < DOUBLE_TAP_MS) { e.preventDefault(); lastTextTap = 0; return; }
  lastTextTap = now;
}, { passive: false });

// Safety net: if something unexpected goes wrong, offer a clear way back instead of a frozen screen.
function showOops() {
  if (document.getElementById('oops')) return;
  const bar = document.createElement('button');
  bar.id = 'oops';
  bar.className = 'oops';
  bar.textContent = '出了點問題 — 按此重新開始';
  bar.onclick = () => location.reload();
  document.body.appendChild(bar);
}
window.addEventListener('error', showOops);
window.addEventListener('unhandledrejection', showOops);


showHome();
