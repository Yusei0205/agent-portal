export default {
  pipeline: {
    useCases: [
      ['Every pull request', 'Lint, type check, unit tests, build, SonarQube and security scans run automatically; the PR cannot merge until they pass.'],
      ['Every merge to main', 'Build one container image tagged with the commit SHA, push it, deploy to staging automatically.'],
      ['A release', 'The same image goes to production after a named person approves.'],
    ],
    guide: [
      { title: 'Create the workflow file', text: 'GitHub Actions reads YAML files from `.github/workflows/`.', code: 'mkdir -p .github/workflows\ntouch .github/workflows/ci.yml' },
      { title: 'Run checks on pull requests', code: 'name: ci\non:\n  pull_request:\n  push:\n    branches: [main]\nconcurrency:\n  group: ci-${{ github.ref }}\n  cancel-in-progress: true\npermissions:\n  contents: read\njobs:\n  test:\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - uses: actions/setup-node@v4\n        with: { node-version: 22, cache: npm }\n      - run: npm ci\n      - run: npm run lint\n      - run: npm test -- --coverage\n      - run: npm run build' },
      { title: 'Build the image once on main', code: '  image:\n    if: github.ref == \'refs/heads/main\'\n    needs: test\n    runs-on: ubuntu-latest\n    steps:\n      - uses: actions/checkout@v4\n      - run: docker build -t app:${{ github.sha }} .\n      # log in to your registry and push app:${{ github.sha }}' },
      { title: 'Make checks required', text: 'Repository Settings > Rules > Rulesets: require a pull request, one approval and the `test` status check on `main`.' },
      { title: 'Test the workflow locally (optional)', code: 'brew install act   # or see the act README for other systems\nact pull_request' },
    ],
    commands: [
      ['gh run list / gh run view --log-failed', 'Recent runs and the failing step\'s log from the terminal.'],
      ['gh run rerun <id> --failed', 'Re-run only failed jobs (once, after you understood the failure).'],
      ['act', 'Run GitHub Actions locally in Docker.'],
    ],
    libraries: [
      ['[GitHub Actions workflow syntax](https://docs.github.com/en/actions/reference/workflows-and-actions/workflow-syntax)', 'Every key of a workflow file.'],
      ['[GitHub Marketplace: Actions](https://github.com/marketplace?type=actions)', 'Find actions; prefer verified creators.'],
      ['[GitLab CI/CD YAML reference](https://docs.gitlab.com/ci/yaml/)', 'If your team uses GitLab.'],
    ],
    verify: [
      'Open a pull request with a deliberately failing test: the check goes red and merging is blocked.',
      'The image tag in the registry equals the merged commit SHA.',
      'PR pipeline time stays under about 10 minutes.',
    ],
    rootCause: [
      'Read the first error in the failed step\'s log, then run the same command locally with the same versions (Node, Java, Python) as the workflow.',
      'If it passes locally, compare the environment: missing secret, different OS, network access, cache.',
    ],
    explain: [
      'Why build the image once and promote it instead of rebuilding per environment?',
      'What does `concurrency` with `cancel-in-progress` do, and why not use it for production deploys?',
      'What is the difference between continuous delivery and continuous deployment?',
    ],
    workshop: {
      title: 'Your first pipeline',
      duration: '60 min',
      goal: 'Make a pipeline that blocks a bad change.',
      prerequisites: ['A GitHub repository with the React todo app or the Python invoice project'],
      steps: [
        { title: 'Add the workflow', text: 'Use the `ci.yml` from the guide (swap the steps for `uv sync --locked` and `uv run pytest` for Python).' },
        { title: 'Protect main', text: 'Add a ruleset requiring the `test` check.' },
        { title: 'Break it', text: 'Open a PR that breaks a test. Confirm merge is blocked. Fix it in the same PR.' },
        { title: 'Speed it up', text: 'Turn caching on and compare run times before and after.' },
      ],
      checkpoints: ['A red PR cannot merge', 'You can read a failed log and explain the failure'],
    },
  },

  'unit-tests': {
    useCases: [
      ['A pricing rule', 'Unit tests for each rule and edge case (zero, negative, rounding) run in milliseconds.'],
      ['A repository class', 'An integration test against real PostgreSQL in Testcontainers catches SQL and mapping bugs mocks cannot.'],
      ['Checkout journey', 'One Playwright test clicks through the real UI against staging after each deploy.'],
    ],
    guide: [
      { title: 'Arrange, act, assert', text: 'Each test sets up data, does one thing, checks one outcome. Name it after the behaviour.', code: 'def test_free_shipping_from_50_dollars():\n    cart = Cart(items=[Item(price=Decimal("50.00"))])   # arrange\n    shipping = cart.shipping()                           # act\n    assert shipping == Decimal("0")                      # assert' },
      { title: 'Cover the edges', text: 'For every rule test just below, at, and just above the boundary, plus empty and invalid input.' },
      { title: 'Measure coverage', code: 'npx vitest run --coverage\nuv run pytest --cov --cov-report=xml\n./mvnw verify   # with the JaCoCo plugin: target/site/jacoco/jacoco.xml' },
      { title: 'Run tests in CI on every push', text: 'Add the test command to the pipeline and make it a required check.' },
      { title: 'Test the test', text: 'Break the code on purpose (change `>=` to `>`). A good test fails. If none fails, add one. Mutation testing tools (Stryker, mutmut, PIT) automate this.' },
    ],
    commands: [
      ['npx vitest run --coverage', 'JavaScript and TypeScript tests with coverage.'],
      ['uv run pytest -x --lf', 'Python: stop at first failure, re-run last failures.'],
      ['./mvnw test -Dtest=Class#method', 'Java: run one test.'],
      ['npx playwright test --ui', 'End-to-end tests with a visual runner.'],
    ],
    libraries: [
      ['[Vitest](https://vitest.dev/)', 'JavaScript/TypeScript unit tests.'],
      ['[pytest](https://docs.pytest.org/en/stable/)', 'Python tests.'],
      ['[JUnit](https://docs.junit.org/current/user-guide/)', 'Java tests.'],
      ['[Playwright](https://playwright.dev/docs/intro)', 'End-to-end browser tests.'],
      ['[Stryker](https://stryker-mutator.io/), [PIT](https://pitest.org/)', 'Mutation testing.'],
    ],
    verify: [
      'Each new behaviour has a test that fails without the change.',
      'Coverage on new code meets the gate (80% by default in SonarQube).',
      'Tests pass three runs in a row (no flakiness).',
    ],
    rootCause: [
      'A flaky test: run it 20 times (`--repeat`, `pytest-repeat`, `@RepeatedTest`) and log timing; most flakiness is shared state, time, or ordering.',
      'Coverage is 0 in SonarQube: confirm the report file exists after the test step and the path matches the scanner property.',
    ],
    explain: [
      'What is the difference between a unit, integration and end-to-end test, and why do we want more of the first?',
      'Why is 100% coverage not proof of correctness?',
      'When should you use a mock, and when a real dependency?',
    ],
    workshop: {
      title: 'Test-drive a shipping calculator',
      duration: '60 min',
      goal: 'Practise test-first and boundary testing in your language.',
      steps: [
        { title: 'The rules', text: 'Free shipping from $50; otherwise $5; express adds $10; no shipping for digital-only carts.' },
        { title: 'Red, green, refactor', text: 'Write one failing test, make it pass with the simplest code, clean up. Repeat per rule.' },
        { title: 'Boundaries', text: 'Test $49.99, $50.00 and $50.01.' },
        { title: 'Mutation check', text: 'Change `>=` to `>` and confirm a test fails.' },
      ],
      checkpoints: ['Every rule has a test', 'The mutation is caught'],
    },
  },

  sonarqube: {
    useCases: [
      ['Pull request review', 'SonarQube comments on the PR with new bugs, code smells and security hotspots, and blocks merge if the gate fails.'],
      ['Legacy code clean-up', '"Clean as You Code": only new code must pass, so quality improves with every change.'],
      ['Security review', 'Security hotspots point reviewers at code that needs a human decision (crypto, regex, deserialisation).'],
    ],
    guide: [
      { title: 'Run SonarQube locally', code: 'docker run -d --name sonarqube -p 9000:9000 sonarqube:community\n# open http://localhost:9000 (first login admin/admin, then change the password)' },
      { title: 'Create a project and token', text: 'Projects > Create project > Local project. Generate a token for it under My Account > Security.' },
      { title: 'Scan a JavaScript or Python project', code: 'docker run --rm --network host \\\n  -e SONAR_HOST_URL=http://localhost:9000 \\\n  -e SONAR_TOKEN=<your-token> \\\n  -v "$PWD:/usr/src" sonarsource/sonar-scanner-cli \\\n  -Dsonar.projectKey=my-app \\\n  -Dsonar.javascript.lcov.reportPaths=coverage/lcov.info' },
      { title: 'Scan a Maven project', code: './mvnw verify sonar:sonar \\\n  -Dsonar.host.url=http://localhost:9000 \\\n  -Dsonar.token=<your-token> \\\n  -Dsonar.projectKey=my-service' },
      { title: 'Read the result', text: 'Open the project: Quality Gate status, then the New Code tab. Open each issue: it explains why it matters and how to fix it.' },
      { title: 'Add it to CI', text: 'Store `SONAR_TOKEN` as a secret and `SONAR_HOST_URL` as a variable, add the scan step after tests, and set `sonar.qualitygate.wait=true` so the job fails with the gate.' },
    ],
    commands: [
      ['sonar.qualitygate.wait=true', 'Make the scan step wait and fail when the gate fails.'],
      ['sonar.exclusions=**/generated/**', 'Exclude generated code from analysis.'],
      ['sonar.coverage.exclusions=**/*.test.ts', 'Exclude files from coverage only.'],
    ],
    libraries: [
      ['[SonarQube Server docs](https://docs.sonarsource.com/sonarqube-server/)', 'Setup, analysis parameters, quality gates.'],
      ['[Sonar rules](https://rules.sonarsource.com/)', 'Every rule, why it exists and compliant examples.'],
      ['[SonarQube for IDE](https://www.sonarsource.com/products/sonarlint/)', 'See issues in VS Code or IntelliJ before you push.'],
    ],
    verify: [
      'The gate is green on the New Code tab.',
      'Coverage shows a real number, not 0% (the report was found).',
      'All new security hotspots are reviewed.',
    ],
    rootCause: [
      'Gate red: open the failed condition, then the list of issues on new code. Fix the highest severity first; do not mark issues "won\'t fix" to pass.',
    ],
    explain: [
      'What does "new code" mean in SonarQube and why is the gate based on it?',
      'What is the difference between a bug, a vulnerability, a code smell and a security hotspot?',
    ],
    workshop: {
      title: 'Fail and pass a quality gate',
      duration: '60 min',
      goal: 'See a real quality gate stop bad code.',
      prerequisites: ['Docker', 'A small project with tests and coverage'],
      steps: [
        { title: 'Start SonarQube and scan', text: 'Follow the guide; note the first gate result.' },
        { title: 'Add bad code', text: 'Add an untested function, a hard-coded password string and a duplicated block. Scan again.' },
        { title: 'Read every finding', text: 'For each issue read the rule description and write one line on why it matters.' },
        { title: 'Fix to green', text: 'Add tests, remove the secret, remove duplication. Scan until the gate passes.' },
      ],
      checkpoints: ['You saw the gate fail and pass', 'You can explain each rule you fixed'],
    },
  },

  approvals: {
    useCases: [
      ['Production deploys', 'The deploy job waits for a release manager to approve in GitHub before it gets production credentials.'],
      ['Sensitive code', 'CODEOWNERS requires a security team review for changes under `auth/` or `infra/`.'],
      ['Agent-written changes', 'An AI agent opens the PR; a human reviewer approves before merge, and a human approves the release.'],
    ],
    guide: [
      { title: 'Create the environment', text: 'Repository Settings > Environments > New environment `production`. Add required reviewers, prevent self-review, and restrict deployment branches to `main`.' },
      { title: 'Store production secrets there', text: 'Add secrets under the environment, not the repository, so only jobs targeting `production` (after approval) can read them.' },
      { title: 'Reference it in the workflow', code: '  deploy-prod:\n    needs: deploy-staging\n    runs-on: ubuntu-latest\n    environment:\n      name: production\n      url: https://app.example.com\n    steps:\n      - run: ./deploy.sh ${{ github.sha }}' },
      { title: 'Add CODEOWNERS', code: '# .github/CODEOWNERS\n/infra/   @org/platform-team\n/src/auth/ @org/security-team' },
      { title: 'Approve a deployment', text: 'The run pauses with "Waiting for review". A reviewer opens it, checks the staging result, and clicks Review deployments > Approve.' },
    ],
    commands: [
      ['gh api repos/{owner}/{repo}/environments', 'List environments and their protection rules.'],
      ['gh run view <id>', 'See which job is waiting for approval.'],
    ],
    libraries: [
      ['[Deployments and environments](https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments)', 'Required reviewers, wait timers, branch rules.'],
      ['[About CODEOWNERS](https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners)', 'Automatic reviewer assignment.'],
    ],
    verify: [
      'A deploy run to production pauses until approved.',
      'Production secrets are not readable from a pull request workflow.',
      'You cannot approve your own deployment when self-review is prevented.',
    ],
    rootCause: [
      'The job did not wait: check that it names the environment and the environment has required reviewers; check the plan supports it for private repos.',
    ],
    explain: [
      'Why put production secrets on the environment instead of the repository?',
      'What should an approver check before approving a release?',
    ],
    workshop: {
      title: 'A release that waits for you',
      duration: '45 min',
      goal: 'Set up and use a human approval gate.',
      steps: [
        { title: 'Two environments', text: 'Create `staging` (no rules) and `production` (required reviewer: your mentor).' },
        { title: 'Two deploy jobs', text: 'Jobs that `echo` the deployment with `environment:` set to each.' },
        { title: 'Run it', text: 'Merge to main; staging runs, production waits. Your mentor approves.' },
        { title: 'Try to bypass', text: 'Try reading the production secret from a PR workflow and see it is empty.' },
      ],
      checkpoints: ['Production waited for approval', 'You can explain why the secret was not available'],
    },
  },

  release: {
    useCases: [
      ['A risky change', 'Release to 5% of users behind a feature flag, watch errors, then roll out to everyone.'],
      ['A database column rename', 'Expand (add the new column, write both), migrate data, switch reads, contract (drop the old column) over several releases.'],
      ['Kubernetes deploys from Git', 'Argo CD syncs the cluster to what the `deploy` repo says; a release is a pull request changing the image tag.'],
    ],
    guide: [
      { title: 'Decide the rollback plan first', text: 'Which version is the rollback target, which metric triggers it, and who decides.' },
      { title: 'Rolling update on Kubernetes', code: 'kubectl set image deployment/api api=registry/api:3f2c1ab\nkubectl rollout status deployment/api\nkubectl rollout undo deployment/api   # if it goes wrong' },
      { title: 'Expand and contract migrations', text: 'Never rename or drop in the same release that changes the code. Each release must work with the schema before and after it.' },
      { title: 'Feature flags', text: 'Ship the code turned off, enable for internal users, then a percentage, then everyone. Remove the flag afterwards.' },
    ],
    commands: [
      ['kubectl rollout history deployment/api', 'Previous revisions.'],
      ['kubectl rollout undo deployment/api --to-revision=3', 'Roll back to a specific revision.'],
      ['argocd app sync <app> / argocd app rollback <app>', 'GitOps sync and rollback.'],
    ],
    libraries: [
      ['[Kubernetes Deployments](https://kubernetes.io/docs/concepts/workloads/controllers/deployment/)', 'Rolling updates and rollbacks.'],
      ['[Argo CD](https://argo-cd.readthedocs.io/en/stable/)', 'GitOps.'],
      ['[OpenFeature](https://openfeature.dev/)', 'Vendor-neutral feature flag API.'],
    ],
    verify: [
      'Rollback was rehearsed in staging.',
      'Dashboards for error rate and latency are open during the release.',
    ],
    rootCause: [
      'A bad release: compare metrics before and after the deploy time, diff the two versions, and check whether the problem follows the new version (canary) or affects all.',
    ],
    explain: [
      'Why is a rename migration split across releases?',
      'What is the difference between deploying and releasing?',
    ],
    workshop: {
      title: 'Roll out and roll back on a local cluster',
      duration: '45 min',
      goal: 'Feel a rolling update and a rollback.',
      prerequisites: ['The Kubernetes module workshop cluster'],
      steps: [
        { title: 'Deploy v1', code: 'kubectl create deployment web --image=nginx:1.27 --replicas=3\nkubectl rollout status deployment/web' },
        { title: 'Deploy a broken v2', code: 'kubectl set image deployment/web nginx=nginx:does-not-exist\nkubectl get pods -w   # ImagePullBackOff, old pods keep serving' },
        { title: 'Roll back', code: 'kubectl rollout undo deployment/web\nkubectl rollout history deployment/web' },
      ],
      checkpoints: ['Old pods kept serving during the bad rollout', 'You can explain why'],
    },
  },
};
