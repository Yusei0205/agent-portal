import { useState, useEffect, useCallback, useRef } from 'react';
import { api } from '../lib/api.js';
import { subscribeProject } from '../lib/events.js';
import { Icon } from '../components/Icon.jsx';
import { AttachmentPicker } from '../components/AttachmentPicker.jsx';
import { AiChoicePicker } from '../components/AiChoicePicker.jsx';
import { AwsRegionSelect } from '../components/AwsRegionSelect.jsx';
import { CreateContextPicker } from '../components/CreateContextPicker.jsx';
import { CostReviewViewer } from '../components/CostReviewViewer.jsx';
import { EvidenceUsage } from '../components/EvidenceUsage.jsx';
import { awsAccountBlocker } from '../components/costReviewAws.js';
import { useFocusTrap } from '../lib/useFocusTrap.js';
import { useConfirm, ConfirmDialog } from '../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../components/Toast.jsx';
import { SectionHead } from '../components/PageHeader.jsx';
import { useMayEdit } from '../lib/useProjectAccess.js';

/**
 * Create › Cost review: an agent reviews a solution's AWS architecture and running cost (components with cost ranges,
 * assumptions, findings). See server/cost-reviews.ts.
 */

const DEFAULT_REGION = 'ap-southeast-1';
const WORKLOAD_MAX = 4000;
const NUMBER_FIELDS = [
  ['users', 'Users'],
  ['requestsPerDay', 'Requests per day'],
  ['peakMultiplier', 'Peak multiplier (peak ÷ average load)'],
  ['storageGb', 'Storage (GB)'],
  ['filesPerMonth', 'Files per month'],
  ['dataTransferGbPerMonth', 'Data transfer out (GB per month)'],
];
const DOWNLOADS = [['json', 'JSON'], ['md', 'Markdown'], ['docx', 'Word']];

function formatDate(iso) {
  if (!iso) return '';
  return new Date(iso).toLocaleDateString(undefined, { year: 'numeric', month: 'short', day: 'numeric' });
}

function useEscape(onClose) {
  useEffect(() => {
    const escape = (event) => { if (event.key === 'Escape') onClose(); };
    document.addEventListener('keydown', escape);
    return () => document.removeEventListener('keydown', escape);
  }, [onClose]);
}

function StatusBadge({ review }) {
  if (review.generating) return <span className="badge badge-info">Writing…</span>;
  if (review.status === 'error') return <span className="badge badge-error">Error</span>;
  return <span className="badge badge-ok">Ready</span>;
}

/** The workload text with the assumed values added as `label: value` lines, for Correct and re-run. */
function withAssumptions(text, assumptions) {
  const lines = (assumptions || []).filter((a) => a.source === 'assumed').map((a) => `${a.label}: ${a.value}`);
  if (!lines.length) return text;
  return [text.trim(), 'Assumed values to correct (edit the values):', ...lines].filter(Boolean).join('\n').slice(0, WORKLOAD_MAX);
}

// ── Create or re-run form ─────────────────────────────────────────────────────

function ReviewFormModal({ projectId, review, initial, meta, onClose, onDone }) {
  const trapRef = useFocusTrap();
  useEscape(onClose);
  const refreshing = Boolean(review);
  const [ai, setAi] = useState({});
  const [aiEngine, setAiEngine] = useState(undefined); // the engine of the sign-in picked below; undefined = the default AI
  const [name, setName] = useState('');
  const [context, setContext] = useState({ repoIds: [], docIds: [] });
  const [attachmentIds, setAttachmentIds] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [text, setText] = useState(initial?.text ?? '');
  const [numbers, setNumbers] = useState(() => Object.fromEntries(NUMBER_FIELDS.map(([k]) => [k, initial?.numbers?.[k] != null ? String(initial.numbers[k]) : ''])));
  const [region, setRegion] = useState(initial?.region || meta.awsRegion || DEFAULT_REGION);
  const [useAws, setUseAws] = useState(Boolean(initial?.useAwsAccount) && !awsAccountBlocker(meta, undefined));
  const [costExplorer, setCostExplorer] = useState(initial ? Boolean(initial.allowCostExplorer) : true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  // Follows the sign-in picked in this form: only Claude and Kiro in the cloud get the account's keys.
  const awsDisabledReason = awsAccountBlocker(meta, aiEngine);
  const restoredAws = useRef(false);
  const pickAi = useCallback((choice, info) => {
    setAi(choice);
    setAiEngine(info?.engine);
    // A re-run made with the account starts ticked when the sign-in first chosen can read it (once: then it is the person's).
    if (info?.engine && !restoredAws.current) {
      restoredAws.current = true;
      if (initial?.useAwsAccount && !awsAccountBlocker(meta, info.engine)) setUseAws(true);
    }
  }, [initial, meta]);
  useEffect(() => { if (awsDisabledReason) setUseAws(false); }, [awsDisabledReason]);

  // On a re-run the sources are the ones the review was made from; only a new review picks them.
  const hasSource = refreshing || context.repoIds.length > 0 || context.docIds.length > 0 || attachmentIds.length > 0 || text.trim().length > 0;

  const submit = async (e) => {
    e.preventDefault();
    if (!hasSource) { setError('Add at least one source: a repository, a document, an attachment or a workload description.'); return; }
    if (uploading) return;
    setBusy(true);
    setError(null);
    const given = {};
    for (const [k] of NUMBER_FIELDS) if (numbers[k].trim() !== '') given[k] = Number(numbers[k]);
    const body = {
      ...ai,
      workload: { text: text.trim(), numbers: given },
      region,
      useAwsAccount: useAws && !awsDisabledReason,
      allowCostExplorer: useAws && !awsDisabledReason && costExplorer,
    };
    if (!refreshing) {
      Object.assign(body, {
        name: name.trim() || undefined,
        repoIds: context.repoIds,
        docIds: context.docIds,
        attachmentIds,
      });
    }
    try {
      const url = `/api/projects/${projectId}/cost-reviews${refreshing ? `/${review.id}/refresh` : ''}`;
      const r = await api.post(url, body);
      onDone(r.review);
    } catch (err) {
      setError(err.message || 'Could not start the cost review');
      setBusy(false);
    }
  };

  const titleId = 'cost-review-form-title';
  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby={titleId}>
      <div className="modal" ref={trapRef}>
        <div className="modal-header">
          <h2 id={titleId}>{refreshing ? `Re-run: ${review.title}` : 'New cost review'}</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={submit} noValidate className="stack">
          {refreshing ? (
            <p className="muted small">
              The agent reads the same {review.repo_ids?.length ?? 0} repositories, {review.doc_ids?.length ?? 0} documents
              and {review.attachments?.length ?? 0} attachments again
              {review.attachments_missing > 0 && <> ({review.attachments_missing} attached {review.attachments_missing === 1 ? 'file is' : 'files are'} no longer kept and {review.attachments_missing === 1 ? 'is' : 'are'} skipped)</>}.
              Change the workload below to price it differently.
            </p>
          ) : (
            <>
              <div className="field">
                <label htmlFor="cr-name">Name</label>
                <input id="cr-name" type="text" value={name} maxLength={meta.limits?.nameChars ?? 120} onChange={(e) => setName(e.target.value)} placeholder="Cost review of this project if blank" />
              </div>
              <CreateContextPicker projectId={projectId} onChange={setContext} disabled={busy} attachmentCount={attachmentIds.length} />
              <div className="field">
                <span className="field-label">Attachments <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></span>
                <AttachmentPicker projectId={projectId} onAttachmentsChange={(ids, up) => { setAttachmentIds(ids); setUploading(up); }} disabled={busy} />
              </div>
            </>
          )}

          <div className="field">
            <label htmlFor="cr-workload">Expected workload <span className="muted" style={{ fontWeight: 400 }}>(optional)</span></label>
            <textarea
              id="cr-workload"
              rows={4}
              value={text}
              maxLength={WORKLOAD_MAX}
              onChange={(e) => setText(e.target.value)}
              aria-describedby="cr-workload-count"
              placeholder="For example: 500 loan applications a day, each with 3 scanned documents; busiest at month end"
            />
            <span id="cr-workload-count" className="field-hint">{text.length} / {WORKLOAD_MAX}</span>
          </div>

          <fieldset className="field">
            <legend className="field-label">Numbers <span className="muted" style={{ fontWeight: 400 }}>(optional; blank values are assumed and marked)</span></legend>
            <div style={{ display: 'grid', gridTemplateColumns: 'repeat(auto-fit, minmax(180px, 1fr))', gap: 8 }}>
              {NUMBER_FIELDS.map(([key, label]) => (
                <div key={key} className="field">
                  <label htmlFor={`cr-num-${key}`}>{label}</label>
                  <input
                    id={`cr-num-${key}`}
                    type="number"
                    min="0"
                    step="any"
                    inputMode="decimal"
                    value={numbers[key]}
                    onChange={(e) => setNumbers((prev) => ({ ...prev, [key]: e.target.value }))}
                  />
                </div>
              ))}
            </div>
          </fieldset>

          <div className="field">
            <label htmlFor="cr-region">AWS region</label>
            <AwsRegionSelect id="cr-region" value={region} onChange={(e) => setRegion(e.target.value)} required />
          </div>

          <div className="field">
            <label className="checkbox-label">
              <input
                type="checkbox"
                checked={useAws}
                disabled={Boolean(awsDisabledReason) || busy}
                aria-describedby="cr-aws-hint"
                onChange={(e) => setUseAws(e.target.checked)}
              />
              <span>Use the project&apos;s AWS account (read-only)</span>
            </label>
            <p id="cr-aws-hint" className="field-hint">
              {awsDisabledReason
                ? <>{awsDisabledReason} <a href={`#/p/${projectId}/settings/aws`}>Set up an AWS account</a></>
                : 'The agent lists what is deployed to confirm it and to spot idle resources. It cannot change anything.'}
            </p>
            {useAws && (
              <label className="checkbox-label">
                <input type="checkbox" checked={costExplorer} disabled={busy} onChange={(e) => setCostExplorer(e.target.checked)} />
                <span>Try Cost Explorer (~USD 0.01 per call, billed to that account)</span>
              </label>
            )}
          </div>

          <AiChoicePicker onChange={pickAi} disabled={busy} idPrefix="cr-ai" />

          {error && <div className="error-note" role="alert">{error}</div>}
          <div className="row gap-sm">
            <button type="submit" className="btn btn-primary" disabled={busy || uploading || !hasSource}>
              {busy ? 'Starting…' : uploading ? 'Uploading…' : refreshing ? 'Re-run review' : 'Create review'}
            </button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Import a cost-review.json ─────────────────────────────────────────────────

function ImportModal({ projectId, onClose, onImported }) {
  const trapRef = useFocusTrap();
  useEscape(onClose);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  const submit = async (e) => {
    e.preventDefault();
    if (!text.trim()) { setError('Paste a cost review or choose a file.'); return; }
    setBusy(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/cost-reviews/import`, { spec: text });
      onImported(r.review);
    } catch (err) {
      setError(err.message || 'Could not import the cost review');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="import-cr-title">
      <div className="modal" ref={trapRef}>
        <div className="modal-header">
          <h2 id="import-cr-title">Import a cost review</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">✕</button>
        </div>
        <form onSubmit={submit} noValidate className="stack">
          <p className="muted small">A cost-review.json written by an agent in any session. It is checked before it is saved.</p>
          <div className="field">
            <label htmlFor="cr-file">File</label>
            <input id="cr-file" type="file" accept=".json,application/json" onChange={async (e) => { const f = e.target.files?.[0]; if (f) setText(await f.text()); }} />
          </div>
          <div className="field">
            <label htmlFor="cr-json">Or paste the JSON</label>
            <textarea id="cr-json" className="blueprint-json" value={text} onChange={(e) => setText(e.target.value)} spellCheck={false} />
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

// ── Selected review: versions, inputs, assumptions and the viewer ─────────────

/**
 * One review: the side column (the list of reviews, its inputs and assumptions), which folds away so the map and its
 * explanation get the full width, and the main column (header and viewer).
 */
function ReviewDetail({ projectId, review, list, sideOpen, onToggleSide, onRerun, onCorrect, onDelete }) {
  const canEdit = useMayEdit();
  const [versions, setVersions] = useState([]);
  const [selected, setSelected] = useState(null); // version number; null = the latest
  const [loaded, setLoaded] = useState(null);     // { spec, inputs, version }
  const [error, setError] = useState(null);
  const [checking, setChecking] = useState(false);
  const [verifiedAt, setVerifiedAt] = useState(0);

  // The check that follows a generation finishes after the version is shown: load its verdicts when it does.
  useEffect(() => subscribeProject(projectId, (event) => {
    if (event.type === 'cost-reviews.updated' && event.id === review.id && event.verified) setVerifiedAt(Date.now());
  }), [projectId, review.id]);

  // A different review, or a new version of this one (a re-run finished), starts at its latest version.
  useEffect(() => { setSelected(null); }, [review.id, review.version]);

  useEffect(() => {
    if (!review.version) { setVersions([]); return undefined; }
    let live = true;
    api.get(`/api/projects/${projectId}/cost-reviews/${review.id}/versions`)
      .then((r) => { if (live) setVersions(r.versions || []); })
      .catch(() => { if (live) setVersions([]); });
    return () => { live = false; };
  }, [projectId, review.id, review.version]);

  const shown = selected ?? review.version;
  useEffect(() => {
    if (!shown) { setLoaded(null); return undefined; }
    let live = true;
    setError(null);
    api.get(`/api/projects/${projectId}/cost-reviews/${review.id}/versions/${shown}`)
      .then((r) => { if (live) setLoaded({ spec: r.spec && { ...r.spec, verification: r.verification }, inputs: r.inputs, version: shown }); })
      .catch((err) => { if (live) { setLoaded(null); setError(err.message || 'Could not load this version'); } });
    return () => { live = false; };
  }, [projectId, review.id, shown, verifiedAt]);

  const spec = loaded?.version === shown ? loaded.spec : null;
  const inputs = (loaded?.version === shown ? loaded.inputs : null) ?? review.inputs;
  const assumptions = spec?.assumptions || [];
  const correct = () => onCorrect(review, inputs, assumptions);
  const base = `/api/projects/${projectId}/cost-reviews/${review.id}/versions/${shown}/download`;
  const canRerun = review.repo_ids?.length > 0 || review.doc_ids?.length > 0 || review.attachments?.length > 0 || Boolean(review.inputs?.workload?.text);

  const needsCheck = Boolean(spec) && (spec.findings || []).some((f) => ['stale', 'not verified'].includes(spec.verification?.[f.id]?.status ?? 'not verified'));
  const recheck = async () => {
    setChecking(true);
    setError(null);
    try {
      const r = await api.post(`/api/projects/${projectId}/cost-reviews/${review.id}/versions/${shown}/verify`, {});
      setLoaded((l) => (l ? { ...l, spec: { ...l.spec, verification: r.verification } } : l));
    } catch (err) {
      setError(err.message || 'Could not re-check this version');
    } finally {
      setChecking(false);
    }
  };

  const sideId = 'cr-side';
  return (
    <div className={`cr-page${sideOpen ? ' is-side-open' : ''}`}>
      {sideOpen && (
        <div id={sideId} className="cr-page-side stack">
          {list}
          {inputs && (
            <section aria-label="Inputs">
              <h4>Inputs</h4>
              <p className="small" style={{ whiteSpace: 'pre-wrap' }}>{inputs.workload?.text || <span className="muted">No workload description.</span>}</p>
              <p className="muted small">
                Region {inputs.region}
                {NUMBER_FIELDS.filter(([k]) => inputs.workload?.numbers?.[k] != null).map(([k, label]) => ` · ${label}: ${inputs.workload.numbers[k]}`)}
                {inputs.useAwsAccount ? ' · AWS account read' : ''}
                {inputs.allowCostExplorer ? ' · Cost Explorer tried' : ''}
              </p>
            </section>
          )}
          {assumptions.length > 0 && (
            <section aria-label="Assumptions">
              <div className="row tight" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
                <h4>Assumptions</h4>
                {canEdit && <button type="button" className="btn btn-sm" onClick={correct} disabled={review.generating}>Correct and re-run</button>}
              </div>
              <ul className="small">
                {assumptions.map((a) => (
                  <li key={a.id}>{a.label}: <strong>{a.value}</strong> <span className="muted">({a.source})</span></li>
                ))}
              </ul>
            </section>
          )}
        </div>
      )}
    <div className="cr-page-main stack">
      <div className="row tight" style={{ justifyContent: 'space-between', flexWrap: 'wrap' }}>
        <div className="row tight" style={{ alignItems: 'flex-start', minWidth: 0 }}>
          <button type="button" className="btn btn-sm" aria-expanded={sideOpen} aria-controls={sideOpen ? sideId : undefined} onClick={onToggleSide}>
            <Icon name={sideOpen ? 'chevron-left' : 'chevron-right'} size={13} /> Reviews &amp; inputs
          </button>
          <div style={{ minWidth: 0 }}>
          <h3 style={{ margin: 0 }}>{review.title}</h3>
          <div className="muted small">{review.version > 0 ? `v${shown} of ${review.version}` : 'No version yet'} · <StatusBadge review={review} /></div>
          </div>
        </div>
        <div className="row tight" style={{ flexWrap: 'wrap' }}>
          {versions.length > 1 && (
            <>
              <label htmlFor="cr-version" className="sr-only">Version</label>
              <select id="cr-version" value={shown} onChange={(e) => setSelected(Number(e.target.value))}>
                {versions.map((v) => <option key={v.version} value={v.version}>v{v.version} · {formatDate(v.created_at)}{v.source === 'import' ? ' · imported' : ''}</option>)}
              </select>
            </>
          )}
          {shown > 0 && DOWNLOADS.map(([format, label]) => (
            <a key={format} className="btn btn-sm" href={`${base}?format=${format}`} download aria-label={`Download ${label}`}>
              <Icon name="download" size={13} /> {label}
            </a>
          ))}
          {needsCheck && (
            canEdit && (
              <button type="button" className="btn btn-sm" onClick={recheck} disabled={checking || review.generating}>
                <Icon name="refresh" size={13} /> {checking ? 'Checking…' : 'Re-check'}
              </button>
            )
          )}
          {canRerun && (
            canEdit && (
              <button type="button" className="btn btn-sm" onClick={() => onRerun(review, inputs)} disabled={review.generating}>
                <Icon name="refresh" size={13} /> Re-run
              </button>
            )
          )}
          {canEdit && (
            <button type="button" className="btn btn-sm btn-danger" onClick={() => onDelete(review)} aria-label={`Delete ${review.title}`}>
              <Icon name="trash" size={13} />
            </button>
          )}
        </div>
      </div>

      {review.generating && (
        <div className="cr-note" role="status">
          The agent is writing this review.
          {review.workflow_id && <> <a href={`#/p/${projectId}/sessions/${review.workflow_id}`}>Watch the session</a></>}
        </div>
      )}
      {!review.generating && review.status === 'error' && review.error && (
        <div className="error-note" role="alert">
          {review.error}
          {review.workflow_id && <> <a href={`#/p/${projectId}/sessions/${review.workflow_id}`}>Open the session</a></>}
        </div>
      )}
      {error && <div className="error-note" role="alert">{error}</div>}
      {spec && <EvidenceUsage projectId={projectId} refresh={`${checking}:${verifiedAt}`} />}
      {shown > 0 && !spec && !error && <div className="spinner" aria-label="Loading…" />}

      {spec && <CostReviewViewer key={`${review.id}:${shown}`} review={spec} onCorrectAssumptions={canEdit ? correct : undefined} fitKey={sideOpen} />}
    </div>
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export function CostReviews({ projectId }) {
  const canEdit = useMayEdit();
  const [reviews, setReviews] = useState([]);
  const [meta, setMeta] = useState({ limits: null, hasAwsAccount: false, awsRegion: null, cloudAvailable: false });
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);
  const [selectedId, setSelectedId] = useState(null);
  const [dialog, setDialog] = useState(null); // 'new' | 'import' | { rerun: review, initial }
  // The side column (reviews, inputs, assumptions) starts folded so the map and its explanation get the full width.
  const [sideOpen, setSideOpen] = useState(false);
  const { confirmState, requestConfirm } = useConfirm();
  const { toast, toasts, removeToast } = useToast();

  const load = useCallback(async () => {
    try {
      const r = await api.get(`/api/projects/${projectId}/cost-reviews`);
      setReviews(r.reviews || []);
      setMeta({ limits: r.limits, hasAwsAccount: Boolean(r.hasAwsAccount), awsRegion: r.awsRegion ?? null, cloudAvailable: Boolean(r.cloudAvailable) });
      setError(null);
    } catch (err) {
      setError(err.message || 'Could not load cost reviews');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  // Live: the portal says when a review changes; polling while one is being written covers a dropped connection.
  const listRef = useRef(reviews);
  listRef.current = reviews;
  useEffect(() => {
    load();
    let timer;
    const unsubscribe = subscribeProject(projectId, (event) => {
      if (event.type !== 'cost-reviews.updated') return;
      clearTimeout(timer);
      timer = setTimeout(load, 300);
    });
    const poll = setInterval(() => { if (listRef.current.some((r) => r.generating)) load(); }, 5000);
    return () => { unsubscribe(); clearTimeout(timer); clearInterval(poll); };
  }, [load, projectId]);

  const current = reviews.find((r) => r.id === selectedId) ?? reviews[0] ?? null;

  const added = (review) => {
    setReviews((prev) => [review, ...prev.filter((x) => x.id !== review.id)]);
    setSelectedId(review.id);
    setDialog(null);
  };

  const remove = async (review) => {
    if (!(await requestConfirm(`Delete cost review "${review.title}" and all its versions?`, 'Delete', 'danger'))) return;
    try {
      await api.delete(`/api/projects/${projectId}/cost-reviews/${review.id}`);
      setReviews((prev) => prev.filter((x) => x.id !== review.id));
    } catch (err) {
      toast(err.message || 'Could not delete', 'error');
    }
  };

  const rerun = (review, inputs) => setDialog({
    rerun: review,
    initial: { text: inputs.workload?.text ?? '', numbers: inputs.workload?.numbers ?? {}, region: inputs.region, useAwsAccount: inputs.useAwsAccount, allowCostExplorer: inputs.allowCostExplorer },
  });
  const correct = (review, inputs, assumptions) => setDialog({
    rerun: review,
    initial: {
      text: withAssumptions(inputs.workload?.text ?? '', assumptions),
      numbers: inputs.workload?.numbers ?? {},
      region: inputs.region,
      useAwsAccount: inputs.useAwsAccount,
      allowCostExplorer: inputs.allowCostExplorer,
    },
  });

  return (
    <div className="page">
      <SectionHead description="An agent reviews a solution's AWS architecture and running cost: components with a monthly cost range, the assumptions behind them, and findings to save money or improve the design. These are estimates, not a quote.">
        <div className="row tight">
          {canEdit && <button type="button" className="btn" onClick={() => setDialog('import')}>Import</button>}
          {canEdit && (
            <button type="button" className="btn btn-primary" onClick={() => setDialog('new')}>
              <Icon name="plus" size={14} />
              New cost review
            </button>
          )}
        </div>
      </SectionHead>

      {loading && <div className="spinner" aria-label="Loading…" />}
      {error && (
        <div className="error-note" role="alert">
          {error} <button type="button" className="btn btn-sm" onClick={load}>Retry</button>
        </div>
      )}

      {!loading && !error && !reviews.length && (
        <div className="empty-state">
          <Icon name="builder" size={40} />
          <p>No cost reviews yet.{canEdit && <> Click <strong>New cost review</strong> to have an agent price and review a solution&apos;s architecture.</>}</p>
        </div>
      )}

      {current && (
        <ReviewDetail
          projectId={projectId}
          review={current}
          sideOpen={sideOpen}
          onToggleSide={() => setSideOpen((v) => !v)}
          list={(
            <nav aria-label="Cost reviews">
              <ul className="stack" style={{ listStyle: 'none', padding: 0, margin: 0 }}>
                {reviews.map((r) => (
                  <li key={r.id}>
                    <button
                      type="button"
                      className={`btn cr-review-pick${current.id === r.id ? ' btn-primary' : ''}`}
                      aria-current={current.id === r.id ? 'true' : undefined}
                      onClick={() => setSelectedId(r.id)}
                    >
                      {r.title}
                      <span className="small"> · {r.version > 0 ? `v${r.version}` : 'no version'} · {r.generating ? 'writing…' : r.status === 'error' ? 'error' : formatDate(r.updated_at)}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </nav>
          )}
          onRerun={rerun}
          onCorrect={correct}
          onDelete={remove}
        />
      )}

      {dialog === 'new' && <ReviewFormModal projectId={projectId} meta={meta} onClose={() => setDialog(null)} onDone={added} />}
      {dialog?.rerun && <ReviewFormModal projectId={projectId} meta={meta} review={dialog.rerun} initial={dialog.initial} onClose={() => setDialog(null)} onDone={added} />}
      {dialog === 'import' && <ImportModal projectId={projectId} onClose={() => setDialog(null)} onImported={added} />}

      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
