# Portal tutorial maintenance memory

Baseline inspected: `74eb2ba` on `origin/main_v3`, 2026-12-11.
This is repository guidance for future coding sessions, not AgentCore memory.

## Entry points and content ownership

- **Help -> Start the portal tutorial**, `#/help/portal-tutorial` (also the default
  Help screen): ten short visual lessons, three steps each, with clickable
  illustrated practice controls. One lesson and one instruction are visible at a
  time. The user explicitly prefers interactive/visual guidance over walls of text.
- `web/src/lib/portal-tutorial.js`: short lesson data (`id`, `title`, `icon`,
  `screen`, `page`, `topics`, `steps`). Each step has a `label`, a short `text`,
  `example` and `result`. Match labels and behavior to real source; practice
  previews are illustrations, not screenshots or live project controls.
- `web/src/components/PortalTutorial.jsx`: lesson/step navigation, hotspot result
  reveal, project-aware Try links, optional reference links and completion/reset.
  `kyuubit-portal-tutorial-v1` stores lesson and explored ids in this browser.
  Progress is not evidence that setup or real work was completed.
- `web/src/lib/help-content.js`: searchable detailed reference and the original
  full written tutorial (retained for reference/search and the assistant guide).
- `web/src/pages/Help.jsx`: renderer, search, table of contents, feature links
  scoped to the selected project, and `section.topics` links to other Help topics.
  The feature guide/search shows summary cards; opening a reference shows one
  topic, not every full topic. Tutorial mode replaces the reference layout.
- `web/src/styles/help.css`: Help layout and responsive styles.
- `docs/user-guide.md`: Markdown reference and tutorial consumed by Kyu through
  `server/assistant/guide.ts`. The build bundles it for deployment. Keep its
  relevant instructions aligned with Help; changing Help alone does not teach Kyu.
- `web/src/lib/onboarding-content.js` and `web/src/pages/Onboarding.jsx`:
  developer onboarding, separate from the end-user portal tutorial.
- `web/src/lib/places.js`: the menu's places and sections, their names, addresses
  and the redirects from old addresses. `web/src/components/Rail.jsx` and
  `web/src/App.jsx` draw and route them. There is no Simple/Advanced mode.

## Update only the affected area

1. Read this map and the relevant Help topic. Use `git diff --name-only
   74eb2ba..HEAD` (or the last known documentation baseline) and a targeted log
   to identify changed features. Do not assume this baseline describes later code.
2. Open the mapped page/component and the relevant server route only when needed
   to confirm behavior. Check button labels, route/subtab, permissions, supported
   engines, local/cloud restrictions and the actual success/failure behavior.
3. Edit or add the Help topic. Use ordered `steps: true` for procedures, explain
   prerequisites, give an example, describe the result and recovery from errors.
   Use existing icons and stable topic ids. `page: {tab, sub?, project?}` links to
   the actual feature. Never hard-code a real project id.
4. Update the short visual lesson in `portal-tutorial.js` first. Keep instructions
   brief, show a relevant control/example and reveal the result on interaction.
   Preserve the user's preference for minimal reading; put exceptions in reference
   topics. Update the written `portal-tutorial` lesson and its `topics` references
   when the learning path changes. New specialist features may only need a
   reference topic and a link from the appropriate lesson.
5. Update `docs/user-guide.md`, including its tutorial if the lesson changed.
   Preserve unrelated reference sections. Update this map if source locations,
   topic ids or maintenance assumptions changed.
6. Run the relevant content tests and build. Follow CLAUDE.md for commit/push QA.
   Check Help search, topic links, selected-project links and narrow-screen layout
   when renderer/navigation changes. Report verification gaps honestly.

## Feature-to-source map

Paths below are relative to `web/src/` unless explicitly prefixed.

| Help topic / tutorial lesson | Primary source to inspect |
| --- | --- |
| `getting-started`, `navigation`, lesson 1 | `lib/places.js`, `components/Rail.jsx`, `components/SectionBar.jsx`, `components/SetupChecklist.jsx`, `pages/Overview.jsx`, `pages/NewProject.jsx`, `App.jsx` |
| `account`, `users`, lesson 1/10 | `pages/Account.jsx`, `pages/settings/Users.jsx`; locate auth/MFA components with targeted `rg` when needed |
| `agent-setup`, `connections`, lesson 2/9 | `pages/Configuration.jsx`, `pages/ConnectHub.jsx`, `pages/config/`, `pages/Connections.jsx` |
| `workspaces`, lesson 2 | `pages/Workspaces.jsx`, `pages/sessions/NewSessionDialog.jsx`, `server/workspaces.ts`, `server/repositories/workspaces*.ts`, `pages/hub/ProjectSettings.jsx`, `pages/hub/Repositories.jsx`, `pages/ProjectAws.jsx` |
| `code-map`, lesson 2 | `pages/CodeMap.jsx` |
| `knowledge`, `vault`, lesson 3 | `pages/Knowledge.jsx`, `pages/Vault.jsx`, `server/project-lessons.ts`, `server/loop-iteration.ts`, `server/agentcore-memory.ts`, `server/workflows/loop.ts`, `server/session-delivery.ts`, `server/agent/runner.ts`. Document generation also uses Create. |
| `sessions`, lesson 4/5 | `pages/sessions/NewSessionDialog.jsx` for engine availability; `lib/session-status.js`, `pages/sessions/SessionList.jsx`, `pages/sessions/SessionLive.jsx`, `pages/sessions/IdeWorkspace.jsx` for status and live activity. Upload receipts use `components/AttachmentPicker.jsx`, `pages/sessions/IdeExplorer.jsx`, `server/session-attachments.ts`, `server/session-files.ts` and the workflow transcript in `server/workflows/crud.ts` |
| Autonomous delivery, lesson 4/6 | `pages/sessions/IdeWorkspace.jsx` mounts `pages/sessions/SessionDelivery.jsx` above the editor. Settings also live in `pages/sessions/IdeSessionPanel.jsx`. See `server/session-delivery.ts`, `server/session-delivery-settings.ts`, `server/session-pr.ts`, `server/pull-requests.ts`, `server/review.ts`, `server/workflows/crud.ts` |
| `inbox`, lesson 4/10 | `pages/Inbox.jsx` |
| `delegation`, lesson 5/7 | session menus, `pages/LoopSpecs.jsx`; locate related server routes only for changed trigger/limit behavior |
| `reviews`, lesson 6 | `pages/ReviewsPage.jsx`, `pages/Review.jsx`, `pages/BranchScans.jsx`; locate specific review UI with `rg --files web/src/pages` |
| `tests`, lesson 6 | `pages/tests/TestsPage.jsx`, `pages/tests/` |
| API simulation under Tests | `pages/Simulation.jsx`, `pages/SimulationDetail.jsx`, `pages/SimulationEnvironments.jsx` |
| `pipelines`, lesson 6 | `pages/hub/Pipelines.jsx`, `pages/hub/AutoFix.jsx`, `server/pipelines/` |
| `project-journey`, lesson 6 | `pages/Dashboard.jsx`, `components/ProjectJourney.jsx` (recent PR links across projects, commit checks and verification evidence) |
| `automations`, lesson 7 | `pages/Automations.jsx`, `server/automations/` |
| `create`, lesson 8 | `pages/Create.jsx`, `pages/VideoStudio.jsx`, `lib/video-render.js`, `pages/VideoDirector.jsx`, `server/video-director.ts`, `server/video-cinetic.ts`, `server/video-production.ts`, `server/video-footage.ts`, `server/video.ts`, `server/video-render.ts`, `server/video-render/render.py`, `server/video-motion.ts`; document/diagram/deck page imports identify the exact editor |
| `blueprints`, lesson 8 | `pages/Blueprints.jsx`, `components/BlueprintViewer.jsx`, `server/blueprint-spec.ts` |
| `cost-reviews`, lesson 8 | `pages/CostReviews.jsx`, `components/CostReviewPanel.jsx`, `components/CostReviewViewer.jsx`, `components/costReviewSteps.js`, `server/cost-review-spec.ts` |
| `tickets`, `mail`, lesson 9 | `pages/Tickets.jsx`, `pages/Mail.jsx` |
| `api-access`, lesson 9 | `pages/ApiAccess.jsx`; discover exact page import in App.jsx if renamed |
| `settings`, `usage`, `feedback`, lesson 10 | `pages/settings/`, `pages/Usage.jsx`, `pages/Feedback.jsx` |
| `agentcore`, `project-memory`, lesson 3/10 | `pages/AgentCore.jsx`, `server/agentcore-memory.ts`; approved cloud notes are distinct from this repository memory |
| Kyu assistant, lesson 10 | `components/CatChatPanel.jsx`, `server/assistant/guide.ts`, `server/assistant/routes.ts` |
| Developer onboarding (separate) | `lib/onboarding-content.js`, `pages/Onboarding.jsx` |

Use `rg --files` for a mapped directory when a component was moved; this map is
an index, not a reason to infer a nonexistent filename or stale UI label.

## Validation

```
npm.cmd run test:file -- test/help-content.test.ts test/assistant-prompt.test.ts
npm.cmd run test:file -- test/web-portal-tutorial.test.ts
npm.cmd run build:web
npm.cmd run qa
```

`test/help-content.test.ts` validates topic structure, rail coverage, real routes,
icons, search and tutorial references. Add new checks there when changing Help's
link schema; a new test file would also need a test-map entry.

The baseline `test:affected` can force all modules because existing source files
are unmapped. Do not silently treat an interrupted broad run as a passing QA run.
Use the targeted checks above while editing; follow CLAUDE.md for commits/pushes.
The tutorial's initial browser check used an isolated bundle of the real Help
component, Chrome, mocked page assets, and desktop/390px viewports.
`test/web-portal-tutorial.test.ts` now checks interactions, progress persistence,
completion/reset, reference navigation, project-less links, corrupt saved state
and mobile overflow. Set `PLAYWRIGHT_CHANNEL=chrome` when needed. Optional
`PORTAL_TUTORIAL_SCREENSHOT=<path-prefix>` saves desktop/mobile screenshots of the
actual tutorial UI for visual review; these are test artifacts, not lesson assets.

## Important behavior captured at baseline

- The user wants agents to finish tasks without routine human handoffs. Per-session
  **AI may review, fix, verify and merge** enables tool trust and PR delivery;
  it is off by default and only the session creator can change it in the browser.
  `session-delivery.ts` hooks final run completion and periodic queue processing
  (local server and scheduled jobs). It discovers agent-created GitHub PRs, creates
  real reviews pinned to the head SHA, resumes the source agent for blocking review
  findings or failed CI (3 attempts), and merges only with completed review, passing
  host checks and branch rules. New heads get new reviews. Never infer a merge from
  assistant text; persist confirmed merge SHA for Project journey. Existing merged
  PRs are imported as external, with any later review explicitly retrospective.
  Project `reviewAllSessions` enables publication/review, not auto-merge permission.
  Tests: `session-delivery`, `web-session-delivery`, `pull-requests`, `session-pr`.
- Mission control uses a separate active-session query, not the recent-ten list.
  Empty pending drafts render Ready. Transcript API events use `kind`, normalized
  in `useMissionSnapshot.js`; inspect latest-run error/timing/tokens as well as
  text/tool results. Do not overwrite real stored statuses to satisfy UI counts.
- Session Review diffs include committed changes since the clone baseline, even
  after push. `reviewBase` in `server/agent/runner-inspect.ts` is shared with
  `server/session-files.ts`. Comparing only to HEAD or its tracking branch hid
  all changes after an agent committed and pushed.
- Local code-review preparation uses `server/agent/review-workspace.ts`, called
  after repository population in `server/agent/runner.ts`. It fetches missing
  pinned commits, checks out the head, and writes `diff.patch` plus
  `review-context.json` (revision/file list/patch hash). Missing/empty evidence
  fails the run before the reviewer starts. Hooks and Git filters are disabled
  during preparation. Regression: `test/review-workspace.test.ts`. Cloud review
  preparation is a separate path and has not been live verified here.

- Old addresses redirect (`redirectFor` in `places.js`); help and assistant links use the new ones.
- Engine availability depends on deployment and sign-ins; do not promise all
  engines for every task. Resume opens a stopped session without starting a run.
- Tool packs (`server/tool-packs.ts`, `pages/settings/Secrets.jsx`) probe the
  portal server. Kiro's desktop `kiro` launcher is not `kiro-cli`. Windows
  native tools must not acquire a guessed `.cmd` suffix (npm/npx still need it).
  Kiro auto-install is unavailable on Windows; Refresh status bypasses cache.
  Installer SSE sends an explicit `result` event with status/error before closing;
  a closed stream or legacy end marker alone must never be shown as success.
  `server/kiro-cmd.ts` is the shared resolver for tool packs, sign-in, models and
  agent execution. It checks native PATH, standard MSI/user locations, and
  `%LOCALAPPDATA%/kiro-cli/run/chat-cli-<version>.exe` (newest numeric stable
  version). `PORTAL_KIRO_CLI_PATH` supports a custom executable. Never infer that
  the CLI is absent from a PATH-only check: this user's real 3.4.0 installation
  was in that runtime folder and was verified with --version and whoami.
  Regressions: `test/tool-packs.test.ts`, `test/tool-pack-events.test.ts`,
  `test/web-tool-packs.test.ts`.
- Workflows need a published version; schedules/webhooks belong to loop specs.
- Code-host connections and engine sign-ins are different prerequisites.
- Cost review AWS inspection supports selected Claude/Kiro cloud sign-ins, not
  Codex/Cursor account keys. Costs and assumptions need review.
- Project journey matches pipeline results to the reviewed commit; empty evidence
  must not be described as a successful verification or deployment.
- Project memory is cloud-only, off by default, and uses approved notes. The user
  requested repository guidance for this task, not a change to live AgentCore notes.
