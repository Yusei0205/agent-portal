# Project settings: Repositories

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Project members (owner, editor, viewer) and portal admins, on `#/p/<project id>/settings/repositories`. The open
repository is in the address: `settings/repositories/<repo id>`. At 1280x800 and at 390 px, every template, light and dark.

## Flow

1. Open Project settings from the menu. Read the list of repositories; choose one.
2. In the details: Sync (on a failed one the button says Retry), Update docs & skills (opens a new session draft),
   Branches (show, make another one the default), code graph (build, choose another branch), remove.
3. Press "Add repositories": three tabs, "Browse connection" (tick several and add them at once), "Add by URL" and
   "Create repository" (GitHub connection only). The optional branch is under "More options: Default branch".
4. Filter the list with All, Ready, Failed, Working.
5. Below the repositories, "Named groups": create, edit and delete a group, with its session defaults.

## Expected

- Heading "Repositories", one line of help, one main button "Add repositories". Each row shows name, provider and
  default branch, and the clone state as text. The open row is marked current.
- Wide screens with no repository in the address show the first one's details; the address does not change. At
  900 px and below only the list shows until a row is chosen; then the details follow the list and have the focus.
- Choosing a row changes only the last part of the address, without reloading the list; Back returns to the previous
  choice; a reload keeps the choice.
- A clone in progress shows its progress bar in the details and ends as "ready" or "error" without a reload.
- A failed clone shows its error and Retry. An empty repository offers "Initialize repository".
- Remove asks for confirmation. After removing the open repository the address is `settings/repositories` again.
- Adding by URL or creating closes the dialog; adding several stays open with a summary of added, skipped and failed.
- A filter that matches nothing says so; All brings everything back. The open repository stays listed when its state
  changes under a filter.
- Named groups carries the line "A group is a set of repositories a session can open together."
- Old addresses (`:p/workspaces`, `:p/workspaces/repositories`, `:p/setup/repositories`) redirect here.
- No sideways scrolling at 390 px; everything works with the keyboard alone.

## Ways it could go wrong

- No repositories: "No repositories yet", and Named groups is still there.
- The address names a removed or unknown repository: the list, with "This repository is no longer in the project".
- The list cannot be loaded: the error and "Try again", no Add button, no groups. A 403 shows the refusal, no retry.
- A viewer sees the same buttons as before this page moved; an action the server refuses shows its message and
  changes nothing.
- No Git connection: the Browse tab and the Create tab link to My sign-ins, Git.
- A provider error while browsing shows in the dialog, not as "no repositories found".

## Out of reach for E2E

Browsing and creating on real GitHub, Bitbucket or CodeCommit, and code graph builds on the cloud runner. Local bare
git repositories can stand in for "Add by URL" and for a failing clone (a path that does not exist).

# Project settings: Team and permissions, AWS, Alerts, Pull requests

## Who and where

Project owner, editor, viewer and a portal admin who is not a member, on `#/p/<project id>/settings/team[/<user id>]`,
`settings/aws`, `settings/alerts` and `settings/pull-requests`. Each page has one level-1 heading, named "Team and
permissions", "AWS", "Alerts", "Pull requests". The sections are links above the page. A signed-in person who is neither
a member nor an admin sees "Project not found" on each.

## Flow

1. Team: choose a member from the list; change their role; remove them; "Add member" (user and role).
2. Below the members: "Rule group override" and "Project tool rules" (add: tool name, Allow/Ask/Block; remove).
3. AWS: add, edit, remove an account; choose the one agents use.
4. Alerts: deploy workflows, alert branches, Save settings; save a chat URL, "Send test message", "Remove URL".
5. Pull requests: the checkboxes, review engine and model, protected branches, "Add CI" (GitHub repositories).

## Expected rights (unchanged by the move)

| Page | Owner | Editor | Viewer | Admin, not a member |
|---|---|---|---|---|
| Team: list, Add member button | yes | yes, the server refuses the add | yes, refused | yes |
| Team: role select, Remove (never on yourself) | yes | no | no | yes |
| Permission rules: controls shown | yes | none | none | none |
| AWS: buttons shown | yes | yes | shown, changes refused | yes |
| Alerts: change settings, chat URL | yes | read only | read only | yes |
| Pull requests: change | yes | yes | disabled | yes |

The list of people in "Add member" comes from a portal-admin-only route, so it is empty for anyone else. The server
refuses an owner removing themselves when they are the only owner (the page offers no Remove on yourself); it does not
refuse demoting the last owner, or an admin removing them.

## Expected

- Choosing a member changes only the last part of the address, without reloading the list; Back and reload keep the
  choice. Wide screens with none chosen show the first; at 900 px and below only the list shows until one is chosen.
- After removing the open member the address is `settings/team` again. An unknown id says "This person is no longer in
  the project". `settings/team/permissions` redirects to `settings/team`, keeping its query.
- A saved chat URL shows only its host and last 4 characters, never in full, in the page or the address. A test message
  the channel does not accept says "The channel did not accept the test message" and the last failure is shown.
- The Pipelines page (`:p/pipelines`) keeps the runs, has no settings, and says where alerts go with a link
  "Alert settings". The setup step "Pipeline alerts" and the Readiness "Fix" for alerts open `settings/alerts`.
- `:p/readiness`, `:p/autofix` and `:p/pipelines` have the headings "Readiness", "Auto-fix" and "Pipelines", no tabs,
  and the same rights as before (Readiness: editors and owners change; Auto-fix and Pipelines: owners and admins).
- No sideways scrolling at 390 px; everything works with the keyboard alone.

## Ways it could go wrong

- The project cannot be loaded (Team, Alerts, Pull requests, Readiness, Auto-fix, Pipelines): the error and "Try again".
- Each panel's own load failing (AWS accounts, alert settings, pull request settings): its error, no controls that act
  on missing data.
- Permission rules: a non-owner reads "Only project owners can see and change permission rules." with no controls;
  any other failure shows "Could not load the permission rules" with Try again and no controls.

## Out of reach for E2E

Posting to a real Slack or Teams channel (the server only accepts https URLs of those hosts), opening a CI pull request.
