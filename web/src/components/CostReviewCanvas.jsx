import { useEffect, useMemo, useRef } from 'react';
import { ISO, blockLift, tileFaces } from './costReviewLayout.js';
import { HEALTH_LABELS, STATUS_LABELS, costLabel, formatRange, shorten } from './costReviewFormat.js';
import { componentAttention, healthOf } from './costReviewSteps.js';

/**
 * The isometric floor plan of a cost review: zone (or layer) areas on grid paper, connections as paths, one block per
 * component (workloads taller than resources) with its service, ×count, cost and a health or findings colour. Blocks are
 * buttons; request dots run along the active connections unless the person prefers reduced motion. Pan by dragging the
 * background or scrolling the box; zoom with the toolbar.
 */

const STATUS_MARK = { ok: '✓', optimise: '!', saving: '$' };
const HEALTH_MARK = { healthy: '✓', degraded: '!', failed: '✕', unknown: '?' };
const DOT_SECONDS = 2.6;
/** The smallest drawing scale, so tiles stay readable on a phone (the box scrolls instead). */
const MIN_SCALE = 0.62;

/** What the tile's label says: the saving, or the issue count with the highest severity; '' for a tile without findings. */
function attentionText(status, a, currency) {
  if (!a || status === 'ok') return '';
  return status === 'saving' && a.saving ? `save ${formatRange(a.saving, currency)}/mo` : `${a.count} ${a.count === 1 ? 'issue' : 'issues'} · ${a.severity}`;
}

function Tile({ tile, status, colorBy, attention, weight, active, dimmed, selected, heat, currency, onSelect }) {
  const { component: c, cx } = tile;
  const lift = blockLift(c);
  const cy = tile.cy - lift;
  const faces = tileFaces(cx, cy, ISO.depth + lift);
  const health = healthOf(c);
  const name = `${c.name}${c.count > 1 ? ` ×${c.count}` : ''}`;
  const label = `${name}, ${c.service || 'service'}, ${c.kind || 'resource'}, ${formatRange(c.monthlyCost, currency)} per month${c.monthlyCost?.basis === 'billed' ? ' spent' : ''}, ${HEALTH_LABELS[health]}, ${STATUS_LABELS[status] ?? STATUS_LABELS.ok}${heat ? `, ${Math.round(heat.share * 100)}% of the total` : ''}${attention ? `, ${attention}` : ''}`;
  const mark = colorBy === 'health' ? HEALTH_MARK[health] : STATUS_MARK[status] ?? STATUS_MARK.ok;
  const onKeyDown = (event) => {
    if (event.key === 'Enter' || event.key === ' ') {
      event.preventDefault();
      event.stopPropagation();
      onSelect(c.id);
    }
  };
  const className = ['cr-tile', active && 'is-active', dimmed && 'is-dimmed', selected && 'is-selected'].filter(Boolean).join(' ');
  return (
    <g
      className={className}
      data-status={status}
      data-health={health}
      data-kind={c.kind || 'resource'}
      data-component-id={c.id}
      role="button"
      tabIndex={0}
      aria-label={label}
      aria-pressed={selected}
      onClick={() => onSelect(c.id)}
      onKeyDown={onKeyDown}
    >
      <polygon className="cr-tile-left" points={faces.left} />
      <polygon className="cr-tile-right" points={faces.right} />
      <polygon className="cr-tile-top" points={faces.top} />
      {attention && <polygon className="cr-tile-attn" points={faces.top} style={{ strokeWidth: weight }} />}
      {heat && <polygon className="cr-tile-heat" points={faces.top} style={{ fillOpacity: 0.08 + heat.tint * 0.5 }} />}
      <polygon className="cr-tile-status-halo" points={faces.inner} />
      <polygon className="cr-tile-status" points={faces.inner} />
      <text className="cr-tile-service" x={cx} y={cy + 4} textAnchor="middle" aria-hidden="true">{shorten((c.service || '').toUpperCase(), 12)}</text>
      <circle className="cr-tile-mark" cx={cx + faces.halfWidth - 14} cy={cy} r={8} />
      <text className="cr-tile-mark-text" x={cx + faces.halfWidth - 14} y={cy + 3.5} textAnchor="middle" aria-hidden="true">{mark}</text>
    </g>
  );
}

/** The chips over and under a tile. Not focusable: the tile itself is the button and carries the same words. */
function TileLabels({ tile, status, attention, dimmed, currency, onSelect }) {
  const { component: c, cx, cy } = tile;
  const name = shorten(c.name, 22);
  const width = name.length * 6.8 + 22;
  const chipY = cy - blockLift(c) - ISO.tile * ISO.uy - 34;
  const cost = `${c.count > 1 ? `×${c.count} · ` : ''}${costLabel(c, currency)}`;
  const attnWidth = attention.length * 6.2 + 16;
  const attnY = cy + ISO.tile * ISO.uy + ISO.depth + 24;
  return (
    <g className={`cr-tile-labels${dimmed ? ' is-dimmed' : ''}`} data-status={status} data-health={healthOf(c)} aria-hidden="true" onClick={() => onSelect(c.id)}>
      <rect className="cr-chip-shadow" x={cx - width / 2 + 2.5} y={chipY + 2.5} width={width} height={22} rx={11} />
      <rect className="cr-chip" x={cx - width / 2} y={chipY} width={width} height={22} rx={11} />
      <text className="cr-chip-text" x={cx} y={chipY + 15} textAnchor="middle">{name}</text>
      <text className="cr-tile-cost" x={cx} y={cy + ISO.tile * ISO.uy + ISO.depth + 16} textAnchor="middle">{cost}</text>
      {attention && (
        <>
          <rect className="cr-attn-chip" x={cx - attnWidth / 2} y={attnY} width={attnWidth} height={18} rx={9} />
          <text className="cr-attn-text" x={cx} y={attnY + 12.5} textAnchor="middle">{attention}</text>
        </>
      )}
    </g>
  );
}

export function CostReviewCanvas({
  review, layout, activeIds, activeEdgeIds, showEdgeLabels, selectedId, onSelect,
  colorBy, costHeat, findingsOnly, paused, replayKey, reducedMotion, zoom, fitKey,
}) {
  const boxRef = useRef(null);
  const svgRef = useRef(null);
  const drag = useRef(null);
  const statuses = review.statuses || {};
  const currency = review.currency || 'USD';

  const withFindings = useMemo(() => new Set((review.findings || []).flatMap((f) => f.componentIds || [])), [review.findings]);
  const heatOf = useMemo(() => {
    const total = (review.components || []).reduce((s, c) => s + (c.monthlyCost?.high ?? 0), 0);
    const max = Math.max(0, ...(review.components || []).map((c) => c.monthlyCost?.high ?? 0));
    return (c) => (total > 0 && max > 0 ? { share: (c.monthlyCost?.high ?? 0) / total, tint: (c.monthlyCost?.high ?? 0) / max } : { share: 0, tint: 0 });
  }, [review.components]);

  const attention = useMemo(() => componentAttention(review.findings), [review.findings]);
  const maxSaving = useMemo(() => Math.max(0, ...[...attention.values()].map((a) => a.saving?.high ?? 0)), [attention]);
  const attentionOf = (id, status) => attentionText(status, attention.get(id), currency);
  // Outline width (drawn half outside the tile): a saving 4–8, bigger savings thicker; other findings 3.
  const weightOf = (id, status) => (status === 'saving' ? 4 + 4 * ((attention.get(id)?.saving?.high ?? 0) / (maxSaving || 1)) : 3);

  // Back to front, so nearer tiles cover the ones behind them.
  const tiles = useMemo(() => [...layout.tiles].sort((a, b) => a.wx + a.wy - (b.wx + b.wy)), [layout.tiles]);

  // Restart the dots on a new step or Replay; pause and resume with the toolbar or Space.
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || reducedMotion || typeof svg.setCurrentTime !== 'function') return;
    svg.setCurrentTime(0);
  }, [replayKey, activeEdgeIds, reducedMotion]);
  useEffect(() => {
    const svg = svgRef.current;
    if (!svg || typeof svg.pauseAnimations !== 'function') return;
    if (paused || reducedMotion) svg.pauseAnimations();
    else svg.unpauseAnimations();
  }, [paused, reducedMotion, replayKey]);

  // Bring the selected tile, else the step's tiles, into view when the map is bigger than its box (a phone, or zoomed in), and again when the box
  // changes size (fitKey: the page's side column opened or closed).
  useEffect(() => {
    const box = boxRef.current;
    const svg = svgRef.current;
    if (!box || !svg || (box.scrollWidth <= box.clientWidth + 1 && box.scrollHeight <= box.clientHeight + 1)) return;
    const shown = layout.tiles.filter((t) => (selectedId ? t.id === selectedId : activeIds.has(t.id)));
    if (!shown.length) return;
    const boxRect = box.getBoundingClientRect();
    const svgRect = svg.getBoundingClientRect();
    const scale = svgRect.width / layout.viewBox.w;
    const xs = shown.map((t) => t.cx);
    const ys = shown.map((t) => t.cy);
    const midX = ((Math.min(...xs) + Math.max(...xs)) / 2 - layout.viewBox.x) * scale + svgRect.left - boxRect.left + box.scrollLeft;
    const midY = ((Math.min(...ys) + Math.max(...ys)) / 2 - layout.viewBox.y) * scale + svgRect.top - boxRect.top + box.scrollTop;
    box.scrollTo({ left: midX - box.clientWidth / 2, top: midY - box.clientHeight / 2, behavior: reducedMotion ? 'auto' : 'smooth' });
  }, [activeIds, layout, zoom, reducedMotion, fitKey, selectedId]);

  // Drag the grid paper to pan; tiles keep their clicks.
  const onPointerDown = (event) => {
    // Touch and pen scroll the box natively; the mouse drags.
    if (event.pointerType !== 'mouse' || event.button !== 0 || event.target.closest?.('.cr-tile, .cr-tile-labels')) return;
    const box = boxRef.current;
    drag.current = { x: event.clientX, y: event.clientY, left: box.scrollLeft, top: box.scrollTop, id: event.pointerId };
    box.setPointerCapture?.(event.pointerId);
    box.classList.add('is-panning');
  };
  const onPointerMove = (event) => {
    const d = drag.current;
    if (!d || d.id !== event.pointerId) return;
    boxRef.current.scrollLeft = d.left - (event.clientX - d.x);
    boxRef.current.scrollTop = d.top - (event.clientY - d.y);
  };
  const endDrag = (event) => {
    if (!drag.current || drag.current.id !== event.pointerId) return;
    drag.current = null;
    boxRef.current?.classList.remove('is-panning');
  };

  const { x, y, w, h } = layout.viewBox;
  const layerCount = layout.bands.length;
  const svgStyle = { width: `max(${zoom * 100}%, ${Math.round(w * MIN_SCALE * zoom)}px)` };

  return (
    <div
      ref={boxRef}
      className={`cr-canvas cr-by-${colorBy}`}
      onPointerDown={onPointerDown}
      onPointerMove={onPointerMove}
      onPointerUp={endDrag}
      onPointerCancel={endDrag}
    >
      <svg
        ref={svgRef}
        className="cr-svg"
        viewBox={`${x} ${y} ${w} ${h}`}
        style={svgStyle}
        role="group"
        aria-label={`Floor plan: ${review.components?.length ?? 0} components in ${layerCount} areas`}
      >
        <g aria-hidden="true">
          {layout.bands.map((band) => (
            <g key={band.id} className="cr-band" data-kind={band.kind}>
              <polygon points={band.points} />
            </g>
          ))}
          {layout.edges.map((edge) => (
            <path key={edge.id} className={`cr-edge${activeEdgeIds.has(edge.id) ? ' is-active' : ''}${edge.health ? ` is-${edge.health}` : ''}`} d={edge.d} />
          ))}
        </g>
        {tiles.map((tile) => {
          const status = statuses[tile.id] ?? 'ok';
          const dimmed = (findingsOnly && !withFindings.has(tile.id)) || !activeIds.has(tile.id);
          return (
            <Tile
              key={tile.id}
              tile={tile}
              status={status}
              colorBy={colorBy}
              attention={attentionOf(tile.id, status)}
              weight={weightOf(tile.id, status)}
              active={activeIds.has(tile.id)}
              dimmed={dimmed}
              selected={selectedId === tile.id}
              heat={costHeat ? heatOf(tile.component) : null}
              currency={currency}
              onSelect={onSelect}
            />
          );
        })}
        <g aria-hidden="true">
          {layout.bands.map((band) => {
            const text = band.label.toUpperCase();
            const width = text.length * 6.6 + 16;
            return (
              <g key={band.id} className="cr-area-label" data-kind={band.kind}>
                <rect x={band.labelAt.x - 8} y={band.labelAt.y + 6} width={width} height={18} rx={4} />
                <text x={band.labelAt.x} y={band.labelAt.y + 19}>{text}</text>
              </g>
            );
          })}
        </g>
        <g>
          {tiles.map((tile) => (
            <TileLabels
              key={tile.id}
              tile={tile}
              status={statuses[tile.id] ?? 'ok'}
              attention={attentionOf(tile.id, statuses[tile.id] ?? 'ok')}
              currency={currency}
              dimmed={(findingsOnly && !withFindings.has(tile.id)) || !activeIds.has(tile.id)}
              onSelect={onSelect}
            />
          ))}
        </g>
        {showEdgeLabels && (
          <g aria-hidden="true">
            {layout.edges.filter((e) => activeEdgeIds.has(e.id) && e.label).map((edge) => {
              const { x: bx, y: by } = edge.mid;
              const text = shorten(edge.label, 18);
              const width = text.length * 6 + 14;
              return (
                <g key={edge.id} className="cr-edge-label">
                  <rect x={bx - width / 2} y={by - 9} width={width} height={18} rx={9} />
                  <text x={bx} y={by + 4} textAnchor="middle">{text}</text>
                </g>
              );
            })}
          </g>
        )}
        {!reducedMotion && (
          <g key={replayKey} aria-hidden="true" className="cr-dots">
            {layout.edges.filter((e) => activeEdgeIds.has(e.id)).map((edge) => [0, 1].map((k) => (
              <circle key={`${edge.id}-${k}`} r={4.5} className={k ? 'cr-dot is-reply' : 'cr-dot'}>
                <animateMotion dur={`${DOT_SECONDS}s`} begin={`${-k * (DOT_SECONDS / 2)}s`} repeatCount="indefinite" path={edge.d} />
              </circle>
            )))}
          </g>
        )}
      </svg>
    </div>
  );
}

export default CostReviewCanvas;
