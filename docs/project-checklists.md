# Project deployment and security checklists

Open **Setup → Checklists** in a project. Generate an initial checklist, or add
deployment targets first. A project can have multiple named AWS, Azure, GCP and
custom service targets, including more than one target of the same provider.

The portal inspects every added repository's local reference clone, independent
of language. It inventories files and languages, detects cloud configuration
references, and extracts Terraform resource identifiers. Shared deployment and
security review prompts apply to every repository, including unknown languages.
Configuration key names referenced by common environment APIs are included with
source line references, without copying their values.
Each target also gets provider configuration and security requirements. This is
static heuristic analysis, not a vulnerability scanner or deployment validator.
No repository commands run and source contents or secret values are not stored
in the checklist. Evidence consists of repository-relative paths and line numbers
where available. Add review documents, URLs or other evidence references manually.

Successful repository clone/sync operations refresh the checklist automatically.
**Regenerate** refreshes the inventory and appends new requirements. Existing rows
win in full, preserving categories, resource names, requirements, evidence, notes,
manual rows and review statuses. Removed rows stay suppressed. Historical rows
remain if a repository/resource disappears; reviewers can remove them or mark them
not applicable. Renaming a provider or changing its type does not rewrite existing
requirements; review those rows manually or add a new target.

The analysis skips dependency/build folders, symlinks, secret files and binary
contents. Limits are 12,000 filesystem entries, 24 directory levels, 128 KB per
file and 4 MB of contents per repository. The UI reports incomplete/unavailable
analysis. In cloud reference-check mode, repositories may have no local clone;
source analysis requires syncing a clone onto the analysis server. The checklist
still includes explicit manual review requirements in that case.

Project editors/owners and admins can generate and edit; project viewers can read
and export. Save changes to persist the document. Regenerate saves pending edits
first. Concurrent modifications return HTTP 409 rather than overwriting reviews;
copy pending edits before reloading a newer version. Review attribution is assigned
by the server. Export JSON or Markdown downloads the saved document, including
provider labels, evidence, review statuses and attribution.

Documents use existing SQLite key/value storage or a project-specific partition
in the DynamoDB `portal-config` table. Atomic conditional writes protect revisions
across instances. Documents are limited to 280 KB, 20 targets and 600 rows.

## API

- `GET /api/projects/:id/checklists`: saved document or `null`.
- `POST /api/projects/:id/checklists/generate`: `{ revision }`; creates or regenerates.
- `PUT /api/projects/:id/checklists`: `{ revision, targets, items }`; saves edits.
- `GET /api/projects/:id/checklists/export?format=json|markdown`: saved export.
- `POST /api/projects/:id/checklists/lifecycle`: `{ repoIds, docIds, attachmentIds }`; starts an agent-generated lifecycle checklist (editors; 409 while one runs).

The first write uses revision `0`; every successful write increments it. Deletion
suppression, analysis and attribution are maintained by the server.

## Kinds, owners, citations and sign-off

Rows have one of six kinds: setup, build, deployment, security, third party and
go-live. A row may name an owner (team, client or vendor) and what it is waiting
for. Citations record why a row is needed and the evidence that it is done
(repository file and lines at a commit, Knowledge document section, attached file
lines or a command a run executed). Editors click **Verify** on a saved row to
have the cited sources checked and judged; the verdict and reason show on the row.
Old free-text evidence is kept and counts as no citation.

Type the evidence that a row is done in **Evidence it is done**, one citation per
line, then save and click **Verify**:

    repo: <repo>/<path>:<start>-<end> @ <commit>     repo: infra/main.tf:10-20 @ 3f2a1c9
    doc: <Knowledge file> # <section heading>         doc: design-1a2b3c.md # Deployment
    attachment: <file>:<start>-<end>                  attachment: plan.pdf:5-9
    run: <command>                                    run: aws sts get-caller-identity

`:<line>` alone cites one line. Attachment and run lines can be checked only on
rows the agent generated (they are read from that row's run). Your own statement
is not a citation line: use **Sign off**. A line that does not fit is refused on
save with its line number.

Verification uses your own Claude or Codex sign-in: without one, Verify says so and
leaves the verdicts as they were. The page shows how many verification calls the
project used this month and its monthly limit (200 unless an editor changes it).

A row can be set to approved only when its evidence verdict is supported, or when
an editor signs it off with a statement (type it, click **Sign off**, then save).
A sign-off keeps the verdict visible. Changing a row's citations, requirement,
category or resource resets its verdict until it is verified again, and an approved
row then needs supported evidence or a sign-off again. Verify on a row whose cited
repository lines changed cites the repository's current head and judges that. Rows approved before verification existed stay approved
and are labelled "approved before verification". A verdict whose source changed
shows as stale when the checklist is opened; nothing is re-checked automatically.

## Generated lifecycle checklist

Editors open **Generate lifecycle checklist**, tick the repositories and Knowledge
documents the agent reads (and attach files if needed), then press the button. An
agent lists setup, build, deployment, security, third-party and go-live rows, each
with an owner, what we are waiting for and citations for why it is needed. The
citations are checked on the sign-in of the person who pressed the button.

Supported rows are added as pending. Rows the cited source does not support go
back to the agent, at most twice; rows still unsupported are then added as pending
with their verdict, and one Inbox item lists them for a person to check or sign
off. A row already in the checklist, or one you deleted, is not added again. The
page shows while the agent is working; reload when it finishes.
