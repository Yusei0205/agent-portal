# Sessions keep the portal's secrets and ask before tools

## Who and where
A project member who starts sessions and code reviews on a portal that runs on their own computer. An admin who
tries portal rules with the rule test on the permissions page.

## Flow
1. Start a session with "Trust all tools" off and ask for work that runs commands and changes files.
2. Start a code review by hand and watch the review list and the review page.
3. As admin, test commands in the rule test with trusted off and on.

## Expected
- A local engine process is not given the portal's own secrets: the portal's own secrets are not passed on. It still has
  PATH, HOME and the run's own AI sign-in.
- Trust off, no matching rule: a shell command that is not a plain look-only one asks; a file change asks; reading a
  file outside the session's folder asks.
- Trust off: `ls`, `cat`, `grep`, `git status` on files inside the folder, reading and searching them, to-do lists,
  sub-agents and the portal's read-only tools do not ask.
- An explicit rule (allow, ask, block) still decides. Trusted sessions behave as before.
- "Allow for the rest of this run" stops further asking for that kind of call in that run.
- A file or shell tool naming the portal's data folder (outside the session's own folder) or its .env is refused,
  trusted or not: "Blocked by Agent Portal: this belongs to the portal itself (its data folder or .env file), so
  agents may not open it."
- A review writes findings.json or review.md in its own folder without asking.
- While a review waits, its row and its page say "Waiting for your approval." with the link
  "Open the reviewer session to approve or deny". The link opens the session with the approval card. The text goes
  away once answered.
- The rule test answers "ask" for `npm test` and `cat /etc/hosts` with trusted off, "allow" for `ls -la`.
- Demo sessions ask only where a portal rule says so.

## Ways it could go wrong
- Commands that chain, expand, redirect or leave the folder run without asking.
- A normal session starts with approval cards before it has done anything.
- A review shows only "running" while it waits.

## Out of reach for E2E
Real engines need a real AI sign-in. Kiro and Codex ask through their own permission requests; Cursor has no
per-call approval. The cloud runner needs AWS.

## Added in later rounds

- With "Trust all tools" off, commands that chain, expand, redirect or leave the folder ask, also from a sub-agent and in a continued session; in plan mode they are refused. No call shows two cards.
- Plain look-only commands on files of the session folder and its repositories still pass without a card (`ls | head`, `grep -rnE "a|b" repos`, `find . -name '*.ts'`, `git -C repos/<name> diff HEAD~1`).
- `git` passes without a card only in a repository the portal prepared.
- After "Allow for the rest of this run" on one file outside the folder, another one still asks.
- A Codex session: after "Allow for the rest of this run" on a request that states a reason, the same request does not ask again.
- After one approval expires, the next question in that run is declined at once and the run ends with a result that says what was not approved; a new message asks again.
- A Claude session stays in its own folder: it cannot use worktrees, and a sub-agent cannot be started in another folder ("A sub-agent works in the folder of its session. Start it without isolation and without cwd."). A plain sub-agent starts without a card.
- With "Trust all tools" off, Claude Code's own skills show a card; plan mode refuses them.
