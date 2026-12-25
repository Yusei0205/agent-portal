import { useCallback, useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { href } from '../../lib/router.js';
import { MergeProof } from '../../components/MergeProof.jsx';

function progress(record, review) {
  const merged = record.state === 'merged';
  const source = merged && review?.merge_source;
  const reviewState = review?.status === 'done' ? 'complete' : review?.status || (record.reviewId ? 'linked' : 'pending');
  const checks = record.proof ? 'passed (proof recorded)' : source === 'agent' ? 'passed' : record.state === 'checking' ? 'waiting' : merged ? 'see GitHub' : 'unconfirmed';
  const merge = source === 'external' ? 'Merged outside the portal' : source === 'agent' ? 'Merged by agent' : merged ? 'Merged' : 'Merge pending';
  const checked = record.proof?.noCi ? 'No CI, reviewer’s checks passed (proof recorded)' : 'Checks ' + checks;
  return [record.prNumber ? 'PR #' + record.prNumber : 'PR pending', 'Review ' + reviewState, checked, merge].join(' → ');
}

export function SessionDelivery({ workflow, projectId, onPolicyChanged }) {
  const [records, setRecords] = useState([]);
  const [reviews, setReviews] = useState({});
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const id = workflow?.id;
  const update = useCallback(async ({ deliveries = [] }) => {
    setRecords(deliveries);
    if (!deliveries.some(r => r.reviewId)) return;
    const result = await api.get(`/api/projects/${projectId}/reviews?type=pr&limit=100`);
    setReviews(Object.fromEntries((result.reviews || []).map(review => [review.id, review])));
  }, [projectId]);
  const load = useCallback(async () => {
    if (!id) return;
    try { const result = await api.get(`/api/sessions/${id}/delivery`); await update(result); setError(''); }
    catch (e) { setError(e.message); }
  }, [id, update]);
  useEffect(() => {
    setRecords([]); load();
    const interval = setInterval(() => { if (!document.hidden) load(); }, 10000);
    return () => clearInterval(interval);
  }, [load]);
  async function sync(publish) {
    setBusy(true); setError('');
    try { const result = await api.post(`/api/sessions/${id}/delivery`, { publish }); await update(result); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  async function changePolicy(enabled) {
    setBusy(true); setError('');
    try { await api.patch(`/api/projects/${projectId}/workflows/${id}`, { autoMerge: enabled }); await onPolicyChanged?.(); await load(); }
    catch (e) { setError(e.message); } finally { setBusy(false); }
  }
  const active = ['running', 'pending'].includes(workflow?.status);
  return <details className="session-delivery-panel">
    <summary>
      <strong>PR delivery</strong>
      {records.length ? records.map(r => <span key={r.repoId}>
        {records.length > 1 && r.repo + ' · '}{progress(r, reviews[r.reviewId])}
        {r.state !== 'merged' && <b> · {r.state.replaceAll('-', ' ')}</b>}
      </span>) : <span>{error ? 'Status unavailable' : active ? 'Waiting for run to finish' : 'No linked PR'} · {workflow.auto_merge ? 'Auto-merge on' : 'Manual merge'}</span>}
    </summary>
    <section className="session-delivery" aria-label="PR delivery flow">
    <h3>Deliver the result</h3>
    <label className="choice"><input type="checkbox" checked={Boolean(workflow?.auto_merge)} disabled={busy} onChange={(event) => changePolicy(event.target.checked)} />
      <span>AI may review, fix, verify and merge this session’s PR<span className="muted small"> Enables delivery tool calls without approval. The agent makes it work; a fresh reviewer makes it good and fixes what it finds. No merge without a completed review and passing CI on the same commit, or, where the project allows it, the reviewer’s own passing checks, recorded as proof. Anything that needs a person stops here with the reason.</span></span>
    </label>
    {records.map((record) => <article className="session-delivery-record" key={record.repoId}>
      <header><strong>{record.repo}</strong><span className={`badge ${record.state === 'merged' ? 'badge-ok' : record.state === 'blocked' ? 'badge-danger' : record.state === 'needs-decision' ? 'badge-warn' : 'badge-info'}`}>{record.state.replaceAll('-', ' ')}</span></header>
      <strong>{progress(record, reviews[record.reviewId])}</strong>
      {reviews[record.reviewId]?.source_sha && <span>Review commit <code>{reviews[record.reviewId].source_sha.slice(0, 8)}</code> · Findings {reviews[record.reviewId].finding_count}</span>}
      <p role="status">{record.state === 'needs-decision' && <strong>Needs a person: </strong>}{record.message}</p>
      {record.held && !record.message.includes('not in the pull request yet') && <p className="error-note">{record.unpushed === 1 ? '1 commit is' : record.unpushed ? `${record.unpushed} commits are` : 'The session has commits that are'} not in the pull request{record.state === 'merged' ? '.' : <> yet. The portal does not merge until then: push to <code>{record.branch}</code> from the session, or reset the session, then select Sync PR &amp; review. Or merge the pull request yourself.</>}</p>}
      <MergeProof delivery={{ proof: record.proof }} merged={record.state === 'merged' && reviews[record.reviewId]?.merge_source === 'agent'} />
      <nav aria-label={`${record.repo} delivery links`}>
        {record.url && <a href={record.url} target="_blank" rel="noreferrer">PR #{record.prNumber}</a>}
        {record.reviewId && <a href={href(projectId, 'reviews', 'code', record.reviewId)}>Open code review</a>}
        {record.url && <a href={record.url + '/checks'} target="_blank" rel="noreferrer">GitHub checks</a>}
        {record.state === 'merged' && record.mergeCommitSha && <code>Merge {record.mergeCommitSha.slice(0, 8)}</code>}
      </nav>
    </article>)}
    {!records.length && <p className="muted small">{active ? 'Delivery starts after this run finishes.' : 'Sync a PR the agent already opened, or publish the changes and start a review.'}</p>}
    {error && <p role="alert" className="error-note">{error}</p>}
    <div className="session-review-actions">
      <button type="button" className="btn btn-sm" disabled={busy || active || workflow?.status === 'ready'} onClick={() => sync(false)}>{busy ? 'Updating delivery…' : 'Sync PR & review'}</button>
      <button type="button" className="btn btn-sm btn-primary" disabled={busy || active || workflow?.status !== 'done' || records.some((r) => r.prNumber)} onClick={() => sync(true)}>Create PR & start review</button>
      <a className="btn btn-sm" href="#/dashboard" onClick={() => { try { sessionStorage.setItem('dash-project', projectId); } catch { /* optional */ } }}>View result on Dashboard</a>
    </div>
  </section>
  </details>;
}
