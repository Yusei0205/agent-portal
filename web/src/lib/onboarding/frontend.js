export default {
  id: 'frontend',
  label: 'Frontend',
  icon: 'browser',
  summary: 'Building web interfaces: the browser platform, React and Next.js, Vue, styling with Tailwind CSS, and the Vite toolchain.',
  modules: [
    {
      id: "web-basics",
      title: "Web platform basics",
      tags: ["HTML", "CSS", "TypeScript", "Accessibility"],
      summary: "Every framework compiles down to HTML, CSS and JavaScript. Knowing the platform makes every framework easier.",
      sections: [
        {
          heading: "Know these first",
          items: [
            "**Semantic HTML**: use `button`, `nav`, `main`, `label` and headings in order. They give keyboard and screen reader support for free.",
            "**Modern CSS**: flexbox, grid, custom properties (`--brand`), container queries and `:has()`. Most layout problems no longer need JavaScript.",
            "**TypeScript**: write new frontend code in TypeScript. Turn on `strict` in `tsconfig.json` from day one; it is far harder to enable later.",
            "**The network tab**: read requests, status codes, caching headers and timings in the browser dev tools before guessing.",
          ],
        },
        {
          heading: "Quality bar",
          rows: [
            [
              "Accessibility",
              "Aim for WCAG 2.2 level AA: visible focus, text contrast of at least 4.5:1, every control reachable by keyboard, images with `alt` text.",
            ],
            [
              "Performance",
              "Track the Core Web Vitals: **LCP** (largest paint, good ≤ 2.5 s), **INP** (responsiveness, good ≤ 200 ms) and **CLS** (layout shift, good ≤ 0.1).",
            ],
            [
              "Testing",
              "Unit test logic with Vitest, test components the way a user uses them with Testing Library, and cover the key journeys end to end with Playwright.",
            ],
          ],
        },
      ],
      links: [
        {
          label: "MDN Web Docs",
          url: "https://developer.mozilla.org/en-US/docs/Learn_web_development",
        },
        {
          label: "TypeScript handbook",
          url: "https://www.typescriptlang.org/docs/handbook/intro.html",
        },
        {
          label: "WCAG 2.2 quick reference",
          url: "https://www.w3.org/WAI/WCAG22/quickref/",
        },
        {
          label: "Core Web Vitals",
          url: "https://web.dev/articles/vitals",
        },
        {
          label: "Testing Library",
          url: "https://testing-library.com/docs/",
        },
        {
          label: "Playwright",
          url: "https://playwright.dev/docs/intro",
        },
      ],
      notes: [
        "A `div` with an `onClick` is not a button: it gets no keyboard focus or Enter/Space handling. Use `<button type=\"button\">`.",
        "Colour alone must never carry meaning (error = red). Add an icon or text too.",
        "Test with the keyboard only (Tab, Shift+Tab, Enter, Esc) before every release.",
      ],
      troubleshooting: [
        [
          "CORS error in the console",
          "The API must send `Access-Control-Allow-Origin` for your origin. Fix it on the server or use the dev server proxy; never disable CORS in the browser.",
        ],
        [
          "Layout jumps while the page loads (CLS)",
          "Give images and embeds `width` and `height` (or `aspect-ratio`), and reserve space for late content.",
        ],
        [
          "Styles apply locally but not in production",
          "Check the CSS order and caching: hashed file names (Vite does this) and a hard reload rule out a stale file.",
        ],
      ],
      video: {
        id: "erEgovG9WBs",
        title: "100+ Web Development Things you Should Know",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "What happens when a page loads",
        steps: [
          {
            label: "DNS + TLS",
            note: "find the server, secure the connection",
          },
          {
            label: "HTML",
            note: "parsed into the DOM",
          },
          {
            label: "CSS + JS",
            note: "styles, then scripts run",
          },
          {
            label: "Render",
            note: "layout and paint (LCP)",
          },
          {
            label: "Interact",
            note: "events handled (INP)",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "react",
      title: "React",
      tags: ["React 19", "Hooks", "React Compiler"],
      summary: "React builds interfaces from components: functions that take props and return what the screen should look like.",
      sections: [
        {
          heading: "Core ideas",
          items: [
            "**Components are pure**: given the same props and state they return the same output. Side effects go in event handlers or, as a last resort, `useEffect`.",
            "**State**: `useState` for local values, lift state up to the closest shared parent, and use context for values many components read (theme, signed-in user).",
            "**You might not need an effect**: derive values while rendering instead of syncing them with `useEffect`. Effects are for talking to systems outside React.",
            "**Keys**: give list items a stable `key` from your data (an id), never the array index for lists that change.",
          ],
        },
        {
          heading: "Current React",
          rows: [
            [
              "React 19",
              "Actions and `useActionState` for forms, `useOptimistic`, the `use` API for reading promises and context, and `ref` as a normal prop.",
            ],
            [
              "React Compiler",
              "Memoizes components automatically at build time, so most hand-written `useMemo`, `useCallback` and `memo` are no longer needed.",
            ],
            [
              "Server Components",
              "Components that run only on the server and send no JavaScript to the browser. You use them through a framework such as Next.js.",
            ],
          ],
        },
        {
          heading: "Starting a project",
          items: [
            "For a full app, start from a framework (Next.js, React Router) as the React docs recommend.",
            "For a client-only app or widget, use Vite: `npm create vite@latest my-app -- --template react-ts`.",
          ],
        },
      ],
      code: {
        label: "A component with state",
        text: `import { useState } from 'react';
  
  export function Counter({ step = 1 }: { step?: number }) {
    const [count, setCount] = useState(0);
    return (
      <button type="button" onClick={() => setCount((c) => c + step)}>
        Clicked {count} times
      </button>
    );
  }`,
      },
      links: [
        {
          label: "React: Learn",
          url: "https://react.dev/learn",
        },
        {
          label: "Rules of React",
          url: "https://react.dev/reference/rules",
        },
        {
          label: "You might not need an effect",
          url: "https://react.dev/learn/you-might-not-need-an-effect",
        },
        {
          label: "React Compiler",
          url: "https://react.dev/learn/react-compiler",
        },
        {
          label: "Creating a React app",
          url: "https://react.dev/learn/creating-a-react-app",
        },
      ],
      notes: [
        "In development, `StrictMode` runs effects twice on purpose to expose missing cleanup. It does not happen in production.",
        "State updates are asynchronous: read the new value on the next render, or use the updater form `setCount((c) => c + 1)`.",
        "Never mutate state (`items.push(x)`); create a new array or object so React sees the change.",
      ],
      troubleshooting: [
        [
          "\"Too many re-renders\"",
          "You are calling a state setter while rendering, for example `onClick={setOpen(true)}`. Pass a function: `onClick={() => setOpen(true)}`.",
        ],
        [
          "An effect runs in a loop",
          "An object or function in the dependency array is new on every render. Move it inside the effect, or derive the value without an effect.",
        ],
        [
          "\"Each child in a list should have a unique key\"",
          "Give each item a stable id as its `key`, not the index.",
        ],
        [
          "Hydration mismatch (with a framework)",
          "The server and the browser rendered different HTML: dates, `Math.random()`, `window` checks. Move browser-only values into an effect.",
        ],
      ],
      video: {
        id: "Tn6-PIqc4UM",
        title: "React in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "The React render cycle",
        steps: [
          {
            label: "Event",
            note: "click, input, data arrives",
          },
          {
            label: "setState",
            note: "schedule an update",
          },
          {
            label: "Render",
            note: "components return new JSX",
          },
          {
            label: "Commit",
            note: "React updates only what changed in the DOM",
          },
          {
            label: "Effects",
            note: "sync with the outside world",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "nextjs",
      title: "Next.js",
      tags: ["Next.js 16", "App Router", "Turbopack"],
      summary: "The React framework for full-stack web apps: routing, server rendering, data fetching and deployment in one.",
      sections: [
        {
          heading: "How an App Router project is laid out",
          rows: [
            [
              "`app/`",
              "Each folder is a route segment. `page.tsx` makes it a page, `layout.tsx` wraps its children, `loading.tsx` and `error.tsx` handle waiting and failures.",
            ],
            [
              "`app/api/.../route.ts`",
              "Route handlers: your HTTP endpoints (GET, POST…) next to the pages.",
            ],
            [
              "Server vs client",
              "Components are **Server Components** by default. Add `'use client'` at the top of a file only where you need state, effects or browser APIs.",
            ],
            [
              "Server Functions",
              "Functions marked `'use server'` that forms and buttons can call to change data, without writing an API route.",
            ],
          ],
        },
        {
          heading: "Things that changed recently",
          items: [
            "**Turbopack** is the default bundler for `next dev` and `next build` since Next.js 16.",
            "**Caching is opt-in**: Next.js 16 introduced Cache Components and the `use cache` directive. Read the caching guide for the version you use; older blog posts describe defaults that no longer apply.",
            "Request APIs such as `cookies()`, `headers()` and `params` are **async**; `await` them.",
            "`middleware.ts` was renamed to `proxy.ts` in Next.js 16.",
          ],
        },
        {
          heading: "Good habits",
          items: [
            "Fetch data in Server Components, close to where it is used, and pass plain data down to Client Components.",
            "Never import secrets into client code. Only variables prefixed `NEXT_PUBLIC_` reach the browser, so never put a secret in one.",
            "Check every Server Function for authentication and authorization: it is a public HTTP endpoint.",
          ],
        },
      ],
      code: {
        label: "Create a project",
        text: `npx create-next-app@latest my-app --typescript --tailwind --eslint --app
  cd my-app && npm run dev`,
      },
      links: [
        {
          label: "Next.js docs",
          url: "https://nextjs.org/docs",
        },
        {
          label: "App Router: getting started",
          url: "https://nextjs.org/docs/app/getting-started",
        },
        {
          label: "Server and Client Components",
          url: "https://nextjs.org/docs/app/getting-started/server-and-client-components",
        },
        {
          label: "Next.js 16 release notes",
          url: "https://nextjs.org/blog/next-16",
        },
        {
          label: "Upgrading to version 16",
          url: "https://nextjs.org/docs/app/guides/upgrading/version-16",
        },
        {
          label: "Next.js blog (latest releases)",
          url: "https://nextjs.org/blog",
        },
      ],
      notes: [
        "A file with `'use client'` makes everything it imports client code too. Keep client components small and at the leaves.",
        "Environment variables without the `NEXT_PUBLIC_` prefix are `undefined` in the browser by design.",
        "Check which Next.js version a tutorial targets: caching and middleware changed in version 16.",
      ],
      troubleshooting: [
        [
          "\"You're importing a component that needs useState…\"",
          "Hooks only work in Client Components: add `'use client'` to that component's file (not to the page).",
        ],
        [
          "Page shows stale data after a change",
          "Revalidate after writes (`revalidatePath`, `revalidateTag`, or `updateTag` with Cache Components), and check what your version caches by default.",
        ],
        [
          "`middleware.ts` stopped running after upgrading",
          "In Next.js 16 it is `proxy.ts` and the exported function is `proxy`. Run the upgrade codemod.",
        ],
        [
          "Hydration error in the console",
          "Remove browser-only values (dates, `window`, random ids) from server-rendered output, and check for invalid HTML nesting such as a `div` inside a `p`.",
        ],
      ],
      video: {
        id: "Sklc_fQBmcs",
        title: "Next.js in 100 Seconds // Plus Full Beginner's Tutorial",
        channel: "Fireship",
      },
      visual: {
        kind: "layers",
        caption: "Where code runs in an App Router app",
        layers: [
          {
            label: "Browser",
            items: ["Client Components ('use client')", "state, effects, event handlers"],
          },
          {
            label: "Server",
            items: ["Server Components (default)", "Server Functions ('use server')", "route.ts handlers"],
          },
          {
            label: "Data",
            items: ["database", "APIs", "cache"],
          },
        ],
      },
    },
    {
      id: "vue",
      title: "Vue",
      tags: ["Vue 3", "Composition API", "Pinia", "Nuxt"],
      summary: "A progressive framework with single-file components, fine-grained reactivity and an official router and store.",
      sections: [
        {
          heading: "Core ideas",
          items: [
            "**Single-file components** (`.vue`): template, `<script setup lang=\"ts\">` and scoped styles in one file.",
            "**Composition API**: `ref()` and `reactive()` hold state, `computed()` derives values, `watch()` reacts to changes. Prefer it over the Options API in new code.",
            "**Composables**: reuse logic as `useSomething()` functions, the Vue counterpart of React hooks.",
            "**Props down, events up**: `defineProps` and `defineEmits`; use `v-model` for two-way binding on form components.",
          ],
        },
        {
          heading: "The official stack",
          rows: [
            ["Vue Router", "Client-side routing."],
            ["Pinia", "The recommended state store (Vuex is in maintenance)."],
            [
              "Nuxt",
              "The full-stack framework for Vue: file-based routing and server rendering, like Next.js for React.",
            ],
            [
              "Tooling",
              "`npm create vue@latest` scaffolds a Vite project with TypeScript, Vitest, Playwright and ESLint options.",
            ],
          ],
        },
      ],
      code: {
        label: "A component with state",
        text: `<script setup lang="ts">
  import { ref, computed } from 'vue';
  
  const count = ref(0);
  const double = computed(() => count.value * 2);
  </script>
  
  <template>
    <button type="button" @click="count++">Count {{ count }} (double {{ double }})</button>
  </template>`,
      },
      links: [
        {
          label: "Vue guide",
          url: "https://vuejs.org/guide/introduction.html",
        },
        {
          label: "Composition API FAQ",
          url: "https://vuejs.org/guide/extras/composition-api-faq.html",
        },
        {
          label: "Vue Router",
          url: "https://router.vuejs.org/",
        },
        {
          label: "Pinia",
          url: "https://pinia.vuejs.org/",
        },
        {
          label: "Nuxt docs",
          url: "https://nuxt.com/docs",
        },
      ],
      notes: [
        "Destructuring a `reactive()` object loses reactivity. Use `toRefs()`, or prefer `ref()`.",
        "Inside `<script>` you read a ref with `.value`; in the template it is unwrapped for you.",
        "Never use `v-if` and `v-for` on the same element; wrap one in a `<template>`.",
      ],
      troubleshooting: [
        [
          "The screen does not update",
          "You replaced a value that was not reactive, or destructured a reactive object. Keep state in `ref`/`reactive` and update it through them.",
        ],
        [
          "\"Failed to resolve component\"",
          "The component is not imported in `<script setup>` or not registered globally. Check the name and import.",
        ],
        [
          "Props change but a copy in local state does not",
          "Use a `computed()` from the prop instead of copying it into a `ref` once.",
        ],
      ],
      video: {
        id: "nhBVL41-_Cw",
        title: "Vue.js Explained in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "flow",
        caption: "Vue reactivity",
        steps: [
          {
            label: "ref / reactive",
            note: "state is tracked",
          },
          {
            label: "computed",
            note: "derived, cached",
          },
          {
            label: "template",
            note: "re-renders what depends on it",
          },
          {
            label: "watch",
            note: "side effects on change",
            tone: "ok",
          },
        ],
      },
    },
    {
      id: "tailwind",
      title: "Tailwind CSS",
      tags: ["Tailwind v4", "Utility-first"],
      summary: "Style by composing small utility classes in your markup, with a design system defined in CSS.",
      sections: [
        {
          heading: "Tailwind v4 in short",
          items: [
            "**CSS-first configuration**: one `@import \"tailwindcss\";` line, and design tokens declared in CSS with `@theme { --color-brand: … }`. `tailwind.config.js` is optional.",
            "**Automatic content detection**: no `content` array to maintain; Tailwind finds your templates itself.",
            "With Vite, use the `@tailwindcss/vite` plugin. With PostCSS (for example in Next.js), use `@tailwindcss/postcss`.",
            "Upgrading from v3: run `npx @tailwindcss/upgrade` and read the upgrade guide.",
          ],
        },
        {
          heading: "Good habits",
          items: [
            "Extract repeated class lists into **components**, not into `@apply` rules.",
            "Keep tokens (colours, spacing, fonts) in `@theme` so the whole team uses the same scale.",
            "Use variants (`hover:`, `focus-visible:`, `md:`, `dark:`) instead of writing custom CSS for states and breakpoints.",
          ],
        },
      ],
      code: {
        label: "Set up with Vite",
        text: `npm install tailwindcss @tailwindcss/vite
  
  // vite.config.ts
  import { defineConfig } from 'vite';
  import tailwindcss from '@tailwindcss/vite';
  export default defineConfig({ plugins: [tailwindcss()] });
  
  /* src/style.css */
  @import "tailwindcss";
  @theme { --color-brand: oklch(0.65 0.2 250); }`,
      },
      links: [
        {
          label: "Install with Vite",
          url: "https://tailwindcss.com/docs/installation/using-vite",
        },
        {
          label: "Theme variables",
          url: "https://tailwindcss.com/docs/theme",
        },
        {
          label: "Upgrade guide (v3 → v4)",
          url: "https://tailwindcss.com/docs/upgrade-guide",
        },
        {
          label: "Tailwind CSS v4.0 announcement",
          url: "https://tailwindcss.com/blog/tailwindcss-v4",
        },
      ],
      notes: [
        "Tailwind only generates classes it can find as whole strings. `bg-${color}-500` built at run time will not exist; map to full class names instead.",
        "In v4 the default border colour is `currentColor` and some utilities were renamed (`shadow-sm` → `shadow-xs`). Read the upgrade guide when porting v3 code.",
      ],
      troubleshooting: [
        [
          "No styles at all",
          "Check that the CSS file with `@import \"tailwindcss\";` is imported by your app and that the Vite or PostCSS plugin is installed.",
        ],
        [
          "A class works in one file but not another",
          "The file may be outside the detected sources (for example in `node_modules` or a gitignored folder). Add it with `@source \"../path\";`.",
        ],
        [
          "Dynamic classes are missing",
          "Write complete class names in the code (a lookup object), not string concatenation.",
        ],
      ],
      video: {
        id: "mr15Xzb1Ook",
        title: "Tailwind in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "terminal",
        caption: "Utility classes compose into a component",
        lines: [
          "<button class=\"rounded-lg bg-brand px-4 py-2 text-white",
          "               hover:bg-brand/90 focus-visible:outline-2",
          "               disabled:opacity-50 md:px-6\">",
          "  Save",
          "</button>",
        ],
      },
    },
    {
      id: "vite",
      title: "Vite and tooling",
      tags: ["Vite 8", "Rolldown", "Vitest", "ESLint"],
      summary: "Vite is the dev server and build tool behind most modern frontends, including Vue, plain React and this portal.",
      sections: [
        {
          heading: "What Vite does",
          items: [
            "**Dev server** with instant start and hot module replacement: it serves your source as native ES modules.",
            "**Production build**: since Vite 8 a single Rust bundler, **Rolldown**, does both dev and build (earlier versions used esbuild plus Rollup).",
            "**Environment variables**: only variables prefixed `VITE_` are exposed to client code through `import.meta.env`. Anything else stays on the build machine.",
          ],
        },
        {
          heading: "The usual toolchain",
          rows: [
            [
              "Vitest",
              "A test runner that reuses your Vite config: the same aliases and plugins in tests as in the app.",
            ],
            [
              "ESLint + Prettier",
              "Lint for bugs and keep formatting automatic. Run both in CI and in a pre-commit hook.",
            ],
            [
              "Package manager",
              "Commit the lockfile and install with `npm ci` (or `pnpm install --frozen-lockfile`) in CI, so builds are reproducible.",
            ],
          ],
        },
      ],
      code: {
        label: "Create and run a project",
        text: `npm create vite@latest my-app -- --template react-ts   # or vue-ts
  cd my-app && npm install && npm run dev
  npm run build && npm run preview`,
      },
      links: [
        {
          label: "Vite guide",
          url: "https://vite.dev/guide/",
        },
        {
          label: "Env variables and modes",
          url: "https://vite.dev/guide/env-and-mode",
        },
        {
          label: "Announcing Vite 8",
          url: "https://vite.dev/blog/announcing-vite8",
        },
        {
          label: "Vitest",
          url: "https://vitest.dev/guide/",
        },
        {
          label: "ESLint",
          url: "https://eslint.org/docs/latest/use/getting-started",
        },
      ],
      notes: [
        "`import.meta.env.VITE_*` values are baked into the bundle at build time and readable by anyone. Never put secrets there.",
        "The dev server and the production build are different: always check `npm run build && npm run preview` before shipping.",
        "Vite 8 needs a recent Node.js (20.19+ or 22.12+). Check the engines field when CI fails on an old Node.",
      ],
      troubleshooting: [
        [
          "Works in dev, blank page in production",
          "Usually a wrong `base` path when hosting under a sub-folder, or a missing env variable. Open the console of the preview build.",
        ],
        [
          "\"Pre-transform error\" or failed import",
          "Check the import path case (Linux is case-sensitive) and restart with `--force` to clear the dependency cache.",
        ],
        [
          "Hot reload stopped working",
          "A file outside the project, a circular import, or a module that exports more than components (React Fast Refresh needs component-only files).",
        ],
      ],
      video: {
        id: "KCrXgy8qtjM",
        title: "Vite in 100 Seconds",
        channel: "Fireship",
      },
      visual: {
        kind: "terminal",
        caption: "A typical Vite session",
        lines: [
          "$ npm run dev",
          "  VITE v8  ready in 180 ms",
          "  ➜  Local:   http://localhost:5173/",
          "$ npm run build",
          "  ✓ built in 1.4s   dist/assets/index-3f2c1ab.js  142 kB │ gzip: 46 kB",
        ],
      },
    },
  ],
};
