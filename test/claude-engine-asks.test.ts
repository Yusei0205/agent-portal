/**
 * The installed Claude Code engine approves some commands by itself (ones it holds to be read-only). The portal's
 * PreToolUse hook must still send every call to the portal's decision. This drives the real engine against a local
 * stand-in API (no network), so an engine update that breaks it fails here.
 */
import { it } from 'node:test';
import assert from 'node:assert/strict';
import { createTestDb, cleanup, createTestServer, fetchJson } from './fixtures.ts';
import { startMockAnthropic } from './mock-anthropic-api.ts';
import { all, one } from '../server/db.ts';
import { setPlanMode } from '../server/agent/plan-guidance.ts';

it('a command Claude Code holds to be read-only reaches the portal, in ask mode and in plan mode', async () => {
  // `cat a*`: the engine runs it on its own; the portal asks about a wildcard. `ls`: both let it pass.
  // A sub-agent in a worktree of its own would work outside the session folder: refused in both modes.
  const calls = [
    ...['cat a*', 'ls'].map((command) => ({ tool: 'Bash', input: { command, description: 'x' } })),
    { tool: 'Agent', input: { description: 'x', prompt: 'look', subagent_type: 'general-purpose', isolation: 'worktree' } },
  ];
  const mock = await startMockAnthropic({ script: [...calls, { text: 'done' }, ...calls, { text: 'done' }] });
  const before = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY };
  process.env.ANTHROPIC_BASE_URL = mock.url;
  process.env.ANTHROPIC_API_KEY = 'fake';
  try {
    createTestDb();
    const { baseUrl } = await createTestServer();
    const { cookie } = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'asks@test.com', name: 'A', password: 'password1234', provider: 'anthropic', apiKey: 'fake' } });
    await fetchJson(baseUrl, '/api/settings', { method: 'PUT', body: { agents: { approvalExpiryMinutes: 0.02 } }, cookie });
    const project = ((await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: 'asks' }, cookie })).body as { project: { id: string } }).project.id;

    for (const plan of [false, true]) {
      const workflow = ((await fetchJson(baseUrl, `/api/projects/${project}/workflows`, { method: 'POST', body: { goal: 'go', engine: 'claude-code' }, cookie })).body as { workflow: { id: string } }).workflow.id;
      if (plan) await setPlanMode(workflow, true);
      await fetchJson(baseUrl, `/api/projects/${project}/workflows/${workflow}/start`, { method: 'POST', body: {}, cookie });
      const run = () => one<{ id: string; status: string }>('SELECT id, status FROM p6_runs WHERE workflow_id = ?', workflow);
      for (let i = 0; i < 300 && ['pending', 'queued', 'running', undefined].includes(run()?.status); i++) await new Promise((r) => setTimeout(r, 200));
      assert.equal(run()?.status, 'done');
      const events = all<{ type: string; payload: string }>('SELECT type, payload FROM p6_events WHERE run_id = ?', run()!.id);
      const commands = (type: string) => events.filter((e) => e.type === type).map((e) => e.payload).join('\n');
      assert.match(commands(plan ? 'tool-blocked' : 'approval-request'), /cat a\*/, `plan mode ${plan}: ${events.map((e) => e.type).join(' ')}`);
      assert.match(commands('tool-start'), /\bls\b/, 'a look-only command reaches the decision and passes');
      assert.doesNotMatch(commands('tool-start'), /cat a\*/);
      assert.match(commands('tool-blocked'), /worktree.*Start it without isolation/, `plan mode ${plan}: a sub-agent in a worktree is refused`);
      assert.doesNotMatch(commands('tool-start'), /worktree/);
    }
  } finally {
    for (const [name, value] of [['ANTHROPIC_BASE_URL', before.url], ['ANTHROPIC_API_KEY', before.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await mock.close();
    await cleanup();
  }
});

it('a loop whose approval nobody answered stops instead of starting another iteration', async () => {
  const mock = await startMockAnthropic({ script: [{ tool: 'Bash', input: { command: 'cat a*', description: 'x' } }, { text: 'could not look\nWORKFLOW_STATUS {"state":"continue","summary":"declined"}' }] });
  const before = { url: process.env.ANTHROPIC_BASE_URL, key: process.env.ANTHROPIC_API_KEY };
  process.env.ANTHROPIC_BASE_URL = mock.url;
  process.env.ANTHROPIC_API_KEY = 'fake';
  try {
    createTestDb();
    const { baseUrl } = await createTestServer();
    const { cookie } = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'loop-asks@test.com', name: 'A', password: 'password1234', provider: 'anthropic', apiKey: 'fake' } });
    await fetchJson(baseUrl, '/api/settings', { method: 'PUT', body: { agents: { approvalExpiryMinutes: 0.02 } }, cookie });
    const project = ((await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: 'loop-asks' }, cookie })).body as { project: { id: string } }).project.id;
    const workflow = ((await fetchJson(baseUrl, `/api/projects/${project}/workflows`, { method: 'POST', body: { goal: 'go', engine: 'claude-code', trustTools: false, maxIterations: 3, loop: { stopRules: {} } }, cookie })).body as { workflow: { id: string } }).workflow.id;
    await fetchJson(baseUrl, `/api/projects/${project}/workflows/${workflow}/start`, { method: 'POST', body: {}, cookie });
    const row = () => one<{ status: string; stop_reason: string }>('SELECT status, stop_reason FROM p6_workflows WHERE id = ?', workflow)!;
    for (let i = 0; i < 300 && !['paused', 'done', 'failed', 'blocked'].includes(row().status); i++) await new Promise((r) => setTimeout(r, 200));
    assert.equal(row().status, 'paused');
    assert.match(row().stop_reason, /approval for "Bash".*portal rule/);
    assert.equal(all('SELECT id FROM p6_runs WHERE workflow_id = ?', workflow).length, 1);
  } finally {
    for (const [name, value] of [['ANTHROPIC_BASE_URL', before.url], ['ANTHROPIC_API_KEY', before.key]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    await mock.close();
    await cleanup();
  }
});
