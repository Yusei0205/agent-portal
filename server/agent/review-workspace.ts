import fs from 'node:fs/promises';
import path from 'node:path';
import os from 'node:os';
import { spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { scrubEnvForShell } from './env-scrub.ts';
import { redactCredentials } from '../git-progress.ts';

interface ReviewWorkspaceInput {
  repoDir: string; workDir: string; remoteUrl: string;
  baseRef: string; headRef: string; baseSha?: string | null; headSha?: string | null;
  fetchEnv?: Record<string, string>; signal?: AbortSignal;
}
const SHA = /^[a-f0-9]{40}(?:[a-f0-9]{24})?$/i;
function validRef(ref: string): boolean {
  return /^[A-Za-z0-9_][A-Za-z0-9_./-]*$/.test(ref) && !ref.includes('..') && !ref.endsWith('/') && !ref.endsWith('.lock');
}

/** A reviewer must see the pinned patch and head files, even when the reference clone is stale. */
export async function preparePinnedReviewWorkspace(input: ReviewWorkspaceInput) {
  if (!input.remoteUrl || input.remoteUrl.startsWith('-') || input.remoteUrl.startsWith('ext::')) throw new Error('Invalid review repository URL.');
  for (const [label, ref, sha] of [['base', input.baseRef, input.baseSha], ['head', input.headRef, input.headSha]]) {
    if (sha ? !SHA.test(sha) : !validRef(ref!)) throw new Error(`Invalid review ${label} revision.`);
  }
  const hooks = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-review-hooks-'));
  const localEnv = scrubEnvForShell(process.env);
  for (const key of Object.keys(localEnv)) if (/^GIT_CONFIG|^GIT_ASKPASS$|^SSH_ASKPASS$/i.test(key)) delete localEnv[key];
  localEnv.GIT_TERMINAL_PROMPT = '0';
  let disableFilters: string[] = [];
  const git = (args: string[], authenticated = false): Promise<string> => new Promise((resolve, reject) => {
    const child = spawn('git', ['-c', `core.hooksPath=${hooks}`, '-c', 'core.fsmonitor=false', '-c', 'protocol.ext.allow=never', ...disableFilters, ...args], {
      cwd: input.repoDir, env: authenticated ? { ...localEnv, ...input.fetchEnv, GIT_TERMINAL_PROMPT: '0' } : localEnv,
      stdio: ['ignore', 'pipe', 'pipe'], signal: input.signal,
    });
    const out: Buffer[] = [], err: Buffer[] = []; let size = 0, exceeded = false;
    const collect = (target: Buffer[]) => (chunk: Buffer) => {
      size += chunk.length;
      if (size > 8 * 1024 * 1024) { exceeded = true; child.kill(); } else target.push(chunk);
    };
    child.stdout.on('data', collect(out)); child.stderr.on('data', collect(err));
    const timeout = setTimeout(() => { exceeded = true; child.kill(); }, 60_000);
    child.on('error', (error) => { clearTimeout(timeout); reject(error); });
    child.on('close', (code) => {
      clearTimeout(timeout);
      if (exceeded) reject(new Error('Review Git operation exceeded its time or output limit.'));
      else if (code !== 0) reject(new Error(redactCredentials(Buffer.concat(err).toString('utf8')).slice(0, 1200) || `Review Git operation exited ${code}.`));
      else resolve(Buffer.concat(out).toString('utf8'));
    });
  });
  try {
    // Even status can invoke a clean filter; disable configured drivers before inspecting the worktree.
    const filters = await git(['config', '--get-regexp', '^filter\\..*\\.(clean|smudge|process|required)$']).catch(() => '');
    const drivers = new Set(filters.split('\n').map(line => /^filter\.(.+)\.(?:clean|smudge|process|required)\s/.exec(line)?.[1]).filter((name): name is string => Boolean(name)));
    disableFilters = [...drivers].flatMap(name => ['-c', `filter.${name}.clean=`, '-c', `filter.${name}.smudge=`, '-c', `filter.${name}.process=`, '-c', `filter.${name}.required=false`]);
    if ((await git(['status', '--porcelain', '--untracked-files=normal'])).trim()) throw new Error('Review checkout has local changes. Preserve them before preparing another revision.');
    const resolveRevision = async (ref: string, pinned?: string | null) => {
      if (pinned) {
        try { await git(['cat-file', '-e', `${pinned}^{commit}`]); return pinned; } catch { /* fetch the missing commit */ }
      }
      const request = pinned || (SHA.test(ref) ? ref : `refs/heads/${ref.replace(/^refs\/heads\//, '')}`);
      await git(['fetch', '--no-tags', '--no-recurse-submodules', '--', input.remoteUrl, request], true);
      const resolved = (await git(['rev-parse', '--verify', pinned ? `${pinned}^{commit}` : 'FETCH_HEAD^{commit}'])).trim();
      if (!SHA.test(resolved) || pinned && resolved.toLowerCase() !== pinned.toLowerCase()) throw new Error('Review revision did not match the pinned commit.');
      return resolved;
    };
    const baseSha = await resolveRevision(input.baseRef, input.baseSha);
    const headSha = await resolveRevision(input.headRef, input.headSha);
    const mergeBaseSha = (await git(['merge-base', baseSha, headSha])).trim();
    const patch = await git(['diff', '--no-ext-diff', '--no-textconv', `${baseSha}...${headSha}`, '--']);
    if (!patch.trim()) throw new Error('There is no diff between the pinned review revisions. No review was performed.');
    const files = (await git(['diff', '--name-only', '-z', `${baseSha}...${headSha}`, '--'])).split('\0').filter(Boolean);
    await git(['checkout', '--detach', headSha]);
    const metadata = { baseSha, headSha, mergeBaseSha, files, patchSha256: createHash('sha256').update(patch).digest('hex'), preparedAt: new Date().toISOString() };
    await fs.writeFile(path.join(input.workDir, 'diff.patch'), patch, 'utf8');
    await fs.writeFile(path.join(input.workDir, 'review-context.json'), JSON.stringify(metadata, null, 2), 'utf8');
    return metadata;
  } finally { await fs.rmdir(hooks).catch(() => {}); }
}
