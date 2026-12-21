# Readiness page revamp: see what is left at a glance

Short design. It builds on the readiness merge (branch `feat/readiness-merge`).

## Intent
The checklist page (`web/src/pages/hub/ProjectChecklists.jsx`) shows every row as a full edit form of about 15 fields, all open at once. A 30-row checklist is about 15,000 px of text boxes, and a row's status is a dropdown in the middle of its form. People cannot see which items are not done. The goal: open the page and see right away what is still open and who owes it. Edit a row only while working on it.

## Goals
- A count at the top of what is done, blocked and waiting, plus an open count per group.
- The page starts on **Open** items only, one line per row, grouped by kind.
- Clicking a row expands it to today's full form. Nothing that can be edited today is lost.
- Less work for the user: rows that an automatic check finds are done without a click.

## Non-goals
- No server, storage or API change. "Done" is computed on the page.
- No change to how approval works (evidence or sign-off), to Verify, or to regeneration.
- No change to the export format.

## Anti-goals
- Hiding an item that is still open.
- A person's explicit status being overruled by the automatic check.

## When a row counts as done (the user picked option b)
Each row falls into exactly one state, checked in this order:
1. Status `approved` or `not_applicable`: **done**.
2. Status `blocked`: **blocked**.
3. Status `in_progress`: **open**. A person setting this overrides a Found check ("Found but not really").
4. Status `pending` with an automatic finding of `found` or `not_applicable`: **done (auto)**, shown with an "auto" tag.
5. Otherwise: **open**.

**Waiting** = an open or blocked row with an owner of `client` or `vendor`, or a non-empty "Waiting for".

Rows with no automatic check (Setup, Security, Third party, Go-live, AI-generated rows) are done only by a person's approval or not-applicable. Go-live gets no special rule; that is my call, matching "least burden".

## The page
```
Readiness   18 of 34 done · 3 blocked · 4 waiting            [Save] Regenerate · Export
[Open 13] [Blocked 3] [Waiting 4] [Done 18] [All 34]          [Group ▾] [Provider ▾]

▾ Build                       2 open
   ☐ ○ Tests run before the deploy step        service   team   Missing  [Fix] ▸
   ☐ ○ Docker image is scanned                 service   —      —             ▸
▸ Infra                       1 open
▸ Recovery                    done
```
- Summary line and filter chips with counts. **Open** is the default. The existing kind and provider filters stay as dropdowns.
- Groups follow the `KINDS` order. Each heading shows its open count, and a group with nothing open is collapsed and says "done".
- One-line row: a checkbox (for bulk actions), a state icon with a text label for screen readers, the requirement (cut to one line, full text on hover), the resource, the owner, the automatic-check badge (from the readiness merge), Fix when there is a fix, and an expand control.
- An expanded row shows today's form unchanged. The citation help text becomes a collapsed "How to cite" inside it.
- The provider settings and "Repository analysis" move into one collapsed **Settings** section above the list.
- **Bulk actions** on selected rows: set owner, and mark not applicable. They go through the same unsaved-changes model and Save button as today.
- The explanatory paragraph shrinks to one line, with the rest under the Settings section.

## Approaches considered
| Approach | Trade-off | Pick |
|---|---|---|
| Compact list with expand-in-place (above) | Smallest change; keeps today's form and save model; one file plus CSS | **Chosen** |
| List with a side drawer for editing | Cleaner list, but adds a new drawer component and focus handling | No |
| Table/grid with inline cells | Dense, but 15 fields do not fit cells; poor on narrow screens | No |

## Constraints
- Same file and module (`project-checklists` in `test/test-map.json`). Existing web and smoke tests keep passing. A test that looked for a field that is now inside a collapsed row is updated to expand the row first, never weakened.
- Accessibility: chips and expand controls are buttons with names; state is shown as text, not colour only.
- Viewers see the same list without checkboxes, bulk actions or Fix.

## Left to the builder
- Icons and exact CSS, using existing classes and badges.
- Whether the done-rule lives in a small helper in the same file or in a sibling module, as long as it is unit-tested.
