# Evidence and Verification Harness Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Every agent claim in cost reviews and project checklists cites a source the portal can open; portal code checks the source exists, one economy model call checks it supports the claim, and checklist rows are approved only on supported evidence or a person's sign-off.

**Architecture:** One small evidence module (citation type, mechanical resolver) and one verifier module (batched economy model call with cache and a monthly cap) used by the existing cost review and checklist features. Results live inside the records those features already store. Staleness is computed when an output is opened (compare the stored source hash with the current one), so no sync or document hooks are added.

**Tech Stack:** Node 22, TypeScript, node:test, SQLite / DynamoDB repositories, React JSX, Playwright UI smoke.

**Spec:** `docs/superpowers/specs/2026-12-10-evidence-verification-design.md`

## Global Constraints

- Ponytail: smallest complete change; reuse existing helpers (`git` in server/git.ts, `repoRefDir`, `splitPassages`, `convertToMarkdown`, `restoreFile`, `selectAssistantModel`/`generateAssistantAnswer`, `redactSecrets`, `createInboxItem`, `getBudgetRepository().record`, `getSetting`/`setSetting`). No new tables except one column; no new dependencies.
- Acceptable sources: repo file and lines at a commit, Knowledge document section, attached file line range, run tool call recorded by the portal, a person's sign-off (portal UI only).
- Statuses (exact strings): `supported`, `partly`, `unsupported`, `source missing`, `no citation`, `signed off`, `stale`, `not verified`.
- Excerpt cap 1,500 characters per citation; claims sent to the model capped at 40 per call; every excerpt passes `redactSecrets` before it is shown or sent.
- Model calls only on a person's click (a generation, a Verify, a Re-check), on that person's subscription via `selectAssistantModel`; none in the background. No subscription → `not verified` with reason "No Claude or Codex subscription sign-in".
- Cache key: sha256 of claim text + excerpts + model id + `VERIFIER_PROMPT_VERSION`.
- Monthly verifier call cap per project, default 200, setting key `evidence.cap.<projectId>`; count key `evidence.calls.<projectId>.<YYYY-MM>`.
- Policy "mixed": checklist rows `unsupported`/`partly`/`source missing`/`no citation` are sent back (max 2 rounds) then go to a person; findings are flagged only.
- Sign-off by project editors/owners/admins; may override `unsupported`; verdict stays visible. Rows approved before this change show "approved before verification".
- `npm run qa` per commit; tests never weakened; no network in tests; new test files in `test/test-map.json`; commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

## Rulings (plan-level decisions the spec left open)

- R1: Agents cannot know run event ids. A `run` citation names the **command** it ran; the portal finds the matching `tool-start` in the same run (exact match after trimming) and the next `tool-end` with the same `toolName`, and stores the event id. Cost if wrong: an agent that paraphrases the command gets `source missing`.
- R2: A `repo` citation carries the commit the agent read (`git rev-parse HEAD` in its checkout, asked for in the prompt). Missing commit in the reference clone → `source missing` "commit not in the portal's copy; sync the repository". No fetch in v1 (spec said "after one fetch"; a fetch needs credential plumbing). Cost if wrong: valid claims marked missing until a sync.
- R3: Knowledge documents have no updated time; staleness compares a sha256 of the excerpt stored at verification with the current excerpt, for every kind, when the output is opened.
- R4: Escalation uses Inbox type `blocked` with `payload.kind: 'checklist-unverified'` (no new type, no CHECK migration).
- R5: Verifier usage is recorded with `getBudgetRepository().record` at `cost_usd: 0`, provider `verifier`, model id, so call counts show in usage.
- R6: The monthly counter is read-modify-write through `setSetting`; concurrent clicks may undercount (shortcut comment in code).

## Review Focus

1. A citation path with `..`, an absolute path, or a symlink out of the repo → `source missing`, never a file outside the clone. (Task 1 test)
2. Model reply that is not JSON, has extra/missing claim ids, or an unknown status → those claims `not verified`, never `supported`. (Task 2 test)
3. A cost review version verified, then the repo changes → opening it shows `stale` without any model call. (Task 3 test)
4. A person approves a checklist row with an `unsupported` verdict without ticking sign-off → 400; with sign-off → approved, verdict kept. (Task 5 test)
5. An old Kiro runner image (no tool fields) → run citations to its runs are `source missing`, nothing throws. (Task 4 test)

---

### Task 1: Citations and the mechanical resolver

**Files:**
- Create: `server/evidence.ts`
- Test: `test/evidence.test.ts`
- Modify: `test/test-map.json` (new module `evidence`: sources `server/evidence.ts`, `server/evidence-verify.ts`; tests `test/evidence.test.ts`, `test/evidence-verify.test.ts`)

**Interfaces:**
- Produces:
  - `type Citation = { kind: 'repo'; repo: string; path: string; lines: [number, number]; commit: string } | { kind: 'doc'; doc: string; section: string } | { kind: 'attachment'; name: string; lines: [number, number] } | { kind: 'run'; command: string } | { kind: 'person'; by: string; at: string; statement: string }`
  - `parseCitation(v: unknown, where: string): Citation` — throws with `where` in the message; `person` from agent input is rejected (`parseCitation(v, where, { allowPerson: false })` default).
  - `interface ResolveContext { projectId: string; projectSlug: string; runId?: string; attachmentIds?: string[] }`
  - `type Resolved = { ok: true; excerpt: string; hash: string; ref: string } | { ok: false; reason: string }` (`ref` is the stored, resolved form, e.g. `repo@sha:path:10-20`, `doc:<docId>#<section>`, `run:<runId>#<eventId>`)
  - `resolveCitation(c: Citation, ctx: ResolveContext): Promise<Resolved>`
  - `EXCERPT_CHARS = 1500`

- [ ] **Step 1: Write failing tests** in `test/evidence.test.ts` (temp git repo via `execFileSync('git', …)` as in test/runner-finalize.test.ts; project under `config.dataDir/projects/<slug>/repos/<name>`):
  - `parseCitation rejects unknown kinds, bad line ranges and agent-written person citations`
  - `repo citation returns the lines at that commit, capped at 1500 chars and scrubbed` — assert excerpt equals lines 2-3 of a committed file, a fake `AKIAABCDEFGHIJKLMNOP` in the file is not in the excerpt, `hash` is 64 hex chars.
  - `repo citation with a commit the clone lacks is source missing with "sync the repository"`
  - `repo citation with ../ or an absolute path is source missing` (Review Focus 1)
  - `doc citation resolves by id prefix in the staged name and section heading` — doc markdown `# A\n…\n## Costs\nNAT is 40%`; citation `{doc:'design-1a2b3c.md', section:'Costs'}` → excerpt contains `NAT is 40%`; unknown section → `source missing`.
  - `attachment citation returns converted text lines`
  - `run citation pairs the command with the next tool-end of the same tool` — append events with `getSessionsRepository().appendRunEvent`; assert excerpt contains command and output, `ref` is `run:<runId>#<id>`; a command not in the run → `source missing`.
- [ ] **Step 2: Run** `npm run test:file -- test/evidence.test.ts` — Expected: FAIL (module not found).
- [ ] **Step 3: Implement** `server/evidence.ts`. Repo: `git cat-file -e <sha>^{commit}` then `git show <sha>:<path>` in `repoRefDir`; reject paths that are absolute or normalise outside. Doc: match the 6-char id prefix after the last `-` in the staged name (or a full id) against `getKnowledgeRepository().listDocs(projectId)`, read via `restoreFile` + `readFileSync`, pick passages from `splitPassages` whose `heading` equals the section (case-insensitive) and join them. Attachment: `convertToMarkdown` of the attachment with that `original_name` among `attachmentIds`. Run: `listRunEvents(runId, 20000)`. Every excerpt: `redactSecrets`, slice to `EXCERPT_CHARS`, `hash = sha256(excerpt)`.
- [ ] **Step 4: Run** the test file — Expected: PASS.
- [ ] **Step 5: Commit** `feat(evidence): citations and the mechanical resolver`.

### Task 2: The verifier

**Files:**
- Create: `server/evidence-verify.ts`
- Test: `test/evidence-verify.test.ts`

**Interfaces:**
- Consumes: Task 1 `Citation`, `resolveCitation`, `ResolveContext`.
- Produces:
  - `type VerificationStatus = 'supported' | 'partly' | 'unsupported' | 'source missing' | 'no citation' | 'signed off' | 'stale' | 'not verified'`
  - `interface Verification { status: VerificationStatus; reason: string; checkedAt: string; key: string; sources: Array<{ ref: string; hash: string }> }`
  - `interface Claim { id: string; text: string; citations: Citation[] }`
  - `verifyClaims(claims: Claim[], ctx: ResolveContext & { userId: string; previous?: Record<string, Verification> }): Promise<Record<string, Verification>>`
  - `checkStale(v: Verification, citations: Citation[], ctx: ResolveContext): Promise<Verification>` — re-resolves, returns `{...v, status:'stale'}` when any hash differs or a source is now missing; no model call.
  - `VERIFIER_PROMPT_VERSION = 1`, `DEFAULT_MONTHLY_CAP = 200`

- [ ] **Step 1: Write failing tests** (stub the model with `setAssistantGenerationForTest`, stub `selectAssistantModel` by giving the test user a subscription credential or export a `setVerifierModelForTest`):
  - `claims with no citations are "no citation" and claims with a missing source are "source missing", and neither reaches the model` — assert stub called once with only the resolvable claims.
  - `one model call for up to 40 claims, two for 41`
  - `maps the JSON reply to statuses` — reply `{"c1":{"status":"supported","reason":"…"},"c2":{"status":"partly","reason":"…"}}`.
  - `bad replies leave claims "not verified"` — non-JSON, missing id, unknown status (Review Focus 2).
  - `unchanged claim with the same key is not sent again` — pass `previous`; stub not called.
  - `no subscription → "not verified" with the reason`; `over the monthly cap → "not verified" "Monthly verification limit reached (200)"`, no model call.
  - `records one usage row per model call with cost 0 and provider verifier`
  - `checkStale marks stale when the source changed, without a model call`
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Prompt (system): judge only from the given excerpts; reply with one JSON object keyed by claim id, each `{status: supported|partly|unsupported, reason: one line}`. Parse the last `{…}` block; anything else → `not verified`. 60 s abort timeout. Increment the counter after each call (shortcut comment, R6).
- [ ] **Step 4: Run** — Expected: PASS.
- [ ] **Step 5: Commit** `feat(evidence): batched verifier with cache and monthly cap`.

### Task 3: Cost reviews cite and verify

**Files:**
- Modify: `server/cost-review-spec.ts` (`sources()` ~L200, `CostReviewSource` L53, `COST_REVIEW_FORMAT` L468, prompt L525-547, `costReviewMarkdown` L585-637)
- Modify: `server/cost-reviews.ts` (`processCostReviewOutput` L547, routes L598-790)
- Modify: `server/repositories/cost-reviews-data.ts`, `-sqlite.ts`, `-dynamodb.ts`, `server/db.ts` (migration: `ALTER TABLE cost_review_versions ADD COLUMN verification TEXT`)
- Modify: `web/src/components/CostReviewPanel.jsx` (`Sources` L16-26), `web/src/styles/cost-review.css`
- Test: `test/cost-review-spec.test.ts`, `test/cost-reviews.test.ts`, `test/ui/smoke.ts`
- Docs: `docs/requirements-spec.md` new §2.24 Evidence and verification (EVID) rows EVID-1..4; FR-COST-4/7 updated; `docs/user-guide.md` cost review section.

**Interfaces:**
- Consumes: Tasks 1-2.
- Produces: `CostReviewSource = { kind: 'doc'|'file'|'aws'|'cost-explorer'; ref: string } | Citation` (legacy shape still valid, counts as `no citation`); version record field `verification: Record<findingId, Verification> | null`; repository `setVersionVerification(reviewId: string, version: number, v: Record<string, Verification>): Promise<void>`; route `POST /api/projects/:id/cost-reviews/:rid/versions/:v/verify` (editors; 409 while generating); `GET …/versions/:v` returns `verification` with stale applied.

- [ ] **Step 1: Failing tests:** spec accepts each `Citation` kind in `sources` and rejects `person`; legacy `{kind,ref}` still valid; prompt text contains `git rev-parse HEAD` and the citation shapes; after `processCostReviewOutput` the version has `verification` for each finding (stubbed model) and the generating user's subscription is used; verify route 403 for viewers; GET after a repo commit changes the cited file returns `stale` with no model call (Review Focus 3); Markdown export prints each finding's status and reason; smoke: a finding shows a badge "Unsupported" with its reason.
- [ ] **Step 2: Run** the three test files — Expected: FAIL.
- [ ] **Step 3: Implement.** Claim per finding: `text = title + ". " + why`; ctx `runId` = the version's `run_id`, `attachmentIds` = review's kept attachments. Verify after storing a generated version (the generating user clicked), and on the verify route. Viewer: a badge per finding (status text + reason on hover/expand) and each source shown as its resolved `ref`.
- [ ] **Step 4: Run** — Expected: PASS; then `npm run qa`.
- [ ] **Step 5: Commit** `feat(cost-reviews): findings cite sources and are verified`.

### Task 4: Kiro on AgentCore records tool input and output

**Files:**
- Modify: `kiro-runner/src/run.ts` (`SessionUpdatePayload` L266, switch L618-620, `acp_frame` logging L591-601)
- Modify: `server/agent/kiro-agentcore.ts` (SSE type L100, `case 'tool'` L928-937)
- Test: `test/kiro-agentcore.test.ts` (tool mapping ~L269-294), `test/kiro-runner-tools.test.ts` (new, map in module `kiro-runner`)

**Interfaces:**
- Produces: runner SSE events `{type:'tool', name, toolCallId, input}` on `tool_call` (input = `JSON.stringify(parseRawInput(rawInput))`) and `{type:'tool-done', toolCallId, name, output}` on `tool_call_update` with `status === 'completed' | 'failed'` (output from `rawOutput`, else text of `content`, sliced to 1000). Portal emits `tool-start {toolCallId, toolName, toolInput}` and `tool-end {toolCallId, toolName, status, output}`; an event without these fields keeps today's behaviour (empty input and output).

- [ ] **Step 1: Failing tests:** runner maps a fake ACP `tool_call` + `tool_call_update` pair (use test/fake-kiro.mjs pattern) to the two events; output over 1000 chars is cut; portal stores `tool-start` with the command and a single `tool-end` with the output; an old-format `{type:'tool', name}` still yields today's empty pair (Review Focus 5).
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Add `KIRO_LOG_TOOL_FRAMES=1` to widen the existing `acp_frame` log to every `tool_call`/`tool_call_update` (for the live check that kiro-cli fills output). Note in the runner README: needs a kiro-runner redeploy.
- [ ] **Step 4: Run** — Expected: PASS; `npm run qa`.
- [ ] **Step 5: Commit** `feat(kiro-runner): forward tool input and output`.

### Task 5: Checklist kinds, owner, citations and sign-off

**Files:**
- Modify: `server/project-checklist-analysis.ts` (`ChecklistItem` L8-13, `checklistMarkdown` L144)
- Modify: `server/project-checklists.ts` (`editChecklist` L71-94, routes L110)
- Modify: `web/src/pages/hub/ProjectChecklists.jsx`, `web/src/styles/project-checklists.css`
- Test: `test/project-checklists.test.ts`, `test/web-project-checklists.test.ts`
- Docs: EVID-5 in §2.24; `docs/project-checklists.md`.

**Interfaces:**
- Produces: `ChecklistItem` gains `kind: 'setup'|'build'|'deployment'|'security'|'third_party'|'golive'`, `owner?: 'team'|'client'|'vendor'`, `waitingFor?: string` (≤500), `needCitations?: Citation[]` (why it is needed), `doneCitations?: Citation[]` (evidence it is done), `verification?: { need?: Verification; done?: Verification }`, `signedOff?: { by: string; at: string; statement: string }` (server-set only). Route `POST /api/projects/:id/checklists/items/:itemId/verify` (editors; runs `verifyClaims` on the row's two claims, saves). PUT accepts `signOff: { itemId, statement }[]`.

- [ ] **Step 1: Failing tests:** new kinds and fields round-trip; agent-style `person` citations rejected; setting `status:'approved'` on a row whose `done` verification is not `supported` → 400 "Needs supported evidence or a sign-off" (Review Focus 4); with `signOff` for that row → approved, `signedOff.by` = editor, verification kept; viewer cannot sign off (403); an approved row with no verification and no sign-off is returned with `legacyApproved: true`; Markdown export lists all six kinds with owner, waiting-for and status; web: kind select has six options, owner and waiting-for fields render, "Sign off" button only for editors.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Keep the 280 KB document cap; `legacyApproved` is computed on read, not stored. Stale applied on GET via `checkStale`.
- [ ] **Step 4: Run** — Expected: PASS; `npm run qa`.
- [ ] **Step 5: Commit** `feat(checklists): lifecycle kinds, owners, citations and sign-off`.

### Task 6: Lifecycle checklist generated by an agent, with send-back

**Files:**
- Create: `server/checklist-generation.ts`
- Modify: `server/project-checklists.ts` (route), `server/review-lifecycle.ts` (`handleArtifactLifecycle` L315-395: dispatch for checklist generation sessions), `web/src/pages/hub/ProjectChecklists.jsx` ("Generate lifecycle checklist" button, status line)
- Test: `test/checklist-generation.test.ts` (map in module `project-checklists`)
- Docs: EVID-6 in §2.24; user guide.

**Interfaces:**
- Consumes: Tasks 1, 2, 5; `startReviewRun`-style start (cost-reviews.ts L321-379 pattern), `appendWorkflowEvent` + `continueWithQueuedMessages` (driver.ts L141), `createInboxItem`.
- Produces: `POST /api/projects/:id/checklists/lifecycle` (editors; body `{repoIds, docIds, attachmentIds}`; 409 while one runs) starting a single-run session with `max_iterations: 3`; the agent writes `checklist-rows.json` (`{rows:[{kind, category, requirement, owner, waitingFor?, needCitations}]}`); `processChecklistGeneration(workflowId, runId, workDir)`; settings key `checklist.generation.<projectId>` = `{workflowId, round}`.

- [ ] **Step 1: Failing tests** (stub run starter and model): valid rows are merged into the checklist with `verification.need`; rows not `supported` trigger one follow-up turn listing their ids and reasons (assert a `human` workflow event and `continueWithQueuedMessages` called); after round 2 the remaining rows are kept as `pending` with their verdict and one Inbox item `blocked` / `checklist-unverified` is created; a session that cannot take another turn sends them straight to the Inbox; duplicate requirements (same kind+category+requirement) are not added twice.
- [ ] **Step 2: Run** — Expected: FAIL.
- [ ] **Step 3: Implement.** Prompt: produce rows for the six kinds from the repos, Knowledge documents and attachments; every row's `needCitations` uses the citation shapes; third-party rows name who must act. Merge reuses `stableId`.
- [ ] **Step 4: Run** — Expected: PASS; `npm run qa`.
- [ ] **Step 5: Commit** `feat(checklists): agent-generated lifecycle checklist with send-back`.

---

After Task 6: `npm run qa:full`, then the whole-branch review.
