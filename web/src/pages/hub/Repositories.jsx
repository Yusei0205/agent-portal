import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../../lib/api.js';
import { navigate, navigateReplace, parseRoute } from '../../lib/router.js';
import { Icon } from '../../components/Icon.jsx';
import { useConfirm, ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../../components/Toast.jsx';
import { ModuleLayout } from '../../components/ModuleLayout.jsx';
import { NewSessionDialog } from '../sessions/NewSessionDialog.jsx';
import { syncGoal } from '../../lib/repoSync.js';
import { GraphExcludes } from './GraphExcludes.jsx';
import { AddReposModal } from './AddRepositories.jsx';
import { WorkspacesList } from '../Workspaces.jsx';

// ── Status badge ──────────────────────────────────────────────────────────────

const STATUS_CLASS = {
  new:     'badge-neutral',
  cloning: 'badge-info',
  syncing: 'badge-info',
  ready:   'badge-success',
  error:   'badge-error',
};

function StatusBadge({ status }) {
  const cls = STATUS_CLASS[status] || 'badge-neutral';
  return <span className={`badge ${cls}`}>{status}</span>;
}

// ── Clone / sync progress helpers ────────────────────────────────────────────

const PHASE_ORDER = ['connecting','counting','compressing','receiving','resolving','checkout','finalizing'];
const STEP_PHASES = ['connecting','receiving','resolving','checkout'];
const STEP_LABELS = { connecting:'Connecting', receiving:'Receiving', resolving:'Resolving', checkout:'Checkout' };

/** True while any operation (clone or re-sync) is running on this repo. */
function isRepoInProgress(r) {
  return r.status === 'cloning' || r.status === 'syncing' || r.progress != null;
}

/** "45s" or "1m 12s" since startedAt ISO string. */
function formatElapsed(startedAt) {
  if (!startedAt) return '';
  const secs = Math.max(0, Math.round((Date.now() - Date.parse(startedAt)) / 1000));
  if (secs < 60) return `${secs}s`;
  return `${Math.floor(secs / 60)}m ${secs % 60}s`;
}

/**
 * Compact progress bar shown inside a repo card while cloning/syncing.
 * Respects prefers-reduced-motion for the indeterminate animation.
 */
function RepoProgressBar({ repoName, progress }) {
  const [elapsed, setElapsed] = useState(() => formatElapsed(progress.startedAt));

  useEffect(() => {
    const tid = setInterval(() => setElapsed(formatElapsed(progress.startedAt)), 1000);
    return () => clearInterval(tid);
  }, [progress.startedAt]);

  const { phase, phaseLabel, percent, detail } = progress;
  const isDeterminate = percent !== null && percent !== undefined;
  const phaseIdx      = PHASE_ORDER.indexOf(phase ?? '');

  return (
    <div className="repo-progress">
      {/* Phase label + percent + elapsed */}
      <div className="repo-progress-header">
        <span className="repo-progress-phase">{phaseLabel || phase || 'Starting…'}</span>
        <span className="repo-progress-pct">
          {isDeterminate ? `${Math.round(percent)}% · ` : ''}{elapsed}
        </span>
      </div>

      {/* Progress bar — determinate or indeterminate */}
      <div
        className="progress-track"
        role="progressbar"
        aria-label={`${repoName} clone progress`}
        aria-valuemin={0}
        aria-valuemax={100}
        {...(isDeterminate ? { 'aria-valuenow': Math.round(percent) } : {})}
      >
        <div
          className={`progress-fill${isDeterminate ? '' : ' is-indeterminate'}`}
          style={isDeterminate ? { width: `${Math.max(2, percent)}%` } : undefined}
        />
      </div>

      {/* Speed / object count detail */}
      {detail && <div className="repo-progress-detail">{detail}</div>}

      {/* Abbreviated phase steps */}
      <div className="repo-phase-steps" aria-hidden="true">
        {STEP_PHASES.map((p, i) => {
          const idx      = PHASE_ORDER.indexOf(p);
          const isDone   = phaseIdx > idx;
          const isActive = phaseIdx === idx;
          return [
            i > 0 ? <span key={`sep-${p}`} className="repo-phase-sep">→</span> : null,
            <span
              key={p}
              className={`repo-phase-step${isActive ? ' is-active' : isDone ? ' is-done' : ''}`}
            >
              {STEP_LABELS[p]}
            </span>,
          ];
        })}
      </div>
    </div>
  );
}
const FILTERS = [
  { id: 'all', label: 'All', matches: () => true },
  { id: 'ready', label: 'Ready', matches: (r) => r.status === 'ready' && !isRepoInProgress(r) },
  { id: 'failed', label: 'Failed', matches: (r) => r.status === 'error' },
  { id: 'working', label: 'Working', matches: isRepoInProgress },
];

function InitializeRepository({ projectId, repo, onStarted }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function submit(event) {
    event.preventDefault();
    const branch = new FormData(event.currentTarget).get('branch');
    setBusy(true);
    try {
      const result = await api.post(`/api/projects/${projectId}/repos/${repo.id}/initialize`, { branch });
      onStarted(result.branch);
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form className="stack" onSubmit={submit}>
      <p>{repo.last_error === 'This repository is empty.' ? repo.last_error : 'Branch unavailable. Check Branches or use Sync to check again.'} Initialize only an empty repository. This pushes README.md and starts a sync.</p>
      <div className="field">
        <label htmlFor={'init-' + repo.id}>Initial branch</label>
        <input type="text" id={'init-' + repo.id} name="branch" required defaultValue={repo.default_branch || 'main'} maxLength={255} />
      </div>
      {error && <p className="error-note" role="alert">{error}</p>}
      <div><button disabled={busy} className="btn btn-primary">{busy ? 'Initializing…' : 'Initialize repository'}</button></div>
    </form>
  );
}

/**
 * A repository's code graph: built once from here (the cloud runner clones the latest commit and runs graphify), then loaded
 * by every session instead of each session building its own. A repository has a graph per branch (up to 5); a session loads
 * the graph of the branch it clones. See server/code-graph.ts.
 * @param {{ projectId: string, repo: { id: string, name: string }, toast: Function }} props
 */
function RepoCodeGraph({ projectId, repo, toast }) {
  const [state, setState] = useState(undefined); // undefined: loading; { status, unavailable, defaultBranch, built }
  const [busy, setBusy] = useState(false);
  const [branch, setBranch] = useState(''); // '' = the repository's default branch
  const [remote, setRemote] = useState(null); // the repository's branches, once asked for
  const [asking, setAsking] = useState(false);

  const load = useCallback(async () => {
    try {
      const d = await api.get(`/api/projects/${projectId}/code-map/${repo.id}/graph-status${branch ? `?branch=${encodeURIComponent(branch)}` : ''}`);
      setState({ status: d.status ?? null, unavailable: d.unavailable ?? null, defaultBranch: d.defaultBranch ?? '', built: d.branches ?? [] });
      return d.status ?? null;
    } catch {
      setState((prev) => prev ?? { status: null, unavailable: 'Could not read the code graph state.', defaultBranch: '', built: [] });
      return null;
    }
  }, [projectId, repo.id, branch]);

  const askBranches = async () => {
    setAsking(true);
    try {
      const d = await api.get(`/api/projects/${projectId}/repos/${repo.id}/branches`);
      if (d.error && !(d.branches ?? []).length) toast(`Could not list the branches: ${d.error}`, 'error');
      setRemote(d.branches ?? []);
    } catch (err) {
      toast(err.message || 'Could not list the branches', 'error');
    } finally {
      setAsking(false);
    }
  };

  useEffect(() => {
    let live = true;
    let timer = null;
    const tick = async () => {
      const st = await load();
      if (live && st?.state === 'running') timer = setTimeout(tick, 4000);
    };
    tick();
    return () => { live = false; if (timer) clearTimeout(timer); };
  }, [load]);

  const build = async () => {
    setBusy(true);
    try {
      const d = await api.post(`/api/projects/${projectId}/code-map/${repo.id}/build`, branch ? { branch } : {});
      setState((prev) => ({ ...(prev ?? {}), status: d.status ?? null }));
      // Poll while it runs.
      const poll = async () => { const st = await load(); if (st?.state === 'running') setTimeout(poll, 4000); };
      setTimeout(poll, 4000);
    } catch (err) {
      toast(err.message || 'Could not start the code graph build', 'error');
    } finally {
      setBusy(false);
    }
  };

  const running0 = state?.status?.state === 'running';
  const [, setTick] = useState(0);
  useEffect(() => {
    if (!running0) return undefined;
    const t = setInterval(() => setTick((n) => n + 1), 1000);
    return () => clearInterval(t);
  }, [running0]);

  if (state === undefined) return null;
  const st = state.status;
  const running = st?.state === 'running';
  const canBuild = !state.unavailable;
  const determinate = running && typeof st.percent === 'number';
  const shown = branch || state.defaultBranch;
  const builtSet = new Set((state.built ?? []).map((b) => b.branch));
  const choices = [...new Set([state.defaultBranch, ...(state.built ?? []).map((b) => b.branch), ...(remote ?? []), branch].filter(Boolean))];
  return (
    <div style={{ marginTop: '0.25em' }}>
    <p className="small" style={{ margin: 0 }}>
      <span className="muted">Code graph{choices.length > 1 || remote ? '' : shown ? ` of ${shown}` : ''}: </span>
      {(choices.length > 1 || remote) && (
        <select className="select-inline" value={shown} onChange={(e) => setBranch(e.target.value === state.defaultBranch ? '' : e.target.value)}
          aria-label={`Branch of ${repo.name} to build or view the code graph of`} style={{ marginRight: '0.5em' }}>
          {choices.map((b) => (
            <option key={b} value={b}>{b}{b === state.defaultBranch ? ' (default)' : ''}{builtSet.has(b) ? ' · graph' : ''}</option>
          ))}
        </select>
      )}
      {!remote && canBuild && (
        <button type="button" className="btn btn-sm btn-ghost" onClick={askBranches} disabled={asking} style={{ marginRight: '0.5em' }}
          aria-label={`Choose another branch of ${repo.name}`}>
          {asking ? 'Loading branches…' : 'Other branch…'}
        </button>
      )}
      {running && <strong>building{determinate ? ` ${Math.round(st.percent)}%` : '…'} <span className="muted">{formatElapsed(st.at)}</span></strong>}
      {!running && st?.state === 'ready' && (
        <strong>
          ready
          <span className="muted"> · {Number(st.nodes ?? 0).toLocaleString('en-US')} items{st.version ? ` · built ${String(st.version).slice(0, 10)}` : ''}{st.commit ? ` · commit ${String(st.commit).slice(0, 7)}` : ''}</span>
        </strong>
      )}
      {!running && st?.state === 'ready' && !st.stored && <span className="muted"> (in the Code map only: not saved for sessions{st.message ? `, ${st.message}` : ''})</span>}
      {!running && st?.state === 'failed' && <span className="small" style={{ color: "var(--danger)" }}>failed: {st.message}</span>}
      {!running && !st && <span className="muted">not built{shown ? ` for ${shown}` : ''}. Sessions read the code as usual.</span>}
      {canBuild && (
        <button type="button" className="btn btn-sm" style={{ marginLeft: '0.5em' }} onClick={build} disabled={busy || running}
          aria-label={`${st?.state === 'ready' ? 'Update' : 'Build'} the code graph of ${repo.name}${shown ? ` (${shown})` : ''}`}>
          {running ? 'Building…' : st?.state === 'ready' ? 'Update graph' : st?.state === 'failed' ? 'Try again' : 'Build graph'}
        </button>
      )}
      {!canBuild && !st && <span className="muted small"> {state.unavailable}</span>}
    </p>
    {running && (
      <div className="repo-progress" style={{ marginTop: 6 }}>
        <div
          className="progress-track"
          role="progressbar"
          aria-label={`${repo.name} code graph progress`}
          aria-valuemin={0}
          aria-valuemax={100}
          {...(determinate ? { 'aria-valuenow': Math.round(st.percent) } : {})}
        >
          <div className={`progress-fill${determinate ? '' : ' is-indeterminate'}`} style={determinate ? { width: `${Math.max(2, st.percent)}%` } : undefined} />
        </div>
        <div className="repo-progress-detail">
          {st.detail || st.message || 'Starting…'}
          {' · '}<span className="muted">A large repository can take 30 minutes or more. You can leave this page; the build carries on.</span>
        </div>
      </div>
    )}
    <GraphExcludes
      projectId={projectId}
      repoId={repo.id}
      repoName={repo.name}
      branch={branch}
      refreshKey={`${st?.state ?? ''}:${st?.version ?? ''}`}
      onRebuild={() => {
        const poll = async () => { const next = await load(); if (next?.state === 'running') setTimeout(poll, 4000); };
        setTimeout(poll, 1500);
      }}
    />
    </div>
  );
}

/**
 * The project's repositories: the list, the open one's details (the address names it) and, below, the named groups.
 * @param {{ projectId: string, selectedId?: string }} props
 */
export function Repositories({ projectId, selectedId }) {
  const [repos, setRepos] = useState(null);
  const [error, setError] = useState(null);
  const [filter, setFilter] = useState('all');
  // The open repository that has matched the filter: it stays listed when its own status changes.
  const kept = useRef(null);
  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();

  const load = useCallback(() => {
    setRepos(null);
    setError(null);
    api.get(`/api/projects/${projectId}/repos`)
      .then((r) => setRepos(r.repos || []))
      .catch(setError);
  }, [projectId]);
  useEffect(() => { load(); }, [load]);

  const base = `/p/${encodeURIComponent(projectId)}/settings/repositories`;
  const repoPath = (repoId) => `${base}/${encodeURIComponent(repoId)}`;

  const [showModal,   setShowModal]   = useState(false);
  const [expanded,    setExpanded]    = useState({});
  const [branches,    setBranches]    = useState({});
  const [syncing,     setSyncing]     = useState(null); // {repo, branch}: the repository and branch whose docs and skills a session will update
  const [justSynced,  setJustSynced]  = useState({});  // { [id]: true } — brief success flash
  const [liveMessage, setLiveMessage] = useState('');  // aria-live announcement text

  // ── Progress polling ─────────────────────────────────────────────────────
  // anyInProgress flips true → false as repos finish, which both starts and
  // stops the effect.  Visibility pausing and cleanup are handled inside.
  const anyInProgress = (repos ?? []).some(isRepoInProgress);

  useEffect(() => {
    if (!anyInProgress) return;

    let active = true;
    let timer  = null;

    const poll = async () => {
      if (!active) return;
      // Pause while tab is hidden; resume on visibilitychange (see listener below)
      if (document.visibilityState === 'hidden') {
        timer = setTimeout(poll, 1500);
        return;
      }

      try {
        const r = await api.get(`/api/projects/${projectId}/repos/progress`);
        if (!active) return;

        const progressList = r.repos || [];
        const stillActive  = progressList.some(isRepoInProgress);

        // Merge lightweight progress snapshot into full repo list
        setRepos((prev) =>
          prev.map((repo) => {
            const upd = progressList.find((p) => p.id === repo.id);
            if (!upd) return repo;
            return {
              ...repo,
              status:     upd.status,
              progress:   upd.progress    ?? null,
              last_error: upd.lastError   ?? repo.last_error,
            };
          }),
        );

        if (!stillActive && progressList.length > 0) {
          // All repos done — full refresh to pick up last_synced_at / default branch.
          // Not guarded by `active` so it fires even after effect cleanup.
          const doneIds = progressList.map((p) => p.id);
          api.get(`/api/projects/${projectId}/repos`)
            .then((full) => {
              setRepos(full.repos || []);
              const synced = {};
              const failed = [];
              for (const repo of (full.repos || [])) {
                if (!doneIds.includes(repo.id)) continue;
                if (repo.status === 'ready') synced[repo.id] = true;
                if (repo.status === 'error') failed.push(repo.name);
              }
              if (Object.keys(synced).length > 0) {
                const names = (full.repos || [])
                  .filter((repo) => synced[repo.id])
                  .map((repo)  => repo.name)
                  .join(', ');
                setJustSynced(synced);
                setLiveMessage(`${names} synced successfully`);
                setTimeout(() => { setJustSynced({}); setLiveMessage(''); }, 3500);
              }
              if (failed.length > 0) {
                setLiveMessage(`Sync failed for: ${failed.join(', ')}`);
                setTimeout(() => setLiveMessage(''), 5000);
              }
            })
            .catch(() => {});
          return; // stop polling loop
        }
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
      active = false;
      clearTimeout(timer);
      document.removeEventListener('visibilitychange', onVisibility);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anyInProgress, projectId]);

  // With a filter on and no repository in the address, pin the shown one so its change does not drop it from the list.
  const pin = (repoId) => {
    if (selectedId || filter === 'all') return;
    kept.current = repoId;
    navigateReplace(repoPath(repoId));
  };

  const sync = async (repoId) => {
    pin(repoId);
    try {
      await api.post(`/api/projects/${projectId}/repos/${repoId}/sync`);
      setRepos((prev) =>
        prev.map((r) => r.id === repoId
          ? { ...r, status: 'cloning', progress: null, last_error: null }
          : r),
      );
    } catch (err) {
      if (err.status === 409) {
        // Already syncing — attach to the existing progress stream
        setRepos((prev) =>
          prev.map((r) => r.id === repoId ? { ...r, status: 'cloning', last_error: null } : r),
        );
      } else {
        toast(err.message || 'Sync failed', 'error');
      }
    }
  };

  /** The branch new sessions start from for this repository. */
  const makeDefault = async (repo, branch) => {
    try {
      await api.put(`/api/projects/${projectId}/repos/${repo.id}/default-branch`, { branch });
      setRepos((prev) => prev.map((r) => r.id === repo.id ? { ...r, default_branch: branch } : r));
      setBranches((prev) => ({ ...prev, [repo.id]: [branch, ...(prev[repo.id] || []).filter((b) => b !== branch)] }));
      setLiveMessage(`${branch} is now the default branch of ${repo.name}`);
      toast(`Default branch of ${repo.name} is now ${branch}`, 'success');
    } catch (err) {
      toast(err.message || 'Could not change the default branch', 'error');
    }
  };

  const remove = async (repoId) => {
    const ok = await requestConfirm('Remove this repository from the project?', 'Remove', 'danger');
    if (!ok) return;
    try {
      await api.delete(`/api/projects/${projectId}/repos/${repoId}`);
      const drop = () => setRepos((prev) => prev.filter((r) => r.id !== repoId));
      if (parseRoute().rest[1] !== repoId) return drop();
      // Leave the address first, so it never reads as naming a missing repository.
      window.addEventListener('hashchange', drop, { once: true });
      navigateReplace(base);
    } catch (err) {
      toast(err.message || 'Failed to remove repository', 'error');
    }
  };

  const toggleBranches = async (repoId) => {
    setExpanded((prev) => ({ ...prev, [repoId]: !prev[repoId] }));
    if (!branches[repoId]) {
      try {
        const r = await api.get(`/api/projects/${projectId}/repos/${repoId}/branches`);
        setBranches((prev) => ({ ...prev, [repoId]: r.branches || [] }));
      } catch {
        setBranches((prev) => ({ ...prev, [repoId]: [] }));
      }
    }
  };

  const matches = FILTERS.find((f) => f.id === filter).matches;
  const selected = repos?.find((r) => r.id === selectedId);
  if (selected && matches(selected)) kept.current = selectedId;
  const items = (repos ?? []).filter((r) => matches(r) || (r.id === selectedId && kept.current === selectedId));

  // Back or a link to a repository the filter hides: show every repository rather than hide the one asked for.
  useEffect(() => {
    if (selected && kept.current !== selectedId && !matches(selected)) setFilter('all');
    // Not on filter changes: chooseFilter leaves the address itself.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [selectedId, Boolean(repos)]);

  const chooseFilter = (next) => {
    // Set here, not left to the next render: choosing the filter that is already on may not render.
    kept.current = selected && next.matches(selected) ? selectedId : null;
    setFilter(next.id);
    if (selected && !next.matches(selected)) navigateReplace(base);
  };
  const missing = Boolean(selectedId && repos && !repos.some((r) => r.id === selectedId));

  const details = (repo) => (
    <>
      <div className="module-actions">
        <h2>{repo.name}</h2>
        <span className="muted small">{repo.provider}</span>
        <StatusBadge status={repo.status} />
      </div>
      <div className="module-actions" style={{ marginTop: '0.5em' }}>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => sync(repo.id)}
          disabled={isRepoInProgress(repo)}
          aria-busy={isRepoInProgress(repo) || undefined}
        >
          {isRepoInProgress(repo) ? 'Syncing…' : repo.status === 'error' ? 'Retry' : 'Sync'}
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => setSyncing({ repo, branch: repo.default_branch || 'main' })}
          title="Start a session that updates the documentation and the agent skills (agent/skills/) from the latest code"
        >
          Update docs &amp; skills
        </button>
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => toggleBranches(repo.id)}
          aria-expanded={Boolean(expanded[repo.id])}
        >
          {expanded[repo.id] ? 'Hide branches' : 'Branches'}
        </button>
        <button
          type="button"
          className="btn-icon"
          onClick={() => remove(repo.id)}
          aria-label={`Remove ${repo.name}`}
          title="Remove repository"
        >
          <Icon name="x" size={14} />
        </button>
      </div>
      <p className="muted small" style={{ marginTop: '0.25em' }}>{repo.url}</p>
      <p className="small" style={{ marginTop: '0.25em' }}>
        <span className="muted">Default branch: </span>
        <strong>{repo.default_branch || 'not set'}</strong>
        <span className="muted"> — new sessions start from it. Open <em>Branches</em> to change it.</span>
      </p>
      <RepoCodeGraph projectId={projectId} repo={repo} toast={toast} />
      {repo.progress ? (
        <RepoProgressBar repoName={repo.name} progress={repo.progress} />
      ) : (
        <>
          {justSynced[repo.id] && (
            <p className="success-note small" style={{ marginTop: '0.5em' }}>✓ Synced just now</p>
          )}
          {repo.status === 'error' && /This repository is empty|Remote branch .* not found|No commit is checked out/i.test(repo.last_error) ? (
            <InitializeRepository projectId={projectId} repo={repo} onStarted={branch => {
              pin(repo.id);
              setBranches(prev => ({ ...prev, [repo.id]: [branch] }));
              setRepos(prev => prev.map(r => r.id === repo.id ?
                { ...r, default_branch: branch, status: 'cloning', last_error: null } : r));
            }} />
          ) : repo.last_error && (
            <p className="error-note small" style={{ marginTop: '0.25em' }}>{repo.last_error}</p>
          )}
        </>
      )}
      {expanded[repo.id] && (
        <div style={{ marginTop: '0.5em' }}>
          {branches[repo.id]?.length ? (
            <ul className="branch-list">
              {branches[repo.id].map((b) => (
                <li key={b} className="branch-item muted small">
                  {b}
                  <button
                    type="button"
                    className="btn btn-sm"
                    style={{ marginLeft: '0.5em' }}
                    onClick={() => setSyncing({ repo, branch: b })}
                    aria-label={`Update docs and skills of ${repo.name} from ${b}`}
                  >
                    Update docs &amp; skills
                  </button>
                  {b === repo.default_branch ? (
                    <span className="badge" style={{ marginLeft: '0.5em' }}>default</span>
                  ) : (
                    <button
                      type="button"
                      className="btn btn-sm"
                      style={{ marginLeft: '0.5em' }}
                      onClick={() => makeDefault(repo, b)}
                      aria-label={`Make ${b} the default branch of ${repo.name}`}
                    >
                      Make default
                    </button>
                  )}
                </li>
              ))}
            </ul>
          ) : (
            <p className="muted small">No branches found (repo may not be cloned yet).</p>
          )}
        </div>
      )}
    </>
  );

  return (
    <div className="page">
      {/* Polite live region — announces sync completion/failure to screen readers */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </div>

      <ModuleLayout
        title="Repositories"
        help="The code that agents work on in this project."
        action={{ label: 'Add repositories', onClick: () => setShowModal(true) }}
        filters={(
          <>
            {missing && <p className="error-note" role="status">This repository is no longer in the project</p>}
            {repos?.length > 0 && (
              <div className="module-filters" role="group" aria-label="Filter by status">
                {FILTERS.map((f) => (
                  <button key={f.id} type="button" className="btn btn-sm" aria-pressed={filter === f.id} onClick={() => chooseFilter(f)}>{f.label}</button>
                ))}
              </div>
            )}
          </>
        )}
        items={items}
        selectedId={selectedId}
        onSelect={(repoId) => navigate(repoPath(repoId))}
        renderRow={(repo) => ({
          title: repo.name,
          line: `${repo.provider} · ${repo.default_branch || 'no default branch'}`,
          status: <StatusBadge status={repo.status} />,
        })}
        renderDetails={details}
        state={error ? (error.status === 403 ? 'denied' : 'error') : repos ? 'ready' : 'loading'}
        error={error && (error.message || 'Failed to load repositories')}
        onRetry={load}
        empty={repos?.length
          ? { title: 'No repositories match this filter', body: 'Choose All to see every repository.' }
          : { title: 'No repositories yet', body: 'Add one to get started.' }}
      />

      {repos && <WorkspacesList projectId={projectId} repos={repos} />}

      {showModal && (
        <AddReposModal
          projectId={projectId}
          existingRepos={repos}
          onAdded={(newRepos) => setRepos((prev) => [...prev, ...newRepos])}
          onClose={() => setShowModal(false)}
        />
      )}

      {syncing && (
        <NewSessionDialog
          project={{ id: projectId, name: '' }}
          repos={repos}
          workspaces={[]}
          onClose={() => setSyncing(null)}
          initialRepoIds={[syncing.repo.id]}
          goalAsDraft
          initialGoal={syncGoal({ repoName: syncing.repo.name, branch: syncing.branch })}
        />
      )}

      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
