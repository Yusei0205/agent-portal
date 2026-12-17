// Portal workshop: the sandbox panel on each exercise (start, open, check, delete) and its real screenshots.
import { useEffect, useState } from 'react';
import { Icon } from './Icon.jsx';
import { Rich } from './OnboardingGuide.jsx';
import { api } from '../lib/api.js';
import { onboardingHref } from '../lib/onboarding-content.js';
import {
  checkUrl, evaluateCheck, loadSandbox, sandboxHref, sandboxName, saveSandbox,
} from '../lib/onboarding-lab.js';
import { LAB_SHOTS } from '../lib/onboarding/lab-shots.js';

export function LabScreenshot({ shot }) {
  const src = shot && LAB_SHOTS[shot.key];
  if (!src) return null;
  return (
    <figure className="onb-visual onb-shot">
      <a href={src} target="_blank" rel="noopener noreferrer" title="Open full size">
        <img src={src} alt={shot.alt} width={1280} height={800} loading="lazy" />
      </a>
      <figcaption className="small muted"><Rich text={shot.caption} /></figcaption>
    </figure>
  );
}

export function LabPanel({ trackId, module: m, onPassed, onProjectsChange }) {
  const lab = m.lab;
  const [sandbox, setSandbox] = useState(() => loadSandbox());
  const [missing, setMissing] = useState(false);
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState(null);
  const [confirming, setConfirming] = useState(false);

  useEffect(() => {
    if (!sandbox) return;
    let live = true;
    api.get(`/api/projects/${encodeURIComponent(sandbox.id)}`)
      .then(() => { if (live) setMissing(false); })
      .catch((e) => { if (live && (e.status === 404 || e.status === 403)) setMissing(true); });
    return () => { live = false; };
  }, [sandbox]);

  if (!lab) return null;

  const run = async (fn) => {
    setBusy(true);
    setResult(null);
    try { await fn(); } catch (e) { setResult({ ok: false, text: e.message || 'Something went wrong.' }); }
    setBusy(false);
  };

  const start = () => run(async () => {
    const name = sandboxName();
    const { project } = await api.post('/api/projects', {
      name,
      description: 'Throwaway project for the developer onboarding workshop. Delete it from the workshop when you finish.',
    });
    const s = { id: project.id, name: project.name ?? name };
    saveSandbox(s);
    setSandbox(s);
    setMissing(false);
    onProjectsChange?.();
    onPassed();
    setResult({ ok: true, text: 'Your sandbox is ready.' });
  });

  const forget = () => { saveSandbox(null); setSandbox(null); setMissing(false); setResult(null); };

  const check = () => run(async () => {
    const data = await api.get(checkUrl(sandbox.id, lab.check));
    const { passed } = evaluateCheck(lab.check, data);
    if (passed) onPassed();
    setResult({ ok: passed, text: passed ? lab.check.passed : lab.check.missing });
  });

  const remove = () => run(async () => {
    const id = encodeURIComponent(sandbox.id);
    const { repos = [] } = await api.get(`/api/projects/${id}/repos`).catch(() => ({ repos: [] }));
    for (const r of repos) await api.delete(`/api/projects/${id}/repos/${encodeURIComponent(r.id)}`);
    await api.delete(`/api/projects/${id}`);
    saveSandbox(null);
    setSandbox(null);
    setConfirming(false);
    onProjectsChange?.();
    onPassed();
    setResult({ ok: true, text: 'Your sandbox is deleted. Now delete your fork on GitHub (step 3 below).' });
  });

  const needsSandbox = !sandbox && lab.action !== 'create';

  return (
    <section className="onb-lab" aria-label="Workshop sandbox" data-testid="onb-lab">
      <div className="onb-lab-head">
        <span className="badge badge-info">Hands-on</span>
        {sandbox
          ? <span className="small">Sandbox: <strong>{sandbox.name}</strong>{missing && <span className="onb-lab-warn"> (not found)</span>}</span>
          : <span className="small muted">No sandbox yet</span>}
      </div>

      {needsSandbox && lab.action !== 'cleanup' && (
        <p className="small">Start your sandbox first: <a href={onboardingHref(trackId, 'sandbox')}>Start your sandbox project</a>.</p>
      )}
      {needsSandbox && lab.action === 'cleanup' && !result?.ok && (
        <p className="small muted">There is no sandbox in this browser to delete. Remember to delete your GitHub fork.</p>
      )}

      <div className="onb-lab-actions">
        {lab.action === 'create' && !sandbox && (
          <button type="button" className="btn btn-sm btn-primary" onClick={start} disabled={busy}>
            <Icon name="plus" size={14} /> Start my sandbox
          </button>
        )}
        {sandbox && !missing && (lab.open || lab.action === 'create') && (
          <a className="btn btn-sm btn-outline" href={sandboxHref(sandbox.id, lab.open ?? ['workspaces', 'repositories'])} target="_blank" rel="noopener">
            <Icon name="external" size={14} /> {lab.action === 'create' ? 'Open sandbox' : 'Open in sandbox'}
          </a>
        )}
        {sandbox && !missing && lab.check && (
          <button type="button" className="btn btn-sm btn-primary" onClick={check} disabled={busy}>
            <Icon name="check" size={14} /> Check my work
          </button>
        )}
        {sandbox && lab.action === 'cleanup' && !confirming && (
          <button type="button" className="btn btn-sm btn-danger" onClick={() => setConfirming(true)} disabled={busy}>
            <Icon name="trash" size={14} /> Delete my sandbox
          </button>
        )}
        {sandbox && confirming && (
          <>
            <span className="small">Delete <strong>{sandbox.name}</strong> and its repositories?</span>
            <button type="button" className="btn btn-sm btn-danger" onClick={remove} disabled={busy}>Yes, delete it</button>
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setConfirming(false)} disabled={busy}>Cancel</button>
          </>
        )}
        {sandbox && (missing || lab.action === 'create') && (
          <button type="button" className="btn btn-sm btn-ghost" onClick={forget} disabled={busy}>Forget this sandbox</button>
        )}
      </div>

      {sandbox && !lab.check && !lab.action && (
        <p className="small muted">This exercise has no automatic check. Tick <strong>Done</strong> when you have finished.</p>
      )}
      {result && (
        <p className={`small onb-lab-result ${result.ok ? 'is-ok' : 'is-bad'}`} role="status">
          <Icon name={result.ok ? 'check' : 'warning'} size={14} /> <Rich text={result.text} />
        </p>
      )}
    </section>
  );
}
