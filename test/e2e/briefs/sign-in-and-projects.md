# Sign in and projects

## Who and where

A person signing in on the portal's login screen, then creating a project from Projects. API callers use the same session.

## Flow

1. Sign in with the admin's email and password.
2. Create a project with a name and description.
3. Open the project list and the project.
4. Sign out.

## Expected

- The new project is listed with its name and description, and opens.
- After signing out, the project list is refused.

## Ways it could go wrong

- A wrong password signs in, or the error does not say what to do.
- Someone not signed in can list or create projects.
- A project with an empty name is created.

## Out of reach for E2E

Single sign-on through an outside identity provider.
