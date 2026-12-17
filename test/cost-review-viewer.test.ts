/**
 * The cost review viewer's pure parts:
 *   web/src/components/costReviewSteps.js  — the walkthrough steps (overview, layers, findings, recap)
 *   web/src/components/costReviewLayout.js — the isometric layout of tiles, layer bands and connections
 *   web/src/components/costReviewFormat.js — money and ranges as the viewer shows them
 *   web/src/components/costReviewAws.js    — whether the form may offer the project's AWS account for the chosen sign-in
 * Checked against the sample review the UI smoke test imports (test/fixtures/cost-review-sample.json).
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { LAYERS as SERVER_LAYERS, deriveCostReview, validateCostReview, orderFindings as serverOrder } from '../server/cost-review-spec.ts';
// @ts-expect-error — plain JS module without type declarations
import { LAYERS, buildSteps, componentAttention, orderFindings, stepRef, traceFrom, troubles } from '../web/src/components/costReviewSteps.js';
// @ts-expect-error — plain JS module without type declarations
import { layoutReview, ISO } from '../web/src/components/costReviewLayout.js';
// @ts-expect-error — plain JS module without type declarations
import { money, formatRange, costExplorerLabel, costLabel, fixExcerpt } from '../web/src/components/costReviewFormat.js';
// @ts-expect-error — plain JS module without type declarations
import { awsAccountBlocker } from '../web/src/components/costReviewAws.js';

interface Step { kind: string; id: string; title: string; componentIds: string[] }
interface Tile { id: string; layer: string; area: string; wx: number; wy: number; cx: number; cy: number }
interface Edge { from: string; to: string; d: string }

const sample = deriveCostReview(validateCostReview(fs.readFileSync(path.join(import.meta.dirname, 'fixtures', 'cost-review-sample.json'), 'utf8')));

describe('cost review viewer: steps', () => {
  it('keeps the layer order of the server', () => {
    assert.deepEqual(LAYERS, [...SERVER_LAYERS]);
  });

  it('goes overview, failed items, the layers with components in order, findings by saving then severity, recap', () => {
    const steps: Step[] = buildSteps(sample);
    assert.deepEqual(steps.map((s) => s.id), [
      'overview', 'health', 'layer:edge', 'layer:api', 'layer:compute', 'layer:data',
      'finding:f2', 'finding:f3', 'finding:f1', 'recap',
    ]);
    assert.deepEqual(steps.map((s) => s.kind), ['overview', 'health', 'layer', 'layer', 'layer', 'layer', 'finding', 'finding', 'finding', 'recap']);
    assert.equal(steps[0].componentIds.length, 6);
    assert.deepEqual(steps[1].componentIds.sort(), ['c2', 'c3', 'c4'], 'the failed and degraded blocks and the ends of failing links');
    assert.deepEqual(steps[4].componentIds, ['c3', 'c4']);
    assert.equal(steps[6].title, 'Textract reads every page twice');
    assert.deepEqual(steps[6].componentIds, ['c4']);
    assert.deepEqual(steps[9].componentIds, ['c4'], 'the recap highlights the components with a saving');
  });

  it('has no failed-items step when nothing failed', () => {
    const healthy = { components: [{ id: 'a', layer: 'api', health: { status: 'healthy' } }, { id: 'b', layer: 'data' }], connections: [{ from: 'a', to: 'b', health: 'healthy' }] };
    assert.deepEqual(buildSteps(healthy).map((s: Step) => s.kind), ['overview', 'layer', 'layer', 'recap']);
  });

  it('lists failed before degraded, and the failing links', () => {
    const t = troubles(sample);
    assert.deepEqual(t.components.map((c: { id: string }) => c.id), ['c3', 'c4']);
    assert.deepEqual(t.connections.map((c: { from: string; to: string }) => `${c.from}>${c.to}`), ['c2>c3', 'c3>c4']);
  });

  it('traces a component upstream and downstream along the connections', () => {
    const ids = (id: string) => [...traceFrom(sample.connections, id)].sort();
    assert.deepEqual(ids('c6'), ['c1', 'c2', 'c3', 'c6'], 'what calls the bucket, not its siblings');
    assert.deepEqual(ids('c3'), ['c1', 'c2', 'c3', 'c4', 'c5', 'c6']);
    assert.deepEqual([...traceFrom([{ from: 'a', to: 'b' }, { from: 'b', to: 'a' }], 'a')].sort(), ['a', 'b'], 'a loop ends');
  });

  it('orders findings as the server export does', () => {
    const findings = [
      { id: 'a', severity: 'low', saving: null },
      { id: 'b', severity: 'high', saving: null },
      { id: 'c', severity: 'low', saving: { low: 1, high: 50 } },
      { id: 'd', severity: 'medium', saving: { low: 1, high: 500 } },
      { id: 'e', severity: 'medium', saving: null },
    ];
    const ours = orderFindings(findings).map((f: { id: string }) => f.id);
    assert.deepEqual(ours, ['d', 'c', 'b', 'e', 'a']);
    assert.deepEqual(ours, serverOrder(findings as never).map((f) => f.id));
  });

  it('ranks recommendations: saving, then severity, then effort with a missing effort last', () => {
    const findings = [
      { id: 'a', severity: 'low', saving: null, effort: 'S' },
      { id: 'b', severity: 'high', saving: null },
      { id: 'c', severity: 'high', saving: null, effort: 'L' },
      { id: 'd', severity: 'high', saving: null, effort: 'S' },
      { id: 'e', severity: 'medium', saving: { low: 1, high: 50 }, effort: 'L' },
      { id: 'f', severity: 'low', saving: { low: 1, high: 50 }, effort: 'S' },
    ];
    const ours = orderFindings(findings).map((f: { id: string }) => f.id);
    assert.deepEqual(ours, ['e', 'f', 'd', 'c', 'b', 'a']);
    assert.deepEqual(ours, serverOrder(findings as never).map((f) => f.id));
  });

  it('sums a component\'s findings for its map label', () => {
    const a = componentAttention([
      { componentIds: ['x'], severity: 'low', saving: { low: 1, high: 10 } },
      { componentIds: ['x', 'y'], severity: 'high', saving: { low: 2, high: 20 } },
      { componentIds: ['y'], severity: 'medium', saving: null },
    ]);
    assert.deepEqual(a.get('x'), { count: 2, severity: 'high', saving: { low: 3, high: 30 } });
    assert.deepEqual(a.get('y'), { count: 2, severity: 'high', saving: { low: 2, high: 20 } });
    assert.equal(a.get('z'), undefined);
  });

  it('cuts a fix down to its first sentence as plain text', () => {
    assert.equal(fixExcerpt('Add an **SQS** queue. Then alarm on `depth`.'), 'Add an SQS queue.');
    assert.equal(fixExcerpt('See [the docs](http://x.test) first'), 'See the docs first');
    assert.equal(fixExcerpt('a'.repeat(200), 20).length, 20);
    assert.equal(fixExcerpt(undefined), '');
    assert.equal(fixExcerpt('Index my_table when latency > 200ms. Done.'), 'Index my_table when latency > 200ms.');
    assert.equal(fixExcerpt('Index my_table and other_table now.'), 'Index my_table and other_table now.');
    assert.equal(fixExcerpt('Use my_table_name for latency > 200ms.'), 'Use my_table_name for latency > 200ms.');
    assert.equal(fixExcerpt('## Fix\n> Use *less* memory.'), 'Fix Use less memory.');
  });

  it('copes with an empty or missing review', () => {
    assert.deepEqual(troubles(null), { components: [], connections: [] });
    assert.deepEqual(buildSteps(null).map((s: Step) => s.kind), ['overview', 'recap']);
    assert.deepEqual(buildSteps({ components: [{ id: 'x', layer: 'nonsense' }] }).map((s: Step) => s.id), ['overview', 'layer:other', 'recap']);
  });

  it('names what a step points at', () => {
    assert.equal(stepRef({ id: 'finding:f2' }), 'f2');
    assert.equal(stepRef({ id: 'layer:data' }), 'data');
    assert.equal(stepRef({ id: 'overview' }), '');
  });
});

describe('cost review viewer: layout', () => {
  it('draws the zones as floor areas, the layers as columns inside them, and keeps every block inside the view box', () => {
    const { tiles, bands, edges, viewBox } = layoutReview(sample) as { tiles: Tile[]; bands: { id: string; label: string }[]; edges: (Edge & { health: string })[]; viewBox: { x: number; y: number; w: number; h: number } };
    assert.equal(tiles.length, 6);
    assert.deepEqual(bands.map((b) => b.label), ['Outside any zone', 'VPC · Loan VPC', 'Region · Managed services']);
    assert.deepEqual(tiles.filter((t) => t.area === 'managed').map((t) => t.id).sort(), ['c2', 'c4', 'c5', 'c6']);
    const columnOf = (id: string) => tiles.find((t) => t.id === id)!.wx;
    assert.ok(columnOf('c1') < columnOf('c3') && columnOf('c3') < columnOf('c2'), 'areas left to right in zone order');
    assert.ok(columnOf('c2') < columnOf('c4') && columnOf('c4') < columnOf('c5'), 'layers left to right inside an area');
    assert.equal(columnOf('c5'), columnOf('c6'), 'components of a layer share a column');
    assert.equal(edges.length, 5);
    assert.deepEqual(edges.map((e) => e.health), ['', 'failed', 'degraded', '', '']);
    for (const t of tiles) {
      assert.ok(t.cx - ISO.tile * ISO.ux >= viewBox.x && t.cx + ISO.tile * ISO.ux <= viewBox.x + viewBox.w, `${t.id} fits across`);
      assert.ok(t.cy - ISO.tile * ISO.uy >= viewBox.y && t.cy + ISO.tile * ISO.uy <= viewBox.y + viewBox.h, `${t.id} fits down`);
    }
  });

  it('falls back to one area per layer when the review names no zones', () => {
    const { bands } = layoutReview({ ...sample, zones: [] }) as { bands: { id: string }[] };
    assert.deepEqual(bands.map((b) => b.id), ['edge', 'api', 'compute', 'data']);
  });

  it('wraps a crowded layer into more columns and leaves no two tiles on one spot', () => {
    const components = Array.from({ length: 60 }, (_, i) => ({ id: `c${i}`, layer: LAYERS[i % 3], monthlyCost: { low: 1, high: 2 } }));
    const { tiles } = layoutReview({ components, connections: [] }) as { tiles: Tile[] };
    assert.equal(tiles.length, 60);
    assert.equal(new Set(tiles.map((t) => `${t.wx},${t.wy}`)).size, 60);
    assert.equal(new Set(tiles.filter((t) => t.layer === 'edge').map((t) => t.wx)).size, Math.ceil(20 / ISO.rowsPerColumn));
  });

  it('skips connections to unknown or the same component', () => {
    const components = [{ id: 'a', layer: 'api' }, { id: 'b', layer: 'data' }];
    const { edges } = layoutReview({ components, connections: [{ from: 'a', to: 'b' }, { from: 'a', to: 'a' }, { from: 'a', to: 'zz' }] }) as { edges: Edge[] };
    assert.equal(edges.length, 1);
    assert.match(edges[0].d, /^M[-\d.]+,[-\d.]+ L[-\d.]+,[-\d.]+ L[-\d.]+,[-\d.]+$/);
  });
});

describe('cost review viewer: money', () => {
  it('shows ranges in whole units and large amounts in thousands', () => {
    assert.equal(formatRange(sample.totals.monthly, 'USD'), '$291–$554');
    assert.equal(formatRange({ low: 40, high: 40 }, 'USD'), '$40');
    assert.equal(money(12_500, 'USD'), '$12.5k');
    assert.equal(money(1234, 'SGD'), '1,234 SGD');
    assert.equal(formatRange(null), 'n/a');
  });

  it('labels billed cost as spent and the rest as an estimate', () => {
    assert.equal(costLabel({ monthlyCost: { low: 42, high: 42, basis: 'billed' } }), '$42/mo spent');
    assert.equal(costLabel({ monthlyCost: { low: 40, high: 90, basis: 'estimated' } }), '~$40–$90/mo');
  });

  it('says what Cost Explorer means for the numbers', () => {
    assert.equal(costExplorerLabel('denied'), 'Cost Explorer: denied → estimates');
    assert.equal(costExplorerLabel('used'), 'Cost Explorer: used → billed costs');
  });
});

describe('cost review form: the AWS account checkbox', () => {
  const meta = { hasAwsAccount: true, cloudAvailable: false, awsEngines: ['claude-code', 'kiro'] };
  it('follows the sign-in picked in the form, not the default AI', () => {
    assert.equal(awsAccountBlocker(meta, 'claude-code'), null, 'Claude in the cloud gets the keys although the default does not');
    assert.equal(awsAccountBlocker(meta, 'kiro'), null);
    assert.match(awsAccountBlocker({ ...meta, cloudAvailable: true }, 'codex'), /Claude or Kiro/, 'Codex never gets the keys');
    assert.match(awsAccountBlocker({ ...meta, cloudAvailable: true }, 'cursor'), /Claude or Kiro/);
    assert.match(awsAccountBlocker({ ...meta, awsEngines: [] }, 'claude-code'), /Claude or Kiro/, 'Claude on this machine does not either');
  });
  it('falls back to the default AI when no sign-in is chosen, and needs a project account', () => {
    assert.equal(awsAccountBlocker({ ...meta, cloudAvailable: true }, undefined), null);
    assert.match(awsAccountBlocker(meta, undefined), /default sign-in/);
    assert.match(awsAccountBlocker({ ...meta, hasAwsAccount: false }, 'claude-code'), /no default AWS account/);
  });
});
