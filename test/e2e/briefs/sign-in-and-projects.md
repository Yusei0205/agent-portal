# Sign in and projects

## Who and where

A person signing in on the portal's login screen, then creating a project from Projects. API callers use the same session.

## Flow

1. Sign in with the admin's email and password.
2. "New project" opens `#/projects/new` (a page, not a dialog). Type a name, add a description under "More options",
   press "Create project". The repositories step follows; "Skip for now" opens the project's Overview.
   The whole three-step flow is in `new-project.md`.
3. Open the project list and the project: its card opens the Overview.
4. Sign out.

## Expected

- The new project is listed with its name and description, and opens.
- After signing out, the project list is refused.

## Ways it could go wrong

- A wrong password signs in, or the error does not say what to do.
- Someone not signed in can list or create projects.
- A project with an empty or blank name is created (the page says "Name is required").

## Out of reach for E2E

Single sign-on through an outside identity provider.
