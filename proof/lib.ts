/**
 * Proof recordings: a captioned video of a finished change working in the real portal.
 *
 * A proof script (proof/<name>.proof.ts) calls runProof(name, script) and describes the change as steps:
 *   await p.step('Send /clear', async () => { ... });
 * This file has the logic that needs no browser (names, steps, the regression walk, proof.md) and, further down,
 * the part that drives Chromium and records the video.
 */

import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import type { Browser, Locator, Page } from 'playwright';
import { createApi, startPortal, type Portal, type PortalApi } from '../test/ui/portal-harness.ts';

// ── Logic without a browser ───────────────────────────────────────────────────

/** A proof name becomes a folder and a file name, so it may only hold lowercase letters, digits and dashes. */
export function isValidProofName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,60}$/.test(name);
}

export type StepResult = { n: number; title: string; ok: boolean; ms: number; error?: string };

export function createStepRunner(caption: (text: string) => Promise<void>) {
  const steps: StepResult[] = [];
  let failedAt = 0;
  return {
    async step(title: string, fn: () => Promise<void>): Promise<void> {
      const n = steps.length + 1;
      if (failedAt) {
        steps.push({ n, title, ok: false, ms: 0, error: `skipped after step ${failedAt} failed` });
        return;
      }
      await caption(`${n}. ${title}`);
      const started = Date.now();
      try {
        await fn();
        steps.push({ n, title, ok: true, ms: Date.now() - started });
      } catch (err) {
        failedAt = n;
        steps.push({ n, title, ok: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
    },
    results: (): StepResult[] => steps.map((s) => ({ ...s })),
    failed: (): boolean => failedAt > 0,
  };
}

export type WalkEntry = { path: string; ok: boolean; problem?: string };

/** Visits every path (also after a problem) so the report shows everything that broke, not only the first. */
export async function walkPages(visit: (path: string) => Promise<string | null>, paths: string[]): Promise<WalkEntry[]> {
  const out: WalkEntry[] = [];
  for (const path of paths) {
    try {
      const problem = await visit(path);
      out.push(problem ? { path, ok: false, problem } : { path, ok: true });
    } catch (err) {
      out.push({ path, ok: false, problem: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

export type ProofResult = {
  name: string;
  label: 'before' | 'after';
  commit: string;
  startedAt: string;
  steps: StepResult[];
  walk: WalkEntry[];
  video: string;
};

const failedAny = (r: ProofResult) => r.steps.some((s) => !s.ok) || r.walk.some((w) => !w.ok);

/** proof.md: one section per run, before first, so a reader sees the problem and then the fix. */
export function renderProofMd(results: ProofResult[]): string {
  const ordered = [...results].sort((a, b) => (a.label === b.label ? 0 : a.label === 'before' ? -1 : 1));
  const lines: string[] = [`# Proof: ${ordered[0]?.name ?? ''}`, ''];
  for (const r of ordered) {
    const bad = failedAny(r);
    const verdict = r.label === 'before'
      ? (bad ? 'Reproduces the problem (expected before the change)' : 'Passed: the base already behaves this way')
      : (bad ? 'FAILED' : 'PASSED');
    lines.push(`## ${r.label === 'before' ? 'Before' : 'After'}`, '',
      `Result: **${verdict}**`, '',
      `Commit \`${r.commit}\` · ${r.startedAt} · video: ${r.video}`, '',
      '| # | Step | Result | Seconds | Note |', '|---|---|---|---|---|');
    for (const s of r.steps) lines.push(`| ${s.n} | ${s.title} | ${s.ok ? 'PASS' : 'FAIL'} | ${(s.ms / 1000).toFixed(1)} | ${s.error ?? ''} |`);
    if (r.walk.length) {
      lines.push('', 'Other pages still work:', '', '| Page | Result | Note |', '|---|---|---|');
      for (const w of r.walk) lines.push(`| ${w.path} | ${w.ok ? 'PASS' : 'FAIL'} | ${w.problem ?? ''} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}

// ── Recording ─────────────────────────────────────────────────────────────────

const ADMIN = { name: 'Proof Admin', email: 'admin@proof.local', password: 'proofpassword99' };
const SIZE = { width: 1280, height: 720 };

/** A caption bar along the bottom and a dot that follows the mouse; both survive page loads (kept in sessionStorage). */
const OVERLAY_SCRIPT = `(() => {
  const KEY = '__proof_state';
  const read = () => { try { return JSON.parse(sessionStorage.getItem(KEY) || '{}'); } catch { return {}; } };
  const save = (patch) => { try { sessionStorage.setItem(KEY, JSON.stringify({ ...read(), ...patch })); } catch {} };
  const mount = () => {
    if (document.getElementById('__proof_caption')) return;
    const bar = document.createElement('div');
    bar.id = '__proof_caption';
    bar.style.cssText = 'position:fixed;left:0;right:0;bottom:0;z-index:2147483647;padding:14px 24px;font:600 20px/1.3 system-ui,sans-serif;color:#fff;background:rgba(15,23,42,.92);pointer-events:none;display:none';
    const dot = document.createElement('div');
    dot.id = '__proof_cursor';
    dot.style.cssText = 'position:fixed;z-index:2147483647;width:22px;height:22px;margin:-11px 0 0 -11px;border-radius:50%;background:rgba(250,204,21,.85);border:2px solid #fff;box-shadow:0 0 0 3px rgba(0,0,0,.35);pointer-events:none;left:-50px;top:-50px';
    document.documentElement.append(bar, dot);
    const st = read();
    if (st.caption) { bar.textContent = st.caption; bar.style.display = 'block'; }
    if (st.x !== undefined) { dot.style.left = st.x + 'px'; dot.style.top = st.y + 'px'; }
  };
  window.__proofCaption = (text) => { save({ caption: text }); mount(); const bar = document.getElementById('__proof_caption'); bar.textContent = text; bar.style.display = text ? 'block' : 'none'; };
  addEventListener('mousemove', (e) => { save({ x: e.clientX, y: e.clientY }); mount(); const d = document.getElementById('__proof_cursor'); d.style.left = e.clientX + 'px'; d.style.top = e.clientY + 'px'; }, true);
  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();`;

export type Proof = {
  page: Page;
  base: string;
  api: PortalApi;
  /** Shows "N. title" on screen, runs `fn`, and records the result. A failing step stops the script. */
  step(title: string, fn: () => Promise<void>): Promise<void>;
  /** Moves the visible cursor to the element, then clicks it. */
  click(target: Locator): Promise<void>;
  /** Moves the visible cursor to the element, clicks it and types the text slowly. */
  type(target: Locator, text: string): Promise<void>;
  /** Opens each route (for example '/projects') and reports a page error, a server 5xx or a "Page not found" page. */
  regressionWalk(routes: string[]): Promise<void>;
};

export type RunProofOptions = {
  outDir?: string;
  label?: 'before' | 'after';
  commit?: string;
  /** Server entry and the folder holding it (default: dist/server.mjs in the current folder). */
  entry?: string;
  cwd?: string;
  /** Called with the exit code at the end (default: process.exit). */
  exit?: (code: number) => void;
};

function gitCommit(): string {
  try { return cp.execFileSync('git', ['rev-parse', '--short', 'HEAD'], { encoding: 'utf8' }).trim(); } catch { return 'unknown'; }
}

function parseCookies(header: string, base: string) {
  return header.split(';').map((c) => c.trim()).filter(Boolean).map((c) => {
    const i = c.indexOf('=');
    return { name: c.slice(0, i), value: c.slice(i + 1), url: base };
  });
}

/** The entry point of a proof script: starts the portal, records `script`, writes the clip and the log. */
export async function runProof(name: string, script: (p: Proof) => Promise<void>, opts: RunProofOptions = {}): Promise<void> {
  if (!isValidProofName(name)) throw new Error(`invalid proof name: ${name}`);
  const label = opts.label ?? (process.env.PROOF_LABEL === 'before' ? 'before' : 'after');
  const outDir = path.resolve(opts.outDir ?? process.env.PROOF_OUT ?? path.join('qa', 'proof', name));
  const commit = opts.commit ?? process.env.PROOF_COMMIT ?? gitCommit();
  const cwd = opts.cwd ?? process.env.PROOF_ENTRY_CWD ?? process.cwd();
  const exit = opts.exit ?? ((c: number) => process.exit(c));
  fs.mkdirSync(outDir, { recursive: true });
  const tmpVideos = fs.mkdtempSync(path.join(outDir, '.video-'));
  const dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-data-'));

  // Everything from here is undone in `cleanup`, also when the portal does not start, Chromium does not launch
  // or the run is interrupted (Ctrl-C, kill).
  let portal: Portal | null = null;
  let browser: Browser | null = null;
  let code = 0;
  let cleaned: Promise<void> | null = null;
  const cleanup = (): Promise<void> => (cleaned ??= (async () => {
    await browser?.close().catch(() => {});
    portal?.stop();
    fs.rmSync(dataDir, { recursive: true, force: true });
    fs.rmSync(tmpVideos, { recursive: true, force: true });
  })());
  const onSignal = (signal: NodeJS.Signals) => {
    void cleanup().finally(() => process.exit(signal === 'SIGINT' ? 130 : 143));
  };
  process.once('SIGINT', onSignal);
  process.once('SIGTERM', onSignal);
  try {
    const running = await startPortal({ dataDir, entry: opts.entry, cwd });
    portal = running;
    const startedAt = new Date().toISOString();
    const { chromium } = await import('playwright');
    // Our own handlers (above) stop the portal too; Playwright's would only close the browser.
    const launched = await chromium.launch({ headless: true, handleSIGINT: false, handleSIGTERM: false, handleSIGHUP: false });
    browser = launched;
    const api = createApi(running.base, ADMIN.password);
    try {
      await api.post('/api/auth/setup', { ...ADMIN, provider: 'demo' });
      await api.post('/api/auth/login', { email: ADMIN.email, password: ADMIN.password });
    } catch (err) {
      const hint = label === 'before' ? ' The base (origin/main_v3) may have a different setup or login API than this branch, so a --before run cannot start.' : '';
      throw new Error(`Proof could not set up the portal: ${err instanceof Error ? err.message : String(err)}.${hint}`);
    }

    const context = await launched.newContext({ baseURL: running.base, viewport: SIZE, recordVideo: { dir: tmpVideos, size: SIZE } });
    await context.addCookies(parseCookies(api.cookie(), running.base));
    await context.addInitScript(() => { try { localStorage.setItem('portal-ui-level', 'advanced'); } catch { /* storage blocked */ } });
    await context.addInitScript(OVERLAY_SCRIPT);
    const page = await context.newPage();
    const video = page.video();

    let current = '';
    const caption = async (text: string) => {
      current = text;
      await page.evaluate((t) => (window as any).__proofCaption?.(t), text).catch(() => {});
    };
    page.on('domcontentloaded', () => { if (current) void page.evaluate((t) => (window as any).__proofCaption?.(t), current).catch(() => {}); });
    const runner = createStepRunner(caption);
    const walk: WalkEntry[] = [];

    const moveTo = async (target: Locator) => {
      await target.scrollIntoViewIfNeeded();
      const box = await target.boundingBox();
      if (box) await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2, { steps: 25 });
      await page.waitForTimeout(300);
    };
    const proof: Proof = {
      page, base: running.base, api,
      step: (title, fn) => runner.step(title, fn),
      click: async (target) => { await moveTo(target); await target.click(); },
      type: async (target, text) => { await moveTo(target); await target.click(); await target.pressSequentially(text, { delay: 60 }); },
      regressionWalk: async (routes) => {
        walk.push(...await walkPages(async (route) => {
          const problems: string[] = [];
          const onError = (e: Error) => problems.push(`page error: ${e.message}`);
          const onResponse = (r: { status(): number; url(): string }) => {
            if (r.status() >= 500 && r.url().startsWith(running.base)) problems.push(`HTTP ${r.status()} from ${new URL(r.url()).pathname}`);
          };
          page.on('pageerror', onError);
          page.on('response', onResponse);
          try {
            await caption(`Still works: ${route}`);
            await page.goto(`${running.base}/#${route}`);
            await page.waitForLoadState('networkidle', { timeout: 5000 }).catch(() => {});
            await page.waitForTimeout(900);
            if (await page.getByRole('heading', { name: /page not found/i }).count() > 0) problems.push('the page says "Page not found"');
          } finally {
            page.off('pageerror', onError);
            page.off('response', onResponse);
          }
          return problems.length ? problems.join('; ') : null;
        }, routes));
      },
    };

    let scriptError: unknown = null;
    try { await script(proof); } catch (err) { scriptError = err; }
    if (scriptError && !runner.failed()) {
      console.error(scriptError);
    }
    await page.waitForTimeout(800);
    await context.close();

    const steps = runner.results();
    if (scriptError && !runner.failed()) {
      steps.push({ n: steps.length + 1, title: 'Script error', ok: false, ms: 0, error: scriptError instanceof Error ? scriptError.message : String(scriptError) });
    }
    const videoName = `${label}.webm`;
    fs.rmSync(path.join(outDir, videoName), { force: true });
    fs.renameSync(await video!.path(), path.join(outDir, videoName));
    const result: ProofResult = { name, label, commit, startedAt, steps, walk, video: videoName };
    fs.writeFileSync(path.join(outDir, `${label}.json`), JSON.stringify(result, null, 2));
    const all = (['before', 'after'] as const)
      .map((l) => path.join(outDir, `${l}.json`)).filter((f) => fs.existsSync(f))
      .map((f) => JSON.parse(fs.readFileSync(f, 'utf8')) as ProofResult);
    fs.writeFileSync(path.join(outDir, 'proof.md'), renderProofMd(all));
    if (label === 'after' && failedAny(result)) code = 1;
  } finally {
    process.off('SIGINT', onSignal);
    process.off('SIGTERM', onSignal);
    await cleanup();
  }
  exit(code);
}
