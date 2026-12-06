export default {
  'web-basics': {
    useCases: [
      ['A sign-up form', 'Semantic `<form>`, `<label for>` on every input, native validation (`required`, `type="email"`), errors announced to screen readers.'],
      ['A product grid that works on phones', 'CSS grid with `repeat(auto-fill, minmax(200px, 1fr))`: no media queries needed.'],
      ['A slow landing page', 'Measure with Lighthouse, then fix the biggest item: image size, render-blocking scripts, layout shift.'],
    ],
    guide: [
      { title: 'Install the basics', text: 'Node.js LTS (from nodejs.org or a version manager such as fnm or nvm), VS Code, and Chrome or Firefox.', code: 'node --version\nnpm --version' },
      { title: 'Build an accessible form', code: '<form>\n  <label for="email">Email</label>\n  <input id="email" name="email" type="email" required autocomplete="email" />\n  <button type="submit">Sign up</button>\n</form>' },
      { title: 'Lay it out with CSS grid', code: '.grid {\n  display: grid;\n  gap: 1rem;\n  grid-template-columns: repeat(auto-fill, minmax(200px, 1fr));\n}' },
      { title: 'Check it with the keyboard', text: 'Tab through the page. Every control must be reachable, visibly focused, and usable with Enter or Space.' },
      { title: 'Measure it', text: 'DevTools > Lighthouse > Analyze page load. Fix the top items in Performance and Accessibility.' },
    ],
    commands: [
      ['npx serve .', 'Serve a folder of static files locally.'],
      ['npx lighthouse <url> --view', 'Run Lighthouse from the terminal.'],
      ['npx @axe-core/cli <url>', 'Automated accessibility check.'],
    ],
    libraries: [
      ['[MDN Web Docs](https://developer.mozilla.org/)', 'The reference for HTML, CSS and JavaScript APIs, with browser support tables.'],
      ['[Can I use](https://caniuse.com/)', 'Whether a feature works in the browsers you support.'],
      ['[web.dev](https://web.dev/)', 'Performance and best-practice guides from the Chrome team.'],
    ],
    verify: [
      'Lighthouse accessibility score of 90 or more, and no axe violations.',
      'Works with keyboard only and at 200% zoom.',
      'Looks right at 360px (phone) and 1440px (desktop) widths.',
    ],
    rootCause: [
      'Layout bug: in DevTools Elements, hover the element and read the box model and computed styles; find which rule wins and why (specificity, order).',
      'Failed request: in Network, read the status, the request payload and the response body before touching the code.',
    ],
    explain: [
      'Why is a `<button>` better than a clickable `<div>`?',
      'What do LCP, INP and CLS measure?',
      'What is CORS, and why does the browser enforce it rather than the server?',
    ],
    workshop: {
      title: 'Audit and fix a page',
      duration: '45 min',
      goal: 'Use real tools to find and fix accessibility and performance problems.',
      prerequisites: ['Chrome', 'Node.js'],
      steps: [
        { title: 'Create a deliberately bad page', code: '<div onclick="go()">Buy</div>\n<img src="https://picsum.photos/3000/2000">\n<p style="color:#bbb">Low contrast text</p>\n<input placeholder="Email">' },
        { title: 'Serve and audit it', code: 'npx serve .\n# open http://localhost:3000 then DevTools > Lighthouse' },
        { title: 'Fix each finding', text: 'Real button, sized image with `width`, `height` and `alt`, contrast of 4.5:1, a `<label>` for the input.' },
        { title: 'Re-run and compare', text: 'Screenshot the before and after scores and explain each fix to your mentor.' },
      ],
      checkpoints: ['Accessibility score of 90+', 'You can explain every fix without the tool open'],
    },
  },

  react: {
    useCases: [
      ['A searchable list', 'State for the query, the filtered list derived during render (no effect), a stable `key` per item.'],
      ['A form that saves', 'A form Action with `useActionState` shows pending and error states without extra state variables.'],
      ['Data from an API', 'Use your framework\'s data loading, or a library such as TanStack Query, instead of hand-written fetch-in-effect code.'],
    ],
    guide: [
      { title: 'Create a project', code: 'npm create vite@latest todo -- --template react-ts\ncd todo\nnpm install\nnpm run dev' },
      { title: 'Build a component with props and state', code: "import { useState } from 'react';\n\ntype Todo = { id: string; text: string; done: boolean };\n\nexport function TodoList({ initial }: { initial: Todo[] }) {\n  const [todos, setTodos] = useState(initial);\n  const [query, setQuery] = useState('');\n  const visible = todos.filter((t) => t.text.toLowerCase().includes(query.toLowerCase()));\n  const toggle = (id: string) =>\n    setTodos((all) => all.map((t) => (t.id === id ? { ...t, done: !t.done } : t)));\n  return (\n    <>\n      <input aria-label=\"Search\" value={query} onChange={(e) => setQuery(e.target.value)} />\n      <ul>\n        {visible.map((t) => (\n          <li key={t.id}>\n            <label><input type=\"checkbox\" checked={t.done} onChange={() => toggle(t.id)} /> {t.text}</label>\n          </li>\n        ))}\n      </ul>\n    </>\n  );\n}" },
      { title: 'Add tests', code: 'npm install -D vitest @testing-library/react @testing-library/user-event @testing-library/jest-dom jsdom' },
      { title: 'Write a user-level test', code: "import { render, screen } from '@testing-library/react';\nimport userEvent from '@testing-library/user-event';\nimport { TodoList } from './TodoList';\n\ntest('filters by the search text', async () => {\n  render(<TodoList initial={[{ id: '1', text: 'Buy milk', done: false }, { id: '2', text: 'Walk dog', done: false }]} />);\n  await userEvent.type(screen.getByRole('textbox', { name: 'Search' }), 'milk');\n  expect(screen.queryByText('Walk dog')).toBeNull();\n});" },
      { title: 'Run the checks', code: 'npx vitest run\nnpm run lint\nnpm run build' },
    ],
    commands: [
      ['npm run dev', 'Dev server with hot reload.'],
      ['npx vitest / npx vitest run', 'Tests in watch mode / once (CI).'],
      ['npx tsc --noEmit', 'Type check without building.'],
      ['npm run build && npm run preview', 'Production build and a local preview of it.'],
    ],
    libraries: [
      ['[react.dev reference](https://react.dev/reference/react)', 'Every hook and API, with pitfalls sections.'],
      ['[React Developer Tools](https://react.dev/learn/react-developer-tools)', 'Inspect components, props, state and re-renders.'],
      ['[Testing Library queries](https://testing-library.com/docs/queries/about)', 'Which query to use (prefer `getByRole`).'],
    ],
    verify: [
      'Tests query by role and label, like a user, and pass.',
      'No warnings in the browser console (keys, effects, hydration).',
      'React DevTools Profiler shows no unexpected re-renders for a simple interaction.',
    ],
    rootCause: [
      'Wrong value on screen: inspect the component in React DevTools; is the prop wrong (look at the parent) or the state wrong (look at the setter calls)?',
      'Effect loops: log the dependency values each render; the one that changes every time is the cause.',
    ],
    explain: [
      'Why must you not mutate state directly?',
      'When do you need `useEffect`, and when should you derive the value during render?',
      'What problem does the `key` prop solve?',
    ],
    workshop: {
      title: 'Build and test a todo app',
      duration: '90 min',
      goal: 'Go from an empty folder to a tested React component.',
      prerequisites: ['Node.js LTS'],
      steps: [
        { title: 'Scaffold', text: 'Create the Vite React TypeScript project from the guide above.' },
        { title: 'Add features one by one', text: 'Add a todo, toggle done, filter All / Active / Done, and show "3 items left".' },
        { title: 'Persist', text: 'Save todos to `localStorage`; load them on start. Decide where this belongs (an effect is fine here: it syncs with an outside system).' },
        { title: 'Test', text: 'Write a test per feature with Testing Library and `userEvent`.' },
        { title: 'Break and fix', text: 'Use the array index as `key`, delete the first item, and watch the checkboxes go wrong. Explain why, then fix it.' },
      ],
      checkpoints: ['Four passing tests', 'No console warnings', 'You can explain the `key` bug'],
      stretch: ['Add the React Compiler and compare re-renders in the Profiler.'],
    },
  },

  nextjs: {
    useCases: [
      ['A marketing site with a blog', 'Static pages and Server Components fetching posts at build or request time; fast first load and good SEO.'],
      ['A dashboard behind login', 'Server Components read data with the user\'s session; a Server Function handles form posts; `proxy.ts` redirects signed-out users.'],
      ['A public API for a mobile app', '`app/api/.../route.ts` route handlers next to the web pages.'],
    ],
    guide: [
      { title: 'Create the app', code: 'npx create-next-app@latest shop --typescript --tailwind --eslint --app\ncd shop\nnpm run dev   # http://localhost:3000' },
      { title: 'Add a page that reads data on the server', code: "// app/products/page.tsx\nexport default async function Products() {\n  const res = await fetch('https://dummyjson.com/products?limit=5');\n  const { products } = await res.json();\n  return <ul>{products.map((p: { id: number; title: string }) => <li key={p.id}>{p.title}</li>)}</ul>;\n}" },
      { title: 'Add a dynamic route', text: '`app/products/[id]/page.tsx` receives `params` (a promise in Next.js 15+).', code: "export default async function Product({ params }: { params: Promise<{ id: string }> }) {\n  const { id } = await params;\n  const product = await fetch(`https://dummyjson.com/products/${id}`).then((r) => r.json());\n  return <h1>{product.title}</h1>;\n}" },
      { title: 'Add interactivity in a Client Component', code: "'use client';\nimport { useState } from 'react';\nexport function AddToCart() {\n  const [n, setN] = useState(0);\n  return <button onClick={() => setN(n + 1)}>Add to cart ({n})</button>;\n}" },
      { title: 'Handle a form with a Server Function', code: "// app/contact/actions.ts\n'use server';\nexport async function send(formData: FormData) {\n  const email = String(formData.get('email') ?? '');\n  if (!email.includes('@')) return { error: 'Invalid email' };\n  // check the session and permissions here, then save\n  return { ok: true };\n}" },
      { title: 'Build and run production', code: 'npm run build   # shows which routes are static and which are dynamic\nnpm start' },
    ],
    commands: [
      ['npm run dev', 'Dev server (Turbopack).'],
      ['npm run build', 'Production build; read the route table it prints.'],
      ['npx @next/codemod@canary upgrade latest', 'Upgrade Next.js with codemods.'],
      ['npx playwright test', 'End-to-end tests against the running app.'],
    ],
    libraries: [
      ['[Next.js docs](https://nextjs.org/docs)', 'Use the App Router docs (not Pages Router) for new code; check the version banner.'],
      ['[Next.js examples](https://github.com/vercel/next.js/tree/canary/examples)', 'Official examples for auth, databases, CMSs.'],
      ['[Next.js blog](https://nextjs.org/blog)', 'Release notes and upgrade guides.'],
    ],
    verify: [
      '`npm run build` passes and the route table shows what you expect (static vs dynamic).',
      'Playwright test of the main journey passes against `npm start`, not just `npm run dev`.',
      'Signed-out users cannot reach protected pages or call protected Server Functions (test it with curl).',
    ],
    rootCause: [
      'Decide where the code runs first: server log (terminal) or browser console? Many Next.js bugs are code running on the wrong side.',
      'Caching surprises: check what your version caches and test with `npm run build && npm start`, since dev mode does not cache the same way.',
    ],
    explain: [
      'What is the difference between a Server Component and a Client Component, and how do you decide?',
      'Why must a Server Function check authentication itself?',
      'What does `NEXT_PUBLIC_` do to an environment variable?',
    ],
    workshop: {
      title: 'A small shop with Next.js',
      duration: '2 hours',
      goal: 'Combine server data, dynamic routes, client interactivity and a form.',
      prerequisites: ['Node.js LTS', 'The React module done'],
      steps: [
        { title: 'Scaffold', text: 'Create the app from the guide and add the products list and product detail pages.' },
        { title: 'Loading and errors', text: 'Add `loading.tsx` and `error.tsx` in `app/products/`. Break the API URL to see the error page.' },
        { title: 'Cart', text: 'A Client Component cart button; keep the count in React context.' },
        { title: 'Contact form', text: 'A Server Function that validates the email and returns an error message the form shows.' },
        { title: 'Test', text: 'One Playwright test: open products, open one, add it to the cart, see the count.', code: 'npm init playwright@latest\nnpx playwright test' },
      ],
      checkpoints: ['`npm run build` passes', 'You can show which components run in the browser'],
    },
  },

  vue: {
    useCases: [
      ['An admin panel', 'Vue Router for pages, Pinia for the signed-in user and settings, a component library for tables and forms.'],
      ['Adding interactivity to a server-rendered page', 'Mount a small Vue app on one element without rewriting the site.'],
      ['A content site with SEO', 'Nuxt for server rendering and file-based routing.'],
    ],
    guide: [
      { title: 'Create the project', code: 'npm create vue@latest tasks\n# choose TypeScript, Router, Pinia, Vitest, Playwright, ESLint\ncd tasks && npm install && npm run dev' },
      { title: 'A component with props and events', code: "<script setup lang=\"ts\">\nconst props = defineProps<{ title: string; done: boolean }>();\nconst emit = defineEmits<{ toggle: [] }>();\n</script>\n\n<template>\n  <label><input type=\"checkbox\" :checked=\"props.done\" @change=\"emit('toggle')\" /> {{ props.title }}</label>\n</template>" },
      { title: 'A Pinia store', code: "import { defineStore } from 'pinia';\nexport const useTasks = defineStore('tasks', {\n  state: () => ({ items: [] as { id: number; title: string; done: boolean }[] }),\n  getters: { left: (s) => s.items.filter((t) => !t.done).length },\n  actions: { add(title: string) { this.items.push({ id: Date.now(), title, done: false }); } },\n});" },
      { title: 'A component test', code: "import { mount } from '@vue/test-utils';\nimport TaskItem from './TaskItem.vue';\ntest('emits toggle', async () => {\n  const w = mount(TaskItem, { props: { title: 'Read', done: false } });\n  await w.find('input').trigger('change');\n  expect(w.emitted('toggle')).toHaveLength(1);\n});" },
      { title: 'Run the checks', code: 'npm run test:unit\nnpm run lint\nnpm run build' },
    ],
    commands: [
      ['npm run dev', 'Vite dev server.'],
      ['npm run test:unit', 'Vitest unit tests.'],
      ['npm run test:e2e', 'Playwright end-to-end tests (if chosen).'],
      ['npx vue-tsc --noEmit', 'Type check `.vue` files.'],
    ],
    libraries: [
      ['[Vue API reference](https://vuejs.org/api/)', 'Every API with examples.'],
      ['[Vue DevTools](https://devtools.vuejs.org/)', 'Inspect components, Pinia state and events.'],
      ['[Vue Test Utils](https://test-utils.vuejs.org/)', 'Mount and test components.'],
    ],
    verify: [
      'Unit tests for each component\'s events and rendering pass.',
      'Vue DevTools shows the store changing as expected.',
      '`vue-tsc` reports no type errors.',
    ],
    rootCause: [
      'Screen not updating: open Vue DevTools and check whether the state changed. If it changed, the template does not depend on it; if not, the update never happened (lost reactivity).',
    ],
    explain: [
      'What is the difference between `ref` and `reactive`?',
      'When do you use `computed` instead of `watch`?',
      'Why do props flow down and events flow up?',
    ],
    workshop: {
      title: 'Task board with Vue and Pinia',
      duration: '90 min',
      goal: 'Build a small app with components, a store, routing and tests.',
      steps: [
        { title: 'Scaffold', text: 'Create the project with Router, Pinia and Vitest.' },
        { title: 'Two pages', text: '`/` lists tasks, `/stats` shows done vs left, both reading the same store.' },
        { title: 'Lose reactivity on purpose', text: 'Destructure the store state (`const { items } = store`) and see the list stop updating. Fix it with `storeToRefs`, and explain why.' },
        { title: 'Test', text: 'One component test and one store test.' },
      ],
      checkpoints: ['Both pages stay in sync', 'You can explain the reactivity bug'],
    },
  },

  tailwind: {
    useCases: [
      ['A design system', 'Brand colours, spacing and fonts as `@theme` tokens; every component uses the same scale.'],
      ['A responsive card layout', '`grid grid-cols-1 md:grid-cols-3 gap-6` with no custom CSS.'],
      ['Dark mode', '`dark:` variants driven by a class or the system setting.'],
    ],
    guide: [
      { title: 'Install with Vite', code: 'npm install tailwindcss @tailwindcss/vite' },
      { title: 'Register the plugin', code: "// vite.config.ts\nimport { defineConfig } from 'vite';\nimport react from '@vitejs/plugin-react';\nimport tailwindcss from '@tailwindcss/vite';\nexport default defineConfig({ plugins: [react(), tailwindcss()] });" },
      { title: 'Import and define tokens', code: '/* src/index.css */\n@import "tailwindcss";\n@theme {\n  --color-brand: oklch(0.62 0.19 255);\n  --font-display: "Inter", sans-serif;\n}' },
      { title: 'Build a component', code: '<article class="rounded-xl border border-gray-200 p-6 shadow-xs hover:shadow-md dark:border-gray-700">\n  <h2 class="font-display text-lg font-semibold">Plan</h2>\n  <p class="mt-2 text-gray-600 dark:text-gray-300">Everything you need.</p>\n  <button class="mt-4 rounded-lg bg-brand px-4 py-2 text-white focus-visible:outline-2">Choose</button>\n</article>' },
      { title: 'Check the output', code: 'npm run build   # the CSS file contains only classes you used' },
    ],
    commands: [
      ['npx @tailwindcss/upgrade', 'Upgrade a v3 project to v4.'],
      ['npm install -D prettier prettier-plugin-tailwindcss', 'Sorts classes automatically for readable diffs.'],
    ],
    libraries: [
      ['[Tailwind docs](https://tailwindcss.com/docs)', 'Search any CSS property to find its utility.'],
      ['[Tailwind CSS IntelliSense](https://marketplace.visualstudio.com/items?itemName=bradlc.vscode-tailwindcss)', 'VS Code autocomplete and hover previews.'],
    ],
    verify: [
      'The page looks right at phone, tablet and desktop widths.',
      'Focus styles are visible on every interactive element.',
      'No hard-coded colours outside `@theme`.',
    ],
    rootCause: [
      'Class has no effect: check in DevTools whether the rule exists in the CSS at all (not generated) or is overridden (specificity, order).',
    ],
    explain: [
      'Why does Tailwind need full class names in the source?',
      'What is the difference between `md:` and `@md:` (container queries)?',
    ],
    workshop: {
      title: 'Rebuild a pricing section',
      duration: '60 min',
      goal: 'Translate a design into utilities and tokens.',
      steps: [
        { title: 'Pick a design', text: 'Any public pricing page with three cards.' },
        { title: 'Tokens first', text: 'Define its brand colour and font in `@theme`.' },
        { title: 'Build mobile first', text: 'One column, then `md:grid-cols-3`.' },
        { title: 'Dark mode and states', text: 'Add `dark:`, `hover:` and `focus-visible:` styles.' },
      ],
      checkpoints: ['No custom CSS except `@theme`', 'Keyboard focus is visible'],
    },
  },

  vite: {
    useCases: [
      ['A single-page app', 'Vite serves the app in development and bundles it for production into static files for S3, CloudFront or any web server.'],
      ['Per-environment config', '`.env.development` and `.env.production` with `VITE_API_URL`, read through `import.meta.env`.'],
      ['Calling a backend in development', 'The dev server proxy forwards `/api` to your local backend and avoids CORS.'],
    ],
    guide: [
      { title: 'Create a project', code: 'npm create vite@latest app -- --template react-ts\ncd app && npm install' },
      { title: 'Proxy the API in development', code: "// vite.config.ts\nexport default defineConfig({\n  plugins: [react()],\n  server: { proxy: { '/api': 'http://localhost:8000' } },\n});" },
      { title: 'Use environment variables', code: '# .env.development\nVITE_API_URL=/api\n\n// in code\nconst api = import.meta.env.VITE_API_URL;' },
      { title: 'Add Vitest', code: 'npm install -D vitest\n# package.json scripts: "test": "vitest"\nnpx vitest run' },
      { title: 'Build and inspect', code: 'npm run build\nnpm run preview\nls -lh dist/assets' },
    ],
    commands: [
      ['npm run dev -- --host', 'Expose the dev server on your network (test on a phone).'],
      ['npx vite --force', 'Re-bundle dependencies (clears the dependency cache).'],
      ['npx vite-bundle-visualizer', 'See what makes the bundle large.'],
    ],
    libraries: [
      ['[Vite config reference](https://vite.dev/config/)', 'Every option.'],
      ['[Vite plugins](https://vite.dev/plugins/)', 'Official and community plugins.'],
      ['[Vitest docs](https://vitest.dev/)', 'Test runner and mocking.'],
    ],
    verify: [
      '`npm run build` passes with no warnings you do not understand.',
      '`npm run preview` works with production env values.',
      'No secrets in `dist/` (search it for "key", "secret", "token").',
    ],
    rootCause: [
      'Works in dev, fails in build: compare `import.meta.env` values and the `base` path, and read the browser console of the preview build.',
    ],
    explain: [
      'Why is anything prefixed `VITE_` public?',
      'Why does the dev server not need to bundle, while the production build does?',
    ],
    workshop: {
      title: 'Ship a frontend to a static host',
      duration: '45 min',
      goal: 'Understand what a production build is.',
      steps: [
        { title: 'Build', text: 'Build the React todo app with `npm run build`.' },
        { title: 'Serve the static files', code: 'npx serve dist' },
        { title: 'Break the base path', text: 'Set `base: "/app/"` and serve from the root to see the blank page; read the 404s in the Network tab and fix it.' },
        { title: 'Check the bundle', text: 'Run the bundle visualizer and remove one unnecessary dependency.' },
      ],
      checkpoints: ['You can explain each file in `dist/`', 'You fixed the base path from the Network tab evidence'],
    },
  },
};
