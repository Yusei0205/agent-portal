---
name: deliver
description: "The development harness for this repository: implement, fresh-context review and fix, independent QA, live proof, PR, green CI, merge with the evidence in the PR. Use when asked to build and ship a change end to end, or to take a change from working tree to merged."
---

# Deliver a change

Implementation makes it work, review makes it good, an independent tester proves it, and nothing merges without that proof. Each role runs in its own context so no step grades its own work.

| Step | Who | Done when |
|---|---|---|
| 1. Implement | you, with the `implement` skill | change committed on a feature branch, `npm run qa` not FAIL |
| 2. Review and fix | the `reviewer` agent (fresh context) | its fixes committed; its report has a "Needs a person" section |
| 3. Independent QA | the `qa-tester` agent, full mode | `qa/report.md` is PASS or PASS WITH GAPS for the current HEAD |
| 4. Live proof | you | the behaviour shown in the real environment (portal running, real flow), evidence kept; for a visible change, a proof recording (see below) |
| 5. PR | you | pushed, PR into `main_v3` with the evidence below |
| 6. CI | GitHub | every required check green on the PR head |
| 7. Merge | you | only after 3, 4 and 6 on the same commit; the merge gate hook enforces 3 and 6 |

## Rules

- Spawn the reviewer with: the fixed point (`origin/main_v3` unless told otherwise), the task text, and "Do not spawn agents or invoke /code-review: perform this review directly."
- If the reviewer's "Needs a person" is not "none", stop before the PR and ask the user, with options and a recommendation.
- After the reviewer commits, run step 3 again on the new HEAD; earlier QA does not cover later commits.
- A failure that passes on re-run is flaky: report it with both results; fix its cause when it is in scope.
- Never push to `main` or `main_v3`, never skip hooks, never loosen a test.
- Missing proof means the change is **incomplete / unverified**. Say so and list what remains.

## Proof recording (step 4, for a change with visible behaviour)

A short video of the finished change working in the real portal, with the test steps on screen, so a reviewer or QA person can see what was built or fixed without a walkthrough.

1. Write `proof/<name>.proof.ts` by copying `proof/example.proof.ts`: one `p.step(...)` per thing to show, each asserting what it shows, and `p.regressionWalk([...])` over the neighbouring pages at the end.
2. `npm run proof -- <name>` records the branch (`qa/proof/<name>/after.webm`); for a fix also run `npm run proof -- <name> --before` (the same script against `origin/main_v3`, which should fail its steps there). `proof.md` in the same folder lists the steps and results.
3. Put the folder and its verdict in the PR body's "Live" line. Commit the script, not the clip (`qa/` is gitignored).

Expected for a visible change, optional for the rest. `npm run qa` and `npm run qa:full` never run it and never require it. A failing `after` run is a failed proof: fix the change or the script, do not drop the step.

## PR body

```
## What and why
## Verification
- QA: <verdict> at <commit> (qa/report.md)
- Live: <what was exercised, where, result, evidence location>
- Review: <fixes per axis; "Needs a person": none or the decisions taken>
## Not verified
```

End the PR body with the attribution line from the system reminder.
