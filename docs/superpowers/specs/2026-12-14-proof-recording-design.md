# Proof recordings: a video of a finished change being tested

Date: 2026-12-14. Status: awaiting approval.

## Intent and why

When a feature or fix is finished, the person who built it should be able to hand reviewers and QA a short video
that shows the change working in the real portal, with the test steps written on screen. Nobody has to be walked
through it. The video is evidence that the author knows what was changed and that the neighbouring pages still work.

## Goals

- `npm run proof -- <name>` runs one proof script against the real built portal and records a video of it.
- One proof script per change, written when the change is done (by the developer, or by Claude as the last part of
  delivering a change). It is committed with the change so anyone can replay it.
- Before/after: the same script run against `origin/main_v3` gives a "before" clip showing the bug or the missing
  feature; run on the branch it gives the "after" clip.
- Captions on screen name each step ("1. Send /clear", "2. Earlier messages are hidden").
- The script ends with a short walk through neighbouring pages and asserts they load without errors. This is the
  "did not break other functionality" evidence.
- Output in `qa/proof/<name>/`: `after.webm`, optional `before.webm`, `proof.md` (steps, result, commit, date).
- The `deliver` skill's "Live proof" step says to produce this clip for a change that has a visible behaviour and
  to link it from the PR body.

## Non-goals

- Recording the UI smoke suite or the `web-*` component tests. Those stay as they are.
- `npm run qa` and `npm run qa:full` do **not** run proof scripts and do **not** require a clip. Missing proof never
  makes them fail.
- Uploading to a hosting service. Clips are local files; CI upload is not part of the first version (see Left to the builder).

## Anti-goals

- A proof that records but asserts nothing. A script that cannot fail is not evidence: each step asserts what it shows,
  and a failed assertion fails the run (the clip is still saved, marked FAILED in `proof.md`).
- Anything that changes how existing tests run or pass.

## Constraints

- Uses Playwright's built-in video recording (already a dependency); no new packages.
- Starts the portal the way `test/ui/smoke.ts` does (built `dist/server.mjs`, temp data directory, setup and login
  through the API). That code is moved into a small shared helper so the smoke suite and proof scripts use one copy;
  the smoke suite's behaviour must not change.
- No network use: external services are stubbed, as the tests rule requires.
- `qa/` is already gitignored, so clips never get committed. Proof scripts live in `proof/` and are committed.
- New test files go in `test/test-map.json`. The helper's own test does too.

## Approaches considered

- **A. A proof script per change (chosen).** Real portal, scripted steps, captions, before/after, regression walk. Costs one
  small script per change; reproducible and replayable.
- B. Tag existing tests as proof. Cheaper, but those tests use mocked components, so they show nothing real.
- C. Drive the browser ad hoc and record, with no committed script. No writing cost, but not reproducible and
  no before/after.

Chosen by the requester: A, with `qa:full` not requiring a clip.

## Design

- `scripts/proof.mjs` (the `npm run proof` command). Arguments: `<name>` (runs `proof/<name>.proof.ts`),
  `--before` (builds and runs against a temporary worktree of `origin/main_v3`, saved as `before.webm`),
  `--out <dir>`. It builds the portal, runs the script, collects the video and writes `proof.md`.
- `test/ui/portal-harness.ts`: start and stop the portal on a temp data directory and port, setup and login helpers,
  `apiPost`. Extracted from `smoke.ts`.
- `proof/lib.ts`: what a proof script uses. `proof.step('Send /clear', async (page) => { ... })` shows a caption bar
  over the page, runs the step, and records pass/fail and timing for `proof.md`. `proof.regressionWalk([...paths])`
  visits pages, asserts no page error or console error, and captions each. Slow, visible cursor movement so a
  viewer can follow.
- `proof/_example.proof.ts`: one worked example, so the next script is a copy of it.
- A test (`test/proof-lib.test.ts`) for the parts that are logic: the `proof.md` writer and the step runner's
  pass/fail handling, with no browser needed.
- `.claude/skills/deliver/SKILL.md` step 4 gains: for a change with visible behaviour, write the proof script, run it
  (and `--before` for a fix), keep the clip, and put its path in the PR body's Live line. `CLAUDE.md` gets two lines
  pointing at `npm run proof`.

## Left to the builder

- Video size and speed settings (start with 1280x720; slow the cursor, not the page).
- Whether `--before` uses a git worktree or a stash; a worktree is preferred so the working tree is untouched.
- Backend-only changes: a captioned page showing the API call and response is the suggested clip; the exact layout is the builder's call.
- Uploading clips as a CI artifact on pull requests: a possible follow-up, deliberately left out of version one.
