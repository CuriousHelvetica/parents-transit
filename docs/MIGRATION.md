# Moving off Cloudflare (planned December 2026)

Why: the owner no longer wants to depend on Cloudflare (a matter of trust in the company, not cost).
Any other provider is acceptable, Google included. Requirements: free, no credit card, small volume.

## What Cloudflare does today

| Job | Cloudflare piece | Replacement |
|---|---|---|
| Hide the Transport for NSW key, add CORS (`/tp/trip`, `/tp/stop_finder`, `/tp/departure_mon`) | Worker | **Vercel** function (Hobby plan) |
| Translate service notices (`/translate`) | Workers AI | **Google Gemini API**, free tier |
| Chinese place search (`/place`) | Workers AI | **Google Gemini API**, free tier |
| `/status`, `/ics` | Worker | Vercel function |

The app (GitHub Pages) is not on Cloudflare; only `WORKER_URL` in `config.js` changes.

## What was checked (2026-12-09)

- **Deno Deploy: ruled out.** Deno's blog (9 Oct 2026, "Deno is joining Cloudflare"): the Deno team joined
  Cloudflare and Deno Deploy shuts down six months later (about April 2027).
- **Groq: ruled out for now.** Its model list marks Llama 3.3 70B as Enterprise ("contact sales"); the
  free-plan limits page could not be read. Its trust FAQ says it does not train on customer data.
- **Vercel Hobby** (docs, updated 12 Nov 2026): free, no billing cycle, card only asked for when upgrading
  to Pro. Includes 1,000,000 function invocations and 4 active-CPU hours a month (our use: a few hundred
  requests a day, mostly waiting on the network). Over a limit: that feature pauses until 30 days pass.
  Personal, non-commercial use only (fits). Runtime logs kept 1 hour. Functions accept the same
  `export default { fetch(request) }` style as the Worker; secrets come from `process.env`.
- **Gemini API free tier** (AI Studio pricing page): free of charge for Gemini 3.8 Flash, 3.6 Flash,
  4 Hydrogen and the Flash-Lite models; on the free tier, content is "used to improve our products"
  (acceptable to the owner: only notice text and typed place names are sent, never the home address).
  Exact free requests-per-day are shown only in AI Studio after sign-up. Some free projects "need
  verification".

## Progress

- 2026-12-09: step 1 done: `server/` built and tested (`tests/server.test.js`); SETUP.md Step 2A has the
  owner's sign-up steps. Waiting for the owner (step 2). Not yet checked against the real Gemini API: model
  names and free-tier answers are confirmed in step 3.
- 2026-12-09: step 2 done: `https://parents-transit-server.vercel.app`. Lesson: the owner's first AI Studio
  project was linked to a billing account (Tier 1, "Prepay required"), so Gemini answered HTTP 402 "prepayment
  credits are depleted" to everything; a new project on the Free tier fixed it (SETUP.md Step 2A).
- 2026-12-09: step 3, first live checks. Trips, translation and place search work. Compared with Cloudflare on
  悉尼大學, 情人港, 動物園, 邦迪海灘, 好市圍: same places. 康縣醫院: Cloudflare said RPA (wrong); Gemini said
  Concord Hospital, but the match rule threw it out (Transport for NSW: "Concord Repatriation General
  Hospital"). gemini-3.8-flash never answered within 9 s (first translation took 38 s); gemini-3.5-flash-lite
  sometimes answers 503 "high demand". Fixed in the server: 3.8 Flash tried last, translation gives a model
  9 s and starts none after 17 s (the app waits 20 s), a multi-word name matches when every word is in the
  place's name, and a place with no established Chinese name keeps its English name ("Concord 醫院", the
  owner's choice). Next: re-check live, then step 4.
- 2026-12-09: re-checked live (translation 2–7 s; 康縣醫院 → Concord Hospital, labelled 康梨醫院 by Gemini despite
  the rule; 東花園 → Eastwood and 雪梨機場 → an airport hotel, but both are answered by the app's own list first).
  Step 4 done in v1.9.5: `WORKER_URL` points at Vercel. Step 5 (retire Cloudflare) after a few days.

## Plan

1. **Code (Claude):** a new `server/` folder for Vercel (`server/api/index.mjs` + `server/vercel.json`
   routing every path to it). Same paths and answers as the Worker, so the app doesn't change. `/translate`
   and `/place` call Gemini (model lists built in, overridable with `TRANSLATE_MODEL` / `PLACE_MODEL`; fallbacks as today). Tests run the
   new server with a fake Gemini and fake Transport for NSW, as `worker.test.js` does now. The Cloudflare
   Worker file stays untouched until the switch is done.
2. **Owner:** sign up to Vercel with GitHub (Hobby), import `CuriousHelvetica/parents-transit` with
   **Root Directory `server`**; get a free Gemini API key in Google AI Studio (Get API key); in Vercel →
   Project → Settings → Environment Variables add `TFNSW_API_KEY`, `ALLOWED_ORIGIN`
   (`https://curioushelvetica.github.io`) and `GEMINI_API_KEY`; redeploy; send Claude the project address.
3. **Live checks (Claude), before the app uses it:** from the live app page, call the new address for
   trips, place lookups, `/translate` and `/place` (悉尼大學, 情人港, 車士活醫院, 動物園…), comparing with
   the Cloudflare answers.
4. **Switch:** change `WORKER_URL` in `config.js`, bump the version, push, confirm Pages, re-check live.
   From then on, pushes to `main` deploy the server automatically: no more pasting.
5. **Retire Cloudflare** after a few days of normal use: the owner deletes the Worker and its settings.
   Remove `worker/` from the repository and update SETUP.md, ARCHITECTURE.md, CLAUDE.md.

Rollback at any point before step 5: point `WORKER_URL` back at the Cloudflare address.
