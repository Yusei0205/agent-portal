# Cost & Architecture Review Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Create › Cost review tab where an agent session reviews a project's AWS architecture and cost (from documents, repositories, workload input and optionally the AWS account) and the portal draws the result as an interactive isometric map with findings.

**Architecture:** A new `cost-reviews` module cloned from the Blueprints pattern (agent writes `cost-review.json` → server validates, derives totals/statuses, stores versions → React viewer draws it), with Knowledge staging from the generated-docs path. A new per-session `aws_access` setting makes the runner pass AWS keys only when asked.

**Tech Stack:** Node 22 + TypeScript (server, `node:test` via tsx), SQLite (`node:sqlite`) and DynamoDB repositories, React (JSX) + plain CSS, Playwright UI smoke.

**Spec:** `docs/superpowers/specs/2026-12-09-cost-architecture-review-design.md` (read it with this plan).

## Global Constraints

- Every commit: `npm run qa`; before pushing / PR: `npm run qa:full`. Never skip, delete or loosen a test; nothing into `test/known-failures.json` without the owner.
- No network in tests (stub AWS, runners, Cost Explorer).
- New test files go into `test/test-map.json` under their module.
- Agents never change AWS: FR-GUARD-1 is untouched.
- Spec JSON ≤ 300,000 chars; limits: components 60, connections 120, findings 40, assumptions 40, sources 10 per item, repos 8, docs 20, workload text 4000, name 120, summary 20,000.
- Costs are monthly USD ranges `{low, high}`, `0 ≤ low ≤ high`, finite; a component's `monthlyCost` is for the whole group (`count` items).
- Totals, statuses, `assumedCount` are derived by the server, never taken from the agent.
- `aws_access` defaults to `project` (today's behaviour) for every existing and new non-review session.
- Text says "estimates, not a quote" wherever totals are exported.
- Work happens in the clone `/Users/cytan/Desktop/Project/Sample/agent-portal` on branch `feat/cost-architecture-review` (base `origin/main_v3`).

## Review Focus

1. **Cloud runner can't leave files on this server** → the review must still be stored from the last ```json block of the final reply (pinned in Task 4: `processCostReviewOutput reads the reply's json block`).
2. **All chosen Knowledge documents are not ready yet** → create answers 400 "Add at least one source…" instead of starting an empty run (Task 4: `create refuses when no chosen document is ready`).
3. **The project's AWS account is removed between create and refresh with `useAwsAccount`** → refresh answers 400 with a pointer to Setup, nothing started (Task 4: `refresh with useAwsAccount after the account was removed is 400`).
4. **Agent text quoting an access key** → it is scrubbed in the stored version and the Markdown export (Task 2: `scrubs secrets in every text field`).
5. **Workload numbers like `"abc"`, `-1`, `1e309`** → 400 naming the field (Task 4: `create rejects bad workload numbers`).

---

### Task 1: Per-session AWS access

**Files:**
- Create: `server/agent/cloud-engine.ts`
- Modify: `server/agent/runner.ts:581-585` (use the helper), `server/agent/runner.ts:635` (gate `runnerAwsEnv`)
- Modify: `server/repositories/sessions.ts` (`WorkflowRecord.aws_access?: 'project' | 'none'`, accepted by `createWorkflow`), `server/repositories/sessions-sqlite.ts`, `server/repositories/sessions-dynamodb.ts`
- Modify: `server/db.ts` (migration: `ALTER TABLE p6_workflows ADD COLUMN aws_access TEXT NOT NULL DEFAULT 'project'`, in the same style as the other `p6_workflows` columns)
- Test: `test/session-aws-access.test.ts` (add to the `sessions` module in `test/test-map.json`)

**Interfaces:**
- Produces: `runsOnAgentCore(engine: string): boolean` (exact logic moved from runner.ts lines 581-585, reading the same `PORTAL_*_AGENTCORE_RUNTIME_ARN` env vars at call time); `awsEnvForWorkflow(wf: Pick<WorkflowRecord, 'project_id' | 'aws_access'>): Promise<Record<string,string> | null>` in `cloud-engine.ts`, returning `null` when `aws_access === 'none'`, else `projectAwsEnv(project_id)`.
- Produces: `WorkflowRecord.aws_access` stored and read back by both repositories; missing value reads as `'project'`.

- [ ] **Step 1: Write the failing tests** in `test/session-aws-access.test.ts`:
  - `runsOnAgentCore is true only for an engine whose runtime ARN is set` (set/unset `PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN`; `'demo'` always false).
  - `awsEnvForWorkflow returns null for aws_access none` (project with a default account, stubbed keys).
  - `awsEnvForWorkflow returns the project env for aws_access project` (equals `projectAwsEnv` result).
  - `a workflow created without aws_access reads back as project` and `aws_access none round-trips` — SQLite via `createTestServer` fixture and DynamoDB via the in-memory table used in `test/blueprints.test.ts`.
- [ ] **Step 2: Run** `npm run test:file -- test/session-aws-access.test.ts` → FAIL (module not found).
- [ ] **Step 3: Implement** the helper, the column + migration, both repositories, and in runner.ts replace line 635 with `agentRun.runnerAwsEnv = (await awsEnvForWorkflow(wf).catch(...)) ?? undefined` (keep the existing warning).
- [ ] **Step 4: Run** the new file, then `npm run test:file -- test/aws-env.test.ts` and the `sessions` module tests (`node scripts/test-affected.mjs --backend-only --module sessions`) → PASS.
- [ ] **Step 5: Commit** `feat(sessions): per-session aws_access, keys only when allowed`.

### Task 2: Review spec (text side)

**Files:**
- Create: `server/cost-review-spec.ts`
- Test: `test/cost-review-spec.test.ts` (new module `cost-reviews` in `test/test-map.json`, sources listed in Task 4)

**Interfaces:**
- Produces (all exported from `server/cost-review-spec.ts`):
  - `COST_REVIEW_FILE = 'cost-review.json'`, `COST_REVIEW_LIMITS` (values from Global Constraints), `LAYERS`, `CATEGORIES`, `SEVERITIES`, `EFFORTS`, `EVIDENCE`, `ASSUMPTION_SOURCES` as `const` arrays with the spec's enum values.
  - Types `CostReview` (the spec's JSON shape including `billedOther`), `DerivedCostReview = CostReview & { totals: { monthly: Range; saving: Range; billedOther: number }; statuses: Record<string, 'ok'|'optimise'|'saving'>; assumedCount: number }`; `dataSources.costExplorerCalls?: number` is set only by the server (Task 4), ignored if the agent writes it, `Range = { low: number; high: number }`.
  - `class CostReviewError extends Error`.
  - `validateCostReview(input: unknown): CostReview` — accepts an object or JSON string; keeps known fields only; throws `CostReviewError` with a message for people.
  - `deriveCostReview(r: CostReview): DerivedCostReview`.
  - `costReviewFromReply(reply: string): string | null` — last ```json block (same as `blueprintFromReply`).
  - `WorkloadInput = { text: string; numbers: Partial<Record<'users'|'requestsPerDay'|'peakMultiplier'|'storageGb'|'filesPerMonth'|'dataTransferGbPerMonth', number>> }`.
  - `composeCostReviewPrompt(o: { title: string; repos: PromptRepo[]; knowledge: boolean; workload: WorkloadInput; region: string; useAwsAccount: boolean; allowCostExplorer: boolean }): string`.
  - `costReviewMarkdown(r: DerivedCostReview, meta: { title: string; version: number; createdAt: string }): string`.

- [ ] **Step 1: Write failing tests** (a `fullReview()` fixture using every field):
  - `accepts a full review and drops unknown fields`.
  - `rejects`: duplicate component id; connection to unknown component; finding with unknown componentId; component with unknown assumptionId; `low > high`; negative or non-finite cost; unknown layer/category/severity/effort/evidence; `saving` on a non-cost finding; over each count limit; JSON > 300,000 chars; zero components (`"The review has no components"`). Each asserts `CostReviewError` and a message naming the field.
  - `scrubs secrets in every text field` — an `AKIA…` key and a `aws_secret_access_key = …` in `summary`, a finding's `fix`, an assumption `value` come back redacted (uses `redactSecrets` from `server/agentcore-memory.ts`).
  - `deriveCostReview`: monthly = Σ components + Σ billedOther on both ends; saving = Σ cost-finding savings capped at monthly (low capped at monthly.low, high at monthly.high); status `saving` for a component with a cost finding with saving > 0, `optimise` for any other finding, else `ok`; `assumedCount` counts `source: 'assumed'`.
  - `costReviewFromReply` picks the last json fence; null when none.
  - `composeCostReviewPrompt`: contains the workload text and each given number; says `cost-review.json`; contains `get-cost-and-usage` and "at most 20" only when `allowCostExplorer`; contains describe/list instructions only when `useAwsAccount`; always says to mark unknown numbers as `assumed`, to never write keys, and that `monthlyCost` is for the whole group.
  - `costReviewMarkdown`: has the total range, an "Other billed" line when `billedOther` is non-empty, findings ordered by `saving.high` desc then severity, the assumptions table, and the sentence "These are estimates, not a quote."
- [ ] **Step 2: Run** `npm run test:file -- test/cost-review-spec.test.ts` → FAIL.
- [ ] **Step 3: Implement** `server/cost-review-spec.ts` (pure: no db, no fs). The prompt embeds the spec's JSON format block and the agent steps from the design's "What the agent does".
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cost-reviews): review spec, validation, derived totals, prompt, markdown`.

### Task 3: Storage

**Files:**
- Create: `server/repositories/cost-reviews-data.ts`, `cost-reviews-data-sqlite.ts`, `cost-reviews-data-dynamodb.ts`
- Modify: `server/db.ts` (`ensureCostReviewSchema`, called next to `ensureBlueprintSchema`), `server/index.ts` (init next to `initBlueprintRepository`)
- Test: `test/cost-reviews.test.ts` (repository section)

**Interfaces:**
- Produces: `CostReviewRecord` = `BlueprintRecord` fields minus `mode`/`brief`/`trust_tools`, plus `inputs: string` (JSON of `{ workload, region, useAwsAccount, allowCostExplorer, docIds }`), `doc_ids: string`; `CostReviewVersionRecord` = `BlueprintVersionRecord` with `review_id` instead of `blueprint_id`, `spec` holds the derived JSON, plus `inputs: string`. `CostReviewRepository` has exactly the methods of `BlueprintRepository` (same names/semantics). `initCostReviewRepository()`, `getCostReviewRepository()`.
- DynamoDB keys on the `portal-create` table: `PK=CRPROJ#<projectId> SK=CR#<id>`, `PK=CR#<id> SK=CRVER#<padded version>`.

- [ ] **Step 1: Write failing tests**: `create/get/list/update/delete` and `versions newest first / getVersionByNumber / delete removes versions`, run against SQLite (fixture server) and `DynamoDbCostReviewRepository` on the in-memory table (copy the Blueprints test harness).
- [ ] **Step 2: Run** `npm run test:file -- test/cost-reviews.test.ts` → FAIL.
- [ ] **Step 3: Implement** by mirroring the three Blueprints repository files.
- [ ] **Step 4: Run** → PASS.
- [ ] **Step 5: Commit** `feat(cost-reviews): sqlite and dynamodb storage`.

### Task 4: Routes, runs, output, export

**Files:**
- Create: `server/cost-reviews.ts`
- Modify: `server/index.ts` (`registerCostReviewRoutes()`), `server/review-lifecycle.ts:338-366` (look up `costReviewForWorkflow` and call `processCostReviewOutput` on done, `failCostReviewRun` on failure, alongside Blueprints)
- Modify: `docs/requirements-spec.md` (FR-COST-1…8: inputs, AWS access, Cost Explorer, spec & derived values, versions, viewer, export, tests)
- Test: `test/cost-reviews.test.ts` (routes and output sections); register the module `cost-reviews` in `test/test-map.json` with every source file of Tasks 2–6

**Interfaces:**
- Consumes: Task 1 `runsOnAgentCore`, `WorkflowRecord.aws_access`; Task 2 everything; Task 3 repository; `resolveCreateAi`, `stageKnowledgeDocs`, `repoContext` (`server/create-context.ts`), `readDefaultId` (`server/project-aws.ts`), attachments helpers, `markdownToDocx` (`server/markdown-docx.ts`).
- Produces: the routes listed in the design; `costReviewForWorkflow(projectId, workflowId)`, `failCostReviewRun(workflowId, reason)`, `processCostReviewOutput(workflowId, runId, workDir)`; event `cost-reviews.updated` `{ id }`. List response: `{ reviews, limits, regions, hasAwsAccount, awsRegion, cloudAvailable }` where `cloudAvailable = runsOnAgentCore(engine)` for the caller's resolved AI.
- Run start (as Blueprints `startRun`): `trust_tools` 1 except demo, `max_iterations` 1, `aws_access: inputs.useAwsAccount ? 'project' : 'none'`.

- [ ] **Step 1: Write failing tests**:
  - Access: viewer can list/get/download, cannot create (403); non-member 404.
  - `create starts a run with aws_access none by default` (workflow row has `'none'`, prompt has the workload text).
  - `create with useAwsAccount sets aws_access project` (default account present, cloud ARN env set, AI resolved to that engine).
  - `create refuses useAwsAccount without a default account`, `…on a local engine`, `allowCostExplorer without useAwsAccount` → 400 each.
  - `create refuses when no source is given` and `create refuses when no chosen document is ready` → 400 "Add at least one source: a repository, a ready Knowledge document, an attachment or a workload description".
  - `create rejects bad workload numbers` (`"abc"`, `-1`, `1e309`) → 400 naming the field.
  - `refresh while generating is 409`; `refresh with useAwsAccount after the account was removed is 400`.
  - `import stores version 1 with derived totals`; `import with a bad spec is 400 with the validator message`.
  - `processCostReviewOutput stores cost-review.json`; `…reads the reply's json block`; `…with no file and no block sets error on a first run`; `…keeps the previous version on a failed refresh`.
  - `processCostReviewOutput counts aws ce calls` — run events with three Bash tool calls containing `aws ce ` and one `aws s3 ls` → stored `dataSources.costExplorerCalls === 3`.
  - `processCostReviewOutput forces awsAccount not-used when aws_access was none` (agent claimed `used` → stored `not-used`, `costExplorer` → `not-used`).
  - `download json|md|docx` (docx: non-empty, starts with `PK`), unknown format → 400.
  - `delete removes the review and versions`.
- [ ] **Step 2: Run** → FAIL.
- [ ] **Step 3: Implement** `server/cost-reviews.ts` following `server/blueprints.ts` structure (access checks, `readRepos`, `readAttachments`, `storeVersion` storing `deriveCostReview` output, `findCostReviewFile` skipping `repos/`, `finalReply`). Wire `review-lifecycle.ts` and `index.ts`. Add FR-COST rows.
- [ ] **Step 4: Run** `npm run test:file -- test/cost-reviews.test.ts test/cost-review-spec.test.ts test/blueprints.test.ts` → PASS; `npm run typecheck` → clean.
- [ ] **Step 5: Commit** `feat(cost-reviews): routes, agent runs, output processing and export`.

### Task 5: Page, form and versions

**Files:**
- Create: `web/src/pages/CostReviews.jsx`
- Modify: `web/src/pages/Create.jsx` (tab `{ id: 'cost-reviews', label: 'Cost review' }`, header description mentions cost reviews)
- Modify: `web/src/lib/help-content.js` (help entry), `docs/user-guide.md` (section "Cost & architecture review")

**Interfaces:**
- Consumes: Task 4 list/get/create/refresh/import/versions/download routes and `cost-reviews.updated` event; Task 6 `<CostReviewViewer review={derivedSpec} onCorrectAssumptions={fn} />`.
- Produces: page layout = left column (review list with versions, Inputs, Assumptions with *Correct and re-run*), middle/right = viewer; create/refresh form.

- [ ] **Step 1: Build the form**: sources (repositories multi-select, Knowledge documents multi-select of ready docs, attachments), workload textarea (4000 max, counter), six optional number inputs, region select (default `awsRegion` or `ap-southeast-1`), *Use the project's AWS account (read-only)* disabled with reason + Setup link when `!hasAwsAccount || !cloudAvailable`, *Try Cost Explorer (~USD 0.01 per call, billed to that account)* only when the first is ticked, AI/lead agent pickers as Blueprints. Submit disabled until a source exists.
- [ ] **Step 2: Build list/versions/generating state**: generating card with session link (as Blueprints), error with message, version picker, download menu (JSON, Markdown, Word).
- [ ] **Step 3: *Correct and re-run*** opens the refresh form pre-filled with the current inputs and the assumptions appended to the workload text as `label: value` lines.
- [ ] **Step 4: Verify** `npm run build` succeeds; `npm run dev`, open Create › Cost review, create with only workload text in demo mode, see generating → error/ready states.
- [ ] **Step 5: Commit** `feat(cost-reviews): Create tab, form, versions and help`.

### Task 6: Viewer

**Files:**
- Create: `web/src/components/CostReviewViewer.jsx`, `web/src/styles/cost-review.css` (import where `blueprints.css` is imported)
- Modify: `test/ui/smoke.ts` (section 5: tab list includes `Cost review`; new test)
- Create: `test/fixtures/cost-review-sample.json` (small valid review: 6 components across 4 layers, 3 findings incl. 1 cost with saving, 1 `billedOther`, 2 assumed values)

**Interfaces:**
- Consumes: `DerivedCostReview` JSON (Task 2 shape).
- Produces: `CostReviewViewer({ review, onCorrectAssumptions })`, pure function of `review`; `buildSteps(review): Array<{ kind: 'overview'|'layer'|'finding'|'recap', id, title, componentIds }>` exported for the smoke test's expectations (overview, non-empty layers in `LAYERS` order, findings by `saving.high` desc then severity, recap).

- [ ] **Step 1: Metric strip** (total range incl. other billed, findings by category, saving range, data-source badges incl. "Cost Explorer: denied → estimates", assumed count), toolbar (Replay, Cost heat, Findings only).
- [ ] **Step 2: Canvas**: inline SVG isometric tiles laid out in layer bands, connection paths, tile label/`×count`/cost/status colour, request-dot animation along the active step's connections, pan/zoom, own scroll box on narrow screens; `prefers-reduced-motion` → no animation.
- [ ] **Step 3: Right panel + timeline**: step content (layer summary, finding with why/fix Markdown via the portal's safe Markdown component, saving, effort, sources), tile click → component detail; bottom timeline of steps; keys ← → R Space.
- [ ] **Step 4: Styles**: tokens scoped under `.cost-review` with light and dark sets keyed on the portal's `data-theme`; cream surfaces, grid-paper canvas, monospace headings, outlined chips with offset shadow; status colours green/amber/red meet 3:1 against tile fill in both themes.
- [ ] **Step 5: Smoke test** `Create › Cost review: an imported review opens with its map, steps to a finding and opens a tile` — import the fixture via the API, open the tab, assert the strip shows the total, press → until the cost finding title shows in the panel, click a tile and see its config. Run `npm run test:ui` → PASS.
- [ ] **Step 6: Commit** `feat(cost-reviews): isometric viewer with step-through`.

### Task 7: Full verification

- [ ] **Step 1:** `npm run qa:full` → `qa/report.md` says PASS (or PASS WITH GAPS with only pre-existing gaps, listed).
- [ ] **Step 2:** Light and dark screenshots of the viewer at desktop and 390 px width (`npm run screenshots` or the smoke harness) checked by eye: no horizontal page scroll, readable chips.
- [ ] **Step 3: Commit** any fixes; report results to the owner.
