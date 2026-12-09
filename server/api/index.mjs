// Vercel function: the app's go-between for the Transport for NSW Trip Planner API, and its AI helper.
// (Replaces the Cloudflare Worker in ../../worker/worker.js; same paths, same answers.)
// - Keeps the API key secret (TFNSW_API_KEY, never in the web page).
// - Adds the CORS headers the TfNSW API does not send, for the web page's origin only.
// - /ics makes a calendar event with an alarm, used for "remind me when to leave" (hidden in the app).
// - /translate translates service notices into Traditional Chinese with Google's Gemini API (free tier).
//   If a model fails (retired, busy, over its free daily limit), the next model in the list is tried.
// - /place finds a place typed in Chinese: one Gemini call says what the person most likely means
//   (up to 3 places, each with an English and a Chinese name), then each is looked up in Transport for NSW
//   and the best real match is kept by fixed rules. Add &debug=1 to see models, timings and raw answers.
// - /status shows which models are set up and which one answers (open it in a browser).
//
// Settings (Vercel → Project → Settings → Environment Variables), read from process.env:
//   TFNSW_API_KEY   your Transport for NSW Open Data API key
//   ALLOWED_ORIGIN  e.g. https://curioushelvetica.github.io
//   GEMINI_API_KEY  a free key from Google AI Studio (aistudio.google.com → Get API key)
//   TRANSLATE_MODEL (optional) Gemini models to try first for notices, in order, separated by commas
//   PLACE_MODEL     (optional) the same, for the Chinese place search
// Every request reaches this one function (see ../vercel.json).

const UPSTREAM = 'https://api.transport.nsw.gov.au/v1/tp/';
const ALLOWED_ENDPOINTS = ['trip', 'stop_finder', 'departure_mon'];
// Tried in this order (after any in TRANSLATE_MODEL). Google retires models from time to time, and each
// model has its own free daily limit, so a later one can step in for one that is used up.
const GEMINI_URL = 'https://generativelanguage.googleapis.com/v1beta/models/';
// gemini-3.8-flash goes last: in the live checks (9 Dec 2026) it never answered within 9 s.
const DEFAULT_TRANSLATE_MODELS = ['gemini-3.6-flash', 'gemini-3.5-flash-lite', 'gemini-3.8-flash'];
// A model slower than this is skipped; no new model is started after TRANSLATE_BUDGET_MS, so the answer
// (or the error, and the app shows the English) arrives before the app gives up at 20 s.
const TRANSLATE_MODEL_TIMEOUT_MS = 9000;
const TRANSLATE_BUDGET_MS = 17000;
const STATUS_TEXT = 'Lifts at Central Station are closed today.';
const TRANSLATE_PROMPT =
  'You translate Sydney public transport service notices from English into Traditional Chinese ' +
  '(繁體中文), written in clear, simple standard written Chinese for elderly readers. ' +
  'Keep station names, street names, line and route numbers (e.g. T1, T9, 525) in English exactly as written, ' +
  'so they match the signs. Keep all times and dates. Output only the translation, nothing else.';
// Place search wants a quick answer: the light model first, the others after
const DEFAULT_PLACE_MODELS = ['gemini-3.5-flash-lite', 'gemini-3.6-flash', 'gemini-3.8-flash'];
// Overlapping tries: if a model hasn't answered after PLACE_HEDGE_MS, the next one is asked as well (without
// stopping the first); one that fails asks the next at once. The first usable answer wins and the others are
// cancelled. Each model gets up to PLACE_MODEL_TIMEOUT_MS, so the worst case is about 2 × 5 + 20 = 30 s
// (the app waits up to 60 s). A normal search (first model answers in about a second) makes one request.
const PLACE_HEDGE_MS = 5000;
const PLACE_MODEL_TIMEOUT_MS = 20000;
const PLACE_PROMPT =
  'An elderly Cantonese speaker in Sydney, Australia typed the name of a place they want to travel to, in Chinese. ' +
  '雪梨 and 悉尼 both mean Sydney. Chinese names of Sydney suburbs are often Cantonese sound-alikes ' +
  '(e.g. 好市圍 = Hurstville, 車士活 = Chatswood, 寶活 = Burwood). ' +
  'Say which real places in Sydney they most likely mean: at most 3, most likely first, only more than one if it is ' +
  'genuinely unclear. For each give "en": the official English name exactly as Transport for NSW would list it ' +
  '(e.g. "University of Sydney", "Royal Prince Alfred Hospital", "Taronga Zoo"), no suburb or address; ' +
  '"zh": the usual short Traditional Chinese (繁體中文) name of THAT place as Sydney Chinese speakers say it — ' +
  'never just the typed words copied back, unless they really are that place\'s usual name. If Sydney Chinese speakers ' +
  'have no established Chinese name for it, do not make one up: keep its main English name and translate only the ' +
  'common word (e.g. "Concord 醫院"). And "kind", one of: ' +
  'airport, shopping, hospital, university, school, club, park, beach, museum, church, temple, market, government, ' +
  'suburb, station, zoo, restaurant, other. If you do not recognise the place, do not guess: answer ' +
  '{"places":[]}. Answer with JSON only, like {"places":[{"en":"...","zh":"...","kind":"..."}]}.';
const PLACE_KINDS = ['airport', 'shopping', 'hospital', 'university', 'school', 'club', 'park', 'beach', 'museum',
  'church', 'temple', 'market', 'government', 'suburb', 'station', 'zoo', 'restaurant', 'other'];
let workingPlaceModel = null;
const placeMemo = new Map();          // typed text -> answer (only answers that found something)
const translationMemo = new Map();   // text -> { zh, model }
let workingModel = null;              // the model that last answered (tried first next time)

function translateModels(env) {
  const own = String(env.TRANSLATE_MODEL || '').split(',').map((x) => x.trim()).filter(Boolean);
  const all = [...new Set([...own, ...DEFAULT_TRANSLATE_MODELS])];
  return workingModel && all.includes(workingModel) ? [workingModel, ...all.filter((m) => m !== workingModel)] : all;
}

// The Vercel entry point; settings come from process.env. handle() is also used by the tests.
export default {
  fetch(request) { return handle(request, process.env); },
};

export async function handle(request, env) {
  const url = new URL(request.url);
  // Every path is routed to this function; drop an /api/index prefix if the platform adds one
  const path = url.pathname.replace(/^\/api(\/index)?(?=\/|$)/, '') || '/';
  const origin = request.headers.get('Origin') || '';
  const allowed = (env.ALLOWED_ORIGIN || '').split(',').map((s) => s.trim()).filter(Boolean);
  const cors = {
    'Access-Control-Allow-Origin': allowed.includes(origin) ? origin : allowed[0] || '',
    'Access-Control-Allow-Methods': 'GET, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type',
    'Vary': 'Origin',
  };

  if (request.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
  if (request.method !== 'GET') return new Response('Method not allowed', { status: 405, headers: cors });

  if (path === '/ics') return makeIcs(url);
  // Open <worker address>/status in a browser: the models set up, and a short test translation
  if (path === '/status') return status(env);
  if (path === '/translate') {
    if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403, headers: cors });
    return translate(url.searchParams.get('text') || '', env, cors);
  }
  if (path === '/place') {
    if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403, headers: cors });
    return place(url.searchParams.get('text') || '', env, cors, url.searchParams.get('debug') === '1');
  }

  const match = path.match(/^\/tp\/([a-z_]+)$/);
  if (!match || !ALLOWED_ENDPOINTS.includes(match[1])) {
    return new Response('Not found', { status: 404, headers: cors });
  }
  // Only answer the web page (browsers always send Origin on cross-site fetches).
  if (!allowed.includes(origin)) return new Response('Forbidden', { status: 403, headers: cors });
  if (!env.TFNSW_API_KEY) return new Response('TFNSW_API_KEY is not set', { status: 500, headers: cors });

  let upstream;
  try {
    upstream = await fetch(UPSTREAM + match[1] + url.search, {
      headers: { Authorization: 'apikey ' + env.TFNSW_API_KEY, Accept: 'application/json' },
    });
  } catch (e) {
    // Transport for NSW unreachable: a clear error the web page can read (with the CORS headers)
    return new Response('Transport for NSW did not answer', { status: 502, headers: cors });
  }
  return new Response(upstream.body, {
    status: upstream.status,
    headers: {
      ...cors,
      'Content-Type': upstream.headers.get('Content-Type') || 'application/json',
      'Cache-Control': 'no-store',
    },
  });
}

// One model, one answer from the Gemini API. Throws if the model fails, answers nothing, or takes longer
// than ms: then the request is cancelled, so a model given up on stops using the free allowance.
// json: ask for a JSON answer (place search). Thinking tokens count towards maxTokens, so it is generous.
// cancel: an AbortSignal for stopping it early (place search: another model answered first).
async function runModel(env, model, text, { prompt = TRANSLATE_PROMPT, maxTokens = 4096, json = false, ms, cancel } = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  const stop = () => ctrl.abort();
  if (cancel) cancel.addEventListener('abort', stop);
  try {
    return await askModel(env, model, text, prompt, maxTokens, json, ctrl.signal);
  } catch (e) {
    if (cancel && cancel.aborted) throw new Error('cancelled (another model answered first)');
    if (ctrl.signal.aborted) throw new Error(`no answer in ${ms / 1000} s`);
    throw e;
  } finally {
    clearTimeout(timer);
    if (cancel) cancel.removeEventListener('abort', stop);
  }
}
async function askModel(env, model, text, prompt, maxTokens, json, signal) {
  const res = await fetch(`${GEMINI_URL}${encodeURIComponent(model)}:generateContent`, {
    signal,
    method: 'POST',
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': env.GEMINI_API_KEY },
    body: JSON.stringify({
      systemInstruction: { parts: [{ text: prompt }] },
      contents: [{ role: 'user', parts: [{ text }] }],
      generationConfig: { temperature: 0.2, maxOutputTokens: maxTokens, ...(json ? { responseMimeType: 'application/json' } : {}) },
    }),
  });
  if (!res.ok) {
    let why = '';
    try { why = ((await res.json()).error || {}).message || ''; } catch (e) { /* no details */ }
    throw new Error(`HTTP ${res.status}${why ? `: ${why.slice(0, 160)}` : ''}`);
  }
  const data = await res.json();
  const cand = (data.candidates || [])[0];
  // The answer's text parts, without any "thought" parts
  const out = ((cand && cand.content && cand.content.parts) || []).filter((p) => !p.thought && typeof p.text === 'string')
    .map((p) => p.text).join('').trim();
  if (!out) {
    const why = (cand && cand.finishReason) || (data.promptFeedback && data.promptFeedback.blockReason) || 'no candidates';
    throw new Error(`empty answer (${why})`);
  }
  return out;
}

// Tries each model in turn until one answers: { zh, model } or { error }
async function translateText(text, env) {
  if (translationMemo.has(text)) return translationMemo.get(text);
  const errors = [];
  const started = Date.now();
  for (const model of translateModels(env)) {
    const left = TRANSLATE_BUDGET_MS - (Date.now() - started);
    if (left <= 1000) { errors.push(`${model}: not tried (out of time)`); continue; }
    try {
      const ms = Math.min(TRANSLATE_MODEL_TIMEOUT_MS, left);
      const zh = await runModel(env, model, text, { ms });
      workingModel = model;
      if (translationMemo.size > 500) translationMemo.clear();
      translationMemo.set(text, { zh, model });
      return { zh, model };
    } catch (e) {
      errors.push(`${model}: ${String((e && e.message) || e).slice(0, 200)}`);
    }
  }
  return { error: errors.join(' | ') || 'no model' };
}

// GET /translate?text=...  ->  { "zh": "...", "model": "..." }
async function translate(text, env, cors) {
  const headers = { ...cors, 'Content-Type': 'application/json; charset=utf-8' };
  text = text.trim().slice(0, 1500);
  if (!text) return new Response(JSON.stringify({ zh: '' }), { headers });
  if (!env.GEMINI_API_KEY) return new Response(JSON.stringify({ error: 'GEMINI_API_KEY is not set' }), { status: 501, headers });
  const out = await translateText(text, env);
  return new Response(JSON.stringify(out), { status: out.error ? 502 : 200, headers });
}

function placeModels(env) {
  const own = String(env.PLACE_MODEL || '').split(',').map((x) => x.trim()).filter(Boolean);
  const all = [...new Set([...own, ...DEFAULT_PLACE_MODELS])];
  return workingPlaceModel && all.includes(workingPlaceModel)
    ? [workingPlaceModel, ...all.filter((m) => m !== workingPlaceModel)] : all;
}

// Which places the person means: [{ en, zh, kind }] from the first model that gives a usable answer, or null
// if none does. Models overlap (see PLACE_HEDGE_MS); log gets one entry per model, in the order they started.
function askPlaces(env, text, log) {
  const models = placeModels(env);
  const cancel = new AbortController();
  return new Promise((resolve) => {
    let next = 0, running = 0, done = false, hedge = null;
    const finish = (places) => {
      if (done) return;
      done = true;
      clearTimeout(hedge);
      cancel.abort();                  // stop the others
      resolve(places);
    };
    const startNext = () => {
      clearTimeout(hedge);
      if (done) return;
      if (next >= models.length) { if (!running) finish(null); return; }
      const model = models[next++];
      const entry = { model };
      log.push(entry);
      const t0 = Date.now();
      running++;
      runModel(env, model, text, { prompt: PLACE_PROMPT, maxTokens: 2048, json: true, ms: PLACE_MODEL_TIMEOUT_MS, cancel: cancel.signal })
        .then((raw) => {
          entry.ms = Date.now() - t0;
          entry.raw = raw.slice(0, 600);
          const m = raw.match(/\{[\s\S]*\}/);
          const list = m ? JSON.parse(m[0]).places : null;
          if (!Array.isArray(list)) throw new Error('no usable JSON');
          const places = list.filter((p) => p && typeof p.en === 'string' && p.en.trim()).slice(0, 3).map((p) => ({
            en: p.en.trim().slice(0, 80), zh: typeof p.zh === 'string' ? p.zh.trim().slice(0, 40) : '',
            kind: PLACE_KINDS.includes(p.kind) ? p.kind : 'other' }));
          if (!done) workingPlaceModel = model;
          finish(places);
        })
        .catch((e) => {
          if (entry.ms === undefined) entry.ms = Date.now() - t0;
          entry.error = String((e && e.message) || e).slice(0, 200);
          running--;
          startNext();                 // a failure asks the next model at once (or ends the search)
        });
      hedge = setTimeout(startNext, PLACE_HEDGE_MS);
    };
    startNext();
  });
}

// "The University of Sydney, Camperdown" -> "university of sydney"; "Paddy's Markets Light Rail" -> "paddys markets"
function core(s) {
  return String(s || '').split(',')[0].toLowerCase().replace(/\([^)]*\)/g, ' ').replace(/['’]/g, '')
    .replace(/\s+(metro station|station|light rail|wharf)\s*$/, '').replace(/^the\s+/, '')
    .replace(/[^a-z0-9]+/g, ' ').trim();
}
// Plural "s" doesn't matter when comparing names: "Royal Botanic Garden" = "The Royal Botanic Gardens"
// (words of 4+ letters; "ss" kept, so "Express" stays as it is). Applied to both names alike.
const singular = (s) => s.split(' ').map((w) => (w.length > 3 && /[^s]s$/.test(w) ? w.slice(0, -1) : w)).join(' ');
const NOT_WANTED = /\b(hotel|motel|apartments?|backpackers|hostel|car ?park|parking|post office|police|bike (lockers?|hire)|atm|toilets?|cafe|restaurant)\b/i;
// The best real match for one English name among Transport for NSW's results, or null.
// The name must match (exactly, or one containing the other, or, for names of two or more words, every word
// found in the place's name: "Concord Hospital" = "Concord Repatriation General Hospital"); an exact match
// comes first. Then the place itself beats the suburb (so that hospital beats the suburb "Concord"),
// a station or wharf, and a bus stop. Hotels, car parks, cafés and the like come last (unless that is what
// was asked for), so "Darling Harbour" is never the Holiday Inn, but a restaurant that is the only match is kept.
function bestMatch(en, locations) {
  const q = singular(core(en));
  if (!q) return null;
  const words = q.split(' ');
  let best = null, bestScore = Infinity;
  locations.forEach((loc, i) => {
    if (!loc || !loc.id) return;
    const unwanted = NOT_WANTED.test(loc.name) && !NOT_WANTED.test(en);
    const c = singular(core(loc.name));
    const match = c === q ? 0 : (c.length >= 4 && (c.includes(q) || q.includes(c))) ? 1
      : (words.length >= 2 && words.every((w) => c.split(' ').includes(w))) ? 1 : null;
    if (match === null) return;
    const modes = loc.modes || [];
    const type = loc.type === 'poi' ? 0 : (loc.type === 'suburb' || loc.type === 'locality') ? 1
      : loc.type === 'stop' && (modes.includes(1) || modes.includes(2) || modes.includes(4) || modes.includes(9)) ? 2
      : loc.type === 'stop' ? 4 : loc.type === 'street' ? 5 : 3;
    const score = (unwanted ? 1000 : 0) + match * 100 + type * 10 + Math.min(i, 9);
    if (score < bestScore) { best = loc; bestScore = score; }
  });
  return best;
}

// GET /place?text=悉尼大學 -> { places: [ <Transport for NSW location> + zh, kind ] }   (&debug=1: + debug)
// The places always come from Transport for NSW; the AI only says what was meant and names it.
async function place(text, env, cors, debug) {
  const headers = { ...cors, 'Content-Type': 'application/json; charset=utf-8' };
  const started = Date.now();
  const log = [];
  const reply = (body, status = 200) => new Response(JSON.stringify(debug
    ? { ...body, debug: { ms: Date.now() - started, models: placeModels(env), steps: log } } : body), { status, headers });
  text = text.trim().slice(0, 60);
  if (!text) return reply({ places: [] });
  if (!env.GEMINI_API_KEY) return reply({ error: 'GEMINI_API_KEY is not set' }, 501);
  if (!env.TFNSW_API_KEY) return reply({ error: 'TFNSW_API_KEY is not set' }, 500);
  if (placeMemo.has(text)) { log.push({ memo: true }); return reply(placeMemo.get(text)); }

  const meant = await askPlaces(env, text.replace(/雪梨/g, '悉尼'), log);
  if (!meant) return reply({ error: 'translation failed' }, 502);
  if (!meant.length) return reply({ places: [] });

  // Look every name up at the same time
  const t0 = Date.now();
  const lookups = await Promise.all(meant.map(async (p) => {
    const q = new URLSearchParams({ outputFormat: 'rapidJSON', coordOutputFormat: 'EPSG:4326', version: '10.2.1.42',
      type_sf: 'any', name_sf: p.en, TfNSWSF: 'true' });
    try {
      const res = await fetch(`${UPSTREAM}stop_finder?${q}`, {
        headers: { Authorization: 'apikey ' + env.TFNSW_API_KEY, Accept: 'application/json' } });
      if (!res.ok) return { error: `HTTP ${res.status}` };
      return { locations: (await res.json()).locations || [] };
    } catch (e) { return { error: String((e && e.message) || e).slice(0, 200) }; }
  }));
  log.push({ lookup: meant.map((p, i) => ({ en: p.en, found: (lookups[i].locations || []).length, error: lookups[i].error })),
    ms: Date.now() - t0 });
  if (lookups.every((l) => l.error)) return reply({ error: 'Transport for NSW did not answer' }, 502);

  const seen = new Set();
  const places = [];
  meant.forEach((p, i) => {
    const loc = bestMatch(p.en, lookups[i].locations || []);
    if (!loc || seen.has(loc.id)) return;
    seen.add(loc.id);
    places.push({ ...loc, zh: p.zh, kind: p.kind });
  });
  const out = { places };
  if (places.length) {
    if (placeMemo.size > 300) placeMemo.clear();
    placeMemo.set(text, out);
  }
  return reply(out);
}

// GET /status -> the models in the order they are tried, and a test translation of one fixed sentence
// (remembered, so opening the page again doesn't use the AI allowance)
async function status(env) {
  const headers = { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' };
  const body = { models: translateModels(env), placeModels: placeModels(env), ai: !!env.GEMINI_API_KEY };
  if (env.GEMINI_API_KEY) {
    const out = await translateText(STATUS_TEXT, env);
    body.test = { text: STATUS_TEXT, ...out };
  }
  return new Response(JSON.stringify(body, null, 2), { headers });
}

// GET /ics?title=...&start=2026-10-31T01:23:00Z&before=10&desc=...
function makeIcs(url) {
  const title = (url.searchParams.get('title') || '出門').slice(0, 80);
  const desc = (url.searchParams.get('desc') || '').slice(0, 500);
  const start = new Date(url.searchParams.get('start') || '');
  const before = Math.max(0, Math.min(120, parseInt(url.searchParams.get('before') || '10', 10) || 0));
  if (isNaN(start.getTime())) return new Response('Bad start time', { status: 400 });

  const end = new Date(start.getTime() + 10 * 60000);
  const lines = [
    'BEGIN:VCALENDAR',
    'VERSION:2.0',
    'PRODID:-//parents-transit//EN',
    'CALSCALE:GREGORIAN',
    'METHOD:PUBLISH',
    'BEGIN:VEVENT',
    'UID:' + start.getTime() + '-' + Math.random().toString(36).slice(2) + '@parents-transit',
    'DTSTAMP:' + icsDate(new Date()),
    'DTSTART:' + icsDate(start),
    'DTEND:' + icsDate(end),
    'SUMMARY:' + icsText(title),
    'DESCRIPTION:' + icsText(desc),
  ];
  if (before > 0) {
    lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(title),
      'TRIGGER:-PT' + before + 'M', 'END:VALARM');
  }
  lines.push('BEGIN:VALARM', 'ACTION:DISPLAY', 'DESCRIPTION:' + icsText(title),
    'TRIGGER:PT0M', 'END:VALARM', 'END:VEVENT', 'END:VCALENDAR');

  return new Response(lines.map(fold).join('\r\n') + '\r\n', {
    headers: {
      'Content-Type': 'text/calendar; charset=utf-8',
      'Content-Disposition': 'inline; filename="reminder.ics"',
      'Cache-Control': 'no-store',
    },
  });
}

function icsDate(d) {
  return d.toISOString().replace(/[-:]/g, '').replace(/\.\d{3}/, '');
}

function icsText(s) {
  return s.replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
}

// iCalendar lines must be at most 75 bytes; continuation lines start with a space.
function fold(line) {
  const enc = new TextEncoder();
  const out = [];
  let cur = '';
  for (const ch of line) {
    const limit = out.length === 0 ? 75 : 74;
    if (enc.encode(cur + ch).length > limit) {
      out.push(cur);
      cur = ch;
    } else {
      cur += ch;
    }
  }
  out.push(cur);
  return out.join('\r\n ');
}
