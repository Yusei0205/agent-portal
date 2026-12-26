---
name: implement
description: "Build decided work in this repository so that it works: write the feature brief for the tester first, typecheck and existing tests as you go, `npm run qa` at the end, then commit on a feature branch. Use for the build step of /deliver, or when asked to implement a task, ticket or agreed plan."
---

# Implement (make it work)

Adapted from the implement skill of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT). Implementation makes the change work. A separate reviewer in a fresh context makes it good (`review-and-fix`). Do not reopen the plan: build what was decided.

1. State in one line what you will build. If the task names a ticket, fetch it and state its title first.
2. Work on a feature branch from `main_v3`, never on `main_v3` itself.
3. Read `code_standard.md` and follow it. Read only the code the change touches and its callers.
4. Before the code, write the brief `test/e2e/briefs/<feature>.md` from `TEMPLATE.md`: who uses it, the flow, what they should see, the ways it could go wrong. Behaviour only, no tests.
5. If a part needs an isolated test (security or tenant boundary, money math, concurrency, messy parser, incident regression), write its failure list and tests first, then the code.
6. While working: `npm run typecheck` and the existing test files that cover what you touch (`npm run test:file -- test/<file>.test.ts`). Run the portal and try the flow yourself.
7. At the end: `npm run qa`. Fix failures at their cause.
8. Commit with a clear message. Do not push yet: the tester and reviewer run next.

## Tests are not yours

- Do not write E2E specs or unit tests for your own feature after the code. The `e2e-tester` agent writes them from your brief.
- A spec of theirs that fails is a finding about your code. Fix the code, not the spec.
- No network in tests. Stub the outside call at the module's test seam.

## Done means

The change works when you try it, `npm run qa` is not FAIL, the brief is committed with the work. Then hand over to the `e2e-tester` agent.
