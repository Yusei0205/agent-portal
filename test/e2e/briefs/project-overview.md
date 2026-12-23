# Project Overview

Written by the builder for the tester. Describe behaviour, not code. No tests here.

## Who and where

Project owner, editor, viewer and a portal admin, on `#/p/<project id>/overview` (also `#/p/<project id>`). At 1280x800
and at 390 px, every template, light and dark.

## Flow

1. Open a project from the menu. Read the project's name (the page heading) and description.
2. Read "Next: <step>" and press its one button, or read "Setup is complete" (AWS is optional and never holds it back).
3. Read the repository table: Repository, State, Branch, Last synced, Checks.
4. Press a repository to open it in Project settings; press its Checks text to open Readiness.
5. Press "Retry" on a failed repository; press "Scan now".
6. Below: "Project setup" (seven steps, "Do it" on open ones), then "Before agents can run".

## Expected

- State is words: Ready, Cloning, Syncing, Failed (with the error), Not cloned. Never colour alone.
- A clone that finishes while the page is open changes State, Branch and Last synced without a reload.
- Checks, per repository, from the last scan only:
  - "N missing": the scan found N things missing.
  - "Nothing missing": it has findings, none missing, no warnings.
  - "Not fully checked": the scan warned about something (or reported nothing at all).
  - "Not checked here": the repository was not ready when scanned.
  - "Not scanned yet": no scan covers this repository.
- "Scan now" (editors, owners, admins) updates Checks. If the checklist changed meanwhile it says "The checklist
  changed. Try again." and shows the newer results.
- A viewer sees the table and no "Retry" or "Scan now".
- Opening the Overview again shows the current repositories and checks, not what was there before.
- The "Project setup: N of 7 done" banner is not on the Overview; it stays on Sessions and Repositories.
- At 390 px each repository is a block of labelled lines; nothing scrolls sideways.

## Ways it could go wrong

- No repositories: "No repositories yet" with "Add one"; no "Scan now".
- One failing among three: the other two read Ready.
- A request that fails says "Could not load" for its part only: the repository list (with "Try again"), the Checks
  column, or a line of "Before agents can run". A setup step that could not be read says "Check setup", and if it is the
  next one the top line says "Could not check: <step>".
- Switching projects while a request is slow never shows the previous project's rows.
- Without a Git connection of their own, "Git access" reads "Loading…" until the repositories answer and "Check setup"
  if they cannot be read; it never asks to connect a host before knowing.
- Scan now and Retry stay busy until the reloaded answer is in.
- A late answer, or a scan that returns after switching projects, changes nothing on the new project.
- A person who is not a member sees "Project not found" and no table.

## Out of reach for E2E

Cloning from real hosts. A local bare repository and a path that does not exist stand in.
