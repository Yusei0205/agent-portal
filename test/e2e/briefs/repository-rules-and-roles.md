# Repository rules and project roles

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Part A: repository names and addresses

### Who and where

Anyone adding a repository: Project settings > Repositories > Add repositories (Browse connection, Add by URL, Create
repository), New project step 2, `POST /api/projects/:id/repos` and `/repos/bulk`.

### Expected

- A name of letters, numbers, dots, dashes and underscores (1 to 120) with an https, ssh or `git@host:owner/name`
  address is added.
- Other names (space, slash, `.`, `..`, `.git`, leading `-`) answer 400 and show exactly
  "Repository name can use only letters, numbers, dots, dashes and underscores."
- Other addresses (`http://`, `git://`, a folder, `file://`) answer 400 "Use an https or SSH address."
- A second repository with the same name, in any letter case: 409 "This project already has a repository with that name."
- Bulk add: each refused item is in `errors` with its message, the rest are added. The dialog says
  "N failed." followed by each address and its message. Without a name, the last part of the address is used.
- With `PORTAL_ALLOW_LOCAL_REPOS=1` (the e2e harness sets it) folders, `file://` and loopback `http://` also work.
  A portal started without it refuses them.
- Repositories already in a project keep syncing.

### Out of reach for E2E

A repository saved before this change with a name such as `../x`: Sync records "The repository name "../x" cannot be
used as a folder. Remove the repository and add it again with another name." on that repository.

## Part B: viewers read, editors and owners change

People: a viewer, an editor, an owner (members of one project), a portal admin, and API tokens of the viewer and the editor (all scopes).

A viewer can:
- open every page of the project and read sessions, repositories, groups, integrations, knowledge, Vault, scans and API simulations (GET answers 200);
- try a simulated API, call it with a token, and use `/api/sim-mcp/:projectId`;
- mark a learning page read and answer a quiz.

A viewer must be refused with 403 `Editor access required`, in the browser and with a token, for: adding, removing, syncing a repository and setting its default branch; creating, starting, messaging, stopping, renaming, duplicating and deleting a session; answering an Inbox item (an approval or a pull request question); groups; integrations; knowledge upload, delete, ask and decisions; Vault upload, move and delete (after the password confirmation where it asks for one); copying a session output to the Vault; scans; API simulation changes; posting a session result to Jira. Over MCP (`/api/mcp`): start_session, prompt_session, stop_session, delegate_session, start_review, post_review_comments, start_scan, confirm_scan, resume_scan, merge_pull_request, start_test_run, cancel_test_run, generate_test_script answer `Editor access required`; list_sessions still works.

Editors, owners and admins are not refused for any of these.

On screen for a viewer:
- Sessions: no **New session** button, Alt+N opens nothing; an open session shows **You can read this session. Editors and owners can send messages.** instead of the message box.
- Project settings, Repositories: no **Add repositories**, **Sync**, **Update docs & skills**, **Make default**, remove button or **New group**, and no edit or delete on a group. **Branches** still opens. With no repositories: **Editors and owners can add them.**
- New project, step 2 (by address): no form to add repositories; **Editors and owners can add repositories.**
- Integrations: no **New MCP server**, and no Test, Edit, On/Off or delete on a card. With none: **No MCP servers yet. Editors and owners can add them.**

`GET /api/projects/:id` answers `can_edit: false` for a viewer and `true` for the others.

