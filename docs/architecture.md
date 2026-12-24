# Kyuubit architecture

_Developer onboarding guide. Read this first, then open the code. The same text is shown inside the portal at `#/architecture` (the **Architecture** button on the Help page), so keep this file the single source._

## The 60-second picture

Kyuubit (the code and package are still called `agent-portal`) is a self-hosted web portal that runs AI coding agents on your repositories. One Node.js server serves a React single-page app and a JSON/SSE API. Users create **projects**; inside a project they start **sessions**; a session is a goal that the portal drives through one or more **agent runs** on an **engine** (Claude Code, Kiro, Codex or Cursor, or the built-in Demo engine) until it is done, blocked, or hits a limit.

The same server code runs in two **deployment modes**:

| | Local / Docker | Cloud (AWS "Path B") |
|---|---|---|
| Server | one long-lived Node process (`npm start`, `compose.yml`) | AWS Lambda behind Lambda Web Adapter, CloudFront in front |
| Data | SQLite file `portal.db` (`node:sqlite`) | DynamoDB tables |
| Files | `DATA_DIR` on disk | S3 |
| Agents | child processes on the same machine | Bedrock AgentCore microVMs (one runner image per engine) |
| Live updates | in-process SSE | AppSync Events over WebSocket |
| Timers | `setInterval` | EventBridge Scheduler invoking `/internal/events` |

Almost every design rule below exists to keep **one codebase working in both modes**.

```mermaid
flowchart LR
  U[Browser: React SPA] -->|HTTPS /api, SSE| S[Portal server<br/>Node.js]
  S --> DB[(Data layer<br/>SQLite or DynamoDB)]
  S --> F[(Files<br/>disk or S3)]
  S -->|spawn| E1[Local engines<br/>Claude Code, Kiro, Codex, Cursor, Demo]
  S -->|invoke| AC[AgentCore runners<br/>cloud mode]
  E1 --> LLM[Anthropic API / Bedrock / Kiro / OpenAI]
  AC --> LLM
  S --> EXT[GitHub, CodeCommit, Jira, Slack, Telegram, MCP servers]
  EXT -->|webhooks| S
```

## Repository map

```text
server/          the whole backend (TypeScript, run with tsx, bundled by esbuild into dist/server.mjs)
  index.ts         start-up: config, storage, DB, repositories, route registration, timers
  http.ts          tiny router on node:http (router.get/post/sse, requireAuth, sendJson)
  db.ts            SQLite schema and append-only migrations
  repositories/    data-access layer: interface + *-sqlite.ts + *-dynamodb.ts per entity
  agent/           engines (claude-code, kiro, codex, cursor, demo), runner, tool policy, AgentCore bridges
  workflows/       the session lifecycle: driver, loop, recovery, slash commands, working copies
  autofix/ pipelines/ automations/ api-sim/ testing/ telegram/ flows/ assistant/   feature areas
  *.ts             one file per feature: knowledge.ts, review.ts, diagrams.ts, docgen.ts, jira.ts, vault.ts ...
web/src/         the React SPA (esbuild, no framework router)
  App.jsx          shell and route switch      pages/   one file (or folder) per page
  components/      shared UI                  lib/     client logic, api.js, router.js, help-content.js
  styles/          CSS, imported by styles.css
agent-runner/ kiro-runner/ codex-runner/ cursor-runner/
                 container images for the cloud runners (AgentCore HTTP contract on :8080)
infra/           AWS CDK stacks (portal, runners, realtime, deploy role); tables.json = DynamoDB design
test/            ~400 test files (node:test) + test/ui/smoke.ts; test-map.json groups them by module
docs/            user guide, requirements, plans/ (design history), superpowers/specs (feature designs)
scripts/         build, QA report, test-map check, DynamoDB table dump, pack installers
```

## How a request flows

1. The browser calls `fetch` through `web/src/lib/api.js`. Every state-changing call carries the CSRF header `x-requested-with: agent-portal`.
2. `server/http.ts` matches the route. Routes are registered once at start-up by `registerXxxRoutes()` functions listed in `server/index.ts`. A new feature adds its register function there.
3. `requireAuth` resolves the signed-in user (cookie session, or an API token for scripts and MCP).
4. The handler checks **project access** (`project-access.ts`: roles `owner`, `editor`, `viewer`) and any **permission rules**, then calls the feature module.
5. The feature module reads and writes through a **repository**, never through `db.ts` directly, so it works on SQLite and DynamoDB.
6. State changes are announced with `emit(projectId, event)`; browsers subscribed to that project update without polling.

## Projects, sessions and runs

The vocabulary in the UI differs from the code in a few places. This table saves hours.

| In the UI | In code and database | Notes |
|---|---|---|
| Project | `projects`, `project_members` | holds repositories, agents, skills, knowledge, vault, settings, budget |
| **Session** | table `workflows`, `server/workflows/*` | a saved goal plus its state, engine, lead agent, limits |
| One agent turn | table `p6_runs`, `executeRun` in `agent/runner.ts` | a session has one or many runs ("iterations") |
| Run events | `workflow_events`, `emitRunEvent` | every message, tool call, approval and cost record |
| **Workflows** page | `server/automations/*` | a different thing: a visual chain of agent tasks, conditions and approvals |
| Loop spec | `loop-specs.ts`, `loop-triggers.ts`, `workflows/loop.ts` | a reusable recipe that starts looping sessions on a trigger |
| Flow (recipe) | `server/flows/*`, see `docs/flows.md` | a multi-step recipe where each step is a child session |

### Session lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant API as Routes
  participant D as workflows/driver.ts
  participant R as agent/runner.ts
  participant G as tool-policy + guardrails
  participant E as Engine
  B->>API: create session / send message
  API->>D: startRun(sessionId)
  D->>D: concurrency + iteration limits, create run row
  D-->>R: runInBackground("execute-run")
  R->>R: prepare work dir, repos, agents, skills, MCP, secrets
  R->>E: runClaudeCode / runKiro / runCodex / runCursor / runDemo
  loop every tool call
    E->>G: may this run it?
    G-->>E: allow / block / ask
    G-->>B: approval card in Inbox and session (when ask)
  end
  E-->>R: events, cost, result
  R-->>B: emitRunEvent (SSE or AppSync)
  R->>D: run finished
  D->>D: loop.ts decides: continue, done, blocked, limit
```

Key facts to remember:

- `startRun` in `workflows/driver.ts` enforces one active run per session, the iteration limit and the portal-wide cap (5 concurrent runs; admins tune caps in `control-plane.ts`). It writes the run row, then hands off to `runInBackground`.
- `executeRun` in `agent/runner.ts` is the most critical file. It builds the working folder, loads permissions, picks the engine from `workflow.engine`, and finalises cost and status. The engine is a plain function that receives a `RunContext` and emits events through it.
- Loop sessions (`workflows/loop.ts`, `loop-iteration.ts`) keep their state as JSON on the session row so they survive between runs. Each next iteration goes back through `startRun`.
- Messages sent while an agent is mid-turn are queued as events and start the next turn when the current one ends (`continueWithQueuedMessages`).
- Runs whose process vanished (Lambda recycled, container killed) are found by `sweepLostRuns`, which runs every minute with the idle-stop job, and recovered.
- Delegation lets an agent start **child sessions** through the `delegate_session` tool (`delegation.ts`). The result is posted back to the parent.

## Engines and agent safety

| Engine | Local implementation | Cloud runner |
|---|---|---|
| Claude Code | `agent/claude-code.ts` using `@anthropic-ai/claude-agent-sdk`; providers Anthropic API or Bedrock | `agent-runner/` |
| Kiro | `agent/kiro.ts` driving `kiro-cli` | `kiro-runner/` |
| Codex | `agent/codex.ts` using the Codex app-server protocol | `codex-runner/` |
| Cursor | `agent/cursor.ts` | `cursor-runner/` |
| Demo | `agent/demo.ts` scripted scenario, no model | none |

Rules that every engine must obey:

1. **One decision point for tools.** Every tool call goes through `agent/tool-policy.ts` (folder check, `guard.ts`, the run's permission rules from `guardrails.ts`, then approvals). There are no hard-coded blocked-command lists elsewhere; changing a rule means changing the data or this module.
2. **The policy file is shared.** `tool-policy.ts`, `guard.ts` and `env-scrub.ts` are copied into the runner images at build time, so a call is judged identically on your machine and inside a microVM. Keep these modules dependency-free. After a change to them, rebuild and redeploy the runner images (agent-runner for the stricter asking): until then cloud runs behave as before.
3. **Writes stay inside the working folder**, links followed. Secrets are scrubbed from the agent's environment (`env-scrub.ts`).
4. **No silent engine fallback.** If an engine cannot run, the session pauses and asks a person to switch (`engine_switch` event).
5. **Cloud approvals** travel as `approval-request` events from the microVM; `agent/agentcore-bridge.ts` re-checks them with the portal's own rules, asks a person, and answers the same microVM.

AgentCore details: one microVM per portal session (`agentCoreSessionId` in `agent/agentcore-session.ts`), a saved workspace snapshot between turns (`runner-snapshot.ts`), engines switched to AgentCore only when the matching `PORTAL_*_AGENTCORE_RUNTIME_ARN` is set (`agent/cloud-engine.ts`).

## Data layer

- **Repository pattern** (`server/repositories/`, rationale in `docs/plans/2026-11-02-repository-pattern.md`): each entity has an interface file, `*-sqlite.ts` and `*-dynamodb.ts`. `backend.ts` decides once at start-up: `USE_DYNAMODB=true` switches the whole portal. Never mix.
- **Add a field or entity** in all three files and in `infra/tables.json` (regenerate with `node --import tsx scripts/dump-dynamo-tables.ts`). Contract tests such as `test/auth-repo.test.ts` run the same assertions against both backends.
- **SQLite migrations** in `server/db.ts` are append-only and idempotent (`CREATE TABLE IF NOT EXISTS`). Never edit an applied migration; add a new one. A database from before the current baseline is refused, not upgraded.
- **Files** go through the storage backend (`server/storage/`: `local.ts` or `s3.ts`, chosen in `initStorage`). Do not use `fs` on `dataDir` for durable data; Lambda disk is temporary.
- **No in-memory truth.** On Lambda each invocation may be a new process, so anything that must outlive a request (approvals, locks, device-login state, queues) lives in the data layer. Module-level `Map`s are caches only.

## Live updates

- `events.ts` is the in-process SSE bus: `emit(projectId, ev)` for a project, `emitGlobal(ev)` for everyone. Routes such as `/api/projects/:id/events` and `/api/runs/:id/events` replay past events then stream new ones.
- In cloud mode `realtime.ts` publishes the same events to AppSync Events channels (`/project/<id>`, `/global/portal`, `/run/<id>`). The browser asks `/api/realtime/config` for a short-lived signed token, and `web/src/lib/realtime.js` subscribes over WebSocket. Enabled when `PORTAL_EVENTS_HTTP_DOMAIN` is set; otherwise it is a no-op.
- Front-end pages should use the shared hooks in `web/src/lib/` (`useRunStream`, `events.js`, `useMissionSnapshot`) instead of opening their own streams.

## Background work and schedules

- **`runInBackground(job, args)`** (`background-jobs.ts`): locally a `setImmediate`; on Lambda the portal invokes itself asynchronously and the job runs under `POST /internal/events` for up to 15 minutes. Jobs must be resumable. Register a handler with `registerBackgroundJob`.
- **Long jobs** (scans, knowledge processing, test runs, code graph) can run on a dedicated AgentCore job runtime (`job-runtime.ts`, `Dockerfile.jobs`) when `PORTAL_JOB_RUNTIME_ARN` is set; if that fails the job falls back to Lambda.
- **Periodic jobs** are declared once in `scheduled-jobs.ts` (`JOBS`): `idle-stop` (which also sweeps lost runs), `loop-triggers`, `api-test-runs`, `session-cleanup`, `attachment-cleanup`. Locally `index.ts` runs them from timers; in AWS EventBridge Scheduler calls them. Add new periodic work there, not with a bare `setInterval`.
- **Loop triggers** (`loop-triggers.ts`): manual, cron, interval, webhook (HMAC-signed), GitHub and Jira events. Unattended sessions run as the person who set the trigger up, never trust all tools, and are rate limited per spec.

## Feature areas

Each area owns a route file, a repository, a page in `web/src/pages/`, a topic in the in-portal Help, and a module in `test/test-map.json`.

| Area | Server entry points | What it does |
|---|---|---|
| Knowledge and Learn | `knowledge*.ts`, `learn.ts`, `convert.ts` | upload, convert to Markdown, index (FTS and S3 Vectors embeddings), cited answers, team questions, decisions log |
| Create | `diagrams.ts`, `docgen.ts`, `generated-docs.ts`, `presentations.ts`, `drawio*.ts` | Mermaid and draw.io diagrams, Word and Markdown documents, PowerPoint decks, versioned and flagged stale |
| Code review | `review.ts`, `review-lifecycle.ts`, `pull-requests.ts`, `session-pr.ts` | branch or PR review, findings, posting to GitHub, automatic PRs from sessions |
| Auto-fix and Pipelines | `autofix/`, `pipelines/` | CI failures and findings to guarded fix sessions and draft PRs; deploy workflow monitoring |
| Workflows | `automations/` | visual workflow editor and run engine (Lambda or Step Functions in cloud) |
| Tests and API simulation | `testing/`, `api-sim/` | Playwright-based test runs and generated cases; mock APIs from OpenAPI, Postman or Excel |
| Integrations | `git-connections.ts`, `jira.ts`, `integrations.ts`, `mcp-routes.ts`, `telegram/`, `gmail.ts` | external systems and MCP servers handed to agents |
| Portal as MCP server | `mcp-server.ts`, `portal-data-mcp.ts` | agents and other tools call the portal (start sessions, read knowledge) with scoped tokens |
| Admin | `governance/`, `permissions.ts`, `audit.ts`, `control-plane.ts`, `api-tokens.ts` | users, rule groups, audit log, caps and drain mode, tokens |
| Cost | `usage.ts`, `insights.ts`, `dashboard.ts`, `budget` repository, `agent/pricing.ts` | per-run cost, budgets, dashboards |

## Front end

- **Build:** `scripts/build.mjs` bundles `web/src/main.jsx` with esbuild into `dist/web` and the server into `dist/server.mjs`. There is no dev server; `npm run dev` rebuilds the web bundle and runs the server with tsx.
- **Routing:** hash router in `web/src/lib/router.js`. `#/p/<projectId>/<tab>/...` is a project page, `#/<tab>` is a portal page. `App.jsx` holds the route switch; the left menu is `components/Rail.jsx`; `CommandPalette.jsx` indexes pages and Help topics.
- **Data:** pages call `api.js` and subscribe to events. There is no global store; state lives in the page or in small hooks under `lib/`.
- **Safety:** Markdown goes through `marked` then DOMPurify; Mermaid runs with `securityLevel: strict`. Never use `dangerouslySetInnerHTML` with unsanitised text.
- **Styling:** plain CSS files in `web/src/styles/`, tokens in `tokens.css`, imported from `styles.css`. Themes live in `shared/themes`.
- **Docs inside the app:** `lib/help-content.js` is the user guide (plain data, tested by `test/help-content.test.ts`). Every rail page needs a Help topic.

## Security model in brief

- Passwords hashed in `auth.ts`, optional MFA (`mfa.ts`, `step-up.ts`), sessions in cookies, API tokens with scopes for scripts and MCP.
- Secrets (provider keys, Git tokens) are encrypted with `PORTAL_SECRET_KEY` (`secrets.ts`, `credentials.ts`); in AWS the key lives in Secrets Manager.
- Cloud API calls must carry the CloudFront secret header; `/internal/events` accepts only the scheduler secret.
- Agents never see portal secrets; integrations are passed through a per-run MCP proxy, and cloud runners get short-lived signed tokens.
- Unattended automation never gets "trust all tools". Pushes to protected branches are blocked.
- Tests must not touch the network; stub AWS, GitHub, Telegram and model calls.

## Working on the code

```bash
npm ci && npm ci --prefix agent-runner && npm ci --prefix kiro-runner   # once
cp .env.example .env     # set PORTAL_SECRET_KEY (openssl rand -hex 32)
npm run dev              # http://127.0.0.1:8787, starts in Demo mode
npm run qa               # before every commit: typecheck, test map, tests of the affected modules
npm run qa:full          # before every push or PR: everything, including build and UI smoke
npm run deps:check       # report outdated npm packages in every package root (deps:update applies patch and minor, then verifies; pins in scripts/deps-pinned.json)
```

Rules of the house (full text in `CLAUDE.md`):

1. Every change keeps all tests green. Fix a failing test at its cause; never skip, delete or loosen one.
2. New test files must be listed in `test/test-map.json` under their module (`npm run test:map:check`).
3. Tests are offline. Use the fakes in `test/fixtures.ts` (fake SDK, fake Kiro) and stub the rest.
4. Merge only when CI is green on the latest commit.

### Where do I change X?

| I want to... | Start here |
|---|---|
| add an API endpoint | the feature's `server/<area>.ts`, a `registerXxxRoutes`, then register it in `server/index.ts` |
| add a field to stored data | the repository interface, both implementations, `infra/tables.json`, a new migration in `db.ts` |
| add a page | a new file in `web/src/pages/`, a route in `App.jsx`, an item in `Rail.jsx` (the collapsed rail has a fixed height budget, checked by the UI smoke test), a topic in `help-content.js` |
| change what an agent may do | `agent/tool-policy.ts`, `agent/guard.ts`, `guardrails.ts` rules (and rebuild runner images) |
| support a new engine | `agent/<engine>.ts`, a branch in `runner.ts`, a `*-runner/` image, `cloud-engine.ts`, engine lists in settings and UI |
| add periodic or long work | `registerBackgroundJob` and `scheduled-jobs.ts` |
| add a session slash command | `workflows/slash-commands.ts`, `workflows/session-commands.ts` |
| add a built-in loop spec or workflow template | `loop-specs.ts`, `automations/templates.ts` |
| change the cloud infrastructure | `infra/lib/*.ts`, deploy with CDK (see `infra/README.md`, `docs/deployment/`) |

## Where to read next

- `docs/user-guide.md` and Portal › Help: what each page does for users.
- `docs/requirements-spec.md`: decisions (D-1...) and requirement ids (FR-...).
- `docs/plans/`: why the cloud architecture looks the way it does (start with `2026-11-02-full-cloud-portal-plan.md`).
- `docs/superpowers/specs/`: design notes for recent features (auto-fix, knowledge from code, cost review ...).
- `docs/flows.md`, `docs/codex-deployment.md`, `docs/deployment/`: flows, Codex, and AWS deployment.
- `CLAUDE.md`: the test and QA rules every contributor and agent follows.
