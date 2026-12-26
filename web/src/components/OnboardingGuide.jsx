import { Fragment, useState } from 'react';
import { Icon } from './Icon.jsx';

const MARKS = /(\*\*[^*]+\*\*|`[^`]+`|\[[^\]]+\]\(https:\/\/[^)\s]+\))/g;

export function Rich({ text }) {
  const parts = String(text).split(MARKS).filter(Boolean);
  return parts.map((p, i) => {
    if (p.startsWith('**') && p.endsWith('**')) return <strong key={i}>{p.slice(2, -2)}</strong>;
    if (p.startsWith('`') && p.endsWith('`')) return <code key={i}>{p.slice(1, -1)}</code>;
    const link = /^\[([^\]]+)\]\((https:\/\/[^)\s]+)\)$/.exec(p);
    if (link) return <a key={i} href={link[2]} target="_blank" rel="noopener noreferrer">{link[1]}</a>;
    return <Fragment key={i}>{p}</Fragment>;
  });
}

export function CodeBlock({ label, text }) {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(text);
      setCopied(true);
      setTimeout(() => setCopied(false), 1500);
    } catch { /* clipboard blocked */ }
  };
  return (
    <div className="onb-code">
      <div className="onb-code-head">
        {label ? <span className="small muted">{label}</span> : <span />}
        <button type="button" className="btn btn-sm btn-ghost" onClick={copy} aria-label={`Copy ${label || 'code'}`}>
          <Icon name={copied ? 'check' : 'copy'} size={14} />
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
      <pre><code>{text}</code></pre>
    </div>
  );
}

export const GUIDE_PARTS = [
  { id: 'scenarios', label: 'Real scenarios', has: (m) => m.useCases?.length },
  { id: 'steps', label: 'Step by step', has: (m) => m.guide?.length },
  { id: 'commands', label: 'Commands', has: (m) => m.commands?.length },
  { id: 'libraries', label: 'Library info', has: (m) => m.libraries?.length },
  { id: 'verify', label: 'Test & verify', has: (m) => m.verify?.length },
  { id: 'trouble', label: 'Troubleshooting', has: (m) => m.troubleshooting?.length || m.rootCause?.length },
  { id: 'explain', label: 'Explain it', has: (m) => m.explain?.length },
  { id: 'workshop', label: 'Workshop', has: (m) => m.workshop },
];

export function JumpBar({ module: m }) {
  const parts = GUIDE_PARTS.filter((p) => p.has(m));
  if (parts.length === 0) return null;
  const jump = (id) => document.getElementById(`onb-${id}`)?.scrollIntoView?.({ block: 'start', behavior: 'smooth' });
  return (
    <nav className="onb-jump" aria-label="In this step">
      {parts.map((p) => (
        <button key={p.id} type="button" className="onb-chip-btn" onClick={() => jump(p.id)}>{p.label}</button>
      ))}
    </nav>
  );
}

function Part({ id, title, children }) {
  return (
    <section id={`onb-${id}`} className="help-section onb-part">
      <h3>{title}</h3>
      {children}
    </section>
  );
}

function Rows({ rows, codeTerms = false }) {
  return (
    <dl className="help-rows">
      {rows.map(([term, desc], i) => (
        <div key={i} className="help-row">
          <dt>{codeTerms ? <code>{term}</code> : <Rich text={term} />}</dt>
          <dd><Rich text={desc} /></dd>
        </div>
      ))}
    </dl>
  );
}

function Steps({ steps }) {
  return (
    <ol className="onb-guide">
      {steps.map((s, i) => (
        <li key={i}>
          <strong>{s.title}</strong>
          {s.text && <p><Rich text={s.text} /></p>}
          {s.code && <CodeBlock text={s.code} />}
        </li>
      ))}
    </ol>
  );
}

function List({ items, ordered = false }) {
  const L = ordered ? 'ol' : 'ul';
  return <L className="help-list">{items.map((t, i) => <li key={i}><Rich text={t} /></li>)}</L>;
}

export function Scenarios({ module: m }) {
  return m.useCases?.length > 0 && <Part id="scenarios" title="Real scenarios"><Rows rows={m.useCases} /></Part>;
}

export function StepByStep({ module: m }) {
  return m.guide?.length > 0 && <Part id="steps" title="Step by step"><Steps steps={m.guide} /></Part>;
}

export function Commands({ module: m }) {
  return m.commands?.length > 0 && <Part id="commands" title="Commands you will use"><Rows rows={m.commands} codeTerms /></Part>;
}

export function Libraries({ module: m }) {
  return m.libraries?.length > 0 && <Part id="libraries" title="Where to find library information"><Rows rows={m.libraries} /></Part>;
}

export function Verify({ module: m }) {
  return m.verify?.length > 0 && (
    <Part id="verify" title="How to test and verify">
      <ul className="onb-checklist">{m.verify.map((t, i) => <li key={i}><Icon name="check" size={14} /><span><Rich text={t} /></span></li>)}</ul>
    </Part>
  );
}

export function RootCause({ module: m }) {
  return m.rootCause?.length > 0 && <Part id="rootcause" title="Finding the root cause"><List items={m.rootCause} /></Part>;
}

export function Explain({ module: m }) {
  return m.explain?.length > 0 && (
    <Part id="explain" title="Explain it without AI">
      <p className="small muted">You should be able to answer these out loud to a teammate. If you cannot, re-read the step or ask your mentor.</p>
      <List items={m.explain} ordered />
    </Part>
  );
}

export function Workshop({ module: m }) {
  const w = m.workshop;
  if (!w) return null;
  return (
    <section id="onb-workshop" className="onb-workshop" aria-labelledby="onb-workshop-title">
      <header>
        <span className="badge badge-info">Workshop</span>
        <h3 id="onb-workshop-title">{w.title}</h3>
        {w.duration && <span className="small muted"><Icon name="clock" size={13} /> {w.duration}</span>}
      </header>
      <p><Rich text={w.goal} /></p>
      {w.prerequisites?.length > 0 && (
        <div className="onb-prereq"><strong className="small">You need:</strong> {w.prerequisites.map((p, i) => <span key={i} className="onb-chip"><Rich text={p} /></span>)}</div>
      )}
      <Steps steps={w.steps} />
      {w.checkpoints?.length > 0 && (
        <div className="onb-checkpoints">
          <strong className="small">Done when</strong>
          <ul className="onb-checklist">{w.checkpoints.map((t, i) => <li key={i}><Icon name="check" size={14} /><span><Rich text={t} /></span></li>)}</ul>
        </div>
      )}
      {w.stretch?.length > 0 && (
        <div className="small"><strong>Stretch goal:</strong> {w.stretch.map((t, i) => <Rich key={i} text={t} />)}</div>
      )}
    </section>
  );
}
