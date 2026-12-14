/**
 * The logic of a proof recording that needs no browser: which names are allowed, how steps are numbered, captioned and
 * timed, how a failed step stops the rest, how the regression walk reports problems, and what proof.md says.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { isValidProofName, createStepRunner, walkPages, renderProofMd, type ProofResult } from '../proof/lib.ts';

describe('isValidProofName', () => {
  it('accepts a lowercase name with digits and dashes', () => {
    assert.equal(isValidProofName('clear-view'), true);
    assert.equal(isValidProofName('fix-123'), true);
  });
  it('rejects paths, a leading dash, capitals and empty names', () => {
    for (const bad of ['../x', 'a/b', '-x', 'UPPER', '', 'a b', 'x'.repeat(80)]) assert.equal(isValidProofName(bad), false, bad);
  });
});

describe('step runner', () => {
  it('numbers steps, captions them and records timings', async () => {
    const captions: string[] = [];
    const runner = createStepRunner(async (t) => { captions.push(t); });
    await runner.step('Open the page', async () => {});
    await runner.step('Click the button', async () => {});
    assert.deepEqual(captions, ['1. Open the page', '2. Click the button']);
    const r = runner.results();
    assert.deepEqual(r.map((x) => [x.n, x.title, x.ok]), [[1, 'Open the page', true], [2, 'Click the button', true]]);
    assert.ok(r.every((x) => typeof x.ms === 'number' && x.ms >= 0));
    assert.equal(runner.failed(), false);
  });

  it('a failing step is recorded, rethrown, and later steps are recorded as skipped without running', async () => {
    const runner = createStepRunner(async () => {});
    await assert.rejects(runner.step('Breaks', async () => { throw new Error('button not found'); }), /button not found/);
    let ran = false;
    await runner.step('Never runs', async () => { ran = true; });
    assert.equal(ran, false);
    assert.equal(runner.failed(), true);
    const [a, b] = runner.results();
    assert.deepEqual([a.ok, a.error], [false, 'button not found']);
    assert.deepEqual([b.n, b.ok, b.error], [2, false, 'skipped after step 1 failed']);
  });
});

describe('walkPages', () => {
  it('visits every path and reports problems and throws', async () => {
    const seen: string[] = [];
    const walk = await walkPages(async (p) => {
      seen.push(p);
      if (p === '/b') return 'HTTP 500 from /api/b';
      if (p === '/c') throw new Error('timeout');
      return null;
    }, ['/a', '/b', '/c', '/d']);
    assert.deepEqual(seen, ['/a', '/b', '/c', '/d']);
    assert.deepEqual(walk, [
      { path: '/a', ok: true },
      { path: '/b', ok: false, problem: 'HTTP 500 from /api/b' },
      { path: '/c', ok: false, problem: 'timeout' },
      { path: '/d', ok: true },
    ]);
  });
});

describe('renderProofMd', () => {
  const base = { name: 'clear-view', commit: 'abc1234', startedAt: '2026-12-14T10:00:00Z', walk: [{ path: '/sessions', ok: true }] };
  const after = (ok: boolean): ProofResult => ({ ...base, label: 'after', video: 'after.webm',
    steps: [{ n: 1, title: 'Send /clear', ok, ms: 1200, ...(ok ? {} : { error: 'no button' }) }] });
  const before: ProofResult = { ...base, label: 'before', video: 'before.webm', commit: 'def5678',
    steps: [{ n: 1, title: 'Send /clear', ok: false, ms: 900, error: 'no button' }] };

  it('marks an after run with a failed step FAILED', () => {
    const md = renderProofMd([after(false)]);
    assert.match(md, /^# Proof: clear-view/m);
    assert.match(md, /## After/);
    assert.match(md, /FAILED/);
    assert.match(md, /no button/);
  });
  it('marks a passing after run PASSED and lists the walk and the video', () => {
    const md = renderProofMd([after(true)]);
    assert.match(md, /PASSED/);
    assert.doesNotMatch(md, /FAILED/);
    assert.match(md, /\/sessions/);
    assert.match(md, /after\.webm/);
  });
  it('says a before run with a failed step reproduces the problem, and shows both sections together, before first', () => {
    const md = renderProofMd([after(true), before]);
    assert.match(md, /Reproduces the problem/);
    assert.ok(md.indexOf('## Before') < md.indexOf('## After'));
    assert.match(md, /def5678/);
  });
});
