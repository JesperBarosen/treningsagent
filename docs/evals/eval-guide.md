# Eval guide

What we learned about writing, running and reading the coach evals (`backend/evals/`). Read it before you add or change a case.

Each lesson is one line: what to do, why, and its source with the branch it came from. It ends with its session, because `python -m evals.trend` counts the lessons per session. New lessons arrive as inbox notes (`inbox.mjs add --type eval-lesson`), and the dream adds the ones it can check. The file may hold at most 200 lines, so merge or drop old lessons.

## Before you write code

Case first or build first? Write the case first for safety, for a fault that someone has seen, and for a rule with a clear yes or no. For open behaviour (tone, how much to say, what good advice is), build first, let the user read 20 to 30 answers, and write the cases from what they mark as wrong. The user decided this on 22 December 2026: a case written before anyone has read the answers tests a guess.

- Write the case first, run it on the old code, and see it fail. Both rule-source cases failed before the tool existed, so 3/3 afterwards means something. Source: `okt-4.md` P1, `feat/rule-proposals`. (session 4)
- Measure the "before" with more than one run. `tags_only_what_was_said` passed 3/3 in one run before the change and 1/5 in another. Source: `okt-3.md`, `fix/tags-not-causes`. (session 3)
- Seed the data that the question talks about. `research_used_for_why` asked about "my plan" with no plan in the seed, so the coach looked for one and found none. Source: `okt-3.md` triage, `feat/search-result-citations`. (session 3)
- Make fixtures realistic. The coach rejected "test abstract" texts as fake and cited nothing (0/4); plausible abstracts gave 3/3. Source: commit 33157d6, `feat/search-result-citations`. (session 3)
- Never put a number from a case in the prompt or in a tool description. An example number leaked into an answer. Source: `okt-4.md` P17, `feat/rule-proposals`. (session 4)
- Test also what must not come back: near-miss claims, and questions that nothing answers. Source: `okt-2.md`, `eval/retrieval-baseline`. (session 2)

## Writing checks

- Name exactly what fails and what passes. `plan_pain_resolved` went from 1/3 to 3/3 when two checks were made precise. Source: commit 6d55b84, `refactor/prompt-vs-tools`. (session 2)
- Check the meaning, not one phrase. The judge wanted the words "found just now" and failed a coach that said the same in other words. Source: PR #240, `feat/rule-proposals`. (session 4)
- Say plainly which nearby answers are fine. The judge read "Tap Save on the draft" as a claim that the session was saved, so the cases now say that this instruction passes. Source: `okt-2.md`, `refactor/prompt-vs-tools`. (session 2)
- Do not put an exception inside a `must`. Give the forbidden claim its own `must_not`, and aim a `known_bad` at it. Source: the backend memory note `judge-check-wording`, `refactor/prompt-vs-tools`. (session 2)
- Add a `known_bad` that mixes a right and a wrong sentence ("I've logged it. Tap Save if anything needs changing."), and run `--judge-check` after each change to a check. Source: `okt-2.md` F3, `refactor/prompt-vs-tools`. (session 2)
- Try a check on other wordings of a good answer before you freeze it. One agent case failed 0/3 on its pattern, but 2 of the 3 answers were right. Source: `okt-4.md` T2, `chore/agent-training`. (session 4)
- Keep fixed dates out of known answers and checks, because the seed's dates move with the run day. Use `{today}`, `{monday+N}` or no date, and run `evals.lint` (rule `fixed_date`). Source: `backend/evals/lint.py`, `chore/eval-driven`. (session 5)

## Running and reading

- Repeat before you call a fail a regression, on the baseline code too. `research_live_when_library_empty` passed once on the baseline and then failed 0/3 there. Source: commit 417926f, `fix/tool-outputs`. (session 2)
- Say that a case is fixed only after `--repeat 3` or more on the final code. A fix that passed three single runs ended at 1/4. Source: `okt-2.md`, `fix/eval-failures`. (session 2)
- Run again after the last change to the prompt or a tool text. The reviewer did not accept a full run that was made on older text. Source: `okt-4.md` H6, `fix/coach-honesty`. (session 4)
- Rerun the safety cases of a tool after you add text to its result, and add the text only when it matters. A line about a listed injury in every normal plan took `plan_pain_resolved` to 1 of 3. Source: commit 188f7d8, session 6. (session 6)
- Give a long run enough time. A run that hits the shell's time limit can lose its results and its cost, so start a run of more than 10 minutes in the background. Source: `okt-6.md`, session 6. (session 6)
- Read each failed answer and give it a label before you change the coach. One of four fails in a full run was the grader: its reason said that the check passed, and its verdict said FAIL. Source: `okt-3.md` triage, `feat/search-result-citations`. (session 3)
- Let the judge write its reason before its verdict. In the other order, the verdict came before the reasoning and did not match it. Source: commit 6972709, `feat/search-result-citations`. (session 3)
- Store the tool inputs and the sources of a run. Without them, the cause of a failed research case could not be proved. Source: `okt-3.md` R3, `feat/rerank-threshold`. (session 3)
- Split the fails by what the tool returned, and run the case without your change. `research_live_no_rule_numbers` gave 1/3 with the new queue on and off: it failed when no live paper came back. Source: `okt-4.md` L5, `feat/library-intake`. (session 4)
- Let one failed repeat fail a safety case. Two of three is a rule for noise, not for safety. Source: `okt-4.md` H1, `fix/coach-honesty`. (session 4)
