# Portal places: addresses, redirects and landing

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Every signed-in person (admin or member), in the browser, on hash addresses. `:p` below is `#/p/<project id>`.
The menu itself is not part of this change: it still shows the old entries, and their addresses now redirect.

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
Workspaces screens on the matching tab. Two tabs have a deeper address for now: Permissions is
`settings/team/permissions`, and the named workspaces list is `settings/repositories/groups`.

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
- Clicking a tab on the Setup, Workspaces or Create screens changes the address to the new one directly, and a
  reload shows the same tab.
- A member (not admin) sees what they saw before on each screen; a redirect never shows them more.

## Out of reach for E2E

Real Google, Gmail, Jira and Codex sign-ins need the outside services; drive their return addresses with made-up
query values instead.
