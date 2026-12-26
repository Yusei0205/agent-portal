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
- Repositories already in a project keep syncing, also ones named `owner/repo`.
- `codecommit::<region>://<repo>` and `codecommit::<region>://<profile>@<repo>` are accepted.
- A repository removed and added again with the same name and another address shows the new address's files after sync.

## Connections and their host

- **My sign-ins > Git**, New connection, Other Git: a **Host** field, required. Saving without it (create or edit, page or
  API) shows "Add the host this connection is for" (API: 400, "... for example git.example.com or git.example.com:8443.").
- Test, Add by URL with a connection, and bulk add work for an address on that host (port included). For another host they
  answer "This connection is for <host>. Choose a repository on that host, or another connection." and that host receives no sign-in.
- An older connection without a Host: its repositories keep syncing; testing it or adding a repository with it shows
  "Add the host this connection is for. Its owner does that under My sign-ins > Git > Edit."
- Adding a repository with someone else's personal connection: 403 "You do not have access to this connection"; unknown id: 404.
- A host that redirects does not receive the sign-in at the new address; the sync error ends "The address redirects: use
  the address it redirects to (often the one ending in .git)."
- Exception: an address without `.git` that its own host redirects to the `.git` form syncs (and tests) fine, and the
  repository then shows the address ending in `.git`.
- Only an admin can make a connection shared (create or edit, API too): others get 403 "Only admins can create shared connections".

### Out of reach for E2E

A repository saved before this change with a name such as `../x`: Sync records "The repository name "../x" cannot be
used as a folder. Remove the repository and add it again with another name." on that repository.

## Part B: viewers read, editors and owners change

People: a viewer, an editor, an owner (members of one project), a portal admin, and API tokens of the viewer and the editor (all scopes).

A viewer can:
- open every page of the project and read sessions, repositories, groups, integrations, knowledge, Vault, scans and API simulations (GET answers 200);
- try a simulated API, call it with a token, and use `/api/sim-mcp/:projectId`;
- mark a learning page read and answer a quiz.

A viewer must be refused with 403 `Editor access required`, in the browser and with a token, for: adding, removing, syncing a repository and setting its default branch; creating, starting, messaging, stopping, renaming, duplicating and deleting a session; answering an Inbox item (an approval or a pull request question); groups; integrations; knowledge upload, delete, ask and decisions; Vault upload, move and delete of project files (after the password confirmation where it asks for one); copying a session output to the Vault; scans; API simulation changes; posting a session result to Jira. Over MCP (`/api/mcp`): start_session, prompt_session, stop_session, delegate_session, start_review, post_review_comments, start_scan, confirm_scan, resume_scan, merge_pull_request, start_test_run, cancel_test_run, generate_test_script answer `Editor access required`; list_sessions still works.

Editors, owners and admins are not refused for any of these.

A viewer can upload a personal Vault file (`scope=personal`) and delete their own. Only an admin can upload with
`scope=portal`; others get 403 "Only administrators can add files to the portal Vault."

A session started with another person's sign-in id answers 400 "Sign-in not found". A loop trigger that names one starts
with the starter's default sign-in instead.

On screen for a viewer:
- Sessions: no **New session** button, Alt+N opens nothing; an open session shows **You can read this session. Editors and owners can send messages.** instead of the message box.
- Project settings, Repositories: no **Add repositories**, **Sync**, **Update docs & skills**, **Make default**, remove button or **New group**, and no edit or delete on a group. **Branches** still opens. With no repositories: **Editors and owners can add them.**
- New project, step 2 (by address): no form to add repositories; **Editors and owners can add repositories.**
- Integrations: no **New MCP server**, and no Test, Edit, On/Off or delete on a card. With none: **No MCP servers yet. Editors and owners can add them.**
- Every project page except Overview, Sessions, Repositories and Pull requests (those keep their own wording) shows one line: **You can read this project. Editors and owners can make changes.** An editor and an owner never see it. Vault shows it on the Project and Portal-wide tabs, not on Personal.
- An empty page shows a viewer no sentence that asks them to press a hidden button (reviews, branch scans, tests, loop specs, diagrams, documents, decks, knowledge, blueprints, cost reviews); an editor and an owner still read it.
- A viewer who types in an open workflow sees no **Unsaved changes** and is not asked about them when leaving.
- An editor can add a step of each kind (Start, Agent task, Condition, Human approval, End) to a workflow with **+ …** and **Save draft**; the steps are there after a reload.
- At 390 wide Code reviews does not scroll sideways, also with long branch names.
- A viewer gets no button for these (editors and owners see them as before), also on detail pages opened by address:
  - Workflows: New workflow, Create your first workflow, Delete; in a workflow: Save draft, Publish version, Save as template, the step palette, the whole Run form.
  - Loop specs: Add spec, Run now, Delete. Tickets: Start session with this ticket. Mail: Summarise mail.
  - Code reviews: + New review, delete, Re-run, Post to PR, Merge pull request, Accept, Dismiss. Branch scans: New scan, budget confirmation, Resume scan, Accept, Dismiss.
  - Tests: New test project, groups, scripts, Run, AI generate and refine, import, case sets and cases, credentials, Save settings.
  - API simulation: Import specification, Rename, delete, save path, approve, rules, records, Clear log, settings, environments. Try it, Send stays.
  - Knowledge: Search setup, Upload document, Build from repositories, Refresh, delete, the Ask form, Send to team questions. Learn: New document, Publish.
  - Vault, Project tab: Upload file, Import folder, New folder, delete, move. Portal-wide tab: Upload file. Personal tab keeps upload and delete.
  - Documents, Diagrams, Decks and video, Blueprints, Cost review: new, import, refresh, retry, delete, add to Knowledge, generate, render.
  - Auto-fix: Add (kind, protected path). Team: Add member. AWS: Add AWS account, Use for agents, Edit, Remove. Repositories and Code map: Build graph, Save, Save and rebuild.
- Download, open, view, copy, search and reports stay for a viewer.

`GET /api/projects/:id` answers `can_edit: false` for a viewer and `true` for the others.


A session whose repository copy was made before `.git` was added to the address still opens a pull request and takes updates (the host redirects the old address).
