# New project in three steps

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Anyone signed in, creating a project. At 1280x800 and at 390 px, every template, light and dark, mouse and keyboard only.
Addresses: `#/projects/new` (name), `#/projects/new/<project id>/repositories`, `#/projects/new/<project id>/scan`.

## Flow

1. "New project" on All projects (header, or the empty state), "New project" in the "Get started" card, and "New project"
   in the project picker of the menu all open `#/projects/new`.
2. Step 1, "New project": type a Name; "More options: Description". Without a Git connection the connections list is
   below, optional, with "You can also do this later". Press "Create project".
3. Step 2, "Choose repositories": browse a connection and add several at once, add by URL, or create one. The project's
   repositories are named below. Press "Continue", or "Skip for now" (goes to the Overview).
4. Step 3, "First scan": one row per repository. "Open project" is there from the start, with "This carries on in the
   background."
5. On All projects, a project card opens that project's Overview (click or Enter).

## Expected

- Each step has one level-1 heading, "Step N of 3", and a step indicator. Focus is on the name field on step 1 and moves to
  the heading on steps 2 and 3.
- The new project is listed (menu picker and All projects) without a reload.
- After creating, Back does not return to the filled form; reloading or going Back/Forward on step 2 or 3 stays with the
  same project. There is never a second project unless the person creates one.
- Step 3 rows: "Cloning" (or "Syncing") with progress; "Failed" with the error and "Retry"; "Ready" with "Checks: ..."
  using the same words as the Overview (a link to Readiness). "Checking…" may show while the scan is not in yet; it ends
  with the scan's words.
- Leaving step 3 (Open project, menu, Back) does not stop the cloning; the Overview shows it going on and finishing.
- The name typed in step 1 is still there after going elsewhere (for example to add a Git connection in My sign-ins) and
  coming back, in the same browser tab; it is gone once the project is created.
- While repositories are being added or created, "Continue" and "Skip for now" wait.

## Ways it could go wrong

- Empty or blank name: "Name is required", nothing created.
- Double click on "Create project", or Enter twice: one project.
- A slow create, and the person leaves the page: they are not pulled back; one project. Returning while it is still
  running shows "Creating…" and moves on to step 2 when it answers.
- A failed create says why and keeps the name and description.
- No Git connection: step 1 offers it; step 2 says to add one and still allows adding by URL.
- A repository already added, or added twice (browse or by URL), is reported as skipped and not added again.
- One of three repositories fails to clone: the other two finish, the failed one shows its error and "Retry", and
  "Open project" still works.
- A viewer of the project: step 2 lets them add repositories, as Project settings does; step 3 has no "Retry" and starts no
  scan.
- A person without access to the project in the address sees "Project not found" and nothing about it.
- At 390 px nothing scrolls sideways.

## Out of reach for E2E

Cloning from real hosts and device sign-in to them. A local bare repository and a path that does not exist stand in.
