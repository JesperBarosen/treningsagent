# Session log

One line per `/okt` session. Usage is the share of the week before and after. "Failed first" lists the criteria that failed in the first round.

| Date | Session | Passed / stopped | Usage | Time | Fix rounds | Failed first | Findings reviewer / qa |
| --- | --- | --- | --- | --- | --- | --- | --- |
| 2026-12-17 | 1 | 1 / 0 | 47 % to 51 % | 36 min | 1 | none (C6, C7 added after round 1) | 1 must fix, 4 consider / 2 faults |
| 2026-12-18 | 2 | 2 / 1 (stopped on time) | 59 % to 71 % | 3 h 40 min | 2 (1 per passed branch) | b1 C4 (no library in DB), C6; b2 C3 (30 % target), C4 | b1 4+0 must fix, 18 consider; b2 2+0 must fix, 8 consider / b1 0 faults; b2 3 FAIL |
| 2026-12-19 | 2 (follow-up) | 0 / 1 (refactor/prompt-vs-tools still stopped) | 71 % to 75 % | 45 min active | 1 | C5 | 1 must fix, 11 consider / not run (orchestrator graded C4, C5) |
| 2026-12-19 | 2 (follow-up 2) | 1 / 0 (refactor/prompt-vs-tools passed with unchecked C5) | 76 % to 77 % | 70 min | 1 | reviewer R1 (injury dropped from the Plans rule) | 1 must fix, 2 consider / not run (network faults; orchestrator graded C4) |
| 2026-12-19 | 2 (finish) | 1 / 1 (refactor/prompt-vs-tools passed; fix/eval-failures stopped short of E3: 34/39) | 80 % to 87 % | 80 min | 1 | F4 (plan_pain_resolved 1/3, judge wording), reviewer R1 (--resume with case ids), E2, E3 | 1+0 must fix, 11 consider; 0 must fix, 3 consider / qa not run (orchestrator graded the results files) |
| 2026-12-20 | 3 | 5 / 0 (feat/rerank-threshold passed with the bait target missed) | 0 % to 4 % | about 8 h with two waits for the user (migration) | 3 (tags 1 by the orchestrator, rerank 1, citations 1) | K6 (waited for the migration), T2 (noise), R2 (bait), rerank M1, S3 (live fixture, only_returned 1/3), S6, S7 | claim-context 2+0 must fix, 8 consider; tags 0, 2; rerank 1+0, 9+7; citations 1+1, 10+7 / citations S5 0 FAIL |
| 2026-12-21 | 4 | 4 / 1 (chore/agent-training stopped on T2 only) | 6 % to 14 % | about 13 h with a night's pause and a closed terminal | 9 (coach-honesty 2, rule-proposals 2 and an extra one from the user, agent-training 2, library-intake 2) | H6; P9, P15, P16, P19, P20; T2, T6 to T10 (hook bypasses, .env through git diff); L5, L7, L8, L9 | coach-honesty 0+9, 1+5, 0+5; rule-proposals 1+14, 1+7, 3+2, 2+4; agent-training 5+5, 2+5, 1+4; library-intake 3+8, 1+5, 0+5 / coach-honesty 3 could not check, rule-proposals 0 FAIL |
