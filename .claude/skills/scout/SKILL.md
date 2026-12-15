---
name: scout
description: Once a month, reads a few design sites (Awwwards, Godly, Land-book and similar) and saves design principles, never copied layouts, to docs/design/inspiration.md for the frontend agent.
disable-model-invocation: true
argument-hint: "[focus, e.g. dashboards, onboarding, charts]"
---

Collect design inspiration for the frontend agent. Run this by hand about once a month. The output is a small file of principles that the frontend agent reads before it designs a new screen.

## Steps

1. **Read first.** Read `frontend/DESIGN.md` (the rules that cannot bend) and `docs/design/inspiration.md` if it exists (do not repeat an entry).
2. **Look.** Open at most 6 pages with WebFetch or WebSearch: current showcase sites (for example Awwwards, Godly, Land-book) and pages of apps in sport, health and data tracking. If a site blocks fetching, skip it and say so. Use the focus in `$ARGUMENTS` when given.
3. **Extract principles, not designs.** For each page worth keeping, write one entry: the principle in one sentence (for example: "one large number carries the screen, everything else is label size"), why it works, and how it could fit this app inside the rules of DESIGN.md. Add the source URL and the date.
4. **Never copy.** No layout description precise enough to rebuild a page, no text, no image, no brand name as a style label ("make it like X"). If a principle needs a rule that DESIGN.md forbids (for example a gradient on data), say so and mark it `blocked by DESIGN.md`.
5. **Write** `docs/design/inspiration.md`: a title, the date of this scout at the top (`Last scouted: YYYY-MM-DD`), then at most 15 entries, newest first. When it grows past 15, drop the oldest or weakest.
6. **Note.** Run `node scripts/agent-team/inbox.mjs add --agent frontend --type source ...` once, with the file as evidence, so the dream knows the scout ran.

Finish with the list of entries you added and the sites you could not read. Do not commit.
