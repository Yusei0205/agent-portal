import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup } from './fixtures.ts';
import { getDb } from '../server/db.ts';
import { setSetting } from '../server/settings.ts';
import { savePipelineSettings } from '../server/pipelines/settings.ts';
import { setChatUrl } from '../server/pipelines/chat.ts';
import { alertFinding } from '../server/readiness-live.ts';

const SLACK = 'https://hooks.slack.com/services/T000/B000/abcdWXYZ';
const actor = { actorId: null, ip: null };
const workflows = (p: string) => savePipelineSettings(p, { deploy_workflows: ['Deploy'] }, actor);

describe('alertFinding', () => {
  before(async () => { await createTestServer(); });
  after(cleanup);

  it('missing, naming the first gap', async () => {
    assert.equal((await alertFinding('p0')).detail, 'No deploy workflows selected');
    await workflows('p0');
    assert.equal((await alertFinding('p0')).detail, 'No chat webhook set');
  });

  it('found with workflows, a chat target and no error', async () => {
    await workflows('p1');
    await setChatUrl('p1', SLACK, actor);
    const f = await alertFinding('p1');
    assert.equal(f.state, 'found');
  });

  it('missing when the last alert failed', async () => {
    await workflows('p2');
    await setChatUrl('p2', SLACK, actor);
    // No setter writes a failed-delivery status except a real delivery, so write the status document directly.
    await setSetting(getDb(), 'pipelines.chat_status.p2', JSON.stringify({ lastFailureAt: '2026-01-01T00:00:00Z', lastError: 'HTTP 500' }));
    const f = await alertFinding('p2');
    assert.equal(f.state, 'missing');
    assert.equal(f.detail, 'Last alert failed: HTTP 500');
    assert.equal(f.fixGoal, 'Set up pipeline alerts for this project: Last alert failed: HTTP 500');
  });
});
