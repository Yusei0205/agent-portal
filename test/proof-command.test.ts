/** `npm run proof -- <name> [--before]`: argument checks and the plan of what a run does (no build, no browser). */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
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
