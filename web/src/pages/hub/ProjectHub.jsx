import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../../lib/api.js';
import { navigate, navigateReplace } from '../../lib/router.js';
import { formatRelative } from '../../lib/util.js';
import { Icon } from '../../components/Icon.jsx';
import { useFocusTrap } from '../../lib/useFocusTrap.js';
import { useConfirm, ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../../components/Toast.jsx';
import { PageHeader, SectionHead } from '../../components/PageHeader.jsx';
import { NewSessionDialog, ModelPicker } from '../sessions/NewSessionDialog.jsx';
import { syncGoal } from '../../lib/repoSync.js';
import { ProjectChecklists } from './ProjectChecklists.jsx';
import { GraphExcludes } from './GraphExcludes.jsx';
import { AutoFix } from './AutoFix.jsx';
import { Pipelines } from './Pipelines.jsx';
import { SetupSteps } from '../../components/SetupSteps.jsx';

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

// ── Add repos modal (Browse connection + URL tabs) ───────────────────────────

function CreateRepository({ projectId, connections, onNewRepos, onClose, busy, setBusy }) {
  const [readme, setReadme] = useState(true);
  const [error, setError] = useState('');
  const github = connections.filter(c => c.provider === 'github');
  if (!github.length) return <p><a href="#/connect/git">Add a GitHub connection</a> with repository creation permission first.</p>;
  async function submit(event) {
    event.preventDefault();
    const fields = Object.fromEntries(new FormData(event.currentTarget));
    setBusy(true);
    setError('');
    try {
      const { repo } = await api.post(`/api/projects/${projectId}/repos/github`, { ...fields, readme });
      onNewRepos([repo]);
      onClose();
    } catch (err) {
      setError(err.message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <form onSubmit={submit} className="stack">
      <div className="field">
        <label htmlFor="create-connection">GitHub connection</label>
        <select id="create-connection" name="connectionId">{github.map(c => <option key={c.id} value={c.id}>{c.name}</option>)}</select>
      </div>
      <div className="field">
        <label htmlFor="create-org">Organization (optional)</label>
        <input type="text" id="create-org" name="organization" placeholder="Leave blank for the connected account" maxLength={39} />
      </div>
      <div className="field">
        <label htmlFor="create-name">Repository name</label>
        <input type="text" id="create-name" name="name" required maxLength={100} />
      </div>
      <div className="field">
        <label htmlFor="create-visibility">Visibility</label>
        <select id="create-visibility" name="visibility"><option value="private">Private</option><option value="public">Public</option></select>
      </div>
      <div className="field">
        <label htmlFor="create-branch">Default branch</label>
        <input type="text" id="create-branch" name="branch" required maxLength={255} defaultValue="main" />
      </div>
      <label><input type="checkbox" checked={readme} onChange={e => setReadme(e.target.checked)} /> Initialize with README.md</label>
      {readme ? <>
        <div className="field">
          <label htmlFor="create-ignore">.gitignore template</label>
          <select id="create-ignore" name="ignore"><option value="">None</option>
            {['Node', 'Python', 'Java', 'VisualStudio'].map(t => <option key={t}>{t}</option>)}
          </select>
        </div>
        <div className="field">
          <label htmlFor="create-license">License</label>
          <select id="create-license" name="license"><option value="">None</option>
            <option value="mit">MIT</option><option value="apache-2.0">Apache 2.0</option><option value="gpl-3.0">GPL v3</option>
          </select>
        </div>
      </> : <p className="muted small">The repository will stay empty until you initialize it or push a commit.</p>}
      {error && <p className="error-note" role="alert">{error}</p>}
      <div className="modal-footer">
        <button type="button" className="btn" disabled={busy} onClick={onClose}>Cancel</button>
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create & connect'}</button>
      </div>
    </form>
  );
}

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

function AddReposModal({ projectId, existingRepos, onNewRepos, onClose }) {
  const dialogRef  = useFocusTrap();
  const searchRef  = useRef(null);

  // ── UI tabs ───────────────────────────────────────────────────────────────
  const [addTab, setAddTab] = useState('browse');
  const [creating, setCreating] = useState(false);

  // ── Browse tab state ──────────────────────────────────────────────────────
  const [connections,    setConnections]    = useState([]);
  const [connsLoading,   setConnsLoading]   = useState(true);
  const [connId,         setConnId]         = useState('');
  const [search,         setSearch]         = useState('');
  const [debouncedSearch,setDebouncedSearch]= useState('');
  const [workspace,      setWorkspace]      = useState('');
  const [workspaces,     setWorkspaces]     = useState([]); // Bitbucket workspace list
  const [repoList,       setRepoList]       = useState(null);
  const [repoLoading,    setRepoLoading]    = useState(false);
  const [repoError,      setRepoError]      = useState(null);
  const [nextPage,       setNextPage]       = useState(null);
  const [loadingMore,    setLoadingMore]    = useState(false);
  const [region,         setRegion]         = useState(null); // CodeCommit region from last repos response
  const [loadMoreError,  setLoadMoreError]  = useState(null); // error from "Load more"
  const [selected,       setSelected]       = useState(new Set()); // fullName → true
  const [adding,         setAdding]         = useState(false);
  const [addError,       setAddError]       = useState(null);
  const [addSummary,     setAddSummary]     = useState(null); // { added, skipped, errors }

  // ── URL tab state ─────────────────────────────────────────────────────────
  const [urlName,     setUrlName]     = useState('');
  const [urlUrl,      setUrlUrl]      = useState('');
  const [urlProvider, setUrlProvider] = useState('github');
  const [urlBranch, setUrlBranch] = useState('');
  const [bulkBranch, setBulkBranch] = useState('');
  const [urlAdding,   setUrlAdding]   = useState(false);
  const [urlError,    setUrlError]    = useState(null);

  // Debounce search input
  useEffect(() => {
    const t = setTimeout(() => setDebouncedSearch(search), 350);
    return () => clearTimeout(t);
  }, [search]);

  // Load connections on mount
  useEffect(() => {
    api.get('/api/git-connections')
      .then((r) => {
        const list = r.connections || [];
        setConnections(list);
        if (list.length > 0) setConnId(list[0].id);
      })
      .catch(() => {})
      .finally(() => setConnsLoading(false));
  }, []);

  // Fetch repos when connection / search / workspace changes
  useEffect(() => {
    if (!connId) { setRepoList(null); return; }
    let cancelled = false;
    setRepoLoading(true);
    setRepoError(null);
    setNextPage(null);
    setRegion(null);
    setLoadMoreError(null);

    const params = new URLSearchParams();
    if (debouncedSearch) params.set('q', debouncedSearch);
    if (workspace)       params.set('workspace', workspace);

    api.get(`/api/git-connections/${connId}/repos?${params}`)
      .then((r) => {
        if (cancelled) return;
        setRepoList(r.repos || []);
        setNextPage(r.nextPage || null);
        if (r.workspaces) setWorkspaces(r.workspaces);
        if (r.region)     setRegion(r.region);
        // HTTP 200 with { repos: [], error: "…" } means the provider failed
        if (r.error)      setRepoError(r.error);
      })
      .catch((e) => {
        if (cancelled) return;
        setRepoError(e.message);
        setRepoList(null);
      })
      .finally(() => { if (!cancelled) setRepoLoading(false); });

    return () => { cancelled = true; };
  }, [connId, debouncedSearch, workspace]);

  const loadMore = async () => {
    if (!nextPage || loadingMore) return;
    setLoadingMore(true);
    setLoadMoreError(null);
    const params = new URLSearchParams();
    if (debouncedSearch) params.set('q', debouncedSearch);
    if (workspace)       params.set('workspace', workspace);
    params.set('page', nextPage);
    try {
      const r = await api.get(`/api/git-connections/${connId}/repos?${params}`);
      setRepoList((prev) => [...(prev || []), ...(r.repos || [])]);
      setNextPage(r.nextPage || null);
      // HTTP 200 with { repos: [], error: "…" } means the provider failed mid-pagination
      if (r.error) setLoadMoreError(r.error);
    } catch (e) {
      setLoadMoreError(e.message || 'Failed to load more repositories');
    } finally {
      setLoadingMore(false);
    }
  };

  // Existing repo URLs for "Already added" detection
  const existingUrls = new Set((existingRepos || []).map((r) => r.url));

  const isAdded = (repo) =>
    existingUrls.has(repo.url) || existingUrls.has(repo.fullName);

  const toggleSelect = (repo) => {
    if (isAdded(repo)) return;
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(repo.fullName)) next.delete(repo.fullName);
      else next.add(repo.fullName);
      return next;
    });
  };

  const selectablePage  = (repoList || []).filter((r) => !isAdded(r));
  const allPageSelected = selectablePage.length > 0 && selectablePage.every((r) => selected.has(r.fullName));

  const toggleSelectAll = () => {
    if (allPageSelected) {
      setSelected((prev) => {
        const next = new Set(prev);
        selectablePage.forEach((r) => next.delete(r.fullName));
        return next;
      });
    } else {
      setSelected((prev) => {
        const next = new Set(prev);
        selectablePage.forEach((r) => next.add(r.fullName));
        return next;
      });
    }
  };

  const selectedRepos = (repoList || []).filter((r) => selected.has(r.fullName));

  const bulkAdd = async () => {
    if (selectedRepos.length === 0 || !connId) return;
    setAdding(true);
    setAddError(null);
    setAddSummary(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/repos/bulk`, {
        connectionId: connId,
        repos: selectedRepos.map((r) => ({
          url:           r.url,
          name:          r.name,
          defaultBranch: bulkBranch.trim() || r.defaultBranch,
        })),
      });
      const added   = Array.isArray(r.added)   ? r.added   : [];
      const skipped = Array.isArray(r.skipped) ? r.skipped : [];
      setAddSummary({ added, skipped, errors: r.errors || [] });
      if (added.length > 0) {
        onNewRepos(added); // use real repo rows returned by the server
      }
      setSelected(new Set());
    } catch (e) {
      setAddError(e.message);
    } finally {
      setAdding(false);
    }
  };

  const addByUrl = async (e) => {
    e.preventDefault();
    if (!urlName.trim()) { setUrlError('Name is required.'); return; }
    if (!urlUrl.trim())  { setUrlError('URL is required.');  return; }
    setUrlAdding(true);
    setUrlError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/repos`, {
        name:     urlName.trim(),
        url:      urlUrl.trim(),
        provider: urlProvider,
        ...(urlBranch.trim() ? { defaultBranch: urlBranch.trim() } : {}),
      });
      onNewRepos([r.repo]);
      onClose();
    } catch (err) {
      setUrlError(err.message || 'Failed to add repository');
      setUrlAdding(false);
    }
  };

  const selectedConn = connections.find((c) => c.id === connId);
  const isBitbucket  = selectedConn?.provider === 'bitbucket';

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-repos-title">
      <div className="modal modal-wide" ref={dialogRef}>
        <div className="modal-header">
          <h2 id="add-repos-title">Add repositories</h2>
          <button type="button" className="btn-icon" disabled={creating} onClick={onClose} aria-label="Close dialog">
            <Icon name="x" size={16} />
          </button>
        </div>

        {/* Tab bar */}
        <div className="conn-dialog-tabs" role="tablist" aria-label="Add method">
          <button
            type="button"
            role="tab"
            className={`conn-dialog-tab${addTab === 'browse' ? ' is-active' : ''}`}
            aria-selected={addTab === 'browse'}
            disabled={creating} onClick={() => setAddTab('browse')}
          >
            Browse connection
          </button>
          <button
            type="button"
            role="tab"
            className={`conn-dialog-tab${addTab === 'url' ? ' is-active' : ''}`}
            aria-selected={addTab === 'url'}
            disabled={creating} onClick={() => setAddTab('url')}
          >
            Add by URL
          </button>
          <button type="button" role="tab" aria-selected={addTab === 'create'}
            className={`conn-dialog-tab${addTab === 'create' ? ' is-active' : ''}`}
            onClick={() => setAddTab('create')}>Create repository</button>
        </div>
        {addTab === 'create' && (connsLoading ? <p>Loading connections…</p> :
          <CreateRepository {...{ projectId, connections, onNewRepos, onClose, busy: creating, setBusy: setCreating }} />)}

        {/* ── Browse tab ──────────────────────────────────────── */}
        {addTab === 'browse' && (
          <div className="stack">
            {connsLoading ? (
              <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink-3)', fontSize: '0.84rem' }}>
                <div className="spinner" style={{ width: 16, height: 16 }} aria-label="Loading connections…" />
                Loading connections…
              </div>
            ) : connections.length === 0 ? (
              <div className="card">
                <p className="muted" style={{ fontSize: '0.84rem' }}>
                  No Git connections configured.{' '}
                  <a href="#/connect/git">Add a connection</a> first, then come back here.
                </p>
              </div>
            ) : (
              <>
                {/* Connection picker */}
                <div className="field">
                  <label htmlFor="repos-conn-id">Connection</label>
                  <select
                    id="repos-conn-id"
                    value={connId}
                    onChange={(e) => { setConnId(e.target.value); setSelected(new Set()); setSearch(''); setWorkspace(''); setAddSummary(null); }}
                  >
                    {connections.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.provider})
                      </option>
                    ))}
                  </select>
                </div>

                {/* Search + workspace filter */}
                <div className="conn-search-bar">
                  <input
                    ref={searchRef}
                    type="search"
                    placeholder="Search repositories…"
                    value={search}
                    onChange={(e) => setSearch(e.target.value)}
                    aria-label="Search repositories"
                    style={{ flex: 1, width: 'auto' }}
                  />
                  {isBitbucket && workspaces.length > 0 && (
                    <select
                      value={workspace}
                      onChange={(e) => { setWorkspace(e.target.value); setSelected(new Set()); }}
                      aria-label="Filter by workspace"
                      style={{ width: 'auto', flexShrink: 0 }}
                    >
                      <option value="">All workspaces</option>
                      {workspaces.map((w) => (
                        <option key={w} value={w}>{w}</option>
                      ))}
                    </select>
                  )}
                </div>

                {/* Select-all bar */}
                {repoList && repoList.length > 0 && !repoLoading && (
                  <div className="conn-select-bar">
                    <label>
                      <input
                        type="checkbox"
                        checked={allPageSelected}
                        onChange={toggleSelectAll}
                        aria-label="Select all repositories on this page"
                      />
                      Select all ({selectablePage.length})
                    </label>
                    {selected.size > 0 && (
                      <span className="muted" style={{ fontSize: '0.82rem', marginLeft: 'auto' }}>
                        {selected.size} selected
                      </span>
                    )}
                  </div>
                )}

                {/* Repo list */}
                {repoLoading ? (
                  <div style={{ display: 'flex', gap: 8, alignItems: 'center', color: 'var(--ink-3)', fontSize: '0.84rem', padding: '8px 0' }}>
                    <div className="spinner" style={{ width: 16, height: 16 }} aria-label="Loading repositories…" />
                    Loading repositories…
                  </div>
                ) : repoError ? (
                  <div>
                    <p className="error-note" role="alert">{repoError}</p>
                  </div>
                ) : repoList && repoList.length === 0 ? (
                  <div className="conn-repo-list">
                    <div className="conn-repo-empty">
                      {search
                        ? `No repositories matching "${search}"`
                        : region
                          ? (
                            <>
                              No repositories found in {region}.
                              <div className="muted" style={{ marginTop: 4, fontSize: '0.82em' }}>
                                The connection's region can be changed under{' '}
                                <a href="#/connect/git">Connect › Git connections</a>.
                              </div>
                            </>
                          )
                          : 'No repositories found for this connection.'}
                    </div>
                  </div>
                ) : repoList ? (
                  <div className="conn-repo-list" role="list" aria-label="Available repositories">
                    {repoList.map((repo) => {
                      const added   = isAdded(repo);
                      const checked = selected.has(repo.fullName);
                      return (
                        <div
                          key={repo.fullName || repo.url}
                          className={`conn-repo-row${added ? ' is-added' : ''}${checked ? ' is-selected' : ''}`}
                          role="listitem"
                          onClick={() => toggleSelect(repo)}
                        >
                          <input
                            type="checkbox"
                            checked={checked || added}
                            disabled={added}
                            onChange={() => toggleSelect(repo)}
                            aria-label={`Select ${repo.fullName || repo.name}`}
                            onClick={(e) => e.stopPropagation()}
                          />
                          <div className="conn-repo-body">
                            <div className="conn-repo-name">
                              <span className="conn-repo-name-text">{repo.fullName || repo.name}</span>
                              <span className={`badge ${repo.private ? 'badge-neutral' : 'badge-ok'}`} style={{ flexShrink: 0 }}>
                                {repo.private ? 'private' : 'public'}
                              </span>
                              {added && (
                                <span className="badge badge-info" style={{ flexShrink: 0 }}>Added</span>
                              )}
                            </div>
                            {repo.description && (
                              <div className="conn-repo-desc">{repo.description}</div>
                            )}
                            <div className="conn-repo-meta">
                              {repo.defaultBranch && <span>Branch: {repo.defaultBranch}</span>}
                              {repo.updatedAt     && <span>{formatRelative(repo.updatedAt)}</span>}
                            </div>
                          </div>
                        </div>
                      );
                    })}
                    {nextPage && (
                      <div className="conn-load-more">
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={loadMore}
                          disabled={loadingMore}
                        >
                          {loadingMore ? 'Loading…' : 'Load more'}
                        </button>
                      </div>
                    )}
                    {loadMoreError && (
                      <p className="error-note" role="alert" style={{ margin: '8px 0 0' }}>{loadMoreError}</p>
                    )}
                  </div>
                ) : null}

                {/* Live region for status */}
                <div aria-live="polite" aria-atomic="true" className="sr-only">
                  {repoList ? `${repoList.length} repositories loaded` : ''}
                </div>

                {!addSummary && (
                  <div className="field" style={{ marginTop: 8 }}>
                    <label htmlFor="ar-bulk-branch">Default branch <span className="muted">(optional, for the selected repositories)</span></label>
                    <input id="ar-bulk-branch" type="text" value={bulkBranch} onChange={(e) => setBulkBranch(e.target.value)} placeholder="Empty: each repository's own default branch" maxLength={255} />
                  </div>
                )}

                {addError && <p className="error-note" role="alert">{addError}</p>}

                {addSummary && (
                  <div
                    className={`conn-bulk-summary ${addSummary.errors.length > 0 || addSummary.skipped.length > 0 ? 'is-warn' : 'is-ok'}`}
                    role="status"
                    aria-live="polite"
                  >
                    {addSummary.added.length > 0 && (
                      <span>✓ {addSummary.added.length} {addSummary.added.length === 1 ? 'repository' : 'repositories'} added. </span>
                    )}
                    {addSummary.skipped.length > 0 && (
                      <span>{addSummary.skipped.length} skipped (already in project). </span>
                    )}
                    {addSummary.errors.length > 0 && (
                      <span>{addSummary.errors.length} failed.</span>
                    )}
                  </div>
                )}
              </>
            )}

            <div className="modal-footer" style={{ marginTop: 0 }}>
              <button type="button" className="btn" onClick={onClose}>
                {addSummary ? 'Close' : 'Cancel'}
              </button>
              {connections.length > 0 && !addSummary && (
                <button
                  type="button"
                  className="btn btn-primary"
                  onClick={bulkAdd}
                  disabled={selected.size === 0 || adding}
                  aria-disabled={selected.size === 0}
                >
                  {adding
                    ? 'Adding…'
                    : selected.size === 0
                      ? 'Add repositories'
                      : `Add ${selected.size} ${selected.size === 1 ? 'repository' : 'repositories'}`}
                </button>
              )}
            </div>
          </div>
        )}

        {/* ── Add by URL tab ───────────────────────────────────── */}
        {addTab === 'url' && (
          <form onSubmit={addByUrl} noValidate>
            <div className="stack">
              <div className="field">
                <label htmlFor="ar-name">Name <span aria-hidden="true">*</span></label>
                <input
                  id="ar-name"
                  type="text"
                  value={urlName}
                  onChange={(e) => setUrlName(e.target.value)}
                  required
                  autoFocus
                  placeholder="e.g. my-service"
                  aria-required="true"
                />
              </div>
              <div className="field">
                <label htmlFor="ar-url">URL <span aria-hidden="true">*</span></label>
                <input
                  id="ar-url"
                  type="url"
                  value={urlUrl}
                  onChange={(e) => setUrlUrl(e.target.value)}
                  required
                  placeholder="https://github.com/owner/repo"
                  aria-required="true"
                />
              </div>
              <div className="field">
                <label htmlFor="ar-branch">Default branch <span className="muted">(optional)</span></label>
                <input
                  id="ar-branch"
                  type="text"
                  value={urlBranch}
                  onChange={(e) => setUrlBranch(e.target.value)}
                  placeholder="e.g. main, develop (empty: the repository's own default)"
                  maxLength={255}
                />
                <p className="muted small">Agents get the full history of this repository, starting on this branch.</p>
              </div>
              <div className="field">
                <label htmlFor="ar-provider">Provider</label>
                <select id="ar-provider" value={urlProvider} onChange={(e) => setUrlProvider(e.target.value)}>
                  <option value="github">GitHub</option>
                  <option value="codecommit">AWS CodeCommit</option>
                  <option value="bitbucket">Bitbucket</option>
                  <option value="git">Other Git</option>
                </select>
              </div>
              {urlError && <p className="error-note" role="alert">{urlError}</p>}
            </div>
            <div className="modal-footer">
              <button type="button" className="btn" onClick={onClose}>Cancel</button>
              <button type="submit" className="btn btn-primary" disabled={urlAdding}>
                {urlAdding ? 'Adding…' : 'Add repository'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}

// ── Add member modal ──────────────────────────────────────────────────────────

function AddMemberModal({ projectId, onClose, onAdded }) {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/api/users').then((r) => setUsers(r.users || [])).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (!userId) { setError('Please select a user'); return; }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/projects/${projectId}/members`, { userId, role });
      onAdded();
    } catch (err) {
      setError(err.message || 'Failed to add member');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-member-title">
      <div className="modal">
        <div className="modal-header">
          <h2 id="add-member-title">Add member</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <form onSubmit={submit} className="stack">
          <div className="field">
            <label htmlFor="am-user">User <span aria-hidden="true">*</span></label>
            <select id="am-user" value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">— select a user —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="am-role">Role</label>
            <select id="am-role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="owner">Owner</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
          </div>
          {error && <div className="error-note" role="alert">{error}</div>}
          <div className="row gap-sm">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Adding…' : 'Add member'}
            </button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Overview tab ──────────────────────────────────────────────────────────────

function OverviewTab({ projectId, repos, members, setupSteps, onNavigateTab }) {
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    api.get('/api/settings').then((s) => {
      setSettings(s);
    }).catch(() => {});
  }, []);

  const providerMode = settings?.provider?.mode;
  const isSsoAuth    = providerMode === 'bedrock' && settings?.provider?.bedrockAuth === 'sso';
  const hasProvider  = Boolean(providerMode && providerMode !== 'demo' && (!isSsoAuth || settings?.provider?.sso?.signedIn));
  const hasRepo      = repos?.some((r) => r.status === 'ready');
  const hasMember    = (members?.length ?? 0) > 1; // more than just the owner

  const linkBtnStyle = {
    color: 'var(--link, var(--accent))',
    background: 'none', border: 'none', cursor: 'pointer', padding: 0, font: 'inherit',
  };

  const checks = [
    {
      label: 'Model provider configured',
      ok: hasProvider,
      fix: <a href="#/settings" style={{ color: 'var(--link, var(--accent))' }}>Settings › Provider</a>,
    },
    {
      label: 'At least one repository cloned and ready',
      ok: hasRepo,
      fix: <button type="button" style={linkBtnStyle} onClick={() => onNavigateTab?.('repositories')}>Repositories tab</button>,
    },
    {
      label: 'At least one team member added',
      ok: hasMember,
      fix: <button type="button" style={linkBtnStyle} onClick={() => onNavigateTab?.('team')}>Team tab</button>,
    },
  ];

  return (
    <div className="stack">
      <section aria-labelledby="setup-overview-steps">
        <h2 id="setup-overview-steps">Project setup</h2>
        <SetupSteps steps={setupSteps ?? []} />
      </section>
      <h2>Before agents can run</h2>
      <ul className="checklist">
        {checks.map((c) => (
          <li key={c.label} className={`checklist-item ${c.ok ? 'ok' : 'pending'}`}>
            <span className="checklist-icon" aria-hidden="true">{c.ok ? '✓' : '○'}</span>
            <span>{c.label}</span>
            {!c.ok && (
              <span className="muted small">
                {' '}— not yet{c.fix ? <> · {c.fix}</> : ''}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

// ── Repositories tab ──────────────────────────────────────────────────────────

function RepositoriesTab({ projectId, repos, setRepos, requestConfirm, toast }) {
  const [showModal,   setShowModal]   = useState(false);
  const [expanded,    setExpanded]    = useState({});
  const [branches,    setBranches]    = useState({});
  const [syncing,     setSyncing]     = useState(null); // {repo, branch}: the repository and branch whose docs and skills a session will update
  const [justSynced,  setJustSynced]  = useState({});  // { [id]: true } — brief success flash
  const [liveMessage, setLiveMessage] = useState('');  // aria-live announcement text

  // ── Progress polling ─────────────────────────────────────────────────────
  // anyInProgress flips true → false as repos finish, which both starts and
  // stops the effect.  Visibility pausing and cleanup are handled inside.
  const anyInProgress = repos.some(isRepoInProgress);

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

  const sync = async (repoId) => {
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
      setRepos((prev) => prev.filter((r) => r.id !== repoId));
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

  return (
    <div className="stack">
      {/* Polite live region — announces sync completion/failure to screen readers */}
      <div role="status" aria-live="polite" aria-atomic="true" className="sr-only">
        {liveMessage}
      </div>

      <div className="row between">
        <h2>Repositories</h2>
        <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
          <Icon name="plus" size={14} />
          Add repositories
        </button>
      </div>

      {repos.length === 0 && (
        <p className="muted">No repositories yet. Add one to get started.</p>
      )}

      <div className="stack">
        {repos.map((repo) => (
          <div key={repo.id} className="card">
            <div className="row between">
              <div>
                <strong>{repo.name}</strong>
                <span className="muted small" style={{ marginLeft: '0.5em' }}>{repo.provider}</span>
              </div>
              <div className="row tight">
                <StatusBadge status={repo.status} />
                <button
                  type="button"
                  className="btn btn-sm"
                  onClick={() => sync(repo.id)}
                  disabled={isRepoInProgress(repo)}
                  aria-busy={isRepoInProgress(repo) || undefined}
                >
                  {isRepoInProgress(repo) ? 'Syncing…' : 'Sync'}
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
          </div>
        ))}
      </div>

      {showModal && (
        <AddReposModal
          projectId={projectId}
          existingRepos={repos}
          onNewRepos={(newRepos) => setRepos((prev) => [...prev, ...newRepos])}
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
    </div>
  );
}

// ── Team tab ──────────────────────────────────────────────────────────────────

function TeamTab({ projectId, members, setMembers, currentUserId, isAdmin, requestConfirm, toast }) {
  const [showModal, setShowModal] = useState(false);

  const changeRole = async (userId, role) => {
    try {
      await api.put(`/api/projects/${projectId}/members/${userId}`, { role });
      setMembers((prev) =>
        prev.map((m) => m.user_id === userId ? { ...m, role, access: role } : m),
      );
    } catch (err) {
      toast(err.message || 'Failed to change role', 'error');
    }
  };

  const removeMember = async (userId) => {
    const ok = await requestConfirm('Remove this member from the project?', 'Remove', 'danger');
    if (!ok) return;
    try {
      await api.delete(`/api/projects/${projectId}/members/${userId}`);
      setMembers((prev) => prev.filter((m) => m.user_id !== userId));
    } catch (err) {
      toast(err.message || 'Failed to remove member', 'error');
    }
  };

  const reload = async () => {
    try {
      const r = await api.get(`/api/projects/${projectId}/members`);
      setMembers(r.members || []);
    } catch { /* best effort */ }
  };

  const ROLE_BADGE = { owner: 'badge-primary', editor: 'badge-info', viewer: 'badge-neutral' };

  return (
    <div className="stack">
      <div className="row-between">
        <h2>Team &amp; members</h2>
        <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
          + Add member
        </button>
      </div>

      {members.length === 0 && (
        <p className="muted">No members yet.</p>
      )}

      <div className="stack">
        {members.map((m) => {
          const canEdit = isAdmin || (
            members.some((x) => x.user_id === currentUserId && x.role === 'owner')
          );
          return (
            <div key={m.user_id} className="card row-between">
              <div>
                <strong>{m.name}</strong>
                <span className="muted small" style={{ marginLeft: '0.5em' }}>{m.email}</span>
              </div>
              <div className="row gap-sm">
                <span className={`badge ${ROLE_BADGE[m.role] || 'badge-neutral'}`}>{m.role}</span>
                {canEdit && (
                  <select
                    value={m.role}
                    onChange={(e) => changeRole(m.user_id, e.target.value)}
                    aria-label={`Change role for ${m.name}`}
                    className="select-inline"
                  >
                    <option value="owner">Owner</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                )}
                {canEdit && m.user_id !== currentUserId && (
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => removeMember(m.user_id)}
                    aria-label={`Remove ${m.name}`}
                    title="Remove member"
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showModal && (
        <AddMemberModal
          projectId={projectId}
          onClose={() => setShowModal(false)}
          onAdded={() => {
            setShowModal(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

// ── Permissions tab ───────────────────────────────────────────────────────────

function PullRequestsTab({ projectId, canEdit, toast }) {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newBranch, setNewBranch] = useState('');
  const [repos, setRepos] = useState([]);
  const [ciRepo, setCiRepo] = useState('');
  const [ciPr, setCiPr] = useState(null);

  useEffect(() => {
    let live = true;
    api.get(`/api/projects/${projectId}/pull-request-settings`)
      .then((r) => { if (live) setSettings(r); })
      .catch((e) => { if (live) setError(e.message || 'Could not load the pull request settings'); });
    return () => { live = false; };
  }, [projectId]);

  useEffect(() => {
    let live = true;
    api.get(`/api/projects/${projectId}/repos`).then((r) => { if (live) setRepos((r.repos || []).filter((x) => /github\.com/i.test(x.url || ''))); }).catch(() => {});
    return () => { live = false; };
  }, [projectId]);

  const addCi = async () => {
    setBusy(true); setCiPr(null);
    try { setCiPr(await api.post(`/api/projects/${projectId}/pull-request-settings/ci-workflow`, { repoId: ciRepo })); }
    catch (err) { toast(err.message || 'Could not open the pull request', 'error'); }
    finally { setBusy(false); }
  };

  const save = async (patch) => {
    setBusy(true);
    try {
      setSettings(await api.put(`/api/projects/${projectId}/pull-request-settings`, patch));
      return true;
    } catch (err) {
      toast(err.message || 'Failed to save the pull request settings', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addBranch = async () => {
    const name = newBranch.trim();
    if (!name) return;
    if (await save({ protectedBranches: [...settings.protectedBranches, name] })) setNewBranch('');
  };

  if (error) return <div className="error-note" role="alert">{error}</div>;
  if (!settings) return <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>;

  return (
    <div className="stack" role="group" aria-label="Pull requests">
      <h2>Pull requests</h2>

      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={settings.openPullRequests}
          disabled={!canEdit || busy}
          onChange={(e) => save({ openPullRequests: e.target.checked })}
        />
        Open a pull request when a session fixes code
      </label>
      <label className="check-label"><input type="checkbox" checked={Boolean(settings.reviewAllSessions)} disabled={!canEdit || busy}
        onChange={(event) => save({ reviewAllSessions: event.target.checked })} />
        Include coding sessions without a Jira ticket: create a PR and start its review when work finishes
      </label>
      <p className="muted small">Merge is an explicit action in Reviews unless the session’s creator enables autonomous delivery for that session.</p>

      <div>
        <h3>Repositories without CI</h3>
        <label className="check-label"><input type="checkbox" checked={Boolean(settings.mergeWithoutCi)} disabled={!canEdit || busy}
          onChange={(event) => save({ mergeWithoutCi: event.target.checked })} />
          Merge on a clean review when the repository has no CI
        </label>
        <p className="muted small">Off by default. When on, autonomous delivery merges a repository that never reports a check, but only after a clean review in which the reviewer ran the repository’s tests and they passed. The merge record says that no CI ran.</p>
        {repos.length > 0 && (
          <div className="row wrap gap-sm">
            <div className="field">
              <label htmlFor="pr-ci-repo">Add a CI workflow</label>
              <select id="pr-ci-repo" className="input" value={ciRepo} disabled={!canEdit || busy} onChange={(e) => { setCiRepo(e.target.value); setCiPr(null); }}>
                <option value="">Choose a repository</option>
                {repos.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <button type="button" className="btn" disabled={!canEdit || busy || !ciRepo} onClick={addCi}>Open a pull request that adds CI</button>
          </div>
        )}
        <p className="muted small">Opens a pull request that adds a GitHub Actions workflow (install, test, build) to a Node project that has none. You review and merge it.</p>
        {ciPr && <p className="small" role="status">{ciPr.existing ? 'A pull request already exists: ' : 'Opened: '}<a href={ciPr.url} target="_blank" rel="noreferrer">{ciPr.url}</a>{ciPr.testScript ? '' : ' (this project has no npm test script yet, so the check only builds)'}</p>}
      </div>

      <div>
        <h3>Who reviews them</h3>
        <p className="muted small">The review of a pull request a session opens runs on the engine and model chosen here, using the sign-in of the person whose session opened it. Portal default uses the portal&rsquo;s own provider.</p>
        <div className="row wrap gap-sm">
          <div className="field">
            <label htmlFor="pr-review-engine">Engine</label>
            <select
              id="pr-review-engine"
              value={settings.reviewEngine ?? ''}
              disabled={!canEdit || busy}
              onChange={(e) => save({ reviewEngine: e.target.value || null })}
            >
              <option value="">Portal default</option>
              <option value="claude-code">Claude</option>
              <option value="kiro">Kiro</option>
              <option value="codex">Codex</option>
              <option value="cursor">Cursor</option>
            </select>
          </div>
          {settings.reviewEngine && canEdit && (
            <ModelPicker
              engine={settings.reviewEngine}
              credentialId=""
              value={settings.reviewModel ?? ''}
              onChange={(m) => save({ reviewModel: m || null })}
            />
          )}
        </div>
        {settings.reviewEngine && !canEdit && <p className="small">Model: {settings.reviewModel ?? 'engine default'}</p>}
      </div>

      <div>
        <h3>Branches that are never pushed to</h3>
        {settings.protectedBranches.length === 0 && (
          <p className="muted small">No branches listed.</p>
        )}
        <div className="stack">
          {settings.protectedBranches.map((b) => (
            <div key={b} className="card row-between">
              <span className="small"><strong>{b}</strong></span>
              {canEdit && (
                <button
                  type="button"
                  className="btn-icon"
                  disabled={busy}
                  onClick={() => save({ protectedBranches: settings.protectedBranches.filter((x) => x !== b) })}
                  aria-label={`Remove ${b} from the protected branches`}
                >
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
        {canEdit && (
          <div className="row gap-sm" style={{ marginTop: '1em' }}>
            <input
              type="text"
              value={newBranch}
              onChange={(e) => setNewBranch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBranch(); } }}
              placeholder="Branch name (e.g. release/*)"
              aria-label="Branch name"
              style={{ flex: 1 }}
            />
            <button type="button" className="btn" onClick={addBranch} disabled={busy || !newBranch.trim()}>Add</button>
          </div>
        )}
        <p className="muted small">The repository's default branch is always protected. A * at the end matches any branch that starts with the same text, for example release/*.</p>
      </div>
      {!canEdit && <p className="muted small">Only project editors can change these settings.</p>}
    </div>
  );
}

function PermissionsTab({ projectId, toast }) {
  const [groups, setGroups] = useState([]);
  const [currentGroupId, setCurrentGroupId] = useState(null);
  const [toolRules, setToolRules] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newTool, setNewTool] = useState('');
  const [newAction, setNewAction] = useState('allow');

  useEffect(() => {
    api.get(`/api/projects/${projectId}/permissions`).then((r) => {
      setCurrentGroupId(r.rule_group_id || null);
      setToolRules(r.tool_rules || []);
    }).catch(() => {});
    api.get('/api/admin/permissions').then((r) => {
      // We only have built-in groups for now
      setGroups([{ id: 'standard', name: 'Standard' }, { id: 'core-safe', name: 'Core Safe' }]);
    }).catch(() => {});
  }, [projectId]);

  const saveGroupOverride = async (groupId) => {
    setBusy(true);
    try {
      await api.put(`/api/projects/${projectId}/permissions`, { ruleGroupId: groupId || null });
      setCurrentGroupId(groupId || null);
    } catch (err) {
      toast(err.message || 'Failed to save permission override', 'error');
    } finally {
      setBusy(false);
    }
  };

  const addToolRule = async () => {
    if (!newTool.trim()) return;
    try {
      const r = await api.post(`/api/projects/${projectId}/tool-rules`, {
        toolName: newTool.trim(),
        action: newAction,
        scope: 'always',
      });
      setToolRules((prev) => [...prev, r.rule]);
      setNewTool('');
    } catch (err) {
      toast(err.message || 'Failed to add tool rule', 'error');
    }
  };

  const removeToolRule = async (ruleId) => {
    try {
      await api.delete(`/api/projects/${projectId}/tool-rules/${ruleId}`);
      setToolRules((prev) => prev.filter((r) => r.id !== ruleId));
    } catch (err) {
      toast(err.message || 'Failed to remove tool rule', 'error');
    }
  };

  return (
    <div className="stack">
      <h2>Permissions</h2>

      <div className="field">
        <label htmlFor="perm-group">Rule group override</label>
        <select
          id="perm-group"
          value={currentGroupId || ''}
          onChange={(e) => saveGroupOverride(e.target.value)}
          disabled={busy}
        >
          <option value="">— use portal default —</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
      </div>

      <div>
        <h3>Project tool rules</h3>
        {toolRules.length === 0 && (
          <p className="muted small">No custom tool rules for this project.</p>
        )}
        <div className="stack">
          {toolRules.map((rule) => (
            <div key={rule.id} className="card row-between">
              <span className="small"><strong>{rule.tool_name}</strong> — {rule.action}</span>
              <button
                type="button"
                className="btn-icon"
                onClick={() => removeToolRule(rule.id)}
                aria-label={`Remove rule for ${rule.tool_name}`}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="row gap-sm" style={{ marginTop: '1em' }}>
          <input
            type="text"
            value={newTool}
            onChange={(e) => setNewTool(e.target.value)}
            placeholder="Tool name (e.g. Bash)"
            aria-label="Tool name"
            style={{ flex: 1 }}
          />
          <select value={newAction} onChange={(e) => setNewAction(e.target.value)} aria-label="Action">
            <option value="allow">Allow</option>
            <option value="ask">Ask</option>
            <option value="block">Block</option>
          </select>
          <button type="button" className="btn" onClick={addToolRule}>Add</button>
        </div>
      </div>
    </div>
  );
}

// ── ProjectHub ────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'team', label: 'Team & members' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'pull-requests', label: 'Pull requests' },
  { id: 'checklists', label: 'Checklists' },
  { id: 'autofix', label: 'Auto-fix' },
  { id: 'pipelines', label: 'Pipelines' },
];

// Where each tab lives; the longest address that matches wins, so Permissions is not read as Team.
const TAB_PATHS = {
  overview: 'overview',
  team: 'settings/team',
  permissions: 'settings/team/permissions',
  'pull-requests': 'settings/pull-requests',
  checklists: 'readiness',
  autofix: 'autofix',
  pipelines: 'pipelines',
};

/** The tab a route shows, or null when the route is not one of the hub's. */
export function hubTabFor({ tab, rest }) {
  // shortcut: the alert settings are on the Pipelines tab until the Alerts page is built.
  if (tab === 'settings' && rest[0] === 'alerts') return 'pipelines';
  const path = `${[tab, ...rest].join('/')}/`;
  const matches = Object.entries(TAB_PATHS).filter(([, p]) => path.startsWith(`${p}/`));
  return matches.sort(([, a], [, b]) => b.length - a.length)[0]?.[0] ?? null;
}

/**
 * The project's repositories, as a panel of the Workspaces page: it loads its own list and brings its own
 * confirmation and toast shelf.
 */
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

export function ProjectRepositories({ projectId }) {
  const [repos, setRepos] = useState(null);
  const [error, setError] = useState(null);
  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();

  useEffect(() => {
    let live = true;
    setRepos(null);
    api.get(`/api/projects/${projectId}/repos`)
      .then((r) => { if (live) setRepos(r.repos || []); })
      .catch((e) => { if (live) setError(e.message || 'Failed to load repositories'); });
    return () => { live = false; };
  }, [projectId]);

  if (error) return <div className="error-note" role="alert">{error}</div>;
  if (!repos) return <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>;
  return (
    <>
      <RepositoriesTab projectId={projectId} repos={repos} setRepos={setRepos} requestConfirm={requestConfirm} toast={toast} />
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </>
  );
}

/**
 * The active tab follows the address (see TAB_PATHS), so the menu and the setup steps see every tab change.
 * @param {{ projectId: string, user: object, initialTab?: string, setupSteps?: object[] }} props
 */
export function ProjectHub({ projectId, user, initialTab, setupSteps }) {
  const activeTab = TABS.some((t) => t.id === initialTab) ? initialTab : 'overview';
  const setActiveTab = (tab) => navigateReplace(`/p/${encodeURIComponent(projectId)}/${TAB_PATHS[tab]}`);
  const [project, setProject] = useState(null);
  const [members, setMembers] = useState([]);
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [projR, repoR] = await Promise.all([
        api.get(`/api/projects/${projectId}`),
        api.get(`/api/projects/${projectId}/repos`),
      ]);
      setProject(projR.project);
      setMembers(projR.members || []);
      setRepos(repoR.repos || []);
    } catch (err) {
      setError(err.message || 'Failed to load project');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="page">
        <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <div className="error-note" role="alert">{error}</div>
      </div>
    );
  }

  const isAdmin = Boolean(user?.is_admin);
  const currentUserId = user?.id;
  const myAccess = members.find((m) => m.user_id === currentUserId);
  const canEditPr = isAdmin || ['editor', 'owner'].includes(String(myAccess?.access ?? myAccess?.role ?? ''));

  return (
    <div className="page">
      <PageHeader
        title="Setup"
        description={project?.description ? `${project.name} — ${project.description}` : (project?.name || '')}
      />

      {/* Tab navigation */}
      <nav className="tab-nav" role="tablist" aria-label="Setup sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            aria-controls={`tabpanel-${t.id}`}
            className={`tab-btn${activeTab === t.id ? ' is-active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* Tab panels */}
      <div role="tabpanel" id={`tabpanel-${activeTab}`} className="tab-panel">
        {activeTab === 'overview' && (
          <OverviewTab projectId={projectId} repos={repos} members={members} setupSteps={setupSteps} onNavigateTab={(t) => (t === 'repositories' ? navigate(`/p/${projectId}/settings/repositories`) : setActiveTab(t))} />
        )}
        {activeTab === 'team' && (
          <TeamTab
            projectId={projectId}
            members={members}
            setMembers={setMembers}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
        {activeTab === 'permissions' && (
          <PermissionsTab projectId={projectId} toast={toast} />
        )}
        {activeTab === 'pull-requests' && (
          <PullRequestsTab projectId={projectId} canEdit={canEditPr} toast={toast} />
        )}
        {activeTab === 'checklists' && <ProjectChecklists projectId={projectId} canEdit={canEditPr} repos={repos} onOpenTab={setActiveTab} />}
        {activeTab === 'autofix' && (
          <AutoFix
            projectId={projectId}
            canManage={isAdmin || String(myAccess?.access ?? '') === 'owner'}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            members={members}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
        {activeTab === 'pipelines' && (
          <Pipelines
            projectId={projectId}
            canManage={isAdmin || String(myAccess?.access ?? '') === 'owner'}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
      </div>
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}

export default ProjectHub;
