// The Vercel server (server/api/index.mjs), run in Node with a fake Transport for NSW and a fake Gemini API:
// the proxy and origin check, /translate and /place through Gemini (model order, fallbacks, JSON answers),
// /status, /ics, and the /api/index path prefix.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');

const ORIGIN = 'https://curioushelvetica.github.io';
const ENV = { TFNSW_API_KEY: 'k', ALLOWED_ORIGIN: ORIGIN, GEMINI_API_KEY: 'g' };

// A fresh copy each time (its memory of translations, places and the working model starts empty)
let copies = 0;
async function loadServer() {
  const src = fs.readFileSync(path.join(__dirname, '..', 'server', 'api', 'index.mjs'), 'utf8');
  const file = path.join(os.tmpdir(), `parents-transit-server-${process.pid}-${copies++}.mjs`);
  fs.writeFileSync(file, src);
  const mod = await import(pathToFileURL(file).href);
  fs.unlinkSync(file);
  return mod;
}

// Real-looking Transport for NSW place answers (from the live search, November 2026)
const LOCS = {
  'University of Sydney': [
    { id: 'b1', name: 'University of Sydney Library, Brownlow Hill', type: 'stop', modes: [5, 11] },
    { id: 'u1', name: 'The University of Sydney, Camperdown', type: 'poi' },
  ],
  'Darling Harbour': [
    { id: 'h1', name: 'Holiday Inn Darling Harbour, Haymarket', type: 'poi' },
    { id: 'd1', name: 'Darling Harbour, Sydney', type: 'poi' },
  ],
  'Paddys Markets': [{ id: 'p1', name: "Paddy's Markets Light Rail, Haymarket", type: 'stop', modes: [4] }],
  'Golden Century': [{ id: 'gc', name: 'Golden Century Seafood Restaurant, Sydney', type: 'poi' }],
  'Sydney Fish Market': [{ id: 'x1', name: 'Sydney Market Plaza, Homebush West', type: 'poi', isBest: true }],
  // Transport for NSW says "Gardens", the AI "Garden" (live, 9 Dec 2026)
  'Royal Botanic Garden Sydney': [
    { id: 'rb1', name: 'The Royal Botanic Gardens, Macquarie St, Sydney', type: 'stop', modes: [5] },
    { id: 'rb2', name: 'The Royal Botanic Gardens Sydney, Sydney', type: 'poi' },
  ],
  // Transport for NSW's name is longer than the one people (and the AI) use
  'Concord Hospital': [
    { id: 'c0', name: 'Concord', type: 'suburb' },
    { id: 'c1', name: 'Hospital Rd, Concord West', type: 'street' },
    { id: 'c2', name: 'Concord Repatriation General Hospital, Concord West', type: 'poi' },
  ],
};

// Fake network. gemini(model, body) -> { status, json } or a plain answer text; records every call.
function fakeNet({ gemini = () => 'ok', tfnswDown = false } = {}) {
  const calls = { tfnsw: [], gemini: [] };
  global.fetch = async (url, init = {}) => {
    const u = new URL(url);
    if (u.hostname === 'api.transport.nsw.gov.au') {
      calls.tfnsw.push({ path: u.pathname, search: u.search, key: (init.headers || {}).Authorization });
      if (tfnswDown) throw new Error('network down');
      const term = u.searchParams.get('name_sf');
      if (u.pathname.endsWith('/stop_finder') && term in LOCS) return Response.json({ locations: LOCS[term] });
      return Response.json({ journeys: [], locations: [] });
    }
    if (u.hostname === 'generativelanguage.googleapis.com') {
      const model = decodeURIComponent(u.pathname.split('/models/')[1].split(':')[0]);
      const body = JSON.parse(init.body);
      calls.gemini.push({ model, body, key: (init.headers || {})['x-goog-api-key'] });
      // A request the server cancels (time limit) stops here, like a real one
      const out = await Promise.race([gemini(model, body), new Promise((_, no) => {
        if (init.signal) init.signal.addEventListener('abort', () => { calls.aborted = (calls.aborted || 0) + 1; no(new DOMException('aborted', 'AbortError')); });
      })]);
      if (out && typeof out === 'object' && 'status' in out) return Response.json(out.json || {}, { status: out.status });
      if (out && typeof out === 'object') return Response.json(out);
      return Response.json({ candidates: [{ content: { parts: [{ text: String(out) }] }, finishReason: 'STOP' }] });
    }
    throw new Error(`unexpected fetch ${url}`);
  };
  return calls;
}
const get = (srv, p, { origin = ORIGIN, env = ENV } = {}) =>
  srv.handle(new Request(`https://pt.example${p}`, { headers: origin ? { Origin: origin } : {} }), env);
const userText = (c) => c.body.contents[0].parts[0].text;
const systemText = (c) => c.body.systemInstruction.parts[0].text;

module.exports = async (check) => {
  const realFetch = global.fetch;
  try {
    // ---- the Transport for NSW proxy
    let srv = await loadServer();
    let net = fakeNet();
    let res = await get(srv, '/tp/trip?itdDate=20261209&name_origin=1');
    check(res.status === 200 && res.headers.get('Access-Control-Allow-Origin') === ORIGIN, 'proxy: answers the app with CORS headers');
    check(net.tfnsw[0].path === '/v1/tp/trip' && net.tfnsw[0].search === '?itdDate=20261209&name_origin=1' && net.tfnsw[0].key === 'apikey k',
      'proxy: same path and query sent on, with the key');
    res = await get(srv, '/api/index/tp/stop_finder?name_sf=x');
    check(res.status === 200 && net.tfnsw[1].path === '/v1/tp/stop_finder', 'proxy: works with an /api/index prefix too');
    check((await get(srv, '/tp/trip', { origin: 'https://someone-else.example' })).status === 403, 'proxy: other websites: Forbidden');
    check((await get(srv, '/tp/trip', { origin: null })).status === 403, 'proxy: no origin: Forbidden');
    check((await get(srv, '/tp/secret_thing')).status === 404, 'proxy: only the three Transport for NSW endpoints');
    check((await get(srv, '/tp/trip', { env: { ...ENV, TFNSW_API_KEY: '' } })).status === 500, 'proxy: missing key: clear error');
    res = await srv.handle(new Request('https://pt.example/tp/trip', { method: 'OPTIONS', headers: { Origin: ORIGIN } }), ENV);
    check(res.status === 204 && res.headers.get('Access-Control-Allow-Methods').includes('GET'), 'proxy: browser pre-flight answered');
    net = fakeNet({ tfnswDown: true });
    res = await get(srv, '/tp/trip?x=1');
    check(res.status === 502 && res.headers.get('Access-Control-Allow-Origin') === ORIGIN, 'proxy: Transport for NSW unreachable: 502 with CORS');

    // ---- /translate through Gemini
    srv = await loadServer();
    net = fakeNet({ gemini: (model, body) => `中文(${model}):${body.contents[0].parts[0].text}` });
    res = await get(srv, `/translate?text=${encodeURIComponent('Lift closed.')}`);
    let body = await res.json();
    check(res.status === 200 && body.model === 'gemini-3.6-flash' && body.zh === '中文(gemini-3.6-flash):Lift closed.', `translate: first model answers (${body.model})`);
    check(net.gemini[0].key === 'g' && /Traditional Chinese/.test(systemText(net.gemini[0])) && !net.gemini[0].body.generationConfig.responseMimeType,
      'translate: key sent, translation instructions as system text, plain-text answer');
    await get(srv, `/translate?text=${encodeURIComponent('Lift closed.')}`);
    check(net.gemini.length === 1, 'translate: same notice again: answered from memory');

    // A model over its free limit (429) or retired (404): the next one answers and goes first next time
    srv = await loadServer();
    net = fakeNet({ gemini: (model) => (model === 'gemini-3.6-flash' ? { status: 429, json: { error: { message: 'Resource exhausted' } } } : `譯(${model})`) });
    body = await (await get(srv, '/translate?text=Trackwork')).json();
    check(body.model === 'gemini-3.5-flash-lite' && body.zh === '譯(gemini-3.5-flash-lite)', `translate: a model over its limit: falls back to ${body.model}`);
    await get(srv, '/translate?text=Another');
    check(net.gemini[net.gemini.length - 1].model === 'gemini-3.5-flash-lite' && net.gemini.length === 3, 'translate: the working model is tried first next time');

    // A model that hangs is given up on (9 s), and no new model is started once 17 s have gone,
    // so the app (which waits 20 s) always gets an answer or an error
    const realSetTimeout = global.setTimeout;
    const realNow = Date.now;
    global.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 1000 ? 10 : ms, ...a);
    try {
      srv = await loadServer();
      net = fakeNet({ gemini: (model) => (model === 'gemini-3.6-flash' ? new Promise(() => {}) : `譯(${model})`) });
      body = await (await get(srv, '/translate?text=Slow')).json();
      check(body.model === 'gemini-3.5-flash-lite' && net.gemini.length === 2 && net.aborted === 1,
        'translate: a model that hangs is skipped after the time limit, and its request cancelled');
      srv = await loadServer();
      let clock = 0;
      Date.now = () => realNow() + clock;
      net = fakeNet({ gemini: () => { clock += 9000; return new Promise(() => {}); } });
      res = await get(srv, '/translate?text=Stuck');
      body = await res.json();
      check(res.status === 502 && net.gemini.length === 2 && /gemini-3\.8-flash: not tried/.test(body.error),
        `translate: all slow: stops after about 17 s, not 27 (${net.gemini.length} models tried)`);
    } finally {
      global.setTimeout = realSetTimeout;
      Date.now = realNow;
    }

    // TRANSLATE_MODEL goes first
    srv = await loadServer();
    net = fakeNet({ gemini: (model) => `譯(${model})` });
    body = await (await get(srv, '/translate?text=X', { env: { ...ENV, TRANSLATE_MODEL: ' gemini-new , gemini-3.6-flash' } })).json();
    check(body.model === 'gemini-new', 'TRANSLATE_MODEL tried first');

    // Thinking parts are not part of the answer; an empty answer counts as failed
    srv = await loadServer();
    net = fakeNet({ gemini: (model) => (model === 'gemini-3.6-flash'
      ? { candidates: [{ content: { parts: [{ text: 'hmm', thought: true }] }, finishReason: 'MAX_TOKENS' }] }
      : { candidates: [{ content: { parts: [{ text: 'thinking…', thought: true }, { text: '升降機關閉。' }] } }] }) });
    body = await (await get(srv, '/translate?text=Lift')).json();
    check(body.zh === '升降機關閉。' && body.model === 'gemini-3.5-flash-lite', 'translate: thinking-only answer skipped; thought parts never shown');

    // Every model fails: an error, so the app shows the English
    srv = await loadServer();
    net = fakeNet({ gemini: () => ({ status: 503, json: { error: { message: 'overloaded' } } }) });
    res = await get(srv, '/translate?text=Lift');
    body = await res.json();
    check(res.status === 502 && /gemini-3\.6-flash: HTTP 503: overloaded/.test(body.error) && !body.zh, 'translate: all models fail: error listing each one');
    check((await get(srv, '/translate?text=Lift', { env: { ...ENV, GEMINI_API_KEY: '' } })).status === 501, 'translate: no Gemini key: clear error');
    check((await get(srv, '/translate?text=Lift', { origin: 'https://someone-else.example' })).status === 403, 'translate: other websites: Forbidden');

    // ---- /place through Gemini
    const said = (places) => () => JSON.stringify({ places });
    srv = await loadServer();
    net = fakeNet({ gemini: said([{ en: 'University of Sydney', zh: '悉尼大學', kind: 'university' }]) });
    body = await (await get(srv, `/place?text=${encodeURIComponent('雪梨大學')}`)).json();
    check(body.places.length === 1 && body.places[0].id === 'u1' && body.places[0].zh === '悉尼大學' && body.places[0].kind === 'university',
      'place: the Camperdown campus, not the Brownlow Hill bus stop listed first');
    const pc = net.gemini[0];
    check(pc.model === 'gemini-3.5-flash-lite' && userText(pc).startsWith('悉尼大學') && pc.body.generationConfig.responseMimeType === 'application/json',
      'place: light model first, 雪梨 sent as 悉尼, JSON answer asked for');
    check(net.gemini.length === 1, 'place: a model that answers quickly: only one request (no overlapping try)');
    check(/never just the typed words/.test(systemText(pc)) && /do not guess/.test(systemText(pc)), 'place: asks for the place\'s own Chinese name, nothing when unsure');
    check(/do not make one up/.test(systemText(pc)) && systemText(pc).includes('Concord 醫院'), 'place: no made-up Chinese name: English name + 醫院 etc.');

    // Singular or plural doesn't matter
    srv = await loadServer();
    net = fakeNet({ gemini: said([{ en: 'Royal Botanic Garden Sydney', zh: '皇家植物園', kind: 'park' }]) });
    body = await (await get(srv, `/place?text=${encodeURIComponent('皇家植物園')}`)).json();
    check(body.places.length === 1 && body.places[0].id === 'rb2',
      `place: "Garden" finds "The Royal Botanic Gardens Sydney", not the bus stop (${body.places.map((p) => p.id).join()})`);

    // The AI's shorter name: every word in Transport for NSW's longer name is enough, and the hospital beats the suburb
    srv = await loadServer();
    net = fakeNet({ gemini: said([{ en: 'Concord Hospital', zh: 'Concord 醫院', kind: 'hospital' }]) });
    body = await (await get(srv, `/place?text=${encodeURIComponent('康縣醫院')}`)).json();
    check(body.places.length === 1 && body.places[0].id === 'c2' && body.places[0].zh === 'Concord 醫院',
      `place: "Concord Hospital" finds Concord Repatriation General Hospital (${body.places.map((p) => p.id).join()})`);

    srv = await loadServer();
    net = fakeNet({ gemini: said([{ en: 'Darling Harbour', zh: '達令港', kind: 'other' }, { en: 'Paddys Markets', zh: '派迪市場', kind: 'spaceship' },
      { en: 'Golden Century', zh: '金唐海鮮酒家', kind: 'restaurant' }, { en: 'Sydney Fish Market', zh: '魚市場', kind: 'market' }]) });
    body = await (await get(srv, `/place?text=${encodeURIComponent('情人港')}`)).json();
    check(body.places.map((p) => p.id).join() === 'd1,p1,gc', `place: real matches only, hotel never, restaurant kept, at most 3 (${body.places.map((p) => p.id).join()})`);
    check(body.places[1].kind === 'other' && body.places[2].kind === 'restaurant', 'place: unknown kind becomes "other"');

    srv = await loadServer();
    net = fakeNet({ gemini: said([{ en: 'Sydney Fish Market', zh: '魚市場', kind: 'market' }]) });
    body = await (await get(srv, `/place?text=${encodeURIComponent('魚市場')}`)).json();
    check(body.places.length === 0, 'place: no real match: nothing (not Homebush)');

    // A model that fails, then one that answers in a code fence; debug shows the steps
    srv = await loadServer();
    net = fakeNet({ gemini: (model) => (model === 'gemini-3.5-flash-lite' ? { status: 404, json: { error: { message: 'model not found' } } }
      : '```json\n{"places":[{"en":"University of Sydney","zh":"悉尼大學","kind":"university"}]}\n```') });
    body = await (await get(srv, `/place?text=${encodeURIComponent('悉尼大學')}&debug=1`)).json();
    check(body.places.length === 1 && net.gemini.map((c) => c.model).join() === 'gemini-3.5-flash-lite,gemini-3.6-flash', 'place: a missing model is skipped; fenced JSON understood');
    check(body.debug && body.debug.steps.some((st) => /HTTP 404/.test(st.error || '')) && body.debug.steps.some((st) => st.lookup), 'place debug=1: errors and lookups shown');

    // Overlapping tries, on a clock 100 times faster: 5 s → 50 ms before the next model is asked as well,
    // 20 s → 200 ms per model
    const UNI = '{"places":[{"en":"University of Sydney","zh":"悉尼大學","kind":"university"}]}';
    const wait = (ms) => new Promise((ok) => realSetTimeout(ok, ms));
    global.setTimeout = (fn, ms, ...a) => realSetTimeout(fn, ms >= 1000 ? ms / 100 : ms, ...a);
    try {
      // The first model hangs: after 5 s the second is asked too, answers, and the first is cancelled
      srv = await loadServer();
      net = fakeNet({ gemini: (model) => (model === 'gemini-3.5-flash-lite' ? new Promise(() => {}) : UNI) });
      body = await (await get(srv, `/place?text=${encodeURIComponent('悉尼大學')}&debug=1`)).json();
      check(body.places.length === 1 && net.gemini.map((c) => c.model).join() === 'gemini-3.5-flash-lite,gemini-3.6-flash' && net.aborted === 1,
        'place: first model silent for 5 s: the second is asked too; its answer is used and the first cancelled');
      check(/cancelled/.test(body.debug.steps[0].error || ''), 'place debug: the cancelled model is shown as cancelled');

      // The first model is slow (12 s) but still the first to answer: its answer is used, the others cancelled
      srv = await loadServer();
      net = fakeNet({ gemini: (model) => (model === 'gemini-3.5-flash-lite' ? wait(120).then(() => UNI) : new Promise(() => {})) });
      const t0 = Date.now();
      body = await (await get(srv, `/place?text=${encodeURIComponent('悉尼大學')}&debug=1`)).json();
      check(body.places.length === 1 && net.gemini.length === 3 && net.aborted === 2 && body.debug.steps[0].raw,
        `place: a slow first model that answers first still wins; all three asked by then, two cancelled (${net.gemini.length}, ${net.aborted})`);
      check(Date.now() - t0 < 1000, 'place: the answer is used as soon as it comes, without waiting for the others');

      // Every model silent: each is given up on after 20 s; about 30 s in all, then an error
      srv = await loadServer();
      net = fakeNet({ gemini: () => new Promise(() => {}) });
      const t1 = Date.now();
      res = await get(srv, `/place?text=${encodeURIComponent('悉尼大學')}&debug=1`);
      body = await res.json();
      const took = Date.now() - t1;
      check(res.status === 502 && net.gemini.length === 3 && body.debug.steps.every((st) => /no answer in 20 s/.test(st.error || '')),
        'place: all models silent: each given up on after 20 s, then an error (the app shows not-found)');
      check(took >= 250 && took < 600, `place: all silent: gives up after about 30 s, not 60 (${(took / 10).toFixed(0)} s scaled)`);

      // A model that fails at once asks the next straight away (no 5 s wait); nothing is cancelled
      srv = await loadServer();
      net = fakeNet({ gemini: (model) => (model === 'gemini-3.5-flash-lite' ? { status: 503, json: { error: { message: 'high demand' } } } : UNI) });
      const t2 = Date.now();
      body = await (await get(srv, `/place?text=${encodeURIComponent('悉尼大學')}`)).json();
      check(body.places.length === 1 && net.gemini.length === 2 && Date.now() - t2 < 40 && !net.aborted,
        'place: a model that fails at once: the next is asked straight away; a model that answers is not cancelled');
    } finally {
      global.setTimeout = realSetTimeout;
    }

    srv = await loadServer();
    net = fakeNet({ gemini: () => 'no idea' });
    check((await get(srv, `/place?text=${encodeURIComponent('某地')}`)).status === 502, 'place: no usable answer: error (app shows not-found)');
    check((await get(srv, `/place?text=x`, { env: { ...ENV, GEMINI_API_KEY: '' } })).status === 501, 'place: no Gemini key: clear error');

    // ---- /status and /ics
    srv = await loadServer();
    net = fakeNet({ gemini: () => 'Central 站的升降機今天關閉。' });
    res = await get(srv, '/status', { origin: null, env: { ...ENV, PLACE_MODEL: 'gemini-x' } });
    body = await res.json();
    check(res.status === 200 && body.ai && body.models[0] === 'gemini-3.6-flash' && body.placeModels[0] === 'gemini-x' && body.test.zh.includes('升降機'),
      '/status: models listed (PLACE_MODEL first), test translation shown');
    res = await get(srv, '/ics?title=出門&start=2026-12-10T01:00:00Z&before=10', { origin: null });
    const ics = await res.text();
    check(res.status === 200 && ics.includes('BEGIN:VCALENDAR') && ics.includes('TRIGGER:-PT10M'), '/ics: calendar file with an alarm');
  } finally {
    global.fetch = realFetch;
  }

  // ---- Vercel settings
  const vercel = JSON.parse(fs.readFileSync(path.join(__dirname, '..', 'server', 'vercel.json'), 'utf8'));
  check(vercel.rewrites.some((r) => r.source === '/(.*)' && r.destination === '/api/index'), 'vercel.json: every path goes to the one function');
  check(JSON.stringify(vercel.regions) === '["syd1"]', 'vercel.json: the function runs in Sydney, next to Transport for NSW and the phones');
};
