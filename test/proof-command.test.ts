/** `npm run proof -- <name> [--before]`: argument checks and the plan of what a run does (no build, no browser). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { pathToFileURL } from 'node:url';
// @ts-expect-error pure JavaScript command has no declaration file
import { parseArgs, planRun } from '../scripts/proof.mjs';

const ctx = { root: '/repo', commit: 'aaa1111', baseCommit: 'bbb2222', baseRef: 'origin/main_v3' };

describe('proof command arguments', () => {
  it('rejects names that are paths', () => {
    assert.throws(() => parseArgs(['../x']), /invalid proof name/);
    assert.throws(() => parseArgs(['a/b']), /invalid proof name/);
  });
  it('asks for a name', () => {
    assert.throws(() => parseArgs([]), /usage: npm run proof/);
    assert.throws(() => parseArgs(['--before']), /usage: npm run proof/);
  });
  it('reads --before and --out', () => {
    assert.deepEqual(parseArgs(['clear-view', '--before', '--out', 'somewhere']), { name: 'clear-view', before: true, out: 'somewhere' });
    assert.deepEqual(parseArgs(['clear-view']), { name: 'clear-view', before: false, out: undefined });
  });
  it('asks for a folder after --out', () => {
    assert.throws(() => parseArgs(['clear-view', '--out']), /--out needs a folder/);
    assert.throws(() => parseArgs(['clear-view', '--out', '--before']), /--out needs a folder/);
  });
});

describe('proof command plan', () => {
  it('for an after run has no worktree and writes to qa/proof/<name>', () => {
    const plan = planRun({ name: 'clear-view', before: false }, ctx);
    assert.equal(plan.worktree, null);
    assert.equal(plan.label, 'after');
    assert.equal(plan.scriptPath, path.join('/repo', 'proof', 'clear-view.proof.ts'));
    assert.equal(plan.outDir, path.join('/repo', 'qa', 'proof', 'clear-view'));
    assert.equal(plan.env.PROOF_LABEL, 'after');
    assert.equal(plan.env.PROOF_COMMIT, 'aaa1111');
    assert.equal(plan.env.PROOF_ENTRY_CWD, undefined);
  });
  it('for a before run runs the base build from a worktree outside the repo and labels it before', () => {
    const plan = planRun({ name: 'clear-view', before: true }, ctx);
    assert.equal(plan.label, 'before');
    assert.ok(plan.worktree && !plan.worktree.startsWith('/repo'), 'the worktree is outside the repo');
    assert.equal(plan.env.PROOF_ENTRY_CWD, plan.worktree);
    assert.equal(plan.env.PROOF_LABEL, 'before');
    assert.equal(plan.env.PROOF_COMMIT, 'bbb2222');
    assert.equal(plan.outDir, path.join('/repo', 'qa', 'proof', 'clear-view'));
  });
  it('--out overrides the output folder', () => {
    assert.equal(planRun({ name: 'x1', before: false, out: '/tmp/o' }, ctx).outDir, '/tmp/o');
  });
});

describe('proof command interruption', () => {
  const alive = (pid: number) => { try { process.kill(pid, 0); return true; } catch { return false; } };

  for (const [signal, expected] of [['SIGTERM', 143], ['SIGINT', 130]] as const) {
    it(`${signal} stops the running step, and the command gets control back to remove the worktree (exit ${expected})`, async () => {
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'proof-cmd-test-'));
      try {
        const pidFile = path.join(dir, 'child.pid');
        const driver = path.join(dir, 'driver.mjs');
        fs.writeFileSync(driver, `
import fs from 'node:fs';
import { runCommand } from ${JSON.stringify(pathToFileURL(path.resolve('scripts/proof.mjs')).href)};
const code = await runCommand(process.execPath, ['-e', ${JSON.stringify(`require('fs').writeFileSync(${JSON.stringify(pidFile)}, String(process.pid)); setInterval(() => {}, 1000)`)}], process.cwd(), process.env);
console.log('resolved ' + code);
`);
        const driverProc = spawn(process.execPath, [driver], { cwd: dir, stdio: ['ignore', 'pipe', 'inherit'] });
        let out = '';
        driverProc.stdout.on('data', (d: Buffer) => { out += d.toString(); });
        const exited = new Promise<number | null>((resolve) => driverProc.once('exit', (c) => resolve(c)));
        for (let i = 0; i < 100 && !fs.existsSync(pidFile); i++) await new Promise((r) => setTimeout(r, 50));
        const childPid = Number(fs.readFileSync(pidFile, 'utf8'));
        driverProc.kill(signal);
        assert.equal(await exited, 0, 'the command itself was not killed by the signal');
        assert.match(out, new RegExp(`resolved ${expected}`));
        assert.equal(alive(childPid), false, 'the child is gone');
      } finally { fs.rmSync(dir, { recursive: true, force: true }); }
    });
  }

  it('runCommand resolves with the child exit code', async () => {
    // @ts-expect-error pure JavaScript command has no declaration file
    const { runCommand } = await import('../scripts/proof.mjs');
    assert.equal(await runCommand(process.execPath, ['-e', 'process.exit(7)'], process.cwd(), process.env), 7);
  });
});
