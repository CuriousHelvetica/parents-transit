# server/ — the app's go-between on Vercel

`api/index.mjs` is the whole server: the Transport for NSW proxy (`/tp/…`), `/translate` and `/place`
(Google Gemini, free tier), `/status` and `/ics`. `vercel.json` sends every path to it.

Vercel deploys this folder automatically on every push to `main` (project Root Directory: `server`).
Settings live in Vercel → Project → Settings → Environment Variables; see the top of `api/index.mjs`.
Tests: `node tests/run.js server` from the repository root.
