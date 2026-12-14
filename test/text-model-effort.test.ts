import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { createTestServer, cleanup } from './fixtures.ts';
import { setBedrockClientFactory, callTextModel, claudeEffort, type BedrockConverseInput } from '../server/testing/model-provider.ts';
import { setSetting } from '../server/settings.ts';
import { getDb } from '../server/db.ts';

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
