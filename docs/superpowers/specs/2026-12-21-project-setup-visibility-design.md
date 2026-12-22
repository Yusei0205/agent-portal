# Project setup that people do not miss

Short design.

## Intent

Today people skip project setup because nothing on the screens they use points to it.

- The only direct entry is a small "Project setup" button at the top right of the Workspaces page (`web/src/pages/Workspaces.jsx`).
- Workspaces itself appears in the left menu only when advanced items are shown (`web/src/components/Rail.jsx`).
- There is also "Project settings" at the bottom of the project switcher.
- The dashboard's "Project readiness" box (`web/src/components/ProjectJourney.jsx`) covers only GitHub, repository and branch, first PR review, and AWS.

The goal is that new and existing projects get fully set up without anyone hunting for a button.

## Goals

- Unfinished setup is visible wherever people work, with one click to the next step.
- One list of setup steps, with done or not done for each, shared by every place that shows it.
- Setup gets out of the way once it is done.

## Non-goals

- No server, storage or API change. Every step's status comes from endpoints that already exist.
- No change to the setup pages themselves (Team, Permissions, Pipelines, Checklists, Workspaces).

## Anti-goals

- Blocking work. Setup reminds; it never stops anyone from starting a session.
- Nagging about optional steps, or nagging after setup is complete.

## Setup steps

AWS is optional; every other step is required. That split is my call: AWS is optional because some projects have their AWS run by another vendor.

| # | Step | Done when | "Do it" goes to | Data |
|---|---|---|---|---|
| 1 | Git access | the caller has a `github` git connection, or the project has a ready repository whose provider is not `github` or that has a `connection_id` (git connections are per user, so another member's connection counts through the repository) | `#/connect/git` | `GET /api/git-connections`, `GET /api/projects/:id/repos` |
| 2 | Repository | at least one repository is `ready` | Workspaces → Repositories | `GET /api/projects/:id/repos` |
| 3 | Team members | the project has more than one member | Setup → Team & members | `GET /api/projects/:id/members` (as ProjectHub loads it) |
| 4 | AWS (optional) | at least one AWS account is linked | Workspaces → AWS | `GET /api/projects/:id/aws-accounts` |
| 5 | Pipeline alerts | at least one deploy workflow is selected, a chat webhook is set, and the last alert did not fail (same rule as the checklist's "Pipeline alerts" row) | Setup → Pipelines | `GET /api/projects/:id/pipelines/settings` |
| 6 | Readiness checklist | at least one checklist row has been reviewed by a person (`reviewedAt` set on a row in `items`; automatic generation does not count) | Setup → Checklists | `GET /api/projects/:id/checklists` |
| 7 | First PR review | a review with status `done` exists | Reviews → Code | `GET /api/projects/:id/reviews?type=pr…` |

If a step's data fails to load, it shows "Check" and counts as not done. The page never shows a step as done when it could not check it.

## What people see

1. **Left menu:** a **Setup** entry with a count (for example "Setup 4/7"). It is visible in simple mode too, under the project's Work items, while any required step is open. Once every required step is done it shows as a plain "Setup" entry without the count, in the normal menu. It links to the project's Setup page (`/p/:id/setup`).
2. **Dashboard:** the "Project readiness" box becomes **Project setup**, the seven steps above, each showing done or not done and a "Do it" link for the open ones.
   - While required steps are open, the box is placed first and stays at the top (the existing `db-journey-priority` treatment).
   - When every required step is done, the box shrinks to one line: "Setup complete" plus a "Review setup" link.
3. **Banner** on the Sessions and Workspaces pages, shown while required steps are open:
   - It reads "Project setup: 4 of 7 done. Next: add pipeline alerts.", with a link to that step and a dismiss button.
   - Dismissing hides it for the rest of the browser session (`sessionStorage`, per project).
   - Optional steps never trigger it.
4. **Workspaces:** the small "Project setup" header button is removed. The menu entry and the banner replace it.

The count "4/7" includes the optional step when it is done. "Next" is the first open required step, in the table's order.

## Approaches considered

| Approach | Trade-off | Pick |
|---|---|---|
| Shared setup-status hook, plus menu entry, dashboard box and banner (above) | Page code only; one source of truth, so the three places never disagree | **Chosen** |
| A first-run wizard on project creation | Helps new projects only; existing projects stay unset, and people close wizards | No |
| A server endpoint that computes setup status | One request instead of seven, but it adds an API for data the pages can already read | No, not now |

## Constraints

- Viewers see the steps and their status, but "Do it" links to pages they can only view. That is the same as today, and no hiding is needed.
- Accessibility: the count and each step's state are text, and the banner is a `region` with a name.
- The existing dashboard and smoke tests keep passing. Any that looked for "Project readiness" or the Workspaces "Project setup" button are updated, not weakened.

## Left to the builder

- Where the shared hook lives (for example `web/src/lib/useProjectSetup.js`), and whether the menu reuses the dashboard's requests or makes its own light ones.
- Exact styling, using existing panel and badge classes.
