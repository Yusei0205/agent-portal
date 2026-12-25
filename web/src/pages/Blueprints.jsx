import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../components/Icon.jsx';
import { AttachmentPicker } from '../components/AttachmentPicker.jsx';
import { AiChoicePicker } from '../components/AiChoicePicker.jsx';
import { BlueprintViewer } from '../components/BlueprintViewer.jsx';
import { useFocusTrap } from '../lib/useFocusTrap.js';
import { useConfirm, ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../components/Toast.jsx';
import { SectionHead } from '../components/PageHeader.jsx';
import { useMayEdit } from '../lib/useProjectAccess.js';

/**
 * Create › Blueprints: an agent explains an existing system, or designs a new one, as a blueprint (summary, block diagram,
 * request flows, before/after, tasks). See server/blueprints.ts.
 */

const MODE_HINT = {
  revisit: 'The agent reads the repositories and explains how the system works today.',
  design: 'The agent designs what you describe: target architecture, flows, before/after and a task breakdown.',
};

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function StatusBadge({ blueprint }) {
  if (blueprint.generating) return <span className="badge badge-info">Writing…</span>;
  if (blueprint.status === 'error') return <span className="badge badge-error">Error</span>;
  return <span className="badge badge-ok">Ready</span>;
}

function useEscape(onClose) {
  useEffect(() => {
    const escape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
}

// ── New blueprint ─────────────────────────────────────────────────────────────

function NewBlueprintModal({ projectId, repos, onClose, onCreated }) {
  const trapRef = useFocusTrap();
  useEscape(onClose);
  const [ai, setAi] = useState({});
  const [mode, setMode] = useState(repos.length ? 'revisit' : 'design');
  const [name, setName] = useState('');
  const [brief, setBrief] = useState('');
  const [selected, setSelected] = useState([]);
  const [attachmentIds, setAttachmentIds] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const toggle = (id) => setSelected((prev) => (prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]));

  const submit = async (e) => {
    e.preventDefault();
    if (mode === 'revisit' && !selected.length) { setError('Pick at least one repository to explain.'); return; }
    if (mode === 'design' && !brief.trim() && !selected.length) { setError('Describe what to design.'); return; }
    if (uploading) return;
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/blueprints`, {
        ...ai,
        mode,
        name: name.trim() || undefined,
        brief: brief.trim() || undefined,
        repoIds: selected,
        attachmentIds: attachmentIds.length ? attachmentIds : undefined,
      });
      onCreated(r.blueprint);
    } catch (err) {
      setError(err.message || 'Could not start the blueprint');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-bp-title">
      <div className="modal" ref={trapRef}>
        <div className="modal-header">
          <h2 id="new-bp-title">New blueprint</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={submit} className="stack">
          <div className="field">
            <span className="field-label">What should the agent do?</span>
            <div className="checkbox-group" role="radiogroup" aria-label="Blueprint kind">
              <label className="checkbox-label">
                <input type="radio" name="bp-mode" checked={mode === 'revisit'} onChange={() => setMode('revisit')} />
                <span>Explain an existing system</span>
              </label>
              <label className="checkbox-label">
                <input type="radio" name="bp-mode" checked={mode === 'design'} onChange={() => setMode('design')} />
                <span>Design a new system or change</span>
              </label>
            </div>
            <p className="field-hint">{MODE_HINT[mode]}</p>
          </div>

          <div className="field">
            <label htmlFor="bp-brief">{mode === 'design' ? 'What to design' : 'Focus (optional)'}</label>
            <textarea
              id="bp-brief"
              rows={4}
              value={brief}
              maxLength={4000}
              onChange={(e) => setBrief(e.target.value)}
              placeholder={mode === 'design'
                ? 'For example: move payments to a queue so a slow bank never blocks checkout'
                : 'For example: the login and payment flows'}
            />
          </div>

          <div className="field">
            <span className="field-label">Repositories{mode === 'revisit' ? ' *' : ' (optional)'}</span>
            {!repos.length ? (
              <p className="muted">No repositories connected to this project yet.</p>
            ) : (
              <div className="checkbox-group" role="group" aria-label="Repositories">
                {repos.map((r) => (
                  <label key={r.id} className="checkbox-label">
                    <input type="checkbox" checked={selected.includes(r.id)} onChange={() => toggle(r.id)} />
                    <span>{r.name}</span>
                  </label>
                ))}
              </div>
            )}
          </div>

          <div className="field">
            <label htmlFor="bp-name">Name</label>
            <input id="bp-name" type="text" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} placeholder="Named from the brief or repositories if blank" />
          </div>

          <AiChoicePicker onChange={setAi} disabled={busy} idPrefix="bp-ai" />

          <div className="field">
            <label>Attachments <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <AttachmentPicker projectId={projectId} onAttachmentsChange={(ids, up) => { setAttachmentIds(ids); setUploading(up); }} disabled={busy} />
          </div>

          {error && <div className="error-note" role="alert">{error}</div>}
          <div className="row gap-sm">
            <button type="submit" className="btn btn-primary" disabled={busy || uploading}>
              {busy ? 'Starting…' : uploading ? 'Uploading…' : 'Create blueprint'}
            </button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Import a blueprint.json ───────────────────────────────────────────────────

function ImportBlueprintModal({ projectId, onClose, onImported }) {
  const trapRef = useFocusTrap();
  useEscape(onClose);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const readFile = async (file) => {
    if (!file) return;
    setText(await file.text());
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim()) { setError('Paste a blueprint or choose a file.'); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/blueprints/import`, { spec: text });
      onImported(r.blueprint);
    } catch (err) {
      setError(err.message || 'Could not import the blueprint');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="import-bp-title">
      <div className="modal" ref={trapRef}>
        <div className="modal-header">
          <h2 id="import-bp-title">Import a blueprint</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={submit} className="stack">
          <p className="muted small">A blueprint.json written by an agent in any session. It is checked before it is saved.</p>
          <div className="field">
            <label htmlFor="bp-file">File</label>
            <input id="bp-file" type="file" accept=".json,application/json" onChange={(e) => readFile(e.target.files?.[0])} />
          </div>
          <div className="field">
            <label htmlFor="bp-json">Or paste the JSON</label>
            <textarea id="bp-json" className="blueprint-json" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
          </div>
          {error && <div className="error-note" role="alert">{error}</div>}
          <div className="row gap-sm">
            <button type="submit" className="btn btn-primary" disabled={busy}>{busy ? 'Importing…' : 'Import'}</button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── View ──────────────────────────────────────────────────────────────────────

function ViewBlueprintModal({ blueprint, onClose }) {
  const trapRef = useFocusTrap();
  useEscape(onClose);
  const [spec, setSpec] = useState(null);
  const [error, setError] = useState(null);

  useEffect(() => {
    let cancelled = false;
    api.get(`/api/projects/${blueprint.project_id}/blueprints/${blueprint.id}`)
      .then((r) => { if (!cancelled) setSpec(r.spec); })
      .catch((err) => { if (!cancelled) setError(err.message || 'Could not load the blueprint'); });
    return () => { cancelled = true; };
  }, [blueprint.project_id, blueprint.id, blueprint.version]);

  return (
    <div className="modal-backdrop modal-wide" role="dialog" aria-modal="true" aria-labelledby="view-bp-title">
      <div className="modal modal-xl" ref={trapRef}>
        <div className="modal-header">
          <h2 id="view-bp-title">{spec?.title ?? blueprint.title}</h2>
          <div className="row tight">
            {blueprint.version > 0 && (
              <a className="btn btn-sm" href={`/api/projects/${blueprint.project_id}/blueprints/${blueprint.id}/versions/${blueprint.version}/download`} download aria-label="Download blueprint.json">
                <Icon name="download" size={13} />
              </a>
            )}
            <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
          </div>
        </div>
        <div className="modal-body">
          {!spec && !error && <div className="spinner" aria-label="Loading…" />}
          {error && <div className="error-note" role="alert">{error}</div>}
          {spec && <BlueprintViewer spec={spec} />}
        </div>
      </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function Blueprints({ projectId }) {
  const canEdit = useMayEdit();
  const [blueprints, setBlueprints] = useState([]);
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [dialog, setDialog] = useState(null); // 'new' | 'import' | { view: blueprint }
  const { confirmState, requestConfirm } = useConfirm();
  const { toast, toasts, removeToast } = useToast();

  const load = useCallback(async () => {
    try {
      const [b, r] = await Promise.all([
        api.get(`/api/projects/${projectId}/blueprints`),
        api.get(`/api/projects/${projectId}/repos`),
      ]);
      setBlueprints(b.blueprints || []);
      setRepos(r.repos || []);
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load blueprints');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // Poll while one is being written (the ref keeps the effect from restarting on every load).
  const listRef = useRef(blueprints);
  listRef.current = blueprints;
  useEffect(() => {
    load();
    const t = setInterval(() => { if (listRef.current.some((b) => b.generating)) load(); }, 5000);
    return () => clearInterval(t);
  }, [load]);

  const refresh = async (b) => {
    try {
      const r = await api.post(`/api/projects/${projectId}/blueprints/${b.id}/refresh`, {});
      setBlueprints((prev) => prev.map((x) => (x.id === b.id ? r.blueprint : x)));
    } catch (err) {
      toast(err.message || 'Could not start a new version', 'error');
    }
  };

  const remove = async (b) => {
    if (!(await requestConfirm(`Delete blueprint "${b.title}"?`, 'Delete', 'danger'))) return;
    try {
      await api.delete(`/api/projects/${projectId}/blueprints/${b.id}`);
      setBlueprints((prev) => prev.filter((x) => x.id !== b.id));
    } catch (err) {
      toast(err.message || 'Could not delete', 'error');
    }
  };

  const added = (b) => {
    setBlueprints((prev) => [b, ...prev.filter((x) => x.id !== b.id)]);
    setDialog(b.version > 0 ? { view: b } : null);
  };

  return (
    <div className="page">
      <SectionHead description="An agent explains a system, or designs one: a summary for people, block diagram, request flows, before/after and tasks.">
        <div className="row tight">
          {canEdit && <button type="button" className="btn" onClick={() => setDialog('import')}>Import</button>}
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setDialog('new')}>
              <Icon name="plus" size={14} />
              New blueprint
            </button>
          )}
        </div>
      </SectionHead>

      {loading && <div className="spinner" aria-label="Loading…" />}
      {error && <div className="error-note" role="alert">{error}</div>}

      {!loading && !blueprints.length && (
        <div className="empty-state">
          <Icon name="builder" size={40} />
          <p>No blueprints yet.{canEdit && <> Click <strong>New blueprint</strong> to have an agent explain a repository or design a change.</>}</p>
        </div>
      )}

      {blueprints.length > 0 && (
        <div className="table-wrap">
          <table className="table">
            <thead>
              <tr><th>Name</th><th>Status</th><th>Last updated</th><th>Actions</th></tr>
            </thead>
            <tbody>
              {blueprints.map((b) => (
                <tr key={b.id}>
                  <td>
                    <button type="button" className="btn-link" onClick={() => setDialog({ view: b })} disabled={!b.version}>{b.title}</button>
                    <div className="muted small">
                      {b.mode_label}
                      {b.version > 0 && ` · v${b.version} · ${b.stats?.flows ?? 0} flows · ${b.stats?.tasks ?? 0} tasks`}
                    </div>
                    {b.error && <div className="small" style={{ color: 'var(--danger)' }}>{b.error}</div>}
                  </td>
                  <td><StatusBadge blueprint={b} /></td>
                  <td className="muted small">{formatDate(b.updated_at)}</td>
                  <td>
                    <div className="row tight">
                      <button type="button" className="btn btn-sm" onClick={() => setDialog({ view: b })} disabled={!b.version} aria-label={`View ${b.title}`}>View</button>
                      {(b.repo_ids?.length > 0 || b.brief) && (
                        canEdit && (
                          <button type="button" className="btn btn-sm" onClick={() => refresh(b)} disabled={b.generating} aria-label={`Write a new version of ${b.title}`} title="Write a new version">
                            <Icon name="refresh" size={13} />
                          </button>
                        )
                      )}
                      {canEdit && (
                        <button type="button" className="btn btn-sm btn-danger" onClick={() => remove(b)} aria-label={`Delete ${b.title}`}>
                          <Icon name="trash" size={13} />
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {dialog === 'new' && <NewBlueprintModal projectId={projectId} repos={repos} onClose={() => setDialog(null)} onCreated={added} />}
      {dialog === 'import' && <ImportBlueprintModal projectId={projectId} onClose={() => setDialog(null)} onImported={added} />}
      {dialog?.view && <ViewBlueprintModal blueprint={dialog.view} onClose={() => setDialog(null)} />}

      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
