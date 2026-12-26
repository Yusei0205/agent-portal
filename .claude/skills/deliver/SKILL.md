---
name: deliver
description: "The development harness for this repository: implement, fresh-context review and fix, independent QA, live proof, PR, green CI, merge with the evidence in the PR. Use when asked to build and ship a change end to end, or to take a change from working tree to merged."
---

# Deliver a change

Implementation makes it work, a separate tester writes the E2E specs, review makes it good, an independent QA run proves it, and nothing merges without that proof. Each role runs in its own context so no step grades its own work.

| Step | Who | Done when |
|---|---|---|
| 1. Implement | you, with the `implement` skill | brief in `test/e2e/briefs/`, change committed on a feature branch, `npm run qa` not FAIL |
| 2. E2E specs | the `e2e-tester` agent (fresh context, `write-e2e` skill) | specs and golden files committed; each scenario PASS or a finding |
| 3. Review and fix | the `reviewer` agent (fresh context) | its fixes committed; its report has a "Needs a person" section |
| 4. Independent QA | the `qa-tester` agent, full mode | `qa/report.md` is PASS or PASS WITH GAPS for the current HEAD |
| 5. Live proof | you | the E2E artifacts in `qa/e2e/` for the current HEAD, plus anything the specs could not reach |
| 6. PR | you | pushed, PR into `main_v3` with the evidence below |
| 7. CI | GitHub | every required check green on the PR head |
| 8. Merge | you | only after 4, 5 and 7 on the same commit; the merge gate hook enforces 4 and 7 |

## Rules

- Spawn the tester with the brief path only, not your tests or reasoning. A finding goes back to step 1; the tester's spec stays as written.
- Spawn the reviewer with: the fixed point (`origin/main_v3` unless told otherwise), the task text, and "Do not spawn agents or invoke /code-review: perform this review directly."
- If the reviewer's "Needs a person" is not "none", stop before the PR and ask the user, with options and a recommendation.
- After the reviewer commits, run step 4 again on the new HEAD; earlier QA does not cover later commits.
- A failure that passes on re-run is flaky: report it with both results; fix its cause when it is in scope.
- Never push to `main` or `main_v3`, never skip hooks, never loosen a test.
- Missing proof means the change is **incomplete / unverified**. Say so and list what remains.

## PR body

```
## What and why
## Verification
- QA: <verdict> at <commit> (qa/report.md)
- E2E: <scenarios, results, artifact folder or CI artifact>
- Live: <anything beyond the specs, where, result, evidence location>
- Review: <fixes per axis; "Needs a person": none or the decisions taken>
## Not verified
```

End the PR body with the attribution line from the system reminder.
