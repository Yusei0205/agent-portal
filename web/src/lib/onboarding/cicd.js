export default {
  id: 'cicd',
  label: 'CI/CD',
  icon: 'workflow',
  summary: 'Automating the path from commit to production: automated tests, SonarQube quality gates, security scans and human approval before release.',
  modules: [
    {
      id: "pipeline",
      title: "Anatomy of a pipeline",
      tags: ["CI", "CD", "Trunk-based"],
      summary: "Continuous integration proves every change works; continuous delivery makes every green build releasable.",
      sections: [
        {
          heading: "A typical pipeline",
          steps: true,
          items: [
            "**Pull request opened**: lint, type check, unit tests and build run on every push.",
            "**Quality gate**: SonarQube analyses the change (coverage, bugs, smells, duplication, security hotspots) and fails the pipeline if the gate fails.",
            "**Security scans**: dependency audit, secret scan and static analysis (SAST).",
            "**Code review**: at least one human approves, and required checks must be green before merge.",
            "**Merge to main**: build the artifact once (a container image tagged with the commit SHA) and push it to a registry.",
            "**Deploy to staging** automatically, run integration and end-to-end tests there.",
            "**Human approval gate**: a named approver releases to production.",
            "**Deploy to production** with a safe strategy (rolling, blue/green or canary) and watch health checks; roll back automatically on failure.",
          ],
        },
        {
          heading: "Principles",
          items: [
            "**Build once, promote the same artifact** through every environment. Never rebuild for production.",
            "Keep the main branch always releasable; merge small changes often (trunk-based development).",
            "Keep the PR pipeline fast (aim for under ten minutes); move slow suites to after merge or run them in parallel.",
            "Measure delivery with the **DORA metrics**: deployment frequency, lead time for changes, change failure rate and time to recover.",
          ],
        },
      ],
      links: [
        {
          label: "GitHub Actions docs",
          url: "https://docs.github.com/en/actions",
        },
        {
          label: "GitLab CI/CD docs",
          url: "https://docs.gitlab.com/ci/",
        },
        {
          label: "Jenkins pipeline",
          url: "https://www.jenkins.io/doc/book/pipeline/",
        },
        {
          label: "DORA metrics",
          url: "https://dora.dev/guides/dora-metrics-four-keys/",
        },
        {
          label: "Trunk-based development",
          url: "https://trunkbaseddevelopment.com/",
        },
      ],
      notes: [
        "Cache dependencies (`actions/setup-node` cache, `~/.m2`, `~/.cache/uv`) keyed on the lockfile; it often halves pipeline time.",
        "Cancel superseded runs on the same branch with `concurrency: { group: ..., cancel-in-progress: true }`.",
        "Production deploys should never run with `cancel-in-progress`: a half-cancelled deploy is worse than a slow one.",
      ],
      troubleshooting: [
        [
          "Pipeline did not run on a pull request",
          "Check the `on:` triggers and path filters, and that Actions is enabled for the repository.",
        ],
        [
          "Pipeline is slow",
          "Add caching, split jobs to run in parallel, run only affected tests on PRs and the full suite on main.",
        ],
        [
          "Green on the branch, red after merge",
          "The branch was out of date. Require branches to be up to date before merging, or use a merge queue.",
        ],
      ],
      video: {
        id: "scEDHsr3APg",
        title: "DevOps CI/CD Explained in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "From commit to production",
        steps: [
          {
            label: "Commit / PR",
          },
          {
            label: "Lint + unit tests",
            tone: "ok",
          },
          {
            label: "SonarQube gate",
            tone: "gate",
          },
          {
            label: "Security scans",
            tone: "gate",
          },
          {
            label: "Code review",
            note: "human",
            tone: "warn",
          },
          {
            label: "Build image",
          },
          {
            label: "Staging + E2E",
            tone: "ok",
          },
          {
            label: "Release approval",
            note: "human",
            tone: "warn",
          },
          {
            label: "Production",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "unit-tests",
      title: "Automated tests in the pipeline",
      tags: ["Unit", "Integration", "E2E", "Coverage"],
      summary: "Tests are what let you merge and deploy without fear. Make them fast, reliable and required.",
      sections: [
        {
          heading: "The test pyramid",
          rows: [
            ["Unit", "Many, fast, no network: Vitest or Jest, pytest, JUnit. Run on every push."],
            [
              "Integration",
              "Real database or queue in a container (Testcontainers, Docker Compose services in CI).",
            ],
            [
              "End to end",
              "A few key user journeys through the real UI with Playwright, against staging or a preview environment.",
            ],
          ],
        },
        {
          heading: "Rules that keep a suite healthy",
          items: [
            "Make the test job a **required status check** so nothing merges red.",
            "Publish coverage reports (JaCoCo XML, `coverage.xml`, `lcov.info`) so SonarQube can gate on coverage of **new code**.",
            "Treat a flaky test as a bug: fix it or quarantine it with a ticket, never retry until green.",
            "Stub external services (payment, email, AWS) in unit tests; no test should depend on the internet.",
          ],
        },
      ],
      code: {
        label: "GitHub Actions: tests on every pull request",
        text: `name: ci
  on: [pull_request]
  jobs:
    test:
      runs-on: ubuntu-latest
      steps:
        - uses: actions/checkout@v4
        - uses: actions/setup-node@v4
          with: { node-version: 22, cache: npm }
        - run: npm ci
        - run: npm run lint && npm run typecheck
        - run: npm test -- --coverage`,
      },
      links: [
        {
          label: "Building and testing in GitHub Actions",
          url: "https://docs.github.com/en/actions/use-cases-and-examples/building-and-testing",
        },
        {
          label: "Required status checks",
          url: "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches",
        },
        {
          label: "Testcontainers",
          url: "https://testcontainers.com/",
        },
        {
          label: "Playwright CI guide",
          url: "https://playwright.dev/docs/ci",
        },
      ],
      notes: [
        "A test that sleeps or depends on the clock is a future flaky test. Inject the clock and wait for conditions, not time.",
        "Coverage is a floor, not a goal: 80% coverage of trivial getters says less than good tests of the risky paths.",
        "Run tests in a random order now and then to catch hidden dependencies between them.",
      ],
      troubleshooting: [
        [
          "Passes locally, fails in CI",
          "Different time zone, locale, OS (path case, line endings), missing env variable, or a test that needs the network. Reproduce with the CI image.",
        ],
        [
          "Flaky end-to-end test",
          "Wait for elements and responses with the framework's auto-waiting (Playwright locators), not fixed timeouts; isolate test data per test.",
        ],
        [
          "Coverage report missing in SonarQube",
          "The report path does not match the property (`sonar.javascript.lcov.reportPaths`, `sonar.python.coverage.reportPaths`, `sonar.coverage.jacoco.xmlReportPaths`) or tests ran after the scan.",
        ],
      ],
      video: {
        id: "Jv2uxzhPFl4",
        title: "Test-Driven Development // Fun TDD Introduction with JavaScript",
        channel: "Fireship",
      },
      visual: {
        kind: "layers",
        caption: "The test pyramid",
        layers: [
          {
            label: "E2E (few)",
            items: ["Playwright: sign up, checkout"],
          },
          {
            label: "Integration (some)",
            items: ["API + real DB in Testcontainers"],
          },
          {
            label: "Unit (many)",
            items: ["Vitest", "pytest", "JUnit", "milliseconds each"],
          },
        ],
      },
    },
    {
      id: "sonarqube",
      title: "SonarQube quality gates",
      tags: ["SonarQube", "Static analysis", "Clean as You Code"],
      summary: "SonarQube analyses every change and blocks the merge when it does not meet the quality gate.",
      sections: [
        {
          heading: "How it works",
          items: [
            "A **scanner** runs in the pipeline and sends the analysis (and your coverage report) to SonarQube Server or SonarQube Cloud.",
            "A **quality gate** is a set of conditions. The built-in **Sonar way** gate checks **new code** only: no new issues, all new security hotspots reviewed, enough coverage (80% by default) and little duplication (3% by default) on the lines you changed.",
            "Focusing on new code (\"Clean as You Code\") means legacy code gets better with every change without blocking the team on old debt.",
            "Pull request decoration shows the result on the PR; make the gate a required check.",
          ],
        },
        {
          heading: "Setting it up",
          steps: true,
          items: [
            "Create the project in SonarQube and a token; store it as a CI secret (`SONAR_TOKEN`) with the server URL (`SONAR_HOST_URL`).",
            "Generate coverage in your test step (JaCoCo, `pytest --cov --cov-report=xml`, `vitest --coverage`).",
            "Run the scanner: the Maven or Gradle plugin for Java, the SonarQube scan action or CLI for everything else.",
            "Wait for the gate (`sonar.qualitygate.wait=true`) so the job fails when the gate fails.",
          ],
        },
      ],
      code: {
        label: "GitHub Actions: scan and wait for the gate",
        text: `      - uses: SonarSource/sonarqube-scan-action@v6
          env:
            SONAR_TOKEN: \${{ secrets.SONAR_TOKEN }}
            SONAR_HOST_URL: \${{ vars.SONAR_HOST_URL }}
          with:
            args: >
              -Dsonar.projectKey=my-service
              -Dsonar.qualitygate.wait=true`,
      },
      links: [
        {
          label: "SonarQube Server docs",
          url: "https://docs.sonarsource.com/sonarqube-server/",
        },
        {
          label: "SonarQube Cloud docs",
          url: "https://docs.sonarsource.com/sonarqube-cloud/",
        },
        {
          label: "SonarQube scan action",
          url: "https://github.com/SonarSource/sonarqube-scan-action",
        },
        {
          label: "Quality gate action",
          url: "https://github.com/SonarSource/sonarqube-quality-gate-action",
        },
      ],
      notes: [
        "The gate judges **new code**. Set the new code definition (previous version, number of days or reference branch) to match how you release.",
        "Security hotspots are not bugs: a person must review each one and mark it safe or fixed for the gate to pass.",
        "Do not lower the gate to get green. Fix the code, or change the gate for everyone through a team decision.",
      ],
      troubleshooting: [
        [
          "Coverage shows 0%",
          "The scanner did not find the coverage report: run tests with coverage before the scan and check the report path property.",
        ],
        [
          "Gate fails on code you did not touch",
          "The new code period is wrong, or the PR is compared to an old base. Check the project's new code definition and the target branch.",
        ],
        [
          "Scanner fails with \"Not authorized\"",
          "The token is missing, expired, or lacks \"Execute Analysis\" permission on the project. Store it as a CI secret.",
        ],
        [
          "Job passes although the gate failed",
          "The scan step does not wait for the result. Set `sonar.qualitygate.wait=true` or add the quality gate action.",
        ],
      ],
      visual: {
        kind: "checks",
        caption: "What a quality gate result looks like (illustration)",
        title: "Quality Gate: Sonar way · new code",
        status: "Failed",
        rows: [
          {
            label: "New issues",
            value: "0",
            ok: true,
          },
          {
            label: "Security hotspots reviewed",
            value: "100%",
            ok: true,
          },
          {
            label: "Coverage on new code",
            value: "72.4% (needs ≥ 80%)",
            ok: false,
          },
          {
            label: "Duplicated lines on new code",
            value: "1.2% (≤ 3%)",
            ok: true,
          },
        ],
      },
    },
    {
      id: "approvals",
      title: "Human approval gates",
      tags: ["Code review", "Environments", "Release approval"],
      summary: "Automation does the checking; people make the decisions that matter: merging code and releasing to production.",
      sections: [
        {
          heading: "Where people approve",
          rows: [
            [
              "Merge",
              "Branch protection or a ruleset on `main`: pull request required, at least one approving review, CODEOWNERS for sensitive paths, required status checks, no force pushes.",
            ],
            [
              "Production release",
              "A protected **environment** (`production`) with required reviewers: the deploy job pauses until a named person approves. Add a wait timer or allow only the `main` branch.",
            ],
            [
              "Change record",
              "The approval, the commit, the test results and the quality gate are all linked to the run, which gives you an audit trail.",
            ],
          ],
        },
        {
          heading: "Good practice",
          items: [
            "Approvers should see what they approve: link the release notes, the staging URL and the test results in the run.",
            "Prevent self-approval for production, and keep the approver list small and current.",
            "Production credentials are scoped to the protected environment, so only an approved job can use them.",
            "In this portal, **Workflows** can include a **Human approval** step for the same reason: agents do the work, a person signs off.",
          ],
        },
      ],
      code: {
        label: "GitHub Actions: a deploy that waits for approval",
        text: `  deploy-prod:
      needs: [test, deploy-staging]
      runs-on: ubuntu-latest
      environment: production   # required reviewers are set on this environment
      permissions: { id-token: write, contents: read }
      steps:
        - run: ./scripts/deploy.sh \${{ github.sha }}`,
      },
      links: [
        {
          label: "Deployment environments and reviewers",
          url: "https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments",
        },
        {
          label: "Rulesets",
          url: "https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets",
        },
        {
          label: "CODEOWNERS",
          url: "https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners",
        },
        {
          label: "GitLab protected environments",
          url: "https://docs.gitlab.com/ci/environments/protected_environments/",
        },
      ],
      notes: [
        "A required reviewer approves the **deployment run**, not the code. Code approval happens on the pull request.",
        "Required reviewers on environments need a paid plan for private repositories on GitHub; check your plan.",
        "Approvals expire if the job waits too long (30 days on GitHub Actions); stale releases should be re-run, not revived.",
      ],
      troubleshooting: [
        [
          "Deploy job runs without waiting for approval",
          "The job does not reference the environment (`environment: production`), or the environment has no required reviewers.",
        ],
        [
          "\"Waiting for review\" but nobody is notified",
          "Reviewers must have access to the repository; add a team, and check notification settings.",
        ],
        [
          "Merge blocked though all checks are green",
          "A required check name changed or never ran (path filters). Update the required checks in the ruleset.",
        ],
      ],
      video: {
        id: "eB0nUzAI7M8",
        title: "5 Ways to DevOps-ify your App - Github Actions Tutorial",
        channel: "Fireship",
      },
      visual: {
        kind: "checks",
        caption: "A deploy waiting for a person (illustration)",
        title: "deploy-prod · environment: production",
        status: "Waiting for review",
        rows: [
          {
            label: "Unit tests",
            value: "passed",
            ok: true,
          },
          {
            label: "SonarQube quality gate",
            value: "passed",
            ok: true,
          },
          {
            label: "Staging E2E",
            value: "passed",
            ok: true,
          },
          {
            label: "Required reviewer",
            value: "1 approval needed",
            ok: false,
          },
        ],
      },
    },
    {
      id: "release",
      title: "Release strategies and GitOps",
      tags: ["Blue/green", "Canary", "Argo CD", "Feature flags"],
      summary: "Deploying is not the same as releasing: ship safely, expose gradually, roll back fast.",
      sections: [
        {
          heading: "Strategies",
          rows: [
            ["Rolling", "Replace instances a few at a time; the Kubernetes Deployment default."],
            [
              "Blue/green",
              "Run the new version next to the old one and switch traffic at once; switch back to roll back.",
            ],
            [
              "Canary",
              "Send a small share of traffic to the new version, watch error rate and latency, then increase.",
            ],
            [
              "Feature flags",
              "Merge code switched off, and turn it on for some users without a deploy.",
            ],
          ],
        },
        {
          heading: "GitOps",
          items: [
            "The desired state of each environment lives in Git; a controller such as **Argo CD** or **Flux** applies it to the cluster.",
            "A release is a pull request that changes the image tag, so the approval and the history live in Git too.",
          ],
        },
      ],
      links: [
        {
          label: "Argo CD",
          url: "https://argo-cd.readthedocs.io/en/stable/",
        },
        {
          label: "Flux",
          url: "https://fluxcd.io/flux/",
        },
        {
          label: "Argo Rollouts (canary, blue/green)",
          url: "https://argoproj.github.io/argo-rollouts/",
        },
        {
          label: "OpenFeature (feature flags)",
          url: "https://openfeature.dev/docs/reference/intro",
        },
      ],
      notes: [
        "Database migrations must work with both the old and the new version during a rollout (expand, then contract).",
        "Decide the rollback signal before the deploy: which error rate or latency stops it.",
        "Remove feature flags once fully rolled out; old flags become hidden complexity.",
      ],
      troubleshooting: [
        [
          "Rollback did not fix the problem",
          "A one-way database migration or changed data. Make migrations backward compatible and roll forward with a fix.",
        ],
        [
          "Argo CD shows \"OutOfSync\" forever",
          "Something changes the live object (an autoscaler, a mutating webhook). Ignore those fields in the app's diff settings.",
        ],
      ],
      visual: {
        kind: "flow",
        caption: "A canary release",
        steps: [
          {
            label: "5% traffic",
            tone: "warn",
          },
          {
            label: "Watch errors + latency",
            tone: "gate",
          },
          {
            label: "25%",
            tone: "warn",
          },
          {
            label: "100%",
            tone: "ok",
          },
        ],
      },
    },
  ],
};
