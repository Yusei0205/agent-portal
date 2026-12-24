# Sessions keep the portal's secrets and ask before tools

## Who and where
A project member who starts sessions and code reviews on a portal that runs on their own computer. An admin who
tries portal rules with the rule test on the permissions page.

## Flow
1. Start a session with "Trust all tools" off and ask for work that runs commands and changes files.
2. Start a code review by hand and watch the review list and the review page.
3. As admin, test commands in the rule test with trusted off and on.

## Expected
- A local engine process does not receive PORTAL_SECRET_KEY, ADMIN_PASSWORD, DATABASE_URL, GIT_ASKPASS,
  SSH_AUTH_SOCK, VSCODE_GIT_* or other names that look like passwords, tokens or keys. It still has PATH, HOME and
  the run's own AI sign-in.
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
- A chained or multi-line command, `find . -delete`, `tree -o f`, `git diff --output=f`, `cat ../x`, `cat ~/x`,
  `cat $HOME/x` or a link inside the folder that leads outside runs without asking.
- A normal session starts with approval cards before it has done anything.
- A review shows only "running" while it waits.

## Out of reach for E2E
Real engines need a real AI sign-in. Kiro and Codex ask through their own permission requests; Cursor has no
per-call approval. The cloud runner needs AWS.

## Added in fix round 1
- A command with a shell expansion (`echo a*(e:'sh x.sh':)`, `cat *`, `echo $HOME`) asks with trust off and is refused in plan mode.
- `cat` of a link that leads outside the folder, `grep -R x .`, `rg -L x` and `find -L .` ask; `git -C repos/app diff` does not.
- After "Allow for the rest of this run" on one outside file, another outside file still asks; a link to the portal's .env is refused, trusted or not.
- A Codex session: after "Allow for the rest of this run" on a request that states a reason, the same request does not ask again.
- After one approval expires, the next question in that run is declined at once and the run ends with a result that says what was not approved; a new message asks again.

## Added in fix round 2

- C2: a cloned repository holds an ordinary folder that git accepts as a repository (HEAD, config, objects, refs). With "Trust all tools" off, `git -C repos/<name>/<that folder> status` asks and plan mode refuses it; `git -C repos/<name> status` still passes.
- I7: a Claude session runs `cd` into a folder and then another command: the second command starts in the session folder again. A look-only command naming a file that is not in the session folder (`cat nothere`) asks.

## Added in fix round 3

- C3: in a Claude session with "Trust all tools" off, `cat a*`, `grep -R x .` and `echo $HOME` show an approval card (Claude Code would run them by itself), also from a sub-agent and in a continued session; in plan mode they are refused. No call shows two cards.
- I8: `git -C repos/<name> blame -sSx file`, where `x` is a link out of the session folder, asks.
- I9: a Claude session cannot use `EnterWorktree` or `ExitWorktree`.
- Still passing without a card: `ls | head`, `grep -rnE "a|b" repos`, `find . -name '*.ts'`, `git -C repos/<name> branch`, `git -C repos/<name> diff HEAD~1`.

## Added in fix round 4

- A Claude session, trusted or not and also in plan mode, cannot start a sub-agent in a worktree: the call is refused with "A sub-agent works in the folder of its session. Start it without isolation and without cwd." A plain sub-agent starts without a card and works in the session's folder. `git worktree list` in the portal's own checkout stays the same.
- With "Trust all tools" off, Claude Code's own skills (the `Skill` tool, for example `security-review`) show a card; plan mode refuses them.
- `find -- . -delete`, `grep --context WORD FILE`, `grep --context 3 WORD FILE` and `grep -m WORD FILE` ask. `grep --context=3 WORD FILE`, `grep -A 3 WORD FILE`, `head -n 5 FILE`, `tail -n +5 FILE` and `find . -maxdepth 2` still pass.
