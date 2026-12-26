import { useEffect, useRef, useState } from 'react';
import { api } from '../../lib/api.js';
import { CreateContextPicker } from '../../components/CreateContextPicker.jsx';
import { AttachmentPicker } from '../../components/AttachmentPicker.jsx';
import { EvidenceUsage } from '../../components/EvidenceUsage.jsx';
import { NewSessionDialog } from '../sessions/NewSessionDialog.jsx';
import { rowState, matchesFilter, summarize } from './checklist-state.js';
import './project-checklists.css';

const empty = () => ({ revision: 0, targets: [], items: [], analysis: [] });
const newId = () => crypto.randomUUID();
const kinds = [['setup', 'Setup'], ['build', 'Build'], ['deployment', 'Deployment'], ['security', 'Security'], ['third_party', 'Third party'], ['golive', 'Go-live'], ['infra', 'Infra'], ['recovery', 'Recovery']];
const kindLabel = (k) => kinds.find(([v]) => v === k)?.[1] ?? k;
const citeRef = (c) => c.kind === 'repo' ? `${c.repo}/${c.path}:${c.lines[0]}-${c.lines[1]}@${c.commit.slice(0, 7)}` : c.kind === 'doc' ? `${c.doc} § ${c.section}` : c.kind === 'attachment' ? `${c.name}:${c.lines[0]}-${c.lines[1]}` : c.kind === 'run' ? `run: ${c.command}` : c.kind;
const statuses = ['pending', 'in_progress', 'approved', 'blocked', 'not_applicable'];

const stateBadge = { open: ['Open', 'badge-neutral'], blocked: ['Blocked', 'badge-danger'], done: ['Done', 'badge-ok'], auto: ['Done (auto)', 'badge-ok'] };
const chips = [['open', 'Open'], ['blocked', 'Blocked'], ['waiting', 'Waiting'], ['done', 'Done'], ['all', 'All']];
const owners = [['team', 'Team'], ['client', 'Client'], ['vendor', 'Vendor']];
const ownerLabel = (o) => owners.find(([v]) => v === o)?.[1] ?? o;
const findingBadge = { found: ['Found', 'badge-ok'], missing: ['Missing', 'badge-danger'], not_applicable: ['Not applicable', 'badge-info'] };

export function ProjectChecklists({ projectId, canEdit, repos = [], onOpenTab }) {
  const [fixItem, setFixItem] = useState(null);
  const [doc, setDoc] = useState(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [dirty, setDirty] = useState(false);
  const [message, setMessage] = useState('');
  const [kind, setKind] = useState('all');
  const [provider, setProvider] = useState('all');
  const [generation, setGeneration] = useState(null);
  const [sources, setSources] = useState({ repoIds: [], docIds: [] });
  const [attachmentIds, setAttachmentIds] = useState([]);
  const [uploading, setUploading] = useState(false);
  const [verified, setVerified] = useState(0);
  const [expanded, setExpanded] = useState(() => new Set());
  const [filter, setFilter] = useState('open');
  const [selected, setSelected] = useState(() => new Set());
  const summaryRef = useRef(null);
  const select = (id, on) => setSelected((sel) => { const next = new Set(sel); if (on) next.add(id); else next.delete(id); return next; });
  const toggle = (id) => setExpanded((open) => { const next = new Set(open); if (!next.delete(id)) next.add(id); return next; });
  const endpoint = `/api/projects/${projectId}/checklists`;
  useEffect(() => {
    let active = true;
    setDoc(null); setDirty(false); setError('');
    api.get(endpoint).then((r) => { if (active) { setDoc(r.checklist || empty()); setGeneration(r.generation || null); } }).catch((e) => { if (active) setError(e.message); });
    return () => { active = false; };
  }, [endpoint]);
  useEffect(() => {
    const warn = (event) => { if (dirty) { event.preventDefault(); event.returnValue = ''; } };
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [dirty]);
  const change = (next) => { setDoc(next); setDirty(true); setMessage(''); };
  const bulk = (patch) => change({ ...doc, items: doc.items.map((i) => selected.has(i.id) ? { ...i, ...patch } : i) });
  const itemChange = (id, field, value) => change({ ...doc, items: doc.items.map((i) => i.id === id ? { ...i, [field]: value } : i) });
  async function save() {
    const signOff = doc.items.filter((i) => i.pendingSignOff).map((i) => ({ itemId: i.id, statement: i.pendingSignOff }));
    const result = await api.put(endpoint, { revision: doc.revision, targets: doc.targets, items: doc.items, signOff });
    setDoc(result.checklist); setDirty(false);
    return result.checklist;
  }
  async function verify(id) {
    setBusy(true); setError(''); setMessage('');
    try { const result = await api.post(`${endpoint}/items/${id}/verify`, {}); setDoc(result.checklist); setMessage('Verification finished.'); }
    catch (e) { setError(e.message); }
    finally { setBusy(false); setVerified((n) => n + 1); }
  }
  async function run(action) {
    setBusy(true); setError(''); setMessage('');
    try {
      setSelected(new Set());
      if (action === 'reload') {
        const result = await api.get(endpoint); setDoc(result.checklist || empty()); setGeneration(result.generation || null); setDirty(false);
      } else if (action === 'save') { await save(); setMessage('Checklist saved.'); }
      else if (action === 'lifecycle') {
        const result = await api.post(`${endpoint}/lifecycle`, { ...sources, attachmentIds });
        setGeneration(result.generation); setMessage('Lifecycle checklist started. Its rows are added when the agent finishes: reload then.');
      }
      else {
        const current = dirty ? await save() : doc;
        const result = await api.post(`${endpoint}/generate`, { revision: current.revision });
        setDoc(result.checklist); setMessage('Checklist regenerated. Saved edits and reviews were preserved.');
      }
    } catch (e) { setError(e.message); }
    finally { setBusy(false); }
  }
  if (!doc) return <div>{error ? <><p className="error-note" role="alert">{error}</p><button className="btn" disabled={busy} onClick={() => run('reload')}>Retry</button></> : <p role="status">Loading checklists…</p>}</div>;
  const visible = doc.items.filter((i) => (kind === 'all' || i.kind === kind) && (provider === 'all' || i.targetId === provider));
  const generating = generation && !generation.finishedAt;
  const totals = summarize(doc.items);
  const counts = { ...summarize(visible), all: visible.length };
  // An expanded row stays listed until collapsed, so editing its status never makes it vanish.
  const shown = visible.filter((i) => matchesFilter(i, filter) || expanded.has(i.id));
  const selectedCount = doc.items.filter((i) => selected.has(i.id)).length;
  const groupKinds = [...kinds.map(([v]) => v), ...new Set(visible.map((i) => i.kind).filter((k) => !kinds.some(([v]) => v === k)))];
  return <section className="project-checklists" aria-label="Deployment and security checklists">
    <div className="checklist-toolbar">
      <div><h2>Deployment & security</h2><p>Review each requirement; expand a row to edit it.</p></div>
      <div className="checklist-actions">
        {canEdit && <><button className="btn btn-primary" disabled={busy} onClick={() => run('generate')}>{busy ? 'Working…' : doc.generatedAt ? 'Regenerate' : 'Generate checklists'}</button><button className="btn" disabled={busy || !dirty} onClick={() => run('save')}>Save changes</button></>}
        <button className="btn" disabled={busy} onClick={() => run('reload')}>{dirty ? 'Discard changes & reload' : 'Reload'}</button>
        {doc.revision > 0 && !dirty && <><a className="btn" href={`${endpoint}/export?format=json`} download>Export JSON</a><a className="btn" href={`${endpoint}/export?format=markdown`} download>Export Markdown</a></>}
      </div>
    </div>
    {error && <p className="error-note" role="alert">{error} {dirty && 'Your unsaved edits are still here. Copy them before leaving if you need to reload a newer version.'}</p>}
    {message && <p role="status">{message}</p>}
    {generating && <p role="status">Generating the lifecycle checklist{generation.round ? ` (send-back round ${generation.round} of 2)` : ''}…</p>}
    {generation?.error && <p className="error-note">Lifecycle checklist: {generation.error}</p>}
    {canEdit && <details className="checklist-lifecycle"><summary>Generate lifecycle checklist</summary>
      <p className="text-muted">An agent lists setup, build, deployment, security, third-party and go-live rows from what you pick, each citing why it is needed. Rows the cited source does not support go back to the agent up to twice, then to a person through the Inbox. Checking the citations uses your Claude or Codex sign-in.</p>
      <CreateContextPicker projectId={projectId} onChange={setSources} disabled={busy || generating} attachmentCount={attachmentIds.length} />
      <AttachmentPicker projectId={projectId} onAttachmentsChange={(ids, up) => { setAttachmentIds(ids); setUploading(up); }} disabled={busy || generating} />
      <button className="btn btn-primary" disabled={busy || generating || uploading || !(sources.repoIds.length || sources.docIds.length || attachmentIds.length)} onClick={() => run('lifecycle')}>Generate lifecycle checklist</button>
    </details>}
    <p className="text-muted checklist-summary" tabIndex={-1} ref={summaryRef}>{totals.done} of {totals.total} done · {totals.blocked} blocked · {totals.waiting} waiting · Revision {doc.revision}{dirty ? ' · Unsaved changes (save to export)' : ''}{doc.generatedAt ? ` · Generated ${new Date(doc.generatedAt).toLocaleString()}` : ''}</p>
    <details className="checklist-settings"><summary>Settings</summary>
      <p className="text-muted">Review repository requirements, deployment resources and security controls before release. Static analysis supplies review prompts and file references. Approval requires a human review. Regeneration saves current changes first and keeps existing rows, notes, reviews and deletions.</p>
      <fieldset disabled={!canEdit || busy} className="checklist-providers">
        <legend>Deployment providers & services</legend>
        {doc.targets.map((target) => <div className="checklist-provider" key={target.id}>
          <label>Provider<select aria-label="Provider" value={target.provider} onChange={(e) => change({ ...doc, targets: doc.targets.map((t) => t.id === target.id ? { ...t, provider: e.target.value } : t) })}>{['aws', 'azure', 'gcp', 'custom'].map((p) => <option key={p} value={p}>{p === 'custom' ? 'Custom service' : p.toUpperCase()}</option>)}</select></label>
          <label>Service / account name<input type="text" maxLength={120} value={target.name} onChange={(e) => change({ ...doc, targets: doc.targets.map((t) => t.id === target.id ? { ...t, name: e.target.value } : t) })} /></label>
          <button className="btn" onClick={() => { change({ ...doc, targets: doc.targets.filter((t) => t.id !== target.id), items: doc.items.filter((i) => i.targetId !== target.id) }); setProvider('all'); }}>Remove provider & rows</button>
        </div>)}
        <button className="btn" disabled={doc.targets.length >= 20} onClick={() => change({ ...doc, targets: [...doc.targets, { id: newId(), provider: 'custom', name: 'New service' }] })}>Add provider / service</button>
      </fieldset>
      <details><summary>Repository analysis ({doc.analysis.length})</summary>
        {doc.analysis.length === 0 && <p>Generate to analyze the repositories added to this project. Providers are detected on the first generation, or you can add them above.</p>}
        {doc.analysis.map((repo) => <div key={repo.repoId}><h3>{repo.name}</h3><p>{repo.files} files · {repo.languages.join(', ') || 'Unclassified language'} · {repo.status}</p>{repo.warnings.map((w) => <p className="error-note" key={w}>{w}</p>)}<p>{repo.providers.length ? `Detected providers: ${repo.providers.join(', ')}` : 'No cloud provider detected; add the services you use.'}</p></div>)}
      </details>
      <EvidenceUsage projectId={projectId} refresh={verified} />
    </details>
    <div className="checklist-chips">{chips.map(([value, label]) => <button type="button" key={value} className={`btn${filter === value ? ' btn-primary' : ''}`} aria-pressed={filter === value} onClick={() => { setFilter(value); setSelected(new Set()); }}>{label} {counts[value]}</button>)}</div>
    <div className="checklist-toolbar">
      <label>Checklist<select value={kind} onChange={(e) => { setKind(e.target.value); setSelected(new Set()); }}><option value="all">All checklists</option>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <label>Provider filter<select value={provider} onChange={(e) => { setProvider(e.target.value); setSelected(new Set()); }}><option value="all">All providers & shared</option><option value="">Shared requirements</option>{doc.targets.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.provider})</option>)}</select></label>
      {canEdit && <button className="btn" disabled={busy || doc.items.length >= 600} onClick={() => { const id = newId(); setExpanded((open) => new Set(open).add(id)); change({ ...doc, items: [...doc.items, { id, kind: kind === 'all' ? 'deployment' : kind, targetId: provider === 'all' ? '' : provider, category: 'Custom', resource: 'New resource', requirement: 'Describe the required configuration or review.', evidence: [], status: 'pending', notes: '' }] }); }}>Add requirement</button>}
    </div>
    {canEdit && selectedCount > 0 && <div className="checklist-bulk" role="region" aria-label="Bulk actions">
      <span>{selectedCount} selected</span>
      <label>Set owner<select value="" disabled={busy} onChange={(e) => bulk({ owner: e.target.value === 'none' ? undefined : e.target.value })}><option value="" disabled hidden>Choose…</option><option value="none">Not set</option>{owners.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
      <button type="button" className="btn" disabled={busy} onClick={() => { bulk({ status: 'not_applicable' }); setSelected(new Set()); summaryRef.current?.focus(); }}>Mark not applicable</button>
      <button type="button" className="btn" onClick={() => setSelected(new Set())}>Clear selection</button>
    </div>}
    {visible.length === 0 && <p>No matching requirements. Generate checklists or add a requirement.</p>}
    {visible.length > 0 && shown.length === 0 && <p>{filter === 'open' ? 'Nothing open.' : 'No matching requirements.'}</p>}
    {groupKinds.map((k) => {
      const inKind = visible.filter((i) => i.kind === k);
      if (!inKind.length) return null;
      const open = inKind.filter((i) => matchesFilter(i, 'open')).length;
      const rows = shown.filter((i) => i.kind === k);
      if (!rows.length && filter !== 'open') return null;
      return <details className="checklist-group" key={k} open={rows.length > 0}>
        <summary>{kindLabel(k)} · {open ? `${open} open` : 'done'}</summary>
        {rows.map((item) => {
          const [stateText, stateClass] = stateBadge[rowState(item)];
          const isOpen = expanded.has(item.id);
          return <div role="group" aria-label={`${kindLabel(item.kind)} · ${item.category} · ${item.resource}`} className="checklist-item" key={item.id}>
            <div className="checklist-row">
              {canEdit && <input type="checkbox" aria-label={`Select ${item.requirement.slice(0, 80)}`} checked={selected.has(item.id)} onChange={(e) => select(item.id, e.target.checked)} />}
              <span className={`badge ${stateClass}`}>{stateText}</span>
              <span className="checklist-requirement" title={item.requirement}>{item.requirement}</span>
              <span className="checklist-resource">{item.resource}</span>
              {item.owner || !item.waitingFor?.trim() ? <span className="text-muted">{item.owner ? ownerLabel(item.owner) : '—'}</span> : <span className="text-muted checklist-waiting" title={item.waitingFor}>waiting for {item.waitingFor.trim()}</span>}
              {item.finding && <span className={`badge ${findingBadge[item.finding.state]?.[1] ?? ''}`}>{findingBadge[item.finding.state]?.[0] ?? item.finding.state}</span>}
              {canEdit && item.fix && <button type="button" className="btn btn-primary" disabled={busy} onClick={() => item.fix.action === 'session' ? setFixItem(item) : onOpenTab?.(item.fix.tab)}>Fix</button>}
              <button type="button" className="btn" aria-expanded={isOpen} onClick={() => { if (isOpen && !matchesFilter(item, filter)) summaryRef.current?.focus(); toggle(item.id); }}>Details</button>
            </div>
            {isOpen && item.finding && <p className="checklist-finding">{item.finding.detail}
              {item.finding.evidence?.length > 0 && <span className="text-muted small"> Evidence: {item.finding.evidence.join(', ')}</span>}
            </p>}
            {isOpen && <fieldset className="checklist-form" disabled={!canEdit || busy}>
              <div className="checklist-grid">
                <label>Checklist type<select value={item.kind} onChange={(e) => itemChange(item.id, 'kind', e.target.value)}>{kinds.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label>Owner<select value={item.owner || ''} onChange={(e) => itemChange(item.id, 'owner', e.target.value || undefined)}><option value="">Not set</option>{owners.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
                <label>Waiting for<input type="text" maxLength={500} value={item.waitingFor || ''} onChange={(e) => itemChange(item.id, 'waitingFor', e.target.value)} /></label>
                <label>Provider / service<select value={item.targetId} onChange={(e) => itemChange(item.id, 'targetId', e.target.value)}><option value="">Shared</option>{doc.targets.map((t) => <option key={t.id} value={t.id}>{t.name} ({t.provider})</option>)}</select></label>
                <label>Category<input type="text" maxLength={120} value={item.category} onChange={(e) => itemChange(item.id, 'category', e.target.value)} /></label>
                <label>Resource name<input type="text" maxLength={240} value={item.resource} onChange={(e) => itemChange(item.id, 'resource', e.target.value)} /></label>
              </div>
              <label>Configuration / review requirement<textarea maxLength={4000} rows={2} value={item.requirement} onChange={(e) => itemChange(item.id, 'requirement', e.target.value)} /></label>
              <label>Evidence references (one file:line, URL or document reference per line)<textarea rows={2} value={item.evidence.join('\n')} onChange={(e) => itemChange(item.id, 'evidence', e.target.value.split('\n'))} onBlur={() => itemChange(item.id, 'evidence', item.evidence.map((s) => s.trim()).filter(Boolean))} /></label>
              <label>Evidence it is done (one citation per line; Verify checks them, and supported evidence lets the row be approved without a sign-off)<textarea rows={2} maxLength={5000} placeholder={'repo: infra/main.tf:10-20 @ 3f2a1c9\ndoc: design-1a2b3c.md # Deployment\nattachment: plan.pdf:5-9\nrun: aws sts get-caller-identity'} value={item.doneEvidence || ''} onChange={(e) => itemChange(item.id, 'doneEvidence', e.target.value)} /></label>
              <details><summary>How to cite</summary><p className="text-muted small">Lines: <code>repo: &lt;repo&gt;/&lt;path&gt;:&lt;start&gt;-&lt;end&gt; @ &lt;commit&gt;</code>, <code>doc: &lt;file in Knowledge&gt; # &lt;section heading&gt;</code>, <code>attachment: &lt;file&gt;:&lt;start&gt;-&lt;end&gt;</code> or <code>run: &lt;command&gt;</code> (attachment and run lines only on rows the agent generated). Your own statement is a sign-off.</p></details>
              <div className="checklist-grid"><label>Review status<select value={item.status} onChange={(e) => itemChange(item.id, 'status', e.target.value)}>{statuses.map((s) => <option key={s} value={s}>{s.replaceAll('_', ' ')}</option>)}</select></label><label>Review notes<textarea maxLength={4000} rows={2} value={item.notes} onChange={(e) => itemChange(item.id, 'notes', e.target.value)} /></label></div>
              {[['need', 'Why it is needed', item.needCitations], ['done', 'Evidence it is done', item.doneCitations]].map(([slot, label, cites]) => <p className="text-muted" key={slot}>{label}: {cites?.length ? cites.map(citeRef).join('; ') : 'no citation'}{cites?.length ? <> · <span className="checklist-verdict" title={item.verification?.[slot]?.reason}>{item.verification?.[slot]?.status ?? 'not verified'}</span></> : null}</p>)}
              {item.legacyApproved && <p className="text-muted">Approved before verification</p>}
              {item.signedOff && <p className="text-muted">Signed off by {item.signedOffByName ?? item.signedOff.by} on {new Date(item.signedOff.at).toLocaleString()}: {item.signedOff.statement}</p>}
              {canEdit && <div className="checklist-grid">
                <label>Sign-off statement<input type="text" maxLength={1000} value={item.signOffStatement || ''} onChange={(e) => itemChange(item.id, 'signOffStatement', e.target.value)} /></label>
                <button className="btn" disabled={!item.signOffStatement?.trim()} onClick={() => change({ ...doc, items: doc.items.map((i) => i.id === item.id ? { ...i, pendingSignOff: i.signOffStatement.trim() } : i) })}>Sign off</button>
                <button className="btn" disabled={dirty} title={dirty ? 'Save changes first' : undefined} onClick={() => verify(item.id)}>Verify</button>
              </div>}
              {item.pendingSignOff && <p className="text-muted">Sign-off pending: save to record it.</p>}
              {item.reviewedAt && <p className="text-muted">Last reviewed {new Date(item.reviewedAt).toLocaleString()} by {item.reviewedByName ?? item.reviewedBy}</p>}
              {canEdit && <button className="btn" onClick={() => change({ ...doc, items: doc.items.filter((i) => i.id !== item.id) })}>Remove requirement</button>}
            </fieldset>}
          </div>;
        })}
      </details>;
    })}
    {fixItem && <NewSessionDialog project={{ id: projectId, name: '' }} repos={repos} workspaces={[]} initialGoal={fixItem.fix.goal} initialRepoIds={repos.filter((r) => r.name === fixItem.resource).map((r) => r.id)} goalAsDraft onClose={() => setFixItem(null)} />}
  </section>;
}
