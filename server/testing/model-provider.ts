/**
 * Shared AI model provider for test generation and agent steps.
 *
 * Provider selection order (per call):
 *   1. LiteLLM gateway — if provider.mode === 'litellm' and baseUrl is set.
 *   2. Resolved credential env (user bedrock_role cred or portal Bedrock settings):
 *        CLAUDE_CODE_USE_BEDROCK=1  → Bedrock Converse API.
 *        ANTHROPIC_API_KEY          → Anthropic Messages API.
 *   2b. A personal Kiro credential — the prompt goes to the Kiro runner (AgentCore), so the cloud portal needs no
 *      kiro-cli of its own.
 *   3. Kiro CLI — if provider.mode === 'kiro' and no personal claude-code credential
 *      overrides it (runs kiro-cli chat --no-interactive --trust-tools=).
 *   4. Demo / nothing configured    → throws a clear error.
 *
 * The Bedrock client is injectable via setBedrockClientFactory for tests.
 */

import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { engineEnv } from '../agent/env-scrub.ts';
import { anthropicModelFor, DEFAULT_ANTHROPIC_RUN_MODEL } from '../agent/anthropic-models.ts';

// ── Bedrock client abstraction ────────────────────────────────────────────────

export interface BedrockConverseInput {
  modelId: string;
  system?: Array<{ text: string }>;
  messages: Array<{ role: string; content: Array<BedrockContentBlock> }>;
  inferenceConfig?: { maxTokens?: number };
  additionalModelRequestFields?: Record<string, unknown>;
}

/** A single content block in a Bedrock Converse message. */
export type BedrockContentBlock =
  | { text: string }
  | { image: { format: 'png' | 'jpeg' | 'webp' | 'gif'; source: { bytes: Uint8Array } } };

export interface BedrockConverseOutput {
  output?: {
    message?: {
      content?: Array<{ text?: string }>;
    };
  };
}

export interface BedrockClientLike {
  converse(input: BedrockConverseInput): Promise<BedrockConverseOutput>;
}

type BedrockClientFactory = (
  region: string,
  credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string },
) => BedrockClientLike;

let _bedrockClientFactory: BedrockClientFactory | null = null;

/**
 * Override the Bedrock client factory used by callTextModel.
 * Pass null to restore the real SDK client.
 */
export function setBedrockClientFactory(fn: BedrockClientFactory | null): void {
  _bedrockClientFactory = fn;
}

/** Override callTextModel entirely for tests. Pass null to restore. */
let _callTextModelOverride: ((sys: string, usr: string, opts: CallTextModelOptions) => Promise<string>) | null = null;
export function setCallTextModelOverride(
  fn: ((sys: string, usr: string, opts: CallTextModelOptions) => Promise<string>) | null,
): void {
  _callTextModelOverride = fn;
}

async function makeBedrockClient(
  region: string,
  credentials?: { accessKeyId: string; secretAccessKey: string; sessionToken?: string },
): Promise<BedrockClientLike> {
  if (_bedrockClientFactory) return _bedrockClientFactory(region, credentials);

  type BRModule = {
    BedrockRuntimeClient: new (opts: object) => { send(cmd: object): Promise<unknown> };
    ConverseCommand: new (input: object) => object;
  };
  const mod = await (Function('m', 'return import(m)')('@aws-sdk/client-bedrock-runtime') as Promise<BRModule>);
  const client = new mod.BedrockRuntimeClient({
    region,
    ...(credentials ? { credentials } : {}),
  });
  return {
    converse: (input) => client.send(new mod.ConverseCommand(input)) as Promise<BedrockConverseOutput>,
  };
}

// ── Main provider call ────────────────────────────────────────────────────────

export interface CallTextModelOptions {
  maxTokens?: number;
  createdBy?: string | null;
  /** The person's own credential to use (must be theirs); their default one when absent. */
  credentialId?: string | null;
  /** The model to use instead of the portal's default (a Bedrock model id or an Anthropic model id, to match the credential). */
  model?: string | null;
  /** Reasoning effort for the call. Used by Codex and by Claude on the Anthropic API, Bedrock or a Claude plan; other providers ignore it. */
  effort?: Effort | null;
  /**
   * Optional image attachments for multi-modal generation.
   * Each entry is a raw image buffer, its MIME type, and a filename (for diagnostics).
   */
  images?: Array<{ data: Buffer; mimeType: string; filename: string }>;
  /** Only the director opts into sending reference images and rendered frames to local Codex. */
  directorVision?: boolean;
  /** Cancels the call. Used by the Claude plan path, which also stops after PORTAL_RUN_TIMEOUT_MS (default: the AgentCore turn limit). */
  signal?: AbortSignal;
  /** Plain-language progress lines for the person (Kiro CLI: start, output received, a heartbeat while it works, its own messages). */
  onProgress?: (text: string) => void;
  /** How long a Kiro CLI call may run, in milliseconds. Default 15 minutes (or PORTAL_KIRO_TEXT_TIMEOUT_MS). */
  timeoutMs?: number | null;
  /**
   * Kiro CLI: stop when the model has written this many characters of working notes and not one of its answer. A healthy
   * director run plans in about 1,000; runaways (the whole program written in the reasoning, then an empty reply) went past 50,000.
   */
  runawayNotes?: number;
  /**
   * Kiro CLI: have the model write its answer to this file name instead of its reply, and return the file. Long code is what
   * Kiro's agents put in files; told to reply with it instead, they wrote it in their reasoning and replied with nothing. The
   * call runs in a fresh temp folder with an agent whose only tool is file writing, fenced to that folder; the folder is deleted.
   */
  kiroOutputFile?: string;
}

/** Thrown when a Kiro call is stopped by `runawayNotes`. */
export class KiroRunawayError extends Error {
  constructor(notes: number, secs: number) {
    super(`Kiro CLI stopped after ${secs} s with no answer: ${notes} characters of working notes and none of the reply (the model was writing the answer in its reasoning).`);
    this.name = 'KiroRunawayError';
  }
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** The effort to send for a Claude model, or null when the model does not take one (the API refuses the field then). */
export function claudeEffort(model: string, effort: Effort | null | undefined): Effort | null {
  const id = model.replace(/\./g, '-');
  if (!effort || !/claude-(opus-(4-[5-9]|[5-9])|sonnet-(4-6|[5-9])|haiku-[5-9]|fable|mythos)/.test(id)) return null;
  // xhigh exists only on the newer models; the older ones that take effort stop at high.
  return effort === 'xhigh' && /opus-4-[5-6]|sonnet-4-6/.test(id) ? 'high' : effort;
}

// ── Which engine's credential a call uses ────────────────────────────────────

export type TextEngine = 'claude-code' | 'kiro' | 'codex' | 'cursor';

/**
 * The engine a text call should use for this person: the engine of the credential they chose, otherwise their default
 * Claude Code credential, otherwise any Kiro credential of theirs. null when they have neither (the portal's own
 * provider settings then apply).
 */
export async function pickTextEngine(userId: string | null, credentialId: string | null): Promise<TextEngine | null> {
  if (!userId) return null;
  if (credentialId === 'codex-account') {
    const { hasCodexLogin } = await import('../codex-auth.ts');
    if (!await hasCodexLogin(userId)) throw new Error('Connect your ChatGPT account in My sign-ins › AI engines.');
    return 'codex';
  }
  const { getCredentialsRepository } = await import('../repositories/credentials.ts');
  const repo = getCredentialsRepository();
  if (credentialId) {
    const row = await repo.getByIdAndUser(credentialId, userId);
    if (row && (row.engine === 'claude-code' || row.engine === 'kiro' || row.engine === 'cursor')) return row.engine;
    return null;
  }
  if (await repo.getDefaultByUserAndEngine(userId, 'claude-code')) return 'claude-code';
  const mine = await repo.listByUser(userId);
  if (mine.some((c) => c.engine === 'claude-code')) return 'claude-code';
  if (mine.some((c) => c.engine === 'kiro')) return 'kiro';
  if (mine.some((c) => c.engine === 'cursor')) return 'cursor';
  return null;
}

/**
 * The most the Kiro runner accepts as one prompt (MAX_PROMPT in kiro-runner/src/validate.ts). A longer prompt is refused with
 * a bare 400, which comes back as "AgentCore returned HTTP 424" and says nothing about why.
 */
export const KIRO_RUNNER_MAX_PROMPT = 100_000;
/** What callTextModel adds around the system and user text for Kiro (the reply instructions), with room to spare. */
const KIRO_WRAPPER_CHARS = 600;

/**
 * The most system and user text together that callTextModel can send for this person and sign-in, or null when the model has
 * no limit that matters. Callers that build a long prompt from a document use it to cut the document to fit.
 */
export async function textPromptLimit(userId: string | null, credentialId: string | null = null): Promise<number | null> {
  if (!userId || !(process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN || _kiroRunnerOverride)) return null;
  return (await pickTextEngine(userId, credentialId)) === 'kiro' ? KIRO_RUNNER_MAX_PROMPT - KIRO_WRAPPER_CHARS : null;
}

let _kiroRunnerOverride: ((prompt: string, userId: string, credentialId: string | null, model?: string | null) => Promise<string>) | null = null;
/** Replace the Kiro runner call in tests. Pass null to restore. */
export function setKiroRunnerOverride(fn: typeof _kiroRunnerOverride): void {
  _kiroRunnerOverride = fn;
}

/**
 * Send a prompt to the Kiro runner (AgentCore) with the person's Kiro credential and return the reply text. Each call is
 * its own short session. Kiro picks its model itself.
 */
async function callKiroViaRunner(
  prompt: string,
  userId: string,
  credentialId: string | null,
  model: string | null = null,
): Promise<string> {
  if (prompt.length > KIRO_RUNNER_MAX_PROMPT) {
    throw new Error(`The text to send is ${prompt.length.toLocaleString('en-US')} characters, and Kiro accepts at most ${KIRO_RUNNER_MAX_PROMPT.toLocaleString('en-US')}. Use a shorter document, or choose a Claude sign-in, which takes longer text.`);
  }
  if (_kiroRunnerOverride) return _kiroRunnerOverride(prompt, userId, credentialId, model);
  const runtimeArn = process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN;
  if (!runtimeArn) throw new Error('The Kiro runner is not set up for this portal, so a Kiro credential cannot be used here.');
  const { resolveCredentialEnv } = await import('../credentials.ts');
  const { getCredentialsRepository } = await import('../repositories/credentials.ts');
  const { kiroTokenFromEnv } = await import('../agent/kiro.ts');
  const { runKiroViaAgentCore } = await import('../agent/kiro-agentcore.ts');
  const { randomUUID } = await import('node:crypto');

  const repo = getCredentialsRepository();
  const row = credentialId
    ? await repo.getByIdAndUser(credentialId, userId)
    : (await repo.listByUser(userId)).find((c) => c.engine === 'kiro') ?? null;
  if (!row || row.engine !== 'kiro') throw new Error('That Kiro credential was not found. Choose one of your own credentials.');

  const env = await resolveCredentialEnv('kiro', userId, row.id);
  const token = kiroTokenFromEnv(env);
  if (!token.accessToken) throw new Error('The Kiro credential has no valid token. Sign in again under My sign-ins › AI engines.');

  // A minimal run context: nothing to approve, nothing shown live. The reply comes back as text parts.
  const ctx = {
    run: { runId: randomUUID(), workflowId: '' },
    emit: () => {},
    awaitInput: async () => ({ decision: 'deny' as const, remember: false, message: '' }),
    allowed: new Set<string>(),
    signal: undefined,
  } as unknown as Parameters<typeof runKiroViaAgentCore>[0];

  const { textParts } = await runKiroViaAgentCore(ctx, {
    runtimeArn,
    runId: randomUUID(),
    prompt,
    token,
    credentialId: row.id,
    expectedCiphertext: row.secret_enc ?? null,
    model,
  });
  return textParts.join('');
}

/**
 * Call the portal's configured AI provider and return the response text.
 *
 * @param systemPrompt  System instruction sent to the model.
 * @param userMessage   The user-turn text.
 * @param opts          Optional: maxTokens (default 4096), createdBy (user id), images (multi-modal).
 */
export async function callTextModel(
  systemPrompt: string,
  userMessage: string,
  opts: CallTextModelOptions = {},
): Promise<string> {
  if (_callTextModelOverride) return _callTextModelOverride(systemPrompt, userMessage, opts);
  const { maxTokens = 4096, createdBy = null, images = [], credentialId = null, model: modelOverride = null, effort = null, signal, onProgress } = opts;

  const { getSettings } = await import('../settings.ts');
  const { resolveCredentialEnv } = await import('../credentials.ts');
  const { getDb: _getDb } = await import('../db.ts');
  const { decrypt: _decrypt } = await import('../secrets.ts');
  const { config: _config } = await import('../config.ts');

  const settings = getSettings();
  const personalEngine = await pickTextEngine(createdBy, credentialId);
  if (personalEngine === 'cursor' || (!personalEngine && settings.provider.mode === 'cursor')) {
    if (images.length) throw new Error('Cursor portal AI generation accepts text only. Remove image attachments or select an image-capable provider.');
    const { callCursorText } = await import('../agent/cursor-text.ts');
    return callCursorText(systemPrompt + '\n\n' + userMessage, createdBy ?? null, modelOverride || settings.defaultModel || null);
  }
  if (personalEngine === 'codex' || (!personalEngine && settings.provider.mode === 'codex')) {
    if (!createdBy) throw new Error('Codex AI generation requires a signed-in portal user with a ChatGPT connection.');
    if (images.length && !opts.directorVision) {
      throw new Error('Codex portal AI generation accepts text only outside AI Director.');
    }
    const imageUrls = images.map(img=>'data:'+img.mimeType+';base64,'+img.data.toString('base64'));
    const { callCodexText } = await import('../agent/codex-text.ts');
    return callCodexText(systemPrompt + '\n\n' + userMessage + '\n\nReturn only the requested output. Do not use tools or ask questions.', createdBy, modelOverride || (settings.provider.mode === 'codex' ? settings.defaultModel : null), signal, effort, imageUrls, opts.directorVision ? 300_000 : undefined);
  }

  // A person who works with Kiro has a Kiro credential and no Claude one: the prompt goes to the Kiro runner.
  if (process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN || _kiroRunnerOverride) {
    if ((await pickTextEngine(createdBy, credentialId)) === 'kiro' && createdBy) {
      const imageNote = images.length > 0 ? `

[Note: ${images.length} image attachment(s) were provided but cannot be forwarded to Kiro. Base your answer on the text only.]` : '';
      return callKiroViaRunner(
        `${systemPrompt}

${userMessage}${imageNote}

Reply with the requested output only: no explanation, no markdown fences, no questions and no tools. If something is unclear, make a reasonable assumption and still produce the output.`,
        createdBy,
        credentialId,
        modelOverride,
      );
    }
  }

  // kiro-cli thinks hard by default and drafts long answers twice (in its notes, then as the reply): the video director
  // measured 13+ minutes at the default and about 3 minutes at low, so the director defaults to low.
  const kiroEffort = effort ?? (opts.directorVision ? 'low' : null);
  const kiroCall: KiroCall = { systemPrompt, userMessage, images, model: modelOverride || settings.defaultModel, onProgress, effort: kiroEffort, timeoutMs: opts.timeoutMs, signal, runawayNotes: opts.runawayNotes, outputFile: opts.kiroOutputFile };
  // A Kiro sign-in on a portal with no Kiro runner (a local install): run kiro-cli here with the person's own API key.
  if (personalEngine === 'kiro' && createdBy) {
    const kiroEnv = await resolveCredentialEnv('kiro', createdBy, credentialId);
    if (kiroEnv.KIRO_API_KEY) {
      return callKiroCli({ ...kiroCall, apiKey: kiroEnv.KIRO_API_KEY });
    }
    // Identity Center sign-in: give kiro-cli a private copy of the token (temp home + auth DB), then clean up.
    const idc = await materialiseKiroIdc(kiroEnv);
    try {
      return await callKiroCli({ ...kiroCall, baseEnv: idc.env });
    } finally {
      await idc.cleanup(credentialId);
    }
  }

  // The portal's own provider may be unset (demo) while the person has a credential of their own: that is enough.
  const personalEnv = settings.provider.mode === 'demo' ? await resolveCredentialEnv('claude-code', createdBy, credentialId) : null;
  if (settings.provider.mode === 'demo' && !personalEnv?.CLAUDE_CODE_USE_BEDROCK && !personalEnv?.ANTHROPIC_API_KEY && !personalEnv?.CLAUDE_CODE_OAUTH_TOKEN) {
    throw new Error(
      'No AI provider configured. Add your own sign-in in My sign-ins › AI engines, or ask an admin to set up ' +
      'an Anthropic API key, Bedrock, LiteLLM, or Kiro CLI in Settings.',
    );
  }

  // ── 1. LiteLLM gateway ────────────────────────────────────────────────────
  if (settings.provider.mode === 'litellm' && settings.litellm.baseUrl) {
    const llModel = settings.litellm.model || 'gpt-4o';
    const keyEncRaw = _getDb().prepare('SELECT value FROM settings WHERE key = ?').get('litellm.key.enc') as
      | { value: string }
      | undefined;
    let apiKey = '';
    if (keyEncRaw?.value) {
      try { apiKey = _decrypt(keyEncRaw.value, _config.secretKey); } catch { /* ignore */ }
    }

    // Build the user content: text + optional images (OpenAI image_url style)
    type LiteLLMContentPart =
      | { type: 'text'; text: string }
      | { type: 'image_url'; image_url: { url: string } };

    const LITELLM_IMAGE_LIMIT = 20 * 1024 * 1024; // 20 MB
    for (const img of images) {
      if (img.data.length > LITELLM_IMAGE_LIMIT) {
        throw new Error(
          `Image "${img.filename}" (${(img.data.length / 1024 / 1024).toFixed(1)} MB) exceeds the LiteLLM image limit of 20 MB. ` +
          'Please reduce the image size before attaching it.',
        );
      }
    }

    const userContent: LiteLLMContentPart[] = [{ type: 'text', text: userMessage }];
    for (const img of images) {
      const b64 = img.data.toString('base64');
      userContent.push({
        type: 'image_url',
        image_url: { url: `data:${img.mimeType};base64,${b64}` },
      });
    }

    const resp = await fetch(`${settings.litellm.baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
      },
      body: JSON.stringify({
        model: llModel,
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'user', content: images.length > 0 ? userContent : userMessage },
        ],
        max_tokens: maxTokens,
      }),
      signal: AbortSignal.timeout(120_000),
    });
    if (!resp.ok) {
      const err = await resp.json().catch(() => ({})) as { error?: { message?: string } | string };
      const msg = typeof err.error === 'object' && err.error !== null
        ? ((err.error as { message?: string }).message ?? resp.statusText)
        : String(err.error ?? resp.statusText);
      throw new Error(`LiteLLM API error: ${msg}`);
    }
    const data = await resp.json() as { choices?: Array<{ message?: { content?: string } }> };
    return data.choices?.[0]?.message?.content ?? '';
  }

  // ── 2. Resolve credential env (user cred first, then portal fallback) ─────
  // A Kiro portal keeps doing text work itself unless the person chose, or marked as default, their own Claude sign-in.
  const own = settings.provider.mode !== 'kiro' || credentialId
    || (createdBy && await (await import('../repositories/credentials.ts')).getCredentialsRepository().getDefaultByUserAndEngine(createdBy, 'claude-code'));
  const env = personalEnv ?? await resolveCredentialEnv('claude-code', own ? createdBy : null, credentialId);

  // ── 2a. Claude plan sign-in: Claude Code, never the Messages API (no tools, one turn, text only) ──
  // A default (unchosen) plan with images keeps the earlier routing, so image requests are not refused.
  if (env.CLAUDE_CODE_OAUTH_TOKEN && (credentialId || !images.length)) {
    if (images.length) throw new Error('A Claude plan sign-in accepts text only here. Remove image attachments or select an API key or Bedrock sign-in.');
    const { callClaudePlan } = await import('../assistant/provider.ts');
    const { PORTAL_TURN_LIMIT_MS } = await import('../agent/turn-limit.ts');
    // Same limit as Claude runs on AgentCore.
    const timeout = new AbortController();
    const timer = setTimeout(() => timeout.abort(new Error('The Claude plan call timed out.')), Number(process.env.PORTAL_RUN_TIMEOUT_MS) || PORTAL_TURN_LIMIT_MS);
    // The portal's default model may be a Bedrock or gateway ID, so only the chosen model is passed; else Claude Code picks.
    try {
      return await callClaudePlan(`${systemPrompt}\n\n${userMessage}\n\nReturn only the requested output. Do not call tools or ask questions.`, env.CLAUDE_CODE_OAUTH_TOKEN,
        modelOverride, signal ? AbortSignal.any([signal, timeout.signal]) : timeout.signal, modelOverride ? claudeEffort(modelOverride, effort) : null, 'text-');
    } finally { clearTimeout(timer); }
  }

  // ── 3. Kiro CLI mode ─────────────────────────────────────────────────────
  // Use kiro-cli when provider mode is kiro AND the user has no personal
  // claude-code credential that would give a Bedrock or Anthropic key.
  // Personal credentials (CLAUDE_CODE_USE_BEDROCK or ANTHROPIC_API_KEY) always
  // take precedence — they fall through to the Bedrock/Anthropic branches below.
  if (settings.provider.mode === 'kiro' && !env.CLAUDE_CODE_USE_BEDROCK && !env.ANTHROPIC_API_KEY) {
    return callKiroCli({ ...kiroCall, model: settings.defaultModel, kiroApiKeyEnc: settings.kiroApiKeyEnc });
  }

  // A demo or Kiro portal has no Claude model setting, and its default may be a Kiro or Bedrock name: an API key gets the
  // model its sessions would.
  const chosen = modelOverride || settings.defaultModel || null;
  const modelId = (settings.provider.mode === 'demo' || settings.provider.mode === 'kiro') && env.ANTHROPIC_API_KEY && !env.CLAUDE_CODE_USE_BEDROCK
    ? anthropicModelFor(chosen) ?? DEFAULT_ANTHROPIC_RUN_MODEL : chosen;

  if (!modelId) {
    throw new Error(
      'No AI model configured. Set a model in Settings (Bedrock model, LiteLLM model, or Claude model list) ' +
      'to use this feature.',
    );
  }

  // ── 3a. Bedrock Converse API ──────────────────────────────────────────────
  if (env.CLAUDE_CODE_USE_BEDROCK === '1') {
    const region = env.AWS_REGION || settings.provider.bedrockRegion || 'us-east-1';
    const credentials = env.AWS_ACCESS_KEY_ID
      ? {
          accessKeyId: env.AWS_ACCESS_KEY_ID,
          secretAccessKey: env.AWS_SECRET_ACCESS_KEY ?? '',
          ...(env.AWS_SESSION_TOKEN ? { sessionToken: env.AWS_SESSION_TOKEN } : {}),
        }
      : undefined;

    const BEDROCK_IMAGE_LIMIT = 3.75 * 1024 * 1024; // 3.75 MB decoded
    const userContentBlocks: BedrockContentBlock[] = [{ text: userMessage }];
    for (const img of images) {
      if (img.data.length > BEDROCK_IMAGE_LIMIT) {
        throw new Error(
          `Image "${img.filename}" (${(img.data.length / 1024 / 1024).toFixed(1)} MB) exceeds the Bedrock image limit of 3.75 MB. ` +
          'Please reduce the image size before attaching it.',
        );
      }
      const format = bedrockImageFormat(img.mimeType);
      userContentBlocks.push({
        image: { format, source: { bytes: new Uint8Array(img.data) } },
      });
    }

    const client = await makeBedrockClient(region, credentials);
    const result = await client.converse({
      modelId,
      system: [{ text: systemPrompt }],
      messages: [{ role: 'user', content: userContentBlocks }],
      inferenceConfig: { maxTokens },
      ...(claudeEffort(modelId, effort) ? { additionalModelRequestFields: { output_config: { effort: claudeEffort(modelId, effort) } } } : {}),
    });
    return result.output?.message?.content?.[0]?.text ?? '';
  }

  // ── 3b. Anthropic Messages API ────────────────────────────────────────────
  const apiKey = env.ANTHROPIC_API_KEY;
  if (!apiKey) {
    throw new Error(
      'No AI provider configured. Add your own sign-in in My sign-ins › AI engines, or ask an admin to set up ' +
      'an Anthropic API key, Bedrock, LiteLLM, or Kiro CLI in Settings.',
    );
  }

  const ANTHROPIC_IMAGE_LIMIT = 5 * 1024 * 1024; // 5 MB decoded
  type AnthropicContentPart =
    | { type: 'text'; text: string }
    | { type: 'image'; source: { type: 'base64'; media_type: string; data: string } };

  const anthropicContent: AnthropicContentPart[] = [];
  for (const img of images) {
    if (img.data.length > ANTHROPIC_IMAGE_LIMIT) {
      throw new Error(
        `Image "${img.filename}" (${(img.data.length / 1024 / 1024).toFixed(1)} MB) exceeds the Anthropic image limit of 5 MB. ` +
        'Please reduce the image size before attaching it.',
      );
    }
    anthropicContent.push({
      type: 'image',
      source: { type: 'base64', media_type: img.mimeType, data: img.data.toString('base64') },
    });
  }
  anthropicContent.push({ type: 'text', text: userMessage });

  const resp = await fetch('https://api.anthropic.com/v1/messages', {
    method: 'POST',
    headers: {
      'x-api-key': apiKey,
      'anthropic-version': '2023-06-01',
      'content-type': 'application/json',
    },
    body: JSON.stringify({
      model: modelId,
      max_tokens: maxTokens,
      system: systemPrompt,
      messages: [{ role: 'user', content: images.length > 0 ? anthropicContent : userMessage }],
      ...(claudeEffort(modelId, effort) ? { output_config: { effort: claudeEffort(modelId, effort) } } : {}),
    }),
    signal: AbortSignal.timeout(120_000),
  });
  if (!resp.ok) {
    const err = await resp.json().catch(() => ({})) as { error?: { message?: string } };
    throw new Error(`Anthropic API error: ${err.error?.message ?? resp.statusText}`);
  }
  const data = await resp.json() as { content?: Array<{ type: string; text?: string }> };
  return data.content?.find((c) => c.type === 'text')?.text ?? '';
}

// ── Kiro CLI helper ───────────────────────────────────────────────────────────

const ANSI_RE = /\x1B\[[0-9;]*[mGKHFJ]/g;

/** Temp home + auth DB holding one Kiro Identity Center token, so kiro-cli runs as that person and nobody else. */
async function materialiseKiroIdc(env: Record<string, string>): Promise<{ env: NodeJS.ProcessEnv; cleanup: (credentialId?: string | null) => Promise<void> }> {
  const c = await import('../credentials.ts');
  const idc = await import('../kiro-idc.ts');
  const { _buildKiroListChildEnv } = await import('../models.ts');
  const fsp = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  const token = env[c.IDC_TOKEN_KEY] ? String(env[c.IDC_TOKEN_KEY]) : '';
  if (!token) throw new Error('This Kiro sign-in has no token. Sign in again in My sign-ins › AI engines, or choose another provider.');
  const region = String(env[c.IDC_REGION_KEY] ?? 'us-east-1');
  const expiresAt = String(env[c.IDC_EXPIRY_KEY] ?? new Date(Date.now() + 28_800_000).toISOString());
  const tmpHome = await fsp.mkdtemp(path.join(os.tmpdir(), 'portal-kiro-text-'));
  let authTmpDir: string | null = null;
  try {
    const cache = path.join(tmpHome, '.aws', 'sso', 'cache');
    await fsp.mkdir(cache, { recursive: true });
    await fsp.writeFile(path.join(cache, 'device-sso-lsp-token.json'), JSON.stringify({ accessToken: token, expiresAt, region }), 'utf8');
    const db = await idc.materialiseKiroAuthDb({
      accessToken: token, expiresAt, region,
      startUrl: String(env[c.IDC_START_URL_KEY] ?? ''),
      refreshToken: env[c.IDC_REFRESH_TOKEN_KEY] ? String(env[c.IDC_REFRESH_TOKEN_KEY]) : undefined,
      clientId: env[c.IDC_CLIENT_ID_KEY] ? String(env[c.IDC_CLIENT_ID_KEY]) : undefined,
      clientSecret: env[c.IDC_CLIENT_SECRET_KEY] ? String(env[c.IDC_CLIENT_SECRET_KEY]) : undefined,
      clientSecretExpiresAt: env[c.IDC_CLIENT_SECRET_EXPIRES_AT_KEY] ? Number(env[c.IDC_CLIENT_SECRET_EXPIRES_AT_KEY]) : undefined,
      profileArn: env[c.IDC_PROFILE_ARN_KEY] ? String(env[c.IDC_PROFILE_ARN_KEY]) : undefined,
      profileName: env[c.IDC_PROFILE_NAME_KEY] ? String(env[c.IDC_PROFILE_NAME_KEY]) : undefined,
    });
    authTmpDir = db.tmpDir;
    return {
      env: _buildKiroListChildEnv(env, tmpHome, engineEnv('kiro', env), db.dbPath),
      cleanup: async (credentialId) => {
        if (authTmpDir && credentialId) {
          try { // kiro-cli may have refreshed the token: keep the new one
            const fresh = idc.readKiroAuthDbToken(path.join(authTmpDir, 'data.sqlite3'));
            if (fresh && fresh.access_token !== token) await c.refreshIdcCredentialToken(credentialId, fresh.access_token, fresh.expires_at, fresh.refresh_token);
          } catch { /* best effort */ }
        }
        await fsp.rm(tmpHome, { recursive: true, force: true }).catch(() => {});
        if (authTmpDir) await idc.cleanupKiroAuthDb(authTmpDir);
      },
    };
  } catch (e) {
    await fsp.rm(tmpHome, { recursive: true, force: true }).catch(() => {});
    if (authTmpDir) await idc.cleanupKiroAuthDb(authTmpDir);
    throw new Error(`Could not prepare this Kiro sign-in: ${e instanceof Error ? e.message : String(e)}`);
  }
}

/**
 * Call kiro-cli chat --no-interactive with the combined prompt on stdin.
 *
 * Prompts are delivered via stdin (not CLI args) to avoid the 32K Windows
 * command-line length limit and to support very large attachment-derived prompts.
 *
 * Images cannot be forwarded to kiro-cli in non-interactive mode without tool
 * access; when images are present a brief note is appended to the user message
 * so the model can still answer from text context alone.
 *
 * Tool trust is intentionally empty (--trust-tools=): kiro-cli cannot read or
 * write files during this call, which limits accidental side-effects.
 */
/** One kiro-cli text call. Named fields: several are numbers or optional, and a positional list let them be swapped silently. */
interface KiroCall {
  systemPrompt: string;
  userMessage: string;
  images: Array<{ data: Buffer; mimeType: string; filename: string }>;
  model: string;
  /** The portal's own Kiro key, encrypted (settings), or a person's key in plain text (apiKey). */
  kiroApiKeyEnc?: string;
  apiKey?: string;
  /** The child's environment (an Identity Center sign-in's private home); default this process's. */
  baseEnv?: NodeJS.ProcessEnv;
  onProgress?: (text: string) => void;
  effort?: string | null;
  timeoutMs?: number | null;
  signal?: AbortSignal;
  runawayNotes?: number;
  /** Write the answer to this file in a fenced temp folder (see CallTextModelOptions.kiroOutputFile). */
  outputFile?: string;
}

async function callKiroCli(call: KiroCall): Promise<string> {
  const { signal, outputFile } = call;
  signal?.throwIfAborted();
  if (!outputFile) return runKiroCli(call, null);
  if (!/^[\w.-]{1,64}$/.test(outputFile)) throw new Error('kiroOutputFile must be a plain file name.');
  const fsp = await import('node:fs/promises');
  const os = await import('node:os');
  const path = await import('node:path');
  // realpath: on macOS the temp folder is a symlink, and the fence must name the real path Kiro sees.
  const dir = await fsp.realpath(await fsp.mkdtemp(path.join(os.tmpdir(), 'portal-kiro-write-')));
  try {
    await fsp.mkdir(path.join(dir, '.kiro', 'agents'), { recursive: true });
    await fsp.writeFile(path.join(dir, '.kiro', 'agents', 'portal-writer.json'), JSON.stringify({
      name: 'portal-writer',
      description: 'Writes the requested file into this folder only',
      prompt: 'Write the requested file with your write tool, in the current folder only.',
      tools: ['fs_write'],
      allowedTools: ['fs_write'],
      toolsSettings: { fs_write: { allowedPaths: [path.join(dir, '**')] } },
    }));
    return await runKiroCli(call, { dir, file: outputFile });
  } finally {
    await fsp.rm(dir, { recursive: true, force: true }).catch(() => {});
  }
}

async function runKiroCli(call: KiroCall, write: { dir: string; file: string } | null): Promise<string> {
  const { systemPrompt, userMessage, images, model: defaultModel, kiroApiKeyEnc = '', apiKey = '', baseEnv, onProgress, effort, timeoutMs: timeoutOverrideMs, signal, runawayNotes } = call;
  const { spawn } = await import('node:child_process');

  const imageNote = images.length > 0
    ? `\n\n[Note: ${images.length} image attachment(s) were provided but cannot be ` +
      `forwarded to Kiro CLI in non-interactive mode. ` +
      `Please base your response on the text content only.]`
    : '';
  // No tool is trusted here, so a tool call is refused and Kiro ends with an empty answer (seen with long video scripts it
  // tried to write to a file). Say so up front, as the Codex and Claude plan text calls do.
  const combinedPrompt = `${systemPrompt}\n\n${userMessage}${imageNote}\n\n` + (write
    ? `Instead of replying with it, write the complete output to ./${write.file} with your write tool (create the file, then append further parts if it is long). Use no other tool and no other file, and do not ask questions. When the file is complete, reply with the single word: done.`
    : 'Return only the requested output, in your reply. Do not use tools, write files or ask questions.');

  const modelArgs: string[] = [];
  const dm = defaultModel?.trim();
  if (dm && dm !== 'auto') {
    modelArgs.push('--model', dm);
  }

  const { resolveKiroCmd } = await import('../kiro-cmd.ts');
  const { cmd: kiroCmd, fullArgs: kiroArgs } = resolveKiroCmd([
    'chat', '--no-interactive', '--output-format', 'stream-json',
    // No tool at all, or (writing a file) the folder's own agent: file writing only, fenced to the folder; any other path is refused.
    ...(write ? ['--agent', 'portal-writer', '--trust-workspace'] : ['--trust-tools=']),
    ...modelArgs, ...(effort ? ['--effort', effort] : []),
  ]);

  const childEnv: NodeJS.ProcessEnv = { ...(baseEnv ?? engineEnv('kiro')) };
  if (apiKey) childEnv.KIRO_API_KEY = apiKey;
  else if (kiroApiKeyEnc) {
    try {
      const { decrypt: dec } = await import('../secrets.ts');
      const { config } = await import('../config.ts');
      const kiroKey = dec(kiroApiKeyEnc, config.secretKey);
      if (kiroKey) childEnv.KIRO_API_KEY = kiroKey;
    } catch { /* best effort: kiro-cli will use its own session if key is missing */ }
  }

  return new Promise<string>((resolve, reject) => {
    const child = spawn(kiroCmd, kiroArgs, {
      env: childEnv,
      stdio: ['pipe', 'pipe', 'pipe'],
      windowsHide: true,
      ...(write ? { cwd: write.dir } : {}),
    });

    // Kiro CLI answers only when it has finished writing, so long answers (a video shot list with scene code) take minutes.
    const timeoutMs = Math.max(60_000, timeoutOverrideMs || Number(process.env.PORTAL_KIRO_TEXT_TIMEOUT_MS) || 900_000);
    const startedAt = Date.now();
    let received = 0;
    let thinking = 0;
    let lastNote = '';
    const say = (text: string) => { try { onProgress?.(text); } catch { /* progress is best effort */ } };
    say(`Kiro CLI started${dm && dm !== 'auto' ? ` with ${dm}` : ''}. The model may think and write for minutes before the answer arrives (limit ${Math.round(timeoutMs / 60_000)} min)`);
    const beat = setInterval(() => {
      const secs = Math.round((Date.now() - startedAt) / 1000);
      say(`Kiro CLI is still working: ${secs} s, ${thinking} characters of working notes, ${received} characters of answer${lastNote ? `. Latest note: ${lastNote}` : ''}`);
    }, 30_000);
    beat.unref();
    const timer = setTimeout(() => {
      clearInterval(beat);
      try { child.kill(); } catch { /* ok */ }
      reject(new Error(`Kiro CLI timed out after ${Math.round(timeoutMs / 60_000)} minutes. A higher effort makes the model think longer; raise the time limit or lower the effort.`));
    }, timeoutMs);
    timer.unref();
    // Cancel (the person pressed Cancel or left the page): stop kiro-cli now, not when it finishes minutes later.
    const onAbort = () => {
      clearTimeout(timer);
      clearInterval(beat);
      try { child.kill(); } catch { /* already gone */ }
      say('Cancelled: Kiro CLI stopped');
      reject(signal!.reason ?? new Error('Cancelled'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
    child.on('close', () => signal?.removeEventListener('abort', onAbort));

    child.on('error', (e: NodeJS.ErrnoException) => {
      clearTimeout(timer);
      clearInterval(beat);
      if (e?.code === 'ENOENT') {
        reject(new Error(
          'kiro-cli is not installed or not on PATH. ' +
          'Install it via Settings › Tool packs › Kiro CLI.',
        ));
      } else {
        reject(new Error(`Could not start kiro-cli: ${e.message}`));
      }
    });

    try {
      child.stdin!.write(combinedPrompt + '\n');
      child.stdin!.end();
    } catch { /* stdin may already be closed if the process errored immediately */ }

    // --output-format stream-json: one event per line. The model's thinking arrives as agent_thought_chunk (so a long
    // silent wait shows real progress), the answer as agent_message_chunk and in runFinished.finalText.
    const rawParts: string[] = [];
    let stderrTail = '';
    let buffer = '';
    let thoughtText = '';
    let answerText = '';
    let finished: { status?: string; stopReason?: string; finalText?: string } | null = null;
    let runaway = false;
    let writing = false;
    const onAnswer = (n: number) => { if (received === 0) say('Kiro CLI began returning its answer'); received += n; };
    const onLine = (line: string) => {
      const t = line.trim();
      if (!t) return;
      let ev: { type?: string; data?: Record<string, unknown> } | null = null;
      try { ev = JSON.parse(t); } catch { /* not an event: plain output from an older CLI or a test double */ }
      if (!ev || typeof ev.type !== 'string') { rawParts.push(line); onAnswer(line.length); return; }
      if (ev.type === 'runFinished') { finished = (ev.data ?? {}) as typeof finished; return; }
      const u = (ev.data?.update ?? null) as { sessionUpdate?: string; content?: { text?: string } } | null;
      const text = u?.content?.text ?? '';
      if (u?.sessionUpdate === 'agent_thought_chunk') {
        thinking += text.length;
        if (runawayNotes && received === 0 && !writing && thinking > runawayNotes && !runaway) {
          runaway = true;
          clearTimeout(timer);
          clearInterval(beat);
          try { child.kill(); } catch { /* already gone */ }
          say(`Stopping Kiro CLI: ${thinking} characters of working notes and no answer yet`);
          reject(new KiroRunawayError(thinking, Math.round((Date.now() - startedAt) / 1000)));
          return;
        }
        thoughtText = (thoughtText + text).slice(-600);
        const note = thoughtText.split(/\n+/).map((p) => p.trim()).filter(Boolean).pop() ?? '';
        lastNote = note.slice(0, 140);
      } else if (write && (u?.sessionUpdate === 'tool_call' || u?.sessionUpdate === 'tool_call_update')) {
        // Writing the file is the answer arriving: not a runaway.
        if (!writing) say(`Kiro CLI is writing ${write.file}`);
        writing = true;
      } else if (u?.sessionUpdate === 'agent_message_chunk') {
        answerText += text;
        onAnswer(text.length);
      }
    };

    child.stdout!.setEncoding('utf8');
    child.stdout!.on('data', (chunk: string) => {
      buffer += chunk;
      const lines = buffer.split('\n');
      buffer = lines.pop() ?? '';
      for (const l of lines) onLine(l);
    });

    child.stderr?.setEncoding('utf8');
    child.stderr?.on('data', (chunk: string) => {
      stderrTail = (stderrTail + chunk).slice(-2_000);
      for (const line of chunk.replace(ANSI_RE, '').split(/\r?\n/)) {
        const t = line.trim();
        if (t && !t.startsWith('[sandbox]')) say(`Kiro CLI: ${t.slice(0, 200)}`);
      }
    });

    child.on('close', (code) => {
      clearTimeout(timer);
      clearInterval(beat);
      if (buffer) onLine(buffer);
      say(`Kiro CLI finished after ${Math.round((Date.now() - startedAt) / 1000)} s (exit ${code ?? 'signal'}, ${received} characters)`);
      if (code !== 0 && code !== null) {
        const tail = stderrTail.toLowerCase();
        let msg: string;
        if (
          tail.includes('not signed in') || tail.includes('not logged in') ||
          tail.includes('please login') || tail.includes('please sign in') ||
          tail.includes('unauthenticated')
        ) {
          msg = 'Kiro CLI is not signed in. Sign in via Settings › Provider › Kiro sign-in.';
        } else if (tail.includes('expired') && (tail.includes('token') || tail.includes('session'))) {
          msg = 'Kiro CLI session has expired. Sign in again via Settings › Provider › Kiro sign-in.';
        } else {
          // Kiro prints its real error on stdout; stderr is mostly [INFO]/[sandbox] noise.
          const real = (rawParts.join('\n') + '\n' + stderrTail).replace(ANSI_RE, '').split(/\r?\n/)
            .map((l) => l.trim()).filter((l) => l && !l.startsWith('[sandbox]') && !l.startsWith('[INFO]'));
          const detail = real.join(' ').slice(-500);
          msg = `kiro-cli exited with code ${code} after ${Math.round((Date.now() - startedAt) / 1000)} s with ${received} characters of output.${detail ? ` ${detail}` : ' It gave no error message (the Kiro service dropped the request).'}`;
        }
        reject(new Error(msg));
        return;
      }
      const done = finished as { status?: string; stopReason?: string; finalText?: string } | null;
      if (done && done.status && done.status !== 'success') {
        reject(new Error(`Kiro CLI stopped without an answer (${done.status}${done.stopReason ? `, ${done.stopReason}` : ''}) after ${Math.round((Date.now() - startedAt) / 1000)} s.`));
        return;
      }
      // finalText may be '' while chunks carried the answer, so take the first non-empty one. In file mode the file is the answer.
      let written = '';
      if (write) { try { written = readFileSync(join(write.dir, write.file), 'utf8').trim(); } catch { /* not written: use the reply */ } }
      const answer = written || (done?.finalText || answerText || rawParts.join('\n')).replace(ANSI_RE, '').trim();
      if (!answer && done) {
        // An empty "success" is not an answer: usually the reasoning used up the output budget (stopReason max_tokens) or a
        // refused tool ended the turn. Fail now with the reason, rather than return '' and have the caller wait for a retry.
        const why = done.stopReason === 'max_tokens'
          ? 'the model used up its output budget while reasoning. Lower the effort, or shorten or split the brief.'
          : `stop reason: ${done.stopReason ?? 'none given'}.`;
        reject(new Error(`Kiro CLI finished after ${Math.round((Date.now() - startedAt) / 1000)} s with no answer (${thinking} characters of working notes): ${why}`));
        return;
      }
      resolve(answer);
    });
  });
}

// ── Image helpers ─────────────────────────────────────────────────────────────

function bedrockImageFormat(mimeType: string): 'png' | 'jpeg' | 'webp' | 'gif' {
  const map: Record<string, 'png' | 'jpeg' | 'webp' | 'gif'> = {
    'image/png': 'png',
    'image/jpeg': 'jpeg',
    'image/jpg': 'jpeg',
    'image/webp': 'webp',
    'image/gif': 'gif',
  };
  return map[mimeType] ?? 'png';
}
