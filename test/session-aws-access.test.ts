/**
 * Per-session AWS access: a session may be started without the project's AWS keys (aws_access 'none').
 *
 *   - runsOnAgentCore: true only for an engine whose AgentCore runtime ARN is set
 *   - forwardsProjectAwsKeys: true only for Claude and Kiro on AgentCore (the runners that pass AWS keys to the agent)
 *   - awsEnvForWorkflow: null for 'none', the project's env for 'project'
 *   - dropsRunnerRole: true only for 'none' on Claude and Kiro on AgentCore (the runner then removes its own AWS role)
 *   - the column is stored and read back by both repositories (SQLite and DynamoDB against an in-memory table)
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup, fetchJson } from './fixtures.ts';
import { runsOnAgentCore, awsEnvForWorkflow, forwardsProjectAwsKeys, dropsRunnerRole } from '../server/agent/cloud-engine.ts';
import { projectAwsEnv } from '../server/project-aws.ts';
import { getAwsAccountsRepository } from '../server/repositories/aws-accounts.ts';
import { getSessionsRepository, clearSessionsRepository } from '../server/repositories/sessions.ts';
import type { CreateWorkflowInput } from '../server/repositories/sessions.ts';
import { DynamoDbSessionsRepository } from '../server/repositories/sessions-dynamodb.ts';
import { getDb, insert } from '../server/db.ts';
import { setSetting } from '../server/settings.ts';
import { encrypt } from '../server/secrets.ts';
import { config } from '../server/config.ts';
import { generateId, now } from '../server/util.ts';

const ARN_VARS = ['PORTAL_KIRO_AGENTCORE_RUNTIME_ARN', 'PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN', 'PORTAL_CODEX_AGENTCORE_RUNTIME_ARN', 'PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN'];
const KEYS = { accessKeyId: 'AKIAEXAMPLE12345678', secretAccessKey: 'wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY' };

function baseInput(id: string, extra: Partial<CreateWorkflowInput> = {}): CreateWorkflowInput {
  const ts = now();
  return {
    id, project_id: null, goal: 'g', status: 'pending', engine: 'demo', trust_tools: 0, lead_agent: null,
    workspace_id: null, output_files_enabled: 0, repo_ids: '[]', iteration_count: 0, max_iterations: 10,
    credential_id: null, model: '', created_by: null, created_at: ts, updated_at: ts, ...extra,
  };
}

describe('runsOnAgentCore', () => {
  const saved: Record<string, string | undefined> = {};
  before(() => { for (const k of ARN_VARS) { saved[k] = process.env[k]; delete process.env[k]; } });
  after(() => { for (const k of ARN_VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it('is true only for an engine whose runtime ARN is set', () => {
    assert.equal(runsOnAgentCore('claude-code'), false);
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
    assert.equal(runsOnAgentCore('claude-code'), true);
    assert.equal(runsOnAgentCore('kiro'), false, 'another engine stays local');
    assert.equal(runsOnAgentCore('demo'), false, 'demo is never a cloud engine');
    delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    assert.equal(runsOnAgentCore('claude-code'), false);
  });
});

describe('forwardsProjectAwsKeys', () => {
  const saved: Record<string, string | undefined> = {};
  before(() => { for (const k of ARN_VARS) { saved[k] = process.env[k]; delete process.env[k]; } });
  after(() => { for (const k of ARN_VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it('is true only for Claude and Kiro on AgentCore: the Codex and Cursor runners do not pass the keys to the agent', () => {
    for (const engine of ['claude-code', 'kiro', 'codex', 'cursor', 'demo']) assert.equal(forwardsProjectAwsKeys(engine), false, `${engine} with no runtime ARN`);
    for (const k of ARN_VARS) process.env[k] = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
    assert.equal(forwardsProjectAwsKeys('claude-code'), true);
    assert.equal(forwardsProjectAwsKeys('kiro'), true);
    assert.equal(runsOnAgentCore('codex'), true, 'Codex runs in the cloud');
    assert.equal(forwardsProjectAwsKeys('codex'), false, 'but gets no project keys');
    assert.equal(runsOnAgentCore('cursor'), true, 'Cursor runs in the cloud');
    assert.equal(forwardsProjectAwsKeys('cursor'), false, 'but gets no project keys');
    assert.equal(forwardsProjectAwsKeys('demo'), false);
    for (const k of ARN_VARS) delete process.env[k];
  });
});

describe('dropsRunnerRole', () => {
  const saved: Record<string, string | undefined> = {};
  before(() => { for (const k of ARN_VARS) { saved[k] = process.env[k]; delete process.env[k]; } });
  after(() => { for (const k of ARN_VARS) { if (saved[k] === undefined) delete process.env[k]; else process.env[k] = saved[k]; } });

  it('is true only for a session without AWS access on the Claude or Kiro runner', () => {
    assert.equal(dropsRunnerRole('claude-code', { aws_access: 'none' }), false, 'a local run has no runner role');
    for (const k of ARN_VARS) process.env[k] = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
    assert.equal(dropsRunnerRole('claude-code', { aws_access: 'none' }), true);
    assert.equal(dropsRunnerRole('kiro', { aws_access: 'none' }), true);
    assert.equal(dropsRunnerRole('claude-code', { aws_access: 'project' }), false, "'project' is unchanged");
    assert.equal(dropsRunnerRole('kiro', {}), false, 'not set means project');
    assert.equal(dropsRunnerRole('codex', { aws_access: 'none' }), false, 'the Codex runner takes no such field');
    assert.equal(dropsRunnerRole('cursor', { aws_access: 'none' }), false, 'the Cursor runner takes no such field');
    for (const k of ARN_VARS) delete process.env[k];
  });
});

describe('awsEnvForWorkflow', () => {
  const projectId = 'proj-aws-access';
  before(async () => {
    await createTestServer();
    insert('projects', { id: projectId, slug: 'aws-access', name: 'AWS access', description: '', notes: '', created_by: null, created_at: now(), archived: 0, default_lead_agent: '', default_model: '', monthly_budget_usd: null, team_id: null, vault_generated: 0 });
    const acc = await getAwsAccountsRepository().create({
      id: generateId(), project_id: projectId, name: 'Main', auth_method: 'keys', region: 'ap-southeast-1',
      credentials_enc: encrypt(JSON.stringify(KEYS), config.secretKey), profile_name: null, created_by: null, created_at: now(),
    });
    await setSetting(getDb(), `aws.default.${projectId}`, JSON.stringify(acc.id));
  });
  after(async () => { await cleanup(); });

  it('returns null for aws_access none', async () => {
    assert.equal(await awsEnvForWorkflow({ project_id: projectId, aws_access: 'none' }), null);
  });

  it('returns the project env for aws_access project, and when it is not set', async () => {
    const expected = await projectAwsEnv(projectId);
    assert.equal(expected?.AWS_ACCESS_KEY_ID, KEYS.accessKeyId);
    assert.deepEqual(await awsEnvForWorkflow({ project_id: projectId, aws_access: 'project' }), expected);
    assert.deepEqual(await awsEnvForWorkflow({ project_id: projectId }), expected);
  });
});

describe('aws_access in the SQLite repository', () => {
  before(async () => { await createTestServer(); clearSessionsRepository(); });
  after(async () => { clearSessionsRepository(); await cleanup(); });

  it('a workflow created without aws_access reads back as project', async () => {
    const repo = getSessionsRepository();
    const id = generateId();
    await repo.createWorkflow(baseInput(id));
    assert.equal((await repo.getWorkflowById(id))?.aws_access, 'project');
  });

  it('aws_access none round-trips', async () => {
    const repo = getSessionsRepository();
    const id = generateId();
    await repo.createWorkflow(baseInput(id, { aws_access: 'none' }));
    assert.equal((await repo.getWorkflowById(id))?.aws_access, 'none');
  });

  it('a child takes its parent aws_access', async () => {
    const repo = getSessionsRepository();
    const opts = { userId: 'u1', maxRunningPerParent: 0, maxRunningPerUser: 0 };
    for (const access of ['none', 'project'] as const) {
      const parent = generateId();
      await repo.createWorkflow(baseInput(parent, { aws_access: access }));
      const child = generateId();
      await repo.createChildWorkflowChecked(baseInput(child), { parentId: parent, ...opts });
      assert.equal((await repo.getWorkflowById(child))?.aws_access, access);
    }
  });
});

describe('aws_access in the DynamoDB repository', () => {
  const items = new Map<string, Record<string, unknown>>();
  const memory = {
    async send(cmd: { constructor: { name: string }; input: any }) {
      const k = (key: any) => `${key.PK.S}|${key.SK.S}`;
      if (cmd.constructor.name === 'PutItemCommand') { items.set(k(cmd.input.Item), structuredClone(cmd.input.Item)); return {}; }
      if (cmd.constructor.name === 'GetItemCommand') return { Item: items.get(k(cmd.input.Key)) };
      if (cmd.constructor.name === 'TransactWriteItemsCommand') {
        for (const t of cmd.input.TransactItems) if (t.Put) items.set(k(t.Put.Item), structuredClone(t.Put.Item));
        return {};
      }
      if (cmd.constructor.name === 'UpdateItemCommand') return {};
      throw new Error(`unexpected ${cmd.constructor.name}`);
    },
  };
  const repo = new DynamoDbSessionsRepository();
  (repo as unknown as { client: unknown }).client = memory;

  it('a workflow created without aws_access reads back as project', async () => {
    const id = generateId();
    await repo.createWorkflow(baseInput(id));
    assert.equal((await repo.getWorkflowById(id))?.aws_access, 'project');
  });

  it('aws_access none round-trips', async () => {
    const id = generateId();
    await repo.createWorkflow(baseInput(id, { aws_access: 'none' }));
    assert.equal((await repo.getWorkflowById(id))?.aws_access, 'none');
  });

  it('a child takes its parent aws_access', async () => {
    for (const access of ['none', 'project'] as const) {
      const parent = generateId();
      await repo.createWorkflow(baseInput(parent, { aws_access: access }));
      const child = generateId();
      await repo.createChildWorkflowChecked(baseInput(child), { parentId: parent, userId: 'u1', maxRunningPerParent: 0, maxRunningPerUser: 0 });
      assert.equal((await repo.getWorkflowById(child))?.aws_access, access);
    }
  });
});

describe('a copied session keeps its aws_access', () => {
  let baseUrl: string;
  let cookie = '';
  let projectId: string;
  before(async () => {
    clearSessionsRepository();
    ({ baseUrl } = await createTestServer());
    const r = await fetchJson(baseUrl, '/api/auth/setup', {
      method: 'POST',
      body: { email: `admin-${Date.now()}@test.com`, name: 'Admin', password: 'password1234', provider: 'demo' },
    });
    cookie = r.cookie ?? '';
    const p = await fetchJson(baseUrl, '/api/projects', { method: 'POST', body: { name: `Copy AWS ${Date.now()}` }, cookie });
    projectId = (p.body as { project: { id: string } }).project.id;
  });
  after(async () => { clearSessionsRepository(); await cleanup(); });

  it('a copy of a none session stays none, a copy of a project session stays project', async () => {
    for (const access of ['none', 'project'] as const) {
      const id = generateId();
      await getSessionsRepository().createWorkflow(baseInput(id, { project_id: projectId, title: `S ${access}`, aws_access: access }));
      const r = await fetchJson(baseUrl, `/api/projects/${projectId}/workflows/${id}/duplicate`, { method: 'POST', body: {}, cookie });
      assert.equal(r.status, 201, JSON.stringify(r.body));
      const copyId = (r.body as { workflow: { id: string } }).workflow.id;
      assert.notEqual(copyId, id);
      assert.equal((await getSessionsRepository().getWorkflowById(copyId))?.aws_access, access);
    }
  });
});
