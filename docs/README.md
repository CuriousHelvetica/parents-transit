# Project notes

Background for anyone working on 爸媽出行: what it is for, why it is built the way it is, how it works
inside, and what is still open. None of this is needed to use or install the app; for that see
[`../SETUP.md`](../SETUP.md).

| File | What it holds |
|---|---|
| [`DESIGN.md`](DESIGN.md) | Who the app is for, the goals, the design rules, and the intent behind each screen |
| [`DECISIONS.md`](DECISIONS.md) | The decision log: what was chosen, what else was considered, and why |
| [`ARCHITECTURE.md`](ARCHITECTURE.md) | How the code works: files, screens, data, the trip memory, the stop countdown, the Worker |
| [`HOW-WE-WORK.md`](HOW-WE-WORK.md) | The owner's working preferences: questions first, mock-ups, versions, testing, shipping, privacy |
| [`MIGRATION.md`](MIGRATION.md) | Moving the Worker and AI off Cloudflare to Vercel + Gemini: what was checked, the plan, rollback |
| [`OPEN-ITEMS.md`](OPEN-ITEMS.md) | What is unverified, parked or rejected, and the checklist for testing on a real iPhone |

Elsewhere in the repository:

- [`../CLAUDE.md`](../CLAUDE.md): the short version of all this, read automatically by Claude Code at the start of a session.
- [`../CHANGELOG.md`](../CHANGELOG.md): what the app does now, and every version since v1.0.
- [`../SETUP.md`](../SETUP.md): setting up Transport for NSW, Cloudflare, GitHub Pages and the phones.
- [`../tests/README.md`](../tests/README.md): the automated tests.

Privacy: this repository is public. These notes hold no names, addresses or contact details, and none
should be added.
