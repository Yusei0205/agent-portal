import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { repoChecks } from '../lib/projectSetup.js';
import { projectRights } from '../lib/useProjectAccess.js';
import { isRepoInProgress, useRepoProgress, withProgress } from '../lib/useRepoProgress.js';
import { formatRelative } from '../lib/util.js';
import { PageHeader } from '../components/PageHeader.jsx';
import { SetupSteps } from '../components/SetupSteps.jsx';
import { ToastShelf, useToast } from '../components/Toast.jsx';

const STATES = {
  new: ['Not cloned', 'badge-neutral'],
  cloning: ['Cloning', 'badge-info'],
  syncing: ['Syncing', 'badge-info'],
  ready: ['Ready', 'badge-success'],
  error: ['Failed', 'badge-error'],
};

function Repositories({ projectId, sections, canEdit, onReload, toast }) {
  const data = sections.repos?.data;
  // progress answers apply to the list they were polled for, and lapse when a newer list arrives
  const [polled, setPolled] = useState({ data: null, list: [] });
  // 'scan' and the ids of repositories being retried, each held until the reload is in
  const [busy, setBusy] = useState(() => new Set());
  const hold = (key, on) => setBusy((old) => { const next = new Set(old); if (on) next.add(key); else next.delete(key); return next; });
  const repos = (data?.repos ?? []).map((r) => (polled.data === data ? withProgress(r, polled.list) : r));
  useRepoProgress(projectId, repos.some(isRepoInProgress), (list, done) => {
    setPolled({ data, list });
    if (done) onReload(); // Branch, Last synced and Checks
  });

  const checklist = sections.checklists?.data?.checklist;
  const base = `#/p/${encodeURIComponent(projectId)}`;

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

  const scan = async () => {
    hold('scan', true);
    try {
      await api.post(`/api/projects/${projectId}/checklists/generate`, { revision: checklist?.revision ?? 0 });
      toast('Scan finished', 'success');
      await onReload();
    } catch (err) {
      if (err.status === 409) {
        toast('The checklist changed. Try again.', 'error');
        await onReload();
      } else toast(err.message || 'Scan failed', 'error');
    } finally {
      hold('scan', false);
    }
  };

  const checks = (repo) => {
    if (sections.checklists?.error) return <span className="muted">Could not load</span>;
    if (!sections.checklists) return <span className="muted">Loading…</span>;
    const text = repoChecks(checklist?.analysis?.find((a) => a.repoId === repo.id));
    return <a href={`${base}/readiness`} aria-label={`${text}: readiness of ${repo.name}`}>{text}</a>;
  };

  return (
    <section aria-labelledby="ov-repos">
      <div className="row between wrap">
        <h2 id="ov-repos">Repositories</h2>
        {canEdit && repos.length > 0 && sections.checklists?.data && (
          <button type="button" className="btn btn-sm" onClick={scan} disabled={busy.has('scan')}>{busy.has('scan') ? 'Scanning…' : 'Scan now'}</button>
        )}
      </div>
      {!sections.repos && <p className="muted" role="status">Loading…</p>}
      {sections.repos?.error && (
        <p className="error-note" role="alert">Could not load the repositories. <button type="button" className="btn btn-sm" onClick={onReload}>Try again</button></p>
      )}
      {data && repos.length === 0 && <p className="muted">No repositories yet. <a href={`${base}/settings/repositories`}>Add one</a></p>}
      {repos.length > 0 && (
        <table className="table ov-repos" role="table">
          <thead role="rowgroup">
            <tr role="row">{['Repository', 'State', 'Branch', 'Last synced', 'Checks'].map((h) => <th key={h} role="columnheader" scope="col">{h}</th>)}</tr>
          </thead>
          <tbody role="rowgroup">
            {repos.map((repo) => {
              const [label, cls] = STATES[repo.status] ?? [repo.status, 'badge-neutral'];
              return (
                <tr key={repo.id} role="row">
                  <td role="cell" data-label="Repository"><a href={`${base}/settings/repositories/${encodeURIComponent(repo.id)}`}>{repo.name}</a></td>
                  <td role="cell" data-label="State">
                    <span className={`badge ${cls}`}>{label}</span>
                    {repo.status === 'error' && repo.last_error && <span className="error-note small">{repo.last_error}</span>}
                    {repo.status === 'error' && canEdit && (
                      <button type="button" className="btn btn-sm" onClick={() => retry(repo)} disabled={busy.has(repo.id)} aria-label={`Retry ${repo.name}`}>Retry</button>
                    )}
                  </td>
                  <td role="cell" data-label="Branch">{repo.default_branch || 'Not set'}</td>
                  <td role="cell" data-label="Last synced">{repo.last_synced_at ? formatRelative(repo.last_synced_at) : 'Never'}</td>
                  <td role="cell" data-label="Checks">{checks(repo)}</td>
                </tr>
              );
            })}
          </tbody>
        </table>
      )}
    </section>
  );
}

function Prerequisites({ projectId, sections }) {
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    api.get('/api/settings').then((data) => setSettings({ data }), () => setSettings({ error: true }));
  }, []);

  const provider = settings?.data?.provider;
  const signedOut = provider?.mode === 'bedrock' && provider.bedrockAuth === 'sso' && !provider.sso?.signedIn;
  const base = `#/p/${encodeURIComponent(projectId)}/settings`;
  const checks = [
    { label: 'Model provider configured', from: settings,
      ok: Boolean(provider?.mode && provider.mode !== 'demo' && !signedOut), fix: <a href="#/settings">Settings › Provider</a> },
    { label: 'At least one repository cloned and ready', from: sections.repos,
      ok: Boolean(sections.repos?.data?.repos?.some((r) => r.status === 'ready')), fix: <a href={`${base}/repositories`}>Repositories</a> },
    { label: 'At least one team member added', from: sections.members,
      ok: (sections.members?.data?.members?.length ?? 0) > 1, fix: <a href={`${base}/team`}>Team and permissions</a> }, // more than just the owner
  ];

  return (
    <section aria-labelledby="ov-prereq">
      <h2 id="ov-prereq">Before agents can run</h2>
      <ul className="checklist">
        {checks.map((c) => (
          <li key={c.label} className={`checklist-item ${c.ok ? 'ok' : 'pending'}`}>
            <span className="checklist-icon" aria-hidden="true">{c.ok ? '✓' : '○'}</span>
            <span>{c.label}</span>
            <span className={c.ok ? 'sr-only' : 'muted small'}>
              {c.ok ? 'Done' : !c.from ? 'Loading…' : c.from.error ? 'Could not load' : <>— not yet · {c.fix}</>}
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

function Next({ progress }) {
  const { next, loading } = progress;
  if (loading) return <p className="muted" role="status">Loading…</p>;
  if (!next) return <p>Setup is complete</p>;
  const action = next.action[0].toUpperCase() + next.action.slice(1);
  return (
    <div className="row wrap gap-sm ov-next">
      {/* a step that could not be read is not known to be open */}
      <p>{next.state === 'check' ? `Could not check: ${next.label}` : `Next: ${next.action}`}</p>
      <a className="btn btn-primary" href={next.href}>{next.state === 'check' ? `Check ${next.label}` : action}</a>
    </div>
  );
}

/**
 * The project's Overview: the next step, every repository's state, the setup steps and what agents still need.
 * `sections`, `steps` and `progress` come from useProjectSetup, which App loads once; `onReload` refetches repositories and checklist.
 */
export function Overview({ projectId, project, steps, progress, sections, user, onReload }) {
  const { toasts, toast, removeToast } = useToast();
  const members = sections.members;
  // the server says the project is not there for this person; any other failure stays with its own part
  const refused = [403, 404].includes(members?.status);
  const { canEdit } = projectRights(members?.data?.members ?? [], user);

  return (
    <div className="page">
      <PageHeader title={project?.name ?? 'Overview'} description={project?.description} />
      {refused ? <p className="error-note" role="alert">{members.error}</p> : (
        <div className="stack">
          <Next progress={progress} />
          <Repositories projectId={projectId} sections={sections} canEdit={canEdit} onReload={onReload} toast={toast} />
          <section aria-labelledby="setup-overview-steps">
            <h2 id="setup-overview-steps">Project setup</h2>
            <SetupSteps steps={steps} />
          </section>
          <Prerequisites projectId={projectId} sections={sections} />
        </div>
      )}
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}

export default Overview;
