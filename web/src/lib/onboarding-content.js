// Developer onboarding tracks. Shape and conventions: see the PR description and test/onboarding-content.test.ts.

import { ONBOARDING_EXTRAS } from './onboarding-extras.js';

export const ONBOARDING_REVIEWED = '2026-12';

const TRACKS = [
  {
    id: 'frontend',
    label: 'Frontend',
    icon: 'browser',
    summary: 'Building web interfaces: the browser platform, React and Next.js, Vue, styling with Tailwind CSS, and the Vite toolchain.',
    modules: [
      {
        id: 'web-basics',
        title: 'Web platform basics',
        tags: ['HTML', 'CSS', 'TypeScript', 'Accessibility'],
        summary: 'Every framework compiles down to HTML, CSS and JavaScript. Knowing the platform makes every framework easier.',
        sections: [
          { heading: 'Know these first', items: [
            '**Semantic HTML**: use `button`, `nav`, `main`, `label` and headings in order. They give keyboard and screen reader support for free.',
            '**Modern CSS**: flexbox, grid, custom properties (`--brand`), container queries and `:has()`. Most layout problems no longer need JavaScript.',
            '**TypeScript**: write new frontend code in TypeScript. Turn on `strict` in `tsconfig.json` from day one; it is far harder to enable later.',
            '**The network tab**: read requests, status codes, caching headers and timings in the browser dev tools before guessing.',
          ] },
          { heading: 'Quality bar', rows: [
            ['Accessibility', 'Aim for WCAG 2.2 level AA: visible focus, text contrast of at least 4.5:1, every control reachable by keyboard, images with `alt` text.'],
            ['Performance', 'Track the Core Web Vitals: **LCP** (largest paint, good ≤ 2.5 s), **INP** (responsiveness, good ≤ 200 ms) and **CLS** (layout shift, good ≤ 0.1).'],
            ['Testing', 'Unit test logic with Vitest, test components the way a user uses them with Testing Library, and cover the key journeys end to end with Playwright.'],
          ] },
        ],
        links: [
          { label: 'MDN Web Docs', url: 'https://developer.mozilla.org/en-US/docs/Learn_web_development' },
          { label: 'TypeScript handbook', url: 'https://www.typescriptlang.org/docs/handbook/intro.html' },
          { label: 'WCAG 2.2 quick reference', url: 'https://www.w3.org/WAI/WCAG22/quickref/' },
          { label: 'Core Web Vitals', url: 'https://web.dev/articles/vitals' },
          { label: 'Testing Library', url: 'https://testing-library.com/docs/' },
          { label: 'Playwright', url: 'https://playwright.dev/docs/intro' },
        ],
      },
      {
        id: 'react',
        title: 'React',
        tags: ['React 19', 'Hooks', 'React Compiler'],
        summary: 'React builds interfaces from components: functions that take props and return what the screen should look like.',
        sections: [
          { heading: 'Core ideas', items: [
            '**Components are pure**: given the same props and state they return the same output. Side effects go in event handlers or, as a last resort, `useEffect`.',
            '**State**: `useState` for local values, lift state up to the closest shared parent, and use context for values many components read (theme, signed-in user).',
            '**You might not need an effect**: derive values while rendering instead of syncing them with `useEffect`. Effects are for talking to systems outside React.',
            '**Keys**: give list items a stable `key` from your data (an id), never the array index for lists that change.',
          ] },
          { heading: 'Current React', rows: [
            ['React 19', 'Actions and `useActionState` for forms, `useOptimistic`, the `use` API for reading promises and context, and `ref` as a normal prop.'],
            ['React Compiler', 'Memoizes components automatically at build time, so most hand-written `useMemo`, `useCallback` and `memo` are no longer needed.'],
            ['Server Components', 'Components that run only on the server and send no JavaScript to the browser. You use them through a framework such as Next.js.'],
          ] },
          { heading: 'Starting a project', items: [
            'For a full app, start from a framework (Next.js, React Router) as the React docs recommend.',
            'For a client-only app or widget, use Vite: `npm create vite@latest my-app -- --template react-ts`.',
          ] },
        ],
        code: { label: 'A component with state', text: `import { useState } from 'react';

export function Counter({ step = 1 }: { step?: number }) {
  const [count, setCount] = useState(0);
  return (
    <button type="button" onClick={() => setCount((c) => c + step)}>
      Clicked {count} times
    </button>
  );
}` },
        links: [
          { label: 'React: Learn', url: 'https://react.dev/learn' },
          { label: 'Rules of React', url: 'https://react.dev/reference/rules' },
          { label: 'You might not need an effect', url: 'https://react.dev/learn/you-might-not-need-an-effect' },
          { label: 'React Compiler', url: 'https://react.dev/learn/react-compiler' },
          { label: 'Creating a React app', url: 'https://react.dev/learn/creating-a-react-app' },
        ],
      },
      {
        id: 'nextjs',
        title: 'Next.js',
        tags: ['Next.js 16', 'App Router', 'Turbopack'],
        summary: 'The React framework for full-stack web apps: routing, server rendering, data fetching and deployment in one.',
        sections: [
          { heading: 'How an App Router project is laid out', rows: [
            ['`app/`', 'Each folder is a route segment. `page.tsx` makes it a page, `layout.tsx` wraps its children, `loading.tsx` and `error.tsx` handle waiting and failures.'],
            ['`app/api/.../route.ts`', 'Route handlers: your HTTP endpoints (GET, POST…) next to the pages.'],
            ['Server vs client', 'Components are **Server Components** by default. Add `\'use client\'` at the top of a file only where you need state, effects or browser APIs.'],
            ['Server Functions', 'Functions marked `\'use server\'` that forms and buttons can call to change data, without writing an API route.'],
          ] },
          { heading: 'Things that changed recently', items: [
            '**Turbopack** is the default bundler for `next dev` and `next build` since Next.js 16.',
            '**Caching is opt-in**: Next.js 16 introduced Cache Components and the `use cache` directive. Read the caching guide for the version you use; older blog posts describe defaults that no longer apply.',
            'Request APIs such as `cookies()`, `headers()` and `params` are **async**; `await` them.',
            '`middleware.ts` was renamed to `proxy.ts` in Next.js 16.',
          ] },
          { heading: 'Good habits', items: [
            'Fetch data in Server Components, close to where it is used, and pass plain data down to Client Components.',
            'Never import secrets into client code. Only variables prefixed `NEXT_PUBLIC_` reach the browser, so never put a secret in one.',
            'Check every Server Function for authentication and authorization: it is a public HTTP endpoint.',
          ] },
        ],
        code: { label: 'Create a project', text: 'npx create-next-app@latest my-app --typescript --tailwind --eslint --app\ncd my-app && npm run dev' },
        links: [
          { label: 'Next.js docs', url: 'https://nextjs.org/docs' },
          { label: 'App Router: getting started', url: 'https://nextjs.org/docs/app/getting-started' },
          { label: 'Server and Client Components', url: 'https://nextjs.org/docs/app/getting-started/server-and-client-components' },
          { label: 'Next.js 16 release notes', url: 'https://nextjs.org/blog/next-16' },
          { label: 'Upgrading to version 16', url: 'https://nextjs.org/docs/app/guides/upgrading/version-16' },
          { label: 'Next.js blog (latest releases)', url: 'https://nextjs.org/blog' },
        ],
      },
      {
        id: 'vue',
        title: 'Vue',
        tags: ['Vue 3', 'Composition API', 'Pinia', 'Nuxt'],
        summary: 'A progressive framework with single-file components, fine-grained reactivity and an official router and store.',
        sections: [
          { heading: 'Core ideas', items: [
            '**Single-file components** (`.vue`): template, `<script setup lang="ts">` and scoped styles in one file.',
            '**Composition API**: `ref()` and `reactive()` hold state, `computed()` derives values, `watch()` reacts to changes. Prefer it over the Options API in new code.',
            '**Composables**: reuse logic as `useSomething()` functions, the Vue counterpart of React hooks.',
            '**Props down, events up**: `defineProps` and `defineEmits`; use `v-model` for two-way binding on form components.',
          ] },
          { heading: 'The official stack', rows: [
            ['Vue Router', 'Client-side routing.'],
            ['Pinia', 'The recommended state store (Vuex is in maintenance).'],
            ['Nuxt', 'The full-stack framework for Vue: file-based routing and server rendering, like Next.js for React.'],
            ['Tooling', '`npm create vue@latest` scaffolds a Vite project with TypeScript, Vitest, Playwright and ESLint options.'],
          ] },
        ],
        code: { label: 'A component with state', text: `<script setup lang="ts">
import { ref, computed } from 'vue';

const count = ref(0);
const double = computed(() => count.value * 2);
</script>

<template>
  <button type="button" @click="count++">Count {{ count }} (double {{ double }})</button>
</template>` },
        links: [
          { label: 'Vue guide', url: 'https://vuejs.org/guide/introduction.html' },
          { label: 'Composition API FAQ', url: 'https://vuejs.org/guide/extras/composition-api-faq.html' },
          { label: 'Vue Router', url: 'https://router.vuejs.org/' },
          { label: 'Pinia', url: 'https://pinia.vuejs.org/' },
          { label: 'Nuxt docs', url: 'https://nuxt.com/docs' },
        ],
      },
      {
        id: 'tailwind',
        title: 'Tailwind CSS',
        tags: ['Tailwind v4', 'Utility-first'],
        summary: 'Style by composing small utility classes in your markup, with a design system defined in CSS.',
        sections: [
          { heading: 'Tailwind v4 in short', items: [
            '**CSS-first configuration**: one `@import "tailwindcss";` line, and design tokens declared in CSS with `@theme { --color-brand: … }`. `tailwind.config.js` is optional.',
            '**Automatic content detection**: no `content` array to maintain; Tailwind finds your templates itself.',
            'With Vite, use the `@tailwindcss/vite` plugin. With PostCSS (for example in Next.js), use `@tailwindcss/postcss`.',
            'Upgrading from v3: run `npx @tailwindcss/upgrade` and read the upgrade guide.',
          ] },
          { heading: 'Good habits', items: [
            'Extract repeated class lists into **components**, not into `@apply` rules.',
            'Keep tokens (colours, spacing, fonts) in `@theme` so the whole team uses the same scale.',
            'Use variants (`hover:`, `focus-visible:`, `md:`, `dark:`) instead of writing custom CSS for states and breakpoints.',
          ] },
        ],
        code: { label: 'Set up with Vite', text: `npm install tailwindcss @tailwindcss/vite

// vite.config.ts
import { defineConfig } from 'vite';
import tailwindcss from '@tailwindcss/vite';
export default defineConfig({ plugins: [tailwindcss()] });

/* src/style.css */
@import "tailwindcss";
@theme { --color-brand: oklch(0.65 0.2 250); }` },
        links: [
          { label: 'Install with Vite', url: 'https://tailwindcss.com/docs/installation/using-vite' },
          { label: 'Theme variables', url: 'https://tailwindcss.com/docs/theme' },
          { label: 'Upgrade guide (v3 → v4)', url: 'https://tailwindcss.com/docs/upgrade-guide' },
          { label: 'Tailwind CSS v4.0 announcement', url: 'https://tailwindcss.com/blog/tailwindcss-v4' },
        ],
      },
      {
        id: 'vite',
        title: 'Vite and tooling',
        tags: ['Vite 8', 'Rolldown', 'Vitest', 'ESLint'],
        summary: 'Vite is the dev server and build tool behind most modern frontends, including Vue, plain React and this portal.',
        sections: [
          { heading: 'What Vite does', items: [
            '**Dev server** with instant start and hot module replacement: it serves your source as native ES modules.',
            '**Production build**: since Vite 8 a single Rust bundler, **Rolldown**, does both dev and build (earlier versions used esbuild plus Rollup).',
            '**Environment variables**: only variables prefixed `VITE_` are exposed to client code through `import.meta.env`. Anything else stays on the build machine.',
          ] },
          { heading: 'The usual toolchain', rows: [
            ['Vitest', 'A test runner that reuses your Vite config: the same aliases and plugins in tests as in the app.'],
            ['ESLint + Prettier', 'Lint for bugs and keep formatting automatic. Run both in CI and in a pre-commit hook.'],
            ['Package manager', 'Commit the lockfile and install with `npm ci` (or `pnpm install --frozen-lockfile`) in CI, so builds are reproducible.'],
          ] },
        ],
        code: { label: 'Create and run a project', text: 'npm create vite@latest my-app -- --template react-ts   # or vue-ts\ncd my-app && npm install && npm run dev\nnpm run build && npm run preview' },
        links: [
          { label: 'Vite guide', url: 'https://vite.dev/guide/' },
          { label: 'Env variables and modes', url: 'https://vite.dev/guide/env-and-mode' },
          { label: 'Announcing Vite 8', url: 'https://vite.dev/blog/announcing-vite8' },
          { label: 'Vitest', url: 'https://vitest.dev/guide/' },
          { label: 'ESLint', url: 'https://eslint.org/docs/latest/use/getting-started' },
        ],
      },
    ],
  },

  {
    id: 'backend',
    label: 'Backend',
    icon: 'terminal',
    summary: 'Building services and APIs: shared fundamentals, then Python (FastAPI, Django) and Java (Spring Boot).',
    modules: [
      {
        id: 'api-fundamentals',
        title: 'API and service fundamentals',
        tags: ['REST', 'OpenAPI', '12-factor', 'Observability'],
        summary: 'What every backend service needs, whatever the language.',
        sections: [
          { heading: 'Design the contract first', items: [
            'Describe the API in **OpenAPI** and review it before coding. Generate clients and docs from it.',
            'Use HTTP properly: nouns for resources, the right verbs and status codes (`201` on create, `404`, `409`, `422`), and one consistent error body.',
            'Make writes **idempotent** where clients may retry (an `Idempotency-Key` header or a natural key).',
            'Version breaking changes and paginate every list endpoint.',
          ] },
          { heading: 'Run it like a service', rows: [
            ['Configuration', 'Read config from the environment, never from code (the twelve-factor app). Secrets come from a secret store.'],
            ['Statelessness', 'Keep no session state in process memory, so any instance can serve any request and you can scale out.'],
            ['Health', 'Expose a liveness and a readiness endpoint for the load balancer and Kubernetes.'],
            ['Observability', 'Structured (JSON) logs with a request id, metrics, and traces with OpenTelemetry.'],
            ['Database changes', 'Versioned migrations (Alembic, Flyway or Liquibase) that run in the pipeline, never by hand.'],
          ] },
        ],
        links: [
          { label: 'OpenAPI specification', url: 'https://spec.openapis.org/oas/latest.html' },
          { label: 'The twelve-factor app', url: 'https://12factor.net/' },
          { label: 'OpenTelemetry docs', url: 'https://opentelemetry.io/docs/' },
          { label: 'HTTP status codes (MDN)', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Status' },
        ],
      },
      {
        id: 'python',
        title: 'Python essentials',
        tags: ['Python 3', 'uv', 'Ruff', 'pytest', 'type hints'],
        summary: 'Set up a modern Python project: one tool for environments and dependencies, one for lint and format, typed code and pytest.',
        sections: [
          { heading: 'Project setup', items: [
            'Use a **supported Python 3 release** (check the status page; avoid versions past end of life).',
            '**uv** manages Python versions, virtual environments, dependencies and the lockfile (`uv.lock`) in one fast tool. Poetry or pip with `venv` also work; pick one per repo.',
            'Declare everything in `pyproject.toml`; commit the lockfile.',
            '**Ruff** lints and formats (replaces flake8, isort and black). Run `ruff check` and `ruff format` in CI.',
          ] },
          { heading: 'Write maintainable Python', items: [
            'Add **type hints** to every function and check them with mypy or pyright in CI.',
            'Validate input at the edge with **Pydantic** models rather than passing raw dicts around.',
            'Test with **pytest**: plain `assert`, fixtures for setup, `pytest-cov` for coverage, and `pytest -x` to stop at the first failure.',
            'Use `async` code only with async libraries all the way down (an async web framework, an async DB driver).',
          ] },
        ],
        code: { label: 'Start a project with uv', text: 'uv init my-service && cd my-service\nuv add fastapi "uvicorn[standard]" pydantic\nuv add --dev pytest pytest-cov ruff mypy\nuv run ruff check . && uv run pytest' },
        links: [
          { label: 'Python docs', url: 'https://docs.python.org/3/' },
          { label: 'Python version status', url: 'https://devguide.python.org/versions/' },
          { label: 'uv', url: 'https://docs.astral.sh/uv/' },
          { label: 'Ruff', url: 'https://docs.astral.sh/ruff/' },
          { label: 'pytest', url: 'https://docs.pytest.org/en/stable/' },
          { label: 'mypy', url: 'https://mypy.readthedocs.io/en/stable/' },
        ],
      },
      {
        id: 'python-web',
        title: 'Python web frameworks',
        tags: ['FastAPI', 'Django', 'SQLAlchemy'],
        summary: 'FastAPI for typed APIs and microservices, Django when you want batteries included (ORM, admin, auth).',
        sections: [
          { heading: 'Which one', rows: [
            ['FastAPI', 'Async, type-hint driven APIs with Pydantic validation and an OpenAPI document and docs page generated for you. Pair it with SQLAlchemy and Alembic for the database.'],
            ['Django', 'A full framework: ORM, migrations, admin site, authentication, forms. Add Django REST Framework or Django Ninja for APIs. Secure defaults (CSRF, XSS escaping) out of the box.'],
            ['Flask', 'Minimal and flexible; you choose every extension yourself.'],
          ] },
          { heading: 'Production notes', items: [
            'Run FastAPI behind an ASGI server (Uvicorn, or Gunicorn with Uvicorn workers); Django behind Gunicorn or an ASGI server.',
            'Use dependency injection (FastAPI `Depends`) for the DB session and the current user so tests can override them.',
            'Run `python manage.py check --deploy` before a Django release.',
          ] },
        ],
        code: { label: 'A FastAPI endpoint and its test', text: `from fastapi import FastAPI
from fastapi.testclient import TestClient
from pydantic import BaseModel

app = FastAPI()

class Item(BaseModel):
    name: str
    price: float

@app.post("/items", status_code=201)
def create_item(item: Item) -> Item:
    return item

def test_create_item():
    res = TestClient(app).post("/items", json={"name": "pen", "price": 1.5})
    assert res.status_code == 201` },
        links: [
          { label: 'FastAPI', url: 'https://fastapi.tiangolo.com/' },
          { label: 'Django docs', url: 'https://docs.djangoproject.com/en/stable/' },
          { label: 'Django deployment checklist', url: 'https://docs.djangoproject.com/en/stable/howto/deployment/checklist/' },
          { label: 'Pydantic', url: 'https://docs.pydantic.dev/latest/' },
          { label: 'SQLAlchemy', url: 'https://docs.sqlalchemy.org/' },
        ],
      },
      {
        id: 'java',
        title: 'Java essentials',
        tags: ['Java 25 LTS', 'Maven', 'Gradle', 'JUnit'],
        summary: 'Modern Java is concise: records, sealed types, pattern matching and virtual threads.',
        sections: [
          { heading: 'Toolchain', items: [
            'Use a current **LTS** JDK (Java 25 is the latest LTS; 21 and 17 are still widely used). Get it from a vendor build such as Eclipse Temurin or Amazon Corretto, and manage versions with SDKMAN!.',
            'Build with **Maven** or **Gradle**, and always through the wrapper committed to the repo (`./mvnw`, `./gradlew`) so everyone uses the same version.',
          ] },
          { heading: 'Modern language features', rows: [
            ['Records', 'Immutable data carriers: `record Money(BigDecimal amount, String currency) {}`.'],
            ['Sealed types + pattern matching', '`switch` over a sealed interface is checked for completeness by the compiler.'],
            ['Virtual threads', 'Cheap threads (Java 21+) let blocking, thread-per-request code scale without reactive frameworks.'],
            ['`var`, text blocks, `Optional`', 'Less boilerplate; return `Optional` instead of `null` from lookups.'],
          ] },
          { heading: 'Testing', items: [
            '**JUnit** for tests, **AssertJ** for readable assertions, **Mockito** for mocks.',
            '**Testcontainers** starts a real PostgreSQL, Kafka or Redis in Docker for integration tests.',
            '**JaCoCo** measures coverage and feeds SonarQube.',
          ] },
        ],
        links: [
          { label: 'Learn Java (dev.java)', url: 'https://dev.java/learn/' },
          { label: 'Maven guides', url: 'https://maven.apache.org/guides/' },
          { label: 'Gradle user guide', url: 'https://docs.gradle.org/current/userguide/userguide.html' },
          { label: 'JUnit', url: 'https://junit.org/' },
          { label: 'Testcontainers', url: 'https://testcontainers.com/' },
          { label: 'JaCoCo', url: 'https://www.eclemma.org/jacoco/' },
        ],
      },
      {
        id: 'spring-boot',
        title: 'Spring Boot',
        tags: ['Spring Boot 4', 'Spring Framework 7', 'Actuator'],
        summary: 'The standard way to build Java services: auto-configuration, embedded server, production features built in.',
        sections: [
          { heading: 'Essentials', items: [
            'Generate a project at **start.spring.io** with Web, Validation, Data JPA, Actuator and Security.',
            'Spring Boot 4 (on Spring Framework 7) needs Java 17 or later and is built for Java 25; it moves to Jakarta EE 11 and JSpecify null-safety annotations. Read the release notes before upgrading from 3.x.',
            'Use **constructor injection** (no field `@Autowired`), keep controllers thin, and put logic in services.',
            'Validate request bodies with `@Valid` and Jakarta Bean Validation annotations, and map errors with `@RestControllerAdvice` (Problem Details, RFC 9457).',
          ] },
          { heading: 'Production features', rows: [
            ['Actuator', '`/actuator/health` (with liveness and readiness groups for Kubernetes), metrics and info. Expose only what you need.'],
            ['Configuration', '`application.yml` plus profiles; override with environment variables in each environment.'],
            ['Testing', '`@SpringBootTest` for the full app, slices like `@WebMvcTest` and `@DataJpaTest` for speed, Testcontainers for the database.'],
            ['Container images', '`./mvnw spring-boot:build-image` builds an OCI image with Cloud Native Buildpacks, no Dockerfile needed.'],
          ] },
        ],
        code: { label: 'A REST controller', text: `@RestController
@RequestMapping("/items")
class ItemController {
  private final ItemService items;
  ItemController(ItemService items) { this.items = items; }

  @PostMapping
  @ResponseStatus(HttpStatus.CREATED)
  Item create(@Valid @RequestBody Item item) {
    return items.save(item);
  }
}` },
        links: [
          { label: 'Spring Boot docs', url: 'https://docs.spring.io/spring-boot/index.html' },
          { label: 'Spring Initializr', url: 'https://start.spring.io/' },
          { label: 'Spring Boot 4.0 release notes', url: 'https://github.com/spring-projects/spring-boot/wiki/Spring-Boot-4.0-Release-Notes' },
          { label: 'Spring guides', url: 'https://spring.io/guides' },
        ],
      },
    ],
  },

  {
    id: 'cicd',
    label: 'CI/CD',
    icon: 'workflow',
    summary: 'Automating the path from commit to production: automated tests, SonarQube quality gates, security scans and human approval before release.',
    modules: [
      {
        id: 'pipeline',
        title: 'Anatomy of a pipeline',
        tags: ['CI', 'CD', 'Trunk-based'],
        summary: 'Continuous integration proves every change works; continuous delivery makes every green build releasable.',
        sections: [
          { heading: 'A typical pipeline', steps: true, items: [
            '**Pull request opened**: lint, type check, unit tests and build run on every push.',
            '**Quality gate**: SonarQube analyses the change (coverage, bugs, smells, duplication, security hotspots) and fails the pipeline if the gate fails.',
            '**Security scans**: dependency audit, secret scan and static analysis (SAST).',
            '**Code review**: at least one human approves, and required checks must be green before merge.',
            '**Merge to main**: build the artifact once (a container image tagged with the commit SHA) and push it to a registry.',
            '**Deploy to staging** automatically, run integration and end-to-end tests there.',
            '**Human approval gate**: a named approver releases to production.',
            '**Deploy to production** with a safe strategy (rolling, blue/green or canary) and watch health checks; roll back automatically on failure.',
          ] },
          { heading: 'Principles', items: [
            '**Build once, promote the same artifact** through every environment. Never rebuild for production.',
            'Keep the main branch always releasable; merge small changes often (trunk-based development).',
            'Keep the PR pipeline fast (aim for under ten minutes); move slow suites to after merge or run them in parallel.',
            'Measure delivery with the **DORA metrics**: deployment frequency, lead time for changes, change failure rate and time to recover.',
          ] },
        ],
        links: [
          { label: 'GitHub Actions docs', url: 'https://docs.github.com/en/actions' },
          { label: 'GitLab CI/CD docs', url: 'https://docs.gitlab.com/ci/' },
          { label: 'Jenkins pipeline', url: 'https://www.jenkins.io/doc/book/pipeline/' },
          { label: 'DORA metrics', url: 'https://dora.dev/guides/dora-metrics-four-keys/' },
          { label: 'Trunk-based development', url: 'https://trunkbaseddevelopment.com/' },
        ],
      },
      {
        id: 'unit-tests',
        title: 'Automated tests in the pipeline',
        tags: ['Unit', 'Integration', 'E2E', 'Coverage'],
        summary: 'Tests are what let you merge and deploy without fear. Make them fast, reliable and required.',
        sections: [
          { heading: 'The test pyramid', rows: [
            ['Unit', 'Many, fast, no network: Vitest or Jest, pytest, JUnit. Run on every push.'],
            ['Integration', 'Real database or queue in a container (Testcontainers, Docker Compose services in CI).'],
            ['End to end', 'A few key user journeys through the real UI with Playwright, against staging or a preview environment.'],
          ] },
          { heading: 'Rules that keep a suite healthy', items: [
            'Make the test job a **required status check** so nothing merges red.',
            'Publish coverage reports (JaCoCo XML, `coverage.xml`, `lcov.info`) so SonarQube can gate on coverage of **new code**.',
            'Treat a flaky test as a bug: fix it or quarantine it with a ticket, never retry until green.',
            'Stub external services (payment, email, AWS) in unit tests; no test should depend on the internet.',
          ] },
        ],
        code: { label: 'GitHub Actions: tests on every pull request', text: `name: ci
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
      - run: npm test -- --coverage` },
        links: [
          { label: 'Building and testing in GitHub Actions', url: 'https://docs.github.com/en/actions/use-cases-and-examples/building-and-testing' },
          { label: 'Required status checks', url: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-protected-branches/about-protected-branches' },
          { label: 'Testcontainers', url: 'https://testcontainers.com/' },
          { label: 'Playwright CI guide', url: 'https://playwright.dev/docs/ci' },
        ],
      },
      {
        id: 'sonarqube',
        title: 'SonarQube quality gates',
        tags: ['SonarQube', 'Static analysis', 'Clean as You Code'],
        summary: 'SonarQube analyses every change and blocks the merge when it does not meet the quality gate.',
        sections: [
          { heading: 'How it works', items: [
            'A **scanner** runs in the pipeline and sends the analysis (and your coverage report) to SonarQube Server or SonarQube Cloud.',
            'A **quality gate** is a set of conditions. The built-in **Sonar way** gate checks **new code** only: no new issues, all new security hotspots reviewed, enough coverage (80% by default) and little duplication (3% by default) on the lines you changed.',
            'Focusing on new code ("Clean as You Code") means legacy code gets better with every change without blocking the team on old debt.',
            'Pull request decoration shows the result on the PR; make the gate a required check.',
          ] },
          { heading: 'Setting it up', steps: true, items: [
            'Create the project in SonarQube and a token; store it as a CI secret (`SONAR_TOKEN`) with the server URL (`SONAR_HOST_URL`).',
            'Generate coverage in your test step (JaCoCo, `pytest --cov --cov-report=xml`, `vitest --coverage`).',
            'Run the scanner: the Maven or Gradle plugin for Java, the SonarQube scan action or CLI for everything else.',
            'Wait for the gate (`sonar.qualitygate.wait=true`) so the job fails when the gate fails.',
          ] },
        ],
        code: { label: 'GitHub Actions: scan and wait for the gate', text: `      - uses: SonarSource/sonarqube-scan-action@v6
        env:
          SONAR_TOKEN: \${{ secrets.SONAR_TOKEN }}
          SONAR_HOST_URL: \${{ vars.SONAR_HOST_URL }}
        with:
          args: >
            -Dsonar.projectKey=my-service
            -Dsonar.qualitygate.wait=true` },
        links: [
          { label: 'SonarQube Server docs', url: 'https://docs.sonarsource.com/sonarqube-server/' },
          { label: 'SonarQube Cloud docs', url: 'https://docs.sonarsource.com/sonarqube-cloud/' },
          { label: 'SonarQube scan action', url: 'https://github.com/SonarSource/sonarqube-scan-action' },
          { label: 'Quality gate action', url: 'https://github.com/SonarSource/sonarqube-quality-gate-action' },
        ],
      },
      {
        id: 'approvals',
        title: 'Human approval gates',
        tags: ['Code review', 'Environments', 'Release approval'],
        summary: 'Automation does the checking; people make the decisions that matter: merging code and releasing to production.',
        sections: [
          { heading: 'Where people approve', rows: [
            ['Merge', 'Branch protection or a ruleset on `main`: pull request required, at least one approving review, CODEOWNERS for sensitive paths, required status checks, no force pushes.'],
            ['Production release', 'A protected **environment** (`production`) with required reviewers: the deploy job pauses until a named person approves. Add a wait timer or allow only the `main` branch.'],
            ['Change record', 'The approval, the commit, the test results and the quality gate are all linked to the run, which gives you an audit trail.'],
          ] },
          { heading: 'Good practice', items: [
            'Approvers should see what they approve: link the release notes, the staging URL and the test results in the run.',
            'Prevent self-approval for production, and keep the approver list small and current.',
            'Production credentials are scoped to the protected environment, so only an approved job can use them.',
            'In this portal, **Workflows** can include a **Human approval** step for the same reason: agents do the work, a person signs off.',
          ] },
        ],
        code: { label: 'GitHub Actions: a deploy that waits for approval', text: `  deploy-prod:
    needs: [test, deploy-staging]
    runs-on: ubuntu-latest
    environment: production   # required reviewers are set on this environment
    permissions: { id-token: write, contents: read }
    steps:
      - run: ./scripts/deploy.sh \${{ github.sha }}` },
        links: [
          { label: 'Deployment environments and reviewers', url: 'https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/control-deployments' },
          { label: 'Rulesets', url: 'https://docs.github.com/en/repositories/configuring-branches-and-merges-in-your-repository/managing-rulesets/about-rulesets' },
          { label: 'CODEOWNERS', url: 'https://docs.github.com/en/repositories/managing-your-repositorys-settings-and-features/customizing-your-repository/about-code-owners' },
          { label: 'GitLab protected environments', url: 'https://docs.gitlab.com/ci/environments/protected_environments/' },
        ],
      },
      {
        id: 'release',
        title: 'Release strategies and GitOps',
        tags: ['Blue/green', 'Canary', 'Argo CD', 'Feature flags'],
        summary: 'Deploying is not the same as releasing: ship safely, expose gradually, roll back fast.',
        sections: [
          { heading: 'Strategies', rows: [
            ['Rolling', 'Replace instances a few at a time; the Kubernetes Deployment default.'],
            ['Blue/green', 'Run the new version next to the old one and switch traffic at once; switch back to roll back.'],
            ['Canary', 'Send a small share of traffic to the new version, watch error rate and latency, then increase.'],
            ['Feature flags', 'Merge code switched off, and turn it on for some users without a deploy.'],
          ] },
          { heading: 'GitOps', items: [
            'The desired state of each environment lives in Git; a controller such as **Argo CD** or **Flux** applies it to the cluster.',
            'A release is a pull request that changes the image tag, so the approval and the history live in Git too.',
          ] },
        ],
        links: [
          { label: 'Argo CD', url: 'https://argo-cd.readthedocs.io/en/stable/' },
          { label: 'Flux', url: 'https://fluxcd.io/flux/' },
          { label: 'Argo Rollouts (canary, blue/green)', url: 'https://argoproj.github.io/argo-rollouts/' },
          { label: 'OpenFeature (feature flags)', url: 'https://openfeature.dev/docs/reference/intro' },
        ],
      },
    ],
  },

  {
    id: 'deployment',
    label: 'Deployment',
    icon: 'cloud',
    summary: 'Packaging and running services: Docker images, Kubernetes, and AWS.',
    modules: [
      {
        id: 'docker',
        title: 'Docker',
        tags: ['Dockerfile', 'Multi-stage', 'Compose'],
        summary: 'Package the app and everything it needs into an image that runs the same on a laptop, in CI and in production.',
        sections: [
          { heading: 'Write good images', items: [
            '**Multi-stage builds**: compile in a full SDK image, copy only the result into a small runtime image.',
            'Pin a specific base image tag (or digest) and rebuild regularly to pick up security patches.',
            'Order layers from least to most often changed: dependencies first, then source, to make the cache work.',
            'Add a `.dockerignore` (`node_modules`, `.git`, `.env`) so secrets and junk never enter the build context.',
            'Run as a **non-root user**, and never bake secrets into an image or a build argument.',
          ] },
          { heading: 'Locally', items: [
            '**Docker Compose** (`compose.yml`) starts the app with its database and other services: `docker compose up --build`.',
            'Use health checks in Compose so services wait for the database to be ready.',
          ] },
        ],
        code: { label: 'Multi-stage Dockerfile (Node)', text: `FROM node:22-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

FROM node:22-slim
WORKDIR /app
ENV NODE_ENV=production
COPY --from=build /app/package*.json ./
RUN npm ci --omit=dev
COPY --from=build /app/dist ./dist
USER node
EXPOSE 3000
CMD ["node", "dist/server.js"]` },
        links: [
          { label: 'Docker get started', url: 'https://docs.docker.com/get-started/' },
          { label: 'Building best practices', url: 'https://docs.docker.com/build/building/best-practices/' },
          { label: 'Multi-stage builds', url: 'https://docs.docker.com/build/building/multi-stage/' },
          { label: 'Docker Compose', url: 'https://docs.docker.com/compose/' },
        ],
      },
      {
        id: 'kubernetes',
        title: 'Kubernetes',
        tags: ['Deployments', 'Services', 'Probes', 'Helm'],
        summary: 'Kubernetes runs containers across a cluster, keeps the desired number running, and rolls out new versions.',
        sections: [
          { heading: 'The objects you use every day', rows: [
            ['Pod', 'One or more containers scheduled together. You rarely create pods directly.'],
            ['Deployment', 'Keeps N replicas of a pod template running and does rolling updates.'],
            ['Service', 'A stable name and virtual IP in front of a set of pods.'],
            ['Ingress / Gateway API', 'Routes HTTP(S) traffic from outside to Services. The Gateway API is the newer, more expressive option.'],
            ['ConfigMap / Secret', 'Configuration and sensitive values injected as environment variables or files.'],
            ['HorizontalPodAutoscaler', 'Adds or removes replicas based on CPU, memory or custom metrics.'],
          ] },
          { heading: 'Production checklist', items: [
            'Set **resource requests and limits** on every container.',
            'Define **readiness, liveness and startup probes** so traffic only reaches ready pods and stuck ones restart.',
            'Run at least two replicas and add a **PodDisruptionBudget**.',
            'Apply the **restricted Pod Security Standard**: non-root, read-only root filesystem, no privilege escalation.',
            'Package manifests with **Helm** or **Kustomize**, and deploy them through the pipeline or GitOps, not with `kubectl apply` from a laptop.',
          ] },
        ],
        code: { label: 'A Deployment with probes and limits', text: `apiVersion: apps/v1
kind: Deployment
metadata: { name: api }
spec:
  replicas: 2
  selector: { matchLabels: { app: api } }
  template:
    metadata: { labels: { app: api } }
    spec:
      containers:
        - name: api
          image: 123456789012.dkr.ecr.ap-southeast-1.amazonaws.com/api:3f2c1ab
          ports: [{ containerPort: 8080 }]
          resources:
            requests: { cpu: 250m, memory: 256Mi }
            limits: { memory: 512Mi }
          readinessProbe: { httpGet: { path: /health/ready, port: 8080 } }
          livenessProbe: { httpGet: { path: /health/live, port: 8080 } }
          securityContext: { runAsNonRoot: true, allowPrivilegeEscalation: false }` },
        links: [
          { label: 'Kubernetes concepts', url: 'https://kubernetes.io/docs/concepts/' },
          { label: 'Probes', url: 'https://kubernetes.io/docs/concepts/configuration/liveness-readiness-startup-probes/' },
          { label: 'Resource management', url: 'https://kubernetes.io/docs/concepts/configuration/manage-resources-containers/' },
          { label: 'Gateway API', url: 'https://gateway-api.sigs.k8s.io/' },
          { label: 'Helm docs', url: 'https://helm.sh/docs/' },
          { label: 'Kubernetes releases', url: 'https://kubernetes.io/releases/' },
        ],
      },
      {
        id: 'aws',
        title: 'AWS',
        tags: ['ECR', 'ECS Fargate', 'EKS', 'Lambda', 'IaC'],
        summary: 'Where containers and functions usually run in production, and how to manage it all as code.',
        sections: [
          { heading: 'Choosing a compute service', rows: [
            ['ECS on Fargate', 'Run containers without managing servers or a cluster. The simplest choice for most container services.'],
            ['EKS', 'Managed Kubernetes. Choose it when you need the Kubernetes ecosystem or run on several clouds.'],
            ['Lambda', 'Functions billed per request. Good for event-driven work and spiky, low-volume APIs.'],
            ['App Runner / Amplify', 'Push-button hosting for a web service or a frontend.'],
          ] },
          { heading: 'The pieces around it', items: [
            '**ECR** stores your images; turn on image scanning.',
            '**Application Load Balancer** in front of services, with TLS certificates from **ACM**.',
            '**RDS / Aurora** or **DynamoDB** for data; **S3** for files; **CloudWatch** for logs, metrics and alarms.',
            'Secrets in **Secrets Manager** or **SSM Parameter Store**, never in environment files in the repo.',
            'Define all of it as code with **AWS CDK**, **CloudFormation** or **Terraform**, reviewed through pull requests.',
            'Let CI deploy with **OIDC** and a short-lived IAM role instead of long-lived access keys.',
          ] },
        ],
        links: [
          { label: 'Amazon ECS developer guide', url: 'https://docs.aws.amazon.com/AmazonECS/latest/developerguide/Welcome.html' },
          { label: 'Amazon EKS user guide', url: 'https://docs.aws.amazon.com/eks/latest/userguide/what-is-eks.html' },
          { label: 'AWS Lambda', url: 'https://docs.aws.amazon.com/lambda/latest/dg/welcome.html' },
          { label: 'AWS CDK', url: 'https://docs.aws.amazon.com/cdk/v2/guide/home.html' },
          { label: 'Terraform', url: 'https://developer.hashicorp.com/terraform/docs' },
          { label: 'GitHub Actions OIDC with AWS', url: 'https://docs.github.com/en/actions/security-for-github-actions/security-hardening-your-deployments/configuring-openid-connect-in-amazon-web-services' },
          { label: 'AWS Well-Architected', url: 'https://aws.amazon.com/architecture/well-architected/' },
        ],
      },
    ],
  },

  {
    id: 'security',
    label: 'Security',
    icon: 'lock',
    summary: 'Security best practice across the stack: the OWASP Top 10, secrets, the software supply chain, and cloud and container hardening.',
    modules: [
      {
        id: 'owasp',
        title: 'OWASP Top 10 (2025)',
        tags: ['OWASP', 'AppSec'],
        summary: 'The most critical web application risks. Every developer should recognise all ten.',
        sections: [
          { heading: 'The list', rows: [
            ['A01 Broken Access Control', 'Check on the server, on every request, that this user may do this to this object. Deny by default.'],
            ['A02 Security Misconfiguration', 'Default passwords, verbose errors, open storage buckets, missing security headers.'],
            ['A03 Software Supply Chain Failures', 'Vulnerable or malicious dependencies, compromised build tools and pipelines.'],
            ['A04 Cryptographic Failures', 'Data sent or stored unencrypted, weak algorithms, home-made crypto.'],
            ['A05 Injection', 'SQL, NoSQL, OS command and cross-site scripting. Use parameterised queries and contextual output encoding.'],
            ['A06 Insecure Design', 'Missing threat modelling and abuse cases; flaws no amount of clean code can fix.'],
            ['A07 Authentication Failures', 'Weak passwords, no MFA, broken session handling. Use a proven identity provider.'],
            ['A08 Software or Data Integrity Failures', 'Unsigned updates, unsafe deserialisation, untrusted CI/CD inputs.'],
            ['A09 Security Logging and Alerting Failures', 'Attacks that nobody sees because nothing is logged or nobody is alerted.'],
            ['A10 Mishandling of Exceptional Conditions', 'Errors that fail open, leak details, or leave the system in a bad state.'],
          ] },
        ],
        links: [
          { label: 'OWASP Top 10:2025', url: 'https://owasp.org/Top10/2025/' },
          { label: 'OWASP Cheat Sheet Series', url: 'https://cheatsheetseries.owasp.org/' },
          { label: 'OWASP ASVS', url: 'https://owasp.org/www-project-application-security-verification-standard/' },
          { label: 'OWASP Top 10 for LLM applications', url: 'https://genai.owasp.org/llm-top-10/' },
        ],
      },
      {
        id: 'secure-coding',
        title: 'Secure coding habits',
        tags: ['Input validation', 'Auth', 'Headers'],
        summary: 'The everyday habits that prevent most vulnerabilities.',
        sections: [
          { heading: 'In the code', items: [
            '**Validate input** at every boundary with a schema (Pydantic, Bean Validation, Zod); reject what you do not expect.',
            '**Parameterise queries**; never build SQL or shell commands by string concatenation.',
            '**Encode output** for its context. React, Vue and Django templates escape by default; avoid `dangerouslySetInnerHTML` and `v-html` with user data.',
            '**Authorise every request** on the server, including Server Functions and internal APIs. Hiding a button is not access control.',
            'Hash passwords with **Argon2id** or **bcrypt** (or better, use an identity provider with MFA).',
            'Return generic error messages to clients and log the details on the server.',
          ] },
          { heading: 'In the browser', items: [
            'Send security headers: **Content-Security-Policy**, `Strict-Transport-Security`, `X-Content-Type-Options: nosniff`, and a frame policy.',
            'Session cookies: `HttpOnly`, `Secure`, `SameSite=Lax` or `Strict`.',
            'Configure CORS with an explicit allow list; never reflect any origin with credentials.',
          ] },
          { heading: 'With AI coding agents', items: [
            'Review agent-written code like any other contribution: same tests, same quality gate, same human approval.',
            'Treat text an agent reads (issues, web pages, files) as untrusted input that can carry prompt injection; give agents the least access they need.',
          ] },
        ],
        links: [
          { label: 'Input validation cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Input_Validation_Cheat_Sheet.html' },
          { label: 'Password storage cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Password_Storage_Cheat_Sheet.html' },
          { label: 'Content-Security-Policy (MDN)', url: 'https://developer.mozilla.org/en-US/docs/Web/HTTP/Headers/Content-Security-Policy' },
          { label: 'HTTP headers cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/HTTP_Headers_Cheat_Sheet.html' },
        ],
      },
      {
        id: 'secrets',
        title: 'Secrets management',
        tags: ['Secrets', 'Rotation', 'Scanning'],
        summary: 'A leaked key is one of the fastest ways to lose a system. Keep secrets out of code and make them short-lived.',
        sections: [
          { heading: 'Rules', items: [
            'Never commit secrets. Keep `.env` in `.gitignore` and commit a `.env.example` with placeholder values.',
            'Store secrets in a manager (AWS Secrets Manager, SSM Parameter Store, HashiCorp Vault) or your CI\'s encrypted secrets.',
            'Prefer **short-lived credentials** (OIDC federation, IAM roles) over long-lived keys; rotate anything long-lived.',
            'Turn on **secret scanning and push protection** in the repository, and run gitleaks or a similar scanner in CI.',
            'If a secret leaks: **revoke and rotate it first**, then clean history. Deleting the commit is not enough.',
          ] },
        ],
        links: [
          { label: 'Secrets management cheat sheet', url: 'https://cheatsheetseries.owasp.org/cheatsheets/Secrets_Management_Cheat_Sheet.html' },
          { label: 'GitHub secret scanning', url: 'https://docs.github.com/en/code-security/secret-scanning/about-secret-scanning' },
          { label: 'AWS Secrets Manager', url: 'https://docs.aws.amazon.com/secretsmanager/latest/userguide/intro.html' },
          { label: 'gitleaks', url: 'https://github.com/gitleaks/gitleaks' },
        ],
      },
      {
        id: 'supply-chain',
        title: 'Supply chain and pipeline security',
        tags: ['SCA', 'SAST', 'SBOM', 'SLSA'],
        summary: 'Your app is mostly other people\'s code, built by a pipeline. Both need protecting.',
        sections: [
          { heading: 'Scan automatically', rows: [
            ['Dependencies (SCA)', 'Dependabot or Renovate for updates; `npm audit`, `pip-audit` or OWASP Dependency-Check in CI.'],
            ['Code (SAST)', 'CodeQL, Semgrep or SonarQube security rules on every pull request.'],
            ['Images', 'Trivy or Grype on the built image; block critical vulnerabilities that have a fix.'],
            ['Infrastructure as code', 'Checkov or Trivy config scanning for Terraform, CloudFormation and Kubernetes manifests.'],
          ] },
          { heading: 'Harden the pipeline', items: [
            'Pin third-party actions to a full commit SHA and give `GITHUB_TOKEN` the least permissions (`permissions:` block).',
            'Never run untrusted pull request code with secrets available.',
            'Generate an **SBOM** for each release and sign images (Sigstore cosign); aim for SLSA build provenance.',
            'Commit lockfiles and install with `npm ci` or `--frozen-lockfile` so builds use exactly the reviewed versions.',
          ] },
        ],
        links: [
          { label: 'SLSA', url: 'https://slsa.dev/' },
          { label: 'Security hardening for GitHub Actions', url: 'https://docs.github.com/en/actions/security-for-github-actions/security-guides/security-hardening-for-github-actions' },
          { label: 'Dependabot', url: 'https://docs.github.com/en/code-security/dependabot' },
          { label: 'CodeQL', url: 'https://codeql.github.com/docs/' },
          { label: 'Trivy', url: 'https://trivy.dev/' },
          { label: 'Sigstore', url: 'https://docs.sigstore.dev/' },
          { label: 'OpenSSF Scorecard', url: 'https://scorecard.dev/' },
        ],
      },
      {
        id: 'cloud-security',
        title: 'Cloud and container security',
        tags: ['IAM', 'Kubernetes', 'Network'],
        summary: 'Least privilege, encryption everywhere, and an audit trail.',
        sections: [
          { heading: 'AWS', items: [
            'Use IAM Identity Center for people and IAM roles for workloads; no long-lived access keys, MFA on every human account, the root user locked away.',
            'Grant least privilege and review it with IAM Access Analyzer.',
            'Turn on CloudTrail, GuardDuty and Security Hub; block public access on S3 at the account level.',
            'Encrypt data at rest with KMS and in transit with TLS; keep databases in private subnets.',
          ] },
          { heading: 'Kubernetes and containers', items: [
            'Enforce the restricted **Pod Security Standard**, run as non-root, and drop Linux capabilities.',
            'Use **NetworkPolicies** to allow only the traffic a service needs.',
            'Use RBAC with least privilege; give workloads their own service accounts (IRSA or EKS Pod Identity on AWS).',
            'Use small base images (distroless, slim) and rebuild them often.',
          ] },
        ],
        links: [
          { label: 'IAM security best practices', url: 'https://docs.aws.amazon.com/IAM/latest/UserGuide/best-practices.html' },
          { label: 'AWS security pillar', url: 'https://docs.aws.amazon.com/wellarchitected/latest/security-pillar/welcome.html' },
          { label: 'Kubernetes security', url: 'https://kubernetes.io/docs/concepts/security/' },
          { label: 'Pod Security Standards', url: 'https://kubernetes.io/docs/concepts/security/pod-security-standards/' },
          { label: 'Docker security', url: 'https://docs.docker.com/engine/security/' },
        ],
      },
    ],
  },
];

export const ONBOARDING_TRACKS = TRACKS.map((t) => ({
  ...t,
  modules: t.modules.map((m) => ({ ...m, ...(ONBOARDING_EXTRAS[`${t.id}/${m.id}`] ?? {}) })),
}));

export function plainText(text) {
  return String(text ?? '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

export function moduleText(mod) {
  const parts = [mod.title, mod.summary, ...(mod.tags ?? [])];
  for (const s of mod.sections ?? []) {
    parts.push(s.heading, ...(s.items ?? []));
    for (const [term, desc] of s.rows ?? []) parts.push(term, desc);
  }
  parts.push(...(mod.notes ?? []));
  for (const [symptom, fix] of mod.troubleshooting ?? []) parts.push(symptom, fix);
  if (mod.video) parts.push(mod.video.title);
  if (mod.code) parts.push(mod.code.label, mod.code.text);
  for (const l of mod.links ?? []) parts.push(l.label);
  return plainText(parts.join(' ')).toLowerCase();
}

export function searchModules(track, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!track) return [];
  if (words.length === 0) return track.modules;
  return track.modules.filter((m) => {
    const text = moduleText(m);
    return words.every((w) => text.includes(w));
  });
}

export function resolveOnboardingRoute(rest = []) {
  const track = ONBOARDING_TRACKS.find((t) => t.id === rest[0]) ?? ONBOARDING_TRACKS[0];
  const mod = track.modules.find((m) => m.id === rest[1]) ?? track.modules[0];
  return { track, module: mod };
}

export function onboardingHref(trackId, moduleId) {
  return `#/onboarding/${encodeURIComponent(trackId)}${moduleId ? `/${encodeURIComponent(moduleId)}` : ''}`;
}

export function progressKey(trackId, moduleId) {
  return `${trackId}/${moduleId}`;
}

export const LS_ONBOARDING_PROGRESS = 'portal-onboarding-progress';

export function loadProgress(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(LS_ONBOARDING_PROGRESS) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((k) => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveProgress(done, storage = globalThis.localStorage) {
  try { storage?.setItem(LS_ONBOARDING_PROGRESS, JSON.stringify([...done])); } catch { /* private mode */ }
}

export function trackProgress(track, done) {
  const finished = track.modules.filter((m) => done.has(progressKey(track.id, m.id))).length;
  return { finished, total: track.modules.length };
}
