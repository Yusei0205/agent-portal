# Proof Recordings Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** `npm run proof -- <name>` runs a committed per-change script against the real built portal and records a captioned video (before and after) with a written step log.

**Architecture:** The portal start-up and API helpers in `test/ui/smoke.ts` move to `test/ui/portal-harness.ts`, shared by the smoke suite and proof scripts. `proof/lib.ts` holds the pure logic (step runner, regression walk, report writer) and the Playwright layer (video, captions, visible cursor). `scripts/proof.mjs` builds, runs the script and, for `--before`, does the same inside a temporary worktree of `origin/main_v3`.

**Tech Stack:** Node 22, TypeScript through `tsx`, Playwright (already a dependency, built-in `recordVideo`), `node:test`.

**Spec:** `docs/superpowers/specs/2026-12-14-proof-recording-design.md`

## Global Constraints

- No new dependencies.
- `npm run qa` and `npm run qa:full` do not run proof scripts and never require a clip. The smoke suite's behaviour and section results must not change.
- Proof scripts live in `proof/` and are committed. Clips and logs go to `qa/proof/<name>/` (`qa/` is already gitignored).
- Video 1280x720. Slow the cursor, never the page.
- A test must not use the network. New test files go into `test/test-map.json` under a module (the new `proof-recording`).
- A failed step still saves the clip and the log. A proof that cannot fail is not evidence: each step asserts what it shows.
- Refinement of the spec: each run writes `<label>.webm` and `<label>.json`; `proof.md` is re-rendered from every `<label>.json` present, so before and after appear together.

## Review Focus

- Name `../x` or `a/b` passed to `npm run proof`: rejected with a message, nothing written outside `qa/proof/`.
- A step throws mid-script: the clip is saved, the log marks the step FAILED and later steps are not run, the exit code is non-zero for `after`.
- `--before` on a base that lacks the feature: steps fail as expected; the run exits 0 and the log says "reproduces the problem", and the temporary worktree is removed.
- Port already in use or a leftover portal process: the harness takes a free port and never reuses a stale one.
- A regression-walk page that returns a 5xx or throws a page error is reported with its path; a console warning alone is not a failure.

---

### Task 1: Shared portal harness

**Files:**
- Create: `test/ui/portal-harness.ts`, `test/portal-harness.test.ts`
- Modify: `test/ui/smoke.ts` (use the harness for start, stop, health wait, `apiPost`, cookie)

**Interfaces:**
- Produces:
  - `freePort(): Promise<number>`
  - `createApi(base: string, adminPassword: string): PortalApi` where `PortalApi = { post(path: string, body: unknown): Promise<any>; get(path: string): Promise<any>; cookie(): string }`. `post` keeps today's behaviour: JSON body, header `x-requested-with: agent-portal`, captures the session cookie, and on a 403 with `code: 'reauth_required'` confirms the password at `/api/auth/confirm` once, keeps both cookies and repeats.
  - `startPortal(o: { dataDir: string; port?: number; secret?: string; entry?: string; cwd?: string }): Promise<{ base: string; port: number; stop(): void; cleanup(): void }>`. Defaults: free port, the secret smoke.ts uses, `entry = 'dist/server.mjs'`, `cwd = process.cwd()`. It wipes and recreates `dataDir`, spawns the entry with env `DATA_DIR`, `PORTAL_SECRET_KEY`, `PORT`, `NODE_ENV=test`, and resolves once `GET /api/health` is ok (fails after 15 s with the server's last stderr lines in the message).

- [ ] **Step 1: Write failing tests** in `test/portal-harness.test.ts`, using a tiny stub server script written to a temp dir (listens on `PORT`, answers `/api/health`, and a `/api/needs-reauth` route that answers 403 `{code:'reauth_required'}` until `/api/auth/confirm` was posted, setting a cookie each time):
  - `startPortal resolves when health is ok and stop() ends the process` (after `stop()`, fetch to `base` rejects).
  - `startPortal rejects with the server's stderr when the entry exits early`.
  - `two portals started together get different ports` (assert `a.port !== b.port`).
  - `api.post confirms the password once on reauth_required and keeps both cookies` (assert the stub saw exactly one confirm and `api.cookie()` contains both cookie names).
- [ ] **Step 2:** Run `npm run test:file -- test/portal-harness.test.ts`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** the three exports in `test/ui/portal-harness.ts`, moving the logic from `smoke.ts` lines for `startServer`, `waitForServer`, `apiPost` and `sessionCookie` rather than rewriting it. `freePort` listens on port 0 and closes.
- [ ] **Step 4:** Run the test again. Expected: PASS.
- [ ] **Step 5: Switch `smoke.ts` over.** `startServer` calls `startPortal` with its `DATA_DIR`, `PORT` and `SECRET`; `apiPost`, `sessionCookie` reads and `waitForServer` use the harness; keep their names as thin wrappers so the 7,000 lines below do not change. Run `npm run typecheck` (expected: no errors) and `npm run test:ui`; expected: the same sections pass as on `main_v3` (record the pass count before starting this task and compare).
- [ ] **Step 6: Commit** the harness, its test and the `smoke.ts` change. Add `test/portal-harness.test.ts` to `test/test-map.json` in Task 6; until then `npm run qa` will report the map gap, which is fine on a branch commit.

### Task 2: Proof logic (pure)

**Files:**
- Create: `proof/lib.ts` (logic part), `test/proof-lib.test.ts`

**Interfaces:**
- Produces:
  - `isValidProofName(name: string): boolean` — true for `/^[a-z0-9][a-z0-9-]{0,60}$/`.
  - `type StepResult = { n: number; title: string; ok: boolean; ms: number; error?: string }`
  - `createStepRunner(caption: (text: string) => Promise<void>): { step(title: string, fn: () => Promise<void>): Promise<void>; results(): StepResult[]; failed(): boolean }`. `step` numbers from 1, calls `caption("N. title")`, times `fn`, records the result and rethrows on failure. Once a step failed, later `step` calls are not run and are recorded `ok: false, error: 'skipped after step N failed'`.
  - `type WalkEntry = { path: string; ok: boolean; problem?: string }`
  - `walkPages(visit: (path: string) => Promise<string | null>, paths: string[]): Promise<WalkEntry[]>` — `visit` returns a problem string or null; a throw becomes a problem; all paths are visited even after a problem.
  - `type ProofResult = { name: string; label: 'before' | 'after'; commit: string; startedAt: string; steps: StepResult[]; walk: WalkEntry[]; video: string }`
  - `renderProofMd(results: ProofResult[]): string` — Markdown with a heading `# Proof: <name>`, then per result a `## Before` / `## After` section: commit, date, a table of steps (number, title, PASS/FAIL, seconds, error), the walk table, the video file name. A `before` result with any failed step prints "Reproduces the problem (expected)"; an `after` result with any failure prints "FAILED".

- [ ] **Step 1: Write failing tests** in `test/proof-lib.test.ts`:
  - `isValidProofName` accepts `clear-view`, rejects `../x`, `a/b`, `-x`, `UPPER`, empty.
  - `step runner numbers steps, captions them and records timings`.
  - `a failing step is recorded, rethrown, and later steps are recorded as skipped without running` (second `fn` is a spy never called).
  - `walkPages visits every path and reports problems and throws`.
  - `renderProofMd marks an after run with a failed step FAILED, and a before run "Reproduces the problem"`, and contains both sections when given both.
- [ ] **Step 2:** Run `npm run test:file -- test/proof-lib.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** the five exports in `proof/lib.ts` (no Playwright import in this part, so the test needs no browser).
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 3: Recording layer

**Files:**
- Modify: `proof/lib.ts` (add the browser part), `tsconfig.json` (add `"proof/**/*.ts"` to `include`)
- Create: `test/proof-recording.test.ts`

**Interfaces:**
- Consumes: Task 1 `startPortal`, `createApi`; Task 2 everything.
- Produces:
  - `type Proof = { page: Page; base: string; api: PortalApi; step(title: string, fn: () => Promise<void>): Promise<void>; click(target: Locator): Promise<void>; type(target: Locator, text: string): Promise<void>; regressionWalk(paths: string[]): Promise<void> }`
  - `runProof(name: string, script: (p: Proof) => Promise<void>): Promise<void>` — the entry point of a proof script. Reads env `PROOF_OUT` (output folder), `PROOF_LABEL` (`before`|`after`, default `after`), `PROOF_COMMIT`, `PROOF_ENTRY_CWD` (folder holding the built portal, default cwd). Starts the portal on a free port with a temp data dir, sets up the admin through the API, launches headless Chromium with `recordVideo` 1280x720, injects the session cookie, then runs `script`. In `finally` it closes the context, moves the video to `<PROOF_OUT>/<label>.webm`, writes `<label>.json` (a `ProofResult`) and re-renders `proof.md` from all `*.json` there, stops the portal. Exit code: `1` when `label` is `after` and any step or walk failed; `0` otherwise.
  - Behaviour of the helpers: the caption is a fixed bar at the bottom of the page re-injected after each navigation (`addInitScript` plus `evaluate`); a visible cursor dot follows `page.mouse.move(x, y, { steps: 25 })`; `click` and `type` move the cursor to the element's centre first, pause 300 ms, then act; `regressionWalk` visits each path with `page.goto`, treats a `pageerror` or a same-origin 5xx response during the visit as the problem, and shows a caption "Still works: <path>".

- [ ] **Step 1: Write the failing test** `test/proof-recording.test.ts` (real Chromium, no portal): run a small script through `runProof` against a stub portal entry (reuse the stub-server idea from Task 1: serves a page with a button and a heading, and `/api/auth/setup`, `/api/auth/login`). Assert after the run: `<out>/after.webm` exists and is larger than 1 KB, `after.json` has two passed steps, `proof.md` contains `# Proof: stub`. A second test: a script whose step throws leaves `after.webm` and a json with `ok: false`, and `runProof` reports exit code 1 (give `runProof` an `exit` option defaulting to `process.exit` so the test can capture it).
- [ ] **Step 2:** Run it. Expected: FAIL (`runProof` missing). If it fails with "Executable doesn't exist", follow the CLAUDE.md "Browser tests in a sandbox" note.
- [ ] **Step 3: Implement** `runProof` and `Proof` in `proof/lib.ts`, built from Task 2's runner and walker and Task 1's harness.
- [ ] **Step 4:** Run the test. Expected: PASS. Then `npm run typecheck` (the `proof/` folder is now included). Expected: no errors.
- [ ] **Step 5: Commit.**

### Task 4: The `npm run proof` command

**Files:**
- Create: `scripts/proof.mjs`, `test/proof-command.test.ts`
- Modify: `package.json` (`"proof": "node scripts/proof.mjs"`)

**Interfaces:**
- Produces (exported for the test; the file also runs as a CLI):
  - `parseArgs(argv: string[]): { name: string; before: boolean; out?: string }` — throws `Error("invalid proof name: …")` when `isValidProofName` fails (import it from `proof/lib.ts` through `tsx`, or duplicate the one regex; prefer duplicating the one-line regex with a comment, so the script stays plain `.mjs`) and `Error("usage: npm run proof -- <name> [--before] [--out <dir>]")` when no name.
  - `planRun(args, ctx: { root: string; commit: string; baseRef: string }): { scriptPath: string; outDir: string; label: 'before' | 'after'; worktree: string | null; env: Record<string, string> }` — `outDir` defaults to `<root>/qa/proof/<name>`; for `--before`, `worktree` is a temp path and `env.PROOF_ENTRY_CWD` points to it; otherwise `worktree` is null.
- CLI flow: parse; check `proof/<name>.proof.ts` exists (else say which files exist); for `after`: `node scripts/build.mjs` then run the script with `node --disable-warning=ExperimentalWarning --import tsx <script>` and the planned env. For `before`: `git worktree add --detach <tmp> origin/main_v3`, symlink the repo's `node_modules` into it, copy `proof/` and `test/ui/portal-harness.ts` over it, run `node scripts/build.mjs` inside it, run the script with `PROOF_ENTRY_CWD` set, and always `git worktree remove --force <tmp>` in `finally`. Print the output folder and the verdict line. Exit code is the script's exit code.

- [ ] **Step 1: Write failing tests** in `test/proof-command.test.ts`: `parseArgs rejects ../x and a/b`; `parseArgs reads --before and --out`; `planRun for after has no worktree and writes to qa/proof/<name>`; `planRun for before sets a worktree path outside the repo and PROOF_LABEL=before`.
- [ ] **Step 2:** Run it. Expected: FAIL.
- [ ] **Step 3: Implement** `scripts/proof.mjs` as described, with the CLI part guarded by `import.meta.url === pathToFileURL(process.argv[1]).href`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5: Commit.**

### Task 5: Worked example, proven live

**Files:**
- Create: `proof/example.proof.ts`

A real, small proof the next author copies: log in, open Projects, create a project through the page, see it in the list, then walk Sessions, Knowledge and Settings. It is a worked example of the format, not a test of a particular fix.

- [ ] **Step 1: Write `proof/example.proof.ts`** with `runProof('example', async (p) => { ... })`, three `p.step(...)` calls (open the Projects page; create a project named "Proof demo"; the project appears in the list, asserted with `expect`-style `assert.ok` on the visible text) and one `p.regressionWalk(['/sessions', '/knowledge', '/settings'])`. Use the real page labels; read `smoke.ts` section 2 (Projects) for the selectors and routes.
- [ ] **Step 2: Run** `npm run proof -- example`. Expected: exit 0; `qa/proof/example/after.webm`, `after.json` and `proof.md` exist; watch the clip's frames (extract a few with `ffmpeg` from `imageio-ffmpeg` or by screenshotting in the script during development) to confirm captions and cursor are visible.
- [ ] **Step 3: Run** `npm run proof -- example --before`. Expected: exit 0; `before.webm` exists; `proof.md` now has both sections; `git worktree list` shows no leftover worktree.
- [ ] **Step 4: Break it on purpose** (change the expected project name in a throwaway copy of the script): `after` must exit 1, keep the clip and mark the step FAILED. Discard the copy.
- [ ] **Step 5: Commit** `proof/example.proof.ts`.

### Task 6: Wiring and docs

**Files:**
- Modify: `test/test-map.json`, `.claude/skills/deliver/SKILL.md`, `CLAUDE.md`, `test/repo-claude-skills.test.ts` only if it pins the deliver skill's text

- [ ] **Step 1: Test map.** Add a module `proof-recording` ("Proof recordings: a captioned video of a finished change") with sources `proof/**`, `scripts/proof.mjs`, `test/ui/portal-harness.ts` and tests `test/portal-harness.test.ts`, `test/proof-lib.test.ts`, `test/proof-recording.test.ts`, `test/proof-command.test.ts`, `smokeIds: []`. Run `npm run test:map:check`. Expected: pass.
- [ ] **Step 2: `deliver` skill, step 4 "Live proof".** Add: for a change with a visible behaviour, write `proof/<name>.proof.ts` (copy `proof/example.proof.ts`), run `npm run proof -- <name>` (and `--before` for a fix), keep `qa/proof/<name>/`, and put the folder path and the verdict in the PR body's Live line. State that it is expected for visible changes and optional for others, and that `qa:full` does not check for it.
- [ ] **Step 3: `CLAUDE.md`.** Two lines under the QA section: what `npm run proof` does and that a clip is never required for the tests to pass.
- [ ] **Step 4:** Run `npm run test:file -- test/repo-claude-skills.test.ts`. Expected: PASS (fix the skill text or the test's pin if it fails on the new wording).
- [ ] **Step 5: Full check.** Run `npm run qa:full` and read `qa/report.md`. Expected: PASS or PASS WITH GAPS with no new gaps from these changes. Commit and push.

---

## Self-review notes

- Spec coverage: command, before/after, captions, regression walk, outputs, `deliver` wiring, no `qa:full` requirement, shared harness, example, test-map: Tasks 1–6. CI upload is explicitly out.
- Type consistency: `PortalApi`, `ProofResult`, `StepResult`, `WalkEntry`, `Proof` are defined once in Tasks 1–3 and only referenced after. `renderProofMd` takes an array in Tasks 2, 3 and 5.
- The one deviation from the spec (a `<label>.json` per run so `proof.md` can show both) is listed under Global Constraints.
