---
id: merge-server-copy
type: mistake
confidence: high
last-used: 2026-12-23
evidence: frontend/lib/chat-model.ts:294-323; frontend/app/chat.tsx:201,350,419; backend/conversations.py:338-343; commits 6f27289, d075baa
scope: project
---
# Merge the server's chat without losing a local change

A saved draft that opens again can be saved twice. Before the server's copy replaces the cache:

- Check for unsent changes on every path: refetch, poll after a reload, tab visible.
- Do not trust a flag that is set only when a POST fails. The app can close while the request is on its way. Compare the cached card notes with the server's log (`noteUnsent` in `frontend/lib/chat-model.ts`).
- Read how the server writes that log first. `add_note` in `backend/conversations.py` stores a repeated note about the same card once, so two equal cached notes can match one stored note.
- Put a time limit on each request that keeps the composer locked, and test one that never answers.

See also: [Wait for effects and timers in tests](waitfor-effects.md), [Compare the guards of all callers](../../reviewer/topics/compare-all-callers.md)
