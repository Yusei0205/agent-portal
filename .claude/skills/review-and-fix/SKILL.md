---
name: review-and-fix
description: "Review a change in this repository in a fresh context on two axes (Standards from code_standard.md, and Spec from the task), fix what you find, remove tests that duplicate the implementation, and report only decisions a person must make. Use after implementation, before push, PR or merge."
---

# Review and fix (make it good)

Adapted from the code-review skill of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT). Implementation made the change work; this review makes it good. The output is a PR a person can approve, not a list of comments for a person to work through.

## 1. Pin the change

You are given a fixed point (a branch, commit or `origin/main_v3`) and the task text. Check `git rev-parse <fixed-point>` resolves and the diff is not empty; otherwise stop and say so. The change is `git diff --merge-base <fixed-point>` plus untracked files from `git ls-files --others --exclude-standard`. Read the whole diff and the files it touches.

## 2. Two axes, judged separately

**Standards: is it built right?** Apply `code_standard.md` (it overrides the smells), then this smell baseline as judgement calls: Mysterious Name, Duplicated Code, Feature Envy, Data Clumps, Primitive Obsession, Repeated Switches, Shotgun Surgery, Divergent Change, Speculative Generality, Message Chains, Middle Man, Refused Bequest. Also correctness, security (secrets, auth, input at trust boundaries, file paths), error handling. Skip what the typechecker or tests already enforce.

**Spec: is it the right thing?** Compare with the task: missing or partial requirements, behaviour nobody asked for, requirements implemented wrongly. Quote the task line for each. No task text: say "no spec available"; do not invent requirements.

Never merge or re-rank the axes; a change can pass one and fail the other.

## 3. Tests

- Tests must strictly target the module's interface.
- The builder's commits must not add unit tests written after the code. Flag any outside the isolation list in `code_standard.md` (security, money, concurrency, parsers, incident regressions) and any isolated test without its failure list.
- Every behaviour in the brief has an E2E scenario, and every golden change in the diff matches the task. Do not edit the tester's specs to pass; report a gap instead.
- Remove immediately every test that merely duplicates the internal implementation; add an interface test where that leaves behaviour uncovered.
- Never weaken, skip or delete a test that checks real behaviour to get green.

## 4. Fix, verify, commit

Fix every problem you can, within the intent of the change; do not redesign. After fixing run `npm run typecheck`, the touched test files, then `npm run qa`. Commit only fixes that pass, as new commits (never amend, rebase or reset the author's commits). Discard a fix you cannot verify and report it.

## 5. Report

```
## Standards
<what you fixed, each with the rule or smell and the file>
## Spec
<what you fixed, each with the task line>
## Checks
<commands run and results>
## Needs a person
<only decisions you could not make: unclear requirement, product/security/data trade-off, out-of-scope change, unverifiable fix; or "none">
```

End with one line: fixes per axis and the worst remaining issue per axis. A review is a list of leads, not a loop until clean: act on findings with a rule or task line behind them, then stop.
