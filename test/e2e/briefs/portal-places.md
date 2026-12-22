# Portal places: addresses, redirects, menu and section bar

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Every signed-in person (admin or member), in the browser, on hash addresses. `:p` below is `#/p/<project id>`.
At 1280x800 and on a phone (390 px wide), in every template, light and dark.

## Flow

1. A person opens the portal at its root address (`/` or `#/`).
2. They open a page from an old link or bookmark, with or without a query after `?`.
3. They open the new addresses directly and move between tabs.

## Expected

### Addresses

| Place | Section | Address |
|---|---|---|
| Overview | | `:p/overview` (also `:p` alone) |
| Work | Sessions, Workflows, Loop specs, Tickets, Mail | `sessions`, `automations`, `loop-specs`, `tickets`, `mail` |
| Quality | Code reviews | `reviews/code`, `reviews/dashboard` |
| | Branch scans, Tests, API simulation | `reviews/branch-scans`, `tests`, `tests/simulation` |
| | Pipelines, Auto-fix | `pipelines`, `autofix` |
| Readiness | | `readiness` |
| Library | Knowledge, Learn, Vault | `knowledge`, `knowledge/learn`, `vault` |
| | Documents, Diagrams, Decks and video, Blueprints, Cost review | `create/documents`, `create/diagrams`, `create/decks` and `create/video`, `create/blueprints`, `create/cost-reviews` |
| | Code map | `code-map` |
| Project settings | Repositories, Team and permissions, AWS, Pull requests | `settings/repositories`, `settings/team`, `settings/aws`, `settings/pull-requests` |
| Dashboard, Inbox | | `#/dashboard`, `#/inbox` |
| All projects | | `#/projects` |
| My sign-ins | Git, AI engines, Tools, Telegram, Agent files | `#/connect/git`, `#/config/sign-ins`, `#/connect/tools`, `#/connect/telegram`, `#/config/agents` and the folder tabs |
| Account | Profile, Usage, API access, Help, Onboarding, Architecture, Feedback | `#/account`, `#/usage`, `#/api`, `#/help`, `#/onboarding`, `#/architecture`, `#/feedback` |
| Admin | Settings, Users, AgentCore | `#/settings`, `#/users`, `#/agentcore` (last two for admins) |

`settings/alerts` shows the Pipelines tab, which holds the alert settings, until its own page is built. Until the new pages are built, the new project addresses show today's Setup and
Workspaces screens on the matching tab. One tab has a deeper address for now: Permissions is
`settings/team/permissions`. Repositories has its own page (see project-settings.md); the named groups are on it.

### Redirects, all keeping the query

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
| `insights`, `:p/insights` | `#/dashboard` (the project preselected) |
| `#/aws`, `#/connections`, `#/connect`, `#/connect/code-hosts` | `#/connect/git` |
| `#/credentials`, `#/connect/sign-ins`, `#/connect/models` | `#/config/sign-ins` |
| `#/integrations`, `:p/integrations` | `#/connect/tools` |
| `#/reviews` | the last project's `reviews/dashboard`, else `#/projects` |
| `#/admin` | `#/users` |
| `:p/review`, `:p/review/<id>` | `:p/reviews/code`, `:p/reviews/code/<id>` |
| `:p/branchscans`, `:p/branchscans/<id>` | `:p/reviews/branch-scans`, `:p/reviews/branch-scans/<id>` |
| `#/projects/<id>/tickets` | `:p/tickets` |

### Landing

The root address opens the last project's Overview. If there is no last project, or it was archived, or the person
was removed from it, it opens All projects. If the project list cannot be loaded, All projects shows the error.

## Ways it could go wrong

- The remembered project was archived, or the person was removed from it: opening the portal must land on All
  projects, not on an error.
- An old address with a query, for example `#/integrations?google=connected&msg=Hello`: the query survives and the
  message shows.
- Codex's `#/config/sign-ins?...` and Jira's `#/p/<id>/tickets?...` sign-in returns (also the older
  `#/projects/<id>/tickets?...`) keep their query.
- Back after a redirect returns to the page before it, not to the old address, and never loops.
- Ids with special characters stay encoded through a redirect.
- An unknown address still shows "There is no page at this address".
- Clicking a tab on the Setup or Workspaces screens, or between Decks and Video, changes the address to the new
  one directly, and a reload shows the same tab.
- A member (not admin) sees what they saw before on each screen; a redirect never shows them more.

## Menu and section bar

### Flow

1. A person signs in and looks at the left menu (on a phone: opens it from the top bar).
2. They pick a place, then a section from the bar above the page.
3. They collapse the menu, use it from the keyboard, switch project, and use the command palette (Ctrl or Cmd+K).

### Expected

- The menu has two groups, "Project" (Overview, Work, Quality, Readiness, Library, Project settings) and "Portal"
  (Dashboard, All projects, Inbox, My sign-ins, Account, Admin). Admins and members see the same twelve. There
  are no folding groups and no Simple/Advanced switch.
- A browser that had Simple saved (`portal-ui-level` = `simple` in local storage) sees everything, the same as
  any other browser.
- A place opens its first section. The open place and the open section are marked as the current page. Project
  settings' Permissions and an open repository keep their parent section marked.
- The bar is a navigation region named "<Place> sections". A place with one section (Overview, Readiness,
  Dashboard, All projects, Inbox) has no bar. The sections are the ones in the address table above, plus
  "Alerts" under Project settings.
- Under Admin a member gets Settings only, read-only as today (no bar, as there is one section). Opening
  `#/users` or `#/agentcore` directly gives a member exactly what it gave before: the refusal, no extra data and
  no button that only fails when pressed. Usage, API access and Feedback are under Account for everyone.
- With no project chosen, the six project places are disabled and say "Choose a project first"; pressing them
  does nothing.
- Overview shows the setup count while required steps are open ("Overview 4/7", named "Overview, 4 of 7 done");
  Inbox shows the unread count.
- The project picker: choosing a project opens its Overview; "Project settings" opens Repositories; "New
  project" opens All projects.
- Collapsed menu: all twelve places as icons with their names on hover, no scrolling at 1280x800. Phone: the
  drawer shows names even if the menu was collapsed; choosing a place closes it.
- Keyboard only: every place and section is reached with Tab and opened with Enter, with a visible focus mark.
  `g w` opens Repositories and `g u` opens Usage.
- The breadcrumb reads project, place, section (the section is left out when it has the place's name).
- The palette lists every section the person can open, by the section's name (project ones only inside a
  project).
- Tab rows the bar replaces are gone: Connect, the Tests home, Create (Decks and video keeps a "Decks / Video"
  pair), Knowledge's Learn tab, Agent setup's Sign-ins tab (and its row is hidden on Agent sign-ins), and Branch
  scans in Reviews (Code reviews keeps "Reviews" and "Dashboard"). Settings shows all its tabs. Blueprints show
  the engineers' detail and file references without a switch.
- No page scrolls sideways at 390 px; the section bar wraps.
- The Help page has a way to open every section, from one guide topic or another.

## Out of reach for E2E

Real Google, Gmail, Jira and Codex sign-ins need the outside services; drive their return addresses with made-up
query values instead.
