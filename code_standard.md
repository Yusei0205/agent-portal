# Code standards

How code is written in this repository. Implementation makes a change work; review makes it good.
Both read this file. Process rules (proof, QA commands, merging) are in [CLAUDE.md](CLAUDE.md) and
[AGENTS.md](AGENTS.md), not here.

A rule here overrides the smell baseline at the end. Skip anything the typechecker or tests already enforce.

## Change shape

- Make the smallest change that fully solves the task. No options, layers, wrappers or "for later" code nobody asked for.
- Reuse what exists: a helper, repository, route pattern or component already in the codebase beats a new one.
- Fix a bug once, at its root cause in the shared code, after checking every caller.
- Code that is moved or merged keeps its validation and error handling.
- No new dependency for something a few lines or the standard library can do.
- Comment only the reason the code cannot show, in one line. A known limit gets `shortcut: <the limit>, <when to upgrade>`.

## Server (TypeScript, run by tsx)

- ES modules with explicit `.ts` import paths. No build step on the server.
- Data goes through the repositories in `server/repositories/`; do not query tables from route handlers.
- Routes use `router` and `sendJson` from `server/http.ts`. Check sign-in and project access before reading anything.
- Validate input at trust boundaries: HTTP bodies, webhook payloads, agent output, data from GitHub or other hosts.
- Fail closed. When a check cannot be completed (missing credentials, an incomplete API answer), refuse the action and say why.
- Never put a secret into an error, log, event or stored message. Pass text from hosts and tools through `scrubSecrets`.
- Errors shown to people say what happened and what to do next.
- Anything that merges, pushes or deletes records an audit entry (`appendAudit`).

## Web (React, `web/src`)

- Follow the existing page and component structure; reuse the shared components before writing a new one.
- Name things by what the person sees and does, not by how the system works.
- Keyboard access and visible focus for every control.

## Tests

- **E2E first.** A feature is proven by an E2E spec in `test/e2e/` that drives the running portal the way a
  user or caller does, written by the `e2e-tester` agent from the builder's brief ([docs/testing.md](docs/testing.md)).
- **Isolated tests only where E2E can't reach**: security and tenant boundaries, money and cost math,
  concurrency, parsers of messy input, incident regressions. List the ways it could fail at the top of the file
  first, then write the code. Never add unit tests after the code is written.
- **Tests target the module's interface.** Drive the code through its exported functions, HTTP routes or rendered UI with a
  concrete input, and assert what a caller can observe: return values, errors, stored state read back through the interface,
  and what is sent to outside systems.
- **A test that duplicates the internal implementation is removed immediately.** That covers tests that assert calls to private
  helpers, internal call order or intermediate data, tests whose expected value is computed by the code under test, and tests
  that restate the implementation line by line. Replace it with an interface test when the behavior is not covered elsewhere.
- Judge each test with two imagined edits: break the behavior (the test must fail) and change only the internals (the test must
  keep passing).
- No network in tests (AWS, GitHub, Telegram…). Stub the outside call at the module's test seam.
- Every new test file is listed in `test/test-map.json` under its module.
- Never skip, delete or loosen a test that checks real behavior to get a green run. Fix the cause.

## Smell baseline

Adapted from the code-review skill of [mattpocock/skills](https://github.com/mattpocock/skills) (MIT), after Fowler,
_Refactoring_, chapter 3. Each is a judgement call ("possible Feature Envy"), never a hard violation.

- **Mysterious Name**: a name that does not say what it does or holds. Rename it.
- **Duplicated Code**: the same logic in more than one place in the change. Extract it and call it from both.
- **Feature Envy**: a function that works mostly on another module's data. Move it to that data.
- **Data Clumps**: the same few values always passed together. Bundle them into one type.
- **Primitive Obsession**: a string or number standing in for a domain concept. Give the concept its own small type.
- **Repeated Switches**: the same branch on the same value in several places. Use one shared map.
- **Shotgun Surgery**: one logical change forces scattered edits. Gather what changes together.
- **Divergent Change**: one module edited for several unrelated reasons. Split it.
- **Speculative Generality**: abstractions or parameters the task does not need. Delete them.
- **Message Chains**: long `a.b().c().d()` walks. Hide the walk behind one function.
- **Middle Man**: a function that only delegates. Call the real target.
- **Refused Bequest**: an implementer that ignores most of what it inherits. Use composition.
