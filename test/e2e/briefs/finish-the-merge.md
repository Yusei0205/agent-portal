# Finish the merge

## Who uses it
The creator of a coding session on a project whose GitHub repository may have no CI and may use SHA-256 (64-character) commit ids.

## Flow and what they should see
1. With **AI may review, fix, verify and merge this session’s PR** ticked from the start, the project setting **Merge on a clean review when the repository has no CI** on and no CI: the review of the published pull request fixes and verifies. When it is clean and reports a passing check, the pull request is merged once (after 15 minutes without any CI check). PR delivery shows `PR merged on a clean review of <8 chars>; the repository has no CI, and the reviewer's own checks passed.` and the merge proof says no CI ran.
2. Tick the box after an ordinary review of the same commit: exactly one review that fixes and verifies starts, then the merge.
3. If that reviewer commits a fix, the portal pushes it and reviews the new commit before any merge. At most four review rounds.
4. A repository with 64-character commit ids: create, sync and merge a pull request, and the CI workflow button, all work.
5. An open pull request shows no `Merge <sha>` in PR delivery.
6. Make a commit in the session after the pull request is open and do not push it. After the run, the portal does not merge, also with green CI. State **Needs a person**: `The session has 1 commit that is not in the pull request yet, so the portal did not merge it. Push to <branch> from the session and select Sync PR & review, or reset the session to the pull request's commit and select Sync PR & review, or merge the pull request yourself.` (`2 commits that are`; `commits that are` when the number is not certain, for example after an amend or a rebase). The panel shows the same in its own words. Pushing and then Sync, or resetting and then Sync, leads to the merge. When somebody else pushed on top of the session's commit, nothing is held.

## What must be refused (one condition missing at a time; never merged)
The message is `No CI check ran on the reviewed commit <8 chars>, so the portal did not merge it: <reason>. You can also add CI to the repository (Project › Pull requests › Add a CI workflow), or verify and merge it yourself.` with these reasons:
- setting off: `the project setting "Merge on a clean review when the repository has no CI" is off (Project › Pull requests)` (and no other reason);
- reviewer reported no passing check for this commit (also when only an earlier round had one): `the reviewer reported no passing check for this commit (a repository with no tests, build or lint has nothing to run)`;
- reviewer reported a failed check: `the reviewer reported a failed check in review round <n> (<command>)`; a check that failed in an earlier round and passed again in this commit's review does not block;
- the reviewer claims a pass the portal did not record (not run, failed, moved to the background, look-only such as `cat`, a git command, an install such as `npm ci`, `--version`, a command with `!`, `$(` or backticks, or a pipe other than `set -o pipefail && <command> | tail -N`): `the reviewer reported a passing check, but the portal has no record that it ran that command and it passed (...)`. A leading `cd <folder> &&`, `CI=1`-style settings, a trailing `2>&1` and a passed `a && b` chain (confirms `a` and `b`) are fine;
- with a project review engine other than the session's and no review model, the review runs on that engine's default model (never the session's model);
- the approval card and the Inbox name the file of a file call (`File: <path>` on the card): relative to the session folder when inside, the full real path followed by `(outside the session folder)` when outside (cloud runs show the machine's path, followed by `(on the cloud machine, not checked against the session folder)`). A Codex patch names every file, a rename both names; line breaks, control and direction marks show as `\\uXXXX`. The Inbox shows the same `File:` line first, then the command or action word;
- a link in the session folder counts by where it leads; a link that leads nowhere is outside (the card says `(a link that leads nowhere)`);
- failed reviews do not count towards the four review rounds;
- a failed check is settled only by a later pass of the same command in the same folder of the repository. The folder comes from the command's `cd` or the one the engine records beside it (Codex `cwd`). A report naming two folders for one command does not count a claim without a folder. A later run that never ended means not passed. `npm run` without a script, `npm ls`, `exit`, `make -n` and `env` are not checks, also with `sudo`, `env` or `time` in front;
- a severity item under `fixed` or `resolved`, or a non-finding list elsewhere, never fails a review; a malformed item inside `findings` does;
- when nothing was pushed, the message ends `Merge it yourself, or delete review <id> in Reviews and select Sync PR & review.`;
- the setting is on: the message never tells the person to turn it on.

Other refusals:
- blocking finding left by the reviewer: **Needs a person**, naming the finding;
- blocking finding still open in an earlier fix round of this pull request (any commit) or in another review of the same commit: `An earlier review of this pull request left 1 finding open: <severity>: <title> (<file>). Resolve or dismiss them in Reviews; delivery then continues.` Dismissing it lets the merge happen;
- box unticked: no merge, `Review complete. Merge from Reviews, or enable autonomous delivery in this session’s settings.`

- another review of the same commit pending or running: `Review <8 chars> of this commit is still running. ...`, no merge until it finishes or is deleted;
- the pull request's base branch changed after the review: a new review against the new base, then the merge;
- a reply whose report blocks disagree (a finding in any of them counts), or whose last report block cannot be read (failed review);
- a conflict or branch protection on a repository without CI: named in the message.

## Recovery and where fix mode runs
- A failed review: the message says to select **Sync PR & review**, which starts another one (at most four rounds, then a steady **Needs a person**).
- Review engine on a cloud machine (AgentCore), or a CodeCommit repository: the ordinary report-only review. With green CI it merges; without CI a person decides (`the review engine runs on a cloud machine, ...`).

## What the reviewer left behind (also with green CI)
- tracked files changed and not committed: **Needs a person**, `The reviewer changed <files> without committing, so the pull request does not have those changes. A person must check the PR before it is merged.` A lockfile that was only rewritten (by an install) does not count;
- fixes listed as fixed but no commit: `The reviewer reported <n> fix(es) but committed nothing, so the pull request is as it was reviewed. ...`.

## When the session's work cannot be looked at
A later run (also a failed or stopped one) whose working copy is gone or unreachable: **Needs a person**, `The portal could not look at the session's work (<reason>), so it did not merge. Select Sync PR & review to look again.` It tries three delivery ticks first (the status stays reviewing), then stops; Sync looks again. A session without autonomous delivery keeps **Awaiting approval**.

## With CI
Passing CI on the reviewed commit merges; failing CI goes back to the agent. The refusals above for findings, running reviews, base branch and unpushed commits apply.

## A merge without CI reads as one
The proof on the session panel and the Dashboard says "No CI on this repository. The reviewer's own checks passed on <commit>", lists the reviewer's commands and has no CI row; the delivery line does not say "Checks passed". With CI nothing changes.
