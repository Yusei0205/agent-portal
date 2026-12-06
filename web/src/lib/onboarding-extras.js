// Per-step notes, troubleshooting, video and illustration, keyed by `<track>/<module>`.

export const ONBOARDING_EXTRAS = {
  'frontend/web-basics': {
    notes: [
      'A `div` with an `onClick` is not a button: it gets no keyboard focus or Enter/Space handling. Use `<button type="button">`.',
      'Colour alone must never carry meaning (error = red). Add an icon or text too.',
      'Test with the keyboard only (Tab, Shift+Tab, Enter, Esc) before every release.',
    ],
    troubleshooting: [
      ['CORS error in the console', 'The API must send `Access-Control-Allow-Origin` for your origin. Fix it on the server or use the dev server proxy; never disable CORS in the browser.'],
      ['Layout jumps while the page loads (CLS)', 'Give images and embeds `width` and `height` (or `aspect-ratio`), and reserve space for late content.'],
      ['Styles apply locally but not in production', 'Check the CSS order and caching: hashed file names (Vite does this) and a hard reload rule out a stale file.'],
    ],
    video: { id: 'erEgovG9WBs', title: '100+ Web Development Things you Should Know', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'What happens when a page loads', steps: [
      { label: 'DNS + TLS', note: 'find the server, secure the connection' },
      { label: 'HTML', note: 'parsed into the DOM' },
      { label: 'CSS + JS', note: 'styles, then scripts run' },
      { label: 'Render', note: 'layout and paint (LCP)' },
      { label: 'Interact', note: 'events handled (INP)', tone: 'ok' },
    ] },
  },
  'frontend/react': {
    notes: [
      'In development, `StrictMode` runs effects twice on purpose to expose missing cleanup. It does not happen in production.',
      'State updates are asynchronous: read the new value on the next render, or use the updater form `setCount((c) => c + 1)`.',
      'Never mutate state (`items.push(x)`); create a new array or object so React sees the change.',
    ],
    troubleshooting: [
      ['"Too many re-renders"', 'You are calling a state setter while rendering, for example `onClick={setOpen(true)}`. Pass a function: `onClick={() => setOpen(true)}`.'],
      ['An effect runs in a loop', 'An object or function in the dependency array is new on every render. Move it inside the effect, or derive the value without an effect.'],
      ['"Each child in a list should have a unique key"', 'Give each item a stable id as its `key`, not the index.'],
      ['Hydration mismatch (with a framework)', 'The server and the browser rendered different HTML: dates, `Math.random()`, `window` checks. Move browser-only values into an effect.'],
    ],
    video: { id: 'Tn6-PIqc4UM', title: 'React in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'The React render cycle', steps: [
      { label: 'Event', note: 'click, input, data arrives' },
      { label: 'setState', note: 'schedule an update' },
      { label: 'Render', note: 'components return new JSX' },
      { label: 'Commit', note: 'React updates only what changed in the DOM' },
      { label: 'Effects', note: 'sync with the outside world', tone: 'ok' },
    ] },
  },
  'frontend/nextjs': {
    notes: [
      'A file with `\'use client\'` makes everything it imports client code too. Keep client components small and at the leaves.',
      'Environment variables without the `NEXT_PUBLIC_` prefix are `undefined` in the browser by design.',
      'Check which Next.js version a tutorial targets: caching and middleware changed in version 16.',
    ],
    troubleshooting: [
      ['"You\'re importing a component that needs useState…"', 'Hooks only work in Client Components: add `\'use client\'` to that component\'s file (not to the page).'],
      ['Page shows stale data after a change', 'Revalidate after writes (`revalidatePath`, `revalidateTag`, or `updateTag` with Cache Components), and check what your version caches by default.'],
      ['`middleware.ts` stopped running after upgrading', 'In Next.js 16 it is `proxy.ts` and the exported function is `proxy`. Run the upgrade codemod.'],
      ['Hydration error in the console', 'Remove browser-only values (dates, `window`, random ids) from server-rendered output, and check for invalid HTML nesting such as a `div` inside a `p`.'],
    ],
    video: { id: 'Sklc_fQBmcs', title: "Next.js in 100 Seconds // Plus Full Beginner's Tutorial", channel: 'Fireship' },
    visual: { kind: 'layers', caption: 'Where code runs in an App Router app', layers: [
      { label: 'Browser', items: ['Client Components (\'use client\')', 'state, effects, event handlers'] },
      { label: 'Server', items: ['Server Components (default)', 'Server Functions (\'use server\')', 'route.ts handlers'] },
      { label: 'Data', items: ['database', 'APIs', 'cache'] },
    ] },
  },
  'frontend/vue': {
    notes: [
      'Destructuring a `reactive()` object loses reactivity. Use `toRefs()`, or prefer `ref()`.',
      'Inside `<script>` you read a ref with `.value`; in the template it is unwrapped for you.',
      'Never use `v-if` and `v-for` on the same element; wrap one in a `<template>`.',
    ],
    troubleshooting: [
      ['The screen does not update', 'You replaced a value that was not reactive, or destructured a reactive object. Keep state in `ref`/`reactive` and update it through them.'],
      ['"Failed to resolve component"', 'The component is not imported in `<script setup>` or not registered globally. Check the name and import.'],
      ['Props change but a copy in local state does not', 'Use a `computed()` from the prop instead of copying it into a `ref` once.'],
    ],
    video: { id: 'nhBVL41-_Cw', title: 'Vue.js Explained in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'Vue reactivity', steps: [
      { label: 'ref / reactive', note: 'state is tracked' },
      { label: 'computed', note: 'derived, cached' },
      { label: 'template', note: 're-renders what depends on it' },
      { label: 'watch', note: 'side effects on change', tone: 'ok' },
    ] },
  },
  'frontend/tailwind': {
    notes: [
      'Tailwind only generates classes it can find as whole strings. `bg-${color}-500` built at run time will not exist; map to full class names instead.',
      'In v4 the default border colour is `currentColor` and some utilities were renamed (`shadow-sm` → `shadow-xs`). Read the upgrade guide when porting v3 code.',
    ],
    troubleshooting: [
      ['No styles at all', 'Check that the CSS file with `@import "tailwindcss";` is imported by your app and that the Vite or PostCSS plugin is installed.'],
      ['A class works in one file but not another', 'The file may be outside the detected sources (for example in `node_modules` or a gitignored folder). Add it with `@source "../path";`.'],
      ['Dynamic classes are missing', 'Write complete class names in the code (a lookup object), not string concatenation.'],
    ],
    video: { id: 'mr15Xzb1Ook', title: 'Tailwind in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'terminal', caption: 'Utility classes compose into a component', lines: [
      '<button class="rounded-lg bg-brand px-4 py-2 text-white',
      '               hover:bg-brand/90 focus-visible:outline-2',
      '               disabled:opacity-50 md:px-6">',
      '  Save',
      '</button>',
    ] },
  },
  'frontend/vite': {
    notes: [
      '`import.meta.env.VITE_*` values are baked into the bundle at build time and readable by anyone. Never put secrets there.',
      'The dev server and the production build are different: always check `npm run build && npm run preview` before shipping.',
      'Vite 8 needs a recent Node.js (20.19+ or 22.12+). Check the engines field when CI fails on an old Node.',
    ],
    troubleshooting: [
      ['Works in dev, blank page in production', 'Usually a wrong `base` path when hosting under a sub-folder, or a missing env variable. Open the console of the preview build.'],
      ['"Pre-transform error" or failed import', 'Check the import path case (Linux is case-sensitive) and restart with `--force` to clear the dependency cache.'],
      ['Hot reload stopped working', 'A file outside the project, a circular import, or a module that exports more than components (React Fast Refresh needs component-only files).'],
    ],
    video: { id: 'KCrXgy8qtjM', title: 'Vite in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'terminal', caption: 'A typical Vite session', lines: [
      '$ npm run dev',
      '  VITE v8  ready in 180 ms',
      '  ➜  Local:   http://localhost:5173/',
      '$ npm run build',
      '  ✓ built in 1.4s   dist/assets/index-3f2c1ab.js  142 kB │ gzip: 46 kB',
    ] },
  },

  'backend/api-fundamentals': {
    notes: [
      'Never return stack traces or SQL errors to clients; log them with a request id and return a generic message.',
      'Time zones: store and send timestamps in UTC (ISO 8601), convert only for display.',
      'Money: use decimal types or integer cents, never floating point.',
    ],
    troubleshooting: [
      ['Clients see random 502/504 errors', 'Check the load balancer timeout against slow endpoints, and the health check path and timing.'],
      ['Duplicate records after retries', 'Make the write idempotent (idempotency key or unique constraint).'],
      ['Slow list endpoint', 'Add pagination and an index for the filter and sort columns; look for N+1 queries in the logs.'],
    ],
    video: { id: '-MTSQjw5DrM', title: 'RESTful APIs in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'Life of an API request', steps: [
      { label: 'Client', note: 'HTTPS + token' },
      { label: 'Load balancer', note: 'TLS, routing' },
      { label: 'Service', note: 'auth, validation, logic' },
      { label: 'Database', note: 'migrations, indexes' },
      { label: 'Response', note: 'status code + JSON + request id', tone: 'ok' },
    ] },
  },
  'backend/python': {
    notes: [
      'Never install packages into the system Python; always work in the project environment (`uv run`, or an activated venv).',
      'Mutable default arguments (`def f(items=[])`) are shared between calls. Use `None` and create the list inside.',
      'Pin the Python version for the project (`.python-version` or `requires-python`) so CI and laptops match.',
    ],
    troubleshooting: [
      ['`ModuleNotFoundError` though the package is installed', 'It is installed in a different interpreter. Run through `uv run` or check `which python` in the active environment.'],
      ['"externally-managed-environment" from pip', 'Your OS protects its Python. Create a virtual environment (`uv venv`) instead of using `--break-system-packages`.'],
      ['Tests pass locally, fail in CI', 'Install from the lockfile in CI (`uv sync --locked`) and check for tests that depend on order, time zones or network.'],
    ],
    video: { id: 'x7X9w_GIm1s', title: 'Python in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'terminal', caption: 'A healthy Python project check', lines: [
      '$ uv sync --locked',
      '$ uv run ruff check . && uv run ruff format --check .',
      'All checks passed!',
      '$ uv run pytest --cov',
      '======== 42 passed in 1.8s ========   TOTAL coverage 87%',
    ] },
  },
  'backend/python-web': {
    notes: [
      'A blocking call (a sync DB driver, `requests`, `time.sleep`) inside an `async def` endpoint blocks every request. Use `def` endpoints for blocking code or async libraries.',
      'Django: never run with `DEBUG = True` in production, and set `ALLOWED_HOSTS`.',
      'Keep the generated OpenAPI docs (`/docs`) off or protected in production if the API is private.',
    ],
    troubleshooting: [
      ['FastAPI returns 422 Unprocessable Entity', 'The request did not match the Pydantic model. The response body lists the failing field; check names, types and the `Content-Type: application/json` header.'],
      ['Django static files 404 in production', 'Run `collectstatic` and serve them with WhiteNoise, a CDN or the web server.'],
      ['"Database is locked" or too many connections', 'Use a connection pool sized for your workers, and close sessions per request (a dependency with `yield`).'],
    ],
    video: { id: 'tLKKmouUams', title: 'FastAPI Course for Beginners', channel: 'freeCodeCamp.org' },
    visual: { kind: 'flow', caption: 'A FastAPI request', steps: [
      { label: 'Uvicorn', note: 'ASGI server' },
      { label: 'Router', note: 'path + method' },
      { label: 'Depends()', note: 'DB session, current user' },
      { label: 'Pydantic', note: 'validate body → 422 if wrong', tone: 'warn' },
      { label: 'Handler', note: 'returns a model → JSON', tone: 'ok' },
    ] },
  },
  'backend/java': {
    notes: [
      '`==` compares object references; compare strings and boxed numbers with `.equals()`.',
      'Use `BigDecimal` (built from a String) for money; `double` cannot represent 0.1 exactly.',
      'Set `JAVA_HOME` and the toolchain version in the build so the IDE, CLI and CI use the same JDK.',
    ],
    troubleshooting: [
      ['`UnsupportedClassVersionError`', 'Compiled with a newer JDK than the one running it. Align the `release`/toolchain version with the runtime image.'],
      ['`NullPointerException` deep in a call chain', 'Read the helpful NPE message (it names the null expression); validate inputs at the boundary and return `Optional` from lookups.'],
      ['Dependency conflict (`NoSuchMethodError`)', 'Two versions of a library on the classpath. Inspect with `./mvnw dependency:tree` or `./gradlew dependencies` and manage versions with a BOM.'],
    ],
    video: { id: 'l9AzO1FMgM8', title: 'Java in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'From source to running JVM', steps: [
      { label: '.java', note: 'source' },
      { label: 'javac', note: 'Maven / Gradle build' },
      { label: '.class / .jar', note: 'bytecode' },
      { label: 'JVM', note: 'JIT compiles hot code', tone: 'ok' },
    ] },
  },
  'backend/spring-boot': {
    notes: [
      'Spring Boot 4 moved to Jakarta EE 11 and modular starters; libraries still on `javax.*` will not work.',
      'Expose only the Actuator endpoints you need (`management.endpoints.web.exposure.include=health,info`). `env` and `heapdump` can leak secrets.',
      '`@Transactional` only works on public methods called through the Spring proxy, not on calls within the same class.',
    ],
    troubleshooting: [
      ['"Port 8080 was already in use"', 'Another app is running. Stop it or set `server.port`.'],
      ['"Failed to configure a DataSource"', 'A JPA starter is on the classpath but no database is configured. Add the `spring.datasource.*` settings or a Testcontainers/H2 setup for tests.'],
      ['Bean creation fails with a circular dependency', 'Two services depend on each other. Extract the shared logic into a third bean; do not just allow circular references.'],
      ['Every request returns 401 after adding Security', 'Spring Security locks everything by default. Define a `SecurityFilterChain` bean that permits your public paths.'],
    ],
    visual: { kind: 'layers', caption: 'Layers of a Spring Boot service', layers: [
      { label: 'Web', items: ['@RestController', '@Valid request bodies', '@RestControllerAdvice errors'] },
      { label: 'Service', items: ['@Service business logic', '@Transactional'] },
      { label: 'Data', items: ['Spring Data repositories', 'Flyway migrations'] },
      { label: 'Ops', items: ['Actuator health', 'Micrometer metrics', 'OpenTelemetry traces'] },
    ] },
  },

  'cicd/pipeline': {
    notes: [
      'Cache dependencies (`actions/setup-node` cache, `~/.m2`, `~/.cache/uv`) keyed on the lockfile; it often halves pipeline time.',
      'Cancel superseded runs on the same branch with `concurrency: { group: ..., cancel-in-progress: true }`.',
      'Production deploys should never run with `cancel-in-progress`: a half-cancelled deploy is worse than a slow one.',
    ],
    troubleshooting: [
      ['Pipeline did not run on a pull request', 'Check the `on:` triggers and path filters, and that Actions is enabled for the repository.'],
      ['Pipeline is slow', 'Add caching, split jobs to run in parallel, run only affected tests on PRs and the full suite on main.'],
      ['Green on the branch, red after merge', 'The branch was out of date. Require branches to be up to date before merging, or use a merge queue.'],
    ],
    video: { id: 'scEDHsr3APg', title: 'DevOps CI/CD Explained in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'From commit to production', steps: [
      { label: 'Commit / PR' },
      { label: 'Lint + unit tests', tone: 'ok' },
      { label: 'SonarQube gate', tone: 'gate' },
      { label: 'Security scans', tone: 'gate' },
      { label: 'Code review', note: 'human', tone: 'warn' },
      { label: 'Build image' },
      { label: 'Staging + E2E', tone: 'ok' },
      { label: 'Release approval', note: 'human', tone: 'warn' },
      { label: 'Production', tone: 'ok' },
    ] },
  },
  'cicd/unit-tests': {
    notes: [
      'A test that sleeps or depends on the clock is a future flaky test. Inject the clock and wait for conditions, not time.',
      'Coverage is a floor, not a goal: 80% coverage of trivial getters says less than good tests of the risky paths.',
      'Run tests in a random order now and then to catch hidden dependencies between them.',
    ],
    troubleshooting: [
      ['Passes locally, fails in CI', 'Different time zone, locale, OS (path case, line endings), missing env variable, or a test that needs the network. Reproduce with the CI image.'],
      ['Flaky end-to-end test', 'Wait for elements and responses with the framework\'s auto-waiting (Playwright locators), not fixed timeouts; isolate test data per test.'],
      ['Coverage report missing in SonarQube', 'The report path does not match the property (`sonar.javascript.lcov.reportPaths`, `sonar.python.coverage.reportPaths`, `sonar.coverage.jacoco.xmlReportPaths`) or tests ran after the scan.'],
    ],
    video: { id: 'Jv2uxzhPFl4', title: 'Test-Driven Development // Fun TDD Introduction with JavaScript', channel: 'Fireship' },
    visual: { kind: 'layers', caption: 'The test pyramid', layers: [
      { label: 'E2E (few)', items: ['Playwright: sign up, checkout'] },
      { label: 'Integration (some)', items: ['API + real DB in Testcontainers'] },
      { label: 'Unit (many)', items: ['Vitest', 'pytest', 'JUnit', 'milliseconds each'] },
    ] },
  },
  'cicd/sonarqube': {
    notes: [
      'The gate judges **new code**. Set the new code definition (previous version, number of days or reference branch) to match how you release.',
      'Security hotspots are not bugs: a person must review each one and mark it safe or fixed for the gate to pass.',
      'Do not lower the gate to get green. Fix the code, or change the gate for everyone through a team decision.',
    ],
    troubleshooting: [
      ['Coverage shows 0%', 'The scanner did not find the coverage report: run tests with coverage before the scan and check the report path property.'],
      ['Gate fails on code you did not touch', 'The new code period is wrong, or the PR is compared to an old base. Check the project\'s new code definition and the target branch.'],
      ['Scanner fails with "Not authorized"', 'The token is missing, expired, or lacks "Execute Analysis" permission on the project. Store it as a CI secret.'],
      ['Job passes although the gate failed', 'The scan step does not wait for the result. Set `sonar.qualitygate.wait=true` or add the quality gate action.'],
    ],
    visual: { kind: 'checks', caption: 'What a quality gate result looks like (illustration)', title: 'Quality Gate: Sonar way · new code', status: 'Failed', rows: [
      { label: 'New issues', value: '0', ok: true },
      { label: 'Security hotspots reviewed', value: '100%', ok: true },
      { label: 'Coverage on new code', value: '72.4% (needs ≥ 80%)', ok: false },
      { label: 'Duplicated lines on new code', value: '1.2% (≤ 3%)', ok: true },
    ] },
  },
  'cicd/approvals': {
    notes: [
      'A required reviewer approves the **deployment run**, not the code. Code approval happens on the pull request.',
      'Required reviewers on environments need a paid plan for private repositories on GitHub; check your plan.',
      'Approvals expire if the job waits too long (30 days on GitHub Actions); stale releases should be re-run, not revived.',
    ],
    troubleshooting: [
      ['Deploy job runs without waiting for approval', 'The job does not reference the environment (`environment: production`), or the environment has no required reviewers.'],
      ['"Waiting for review" but nobody is notified', 'Reviewers must have access to the repository; add a team, and check notification settings.'],
      ['Merge blocked though all checks are green', 'A required check name changed or never ran (path filters). Update the required checks in the ruleset.'],
    ],
    video: { id: 'eB0nUzAI7M8', title: '5 Ways to DevOps-ify your App - Github Actions Tutorial', channel: 'Fireship' },
    visual: { kind: 'checks', caption: 'A deploy waiting for a person (illustration)', title: 'deploy-prod · environment: production', status: 'Waiting for review', rows: [
      { label: 'Unit tests', value: 'passed', ok: true },
      { label: 'SonarQube quality gate', value: 'passed', ok: true },
      { label: 'Staging E2E', value: 'passed', ok: true },
      { label: 'Required reviewer', value: '1 approval needed', ok: false },
    ] },
  },
  'cicd/release': {
    notes: [
      'Database migrations must work with both the old and the new version during a rollout (expand, then contract).',
      'Decide the rollback signal before the deploy: which error rate or latency stops it.',
      'Remove feature flags once fully rolled out; old flags become hidden complexity.',
    ],
    troubleshooting: [
      ['Rollback did not fix the problem', 'A one-way database migration or changed data. Make migrations backward compatible and roll forward with a fix.'],
      ['Argo CD shows "OutOfSync" forever', 'Something changes the live object (an autoscaler, a mutating webhook). Ignore those fields in the app\'s diff settings.'],
    ],
    visual: { kind: 'flow', caption: 'A canary release', steps: [
      { label: '5% traffic', tone: 'warn' },
      { label: 'Watch errors + latency', tone: 'gate' },
      { label: '25%', tone: 'warn' },
      { label: '100%', tone: 'ok' },
    ] },
  },

  'deployment/docker': {
    notes: [
      '`latest` is not a version. Tag images with the commit SHA (and a release version) so you know what runs where.',
      'Each `RUN` line is a layer: deleting a file in a later layer does not remove it from the image.',
      'Containers should log to stdout/stderr; the platform collects the logs.',
    ],
    troubleshooting: [
      ['Container exits immediately', 'Read `docker logs <id>`. The main process ended or crashed; the `CMD` must run in the foreground.'],
      ['"exec format error"', 'The image was built for another CPU (arm64 on a Mac, amd64 on the server). Build with `--platform linux/amd64` or a multi-platform build.'],
      ['Can\'t connect to the database from the app container', 'Inside Compose use the service name (`db:5432`), not `localhost`.'],
      ['Builds are slow', 'Copy the lockfile and install dependencies before copying the source, so the dependency layer stays cached.'],
    ],
    video: { id: 'Gjnup-PuquQ', title: 'Docker in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'Dockerfile → image → container', steps: [
      { label: 'Dockerfile', note: 'recipe' },
      { label: 'docker build', note: 'layers, cached' },
      { label: 'Image', note: 'tagged :3f2c1ab, pushed to ECR' },
      { label: 'Container', note: 'a running instance', tone: 'ok' },
    ] },
  },
  'deployment/kubernetes': {
    notes: [
      'A liveness probe that checks the database restarts every pod when the database blips. Liveness checks the process only; readiness checks dependencies.',
      'Without a memory limit one pod can starve a node; without requests the scheduler cannot place pods well.',
      'Secrets are only base64-encoded by default. Enable encryption at rest and restrict who can read them, or use an external secret store.',
    ],
    troubleshooting: [
      ['`CrashLoopBackOff`', '`kubectl logs <pod> --previous` shows why the last run died; `kubectl describe pod` shows probe failures and exit codes.'],
      ['`ImagePullBackOff`', 'Wrong image name or tag, or the node cannot authenticate to the registry. Check the event in `kubectl describe pod`.'],
      ['`OOMKilled`', 'The container exceeded its memory limit. Raise the limit or fix the leak; set the runtime heap (JVM `-XX:MaxRAMPercentage`) below the limit.'],
      ['Pod stuck in `Pending`', 'No node has enough requested CPU/memory, or a volume or node selector cannot be satisfied. Read the events.'],
      ['Service returns no endpoints', 'The Service selector does not match the pod labels, or pods are not ready.'],
    ],
    video: { id: 'PziYflu8cB8', title: 'Kubernetes Explained in 100 Seconds', channel: 'Fireship' },
    visual: { kind: 'flow', caption: 'How traffic reaches a pod', steps: [
      { label: 'Ingress / Gateway', note: 'host + path rules' },
      { label: 'Service', note: 'stable name, load balances' },
      { label: 'Deployment', note: 'ReplicaSet keeps N pods' },
      { label: 'Pods', note: 'ready ones receive traffic', tone: 'ok' },
    ] },
  },
  'deployment/aws': {
    notes: [
      'Pick one region for a workload and set it everywhere (CLI profile, IaC, CI); resources in the wrong region are a common surprise.',
      'Set an AWS Budget with alerts on day one. NAT gateways, idle load balancers and forgotten databases cost money even unused.',
      'Tag every resource (owner, environment, service) so cost and cleanup are traceable.',
    ],
    troubleshooting: [
      ['`AccessDenied` from an AWS call', 'Check which identity is used (`aws sts get-caller-identity`), then the policy, permission boundary and any SCP. IAM Policy Simulator helps.'],
      ['ECS task stops right after starting', 'Read the stopped reason in the console and the container logs in CloudWatch: failed health check, missing secret permission, or the image cannot be pulled.'],
      ['Load balancer returns 503', 'No healthy targets: the health check path, port or security group is wrong.'],
      ['CI cannot assume the deploy role (OIDC)', 'The role\'s trust policy must match the token: audience `sts.amazonaws.com` and a `sub` condition for your repository and branch or environment.'],
    ],
    video: { id: 'JIbIYCM48to', title: 'Top 50+ AWS Services Explained in 10 Minutes', channel: 'Fireship' },
    visual: { kind: 'layers', caption: 'A typical container service on AWS', layers: [
      { label: 'Edge', items: ['Route 53', 'CloudFront', 'ACM certificate'] },
      { label: 'Ingress', items: ['Application Load Balancer'] },
      { label: 'Compute', items: ['ECS on Fargate or EKS', 'images from ECR'] },
      { label: 'Data', items: ['RDS / Aurora', 'DynamoDB', 'S3'] },
      { label: 'Ops', items: ['CloudWatch', 'Secrets Manager', 'IAM roles'] },
    ] },
  },

  'security/owasp': {
    notes: [
      'Most breaches use a known weakness, not a clever one: missing authorization checks and misconfiguration top the list.',
      'Threat model new features in design review: what could go wrong, who could abuse it, what stops them.',
    ],
    troubleshooting: [
      ['A scanner reports many findings at once', 'Triage by exploitability and exposure: internet-facing and authentication paths first. Fix the class of bug (a shared helper), not just the instance.'],
      ['A user can see another user\'s data by changing an id in the URL', 'Insecure direct object reference (A01). Scope every query by the current user or tenant on the server.'],
    ],
    video: { id: '4YOpILi9Oxs', title: '7 Security risks you should never take as a developer', channel: 'Fireship' },
    visual: { kind: 'checks', caption: 'Top 3 of the OWASP Top 10:2025 and a first check for each', title: 'OWASP Top 10:2025 — quick self-check', status: 'Review', rows: [
      { label: 'A01 Broken Access Control', value: 'every endpoint checks the owner', ok: true },
      { label: 'A02 Security Misconfiguration', value: 'debug off, headers set', ok: true },
      { label: 'A03 Supply Chain Failures', value: 'dependencies scanned and pinned', ok: true },
    ] },
  },
  'security/secure-coding': {
    notes: [
      'Client-side validation is for user experience only. Validate again on the server.',
      'Log security events (failed logins, permission denials) but never passwords, tokens or full card numbers.',
      'Use the framework\'s built-in protections (CSRF tokens, template escaping) rather than writing your own.',
    ],
    troubleshooting: [
      ['CSP blocks your own scripts or styles after enabling it', 'Start with `Content-Security-Policy-Report-Only`, read the reports, then allow the specific sources or use nonces. Avoid `unsafe-inline` for scripts.'],
      ['Cookies not sent cross-site after hardening', '`SameSite=Strict` blocks them on cross-site navigation. Use `Lax` for session cookies unless you need cross-site posts, which need `None; Secure` and CSRF protection.'],
    ],
    visual: { kind: 'flow', caption: 'Defence in depth for one request', steps: [
      { label: 'TLS + headers', tone: 'gate' },
      { label: 'Authenticate', tone: 'gate' },
      { label: 'Authorize the object', tone: 'gate' },
      { label: 'Validate input', tone: 'gate' },
      { label: 'Parameterised query', tone: 'ok' },
      { label: 'Encode output', tone: 'ok' },
    ] },
  },
  'security/secrets': {
    notes: [
      'Bots scan public repositories for keys within minutes of a push. Treat any pushed secret as compromised.',
      'Different secrets per environment: a staging leak must not open production.',
    ],
    troubleshooting: [
      ['Push rejected by secret scanning', 'Remove the secret from the commit (amend or rewrite the unpushed commits), move it to the secret store, and rotate it if it ever left your machine.'],
      ['App cannot read the secret in AWS', 'The task or pod role lacks `secretsmanager:GetSecretValue` (and `kms:Decrypt` for a customer key) on that secret.'],
    ],
    visual: { kind: 'terminal', caption: 'Secrets stay out of the repository', lines: [
      '$ cat .gitignore',
      '.env',
      '$ cat .env.example',
      'DATABASE_URL=postgres://user:CHANGE_ME@localhost:5432/app',
      '$ gitleaks git .   # in CI too',
      'INF no leaks found',
    ] },
  },
  'security/supply-chain': {
    notes: [
      'Typosquatted and hijacked packages are common. Check new dependencies: maintainers, downloads, recent ownership changes.',
      'Lockfiles only help if CI installs from them (`npm ci`, `uv sync --locked`).',
    ],
    troubleshooting: [
      ['`npm audit` reports a vulnerability with no fix', 'Check whether the vulnerable code path is reachable; use `overrides` to force a patched transitive version, or replace the package.'],
      ['Dependabot opens too many PRs', 'Group updates and schedule them weekly in `dependabot.yml`; auto-merge patch updates that pass CI.'],
    ],
    visual: { kind: 'flow', caption: 'Securing what you ship', steps: [
      { label: 'Pinned deps', tone: 'ok' },
      { label: 'SCA + SAST', tone: 'gate' },
      { label: 'Build in CI', note: 'least-privilege token' },
      { label: 'Image scan', tone: 'gate' },
      { label: 'SBOM + signature', tone: 'ok' },
    ] },
  },
  'security/cloud-security': {
    notes: [
      'Wildcards (`"Action": "*"`, `"Resource": "*"`) in IAM policies are a red flag in review.',
      'Security groups: open only the ports you need, and never 0.0.0.0/0 to SSH or databases.',
    ],
    troubleshooting: [
      ['Pods are rejected after enforcing Pod Security', 'The pod spec runs as root or allows privilege escalation. Set `runAsNonRoot`, drop capabilities and use a non-root image user.'],
      ['Traffic blocked after adding a NetworkPolicy', 'Once a policy selects a pod, everything not allowed is denied. Allow DNS (port 53) and the needed ingress and egress explicitly.'],
    ],
    visual: { kind: 'layers', caption: 'Least privilege at every layer', layers: [
      { label: 'People', items: ['SSO + MFA', 'no root use'] },
      { label: 'Workloads', items: ['IAM roles per service', 'IRSA / Pod Identity'] },
      { label: 'Network', items: ['private subnets', 'security groups', 'NetworkPolicies'] },
      { label: 'Data', items: ['KMS at rest', 'TLS in transit'] },
      { label: 'Detect', items: ['CloudTrail', 'GuardDuty', 'Security Hub'] },
    ] },
  },
};

export function youtubeUrls(id) {
  const v = encodeURIComponent(id);
  return {
    watch: `https://www.youtube.com/watch?v=${v}`,
    thumbnail: `https://i.ytimg.com/vi/${v}/hqdefault.jpg`,
  };
}
