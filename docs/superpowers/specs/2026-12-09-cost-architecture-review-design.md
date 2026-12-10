# Cost & architecture review

Date: 2026-12-09. Status: approved by the owner ("ok", 2026-12-09). Reviewed by a builder check (code mismatches fixed; Claude's calls marked).

## Intent

A project's solution (planned or already being built) is reviewed for its AWS architecture and its running cost, so the team
can improve the design and cut cost, for a client (as an offer) or for an in-house project. The review must work:

- **before anything is built**: only design documents exist (solution design, FSD, diagrams, notes);
- **while it is being built or running**: there are also repositories with infrastructure code and maybe a deployed AWS account.

Billing access (Cost Explorer) is often not granted on client accounts, so the review works from the **architecture first** and
treats real spend as an optional extra. The result is shown on an interactive map in the style of
<https://designed-to-scale.vercel.app> (a lesson-like walkthrough) that shows at a glance which parts can be optimised.

## Goals

1. A user starts a review from the project with whatever exists: Knowledge documents, repositories, attachments, and a
   description of the expected workload (free text plus optional numbers).
2. An agent session reads those sources (and the project's AWS account read-only, when chosen) and returns a structured review:
   components, connections, estimated monthly cost per component as a range, assumptions, and findings with savings and effort.
3. Every number that was not given by the user or measured is labelled **assumed**, and listed so the user can correct it and
   run the review again.
4. The portal draws the review: an isometric architecture canvas with green / amber / red tiles, a step-through
   (layers, then findings), a metric strip (total cost, findings, possible saving) and an explanation panel.
5. Reviews are versioned; older versions stay readable.
6. A review exports as JSON, Markdown and Word, to hand to a client.

## Non-goals (v1)

- No change to AWS of any kind. The existing guard (FR-GUARD-1) stays as it is: agents only read.
- Not a billing-accurate quote. Costs are estimates with ranges.
- No scheduled reviews or savings tracking over time (can come later through a loop spec).
- AWS only. Azure and Google Cloud are out of scope.
- No new AWS SDK client on the server. Everything AWS goes through the agent's read-only CLI in its session.

## Anti-goals (a failure even if it works)

- Estimates shown as exact figures, or assumptions hidden.
- A review that fails, or silently gives worse results, because Cost Explorer or another permission is missing. Missing access
  must be stated in the review and the review must finish.
- AWS keys, secrets or account credentials ending up in the review, the export or the browser.
- Agent-written HTML or script running in the portal (the agent writes data, the portal draws it, as for Blueprints).

## Constraints

- Follow the repository's rules (CLAUDE.md): `npm run qa` per commit, `npm run qa:full` before a pull request, new test files in
  `test/test-map.json`, no network in tests.
- Both storage backends (SQLite and DynamoDB) as every other module (`server/repositories/*-sqlite.ts` / `*-dynamodb.ts`); the whole
  spec must stay well under a DynamoDB item (400 KB), as Blueprints does (300,000 characters).
- Runs go through the existing session machinery (`resolveCreateAi`, budget, queue, lead agent, trust-tools, engines).
- Cost Explorer calls cost about USD 0.01 each and are billed to the reviewed account.
- Light and dark themes, phone width without horizontal scroll, respects reduced motion.

## Approaches

| | How | Trade-off |
|---|---|---|
| **A. Agent review session (chosen)** | The user fills a form; the portal starts a read-only session like Diagrams and Blueprints; the agent reads documents, infrastructure code and (optionally) the AWS account, and writes `cost-review.json`; the server validates, derives totals and statuses, stores a version; the page draws it. | Works with documents only, so it covers projects that haven't started. Reuses sessions, budget, guards and versioning. Estimates come from the agent's pricing knowledge, so runs can differ a little; each review uses tokens. |
| B. Fixed analyser, no AI | The server parses CDK / Terraform / CloudFormation, prices from a table, fixed rules. | Reproducible, but useless for not-started projects (no documents) and a lot of parser work. |
| C. Hybrid | The agent extracts components and workload; the server prices them from a bundled price table. | Reproducible numbers, but the price table has to be maintained by hand and unknown services get no cost. Can be added on top of A later. |

The owner chose **A** ("yes" on 2026-12-09) because it is the only one that covers both stages and it builds on what the portal
already does.

## Decided with the owner

- Works for projects at any stage; architecture first, Cost Explorer optional.
- A **text box** for the workload in the portal, plus optional numbers; the review proposes numbers for anything left blank and
  marks them as assumed.
- Approach A.
- Page layout as sketched (below): reviews and inputs on the left, isometric canvas with metric strip in the middle,
  explanation panel on the right, step timeline at the bottom. Findings cover cost and also reliability, security, performance
  and operations, each labelled.
- Markdown and Word export (proposed, accepted).
- AWS keys reach a review session only when the user ticks *Use the project's AWS account*, enforced in the runner (option 1 of
  the builder-check question, 2026-12-09).

## Design

### Where it lives

A new **Cost review** tab in the **Create** hub (`web/src/pages/Create.jsx`), next to Diagrams, Documents, Decks and Blueprints.
A new module `cost-reviews` built on the same pattern as Blueprints:

| File | Role |
|---|---|
| `server/cost-review-spec.ts` | The text side: spec types, limits, validation, derived values, the agent prompt, Markdown rendering. No database, no file system. |
| `server/cost-reviews.ts` | Routes, run start, output processing, versions, export. |
| `server/repositories/cost-reviews-data{,-sqlite,-dynamodb}.ts` | Storage (review records and versions). |
| `web/src/pages/CostReviews.jsx` | List, create form, version picker. |
| `web/src/components/CostReviewViewer.jsx` | The canvas, step-through, panels. |
| `web/src/styles/cost-review.css` | Styles. |
| `test/cost-reviews.test.ts` | Tests; registered in `test/test-map.json` as module `cost-reviews`. |

Routes (viewer can read, editor can create, refresh, import and delete; same access checks as Blueprints):

```
GET    /api/projects/:id/cost-reviews                          list, limits, whether the project has an AWS account
POST   /api/projects/:id/cost-reviews                          create + start a run
POST   /api/projects/:id/cost-reviews/import                   create from a cost-review.json, no agent
GET    /api/projects/:id/cost-reviews/:rid                     the review and its latest version
DELETE /api/projects/:id/cost-reviews/:rid                     delete with all versions
POST   /api/projects/:id/cost-reviews/:rid/refresh             new run; may change inputs (e.g. corrected assumptions)
POST   /api/projects/:id/cost-reviews/:rid/import              add a version from a spec
GET    /api/projects/:id/cost-reviews/:rid/versions            versions, newest first, without specs
GET    /api/projects/:id/cost-reviews/:rid/versions/:v         one version with its spec
GET    /api/projects/:id/cost-reviews/:rid/versions/:v/download?format=json|md|docx
```

Status, errors, `generating` → `ready` / `error`, the previous version kept on a failed refresh, the `*.updated` event: as
Blueprints.

### Inputs (create and refresh)

| Field | Rule |
|---|---|
| `name` | optional, ≤120 chars; default "Cost review: <project>" |
| `repoIds` | 0–8 project repositories |
| `docIds` | 0–20 Knowledge documents, staged with `stageKnowledgeDocs` (`server/create-context.ts`, the generated-docs path; Blueprints has no documents). It skips documents that are not ready, so the source check counts *staged* documents. |
| `attachmentIds` | as Blueprints / Diagrams |
| `workload.text` | optional free text, ≤4000 chars |
| `workload.numbers` | optional: `users`, `requestsPerDay`, `peakMultiplier`, `storageGb`, `filesPerMonth`, `dataTransferGbPerMonth`; non-negative numbers |
| `region` | AWS region code; default the project AWS account's region, else `ap-southeast-1` |
| `useAwsAccount` | only allowed when the project has a default AWS account (`readDefaultId`) **and** the chosen AI runs in the cloud (AgentCore); otherwise 400, and the form shows the checkbox disabled with the reason. See "AWS access per session" below. |
| `allowCostExplorer` | only with `useAwsAccount`; default on; the prompt limits the agent to 20 Cost Explorer calls (a prompt rule, not a hard limit: 20 calls ≈ USD 0.20). The number of `aws ce` calls the session made is counted from its tool events and shown in the review's data sources. *Builder's call, made by Claude.* |
| `leadAgent`, AI choice | as Blueprints. Like Blueprints, the run is always trusted on real engines (`trust_tools: 1`, a one-shot run cannot ask for approval); FR-GUARD-1 still blocks every write. No trust toggle in the form. |

At least one source is needed: a repository, a document, an attachment, or workload text. Otherwise 400 with a plain message.

### AWS access per session (owner's decision, option 1)

Today `server/agent/runner.ts` sets `runnerAwsEnv = projectAwsEnv(projectId)` for **every** cloud (AgentCore) run of a project
with a default AWS account, and local runs never get keys. The owner chose to make the review's checkbox real:

- Sessions get a new setting, `aws_access`: `project` (today's behaviour, the default for every existing and new session of every
  other feature) or `none`. Stored on the workflow (both storage backends; a migration that defaults existing rows to `project`).
- The runner passes `runnerAwsEnv` only when `aws_access` is `project`. With `none` the agent gets no AWS keys at all, on any engine.
- A cost review sets `aws_access: 'none'` unless `useAwsAccount` is on. With it on, the engine must be a cloud one (local runs
  still get no keys; the review refuses rather than pretending).
- Nothing else changes for other features. Tests pin both sides: a `none` workflow gets no `runnerAwsEnv`; a `project` workflow
  still does; existing session tests stay green.
- The review's `dataSources.awsAccount` is `not-used` exactly when `aws_access` was `none`.

### What the agent does (prompt, in `cost-review-spec.ts`)

1. Read the staged documents, attachments and repositories. Infrastructure code (CDK, SAM, CloudFormation, Terraform,
   Serverless) is the strongest evidence of what exists; documents are the evidence for what is planned.
2. With `useAwsAccount`: read-only `aws ... describe/list/get` calls to confirm what is deployed and spot idle or forgotten
   resources (unattached volumes, old snapshots, idle NAT gateways, over-provisioned capacity). An `AccessDenied` is recorded in
   `dataSources`, never a reason to stop.
3. With `allowCostExplorer`: try `aws ce get-cost-and-usage` (last 3 full months, by service). Denied → record and carry on with
   estimates. Allowed → costs for those services are `billed`.
4. Price everything else from public AWS on-demand prices for the region, as a low–high monthly range, stating the
   assumptions used. Use the user's numbers first; fill gaps with proposed numbers marked `assumed`.
5. Find improvements: cost (right-sizing, Graviton, Savings Plans/RIs, storage classes, lifecycle rules, VPC endpoints instead
   of NAT, on-demand vs provisioned, log retention, idle resources…) and architecture (reliability, security, performance,
   operations). Each finding names its components, why, the fix, the saving range (cost findings), effort and sources.
6. Write `cost-review.json` in the run folder. No secrets, no access keys, no account credentials in it.

### The spec (`cost-review.json`)

```jsonc
{
  "version": 1,
  "title": "Loan portal",
  "summary": "Markdown, ≤20,000 chars",
  "stage": "design" | "building" | "running",      // what the evidence showed
  "region": "ap-southeast-1",
  "pricedAt": "2026-12",                            // month the prices are from
  "currency": "USD",
  "dataSources": {
    "documents": 3, "repositories": 2,
    "awsAccount": "used" | "denied" | "partial" | "not-used",
    "costExplorer": "used" | "denied" | "not-used",
    "notes": ["ce:GetCostAndUsage denied; costs are estimates"]
  },
  "assumptions": [
    { "id": "a1", "label": "Loan applications per day", "value": "500", "source": "user" | "assumed" | "measured" }
  ],
  "components": [
    {
      "id": "c1", "name": "Document processing Lambdas", "service": "lambda",
      "layer": "edge" | "api" | "compute" | "data" | "messaging" | "network" | "security" | "observability" | "other",
      "count": 12, "config": "1024 MB, x86, ~2 s avg",
      "evidence": "design" | "code" | "deployed" | "billed",
      "monthlyCost": { "low": 40, "high": 90, "basis": "estimated" | "billed" },   // for the whole group (all `count` items)
      "assumptionIds": ["a1"],
      "sources": [{ "kind": "doc" | "file" | "aws" | "cost-explorer", "ref": "infra/lambda.ts:41" }]
    }
  ],
  "connections": [{ "from": "c0", "to": "c1", "label": "invokes" }],
  "findings": [
    {
      "id": "f1", "title": "NAT Gateway carries S3 traffic",
      "category": "cost" | "reliability" | "security" | "performance" | "operations",
      "severity": "high" | "medium" | "low",
      "componentIds": ["c5"],
      "saving": { "low": 120, "high": 180 },       // monthly; cost findings only, else null
      "effort": "S" | "M" | "L",
      "why": "Markdown", "fix": "Markdown",
      "sources": [{ "kind": "file", "ref": "infra/vpc.ts:41" }]
    }
  ],
  "billedOther": [{ "service": "AWS Support", "monthly": 29 }],   // billed spend not attributed to a component (Support, tax, unmodelled services)
  "questions": ["Is the 7-year retention a regulatory need?"]
}
```

**Validation** (reject the version with a clear error, like Blueprints): JSON size ≤300,000 chars; ids unique; every reference
(`from`, `to`, `componentIds`, `assumptionIds`) exists; `low ≤ high`, all costs ≥0 and finite; enums as above; limits
(components 60, connections 120, findings 40, assumptions 40, sources 10 per item, text fields bounded); `saving` only on
`cost` findings; Markdown fields are text only (the viewer renders them with the portal's safe Markdown component).
A light secret scrub (`redactSecrets`, exported from `server/agentcore-memory.ts`) runs over all text fields before storing.

**Derived by the server, never trusted from the agent** (stored with the version so exports and UI agree):

- `totals.monthly = { low: Σ low, high: Σ high }` over components, **plus** `Σ billedOther` on both ends, so billed spend that fits no component is never dropped (shown as an "Other billed" line in the strip and exports). *Claude's call.*
- `totals.saving = { low: Σ, high: Σ }` over cost findings, capped at the components' total;
- each component's `status`: `saving` (red) if it has a cost finding with saving, `optimise` (amber) if it has any other
  finding, else `ok` (green);
- `assumedCount` (assumptions with source `assumed`).

### The page

```
┌ Reviews ────┐┌ Loan Portal · Review v3 · 9 Dec ──────────────┐┌ Finding 2 of 7 ───── SAVING ┐
│ v3  9 Dec ● ││ $1.2k–1.6k/mo │ 7 findings │ save ~$420/mo  ││ NAT Gateway carries S3     │
│ v2  2 Dec   ││ [Replay] [Cost heat ▢] [Findings only ▢]      ││ ~$120–180/mo · effort: S   │
│ v1 28 Nov   ││   [CloudFront]──▶[API GW]──▶[Lambda ×12]      ││ Why: …   Fix: …            │
│ + New review││                       │         │  amber       ││ Source: infra/vpc.ts:41    │
│ Inputs      ││                  [Cognito]  [NAT GW] red      ││ [◀ Back]   [Next finding ▶]│
│ Assumptions ││  ● fine  ● could optimise  ● clear saving     │└────────────────────────────┘
└─────────────┘└ ①Overview ②Edge ③API ④Compute ⑤Data … ⑦Recap ┘
```

- **Look:** follows the reference: warm cream surfaces, grid paper canvas background, monospace headings, rounded "chip"
  labels with a dark outline and offset shadow, isometric tiles. Its own CSS tokens scoped to the review page, with a light and a
  dark set keyed off the portal's light/dark switch (`web/src/styles/tokens.css`, `data-theme`). The named themes in
  `docs/themes` are not followed on this page. *Claude's call.*
- **Canvas:** inline SVG drawn by the portal, no new dependency. Isometric tiles laid out by layer (fixed layer order as columns
  or bands; components in a layer stacked), connections as paths, each tile with a service label, `×count`, its cost range and
  a status colour. Click a tile: the right panel shows its config, cost, evidence, assumptions, findings and sources. Pan and
  zoom are allowed; on a phone the canvas scrolls inside its own box.
- **Metric strip:** total monthly range, number of findings by category, possible saving, data-source badges
  ("Cost Explorer: denied → estimates"), number of assumed values.
- **Step-through:** steps are generated by the viewer, not by the agent: Overview → one step per non-empty layer (highlight
  its tiles, animate the request dots along its connections) → one step per finding, ordered by saving high to low then
  severity → Recap (savings table). Keys ← → step, R replay, Space pause. Reduced motion: no animation, highlight only.
- **Toggles:** *Cost heat* (tile tint by share of total cost), *Findings only* (dim tiles without findings).
- **Left column:** versions; inputs (workload text and numbers); the assumptions list with *Correct and re-run*, which opens
  the refresh form pre-filled with the assumptions turned into workload numbers/text.
- **Create form:** sources (repositories, Knowledge documents, attachments), workload text box, the optional numbers, region,
  *Use the project's AWS account (read-only)* (disabled with a link to Setup when none), *Try Cost Explorer (~USD 0.01 per call,
  billed to that account)*, AI / lead agent as Blueprints.
- While generating: the session card/banner as for the other Create items, with a link to the session.

### Export

- `json`: the stored spec plus derived values. (Blueprints only exports JSON; Markdown and Word are new here.)
- `md`: rendered by `cost-review-spec.ts` (summary, data sources, totals, component cost table, findings by saving, assumptions,
  questions, "estimates, not a quote" note).
- `docx`: that Markdown through `markdownToDocx` (`server/markdown-docx.ts`), no diagrams needed in v1.

### Tests (no network)

- Spec: validation (good spec, every rejection rule), derived totals and statuses, secret scrub, Markdown render.
- Runner: `aws_access: 'none'` → no `runnerAwsEnv`; `project` → unchanged.
- Routes: access (viewer / editor / non-member), input validation (no source → 400, `useAwsAccount` without an account or on a
  local engine → 400,
  `allowCostExplorer` without `useAwsAccount` → 400), import, versions, download formats, delete.
- Output processing: missing file, invalid JSON, invalid spec on first run (error) and on refresh (previous version kept).
- Prompt: contains the workload, numbers, region, AWS / Cost Explorer instructions only when chosen.
- UI smoke: in section 5 (Create), import a sample review, step through to a finding, open a tile.

### Documentation

`docs/requirements-spec.md` gets FR-COST rows; `docs/user-guide.md` a section; `web/src/lib/help-content.js` a help entry.

## Left to the builder

- Exact isometric geometry, icon artwork per service (simple glyphs are fine; reusing the draw.io AWS icons is optional),
  animation timings, how the layout handles 60 components.
- Wording of the prompt beyond the rules above, as long as the tests pin the rules.
- Table and column names, migration number, event name.
- Whether the refresh form's "correct assumptions" mapping is smart or a plain pre-filled text box.
