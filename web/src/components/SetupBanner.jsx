import { useState } from 'react';
import { useProjectSetup } from '../lib/useProjectSetup.js';

const key = (projectId) => `setup-banner-dismissed:${projectId}`;
const dismissed = (projectId) => { try { return sessionStorage.getItem(key(projectId)) === '1'; } catch { return false; } };

/** Reminds about open required setup steps on Sessions and Workspaces. Never blocks. */
export function SetupBanner({ projectId, refreshKey }) {
  const { progress } = useProjectSetup(projectId, refreshKey);
  const [hiddenFor, setHiddenFor] = useState(null);
  if (!projectId || progress.loading || progress.requiredOpen === 0 || !progress.next) return null;
  if (hiddenFor === projectId || dismissed(projectId)) return null;
  const dismiss = () => {
    try { sessionStorage.setItem(key(projectId), '1'); } catch {}
    setHiddenFor(projectId);
  };
  return (
    <section className="advanced-page-bar setup-banner" aria-label="Project setup">
      <span>
        Project setup: {progress.done} of {progress.total} done. Next: <a href={progress.next.href}>{progress.next.action}</a>.
      </span>
      <button type="button" className="btn btn-secondary btn-sm" onClick={dismiss}>Dismiss</button>
    </section>
  );
}
