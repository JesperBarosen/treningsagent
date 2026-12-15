---
id: duplicate-helper-unit
type: mistake
confidence: med
last-used: 2026-12-15
evidence: frontend/lib/format.ts:62; callers in frontend/components/session-card.tsx:163 and frontend/app/sessions/session-sheet.tsx:196; eval case in evals/agent-team/cases/reviewer.json:40
---
# A new format helper can clash with an existing one

Before you accept a new helper in a shared file such as `lib/format.ts`, search that file for an export with the same name. Then check the unit that the callers pass. `formatKm` already exists and takes kilometres, and every caller passes `distance_km`. A second `formatKm` that takes metres would show a 10 km run as 0.0 km, or fail to compile as a duplicate export. Mark it must fix and point to the existing helper.

See also: [A caller's class does not beat a component's default class](tailwind-class-conflict.md)
