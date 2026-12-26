# Readiness Page Revamp Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make the project checklist page show at a glance what is still open, with one line per row, and expand a row only to edit it.

**Architecture:** A small pure module decides each row's state (done, auto, blocked, open) and the counts. The page component uses it to render a summary, filter chips, groups per kind and compact rows that expand into today's unchanged edit form. There are no server, storage or API changes.

**Tech Stack:** React (JSX, no TypeScript) in `web/src`, plain CSS, `node:test` with tsx, Playwright for the web tests.

**Spec:** `docs/superpowers/specs/2026-12-21-readiness-page-revamp-design.md`

## Global Constraints

- No server, storage or API change. "Done" is computed on the page.
- Row state order (spec, verbatim): 1. status `approved` or `not_applicable` → done; 2. `blocked` → blocked; 3. `in_progress` → open; 4. `pending` with finding `found` or `not_applicable` → done (auto); 5. otherwise → open.
- Waiting = an open or blocked row whose owner is `client` or `vendor`, or whose "Waiting for" is not empty.
- Groups follow the `KINDS` order: Setup, Build, Deployment, Security, Third party, Go-live, Infra, Recovery.
- An expanded row shows today's form unchanged. The citation help becomes a collapsed "How to cite".
- Viewers see the same list without checkboxes, bulk actions or Fix.
- State is shown as text, not colour only. Chips and expand controls are buttons with names.
- Never weaken a test. A test that used a field now inside a collapsed row or the Settings section is updated to open it first.
- Each commit: `npm run qa` passes. Commits end with `Co-Authored-By: Claude Opus 5.5 <noreply@anthropic.com>`.

**Plan decisions (not in the spec):**
- An expanded row stays listed whatever the filter, until it is collapsed. Approving a row while editing it must not make it vanish. A new requirement starts expanded.
- The summary line counts the whole checklist. Chip counts follow the Checklist (kind) and Provider dropdowns.
- No "select all": rows are selected one by one.

## Review Focus

1. A row approved while it is open under the **Open** filter stays on screen until collapsed (Task 2 test).
2. Viewer mode: rows still expand for reading, but no checkbox, bulk bar or Fix (Task 2 and Task 3 tests).
3. Everything done under **Open**: the page says "Nothing open." instead of an empty list (Task 2 test).
4. A row with an unknown status, or no finding, counts as open, never done (Task 1 test).
5. A 390 px wide screen with long resource names does not overflow (the existing mobile assertion, kept in Task 2).

---

### Task 1: Row state module

**Files:**
- Create: `web/src/pages/hub/checklist-state.js`
- Test: `test/checklist-state.test.ts`
- Modify: `test/test-map.json` (add the source to `project-checklists.sources`, the test to `.tests`)

**Interfaces:**
- Produces:
  - `rowState(item) -> 'done' | 'auto' | 'blocked' | 'open'`
  - `isWaiting(item) -> boolean`
  - `matchesFilter(item, filter) -> boolean`, where filter is one of `'open' | 'blocked' | 'waiting' | 'done' | 'all'`. `open` matches states `open` and `blocked` (a blocked row is not done), and `done` matches both `done` and `auto`.
  - `summarize(items) -> { total, done, blocked, waiting, open }`, where `done` counts `done` and `auto`.

- [ ] **Step 1: Write the failing tests** in `test/checklist-state.test.ts` (import as `test/approval-state.test.ts` does, with `// @ts-expect-error`):
  - `rowState`:
    - `{status:'approved'}` → `'done'`; `{status:'not_applicable', finding:{state:'missing'}}` → `'done'`.
    - `{status:'blocked', finding:{state:'found'}}` → `'blocked'`.
    - `{status:'in_progress', finding:{state:'found'}}` → `'open'`.
    - `{status:'pending', finding:{state:'found'}}` → `'auto'`; `{status:'pending', finding:{state:'not_applicable'}}` → `'auto'`.
    - `{status:'pending', finding:{state:'missing'}}` → `'open'`; `{status:'pending'}` → `'open'`; `{status:'weird'}` → `'open'`.
  - `isWaiting`:
    - `{status:'pending', owner:'client'}` → true; `{status:'blocked', owner:'vendor'}` → true.
    - `{status:'pending', waitingFor:'DNS'}` → true; `{status:'pending', waitingFor:'  '}` → false.
    - `{status:'approved', owner:'client'}` → false; `{status:'pending', owner:'team'}` → false.
  - `matchesFilter`: an `auto` row matches `'done'` and `'all'`, not `'open'`; a waiting blocked row matches `'open'`, `'blocked'` and `'waiting'`, not `'done'`.
  - `summarize` on the eight rows above gives exact counts (write the expected object out).
- [ ] **Step 2:** Run `npm run test:file -- test/checklist-state.test.ts`. Expected: FAIL (module not found).
- [ ] **Step 3:** Implement the four functions in `web/src/pages/hub/checklist-state.js`. Plain JS ESM, no dependencies.
- [ ] **Step 4:** Run the same command. Expected: PASS.
- [ ] **Step 5:** Add both files to the `project-checklists` module in `test/test-map.json`, run `npm run qa` (PASS), and commit the three files by path: "Add checklist row state: done, auto, blocked, open".

---

### Task 2: Compact list with summary, filters, groups and expand

**Files:**
- Modify: `web/src/pages/hub/ProjectChecklists.jsx`, `web/src/pages/hub/project-checklists.css`
- Test: `test/web-project-checklists.test.ts`, `test/ui/smoke.ts` (the `checklist-persistence` section)

**Interfaces:**
- Consumes: `rowState`, `isWaiting`, `matchesFilter`, `summarize` from Task 1.
- Produces (Task 3 and the tests rely on these):
  - Each row is `<div role="group" aria-label="<Kind> · <category> · <resource>">`, the same name as today's legend.
  - The expand control is a button named `Details` with `aria-expanded`.
  - The expanded form is a `<fieldset>` with no legend (so it adds no second named group), `disabled={!canEdit || busy}`.
  - Component state `expanded: Set<id>`, `filter` (default `'open'`).

- [ ] **Step 1: Write the failing web tests** in `test/web-project-checklists.test.ts` as a new `test('checklist page shows what is open at a glance', …)` using the fixture route pattern of the findings test. Fixture items:
  - A: pending, finding missing, kind `build`.
  - B: pending, finding found, kind `build`.
  - C: approved, kind `build`.
  - D: blocked, owner client, kind `deployment`.
  - E: in_progress, kind `golive`.
  - F: approved, kind `recovery`.

  Assertions:
  - The summary text `3 of 6 done · 1 blocked · 1 waiting` is visible.
  - Chip buttons `Open 3`, `Blocked 1`, `Waiting 1`, `Done 3`, `All 6`, with `Open 3` pressed (`aria-pressed="true"`).
  - Under Open: rows A, D and E are listed; B, C and F are not; the Recovery group heading reads `Recovery · done`.
  - Clicking `Done 3` lists B (showing the text `Done (auto)`) and C (showing `Done`).
  - Back on `Open 3`, the `Details` button on A shows the `Review status` select inside A's group. Setting it to `approved` keeps A listed (pinned); clicking `Details` again collapses it, and A leaves the Open list.
  - A second fixture load with every row approved shows `Nothing open.`.
  - Viewer (`?viewer`): `Details` on A expands, and its `Review status` is disabled.
- [ ] **Step 2:** Run `npm run test:file -- test/web-project-checklists.test.ts`. Expected: the new test FAILS. The old tests may fail too; that is the point of Step 5.
- [ ] **Step 3:** Rework the render in `ProjectChecklists.jsx`.

  **Toolbar and summary:**
  - The existing toolbar stays. The `N of M approved` line becomes `summarize`'s `X of N done · B blocked · W waiting`, followed by the existing Revision, Unsaved and Generated parts.
  - The **Open** chip and its count use `matchesFilter(item, 'open')`: open or blocked.
  - Chips are buttons with `aria-pressed`, labelled `Open n`, `Blocked n`, `Waiting n`, `Done n`, `All n`. The counts follow the Checklist (kind) and Provider dropdowns, which stay.

  **Settings section:** one collapsed `<details className="checklist-settings"><summary>Settings</summary>` holds:
  - the explanatory paragraph (the visible text shrinks to one line: "Review each requirement; expand a row to edit it."),
  - the providers fieldset,
  - Repository analysis,
  - `EvidenceUsage`.

  **Groups:** one per kind in `kinds` order, rendered only when the kind/provider filters leave it at least one row. Use a `<details>` whose summary is `<Label> · n open`, or `<Label> · done` when nothing in it is open or blocked. It is open by default when it has rows visible under the current filter.

  **Compact row:** one line, in this order:
  1. The state label as text: `Open`, `Blocked`, `Done`, `Done (auto)`.
  2. The requirement, cut to one line with CSS ellipsis and `title` holding the full text.
  3. Resource.
  4. Owner, or `—`.
  5. The finding badge (existing `findingBadge`).
  6. Fix, for editors when `item.fix` is set; same handler as today.
  7. `Details`.

  **Expanded row:** the finding detail and `Evidence:` line, then today's form unchanged. The citation-format paragraph goes into `<details><summary>How to cite</summary>`.

  **Pinning:** visible rows are those matching the filters, plus any row in `expanded`. `Add requirement` adds the new id to `expanded`.

  **Empty states:** with no rows under the kind/provider filters, keep the existing "No matching requirements…" text. With rows present but none matching the chip filter, show `Nothing open.` for Open, and `No matching requirements.` for the other chips.
- [ ] **Step 4:** CSS in `project-checklists.css`:
  - The compact row is a flex line that wraps on narrow screens. The requirement gets `min-width:0; overflow:hidden; text-overflow:ellipsis; white-space:nowrap`.
  - The state label gets a badge class per state, alongside the text, not instead of it.
  - Keep the existing mobile no-overflow rule passing.
- [ ] **Step 5: Update the existing tests to the new page.** Open what is now collapsed; never remove an assertion.
  - `web-project-checklists.test.ts`, first test:
    - Open `Settings` before `Add provider / service`.
    - After `Add requirement`, the row is already expanded, so its fields work as before.
    - After setting status `approved` and saving, the row stays pinned, so the later assertions still find it.
    - The viewer part: click `All 1` (or the row's `Details`) before reading `Review notes`.
  - Findings test:
    - Click `All n` before checking `found-row` and `na-row`.
    - Click `Details` on `missing-row` before checking the finding detail and `Evidence: svc/deploy.yml:7`. The Missing badge and Fix are on the compact line.
  - `test/ui/smoke.ts` `checklist-persistence`:
    - `Add requirement` now opens the row expanded, so the fill steps stay.
    - After reloading, the approved row is hidden under Open, so click `All` and then the row's `Details` before the existing assertions.
- [ ] **Step 6:** Run `npm run test:file -- test/web-project-checklists.test.ts test/checklist-state.test.ts`, then `npm run test:ui`. Expected: all pass, with no smoke failures.
- [ ] **Step 7:** `npm run qa` (PASS). Commit the changed files by path: "Checklist page: summary, filters, groups and one-line rows that expand".

---

### Task 3: Bulk actions, and live proof

**Files:**
- Modify: `web/src/pages/hub/ProjectChecklists.jsx`, `web/src/pages/hub/project-checklists.css`
- Test: `test/web-project-checklists.test.ts`
- Evidence: `qa/evidence/readiness-page-open.png`, `qa/evidence/readiness-page-expanded.png`

**Interfaces:**
- Consumes: the row group and `Details` from Task 2, and the existing `change(next)` (marks the page unsaved).
- Produces: component state `selected: Set<id>`.
  - Each row shows a checkbox `Select <resource>`, editors only.
  - The bulk bar appears when at least one row is selected, with:
    - the text `n selected`,
    - a select `Set owner` with options Not set, Team, Client, Vendor,
    - a button `Mark not applicable`,
    - a button `Clear selection`.

- [ ] **Step 1: Write the failing test** `test('bulk actions set owner and mark not applicable')`, using the Task 2 fixture:
  - Select A and E. `2 selected` is shown.
  - `Set owner` → `vendor`, then `Mark not applicable`.
  - `Save changes` is enabled, and the page shows unsaved.
  - A and E leave the Open list (they are now done), and the summary counts change.
  - In the PUT body captured by `page.route`, A and E have `status:'not_applicable'` and `owner:'vendor'`.
  - Viewer: `Select A` count is 0, and there is no `Mark not applicable` button.
- [ ] **Step 2:** Run `npm run test:file -- test/web-project-checklists.test.ts`. Expected: the new test FAILS.
- [ ] **Step 3:** Implement the checkboxes and the bulk bar.
  - Each bulk action is one `change({...doc, items: doc.items.map(...)})` over the selected ids. The selection is cleared after `Mark not applicable` and kept after `Set owner`.
  - Setting owner to Not set stores `undefined`, the same as the row's own Owner select.
  - Selected rows that leave the filter stay selected but are not shown. `n selected` counts all selected ids that still exist.
- [ ] **Step 4:** Run the same command, then `npm run test:ui`. Expected: all pass.
- [ ] **Step 5: Live proof** (CLAUDE.md, "Completion requires proof").
  - Build with `npm run build`, then start the portal as `test/ui/smoke.ts` does (`DATA_DIR`, `PORTAL_SECRET_KEY`, `PORT`, `NODE_ENV=test`, `node dist/server.mjs`), with a project that has a ready repo whose clone holds a `cdk deploy --all` workflow.
  - Open the project, then the Checklists tab, then Regenerate.
  - Screenshot the default Open view to `qa/evidence/readiness-page-open.png`: summary, chips, groups, one-line rows.
  - Expand a row and screenshot `qa/evidence/readiness-page-expanded.png`.
  - Select two rows, mark them not applicable, save, reload, and confirm they count as done.
  - Record the exact steps in the report.
- [ ] **Step 6:** `npm run qa` (PASS). Commit the changed files and the screenshots by path: "Checklist page: bulk owner and not-applicable, live proof".
