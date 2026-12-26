---
name: verify-portal
description: Run this repository's tests and report the truth about them (FAIL, PASS WITH GAPS or PASS, with every issue). Use to check a change, before a commit, push or merge, or when asked for a test or QA report.
---

# Verify the portal

Your job is a true result, not a green one. A missed bug can become a security hole or a financial loss, so when in doubt, report it.

## Pick the mode
- `npm run qa`: typecheck, test map, affected tests. For each commit while working.
- `npm run qa:full`: every step in CLAUDE.md (including the E2E specs) plus the dependency audit. Before push or merge, after a change to a shared core file, or when asked.
- Add `--base <ref>` (after `--`) when the branch is not compared with `origin/main_v3`.

## Checklist PR verification

Run `npm run verify:checklist` for changes to checklist review or persistence. Use a dedicated checkout with the repository's Node dependencies and Playwright Chromium installed. Run one UI smoke process at a time in the checkout.

- **Feature map.** Open the seeded project's Setup → Checklists (`/#/p/<projectId>/setup/checklists`). Add a requirement named “Release verification”, set Review status to approved, enter review notes, and save. After browser reload, the row must retain the approval, notes and reviewer attribution. The UI lives in `web/src/pages/hub/ProjectChecklists.jsx` and the save path is in `server/project-checklists.ts`.
- **Evidence.** Read `verification.json` in the directory printed by the command. Include its commit, expected and observed behavior, and available artifacts in the PR. A report with a null commit is local feedback. Repeat from a clean checkout of the PR head before handoff. The same scenario runs in the normal UI smoke suite in CI. In a portal session, set `PORTAL_VERIFICATION_OUTPUT_DIR` to an output folder in the session work directory, outside the source checkout. The project dashboard reads `verification.json` and its screenshot from the same run once the portal collects those files.
- **Handoff.** Resolve routine failures and review findings within scope, then verify the latest PR head and check required CI there. Escalate a product or permission decision, a protected change, or a blocker that remains after the allowed retries. Include the decision, options, recommendation, and evidence. Send one merge summary after CI and review are complete.

## E2E artifacts

Each scenario writes `qa/e2e/<scenario>/run.json` (verdict, commit, golden mismatches), `transcript.md`, `trace.zip` and screenshots. For a failing scenario read `run.json` first. A golden mismatch is an issue until a person or the task accepts the diff; never accept it yourself.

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
