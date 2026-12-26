# Autonomous delivery: live verification

**Status: incomplete / in progress.** The full new-task sequence through a real
PR, independent review, successful GitHub CI, confirmed merge and Dashboard
result has not yet been demonstrated.
Do not treat the earlier mocked integration tests as that proof.

## Verification target

Exercise the real local portal with its existing Codex account and GitHub
connection: task → PR → separate review → fixes if required → passing checks on
the reviewed SHA → portal-managed merge → Dashboard evidence. Do not manually
merge the PR or relax checks to make the verification pass.

- Repository: `Yusei0205/agent-portal`; target branch: `main_v3`.
- Session: `aac9fe4f-e723-45f7-af0d-064b3d0de440`.
- [Open the live session](http://127.0.0.1:8787/#/p/23fae2d5-d541-4c0c-8e05-90fb86ca6223/sessions/aac9fe4f-e723-45f7-af0d-064b3d0de440).
- Task: add a short contributor evidence guide. Scope was extended to fix
  reproducible QA setup/portability blockers, preserving the assertions.
- Runtime code: base `74eb2ba3812b9b112bbbb768ac317deafd1e2bde` plus the
  uncommitted portal changes. `qa/live-delivery-code-state.json` records SHA-256
  hashes of the runtime sources used for this verification. The initial 16-file
  snapshot is preserved in `qa/live-delivery-code-state-before-review-repair.json`;
  the updated snapshot covers 20 runtime/content files.

## Evidence obtained

| Stage | Observed evidence | Result |
| --- | --- | --- |
| Real agent execution | First run `886886c5-f9ef-41a6-b094-4236dc19d377` wrote the 148-word guide and ran QA | Baseline QA failed; no PR |
| Normal portal entry point | Continuation sent through the signed-in portal message box; screen showed Running; run `0b9e1f2c-4b15-4481-b6a5-7b5cd917faa1` | Running; not complete |
| Autonomous policy | Stored session policy is `true`; no pending tool approvals observed | Enabled for this session |
| GitHub connection | Real API read using the portal connection succeeded on 2026-12-12 at 00:34 UTC | Read access proven; publication/merge pending |
| PR / review / CI / merge / Dashboard | No confirmed identifiers yet | Unverified |
| Real pinned review and streamed parsing | Retrospective review run `d5a0fae4-1641-4cac-b913-701450594162` completed; parsed JSON report and review status Done | Proven on Codex local path; historical PR only |

### Separate historical import check

The portal's **Sync PR & review** control was exercised against the real,
already-merged [PR #208](https://github.com/Yusei0205/agent-portal/pull/208).
It created review `6e6ed1f9-d4df-4bee-ae9a-f0c2e3ecc395`, pinned to source
`d8b525b5feec42dc4a4668b7405b63ccaa9de657`. GitHub's confirmed merge metadata
was stored with `merge_source=external`, merged at `2026-12-11T08:08:56Z`, and
merge commit `ed211b0b9ba12284a333a8f5e36f3c6df0feb9ff`.

The signed-in Dashboard visibly showed **Merged outside the portal**, linked to
that merge commit. It also listed both actual running sessions (the verification
task and this retrospective review). This proves historical import/display, not
review-before-merge. The retrospective review was still running when observed;
its read-only shell inspections required individual approvals because the older
source session's autonomous policy was off. Those approvals are operator
interventions and must not be presented as an autonomous run.

Local artifacts (ignored by Git, retained in this workspace):

- `qa/live-delivery-evidence.json`: current session, latest run and delivery/review
  records, sampled by the running portal process.
- `qa/live-verification-server.log` and
  `qa/live-verification-server-resumed.log`: first and resumed portal logs.
  `qa/live-verification-server-repaired.log` records the restart after the review
  evidence repair.
- `qa/report.md`, `qa/summary.json`, `qa/logs/`: full local QA. Six of seven steps
  passed, including typecheck, build and all 221 UI smoke checks. The test phase
  reported 5,533 passes, 33 failures, 15 cancellations and 25 skips: **FAIL**.
- `qa/live-verification-reruns.log`: focused rerun, 106 passed, zero failures.
- The session checkout's `qa/` contains the agent's own preserved QA reports and
  focused portability-check logs. These differ from the parent checkout's QA.

## Instrumentation correction

The first run was marked failed at 19:53 UTC while its agent continued executing.
An operator connection probe had called `openDb` in a second process; that invokes
startup recovery and changes pending/running rows to failed. This invalidated the
first delivery attempt. Its history remains intact.

Never use `openDb` for a read-only probe against the live database. Use
`DatabaseSync(path, { readOnly: true })` for observations. Execute live service
operations and connection probes in the existing portal process. Do not change
stored statuses to manufacture a successful outcome.

A later live retrospective review exposed a separate defect: the local reference
clone lacked the PR head and the old preparation silently omitted `diff.patch`.
Both active runs were paused through the UI for a controlled repair. Local review
preparation now fetches missing pinned commits into its own checkout, prepares
head files and a hashed patch/context record, and fails before the AI starts if
evidence is missing. Hooks and Git filters are disabled during this preparation.
`qa/review-preparation-checks.log` records 158 passing related tests, zero failures
and zero skips; this is supporting test evidence, not live proof of the repair.
The resumed live reviewer prepared all three changed files at pinned head
`d8b525b5feec42dc4a4668b7405b63ccaa9de657`, with patch SHA-256
`7374cf95198e7c76a0fd96c7d68353ae25144adf24c209bac915dfdc2e686c6a`.
Its first successful model run exposed another defect: streamed JSON deltas were
trimmed and joined with inserted paragraphs, making the report unreadable.
The collector now preserves streamed text verbatim. Related regression checks
passed 139 tests with no failures or skips (`qa/review-stream-checks.log`);
typecheck and build also passed (`qa/review-stream-typecheck.log` and
`qa/review-stream-build.log`). These supporting checks are separate from live proof.

Real review run `d5a0fae4-1641-4cac-b913-701450594162` completed at
2026-12-12T01:22:17Z. Review `6e6ed1f9-d4df-4bee-ae9a-f0c2e3ecc395`
then became **done**, with its complete structured JSON report and zero findings.
`qa/live-observations.jsonl` retains the observed result. This proves pinned local
review preparation and streamed report ingestion for this Codex review. PR #208
was already merged externally; it does not prove autonomous publication or merge.

The pilot resumed through the normal session message UI as run
`bb22db24-3762-4ca6-b259-c2f9c81f56af`. The current runtime hashes are in
`qa/live-delivery-code-state.json`; the previous snapshot is preserved as
`qa/live-delivery-code-state-before-stream-repair.json`. Current server logs are
in `qa/live-verification-server-stream-fixed.log`. No stored run or review status
was manually changed to manufacture a result.

## Remaining proof

On 2026-12-12, the signed-in Dashboard was refreshed with **All projects** selected.
The **Recent pull requests** panel displayed Kyuubit's historical PR #208 with
links to review `6e6ed1f9-d4df-4bee-ae9a-f0c2e3ecc395`, the actual GitHub PR and
merge commit `ed211b0b9ba12284a333a8f5e36f3c6df0feb9ff`, with the label
**Merged outside the portal**. The PR and merge URLs were observed in the live
browser. The Dashboard and Help regression tests passed all nine checks. The
working tree build served `/assets/main-RKW5JESJ.js` for the final browser check.

Pilot run `bb22db24-3762-4ca6-b259-c2f9c81f56af` stopped at the Codex usage limit
after quick QA reported a runner test process timeout, before PR publication.
Run `dee6188f-ea05-4fb9-89a3-6b8aa5c7ffbd` resumed the existing staged task after
the usage reset with the documented timeout override. The runner test file passed
in 283.2 seconds. Quick QA still failed in the credentials suite when the local
fixture received a Fetch-blocked port. The agent corrected the fixture and the
credential and user-config rerun passed all 168 tests (`focused-safe-explicit-ports.log`
in the task checkout). Quick and full QA are still required for the revised change.
The separate main checkout
full QA reported 6,014 passing backend tests and 221 passing UI smoke checks,
but **failed** on the runner timeout, onboarding harness and shared DynamoDB
fixture. An isolated project contract run with separate table names passed all
68 checks (`qa/projects-contract-isolated.log`). The permissions fixture now
uses a distinct table name, and the two suites passed 94 checks together against
DynamoDB Local (`qa/projects-contract-joint.log`). The onboarding check expects an
explicit `workflows` response field in the route source. After restoring that
field spelling without changing the response, the onboarding and session delivery
tests passed all 27 checks (`qa/dashboard-session-onboarding-checks.log`). A full
passing report remains due.

The live session status check reproduced the old `Working…` timer on **Get repo
skills** (`895eb37d-b1ff-4419-b9b2-883531523d8d`) with no active run. On the
rebuilt UI (`/assets/main-BK2ZW7PE.js`), the session stayed **Paused** with no
timer or historical tool group shown as running. The idle **Agent pack** session
showed **Stopped** in the list, header, status bar and conversation. **Running 1**
agreed with a read-only database check: only the evidence-guide pilot had an
active run. All 14 focused checks passed (`qa/stopped-session-checks.log`).

## In-session PR delivery, 12 December 2026

On the local working tree based on `74eb2ba`, `npm run build:web` produced
`main-TPR5KCPH.js`. In Opera on port 8787, session
`b1e2a2fa-3931-4460-b4da-cef997ab0e97` showed **PR delivery** with the
editor collapsed. Expanding it showed PR #208, review commit `d8b525b5`,
review `6e6ed1f9-d4df-4bee-ae9a-f0c2e3ecc395`, the GitHub checks link,
merge `ed211b0b` and the Dashboard link. The row identified the external
merge. The review was retrospective. This does not prove autonomous delivery.

With `PLAYWRIGHT_CHANNEL=chrome`, `npm run test:file -- test/web-session-delivery.test.ts`
passed at 1440px and 390px. That test uses simulated API responses for the agent merge.

## Remaining proof

Record the actual PR URL, review ID and reviewed SHA, all required CI run/job
results on that SHA, confirmed merge SHA and the visible Dashboard result.
Identify any operator intervention and distinguish the verified engine/host path
from other engines or failure branches that have only mocked coverage. Update
this report and the outstanding-verification note in AGENTS.md only when those
observations exist.
