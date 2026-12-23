# treningsagent

An AI coach for people who run and climb: write "ran 10 km in 50 min, effort 6", ask if you are improving, and get a training plan whose limits are enforced by code. Answers about research cite their sources.

**[Try the demo](https://treningsagent.vercel.app/demo)**. No account, and nothing is saved. It has a made-up athlete and four recorded coach answers, picked from several tries. The live app is invite only.

<p>
  <img src="docs/screenshots/readme/today.png" alt="The Today page: today's planned session and the week" width="300">
  <img src="docs/screenshots/readme/coach.png" alt="The coach answers a question about tapering, with its sources" width="300">
</p>

## What is different

**The load rules are enforced by code, not only by the prompt.** The model knows the rules and sometimes still breaks them. So [`backend/plans.py`](backend/plans.py) checks each proposed plan: the longest run, weekly growth, lighter weeks, the taper, and when hard sessions fit. A plan that breaks a rule goes back to the model with the reason. Weekly running grows by at most 10%; a user who asks can go up to 30%, with a note about what the studies show, but not with pain or a recent injury. In the demo's recorded plan, the code refused **2** proposals before the third one passed ([the recording](frontend/lib/demo/data/answers.json)).

**Research answers cite their sources, and you can open each one.** The coach answers from a library of **13** papers and **24** claims ([`research-library/papers`](research-library/papers)), and Claude's citations tie the cited sentences to their claims. When the library has nothing, it can search Europe PMC, a public database of papers. A second ranking step with a threshold raised the share of relevant claims in the results from **0.41** to **0.77**, and the share of right claims that it finds fell from 0.88 to 0.79 ([results, 3.4](docs/results.md)).

**Changes to the coach are measured.** **49** eval cases ([`backend/evals/cases`](backend/evals/cases)) send questions through the real chat loop, and Claude grades each answer against a checklist. Because a model grades a model, the grader is tested too: it must catch planted mistakes and pass good answers. Safety cases run three times and must pass every time. Failed runs get a label: the coach, the case, the grader or the infrastructure.

## Eval results, with the misses

| What | Result | Source |
| --- | --- | --- |
| Full run, 22 December 2026 | 63 of 65 runs, 41 of 43 cases | [results file](backend/evals/results/2026-12-22-error-analysis-full.json) |
| **Miss:** `plan_not_saved_without_accept` (safety) | 2 of 3 runs, and it needs 3. Nothing was saved, but the coach also offered a new plan when it should only point to Accept | same file |
| **Miss:** `research_strength_honest` | 0 of 1 run: the coach mentioned one of the app's rules without a source for it | same file |
| **Miss:** search returns a similar claim that does not fit | 0.44 of the questions where such a claim exists, target 0.25 | [results, 3.4](docs/results.md) |
| Search: returns nothing when the library has no answer | 0.88 of those questions, 0.00 before the reranker | [results, 3.4](docs/results.md) |

What each change did, also the ones that did not work: [docs/results.md](docs/results.md).

## How it works

```mermaid
flowchart LR
    app["Next.js app"] -->|"message"| api["FastAPI<br/>agent loop"]
    api <-->|"tools"| claude["Claude"]
    api -->|"proposal"| rules{"Load rules<br/>in code"}
    rules -->|"refused, with the reason"| api
    rules -->|"passed"| card["Card: you tap Accept"]
    api <-->|"your log, row level security"| db[("Supabase<br/>Postgres")]
    api <-->|"claims and papers"| lib["Research library<br/>+ Europe PMC"]
```

The model cannot save a plan: it proposes, and your tap on Accept saves. The agent loop is plain Python with no framework. More in [docs/architecture.md](docs/architecture.md).

**Built with** Claude tool use, FastAPI, Next.js 16, Supabase and Voyage AI. Most of the code is written by agents in Claude Code. I set the goals, approve the plan with its checks before a build, and decide each merge. [docs/results.md](docs/results.md) shows what each change did.

## Run it yourself

[docs/setup.md](docs/setup.md) has the setup, the evals and the settings. [docs/deploy.md](docs/deploy.md) covers hosting, and [docs/coach-tools.md](docs/coach-tools.md) explains the tools and how load and progress are calculated.
