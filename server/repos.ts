/**
 * Repositories API routes.
 *
 * Routes:
 *   GET    /api/projects/:id/repos                         — list repos
 *   POST   /api/projects/:id/repos                         — add repo
 *   GET    /api/projects/:id/repos/progress                — lightweight progress poll
 *   GET    /api/projects/:id/repos/:repoId                 — get repo details
 *   DELETE /api/projects/:id/repos/:repoId                 — remove repo
 *   POST   /api/projects/:id/repos/:repoId/sync            — trigger clone/sync
 *   GET    /api/projects/:id/repos/:repoId/branches        — list branches
 *   PUT    /api/projects/:id/repos/:repoId/default-branch  — update default branch
 */

import { registerBackgroundJob, runInBackground } from './background-jobs.ts';
import { getAwsAccountsRepository } from './repositories/aws-accounts.ts';
import { appendAudit } from './audit.ts';
import fs from 'node:fs';
import os from 'node:os';
import fsp from 'node:fs/promises';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import type { ChildProcess } from 'node:child_process';
import { router, sendJson } from './http.ts';
import type { PortalRequest, PortalResponse } from './http.ts';
import { one } from './db.ts';
import { generateId, now, str, badRequest, notFound, parseJson } from './util.ts';
import { config } from './config.ts';
import { buildGitEnv, connectionHostProblem, NO_PROMPT_ENV, requireConnectionUse, stopGitAfter } from './git-connections.ts';
import { dotGitForm, isCodeCommitUrl, isRedirect, repoAddressProblem } from './repo-address.ts';
import { decrypt } from './secrets.ts';
import { ProgressTracker, redactCredentials } from './git-progress.ts';
import type { ProgressInfo } from './git-progress.ts';
import { getGitReposRepository } from './repositories/git-repos.ts';
import { getGitConnectionsRepository } from './repositories/git-connections.ts';

import { getMemberRow, getProjectRow, getRepoRow } from './project-access.ts';
import { refuseViewer } from './project-access-routes.ts';
// ── Types ─────────────────────────────────────────────────────────────────────

export interface Repository {
  id: string;
  project_id: string;
  name: string;
  url: string;
  provider: string;
  status: string;
  default_branch: string | null;
  identity: string | null;
  last_synced_at: string | null;
  last_error: string | null;
  created_at: string;
  connection_id: string | null;
}

/** Alias used by diagram modules — same shape as Repository. */
export type Repo = Repository;

// ── In-memory progress state ──────────────────────────────────────────────────

/**
 * Active progress trackers, keyed by repo id.
 * Populated when a sync starts; deleted ~2 s after it finishes.
 */
const repoProgress = new Map<string, ProgressTracker>();

/**
 * Repo ids whose sync is currently in-flight.
 * Used to prevent concurrent syncs and to return 409.
 */
const syncInFlight = new Set<string>();

/** @internal Exposed for tests only — do not mutate from outside tests. */
export const _repoProgressForTest = repoProgress;
/** @internal Exposed for tests only. */
export const _syncInFlightForTest = syncInFlight;

/**
 * Active git child processes (clone/fetch) tracked for graceful shutdown.
 * Populated when a git subprocess starts; removed when it exits.
 */
const activeGitProcs = new Set<ChildProcess>();

/**
 * Kill all tracked git child processes.
 * Called on server shutdown so in-flight git operations do not keep
 * the Node.js event loop alive after the HTTP server has closed.
 */
export function killActiveGitProcesses(): void {
  for (const proc of activeGitProcs) {
    try { proc.kill(); } catch { /* already dead */ }
  }
  activeGitProcs.clear();
}

/** Attach the current progress snapshot (or null) to a repo row. */
function withProgress(repo: Repository): Repository & { progress: ProgressInfo | null } {
  return { ...repo, progress: repoProgress.get(repo.id)?.snapshot ?? null };
}

// ── Helpers ───────────────────────────────────────────────────────────────────

const NAME_RULE = 'Repository name can use only letters, numbers, dots, dashes and underscores.';

/** Why a name cannot be given to a new repository, or null. The name becomes a folder and a git argument. */
function repoNameProblem(name: string): string | null {
  return /^[A-Za-z0-9._-]{1,120}$/.test(name) && !name.startsWith('-') && !['.', '..', '.git'].includes(name.toLowerCase())
    ? null : NAME_RULE;
}

/** Two repositories with one name would share one folder (and file systems ignore case). */
async function nameTaken(projectId: string, name: string): Promise<boolean> {
  return (await getGitReposRepository().listByProject(projectId)).some((r) => r.name.toLowerCase() === name.toLowerCase());
}
const NAME_TAKEN = 'This project already has a repository with that name.';

/** Resolve the directory on disk for a cloned repo. Uses the raw repo name (no slugification). */
function repoCloneDir(projectSlug: string, repoName: string): string {
  const base = path.resolve(config.dataDir, 'projects', projectSlug, 'repos');
  const dir = path.resolve(base, repoName);
  // Rows saved before names were checked (owner/repo is fine) may point outside, or at the repos folder itself.
  const inside = path.relative(base, dir);
  if (!inside || inside === '..' || inside.startsWith('..' + path.sep) || path.isAbsolute(inside)) {
    throw badRequest(`The repository name "${repoName}" cannot be used as a folder. Remove the repository and add it again with another name.`);
  }
  return dir;
}

/**
 * The on-disk path for a repo's reference clone, keyed by project slug and raw repo name.
 *
 * Exported so runner.ts and working-copies.ts can derive the same path without re-implementing
 * the logic. Uses `repoName` verbatim — this matches what `performSync` writes on disk (the
 * clone directory is always named after the raw repo name, never slugified).
 */
export function repoRefDir(projectSlug: string, repoName: string): string {
  return repoCloneDir(projectSlug, repoName);
}

/** Deletes the portal's own clone, never through a link. */
async function removeReferenceClone(projectSlug: string, dir: string): Promise<void> {
  const base = path.resolve(config.dataDir, 'projects', projectSlug, 'repos');
  // macOS and Windows file systems ignore letter case, so "lib" and "Lib" are one folder, not a link.
  const fold = (p: string) => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p);
  if (fold(await fsp.realpath(dir)) !== fold(path.join(await fsp.realpath(base), path.relative(base, dir)))) {
    throw new Error('The folder of this repository is a link, so the old clone was not replaced. Remove the link and sync again.');
  }
  await fsp.rm(dir, { recursive: true, force: true });
}

async function refreshChecklistAfterSync(projectId: string, slug: string): Promise<void> {
  try {
    const { regenerateProjectChecklist } = await import('./project-checklists.ts');
    await regenerateProjectChecklist(projectId, slug);
  } catch (error) {
    // A concurrent user edit wins. Checklist errors must not fail a successful clone.
    console.warn('[checklists] Automatic analysis deferred:', (error as Error).message);
  }
}

/**
 * The reference clone directory for a repository. Used by diagram and document agents
 * to find the checked-out source files.
 *
 * Uses the raw `repo.name` (not slugified) — this matches what `performSync` wrote to disk.
 */
export async function repoDir(repo: Repo): Promise<string> {
  const slug = String((await getProjectRow(repo.project_id))?.slug ?? 'unknown');
  return repoCloneDir(slug, repo.name);
}

/** Look up a repo by id. Throws notFound if missing. */
export async function getRepo(id: string): Promise<Repo> {
  const r = await getRepoRow(id);
  if (!r) throw notFound('Repository not found');
  return r as unknown as Repo;
}

/** Get the project slug for a project id. */
async function getProjectSlug(projectId: string): Promise<string | null> {
  const row = await getProjectRow(projectId);
  return row ? String(row.slug) : null;
}

/** Require the caller to be authenticated and a member (or admin) of the project. */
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

/** Run a git command, returning stdout or throwing on failure. */
function spawnGit(args: string[], cwd: string, env?: Record<string, string>, timeoutMs?: number): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
      detached: !!timeoutMs && process.platform !== 'win32',
    });
    if (timeoutMs) stopGitAfter(proc, timeoutMs, reject);
    proc.unref();
    (proc.stdout as unknown as { unref(): void }).unref();
    (proc.stderr as unknown as { unref(): void }).unref();
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.stderr.on('data', (d: Buffer) => err.push(d));
    proc.on('close', (code) => {
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8').trim());
      } else {
        reject(new Error(Buffer.concat(err).toString('utf8').trim() || `git exited with ${code}`));
      }
    });
    proc.on('error', reject);
  });
}

/**
 * Like spawnGit but:
 *   - Feeds stderr chunks to `onStderrChunk` for live progress parsing.
 *   - Redacts credentials from error messages before rejecting.
 */
function spawnGitWithProgress(
  args: string[],
  cwd: string,
  env?: Record<string, string>,
  onStderrChunk?: (chunk: Buffer) => void,
): Promise<string> {
  return new Promise((resolve, reject) => {
    const proc = spawn('git', args, {
      cwd,
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, ...env },
    });
    // Unref everything so the event loop can exit once the server closes,
    // even if the git process is still running (e.g. slow network or test cleanup).
    proc.unref();
    (proc.stdout as unknown as { unref(): void }).unref();
    (proc.stderr as unknown as { unref(): void }).unref();
    activeGitProcs.add(proc);
    const out: Buffer[] = [];
    const err: Buffer[] = [];
    proc.stdout.on('data', (d: Buffer) => out.push(d));
    proc.stderr.on('data', (d: Buffer) => {
      err.push(d);
      onStderrChunk?.(d);
    });
    proc.on('close', (code) => {
      activeGitProcs.delete(proc);
      if (code === 0) {
        resolve(Buffer.concat(out).toString('utf8').trim());
      } else {
        const raw = Buffer.concat(err).toString('utf8').trim() || `git exited with ${code}`;
        reject(new Error(redactCredentials(raw)));
      }
    });
    proc.on('error', (e) => {
      activeGitProcs.delete(proc);
      reject(e);
    });
  });
}

// ── Branch list ────────────────────────────────────────────────────────────────

interface BranchList {
  branches: string[];
  defaultBranch: string | null;
  /** 'remote' = asked the host just now, 'clone' = read from the local clone, 'none' = nothing available. */
  source: 'remote' | 'clone' | 'none';
  error?: string;
}

const BRANCH_LIST_TTL_MS = 30_000;
const branchListCache = new Map<string, { at: number; data: BranchList }>();

/** Tests only. */
export function _clearBranchListCache(): void { branchListCache.clear(); }

/** Branch names from `git ls-remote --heads` output (`<sha>\trefs/heads/<name>` per line). */
export function parseLsRemoteHeads(output: string): string[] {
  const names: string[] = [];
  for (const line of output.split('\n')) {
    const m = /^[0-9a-f]{7,64}\s+refs\/heads\/(.+?)\s*$/.exec(line.trim());
    if (m) names.push(m[1]);
  }
  return [...new Set(names)];
}

/** The default branch first, then the rest alphabetically. */
export function orderBranches(names: string[], defaultBranch: string | null): string[] {
  const rest = [...new Set(names)].filter((n) => n !== defaultBranch).sort((a, b) => a.localeCompare(b));
  return defaultBranch && names.includes(defaultBranch) ? [defaultBranch, ...rest] : rest;
}

/** Ask the host for the repository's branches (works for GitHub, CodeCommit and any other git host). */
export async function listRemoteBranches(repo: Repository, env: Record<string, string>): Promise<string[]> {
  const out = await spawnGit(['ls-remote', '--heads', '--', repo.url], os.tmpdir(), env, 25_000);
  return parseLsRemoteHeads(out);
}

// ── Git credential helpers ─────────────────────────────────────────────────────

/**
 * Generate a SigV4-derived username/password for CodeCommit HTTPS.
 *
 * Implements the exact algorithm from the AWS CLI codecommit credential helper
 * (awscli/customizations/codecommit.py, CodeCommitGetCommand.sign_request).
 *
 * canonical_request = "GIT\n{repoPath}\n\nhost:{hostname}\n\nhost\n"
 * string_to_sign    = "AWS4-HMAC-SHA256\n{timestamp}\n{scope}\n{sha256(canonical_request)}"
 * password          = "{timestamp}Z{hex(HMAC-signing-key, string_to_sign)}"
 * username          = accessKeyId [ "%" rawSessionToken ]   ← token is NOT percent-encoded
 *
 * The path signed is /v1/repos/<name> (trailing slash and .git stripped).
 * CodeCommit validates the signature against the repo path regardless of the
 * sub-path git requests (/info/refs, /git-upload-pack, …), so signing the
 * repo root path is correct when we inject a static http.<host>.extraHeader.
 *
 * Region is parsed from the host rather than passed as a parameter so the
 * credential exactly matches the endpoint git is talking to.
 */
export function _buildCodeCommitSigV4Password(
  accessKeyId: string,
  secretAccessKey: string,
  sessionToken: string | undefined,
  remoteUrl: string,
  nowDate: Date = new Date(),
): { username: string; password: string } {
  let hostname: string;
  let repoPath: string;
  try {
    const u = new URL(remoteUrl);
    hostname = u.hostname;
    repoPath = u.pathname.replace(/\.git$/, '').replace(/\/$/, '') || '/';
  } catch {
    throw new Error(`Invalid CodeCommit remote URL: ${remoteUrl}`);
  }

  const regionMatch = hostname.match(
    /(vpce-.+\.)?git-codecommit(-fips)?\.([^.]+)\.(vpce\.)?amazonaws\.com/,
  );
  const region = regionMatch ? regionMatch[3] : 'us-east-1';

  const pad = (n: number) => String(n).padStart(2, '0');
  const datestamp = `${nowDate.getUTCFullYear()}${pad(nowDate.getUTCMonth() + 1)}${pad(nowDate.getUTCDate())}`;
  const timestamp = `${datestamp}T${pad(nowDate.getUTCHours())}${pad(nowDate.getUTCMinutes())}${pad(nowDate.getUTCSeconds())}`;

  const canonicalRequest = `GIT\n${repoPath}\n\nhost:${hostname}\n\nhost\n`;
  const canonicalHash = crypto.createHash('sha256').update(canonicalRequest, 'utf8').digest('hex');

  const scope = `${datestamp}/${region}/codecommit/aws4_request`;
  const stringToSign = `AWS4-HMAC-SHA256\n${timestamp}\n${scope}\n${canonicalHash}`;

  const hmac = (key: Buffer | string, data: string): Buffer =>
    crypto.createHmac('sha256', key).update(data, 'utf8').digest();

  const kDate = hmac(Buffer.from('AWS4' + secretAccessKey, 'utf8'), datestamp);
  const kRegion = hmac(kDate, region);
  const kService = hmac(kRegion, 'codecommit');
  const kSigning = hmac(kService, 'aws4_request');
  const signature = hmac(kSigning, stringToSign).toString('hex');

  const username = sessionToken
    ? `${accessKeyId}%${sessionToken}`
    : accessKeyId;

  return { username, password: `${timestamp}Z${signature}` };
}

/**
 * Build a git credential environment using GIT_CONFIG_COUNT/GIT_CONFIG_KEY_n/GIT_CONFIG_VALUE_n
 * (git ≥ 2.31) to inject an http.extraHeader Authorization header.
 *
 * Keeps secrets out of argv, out of process substitution, and out of .git/config.
 * Always adds GIT_TERMINAL_PROMPT=0 so a missing credential fails fast.
 */
async function getCloneEnv(repo: Repository): Promise<Record<string, string>> {
  // A CodeCommit repository clones with the project's default AWS account (Project settings → AWS) when it has usable keys:
  // refreshing the keys there is enough, no Git connection is needed. Other hosts and projects without such an
  // account fall through to the repository's Git connection.
  if (repo.project_id && isCodeCommitUrl(repo.url)) {
    try {
      const { readDefaultId } = await import('./project-aws.ts');
      const accountId = readDefaultId(String(repo.project_id));
      const acc = accountId ? await getAwsAccountsRepository().getById(accountId) : null;
      if (acc && String(acc.project_id) === String(repo.project_id) && acc.auth_method === 'keys' && acc.credentials_enc) {
        const c = parseJson<Record<string, string>>(decrypt(acc.credentials_enc, config.secretKey), {});
        if (c.accessKeyId && c.secretAccessKey) {
          const { username, password } = _buildCodeCommitSigV4Password(c.accessKeyId, c.secretAccessKey, c.sessionToken, repo.url);
          return buildGitEnv({ username, password }, 'codecommit', repo.url);
        }
      }
    } catch { /* fall back to the connection */ }
  }

  if (!repo.connection_id) return { ...NO_PROMPT_ENV };

  const conn = await getGitConnectionsRepository().getById(repo.connection_id);
  if (!conn?.credentials_enc) return { ...NO_PROMPT_ENV };

  let creds: Record<string, string>;
  try {
    const plain = decrypt(conn.credentials_enc, config.secretKey);
    creds = parseJson<Record<string, string>>(plain, {});
  } catch {
    return { ...NO_PROMPT_ENV };
  }

  if (conn.provider === 'codecommit') {
    const mode = (creds.mode as 'keys' | 'aws-account' | 'portal-sso' | undefined) ?? 'keys';
    const region = creds.region ?? 'us-east-1';

    let accessKeyId: string | undefined;
    let secretAccessKey: string | undefined;
    let sessionToken: string | undefined;

    if (mode === 'keys') {
      accessKeyId = creds.accessKeyId;
      secretAccessKey = creds.secretAccessKey;
      sessionToken = creds.sessionToken;
    } else if (mode === 'aws-account') {
      // The project's AWS account (AWS tab): the one the connection names, else the project's default one. Changing the
      // keys there changes what clones use. The account must belong to the repository's project.
      const { readDefaultId } = await import('./project-aws.ts');
      const accountId = creds.awsAccountId || (repo.project_id ? readDefaultId(String(repo.project_id)) : null);
      const acc = accountId ? await getAwsAccountsRepository().getById(accountId) : null;
      if (acc && (!repo.project_id || !acc.project_id || String(acc.project_id) === String(repo.project_id)) && acc.auth_method === 'keys' && acc.credentials_enc) {
        const plain = decrypt(acc.credentials_enc, config.secretKey);
        const c = parseJson<Record<string, string>>(plain, {});
        accessKeyId = c.accessKeyId;
        secretAccessKey = c.secretAccessKey;
        sessionToken = c.sessionToken;
      }
    } else if (mode === 'portal-sso') {
      const { getBedrockSsoCredentials } = await import('./bedrock-sso.ts');
      const sso = await getBedrockSsoCredentials();
      accessKeyId = sso.accessKeyId;
      secretAccessKey = sso.secretAccessKey;
      sessionToken = sso.sessionToken;
    }

    if (!accessKeyId || !secretAccessKey) return { ...NO_PROMPT_ENV };

    const { username, password } = _buildCodeCommitSigV4Password(
      accessKeyId, secretAccessKey, sessionToken, repo.url,
    );
    return buildGitEnv({ username, password }, 'codecommit', repo.url);
  }

  // GitHub, Bitbucket, and generic git — buildGitEnv knows each provider's header format.
  return buildGitEnv(creds, conn.provider, repo.url);
}

/** @internal Exposed for tests and diagnostic scripts — same as getCloneEnv. */
export const _getCloneEnv = getCloneEnv;

/**
 * With a sign-in, redirects are not followed. GitLab redirects an address without .git to the one with it, so after a
 * redirect that one form is tried and, when it works, saved: sessions and the cloud clone from the saved address.
 * A saved address ends in .git, so this answers true once at most.
 */
async function addDotGit(repo: Repository, env: Record<string, string>): Promise<boolean> {
  const url = dotGitForm(repo.url);
  if (!url || !await spawnGit(['ls-remote', '--', url], os.tmpdir(), env, 30_000).then(() => true, () => false)) return false;
  await getGitReposRepository().updateStatus(repo.id, repo.status, { url });
  return true;
}

/** Background clone/sync operation. Updates status in the database. */
async function performSync(repoId: string, projectId: string): Promise<void> {
  // In test environments (PORTAL_DISABLE_GIT_SYNC=1), skip the actual git
  // subprocess so the event loop can exit cleanly after server close.
  if (process.env.PORTAL_DISABLE_GIT_SYNC === '1') return;

  // Prevent concurrent syncs of the same repo
  if (syncInFlight.has(repoId)) return;
  syncInFlight.add(repoId);

  // Create a fresh progress tracker and register it before any await
  const tracker = new ProgressTracker();
  repoProgress.set(repoId, tracker);

  const repo = await getGitReposRepository().getByIdForProject(repoId, projectId);
  if (!repo) {
    syncInFlight.delete(repoId);
    repoProgress.delete(repoId);
    return;
  }

  const slug = await getProjectSlug(projectId);
  if (!slug) {
    syncInFlight.delete(repoId);
    repoProgress.delete(repoId);
    return;
  }

  const cloneEnv = await getCloneEnv(repo);

  // In the cloud the agents clone the repository themselves inside their own microVM, and Lambda's disk is
  // temporary and small, so "adding" a repository only checks that the portal can reach it and finds its
  // default branch. Nothing is stored on this machine.
  if (process.env.AWS_LAMBDA_FUNCTION_NAME || process.env.PORTAL_REPO_SYNC_MODE === 'check') {
    try {
      repoCloneDir(slug, repo.name); // nothing is cloned here, but an unusable name must not read as Ready
      const branchRef = repo.default_branch ? `refs/heads/${repo.default_branch}` : 'HEAD';
      const out = await spawnGit(['ls-remote', '--exit-code', '--symref', '--', repo.url, branchRef], os.tmpdir(), cloneEnv, 30_000);
      const m = out.match(/^ref:\s+refs\/heads\/(\S+)\s+HEAD/m);
      await getGitReposRepository().updateStatus(repoId, 'ready', {
        lastSyncedAt: now(),
        defaultBranch: m ? m[1] : repo.default_branch,
        lastError: null,
      });
      await refreshChecklistAfterSync(repo.project_id, slug);
    } catch (e: unknown) {
      if (isRedirect(e) && await addDotGit(repo, cloneEnv)) {
        syncInFlight.delete(repoId);
        return await performSync(repoId, projectId);
      }
      const raw = e instanceof Error ? e.message : String(e);
      await getGitReposRepository().updateStatus(repoId, 'error', {
        lastError: await describeSyncError(repo, cloneEnv, `Could not reach the repository: ${raw}`.replace(/https?:\/\/[^@\s]*@/g, 'https://').slice(0, 500)),
      });
    } finally {
      repoProgress.delete(repoId);
      syncInFlight.delete(repoId);
    }
    return;
  }

  const onChunk = (chunk: Buffer) => tracker.feedChunk(chunk);

  try {
    const cloneDir = repoCloneDir(slug, repo.name); // inside the try: an unusable name is recorded on the repository
    // Removed and added again with another address: the old clone holds the other repository's code.
    if (fs.existsSync(path.join(cloneDir, '.git'))) {
      const origin = await spawnGit(['config', '--get', 'remote.origin.url'], cloneDir).catch(() => '');
      // A clone made before .git was added to the address is the same repository: keep it.
      if (origin && dotGitForm(origin) === repo.url) await spawnGit(['config', 'remote.origin.url', repo.url], cloneDir);
      else if (origin && origin !== repo.url) await removeReferenceClone(slug, cloneDir);
    }

    if (fs.existsSync(path.join(cloneDir, '.git'))) {
      // A clone interrupted before setting up origin can leave no fetch refspec.
      const fetchSpec = '+refs/heads/*:refs/remotes/origin/*';
      const configured = await spawnGit(['config', '--get-all', 'remote.origin.fetch'], cloneDir).catch(() => '');
      if (!configured) await spawnGit(['config', 'remote.origin.fetch', fetchSpec], cloneDir);
      await spawnGitWithProgress(['fetch', '--prune', '--progress', 'origin', fetchSpec], cloneDir, cloneEnv, onChunk);
    } else {
      // Fresh clone with progress.
      // -c core.longpaths=true: enables Win32 long-path API so repos with deeply-nested
      // paths (>260 chars) clone successfully on Windows.
      await fsp.mkdir(path.dirname(cloneDir), { recursive: true });
      await spawnGitWithProgress(
        ['clone', '--progress', '-c', 'core.longpaths=true', ...(repo.default_branch ? ['--branch', repo.default_branch] : []), '--', repo.url, cloneDir],
        path.dirname(cloneDir),
        cloneEnv,
        onChunk,
      );
    }

    let defaultBranch: string | null = repo.default_branch;
    if (!defaultBranch) {
      const ref = await spawnGit(['symbolic-ref', '--short', 'refs/remotes/origin/HEAD'], cloneDir).catch(() => '');
      defaultBranch = ref ? ref.replace(/^origin\//, '') : null;
    }
    if (defaultBranch) {
      const remoteRef = `refs/remotes/origin/${defaultBranch}`;
      const commit = await spawnGit(['rev-parse', '--verify', '--end-of-options', `${remoteRef}^{commit}`], cloneDir)
        .catch(() => { throw new Error(`Branch "${defaultBranch}" has no commit on origin. Check the default branch and sync again.`); });
      const head = await spawnGit(['rev-parse', '--verify', 'HEAD^{commit}'], cloneDir).catch(() => '');
      const currentBranch = await spawnGit(['symbolic-ref', '--short', 'HEAD'], cloneDir).catch(() => '');
      if (head !== commit || currentBranch !== defaultBranch) {
        await spawnGit(['-c', 'core.longpaths=true', 'checkout', '-B', defaultBranch, commit, '--'], cloneDir);
      }
    }
    await spawnGit(['rev-parse', '--verify', 'HEAD^{commit}'], cloneDir)
      .catch(() => { throw new Error('No commit is checked out. Set a valid default branch and sync again.'); });
    tracker.finalize();

    await getGitReposRepository().updateStatus(repoId, 'ready', {
      lastSyncedAt: now(),
      defaultBranch,
      lastError: null,
    });
    await refreshChecklistAfterSync(repo.project_id, slug);

    // Keep progress visible at 100% briefly so pollers catch the finished state
    setTimeout(() => {
      repoProgress.delete(repoId);
    }, 2000);

  } catch (e: unknown) {
    if (isRedirect(e) && await addDotGit(repo, cloneEnv)) {
      syncInFlight.delete(repoId);
      return await performSync(repoId, projectId);
    }
    const raw = e instanceof Error ? e.message : String(e);
    // Enrich error with the phase context so users know where it failed
    const snap = tracker.snapshot;
    const phaseContext =
      snap.phase !== 'connecting' && snap.phase !== 'finalizing'
        ? `Failed while ${snap.phaseLabel.toLowerCase()} (${snap.phasePercent ?? '?'}%): `
        : '';
    const msg = `${phaseContext}${raw}`.slice(0, 1000);

    await getGitReposRepository().updateStatus(repoId, 'error', { lastError: await describeSyncError(repo, cloneEnv, msg) });
    repoProgress.delete(repoId);
  } finally {
    syncInFlight.delete(repoId);
  }
}

// On Lambda a clone started after the reply would be frozen or recycled mid-way, so it runs as its own invocation.
registerBackgroundJob('repo-sync', async (a) => { await performSync(String(a.repoId), String(a.projectId)); });

// ── Route registration ────────────────────────────────────────────────────────

const emptyMessage = 'This repository is empty.';

async function describeSyncError(repo: Repository, env: Record<string, string>, message: string) {
  if (/returned error: 30[12378]/.test(message)) return message + ' The address redirects: use the address it redirects to (often the one ending in .git).';
  if (!/Remote branch .* not found|no commit|git exited with 2\b/i.test(message)) return message;
  const refs = await spawnGit(['ls-remote', '--', repo.url], os.tmpdir(), env, 15000).catch(() => null);
  return refs === '' ? emptyMessage : message;
}

async function requireRepoWrite(req: PortalRequest, res: PortalResponse) {
  if (!await requireProjectAccess(req, res, req.params.id)) return false;
  const user = req.user!;
  if (req.headers.authorization || (!user.is_admin &&
      !['owner', 'editor'].includes(String((await getMemberRow(req.params.id, user.id))?.role)))) {
    sendJson(res, 403, { error: 'Sign in through the browser as a project owner or editor.' });
    return false;
  }
  return true;
}

async function validBranch(branch: string) {
  if (!branch || branch.startsWith('-') || branch === 'HEAD' || /[\x00-\x20]/.test(branch)) return false;
  return spawnGit(['check-ref-format', 'refs/heads/' + branch], os.tmpdir()).then(() => true, () => false);
}

async function pushReadme(repo: Repository, branch: string, req: PortalRequest) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'portal-init-'));
  try {
    const env = await getCloneEnv(repo);
    const git = (...args: string[]) => spawnGit(['-c', 'core.hooksPath=disabled-hooks',
      '-c', 'http.followRedirects=false', ...args], dir, env, 30000);
    await git('init', '--initial-branch=' + branch);
    await fsp.writeFile(path.join(dir, 'README.md'), '# ' + repo.name.replace(/[\r\n]/g, ' ') + '\n');
    await git('add', '--', 'README.md');
    await git('-c', 'user.name=Portal', '-c', 'user.email=portal@localhost', 'commit', '--no-gpg-sign', '-m', 'Initialize repository');
    const sha = await git('rev-parse', 'HEAD');
    if (await git('ls-remote', '--', repo.url)) return false;
    const ref = 'refs/heads/' + branch;
    // An empty lease requires that the destination still does not exist at push time.
    await git('push', '--force-with-lease=' + ref + ':', '--', repo.url, 'HEAD:' + ref);
    appendAudit(null, req.user!.id, 'repo.initialize', 'repo:' + repo.id, { branch, sha }, req.ip);
    if (await git('ls-remote', '--', repo.url, ref) !== sha + '\t' + ref) throw new Error('Unconfirmed push');
    return true;
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
}

export function registerRepoRoutes(): void {
  router.post('/api/projects/:id/repos/github', async (req, res) => {
    if (!await requireRepoWrite(req, res)) return;
    const body = req.body as Record<string, unknown>;
    const name = str(body.name, 'name', { max: 100 }).trim();
    const org = String(body.organization ?? '').trim();
    const branch = str(body.branch, 'branch', { max: 255 }).trim();
    if (repoNameProblem(name)) return sendJson(res, 400, { error: NAME_RULE });
    if (/\.$|\.git$/i.test(name) ||
        (org && !/^[a-z\d][a-z\d-]{0,38}$/i.test(org)) || !await validBranch(branch) ||
        !['private', 'public'].includes(String(body.visibility)) || typeof body.readme !== 'boolean' ||
        !['', 'Node', 'Python', 'Java', 'VisualStudio'].includes(String(body.ignore ?? '')) ||
        !['', 'mit', 'apache-2.0', 'gpl-3.0'].includes(String(body.license ?? ''))) {
      return sendJson(res, 400, { error: 'Check the repository name, organization, branch and template options.' });
    }
    const conn = await getGitConnectionsRepository().getById(str(body.connectionId, 'connectionId', { max: 120 }));
    if (!conn?.credentials_enc || conn.provider !== 'github' ||
        (conn.scope === 'personal' ? conn.owner_id !== req.user!.id : !req.user!.is_admin)) {
      return sendJson(res, 403, { error: 'Choose your own GitHub connection. Only administrators may create with a shared connection.' });
    }
    const store = getGitReposRepository();
    if (await nameTaken(req.params.id, name)) return sendJson(res, 409, { error: NAME_TAKEN });
    const id = generateId();
    let created = false;
    try {
      const { token } = JSON.parse(decrypt(conn.credentials_enc, config.secretKey));
      if (!token) return sendJson(res, 400, { error: 'Reconnect GitHub before creating a repository.' });
      const post = (endpoint: string, data: object) => fetch('https://api.github.com/' + endpoint, {
        method: 'POST', redirect: 'error', signal: AbortSignal.timeout(20000),
        headers: { Authorization: 'Bearer ' + token, Accept: 'application/vnd.github+json', 'Content-Type': 'application/json' },
        body: JSON.stringify(data),
      });
      const result = await post(org ? 'orgs/' + org + '/repos' : 'user/repos', {
        name, private: body.visibility !== 'public', auto_init: body.readme,
        gitignore_template: body.readme && body.ignore || undefined,
        license_template: body.readme && body.license || undefined,
      });
      if (result.status !== 201) return sendJson(res, 502, { error: 'GitHub declined creation (' + result.status + '). Check the name, owner and repository creation permissions.' });
      created = true;
      appendAudit(null, req.user!.id, 'repo.create', 'repo:' + id, { name, org, connectionId: conn.id, visibility: body.visibility }, req.ip);
      const remote = await result.json() as { full_name: string; default_branch: string; private: boolean };
      const [owner, repoName] = remote.full_name.split('/');
      if (!/^[\w-]+$/.test(owner) || remote.full_name !== owner + '/' + name || repoName !== name ||
          org && owner.toLowerCase() !== org.toLowerCase() || remote.private !== (body.visibility === 'private')) throw new Error();
      if (body.readme && remote.default_branch !== branch) {
        if (!remote.default_branch || !await validBranch(remote.default_branch)) throw new Error();
        const rename = await post('repos/' + remote.full_name + '/branches/' + encodeURIComponent(remote.default_branch) + '/rename', { new_name: branch });
        if (!rename.ok || (await rename.json() as { name: string }).name !== branch) throw new Error();
      }
      const repo = await store.create({
        id, project_id: req.params.id, name, url: 'https://github.com/' + remote.full_name + '.git',
        provider: 'github', status: body.readme ? 'cloning' : 'error', default_branch: branch,
        identity: null, last_synced_at: null, last_error: body.readme ? null : emptyMessage,
        created_at: now(), connection_id: conn.id,
      });
      if (body.readme) await runInBackground('repo-sync', { repoId: id, projectId: req.params.id });
      sendJson(res, 201, { repo: withProgress(repo) });
    } catch {
      sendJson(res, 502, { error: (created ? 'GitHub created the repository but setup failed.' : 'Could not confirm creation.') +
        ' Check GitHub and refresh Repositories. If missing here, import the existing repository through Browse connection.' });
    }
  });
  router.post('/api/projects/:id/repos/:repoId/initialize', async (req, res) => {
    if (!await requireRepoWrite(req, res)) return;
    const store = getGitReposRepository();
    const repo = await store.getByIdForProject(req.params.repoId, req.params.id);
    if (!repo) return sendJson(res, 404, { error: 'Repository not found' });
    const branch = str((req.body as Record<string, unknown>).branch, 'branch', { max: 255 }).trim();
    if (!await validBranch(branch)) return sendJson(res, 400, { error: 'Enter a valid branch name.' });
    const remote = URL.parse(repo.url);
    if (!remote || remote.protocol !== 'https:' || remote.username || remote.password || remote.search || remote.hash) {
      return sendJson(res, 400, { error: 'Use an HTTPS clone URL without embedded credentials.' });
    }
    const conn = repo.connection_id && await getGitConnectionsRepository().getById(repo.connection_id);
    if (conn && conn.scope === 'personal' && conn.owner_id !== req.user!.id ||
        (!conn || conn.scope === 'shared') && !req.user!.is_admin) {
      return sendJson(res, 403, { error: 'Use your own Git connection or ask a portal administrator to initialize this repository.' });
    }
    if (syncInFlight.has(repo.id)) return sendJson(res, 409, { error: 'Wait for sync to finish.' });
    try {
      if (!await pushReadme(repo, branch, req)) {
        return sendJson(res, 409, { error: 'The remote already has Git references. Choose an existing branch and sync.' });
      }
    } catch {
      return sendJson(res, 502, { error: 'Could not confirm the first commit. Check write access and branch rules, then sync before retrying.' });
    }
    branchListCache.delete(repo.id);
    await store.updateStatus(repo.id, 'cloning', { defaultBranch: branch, lastError: null });
    await runInBackground('repo-sync', { repoId: repo.id, projectId: repo.project_id });
    sendJson(res, 202, { ok: true, branch });
  });

  // GET /api/projects/:id/repos
  router.get('/api/projects/:id/repos', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;
    const repos = await getGitReposRepository().listByProject(req.params.id);
    sendJson(res, 200, { repos: repos.map(withProgress) });
  });

  // POST /api/projects/:id/repos
  router.post('/api/projects/:id/repos', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const body = req.body as Record<string, unknown>;
    const name = str(body.name, 'name', { max: 120 }).trim();
    const url = str(body.url, 'url', { max: 1000 }).trim();
    const provider = str(body.provider, 'provider', { max: 32 }).trim();

    if (!['github', 'codecommit', 'bitbucket', 'git'].includes(provider)) {
      sendJson(res, 400, { error: 'provider must be github, codecommit, bitbucket, or git' });
      return;
    }
    if (!url) { sendJson(res, 400, { error: 'url is required' }); return; }
    const problem = repoNameProblem(name) ?? repoAddressProblem(url);
    if (problem) { sendJson(res, 400, { error: problem }); return; }
    if (await nameTaken(req.params.id, name)) { sendJson(res, 409, { error: NAME_TAKEN }); return; }

    const connectionId = (typeof body.connectionId === 'string' && body.connectionId.trim()) || null;
    if (connectionId) {
      const conn = await requireConnectionUse(req, res, connectionId);
      if (!conn) return;
      const hostProblem = connectionHostProblem(conn, url);
      if (hostProblem) { sendJson(res, 400, { error: hostProblem }); return; }
    }

    const id = generateId();
    const ts = now();

    const repo = await getGitReposRepository().create({
      id, project_id: req.params.id, name, url, provider, status: 'cloning',
      default_branch: typeof body.defaultBranch === 'string' ? body.defaultBranch.trim() : null,
      identity: null, last_synced_at: null, last_error: null, created_at: ts,
      connection_id: connectionId,
    });

    // Start background clone immediately
    await runInBackground('repo-sync', { repoId: id, projectId: req.params.id });

    sendJson(res, 201, { repo: withProgress(repo) });
  });

  // GET /api/projects/:id/repos/progress
  // Lightweight polling endpoint — returns only id, status, progress, lastError
  // for every repo in the project. Must be registered before /:repoId so the
  // literal segment "progress" is not captured as a repoId.
  router.get('/api/projects/:id/repos/progress', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;
    const repos = await getGitReposRepository().listByProject(req.params.id);
    const result = repos.map((r) => ({
      id: r.id,
      status: r.status,
      progress: repoProgress.get(r.id)?.snapshot ?? null,
      lastError: r.last_error,
      defaultBranch: r.default_branch, // so a page never shows Ready before its branch
      lastSyncedAt: r.last_synced_at,
    }));
    sendJson(res, 200, { repos: result });
  });

  // GET /api/projects/:id/repos/:repoId
  router.get('/api/projects/:id/repos/:repoId', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const repo = await getGitReposRepository().getByIdForProject(req.params.repoId, req.params.id);
    if (!repo) { sendJson(res, 404, { error: 'Repository not found' }); return; }

    sendJson(res, 200, { repo: withProgress(repo) });
  });

  // DELETE /api/projects/:id/repos/:repoId
  router.delete('/api/projects/:id/repos/:repoId', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const deleted = await getGitReposRepository().delete(req.params.repoId, req.params.id);
    if (!deleted) { sendJson(res, 404, { error: 'Repository not found' }); return; }

    // A workspace must not keep pointing at a repository that is gone (new sessions of it would start with nothing).
    try {
      const { getWorkspacesRepository } = await import('./repositories/workspaces.ts');
      const wsRepo = getWorkspacesRepository();
      for (const ws of await wsRepo.listByProject(req.params.id)) {
        const ids = parseJson<string[]>(ws.repo_ids, []);
        if (ids.includes(req.params.repoId)) {
          await wsRepo.update(ws.id, req.params.id, { repo_ids: JSON.stringify(ids.filter((x) => x !== req.params.repoId)) });
        }
      }
    } catch (e) { console.error('[repos] could not update workspaces after delete:', e); }

    sendJson(res, 200, { ok: true });
  });

  // POST /api/projects/:id/repos/:repoId/sync
  router.post('/api/projects/:id/repos/:repoId/sync', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const repo = await getGitReposRepository().getByIdForProject(req.params.repoId, req.params.id);
    if (!repo) { sendJson(res, 404, { error: 'Repository not found' }); return; }

    // If a sync is already running, attach to it
    if (syncInFlight.has(repo.id)) {
      sendJson(res, 202, { ok: true, status: repo.status, alreadySyncing: true });
      return;
    }

    const slug = await getProjectSlug(req.params.id);
    let isReclone = false;
    // An unusable name is not refused here: the sync records why on the repository.
    try { isReclone = !!slug && fs.existsSync(path.join(repoCloneDir(slug, repo.name), '.git')); } catch { /* see above */ }
    const nextStatus = isReclone ? 'syncing' : 'cloning';

    await getGitReposRepository().updateStatus(repo.id, nextStatus, { lastError: null });

    await runInBackground('repo-sync', { repoId: repo.id, projectId: req.params.id });

    sendJson(res, 202, { ok: true, status: nextStatus });
  });

  // GET /api/projects/:id/repos/:repoId/branches
  router.get('/api/projects/:id/repos/:repoId/branches', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const found = await getGitReposRepository().getByIdForProject(req.params.repoId, req.params.id);
    const repo = (found ?? undefined) as unknown as Repository | undefined;
    if (!repo) { sendJson(res, 404, { error: 'Repository not found' }); return; }

    const slug = await getProjectSlug(req.params.id);
    if (!slug) { sendJson(res, 404, { error: 'Project not found' }); return; }

    const cloneDir = repoCloneDir(slug, repo.name);
    const refresh = req.query.get('refresh') === '1';
    const cached = branchListCache.get(repo.id);
    if (!refresh && cached && Date.now() - cached.at < BRANCH_LIST_TTL_MS) {
      sendJson(res, 200, cached.data);
      return;
    }

    // The remote is the source of truth: it works in the cloud (no clone is kept there) and is never stale.
    // A local clone is only the fallback when the remote cannot be reached.
    let data: BranchList;
    try {
      const names = await listRemoteBranches(repo, await getCloneEnv(repo));
      data = { branches: orderBranches(names, repo.default_branch), defaultBranch: repo.default_branch, source: 'remote' };
    } catch (e: unknown) {
      const raw = e instanceof Error ? e.message : String(e);
      const error = redactCredentials(raw).replace(/https?:\/\/[^@\s]*@/g, 'https://').slice(0, 300);
      let local: string[] = [];
      if (fs.existsSync(path.join(cloneDir, '.git'))) {
        try {
          const output = await spawnGit(['branch', '-r', '--format=%(refname:short)'], cloneDir);
          local = output.split('\n').map((b) => b.trim().replace(/^origin\//, '')).filter((b) => b && b !== 'HEAD');
        } catch { /* no local list either */ }
      }
      data = {
        branches: orderBranches(local, repo.default_branch),
        defaultBranch: repo.default_branch,
        source: local.length ? 'clone' : 'none',
        ...(local.length ? {} : { error }),
      };
      // A failure is not cached: the next open tries the remote again.
      sendJson(res, 200, data);
      return;
    }
    branchListCache.set(repo.id, { at: Date.now(), data });
    sendJson(res, 200, data);
  });

  // PUT /api/projects/:id/repos/:repoId/default-branch
  router.put('/api/projects/:id/repos/:repoId/default-branch', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const repo = await getGitReposRepository().getByIdForProject(req.params.repoId, req.params.id);
    if (!repo) { sendJson(res, 404, { error: 'Repository not found' }); return; }

    const body = req.body as Record<string, unknown>;
    const branch = str(body.branch, 'branch', { max: 255 }).trim();
    if (!branch) { sendJson(res, 400, { error: 'branch must not be empty' }); return; }

    await getGitReposRepository().updateDefaultBranch(repo.id, branch);
    // The branch list is cached with the default first: it must be ordered again.
    branchListCache.delete(repo.id);

    sendJson(res, 200, { ok: true, defaultBranch: branch });
  });

  // POST /api/projects/:id/repos/bulk
  // Bulk-add repos from a connection, skipping duplicates (by URL).
  router.post('/api/projects/:id/repos/bulk', async (req: PortalRequest, res: PortalResponse): Promise<void> => {
    if (!await requireProjectAccess(req, res, req.params.id)) return;

    const body = req.body as Record<string, unknown>;
    const connectionId = typeof body.connectionId === 'string' ? body.connectionId.trim() : '';
    if (!connectionId) { sendJson(res, 400, { error: 'connectionId is required' }); return; }

    const repoList = Array.isArray(body.repos) ? body.repos as Array<Record<string, unknown>> : [];
    if (repoList.length === 0) { sendJson(res, 400, { error: 'repos array is required and must not be empty' }); return; }
    if (repoList.length > 100) { sendJson(res, 400, { error: 'Cannot bulk-add more than 100 repos at once' }); return; }

    const conn = await requireConnectionUse(req, res, connectionId);
    if (!conn) return;

    // Collect existing URLs in this project to detect duplicates
    const existingUrlList = await getGitReposRepository().listUrlsByProject(req.params.id);
    const existingUrls = new Set(existingUrlList.map((u) => u.toLowerCase()));

    const added: Array<Record<string, unknown>> = [];
    const skipped: Array<{ url: string; reason: string }> = [];
    const errors: Array<{ url: string; error: string }> = [];
    const ts = now();

    for (const repoInput of repoList) {
      const url = typeof repoInput.url === 'string' ? repoInput.url.trim() : '';
      if (!url) { errors.push({ url: '', error: 'url is required' }); continue; }

      if (existingUrls.has(url.toLowerCase())) {
        skipped.push({ url, reason: 'already in project' });
        continue;
      }

      try {
        let name = typeof repoInput.name === 'string' ? repoInput.name.trim() : '';
        // The last part of the address; it works for git@host:owner/name too.
        if (!name) name = url.replace(/\/+$/, '').replace(/\.git$/, '').split(/[/:]/).pop() || 'repo';
        const problem = repoNameProblem(name) ?? repoAddressProblem(url) ?? connectionHostProblem(conn, url) ??
          (await nameTaken(req.params.id, name) ? NAME_TAKEN : null);
        if (problem) { errors.push({ url, error: problem }); continue; }
        const defaultBranch = typeof repoInput.defaultBranch === 'string' ? repoInput.defaultBranch.trim() : null;

        const id = generateId();
        const repo = await getGitReposRepository().create({
          id, project_id: req.params.id, name, url,
          provider: conn.provider, status: 'cloning', default_branch: defaultBranch,
          identity: null, last_synced_at: null, last_error: null, created_at: ts,
          connection_id: connectionId,
        });
        existingUrls.add(url.toLowerCase());
        added.push(withProgress(repo) as unknown as Record<string, unknown>);
        await runInBackground('repo-sync', { repoId: id, projectId: req.params.id });
      } catch (e: unknown) {
        errors.push({ url, error: e instanceof Error ? e.message : String(e) });
      }
    }

    sendJson(res, 200, { added, skipped, errors });
  });
}
