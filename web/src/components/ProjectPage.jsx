import { PageHeader } from './PageHeader.jsx';
import { ConfirmDialog, useConfirm } from './ConfirmDialog.jsx';
import { ToastShelf, useToast } from './Toast.jsx';
import { useProjectAccess } from '../lib/useProjectAccess.js';

/**
 * A project page: heading, loading and failed states, confirmations and toasts.
 * `children` is called with the project's access once it has loaded.
 */
export function ProjectPage({ projectId, user, title, children }) {
  const access = useProjectAccess(projectId, user);
  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();
  const { project, state, error, reload } = access;

  return (
    <div className="page">
      <PageHeader title={title} description={project?.description ? `${project.name} — ${project.description}` : project?.name} />
      {state === 'loading' && <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>}
      {(state === 'error' || state === 'denied') && (
        <div className="stack">
          <p className="error-note" role="alert">{error}</p>
          {state === 'error' && <div><button type="button" className="btn" onClick={reload}>Try again</button></div>}
        </div>
      )}
      {state === 'ready' && children({ ...access, toast, requestConfirm })}
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
