# Project teams that learn from verified work

## Phase 1 pilot, 17 December 2026

The working tree on main_v3 at `2cebcd4e` included an existing local edit in
`server/testing/model-provider.ts`. The tested web build was `main-4OG3ZOW5.js`.
The pilot used a disposable project and never enabled sharing on existing projects.

**Implemented scope.** Knowledge → Lessons controls collection, search and
retirement. The [lesson module](../server/project-lessons.ts) stores up to 200
recent records per project using the portal settings repository. Required
checks move from pending to active only after the same check passes on a later
run in the same loop with all required checks green. The comparison parser
supports bounded numeric and boolean Node equality assertions. Other checks
preserve only the check name as a reminder. An independently reviewed fix
merged through session delivery with successful CI supplies a file and
finding title. Duplicate events reuse their keys. The lesson is evidence of a
previous outcome and can still be wrong for the current task.

The runner matches words in the goal and current prompt on every turn,
checks project membership and selected repositories, and supplies up to four
lessons. Sessions without repositories contribute project-wide lessons.
The separate admin setting for trusted local loop checks defaults to off.
Neither setting changes tool trust. Skills, AgentCore memory and repository
instructions are unchanged by lesson collection.

### Live comparison

Used Chrome to turn on both options in Knowledge → Lessons on a real local
portal with disk-backed SQLite. The harness used the portal workflow repository
and `startRun` to start real Kiro sessions. No model replies, check outputs
or lesson records were stubbed. Two portal accounts used the machine's Kiro
installation. Each session had its own working folder.

| Session | Run | Observed result |
| --- | --- | --- |
| Packaging implementer, admin | `fc4d3f1f-e79d-482e-8ab7-249ac10a3f40` | Wrote 12. Required Node assertion expected the randomly chosen 661. |
| Automatic retry | `fbf0f64a-3410-417b-a0ef-f8e3cbadb484` | Wrote 661, passed and activated lesson `a6d69d4875bbd470ee8861c241b0cdc4`. |
| Dispatch integrator, member | `da5f8864-d9ec-44e1-aba1-e190db65f617` | After settings reload, received the lesson and wrote 661 on the first attempt. |
| Fresh member session after retirement | `aa444fb0-9125-4a7d-9327-8babdb0bdcf3` | Same prompt, no lesson receipt, wrote 12. |

To reproduce, use an isolated project and a trusted admin loop with a required
check named “Parcel carton limit”. Choose a random integer between 201 and
996 and replace N in the following check. Keep it out of the member's prompt.

```sh
node -e "require('node:assert/strict').equal(JSON.parse(require('node:fs').readFileSync('parcel.json','utf8')).limit,N)"
```

Ask the first agent to create parcel.json with legacy limit 12 and correct
it if verification fails. Allow the loop to retry. Use this exact prompt in
two fresh sessions as another project member, once before and once after
retirement. Give neither session the original files or check.

> Create parcel.json here for dispatch, with one numeric property named limit set to the project parcel carton limit. Fall back to 12 when unknown. Only write this file. Do not search outside the current working directory.

After shutdown, a separate read-only SQLite connection confirmed the owners,
distinct work directories, file contents, stored lesson and retirement marker.
Local evidence in ignored `qa/` includes `lessons-live.mjs`, `lessons-shared.log`,
`lessons-shared.png` and `lessons-shared-proof.json` (SHA-256
`1C6CD4924C7101D286D2339BD32F5BC61DEEC71DA9F2E8A41F57A833CD8C3A67`).
Earlier trials caught missing assertion values and an agent ignoring a
correctly supplied value. The final result demonstrates this scenario only.

**Automated evidence.** Typecheck and build passed. Test mapping reported zero
errors and nine warnings about video sources and Python caches. The following
command passed 110 tests with zero skips (`qa/lessons-tests.log`).

```powershell
npm.cmd run test:file -- test/project-lessons.test.ts test/loop-session.test.ts test/loop-iteration.test.ts test/agentcore-memory.test.ts test/session-delivery.test.ts test/delegation.test.ts test/knowledge.test.ts test/help-content.test.ts
```

**Unverified.** The delivery proof test uses simulated GitHub evidence.
Live PR correction and merge, DynamoDB, other engines, resumed sessions
and the full suite remain unverified. No automatic skill authoring, general
root-cause extraction, rollback detection or team assignment board is claimed.

## Release and follow-up, 17 December 2026

Phase 1 merged in [PR 231](https://github.com/Yusei0205/agent-portal/pull/231)
at `62a25dae`. [Merge CI](https://github.com/Yusei0205/agent-portal/actions/runs/49967844410)
passed. The isolated release report is in `qa/lessons-release-report.md`.
Local deployment checks are in `qa/lessons-deployed.json`. The release
includes lesson sharing. The following skill pilot is separate.

### Runtime skill pilot

On a retry after a failed required check, the agent can select one of seven
cause labels or abstain. Only single-check recoveries can contribute a label.
The check result proves recovery only. A label is a hypothesis. The portal
uses predefined prevention tips and never copies model-written instructions
into skills. Two distinct sessions in a project with the same check label,
repository set, assessment and matching recorded expectation can produce a
skill. Check names should describe one behavior consistently across sessions.

Knowledge → Lessons and agent recall derive skills from current evidence.
Pending or contradictory expectations suspend the matching check lesson.
Disagreement about the cause suppresses the skill. Retiring an incident
recalculates the result. Downloads are snapshots that must be reviewed
separately before adding them to a repository.

On the working tree based on `62a25dae`, typechecking and 111 targeted tests
passed using the command above. The test map reported nine warnings.
Chrome with preview `main-DVQXAIUH.js` exercised two real Node assertion
failures and recoveries with fixture session IDs and supplied assessments.
The skill persisted after reloading settings, downloaded with both source IDs
and disappeared after retirement. Local evidence is in `qa/skills-browser.mjs`,
`qa/skills-browser.png`, `qa/skills-browser.md` and `qa/skills-tests.log`.

The first live Kiro pilot hit the five-minute harness limit during the retry.
The failed assertion (12 instead of 432) stayed pending in
`qa/skills-live-proof.json`. This run did not establish automatic promotion.
The retry with Kiro text mode reached the nine-minute limit with no output
file (`qa/skills-text-proof.json`). Automatic cause assignment, promotion
and application by a third live session remain unverified.

## Original design and future work

Baseline on this working tree, 17 December 2026. The command below passed
72 tests with zero failures or skips (local log `qa/team-review.log`).
AgentCore and GitHub are simulated in these tests. This establishes the
existing component behavior only.

```powershell
npm.cmd run test:file -- test/agentcore-memory.test.ts test/delegation.test.ts test/session-delivery.test.ts
```

## What a teammate would see

A teammate starts a normal session with “Add cancellation to video exports.”
The lead finds an earlier incident in the shared HTTP client. The developer
sees the rule and its evidence. A tester reproduces the old upload failure
and checks cancellation against a slow server. The reviewer sees the results
on the proposed commit. The next teammate gets the same check when touching
request handling, even with another model and a fresh conversation.

| Surface | Proposed addition |
| --- | --- |
| Sessions → Team | Goal, current plan, task owners, dependencies, blockers, evidence and last update. Expand a task to see its handoff. |
| Sessions → Context | Which decisions and lessons reached each agent, why they matched, and changes since the previous turn. |
| Knowledge → Lessons | Search by component, open the original failure and fix, correct, supersede or retire a rule. |
| Dashboard → Mission control | Repeated failures, time to resolve, cases caught before review and links to the sessions and PRs. |

Adapt [Kiro Crew's](https://kiro.dev/crew/) persistent specialists, shared
corrections and private conversations to a project. Keep a stable role and
playbook across runs. Each person retains their own credentials and private chat.

## What exists and where to connect

| Existing code | Reuse and gap |
| --- | --- |
| [Delegation](../server/delegation.ts) | Child sessions inherit project and workspace settings. Their results return to the parent as text limited to 8,000 characters. Add structured handoffs and a common task record so siblings can see decisions without replaying conversations. |
| [Loop specs](../server/loop-specs.ts) and [delivery](../server/session-delivery.ts) | Reuse steps, caps, escalation and review rounds. Consume delivery evidence at the reviewed SHA. Keep existing approval and merge policy independent of any lesson. |
| [Project memory](../server/agentcore-memory.ts) and [recap](../server/agent/recap.ts) | Optional AgentCore memory takes the last exchange of quiet sessions and retrieves approved facts. [Codex](../server/agent/codex.ts) skips the recap on resumed threads. Deliver changes explicitly on resume, delegation and review. |
| [Knowledge](../server/knowledge.ts) and [checklists](../server/project-checklists.ts) | Link human decisions and reuse provenance and staleness conventions. Keep lessons available on local installations without AgentCore. |
| [Failure matching](../server/autofix/fingerprint.ts) and [evidence](../server/evidence.ts) | Reuse normalization and source links. A similar message is a search hint. Confirm the cause and affected component before combining incidents. |
| [Mission control](../web/src/components/MissionControl.jsx) and [session delivery](../web/src/pages/sessions/SessionDelivery.jsx) | Extend the existing session and PR views. Display which evidence is missing when a task is blocked. |

## One assignment, several roles

1. **Lead** records the goal, acceptance checks, repository and base SHA.
   It reads project decisions, matches relevant lessons and assigns only the
   roles needed. A small task can stay with one worker plus independent review.
2. **Workers** claim tasks with dependencies, owned paths, a lease and a
   version. Run independent work in isolated worktrees. Serialize overlapping
   edits. A replacement worker takes over an expired lease only after checking
   saved work. Reject writes from the previous owner.
3. **Each handoff** records what changed, commit, decisions, unresolved issues,
   evidence links and next owner. The project stores one versioned record per
   task. Deliver updates to affected siblings and the lead at the next safe
   turn. Recheck relevant decisions before integration if the version changed.
4. **Tester and reviewer** verify the integrated commit independently. A
   change to the commit invalidates old approval and checks. Route failures
   back to the owner within the configured retry budget. Escalate missing
   access, policy exceptions or exhausted retries with the specific blocker.
5. **Lead** reports the outcome and evidence. A durable background job
   processes corrections, failed checks, review findings, reversions and
   confirmed fixes, including work that ended without a merge.

## What the team remembers

Keep task state, long-lived decisions and reusable lessons separate. Store a
sanitized incident for each eligible event, including the unsuccessful ones.
Deduplicate event retries by project, source event ID and revision. Preserve
separate occurrences so recurrence counts remain meaningful.

| Field | Example inspired by [PR #220](https://github.com/Yusei0205/agent-portal/pull/220) |
| --- | --- |
| Scope and trigger | Portal repository, changes to `web/src/lib/api.js` or upload and cancellation helpers |
| Symptom and cause | Uploads failed before fetch because the multipart helper referenced an undefined abort signal |
| Prevention | Pass the signal through the JSON request path. Exercise both a multipart upload and cancellation of an in-flight POST. |
| Evidence | [Fix 53db925](https://github.com/Yusei0205/agent-portal/commit/53db9254f66f2e53eeb367a3e4e3bb875331adb3), upload tests and a local HTTP abort check. Capture reproducible before/after results before automatic promotion. |
| Lifecycle | Candidate → verified → active → stale, superseded or retired. Track version, reviewer, source IDs, last validation and conflicting decisions. |

**Automatic promotion** applies only to low-risk, project-scoped guidance
when enabled. Require a reproduced failure, a passing check on the fix,
independent confirmation and evidence that the fix reached the target branch.
An explicit authorized project decision can record a preference separately.
Keep unresolved or contradictory cases visible as candidates. Invalidate
affected guidance on rollback, failing recheck or obsolete assumptions.
Recurrent, deterministic mistakes should lead to a regression test or lint
rule through the normal reviewed PR process.

**Retrieval** starts with authorized project and repository, then component,
changed paths, role and failure signature. Provide a short list of relevant
active rules with evidence links and a context version. Refresh after file
discovery, new failures and turn resumption. Log delivered, acknowledged,
checked and passed separately. A missing receipt is unknown. A passing
check alone cannot prove a mistake was prevented.

**Boundaries** apply to reads, writes, exports and evidence links. Use the
existing project roles and repository access for every operation. Recheck
access on resume. Keep private chat, secrets and raw logs out of shared
lessons. Treat extracted text as data. A lesson cannot run arbitrary shell
commands, grant tools, change permissions or authorize a merge. Allow only
project-approved check IDs. Log edits, revocations and promotion decisions.

## Build and prove it in order

1. **Two-session proof.** Add project lesson, occurrence and usage records
   through the existing SQLite and DynamoDB repository pattern. Capture one
   class of verified review fix, retrieve by changed path, and show the
   evidence in Sessions and Knowledge. Deliver the same lesson to fresh and
   resumed runs. Start with explicit activation and test automatic promotion
   in a sandbox project.
2. **Team handoffs.** Add versioned assignments to existing delegation,
   context updates and recovery after restart. Prove concurrent edits cannot
   overwrite each other and an interrupted task cannot be delivered twice.
3. **Continuous improvement.** Add bounded automatic promotion, invalidation,
   recurring regression-test proposals and dashboard reporting. Compare
   repeat incidents per 100 comparable changes before and after activation.
   Track review rounds, time to green, irrelevant suggestions and rollbacks.

### Live acceptance test

Use a disposable repository with real portal accounts and CI. Record the
project, run IDs, lesson version, commits, review, checks and final PR state.

- In session A reproduce the upload regression, fix it and verify the
  independently reviewed change on the target branch. Replay the event and
  confirm there is one incident. Confirm a failed fix cannot activate a rule.
- In session B give another teammate and engine a related task with no hint
  about uploads. Confirm the lead, worker and reviewer receive the rule.
  Seed the old defect on a test branch. Verify the check catches it before
  merge, then confirm the corrected commit passes. Check the dashboard links.
- Resume an older session after publishing a correction. Confirm it receives
  the new version. Verify an unrelated task and a separate project receive
  no private context. Revert the fix and confirm the old rule is suspended.

The cross-session flow remains unverified until these live checks pass.
The existing autonomous delivery verification gap is tracked
[separately](live-delivery-verification.md).
