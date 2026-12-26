# Project Setup Visibility Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make unfinished project setup visible where people work: a counted Setup entry in the left menu, a full setup list on the dashboard, and a banner on Sessions and Workspaces.

**Architecture:**
- One pure module turns the responses of existing endpoints into the seven setup steps and their progress.
- The dashboard feeds it the data it already loads, plus three more requests.
- A small hook loads the same data for the left menu and the banner.
- There are no server changes.

**Tech Stack:** React (JSX) in `web/src`, `node:test` with tsx, and Playwright for the web and smoke tests.

**Spec:** `docs/superpowers/specs/2026-12-21-project-setup-visibility-design.md`

## Global Constraints

- No server, storage or API change. Status comes from these endpoints only:
  - `GET /api/git-connections`
  - `GET /api/projects/:id/repos`
  - `GET /api/projects/:id/members`
  - `GET /api/projects/:id/aws-accounts`
  - `GET /api/projects/:id/pipelines/settings`
  - `GET /api/projects/:id/checklists`
  - `GET /api/projects/:id/reviews?type=pr&view=pull-requests&limit=6`
- The steps, in this order: Git access, Repository, Team members, AWS (optional), Pipeline alerts, Readiness checklist, First PR review. AWS is the only optional step.
- When each step counts as done:
  - Git access: a git connection with `provider === 'github'`, or a ready repository whose `provider` is not `github` or that has a `connection_id`.
  - Repository: at least one repo with `status === 'ready'`.
  - Team members: `members.length > 1`.
  - AWS: at least one account.
  - Pipeline alerts: `settings.deploy_workflows.length > 0`, and `chat.hint !== null`, and `chat.status.lastError === null`.
  - Readiness checklist: a row in `checklist.items` has `reviewedAt` set (generation alone does not count).
  - First PR review: some review has `status === 'done'`.
- A step whose request failed is in state `check`, never done. A step still loading is in state `loading`.
- Setup reminds and never blocks. Optional steps never trigger the banner.
- The banner text is `Project setup: <done> of <total> done. Next: <next step's action>.`, with a link and a `Dismiss` button. Dismissing it is stored in `sessionStorage` under the key `setup-banner-dismissed:<projectId>`.
- The left-menu entry reads `Setup <done>/<total>` while any required step is open, and plain `Setup` when none is. It is visible in simple mode.
- State is shown as text. The banner is a `region` named `Project setup`.
- Never weaken a test. Each commit runs `npm run qa`. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Plan decisions (not in the spec):**
- The dashboard keeps its own requests and adds three more: members, pipeline settings and checklists. It does not use the hook, so no request is made twice on that page.
- The Repository step keeps today's status text (the branch names, for example `main_v3`), so the dashboard smoke assertion still holds.
- The left menu's Setup entry takes over `activeFor: ['setup']` from Workspaces.

## Review Focus

1. A failed request, for example a 403 on members for a viewer, gives `Check` and never counts as done (Task 1 test).
2. Every required step done while AWS is still open: no banner, and the menu shows plain `Setup` (Task 1 and Task 3 tests).
3. Switching projects in the menu reloads the steps for the new project; the old project's count never sticks (Task 3 test).
4. A dismissed banner stays hidden after navigating between Sessions and Workspaces, and comes back for a different project (Task 3 test).
5. While loading, the menu shows `Setup` with no count, not `Setup 0/7` (Task 1 and Task 3 tests).

---

### Task 1: Setup steps module and hook

**Files:**
- Create: `web/src/lib/projectSetup.js`, `web/src/lib/useProjectSetup.js`
- Test: `test/project-setup.test.ts`
- Modify: `test/test-map.json`. Add the two sources and the test to the `dashboard` module.

**Interfaces:**
- Produces:
  - `setupSteps(projectId, sections) -> Step[]`.
    - `sections` maps each section to `{ data } | { error } | undefined`. The keys are `git`, `repos`, `members`, `aws`, `pipelineSettings`, `checklists`, `reviews`. Each `data` is the endpoint's JSON as it is returned.
    - `Step = { id, label, optional, state: 'done'|'open'|'check'|'loading', status, action, href }`.
    - The ids are `github`, `repository`, `team`, `aws`, `alerts`, `checklist`, `review`.
    - `status` is the short text shown beside the step.
    - `action` is the "Next:" text. The exact values are `connect your git host`, `add a repository`, `invite your team`, `link AWS`, `add pipeline alerts`, `review the readiness checklist`, `run a first PR review`.
    - The `href` values reuse what `ProjectJourney.jsx` links to today. Team links to `href(projectId,'setup','team')`, alerts to `href(projectId,'setup','pipelines')`, and the checklist to `href(projectId,'setup','checklists')`.
  - `setupProgress(steps) -> { done, total, requiredOpen, next, loading }`.
    - `next` is the first required step that is not done, or `null`.
    - `loading` is true while any step is still loading.
  - `useProjectSetup(projectId) -> { steps, progress }`. It fetches the seven endpoints, and refetches when `projectId` changes. A falsy `projectId` gives empty steps.

- [ ] **Step 1: Write the failing tests** in `test/project-setup.test.ts`. Import the module as `test/approval-state.test.ts` does.
  - Everything done, with AWS not linked:
    - `setupProgress` gives `{done:6,total:7,requiredOpen:0,next:null,loading:false}`.
    - The `aws` step's state is `open`.
  - Nothing done (empty data):
    - `next.id === 'github'`.
    - `requiredOpen === 6`.
    - Each step's `action` matches the values listed above.
  - Pipeline alerts:
    - Workflows set, hint present, `lastError` null → `done`.
    - `hint: null` → `open`.
    - `lastError: 'boom'` → `open`.
    - `deploy_workflows: []` → `open`.
  - The members section is `{error:'403'}`: the team step's state is `check`, it does not count toward `done`, and its status is `Check setup`.
  - A missing section means `loading`, and `setupProgress(...).loading === true`.
  - Repository with `[{status:'ready',default_branch:'main_v3'}]`: the state is `done`, and the status is `main_v3`.
- [ ] **Step 2:** Run `npm run test:file -- test/project-setup.test.ts`. Expected: FAIL, because the module is not found.
- [ ] **Step 3:** Implement `setupSteps` and `setupProgress` in `projectSetup.js`.
  - The status texts for github, repository, review and aws follow `ProjectJourney.jsx`'s `readiness` array.
  - Team: `<n> members` when done, `Invite your team` when not.
  - Alerts: `Set` when done; otherwise the first gap of `No deploy workflows selected`, `No chat webhook set` and `Last alert failed`.
  - Checklist: `Reviewed` when done, `Review checklist` when not.
  - Git access: `Connected` when done, `Connect your git host` when not.
- [ ] **Step 4:** Implement `useProjectSetup` in `useProjectSetup.js`.
  - Use the `api.get` calls with a `current` guard, as `ProjectJourney.jsx` does.
  - Add a comment on the hook: `// shortcut: seven requests per project change; move to one server endpoint if the menu feels slow`.
- [ ] **Step 5:** Run the Step 2 command. Expected: PASS. Then run `npm run qa` (PASS), and commit: "Add project setup steps and progress".

---

### Task 2: Dashboard "Project setup" box

**Files:**
- Modify: `web/src/components/ProjectJourney.jsx`, `web/src/styles/dashboard.css`
- Test: `test/web-dashboard-insights.test.ts` (or a new `test/web-project-setup.test.ts`, added to `dashboard` in the test map), and `test/ui/smoke.ts` (the `Project dashboard joins setup…` test)

**Interfaces:**
- Consumes: `setupSteps` and `setupProgress` from Task 1.

- [ ] **Step 1: Write the failing web test.** Render the dashboard journey with routed fixture responses, as the existing web dashboard tests do.
  - Case one: GitHub is connected, the repo is ready, members, pipeline settings and checklists are not set up, and AWS is not linked.
    - A region `Project dashboard` contains a heading `Project setup`.
    - Seven step rows appear in order.
    - The open steps each have a link named `Do it`.
    - The text `3 of 7 done` is not shown; the count lives in the menu and the banner.
  - Case two: every required step is done.
    - The box shows the single line `Setup complete`, with a link `Review setup` to `#/p/<id>/setup`.
    - No `Do it` links are shown.
- [ ] **Step 2:** Run the test. Expected: FAIL.
- [ ] **Step 3:** In `ProjectJourney.jsx`:
  - Add three `request()` calls: `members`, `pipelineSettings` and `checklists`.
  - Replace the `readiness` array and its list with `setupSteps(projectId, sections)` and `setupProgress`. Reuse the existing `git`, `repos`, `aws` and `reviews` sections.
  - Rename the heading to `Project setup`; the id stays `db-journey-readiness`.
  - Each row shows the label, `(optional)` for AWS, and the status text. A `Do it` link appears when the step is `open` or `check`.
  - When `progress.requiredOpen === 0` and nothing is loading, render the one line instead.
  - `setupFirst` becomes `requiredOpen > 0` (plus the existing `!decisions.length` guard).
- [ ] **Step 4:** Run the web test and `npm run test:ui`. Expected: all pass. The `main_v3` assertion in the dashboard smoke test still holds.
- [ ] **Step 5:** Run `npm run qa` (PASS), then commit: "Dashboard: full project setup list with next steps".

---

### Task 3: Menu entry, banner, Workspaces button, live proof

**Files:**
- Modify: `web/src/components/Rail.jsx`, `web/src/App.jsx`, `web/src/pages/Workspaces.jsx`, `web/src/styles/layout.css`
- Create: `web/src/components/SetupBanner.jsx`
- Test: `test/web-project-setup.test.ts` (create it if Task 2 did not), and `test/ui/smoke.ts`
- Evidence: `qa/evidence/setup-menu-banner.png`, `qa/evidence/setup-dashboard.png`

**Interfaces:**
- Consumes: `useProjectSetup(projectId)` from Task 1.
- Produces: `<SetupBanner projectId={…} />`. It renders nothing when `progress.requiredOpen === 0`, while loading, or when dismissed.

- [ ] **Step 1: Write the failing tests.**
  - Menu:
    - With a project selected, in simple mode, the rail has a link named `Setup 4/7` (fixture: four steps done, required steps open) pointing to `#/p/<id>/setup`.
    - After the fixture is switched to all required steps done and the project is re-selected, the link name is `Setup`.
    - While loading (requests held), the name is `Setup`.
  - Banner on `#/p/<id>/sessions`:
    - It is a region named `Project setup` with the text `Project setup: 4 of 7 done. Next: add pipeline alerts.`.
    - Its link goes to the Pipelines tab.
    - `Dismiss` hides it.
    - Navigating to `#/p/<id>/workspaces` keeps it hidden.
    - A second project with open steps shows it.
    - With only AWS open, no banner appears.
  - Workspaces: the link `Project setup` is no longer in the page header.
- [ ] **Step 2:** Run them. Expected: FAIL.
- [ ] **Step 3:** In `Rail.jsx`:
  - Add `{ tab: 'setup', label: 'Setup', icon: 'sliders', subTab: 'overview' }` to the `work` section, after Workspaces.
  - Move `activeFor: ['setup']` off Workspaces.
  - Show the count `Setup <done>/<total>` (link text and aria-label) when `requiredOpen > 0 && !loading`.
  - Call `useProjectSetup(navProjectId)` once in `Rail`, not once per item, and pass the progress down to `NavSection`.
- [ ] **Step 4:** Create `SetupBanner.jsx` with the exact text from Global Constraints, a `Dismiss` button and the `sessionStorage` key. In `App.jsx`, render `<SetupBanner projectId={route.projectId} />` next to `<AdvancedPageBar>` when the route is `isSessionsRoute || isWorkspacesRoute`. Remove the `Project setup` button from `Workspaces.jsx`.
- [ ] **Step 5:** Run the tests and `npm run test:ui`. Expected: all pass. Update any smoke step that clicked the Workspaces `Project setup` button (grep for it) to use the menu's `Setup` link instead.
- [ ] **Step 6: Live proof.**
  - Build, then start the portal as `test/ui/smoke.ts` does, with a fresh project that has one ready repo and nothing else set up.
  - Screenshot the rail with `Setup n/7` and the Sessions banner to `qa/evidence/setup-menu-banner.png`.
  - Screenshot the dashboard's Project setup box to `qa/evidence/setup-dashboard.png`.
  - Click the banner's link and confirm it opens the right tab.
  - Dismiss the banner and confirm it stays hidden on Workspaces.
  - Record the steps in the report.
- [ ] **Step 7:** Run `npm run qa` (PASS), then commit: "Setup entry with progress in the menu, setup banner on Sessions and Workspaces".
