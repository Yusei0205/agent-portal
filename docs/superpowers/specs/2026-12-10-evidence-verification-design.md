# Evidence and verification harness — design

Status: draft for the owner's approval · 2026-12-10 · owner's answers and builder-check calls folded in

## Why
Agents in the portal explain things in their own words: a finding, a checklist row or a task result can state
something no repo file, document or command output supports. The owner wants every project to have a harness,
built from what the project already holds, where every claim points to a real source and a separate verifier checks
it, and a lifecycle checklist (environment setup, build and test, deployment, security, third-party actions, go-live)
whose rows are ticked only on verified evidence or a person's sign-off.

## Goals
- Every claim an agent makes in a finding or checklist row carries citations to sources the portal can open itself.
- A verifier checks each claim against the cited text, which the portal fetches (never the agent's own quote).
- A per-project lifecycle checklist, generated from the project's repos, Knowledge documents and cloud targets.
- When something fails, it fails at a named claim with a reason a person can read.

## Non-goals
- Verifying claims against public web pages (AWS pricing, docs). Option (c), declined.
- A general "claims" subsystem with its own tables and API (approach B, declined).
- Session task results in this first version (see Rollout).

## Anti-goals (failure even if it "works")
- A lot of new code or layers that make a failure hard to trace (ponytail: the best code is the code never written).
- Verification that quietly spends more on the model than the work it checks.
- An agent's quoted "evidence" being trusted as the source.

## Constraints (from the owner)
- Acceptable support, option (b): repo code, Knowledge documents, files attached to the task, run evidence recorded
  by the portal, and a named person's statement.
- Policy "mixed": checklist rows are sent back when unsupported; findings in reports are flagged.
- LLM cost must be watched (see its own section).

## Approaches
- **A. Extend what is there (chosen).** One citation shape used by the existing cost review `sources` and checklist
  `evidence`; a mechanical checker in portal code; the verifier as one economy model call; more checklist kinds.
- B. A separate evidence-ledger subsystem: uniform, but several times the code and one more layer to debug. Declined.
- C. Make the loop's LLM judge blocking: a few lines, but loop sessions only and one verdict per run, not per claim.
  Declined.

## Design

### 1. Citations
One shape, four kinds:
- `repo`: repository, path, line or line range, commit.
- `doc`: Knowledge document id and section heading (or the attached file and section).
- `run`: run id and tool-call id — a command and its output, as the portal recorded them from the run's events.
- `person`: who (portal user, or a named outside person with the portal user who recorded it), when, and the statement.
  **Only the portal creates these**, through a sign-off action in the UI; a `person` citation written by an agent is
  rejected as `no citation` (otherwise an agent could bypass the harness with "the owner said…").

Details (builder-check calls, marked as such):
- *Call:* `run` citations point at the stored event row (`p6_events.id`) of a `tool-start` and its matching `tool-end`.
  The excerpt is what the portal stored: the command and up to the first 1,000 characters of output. No new storage
  is added; a claim needing more output cites a repo file or a document instead.
- **Kiro on AgentCore (owner asked):** today it stores an empty command and output because kiro-runner forwards only
  the tool's title from ACP `tool_call` and ignores `tool_call_update`. Step 1 fixes this: the runner forwards the
  tool call id and its `rawInput` (already parsed for permissions) on `tool_call`, and the output from the completed
  `tool_call_update` (`rawOutput` or `content`), capped at 1,000 characters; kiro-agentcore.ts stores them like
  Claude's, through the same secret scrub. First verify with the runner's existing ACP frame logging on a live run
  whether kiro-cli fills the output; if it sends only the command, Kiro run citations prove the command ran and
  result claims must cite a repo file or document. Needs a kiro-runner redeploy; old images keep storing empty
  values (their run citations are `source missing`).
- *Call:* a `repo` commit missing from the portal's reference clone (after one fetch) is `source missing`, never a
  fallback to the latest code. Agents cite the commit their session checked out, not their own unpushed edits.
- *Call:* attached task files are cited by file and a line range of the text the portal already converts them to
  (`convert.ts`); formats it can't convert can't be cited.

Cost review `sources` and checklist `evidence` take this shape. Old free-text entries stay readable and count as
"no citation" (the item is shown as the agent's own assumption, not as fact).

### 2. Mechanical check (portal code, no model)
For each citation the portal fetches the excerpt itself: the lines from the repo's reference clone at that commit,
the document section's text, the recorded tool call's command and output. Outcome: `found` with the excerpt, or
`missing` with the reason (no such line at that commit, no such section, that tool call didn't happen in that run).
A `person` citation is found by definition and marks the item "signed off", not "verified".
Most invented claims stop here, at no model cost.

### 2b. What a claim is
- *Call:* a cost review finding is one claim (its title and why), with its sources.
- A checklist row is a thing to do, not a claim. Its claims are (a) **why it is needed** when an agent generated it
  (e.g. "the client must create the IAM role — FSD §4"), and (b) **the evidence that it is done** when someone or an
  agent says it is. The existing heuristic rows from the repository analysis are requirements, not claims, and are
  not verified.
- *Call:* a claim with several citations goes to the verifier only if all are found; otherwise it is `source missing`
  with the missing one named.

### 3. Verifier (one economy model call per output)
The claims whose citations were all found go, with their excerpts, to one call through the existing tool-free one-shot
path (`selectAssistantModel` / `generateAssistantAnswer`: Haiku or the cheapest Codex model, on the requesting user's
own subscription). The prompt asks for strict JSON: per claim `supported`, `partly`, or `unsupported`, and one line of
reason. The portal validates the reply; a reply it can't parse leaves the claims "not verified" (never "supported").

### 4. Results
Each claim stores its verification: status (`supported`, `partly`, `unsupported`, `source missing`, `no citation`,
`signed off`, `stale`, `not verified`), the reason, when it was checked, and a hash of the claim and its excerpts.

### 5. Policy ("mixed")
- **Checklist rows** written by an agent that are unsupported, **partly supported**, source missing or uncited go back to the producing
  session as one follow-up turn listing those rows and reasons. At most 2 rounds; then the rows go to a person
  through the Inbox. No such row can be marked approved until it is supported or a person signs it off.
- *Call:* agent-written checklist rows come from a single-run agent session (the same pattern as cost reviews), so
  "send back" is a follow-up turn in that session; if the session can no longer take a turn, the rows go straight to
  a person.
- **Sign-off (owner):** project editors and owners may sign off a row. A sign-off may override `unsupported`; the
  verifier's verdict and reason stay visible next to it, so it is an override on the record, not a silent pass.
- **Findings** (cost reviews first; `partly` and `unsupported` alike) are kept and shown with a badge and the reason; exports carry the same label.

### 6. Lifecycle checklist
The existing Setup › Checklists gains kinds `setup`, `build`, `third_party` and `golive` beside `deployment` and
`security`, and two fields: `owner` (`team`, `client` or `vendor`) and `waitingFor` (what we are waiting for, from
whom). Generation reuses the existing repository analysis, the project's cloud targets and its Knowledge documents;
generated rows carry citations like any other claim. A row is approved only with supported evidence or a person's
sign-off (the existing `reviewedBy` / `reviewedAt`).

### 7. Keeping it current
When a repository syncs or a Knowledge document changes, claims citing it are marked `stale` (compare the cited commit
or the document's last-updated time; a scan of the project's own reviews and checklists, which are small). **Nothing
is re-checked automatically (owner):** a stale claim shows `stale` until a person opens it and clicks Re-check, so no
one's subscription is spent without their action. A stale claim on an approved row shows a badge; it does not
unapprove the row.

### 8. Existing data (owner)
Checklist rows approved before this change keep their approval, labelled "approved before verification". Old
free-text sources and evidence show as `no citation`.

## LLM cost
- Mechanical checks first and free; the model sees only claims whose sources were all found.
- One batched call per output (a review, a checklist generation), not one per claim; split only past 40 claims.
- Economy model only (Haiku / cheapest Codex) through the existing path; always on the subscription of the person who
  clicked (a review, a generation, a Re-check). Nothing runs in the background (owner, see §7). A person with no
  subscription sign-in gets `not verified` with that reason.
- Bounded input: each excerpt capped (about 1,500 characters), claims capped in length.
- Cache: a claim whose hash (claim text + excerpts + model + prompt version) is unchanged is not sent again.
- Send-back loop capped at 2 rounds per output.
- A per-project monthly cap on verifier calls (a setting, with a sensible default), shown with the count used; past
  the cap, claims stay "not verified" and the person sees why.
- Each call is recorded in the existing usage figures so the spend is visible.

## Rollout
1. Citations, mechanical check, verifier, results and the cost controls — applied to cost reviews (findings flagged);
   Kiro on AgentCore forwards tool input and output.
2. Lifecycle checklist kinds and fields, generation with citations, and the send-back policy.
3. Session task results (how an agent states claims in a task result) — designed separately once 1 and 2 are in use.

## Left to the builder
- Exact field names and storage within the existing cost review and checklist records.
- The verifier prompt wording and the excerpt-fetching helpers.
- The default monthly cap and how it is shown.
- Which other claim-producing features (code review, the docs generator, Knowledge answers) to cite next; list them in
  the plan, don't build them in this round.
