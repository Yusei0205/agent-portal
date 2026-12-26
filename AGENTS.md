# Project memory for coding sessions

Read [CLAUDE.md](CLAUDE.md) for repository validation rules. How code and tests are
written is in [code_standard.md](code_standard.md); keep coding standards there, not here.

## Completion requires proof

The user requires every change to be proven working with evidence. Unverified or
unproven behavior is **incomplete**, even when implementation is finished or tests
pass. Never describe it as completed, done, fixed or working without evidence for
the claimed behavior.

- Define the expected result and verify it in the intended environment. For an
  integration or end-to-end flow, exercise the real flow and confirm its final
  state in the connected systems; mocked responses do not prove live behavior.
- Keep reproducible evidence appropriate to the change: commands and results,
  logs, screenshots, actual PR/review/check identifiers and confirmed commit SHAs.
  Identify the tested revision or working-tree state and distinguish real services
  from mocks. Reverify when later edits invalidate the evidence.
- Passing builds, typechecks, unit tests or mocked browser tests prove only what
  they exercise. Report those results separately from live verification.
- If verification is blocked or missing, state **incomplete / unverified**, name
  the gap and the remaining proof required. Continue authorized verification;
  do not replace missing evidence with assumptions or a completion claim.
- Final reports must separate proven results from outstanding verification and
  point to the evidence. Do not claim the overall task complete while required
  behavior remains unproven.

Outstanding verification from this session: autonomous delivery has automated
tests with mocked GitHub responses, but a real agent completing a real task
through PR creation, separate review, fixes when needed, real CI, confirmed merge
and Dashboard display has **not** been demonstrated. That end-to-end feature is
**incomplete / live verification pending** until evidence proves the real flow.
The current attempt, evidence locations and instrumentation correction are in
[docs/live-delivery-verification.md](docs/live-delivery-verification.md).

## Testing

- **Prefer end-to-end specs as the testing mechanism.** Drive the real portal (built server, real sign-in,
  real HTTP, real browser) through the flow a user or caller takes. Every run leaves an artifact a reviewer
  can diff or replay: `qa/e2e/<scenario>/` holds `transcript.md`, `trace.zip`, screenshots and golden dumps
  compared with `test/e2e/golden/`. See [docs/testing.md](docs/testing.md).
- **The builder does not write the tests.** The builder writes a brief (`test/e2e/briefs/<feature>.md`):
  who uses it, the flow, what they should see, the ways it could go wrong. The `e2e-tester` agent writes the
  specs from that brief, in its own context. A failing spec is a finding for the builder, not for the tester
  to soften.
- **Never write unit tests after writing code.**
- **If a part must be tested in isolation, first write down the ways it could fail, then write the code.**
  Isolation earns its place only where E2E can't reach: security and tenant boundaries, money and cost math,
  concurrency (leases, claims, idempotency), parsers of messy real input, incident regressions.
- `npm run typecheck` counts as verification. When it is unclear how to verify a change, ask rather than
  ship it unverified.

## Portal tutorial and feature changes

The user-facing tutorial is built into **Help**, at `#/help/portal-tutorial`.
Start with [docs/portal-tutorial-maintenance.md](docs/portal-tutorial-maintenance.md)
when updating a feature or its instructions. It records the tutorial structure,
feature-to-source map, maintenance procedure and validation commands so future
sessions can inspect only the relevant feature and changes since the baseline.

For a feature that changes how someone uses the portal, update the relevant Help
topic in `web/src/lib/help-content.js`, the corresponding lesson when necessary,
the short visual lesson in `web/src/lib/portal-tutorial.js`, and `docs/user-guide.md`
(also used by the Kyu assistant). Keep the maintenance map
current for new pages or moved source files. Avoid a full repository reread for
routine tutorial updates; verify changed labels and behavior in their source.

The user prefers short, interactive, visual teaching over long pages of text.
Help defaults to one lesson at a time with clickable practice controls; keep
longer instructions behind the feature guide and optional detail links.

## Project lessons

See [project team learning](docs/project-team-learning.md) for the Phase 1
scope, test evidence and remaining work. Knowledge → Lessons uses per-project
settings on the portal database. The retrieval hook is in `server/agent/runner.ts`.
The collection hooks are in `server/workflows/loop.ts` and `server/session-delivery.ts`.
Runtime skills are derived in `server/project-lessons.ts` from repeated
recoveries. Test contradictory evidence and retirement before release.
This feature is separate from AgentCore facts, repository guidance and
`agent/skills`. Never take a delivery receipt alone as proof that an agent
applied a lesson. Compare actual first attempts with and without the lesson.

## AI Director rendering

Start with [video verification](docs/video-verification.md) for local rendering
evidence, limitations and the proposed Blender Cycles experiment. Preserve the
short-prompt workflow without requiring a separate video provider. Narration
is opt-in through the prompt. Verify visual quality against reference footage
separately from successful encoding and playback.
