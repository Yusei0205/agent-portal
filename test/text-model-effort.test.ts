import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { createTestServer, cleanup } from './fixtures.ts';
import { setBedrockClientFactory, callTextModel, claudeEffort, type BedrockConverseInput } from '../server/testing/model-provider.ts';
import { setSetting } from '../server/settings.ts';
import { getDb } from '../server/db.ts';
import { config } from '../server/config.ts';
import { encrypt } from '../server/secrets.ts';
import { setAssistantClaudeInvokeForTest } from '../server/assistant/provider.ts';

describe('claudeEffort', () => {
  it('passes effort only to models that accept it, and caps xhigh on the older ones', () => {
    assert.equal(claudeEffort('claude-opus-5-5', 'xhigh'), 'xhigh');
    assert.equal(claudeEffort('claude-opus-5.5', 'max'), 'max', 'a dotted Kiro-style id is the same model');
    assert.equal(claudeEffort('us.anthropic.claude-sonnet-4-6-v1', 'low'), 'low');
    assert.equal(claudeEffort('claude-opus-4-6', 'xhigh'), 'high');
    assert.equal(claudeEffort('claude-sonnet-4-5', 'high'), null, 'the API refuses effort on this model');
    assert.equal(claudeEffort('claude-opus-5-5', null), null);
  });
});

describe('callTextModel effort on Bedrock', () => {
  before(async () => { await createTestServer(); });
  after(async () => { setBedrockClientFactory(null); await cleanup(); });

  async function call(model: string, effort?: 'low' | 'high' | 'xhigh' | null) {
    const db = getDb();
    setSetting(db, 'provider.mode', 'bedrock');
    setSetting(db, 'bedrock.region', 'us-east-1');
    setSetting(db, 'bedrock.auth', 'ambient');
    const seen: BedrockConverseInput[] = [];
    setBedrockClientFactory(() => ({ async converse(input) { seen.push(input); return { output: { message: { content: [{ text: 'ok' }] } } }; } }));
    await callTextModel('sys', 'msg', { model, effort });
    return seen[0];
  }

  it('sends output_config.effort for a model that takes it', async () => {
    const input = await call('anthropic.claude-opus-5-5-v1:0', 'high');
    assert.deepEqual(input.additionalModelRequestFields, { output_config: { effort: 'high' } });
  });

  it('sends nothing when no effort is chosen or the model has none', async () => {
    assert.equal((await call('anthropic.claude-opus-5-5-v1:0')).additionalModelRequestFields, undefined);
    assert.equal((await call('anthropic.claude-3-5-sonnet-20241022-v2:0', 'high')).additionalModelRequestFields, undefined);
  });
});

describe('callTextModel with a personal Claude credential (no portal provider)', () => {
  const user = 'user-plan';
  before(async () => {
    await createTestServer();
    const ts = new Date().toISOString();
    getDb().prepare('INSERT INTO users (id, email, name, password_hash, is_admin, disabled, created_at) VALUES (?, ?, ?, ?, 0, 0, ?)')
      .run(user, 'plan@test.local', 'Plan', 'x', ts);
    setSetting(getDb(), 'provider.mode', 'demo');
  });
  after(async () => { setAssistantClaudeInvokeForTest(null); await cleanup(); });

  function useCredential(mode: 'subscription_token' | 'api_key', secret: string) {
    const ts = new Date().toISOString();
    getDb().prepare('DELETE FROM engine_credentials WHERE user_id = ?').run(user);
    getDb().prepare(`INSERT INTO engine_credentials (id, user_id, engine, name, mode, secret_enc, extra_config, is_default, last4, created_at, updated_at, updated_by)
      VALUES (?, ?, 'claude-code', 'Mine', ?, ?, '{}', 1, 'fake', ?, ?, ?)`).run('cred-' + mode, user, mode, encrypt(secret, config.secretKey), ts, ts, user);
    return 'cred-' + mode;
  }

  it('runs a Claude plan through Claude Code with the chosen model and effort, without tools', async () => {
    const credentialId = useCredential('subscription_token', 'oauth-fake');
    const previous = process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/fixture';
    const sent: any[] = [], sessions: string[] = [];
    setAssistantClaudeInvokeForTest((async function* (_arn: any, session: any, payload: any) {
      sent.push(payload); sessions.push(session);
      yield { type: 'assistant-text', text: '{"ok":true}' };
      yield { type: 'result', subtype: 'success', metrics: {} };
    }) as any);
    try {
      assert.equal(await callTextModel('sys', 'msg', { createdBy: user, credentialId, model: 'claude-opus-5-5', effort: 'high' }), '{"ok":true}');
      assert.equal(sent.length, 1);
      assert.deepEqual(sent[0].auth, { kind: 'oauth_token', secret: 'oauth-fake' });
      assert.equal(sent[0].model, 'claude-opus-5-5');
      assert.equal(sent[0].effort, 'high');
      assert.match(sessions[0], /^text-/, 'the AgentCore session is named for a text call, not Kyu');
      assert.equal(sent[0].trustTools, false);
      assert.equal(sent[0].maxTurns, 1);
      assert.match(sent[0].prompt, /^sys\n\nmsg/);
      await assert.rejects(callTextModel('sys', 'msg', { createdBy: user, credentialId, images: [{ data: Buffer.from('x'), mimeType: 'image/png', filename: 'a.png' }] }), /text only/);
      await callTextModel('sys', 'msg', { createdBy: user, credentialId, model: 'claude-sonnet-4-5', effort: 'high' });
      assert.equal(sent[1].effort, undefined, 'effort is dropped for a model that has none');
    } finally {
      if (previous === undefined) delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN; else process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = previous;
    }
  });

  it('stops a Claude plan call when its signal is aborted', async () => {
    const credentialId = useCredential('subscription_token', 'oauth-fake');
    const previous = process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    try {
      // Aborted before the local Agent SDK starts, so nothing is spawned.
      await assert.rejects(callTextModel('sys', 'msg', { createdBy: user, credentialId, signal: AbortSignal.abort() }), { name: 'AbortError' });
    } finally {
      if (previous !== undefined) process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = previous;
    }
  });

  it('keeps the portal provider for an image request when the plan is only the default sign-in', async () => {
    useCredential('subscription_token', 'oauth-fake');
    setSetting(getDb(), 'provider.mode', 'kiro');
    setSetting(getDb(), 'default.model', 'claude-haiku-4.5');
    process.env.PORTAL_KIRO_FAKE = fileURLToPath(new URL('./fake-kiro.mjs', import.meta.url));
    process.env.PORTAL_FAKE_KIRO_SCENARIO = 'kiro-model-ok';
    try {
      const out = await callTextModel('sys', 'msg', { createdBy: user, images: [{ data: Buffer.from('x'), mimeType: 'image/png', filename: 'a.png' }] });
      assert.match(out, /model=claude-haiku-4\.5/);
    } finally {
      delete process.env.PORTAL_KIRO_FAKE; delete process.env.PORTAL_FAKE_KIRO_SCENARIO;
      setSetting(getDb(), 'provider.mode', 'demo');
    }
  });

  it('still sends an API key credential to the Messages API', async () => {
    const credentialId = useCredential('api_key', 'sk-ant-key');
    const realFetch = globalThis.fetch;
    const seen: Array<{ url: string; init: any }> = [];
    globalThis.fetch = (async (url: any, init: any) => {
      seen.push({ url: String(url), init });
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'api' }] }), { status: 200 });
    }) as typeof fetch;
    try {
      assert.equal(await callTextModel('sys', 'msg', { createdBy: user, credentialId, model: 'claude-opus-5-5' }), 'api');
      assert.equal(seen[0].url, 'https://api.anthropic.com/v1/messages');
      assert.equal(seen[0].init.headers['x-api-key'], 'sk-ant-key');
    } finally { globalThis.fetch = realFetch; }
  });
});
