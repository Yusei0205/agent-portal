import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';

/** One line where verification is started: this month's verifier calls of the project and its cap, which editors can set. */
export function EvidenceUsage({ projectId, refresh }) {
  const [usage, setUsage] = useState(null);
  const [cap, setCap] = useState('');
  const [error, setError] = useState('');
  const url = `/api/projects/${projectId}/evidence/usage`;
  useEffect(() => {
    let live = true;
    api.get(url).then((r) => { if (live) { setUsage(r); setCap(String(r.cap)); } }).catch(() => { if (live) setUsage(null); });
    return () => { live = false; };
  }, [url, refresh]);
  if (!usage) return null;
  const save = async () => {
    try { const r = await api.put(url, { cap: Number(cap) }); setUsage(r); setCap(String(r.cap)); setError(''); }
    catch (e) { setError(e.message || 'Could not set the limit'); }
  };
  return <p className="muted small text-muted evidence-usage">
    {usage.used} of {usage.cap} verification calls used this month
    {usage.canEdit && <> · <label>Monthly limit <input type="number" min="0" max="10000" step="1" style={{ width: '6em' }} value={cap} onChange={(e) => setCap(e.target.value)} /></label>{' '}
      <button type="button" className="btn btn-sm" disabled={cap === String(usage.cap) || cap === ''} onClick={save}>Set limit</button></>}
    {error && <span role="alert"> {error}</span>}
  </p>;
}
