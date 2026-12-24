/**
 * New project in three steps: `#/projects/new`, then `…/new/<id>/repositories` and `…/new/<id>/scan`.
 * The address holds the progress, so a reload or Back continues with the same project.
 */
import { useEffect, useRef, useState } from 'react';
import { api } from '../lib/api.js';
import { navigate, navigateReplace } from '../lib/router.js';
import { repoChecks } from '../lib/projectSetup.js';
import { isRepoInProgress, useRepoProgress, withProgress } from '../lib/useRepoProgress.js';
import { HubContext, PageHeader } from '../components/PageHeader.jsx';
import { ProjectPage } from '../components/ProjectPage.jsx';
import { WizardProgress } from '../components/WizardProgress.jsx';
import { MoreOptions } from '../components/ModuleLayout.jsx';
import { RepoState, useRepoRetry } from '../components/RepoState.jsx';
import { ConnectionsPage } from './ConnectionsPage.jsx';
import { AddRepositories } from './hub/AddRepositories.jsx';
import { RepoProgressBar } from './hub/Repositories.jsx';

const STEPS = ['name', 'repositories', 'scan'];
const STEP_LABELS = { name: 'Name it', repositories: 'Repositories', scan: 'First scan' };
const stepHref = (id, step) => `/projects/new/${encodeURIComponent(id)}/${step}`;

// The create under way. It outlives the page, so coming back waits for it instead of offering to create again.
let creating = null;

// hosted portals keep no copy to read, so 'unavailable' is that scan's final answer
const isCovered = (analysis) => ['ready', 'unavailable'].includes(analysis?.status);

function Progress({ step }) {
  return (
    <>
      <WizardProgress steps={STEPS} current={step} labels={STEP_LABELS} />
      <p className="muted small">Step {STEPS.indexOf(step) + 1} of {STEPS.length}</p>
    </>
  );
}

function NameStep({ user, onProjectsChange }) {
  // what was typed survives a trip elsewhere, for example to connect a Git host
  const draftKey = `new-project:${user.id}`;
  const readDraft = () => { try { return JSON.parse(sessionStorage.getItem(draftKey)) ?? {}; } catch { return {}; } };
  const [draft, setDraft] = useState(readDraft);
  const { name = '', description = '' } = draft;
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [noGit, setNoGit] = useState(false);
  const alive = useRef(true);

  const type = (patch) => {
    const next = { ...draft, ...patch };
    setDraft(next);
    try { sessionStorage.setItem(draftKey, JSON.stringify(next)); } catch { /* storage is optional */ }
  };

  const follow = (pending) => {
    setBusy(true);
    setError('');
    pending.then(
      // replaced, so Back never returns to a form that would create a second project
      (id) => { if (alive.current) navigateReplace(stepHref(id, 'repositories')); },
      (err) => { if (alive.current) { setDraft(readDraft()); setError(err.message || 'Failed to create project'); setBusy(false); } },
    );
  };

  useEffect(() => {
    alive.current = true;
    if (creating) follow(creating);
    api.get('/api/git-connections').then((r) => { if (alive.current) setNoGit(!r.connections?.length); }, () => {});
    return () => { alive.current = false; };
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  const submit = (e) => {
    e.preventDefault();
    if (creating) return;
    if (!name.trim()) { setError('Name is required'); return; }
    // forgotten while in flight, so a reload cannot offer the same project again; put back if the request fails
    try { sessionStorage.removeItem(draftKey); } catch { /* storage is optional */ }
    // a reload aborts the request too, and that is not a failure to put back
    let leaving = false;
    const leave = () => { leaving = true; };
    window.addEventListener('beforeunload', leave);
    creating = api.post('/api/projects', { name: name.trim(), description: description.trim() })
      .catch((err) => {
        try { if (!leaving) sessionStorage.setItem(draftKey, JSON.stringify(draft)); } catch { /* storage is optional */ }
        throw err;
      })
      .then(async (r) => {
        await onProjectsChange();
        return r.project.id;
      })
      .finally(() => { window.removeEventListener('beforeunload', leave); creating = null; });
    follow(creating);
  };

  return (
    <div className="page">
      <PageHeader title="New project" description="A project keeps its repositories, sessions and knowledge together." />
      <Progress step="name" />
      <form onSubmit={submit} className="stack" noValidate>
        <div className="field">
          <label htmlFor="np-name">Name</label>
          <input id="np-name" type="text" value={name} onChange={(e) => type({ name: e.target.value })} readOnly={busy} required autoFocus
            maxLength={120} placeholder="e.g. Refund service" aria-describedby={error ? 'np-error' : undefined} />
        </div>
        <MoreOptions names={['Description']}>
          <div className="field">
            <label htmlFor="np-desc">Description</label>
            <textarea id="np-desc" value={description} onChange={(e) => type({ description: e.target.value })} readOnly={busy} rows={3} maxLength={500}
              placeholder="Brief description of the project" />
          </div>
        </MoreOptions>
        {error && <p id="np-error" className="error-note" role="alert">{error}</p>}
        <div><button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create project'}</button></div>
      </form>
      {noGit && (
        <section aria-labelledby="np-git">
          <h2 id="np-git">Connect your Git host (optional)</h2>
          <p className="muted">You can also do this later, under My sign-ins.</p>
          <HubContext.Provider value={true}><ConnectionsPage user={user} /></HubContext.Provider>
        </section>
      )}
    </div>
  );
}

function RepositoriesStep({ projectId, repos, canEdit, reload }) {
  const [busy, setBusy] = useState(false);
  return (
    <div className="stack">
      <Progress step="repositories" />
      {canEdit
        ? <AddRepositories projectId={projectId} existingRepos={repos} onAdded={reload} onBusyChange={setBusy} />
        : <p>Editors and owners can add repositories.</p>}
      <p role="status">{repos.length ? `In this project: ${repos.map((r) => r.name).join(', ')}` : 'No repositories in this project yet.'}</p>
      <div className="row wrap gap-sm">
        <button type="button" className="btn btn-primary" disabled={busy} onClick={() => navigate(stepHref(projectId, 'scan'))}>Continue</button>
        <button type="button" className="btn" disabled={busy} onClick={() => navigate(`/p/${encodeURIComponent(projectId)}/overview`)}>Skip for now</button>
      </div>
    </div>
  );
}

/**
 * The checklist scan's answer for these repositories. The server scans after each clone; when two finish together one scan
 * can be lost, so once everything has settled this asks for one, a single time.
 */
function useScan(projectId, repos, canEdit) {
  const [scan, setScan] = useState({ waiting: true });
  const asked = useRef(false);
  const settled = repos.length > 0 && !repos.some(isRepoInProgress);
  const key = repos.map((r) => `${r.id}:${r.status}`).join();

  useEffect(() => {
    let live = true;
    let timer;
    const url = `/api/projects/${projectId}/checklists`;
    const load = async (tries) => {
      try {
        const { checklist } = await api.get(url);
        if (!live) return;
        const covered = repos.every((r) => r.status !== 'ready'
          || isCovered(checklist?.analysis?.find((a) => a.repoId === r.id)));
        setScan({ key, checklist, waiting: !covered });
        if (covered) return;
        if (tries > 0) { timer = setTimeout(load, 2000, tries - 1); return; }
        if (!settled) return;
        if (canEdit && !asked.current) {
          asked.current = true;
          // a 409 means another scan got there first; its answer is read below
          await api.post(`${url}/generate`, { revision: checklist?.revision ?? 0 }).catch(() => {});
          if (live) load(0);
          return;
        }
        setScan({ key, checklist, waiting: false });
      } catch {
        if (live) setScan({ key, error: true });
      }
    };
    load(3);
    return () => { live = false; clearTimeout(timer); };
  }, [projectId, key, settled, canEdit]); // eslint-disable-line react-hooks/exhaustive-deps

  // an answer for earlier states says nothing yet about a repository that has just become ready
  return scan.key === key ? scan : { ...scan, waiting: true };
}

function ScanStep({ projectId, repos: loaded, canEdit, reload, toast }) {
  // progress answers apply to the list they were polled for, and lapse when a newer list arrives
  const [polled, setPolled] = useState({ for: null, list: [] });
  const repos = loaded.map((r) => (polled.for === loaded ? withProgress(r, polled.list) : r));
  useRepoProgress(projectId, repos.some(isRepoInProgress), (list, done) => {
    setPolled({ for: loaded, list });
    if (done) reload();
  });
  const [retrying, retry] = useRepoRetry(projectId, reload, toast);
  const scan = useScan(projectId, repos, canEdit);
  const base = `#/p/${encodeURIComponent(projectId)}`;

  const checks = (repo) => {
    if (scan.error) return 'Checks: could not load';
    const analysis = scan.checklist?.analysis?.find((a) => a.repoId === repo.id);
    const text = scan.waiting && !isCovered(analysis) ? 'Checking…' : repoChecks(analysis);
    return <>Checks: <a href={`${base}/readiness`} aria-label={`${text}: readiness of ${repo.name}`}>{text}</a></>;
  };

  const count = (status) => repos.filter((r) => r.status === status).length;

  return (
    <div className="stack">
      <Progress step="scan" />
      <div className="row wrap gap-sm">
        <a className="btn btn-primary" href={`${base}/overview`}>Open project</a>
        <span className="muted">This carries on in the background.</span>
      </div>
      {repos.length === 0 && <p>No repositories yet. <a href={`#${stepHref(projectId, 'repositories')}`}>Add repositories</a></p>}
      {repos.length > 0 && (
        <p className="sr-only" role="status">{`${count('ready')} of ${repos.length} repositories ready, ${count('error')} failed`}</p>
      )}
      <ul className="np-repos" aria-label="Repositories">
        {repos.map((repo) => (
          <li key={repo.id}>
            <div className="row wrap gap-sm">
              <h2>{repo.name}</h2>
              <RepoState repo={repo} canRetry={canEdit} busy={retrying.has(repo.id)} onRetry={retry} />
            </div>
            {repo.progress && repo.status !== 'ready' && <RepoProgressBar repoName={repo.name} progress={repo.progress} />}
            {repo.status === 'ready' && <p>{checks(repo)}</p>}
          </li>
        ))}
      </ul>
    </div>
  );
}

export function NewProject({ user, createdId, step, onProjectsChange }) {
  const current = !createdId ? 'name' : step === 'scan' ? 'scan' : 'repositories';
  const root = useRef(null);

  // a new step is announced by focus on its heading; step 1 keeps it on the name field
  useEffect(() => {
    if (current === 'name') return;
    const heading = root.current.querySelector('h1');
    heading.tabIndex = -1;
    heading.focus();
  }, [current]);

  const Step = current === 'scan' ? ScanStep : RepositoriesStep;

  return (
    <div className="new-project" ref={root}>
      {current === 'name' ? <NameStep user={user} onProjectsChange={onProjectsChange} /> : (
        <ProjectPage key={`${createdId}:${current}`} projectId={createdId} user={user}
          title={current === 'scan' ? 'First scan' : 'Choose repositories'}>
          {(access) => <Step projectId={createdId} {...access} />}
        </ProjectPage>
      )}
    </div>
  );
}

export default NewProject;
