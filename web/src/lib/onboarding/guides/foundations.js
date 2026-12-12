export default {
  toolkit: {
    useCases: [
      ['Starting a ticket', 'Pull `main`, create `feat/ABC-123-…`, commit in small steps, push, open a pull request linked to the ticket.'],
      ['A reviewer asks for changes', 'Commit the fixes on the same branch and push; the pull request updates itself. Reply to each comment.'],
      ['Finding when a bug appeared', '`git log -p -- path/to/file` or `git blame` shows who changed a line, when and why (the commit message).'],
    ],
    guide: [
      { title: 'Install and configure Git', text: 'Install Git, then tell it who you are. Use the email of your company GitHub account.', code: 'git --version\ngit config --global user.name "Your Name"\ngit config --global user.email "you@company.com"\ngit config --global init.defaultBranch main' },
      { title: 'Connect to GitHub with SSH', text: 'Create a key, add the public part to GitHub (Settings > SSH and GPG keys), then test.', code: 'ssh-keygen -t ed25519 -C "you@company.com"\ncat ~/.ssh/id_ed25519.pub   # paste this into GitHub\nssh -T git@github.com' },
      { title: 'Clone and branch', code: 'git clone git@github.com:org/repo.git\ncd repo\ngit switch -c feat/ABC-123-login-form' },
      { title: 'Commit in small steps', text: 'Look before you add; commit with a message that says why.', code: 'git status\ngit diff\ngit add src/login\ngit commit -m "feat: validate the login form email field"' },
      { title: 'Stay up to date and push', code: 'git fetch origin\ngit merge origin/main      # or: git rebase origin/main (your own branch only)\ngit push -u origin feat/ABC-123-login-form' },
      { title: 'Open the pull request', text: 'On GitHub, open a pull request into `main`. Describe what and why, how you tested it, and link the ticket. Ask for review.' },
    ],
    commands: [
      ['git status / git diff', 'What changed and what is staged. Run before every commit.'],
      ['git log --oneline --graph -20', 'Recent history as a graph.'],
      ['git stash / git stash pop', 'Put work aside to switch branches, then bring it back.'],
      ['git restore <file>', 'Throw away your unstaged changes to one file.'],
      ['git revert <sha>', 'Undo a pushed commit safely with a new commit.'],
      ['rg "text" / grep -rn "text" .', 'Find where something is used in the code.'],
    ],
    libraries: [
      ['[Pro Git book](https://git-scm.com/book/en/v2)', 'Chapters 2 and 3 cover everything you need daily.'],
      ['`git help <command>`', 'The manual for any command, offline.'],
      ['[Learn Git Branching](https://learngitbranching.js.org/)', 'An interactive visual tutorial.'],
    ],
    verify: [
      '`git log origin/main..HEAD` shows only your commits before you open the pull request.',
      'The pull request diff contains only the files you meant to change (no lockfile churn, no debug code).',
      'CI is green on the pull request before you ask for review.',
    ],
    rootCause: [
      'When Git refuses something, read the whole message: it usually says the exact command to run next.',
      'Use `git reflog` to find "lost" commits: Git keeps them for weeks even after a bad reset.',
      'For "it worked yesterday", compare with `git diff <yesterday-sha>` or run `git bisect`.',
    ],
    explain: [
      'What is the difference between `git fetch`, `git pull` and `git merge`?',
      'Why is force-pushing a shared branch dangerous, and what does `--force-with-lease` protect against?',
      'What is in the staging area, and why does Git have one?',
    ],
    workshop: {
      title: 'Your first pull request, with a conflict',
      duration: '45 min',
      goal: 'Practise the full flow and resolve a real merge conflict without fear.',
      prerequisites: ['Git installed and SSH working', 'A practice repository (create one on GitHub)'],
      steps: [
        { title: 'Create the repo', text: 'Create a repository with a README on GitHub and clone it.' },
        { title: 'Make two branches that clash', code: 'git switch -c feat/title-a\n# change line 1 of README.md to "Title A", commit, push\ngit switch main\ngit switch -c feat/title-b\n# change the same line to "Title B", commit, push' },
        { title: 'Merge the first', text: 'Open a pull request for `feat/title-a` and merge it on GitHub.' },
        { title: 'Hit the conflict', code: 'git switch feat/title-b\ngit fetch origin\ngit merge origin/main   # CONFLICT in README.md' },
        { title: 'Resolve it', text: 'Edit README.md, keep the right title, delete the `<<<<<<<`, `=======` and `>>>>>>>` lines.', code: 'git add README.md\ngit commit\ngit push' },
        { title: 'Recover something "lost"', code: 'git reset --hard HEAD~1   # oops\ngit reflog                # find the commit\ngit reset --hard <sha>    # back again' },
      ],
      checkpoints: ['Both pull requests are merged', 'You can explain why the conflict happened', 'You recovered the commit with reflog'],
      stretch: ['Do the same with `git rebase` instead of merge and compare the history graphs.'],
    },
  },

  'reading-errors': {
    useCases: [
      ['A page shows a blank screen', 'Open DevTools Console: a red JavaScript error names the file and line; the Network tab shows a failed API call.'],
      ['An API returns 500', 'Find the request id in the response header, search the service logs for it, read the stack trace from the bottom (Python) or top (Java).'],
      ['A CI job fails', 'Open the failing step, scroll to the first error, reproduce the same command locally.'],
    ],
    guide: [
      { title: 'Open the right place', text: 'Browser: F12 > Console and Network. Backend: the terminal running the server, or `docker logs -f <container>`. CI: the failed step.' },
      { title: 'Copy the whole error', text: 'Not just the last line. Paste it into the ticket or your notes.' },
      { title: 'Find the error type and message', text: 'TypeError, NullPointerException, KeyError, 404, ECONNREFUSED. Each type points at a class of cause.' },
      { title: 'Find your first frame', text: 'The first line that points at a file in your repo, not in `node_modules`, `site-packages` or `org.springframework`.' },
      { title: 'Set a breakpoint there', text: 'Run with the debugger (VS Code: F5; IntelliJ: Debug). Inspect the variables at that line; one of them is not what you expected.' },
      { title: 'Search smartly', text: 'Quote the generic part of the message and add the library name and version.', code: '"Cannot read properties of undefined (reading \'map\')" react 19' },
    ],
    commands: [
      ['docker logs -f --tail 200 <name>', 'Follow a container\'s log.'],
      ['kubectl logs <pod> --previous', 'Log of the crashed previous container.'],
      ['grep -n "ERROR" app.log | head', 'First errors in a log file.'],
      ['python -X dev app.py', 'Python with extra runtime warnings.'],
      ['node --inspect server.js', 'Attach Chrome DevTools to a Node.js process.'],
    ],
    libraries: [
      ['[MDN error reference](https://developer.mozilla.org/en-US/docs/Web/JavaScript/Reference/Errors)', 'Every JavaScript error explained.'],
      ['[Python built-in exceptions](https://docs.python.org/3/library/exceptions.html)', 'What each exception type means.'],
      ['[HTTP status codes (MDN)](https://developer.mozilla.org/en-US/docs/Web/HTTP/Status)', 'What 401, 403, 404, 409, 422, 500, 502, 503 mean.'],
    ],
    verify: [
      'You can point to the exact line where the error starts.',
      'You can make the error happen on purpose (and therefore know when it is gone).',
    ],
    rootCause: [
      'Ask "which value was wrong, and where did it come from?" and follow it backwards until you find where it was first wrong.',
      'Compare a working and a failing request side by side (headers, body, user, data).',
    ],
    explain: [
      'What is the difference between a 401, a 403 and a 404?',
      'Why is the first error in a log usually more important than the last?',
      'What does "Caused by" in a Java stack trace tell you?',
    ],
    workshop: {
      title: 'Bug hunt with the debugger',
      duration: '30 min',
      goal: 'Find a bug with a breakpoint instead of guessing.',
      prerequisites: ['VS Code with the Python extension', 'Python 3 installed'],
      steps: [
        { title: 'Create the buggy file', code: 'def average(scores):\n    total = 0\n    for s in scores:\n        total += s\n    return total / len(scores)\n\nprint(average([90, 80, 70]))\nprint(average([]))' },
        { title: 'Run it and read the error', code: 'python bug.py   # ZeroDivisionError: division by zero' },
        { title: 'Debug it', text: 'Set a breakpoint on the `return` line, press F5, and look at `scores` and `total` in the Variables panel for each call.' },
        { title: 'Decide the right behaviour', text: 'What should the average of no scores be: 0, None, or an error? Ask "the product owner" (your mentor). That is the real root cause: a missing requirement.' },
        { title: 'Fix it and add a test', code: 'def test_average_of_nothing_is_none():\n    assert average([]) is None' },
      ],
      checkpoints: ['You used the Variables panel, not print()', 'You wrote down why it failed in one sentence'],
    },
  },

  'root-cause': {
    useCases: [
      ['Orders sometimes have a total of 0', 'Reproduce with the failing order\'s data, find the step where the total becomes 0, find why (a discount applied twice), fix and test.'],
      ['The nightly job started failing last week', '`git bisect` across last week\'s commits finds the commit that broke it in a few steps.'],
      ['A production incident', 'Restore service first (roll back), then find the root cause calmly and write a blameless postmortem.'],
    ],
    guide: [
      { title: 'Write the bug down', text: 'Steps to reproduce, expected result, actual result, environment (browser, version, user, data).' },
      { title: 'Reproduce it locally or in a test', text: 'Best of all: a failing automated test. It proves the bug and later proves the fix.' },
      { title: 'Collect evidence', text: 'Logs, stack trace, the request and response, database rows, recent deploys.' },
      { title: 'One hypothesis, one experiment', text: 'Write "I think X because Y. If true, then Z will happen when I do W." Then do W.' },
      { title: 'Binary search when stuck', text: 'For "which commit broke it", let Git do it:', code: 'git bisect start\ngit bisect bad              # current commit is broken\ngit bisect good v1.4.0      # this one worked\n# test, then mark each step good or bad until Git names the commit\ngit bisect reset' },
      { title: 'Fix, test, explain', text: 'Fix the cause, keep the failing test (now passing), and write the 5 whys in the pull request.' },
    ],
    commands: [
      ['git bisect run npm test', 'Let Git run the tests at each step and find the breaking commit by itself.'],
      ['git log --since="1 week ago" --oneline', 'What changed recently.'],
      ['git blame -L 40,60 src/orders.py', 'Who last changed these lines, and in which commit.'],
      ['diff <(cmd1) <(cmd2)', 'Compare the output of a working and a failing run.'],
    ],
    libraries: [
      ['[Google SRE book](https://sre.google/sre-book/table-of-contents/)', 'Incident response and postmortems.'],
      ['[git bisect docs](https://git-scm.com/docs/git-bisect)', 'Including `bisect run` for automation.'],
    ],
    verify: [
      'The test that reproduced the bug fails without the fix and passes with it.',
      'You can explain the chain of cause and effect from the root cause to the symptom.',
      'You checked for the same bug pattern elsewhere in the code.',
    ],
    rootCause: [
      'Symptom: totals are 0. Why? discount is 100%. Why? applied twice. Why? retry after timeout. Why? the endpoint is not idempotent. Root cause: missing idempotency. Fix that, not the total.',
    ],
    explain: [
      'What is the difference between a symptom, a trigger and a root cause?',
      'Why write the failing test before the fix?',
      'What does "blameless" mean in a postmortem, and why does it matter?',
    ],
    workshop: {
      title: 'Find the breaking commit with git bisect',
      duration: '30 min',
      goal: 'Use binary search on history instead of reading every commit.',
      prerequisites: ['Git and Node.js installed'],
      steps: [
        { title: 'Build a history with a hidden bug', text: 'A partner picks a secret number N between 1 and 40 and runs this (bash or Git Bash). From commit N on, `add` is broken.', code: 'mkdir bisect-lab && cd bisect-lab && git init\nN=27\nfor i in $(seq 1 40); do\n  op="+"; [ "$i" -ge "$N" ] && op="-"\n  echo "export const add = (a, b) => a $op b; // v$i" > add.mjs\n  git add . && git commit -qm "v$i"\ndone' },
        { title: 'Write the check', code: "echo \"import { add } from './add.mjs'; process.exit(add(2, 2) === 4 ? 0 : 1);\" > check.mjs" },
        { title: 'Let Git find it', code: 'git bisect start HEAD $(git rev-list --max-parents=0 HEAD)\ngit bisect run node check.mjs\ngit bisect reset' },
      ],
      checkpoints: ['Git named the planted commit', 'You can say how many steps it took and why (log2 of the number of commits)'],
    },
  },

  'finding-docs': {
    useCases: [
      ['You need to parse dates in Python', 'Check the standard library first (`datetime`), then compare well-known packages on PyPI before adding one.'],
      ['An upgrade broke the build', 'Read the release notes between your old and new version for "breaking changes" and the migration guide.'],
      ['An error from a library', 'Search the library\'s GitHub issues for the exact message, including closed issues.'],
    ],
    guide: [
      { title: 'Find the version you use', code: 'npm ls react\nuv pip show fastapi        # or: pip show fastapi\n./mvnw dependency:tree | grep spring-boot' },
      { title: 'Open the docs for that version', text: 'Most docs sites have a version selector. On GitHub, switch the branch dropdown to your version tag to read the README of that release.' },
      { title: 'Read the registry page', code: 'npm view react versions --json | tail -5\nnpm view react repository.url\npip index versions fastapi' },
      { title: 'Check health before adding', text: 'Open the repository: last release date, open issues, contributors, licence. Check deps.dev for known vulnerabilities.' },
      { title: 'Read the tests', text: 'In the library repo, search the tests folder for the function you need. Tests are working examples.' },
    ],
    commands: [
      ['npm view <pkg>', 'Versions, licence, repository, maintainers.'],
      ['npm outdated / uv tree --outdated / ./mvnw versions:display-dependency-updates', 'What can be upgraded.'],
      ['npm docs <pkg> / npm repo <pkg>', 'Open the package\'s docs or repository in the browser.'],
      ['python -m pydoc <module>', 'Built-in documentation for a Python module.'],
    ],
    libraries: [
      ['[npm](https://www.npmjs.com/), [PyPI](https://pypi.org/), [Maven Central](https://central.sonatype.com/)', 'The registries.'],
      ['[deps.dev](https://deps.dev/)', 'Dependencies, licences and advisories for npm, PyPI and Maven packages.'],
      ['[DevDocs](https://devdocs.io/)', 'Many official docs, searchable and offline.'],
    ],
    verify: [
      'You can name the version of each library your change touches.',
      'Every new dependency is in the pull request description with a one-line reason.',
    ],
    rootCause: [
      'If behaviour differs from a tutorial, compare versions first: it is the most common cause.',
    ],
    explain: [
      'What do the three numbers in semantic versioning mean, and what does `^1.4.0` allow?',
      'Why do we commit a lockfile?',
    ],
    workshop: {
      title: 'Evaluate a library like a senior',
      duration: '20 min',
      goal: 'Make a written recommendation instead of picking the first search result.',
      steps: [
        { title: 'Pick a need', text: 'For example "format dates in the browser". Find three candidate libraries.' },
        { title: 'Fill a table', text: 'For each: latest version and date, weekly downloads, licence, open issues, bundle size (bundlephobia.com), known advisories (deps.dev).' },
        { title: 'Check the platform', text: 'Can the built-in `Intl.DateTimeFormat` do it with no dependency?' },
        { title: 'Recommend', text: 'Write three sentences: choice, why, and the risk. Review it with your mentor.' },
      ],
      checkpoints: ['Your table has sources for every number', 'You considered "no library"'],
    },
  },

  'ai-assist': {
    useCases: [
      ['Understanding a legacy module', 'Ask the AI to explain it, then confirm by reading the code paths it mentions and running the tests.'],
      ['Writing tests for a function', 'Let the AI draft cases; you add the edge cases from the requirement and check each assertion is meaningful.'],
      ['Stuck on an error', 'Paste the error (without secrets) and ask for possible causes, then test each hypothesis yourself.'],
    ],
    guide: [
      { title: 'Write the requirement first', text: 'In your own words: inputs, outputs, edge cases. This is what you will check the AI against.' },
      { title: 'Ask for small pieces', text: 'One function or one test file at a time. Large generated changes are hard to review.' },
      { title: 'Read every line', text: 'If you do not understand a line, look it up in the docs or ask your mentor, not just the AI again.' },
      { title: 'Verify', code: 'npm run lint && npm run typecheck && npm test\n# then run the app and try the feature by hand' },
      { title: 'Explain it in the pull request', text: 'Describe the approach in your words. Mention which parts were AI-assisted if your team asks for it.' },
    ],
    commands: [
      ['git diff --stat', 'Check the size of an AI-generated change before reviewing it.'],
      ['npm view <pkg> / pip index versions <pkg>', 'Confirm a suggested package really exists, and how old it is.'],
    ],
    libraries: [
      ['Your company\'s approved AI tools list', 'Only use approved tools with company code.'],
      ['[OWASP LLM Top 10](https://genai.owasp.org/llm-top-10/)', 'Risks of AI features and AI agents.'],
    ],
    verify: [
      'At least one test written by you from the requirement.',
      'You can walk a reviewer through the change without notes.',
    ],
    rootCause: [
      'When AI-written code is wrong, find which assumption it made (version, data shape, missing requirement) and add that to your prompt or to the tests.',
    ],
    explain: [
      'Why can an AI suggest a package name that does not exist, and why is that a security risk?',
      'Which checks would catch an AI-introduced bug before production?',
    ],
    workshop: {
      title: 'Spot the AI mistakes',
      duration: '30 min',
      goal: 'Review generated code critically.',
      steps: [
        { title: 'Get a draft', text: 'Ask an approved AI tool: "Write a Python function that validates a Singapore postal code and a test for it."' },
        { title: 'Review it', text: 'Check: does it match the real rule (6 digits)? Does it accept spaces or letters? Are the tests only the happy path?' },
        { title: 'Break it', text: 'Write three inputs the AI did not test (empty string, `None`, `"12345a"`) as tests. Run them.' },
        { title: 'Fix and explain', text: 'Fix the function yourself and write two sentences on what the AI missed and why.' },
      ],
      checkpoints: ['You found at least one gap', 'All tests pass and you wrote at least three of them'],
    },
  },

  'api-fundamentals': {
    useCases: [
      ['A mobile app lists orders', '`GET /orders?status=open&page=2` returns a page of orders and a link or cursor to the next page.'],
      ['Checkout', '`POST /payments` with an `Idempotency-Key` header so a retry does not charge twice.'],
      ['A partner integration', 'Share the OpenAPI document; the partner generates a client and tests against your sandbox.'],
    ],
    guide: [
      { title: 'Describe the endpoint first', text: 'Resource, method, request body, responses and errors, written in OpenAPI and reviewed.', code: 'paths:\n  /items:\n    post:\n      requestBody:\n        content:\n          application/json:\n            schema: { $ref: "#/components/schemas/Item" }\n      responses:\n        "201": { description: Created }\n        "422": { description: Invalid input }' },
      { title: 'Call an API from the terminal', code: 'curl -i https://api.example.com/items\ncurl -i -X POST https://api.example.com/items \\\n  -H "Content-Type: application/json" \\\n  -H "Authorization: Bearer $TOKEN" \\\n  -d \'{"name":"pen","price":1.5}\'' },
      { title: 'Return the right status codes', text: '200 OK, 201 Created, 204 No Content, 400 Bad Request, 401 not signed in, 403 not allowed, 404 Not Found, 409 Conflict, 422 validation failed, 429 too many requests, 500 bug.' },
      { title: 'Add a request id', text: 'Generate one per request (or accept `X-Request-Id`), put it in every log line and return it in the response so support can find the logs.' },
      { title: 'Add health endpoints', text: '`/health/live` (the process runs) and `/health/ready` (it can serve: database reachable).' },
    ],
    commands: [
      ['curl -i <url>', 'See status, headers and body.'],
      ['curl -s <url> | jq .', 'Pretty-print JSON.'],
      ['http POST :8000/items name=pen price:=1.5', 'HTTPie: friendlier curl.'],
    ],
    libraries: [
      ['[OpenAPI specification](https://spec.openapis.org/oas/latest.html)', 'The contract format.'],
      ['[Swagger Editor](https://editor.swagger.io/)', 'Write and preview OpenAPI in the browser.'],
      ['[RFC 9457 Problem Details](https://www.rfc-editor.org/rfc/rfc9457)', 'A standard error body.'],
    ],
    verify: [
      'Each endpoint has tests for success, invalid input, not signed in, and not allowed.',
      'The live OpenAPI document matches the implementation (generate it or test against it).',
    ],
    rootCause: [
      'For a failing call, compare the exact request (method, URL, headers, body) with the contract, then check the server log by request id.',
    ],
    explain: [
      'Which HTTP methods are idempotent, and why does that matter for retries?',
      'When do you return 400 vs 422?',
      'Why should services be stateless?',
    ],
  },
};
