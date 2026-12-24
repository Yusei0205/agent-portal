/**
 * Branch Scans (F9) — full-branch review, estimate-first, budget-gated.
 *
 * Routes:
 *   GET    /api/projects/:id/scans                   — list scans (with filters)
 *   POST   /api/projects/:id/scans                   — create scan (→ estimating)
 *   GET    /api/projects/:id/scans/:sid               — scan detail
 *   DELETE /api/projects/:id/scans/:sid               — delete scan
 *   GET    /api/projects/:id/scans/:sid/files         — list scan files
 *   POST   /api/projects/:id/scans/:sid/confirm       — confirm budget (→ queued)
 *   POST   /api/projects/:id/scans/:sid/resume        — resume stopped/failed scan
 *   GET    /api/scans/allowlist                       — get fullScanUsers list (admin)
 *   PUT    /api/scans/allowlist                       — set fullScanUsers list (admin)
 *   GET    /api/settings/bedrock-cross-account-policy — cross-account trust/perms (admin)
 */

import { registerBackgroundJob, runInBackground } from './background-jobs.ts';
import { getReviewsRepository } from './repositories/reviews.ts';
import { getGitConnectionsRepository } from './repositories/git-connections.ts';
import { getAwsAccountsRepository } from './repositories/aws-accounts.ts';
import { router, sendJson, requireAuth } from './http.ts';
import type { PortalRequest, PortalResponse } from './http.ts';
import { one, all, run, insert, getDb } from './db.ts';
import { generateId, now, newId, parseJson } from './util.ts';
import { getSetting, setSetting, getSettings } from './settings.ts';
import { appendAudit } from './audit.ts';
import { decrypt } from './secrets.ts';
import { getVaultFilesRepository } from './repositories/vault-files.ts';
import { getScansRepository } from './repositories/scans.ts';
import { getGitReposRepository } from './repositories/git-repos.ts';
import { config } from './config.ts';
import { computeCost, processReviewReport } from './review.ts';
import type { RateCard } from './review.ts';
import { convertToMarkdown } from './convert.ts';
import { scrubSecrets } from './pull-requests.ts';
import path from 'node:path';
import fs from 'node:fs';

import { getMemberRow, getProjectRow } from './project-access.ts';
import { refuseViewer } from './project-access-routes.ts';
// ── Types ─────────────────────────────────────────────────────────────────────

export type ScanStatus =
  | 'estimating'
  | 'estimate_ready'
  | 'queued'
  | 'fetching'
  | 'reviewing'
  | 'completed'
  | 'failed';

export interface Scan {
  id: string;
  project_id: string | null;
  repo_id: string | null;
  branch: string | null;
  pinned_sha: string | null;
  include_paths: string;       // JSON array of patterns
  exclude_paths: string;       // JSON array of patterns
  background_doc_ids: string;  // JSON array of vault_file ids
  model_role: string | null;
  provider_id: string | null;
  model_id: string | null;
  status: ScanStatus;
  fail_reason: string | null;
  budget_tokens: number | null;
  estimated_files: number | null;
  estimated_bytes: number | null;
  estimated_tokens: number | null;
  estimated_cost_usd: number | null;
  estimated_minutes: number | null;
  files_total: number;
  files_done: number;
  tokens_used: number;
  cost_usd: number;
  input_tokens: number;
  output_tokens: number;
  summary: string | null;
  review_id: string | null;
  created_by: string | null;
  created_at: string;
  started_at: string | null;
  completed_at: string | null;
  workflow_id: string | null;
}

export interface ScanFile {
  id: string;
  scan_id: string;
  file_path: string;
  status: 'pending' | 'done' | 'skipped';
  tokens_used: number;
  done_at: string | null;
}

export interface FileEntry {
  path: string;
  size: number;
  sha: string;
}

// ── Defaults ──────────────────────────────────────────────────────────────────

/** Approximate chars-per-token ratio for estimation purposes. */
const CHARS_PER_TOKEN = 4;
/** Overhead tokens per file for system prompt + path + formatting. */
const TOKEN_OVERHEAD_PER_FILE = 600;
/** Estimated seconds to review one file (including latency). */
const SECONDS_PER_FILE = 8;
/** Maximum background docs total size (bytes) before we stop converting more. */
const MAX_BACKGROUND_BYTES = 512 * 1024 * 1024;

// ── Settings helpers ──────────────────────────────────────────────────────────

function getFullScanUsers(): string[] {
  const raw = getSetting(getDb(), 'review.fullScanUsers');
  if (!raw) return [];
  return parseJson<string[]>(raw, []);
}

async function setFullScanUsers(users: string[]): Promise<void> {
  await setSetting(getDb(), 'review.fullScanUsers', JSON.stringify(users));
}

function getRateCardForScan(): RateCard {
  const raw = getSetting(getDb(), 'review.rateCard');
  const DEFAULT: RateCard = { inputUsd: 3, outputUsd: 15, cacheWriteUsd: 3.75, cacheReadUsd: 0.30 };
  if (!raw) return DEFAULT;
  return { ...DEFAULT, ...parseJson<Partial<RateCard>>(raw, {}) };
}

function getLiteLLMSettings(): { baseUrl: string; keyEnc: string; model: string } {
  const baseUrl = getSetting(getDb(), 'litellm.baseUrl') ?? '';
  const keyEnc = getSetting(getDb(), 'litellm.key.enc') ?? '';
  const model = getSetting(getDb(), 'litellm.model') ?? 'gpt-4o';
  return { baseUrl: baseUrl.replace(/\/$/, ''), keyEnc, model };
}

// ── Allowlist check ───────────────────────────────────────────────────────────

function canRunScans(userId: string, isAdmin: boolean): boolean {
  if (isAdmin) return true;
  const allowlist = getFullScanUsers();
  return allowlist.includes(userId);
}

// ── Gitignore-style path matcher ──────────────────────────────────────────────

function parsePatterns(raw: string | null | undefined): string[] {
  if (!raw || raw === '[]') return [];
  try {
    const arr = JSON.parse(raw) as unknown;
    if (Array.isArray(arr)) {
      return arr
        .map((x) => String(x ?? '').trim())
        .filter(Boolean);
    }
  } catch { /* fall through */ }
  // Plain text: newline/comma-separated
  return raw.split(/[\n,]+/).map((s) => s.trim()).filter(Boolean);
}

function globToRegex(pattern: string): RegExp {
  const escaped = pattern
    .replace(/[.+^${}()|[\]\\]/g, '\\$&')
    .replace(/\*\*/g, '\u0000GLOBSTAR\u0000')
    .replace(/\*/g, '[^/]*')
    .replace(/\?/g, '[^/]')
    .replace(/\u0000GLOBSTAR\u0000/g, '.*');
  return new RegExp(`(^|/)${escaped}(/|$)`);
}

/**
 * Returns true when `filePath` should be included given include and exclude pattern lists.
 * Logic:
 *   - If include patterns exist, the file must match at least one.
 *   - If exclude patterns exist, the file must not match any.
 */
export function matchesFilters(
  filePath: string,
  includePatterns: string[],
  excludePatterns: string[],
): boolean {
  const norm = filePath.replace(/\\/g, '/');

  if (excludePatterns.length > 0) {
    for (const p of excludePatterns) {
      if (globToRegex(p).test(norm)) return false;
    }
  }

  if (includePatterns.length > 0) {
    let matched = false;
    for (const p of includePatterns) {
      if (globToRegex(p).test(norm)) { matched = true; break; }
    }
    if (!matched) return false;
  }

  return true;
}

// ── Provider implementations (mockable) ───────────────────────────────────────

/** Fetch the file tree for a repo at a given branch/ref. Returns null sha if unavailable. */
async function _doFetchFileTree(
  repoId: string,
  branch: string | null,
  actorId: string,
  projectId: string,
): Promise<{ files: FileEntry[]; pinnedSha: string | null }> {
  const repo = await getGitReposRepository().getById(repoId);
  if (!repo) throw new Error('The repository of this scan no longer exists.');

  const ref = branch || repo.default_branch || 'main';

  if (repo.provider === 'github') {
    return _fetchGitHubTree(repo.url, ref, actorId);
  }

  if (repo.provider === 'codecommit') {
    return _fetchCodeCommitTree(repo.url, ref, projectId, actorId);
  }

  if (repo.provider === 'bitbucket') {
    return _fetchBitbucketTree(repo.url, ref, actorId);
  }

  throw new Error(`Branch scans cannot read a ${repo.provider} repository.`);
}

async function findGitHubToken(actorId: string): Promise<string | null> {
  interface ConnRow { credentials_enc: string | null }
  const conns = (await getGitConnectionsRepository().listByProviderForUser('github', actorId));
  for (const c of conns) {
    if (!c.credentials_enc) continue;
    try {
      const plain = decrypt(c.credentials_enc, config.secretKey);
      const creds = JSON.parse(plain) as Record<string, unknown>;
      if (typeof creds.token === 'string' && creds.token) return creds.token;
    } catch { /* skip */ }
  }
  return null;
}

function parseGitHubOwnerRepo(url: string): { owner: string; repo: string } | null {
  const m = url.match(/github\.com[/:]([^/]+)\/([^/]+?)(?:\.git)?(?:[/?#]|$)/);
  if (!m) return null;
  return { owner: m[1], repo: m[2] };
}

async function _fetchGitHubTree(
  repoUrl: string,
  ref: string,
  actorId: string,
): Promise<{ files: FileEntry[]; pinnedSha: string | null }> {
  const ownerRepo = parseGitHubOwnerRepo(repoUrl);
  const token = ownerRepo && await findGitHubToken(actorId);
  if (!ownerRepo || !token) throw new Error('No GitHub connection can read this repository.');

  const headers: Record<string, string> = {
    Authorization: `Bearer ${token}`,
    Accept: 'application/vnd.github+json',
    'X-GitHub-Api-Version': '2022-11-28',
  };

  // Resolve ref → sha
  const branchResp = await fetch(
    `https://api.github.com/repos/${ownerRepo.owner}/${ownerRepo.repo}/commits/${encodeURIComponent(ref)}`,
    { headers, signal: AbortSignal.timeout(15_000) },
  );
  if (!branchResp.ok) throw new Error(`GitHub could not read the branch (HTTP ${branchResp.status}).`);
  const branchData = await branchResp.json() as { sha?: string; commit?: { tree?: { sha?: string } } };
  const commitSha = branchData.sha ?? null;
  const treeSha = branchData.commit?.tree?.sha ?? commitSha;
  if (!treeSha) throw new Error('GitHub did not name the commit of this branch.');

  const treeResp = await fetch(
    `https://api.github.com/repos/${ownerRepo.owner}/${ownerRepo.repo}/git/trees/${treeSha}?recursive=1`,
    { headers, signal: AbortSignal.timeout(60_000) },
  );
  if (!treeResp.ok) throw new Error(`GitHub could not list the files (HTTP ${treeResp.status}).`);
  const treeData = await treeResp.json() as {
    tree?: Array<{ path?: string; type?: string; size?: number; sha?: string }>;
    truncated?: boolean;
  };
  // shortcut: no folder-by-folder listing, add it if repositories this large must be scanned.
  if (treeData.truncated) throw new Error('GitHub cut the file list short because the repository is too large, so a scan would miss files.');

  const files = (treeData.tree ?? [])
    .filter((item) => item.type === 'blob')
    .map((item) => ({ path: item.path ?? '', size: item.size ?? 0, sha: item.sha ?? '' }));

  return { files, pinnedSha: commitSha };
}

interface CodeCommitCreds {
  region: string;
  authMethod: 'keys' | 'profile' | 'instance-role' | 'sso' | 'portal-sso';
  accessKeyId?: string;
  secretAccessKey?: string;
  profileName?: string;
}

async function findCodeCommitCreds(projectId: string, actorId: string): Promise<CodeCommitCreds | null> {
  interface AccRow { credentials_enc: string | null; region: string | null; auth_method: string; profile_name: string | null }
  const accounts = (await getAwsAccountsRepository().listByProject(projectId));
  for (const a of accounts) {
    const method = a.auth_method as CodeCommitCreds['authMethod'];
    const region = a.region ?? 'us-east-1';
    if (method === 'keys') {
      if (!a.credentials_enc) continue;
      try {
        const plain = decrypt(a.credentials_enc, config.secretKey);
        const creds = JSON.parse(plain) as Record<string, unknown>;
        if (typeof creds.accessKeyId === 'string' && typeof creds.secretAccessKey === 'string') {
          return { authMethod: 'keys', region, accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey };
        }
      } catch { /* skip */ }
    } else if (method === 'profile' && a.profile_name) {
      return { authMethod: 'profile', region, profileName: a.profile_name };
    } else if (method === 'instance-role') {
      return { authMethod: 'instance-role', region };
    } else if (method === 'sso') {
      return { authMethod: 'sso', region, profileName: a.profile_name ?? undefined };
    }
  }
  interface ConnRow { credentials_enc: string | null }
  const conns = (await getGitConnectionsRepository().listByProviderForUser('codecommit', actorId));
  for (const c of conns) {
    if (!c.credentials_enc) continue;
    try {
      const plain = decrypt(c.credentials_enc, config.secretKey);
      const creds = JSON.parse(plain) as Record<string, unknown>;
      const region = typeof creds.region === 'string' && creds.region ? creds.region : 'us-east-1';
      const mode = typeof creds.mode === 'string' ? creds.mode : 'keys';
      if (mode === 'keys' && typeof creds.accessKeyId === 'string' && typeof creds.secretAccessKey === 'string') {
        return { authMethod: 'keys', region, accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey };
      }
      if (mode === 'portal-sso') {
        return { authMethod: 'portal-sso', region };
      }
      if (mode === 'aws-account' && typeof creds.awsAccountId === 'string') {
        interface AccRow2 { credentials_enc: string | null; auth_method: string }
        const acc = ((await getAwsAccountsRepository().getById(creds.awsAccountId)) ?? undefined);
        if (acc?.auth_method === 'keys' && acc.credentials_enc) {
          try {
            const accPlain = decrypt(acc.credentials_enc, config.secretKey);
            const accCreds = JSON.parse(accPlain) as Record<string, unknown>;
            if (typeof accCreds.accessKeyId === 'string' && typeof accCreds.secretAccessKey === 'string') {
              return { authMethod: 'keys', region, accessKeyId: accCreds.accessKeyId, secretAccessKey: accCreds.secretAccessKey };
            }
          } catch { /* skip */ }
        }
        if (acc?.auth_method === 'instance-role') return { authMethod: 'instance-role', region };
      }
    } catch { /* skip */ }
  }
  return null;
}

function parseCodeCommitRepoName(url: string): string | null {
  const m = url.match(/\/repos\/([^/?#]+)/);
  return m ? m[1] : null;
}

async function makeCodeCommitClient(creds: CodeCommitCreds) {
  const { CodeCommitClient } = await import('@aws-sdk/client-codecommit');
  const base = { region: creds.region };
  if (creds.authMethod === 'keys' && creds.accessKeyId && creds.secretAccessKey) {
    return new CodeCommitClient({ ...base, credentials: { accessKeyId: creds.accessKeyId, secretAccessKey: creds.secretAccessKey } });
  }
  if (creds.authMethod === 'profile' && creds.profileName) {
    const { fromIni } = await import('@aws-sdk/credential-providers');
    return new CodeCommitClient({ ...base, credentials: fromIni({ profile: creds.profileName }) });
  }
  if (creds.authMethod === 'sso') {
    const { fromSSO } = await import('@aws-sdk/credential-providers');
    return new CodeCommitClient({ ...base, credentials: fromSSO({ profile: creds.profileName }) });
  }
  if (creds.authMethod === 'portal-sso') {
    const { getBedrockSsoCredentials } = await import('./bedrock-sso.ts');
    const c = await getBedrockSsoCredentials();
    return new CodeCommitClient({ ...base, credentials: { accessKeyId: c.accessKeyId, secretAccessKey: c.secretAccessKey, sessionToken: c.sessionToken } });
  }
  return new CodeCommitClient(base);
}

async function _fetchCodeCommitTree(
  repoUrl: string,
  ref: string,
  projectId: string,
  actorId: string,
): Promise<{ files: FileEntry[]; pinnedSha: string | null }> {
  const repoName = parseCodeCommitRepoName(repoUrl);
  const creds = repoName && await findCodeCommitCreds(projectId, actorId);
  if (!repoName || !creds) throw new Error('No AWS sign-in can read this CodeCommit repository.');

  const { GetBranchCommand, GetFolderCommand } = await import('@aws-sdk/client-codecommit');
  const client = await makeCodeCommitClient(creds);

  const branchResult = await client.send(new GetBranchCommand({ repositoryName: repoName, branchName: ref }));
  const commitId = branchResult.branch?.commitId;
  if (!commitId) throw new Error('CodeCommit did not name the commit of this branch.');

  // Recursively list files via GetFolder
  const files: FileEntry[] = [];
  const queue = [''];
  while (queue.length > 0) {
    const folder = queue.shift() ?? '';
    const result = await client.send(new GetFolderCommand({ repositoryName: repoName, commitSpecifier: commitId, folderPath: folder || '/' }));
    for (const f of result.files ?? []) {
      if (f.absolutePath) files.push({ path: f.absolutePath.replace(/^\//, ''), size: 0, sha: f.blobId ?? '' });
    }
    for (const sf of result.subFolders ?? []) {
      if (sf.absolutePath) queue.push(sf.absolutePath);
    }
  }

  return { files, pinnedSha: commitId };
}

// ── Bitbucket helpers ─────────────────────────────────────────────────────────

function parseBitbucketOwnerRepo(url: string): { workspace: string; repoSlug: string } | null {
  const m = url.match(/bitbucket\.org[/:]([^/]+)\/([^/]+?)(?:\.git)?(?:[/?#]|$)/);
  if (!m) return null;
  return { workspace: m[1], repoSlug: m[2] };
}

async function findBitbucketCreds(actorId: string): Promise<{ email: string; apiToken: string } | null> {
  interface ConnRow { credentials_enc: string | null }
  const conns = (await getGitConnectionsRepository().listByProviderForUser('bitbucket', actorId));
  for (const c of conns) {
    if (!c.credentials_enc) continue;
    try {
      const plain = decrypt(c.credentials_enc, config.secretKey);
      const creds = JSON.parse(plain) as Record<string, unknown>;
      if (typeof creds.email === 'string' && typeof creds.apiToken === 'string' && creds.apiToken) {
        return { email: creds.email, apiToken: creds.apiToken };
      }
    } catch { /* skip */ }
  }
  return null;
}

async function _fetchBitbucketTree(
  repoUrl: string,
  ref: string,
  actorId: string,
): Promise<{ files: FileEntry[]; pinnedSha: string | null }> {
  const ownerRepo = parseBitbucketOwnerRepo(repoUrl);
  const creds = ownerRepo && await findBitbucketCreds(actorId);
  if (!ownerRepo || !creds) throw new Error('No Bitbucket connection can read this repository.');

  const auth = 'Basic ' + Buffer.from(`${creds.email}:${creds.apiToken}`).toString('base64');
  const base = `https://api.bitbucket.org/2.0/repositories/${ownerRepo.workspace}/${ownerRepo.repoSlug}`;

  // Resolve branch → commit SHA
  const branchResp = await fetch(
    `${base}/refs/branches/${encodeURIComponent(ref)}`,
    { headers: { Authorization: auth, Accept: 'application/json' }, signal: AbortSignal.timeout(15_000) },
  );
  if (!branchResp.ok) throw new Error(`Bitbucket could not read the branch (HTTP ${branchResp.status}).`);
  const branchData = await branchResp.json() as { target?: { hash?: string } };
  const commitSha = branchData.target?.hash ?? null;
  if (!commitSha) throw new Error('Bitbucket did not name the commit of this branch.');

  // Recursively list all files
  const files: FileEntry[] = [];
  const dirQueue: string[] = [''];

  while (dirQueue.length > 0) {
    const dir = dirQueue.shift() ?? '';
    let nextUrl: string | null =
      `${base}/src/${commitSha}/${dir}?pagelen=100`;
    while (nextUrl) {
      const resp = await fetch(nextUrl, {
        headers: { Authorization: auth, Accept: 'application/json' },
        signal: AbortSignal.timeout(30_000),
      });
      if (!resp.ok) throw new Error(`Bitbucket could not list the files (HTTP ${resp.status}).`);
      const data = await resp.json() as {
        values?: Array<{ type?: string; path?: string; size?: number }>;
        next?: string;
      };
      for (const entry of data.values ?? []) {
        if (entry.type === 'commit_file') {
          files.push({ path: entry.path ?? '', size: entry.size ?? 0, sha: '' });
        } else if (entry.type === 'commit_directory') {
          dirQueue.push((entry.path ?? '') + '/');
        }
      }
      nextUrl = data.next ?? null;
    }
  }

  return { files, pinnedSha: commitSha };
}

async function _doFetchFileContent(
  repoId: string,
  filePath: string,
  sha: string,
  actorId: string,
  projectId: string,
  commit = '',
): Promise<string> {
  const repo = await getGitReposRepository().getById(repoId);
  // '' means an empty file, skipped on purpose. A file that cannot be read throws the reason: it was not reviewed.
  if (!repo) throw new Error('The repository of this scan no longer exists.');

  if (repo.provider === 'github') {
    const ownerRepo = parseGitHubOwnerRepo(repo.url);
    const token = await findGitHubToken(actorId);
    if (!ownerRepo || !token) throw new Error('No GitHub connection can read this repository.');
    // The blob of the pinned listing: any size the API serves, never the default branch's newer text.
    const resp = await fetch(
      `https://api.github.com/repos/${ownerRepo.owner}/${ownerRepo.repo}/git/blobs/${sha}`,
      { headers: { Authorization: `Bearer ${token}`, Accept: 'application/vnd.github+json', 'X-GitHub-Api-Version': '2022-11-28' }, signal: AbortSignal.timeout(15_000) },
    );
    if (!resp.ok) {
      // GitHub also answers 403 for rate limits and lost access, which a Resume gets past; a file over its limit it never will.
      const tooLarge = resp.status === 403 && (await resp.text()).includes('too_large');
      throw new Error(`GitHub could not return the file (HTTP ${resp.status}${tooLarge ? ', too_large' : ''}).`);
    }
    const data = await resp.json() as { content?: string; encoding?: string };
    if (data.encoding !== 'base64') throw new Error('GitHub returned the file without its content.');
    return Buffer.from((data.content ?? '').replace(/\n/g, ''), 'base64').toString('utf8');
  }

  if (repo.provider === 'codecommit') {
    const repoName = parseCodeCommitRepoName(repo.url);
    const creds = await findCodeCommitCreds(projectId, actorId);
    if (!repoName || !creds) throw new Error('No AWS sign-in can read this CodeCommit repository.');
    const { GetFileCommand } = await import('@aws-sdk/client-codecommit');
    const client = await makeCodeCommitClient(creds);
    const result = await client.send(new GetFileCommand({ repositoryName: repoName, commitSpecifier: commit, filePath: '/' + filePath }));
    if (result.fileContent) return Buffer.from(result.fileContent).toString('utf8');
    return '';
  }

  if (repo.provider === 'bitbucket') {
    const ownerRepo = parseBitbucketOwnerRepo(repo.url);
    const bbCreds = await findBitbucketCreds(actorId);
    if (!ownerRepo || !bbCreds) throw new Error('No Bitbucket connection can read this repository.');
    const resp = await fetch(
      `https://api.bitbucket.org/2.0/repositories/${ownerRepo.workspace}/${ownerRepo.repoSlug}/src/${commit}/${filePath.split('/').map(encodeURIComponent).join('/')}`,
      {
        headers: {
          Authorization: 'Basic ' + Buffer.from(`${bbCreds.email}:${bbCreds.apiToken}`).toString('base64'),
          Accept: 'text/plain',
        },
        signal: AbortSignal.timeout(15_000),
      },
    );
    if (!resp.ok) throw new Error(`Bitbucket could not return the file (HTTP ${resp.status}).`);
    return resp.text();
  }

  return '';
}

/** How much of one file the AI is given. */
const SCAN_FILE_CHARS = 60_000;

/** The reviewer's instructions and the file, as every provider is asked (the same for LiteLLM, Anthropic and a person's own engine). */
export function buildScanPrompts(filePath: string, fileContent: string, backgroundText: string): { system: string; user: string } {
  const system = [
    'You are a senior code reviewer. Review the provided code file and identify security vulnerabilities, bugs, and code quality issues.',
    'Return ONLY this JSON object: {"reviewed": true, "note": "", "findings": [{ file, line, severity, title, body }]}.',
    ' An empty findings array means you reviewed the file and found nothing. If you could not review the file, set "reviewed" to false.',
    ' Put any remark, or why you could not review the file, in note; write nothing outside the object.',
    'severity must be one of: critical, high, medium, low, info.',
    backgroundText ? `\n\nBackground context:\n${backgroundText.slice(0, 12000)}` : '',
  ].join('');
  const user = `Review this file: ${filePath}\n\n\`\`\`\n${fileContent.slice(0, SCAN_FILE_CHARS)}\n\`\`\`\n\nReturn the JSON object only.`;
  return { system, user };
}

/**
 * Review one file with the person's own sign-in (Claude, Kiro or their ChatGPT account) and the model they chose, the way a
 * session would, instead of the portal's LiteLLM or Anthropic setting. The engines report no token counts for a one-shot call, so
 * the usage is estimated from the text.
 */
async function _doEngineReview(
  fileContent: string,
  filePath: string,
  backgroundText: string,
  opts: { userId: string; credentialId: string | null; model: string | null },
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const { system, user } = buildScanPrompts(filePath, fileContent, backgroundText);
  const { callTextModel } = await import('./testing/model-provider.ts');
  const text = await callTextModel(system, user, { createdBy: opts.userId, credentialId: opts.credentialId, model: opts.model, maxTokens: 4096 });
  return { text, inputTokens: Math.ceil((system.length + user.length) / CHARS_PER_TOKEN), outputTokens: Math.ceil(text.length / CHARS_PER_TOKEN) };
}

/** Call LiteLLM-compatible OpenAI chat API; returns text and real token counts. */
async function _doLiteLLMReview(
  fileContent: string,
  filePath: string,
  backgroundText: string,
  liteLLM: { baseUrl: string; keyEnc: string; model: string },
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const apiKey = liteLLM.keyEnc ? decrypt(liteLLM.keyEnc, config.secretKey) : '';
  const { system: systemPrompt, user: userPrompt } = buildScanPrompts(filePath, fileContent, backgroundText);

  const resp = await fetch(`${liteLLM.baseUrl}/chat/completions`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      ...(apiKey ? { Authorization: `Bearer ${apiKey}` } : {}),
    },
    body: JSON.stringify({
      model: liteLLM.model,
      messages: [
        { role: 'system', content: systemPrompt },
        { role: 'user', content: userPrompt },
      ],
    }),
    signal: AbortSignal.timeout(90_000),
  });

  if (!resp.ok) throw new Error(`LiteLLM API error: ${resp.status} ${resp.statusText}`);
  const data = await resp.json() as {
    choices?: Array<{ message?: { content?: string } }>;
    usage?: { prompt_tokens?: number; completion_tokens?: number };
  };
  return {
    text: data.choices?.[0]?.message?.content ?? '',
    inputTokens: data.usage?.prompt_tokens ?? 0,
    outputTokens: data.usage?.completion_tokens ?? 0,
  };
}

/** Call the Anthropic Messages API directly; returns text and real token counts. */
async function _doAnthropicReview(
  fileContent: string,
  filePath: string,
  backgroundText: string,
  opts: { apiKey: string; model: string; baseUrl?: string },
): Promise<{ text: string; inputTokens: number; outputTokens: number }> {
  const { system: systemPrompt, user: userPrompt } = buildScanPrompts(filePath, fileContent, backgroundText);

  const base = (opts.baseUrl ?? 'https://api.anthropic.com').replace(/\/$/, '');
  const resp = await fetch(`${base}/v1/messages`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'x-api-key': opts.apiKey,
      'anthropic-version': '2023-06-01',
    },
    body: JSON.stringify({
      model: opts.model,
      max_tokens: 4096,
      system: systemPrompt,
      messages: [{ role: 'user', content: userPrompt }],
    }),
    signal: AbortSignal.timeout(90_000),
  });

  if (!resp.ok) {
    const body = await resp.json().catch(() => ({})) as Record<string, unknown>;
    const msg = (body as { error?: { message?: string } }).error?.message ?? resp.statusText;
    throw new Error(`Anthropic API error: ${msg}`);
  }

  const data = await resp.json() as {
    content?: Array<{ type: string; text?: string }>;
    usage?: { input_tokens?: number; output_tokens?: number };
  };

  return {
    text: (data.content ?? []).filter((b) => b.type === 'text').map((b) => b.text ?? '').join(''),
    inputTokens: data.usage?.input_tokens ?? 0,
    outputTokens: data.usage?.output_tokens ?? 0,
  };
}

// ── Mockable providers ────────────────────────────────────────────────────────

/**
 * Override these in tests to avoid real network calls.
 */
export const _scanProviders = {
  fetchFileTree: _doFetchFileTree as (
    repoId: string,
    branch: string | null,
    actorId: string,
    projectId: string,
  ) => Promise<{ files: FileEntry[]; pinnedSha: string | null }>,

  fetchFileContent: _doFetchFileContent as (
    repoId: string,
    filePath: string,
    sha: string,
    actorId: string,
    projectId: string,
    commit?: string,
  ) => Promise<string>,

  liteLLMReview: _doLiteLLMReview as (
    fileContent: string,
    filePath: string,
    backgroundText: string,
    liteLLM: { baseUrl: string; keyEnc: string; model: string },
  ) => Promise<{ text: string; inputTokens: number; outputTokens: number }>,

  engineReview: _doEngineReview as (
    fileContent: string,
    filePath: string,
    backgroundText: string,
    opts: { userId: string; credentialId: string | null; model: string | null },
  ) => Promise<{ text: string; inputTokens: number; outputTokens: number }>,

  anthropicReview: _doAnthropicReview as (
    fileContent: string,
    filePath: string,
    backgroundText: string,
    opts: { apiKey: string; model: string; baseUrl?: string },
  ) => Promise<{ text: string; inputTokens: number; outputTokens: number }>,
};

// ── Background document resolution ───────────────────────────────────────────

async function resolveBackgroundText(
  docIds: string[],
  projectId: string,
): Promise<string> {
  if (docIds.length === 0) return '';

  const parts: string[] = [];
  let totalBytes = 0;

  for (const docId of docIds) {
    const file = await getVaultFilesRepository().getByIdForProject(docId, projectId);
    if (!file) continue;
    const fileSize = file.size_bytes ?? 0;
    if (totalBytes + fileSize > MAX_BACKGROUND_BYTES) break;
    totalBytes += fileSize;

    const fullPath = path.join(config.dataDir, file.path);
    if (!fs.existsSync(fullPath)) continue;

    try {
      const md = await convertToMarkdown(fullPath, file.mime_type ?? '');
      parts.push(`## Background: ${file.name}\n\n${md}`);
    } catch {
      // skip unconvertible docs
    }
  }

  return parts.join('\n\n---\n\n');
}

// ── Provider resolution helpers ───────────────────────────────────────────────

type ScanProviderName = 'litellm' | 'anthropic' | 'bedrock' | 'engine';

/**
 * A scan reviewed with the person's own engine keeps `provider_id` = "engine:<sign-in id>" ("engine:" alone: their default
 * sign-in; "engine:codex-account": their ChatGPT account). The sign-in is checked when the scan is created.
 */
export const ENGINE_PROVIDER_PREFIX = 'engine:';
export function engineCredentialOf(providerId: string | null): string | null {
  return providerId?.startsWith(ENGINE_PROVIDER_PREFIX) ? providerId.slice(ENGINE_PROVIDER_PREFIX.length) || null : null;
}

/**
 * Determine which provider to use for a scan, given the scan's explicit
 * provider_id override and the portal's current provider settings.
 * Returns the resolved provider name, or null if no provider is configured.
 */
function resolveScanProvider(
  scanProviderId: string | null,
): ScanProviderName | null {
  // Explicit override wins
  if (scanProviderId?.startsWith(ENGINE_PROVIDER_PREFIX)) return 'engine';
  if (scanProviderId === 'litellm') return 'litellm';
  if (scanProviderId === 'anthropic') return 'anthropic';
  if (scanProviderId === 'bedrock') return 'bedrock';

  // Fall back to portal settings
  const settings = getSettings();
  const mode = settings.provider.mode;

  if (mode === 'litellm') {
    return settings.litellm.baseUrl ? 'litellm' : null;
  }
  if (mode === 'anthropic') {
    return settings.provider.hasKey ? 'anthropic' : null;
  }
  if (mode === 'bedrock') return 'bedrock';

  return null; // demo, kiro — no review provider
}

/** Resolve the Anthropic API key from portal settings. */
function getAnthropicKeyForScan(): string {
  const settings = getSettings();
  if (!settings.provider.anthropicKeyEnc) return '';
  try { return decrypt(settings.provider.anthropicKeyEnc, config.secretKey); }
  catch { return ''; }
}

async function runEstimation(scanId: string): Promise<void> {
  const scan = (await getScansRepository().getById(scanId)) as unknown as Scan | null;
  if (!scan || scan.status !== 'estimating') return;

  try {
    const includePats = parsePatterns(scan.include_paths);
    const excludePats = parsePatterns(scan.exclude_paths);
    const actorId = scan.created_by ?? '';
    const projectId = scan.project_id ?? '';
    const repoId = scan.repo_id ?? '';

    const { files, pinnedSha } = await _scanProviders.fetchFileTree(repoId, scan.branch, actorId, projectId);

    const filtered = files.filter((f) => matchesFilters(f.path, includePats, excludePats));
    const excluded = files.length - filtered.length;
    const totalBytes = filtered.reduce((sum, f) => sum + f.size, 0);
    const estimatedTokens = filtered.reduce(
      (sum, f) => sum + Math.ceil(f.size / CHARS_PER_TOKEN) + TOKEN_OVERHEAD_PER_FILE,
      0,
    );

    const rateCard = getRateCardForScan();
    const M = 1_000_000;
    const estimatedCostUsd = (estimatedTokens / M) * (rateCard.inputUsd + rateCard.outputUsd * 0.3);
    const estimatedMinutes = (filtered.length * SECONDS_PER_FILE) / 60;

    // Pre-populate the file list before the estimate is shown as ready, so a confirmed scan finds it.
    if (filtered.length > 0) {
      const ts = now();
      const existing = new Set(
        (await getScansRepository().listFiles(scanId)).map((r) => r.file_path),
      );
      for (const f of filtered) {
        if (existing.has(f.path)) continue;
        await getScansRepository().createFile({
          id: newId('sf_'),
          scan_id: scanId,
          file_path: f.path,
          file_sha: f.sha,
          file_size: f.size,
          status: 'pending',
          tokens_used: 0,
          done_at: null,
        });
      }
      await getScansRepository().update(scanId, { files_total: filtered.length });
    }

    {
      const current = await getScansRepository().getById(scanId);
      if (current?.status === 'estimating') {
        await getScansRepository().update(scanId, {
          status: 'estimate_ready',
          pinned_sha: pinnedSha,
          estimated_files: filtered.length,
          estimated_bytes: totalBytes,
          estimated_tokens: estimatedTokens,
          estimated_cost_usd: estimatedCostUsd,
          estimated_minutes: estimatedMinutes,
          summary: excluded ? `${excluded} ${excluded === 1 ? 'file was' : 'files were'} left out by the include and exclude paths.` : null,
        });
      }
    }
  } catch (e: unknown) {
    const msg = scrubSecrets(e instanceof Error ? e.message : String(e));
    await getScansRepository().update(scanId, { status: 'failed', fail_reason: `Estimation failed: ${msg.slice(0, 500)}` });
  }
}

// ── Scan runner ───────────────────────────────────────────────────────────────

async function runScan(scanId: string): Promise<void> {
  const scan = (await getScansRepository().getById(scanId)) as unknown as Scan | null;
  if (!scan) return;
  if (!['queued', 'fetching', 'reviewing'].includes(scan.status)) return;

  await getScansRepository().update(scanId, { status: 'fetching', started_at: scan.started_at ?? now() });

  const actorId = scan.created_by ?? '';
  const projectId = scan.project_id ?? '';
  const repoId = scan.repo_id ?? '';
  const budgetTokens = scan.budget_tokens ?? Infinity;

  // Ensure we have a linked p10_review to store findings in
  let reviewId = scan.review_id;
  if (!reviewId) {
    reviewId = generateId();
    const ts = now();
    await getReviewsRepository().create({
      id: reviewId,
      project_id: projectId,
      base_ref: scan.pinned_sha ?? scan.branch ?? 'HEAD',
      head_ref: scan.branch ?? 'HEAD',
      pr_number: null,
      repo_id: repoId,
      status: 'running',
      post_mode: 'draft',
      from_loop: null,
      workflow_id: null,
      min_severity: 'medium',
      summary: null,
      raw_output: null,
      created_by: actorId,
      created_at: ts,
      parent_review_id: null,
      source_sha: scan.pinned_sha,
      dest_sha: null,
      head_commit_sha: scan.pinned_sha,
      provider_id: scan.provider_id,
      model_id: scan.model_id,
      jira_context: '{}',
      run_log: '[]',
      input_tokens: 0,
      cache_write_tokens: 0,
      cache_read_tokens: 0,
      output_tokens: 0,
      llm_requests: 0,
      retry_count: 0,
      tool_calls: 0,
      files_reviewed: 0,
      duration_ms: null,
      started_at: ts,
      merged_at: null,
      merged_by: null,
      scan_id: scanId,
    });
    await getScansRepository().update(scanId, { review_id: reviewId });
  } else {
    const linked = await getReviewsRepository().getById(reviewId);
    if (linked && linked.status !== 'running') await getReviewsRepository().update(reviewId, { status: 'running' });
  }

  // Resolve background documents
  const docIds = parseJson<string[]>(scan.background_doc_ids, []);
  const backgroundText = await resolveBackgroundText(docIds, projectId);

  // Determine provider — must be resolved before processing files
  const providerName = resolveScanProvider(scan.provider_id);
  const liteLLMCfg = getLiteLLMSettings();
  const anthropicKey = getAnthropicKeyForScan();
  const anthropicModel = scan.model_id ?? (getSettings().defaultModel || 'claude-sonnet-4-5');
  const anthropicBaseUrl = getSettings().headroomProxyUrl || undefined;

  await getScansRepository().update(scanId, { status: 'reviewing' });

  // Process pending files
  const pendingFiles = (await getScansRepository().listFiles(scanId))
    .filter((f) => f.status === 'pending')
    .sort((a, b) => a.file_path.localeCompare(b.file_path))
    .map((f) => ({ id: f.id, file_path: f.file_path, file_sha: f.file_sha ?? null, file_size: f.file_size ?? null }));

  let tokensUsed = scan.tokens_used ?? 0;
  let filesDone = scan.files_done ?? 0;
  let budgetExhausted = false;
  let rawOutputAccumulator = '';
  // Files an error kept from review. They stay pending, so Resume tries them again.
  let notReviewed = 0;
  // Files the provider will not hand over at all: Resume cannot read them.
  const refused: string[] = [];
  let firstError = '';
  const failedFile = (e: unknown) => {
    notReviewed++;
    firstError ||= scrubSecrets(e instanceof Error ? e.message : String(e)).slice(0, 300);
  };

  for (const file of pendingFiles) {
    // Re-read current token usage
    const current = await getScansRepository().getById(scanId);
    if (!current || current.status === 'failed') return;

    tokensUsed = current.tokens_used;
    const effectiveBudget = current.budget_tokens ?? Infinity;

    if (tokensUsed >= effectiveBudget) {
      budgetExhausted = true;
      break;
    }

    let fileContent: string;
    try {
      if (!scan.pinned_sha) throw new Error('This scan has no pinned commit. Start a new scan.');
      fileContent = await _scanProviders.fetchFileContent(repoId, file.file_path, file.file_sha ?? '', actorId, projectId, scan.pinned_sha);
    } catch (e) {
      const err = e as { message?: string; name?: string };
      if (/too_large|HTTP 413\b/.test(err.message ?? '') || err.name === 'FileTooLargeException') refused.push(file.file_path);
      failedFile(e);
      continue;
    }

    // Empty and binary files are skipped on purpose.
    if (!fileContent.trim() || fileContent.includes('\0')) {
      await getScansRepository().updateFile(file.id, { status: 'skipped', done_at: now() });
      continue;
    }

    const estimatedFileTokens = Math.ceil(fileContent.length / CHARS_PER_TOKEN) + TOKEN_OVERHEAD_PER_FILE;
    if (tokensUsed + estimatedFileTokens > effectiveBudget) {
      budgetExhausted = true;
      break;
    }

    let reviewText = '';
    let fileTokens = estimatedFileTokens;

    try {
      if (providerName === 'engine') {
        const result = await _scanProviders.engineReview(fileContent, file.file_path, backgroundText, {
          userId: actorId, credentialId: engineCredentialOf(scan.provider_id), model: scan.model_id,
        });
        reviewText = result.text;
        fileTokens = (result.inputTokens + result.outputTokens) || estimatedFileTokens;
      } else if (providerName === 'litellm') {
        const result = await _scanProviders.liteLLMReview(fileContent, file.file_path, backgroundText, liteLLMCfg);
        reviewText = result.text;
        fileTokens = (result.inputTokens + result.outputTokens) || estimatedFileTokens;
      } else if (providerName === 'anthropic') {
        const result = await _scanProviders.anthropicReview(fileContent, file.file_path, backgroundText, {
          apiKey: anthropicKey,
          model: anthropicModel,
          baseUrl: anthropicBaseUrl,
        });
        reviewText = result.text;
        fileTokens = (result.inputTokens + result.outputTokens) || estimatedFileTokens;
      } else if (providerName === 'bedrock') {
        // Bedrock: route through LiteLLM if a gateway is configured
        if (liteLLMCfg.baseUrl) {
          const result = await _scanProviders.liteLLMReview(fileContent, file.file_path, backgroundText, liteLLMCfg);
          reviewText = result.text;
          fileTokens = (result.inputTokens + result.outputTokens) || estimatedFileTokens;
        } else {
          throw new Error('Branch scans on Amazon Bedrock need a LiteLLM gateway. Scan with your own sign-in, or ask an admin to set up the gateway.');
        }
      } else {
        throw new Error('No AI provider is set up for this scan. Add a sign-in in My sign-ins › AI engines, or ask an admin to set up the portal provider.');
      }
      // The reply was paid for, whatever it turns out to hold.
      tokensUsed += fileTokens;
      await getScansRepository().update(scanId, { tokens_used: tokensUsed });

      // Findings are read per file: read all at once, only the first file's list is found.
      const { reported } = await processReviewReport(reviewId, undefined, reviewText);
      if (!reported) throw new Error('The AI reply held no list of findings.');
    } catch (e) {
      // The reply is kept with the review, so a person can read what the AI said.
      if (reviewText) rawOutputAccumulator += `\n\n<!-- file: ${file.file_path} (not reviewed) -->\n${scrubSecrets(reviewText).slice(0, 20_000)}`;
      failedFile(e);
      continue;
    }

    rawOutputAccumulator += `\n\n<!-- file: ${file.file_path} -->\n${reviewText}`;
    filesDone++;

    if (fileContent.length > SCAN_FILE_CHARS) {
      const note = (await getReviewsRepository().getById(reviewId))?.summary;
      await getReviewsRepository().update(reviewId, {
        summary: note ? `${note}, ${file.file_path}` : `Read only in part (the first ${SCAN_FILE_CHARS.toLocaleString('en-US')} characters): ${file.file_path}`,
      });
    }

    await getScansRepository().updateFile(file.id, { status: 'done', tokens_used: fileTokens, done_at: now() });
    await getScansRepository().update(scanId, { files_done: filesDone });
  }

  // Keep the replies with the linked review record
  if (rawOutputAccumulator && reviewId) {
    const target = await getReviewsRepository().getById(reviewId);
    await getReviewsRepository().update(reviewId, {
      raw_output: `${target?.raw_output ?? ''}${rawOutputAccumulator}`,
      files_reviewed: filesDone,
    });
  }

  // A scan with a file left unreviewed by an error is Failed, so its review gives no merge verdict.
  const exclude = refused.length ? ` Start a new scan that excludes ${refused.slice(0, 5).join(', ')}; Resume alone will not read ${refused.length === 1 ? 'it' : 'them'}.` : '';
  const failReason = notReviewed
    ? `${notReviewed} ${notReviewed === 1 ? 'file was' : 'files were'} not reviewed: ${firstError}${exclude}`
    : budgetExhausted ? 'budget_exhausted'
      : filesDone ? null : 'No file had text to review.';
  const finalStatus = failReason ? 'failed' : 'completed';

  await getScansRepository().update(scanId, { status: finalStatus, fail_reason: failReason, completed_at: now() });

  if (reviewId) {
    await getReviewsRepository().update(reviewId, { status: finalStatus === 'failed' ? 'failed' : 'done' });
  }
}

// ── Access helpers ────────────────────────────────────────────────────────────

function hasTokenScope(req: PortalRequest, scope: string): boolean {
  if (!req.authViaToken) return true;
  return (req.tokenScopes ?? []).includes(scope);
}

async function requireProjectAccess(req: PortalRequest, res: PortalResponse, projectId: string): Promise<boolean> {
  if (!req.user) { sendJson(res, 401, { error: 'Sign in to continue' }); return false; }
  const project = await getProjectRow(projectId);
  if (!project) { sendJson(res, 404, { error: 'Project not found' }); return false; }
  if (req.user.is_admin) return true;
  const member = await getMemberRow(projectId, req.user.id);
  if (!member) { sendJson(res, 404, { error: 'Project not found' }); return false; }
  if (await refuseViewer(req, res, projectId)) return false;
  return true;
}

function requireAdmin(req: PortalRequest, res: PortalResponse): boolean {
  if (!req.user?.is_admin) { sendJson(res, 403, { error: 'Admin access required' }); return false; }
  return true;
}

// ── Route registration ────────────────────────────────────────────────────────

export function registerScanRoutes(): void {
  registerBackgroundJob('scan-estimate', async (a) => { await runEstimation(String(a.id)); });
  registerBackgroundJob('scan-run', async (a) => { await runScan(String(a.id)); });

  // ── GET /api/scans/allowlist ──────────────────────────────────────────────
  router.get('/api/scans/allowlist', requireAuth((req: PortalRequest, res: PortalResponse): void => {
    if (!requireAdmin(req, res)) return;
    sendJson(res, 200, { users: getFullScanUsers() });
  }));

  // ── PUT /api/scans/allowlist ──────────────────────────────────────────────
  router.put('/api/scans/allowlist', requireAuth(async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!requireAdmin(req, res)) return;
    const body = req.body as Record<string, unknown>;
    const users = body.users;
    if (!Array.isArray(users)) {
      sendJson(res, 400, { error: 'users must be an array of user IDs' });
      return;
    }
    const ids = users.map((u) => String(u)).filter(Boolean);
    await setFullScanUsers(ids);
    appendAudit(getDb(), req.user!.id, 'scan.allowlist.update', 'scan:allowlist', { count: ids.length }, req.ip);
    sendJson(res, 200, { users: ids });
  }));

  // ── GET /api/settings/bedrock-cross-account-policy ────────────────────────
  router.get('/api/settings/bedrock-cross-account-policy', requireAuth((req: PortalRequest, res: PortalResponse): void => {
    if (!requireAdmin(req, res)) return;

    // Try to determine the portal's runtime role ARN.
    // In ECS/EC2 with IMDS it may be available in the environment.
    const runtimeRoleArn =
      process.env.PORTAL_ROLE_ARN ??
      process.env.AWS_ROLE_ARN ??
      '<!-- PLACEHOLDER: Set PORTAL_ROLE_ARN env var to the portal\'s IAM role ARN -->';

    const isPlaceholder = runtimeRoleArn.startsWith('<!--');

    const trustPolicy = {
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'AllowPortalToAssumeRole',
          Effect: 'Allow',
          Principal: { AWS: runtimeRoleArn },
          Action: 'sts:AssumeRole',
        },
      ],
    };

    const bedrockRegion = getSetting(getDb(), 'bedrock.region') ?? 'us-east-1';
    const accountId = process.env.AWS_ACCOUNT_ID ?? '*';

    const permissionsPolicy = {
      Version: '2012-10-17',
      Statement: [
        {
          Sid: 'AllowBedrockInvoke',
          Effect: 'Allow',
          Action: [
            'bedrock:InvokeModel',
            'bedrock:InvokeModelWithResponseStream',
          ],
          Resource: [
            `arn:aws:bedrock:${bedrockRegion}::foundation-model/*`,
            `arn:aws:bedrock:${bedrockRegion}:${accountId}:inference-profile/*`,
          ],
        },
      ],
    };

    sendJson(res, 200, {
      trustPolicy,
      permissionsPolicy,
      principalArn: runtimeRoleArn,
      isPrincipalPlaceholder: isPlaceholder,
      hint: isPlaceholder
        ? 'Set the PORTAL_ROLE_ARN environment variable to the ARN of the IAM role running this portal.'
        : null,
    });
  }));

  // ── GET /api/projects/:id/scans ───────────────────────────────────────────
  router.get('/api/projects/:id/scans', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const q = req.query;
    const runBy = q.get('runBy') ?? 'everyone';
    const status = q.get('status');
    const repoId = q.get('repository');
    const dateFrom = q.get('dateFrom');
    const dateTo = q.get('dateTo');
    const search = q.get('q');
    const page = Math.max(1, parseInt(q.get('page') ?? '1', 10));
    const limit = Math.min(100, Math.max(1, parseInt(q.get('limit') ?? '20', 10)));
    const offset = (page - 1) * limit;

    const conditions: string[] = ['s.project_id = ?'];
    const params: (string | number | null)[] = [req.params.id];

    if (runBy === 'me') {
      conditions.push('s.created_by = ?');
      params.push(req.user!.id);
    } else if (runBy !== 'everyone') {
      conditions.push('s.created_by = ?');
      params.push(runBy);
    }

    if (status) {
      conditions.push('s.status = ?');
      params.push(status);
    }

    if (repoId) {
      conditions.push('s.repo_id = ?');
      params.push(repoId);
    }

    if (dateFrom) {
      conditions.push('s.created_at >= ?');
      params.push(dateFrom);
    }

    if (dateTo) {
      conditions.push('s.created_at <= ?');
      params.push(dateTo);
    }

    if (search) {
      conditions.push("(s.branch LIKE ? OR s.include_paths LIKE ?)");
      params.push(`%${search}%`, `%${search}%`);
    }

    const all = (await getScansRepository().listByProject(req.params.id, { limit: 100000, offset: 0 })).items;
    const needle = search ? search.toLowerCase() : '';
    const matching = all.filter((x) => {
      if (runBy === 'me') { if (x.created_by !== req.user!.id) return false; }
      else if (runBy !== 'everyone' && x.created_by !== runBy) return false;
      if (status && x.status !== status) return false;
      if (repoId && x.repo_id !== repoId) return false;
      if (dateFrom && x.created_at < dateFrom) return false;
      if (dateTo && x.created_at > dateTo) return false;
      if (needle && !`${x.branch ?? ''}\n${x.include_paths ?? ''}`.toLowerCase().includes(needle)) return false;
      return true;
    }).sort((x, y) => y.created_at.localeCompare(x.created_at));
    const total = matching.length;
    const scans = matching.slice(offset, offset + limit);

    sendJson(res, 200, { scans, total, page, limit });
  });

  // ── POST /api/projects/:id/scans ──────────────────────────────────────────
  router.post('/api/projects/:id/scans', requireAuth(async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!hasTokenScope(req, 'review')) { sendJson(res, 403, { error: 'review scope required' }); return; }
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    if (!canRunScans(req.user!.id, Boolean(req.user!.is_admin))) {
      sendJson(res, 403, {
        error: 'Branch scans are restricted. Ask an admin to add you to the scan allowlist.',
        reason: 'not_in_allowlist',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;

    const repoId = body.repoId != null ? String(body.repoId) : null;
    if (!repoId) {
      sendJson(res, 400, { error: 'repoId is required' });
      return;
    }

    const repo = await getGitReposRepository().getByIdForProject(repoId, req.params.id);
    if (!repo) {
      sendJson(res, 400, { error: 'Repository not found in this project' });
      return;
    }

    const branch = body.branch != null ? String(body.branch).trim() || null : null;

    // Parse include/exclude paths
    const rawInclude = body.includePaths;
    const rawExclude = body.excludePaths;
    const includePats = parsePatterns(
      Array.isArray(rawInclude)
        ? JSON.stringify(rawInclude)
        : typeof rawInclude === 'string'
        ? rawInclude
        : '[]',
    );
    const excludePats = parsePatterns(
      Array.isArray(rawExclude)
        ? JSON.stringify(rawExclude)
        : typeof rawExclude === 'string'
        ? rawExclude
        : '[]',
    );

    const backgroundDocIds = Array.isArray(body.backgroundDocIds)
      ? (body.backgroundDocIds as unknown[]).map((x) => String(x))
      : [];

    const modelRole = body.modelRole != null ? String(body.modelRole).slice(0, 500) : null;
    let providerId = body.providerId != null ? String(body.providerId).slice(0, 100) : null;
    let modelId = body.modelId != null ? String(body.modelId).slice(0, 200) : null;
    // The person's own sign-in and model, as for a session: the portal's LiteLLM or Anthropic setting is then not used.
    const chosenCredential = typeof body.credentialId === 'string' ? body.credentialId.trim() : '';
    if (chosenCredential) {
      const { resolveCreateAi } = await import('./create-ai.ts');
      const ai = await resolveCreateAi(req.user!.id, { credentialId: chosenCredential, model: body.model });
      providerId = `${ENGINE_PROVIDER_PREFIX}${chosenCredential}`.slice(0, 100);
      modelId = ai.model || null;
    }

    const id = generateId();
    const ts = now();

    const scan = await getScansRepository().create({
      id, project_id: req.params.id, repo_id: repoId, branch,
      pinned_sha: null, include_paths: JSON.stringify(includePats),
      exclude_paths: JSON.stringify(excludePats), background_doc_ids: JSON.stringify(backgroundDocIds),
      model_role: modelRole, provider_id: providerId, model_id: modelId,
      status: 'estimating', fail_reason: null, budget_tokens: null,
      estimated_files: null, estimated_bytes: null, estimated_tokens: null,
      estimated_cost_usd: null, estimated_minutes: null,
      files_total: 0, files_done: 0, tokens_used: 0, cost_usd: 0,
      input_tokens: 0, output_tokens: 0, summary: null, review_id: null,
      created_by: req.user!.id, created_at: ts, started_at: null,
      completed_at: null, workflow_id: null,
    });

    appendAudit(getDb(), req.user!.id, 'scan.create', `scan:${id}`, { projectId: req.params.id, repoId, branch }, req.ip);

    // Start estimation in the background (before replying: on Lambda the instance freezes after the reply).
    await runInBackground('scan-estimate', { id });

    sendJson(res, 201, { scan });
  }));

  // ── GET /api/projects/:id/scans/:sid ──────────────────────────────────────
  router.get('/api/projects/:id/scans/:sid', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const scan = await getScansRepository().getByIdForProject(req.params.sid, req.params.id);
    if (!scan) { sendJson(res, 404, { error: 'Scan not found' }); return; }

    const rateCard = getRateCardForScan();
    const fakeCostInput = { input_tokens: scan.tokens_used ?? 0, cache_write_tokens: 0, cache_read_tokens: 0, output_tokens: 0 };
    const { estimatedUsd } = computeCost(fakeCostInput, rateCard);

    const skippedFiles = (await getScansRepository().listFiles(scan.id)).filter((f) => f.status === 'skipped').length;
    const partialNote = scan.review_id ? (await getReviewsRepository().getById(scan.review_id))?.summary ?? null : null;
    sendJson(res, 200, {
      scan: { ...scan, estimatedRunUsd: estimatedUsd, skippedFiles, partialNote },
    });
  });

  // ── DELETE /api/projects/:id/scans/:sid ───────────────────────────────────
  router.delete('/api/projects/:id/scans/:sid', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const scan = await getScansRepository().getByIdForProject(req.params.sid, req.params.id);
    if (!scan) { sendJson(res, 404, { error: 'Scan not found' }); return; }

    if (scan.status === 'fetching' || scan.status === 'reviewing') {
      sendJson(res, 400, { error: 'Cannot delete a running scan. Wait for it to finish.' });
      return;
    }

    await getScansRepository().delete(scan.id, req.params.id);
    sendJson(res, 200, { ok: true });
  });

  // ── GET /api/projects/:id/scans/:sid/files ────────────────────────────────
  router.get('/api/projects/:id/scans/:sid/files', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const scan = await getScansRepository().getByIdForProject(req.params.sid, req.params.id);
    if (!scan) { sendJson(res, 404, { error: 'Scan not found' }); return; }

    const files = await getScansRepository().listFiles(scan.id);
    sendJson(res, 200, { files });
  });

  // ── POST /api/projects/:id/scans/:sid/confirm ─────────────────────────────
  router.post('/api/projects/:id/scans/:sid/confirm', requireAuth(async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!hasTokenScope(req, 'review')) { sendJson(res, 403, { error: 'review scope required' }); return; }
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    if (!canRunScans(req.user!.id, Boolean(req.user!.is_admin))) {
      sendJson(res, 403, {
        error: 'Branch scans are restricted. Ask an admin to add you to the scan allowlist.',
        reason: 'not_in_allowlist',
      });
      return;
    }

    const scan = await getScansRepository().getByIdForProject(req.params.sid, req.params.id);
    if (!scan) { sendJson(res, 404, { error: 'Scan not found' }); return; }

    if (scan.status !== 'estimate_ready') {
      sendJson(res, 400, { error: `Cannot confirm: scan is in state '${scan.status}', expected 'estimate_ready'` });
      return;
    }

    if (!scan.estimated_files) {
      sendJson(res, 400, { error: 'There is nothing to scan: the branch has no files that match the include and exclude paths.' });
      return;
    }

    // F9: Fail early if no review provider is configured — don't queue a scan
    // that will silently produce no findings.
    let effectiveProvider = resolveScanProvider(scan.provider_id);
    if (!effectiveProvider && scan.created_by) {
      // No portal provider for scans: the creator's own sign-in (their default Claude, else Kiro) reviews instead.
      const { pickTextEngine } = await import('./testing/model-provider.ts');
      if (await pickTextEngine(scan.created_by, null).catch(() => null)) {
        await getScansRepository().update(scan.id, { provider_id: ENGINE_PROVIDER_PREFIX });
        effectiveProvider = 'engine';
      }
    }
    if (!effectiveProvider) {
      const mode = getSettings().provider.mode;
      sendJson(res, 400, {
        error: `No review provider is configured for scans. The current portal provider ("${mode}") does not support code review. Add your own Claude, Kiro or Codex sign-in (My sign-ins › AI engines), or configure Anthropic, Bedrock or LiteLLM in Settings › Provider.`,
        reason: 'no_provider',
      });
      return;
    }

    const body = req.body as Record<string, unknown>;
    const budgetTokens = Number(body.budgetTokens);
    if (!Number.isFinite(budgetTokens) || budgetTokens <= 0) {
      sendJson(res, 400, { error: 'budgetTokens must be a positive number' });
      return;
    }

    await getScansRepository().update(scan.id, { status: 'queued', budget_tokens: Math.round(budgetTokens) });

    appendAudit(getDb(), req.user!.id, 'scan.confirm', `scan:${scan.id}`, { budgetTokens }, req.ip);

    await runInBackground('scan-run', { id: scan.id });

    const updated = await getScansRepository().getById(scan.id);
    sendJson(res, 200, { scan: updated });
  }));

  // ── POST /api/projects/:id/scans/:sid/resume ──────────────────────────────
  router.post('/api/projects/:id/scans/:sid/resume', requireAuth(async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!hasTokenScope(req, 'review')) { sendJson(res, 403, { error: 'review scope required' }); return; }
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    if (!canRunScans(req.user!.id, Boolean(req.user!.is_admin))) {
      sendJson(res, 403, {
        error: 'Branch scans are restricted. Ask an admin to add you to the scan allowlist.',
        reason: 'not_in_allowlist',
      });
      return;
    }

    const scan = await getScansRepository().getByIdForProject(req.params.sid, req.params.id);
    if (!scan) { sendJson(res, 404, { error: 'Scan not found' }); return; }

    if (!['failed', 'completed'].includes(scan.status)) {
      sendJson(res, 400, { error: `Cannot resume: scan is in state '${scan.status}'` });
      return;
    }

    const body = req.body as Record<string, unknown>;

    let newBudget = scan.budget_tokens;
    if (body.budgetTokens != null) {
      const v = Number(body.budgetTokens);
      if (!Number.isFinite(v) || v <= 0) {
        sendJson(res, 400, { error: 'budgetTokens must be a positive number' });
        return;
      }
      newBudget = Math.round(v);
    }

    if (!newBudget) {
      sendJson(res, 400, { error: 'No budget set. Provide budgetTokens.' });
      return;
    }

    const pendingCount = (await getScansRepository().listFiles(scan.id)).filter((f) => f.status === 'pending').length;

    if (pendingCount === 0) {
      sendJson(res, 400, { error: 'No pending files to resume. All files have been processed.' });
      return;
    }

    await getScansRepository().update(scan.id, { status: 'queued', budget_tokens: newBudget, fail_reason: null });

    appendAudit(getDb(), req.user!.id, 'scan.resume', `scan:${scan.id}`, { newBudget }, req.ip);

    await runInBackground('scan-run', { id: scan.id });

    const updated = await getScansRepository().getById(scan.id);
    sendJson(res, 200, { scan: updated });
  }));
}
