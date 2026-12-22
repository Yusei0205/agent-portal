# Portal Redesign, Stage 1 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A menu of six project places and six portal places, with a project Overview, a three-step New project and one Project settings page, while every other module opens inside the new menu with today's screen.

**Architecture:** One table, `web/src/lib/places.js`, says which place and section every address belongs to. The menu, section bar, breadcrumbs, command palette, assistant links in the browser and redirects all read it. Modules that do not move keep their address; only pages that move get a new one, and their old address redirects with its query. There is no server or storage change apart from the links the server hands out.

**Tech Stack:** React (JSX) and hash routes in `web/src`, `node:test` with tsx, Playwright.

**Spec:** `docs/superpowers/specs/2026-12-22-portal-redesign-design.md` (sections 5, 6, 7 and stage 1 of section 10). Sketch: https://claude.ai/artifact/1yoqasEe9EULSsrfRvVzKC

## Global Constraints

- Project places, in this order: Overview, Work, Quality, Readiness, Library, Project settings. Portal places: Dashboard, All projects, Inbox, My sign-ins, Account, Admin.
- "Every old address redirects to the new place and keeps its query." Codex, Jira, Google and Gmail sign-in callbacks must keep working.
- "Who can see or change each thing stays as it is today; moving a page never widens access." Members see Admin with only Settings, read-only as today.
- Top bar search, the cat, light/dark and the inbox shortcut stay.
- Status is text, never colour alone. Real links and buttons with labels. No sideways scroll at 390 px. Theme tokens only, so all templates work.
- Testing follows AGENTS.md: the builder writes the brief, the `e2e-tester` agent writes the specs, and a failing spec is a finding for the builder. No unit tests after code. Existing tests that name a moved place are updated to the new place and never loosened.
- Each commit passes `npm run qa`. Commit only once the owner has agreed to commits; messages end with `Co-Authored-By: Claude Opus 5.6 <noreply@anthropic.com>`.

**Before Task 1:** the uncommitted setup wizard work shares this branch and `Settings.jsx`. Commit it first, or its changes will mix with these.

## Plan decisions (not in the spec)

- **Addresses that do not move stay the same.** `#/p/<id>/sessions/<id>`, `/reviews/…`, `/tests/…`, `#/inbox` and the like already sit in links from Telegram, Jira, email and stored notifications.
- **One address belongs to one place.** Usage, API access and Feedback are single pages today, but the spec lists each under both Account and Admin. In stage 1 they open under Account for everyone; Admin holds Settings, Users and AgentCore. Stage 4 splits them.
- Plan and Weekly updates (stage 5) are not in the menu until they exist. Appearance stays a tab of Admin › Settings until stage 4.
- The Overview table shows only what the portal knows per repository today: clone state, branch, last sync and the scan's findings. The five area columns come with stage 2.
- Without the Simple/Advanced switch everyone gets the Advanced behaviour, so nothing disappears.

## Review Focus

1. The remembered project was archived, or the person was removed from it: opening the portal lands on All projects, not on an error (Task 1 brief).
2. An old address with a query, for example `#/integrations?google=connected&msg=…`: the query survives and the message shows; today it is lost (Task 1 brief).
3. The page is reloaded, or Back is pressed, halfway through New project: it continues with the same project and never creates a second one (Task 6 brief).
4. One of three repositories fails to clone: the other two finish, the failed one shows its error and a retry, and the person can still open the project (Task 6 brief).
5. A viewer or plain member opens Project settings or an admin address directly: they see what they see today, with no button that only fails when pressed (Tasks 2 and 4 briefs).

## Address table

`:p` is `#/p/<project id>`. "Kept" means the address does not change.

| Place | Section | Address |
|---|---|---|
| Overview | | `:p/overview` (also `:p` alone) |
| Work | Sessions, Workflows, Loop specs, Tickets, Mail | `sessions`, `automations`, `loop-specs`, `tickets`, `mail` (kept) |
| Quality | Code reviews | `reviews/code`, `reviews/dashboard` (kept) |
| | Branch scans, Tests, API simulation | `reviews/branch-scans`, `tests`, `tests/simulation` (kept) |
| | Pipelines, Auto-fix | `pipelines`, `autofix` |
| Readiness | | `readiness` |
| Library | Knowledge, Learn, Vault | `knowledge`, `knowledge/learn`, `vault` (kept) |
| | Documents, Diagrams, Decks and video, Blueprints, Cost review | `create/documents`, `create/diagrams`, `create/decks` and `create/video`, `create/blueprints`, `create/cost-reviews` |
| | Code map | `code-map` |
| Project settings | Repositories, Team and permissions, AWS, Alerts, Pull requests | `settings/repositories`, `settings/team`, `settings/aws`, `settings/alerts`, `settings/pull-requests` |
| Dashboard, Inbox | | `#/dashboard`, `#/inbox` (kept) |
| All projects | | `#/projects` (kept), `#/projects/new` |
| My sign-ins | Git, AI engines, Tools, Telegram, Agent files | `#/connect/git`, `#/config/sign-ins`, `#/connect/tools`, `#/connect/telegram`, `#/config/agents` and the four folder tabs (kept) |
| Account | Profile, Usage, API access, Help, Onboarding, Architecture, Feedback | `#/account`, `#/usage`, `#/api`, `#/help`, `#/onboarding`, `#/architecture`, `#/feedback` (kept) |
| Admin | Settings, Users, AgentCore | `#/settings`, `#/users`, `#/agentcore` (kept; the last two for admins) |

Redirects, all keeping the query:

| Old | New |
|---|---|
| `:p/setup`, `:p/setup/overview` | `:p/overview` |
| `:p/setup/team`, `:p/setup/permissions` | `:p/settings/team` |
| `:p/setup/pull-requests` | `:p/settings/pull-requests` |
| `:p/setup/checklists` | `:p/readiness` |
| `:p/setup/autofix`, `:p/setup/pipelines` | `:p/autofix`, `:p/pipelines` |
| `:p/setup/repositories`, `:p/workspaces`, `:p/workspaces/repositories` | `:p/settings/repositories` |
| `:p/workspaces/aws`, `:p/workspaces/code-map` | `:p/settings/aws`, `:p/code-map` |
| `:p/create` | `:p/create/<last tab used, else diagrams>` |
| `:p/learn`, `#/learn` | `:p/knowledge/learn` (without a project in the address: the last project, else `#/projects`) |
| `:p/simulation`, `#/simulation` | `:p/tests/simulation` (same rule) |
| Every redirect in `App.jsx` today (insights, aws, connections, credentials, connect/sign-ins, connect/models, connect/code-hosts, integrations, reviews without a project, admin, review, branchscans, projects/…/tickets) | Its target today, now always with the query |

---

### Task 1: Places table, redirects and landing

**Files:**
- Create: `web/src/lib/places.js`, `test/e2e/briefs/portal-places.md`
- Modify: `web/src/lib/router.js`, `web/src/App.jsx`, `web/src/pages/Create.jsx`, `test/test-map.json` (module `shell`)

**Interfaces:**
- Produces, from `places.js` (pure; no React and no browser storage):
  - `PLACES: Place[]`, where `Place = { id, label, icon, scope: 'project'|'portal', sections: Section[] }` and `Section = { id, label, tab, sub?, also?: string[], adminOnly? }`. Place ids: `overview, work, quality, readiness, library, project-settings, dashboard, projects, inbox, sign-ins, account, admin`. `also` lists further `tab` or `tab/sub` addresses that light up the section.
  - `placeOf(route) -> { place, section } | null`. The most specific match wins, so `tests/simulation` is API simulation while `tests/<id>` is Tests.
  - `sectionsFor(place, user) -> Section[]`, without `adminOnly` sections for members.
  - `sectionHref(section, projectId) -> string`.
  - `redirectFor(route, query, { lastProjectId, lastCreateTab }) -> string | null`, implementing the redirect table. `query` is the text after `?`, or `''`.
- Produces, from `router.js`: `hashQuery() -> string`; `parseRoute('#/p/x').tab === 'overview'`; `parseRoute('#/').tab === 'home'`.

- [ ] **Step 1: Write the brief** from `test/e2e/briefs/TEMPLATE.md`. Include both tables above, the landing rule, and these ways it could go wrong: Review Focus 1 and 2; Back after a redirect returns to the page before it, not to the old address; ids with special characters stay encoded; an unknown address still shows "There is no page at this address"; Codex's `#/config/sign-ins?…` and Jira's `#/p/<id>/tickets?…` returns keep their query.
- [ ] **Step 2: Implement `places.js`** and the two `router.js` changes. First run `grep -rn "tab: 'sessions'\|parts\[2\]" web/src test` and fix anything that relied on `#/p/<id>` meaning Sessions.
- [ ] **Step 3: Replace the redirect effect in `App.jsx`** with one call to `redirectFor`, still through `navigateReplace`. Keep insights' `dash-project` and integrations' `rail-last-project` storage writes. Remove `MOVED_PAGES`.
- [ ] **Step 4: Landing.** For `home`, wait until `projects` has loaded. Go to the last project's Overview when `rail-last-project` is in that list; otherwise go to `#/projects`. If loading the list failed, go to `#/projects`, which shows the error.
- [ ] **Step 5: `Create` takes its tab from the address** (`create/<tab>`) and still remembers the last one with `usePageState`.
- [ ] **Step 6: Register the new addresses as routes** so nothing is a dead end before its own task: `overview` and `settings/team|pull-requests` render `ProjectHub`; `readiness`, `autofix` and `pipelines` render it on that tab; `settings/repositories`, `settings/aws` and `code-map` render the matching `Workspaces` panel. Tasks 4 and 5 replace these. `Workspaces.jsx:327` reloads only when the hash contains `/workspaces`; make it match the new address too.
- [ ] **Step 7: Verify.** Update the tests that name moved addresses (`test/project-setup.test.ts`, `test/web-project-setup.test.ts`, `test/cat-actions.test.ts`, `test/ui/smoke.ts`, `test/e2e/checklist-review.e2e.ts`). Smoke's old-address cases stay and assert the new target. Run `npm run qa`; expected PASS.
- [ ] **Step 8: Commit** `Portal places: one table for addresses, redirects keep their query`.

### Task 2: Menu, section bar, and no more Simple/Advanced

**Files:**
- Create: `web/src/components/SectionBar.jsx`, `web/src/styles/places.css` (imported in `web/src/styles.css`)
- Delete: `web/src/lib/uiLevel.js`, `web/src/components/UiLevel.jsx`, `web/src/styles/ui-level.css`
- Modify: `Rail.jsx`, `AppHeader.jsx`, `CommandPalette.jsx`, `BlueprintViewer.jsx` (all in `web/src/components`), `App.jsx`, `main.jsx`, `styles/pixel.css`, `pages/settings/Settings.jsx`, `pages/sessions/NewSessionDialog.jsx`, `pages/ConnectHub.jsx`, `pages/Configuration.jsx`, `pages/Create.jsx`, `pages/Knowledge.jsx`, `pages/ReviewsPage.jsx`, `pages/tests/TestsPage.jsx`, `test/e2e/briefs/portal-places.md`

**Interfaces:**
- Consumes: `PLACES`, `placeOf`, `sectionsFor`, `sectionHref`.
- Produces: `<SectionBar route user projectId />`, a `nav` named `<Place> sections` of links with `aria-current="page"` on the open one. It renders nothing for a place with fewer than two visible sections. `App.jsx` puts it at the top of `main` for every route.

- [ ] **Step 1: Extend the brief**: a member's and an admin's menu; no switch anywhere, and a browser that had Simple saved sees everything; project places are disabled with "Choose a project first" when there is none; collapsed menu, phone drawer and keyboard use; Review Focus 5 for `#/users` and `#/agentcore` (a member gets today's refusal).
- [ ] **Step 2: `Rail.jsx`** renders `PLACES` in two groups, "Project" and "Portal". Remove `NAV_SECTIONS`, the disclosures and the switch. Each item links to its place's first visible section. The setup count moves to Overview (`Overview 4/7`, name "Overview, 4 of 7 done", under today's conditions). Collapse, resize, drawer and the inbox count stay. In the picker, choosing a project opens its Overview, "Project settings" opens `settings/repositories`, and creating one opens `#/projects/new`.
- [ ] **Step 3: Remove tab rows the section bar replaces.** Gone: Connect, Tests home, Create (keep a Decks/Video pair on that one section), Knowledge's Learn tab, Configuration's Sign-ins tab (its row is hidden while Sign-ins is open), and Branch scans in Reviews (Code reviews keeps "Reviews" and "Dashboard"). Panels and `HubContext` stay.
- [ ] **Step 4: Remove the level** from the three remaining users: Settings shows all tabs; the New session options stay in their closed "Advanced options" block; Blueprints always show the detail Advanced showed.
- [ ] **Step 5: Breadcrumb and palette read `places.js`.** Breadcrumb: project › place › section. Palette: every visible section, keeping the current ids, descriptions and `keys` where the page still exists. Shortcuts: `g w` opens `settings/repositories`; add the missing `g u` for Usage.
- [ ] **Step 6: Tests.** `test/ui-level.test.ts` tests a feature that no longer exists. Deleting it makes the QA report say "test file deleted", which only a person may accept, so **get the owner's yes first**. In `test/help-content.test.ts` the menu check must read `PLACES`; left alone it would pass without checking anything. `test/web-command-center.test.ts` sets the level and checks `data-ui-level`; that one assertion goes with the feature, so include it in the same question to the owner. Update smoke section 44: same behaviours, new labels, and the collapsed menu shows all 12 places.
- [ ] **Step 7: Verify.** `npm run qa`, then `npm run test:ui`; expected PASS except the accepted removals. Look at the menu in every template, light and dark, at 1280×800 and 390 px.
- [ ] **Step 8: Commit** `Menu: twelve places with sections, Simple/Advanced removed`.

### Task 3: Shared module layout

**Files:**
- Create: `web/src/components/ModuleLayout.jsx`, `web/src/styles/module-layout.css`
- Modify: `web/src/pages/hub/ProjectHub.jsx`, `web/src/pages/Workspaces.jsx`
- Create: `web/src/pages/hub/Repositories.jsx`, `web/src/pages/hub/AddRepositories.jsx`, `test/e2e/briefs/project-settings.md`

**Interfaces:**
- Produces:
  - `<ModuleLayout title help action filters items selectedId onSelect renderRow renderDetails state error onRetry empty />`. `state` is `'loading'|'ready'|'error'|'denied'`; `items` need an `id`; `renderRow(item) -> { title, line, status }`; `action` is `{ label, onClick } | null`; `empty` is `{ title, body, action? }`. The list is links or buttons with `aria-current` on the open row. Below 900 px the details follow the list, and choosing a row moves focus to them.
  - `<MoreOptions names={string[]}>`, a closed `details` whose summary lists the names.
  - `Repositories({ projectId, selectedId })`, its first user. The open repository is in the address: `settings/repositories/<repo id>`.
  - `AddRepositories({ projectId, existingRepos, onAdded, onBusyChange })`: today's Browse, Add by URL and Create content without the dialog around it. `AddReposModal` becomes that dialog around it. Task 6 uses it inline.

- [ ] **Step 1: Write the brief** for repositories: list, details, add several, sync, retry, change branch, code graph, remove with confirmation, named groups below the list; empty, failed and view-only states; an address naming a removed repository shows the list with "This repository is no longer in the project".
- [ ] **Step 2: Implement `ModuleLayout`**, then move `RepositoriesTab`, `RepoCodeGraph`, `RepoProgressBar`, `InitializeRepository`, `CreateRepository` and `AddReposModal` out of `ProjectHub.jsx` unchanged in behaviour, and show repositories through the layout. Add's optional branch goes under More options.
- [ ] **Step 3: Named groups.** Render `WorkspacesList` under the repositories, headed "Named groups", with one line: "A group is a set of repositories a session can open together."
- [ ] **Step 4: Verify.** Update `test/web-repository-setup.test.ts` and smoke's repository and workspace sections to the new place. `npm run qa`; expected PASS.
- [ ] **Step 5: Commit** `Shared module layout, first used by Repositories`.

### Task 4: Project settings

**Files:**
- Create: `web/src/pages/hub/ProjectSettings.jsx`, `web/src/pages/hub/Team.jsx`
- Modify: `web/src/pages/hub/ProjectHub.jsx`, `web/src/pages/hub/Pipelines.jsx`, `web/src/pages/Workspaces.jsx`, `web/src/App.jsx`, `test/e2e/briefs/project-settings.md`

**Interfaces:**
- Consumes: `ModuleLayout`, `Repositories`.
- Produces: `ProjectSettings({ projectId, section, itemId, user })` for the five sections. `Pipelines.jsx` also exports `AlertSettings` (today's `SettingsPanel`, same props).

- [ ] **Step 1: Extend the brief**: each section for an owner, editor, viewer and admin who is not a member, with exactly today's rights (Review Focus 5); the last owner cannot be removed or demoted if today's server refuses it; the saved chat URL is never shown in full; "Send test message" reports a failure.
- [ ] **Step 2: Team and permissions** on one page: members through `ModuleLayout`, then the permission rules. `TeamTab`, `AddMemberModal` and `PermissionsTab` move to `Team.jsx`; API calls are unchanged.
- [ ] **Step 3: Alerts** shows `AlertSettings`. The Pipelines page keeps the runs and replaces the panel with one line saying where alerts go and a link to `settings/alerts`.
- [ ] **Step 4: AWS and Pull requests** render today's panels.
- [ ] **Step 5: Delete `ProjectHub`'s tab shell**, and the `Workspaces` tab shell once no route uses it. `readiness`, `autofix` and `pipelines` become routes that render `ProjectChecklists`, `AutoFix` and `Pipelines` directly with today's `canEdit`/`canManage` rules, from one shared `useProjectAccess(projectId, user) -> { project, members, repos, canEdit, canManage, state, error, reload }` in `web/src/lib/useProjectAccess.js`.
- [ ] **Step 6: Verify.** `grep -rn "ProjectHub\|/setup\|/workspaces" web/src` shows only the redirect table, API paths and the first-run wizard. `npm run qa`; expected PASS.
- [ ] **Step 7: Commit** `Project settings: repositories, team, AWS, alerts and pull requests in one place`.

### Task 5: Overview

**Files:**
- Create: `web/src/pages/Overview.jsx`, `web/src/styles/overview.css`, `test/e2e/briefs/project-overview.md`
- Modify: `web/src/App.jsx`, `web/src/lib/useProjectSetup.js`, `web/src/lib/projectSetup.js` (links), `web/src/components/SetupBanner.jsx`, `web/src/components/SetupChecklist.jsx`, `web/src/components/ProjectJourney.jsx`

**Interfaces:**
- Consumes: `setupSteps`, `setupProgress`, `SetupSteps`.
- Produces: `repoChecks(analysis: RepoAnalysis | undefined) -> string` in `web/src/lib/projectSetup.js`, the Checks text below, also used by Task 6. `useProjectSetup` also returns `sections` (the raw responses it already loads), so the Overview makes no second request for repositories or the checklist. `Overview({ projectId, project, steps, progress, sections, user, onReload })`.

- [ ] **Step 1: Write the brief.** Top to bottom: project name and description; "Next: …" with one button for the next open step, or "Setup is complete"; the repository table; the setup steps; "Before agents can run". Ways it could go wrong: no repositories; one failing among three; a request that fails shows "Could not load" for its part only; switching projects never shows the previous project's rows; a viewer sees no Retry or Scan button.
- [ ] **Step 2: Repository table.** Columns: Repository (link to its settings), State (Ready, Cloning, Syncing, Failed with its error and Retry), Branch, Last synced, Checks. Checks comes from `checklist.analysis` for that `repoId`: "N missing" when any finding is `missing`; "Nothing missing" only when it has findings, none is `missing` and it has no `warnings`; "Not fully checked" with `warnings`; "Not checked here" when its status is not `ready`; "Not scanned yet" when it is absent. It links to Readiness. While a repository is cloning, poll `/repos/progress` as `Repositories` does and stop when none is active.
- [ ] **Step 3: "Scan now"** for editors posts `/api/projects/:id/checklists/generate` with the current `revision`. A 409 says "The checklist changed. Try again." and reloads.
- [ ] **Step 4: Point setup links** in the listed files to the new addresses. The banner stays on Sessions, and shows on Project settings › Repositories where Workspaces showed it.
- [ ] **Step 5: Verify.** Update `test/web-project-setup.test.ts` for the new page. `npm run qa`; expected PASS.
- [ ] **Step 6: Commit** `Overview: next step and every repository's state in one table`.

### Task 6: New project in three steps

**Files:**
- Create: `web/src/pages/NewProject.jsx`, `test/e2e/briefs/new-project.md`
- Modify: `web/src/pages/Projects.jsx`, `web/src/App.jsx`, `web/src/lib/places.js` (addresses under All projects)

**Interfaces:**
- Consumes: `AddRepositories`, `repoChecks`, `WizardProgress`, `ConnectionsPage`.
- Produces: `#/projects/new`, `#/projects/new/<project id>/repositories`, `#/projects/new/<project id>/scan`.

- [ ] **Step 1: Write the brief** with Review Focus 3 and 4 and: empty or blank name ("Name is required"); double-click on Create makes one project; no Git connection; a repository chosen twice or already added is reported as skipped; skipping step 2 is allowed; leaving during step 3 does not stop the cloning; someone without access to the project in the address sees "Project not found".
- [ ] **Step 2: Name it.** Name, with Description under More options. Without a Git connection the page shows `ConnectionsPage` below, optional, with "You can also do this later". Create posts `/api/projects`, refreshes the project list, then `navigateReplace`s to step 2, so Back does not return to a form that would create a second project.
- [ ] **Step 3: Choose repositories** with `AddRepositories` inline. "Continue" moves on; "Skip for now" goes to the Overview.
- [ ] **Step 4: First scan.** One row per repository: Cloning with progress, Failed with its error and Retry (`POST …/repos/:id/sync`), or Ready with the same Checks text as the Overview. "Open project" is available from the start, with "This carries on in the background."
- [ ] **Step 5: All projects.** Remove `NewProjectModal`; both New project buttons and the first-run checklist open `#/projects/new`. A project card opens its Overview.
- [ ] **Step 6: Verify.** Update smoke's project creation. `npm run qa`; expected PASS. `test/e2e/sign-in-and-projects.e2e.ts` drives the old dialog: update its brief (`sign-in-and-projects.md`) here, and the tester updates the spec in Task 7.
- [ ] **Step 7: Commit** `New project: name, repositories, first scan`.

### Task 7: Help, links the server gives out, specs and proof

**Files:**
- Modify: `web/src/lib/help-content.js`, `web/src/lib/portal-tutorial.js`, `web/src/lib/cat-actions.js`, `web/src/lib/onboarding/lab.js`, `server/assistant/prompt.ts`, `docs/user-guide.md`, `docs/portal-tutorial-maintenance.md`, `test/TEST_CHECKLIST.md`, `test/ui/take-screenshots.ts`, and the error texts "Workspaces → AWS" and "Workspaces → Repositories" (`server/agent/runner.ts`, `server/agent/repo-prep.ts` and any other hit of `grep -rn "Workspaces → " server`) together with the patterns that match them in `GeneratedDocs.jsx` and `Diagrams.jsx`
- Test (by the `e2e-tester` agent): one `test/e2e/<brief name>.e2e.ts` per new brief, the update to `sign-in-and-projects.e2e.ts`, and their `test/test-map.json` entries

- [ ] **Step 1: Names and links.** `grep -rnE "Agent setup|Workspaces|Setup ›|Connect ›|Simple mode|Advanced mode" web/src server docs/user-guide.md` and correct each one a person or the cat reads. `assistantLinks` uses the new addresses and gains `overview`; its other ids stay. The error patterns must match both old and new wording, because old errors are stored.
- [ ] **Step 2: Hand the briefs to `e2e-tester`.** Fix what its specs find in the product, not in the spec.
- [ ] **Step 3: Live check on a local portal** with a real Git connection: create a project with three repositories, one with a wrong address; retry it; open every section in the address table as an admin and as a member; open every old address; complete one Codex or Jira sign-in return. Keep the screenshots with the E2E artifacts. Anything that cannot be tried is reported as unverified.
- [ ] **Step 4: Full QA.** `npm run qa:full`; expected PASS or PASS WITH GAPS with only the known skips, plus the `ui-level` removals the owner accepted.
- [ ] **Step 5: Commit** `Help, assistant links and end-to-end specs for the new menu`.
