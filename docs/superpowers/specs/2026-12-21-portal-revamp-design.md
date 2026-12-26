# Portal revamp: readiness checklist, pipeline alerts, environment switches, self-healing

_Status: design for review. Date: 2026-12-21. AWS first; Azure/GCP later._

## 1. Intent

Teams use the portal to start AI sessions and to take client projects to production. Today the pieces that decide whether a
project is safe to ship (CI/CD set-up, failure alerts, how the infrastructure is split, whether it can recover) are spread
over separate pages or do not exist. This revamp puts them in **one place, the project's Readiness checklist**, gives every
failing row a **one-click fix** (a session or a PR), and makes the portal itself **self-healing** so it survives crashes,
heavy load and a region outage.

It also lets a user start a **quick chat** (like ChatGPT) without a project, or a **project session** with the project's
repositories, agents and knowledge.

## 2. Goals, non-goals, anti-goals

**Goals**
1. One Readiness checklist per project that merges: the existing deployment/security checklist, a CI/CD set-up check,
   an alert-wiring check, an infra-layout check and a recoverability check. Each row has evidence and a fix action.
2. Deployment-failure alerts from **GitHub Actions, AWS CodeBuild and Jenkins**, routed to named recipients per project
   (Slack, Teams, Telegram, email, commit author), never lost on a crash.
3. **Environment switches** per project environment (VPC, endpoints, NAT, DR copy) that are independent of each other,
   change through a reviewed PR, and redeploy only the stacks they touch. A vendor-owned VPC is just one switch value.
4. The portal (cloud mode) heals itself: retries, dead-letter replay, auto-rollback, health check, tested restores, and
   a standby region started on failure (**option B: pilot light**, target recovery about 30 minutes, data loss seconds).
5. Dev environments cost as little as possible: no VPC, NAT, interface endpoints or DR unless switched on.
6. Steps a team can follow in order, each shippable and checkable on its own.

**Non-goals**
- Azure and GCP switches (the checklist keeps its multi-provider targets; switches are AWS-only for now).
- Running both regions live at once (active-active).
- Replacing the Workflows page, Loop specs or Flows.

**Anti-goals (failure even if it "works")**
- A switch that deletes or replaces a table, bucket or key.
- A switch that needs another switch to be on, or a stage that blocks unrelated stages.
- A deploy that changes production without a merged PR.
- A lost alert after a crash, or an alert storm (one failure, many messages).

## 3. Constraints

- One codebase for local/Docker (SQLite, disk) and cloud (DynamoDB, S3, Lambda): every new table goes through a repository
  with both back ends (see `docs/architecture.md`).
- Untrusted input at every webhook: signature check, size limits, text cleaning, as `server/pipelines/events.ts` does.
- Tests never touch the network; live checks are separate (see `CLAUDE.md`).
- Secrets (webhook URLs, Jenkins tokens) live in the secret store; only host and last 4 characters are shown.
- Region today: ap-southeast-1. The standby region must offer AgentCore and the Bedrock models in use (to confirm).

## 4. Approaches considered

| Decision | Options | Picked | Why |
|---|---|---|---|
| Region outage | A one region + backups; **B pilot light**; C warm standby | **B** | Recovers in about 30 min without paying for an idle region; upgrades to C without redesign |
| Where checks live | Separate pages per check; **one checklist with row groups** | **Checklist** | One list to sign off before go-live; reuses evidence, verification and sign-off that exist |
| Links between stacks | CloudFormation exports; **Parameter Store contract** | **Parameter Store** | Exports lock the producer ("export in use"); parameters let any stack change alone |
| How switches change | Portal deploys directly; **PR, review, merge, pipeline** | **PR** | A record and a reviewer for every infra change, in every environment |
| Switch ordering | Several PRs in order; **one PR, fixed pipeline order (up, app, down)** | **One PR** | The user flips one switch; the pipeline knows the order |

## 5. Architecture

```mermaid
flowchart LR
  subgraph Sources[CI/CD sources]
    GH[GitHub Actions<br/>workflow_run webhook]
    CB[AWS CodeBuild<br/>EventBridge rule]
    JK[Jenkins<br/>signed webhook]
  end
  Sources --> IN[Ingest endpoint<br/>verify, clean, store event]
  IN --> Q[(Event queue + DLQ)]
  Q --> PM[Pipeline monitor<br/>pipeline_runs, alert state]
  PM --> OB[(Alert outbox)]
  OB --> RT[Alert router<br/>rules per project]
  RT --> CH[Slack, Teams, Telegram, email]
  PM --> RC[Readiness checklist]
  AN[Repo analysers<br/>CI/CD, alerts, infra layout, recovery] --> RC
  RC -->|fix| FX[Fix session or PR]
  ENV[Environments page<br/>switches] -->|PR| REPO[Project repo<br/>infra/config/env.ts]
  REPO --> PIPE[Project pipeline<br/>up, app, down stages]
```

Portal (cloud, option B):

```
Primary region (ap-southeast-1)                 Standby region (to confirm)
CloudFront ─► Lambda (alias, auto-rollback)      nothing running until failover
             ├─ DynamoDB  ── global table copy ──► DynamoDB replica
             ├─ S3        ── replication ───────► S3 replica
             └─ Secrets   ── replication ───────► Secrets replica
Health check (1 min) ─fail─► runbook pipeline: deploy app+edge in standby, switch DNS / CloudFront origin
```

## 6. User journey

```
Home
 ├─ New chat ─────────► Chat in my personal space (no repo)
 │                        └─ "Move to project" when it becomes real work
 └─ Open project ─────► Project home
                          ├─ New session (repos, agents, knowledge loaded)
                          ├─ Readiness  ── rows grouped: Setup · Build · Deployment · Security · Infra · Recovery · Go-live
                          │                 each row: status, evidence, [Fix] (opens a session or a PR)
                          ├─ Environments ── dev / staging / prod, each with switches:
                          │                 Network [none | ours | vendor]  Endpoints [on|off]  NAT [on|off]  DR copy [on|off]
                          │                 flip ─► review diff + cost note ─► "Open PR"
                          ├─ Pipelines  ── live runs from GitHub, CodeBuild, Jenkins; history
                          └─ Alerts     ── rules: when <repo/workflow/branch> fails, tell <people/channels>; delivery log
```

Typical paths:
1. **New project:** create project, add repo, pick "Scaffold infra" (layered CDK in the layout of section 7.4), Readiness
   fills in, fix rows until green, sign off go-live.
2. **Existing project:** add repo, Readiness scores the current CI/CD and CDK, the Infra group proposes the refactor as
   small PRs (section 8.2).
3. **Deploy fails:** the router alerts the recipients within a minute with run link, branch, commit author; the alert row
   offers "Investigate" (a session with the failed log attached).
4. **Cut dev cost:** Environments, dev, Network to none, Open PR, merge; the pipeline moves the app out, then deletes the VPC.

## 7. Components

### 7.1 Personal space and project sessions
- Each user gets one hidden **personal project** created on first use; chats are ordinary sessions in it, so the session
  engine, limits and recovery are unchanged.
- "Move to project" re-parents the session (`workflows.project_id`) after an access check on the target project.
- Personal projects are excluded from project lists, budgets roll up to the user.

### 7.2 Readiness checklist (the merge)
Extends `server/project-checklists.ts` and `project-checklist-analysis.ts`; does not replace them.
- Add two kinds to `KINDS`: `infra` and `recovery`. Existing kinds keep their rows.
- Add analysers (static, bounded, never run repo code, same limits as today):

| Group | Rows (examples) | Source |
|---|---|---|
| Build / Deployment (CI/CD) | pipeline file exists; tests run before deploy; deploy only from protected branches; per-stack deploy; failure alert wired; rollback step | `.github/workflows`, `buildspec*.yml`, `Jenkinsfile`, CodePipeline in CDK |
| Deployment (alerts) | an alert rule exists for each deploy workflow; last test delivery succeeded | portal alert rules + delivery log |
| Infra | no CloudFormation exports between stacks; network only via contract; stateful resources retained and in their own stack; env config file, not loose flags | CDK source |
| Recovery | PITR on tables; S3 versioning; backup plan; restore tested in last 30 days; DR copy on for prod | CDK source + portal restore-test record |

- Live rows (alerts, restore test) are updated by the portal, not by regeneration.
- Every row has a `fix` action: `session` (opens a session with the row as goal) or `pr` (opens the matching PR, e.g. the
  scaffold or one refactor step). Fix actions reuse `project-settings-pr.ts` style PR creation.
- Existing behaviour stays: regenerate appends, existing rows win, removed rows stay suppressed, 409 on conflict.

### 7.3 Pipeline monitor and alert routing
Extends `server/pipelines/*` and `repositories/pipeline-runs.ts`.
- **Sources:** GitHub (existing webhook in `autofix/webhook.ts`); CodeBuild via an EventBridge rule on "CodeBuild Build
  State Change" that calls the portal's ingest endpoint with a signed request; Jenkins via a generic webhook (HMAC secret
  per project). Each parser is pure, like `pipelines/events.ts`, and maps to the existing `PipelineRun` plus a `source` field.
  `workflow_id`/`run_id` become strings for CodeBuild and Jenkins IDs (migration).
- **Durability:** ingest stores the raw cleaned event first, then processes it; processing is idempotent on
  `(source, run id, attempt, status)`. In cloud mode events go through SQS with a dead-letter queue; locally a table-backed
  queue swept by the existing timer.
- **Alert rules:** per project, `match {repo, workflow, branch, statuses}` to `recipients [{channel, target}]`,
  plus "commit author" and a fallback channel. Replaces the single Slack/Teams URL (that URL becomes the first rule).
- **Outbox:** an alert is written to an outbox in the same step that changes alert state; a sender retries with backoff and
  records delivery. De-duplication: one alert per failing streak per rule, one "recovered" message when it goes green.

### 7.4 Environment switches (for a project's repo)
- **Network contract** per environment in Parameter Store, the only link to networking:
  `/<project>/<env>/network/mode` = `none | ours | vendor`, plus `vpc-id`, `private-subnets`, `security-group` when not `none`.
- **Stacks**, each deployable alone with `cdk deploy <Stack> --exclusively`:

| Stack | Created when | Notes |
|---|---|---|
| `network` | mode = ours | writes the contract |
| `fake-vendor-network` | dev rehearsal of vendor mode | separate pipeline; writes the same contract; destroyed after use |
| `endpoints` | endpoints on | gateway endpoints (S3, DynamoDB, free) always first; interface endpoints only if needed |
| `nat` | NAT on | |
| `data` | always | tables, buckets, keys; RETAIN, termination protection; never touched by a switch |
| `app` | always | reads the contract; `none` puts Lambdas outside any VPC |
| `edge`, `ops` | always | CloudFront/web; alarms, health check, backup plan |
| `dr` | DR copy on | replicas in the standby region |

- **Settings file** `infra/config/<env>.ts` holds every switch; `bin/app.ts` reads it. No `-c` flags that can delete resources.
- **One PR, fixed order.** The pipeline runs three stages:
  1. **up**: create or update switched-on stacks (network, endpoints, nat, dr) in parallel;
  2. **app**: `data`, then `app`, `edge`, `ops` in parallel;
  3. **down**: delete switched-off stacks in parallel.
  So turning the VPC off moves the app out (stage 2) before the VPC is deleted (stage 3); turning it on creates it (stage 1)
  before the app moves in. A failed stage only fails its own action; later stages that do not depend on it still run.
- **Safety gate** before any deploy: a script reads the CloudFormation change set and fails if a table, bucket or key would
  be replaced or deleted.
- **Environments page** writes only the settings file, through a PR with the diff and a cost note (e.g. "NAT gateway,
  about USD 30+ per month").

Dev defaults: network `none`, endpoints off, NAT off, DR off, tables billed per request.

### 7.5 Portal self-healing (cloud mode)
- Lambda alias with CodeDeploy canary; roll back automatically on error or latency alarm.
- Throttling: reserved concurrency on the portal function and a WAF rate rule on CloudFront.
- Every webhook and alert path through a queue with DLQ; a "Replay" button for admins.
- Health check every minute (Route 53 or a synthetic canary) on `/api/health`.
- Data: PITR (already on), S3 versioning on storage, AWS Backup plan, a monthly automated restore into a scratch table
  with the result posted as a Recovery row.
- **Option B:** DynamoDB global table replica and S3 replication to the standby region; a runbook pipeline that deploys
  `app` + `edge` there and switches traffic when the health check fails for N minutes (N to set, default 5), with a person's
  approval step for production.
- Local/Docker: container restart policy and a scheduled `portal.db` backup to `DATA_DIR/backups`.
- The portal's own CDK uses the same layout as 7.4 (it is its first user).

## 8. Refactor

Done after the design is approved. Every step ends with a check; stop if the check fails.

### 8.1 The portal's own CDK (`infra/`)
1. **Settings file.** Add `infra/config/dev.ts` and `prod.ts` with today's values; `bin/app.ts` reads them;
   `deploy-portal.yml` passes only `-c env=prod`. _Check: `cdk diff` shows no changes._
2. **Safety gate.** Add the change-set script and run it in `deploy-portal.yml`. _Check: it fails on a test diff that
   replaces a table._
3. **Split the easy stacks out first** (no state): `ops` (alarms, budget), then `edge` (CloudFront, web files), then
   `realtime`. Moving them recreates them; that is safe because they hold no data. _Check: portal URL and live updates work._
4. **Contract instead of values.** Stacks write IDs to Parameter Store and read them there. _Check: `grep -r
   "Fn.importValue\|exportName" infra/lib` returns nothing._
5. **Move `data` last** with `cdk refactor` (or RETAIN, remove from old stack, `cdk import` into the new one).
   Rehearse on a copy in dev first. _Check: safety gate passes; table ARNs unchanged; PITR still on._
6. **Pipeline stages** up, app, down, one CodeBuild action per stack. _Check: break the `ops` stack on purpose; `app` still deploys._
7. **Self-healing pieces** of 7.5, then **option B** (`dr` stack and runbook). _Check: a failover drill in staging
   recovers within target._

### 8.2 A client project's CDK (the portal proposes these as PRs, same order)
1. Add the settings file (no resource change).
2. Add the safety gate to the project's pipeline.
3. Split stateless stacks out.
4. Replace exports with the contract.
5. Move stateful resources last, rehearsed in dev.
6. Add the network switch (mode `none` in dev), then endpoints, NAT, DR switches.
Each PR is one Readiness row's fix; the row goes green when the check passes.

## 9. Delivery order

| Phase | Ships | Depends on |
|---|---|---|
| 1 | Readiness merge: new kinds, CI/CD + infra + recovery analysers, fix actions | none |
| 2 | Pipeline sources (CodeBuild, Jenkins), alert rules, outbox | none (parallel to 1) |
| 3 | Portal CDK refactor 8.1 steps 1–6 | none |
| 4 | Environment switches + scaffold + 8.2 PRs | 1, 3 (layout proven on the portal) |
| 5 | Portal self-healing and option B | 3 |
| 6 | Personal space and "Move to project" | none |

## 10. Left to the builder
- Exact standby region (must have AgentCore and the Bedrock models in use).
- Table and key names for alert rules, outbox and raw events (follow `infra/tables.json` and the repository pattern).
- How CodeBuild events reach the portal across accounts (EventBridge API destination with a signed header is the default).
- UI layout of Readiness groups and the Environments page, using existing components.
- The failover threshold N and who approves a production failover.

## 11. Risks
- Moving stateful resources between stacks can recreate them; the safety gate and dev rehearsal are mandatory.
- `cdk refactor` maturity is unverified; fall back to RETAIN + `cdk import`.
- Cost figures are typical AWS prices, not measured.
- Vendor VPCs with no internet need interface endpoints for every AWS service the app calls; the cost note must list them.
