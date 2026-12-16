/**
 * runProof drives a real Chromium against a portal, records a video with captions and writes the step log.
 * A small stand-in server plays the portal (a page with a button, setup and login), so no build is needed.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn, spawnSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import { runProof, type ProofResult } from '../proof/lib.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-rec-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const stub = path.join(dir, 'stub-portal.mjs');
fs.writeFileSync(stub, `
import http from 'node:http';
const page = '<!doctype html><title>stub</title><h1>Stub portal</h1><button id="go" onclick="document.getElementById(\\'out\\').textContent=\\'clicked\\'">Go</button><p id="out"></p>' +
  '<script>const check = () => { if (location.hash === "#/broken") fetch("/api/boom"); document.querySelectorAll(".nf").forEach((e) => e.remove()); if (location.hash === "#/nowhere") document.body.insertAdjacentHTML("beforeend", "<h1 class=nf>Page not found</h1>"); }; check(); addEventListener("hashchange", check);</script>';
http.createServer((req, res) => {
  const json = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  if (req.url === '/api/health') return json(200, { ok: true });
  if (req.url === '/api/auth/setup') return json(200, { ok: true });
  if (req.url === '/api/auth/login') return json(200, { ok: true }, { 'set-cookie': 'sid=abc; Path=/' });
  if (req.url === '/api/boom') return json(500, { error: 'boom' });
  res.writeHead(200, { 'content-type': 'text/html' }); res.end(page);
}).listen(Number(process.env.PORT), '127.0.0.1');
`);

async function run(name: string, script: Parameters<typeof runProof>[1], extra: { label?: 'before' | 'after' } = {}) {
  const outDir = path.join(dir, `out-${name}-${extra.label ?? 'after'}`);
  let code = -1;
  await runProof(name, script, { outDir, label: extra.label ?? 'after', commit: 'abc1234', entry: stub, cwd: dir, exit: (c) => { code = c; } });
  return { outDir, code };
}
const readResult = (outDir: string, label: string): ProofResult => JSON.parse(fs.readFileSync(path.join(outDir, `${label}.json`), 'utf8'));

const dying = path.join(dir, 'dying-portal.mjs');
fs.writeFileSync(dying, `process.stderr.write('boom: cannot open the database\\n'); process.exit(3);`);
const proofDataDirs = () => fs.readdirSync(os.tmpdir()).filter((f) => f.startsWith('proof-data-')).sort();

describe('runProof', () => {
  it('rejects when the portal does not start, and leaves no temporary folders behind', async () => {
    const outDir = path.join(dir, 'out-dying');
    const dataBefore = proofDataDirs();
    let exited = false;
    await assert.rejects(
      runProof('dying', async () => { assert.fail('the script must not run'); }, { outDir, entry: dying, cwd: dir, exit: () => { exited = true; } }),
      /boom: cannot open the database/,
    );
    assert.equal(exited, false);
    assert.deepEqual(fs.readdirSync(outDir), [], 'no temporary video folder is left');
    assert.deepEqual(proofDataDirs().filter((d) => !dataBefore.includes(d)), [], 'no temporary data folder is left');
  });

  it('records a video, the step log and proof.md for a passing script', async () => {
    const { outDir, code } = await run('stub', async (p) => {
      await p.step('Open the portal', async () => { await p.page.goto(p.base); await p.page.getByRole('heading', { name: 'Stub portal' }).waitFor(); });
      await p.step('Click Go', async () => { await p.click(p.page.locator('#go')); assert.equal(await p.page.locator('#out').textContent(), 'clicked'); });
      await p.regressionWalk(['/ok']);
    });
    assert.equal(code, 0);
    assert.ok(fs.statSync(path.join(outDir, 'after.webm')).size > 1024, 'the video has content');
    const r = readResult(outDir, 'after');
    assert.deepEqual(r.steps.map((s) => [s.title, s.ok]), [['Open the portal', true], ['Click Go', true]]);
    assert.deepEqual(r.walk, [{ path: '/ok', ok: true }]);
    assert.equal(r.commit, 'abc1234');
    assert.match(fs.readFileSync(path.join(outDir, 'proof.md'), 'utf8'), /# Proof: stub/);
    assert.deepEqual(fs.readdirSync(outDir).filter((f) => f.startsWith('.')), [], 'no temporary files are left');
  });

  it('keeps the video and the log when a step throws, and exits 1 for an after run', async () => {
    const { outDir, code } = await run('breaks', async (p) => {
      await p.step('Open the portal', async () => { await p.page.goto(p.base); });
      await p.step('Click a button that is not there', async () => { await p.page.locator('#missing').click({ timeout: 500 }); });
    });
    assert.equal(code, 1);
    assert.ok(fs.existsSync(path.join(outDir, 'after.webm')));
    const r = readResult(outDir, 'after');
    assert.deepEqual(r.steps.map((s) => s.ok), [true, false]);
    assert.match(r.steps[1].error ?? '', /#missing/);
    assert.match(fs.readFileSync(path.join(outDir, 'proof.md'), 'utf8'), /FAILED/);
  });

  it('exits 0 for a before run whose steps fail, and says it reproduces the problem', async () => {
    const { outDir, code } = await run('bug', async (p) => {
      await p.step('Open the portal', async () => { await p.page.goto(p.base); });
      await p.step('Look for the fix', async () => { await p.page.locator('#fixed').click({ timeout: 500 }); });
    }, { label: 'before' });
    assert.equal(code, 0);
    assert.ok(fs.existsSync(path.join(outDir, 'before.webm')));
    assert.match(fs.readFileSync(path.join(outDir, 'proof.md'), 'utf8'), /Reproduces the problem/);
  });

  it('the regression walk reports a page that makes the server answer 5xx, and an after run exits 1', async () => {
    const { outDir, code } = await run('walk', async (p) => {
      await p.step('Open the portal', async () => { await p.page.goto(p.base); });
      await p.regressionWalk(['/fine', '/broken']);
    });
    assert.equal(code, 1);
    const r = readResult(outDir, 'after');
    assert.equal(r.walk[0].ok, true);
    assert.equal(r.walk[1].ok, false);
    assert.match(r.walk[1].problem ?? '', /500/);
  });

  it('the regression walk reports a route that shows "Page not found"', async () => {
    const { outDir, code } = await run('notfound', async (p) => {
      await p.step('Open the portal', async () => { await p.page.goto(p.base); });
      await p.regressionWalk(['/fine', '/nowhere']);
    });
    assert.equal(code, 1);
    const r = readResult(outDir, 'after');
    assert.deepEqual(r.walk.map((w) => w.ok), [true, false]);
    assert.match(r.walk[1].problem ?? '', /Page not found/);
  });

  it('says what failed when the portal cannot be set up, and that --before may be the cause', async () => {
    const oldPortal = path.join(dir, 'old-portal.mjs');
    fs.writeFileSync(oldPortal, `
import http from 'node:http';
http.createServer((req, res) => {
  const code = req.url === '/api/health' ? 200 : 404;
  res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify({ error: 'no such route' }));
}).listen(Number(process.env.PORT), '127.0.0.1');
`);
    const outDir = path.join(dir, 'out-oldportal');
    let exited = false;
    await assert.rejects(
      runProof('oldapi', async () => {}, { outDir, label: 'before', commit: 'abc1234', entry: oldPortal, cwd: dir, exit: () => { exited = true; } }),
      (err: Error) => /could not set up the portal/i.test(err.message) && /origin\/main_v3/.test(err.message) && /no such route/.test(err.message),
    );
    assert.equal(exited, false);
    assert.deepEqual(fs.readdirSync(outDir).filter((f) => f.startsWith('.')), [], 'no temporary files are left');
  });

  for (const [signal, expected] of [['SIGTERM', 143], ['SIGINT', 130]] as const) {
    it(`${signal} while recording stops the portal and the browser, removes the temporary folders and exits ${expected}`, async () => {
      const outDir = path.join(dir, `out-${signal}`);
      const driver = path.join(dir, `driver-${signal}.mjs`);
      fs.writeFileSync(driver, `
import { runProof } from ${JSON.stringify(pathToFileURL(path.resolve('proof/lib.ts')).href)};
await runProof('sig', async (p) => { await p.step('Wait', async () => { console.log('ready'); await new Promise(() => {}); }); },
  { outDir: ${JSON.stringify(outDir)}, label: 'after', commit: 'abc1234', entry: ${JSON.stringify(stub)}, cwd: ${JSON.stringify(dir)} });
`);
      const child = spawn(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', driver], { cwd: process.cwd(), stdio: ['ignore', 'pipe', 'inherit'] });
      await new Promise<void>((resolve, reject) => {
        child.once('exit', (c) => reject(new Error(`the driver exited early with ${c}`)));
        child.stdout.on('data', (d: Buffer) => { if (d.toString().includes('ready')) { child.removeAllListeners('exit'); resolve(); } });
      });
      const exitCode = new Promise<number | null>((resolve) => child.once('exit', (c) => resolve(c)));
      child.kill(signal);
      assert.equal(await exitCode, expected);
      assert.equal(spawnSync('pgrep', ['-f', stub]).status, 1, 'the stand-in portal process is gone');
      assert.deepEqual(fs.readdirSync(outDir).filter((f) => f.startsWith('.')), [], 'no temporary video folders are left');
    });
  }
});
