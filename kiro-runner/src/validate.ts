/**
 * Payload validation for POST /invocations (kiro-runner).
 *
 * Two modes:
 *   kiro-run   — run kiro-cli headless with a prompt and an IdC token payload.
 *   kiro-login — run kiro-cli device-flow login and stream the verification URL/code.
 *
 * Token fields are validated for presence but NEVER logged anywhere in this module.
 */

import { parseKiroConfig, KIRO_AGENT_NAME, type KiroConfigFile } from './kiro-config.js';

// ── Types ─────────────────────────────────────────────────────────────────────

/**
 * Decrypted IdC token fields passed into kiro-run.
 * All secret fields (accessToken, refreshToken, clientSecret) must NEVER be logged.
 */
export interface KiroTokenInput {
  accessToken: string;
  expiresAt: string;
  region: string;
  startUrl: string;
  refreshToken?: string;
  clientId?: string;
  clientSecret?: string;
  clientSecretExpiresAt?: number;
  profileArn?: string;
  profileName?: string;
}

export interface KiroRunPayload {
  mode: 'kiro-run';
  runId: string;
  prompt: string;
  token: KiroTokenInput;
  /** true = give kiro-cli the AgentCore Browser tools as an MCP server. */
  browser?: boolean;
  /** Test accounts for sign_in (a user guide run) and the hosts they may be typed on (read by browser-mcp). */
  browserAccounts?: unknown[];
  browserHosts?: unknown[];
  /** The person signs in through Live View (the wait_for_sign_in tool). */
  browserManualSignIn?: boolean;
  browserKeepOpen?: boolean;
  browserResumeSession?: string;
  /** The session's repositories to clone under repos/ (checked in run.ts by shared/runner-repos.ts). */
  repos?: unknown[];
  /** Remote MCP integrations (checked in run.ts by shared/runner-mcp.ts). */
  mcpServers?: unknown[];
  /** AWS_* variables for the agent's shell: the project's AWS account. */
  awsEnv?: Record<string, string>;
  /**
   * true = the session runs without AWS access (aws_access 'none'): kiro-cli starts without this runner's own AWS role
   * variables (see run.ts). The runner first sends an `aws-role-removed` event, which only says this image applies that
   * removal; an image from before this field ignores it and says nothing, and the portal then stops the run.
   */
  noRunnerRole?: boolean;
  /** Staged files to write into the work folder first (checked again by shared/runner-files.ts). */
  inputFiles?: unknown[];
  /** Check steps to run after the agent finishes (checked again in run.ts by shared/runner-checks.ts). */
  checks?: unknown[];
  /** The model kiro-cli should use (chosen with session/set_model); kiro's own default when absent. */
  model?: string;
  /** The owner's Kiro agents, skills and steering, written into kiro-cli's home (see kiro-config.ts). */
  kiroConfig?: KiroConfigFile[];
  /** The lead agent (kiro-cli --agent): one of kiroConfig's agents. */
  agent?: string;
  /** Presigned S3 URLs for saving / restoring the workspace (checked by shared/runner-snapshot.ts). */
  snapshot?: unknown;
  /** true = at the end of the run, report which cloned repositories have changes (read-only; nothing is committed or pushed). */
  finalizeCheck?: boolean;
  /** true = build that report in a runner-private repository with the changed file list (auto-fix sessions only). */
  checkedReport?: boolean;
  /**
   * Trust level of the run, as in the portal's local Kiro engine: trusted runs allow what
   * kiro-cli asks about; untrusted runs ask a person. Absent: trusted (the spike behaviour,
   * for direct invocations); the portal always sends it.
   */
  policy?: { trusted: boolean };
  /** How to ask a person: the portal relays approval-request events and answers them. */
  approvals?: { via: 'portal'; expiryMinutes: number };
}

export interface KiroLoginPayload {
  mode: 'kiro-login';
  runId: string;
  startUrl: string;
  region: string;
}

export interface KiroListModelsPayload {
  mode: 'kiro-list-models';
  runId: string;
  token: KiroTokenInput;
}

/** Asks for the outcome of a kiro-login started earlier in the same session (answered even while that login is still running). */
export interface KiroLoginStatusPayload {
  mode: 'kiro-login-status';
  runId: string;
}

export interface KiroPreparePayload {
  mode: 'prepare-repos';
  runId: string;
  /** The session's repositories to clone into the persistent folder (checked in prepare.ts). */
  repos: unknown[];
  snapshot?: unknown;
}

export interface KiroBuildGraphPayload {
  mode: 'build-graph';
  runId: string;
  /** The one repository to build a code graph of (checked in graph-build.ts). */
  repos: unknown[];
  /** Where to save the full graph (a presigned URL); without it only the compact graph for the Code map is sent back. */
  putUrl?: string;
  /** Longest graphify may run, in milliseconds. */
  maxMs?: number;
  /** Folders and files to leave out of the graph (checked in graph-build.ts). */
  exclude?: unknown;
}

export type KiroPayload = KiroRunPayload | KiroLoginPayload | KiroListModelsPayload | KiroLoginStatusPayload | KiroPreparePayload | KiroBuildGraphPayload;

export type ValidationResult =
  | { ok: true; payload: KiroPayload }
  | { ok: false; error: string };

// ── Constants ─────────────────────────────────────────────────────────────────

const MAX_PROMPT = 100_000;
const MAX_RUN_ID = 256;
const MAX_URL = 2_048;

// ── validatePayload ───────────────────────────────────────────────────────────

export function validatePayload(raw: unknown): ValidationResult {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    return err('Payload must be a JSON object');
  }
  const obj = raw as Record<string, unknown>;

  const mode = obj.mode;
  if (mode !== 'kiro-run' && mode !== 'kiro-login' && mode !== 'kiro-list-models' && mode !== 'kiro-login-status' && mode !== 'prepare-repos' && mode !== 'build-graph') {
    return err('"mode" must be "kiro-run", "kiro-login", "kiro-list-models", "kiro-login-status", "prepare-repos" or "build-graph"');
  }

  if (typeof obj.runId !== 'string' || !obj.runId.trim()) {
    return err('"runId" must be a non-empty string');
  }
  if (obj.runId.length > MAX_RUN_ID) {
    return err(`"runId" exceeds maximum length of ${MAX_RUN_ID}`);
  }

  if (mode === 'kiro-login-status') {
    return { ok: true, payload: { mode: 'kiro-login-status', runId: (obj.runId as string).trim() } };
  }
  if (mode === 'build-graph') {
    if (!Array.isArray(obj.repos) || obj.repos.length !== 1) return err('"repos" must hold exactly one repository');
    if (obj.putUrl !== undefined && (typeof obj.putUrl !== 'string' || !obj.putUrl.startsWith('https://') || obj.putUrl.length > 4096 || /\s/.test(obj.putUrl))) {
      return err('"putUrl" must be an https URL');
    }
    if (obj.maxMs !== undefined && (typeof obj.maxMs !== 'number' || !Number.isFinite(obj.maxMs) || obj.maxMs < 10_000 || obj.maxMs > 60 * 60_000)) {
      return err('"maxMs" must be between 10 seconds and 60 minutes');
    }
    return { ok: true, payload: { mode: 'build-graph', runId: (obj.runId as string).trim(), repos: obj.repos as unknown[], ...(obj.putUrl ? { putUrl: obj.putUrl as string } : {}), ...(obj.maxMs ? { maxMs: obj.maxMs as number } : {}), ...(obj.exclude !== undefined ? { exclude: obj.exclude } : {}) } };
  }
  if (mode === 'prepare-repos') {
    if (!Array.isArray(obj.repos)) return err('"repos" must be an array');
    return { ok: true, payload: { mode: 'prepare-repos', runId: (obj.runId as string).trim(), repos: obj.repos as unknown[], ...(obj.snapshot ? { snapshot: obj.snapshot } : {}) } };
  }
  if (mode === 'kiro-run') {
    return validateKiroRun(obj);
  }
  if (mode === 'kiro-list-models') {
    const r = validateKiroRun({ ...obj, prompt: 'list-models' });
    if (!r.ok) return r;
    const run = r.payload as KiroRunPayload;
    return { ok: true, payload: { mode: 'kiro-list-models', runId: run.runId, token: run.token } };
  }
  return validateKiroLogin(obj);
}

const AWS_ENV_KEYS = new Set(['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_REGION', 'AWS_DEFAULT_REGION']);

/** Only the five AWS variables, as short plain strings; anything else is dropped. */
export function cleanAwsEnv(v: unknown): Record<string, string> | undefined {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return undefined;
  const out: Record<string, string> = {};
  for (const [k, val] of Object.entries(v as Record<string, unknown>)) {
    if (AWS_ENV_KEYS.has(k) && typeof val === 'string' && val.length > 0 && val.length <= 4096 && !/[\r\n\0]/.test(val)) out[k] = val;
  }
  return out.AWS_ACCESS_KEY_ID && out.AWS_SECRET_ACCESS_KEY ? out : undefined;
}

function validateKiroRun(obj: Record<string, unknown>): ValidationResult {
  if (typeof obj.prompt !== 'string' || !obj.prompt.trim()) {
    return err('"prompt" must be a non-empty string');
  }
  if (obj.prompt.length > MAX_PROMPT) {
    return err(`"prompt" exceeds maximum length of ${MAX_PROMPT}`);
  }
  if (obj.finalizeCheck !== undefined && typeof obj.finalizeCheck !== 'boolean') {
    return err('"finalizeCheck" must be a boolean');
  }
  if (obj.checkedReport !== undefined && typeof obj.checkedReport !== 'boolean') {
    return err('"checkedReport" must be a boolean');
  }
  if (obj.noRunnerRole !== undefined && typeof obj.noRunnerRole !== 'boolean') {
    return err('"noRunnerRole" must be a boolean');
  }

  const t = obj.token;
  if (typeof t !== 'object' || t === null || Array.isArray(t)) {
    return err('"token" must be an object');
  }
  const tok = t as Record<string, unknown>;

  // Required token fields — validate presence only, never log values
  if (typeof tok.accessToken !== 'string' || !tok.accessToken) {
    return err('"token.accessToken" must be a non-empty string');
  }
  if (typeof tok.expiresAt !== 'string' || !tok.expiresAt) {
    return err('"token.expiresAt" must be a non-empty string');
  }
  if (typeof tok.region !== 'string' || !tok.region.trim()) {
    return err('"token.region" must be a non-empty string');
  }
  if (typeof tok.startUrl !== 'string' || !tok.startUrl.startsWith('https://')) {
    return err('"token.startUrl" must be a valid https URL');
  }
  if (tok.startUrl.length > MAX_URL) {
    return err(`"token.startUrl" exceeds maximum length of ${MAX_URL}`);
  }

  let policy: KiroRunPayload['policy'];
  if (obj.policy !== undefined) {
    const pol = obj.policy as Record<string, unknown>;
    if (typeof pol !== 'object' || pol === null || Array.isArray(pol) || typeof pol.trusted !== 'boolean') {
      return err('"policy" must be an object with a boolean "trusted"');
    }
    policy = { trusted: pol.trusted };
  }
  let approvals: KiroRunPayload['approvals'];
  if (obj.approvals !== undefined) {
    const a = obj.approvals as Record<string, unknown>;
    if (typeof a !== 'object' || a === null || Array.isArray(a) || a.via !== 'portal'
      || typeof a.expiryMinutes !== 'number' || !(a.expiryMinutes > 0) || a.expiryMinutes > 1440) {
      return err('"approvals" must be { via: "portal", expiryMinutes: number ≤ 1440 }');
    }
    approvals = { via: 'portal', expiryMinutes: a.expiryMinutes };
  }

  return {
    ok: true,
    payload: {
      mode: 'kiro-run',
      runId: (obj.runId as string).trim(),
      prompt: obj.prompt as string,
      ...(obj.browser === true ? { browser: true } : {}),
      ...(obj.browser === true && obj.browserManualSignIn === true ? { browserManualSignIn: true } : {}),
      ...(obj.browser === true && obj.browserKeepOpen === true ? { browserKeepOpen: true } : {}),
      ...(obj.browser === true && typeof obj.browserResumeSession === 'string' && /^[A-Za-z0-9._-]{1,100}$/.test(obj.browserResumeSession) ? { browserResumeSession: obj.browserResumeSession } : {}),
      ...(obj.browser === true && Array.isArray(obj.browserAccounts) && obj.browserAccounts.length ? { browserAccounts: obj.browserAccounts, browserHosts: Array.isArray(obj.browserHosts) ? obj.browserHosts : [] } : {}),
      ...(typeof obj.model === 'string' && /^[A-Za-z0-9._:/@+-]{1,120}$/.test(obj.model) ? { model: obj.model } : {}),
      ...(parseKiroConfig(obj.kiroConfig).length ? { kiroConfig: parseKiroConfig(obj.kiroConfig) } : {}),
      ...(typeof obj.agent === 'string' && KIRO_AGENT_NAME.test(obj.agent) ? { agent: obj.agent } : {}),
      ...(Array.isArray(obj.repos) ? { repos: obj.repos as unknown[] } : {}),
      ...(Array.isArray(obj.mcpServers) ? { mcpServers: obj.mcpServers as unknown[] } : {}),
      ...(cleanAwsEnv(obj.awsEnv) ? { awsEnv: cleanAwsEnv(obj.awsEnv) } : {}),
      ...(obj.noRunnerRole === true ? { noRunnerRole: true } : {}),
      ...(Array.isArray(obj.inputFiles) && obj.inputFiles.length <= 30 ? { inputFiles: obj.inputFiles as unknown[] } : {}),
      ...(Array.isArray(obj.checks) && obj.checks.length <= 8 ? { checks: obj.checks as unknown[] } : {}),
      ...(obj.snapshot ? { snapshot: obj.snapshot } : {}),
      ...(obj.finalizeCheck === true ? { finalizeCheck: true } : {}),
      ...(obj.checkedReport === true ? { checkedReport: true } : {}),
      token: {
        accessToken: tok.accessToken as string,
        expiresAt: tok.expiresAt as string,
        region: (tok.region as string).trim(),
        startUrl: tok.startUrl as string,
        refreshToken: typeof tok.refreshToken === 'string' && tok.refreshToken ? tok.refreshToken : undefined,
        clientId: typeof tok.clientId === 'string' && tok.clientId ? tok.clientId : undefined,
        clientSecret: typeof tok.clientSecret === 'string' && tok.clientSecret ? tok.clientSecret : undefined,
        clientSecretExpiresAt: typeof tok.clientSecretExpiresAt === 'number' ? tok.clientSecretExpiresAt : undefined,
        profileArn: typeof tok.profileArn === 'string' && tok.profileArn ? tok.profileArn : undefined,
        profileName: typeof tok.profileName === 'string' && tok.profileName ? tok.profileName : undefined,
      },
      policy,
      approvals,
    },
  };
}

function validateKiroLogin(obj: Record<string, unknown>): ValidationResult {
  if (typeof obj.startUrl !== 'string' || !obj.startUrl.startsWith('https://')) {
    return err('"startUrl" must be a valid https URL');
  }
  if (obj.startUrl.length > MAX_URL) {
    return err(`"startUrl" exceeds maximum length of ${MAX_URL}`);
  }
  if (typeof obj.region !== 'string' || !obj.region.trim()) {
    return err('"region" must be a non-empty string');
  }

  return {
    ok: true,
    payload: {
      mode: 'kiro-login',
      runId: (obj.runId as string).trim(),
      startUrl: obj.startUrl as string,
      region: (obj.region as string).trim(),
    },
  };
}

function err(message: string): { ok: false; error: string } {
  return { ok: false, error: message };
}
