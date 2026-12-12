/** Dependency update module: version-jump classification, the pinned allowlist and the update plan. No npm call reaches the network. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error pure JavaScript script has no declaration file
import { classifyJump, loadPinned, pinnedReason, toRows, plan, npmOutdated, markdown } from '../scripts/deps-update.mjs';

describe('classifyJump', () => {
  it('classifies patch, minor and major', () => {
    assert.equal(classifyJump('1.2.3', '1.2.4'), 'patch');
    assert.equal(classifyJump('1.2.3', '1.3.0'), 'minor');
    assert.equal(classifyJump('1.2.3', '2.0.0'), 'major');
    assert.equal(classifyJump('0.3.303', '0.4.0'), 'minor');
  });
  it('handles equal, older, prerelease and missing versions', () => {
    assert.equal(classifyJump('1.2.3', '1.2.3'), 'none');
    assert.equal(classifyJump('2.0.0', '1.9.9'), 'none');
    assert.equal(classifyJump('1.2.3', '1.2.4-beta.1'), 'patch');
    assert.equal(classifyJump(undefined, '1.0.0'), 'unknown');
    assert.equal(classifyJump('1.0.0', 'git+ssh://x'), 'unknown');
  });
});

describe('pinned allowlist', () => {
  const pinned = [{ name: 'a', reason: 'broken in 2.x' }, { name: 'b', root: 'infra', reason: 'cdk pairing' }];
  it('matches by name and optional root', () => {
    assert.equal(pinnedReason(pinned, '.', 'a'), 'broken in 2.x');
    assert.equal(pinnedReason(pinned, 'infra', 'b'), 'cdk pairing');
    assert.equal(pinnedReason(pinned, '.', 'b'), null);
  });
  it('requires a reason per entry', () => {
    const f = path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'deps-')), 'p.json');
    fs.writeFileSync(f, JSON.stringify([{ name: 'x' }]));
    assert.throws(() => loadPinned(f), /reason/);
    fs.writeFileSync(f, JSON.stringify(pinned));
    assert.equal(loadPinned(f).length, 2);
  });
  it('the shipped file is valid', () => { assert.ok(Array.isArray(loadPinned())); });
});

describe('plan', () => {
  const rows = toRows('.', {
    p: { current: '1.0.0', wanted: '1.0.1', latest: '1.0.1', type: 'dependencies' },
    m: { current: '1.0.0', wanted: '1.4.0', latest: '1.4.0', type: 'devDependencies' },
    big: { current: '1.0.0', wanted: '1.0.0', latest: '2.0.0', type: 'dependencies' },
    pin: { current: '1.0.0', wanted: '1.1.0', latest: '1.1.0', type: 'dependencies' },
    gone: { wanted: '1.0.0', latest: '1.0.0', type: 'dependencies' },
  });
  const pinned = [{ name: 'pin', reason: 'tested only on 1.0' }];
  it('updates patch and minor, skips majors, pinned and uninstalled', () => {
    const r = plan(rows, pinned);
    assert.deepEqual(r.updates.map((u: any) => [u.name, u.target, u.jump]), [['p', '1.0.1', 'patch'], ['m', '1.4.0', 'minor']]);
    const why = Object.fromEntries(r.skipped.map((s: any) => [s.name, s.why]));
    assert.match(why.big, /major/);
    assert.match(why.pin, /pinned: tested only on 1.0/);
    assert.equal(why.gone, 'not installed');
  });
  it('--major updates to latest', () => {
    const u = plan(rows, pinned, { major: true }).updates.find((x: any) => x.name === 'big');
    assert.equal(u.target, '2.0.0');
    assert.equal(u.jump, 'major');
  });
  it('markdown lists the report and the skips', () => {
    const r = plan(rows, pinned);
    const md = markdown({ rows, applied: r.updates, skipped: r.skipped, failures: [], apply: true, major: false });
    assert.match(md, /\| \. \| p \| 1\.0\.0 \| 1\.0\.1 \| 1\.0\.1 \| patch \|/);
    assert.match(md, /pin: pinned/);
  });
});

describe('npmOutdated (stubbed npm)', () => {
  it('parses stdout even when npm exits 1', () => {
    const out = npmOutdated('agent-runner', () => ({ status: 1, stdout: '{"x":{"current":"1.0.0","wanted":"1.0.1","latest":"1.0.1"}}' }));
    assert.equal(out.x.wanted, '1.0.1');
  });
  it('treats empty output as up to date and surfaces npm errors', () => {
    assert.deepEqual(npmOutdated('.', () => ({ status: 0, stdout: '' })), {});
    assert.throws(() => npmOutdated('.', () => ({ status: 1, stdout: '{"error":{"summary":"offline"}}' })), /offline/);
  });
});
