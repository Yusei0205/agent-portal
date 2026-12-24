# Finish the merge

## Who uses it
The creator of a coding session on a project whose GitHub repository may have no CI and may use SHA-256 (64-character) commit ids.

## Flow and what they should see
1. With **AI may review, fix, verify and merge this session’s PR** ticked from the start, the project setting **Merge on a clean review when the repository has no CI** on and no CI: the review of the published pull request fixes and verifies. When it is clean and reports a passing check, the pull request is merged once (after 15 minutes without any CI check). PR delivery shows `PR merged on a clean review of <8 chars>; the repository has no CI, and the reviewer's own checks passed.` and the merge proof says no CI ran.
2. Tick the box after an ordinary review of the same commit: exactly one review that fixes and verifies starts, then the merge.
3. If that reviewer commits a fix, the portal pushes it and reviews the new commit before any merge. At most four review rounds.
4. A repository with 64-character commit ids: create, sync and merge a pull request, and the CI workflow button, all work.
5. An open pull request shows no `Merge <sha>` in PR delivery.
6. Make a commit in the session after the pull request is open and do not push it. After the run, PR delivery shows `1 commit is not in the pull request yet. The portal cannot add to an open pull request: push to <branch> from the session, then select Sync PR & review.` (plural: `2 commits are`).

## What must be refused (one condition missing at a time; never merged)
The message is `No CI check ran on the reviewed commit <8 chars>, so the portal did not merge it: <reason>. You can also add CI to the repository (Project › Pull requests › Add a CI workflow), or verify and merge it yourself.` with these reasons:
- setting off: `the project setting "Merge on a clean review when the repository has no CI" is off (Project › Pull requests)` (and no other reason);
- reviewer reported no passing check for this commit (also when only an earlier round had one): `the reviewer reported no passing check for this commit (a repository with no tests, build or lint has nothing to run)`;
- reviewer reported a failed check: `the reviewer reported a failed check (<command>)`;
- the setting is on: the message never tells the person to turn it on.

Other refusals:
- blocking finding left by the reviewer: **Needs a person**, naming the finding;
- blocking finding still open in an earlier review of the same commit: `An earlier review of this commit left 1 finding open: <severity>: <title> (<file>). Resolve or dismiss them in Reviews; delivery then continues.` Dismissing it lets the merge happen;
- box unticked: no merge, `Review complete. Merge from Reviews, or enable autonomous delivery in this session’s settings.`

## With CI
Unchanged: passing CI on the reviewed commit merges; failing CI goes back to the agent.
