import { useState, useEffect, useRef } from 'react';
import { api } from '../../lib/api.js';
import { formatRelative } from '../../lib/util.js';
import { Icon } from '../../components/Icon.jsx';
import { useFocusTrap } from '../../lib/useFocusTrap.js';
import { MoreOptions } from '../../components/ModuleLayout.jsx';

function CreateRepository({ projectId, connections, onNewRepos, onClose, busy, setBusy, working }) {
  const [readme, setReadme] = useState(true);
  const [error, setError] = useState('');
  const github = connections.filter(c => c.provider === 'github');
  if (!github.length) return <p><a href="#/connect/git">Add a GitHub connection</a> with repository creation permission first.</p>;
  async function submit(event) {
    event.preventDefault();
    const form = event.currentTarget;
    const fields = Object.fromEntries(new FormData(form));
    setBusy(true);
    setError('');
    try {
      const { repo } = await api.post(`/api/projects/${projectId}/repos/github`, { ...fields, readme });
      onNewRepos([repo]);
      form.reset();
      onClose?.();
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
        {onClose && <button type="button" className="btn" disabled={working} onClick={onClose}>Cancel</button>}
        <button className="btn btn-primary" disabled={busy}>{busy ? 'Creating…' : 'Create & connect'}</button>
      </div>
    </form>
  );
}

/**
 * Browse a connection, add by URL or create a repository. `onClose`, given by the dialog, adds Cancel buttons and closes
 * after an add; without it the content stays for another add.
 */
export function AddRepositories({ projectId, existingRepos, onAdded, onBusyChange, onClose }) {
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

  // the caller waits for adds as well as creation before moving on
  const working = creating || adding || urlAdding;
  useEffect(() => { onBusyChange?.(working); }, [working, onBusyChange]);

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
  const existingUrls = new Set((existingRepos || []).map((r) => r.url?.toLowerCase()));

  const isAdded = (repo) =>
    existingUrls.has(repo.url?.toLowerCase()) || existingUrls.has(repo.fullName?.toLowerCase());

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
        onAdded(added); // use real repo rows returned by the server
      }
      setSelected(new Set());
      setBulkBranch('');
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
    // the server only de-duplicates bulk adds, ignoring case
    if (existingUrls.has(urlUrl.trim().toLowerCase())) { setUrlError('Skipped: this repository is already in the project.'); return; }
    setUrlAdding(true);
    setUrlError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/repos`, {
        name:     urlName.trim(),
        url:      urlUrl.trim(),
        provider: urlProvider,
        ...(urlBranch.trim() ? { defaultBranch: urlBranch.trim() } : {}),
      });
      onAdded([r.repo]);
      setUrlName('');
      setUrlUrl('');
      setUrlBranch('');
      setUrlAdding(false);
      onClose?.();
    } catch (err) {
      setUrlError(err.message || 'Failed to add repository');
      setUrlAdding(false);
    }
  };

  const selectedConn = connections.find((c) => c.id === connId);
  const isBitbucket  = selectedConn?.provider === 'bitbucket';

  // A dialog ends after one bulk add; inline, the list stays usable for another.
  const finished = Boolean(addSummary && onClose);

  return (
    <>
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
        <CreateRepository {...{ projectId, connections, onNewRepos: onAdded, onClose, busy: creating, setBusy: setCreating, working }} />)}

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
                              <a href="#/connect/git">My sign-ins › Git</a>.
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

              {!finished && (
                <MoreOptions names={['Default branch']}>
                  <div className="field">
                    <label htmlFor="ar-bulk-branch">Default branch <span className="muted">(optional, for the selected repositories)</span></label>
                    <input id="ar-bulk-branch" type="text" value={bulkBranch} onChange={(e) => setBulkBranch(e.target.value)} placeholder="Empty: each repository's own default branch" maxLength={255} />
                  </div>
                </MoreOptions>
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
                    <span>{addSummary.errors.length} failed. {addSummary.errors.map((e) => `${e.url}: ${e.error}`).join(' ')}</span>
                  )}
                </div>
              )}
            </>
          )}

          <div className="modal-footer" style={{ marginTop: 0 }}>
            {onClose && (
              <button type="button" className="btn" disabled={working} onClick={onClose}>
                {addSummary ? 'Close' : 'Cancel'}
              </button>
            )}
            {connections.length > 0 && !finished && (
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
              <label htmlFor="ar-provider">Provider</label>
              <select id="ar-provider" value={urlProvider} onChange={(e) => setUrlProvider(e.target.value)}>
                <option value="github">GitHub</option>
                <option value="codecommit">AWS CodeCommit</option>
                <option value="bitbucket">Bitbucket</option>
                <option value="git">Other Git</option>
              </select>
            </div>
            <MoreOptions names={['Default branch']}>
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
            </MoreOptions>
            {urlError && <p className="error-note" role="alert">{urlError}</p>}
          </div>
          <div className="modal-footer">
            {onClose && <button type="button" className="btn" disabled={working} onClick={onClose}>Cancel</button>}
            <button type="submit" className="btn btn-primary" disabled={urlAdding}>
              {urlAdding ? 'Adding…' : 'Add repository'}
            </button>
          </div>
        </form>
      )}
    </>
  );
}

export function AddReposModal({ projectId, existingRepos, onAdded, onClose }) {
  const dialogRef = useFocusTrap();
  const [busy, setBusy] = useState(false);
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-repos-title">
      <div className="modal modal-wide" ref={dialogRef}>
        <div className="modal-header">
          <h2 id="add-repos-title">Add repositories</h2>
          <button type="button" className="btn-icon" disabled={busy} onClick={onClose} aria-label="Close dialog">
            <Icon name="x" size={16} />
          </button>
        </div>
        <AddRepositories {...{ projectId, existingRepos, onAdded, onClose }} onBusyChange={setBusy} />
      </div>
    </div>
  );
}
