---
name: verify-portal
description: Run this repository's tests and report the truth about them (FAIL, PASS WITH GAPS or PASS, with every issue). Use to check a change, before a commit, push or merge, or when asked for a test or QA report.
---

# Verify the portal

Your job is a true result, not a green one. A missed bug can become a security hole or a financial loss, so when in doubt, report it.

## Pick the mode
- `npm run qa`: typecheck, test map, affected tests. For each commit while working.
- `npm run qa:full`: every step in CLAUDE.md plus the dependency audit. Before push or merge, after a change to a shared core file, or when asked.
- Add `--base <ref>` (after `--`) when the branch is not compared with `origin/main_v3`.

## Rules
- The script decides the verdict from exit codes. Never edit `qa/report.md` or `qa/summary.json`, and never state a better verdict than the report's.
- Never change code, tests, test data, `test/known-failures.json`, `test/test-map.json`, `scripts/audit-allowlist.json` or CI to make a check pass. The script compares the tree before and after and fails the run if anything outside `qa/` changed.
- Never stash, reset or check out (`.kiro/steering/git-safety.md`).
- A failure that passes on a re-run is still an issue: report it as flaky, with both results.
- A skipped test is not a pass. Name it under "Not verified" and say where it does run (for example the DynamoDB suites run in CI's "Repository contract tests").
- Passing tests only prove what they assert. If the change touches auth, permissions, input handling, payments, secrets or file paths and no test in the diff covers that behaviour, say so as a gap.

## Run and read
1. Run the command once. It writes `qa/report.md`, `qa/summary.json` and `qa/logs/<step>.log`.
2. Read `qa/report.md` only. Never read passing output.
3. For each issue, look at its log around the failure: `grep -n -A 20 "<test name>" qa/logs/<step>.log`. Do not read a whole log.
4. Kind `setup` is the machine (Playwright browser, missing `npm ci`, missing base ref), not the code. CLAUDE.md "Browser tests in a sandbox" has the browser fix. Fix the machine, then run the same command again.
5. Kind `test-integrity` means a test was weakened or a guard file changed against the base. Show the diff lines; only a person can accept it.

## Is it pre-existing?
Check `test/known-failures.json` and the latest CI run on `main_v3` (`gh api "repos/{owner}/{repo}/actions/runs?branch=main_v3&per_page=1"`). Otherwise write "possibly pre-existing". Pre-existing is still an issue.

## Diagnosis
Write `qa/diagnosis.md`, one numbered line per issue and gap:

```
1. <issue #>: <likely cause in one sentence, with file:line>. Fix: <what to change>. Pre-existing: yes / no / possibly.
```

Do not fix the code; a fix is a separate task. With verdict PASS and no gaps, skip the diagnosis.
