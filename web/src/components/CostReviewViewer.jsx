import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Icon } from './Icon.jsx';
import { CostReviewCanvas } from './CostReviewCanvas.jsx';
import { CostReviewPanel } from './CostReviewPanel.jsx';
import { buildSteps, healthOf, traceFrom, troubles } from './costReviewSteps.js';
import { layoutReview } from './costReviewLayout.js';
import { AWS_ACCOUNT_LABELS, CATEGORY_LABELS, HEALTH_LABELS, STATUS_LABELS, costExplorerLabel, formatRange, money } from './costReviewFormat.js';

/**
 * A cost review as a walkthrough, in the style of a lesson: a metric strip, an isometric floor plan of the components, an
 * explanation panel and a numbered step timeline. Opening a block traces it: only what a request through it touches stays lit. Steps come from buildSteps (costReviewSteps.js), never from the agent.
 * Props: review (the derived spec of one version), onCorrectAssumptions (opens the re-run form with the assumptions filled in),
 * fitKey (a change, such as the page's side column opening or closing, fits the map to its new box as Fit does).
 * Keys: ← → step, R replays the step's animation, Space pauses it. Reduced motion: no animation, highlight only.
 */

const ZOOM_MIN = 0.6;
const ZOOM_MAX = 2.2;
const ZOOM_STEP = 0.2;
const REDUCED_MOTION = '(prefers-reduced-motion: reduce)';
const REDUCED_MOTION_NOTE = 'Animation is off: your system asks for reduced motion';

function useReducedMotion() {
  const [reduced, setReduced] = useState(() => typeof window !== 'undefined' && Boolean(window.matchMedia?.(REDUCED_MOTION).matches));
  useEffect(() => {
    const query = window.matchMedia?.(REDUCED_MOTION);
    if (!query) return undefined;
    const update = () => setReduced(query.matches);
    query.addEventListener('change', update);
    return () => query.removeEventListener('change', update);
  }, []);
  return reduced;
}

/** Keys typed into a field are not the viewer's. */
function isTyping(target) {
  return Boolean(target?.closest?.('input, textarea, select, [contenteditable=""], [contenteditable="true"]'));
}

/** Widgets where the arrow keys already move something (tabs, menus, lists). */
const ARROW_WIDGETS = '[role="tablist"], [role="menu"], [role="menubar"], [role="listbox"], [role="radiogroup"], [role="slider"], [role="tree"], [role="grid"]';

function MetricStrip({ review, onCorrectAssumptions, onShowFailures }) {
  const currency = review.currency || 'USD';
  const trouble = troubles(review);
  const failed = trouble.components.filter((c) => healthOf(c) === 'failed').length;
  const spent = review.totals?.spent ?? 0;
  const findings = review.findings || [];
  const byCategory = Object.keys(CATEGORY_LABELS)
    .map((k) => [k, findings.filter((f) => f.category === k).length])
    .filter(([, n]) => n > 0);
  const ds = review.dataSources || {};
  const assumed = review.assumedCount ?? 0;
  return (
    <ul className="cr-metrics" aria-label="Review totals">
      <li className="cr-metric" data-testid="cost-review-total">
        <span className="cr-metric-label">Total / month</span>
        <strong className="cr-metric-value">{formatRange(review.totals?.monthly, currency)}</strong>
        {review.totals?.billedOther > 0 && <span className="cr-metric-note">incl. {money(review.totals.billedOther, currency)} other billed</span>}
      </li>
      {spent > 0 && (
        <li className="cr-metric" data-testid="cost-review-spent">
          <span className="cr-metric-label">Spent / month</span>
          <strong className="cr-metric-value">{money(spent, currency)}</strong>
          <span className="cr-metric-note">billed, from Cost Explorer</span>
        </li>
      )}
      <li className="cr-metric" data-testid="cost-review-failed">
        <span className="cr-metric-label">Failed items</span>
        <strong className={`cr-metric-value${failed ? ' cr-metric-failed' : ''}`}>{failed}</strong>
        {trouble.components.length + trouble.connections.length > 0 ? (
          <>
            <span className="cr-metric-note">{trouble.components.length - failed} degraded · {trouble.connections.length} broken links</span>
            <button type="button" className="cr-link-btn" onClick={onShowFailures}>Trace failures</button>
          </>
        ) : <span className="cr-metric-note">none reported</span>}
      </li>
      <li className="cr-metric">
        <span className="cr-metric-label">Findings</span>
        <strong className="cr-metric-value">{findings.length}</strong>
        {byCategory.length > 0 && <span className="cr-metric-note">{byCategory.map(([k, n]) => `${n} ${CATEGORY_LABELS[k].toLowerCase()}`).join(' · ')}</span>}
      </li>
      <li className="cr-metric">
        <span className="cr-metric-label">Possible saving</span>
        <strong className="cr-metric-value cr-metric-saving">{review.totals?.saving?.high > 0 ? `${formatRange(review.totals.saving, currency)}/mo` : 'none named'}</strong>
      </li>
      <li className="cr-metric">
        <span className="cr-metric-label">Assumed values</span>
        <strong className="cr-metric-value">{assumed}</strong>
        {assumed > 0 && onCorrectAssumptions && (
          <button type="button" className="cr-link-btn" onClick={onCorrectAssumptions}>Correct and re-run</button>
        )}
      </li>
      <li className="cr-metric cr-metric-wide">
        <span className="cr-metric-label">Data sources</span>
        <span className="cr-badges">
          <span className="cr-badge">{ds.documents ?? 0} docs</span>
          <span className="cr-badge">{ds.repositories ?? 0} repos</span>
          <span className="cr-badge">AWS account: {AWS_ACCOUNT_LABELS[ds.awsAccount] ?? AWS_ACCOUNT_LABELS['not-used']}</span>
          <span className={`cr-badge${ds.costExplorer === 'denied' ? ' is-warn' : ''}`}>{costExplorerLabel(ds.costExplorer)}</span>
          {typeof ds.costExplorerCalls === 'number' && <span className="cr-badge">{ds.costExplorerCalls} Cost Explorer calls</span>}
        </span>
      </li>
    </ul>
  );
}

function Timeline({ steps, index, onGo }) {
  const listRef = useRef(null);
  // Keep the current step in sight when the timeline scrolls sideways (a phone, many findings).
  useEffect(() => {
    const list = listRef.current;
    const current = list?.children[index];
    if (!list || !current || list.scrollWidth <= list.clientWidth) return;
    list.scrollLeft = current.offsetLeft - (list.clientWidth - current.clientWidth) / 2; // the list is the offset parent
  }, [index]);
  return (
    <nav className="cr-timeline" aria-label="Review steps">
      <div className="cr-timeline-head">
        <h3 className="cr-timeline-title">In this review</h3>
        <span className="cr-muted">Step {index + 1} of {steps.length}</span>
      </div>
      <ol ref={listRef} className="cr-steps">
        {steps.map((s, i) => (
          <li key={s.id} className={`cr-step${i === index ? ' is-current' : ''}${i < index ? ' is-done' : ''}`}>
            <button type="button" onClick={() => onGo(i)} aria-current={i === index ? 'step' : undefined} aria-label={`Step ${i + 1}: ${s.title}`} title={s.title}>
              <span className="cr-step-num" data-kind={s.kind}>{i + 1}</span>
              <span className="cr-step-label">{s.title}</span>
            </button>
          </li>
        ))}
      </ol>
    </nav>
  );
}

export function CostReviewViewer({ review, onCorrectAssumptions, fitKey }) {
  const rootRef = useRef(null);
  const steps = useMemo(() => buildSteps(review), [review]);
  const layout = useMemo(() => layoutReview(review), [review]);
  const [index, setIndex] = useState(0);
  const [openComponentId, setOpenComponentId] = useState(null);
  const [paused, setPaused] = useState(false);
  const [replayKey, setReplayKey] = useState(0);
  const [costHeat, setCostHeat] = useState(false);
  const [findingsOnly, setFindingsOnly] = useState(false);
  const hasHealth = useMemo(() => (review?.components || []).some((c) => healthOf(c) !== 'unknown'), [review]);
  const [colorBy, setColorBy] = useState(hasHealth ? 'health' : 'findings');
  const [zoom, setZoom] = useState(1);
  // The box around the map changed size (fitKey): back to the fitted zoom, and the canvas recentres the step's tiles.
  const [fittedFor, setFittedFor] = useState(fitKey);
  if (fittedFor !== fitKey) { setFittedFor(fitKey); setZoom(1); }
  const reducedMotion = useReducedMotion();

  const at = Math.min(index, steps.length - 1);
  const step = steps[at];

  const go = useCallback((i) => {
    setIndex(Math.max(0, Math.min(steps.length - 1, i)));
    setOpenComponentId(null);
  }, [steps.length]);
  const replay = useCallback(() => { setPaused(false); setReplayKey((k) => k + 1); }, []);

  // An open block's trace, else the step's tiles and the connections that touch them. The overview runs every connection; the recap none.
  const traced = useMemo(() => (openComponentId ? traceFrom(review.connections, openComponentId) : null), [openComponentId, review.connections]);
  const activeIds = useMemo(() => traced ?? new Set(step.componentIds), [traced, step]);
  const activeEdgeIds = useMemo(() => {
    if (traced) return new Set(layout.edges.filter((e) => traced.has(e.from) && traced.has(e.to)).map((e) => e.id));
    if (step.kind === 'recap') return new Set();
    if (step.kind === 'overview') return new Set(layout.edges.map((e) => e.id));
    return new Set(layout.edges.filter((e) => activeIds.has(e.from) || activeIds.has(e.to)).map((e) => e.id));
  }, [traced, step, layout.edges, activeIds]);

  useEffect(() => {
    const onKey = (event) => {
      if (!rootRef.current?.isConnected || event.defaultPrevented) return;
      if (event.ctrlKey || event.metaKey || event.altKey || isTyping(event.target)) return;
      if (document.querySelector('[aria-modal="true"]')) return;
      const arrow = event.key === 'ArrowRight' || event.key === 'ArrowLeft';
      if (arrow && event.target?.closest?.(ARROW_WIDGETS)) return;
      if (event.key === 'ArrowRight') { event.preventDefault(); go(at + 1); }
      else if (event.key === 'ArrowLeft') { event.preventDefault(); go(at - 1); }
      else if (event.key === 'r' || event.key === 'R') { event.preventDefault(); replay(); }
      // Space on a button presses the button; anywhere else it pauses.
      else if (event.key === ' ' && !event.target?.closest?.('button, a, summary, [role="button"], [role="tab"]')) {
        event.preventDefault();
        setPaused((p) => !p);
      }
    };
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [at, go, replay]);

  if (!review) return null;

  return (
    <section ref={rootRef} className="cost-review" aria-label={`Cost review: ${review.title}`} data-testid="cost-review-viewer">
      <div className="cr-layout">
        <div className="cr-stage">
          <MetricStrip review={review} onCorrectAssumptions={onCorrectAssumptions} onShowFailures={() => go(steps.findIndex((s) => s.kind === 'health'))} />
          <div className="cr-toolbar" role="group" aria-label="Map controls">
            <button type="button" className="cr-btn cr-btn-sm" onClick={replay} disabled={reducedMotion} title={reducedMotion ? REDUCED_MOTION_NOTE : undefined}>
              <Icon name="refresh" size={13} /> Replay
            </button>
            <button type="button" className="cr-btn cr-btn-sm" onClick={() => setPaused((p) => !p)} disabled={reducedMotion} title={reducedMotion ? REDUCED_MOTION_NOTE : undefined} aria-pressed={paused}>
              <Icon name={paused ? 'play' : 'pause'} size={13} /> Pause
            </button>
            <span className="cr-segment" role="group" aria-label="Colour blocks by">
              {[['health', 'Health'], ['findings', 'Findings']].map(([id, text]) => (
                <button key={id} type="button" className="cr-btn cr-btn-sm" aria-pressed={colorBy === id} onClick={() => setColorBy(id)}>{text}</button>
              ))}
            </span>
            <button type="button" className="cr-btn cr-btn-sm cr-toggle" aria-pressed={costHeat} onClick={() => setCostHeat((v) => !v)}>
              <span className="cr-check" aria-hidden="true" /> Cost heat
            </button>
            <button type="button" className="cr-btn cr-btn-sm cr-toggle" aria-pressed={findingsOnly} onClick={() => setFindingsOnly((v) => !v)}>
              <span className="cr-check" aria-hidden="true" /> Findings only
            </button>
            <span className="cr-zoom">
              <button type="button" className="cr-btn cr-btn-sm cr-btn-icon" aria-label="Zoom out" onClick={() => setZoom((z) => Math.max(ZOOM_MIN, +(z - ZOOM_STEP).toFixed(2)))} disabled={zoom <= ZOOM_MIN}>−</button>
              <button type="button" className="cr-btn cr-btn-sm cr-btn-icon" aria-label="Fit the map" onClick={() => setZoom(1)}><Icon name="maximize" size={13} /></button>
              <button type="button" className="cr-btn cr-btn-sm cr-btn-icon" aria-label="Zoom in" onClick={() => setZoom((z) => Math.min(ZOOM_MAX, +(z + ZOOM_STEP).toFixed(2)))} disabled={zoom >= ZOOM_MAX}>+</button>
            </span>
          </div>
          <CostReviewCanvas
            review={review}
            layout={layout}
            activeIds={activeIds}
            activeEdgeIds={activeEdgeIds}
            showEdgeLabels={step.kind !== 'overview'}
            selectedId={openComponentId}
            onSelect={setOpenComponentId}
            colorBy={colorBy}
            costHeat={costHeat}
            findingsOnly={findingsOnly}
            paused={paused}
            replayKey={`${step.id}:${replayKey}`}
            reducedMotion={reducedMotion}
            zoom={zoom}
            fitKey={fitKey}
          />
          <ul className="cr-legend" aria-label="Block colours">
            {colorBy === 'health'
              ? Object.entries(HEALTH_LABELS).map(([health, label]) => (
                <li key={health}><span className="cr-status-dot" data-health={health} aria-hidden="true" /> {label}</li>
              ))
              : Object.entries(STATUS_LABELS).map(([status, label]) => (
                <li key={status}><span className="cr-status-dot" data-status={status} aria-hidden="true" /> {label}</li>
              ))}
            <li className="cr-muted">Tall block: workload · flat: resource · red dashes: failed link</li>
            {costHeat && <li className="cr-muted">Darker tile: bigger share of the cost</li>}
          </ul>
        </div>
        <CostReviewPanel
          review={review}
          steps={steps}
          index={at}
          openComponentId={openComponentId}
          onOpenComponent={setOpenComponentId}
          onCloseComponent={() => setOpenComponentId(null)}
          onGoToStep={go}
          onBack={() => go(at - 1)}
          onNext={() => go(at + 1)}
        />
      </div>
      <Timeline steps={steps} index={at} onGo={go} />
      <p className="sr-only" aria-live="polite">{`Step ${at + 1} of ${steps.length}: ${step.title}`}</p>
    </section>
  );
}

export default CostReviewViewer;
