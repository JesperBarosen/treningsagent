# Template for docs/sessions/okt-<n>.md

Copy the skeleton. Keep every section. The example contract shows the level of detail; delete it from the real file.

## Skeleton

```markdown
# Session <n>: <short name> (<date>)

## Do first
(Empty until the end of the session. Then the merge table, which `/ship` reads, and at most 3 new questions.)

| Order | Branch | Advice | Why | Starts from | Migration |
| --- | --- | --- | --- | --- | --- |
| 1 | feat/<a> | Merge | <the proof, in one line> | origin/main | <file, or none> |
| 2 | feat/<b> | Wait | <what is not proven> | feat/<a> | none |
| 3 | okt/<n> | Merge | The record of the session | origin/main | none |

New questions (at most 3):
1. <question> Pick: <answer>, because <reason>.

## Goal
<What is true when the session is done, and why.>

## Go deeper first
1. What a top professional would do here that the prompt does not ask for: <answer>
2. The rawest material they would start from: <answer>
3. The methods and tools they would use: <answer>
4. What, other than the user or Claude, shows that the result is right: <answer>

## Branches, in order
Stacked in this session's one worktree. The base is `origin/main` or an earlier branch of the session. As many branches as fit: the most useful first, because the session stops when the budget is used, and always at 89 % of the week.

| Branch | Base | Builder | Optional improvement | Status |
| --- | --- | --- | --- | --- |

"Optional improvement": at most two in the whole session, with the reason. Build one only when the other branches are done and usage allows.

## Decisions likely to come up
What will probably need the user during the build. The user answers here before "go", so the night does not stop on it. No answer means: the pick.

| # | Decision | Pick | Why | Your answer |
| --- | --- | --- | --- | --- |

## Contracts
### <branch>
Build: <what, in two or three lines>
Read: <files>
Out of scope: <what the builder must not touch>
Fails before: <the test or eval case that must fail on the base, and why it fails there; or "nothing", with the reason. Open behaviour has no case yet: "build first, the user reads 20 to 30 answers">
Cases (only when the coach changes):

| Case | Question | Reference answer | Checks (dim) | Counterpart | Safety |
| --- | --- | --- | --- | --- | --- |

Done when:
- C1 [check] ...
- C2 [qa] ...
- C3 [eval] ...
Only you can check: <or "nothing">

## Choices
| Choice | Pick | Why | Alternative |
| --- | --- | --- | --- |

## Risks

## Budget
| Branch | Time | Share of the week | API credit | Based on |
| --- | --- | --- | --- | --- |

<In the order to build. "Based on" names a measured number from an earlier session, or says that it is a guess.>
A smaller budget cuts: <what>. A larger one buys: <what>.
The session stops when the budget is used, and always at 89 % of the week.

## Progress
```

## Worked example

```markdown
### feat/undo-toast
Build: after a session is deleted, show a toast with "Undo" for 8 seconds. Undo restores the session.
Read: frontend/app/sessions/session-sheet.tsx, frontend/components/states.tsx, frontend/DESIGN.md (motion, copy)
Out of scope: backend/, the delete endpoint, the calendar.
Fails before: C1, because there is no "Undo" on the base.
Done when:
- C1 [check] A new vitest test: delete, then "Undo" calls restore once. It fails on the base branch.
- C2 [check] npm run typecheck, lint and test pass.
- C3 [qa] /sessions, mocked sessions, delete the first one in its sheet, at 375 and 1280 px dark: the "Undo" button is fully in view, is at least 44 px high, and a hit test at its centre returns it (not the tab bar).
- C4 [qa] Same flow: after 9 seconds the toast is gone.
Only you can check: that the toast feels calm on your phone.
```

A weak criterion says "the toast looks good" or "undo works". A strong one names the screen, the data, the viewport and a result that can be measured.

## The lines the evaluators return

```
C1 PASS — tests/undo-toast.test.tsx:41: calls restore once; the test fails without the change
C3 FAIL — .qa/feat-undo-toast/shots/c3-375.png: the button box ends at y=690, viewport 667
R1 must fix — app/sessions/session-sheet.tsx:88: hex colour, DESIGN.md tokens rule
2 PASS, 1 FAIL, 1 must fix. Details: <evidence folder>/reviewer.md
```
