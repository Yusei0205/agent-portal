import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { codexUsesCloud, openUserCodex, hasCodexLogin } from '../codex-auth.ts';
import { cloudCodexAuth } from '../codex-device.ts';
import { invokeAgentCoreOneShot, agentCoreControlSender } from './kiro-agentcore.ts';
import { driveCodexTurn } from './codex-session.ts';

/** Short, isolated generation request using only the requesting person's Codex connection. */
export async function callCodexText(prompt: string, userId: string, model?: string | null, parentSignal?: AbortSignal, effort?: string | null, imageUrls?: string[], timeoutMs=120_000): Promise<string> {
  if (!await hasCodexLogin(userId)) throw new Error('Connect your ChatGPT account in Connect > Agent sign-ins to use the Codex provider.');
  const signal = parentSignal ? AbortSignal.any([parentSignal, AbortSignal.timeout(timeoutMs)]) : AbortSignal.timeout(timeoutMs);
  if (codexUsesCloud()) {
    if (imageUrls?.length) throw new Error('The cloud Codex runner does not support images.');
    const arn = process.env.PORTAL_CODEX_AGENTCORE_RUNTIME_ARN;
    if (!arn) throw new Error('The Codex AgentCore runner is not configured.');
    const auth = await cloudCodexAuth(userId), runId = randomUUID(), session = 'codex-text-' + runId;
    const control = agentCoreControlSender(arn, session);
    for await (const raw of invokeAgentCoreOneShot(arn, session, { mode: 'codex-text', runId, prompt, ...auth, model }, signal)) {
      const event = raw as unknown as Record<string, any>;
      if (event.type === 'auth-refresh-request' && 'chatgptAuthTokens' in auth) {
        const renewed = await cloudCodexAuth(userId, true);
        if (!('chatgptAuthTokens' in renewed)) throw new Error('Codex account changed. Reconnect your account.');
        await control({ mode: 'auth-refresh-result', runId, requestId: event.requestId, ...renewed }); continue;
      }
      if (event.type === 'error') throw new Error('Codex could not complete this AI request. Check your connection and account limits.');
      if (event.type === 'result' && event.exitCode === 0 && typeof event.text === 'string') return event.text;
    }
    throw new Error('Codex returned no completed AI response.');
  }
  const workDir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-codex-text-'));
  try {
    const result = await driveCodexTurn({ run: { workDir, goal: prompt, trusted: false, model: model || null, engineSessionId: null, permissions: { rules: [] } },
      signal, allowed: new Set(), emit: () => {}, awaitInput: async () => ({ decision: 'deny', remember: false, message: 'Tools requiring approval are unavailable for portal AI generation.' }) },
    { imageUrls, managedAuth: true, openClient: () => openUserCodex(userId, workDir), config: { ...(effort ? { model_reasoning_effort: effort === 'max' ? 'xhigh' : effort } : {}), 'features.shell_tool': false, 'features.multi_agent': false, 'features.apps': false, web_search: 'disabled', mcp_servers: {} } });
    return result.text;
  } finally { await fs.rm(workDir, { recursive: true, force: true }); }
}
