export default {
  id: 'foundations',
  label: 'Foundations',
  icon: 'graduation',
  summary: 'Start here. The everyday skills every developer needs before any framework: Git and the terminal, reading errors, finding the root cause, finding library information, and working with AI without depending on it.',
  modules: [
    {
      id: 'toolkit',
      title: 'Your toolkit: Git, terminal and IDE',
      tags: ['Git', 'Terminal', 'VS Code', 'IntelliJ'],
      summary: 'The tools you will use every hour. Being fluent here makes everything else faster.',
      sections: [
        { heading: 'What to be comfortable with', items: [
          '**Terminal**: move around (`cd`, `ls`/`dir`), read files (`cat`, `less`), search (`grep`/`rg`, `find`), and read a command\'s `--help`.',
          '**Git**: clone, branch, commit, pull, push, open a pull request, resolve a merge conflict, and undo safely.',
          '**IDE**: VS Code (frontend, Python) or IntelliJ IDEA (Java). Learn go to definition, find usages, rename symbol, the debugger and the built-in terminal.',
        ] },
        { heading: 'Team habits', items: [
          'One branch per change, named after the ticket (`feat/ABC-123-login-form`).',
          'Small commits with clear messages that say **why**, for example Conventional Commits (`fix: handle empty cart`).',
          'Pull before you start, and merge or rebase `main` often so conflicts stay small.',
          'Never commit secrets, build output or `node_modules`; check `git status` before every commit.',
        ] },
      ],
      links: [
        { label: 'Pro Git book (free)', url: 'https://git-scm.com/book/en/v2' },
        { label: 'GitHub: about pull requests', url: 'https://docs.github.com/en/pull-requests/collaborating-with-pull-requests/proposing-changes-to-your-work-with-pull-requests/about-pull-requests' },
        { label: 'Conventional Commits', url: 'https://www.conventionalcommits.org/en/v1.0.0/' },
        { label: 'VS Code docs', url: 'https://code.visualstudio.com/docs' },
        { label: 'IntelliJ IDEA docs', url: 'https://www.jetbrains.com/help/idea/getting-started.html' },
      ],
      notes: [
        '`git push --force` on a shared branch rewrites history for everyone. Use `--force-with-lease`, and only on your own branch.',
        '`git reset --hard` and `git clean -fd` delete uncommitted work for good. Run `git stash` first if unsure.',
        'Windows and macOS file systems ignore case; Linux (and CI) does not. `Button.tsx` and `button.tsx` are different files there.',
      ],
      troubleshooting: [
        ['"Your branch has diverged"', 'Someone pushed while you committed. Run `git pull --rebase` (or `git pull` to merge), fix any conflicts, then push.'],
        ['Merge conflict markers (`<<<<<<<`) in a file', 'Open the file, keep the right lines from both sides, delete the markers, run the tests, then `git add` and continue.'],
        ['Committed to the wrong branch (not pushed yet)', '`git branch my-fix` keeps the commit on a new branch; then on the wrong branch run `git reset --hard origin/main`.'],
        ['"Permission denied (publickey)"', 'Your SSH key is not added to GitHub, or the remote uses another URL. Check `git remote -v` and `ssh -T git@github.com`.'],
      ],
      video: { id: 'hwP7WQkmECE', title: 'Git Explained in 100 Seconds', channel: 'Fireship' },
      visual: { kind: 'flow', caption: 'The everyday Git flow', steps: [
        { label: 'git pull', note: 'start from latest main' },
        { label: 'git switch -c feat/…', note: 'your branch' },
        { label: 'edit + test' },
        { label: 'git add + commit', note: 'small, clear message' },
        { label: 'git push', note: 'open a pull request' },
        { label: 'review + CI', tone: 'gate' },
        { label: 'merge', tone: 'ok' },
      ] },
    },
    {
      id: 'reading-errors',
      title: 'Reading errors, logs and stack traces',
      tags: ['Stack traces', 'Logs', 'Debugger'],
      summary: 'Most bugs explain themselves if you read the whole error. This is the single most useful debugging skill.',
      sections: [
        { heading: 'How to read a stack trace', steps: true, items: [
          'Find the **error type and message**: the last line in Python, the first line in Java and JavaScript.',
          'Find the **first frame in your own code** (skip framework and library frames). Start looking there.',
          'Look for **"Caused by"** (Java) or **"During handling of the above exception"** (Python): the innermost cause is often the real one.',
          'Search the exact message in quotes, without your own values (ids, paths).',
        ] },
        { heading: 'Where errors hide', rows: [
          ['Browser', 'DevTools **Console** (JavaScript errors) and **Network** tab (failed requests, status codes, response bodies).'],
          ['Backend', 'The service log: `docker logs`, `kubectl logs`, CloudWatch. Search by the request id.'],
          ['CI', 'The failing step\'s log. Scroll up from the red line to the first error; later errors are often consequences.'],
          ['Tests', 'The assertion diff: **expected** vs **actual** tells you exactly what differs.'],
        ] },
      ],
      links: [
        { label: 'Chrome DevTools', url: 'https://developer.chrome.com/docs/devtools' },
        { label: 'Python: errors and exceptions', url: 'https://docs.python.org/3/tutorial/errors.html' },
        { label: 'Java: exceptions (dev.java)', url: 'https://dev.java/learn/exceptions/' },
        { label: 'VS Code debugging', url: 'https://code.visualstudio.com/docs/debugtest/debugging' },
      ],
      notes: [
        'A log line without context is useless. Log what happened with ids, never secrets or personal data.',
        'The first error is usually the real one; the next fifty are its consequences.',
      ],
      troubleshooting: [
        ['The message is generic ("Something went wrong")', 'Search the code for that text to find where it is produced, then log or debug the real exception there.'],
        ['No error, but the result is wrong', 'Breakpoint or log the inputs and outputs of each step until you find the first step whose output is wrong.'],
        ['It only fails in CI or production', 'Compare environments: versions, env variables, data, time zone, OS. Reproduce with the same container image.'],
      ],
      visual: { kind: 'terminal', caption: 'Read from the error up to your own code', lines: [
        'Traceback (most recent call last):',
        '  File ".../site-packages/fastapi/routing.py", line 301, in app      <- framework',
        '  File "app/orders.py", line 42, in create_order                    <- YOUR CODE: start here',
        '    total = sum(i.price for i in cart.items)',
        "AttributeError: 'NoneType' object has no attribute 'items'           <- read this first",
      ] },
    },
    {
      id: 'root-cause',
      title: 'Finding the root cause',
      tags: ['Debugging', '5 whys', 'git bisect'],
      summary: 'Fixing the symptom makes the bug come back. A repeatable method finds the real cause and lets you explain it to the team.',
      sections: [
        { heading: 'The method', steps: true, items: [
          '**Reproduce** it reliably. Write down the exact steps, input and environment. A bug you cannot reproduce, you cannot confirm fixed.',
          '**Observe**: collect the error, logs, request and data. Do not guess yet.',
          '**Form one hypothesis** that explains all the evidence ("the cart is null when the user is a guest").',
          '**Test it** with the smallest experiment: a breakpoint, a log line, a unit test, or changing one variable.',
          '**Narrow down**: halve the search space. Comment out half, binary-search the input, or find the breaking commit with `git bisect`.',
          '**Fix the cause**, not the symptom, and add a test that failed before and passes now.',
          '**Ask "why" five times** to find the process gap (missing validation, missing test) and fix that too.',
        ] },
        { heading: 'Write it up', items: [
          'In the pull request: **what happened**, **why** (the root cause), **the fix**, **how you verified it**, and **how we stop it happening again**.',
          'If you cannot explain why the fix works, you have not found the root cause yet.',
        ] },
      ],
      links: [
        { label: 'git bisect', url: 'https://git-scm.com/docs/git-bisect' },
        { label: 'Five whys (Atlassian)', url: 'https://www.atlassian.com/team-playbook/plays/5-whys' },
        { label: 'Google SRE: postmortem culture', url: 'https://sre.google/sre-book/postmortem-culture/' },
      ],
      notes: [
        'Change one thing at a time. With two changes at once you will not know which one mattered.',
        'Write down what you tried and what happened. It saves hours and makes asking for help easy.',
        'Ask for help after 30 to 60 minutes stuck, with your notes. That is a strength, not a weakness.',
      ],
      troubleshooting: [
        ['The bug disappears when you add logging or a debugger', 'Suspect timing: race conditions, async code, caching. Log timestamps and request ids instead of pausing.'],
        ['The fix works but nobody knows why', 'Revert it and confirm the bug comes back. If it does not, the fix is a coincidence.'],
        ['It started failing and "nobody changed anything"', 'Something did: a dependency version, data, a clock, a certificate, a config. Check deploy history and lockfile diffs, or run `git bisect`.'],
      ],
      visual: { kind: 'flow', caption: 'A debugging loop you can explain', steps: [
        { label: 'Reproduce' },
        { label: 'Observe', note: 'errors, logs, data' },
        { label: 'Hypothesis', note: 'one explanation' },
        { label: 'Experiment', note: 'smallest test', tone: 'gate' },
        { label: 'Narrow down', note: 'halve the space' },
        { label: 'Fix cause + test', tone: 'ok' },
      ] },
    },
    {
      id: 'finding-docs',
      title: 'Finding library information',
      tags: ['Docs', 'npm', 'PyPI', 'Maven Central', 'Changelogs'],
      summary: 'Knowing where to look is faster than asking an AI and safer than copying from a random blog.',
      sections: [
        { heading: 'Where to look, in order', steps: true, items: [
          '**Official docs** for the exact version you use (check `package.json`, `pyproject.toml` or `pom.xml`).',
          '**The registry page**: npm, PyPI or Maven Central shows the latest version, licence, release date and repository.',
          '**Changelog and release notes** (GitHub Releases, `CHANGELOG.md`) when upgrading: look for "Breaking changes".',
          '**The source and its tests** on GitHub: the tests show how the authors expect the API to be used.',
          '**GitHub issues** for your exact error message (search closed issues too).',
          '**Stack Overflow** and blogs last; check the date and the version they target.',
        ] },
        { heading: 'Choosing a new library', rows: [
          ['Maintained?', 'Recent releases and commits, issues answered, more than one maintainer.'],
          ['Trusted?', 'Downloads, dependents, used by known projects; OpenSSF Scorecard.'],
          ['Licence', 'MIT, Apache-2.0 and BSD are usually fine; check company policy for GPL and AGPL.'],
          ['Security', 'Open advisories on the registry or deps.dev, and how fast past issues were fixed.'],
          ['Need it at all?', 'Ten lines of your own code can beat a dependency.'],
        ] },
      ],
      links: [
        { label: 'npm registry', url: 'https://www.npmjs.com/' },
        { label: 'PyPI', url: 'https://pypi.org/' },
        { label: 'Maven Central', url: 'https://central.sonatype.com/' },
        { label: 'deps.dev', url: 'https://deps.dev/' },
        { label: 'DevDocs', url: 'https://devdocs.io/' },
        { label: 'OpenSSF Scorecard', url: 'https://scorecard.dev/' },
      ],
      notes: [
        'Always match docs to your version. A tutorial for Next.js 13 or Spring Boot 2 can be badly wrong today.',
        'Check a package name carefully before installing: typosquatted names (`reqeusts`) carry malware.',
      ],
      troubleshooting: [
        ['An example from the docs does not compile', 'You are on another major version. Use the version selector on the docs site, or read the docs at your version\'s Git tag.'],
        ['Two libraries need different versions of a third', 'Read the dependency tree (`npm ls <pkg>`, `uv tree`, `./mvnw dependency:tree`) and upgrade the one that lags, or pin with overrides.'],
      ],
      visual: { kind: 'layers', caption: 'Trust sources in this order', layers: [
        { label: '1. Official', items: ['docs for your version', 'release notes'] },
        { label: '2. Source', items: ['registry page', 'GitHub repo + tests', 'issues'] },
        { label: '3. Community', items: ['Stack Overflow', 'blogs (check the date)'] },
        { label: '4. AI', items: ['a starting point you must verify'] },
      ] },
    },
    {
      id: 'ai-assist',
      title: 'Working with AI, not depending on it',
      tags: ['AI coding agents', 'Code review', 'Verification'],
      summary: 'AI tools write code fast. You are still responsible for every line: you must understand it, test it and explain it.',
      sections: [
        { heading: 'Good uses', items: [
          'Explaining unfamiliar code or an error, then **checking** the explanation against the docs.',
          'Drafting tests, boilerplate and refactors that you then read line by line.',
          'Rubber-ducking: describing the problem often shows you the answer.',
        ] },
        { heading: 'Rules for the team', items: [
          'Never commit code you cannot explain. In review, "the AI wrote it" is not an answer.',
          'Run it: tests, linter, type checker and the app itself. AI-written code often compiles and is still wrong.',
          'Check that every library and API it suggests exists at your version. AI tools invent package names, and attackers register them.',
          'Never paste secrets, customer data or private code into a tool your company has not approved.',
          'Learn the fundamentals in this guide first: when the AI is wrong, you need to notice.',
        ] },
      ],
      links: [
        { label: 'OWASP Top 10 for LLM applications', url: 'https://genai.owasp.org/llm-top-10/' },
        { label: 'GitHub Copilot: responsible use', url: 'https://docs.github.com/en/copilot/responsible-use' },
      ],
      notes: [
        'Confident is not correct. AI answers sound equally sure when they are wrong.',
        'Text an agent reads (issues, web pages, files) is untrusted and can carry prompt injection. See the AI security tab.',
      ],
      troubleshooting: [
        ['AI-written code passes its tests but breaks in production', 'The tests were generated too and test the wrong thing. Write at least one test yourself from the requirement, not from the code.'],
        ['A package the AI suggested looks odd', 'Check the registry page: age, downloads, repository. If it is new or unlinked, remove it and rotate secrets on that machine.'],
      ],
      visual: { kind: 'flow', caption: 'The loop for AI-assisted changes', steps: [
        { label: 'You define the task' },
        { label: 'AI drafts' },
        { label: 'You read every line', tone: 'gate' },
        { label: 'Tests + linters + run it', tone: 'gate' },
        { label: 'You can explain it', tone: 'warn' },
        { label: 'Commit', tone: 'ok' },
      ] },
    },
  {
      id: "api-fundamentals",
      title: "API and service fundamentals",
      tags: ["REST", "OpenAPI", "12-factor", "Observability"],
      summary: "What every backend service needs, whatever the language.",
      sections: [
        {
          heading: "Design the contract first",
          items: [
            "Describe the API in **OpenAPI** and review it before coding. Generate clients and docs from it.",
            "Use HTTP properly: nouns for resources, the right verbs and status codes (`201` on create, `404`, `409`, `422`), and one consistent error body.",
            "Make writes **idempotent** where clients may retry (an `Idempotency-Key` header or a natural key).",
            "Version breaking changes and paginate every list endpoint.",
          ],
        },
        {
          heading: "Run it like a service",
          rows: [
            [
              "Configuration",
              "Read config from the environment, never from code (the twelve-factor app). Secrets come from a secret store.",
            ],
            [
              "Statelessness",
              "Keep no session state in process memory, so any instance can serve any request and you can scale out.",
            ],
            [
              "Health",
              "Expose a liveness and a readiness endpoint for the load balancer and Kubernetes.",
            ],
            [
              "Observability",
              "Structured (JSON) logs with a request id, metrics, and traces with OpenTelemetry.",
            ],
            [
              "Database changes",
              "Versioned migrations (Alembic, Flyway or Liquibase) that run in the pipeline, never by hand.",
            ],
          ],
        },
      ],
      links: [
        {
          label: "OpenAPI specification",
          url: "https://spec.openapis.org/oas/latest.html",
        },
        {
          label: "The twelve-factor app",
          url: "https://12factor.net/",
        },
        {
          label: "OpenTelemetry docs",
          url: "https://opentelemetry.io/docs/",
        },
        {
          label: "HTTP status codes (MDN)",
          url: "https://developer.mozilla.org/en-US/docs/Web/HTTP/Status",
        },
      ],
      notes: [
        "Never return stack traces or SQL errors to clients; log them with a request id and return a generic message.",
        "Time zones: store and send timestamps in UTC (ISO 8601), convert only for display.",
        "Money: use decimal types or integer cents, never floating point.",
      ],
      troubleshooting: [
        [
          "Clients see random 502/504 errors",
          "Check the load balancer timeout against slow endpoints, and the health check path and timing.",
        ],
        [
          "Duplicate records after retries",
          "Make the write idempotent (idempotency key or unique constraint).",
        ],
        [
          "Slow list endpoint",
          "Add pagination and an index for the filter and sort columns; look for N+1 queries in the logs.",
        ],
      ],
      video: {
        id: "-MTSQjw5DrM",
        title: "RESTful APIs in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "Life of an API request",
        steps: [
          {
            label: "Client",
            note: "HTTPS + token",
          },
          {
            label: "Load balancer",
            note: "TLS, routing",
          },
          {
            label: "Service",
            note: "auth, validation, logic",
          },
          {
            label: "Database",
            note: "migrations, indexes",
          },
          {
            label: "Response",
            note: "status code + JSON + request id",
            tone: "ok",
          },
        ],
      },
    },
  ],
};
