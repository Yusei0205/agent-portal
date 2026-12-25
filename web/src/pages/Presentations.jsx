import { useState, useEffect, useCallback } from 'react';
import { api } from '../lib/api.js';
import { Icon } from '../components/Icon.jsx';
import { AttachmentPicker } from '../components/AttachmentPicker.jsx';
import { AiChoicePicker } from '../components/AiChoicePicker.jsx';
import { useFocusTrap } from '../lib/useFocusTrap.js';
import { BulkActionBar } from '../components/BulkActionBar.jsx';
import { useOverlayDismiss } from '../lib/useOverlayDismiss.js';
import { useConfirm, ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../components/Toast.jsx';
import { useSort } from '../lib/useSort.jsx';
import { PageHeader, SectionHead } from '../components/PageHeader.jsx';
import { useMayEdit } from '../lib/useProjectAccess.js';

// ── Helpers ───────────────────────────────────────────────────────────────────

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function StatusBadge({ stale, hasPptx, status }) {
  if (stale) return <span className="badge badge-warn">Stale</span>;
  if (status === 'failed') return <span className="badge badge-error">Failed</span>;
  if (hasPptx) return <span className="badge badge-ok">Ready</span>;
  return <span className="badge badge-info">Generating…</span>;
}

// ── Slide preview modal ───────────────────────────────────────────────────────

export function SlidePreviewModal({ name, slides, onClose }) {
  const trapRef = useFocusTrap();
  useEffect(() => {
    const escape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="preview-title">
      <div className="modal modal-wide" ref={trapRef}>
        <div className="modal-header">
          <h2 id="preview-title">Slides — {name}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <div className="slides-preview stack">
          {slides.map((s) => (
            <div key={s.index} className="slide-preview-card">
              <div className="slide-num">Slide {s.index}</div>
              <div className="slide-title">{s.title}</div>
              {s.text && <div className="slide-text">{s.text}</div>}
            </div>
          ))}
        </div>
        <div className="modal-footer">
          <button type="button" className="btn btn-ghost" onClick={onClose}>Close</button>
        </div>
      </div>
    </div>
  );
}

// ── New presentation modal ────────────────────────────────────────────────────

const SOURCE_KINDS = [
  { id: 'topic', label: 'Topic (free text)' },
  { id: 'document', label: 'From a generated document' },
  { id: 'session', label: 'From a session result' },
  { id: 'diagram', label: 'From an architecture diagram' },
];

function NewPresentationModal({ projectId, onClose, onCreated }) {
  const [ai, setAi] = useState({});
  const [name, setName] = useState('');
  const [sourceKind, setSourceKind] = useState('topic');
  const [topic, setTopic] = useState('');
  const [sourceRef, setSourceRef] = useState('');
  const [slideCount, setSlideCount] = useState(12);
  const [audience, setAudience] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);
  const [attachmentIds, setAttachmentIds] = useState([]);
  const [uploadsBusy, setUploadsBusy]     = useState(false);

  const handleAttachments = (ids, uploading) => {
    setAttachmentIds(ids);
    setUploadsBusy(uploading);
  };

  const submit = async (e) => {
    e.preventDefault();
    if (!name.trim()) { setError('Name is required'); return; }
    if (sourceKind === 'topic' && !topic.trim()) { setError('Topic is required'); return; }
    if (sourceKind !== 'topic' && !sourceRef.trim()) { setError('Source reference is required'); return; }
    if (uploadsBusy) return;

    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/presentations`, {
        ...ai,
        name:          name.trim(),
        sourceKind,
        topic:         sourceKind === 'topic' ? topic.trim() : undefined,
        sourceRef:     sourceKind !== 'topic' ? sourceRef.trim() : undefined,
        slideCount:    Number(slideCount),
        audience:      audience.trim() || undefined,
        attachmentIds: attachmentIds.length ? attachmentIds : undefined,
      });
      onCreated(r);
    } catch (err) {
      setError(err.message || 'Failed to create presentation');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="new-pres-title">
      <div className="modal">
        <div className="modal-header">
          <h2 id="new-pres-title">New presentation</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={submit} className="stack">
          <div className="field">
            <label htmlFor="np-name">Name <span aria-hidden>*</span></label>
            <input
              id="np-name"
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              maxLength={120}
              placeholder="e.g. Q4 Architecture Review"
              required
            />
          </div>

          <fieldset className="field">
            <legend>Source <span aria-hidden>*</span></legend>
            <div className="radio-group">
              {SOURCE_KINDS.map((k) => (
                <label key={k.id} className="radio-label">
                  <input
                    type="radio"
                    name="sourceKind"
                    value={k.id}
                    checked={sourceKind === k.id}
                    onChange={() => setSourceKind(k.id)}
                  />
                  {k.label}
                </label>
              ))}
            </div>
          </fieldset>

          {sourceKind === 'topic' && (
            <div className="field">
              <label htmlFor="np-topic">Topic <span aria-hidden>*</span></label>
              <textarea
                id="np-topic"
                value={topic}
                onChange={(e) => setTopic(e.target.value)}
                maxLength={4000}
                rows={4}
                placeholder="Describe what the presentation should cover…"
                required
              />
            </div>
          )}

          {sourceKind !== 'topic' && (
            <div className="field">
              <label htmlFor="np-source-ref">
                {sourceKind === 'document' ? 'Document ID' : sourceKind === 'session' ? 'Session ID' : 'Diagram ID'}
                {' '}<span aria-hidden>*</span>
              </label>
              <input
                id="np-source-ref"
                type="text"
                value={sourceRef}
                onChange={(e) => setSourceRef(e.target.value)}
                placeholder={`Enter ${sourceKind} ID`}
                required
              />
            </div>
          )}

          <div className="field">
            <label htmlFor="np-slides">Slide count</label>
            <input
              id="np-slides"
              type="number"
              value={slideCount}
              onChange={(e) => setSlideCount(e.target.value)}
              min={3}
              max={40}
            />
          </div>

          <div className="field">
            <label htmlFor="np-audience">Audience (optional)</label>
            <input
              id="np-audience"
              type="text"
              value={audience}
              onChange={(e) => setAudience(e.target.value)}
              maxLength={200}
              placeholder="e.g. Engineering leadership"
            />
          </div>

          {error && <p className="error-msg" role="alert">{error}</p>}

          <AiChoicePicker onChange={setAi} disabled={busy} idPrefix="ai0" />
          <p className="field-hint">The agent runs on this sign-in and model, and writes the file.</p>

          <AttachmentPicker
            projectId={projectId}
            onAttachmentsChange={handleAttachments}
            disabled={busy}
          />

          <div className="modal-footer">
            <button type="button" className="btn btn-ghost" onClick={onClose} disabled={busy || uploadsBusy}>
              Cancel
            </button>
            <button type="submit" className="btn btn-primary" disabled={busy || uploadsBusy || !name.trim()}>
              {busy ? 'Creating…' : uploadsBusy ? 'Uploading…' : 'Create'}
            </button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Refresh presentation dialog ───────────────────────────────────────────────

function RefreshPresDialog({ projectId, presentation, onClose, onRefreshed }) {
  const [ai, setAi] = useState({});
  const [busy, setBusy]                   = useState(false);
  const [error, setError]                 = useState(null);
  const [attachmentIds, setAttachmentIds] = useState([]);
  const [uploadsBusy, setUploadsBusy]     = useState(false);
  const trapRef = useFocusTrap();

  const handleAttachments = (ids, uploading) => {
    setAttachmentIds(ids);
    setUploadsBusy(uploading);
  };

  useEffect(() => {
    const onKey = (e) => { if (e.key === 'Escape' && !busy && !uploadsBusy) onClose(); };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, busy, uploadsBusy]);

  const submit = async () => {
    if (busy || uploadsBusy) return;
    setBusy(true);
    setError(null);
    try {
      await api.post(
        `/api/projects/${projectId}/presentations/${presentation.id}/refresh`,
        { ...ai, attachmentIds: attachmentIds.length ? attachmentIds : undefined },
      );
      onRefreshed();
      onClose();
    } catch (err) {
      setError(err.message || 'Failed to refresh');
      setBusy(false);
    }
  };

  const overlayDismiss = useOverlayDismiss(onClose, { disabled: busy || uploadsBusy });

  return (
    <div
      className="dialog-overlay"
      role="presentation"
      onMouseDown={overlayDismiss.onMouseDown}
      onClick={overlayDismiss.onClick}
    >
      <div
        className="dialog"
        role="dialog"
        aria-modal="true"
        aria-labelledby="refresh-pres-title"
        style={{ maxWidth: 520 }}
        ref={trapRef}
      >
        <div className="dialog-head">
          <h2 className="dialog-title" id="refresh-pres-title">Refresh presentation</h2>
          <button
            type="button"
            className="btn-icon"
            onClick={onClose}
            disabled={busy || uploadsBusy}
            aria-label="Close"
          >
            <Icon name="x" size={16} />
          </button>
        </div>
        <div className="dialog-body stack">
          <p className="muted" style={{ fontSize: '0.84rem' }}>
            Regenerate <strong>{presentation.name}</strong>. Attach additional files to supplement
            or replace the existing source material.
          </p>
          <AiChoicePicker onChange={setAi} disabled={busy} idPrefix="ai1" />
          <p className="field-hint">The agent runs on this sign-in and model, and writes the file.</p>

          <div className="field">
            <label>Attachments <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <AttachmentPicker
              projectId={projectId}
              initialAttachments={presentation.attachments ?? []}
              onAttachmentsChange={handleAttachments}
              disabled={busy}
            />
          </div>
          {error && <div className="error-note" role="alert">{error}</div>}
        </div>
        <div className="dialog-foot">
          <button
            type="button"
            className="btn btn-ghost"
            onClick={onClose}
            disabled={busy || uploadsBusy}
          >
            Cancel
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={submit}
            disabled={busy || uploadsBusy}
          >
            {busy
              ? <><span className="spinner" style={{ width: 14, height: 14 }} aria-hidden="true" /> Refreshing…</>
              : uploadsBusy
                ? <><span className="spinner" style={{ width: 14, height: 14 }} aria-hidden="true" /> Uploading…</>
                : <><Icon name="refresh" size={14} /> Refresh</>}
          </button>
        </div>
      </div>
    </div>
  );
}

// ── Presentations page ────────────────────────────────────────────────────────

/**
 * Presentations page — list, create, download and manage AI-generated PPTX decks.
 *
 * @param {{ projectId: string }} props
 */
export function Presentations({ projectId }) {
  const canEdit = useMayEdit();
  const [presentations, setPresentations] = useState([]);
  const { sorted: sortedPresentations, sortProps } = useSort(presentations, { name: (p) => p.name, source: (p) => p.source_kind, slides: (p) => p.slide_count, status: (p) => p.status, updated: (p) => p.updated_at });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [showNew, setShowNew] = useState(false);
  const [selected, setSelected] = useState(new Set());
  const [bulkBusy, setBulkBusy] = useState(false);
  const [preview, setPreview] = useState(null); // { name, slides }
  const [refreshingPres, setRefreshingPres] = useState(null);
  const [retryingIds, setRetryingIds] = useState(new Set());
  const { confirmState, requestConfirm } = useConfirm();
  const { toast, toasts, removeToast } = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/api/projects/${projectId}/presentations`);
      setPresentations(r.presentations ?? []);
    } catch (err) {
      setError(err.message || 'Failed to load presentations');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  const handleCreated = () => {
    setShowNew(false);
    load();
  };

  const handleDelete = async (id) => {
    const ok = await requestConfirm('Delete this presentation?', 'Delete', 'danger');
    if (!ok) return;
    try {
      await api.delete(`/api/projects/${projectId}/presentations/${id}`);
      setPresentations((prev) => prev.filter((p) => p.id !== id));
      setSelected((prev) => { const s = new Set(prev); s.delete(id); return s; });
    } catch (err) {
      toast(err.message || 'Failed to delete', 'error');
    }
  };

  const handleRefresh = (presentation) => {
    setRefreshingPres(presentation);
  };

  const handleRetryPres = async (id) => {
    setRetryingIds((prev) => { const s = new Set(prev); s.add(id); return s; });
    try {
      const r = await api.post(`/api/projects/${projectId}/presentations/${id}/retry`, {});
      setPresentations((prev) => prev.map((p) => p.id === id ? { ...p, ...(r.presentation ?? {}) } : p));
    } catch (err) {
      toast(err.message || 'Failed to retry', 'error');
    } finally {
      setRetryingIds((prev) => { const s = new Set(prev); s.delete(id); return s; });
    }
  };

  const handleBulkDelete = async () => {
    const ok = await requestConfirm(`Delete ${selected.size} presentation(s)?`, 'Delete', 'danger');
    if (!ok) return;
    setBulkBusy(true);
    try {
      const toDelete = new Set(selected); // capture before state changes
      await Promise.all([...toDelete].map((id) =>
        api.delete(`/api/projects/${projectId}/presentations/${id}`)
      ));
      // Remove deleted items from state immediately — no reload delay.
      setPresentations((prev) => prev.filter((p) => !toDelete.has(p.id)));
      setSelected(new Set());
    } catch (err) {
      toast(err.message || 'Failed to delete', 'error');
      load(); // re-sync with server on partial failure
    } finally {
      setBulkBusy(false);
    }
  };

  const toggleSelect = (id) => {
    setSelected((prev) => {
      const s = new Set(prev);
      if (s.has(id)) s.delete(id);
      else s.add(id);
      return s;
    });
  };

  const toggleAll = () => {
    if (selected.size === presentations.length) setSelected(new Set());
    else setSelected(new Set(presentations.map((p) => p.id)));
  };

  if (loading) return <div className="page"><p className="muted">Loading presentations…</p></div>;
  if (error) return <div className="page"><p className="error-msg">{error}</p></div>;

  return (
    <div className="page">
      <SectionHead description="AI-generated PowerPoint decks from your project content.">
        {canEdit && (
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => setShowNew(true)}
          >
            <Icon name="plus" size={14} />
            New presentation
          </button>
        )}
      </SectionHead>

      {presentations.length === 0 ? (
        <div className="empty-state">
          <p>No presentations yet.{canEdit && ' Create one to get started.'}</p>
        </div>
      ) : (
        <>

          <table className="data-table" aria-label="Presentations" data-has-sel={selected.size > 0 ? '' : undefined}>
            <thead>
              <tr>
                <th className="sel-col">
                  <input
                    type="checkbox"
                    checked={selected.size === presentations.length && presentations.length > 0}
                    onChange={toggleAll}
                    aria-label="Select all"
                  />
                </th>
                <th {...sortProps('name')}>Name</th>
                <th {...sortProps('source')}>Source</th>
                <th {...sortProps('slides')}>Slides</th>
                <th {...sortProps('status')}>Status</th>
                <th {...sortProps('updated')}>Last updated</th>
                <th>Actions</th>
              </tr>
            </thead>
            <tbody>
              {sortedPresentations.map((p) => (
                <tr key={p.id} className={selected.has(p.id) ? 'is-selected' : ''}>
                  <td className="sel-col">
                    <input
                      type="checkbox"
                      checked={selected.has(p.id)}
                      onChange={() => toggleSelect(p.id)}
                      aria-label={`Select ${p.name}`}
                    />
                  </td>
                  <td className="table-primary">
                    {p.name}
                    {p.attachments?.length > 0 && (
                      <span
                        className="badge badge-muted"
                        style={{ marginLeft: 6 }}
                        title={`${p.attachments.length} attachment${p.attachments.length !== 1 ? 's' : ''}`}
                      >
                        <Icon name="attach" size={10} />
                        {' '}{p.attachments.length}
                      </span>
                    )}
                    {p.error && (
                      <div style={{ fontSize: '0.75rem', color: 'var(--danger)', marginTop: 2 }}>{p.error}</div>
                    )}
                  </td>
                  <td className="table-muted">
                    {p.source_kind === 'topic' ? (
                      <span title={p.topic ?? ''}>{p.topic ? p.topic.slice(0, 40) + (p.topic.length > 40 ? '…' : '') : '—'}</span>
                    ) : (
                      <span className="badge badge-muted">{p.source_kind}</span>
                    )}
                  </td>
                  <td>{p.slide_count}</td>
                  <td>
                    <StatusBadge stale={p.stale} hasPptx={Boolean(p.pptx_path)} status={p.status} />
                  </td>
                  <td className="table-muted">{formatDate(p.updated_at)}</td>
                  <td>
                    <div className="action-row">
                      {p.pptx_path && (
                        <a
                          href={`/api/projects/${projectId}/presentations/${p.id}/download`}
                          className="btn btn-sm btn-ghost"
                          download
                        >
                          Download PPTX
                        </a>
                      )}
                      {p.preview_json && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => setPreview({ name: p.name, slides: p.preview_json })}
                        >
                          View slides
                        </button>
                      )}
                      {p.status === 'failed' && p.retryable && (
                        canEdit && (
                          <button
                            type="button"
                            className="btn btn-sm btn-ghost"
                            onClick={() => handleRetryPres(p.id)}
                            disabled={retryingIds.has(p.id)}
                            aria-label={`Retry ${p.name}`}
                          >
                            {retryingIds.has(p.id) ? 'Retrying\u2026' : 'Retry'}
                          </button>
                        )
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          className="btn btn-sm btn-ghost"
                          onClick={() => handleRefresh(p)}
                          title="Refresh presentation"
                        >
                          Refresh
                        </button>
                      )}
                      {canEdit && (
                        <button
                          type="button"
                          className="btn btn-sm btn-danger"
                          onClick={() => handleDelete(p.id)}
                          title="Delete presentation"
                        >
                          Delete
                        </button>
                      )}
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>

          {selected.size > 0 && (
            canEdit && (
              <BulkActionBar
                selected={selected}
                busy={bulkBusy}
                onDelete={handleBulkDelete}
                onClear={() => setSelected(new Set())}
              />
            )
          )}
        </>
      )}

      {showNew && (
        <NewPresentationModal
          projectId={projectId}
          onClose={() => setShowNew(false)}
          onCreated={handleCreated}
        />
      )}

      {preview && (
        <SlidePreviewModal
          name={preview.name}
          slides={preview.slides}
          onClose={() => setPreview(null)}
        />
      )}

      {refreshingPres && (
        <RefreshPresDialog
          projectId={projectId}
          presentation={refreshingPres}
          onClose={() => setRefreshingPres(null)}
          onRefreshed={() => { setRefreshingPres(null); load(); }}
        />
      )}

      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
