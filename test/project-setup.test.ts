/** web/src/lib/projectSetup.js — the seven setup steps and their progress. */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';

// @ts-expect-error — plain JS module without type declarations
import { setupSteps, setupProgress } from '../web/src/lib/projectSetup.js';

const ok = (settings: any = {}, chat: any = {}) => ({
  data: {
    settings: { deploy_workflows: ['ci'], alert_branches: [], ...settings },
    chat: { hint: { host: 'h', last4: '1234' }, status: { lastFailureAt: null, lastError: null }, ...chat },
  },
});
const all = (over: any = {}) => ({
  git: { data: { connections: [{ provider: 'github' }] } },
  repos: { data: { repos: [{ status: 'ready', default_branch: 'main_v3' }] } },
  members: { data: { members: [{}, {}] } },
  aws: { data: { accounts: [] } },
  pipelineSettings: ok(),
  checklists: { data: { checklist: { generatedAt: 1, items: [{ id: 'a', reviewedAt: '2026-12-21T00:00:00Z' }] }, generation: null } },
  reviews: { data: { reviews: [{ status: 'done' }] } },
  ...over,
});
const empty = {
  git: { data: { connections: [] } }, repos: { data: { repos: [] } }, members: { data: { members: [{}] } },
  aws: { data: { accounts: [] } },
  pipelineSettings: { data: { settings: { deploy_workflows: [], alert_branches: [] }, chat: { hint: null, status: { lastFailureAt: null, lastError: null } } } },
  checklists: { data: { checklist: null, generation: null } }, reviews: { data: { reviews: [] } },
};
const byId = (steps: any[], id: string) => steps.find((s) => s.id === id);

describe('setupSteps', () => {
  it('everything done except optional AWS', () => {
    const steps = setupSteps('p1', all());
    assert.deepEqual(setupProgress(steps), { done: 6, total: 7, requiredOpen: 0, next: null, loading: false });
    assert.equal(byId(steps, 'aws').state, 'open');
    assert.equal(byId(steps, 'aws').optional, true);
  });

  it('nothing done', () => {
    const steps = setupSteps('p1', empty);
    const p = setupProgress(steps);
    assert.equal(p.next.id, 'github');
    assert.equal(p.requiredOpen, 6);
    assert.deepEqual(steps.map((s: any) => s.id), ['github', 'repository', 'team', 'aws', 'alerts', 'checklist', 'review']);
    assert.deepEqual(steps.map((s: any) => s.action), [
      'connect your git host', 'add a repository', 'invite your team', 'link AWS',
      'add pipeline alerts', 'review the readiness checklist', 'run a first PR review',
    ]);
    assert.equal(byId(steps, 'team').href, '#/p/p1/settings/team');
  });

  it('git access: done by own GitHub connection, a ready repo with a connection, or a ready non-GitHub repo', () => {
    const git = (connections: any[], repos: any[]) => byId(setupSteps('p1', all({
      git: { data: { connections } }, repos: { data: { repos } } })), 'github');
    const own = git([{ provider: 'github' }], []);
    assert.equal(own.label, 'Git access');
    assert.equal(own.state, 'done');
    assert.equal(own.status, 'Connected');
    // a member without a connection of their own, on a repo another member connected
    assert.equal(git([], [{ status: 'ready', provider: 'github', connection_id: 'c1' }]).state, 'done');
    assert.equal(git([], [{ status: 'ready', provider: 'git', connection_id: null }]).state, 'done');
    const none = git([], [{ status: 'cloning', provider: 'git', connection_id: 'c1' }]);
    assert.equal(none.state, 'open');
    assert.equal(none.status, 'Connect your git host');
    assert.equal(none.action, 'connect your git host');
    assert.equal(none.href, '#/connect/git');
    assert.equal(git([], [{ status: 'ready', provider: 'github', connection_id: null }]).state, 'open');
  });

  it('checklist step needs a reviewed row, not just generation', () => {
    const state = (c: any) => byId(setupSteps('p1', all({ checklists: { data: { checklist: c, generation: null } } })), 'checklist').state;
    assert.equal(state({ generatedAt: 'x', items: [{ id: 'a', reviewedAt: null }] }), 'open');
    assert.equal(state({ generatedAt: 'x', items: [{ id: 'a', reviewedAt: 'y' }] }), 'done');
  });

  it('pipeline alerts need workflows, a webhook and no failure', () => {
    const state = (s: any) => byId(setupSteps('p1', all({ pipelineSettings: s })), 'alerts').state;
    assert.equal(state(ok()), 'done');
    assert.equal(state(ok({}, { hint: null })), 'open');
    assert.equal(state(ok({}, { status: { lastFailureAt: 1, lastError: 'boom' } })), 'open');
    assert.equal(state(ok({ deploy_workflows: [] })), 'open');
  });

  it('a failed request is Check, never done', () => {
    const steps = setupSteps('p1', all({ members: { error: '403' } }));
    const team = byId(steps, 'team');
    assert.equal(team.state, 'check');
    assert.equal(team.status, 'Check setup');
    assert.equal(setupProgress(steps).done, 5);
  });

  it('absent alert status or lastError is open, not done', () => {
    const state = (s: any) => byId(setupSteps('p1', all({ pipelineSettings: s })), 'alerts').state;
    assert.equal(state(ok({}, { status: undefined })), 'open');
    assert.equal(state(ok({}, { status: {} })), 'open');
  });

  it('an empty-string error is still Check', () => {
    assert.equal(byId(setupSteps('p1', all({ members: { error: '' } })), 'team').state, 'check');
  });

  it('a missing section is loading', () => {
    const steps = setupSteps('p1', all({ reviews: undefined }));
    assert.equal(byId(steps, 'review').state, 'loading');
    assert.equal(setupProgress(steps).loading, true);
  });

  it('repository status keeps the branch names', () => {
    const repo = byId(setupSteps('p1', all()), 'repository');
    assert.equal(repo.state, 'done');
    assert.equal(repo.status, 'main_v3');
  });
});
