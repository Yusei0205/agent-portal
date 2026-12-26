import { useState } from 'react';
import { api } from '../lib/api.js';

/** A repository's status, in words and badge colour. */
export const REPO_STATES = {
  new: ['Not cloned', 'badge-neutral'],
  cloning: ['Cloning', 'badge-info'],
  syncing: ['Syncing', 'badge-info'],
  ready: ['Ready', 'badge-success'],
  error: ['Failed', 'badge-error'],
};

/** The state, a failed one's error, and Retry for those who may. */
export function RepoState({ repo, canRetry, busy, onRetry }) {
  const [label, cls] = REPO_STATES[repo.status] ?? [repo.status, 'badge-neutral'];
  return (
    <>
      <span className={`badge ${cls}`}>{label}</span>
      {repo.status === 'error' && repo.last_error && <span className="error-note small">{repo.last_error}</span>}
      {repo.status === 'error' && canRetry && (
        <button type="button" className="btn btn-sm" onClick={() => onRetry(repo)} disabled={busy} aria-label={`Retry ${repo.name}`}>Retry</button>
      )}
    </>
  );
}

/** Retry by syncing again; `busy` holds each retried id until the reload is in. */
export function useRepoRetry(projectId, onReload, toast) {
  const [busy, setBusy] = useState(() => new Set());
  const hold = (id, on) => setBusy((old) => { const next = new Set(old); if (on) next.add(id); else next.delete(id); return next; });
  const retry = async (repo) => {
    hold(repo.id, true);
    try {
      await api.post(`/api/projects/${projectId}/repos/${repo.id}/sync`);
      await onReload();
    } catch (err) {
      toast(err.message || 'Sync failed', 'error');
    } finally {
      hold(repo.id, false);
    }
  };
  return [busy, retry];
}
