# Checklist review

## Who and where

A project admin, on the project's Setup → Checklists page (`/#/p/<projectId>/setup/checklists`).

## Flow

1. Open the project's checklists.
2. Add a requirement named "Release verification".
3. Set its review status to approved, write review notes, and sign it off with a statement (approval needs supported evidence or a sign-off).
4. Save, then reload the page.

## Expected

- After the reload the row still shows approved, the same notes, and who reviewed it (the admin's name).
- The checklist read back over the API has the same status, notes and reviewer.

## Ways it could go wrong

- The approval or notes are lost on reload.
- The reviewer is missing or is someone else.
- Someone who is not signed in can read or change the checklist.
- Two saves from stale copies silently overwrite each other (the portal answers a conflict instead).

## Out of reach for E2E

Automatic checklist generation needs a real AI provider.
