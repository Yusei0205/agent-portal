# Portal redesign: from new project to production

_Status: approved 2026-12-22. Sketch: https://claude.ai/artifact/1yoqasEe9EULSsrfRvVzKC (private to its owner)._

Marks: **[agreed]** the owner chose it; **[call]** the author's proposal, open to correction.

## 1. Intent

The portal has grown one service at a time, and setting it up now means hunting through about 20 menu entries. Projects often
hold several repositories, but setup looks at the project as a whole: the "Repository" step passes when any one repository is
ready, and the "Readiness checklist" step passes when a person has reviewed any one row. So a project can look finished
while a repository has no security review and no documents.

The redesign makes the project the centre, shows every repository's state in one table, and makes "ready for production"
mean that security and documents were really done.

## 2. Goals, non-goals, anti-goals

**Goals**
1. A short menu: six project places and six portal places, replacing the Simple/Advanced switch.
2. New project in three steps, adding all its repositories at once.
3. One table of repositories by area (Setup, Security, Documents, Deploy, Recovery) that says what is open.
4. A go-live block: a project cannot be marked ready while an item is open. **[agreed]**
5. Every module uses the same layout: list, details, short form. **[agreed]**
6. My usage shows what is left on the person's Claude, Codex and Kiro plans. **[agreed]**
7. A dashboard of what was delivered and what it used: tickets, pull requests, sessions, reviews, tokens. **[agreed]**
8. A plan of features with due dates, and a weekly update drafted from it for a person to approve. **[agreed]**

**Non-goals**
- Stopping a deploy made outside the portal. "Ready" is a record; a pipeline check can come later.
- A second person's sign-off. Admins only for now. **[agreed]**
- Redesigning the deep editors (coding editor, test steps, video scenes, mock rules, themes, code map graph). They move
  into the new layout as they are and are redesigned later, one at a time.
- Running the readiness scan in a cloud portal. Local portals come first. **[agreed]**
- Planning inside the portal. Dates are changed in Jira or the spreadsheet, and the portal never writes them back. **[call]**
- Environment switches, alert routing and self-healing from the 2026-12-21 portal revamp design. They keep their own plan.

**Anti-goals**
- Blocking daily work. Sessions, reviews and pull requests never wait for readiness.
- Losing a feature or an old link.
- Showing an item as done when it could not be checked.
- Asking a person for a hundred near-identical approvals.
- Sending a weekly update nobody has read.

## 3. Constraints

- React pages under `web/src`, existing theme tokens and all templates (not only Pixel), hash routes in `web/src/App.jsx`.
- Every new stored value works on SQLite and DynamoDB through the repository pattern (`docs/architecture.md`).
- Testing follows AGENTS.md: feature brief first, E2E specs by the separate tester. Tests are updated for new places, never loosened.
- Accessibility: status as text, not colour alone; real buttons and labels; works at phone width with the slide-out menu.

## 4. Approaches

| Approach | Trade-off | Pick |
|---|---|---|
| Regroup existing pages under a new menu | Lowest risk, but screens keep their different layouts | No |
| Guided wizard over today's menu | Quick, but the menu stays crowded and existing projects gain little | No |
| **Rebuild the screens** | Cleanest result; most work and retesting (about 53,000 lines of pages today) | **[agreed]** |

To contain the risk, the rebuild ships in stages (section 10), with each module switched over on its own. **[agreed]**

## 5. Menu and where everything goes

Project: **Overview, Work, Quality, Readiness, Library, Project settings**.
Portal: **Dashboard, All projects, Inbox, My sign-ins, Account, Admin** (Admin for portal admins only).

| Place | Sections |
|---|---|
| Dashboard | Section 9a, all projects or one; replaces today's Dashboard and Usage pages for members |
| Work | Sessions, Workflows (with Loop specs), Tickets, Plan, Weekly updates, Mail |
| Quality | Code reviews (with the review dashboard), Branch scans, Tests, API simulation, Pipelines, Auto-fix |
| Library | Knowledge, Learn, Documents, Diagrams, Decks and video, Blueprints, Cost review, Code map, Vault |
| Project settings | Repositories (with named groups, today's Workspaces), Team and permissions, AWS, Alerts, Pull requests |
| My sign-ins | Git, AI engines, Tools, Telegram, Agent files |
| Account | Profile, Appearance, My usage, My tokens, Help and feedback (with Onboarding and Architecture) |
| Admin | Settings, Users (with audit log and control plane), Usage, AgentCore, API access, Feedback |

- Every old address redirects to the new place and keeps its query. Today only some redirects in `App.jsx` keep it, and moved
  Learn and Simulation links show "Page not found"; both are fixed here. Sign-in callbacks (Codex, Jira) must keep working.
- Settings that members can read today (read-only) stay readable: members see Admin with only that section. **[call]**
- A person without a project lands on All projects; otherwise on the last project's Overview. **[call]**
- Top bar search ("Jump to"), the cat, light/dark and the inbox shortcut stay. **[call]**
- Who can see or change each thing stays as it is today; moving a page never widens access.

## 6. Shared module layout

1. Section buttons for the place, then the module's name, one line of help and one main button.
2. Status filters, with the module's existing search and filters.
3. A list on the left (title, one line, status) and details on the right with the actions. On a phone, details come under the list.
4. The main button opens a short form: only the needed fields, everything else under "More options" with its names visible.

Empty, loading, failed and no-access states belong to the shared layout, so each module does not invent its own.

**Sessions** have their own screen: the conversation first, with Changes, Files, Editor, Browser, Terminal, Activity and Settings
as panels beside it. Approvals show inside the conversation. The existing engine, live updates and keyboard shortcuts are unchanged.

## 7. New project

1. **Name it.** If the person has no Git connection, connect here.
2. **Choose repositories** from the Git connection, several at once; also add by address or create one.
3. **First scan.** Cloning and the readiness scan run in the background and the person can start working. A repository that
   fails shows its error and a retry; the others carry on.

Team, AWS and alerts are not asked here. They are readiness items.

## 8. Readiness and go-live

Builds on the existing checklist (`server/project-checklists.ts`, `project-checklist-analysis.ts`, `readiness-rules.ts`).

**Areas.** Setup: git access, repository ready, team, alerts. Security: `security`, `third_party`. Documents: new. Deploy: `build`,
`deployment`, `infra`, `golive`. Recovery: `recovery`. AWS stays optional and never blocks. Items that belong to no single
repository appear in a "Whole project" row. **[call]**

**When an item is closed.** It keeps the rules of the 2026-12-21 readiness page design: approved by a person, skipped, or found
by the automatic check and not overruled by a person. A check that failed or could not run counts as open.

**Large repositories [call].** Today one file over 128 KB marks the whole scan as cut short, even an image. The scan must ignore
files no rule reads. If a limit is still hit, a rule that found what it needs passes; one that did not says "not fully checked"
and a person can approve it.

**Documents, per repository [agreed].** Three are required: a README, an architecture note and a runbook (how to deploy and
recover). A README counts when the file exists. The other two count when an up-to-date generated document of that type covers the
repository, or the repository has a matching file. Nothing marks generated documents as out of date today, so this is new:
each document remembers the commit it was written from, and becomes out of date when the README, pipeline or infrastructure
files, or the folders it cites, have changed since. Other commits do not affect it.

**Grouping [call].** Provider rows for the same repository, provider and requirement are shown and reviewed as one item that lists
its resources. A new resource reopens the group.

**Skipping.** A skip needs a reason and records who and when. Only portal admins can skip a security item. **[agreed]** Editors
can skip other items. **[agreed]** Existing "not applicable" rows keep their state when they have a note; without one they
reopen and ask for a reason. **[call]**

**Marking ready.**
- Only portal admins (`is_admin`) can do it, and only with no open item in any repository. The server enforces both. **[agreed]**
- It records who, when, and which repositories and checklist revision it covered.
- A temporary failure (an alert that did not send, a provider that did not answer) shows a warning and does not end it; a removed
  alert channel does. Personal sign-ins never count: git access is judged by whether the repository can be reached. **[call]**
- A new open item, an added repository or a re-scan that finds a problem ends it: the project returns to "Not ready" and must be marked again.
  The history keeps every sign-off and why it ended. **[agreed]**
- Project owners who are not admins see the button disabled with the reason.

**Security decisions are admin only. [agreed]** Only portal admins can approve, skip, delete or re-type a security item (`security`,
`third_party`). Today any editor can, which would get round the admin-only skip.
- The server enforces it, including on bulk actions and on re-running the checklist, which must not drop or re-type such an item. **[call]**
- Editing a security item's text, or turning another item into a security item and back, follows the same rule. **[call]**
- Editors can still add a security item, attach evidence and start a fix. Items that pass the automatic check close by themselves. **[call]**
- Approvals editors gave before this change stay valid and keep their name and date. **[call]**

**Local first. [agreed]** The scan is built for local portals, which hold a copy of each repository. A cloud portal does not clone when a
repository is added, so there each source check says "Not checked here" and stays open until an admin approves it by hand. **[call]**

**Scanning.** The scan runs after a repository is added or synced and on demand. Each result shows when it was checked.

**Fixing.** Automatic items offer "Fix with an agent", which starts a session with the item as its goal, as today. The item closes
only when a later scan passes, not when the pull request opens.

## 9. My usage

- One row each for Claude, Codex, Kiro and Cursor, then "Used in the portal".
- Claude and Codex show the 5-hour and weekly limits with reset times; Kiro shows monthly credits. Cursor says there is no plan data.
- Reuses `server/engine-limits.ts`, which today answers per session; it needs a per-person entry point.
- A limit that cannot be read says so and never shows an old number as current. "Running low" starts at 80% used. **[call]**
- Private to the person: not in Admin › Usage, not readable by admins. **[call]**

## 9a. Dashboard

Filters: project and period. Four figures, each compared with the period before and charted per week when selected.

| Figure | Counts | Data today |
|---|---|---|
| Tickets closed | Jira tickets of the project moved to a done status; beside it, how many had an agent session | New: Jira is read live, so closing dates must be fetched and stored |
| Pull requests merged | All merges in the project's repositories; beside it, those opened by an agent | Partly: only merges made in the portal are recorded; the rest must be fetched from the Git host, because a webhook cannot reach a local portal |
| Sessions finished | Finished sessions, and those without an error | Yes |
| Reviews done | Finished reviews, and those that found something | Yes |

- AI usage: runs, tokens and cost per engine in its own unit, never added together (`server/usage.ts`).
- Breakdown by project for members of those projects. By person for portal admins only, as today, listed by name and not ranked. **[call]**
- A figure whose source is not connected says "Connect Jira", never 0. **[call]**
- Counting starts when it ships; Jira history can be filled in from Jira, older GitHub merges are not. **[call]**
- Today's live widgets (agent network, sessions closing soon) stay below the figures. **[call]**

## 9b. Plan and weekly update

**Plan** (Work › Plan) lists the project's features with due date, owner, progress and status.

- **Source: Jira first; a spreadsheet when the project has no Jira. [agreed]** One source per project.
- Jira: the person chooses epics (due date) or versions (release date). Progress is the feature's tickets in a done status out of all its
  tickets. The project's existing Jira connection is reused.
- Spreadsheet (.xlsx or .csv, imported by hand): one row per feature with name, due date, owner, tasks done and tasks in total. The person
  matches the columns once. Importing again updates features by name. Rows that cannot be read are listed, not dropped silently. **[call]**
- **Template to download and fill in. [agreed]** Offered beside the upload, as Excel or CSV, with the columns Feature, Due date, Owner, Tasks done
  and Tasks total. A file made from it needs no column matching. **[call]**
  - A new project's Excel file has the headings, date and number checks on the cells, and a second sheet with instructions and an
    example, so the example is never imported as a feature. The CSV has the headings only. **[call]**
  - When the project already has a plan, the download comes filled in with it, ready to update and upload again. **[call]**
  - The upload shows what will be added, changed or left out before it is saved. A feature missing from the file is kept until the
    person confirms removing it. Only Feature is required; a row without a due date shows as "No date". **[call]**
  - Values that start like a formula are written as plain text. Excel files reuse the installed `exceljs`.
  - With a spreadsheet, pace comes from the difference between uploads, so it must be uploaded each week. The weekly draft says how old
    the file is. **[call]**
- The portal stores a copy at each refresh, so it can say what closed this week and which dates moved. History starts when it ships.

**Status. [call]** Features are worked through in order of due date. Pace is the average number of planned tickets closed per week over the
last four weeks. Work left up to and including a feature, divided by pace, gives its expected finish.
- *On track*: expected on or before the due date. *Behind*: after it, with by how much. *Late*: the due date has passed. *Done*. *No date*.
- With less than two weeks of history, or nothing closed, it says "Not enough history" instead of guessing.
- The figures behind the status are always shown. It is a simple forecast that assumes one shared queue of work.
- The project is *Late* if any feature is late, *At risk* if any is behind, otherwise *On track*.

**Weekly update** (Work › Weekly updates) covers Monday to Sunday.
1. The portal drafts it on a set day and time (Monday 09:00 in the project's time zone by default) or on request. A local portal that was
   off at that time drafts it at the next start. **[call]**
2. The draft holds the overall status, the feature table, done this week, next week, dates changed and production readiness. These come from
   stored facts and fixed wording, not from an AI model, so every number can be traced. **[call]**
3. A person adds what is blocked or needed, and a note. Facts cannot be edited in the draft; they are corrected at the source.
4. A project owner or a portal admin approves and sends it. **[call]** The sent version is kept unchanged with who and when.

- Sending: a Slack or Teams channel chosen for updates, separate from deploy alerts (reuses the sender in `server/pipelines/chat.ts`).
  "Copy text" and "Make a deck" cover everyone else. Email comes later. **[call]**
- A failed send keeps the update approved but unsent, with the error and a retry. It is never sent twice by a double click.
- Left out, because the update may reach a client: costs, figures per person, and the content of security items (only the count of open
  items). **[call]**
- If Jira or the Git host cannot be read, the draft says which figures are missing or how old they are. It never shows 0 instead.
- A waiting draft appears in the Inbox of the people who can approve it. **[call]**

## 10. Delivery

| Stage | Ships |
|---|---|
| 1 | Menu, routes and redirects, shared layout, Overview, New project, Project settings. Other modules open inside the new menu with today's screens. |
| 2 | Readiness per repository, Documents area, grouping, skip reasons. |
| 3 | Marking ready, its history and the automatic return to "Not ready". |
| 4 | Dashboard, My sign-ins, Account with My usage, Admin, Inbox. |
| 5 | Plan and weekly update. Needs the Jira and Git history from stage 4. |
| 6 | Quality and Library modules in the shared layout, one module per change. |
| 7 | Work modules and the session screen. |

Each stage is usable on its own and passes the full QA before the next starts.

**Done means:** every page in section 5 is reachable; every old address lands in its new place; a three-repository project
cannot be marked ready until each repository's security and document items are closed; a new finding ends the ready state;
an editor cannot approve, skip, delete or re-type a security item; a weekly update reaches the channel only after approval, and once.

## 11. Left to the builder

- Component names, file layout, exact spacing and icons; the sketch shows structure, not final pixels.
- Table and key names for sign-offs and skip records.
- File names that count as an architecture note or runbook.
- Whether readiness for the menu count is computed by one server endpoint (preferred over today's seven requests).

## 12. Risks

- Size: many existing UI tests look for today's places. Each stage updates the ones it moves.
- Projects that look finished today will show open items. The Overview should say what changed the first time.
- Admins become the bottleneck for security items. Grouping and automatic checks keep the number small.
- The forecast is only as good as the tickets: features without tickets or dates cannot be judged.
- Plan limits come from provider calls that are not official, stable services and may stop working.
