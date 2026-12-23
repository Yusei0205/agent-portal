import { useEffect, useRef } from 'react';
import { api } from './api.js';

/** True while any operation (clone or re-sync) is running on this repo. */
export function isRepoInProgress(r) {
  // a finished clone still reports progress for a moment: 'ready' wins, as the badge shows
  return r.status === 'cloning' || r.status === 'syncing' || (r.progress != null && r.status !== 'ready');
}

/**
 * While `active`, poll the project's clone progress (paused in a hidden tab).
 * `onProgress(list, done)` gets each answer; `done` is true for the last one, when nothing is running any more.
 */
export function useRepoProgress(projectId, active, onProgress) {
  const report = useRef(onProgress);
  report.current = onProgress;

  useEffect(() => {
    if (!active) return undefined;

    let live = true;
    let timer = null;

    const poll = async () => {
      if (!live) return;
      // Pause while tab is hidden; resume on visibilitychange (see listener below)
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(poll, 1500);
        return;
      }

      try {
        const r = await api.get(`/api/projects/${projectId}/repos/progress`);
        if (!live) return;
        const list = r.repos || [];
        const done = list.length > 0 && !list.some(isRepoInProgress);
        report.current(list, done);
        if (done) return;
      } catch { /* non-fatal — keep trying */ }

      timer = setTimeout(poll, 1500);
    };

    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        clearTimeout(timer);
        poll();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    poll();

    return () => {
      live = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
  }, [active, projectId]);
}

/** A repository with its progress answer merged in. */
export function withProgress(repo, list) {
  const upd = list.find((p) => p.id === repo.id);
  return upd ? { ...repo, status: upd.status, progress: upd.progress ?? null, last_error: upd.lastError ?? repo.last_error,
    default_branch: upd.defaultBranch ?? repo.default_branch, last_synced_at: upd.lastSyncedAt ?? repo.last_synced_at } : repo;
}
