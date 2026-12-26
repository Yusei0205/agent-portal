# Readiness merge and portal CDK refactor: implementation plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Part A adds the CI/CD, alert, infra and recovery checks to the project checklist we already have. Each failing row gets a Fix button. Part B splits the portal's own CDK so each stack deploys on its own, behind a safety gate.

**Architecture:** In Part A, a new pure module (`server/readiness-rules.ts`) scans the files that the bounded repo walk already reads. It turns them into one *finding* per rule (found, missing or not applicable). Findings live in `analysis`, which every regenerate replaces, so they stay current while the "existing rows win" rule is unchanged. `present()` attaches each finding and its fix action to its row on read; neither is ever stored. Part B works in small steps, each ending with a check: a settings file, then the change-set gate, then the stateless stacks, then the Parameter Store contract. Stateful and identity-bearing resources move last, after a rehearsal. The last step adds pipeline jobs, one per stack.

**Tech Stack:** Node 22 + TypeScript (`node:test`, `tsx`), React (JSX), AWS CDK v2 (`aws-cdk@2.1147.0`), GitHub Actions.

**Spec:** `docs/superpowers/specs/2026-12-21-portal-revamp-design.md`. Part A implements §7.2 (phase 1). Part B implements §8.1 steps 1–6 (phase 3). §8.1 step 7, §8.2, §7.1, §7.3 and §7.5 get their own plans.

## Global Constraints

- Analysis stays static and bounded. It never runs repository code. The existing limits apply: 12,000 entries, 24 levels, 128 KB per file and 4 MB in total. Secret files are never read.
- The existing rules still hold: regenerate appends, existing rows win, removed rows stay suppressed, a stale revision returns 409, and there are at most 600 items.
- `finding`, `fix` and `legacyApproved` are computed on read and never stored. `editChecklist` must drop them if a client sends them.
- A test never touches the network. Every new test file goes into `test/test-map.json`.
- Every commit passes `npm run qa`. Every push, PR or merge passes `npm run qa:full`. Never skip, delete or loosen a test.
- Part B: a dropped `-c` flag must never be able to delete a resource. Every step ends with its check, and if the check fails, stop.
- Part B: the gate blocks replacing or deleting these resource types: `AWS::DynamoDB::Table`, `AWS::DynamoDB::GlobalTable`, `AWS::S3::Bucket`, `AWS::KMS::Key`, `AWS::SecretsManager::Secret`, `AWS::CloudFront::Distribution`.

## Corrections to the spec found while planning (your review)

1. **CloudFront is not stateless.** The portal has no custom domain, so the distribution's domain (`d1tah6dqw2fe9f.cloudfront.net`) *is* the public URL, and the Google and Codex OAuth callbacks point at it. If the distribution were recreated, those callbacks would break. So `edge` **moves** in step B5 together with the data; it is no longer one of the "easy" stacks in step B3.
2. **The master key is a Secrets Manager secret** (`MasterKeyHex`). If it were recreated, every stored secret would become unreadable. So it is gated and moves with the data.
3. **The portal deploys from GitHub Actions, not CodeBuild.** For the portal, the "one action per stack" stages become one Actions job per stack. Client projects keep CodeBuild (§8.2).
4. **The existing stack stays the `app` stack.** `AgentPortalCloud` keeps the Lambda function and its function URL, and the other parts move out of it. That means the fewest resources move.

## Review Focus

1. **A repo with no CI and no CDK** (a plain library). Expect every CI, infra and recovery row to say "not applicable" with a reason, never "missing". *Test: Task A2 `no-cdk repo`.*
2. **A file over 128 KB or past the 4 MB budget.** That file is never scanned, so a rule may report "missing" when the content is really there. Expect the finding's `detail` to say the analysis was cut short. *Test: Task A3 `truncated scan`.*
3. **A person edits or deletes a generated readiness row, then regenerates.** Expect the edit to survive and a deleted row to stay deleted, while the finding still refreshes on edited rows. *Test: Task A3 `regenerate keeps edits, refreshes finding`.*
4. **A client sends `finding` or `fix` in a PUT.** Expect them to be ignored rather than stored. *Test: Task A3 `client-sent finding is dropped`.*
5. **A gate input with a `Conditional` replacement, or a change set with no changes.** Expect a Conditional replacement of a gated type to be blocked, and an empty change set to pass. *Test: Task B2.*

---

# Part A: merge the checks into the Readiness checklist (phase 1)

### Task A1: Two new kinds, Infra and Recovery

**Files:**
- Modify: `server/project-checklist-analysis.ts` (`KINDS`, `KIND_LABELS`)
- Modify: `server/checklist-generation.ts:84` (the prompt names the kinds; build it from `KINDS`)
- Modify: `web/src/pages/hub/ProjectChecklists.jsx:10` (`kinds` list)
- Test: `test/project-checklists.test.ts`, `test/checklist-generation.test.ts`

**Interfaces:**
- Produces: `KINDS = ['setup','build','deployment','security','third_party','golive','infra','recovery']` and the labels `infra: 'Infra'`, `recovery: 'Recovery'`.

- [ ] **Step 1: Update the Markdown export test** (`'Markdown export lists all six kinds…'`). Rename it to "…all eight kinds…". Add `'Infra'` and `'Recovery'` to the headings it checks. Add a case to the "round-trips lifecycle kinds" test that saves rows with `kind: 'infra'` and `kind: 'recovery'` and reads them back unchanged. In `checklist-generation.test.ts`, assert that the prompt names `"infra"` and `"recovery"`.
- [ ] **Step 2: Run them and watch them fail:** `npm run test:file -- test/project-checklists.test.ts test/checklist-generation.test.ts`. Expected: FAIL, with no `## Infra` heading and "Invalid checklist kind".
- [ ] **Step 3: Implement.** Add the two kinds and labels. Change the prompt line to `Give rows of ${KINDS.length} kinds: ${KINDS.map(k => `"${k}"`).join(', ')}.` In the web file, add `['infra','Infra'], ['recovery','Recovery']`.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit:** `npm run qa`, then `git commit -m "Add Infra and Recovery checklist kinds"`.

### Task A2: The readiness rules (a pure module)

**Files:**
- Create: `server/readiness-rules.ts`
- Test: `test/readiness-rules.test.ts`. Add both files to the `project-checklists` module in `test/test-map.json`.

**Interfaces:**
- Produces:
  ```ts
  export interface Finding { state: 'found' | 'missing' | 'not_applicable'; detail: string; evidence: string[]; fixGoal: string }
  export interface ReadinessScan { /* internal: what scanFile collected */ }
  export function newScan(): ReadinessScan
  export function scanFile(scan: ReadinessScan, ref: string, relativePath: string, source: string): void
  export interface RuleResult { key: string; kind: ChecklistItem['kind']; category: string; requirement: string; finding: Finding }
  export function evaluate(scan: ReadinessScan, truncated: boolean): RuleResult[]   // one per rule, in table order
  ```
  `ref` is `<repo>/<relativePath>[:line]`, the same form as the existing evidence. `evidence` holds at most 12 refs. `fixGoal` is the session goal the Fix button pre-fills: `"<requirement> Repository: <repo>. Current finding: <detail>"`. When `truncated` is true, every non-`found` detail ends with ` (analysis was cut short; some files were not scanned)`.

**The rules.** The key, the kind and the requirement text are exact. The detection patterns are the defaults; the builder may tighten them.

*CI file* = a path matching `^\.github/workflows/[^/]+\.ya?ml$`, `(^|/)buildspec[^/]*\.ya?ml$` or `(^|/)Jenkinsfile$`, or a `.ts`, `.js` or `.py` file containing `CodePipeline`.
*Deploy command* = `\b(cdk deploy|sam deploy|serverless deploy|sls deploy|aws cloudformation deploy|terraform apply|kubectl apply|helm upgrade)\b`.
*Test command* = `\b(npm (run )?test|yarn test|pnpm test|pytest|go test|mvn( \S+)* test|gradlew? test|dotnet test|cargo test)\b`.
*CDK repo* = any file matching `aws-cdk-lib|@aws-cdk/|aws_cdk`.
*Stateful file* = a file matching `new (dynamodb\.)?TableV?2?\(|new (s3\.)?Bucket\(|new (kms\.)?Key\(|dynamodb\.Table\(|s3\.Bucket\(|kms\.Key\(`.

| key | kind | category | requirement | found when | not applicable when |
|---|---|---|---|---|---|
| `ci-pipeline` | build | CI/CD pipeline | A pipeline file builds and deploys this repository (GitHub Actions, CodeBuild buildspec, Jenkinsfile or CDK CodePipeline). | any CI file | never |
| `ci-tests-before-deploy` | build | Tests before deploy | Tests run before the deploy step. | every CI file that has a deploy command has a test command on an earlier line | no deploy command |
| `ci-protected-branch` | deployment | Deploy branches | Deploys run only from protected branches. | every CI file that has a deploy command matches `branches:`, `when\s*\{\s*branch`, `refs/heads/` or `CODEBUILD_WEBHOOK_HEAD_REF` | no deploy command |
| `ci-per-stack` | deployment | Per-stack deploy | Each stack is deployed by its own step, so one failing stack does not block the others. | `cdk deploy` is present, with no `cdk deploy[^\n]*--all` and no bare `cdk deploy\s*$` | no `cdk deploy` |
| `ci-failure-alert` | deployment | Failure alert | A failed deploy notifies someone. | a CI file matches `failure\(\)`, `post\s*\{[\s\S]*?failure`, `on-failure`, `sns publish`, `slack` or `teams` (case-insensitive) | no CI file |
| `ci-rollback` | deployment | Rollback | A rollback path exists (automatic rollback or a documented rollback step). | `rollback` (case-insensitive) in a CI or CDK file, or `LambdaDeploymentConfig` or `CanaryDeployment` | no deploy command |
| `infra-no-exports` | infra | Stack links | Stacks share values through Parameter Store, not CloudFormation exports. | no `exportName\s*:`, `Fn\.importValue`, `importValue\(` or `export_name\s*=` (evidence: the offending lines) | not a CDK repo |
| `infra-network-contract` | infra | Network contract | The app reads its network (VPC, subnets, security group) from the network contract in Parameter Store. | `valueForStringParameter`, `StringParameter\.(valueFor\|fromStringParameter)` or `valueFromLookup` present | not a CDK repo, or no `ec2\.Vpc\|Vpc\.from\|aws_ec2\.Vpc` |
| `infra-stateful-retained` | infra | Stateful resources | Tables, buckets and keys are kept on stack deletion (RemovalPolicy.RETAIN) and live in a stack without Lambda functions. | every stateful file has `RETAIN`, has no `RemovalPolicy.DESTROY`, and has no `lambda\.Function\|NodejsFunction\|PythonFunction\|DockerImageFunction` | no stateful file |
| `infra-env-config` | infra | Environment settings | Environment switches live in a settings file per environment (e.g. infra/config/dev.ts), not loose -c flags. | a path matches `(^\|/)config/(dev\|test\|staging\|prod)[^/]*\.(ts\|js\|json\|py\|ya?ml)$` (when missing, the evidence is the `tryGetContext(` lines) | not a CDK repo |
| `recovery-pitr` | recovery | Point-in-time recovery | Point-in-time recovery is on for every DynamoDB table. | every file that declares a table matches `pointInTimeRecovery` | no table |
| `recovery-s3-versioning` | recovery | S3 versioning | Versioning is on for every S3 bucket that holds data. | every file that declares a bucket matches `versioned:\s*true\|versioned=True` | no bucket |
| `recovery-backup-plan` | recovery | Backup plan | An AWS Backup plan covers the stateful resources. | `BackupPlan` or `AWS::Backup::BackupPlan` present | no stateful file |
| `recovery-dr-copy` | recovery | Second-region copy | A copy of the data is kept in a second region for production (DynamoDB replica, S3 replication). | `replicationRegions`, `replicas\s*:`, `addReplica` or `[Rr]eplicationConfiguration` present | no stateful file |

(The "restore tested in the last 30 days" row comes with phase 5, which records restore tests.)

- [ ] **Step 1: Write the failing tests** in `test/readiness-rules.test.ts`, one `it` per case. Each case builds a scan from in-memory `[path, source]` pairs:
  - `no-cdk repo`: only `src/index.js`. Expect every rule except `ci-pipeline` to be `not_applicable` with a non-empty detail; `ci-pipeline` is `missing`.
  - `github deploy without tests`: `.github/workflows/deploy.yml` holds `on:\n  push:\n    branches: [main]\njobs:\n  d:\n    steps:\n      - run: npx cdk deploy --all`. Expect `ci-pipeline` found, `ci-tests-before-deploy` missing, `ci-protected-branch` found and `ci-per-stack` missing, with evidence that includes `svc/.github/workflows/deploy.yml`.
  - `jenkins and buildspec`: a `Jenkinsfile` with `sh 'npm test'` then `sh 'cdk deploy Api --exclusively'`, and `post { failure { slackSend … } }`. Expect tests-before-deploy found, per-stack found and failure-alert found.
  - `cdk exports and destroy`: `infra/lib/a.ts` contains `aws-cdk-lib`, `new dynamodb.Table(`, `removalPolicy: RemovalPolicy.DESTROY`, `new lambda.Function(` and `exportName: 'x'`. Expect `infra-no-exports` missing (evidence `svc/infra/lib/a.ts:<line>`), `infra-stateful-retained` missing, `recovery-pitr` missing, `infra-env-config` missing and `infra-network-contract` not_applicable.
  - `cdk done right`: a data file with a table using `pointInTimeRecovery` and `RETAIN`, a bucket with `versioned: true`, `BackupPlan` and `replicationRegions`, plus `infra/config/dev.ts`. Expect all infra and recovery rows found, except `infra-network-contract`, which is not_applicable.
  - `truncated scan`: the no-cdk inputs with `evaluate(scan, true)`. Expect the `ci-pipeline` detail to end with "some files were not scanned)".
  - `fixGoal`: `ci-per-stack` missing. Expect `fixGoal` to start with the exact requirement text and contain the repo name.
- [ ] **Step 2: Run them and watch them fail:** `npm run test:file -- test/readiness-rules.test.ts`. Expected: FAIL (the module is missing).
- [ ] **Step 3: Implement `server/readiness-rules.ts`** to the interfaces and the table. Keep only the flags, line numbers and refs the rules need, never file contents, so memory stays bounded.
- [ ] **Step 4: Run the same command.** Expected: PASS.
- [ ] **Step 5: Commit:** `npm run qa`, then `git commit -m "Add static readiness rules for CI/CD, infra and recovery"`.

### Task A3: Wire the rules into analysis, generation and reads

**Files:**
- Modify: `server/project-checklist-analysis.ts`. Add `findings?: Record<string, Finding>` to `RepoAnalysis`. `analyzeRepository` calls `scanFile` for every file it reads, and `evaluate` at the end. `generateChecklist` adds one row per rule result. Add `finding?` and `fix?` to `ChecklistItem` (computed on read). `checklistMarkdown` prints a `Finding:` line.
- Modify: `server/project-checklists.ts`: `present()` attaches `finding` and `fix`.
- Create: `server/readiness-live.ts`
- Test: `test/project-checklists.test.ts`; add a `test/readiness-live.test.ts` entry to the test map.

**Interfaces:**
- Consumes: `newScan`, `scanFile`, `evaluate` and `Finding` from Task A2.
- Produces:
  - Row id `stableId(\`${repoId}:readiness:${key}\`)`, `resource = repo.name`, `targetId = ''`, `evidence = finding.evidence`. `analysis[i].findings[rowId] = finding`, which is replaced on every regenerate.
  - The project-level alerts row: id `stableId('readiness:alerts')`, kind `deployment`, category `Pipeline alerts`, resource `Project`, requirement `Failed deploys alert the right people.`. `generateChecklist` adds it once whenever `analysis.length > 0`.
  - `ChecklistItem.fix?: { action: 'session'; goal: string } | { action: 'tab'; tab: 'pipelines' }`. It is set only when `finding.state === 'missing'`: repo rows get `session`, and the alerts row gets `tab`.
  - `export async function alertFinding(projectId: string): Promise<Finding>` in `server/readiness-live.ts`. It reads `getPipelineSettings`, `getChatTarget` and `chatStatus`. The result is `found` when `deploy_workflows.length > 0`, a chat target is set and `lastError === null`. Otherwise it is `missing`, and the detail names the first gap: "No deploy workflows selected", "No chat webhook set" or "Last alert failed: <lastError>".

- [ ] **Step 1: Write the failing tests** in `project-checklists.test.ts`. Add `.github/workflows/deploy.yml` with `run: npx cdk deploy --all` and no tests to the `before()` fixture repo. Then:
  - `readiness rows are generated with findings`: after generating, there is a row with `category === 'Per-stack deploy'`, `finding.state === 'missing'` and `fix.action === 'session'`; its `fix.goal` contains `service`.
  - `regenerate keeps edits, refreshes finding`: edit that row's notes and save. Change the workflow to `cdk deploy Api --exclusively` and regenerate. Expect the notes to be kept and `finding.state` to be `found`, with no `fix`.
  - `deleted readiness row stays deleted`: delete the `Tests before deploy` row, save and regenerate. Expect the row to be absent and listed in `suppressed`.
  - `client-sent finding is dropped`: PUT a row with `finding: {state:'found',…}` and `fix: {…}`. Read the stored file through `readChecklist` and expect neither key on the stored item.
  - `alerts row`: before any pipeline settings exist, the alerts row has `finding.state === 'missing'`, `detail` "No deploy workflows selected" and `fix.action === 'tab'`.
  - `export shows findings`: the Markdown export contains `Finding: missing`.
  - In `test/readiness-live.test.ts`: `alertFinding` returns found with settings, a stubbed chat target and no error, and returns missing with the "Last alert failed" detail when `chatStatus` has an error. Stub through the existing `setSecret` and settings helpers, not the network.
- [ ] **Step 2: Run them and watch them fail:** `npm run test:file -- test/project-checklists.test.ts test/readiness-live.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** In `present()`, look up `doc.analysis.flatMap(a => Object.entries(a.findings ?? {}))` by row id, and call `alertFinding(project.id)` once per read. `editChecklist` already builds each item from known fields, so it drops `finding` and `fix`. Confirm that with the test rather than adding code.
- [ ] **Step 4: Run the same command, then the whole module:** `node scripts/test-affected.mjs --module project-checklists`. Expected: PASS.
- [ ] **Step 5: Commit:** `npm run qa`, then `git commit -m "Show readiness findings and fix actions on checklist rows"`.

### Task A4: Findings and the Fix button on the Readiness page

**Files:**
- Modify: `web/src/pages/hub/ProjectChecklists.jsx`, `web/src/pages/hub/project-checklists.css`, `web/src/pages/hub/ProjectHub.jsx` (pass a way to switch to the Pipelines tab)
- Test: `test/web-project-checklists.test.ts`; `test/ui/smoke.ts` (smoke id `project-checklists`)

**Interfaces:**
- Consumes: `item.finding` and `item.fix` from Task A3, and `NewSessionDialog({ project, repos, onClose, onCreated, initialGoal })` from `web/src/pages/sessions/NewSessionDialog.jsx`.

- [ ] **Step 1: Write the failing test** in `web-project-checklists.test.ts`, following that file's existing pattern. A row with `finding: {state:'missing', detail:'cdk deploy --all'}` and `fix: {action:'session', goal:'G'}` shows the text "Missing", the detail, and a button named "Fix". Clicking it opens the new-session dialog with goal `G`. A `found` row shows "Found" and no Fix button. A `not_applicable` row shows "Not applicable". An alerts row with `fix.action === 'tab'` switches to the Pipelines tab.
- [ ] **Step 2: Run it and watch it fail:** `npm run test:file -- test/web-project-checklists.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement.** Put a small status badge and the detail in each row's legend area, using existing badge classes. The Fix button is shown only to editors (`canEdit`). Reuse `NewSessionDialog` with `initialGoal`.
- [ ] **Step 4: Run the test, then the UI smoke test:** `npm run test:file -- test/web-project-checklists.test.ts && npm run test:ui`. Expected: PASS.
- [ ] **Step 5: Live proof.** Run `npm run dev` and open a project with a synced repo that has a workflow file. Regenerate, and check that the Build, Deployment, Infra and Recovery rows show findings, and that Fix opens a session with the goal filled in. Save a screenshot to `qa/evidence/readiness-fix.png`.
- [ ] **Step 6: Commit and push:** `npm run qa:full`, then commit `"Readiness findings and Fix button on the checklist page"`. Open the PR into `main_v3` and merge only when CI is green.

---

# Part B: refactor the portal's own CDK (phase 3)

The AWS checks below run against account 366019841051 with the profile in `infra/package.json` (`agentcore`). They are live checks: record each command's output in the PR description. A step whose check cannot run is **not done**.

### Task B1: Settings file (no resource change)

**Files:**
- Create: `infra/config/types.ts`, `infra/config/prod.ts`, `infra/config/dev.ts`
- Modify: `infra/bin/app.ts`, `.github/workflows/deploy-portal.yml`
- Test: `test/infra-config.test.ts` (add it to the `deploy-scope` module in the test map)

**Interfaces:**
- Produces:
  ```ts
  export interface EnvConfig {
    name: 'dev' | 'prod'; account: string; region: string; stackPrefix: string;   // prod: 'AgentPortal', dev: 'AgentPortalDev'
    agentcoreBrowser: boolean; jobRuntime: boolean; jobRuntimeAgentRuns: boolean;
    jobRuntimeFallback?: string; jobRuntimeIdleMinutes?: number; jobRuntimeMaxHours?: number; codexAuthMode?: string;
    dr: boolean;                       // false in both for now; used in phase 5
  }
  export function loadEnv(name: string): EnvConfig    // throws on an unknown name
  ```
  Values that change per deploy, or are personal, stay in environment variables that `app.ts` reads: `BUDGET_EMAIL`, `PUBLIC_URL`, the runtime ARNs, `STORAGE_BUCKET` and the Codex OAuth values. Switches never come from environment variables or `-c`.

- [ ] **Step 1: Write the failing test** `test/infra-config.test.ts`. It reads `deploy-portal.yml` as text. The `AgentPortalCloud` deploy command has exactly one `-c`, which is `env=prod`. `infra/config/prod.ts` exists, and the text sets every `EnvConfig` switch key. `infra/bin/app.ts` contains no `tryGetContext('jobRuntime` or `tryGetContext('agentcoreBrowser`.
- [ ] **Step 2: Run it and watch it fail:** `npm run test:file -- test/infra-config.test.ts`. Expected: FAIL.
- [ ] **Step 3: Copy today's values into `prod.ts`.** Get them from `gh variable list`, using the variables the workflow reads (`JOB_RUNTIME`, `JOB_RUNTIME_AGENT_RUNS`, …). Change `app.ts` to call `loadEnv(app.node.tryGetContext('env') ?? 'prod')`. Change the workflow to `-c env=prod` plus the same environment variables.
- [ ] **Step 4: Run the test.** Expected: PASS.
- [ ] **Step 5: Check:** `cd infra && npx aws-cdk@2.1147.0 diff AgentPortalCloud -c env=prod --profile agentcore` (with the prod environment variables exported). Expected: `There were no differences`. If anything differs, stop.
- [ ] **Step 6: Commit:** `npm run qa`, then commit `"Read portal infra switches from infra/config, not -c flags"`.

### Task B2: The change-set safety gate

**Files:**
- Create: `infra/scripts/changeset-gate.mjs`
- Modify: `.github/workflows/deploy-portal.yml` (run the gate before every `cdk deploy`)
- Test: `test/changeset-gate.test.ts` (in the `deploy-scope` module)

**Interfaces:**
- Produces: `export function blockedChanges(changes, allowRetainedRemove = []): string[]`. `changes` is the `Changes` array from `aws cloudformation describe-change-set`. It returns one line per blocked change: `"<LogicalResourceId> (<ResourceType>): <Remove|Replace>"`. The CLI `node changeset-gate.mjs <stack> <changeSetName>` describes the change set, prints the lines, exits 1 if any are blocked, and exits 0 when the change set has no changes. `allowRetainedRemove` comes from `GATE_ALLOW_RETAINED_REMOVE` (comma-separated logical ids) and is used only in Task B5's PR.

- [ ] **Step 1: Write the failing tests** with fixture JSON:
  - A table with `Action: 'Modify', Replacement: 'True'` is blocked.
  - A distribution with `Replacement: 'Conditional'` is blocked.
  - A secret with `Action: 'Remove'` is blocked.
  - A Lambda with `Replacement: 'True'` is allowed.
  - `[]` is allowed.
  - A table `Remove` whose id is in `allowRetainedRemove` is allowed.
- [ ] **Step 2: Run them and watch them fail:** `npm run test:file -- test/changeset-gate.test.ts`. Expected: FAIL.
- [ ] **Step 3: Implement** with the gated types from Global Constraints. In the workflow, each deploy becomes `cdk deploy <S> --no-execute --change-set-name gate-$GITHUB_SHA`, then the gate, then `aws cloudformation execute-change-set`.
- [ ] **Step 4: Run the tests.** Expected: PASS.
- [ ] **Step 5: Check.** On a scratch branch, rename one table's partition key in `infra/tables.json` and run the deploy workflow with `workflow_dispatch`. Expected: the gate fails, naming that table, and nothing is executed. Delete the scratch branch.
- [ ] **Step 6: Commit:** `npm run qa`, then commit `"Gate portal deploys on change sets that replace or delete stateful resources"`.

### Task B3: Split the stateless stacks (`ops`, `realtime`), wired through Parameter Store

**Files:**
- Create: `infra/lib/portal-ops-stack.ts` (SNS topic, alarms, budget), `infra/lib/portal-realtime-stack.ts` (AppSync Events API, namespaces, authorizer), `infra/lib/contract.ts`
- Modify: `infra/lib/portal-stack.ts` (remove those parts), `infra/bin/app.ts`, `deploy-portal.yml`

**Interfaces:**
- Produces, in `contract.ts`:
  ```ts
  export const param = (env: EnvConfig, path: string) => `/agent-portal/${env.name}/${path}`;
  export function writeParam(scope: Construct, env: EnvConfig, path: string, value: string): void   // ssm.StringParameter
  export function readParam(scope: Construct, env: EnvConfig, path: string): string                 // ssm.StringParameter.valueForStringParameter
  ```
  Paths used here: `realtime/http-domain`, `realtime/realtime-domain`, `realtime/api-id` (written by realtime, read by app) and `app/function-name` (written by app, read by ops). These stacks never pass construct references to each other, so CDK creates no exports.
- Deploy order: `realtime`, then `app`, then `ops`.

- [ ] **Step 1: Synthesise and check that nothing is shared by export:** `cd infra && npx cdk synth -c env=prod --profile agentcore >/dev/null && grep -l '"Export"' cdk.out/*.template.json`. Expected: no output.
- [ ] **Step 2: Check the diff:** `cdk diff -c env=prod`. Expected: only the alarms, topic, budget and AppSync resources move (removed from `AgentPortalCloud`, added to the new stacks). No table, bucket, secret or distribution changes. The gate passes.
- [ ] **Step 3: Deploy in order and check live.** Load the portal URL, sign in, start a session and watch live updates arrive. Confirm the budget email subscription again (SNS sends a new confirmation, which a person must click). Record the outcome.
- [ ] **Step 4: Commit:** `npm run qa:full`, then commit `"Split portal ops and realtime into their own stacks"`. Open the PR and merge when CI is green.

### Task B4: The contract replaces any remaining value links

**Files:**
- Modify: `infra/lib/*-runner-stack.ts`, `infra/lib/portal-stack.ts`, `infra/bin/app.ts`. Runner ARNs and other values handed from one deploy to the next are read from Parameter Store (`runners/<name>/runtime-arn`) instead of `-c`.
- Test: extend `test/infra-config.test.ts`.

- [ ] **Step 1: Write the failing test.** No file in `infra/lib` except `spike-*-stack.ts` matches `Fn.importValue|exportName`. The `AgentPortalCloud` deploy command in `deploy-portal.yml` passes no `*RuntimeArn=` value. (The spike stacks are standalone experiments and are left alone.)
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement.** Each runner stack writes its ARN with `writeParam`, and the app reads it with `readParam`.
- [ ] **Step 4: Run it.** Expected: PASS. **Check:** `grep -rn "Fn.importValue\|exportName" infra/lib --include=*.ts | grep -v spike-`. Expected: no output. `cdk diff` shows only the new parameters and the changed environment-variable sources.
- [ ] **Step 5: Commit:** `npm run qa`, then commit `"Pass runner ARNs through the Parameter Store contract"`.

### Task B5: Move the data and the edge last, rehearsed in dev

**Files:**
- Create: `infra/lib/portal-data-stack.ts` (the tables from `infra/tables.json`, `MasterKeyHex`, `OriginSecret`), `infra/lib/portal-edge-stack.ts` (`WebBucket`, `Cdn` distribution, `WebFiles`)
- Modify: `portal-stack.ts` (the app reads table names, the secret ARN and the origin secret through `readParam`), `bin/app.ts`, `deploy-portal.yml`
- Create: `docs/runbooks/cdk-move-stateful.md` (the exact commands as run)

- [ ] **Step 1: Rehearse in dev.** Deploy the current layout as `AgentPortalDev*` with `-c env=dev`. Write one item into each dev table and record the table ARNs and the distribution domain.
- [ ] **Step 2: Try `cdk refactor` in dev:** `npx aws-cdk@2.1147.0 refactor -c env=dev --dry-run`. If it lists the moves for the tables, secrets and distribution, run it without `--dry-run`. Otherwise use the fallback: set `RETAIN` on those resources, deploy, remove them from the old stack (the deploy runs with `GATE_ALLOW_RETAINED_REMOVE=<ids>`), then `cdk import` them into the new stack. Write down which path worked in the runbook.
- [ ] **Step 3: Check in dev.** The table ARNs and the distribution domain are unchanged, the test items are still there, `describe-continuous-backups` shows PITR `ENABLED`, and the dev portal loads and decrypts a stored secret.
- [ ] **Step 4: Repeat in prod** with the runbook, in a planned window, after a fresh on-demand backup of every table (`aws dynamodb create-backup`). Run the same checks against prod, including that the public URL is unchanged.
- [ ] **Step 5: Commit:** `npm run qa:full`, then commit `"Move portal data and edge into their own stacks without recreating them"`. Open the PR and merge when CI is green.

### Task B6: Pipeline jobs, one per stack (up, app, down)

**Files:**
- Modify: `.github/workflows/deploy-portal.yml`
- Test: extend `test/infra-config.test.ts`

**The job graph (pinned):**
- `up`: one job per optional stack that is switched on (none for the portal yet; `dr` arrives in phase 5).
- `data`, then `realtime`, then `app`, then `edge`.
- `ops` needs only `app`.
- `down`: deletes any optional stack that is switched off, and needs `edge`.

Each job runs the gate and then `cdk deploy <Stack> --exclusively -c env=prod`.

- [ ] **Step 1: Write the failing test.** Parse the workflow's `jobs:` keys and their `needs:`. Each stack has its own job. No job needs `ops`. `edge` needs `app`. Every deploy command contains `--exclusively`.
- [ ] **Step 2: Run it and watch it fail.**
- [ ] **Step 3: Implement the jobs.**
- [ ] **Step 4: Run it.** Expected: PASS. **Check:** on a scratch branch, add an invalid alarm threshold to `ops` and run the workflow. Expected: `ops` fails while `data`, `realtime`, `app` and `edge` succeed, and the portal works. Revert.
- [ ] **Step 5: Commit:** `npm run qa:full`, then commit `"Deploy each portal stack in its own job: up, app, down"`. Open the PR and merge when CI is green.

---

## After this plan

- §8.1 step 7 and §7.5 (self-healing and option B): a separate plan on top of B6's layout.
- §7.4 and §8.2 (environment switches and client-project PRs): a separate plan. Each client PR becomes a Readiness row's Fix with `action: 'pr'`, and that action is added then.
- §7.3 (CodeBuild and Jenkins sources, alert rules, outbox) and §7.1 (personal space) can be planned in parallel with Part B.
