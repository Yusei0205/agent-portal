import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup } from './fixtures.ts';
import { getDb } from '../server/db.ts';
import { setSetting } from '../server/settings.ts';
import { setSecret } from '../server/secrets.ts';
import { alertFinding } from '../server/readiness-live.ts';

const SLACK = 'https://hooks.slack.com/services/T000/B000/abcdWXYZ';
const put = (p: string, key: string, value: unknown) => setSetting(getDb(), key, typeof value === 'string' ? value : JSON.stringify(value));

describe('alertFinding', () => {
  before(async () => { await createTestServer(); });
  after(cleanup);

  it('missing, naming the first gap', async () => {
    assert.equal((await alertFinding('p0')).detail, 'No deploy workflows selected');
    await put('p0', 'pipelines.settings.p0', { deploy_workflows: ['Deploy'] });
    assert.equal((await alertFinding('p0')).detail, 'No chat webhook set');
  });

  it('found with workflows, a chat target and no error', async () => {
    await put('p1', 'pipelines.settings.p1', { deploy_workflows: ['Deploy'] });
    await setSecret('pipelines.chat.p1', SLACK);
    const f = await alertFinding('p1');
    assert.equal(f.state, 'found');
  });

  it('missing when the last alert failed', async () => {
    await put('p2', 'pipelines.settings.p2', { deploy_workflows: ['Deploy'] });
    await setSecret('pipelines.chat.p2', SLACK);
    await put('p2', 'pipelines.chat_status.p2', { lastFailureAt: '2026-01-01T00:00:00Z', lastError: 'HTTP 500' });
    const f = await alertFinding('p2');
    assert.equal(f.state, 'missing');
    assert.equal(f.detail, 'Last alert failed: HTTP 500');
    assert.equal(f.fixGoal, 'Set up pipeline alerts for this project: Last alert failed: HTTP 500');
  });
});
