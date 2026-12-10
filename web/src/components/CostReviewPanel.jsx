import { useId } from 'react';
import { Markdown } from './Markdown.jsx';
import { Icon } from './Icon.jsx';
import { LAYER_LABELS, layerOf, orderFindings, stepRef } from './costReviewSteps.js';
import { CATEGORY_LABELS, EFFORT_LABELS, STATUS_LABELS, fixExcerpt, formatRange, money } from './costReviewFormat.js';

/**
 * The explanation panel beside the map: what the current step shows, or one component when a tile is opened.
 * Agent text that is Markdown (summary, why, fix) goes through the portal's safe Markdown component; the rest is text.
 */

function Chip({ tone = 'neutral', children }) {
  return <span className={`cr-chip-label cr-tone-${tone}`}>{children}</span>;
}

/** A source as the agent wrote it: the legacy text reference, or a citation (drawn by its resolved ref when verified). */
function sourceText(s) {
  if (s.ref) return s.ref;
  if (s.kind === 'repo') return `${s.repo}/${s.path}:${s.lines[0]}-${s.lines[1]}@${s.commit.slice(0, 7)}`;
  if (s.kind === 'doc') return `${s.doc}#${s.section}`;
  if (s.kind === 'attachment') return `${s.name}:${s.lines[0]}-${s.lines[1]}`;
  return s.command || s.statement || '';
}

function Sources({ sources, verification }) {
  if (!sources?.length) return null;
  const cited = sources.filter((s) => !s.ref);
  return (
    <section className="cr-section">
      <h4>Sources</h4>
      <ul className="cr-sources">
        {sources.map((s, i) => {
          const resolved = !s.ref ? verification?.sources?.[cited.indexOf(s)]?.ref : null;
          return <li key={`${s.kind}-${i}`}><span className="cr-source-kind">{s.kind}</span> <code>{resolved || sourceText(s)}</code></li>;
        })}
      </ul>
    </section>
  );
}

const VERDICT_LABELS = {
  supported: 'Supported', partly: 'Partly supported', unsupported: 'Unsupported', 'source missing': 'Source missing',
  'no citation': 'No citation', 'signed off': 'Signed off', stale: 'Stale', 'not verified': 'Not verified',
};

function Verdict({ verification }) {
  const status = verification?.status || 'not verified';
  return (
    <p className="cr-verdict" data-status={status.replace(' ', '-')}>
      <span className="cr-verdict-badge">{VERDICT_LABELS[status] ?? status}</span>
      {verification?.reason && <span className="cr-verdict-reason"> {verification.reason}</span>}
    </p>
  );
}

function ComponentButton({ component, status, currency, onOpen }) {
  return (
    <button type="button" className="cr-row-btn" onClick={() => onOpen(component.id)}>
      <span className="cr-status-dot" data-status={status} aria-hidden="true" />
      <span className="cr-row-name">{component.name}{component.count > 1 ? ` ×${component.count}` : ''}</span>
      <span className="cr-row-meta">{formatRange(component.monthlyCost, currency)}/mo · {STATUS_LABELS[status] ?? STATUS_LABELS.ok}</span>
    </button>
  );
}

/** Every finding, ranked (orderFindings): a row selects the finding's first component on the map and opens its details. */
function Recommendations({ review, onOpen }) {
  const findings = orderFindings(review.findings);
  if (!findings.length) return null;
  const names = new Map((review.components || []).map((c) => [c.id, c.name]));
  return (
    <section className="cr-section">
      <h4>Recommendations</h4>
      <ol className="cr-rows cr-recs">
        {findings.map((f, i) => (
          <li key={f.id}>
            <button type="button" className="cr-row-btn" disabled={!f.componentIds?.length} onClick={() => onOpen(f.componentIds[0])}>
              <span className="cr-row-name">{i + 1}. {f.title}</span>
              <span className="cr-row-meta">{f.componentIds?.map((id) => names.get(id) ?? id).join(', ') || 'General'}</span>
              {f.fix && <span className="cr-rec-fix">{fixExcerpt(f.fix)}</span>}
              <span className="cr-row-meta">
                {f.saving ? `saves ${formatRange(f.saving, review.currency)}/mo` : CATEGORY_LABELS[f.category] ?? f.category} · {f.severity} severity · {f.effort ? `effort ${f.effort}` : 'effort not given'}
              </span>
            </button>
          </li>
        ))}
      </ol>
    </section>
  );
}

function Overview({ review, onOpen }) {
  const ds = review.dataSources || {};
  return (
    <>
      {review.summary ? <Markdown text={review.summary} className="cr-markdown" /> : <p className="cr-muted">The agent wrote no summary.</p>}
      <dl className="cr-facts">
        <div><dt>Stage</dt><dd>{review.stage || 'design'}</dd></div>
        {review.region && <div><dt>Region</dt><dd>{review.region}</dd></div>}
        {review.pricedAt && <div><dt>Prices from</dt><dd>{review.pricedAt}</dd></div>}
        <div><dt>Components</dt><dd>{review.components?.length ?? 0}</dd></div>
        <div><dt>Connections</dt><dd>{review.connections?.length ?? 0}</dd></div>
      </dl>
      <Recommendations review={review} onOpen={onOpen} />
      {ds.notes?.length > 0 && (
        <section className="cr-section">
          <h4>What the agent could not read</h4>
          <ul>{ds.notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
        </section>
      )}
    </>
  );
}

function LayerStep({ review, layer, onOpen }) {
  const components = (review.components || []).filter((c) => layerOf(c) === layer);
  const ids = new Set(components.map((c) => c.id));
  const names = new Map((review.components || []).map((c) => [c.id, c.name]));
  const subtotal = components.reduce((s, c) => ({ low: s.low + c.monthlyCost.low, high: s.high + c.monthlyCost.high }), { low: 0, high: 0 });
  const links = (review.connections || []).filter((c) => ids.has(c.from) || ids.has(c.to));
  return (
    <>
      <p>
        {components.length} {components.length === 1 ? 'component' : 'components'}, about <strong>{formatRange(subtotal, review.currency)}</strong> per month.
      </p>
      <ul className="cr-rows">
        {components.map((c) => (
          <li key={c.id}><ComponentButton component={c} status={review.statuses?.[c.id] ?? 'ok'} currency={review.currency} onOpen={onOpen} /></li>
        ))}
      </ul>
      {links.length > 0 && (
        <section className="cr-section">
          <h4>Connections</h4>
          <ul className="cr-links">
            {links.map((c, i) => <li key={i}>{names.get(c.from)} → {names.get(c.to)}{c.label ? ` (${c.label})` : ''}</li>)}
          </ul>
        </section>
      )}
    </>
  );
}

function FindingStep({ review, finding, onOpen }) {
  const verification = review.verification?.[finding.id];
  const byId = new Map((review.components || []).map((c) => [c.id, c]));
  return (
    <>
      <div className="cr-chips">
        <Chip tone={finding.category}>{CATEGORY_LABELS[finding.category] ?? finding.category}</Chip>
        <Chip tone={`sev-${finding.severity}`}>{finding.severity} severity</Chip>
        <Chip>{finding.effort ? `effort ${finding.effort} (${EFFORT_LABELS[finding.effort] ?? finding.effort})` : 'effort not given'}</Chip>
      </div>
      {finding.saving && (
        <p className="cr-saving">Saves about <strong>{formatRange(finding.saving, review.currency)}</strong> per month</p>
      )}
      {finding.why && <section className="cr-section"><h4>Why</h4><Markdown text={finding.why} className="cr-markdown" /></section>}
      {finding.fix && <section className="cr-section"><h4>Fix</h4><Markdown text={finding.fix} className="cr-markdown" /></section>}
      {finding.componentIds?.length > 0 && (
        <section className="cr-section">
          <h4>Components</h4>
          <ul className="cr-rows">
            {finding.componentIds.map((id) => byId.get(id)).filter(Boolean).map((c) => (
              <li key={c.id}><ComponentButton component={c} status={review.statuses?.[c.id] ?? 'ok'} currency={review.currency} onOpen={onOpen} /></li>
            ))}
          </ul>
        </section>
      )}
      <Verdict verification={verification} />
      <Sources sources={finding.sources} verification={verification} />
    </>
  );
}

function Recap({ review, onOpen }) {
  const savings = orderFindings(review.findings).filter((f) => f.saving && f.saving.high > 0);
  const currency = review.currency;
  return (
    <>
      {savings.length ? (
        <table className="cr-table">
          <caption className="sr-only">Possible savings per month</caption>
          <thead><tr><th scope="col">Finding</th><th scope="col">Saving / mo</th><th scope="col">Effort</th></tr></thead>
          <tbody>
            {savings.map((f) => <tr key={f.id}><td>{f.title}</td><td>{formatRange(f.saving, currency)}</td><td>{f.effort ?? 'not given'}</td></tr>)}
          </tbody>
          <tfoot><tr><th scope="row">Possible saving</th><td colSpan={2}>{formatRange(review.totals?.saving, currency)}</td></tr></tfoot>
        </table>
      ) : (
        <p className="cr-muted">No finding names a saving. The other findings improve reliability, security, performance or operations.</p>
      )}
      <Recommendations review={review} onOpen={onOpen} />
      {review.billedOther?.length > 0 && (
        <section className="cr-section">
          <h4>Other billed spend</h4>
          <ul>{review.billedOther.map((b, i) => <li key={i}>{b.service}: {money(b.monthly, currency)}/mo</li>)}</ul>
        </section>
      )}
      {review.questions?.length > 0 && (
        <section className="cr-section">
          <h4>Open questions</h4>
          <ul>{review.questions.map((q, i) => <li key={i}>{q}</li>)}</ul>
        </section>
      )}
      <p className="cr-muted small">These are estimates with ranges, not a quote.</p>
    </>
  );
}

function ComponentDetail({ review, component, steps, onGoToStep }) {
  const status = review.statuses?.[component.id] ?? 'ok';
  const assumptions = (review.assumptions || []).filter((a) => component.assumptionIds?.includes(a.id));
  const findings = orderFindings(review.findings).filter((f) => f.componentIds?.includes(component.id));
  return (
    <>
      <div className="cr-chips">
        <Chip tone={`status-${status}`}>{STATUS_LABELS[status] ?? STATUS_LABELS.ok}</Chip>
        <Chip>{LAYER_LABELS[layerOf(component)]}</Chip>
        <Chip>{component.evidence}</Chip>
      </div>
      {findings[0] && (
        <p className="cr-recommended">
          <strong>Recommended:</strong> {findings[0].title}{findings[0].fix ? ` — ${fixExcerpt(findings[0].fix)}` : ''}
        </p>
      )}
      <dl className="cr-facts">
        <div><dt>Service</dt><dd>{component.service || 'n/a'}{component.count > 1 ? ` ×${component.count}` : ''}</dd></div>
        <div><dt>Cost / mo</dt><dd>{formatRange(component.monthlyCost, review.currency)} <span className="cr-muted">({component.monthlyCost?.basis})</span></dd></div>
        <div className="cr-fact-wide"><dt>Config</dt><dd>{component.config || 'Not stated'}</dd></div>
      </dl>
      {assumptions.length > 0 && (
        <section className="cr-section">
          <h4>Assumptions</h4>
          <ul>
            {assumptions.map((a) => (
              <li key={a.id}>{a.label}: <strong>{a.value}</strong> {a.source === 'assumed' ? <Chip tone="assumed">assumed</Chip> : <span className="cr-muted">({a.source})</span>}</li>
            ))}
          </ul>
        </section>
      )}
      {findings.length > 0 && (
        <section className="cr-section">
          <h4>Findings</h4>
          <ul className="cr-rows">
            {findings.map((f) => {
              const index = steps.findIndex((s) => s.kind === 'finding' && stepRef(s) === f.id);
              return (
                <li key={f.id}>
                  <button type="button" className="cr-row-btn" onClick={() => onGoToStep(index)}>
                    <span className="cr-row-name">{f.title}</span>
                    <span className="cr-row-meta">{CATEGORY_LABELS[f.category] ?? f.category}{f.saving ? ` · saves ${formatRange(f.saving, review.currency)}/mo` : ''}</span>
                  </button>
                </li>
              );
            })}
          </ul>
        </section>
      )}
      <Sources sources={component.sources} />
    </>
  );
}

function kindChip(step, finding) {
  if (step.kind === 'finding' && finding) {
    return finding.saving ? <Chip tone="status-saving">Saving</Chip> : <Chip tone={finding.category}>{CATEGORY_LABELS[finding.category] ?? finding.category}</Chip>;
  }
  if (step.kind === 'layer') return <Chip>Layer</Chip>;
  if (step.kind === 'recap') return <Chip>Recap</Chip>;
  return <Chip>Overview</Chip>;
}

export function CostReviewPanel({ review, steps, index, openComponentId, onOpenComponent, onCloseComponent, onGoToStep, onBack, onNext }) {
  const titleId = useId();
  const step = steps[index];
  const next = steps[index + 1];
  const component = openComponentId ? (review.components || []).find((c) => c.id === openComponentId) : null;
  const finding = step.kind === 'finding' ? (review.findings || []).find((f) => f.id === stepRef(step)) : null;
  const findingNumber = step.kind === 'finding' ? steps.filter((s, i) => s.kind === 'finding' && i <= index).length : 0;
  const findingTotal = steps.filter((s) => s.kind === 'finding').length;

  let eyebrow = `Step ${index + 1} of ${steps.length}`;
  if (component) eyebrow = 'Component';
  else if (finding) eyebrow = `Finding ${findingNumber} of ${findingTotal}`;

  return (
    <aside className="cr-panel" aria-labelledby={titleId} data-testid="cost-review-panel">
      <div className="cr-panel-head">
        <span className="cr-eyebrow">{eyebrow}</span>
        {component ? <Chip>{component.service || 'component'}</Chip> : kindChip(step, finding)}
      </div>
      <h3 id={titleId} className="cr-panel-title">{component ? component.name : step.kind === 'overview' ? review.title : step.title}</h3>
      <div className="cr-panel-body">
        {component ? (
          <ComponentDetail review={review} component={component} steps={steps} onGoToStep={onGoToStep} />
        ) : step.kind === 'overview' ? (
          <Overview review={review} onOpen={onOpenComponent} />
        ) : step.kind === 'layer' ? (
          <LayerStep review={review} layer={stepRef(step)} onOpen={onOpenComponent} />
        ) : step.kind === 'finding' && finding ? (
          <FindingStep review={review} finding={finding} onOpen={onOpenComponent} />
        ) : (
          <Recap review={review} onOpen={onOpenComponent} />
        )}
      </div>
      <div className="cr-panel-foot">
        {component ? (
          <button type="button" className="cr-btn" onClick={onCloseComponent}>
            <Icon name="chevron-left" size={14} /> Back to step {index + 1}
          </button>
        ) : (
          <div className="cr-nav">
            <button type="button" className="cr-btn" onClick={onBack} disabled={index === 0}>
              <Icon name="chevron-left" size={14} /> Back
            </button>
            <button type="button" className="cr-btn cr-btn-primary" onClick={onNext} disabled={!next}>
              <span className="cr-btn-text">{next ? `Next: ${next.title}` : 'Last step'}</span> <Icon name="chevron-right" size={14} />
            </button>
          </div>
        )}
        <p className="cr-keys" aria-hidden="true">
          <kbd>←</kbd> <kbd>→</kbd> step · <kbd>R</kbd> replay · <kbd>Space</kbd> pause
        </p>
      </div>
    </aside>
  );
}

export default CostReviewPanel;
