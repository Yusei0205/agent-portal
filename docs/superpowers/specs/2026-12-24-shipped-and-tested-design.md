# Shipped and tested: design

Approved by the owner on 2026-12-24.
Items marked **[owner]** were asked for or approved in words; **[call]** are proposals inside the approved mock-up that a builder may
refine without changing what a person sees.

## Why

A developer should see at a glance which changes shipped and what was tested for each, with screenshots as proof. **[owner]**
The owner asked for a page like the hand-made "Portal test results" report, produced by the portal itself.

## Goals

- One table per project, **Work › Shipped and tested**: Change, Commit, What was tested, Result. Readable without opening anything. **[owner]**
- The commit ID is visible for every change. **[owner]**
- What was tested is listed item by item with a pass or fail mark. **[owner]**
- Ordinary, easily readable type; no pixel lettering on this page, whatever the active look. **[owner]**
- Little scrolling: about five changes fit on a laptop screen. **[owner]**

## Non-goals (first version)

Public links; Bitbucket and CodeCommit; videos, PDF, Word or slides; starting tests by itself after a merge.

## Anti-goals

A result that says more than the records prove. An AI may never set or word a result.

## The page

- Filters by result with counts; search by name, commit ID or #number; a period, or one pull request.
- A row: pull request title, number and merge date; commit ID linking to GitHub; tests with ✓, ✕ or –; result as a word, not only a colour.
- Selecting a row opens a window: before and after screenshots side by side, what was tested, the commit it was tested on and how that is
  known, automatic checks, review (who, rounds, fixed, still open), why it was changed. Previous, Next, Close; works by keyboard.
- "What was tested" lists the test scripts' names with their results; more than three are cut to "+N more" in the row. **[call]**
- Changes merged outside the portal are listed with "No review in the portal".
- Empty, loading and error states name the reason. If GitHub cannot be read, the page says which figures are missing or how old they are.

## Results

| Result | Rule |
|---|---|
| Tested | Automatic checks passed on the reviewed commit, and a page test passed on a version that contains the change. With "No screen to test" (an editor, with a reason, shown with name and date) the checks are enough. |
| Partly tested | Only one of the two exists, or a person stated the tested version. |
| Test failed | The newest check or page test that covers the change failed. |
| No test evidence | Nothing recorded. |

- "Contains the change": the tested commit is the merge commit or a descendant of it, checked in the repository's reference clone. If that
  cannot be checked, the test does not count as full proof.
- Results are computed when read, never stored as a claim, except in a saved report.

## The tested version (new)

- A test project gets an optional version address. The portal reads the commit ID there at the start and at the end of a page test and stores
  it with the run. Different values, or no readable value: no version is recorded.
- Without an address, the person starting the test picks the pull request. The run stores who said so; at most "Partly tested".
- The address obeys the same network rules as the app address (`server/testing/ssrf.ts`), and its answer is untrusted text: only a commit ID of
  40 or 64 hexadecimal characters, or an unambiguous prefix of 7 or more, is accepted.
- Tests run before this ships carry no version and are never proof.
- Before and after pictures: the same script and step, on the newest tested version without the change and on one with it.

## Sharing and rights

- Project members read. Editors and owners save, download, add pictures and mark "No screen to test".
- **Save report** stores a fixed copy: rows, results, sources and pictures.
- **Download** is a zip with one web page and its pictures. All pictures are shown first and each can be left out.
- Pictures added by hand say "Added by hand", with a name, and never change a result.
- Security findings appear as a count only.

## Approaches considered

1. **From stored records. Chosen.** Traceable, no AI cost, nothing leaves the portal; plainer wording.
2. Written by an AI: reads better, but can claim something untested, costs money each time and needs checking.
3. Sent to claude.ai: project screenshots leave the portal, and readers need Claude accounts.

## What exists and is reused

- `MergeProof` and `DeliveryRecord` (`server/session-delivery.ts`): review, checks and fixes per reviewed commit. Merges by hand have no
  stored proof; `backfillProof` shows how to read the checks back from GitHub.
- `reviews` rows (merge date and commit), sessions (goal), `test_runs` and `test_run_steps` (step results and masked screenshots).
- The zip with one web page in `server/generated-docs.ts` (user guide download).

## Order

After the 11 "Fix first" items and redesign stage 1. (1) tested version on page tests, (2) the table and the window, (3) saved reports and
download, (4) later, a link from the weekly update (stage 5).

## Done means

A person merges a change through the portal, runs a page test against an app that reports its commit, and sees "Tested" with the right commit,
test names and screenshots. The same test on an older version does not give "Tested". A failing test gives "Test failed". A change without
any test is listed as "No test evidence". A viewer can read but not save. All shown in the real portal, not only in tests.

## Left to the builder

Table and key names, file layout, the wording of errors, how the version answer is parsed (plain text or a JSON field).
