// Takes the real portal screenshots used by the onboarding Portal workshop (web/src/assets/onboarding/).
// Run after `npm run build`: node scripts/onboarding-screenshots.mjs
// It starts the built portal on a throwaway data folder, fills a sandbox project with sample data and
// captures each page the workshop sends a developer to.
import { chromium } from 'playwright';
import cp from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outDir = path.join(root, 'web/src/assets/onboarding');
const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'onb-shots-'));
const PORT = 8897;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = 'workshop-screens-1';

const server = cp.spawn(process.execPath, ['dist/server.mjs'], {
  cwd: root,
  env: { ...process.env, DATA_DIR: dataDir, PORT: String(PORT), PORTAL_SECRET_KEY: '0'.repeat(63) + '1', NODE_ENV: 'test', DEMO_SPEED: '4' },
  stdio: 'ignore',
});

let cookie = '';
async function call(method, url, body) {
  const res = await fetch(BASE + url, {
    method,
    headers: { 'content-type': 'application/json', 'x-requested-with': 'agent-portal', ...(cookie ? { cookie } : {}) },
    body: body === undefined ? undefined : JSON.stringify(body),
  });
  const setCookie = res.headers.get('set-cookie');
  if (setCookie) cookie = setCookie.split(';')[0];
  const data = await res.json().catch(() => ({}));
  if (!res.ok) throw new Error(`${method} ${url}: ${res.status} ${JSON.stringify(data)}`);
  return data;
}

async function waitForServer() {
  for (let i = 0; i < 60; i++) {
    try { await fetch(BASE + '/api/health'); return; } catch { await new Promise((r) => setTimeout(r, 250)); }
  }
  throw new Error('portal did not start');
}

async function upload(url, name, text) {
  const form = new FormData();
  form.append('file', new Blob([text], { type: 'text/markdown' }), name);
  const res = await fetch(BASE + url, { method: 'POST', headers: { cookie, 'x-requested-with': 'agent-portal' }, body: form });
  if (!res.ok) throw new Error(`upload ${res.status} ${await res.text()}`);
}

try {
  await waitForServer();
  await call('POST', '/api/auth/setup', { name: 'Alex Developer', email: 'alex@example.com', password: PASSWORD, provider: 'demo' });
  await call('POST', '/api/auth/login', { email: 'alex@example.com', password: PASSWORD });

  const { project } = await call('POST', '/api/projects', {
    name: 'Workshop sandbox (Alex)',
    description: 'Throwaway project for the developer onboarding workshop.',
  });
  const pid = project.id;
  await call('POST', `/api/projects/${pid}/repos`, {
    name: 'Spoon-Knife', url: 'https://github.com/octocat/Spoon-Knife.git', provider: 'github',
  }).catch((e) => console.warn('repo:', e.message));
  await upload(`/api/projects/${pid}/knowledge/upload`, 'team-conventions.md',
    '# Team conventions\n\n- Every change goes through a pull request with one reviewer.\n- Tests must pass before merge.\n- Never commit secrets: use the Vault.\n');
  await call('POST', `/api/projects/${pid}/workflows`, { goal: 'Add a footer with the current year to index.html', engine: 'demo' });
  await call('POST', `/api/projects/${pid}/tests`, { name: 'Spoon-Knife smoke tests', appUrl: 'http://localhost:3000' })
    .catch((e) => console.warn('tests:', e.message));
  await new Promise((r) => setTimeout(r, 8000));

  const browser = await chromium.launch();
  const context = await browser.newContext({ viewport: { width: 1280, height: 800 }, deviceScaleFactor: 1 });
  await context.addInitScript(() => { try { localStorage.setItem('portal-ui-level', 'advanced'); } catch { /* blocked */ } });
  const [name, value] = cookie.split('=');
  await context.addCookies([{ name, value, url: BASE }]);
  const page = await context.newPage();

  async function capture(file) {
    const close = page.locator('.cat-bubble-close');
    if (await close.isVisible().catch(() => false)) await close.click();
    await page.mouse.move(0, 0);
    await page.screenshot({ path: path.join(outDir, `${file}.jpg`), type: 'jpeg', quality: 78 });
    console.log('saved', file);
  }

  const shots = [
    ['lab-repositories', `#/p/${pid}/workspaces/repositories`],
    ['lab-knowledge', `#/p/${pid}/knowledge`],
    ['lab-tests', `#/p/${pid}/tests`],
  ];
  fs.mkdirSync(outDir, { recursive: true });
  for (const [file, hash] of shots) {
    await page.goto(`${BASE}/${hash}`);
    await page.waitForTimeout(2500);
    await capture(file);
  }

  // The session view: open the first session from the list.
  const { workflows } = await call('GET', `/api/projects/${pid}/workflows`);
  if (workflows[0]) {
    await page.goto(`${BASE}/#/p/${pid}/sessions/${workflows[0].id}`);
    await page.waitForTimeout(12000);
    await capture('lab-session-view');
  }

  // The New session dialog.
  await page.goto(`${BASE}/#/p/${pid}/sessions`);
  await page.waitForTimeout(2000);
  const newBtn = page.getByRole('button', { name: /new session/i }).first();
  if (await newBtn.isVisible().catch(() => false)) {
    await newBtn.click();
    await page.waitForTimeout(1500);
    await capture('lab-new-session');
  }
  await browser.close();
} finally {
  server.kill();
  fs.rmSync(dataDir, { recursive: true, force: true });
}
