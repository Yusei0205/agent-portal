---
name: implement
description: "Build decided work in this repository so that it works: tests strictly at the module's interface, typecheck and single test files as you go, `npm run qa` at the end, then commit on a feature branch. Use for the build step of /deliver, or when asked to implement a task, ticket or agreed plan."
---

# Implement (make it work)

Adapted from the implement skill of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT). Implementation makes the change work. A separate reviewer in a fresh context makes it good (`review-and-fix`). Do not reopen the plan: build what was decided.

1. State in one line what you will build. If the task names a ticket, fetch it and state its title first.
2. Work on a feature branch from `main_v3`, never on `main_v3` itself.
3. Read `code_standard.md` and follow it. Read only the code the change touches and its callers.
4. Find the seams: exported functions, HTTP routes, rendered UI. Work test-first there, one slice at a time.
5. While working: `npm run typecheck` and `npm run test:file -- test/<file>.test.ts` for the files you touch.
6. New test files go into `test/test-map.json` under their module.
7. At the end: `npm run qa`. Fix failures at their cause.
8. Commit with a clear message. Do not push yet: the reviewer runs next.

## Tests

- **Tests must strictly target the module's interface.** Drive exported functions, routes or rendered UI with a concrete input; assert what a caller can observe (return values, errors, state read back through the interface, what is sent to outside systems).
- **A test that merely duplicates the internal implementation is removed immediately**: asserting private helper calls, internal call order or intermediate data, computing the expected value with the code under test, restating the code line by line.
- Break-the-behaviour check: the test must fail. Change-only-internals check: the test must keep passing.
- No network in tests. Stub the outside call at the module's test seam.

## Done means

The change works, interface tests pass, `npm run qa` is not FAIL, and the work is committed. Then hand over to the `reviewer` agent.
