/** web/src/pages/hub/checklist-state.js — which checklist rows are done, auto-done, blocked or open. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// @ts-expect-error — plain JS module without type declarations
import { rowState, isWaiting, matchesFilter, summarize } from '../web/src/pages/hub/checklist-state.js';

describe('rowState', () => {
  it('decides the state in spec order', () => {
    assert.equal(rowState({ status: 'approved' }), 'done');
    assert.equal(rowState({ status: 'not_applicable', finding: { state: 'missing' } }), 'done');
    assert.equal(rowState({ status: 'blocked', finding: { state: 'found' } }), 'blocked');
    assert.equal(rowState({ status: 'in_progress', finding: { state: 'found' } }), 'open');
    assert.equal(rowState({ status: 'pending', finding: { state: 'found' } }), 'auto');
    assert.equal(rowState({ status: 'pending', finding: { state: 'not_applicable' } }), 'auto');
    assert.equal(rowState({ status: 'pending', finding: { state: 'missing' } }), 'open');
    assert.equal(rowState({ status: 'pending' }), 'open');
    assert.equal(rowState({ status: 'weird' }), 'open');
  });
});

describe('isWaiting', () => {
  it('is true for client/vendor owners or a Waiting for text on a row that is not done', () => {
    assert.equal(isWaiting({ status: 'pending', owner: 'client' }), true);
    assert.equal(isWaiting({ status: 'blocked', owner: 'vendor' }), true);
    assert.equal(isWaiting({ status: 'pending', waitingFor: 'DNS' }), true);
    assert.equal(isWaiting({ status: 'pending', waitingFor: '  ' }), false);
    assert.equal(isWaiting({ status: 'approved', owner: 'client' }), false);
    assert.equal(isWaiting({ status: 'pending', owner: 'team' }), false);
  });
});

describe('matchesFilter', () => {
  it('matches states to filters', () => {
    const auto = { status: 'pending', finding: { state: 'found' } };
    assert.equal(matchesFilter(auto, 'done'), true);
    assert.equal(matchesFilter(auto, 'all'), true);
    assert.equal(matchesFilter(auto, 'open'), false);
    const blocked = { status: 'blocked', owner: 'vendor' };
    for (const f of ['open', 'blocked', 'waiting']) assert.equal(matchesFilter(blocked, f), true, f);
    assert.equal(matchesFilter(blocked, 'done'), false);
  });
});

describe('summarize', () => {
  it('counts the rows', () => {
    const items = [
      { status: 'approved' },
      { status: 'not_applicable', finding: { state: 'missing' } },
      { status: 'blocked', finding: { state: 'found' } },
      { status: 'in_progress', finding: { state: 'found' } },
      { status: 'pending', finding: { state: 'found' } },
      { status: 'pending', finding: { state: 'not_applicable' } },
      { status: 'pending', finding: { state: 'missing' } },
      { status: 'pending' },
      { status: 'weird' },
    ];
    assert.deepEqual(summarize(items), { total: 9, done: 4, blocked: 1, waiting: 0, open: 5 });
  });
  it('counts waiting rows', () => {
    assert.deepEqual(
      summarize([{ status: 'pending', owner: 'client' }, { status: 'blocked', waitingFor: 'x' }, { status: 'approved', owner: 'client' }]),
      { total: 3, done: 1, blocked: 1, waiting: 2, open: 2 },
    );
  });
});
