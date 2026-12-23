---
id: compare-all-callers
type: mistake
confidence: high
last-used: 2026-12-23
evidence: frontend/app/chat.tsx:350,419; frontend/lib/chat-model.ts:302,312; commits 6f27289, d075baa
scope: general
---
# Compare the guards of all callers of a merge

Sync code failed review several times because one path missed a check that the others had. When a diff adds a caller of a merge, overwrite or cache function:

- List every caller and compare their guards, also while a send is in flight.
- List every local write and check that it blocks the merge.
- Read each branch that treats an absent field as false. An old client wrote caches without it.
- When two logs are compared by count, read the server's write path for dedupe first.
- When a control stays disabled until a request settles, ask for a time limit and a test in which it never settles.

See also: [A test or gate that quietly stops proving anything](test-loses-its-proof.md)
