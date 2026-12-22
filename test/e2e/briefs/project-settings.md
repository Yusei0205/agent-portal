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
