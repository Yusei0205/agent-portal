import { useCallback, useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { formatRelative } from '../lib/util.js';
import { Icon } from '../components/Icon.jsx';
import { useConfirm, ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../components/Toast.jsx';
import { useSort } from '../lib/useSort.jsx';
import { HubContext, PageHeader } from '../components/PageHeader.jsx';
import { ProjectAws } from './ProjectAws.jsx';
import { CodeMap } from './CodeMap.jsx';

// ── Modal ─────────────────────────────────────────────────────────────────────

function WorkspaceModal({ projectId, workspace, repos, onClose, onSave }) {
  const [name, setName] = useState(workspace?.name ?? '');
  const [selectedRepos, setSelectedRepos] = useState(workspace?.repo_ids ?? []);
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState(null);

  // Session defaults
  const [defaultEngine, setDefaultEngine] = useState(workspace?.default_engine ?? '');
  const [defaultAgent, setDefaultAgent] = useState(workspace?.default_agent ?? '');
  const [defaultModel, setDefaultModel] = useState(workspace?.default_model ?? '');
  const [defaultAutoMerge, setDefaultAutoMerge] = useState(Boolean(workspace?.default_auto_merge));
  const [defaultTrustTools, setDefaultTrustTools] = useState(Boolean(workspace?.default_trust_tools));
  const [agentList, setAgentList] = useState(null);
  const [agentLoading, setAgentLoading] = useState(false);
  const [modelList, setModelList] = useState([]);
  const [modelLoading, setModelLoading] = useState(false);
  const [modelError, setModelError] = useState(null);

  // Load agents when default engine changes
  useEffect(() => {
    if (!defaultEngine) { setAgentList(null); return; }
    setAgentLoading(true);
    api.get(`/api/user-config/agents?engine=${encodeURIComponent(defaultEngine)}`)
      .then((r) => setAgentList(r.agents || []))
      .catch(() => setAgentList([]))
      .finally(() => setAgentLoading(false));
  }, [defaultEngine]);

  // Load models when default engine changes
  const loadModels = useCallback(async (forceRefresh = false) => {
    if (!defaultEngine) { setModelList([]); setModelError(null); return; }
    setModelLoading(true);
    setModelError(null);
    try {
      const qs = forceRefresh ? '?refresh=1' : '';
      const data = await api.get(`/api/engines/${encodeURIComponent(defaultEngine)}/models${qs}`);
      setModelList(data.models || []);
      if (data.error) setModelError(data.error);
    } catch (e) {
      setModelList([]);
      setModelError(e.message || 'Failed to load models');
    } finally {
      setModelLoading(false);
    }
  }, [defaultEngine]);

  useEffect(() => { loadModels(false); }, [loadModels]);

  // Changing engine clears agent and model that no longer fit
  const handleEngineChange = (eng) => {
    setDefaultEngine(eng);
    setDefaultAgent('');
    setDefaultModel('');
  };

  const toggleRepo = (id) => {
    setSelectedRepos((prev) =>
      prev.includes(id) ? prev.filter((r) => r !== id) : [...prev, id],
    );
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required.'); return; }
    setSaving(true);
    setError(null);
    try {
      if (workspace) {
        const r = await api.put(`/api/projects/${projectId}/workspaces/${workspace.id}`, {
          name: name.trim(),
          repoIds: selectedRepos,
          defaultEngine,
          defaultAgent,
          defaultModel,
          defaultTrustTools,
          defaultAutoMerge,
        });
        if (Boolean(r.workspace?.default_auto_merge) !== defaultAutoMerge) throw new Error('The server did not save AI review and merge. Refresh and try again.');
        onSave(r.workspace);
      } else {
        const r = await api.post(`/api/projects/${projectId}/workspaces`, {
          name: name.trim(),
          repoIds: selectedRepos,
          defaultEngine,
          defaultAgent,
          defaultModel,
          defaultTrustTools,
          defaultAutoMerge,
        });
        if (Boolean(r.workspace?.default_auto_merge) !== defaultAutoMerge) throw new Error('The server did not save AI review and merge. Refresh and try again.');
        onSave(r.workspace);
      }
    } catch (err) {
      setError(err.message);
      setSaving(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label={workspace ? 'Edit workspace' : 'New workspace'}>
      <div className="modal">
        <div className="modal-header">
          <h2>{workspace ? 'Edit workspace' : 'New workspace'}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <form onSubmit={submit} noValidate>
          <div className="stack">
            <div className="field">
              <label htmlFor="ws-name">Name</label>
              <input
                id="ws-name"
                type="text"
                value={name}
                onChange={(e) => setName(e.target.value)}
                placeholder="e.g. Backend services"
                autoFocus
              />
            </div>
            {repos.length > 0 ? (
              <div className="field">
                <label>Repositories</label>
                <div className="stack" style={{ maxHeight: 240, overflowY: 'auto' }}>
                  {repos.map((repo) => (
                    <label key={repo.id} className={`choice${selectedRepos.includes(repo.id) ? ' is-checked' : ''}`}>
                      <input
                        type="checkbox"
                        checked={selectedRepos.includes(repo.id)}
                        onChange={() => toggleRepo(repo.id)}
                      />
                      <span>{repo.name}</span>
                    </label>
                  ))}
                </div>
              </div>
            ) : (
              <div className="field">
                <label>Repositories</label>
                <p className="field-hint">
                  This project has no repositories yet.{' '}
                  <a href={`#/p/${projectId}/settings/repositories`} onClick={onClose}>
                    Add repositories
                  </a>{' '}
                  to include them in workspaces.
                </p>
              </div>
            )}
            {/* Session defaults */}
            <div className="field">
              <label style={{ fontWeight: 600, fontSize: '0.88rem', marginBottom: 4, display: 'block' }}>
                Session defaults
              </label>
              <p className="field-hint" style={{ marginBottom: 8 }}>
                Pre-fill engine, agent, and model when this workspace is selected in new sessions.
              </p>
              <div className="stack" style={{ gap: 8 }}>
                <div className="field">
                  <label htmlFor="ws-def-engine">Default engine</label>
                  <select
                    id="ws-def-engine"
                    value={defaultEngine}
                    onChange={(e) => handleEngineChange(e.target.value)}
                  >
                    <option value="">None</option>
                    <option value="kiro">Kiro</option>
                    <option value="codex">Codex</option>
                    <option value="cursor">Cursor</option>
                    <option value="claude-code">Claude Code</option>
                  </select>
                </div>
                <div className="field">
                  <label htmlFor="ws-def-agent">Default agent</label>
                  {agentLoading ? (
                    <div className="spinner" style={{ width: 16, height: 16 }} aria-label="Loading agents…" />
                  ) : (
                    <select
                      id="ws-def-agent"
                      value={defaultAgent}
                      onChange={(e) => setDefaultAgent(e.target.value)}
                      disabled={!defaultEngine}
                    >
                      <option value="">None</option>
                      {(agentList || []).map((a) => (
                        <option key={a.name} value={a.name}>
                          {a.name}{a.description ? ` — ${a.description.slice(0, 50)}` : ''}
                        </option>
                      ))}
                    </select>
                  )}
                </div>
                <div className="field">
                  <label htmlFor="ws-def-model">Default model</label>
                  {modelLoading ? (
                    <div className="spinner" style={{ width: 16, height: 16 }} aria-label="Loading models…" />
                  ) : modelError ? (
                    <>
                      <input
                        id="ws-def-model"
                        type="text"
                        value={defaultModel}
                        onChange={(e) => setDefaultModel(e.target.value)}
                        placeholder="Enter model ID (e.g. claude-sonnet-4-5)"
                        disabled={!defaultEngine}
                      />
                      <div style={{ display: 'flex', alignItems: 'center', gap: 6, marginTop: 4 }}>
                        <p className="field-hint" style={{ color: 'var(--danger)', flex: 1, margin: 0 }}>
                          {modelError}
                        </p>
                        <button
                          type="button"
                          className="btn btn-sm"
                          onClick={() => loadModels(true)}
                          aria-label="Retry loading models"
                        >
                          Retry
                        </button>
                      </div>
                    </>
                  ) : (
                    <select
                      id="ws-def-model"
                      value={defaultModel}
                      onChange={(e) => setDefaultModel(e.target.value)}
                      disabled={!defaultEngine}
                    >
                      <option value="">Engine default</option>
                      {modelList.map((m) => (
                        <option key={m.id} value={m.id}>{m.label || m.id}</option>
                      ))}
                    </select>
                  )}
                </div>
                <label className="choice" style={{ cursor: 'pointer' }}>
                  <input
                    type="checkbox"
                    checked={defaultTrustTools}
                    onChange={(e) => { setDefaultTrustTools(e.target.checked); if (!e.target.checked) setDefaultAutoMerge(false); }}
                  />
                  <span>
                    <strong>Trust all tools by default</strong>{' '}
                    <span className="muted">New sessions start with Trust all tools ticked (can still be changed per session).</span>
                  </span>
                </label>
                <label className="choice">
                  <input type="checkbox" checked={defaultAutoMerge} onChange={(e) => {
                    setDefaultAutoMerge(e.target.checked);
                    if (e.target.checked) setDefaultTrustTools(true);
                  }} />
                  <span>
                    <strong>AI review and merge by default</strong>{' '}
                    <span className="muted">New sessions trust all tools and let AI review, fix and merge PRs after checks pass. You can change this before starting each session.</span>
                  </span>
                </label>
              </div>
            </div>
            {error && <p className="error-note" role="alert">{error}</p>}
          </div>
          <div className="modal-footer">
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
            <button type="submit" className="btn btn-primary" disabled={saving}>
              {saving ? 'Saving…' : workspace ? 'Save changes' : 'Create workspace'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Named groups ─────────────────────────────────────────────────────────────────

/** The named groups under the repositories. `repos` is the page's own list. */
export function WorkspacesList({ projectId, repos }) {
  const [workspaces, setWorkspaces] = useState([]);
  const { sorted: sortedWorkspaces, sortProps } = useSort(workspaces, { name: (ws) => ws.name, repos: (ws) => (ws.repo_ids ?? []).length, created: (ws) => ws.created_at });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [modal, setModal] = useState(null); // null | 'new' | { workspace }
  const { confirmState, requestConfirm } = useConfirm();
  const { toast, toasts, removeToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const wsRes = await api.get(`/api/projects/${projectId}/workspaces`);
      setWorkspaces(wsRes.workspaces || []);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  // Reload when the person returns to the tab. Not on address changes: choosing a repository changes the address.
  useEffect(() => {
    window.addEventListener('focus', load);
    window.addEventListener('pageshow', load);
    return () => {
      window.removeEventListener('focus', load);
      window.removeEventListener('pageshow', load);
    };
  }, [load]);

  const deleteWorkspace = async (ws) => {
    if (!await requestConfirm(`Delete workspace "${ws.name}"?`, 'Delete', 'danger')) return;
    try {
      await api.delete(`/api/projects/${projectId}/workspaces/${ws.id}`);
      setWorkspaces((prev) => prev.filter((w) => w.id !== ws.id));
    } catch (e) {
      toast(e.message, 'error');
    }
  };

  const handleSave = (saved) => {
    setWorkspaces((prev) => {
      const idx = prev.findIndex((w) => w.id === saved.id);
      if (idx >= 0) {
        const next = [...prev];
        next[idx] = saved;
        return next;
      }
      return [...prev, saved];
    });
    setModal(null);
  };

  return (
    <section className="stack" aria-labelledby="named-groups-title">
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
      <div className="section-head">
        <div>
          <h2 id="named-groups-title">Named groups</h2>
          <p className="muted">A group is a set of repositories a session can open together.</p>
        </div>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => setModal('new')}
        >
          <Icon name="plus" size={14} />
          New workspace
        </button>
      </div>

      {loading && <p className="muted">Loading…</p>}
      {error && <p className="error-note" role="alert">{error}</p>}

      {!loading && !error && workspaces.length === 0 && (
        <div className="card">
          <p className="muted">No workspaces yet.</p>
        </div>
      )}

      {!loading && workspaces.length > 0 && (
        <div className="table-wrap">
          <table className="data-table" aria-label="Workspaces">
            <thead>
              <tr>
                <th {...sortProps('name')}>Name</th>
                <th {...sortProps('repos')}>Repositories</th>
                <th {...sortProps('created')}>Created</th>
                <th></th>
              </tr>
            </thead>
            <tbody>
              {sortedWorkspaces.map((ws) => (
                <tr key={ws.id}>
                  <td>
                    <div>{ws.name}</div>
                    {Boolean(ws.default_auto_merge) && <span className="badge badge-info">AI review and merge · All tools</span>}
                    {(ws.default_engine || ws.default_agent || ws.default_model) && (
                      <div className="muted" style={{ fontSize: '0.78rem', marginTop: 2 }}>
                        {[
                          ws.default_engine === 'codex' ? 'Codex' : ws.default_engine === 'cursor' ? 'Cursor' : ws.default_engine === 'kiro' ? 'Kiro' : ws.default_engine === 'claude-code' ? 'Claude Code' : ws.default_engine,
                          ws.default_agent,
                          ws.default_model,
                        ].filter(Boolean).join(' · ')}
                      </div>
                    )}
                  </td>
                  <td>
                    <span className="badge">
                      {(ws.repo_ids || []).length} repo{(ws.repo_ids || []).length !== 1 ? 's' : ''}
                    </span>
                  </td>
                  <td className="muted">{formatRelative(ws.created_at)}</td>
                  <td>
                    <div className="row">
                      <button
                        type="button"
                        className="btn-icon"
                        title="Edit"
                        aria-label={`Edit ${ws.name}`}
                        onClick={() => setModal({ workspace: ws })}
                      >
                        <Icon name="edit" size={14} />
                      </button>
                      <button
                        type="button"
                        className="btn-icon"
                        title="Delete"
                        aria-label={`Delete ${ws.name}`}
                        onClick={() => deleteWorkspace(ws)}
                      >
                        <Icon name="trash" size={14} />
                      </button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {modal && (
        <WorkspaceModal
          projectId={projectId}
          workspace={modal === 'new' ? null : modal.workspace}
          repos={repos}
          onClose={() => setModal(null)}
          onSave={handleSave}
        />
      )}
    </section>
  );
}

/** The Code map and AWS pages, under their old shared header. */
export function Workspaces({ projectId, tab }) {
  return (
    <div className="page connect-hub">
      <PageHeader title={tab === 'aws' ? 'AWS' : 'Code map'} />
      <div className="connect-panel">
        <HubContext.Provider value>
          {tab === 'aws' ? <ProjectAws projectId={projectId} /> : <CodeMap projectId={projectId} />}
        </HubContext.Provider>
      </div>
    </div>
  );
}

export default Workspaces;
