import { useMemo, useState } from 'react';
import { Markdown } from './Markdown.jsx';
import { MermaidViewer } from './MermaidViewer.jsx';
import { useUiLevel } from './UiLevel.jsx';

/**
 * Draws a blueprint spec (server/blueprint-spec.ts): an overview for people, the block diagram, request flows step by step,
 * before/after, tasks, decisions and open questions. Only the sections the spec has are shown.
 *
 * Simple mode shows the plain-language summary and the pictures; Advanced adds the engineers' detail and the file
 * references. The spec is data written by an agent: text goes through the sanitising Markdown renderer and diagrams through
 * Mermaid in strict mode, so nothing in it runs as code.
 *
 * @param {{ spec: object }} props
 */
export function BlueprintViewer({ spec }) {
  const advanced = useUiLevel() === 'advanced';
  const sections = useMemo(() => {
    const s = [{ id: 'overview', label: 'Overview' }];
    if (spec.architecture) s.push({ id: 'architecture', label: 'Architecture' });
    if (spec.flows?.length) s.push({ id: 'flows', label: `Flows (${spec.flows.length})` });
    if (spec.changes?.length) s.push({ id: 'changes', label: 'Before / after' });
    if (spec.tasks?.length) s.push({ id: 'tasks', label: `Tasks (${spec.tasks.length})` });
    if (spec.decisions?.length || spec.open_questions?.length) s.push({ id: 'decisions', label: 'Decisions' });
    return s;
  }, [spec]);
  const [active, setActive] = useState('overview');
  const current = sections.some((s) => s.id === active) ? active : 'overview';

  return (
    <div className="blueprint" data-testid="blueprint-viewer">
      <div className="tab-bar" role="tablist" aria-label="Blueprint sections">
        {sections.map((s) => (
          <button
            key={s.id}
            type="button"
            role="tab"
            id={`bp-tab-${s.id}`}
            aria-selected={current === s.id}
            aria-controls={`bp-panel-${s.id}`}
            className={`tab-btn${current === s.id ? ' is-active' : ''}`}
            onClick={() => setActive(s.id)}
          >
            {s.label}
          </button>
        ))}
      </div>
      <div role="tabpanel" id={`bp-panel-${current}`} aria-labelledby={`bp-tab-${current}`} className="blueprint-panel">
        {current === 'overview' && <Overview spec={spec} advanced={advanced} onOpen={setActive} sections={sections} />}
        {current === 'architecture' && <Architecture arch={spec.architecture} advanced={advanced} />}
        {current === 'flows' && <Flows flows={spec.flows} advanced={advanced} />}
        {current === 'changes' && <Changes changes={spec.changes} advanced={advanced} />}
        {current === 'tasks' && <Tasks tasks={spec.tasks} />}
        {current === 'decisions' && <Decisions decisions={spec.decisions ?? []} questions={spec.open_questions ?? []} />}
      </div>
    </div>
  );
}

function Files({ files }) {
  if (!files?.length) return null;
  return (
    <ul className="blueprint-files">
      {files.map((f) => <li key={f}><code>{f}</code></li>)}
    </ul>
  );
}

function Overview({ spec, advanced, onOpen, sections }) {
  const [showDetail, setShowDetail] = useState(false);
  return (
    <div className="stack">
      <Markdown text={spec.summary?.simple ?? ''} className="blueprint-summary" />
      {spec.summary?.detail && (advanced || showDetail
        ? (
          <section className="blueprint-detail">
            <h3>For engineers</h3>
            <Markdown text={spec.summary.detail} />
          </section>
        )
        : <button type="button" className="btn btn-sm" onClick={() => setShowDetail(true)}>Show the engineers' detail</button>)}
      {sections.length > 1 && (
        <div className="blueprint-cards">
          {sections.filter((s) => s.id !== 'overview').map((s) => (
            <button key={s.id} type="button" className="card blueprint-card" onClick={() => onOpen(s.id)}>
              {s.label}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}

function Architecture({ arch, advanced }) {
  return (
    <div className="stack">
      <MermaidViewer mmd={arch.mermaid} />
      {arch.notes && <Markdown text={arch.notes} />}
      {arch.components?.length > 0 && (
        <div className="blueprint-components">
          {arch.components.map((c) => (
            <div key={c.id} className="card blueprint-component">
              <strong>{c.name}</strong>
              {c.description && <p className="muted small">{c.description}</p>}
              {advanced && <Files files={c.files} />}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

function Flows({ flows, advanced }) {
  const [index, setIndex] = useState(0);
  const flow = flows[Math.min(index, flows.length - 1)];
  return (
    <div className="stack">
      {flows.length > 1 && (
        <div className="field">
          <label htmlFor="bp-flow">Flow</label>
          <select id="bp-flow" value={index} onChange={(e) => setIndex(Number(e.target.value))}>
            {flows.map((f, i) => <option key={f.id} value={i}>{f.title}</option>)}
          </select>
        </div>
      )}
      <h3 className="blueprint-flow-title">{flow.title}</h3>
      {flow.description && <p className="muted">{flow.description}</p>}
      {flow.mermaid && <MermaidViewer mmd={flow.mermaid} />}
      {flow.steps?.length > 0 && (
        <ol className="blueprint-steps">
          {flow.steps.map((s, i) => (
            <li key={i}>
              {(s.from || s.to) && (
                <span className="blueprint-hop">{s.from}{s.from && s.to ? ' → ' : ''}{s.to}</span>
              )}
              <span>{s.text}</span>
              {advanced && <Files files={s.files} />}
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}

function Side({ label, side }) {
  return (
    <div className="blueprint-side">
      <h4>{label}</h4>
      {side.mermaid && <MermaidViewer mmd={side.mermaid} />}
      {side.text && <Markdown text={side.text} />}
      {!side.mermaid && !side.text && <p className="muted">Nothing here.</p>}
    </div>
  );
}

const CHANGE_BADGE = { added: 'badge-ok', changed: 'badge-info', removed: 'badge-danger' };

function Changes({ changes, advanced }) {
  return (
    <div className="stack-lg">
      {changes.map((c, i) => (
        <section key={i} className="stack">
          <h3>{c.title}</h3>
          <div className="blueprint-compare">
            <Side label="Before" side={c.before} />
            <Side label="After" side={c.after} />
          </div>
          {c.risks?.length > 0 && (
            <div className="blueprint-risks">
              <strong>Risks</strong>
              <ul>{c.risks.map((r) => <li key={r}>{r}</li>)}</ul>
            </div>
          )}
          {advanced && c.files?.length > 0 && (
            <table className="table">
              <thead><tr><th>File</th><th>Change</th><th>Why</th></tr></thead>
              <tbody>
                {c.files.map((f) => (
                  <tr key={f.path}>
                    <td><code>{f.path}</code></td>
                    <td><span className={`badge ${CHANGE_BADGE[f.change] ?? 'badge-neutral'}`}>{f.change}</span></td>
                    <td>{f.note}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      ))}
    </div>
  );
}

function Tasks({ tasks }) {
  const titles = Object.fromEntries(tasks.map((t) => [t.id, t.title]));
  return (
    <ol className="blueprint-tasks">
      {tasks.map((t) => (
        <li key={t.id} className="card">
          <div className="row between">
            <strong>{t.title}</strong>
            {t.size && <span className="badge badge-neutral" title="Size">{t.size}</span>}
          </div>
          {t.description && <p className="muted small">{t.description}</p>}
          {t.depends_on?.length > 0 && (
            <p className="small">After: {t.depends_on.map((d) => titles[d] ?? d).join(', ')}</p>
          )}
        </li>
      ))}
    </ol>
  );
}

function Decisions({ decisions, questions }) {
  return (
    <div className="stack-lg">
      {decisions.map((d, i) => (
        <section key={i} className="card stack">
          <h3>{d.title}</h3>
          {d.context && <p><span className="muted">Context: </span>{d.context}</p>}
          <p><strong>Decision: </strong>{d.decision}</p>
          {d.consequences && <p><span className="muted">Consequences: </span>{d.consequences}</p>}
        </section>
      ))}
      {questions.length > 0 && (
        <section>
          <h3>Open questions</h3>
          <ul>{questions.map((q) => <li key={q}>{q}</li>)}</ul>
        </section>
      )}
    </div>
  );
}
