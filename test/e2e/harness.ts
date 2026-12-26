/// <reference lib="dom" />
import { test } from 'node:test';
import { execFileSync, spawn, type ChildProcess } from 'node:child_process';
import fs from 'node:fs';
import net from 'node:net';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chromium, type Browser, type BrowserContext, type Page } from 'playwright';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const GOLDEN_DIR = path.join(ROOT, 'test', 'e2e', 'golden');
const OUTPUT_ROOT = path.resolve(process.env.E2E_ARTIFACTS_DIR ?? path.join(ROOT, 'qa', 'e2e'));
const UPDATE_GOLDEN = process.env.E2E_UPDATE_GOLDEN === '1';

export const ADMIN = { name: 'E2E Admin', email: 'admin@e2e.local', password: 'e2e-password-123' };

export interface ApiResponse { status: number; body: any }

export interface Portal {
  base: string;
  /** Signed-in HTTP client for the admin. Every call is written to transcript.md. */
  api: Api;
  /** A browser page already signed in as the admin. Opened on first use and traced into trace.zip. */
  page(): Promise<Page>;
  /** A fresh HTTP client with no session, for sign-in and access checks. */
  anonymous(): Api;
  artifacts: Artifacts;
}

export interface Artifacts {
  dir: string;
  note(text: string): void;
  screenshot(page: Page, name: string): Promise<void>;
  /** Normalises ids and times, writes the dump and compares it with test/e2e/golden/<spec>/<name>.json. */
  golden(name: string, value: unknown): void;
}

const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 80);

const SECRET_KEY = /password|secret|token|cookie|authorization/i;
function redact(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(redact);
  if (value && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, SECRET_KEY.test(k) && typeof v === 'string' ? '<redacted>' : redact(v)]));
  }
  return value;
}

export function normalise(value: unknown): unknown {
  const ids = new Map<string, string>();
  const idFor = (raw: string) => {
    if (!ids.has(raw)) ids.set(raw, `<id-${ids.size + 1}>`);
    return ids.get(raw)!;
  };
  const walk = (v: unknown, key = ''): unknown => {
    if (Array.isArray(v)) return v.map((x) => walk(x));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, walk(x, k)]));
    if (typeof v === 'number' && /(At|Time|time|Ms)$/.test(key) && v > 1e12) return '<time>';
    if (typeof v !== 'string') return v;
    return v
      .replace(/\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?Z/g, '<time>')
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/gi, idFor)
      .replace(/\b[a-z]{1,6}_[0-9a-f]{20}\b/g, idFor);
  };
  return walk(redact(value));
}

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.once('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function waitHealthy(base: string, proc: ChildProcess, log: () => string): Promise<void> {
  const deadline = Date.now() + 30_000;
  while (Date.now() < deadline) {
    if (proc.exitCode !== null) throw new Error(`Portal exited with ${proc.exitCode} before it was ready:\n${log()}`);
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch { /* not listening yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error(`Portal was not healthy within 30 s:\n${log()}`);
}

export class Api {
  private cookies = new Map<string, string>();
  constructor(private base: string, private record: (line: string) => void, private label: string) {}

  cookieHeader(): string {
    return [...this.cookies].map(([k, v]) => `${k}=${v}`).join('; ');
  }

  async call(method: string, urlPath: string, body?: unknown): Promise<ApiResponse> {
    const headers: Record<string, string> = { 'x-requested-with': 'agent-portal' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookies.size) headers.cookie = this.cookieHeader();
    const res = await fetch(`${this.base}${urlPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });
    for (const c of res.headers.getSetCookie()) {
      const [pair] = c.split(';');
      const i = pair.indexOf('=');
      this.cookies.set(pair.slice(0, i), pair.slice(i + 1));
    }
    const text = await res.text();
    let parsed: any = text;
    try { parsed = JSON.parse(text); } catch { /* not JSON */ }
    const shown = (v: unknown) => JSON.stringify(normalise(v), null, 2);
    this.record([
      `### ${this.label}: ${method} ${urlPath} → ${res.status}`,
      ...(body === undefined ? [] : ['Request:', '```json', shown(body), '```']),
      'Response:', '```json', shown(parsed).slice(0, 4000), '```', '',
    ].join('\n'));
    return { status: res.status, body: parsed };
  }

  get(p: string) { return this.call('GET', p); }
  post(p: string, body: unknown = {}) { return this.call('POST', p, body); }
  put(p: string, body: unknown) { return this.call('PUT', p, body); }
  patch(p: string, body: unknown) { return this.call('PATCH', p, body); }
  delete(p: string) { return this.call('DELETE', p); }

  /** Answers the portal's password confirmation for sensitive changes, as the page does. */
  async confirmPassword(password = ADMIN.password): Promise<void> {
    const r = await this.post('/api/auth/confirm', { password });
    if (r.status !== 200) throw new Error(`Password confirmation failed: ${r.status}`);
  }
}

function commitInfo() {
  const git = (...a: string[]) => { try { return execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim(); } catch { return null; } };
  return { commit: git('rev-parse', 'HEAD'), dirty: (git('status', '--porcelain') ?? '') !== '' };
}

async function openPortal(title: string, fresh = false): Promise<{ portal: Portal; close(passed: boolean, error?: unknown): Promise<void> }> {
  const dist = path.join(ROOT, 'dist', 'server.mjs');
  if (!fs.existsSync(dist)) throw new Error('dist/server.mjs is missing: run `npm run build` (or `npm run test:e2e`, which builds first).');

  const dir = path.join(OUTPUT_ROOT, slug(title));
  fs.rmSync(dir, { recursive: true, force: true });
  fs.mkdirSync(path.join(dir, 'screenshots'), { recursive: true });
  const transcript: string[] = [`# ${title}`, ''];
  const notes: string[] = [];
  const goldens: string[] = [];
  const goldenFailures: string[] = [];
  const startedAt = new Date().toISOString();

  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-e2e-'));
  const port = await freePort();
  const base = `http://127.0.0.1:${port}`;
  let serverLog = '';
  const proc = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', dist], {
    cwd: ROOT,
    env: { ...process.env, DATA_DIR: dataDir, PORT: String(port), PORTAL_SECRET_KEY: '0'.repeat(63) + '1', NODE_ENV: 'test', PORTAL_ALLOW_LOCAL_REPOS: '1' },
    stdio: ['ignore', 'pipe', 'pipe'],
    detached: process.platform !== 'win32',
  });
  proc.stdout?.on('data', (c) => { serverLog += c; });
  proc.stderr?.on('data', (c) => { serverLog += c; });

  let browser: Browser | null = null;
  let context: BrowserContext | null = null;
  let shots = 0;
  const record = (line: string) => transcript.push(line);

  const artifacts: Artifacts = {
    dir,
    note: (text) => { notes.push(text); transcript.push(`> ${text}`, ''); },
    async screenshot(page, name) {
      const file = `${String(++shots).padStart(2, '0')}-${slug(name)}.png`;
      await page.screenshot({ path: path.join(dir, 'screenshots', file), fullPage: true });
      transcript.push(`![${name}](screenshots/${file})`, '');
    },
    golden(name, value) {
      const text = JSON.stringify(normalise(value), null, 2) + '\n';
      fs.writeFileSync(path.join(dir, `${slug(name)}.golden.json`), text);
      const file = path.join(GOLDEN_DIR, slug(title), `${slug(name)}.json`);
      goldens.push(path.relative(ROOT, file));
      if (UPDATE_GOLDEN || !fs.existsSync(file)) {
        if (!UPDATE_GOLDEN) goldenFailures.push(`No golden file ${path.relative(ROOT, file)} yet: review ${slug(name)}.golden.json and run with E2E_UPDATE_GOLDEN=1.`);
        else { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); }
        return;
      }
      if (fs.readFileSync(file, 'utf8') !== text) goldenFailures.push(`${name} differs from ${path.relative(ROOT, file)}: diff it with ${path.relative(ROOT, dir)}/${slug(name)}.golden.json`);
    },
  };

  const close = async (passed: boolean, error?: unknown) => {
    if (context) await context.tracing.stop({ path: path.join(dir, 'trace.zip') }).catch(() => {});
    await browser?.close().catch(() => {});
    if (proc.exitCode === null) {
      const exited = new Promise((r) => proc.once('exit', r));
      // The portal starts git and other children; stop the whole group so none keeps writing to dataDir.
      if (process.platform === 'win32') proc.kill(); else process.kill(-proc.pid!, 'SIGTERM');
      await exited;
    }
    try { fs.rmSync(dataDir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
    catch (err) { notes.push(`Could not remove ${dataDir}: ${(err as Error).message}`); }
    fs.writeFileSync(path.join(dir, 'transcript.md'), transcript.join('\n') + '\n');
    fs.writeFileSync(path.join(dir, 'server.log'), serverLog);
    const ok = passed && goldenFailures.length === 0;
    fs.writeFileSync(path.join(dir, 'run.json'), JSON.stringify({
      spec: title, verdict: ok ? 'PASS' : 'FAIL', ...commitInfo(), startedAt, finishedAt: new Date().toISOString(),
      notes, goldens, goldenFailures, error: error ? String((error as Error).stack ?? error) : null,
      artifacts: fs.readdirSync(dir).concat(fs.readdirSync(path.join(dir, 'screenshots')).map((f) => `screenshots/${f}`)),
    }, null, 2) + '\n');
    if (passed && goldenFailures.length) throw new Error(goldenFailures.join('\n'));
  };

  try {
    await waitHealthy(base, proc, () => serverLog);
    const api = new Api(base, record, 'admin');
    if (!fresh) {
      const setup = await api.post('/api/auth/setup', { ...ADMIN, provider: 'demo' });
      if (setup.status !== 200) throw new Error(`First-time setup failed: ${setup.status} ${JSON.stringify(setup.body)}`);
      const login = await api.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
      if (login.status !== 200) throw new Error(`Sign-in failed: ${login.status}`);
    }

    const portal: Portal = {
      base,
      api,
      anonymous: () => new Api(base, record, 'anonymous'),
      artifacts,
      async page() {
        if (!context) {
          browser = await chromium.launch();
          context = await browser.newContext({ baseURL: base, viewport: { width: 1440, height: 900 } });
          await context.tracing.start({ screenshots: true, snapshots: true });
          await context.addCookies(api.cookieHeader().split('; ').filter(Boolean).map((c) => {
            const i = c.indexOf('=');
            return { name: c.slice(0, i), value: c.slice(i + 1), url: base };
          }));
        }
        const page = await context.newPage();
        await page.goto(base);
        return page;
      },
    };
    return { portal, close };
  } catch (err) {
    await close(false, err);
    throw err;
  }
}

/**
 * One end-to-end scenario: a fresh portal (built server, empty data, real setup and sign-in over HTTP),
 * driven like a user or caller. Artifacts go to qa/e2e/<title>/.
 * `fresh` skips setup and sign-in: a portal with no users, for first-run flows.
 */
export function e2e(title: string, fn: (portal: Portal) => Promise<void>, options: { timeout?: number; fresh?: boolean } = {}): void {
  test(title, { timeout: options.timeout ?? 120_000 }, async () => {
    const { portal, close } = await openPortal(title, options.fresh);
    try {
      await fn(portal);
    } catch (err) {
      await close(false, err);
      throw err;
    }
    await close(true);
  });
}
