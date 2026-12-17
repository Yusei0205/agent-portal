/**
 * Cost reviews, the text side (server/cost-review-spec.ts): no database, no file system.
 *
 *   - validateCostReview keeps known fields, checks every reference, enum and limit, scrubs secrets, and refuses broken
 *     specs with a message for people
 *   - deriveCostReview: totals (with billed spend outside components), capped savings, statuses, assumed count
 *   - costReviewFromReply / composeCostReviewPrompt / costReviewMarkdown
 */

import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  COST_REVIEW_FILE,
  COST_REVIEW_LIMITS,
  CostReviewError,
  LAYERS,
  composeCostReviewPrompt,
  costReviewFromReply,
  costReviewMarkdown,
  deriveCostReview,
  validateCostReview,
  type CostReview,
} from '../server/cost-review-spec.ts';

// ── A review that uses every field ────────────────────────────────────────────

type Any = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any

function fullReview(): Any {
  return {
    version: 1,
    title: 'Loan portal',
    summary: 'Serverless loan portal. **Two** quick wins.',
    stage: 'running',
    region: 'ap-southeast-1',
    pricedAt: '2026-12',
    currency: 'USD',
    dataSources: {
      documents: 3,
      repositories: 2,
      awsAccount: 'partial',
      costExplorer: 'denied',
      notes: ['ce:GetCostAndUsage denied; costs are estimates'],
    },
    assumptions: [
      { id: 'a1', label: 'Loan applications per day', value: '500', source: 'user' },
      { id: 'a2', label: 'Average document size', value: '2 MB', source: 'assumed' },
      { id: 'a3', label: 'Lambda duration', value: '2 s', source: 'measured' },
      { id: 'a4', label: 'Peak multiplier', value: '3', source: 'assumed' },
    ],
    zones: [{ id: 'vpc', name: 'Loan VPC', kind: 'vpc' }],
    components: [
      {
        id: 'c1', name: 'Document processing Lambdas', service: 'lambda', layer: 'compute', kind: 'workload', zone: 'vpc',
        health: { status: 'failed', detail: 'Alarm doc-errors in ALARM' }, count: 12,
        config: '1024 MB, x86, ~2 s avg', evidence: 'code',
        monthlyCost: { low: 40, high: 90, basis: 'estimated' },
        assumptionIds: ['a1', 'a3'],
        sources: [{ kind: 'file', ref: 'infra/lambda.ts:41' }],
      },
      {
        id: 'c2', name: 'NAT Gateway', service: 'nat-gateway', layer: 'network', kind: 'resource', zone: 'vpc',
        health: { status: 'healthy', detail: '' }, count: 1,
        config: '1 AZ', evidence: 'deployed',
        monthlyCost: { low: 100, high: 150, basis: 'billed' },
        assumptionIds: [],
        sources: [{ kind: 'aws', ref: 'ec2 describe-nat-gateways' }],
      },
      {
        id: 'c3', name: 'API Gateway', service: 'apigateway', layer: 'api', kind: 'resource', count: 1,
        config: 'REST', evidence: 'design',
        monthlyCost: { low: 10, high: 20, basis: 'estimated' },
        assumptionIds: ['a2'],
        sources: [{ kind: 'doc', ref: 'docs/md/solution-design.md' }],
      },
    ],
    connections: [
      { from: 'c3', to: 'c1', label: 'invokes', health: 'failed' },
      { from: 'c1', to: 'c2', label: 'egress' },
    ],
    findings: [
      {
        id: 'f1', title: 'Lambdas on x86', category: 'cost', severity: 'low', componentIds: ['c1'],
        saving: { low: 5, high: 15 }, effort: 'S', why: 'Graviton is cheaper.', fix: 'Switch to arm64.',
        sources: [{ kind: 'file', ref: 'infra/lambda.ts:41' }],
      },
      {
        id: 'f2', title: 'NAT Gateway carries S3 traffic', category: 'cost', severity: 'high', componentIds: ['c2'],
        saving: { low: 60, high: 120 }, effort: 'S', why: 'S3 traffic goes through NAT.', fix: 'Add an S3 gateway endpoint.',
        sources: [{ kind: 'cost-explorer', ref: 'last 3 months' }],
      },
      {
        id: 'f3', title: 'Single AZ', category: 'reliability', severity: 'medium', componentIds: ['c2', 'c1'],
        saving: null, effort: 'M', why: 'One AZ outage stops egress.', fix: 'Add a second NAT.',
        sources: [],
      },
    ],
    billedOther: [{ service: 'AWS Support', monthly: 29 }],
    questions: ['Is the 7-year retention a regulatory need?'],
  };
}

function rejects(mutate: (r: Any) => void, pattern: RegExp): void {
  const r = fullReview();
  mutate(r);
  assert.throws(() => validateCostReview(r), (e: unknown) => {
    assert.ok(e instanceof CostReviewError, `expected CostReviewError, got ${String(e)}`);
    assert.match((e as Error).message, pattern);
    return true;
  });
}

describe('validateCostReview', () => {
  it('accepts a full review and drops unknown fields', () => {
    const input = fullReview();
    input.extra = 'x';
    input.components[0].html = '<script>';
    input.findings[0].score = 9;
    input.dataSources.costExplorerCalls = 999;
    input.totals = { monthly: { low: 1, high: 2 } };
    const r = validateCostReview(JSON.stringify(input));
    const expected = fullReview();
    assert.deepEqual(r, expected);
    assert.equal('costExplorerCalls' in r.dataSources, false);
    assert.equal('totals' in r, false);
    // An object works the same as its JSON.
    assert.deepEqual(validateCostReview(fullReview()), expected);
  });

  it('fills defaults for optional fields', () => {
    const r = validateCostReview({ title: 'T', components: [{ name: 'Bucket', monthlyCost: { low: 1, high: 2 } }] });
    assert.equal(r.components[0].id, 'c1');
    assert.equal(r.components[0].layer, 'other');
    assert.equal(r.components[0].count, 1);
    assert.equal(r.components[0].evidence, 'design');
    assert.equal(r.components[0].monthlyCost.basis, 'estimated');
    assert.equal(r.currency, 'USD');
    assert.equal(r.dataSources.awsAccount, 'not-used');
    assert.equal(r.dataSources.costExplorer, 'not-used');
    assert.deepEqual(r.findings, []);
    assert.deepEqual(r.billedOther, []);
    assert.deepEqual(r.zones, []);
    assert.equal(r.components[0].kind, 'resource');
    assert.equal('zone' in r.components[0], false);
    assert.equal('health' in r.components[0], false);
  });

  it('makes a compute component a workload unless it says otherwise', () => {
    const r = validateCostReview({ title: 'T', components: [
      { name: 'Lambdas', layer: 'compute', monthlyCost: { low: 1, high: 2 } },
      { name: 'Batch box', layer: 'data', kind: 'workload', monthlyCost: { low: 1, high: 2 } },
    ] });
    assert.deepEqual(r.components.map((c) => c.kind), ['workload', 'workload']);
  });

  it('rejects a component in an unknown zone, and unknown kinds and health states', () => {
    rejects((r) => { r.components[0].zone = 'nope'; }, /Component 1 sits in "nope", which is not a zone/);
    rejects((r) => { r.zones[0].kind = 'building'; }, /Zone 1 kind must be one of/);
    rejects((r) => { r.components[0].kind = 'server'; }, /Component 1 kind must be one of/);
    rejects((r) => { r.components[0].health.status = 'on fire'; }, /Component 1 health status must be one of/);
    rejects((r) => { r.connections[0].health = 'unknown'; }, /Connection 1 health must be one of: healthy, degraded, failed/);
    rejects((r) => { r.zones.push({ id: 'vpc', name: 'Again' }); }, /zone id "vpc" is used twice/);
    rejects((r) => { r.zones = Array.from({ length: 21 }, (_, i) => ({ id: `z${i}`, name: `Z${i}` })); }, /zones has 21 entries/);
  });

  it('rejects broken references, ids and costs', () => {
    rejects((r) => { r.components[1].id = 'c1'; }, /component id "c1" is used twice/i);
    rejects((r) => { r.connections[0].to = 'c9'; }, /Connection 1 .*"c9".*not a component/);
    rejects((r) => { r.findings[1].componentIds = ['nope']; }, /Finding 2 .*"nope".*not a component/);
    rejects((r) => { r.components[0].assumptionIds = ['a9']; }, /Component 1 .*"a9".*not an assumption/);
    rejects((r) => { r.components[0].monthlyCost = { low: 90, high: 40 }; }, /Component 1 monthly cost.*low.*high/);
    rejects((r) => { r.findings[0].saving = { low: 20, high: 10 }; }, /Finding 1 saving.*low.*high/);
    rejects((r) => { r.components[2].monthlyCost.low = -1; }, /Component 3 monthly cost low/);
    rejects((r) => { r.components[2].monthlyCost.high = Infinity; }, /Component 3 monthly cost high/);
    rejects((r) => { r.components[2].monthlyCost.high = '20'; }, /Component 3 monthly cost high/);
    rejects((r) => { r.billedOther[0].monthly = NaN; }, /Other billed 1 monthly/);
    rejects((r) => { r.components[0].monthlyCost = undefined; }, /Component 1 monthly cost is missing/);
    rejects((r) => { r.components[0].count = 0; }, /Component 1 count must be a whole number from 1/);
  });

  it('caps every dollar amount at USD 1,000,000,000 so sums stay finite', () => {
    rejects((r) => { r.components[0].monthlyCost = { low: 1, high: 1e300 }; }, /Component 1 monthly cost high .*1,000,000,000/);
    rejects((r) => { r.findings[0].saving = { low: 1e10, high: 2e10 }; }, /Finding 1 saving low .*1,000,000,000/);
    rejects((r) => { r.billedOther[0].monthly = 1e9 + 1; }, /Other billed 1 monthly .*1,000,000,000/);
    const r = fullReview();
    r.components = Array.from({ length: COST_REVIEW_LIMITS.components }, (_, i) => ({ id: `c${i}`, name: `C${i}`, monthlyCost: { low: 1e9, high: 1e9 } }));
    r.connections = []; r.findings = []; r.assumptions = [];
    r.billedOther = Array.from({ length: COST_REVIEW_LIMITS.billedOther }, (_, i) => ({ service: `S${i}`, monthly: 1e9 }));
    const d = deriveCostReview(validateCostReview(r));
    assert.ok(Number.isFinite(d.totals.monthly.high), 'the biggest allowed review sums to a finite total');
    assert.equal(d.totals.monthly.high, 1e9 * (COST_REVIEW_LIMITS.components + COST_REVIEW_LIMITS.billedOther));
  });

  it('collapses line breaks in one-line fields so the Markdown export keeps its structure', () => {
    const r = fullReview();
    r.findings[0].title = 'NAT carries\nS3 traffic';
    r.components[0].name = 'API\r\n# Gateway';
    r.assumptions[0].label = 'Users\n## per day';
    r.assumptions[0].value = '2000\n| x |';
    r.dataSources.notes = ['Read the\n- account'];
    r.questions = ['Is the NAT\n\n## needed?'];
    r.billedOther[0].service = 'AWS\nSupport';
    r.findings[0].sources = [{ kind: 'file', ref: 'infra/vpc.ts\n:41' }];
    r.findings[0].why = 'Line one.\n\nLine two.';
    const v = validateCostReview(r);
    assert.equal(v.findings[0].title, 'NAT carries S3 traffic');
    assert.equal(v.components[0].name, 'API # Gateway');
    assert.equal(v.assumptions[0].label, 'Users ## per day');
    assert.equal(v.assumptions[0].value, '2000 | x |');
    assert.deepEqual(v.dataSources.notes, ['Read the - account']);
    assert.deepEqual(v.questions, ['Is the NAT ## needed?']);
    assert.equal(v.billedOther[0].service, 'AWS Support');
    assert.equal((v.findings[0].sources[0] as { ref: string }).ref, 'infra/vpc.ts :41');
    assert.equal(v.findings[0].why, 'Line one.\n\nLine two.', 'Markdown fields keep their lines');
    const md = costReviewMarkdown(deriveCostReview(v), { title: 'T', version: 1, createdAt: '2026-12-09' });
    assert.doesNotMatch(md, /^#+ (Gateway|per day|needed)/m, 'no heading came from a one-line field');
    assert.doesNotMatch(md, /^- account/m);
  });

  it('rejects unknown enum values', () => {
    rejects((r) => { r.components[0].layer = 'database'; }, /Component 1 layer must be one of: edge, api/);
    rejects((r) => { r.findings[0].category = 'style'; }, /Finding 1 category must be one of/);
    rejects((r) => { r.findings[0].severity = 'urgent'; }, /Finding 1 severity must be one of/);
    rejects((r) => { r.findings[0].effort = 'XL'; }, /Finding 1 effort must be one of/);
    rejects((r) => { r.components[0].evidence = 'rumour'; }, /Component 1 evidence must be one of/);
    rejects((r) => { r.assumptions[0].source = 'guess'; }, /Assumption 1 source must be one of/);
    rejects((r) => { r.stage = 'dreaming'; }, /The stage must be one of/);
    rejects((r) => { r.dataSources.awsAccount = 'yes'; }, /The AWS account use must be one of/);
    rejects((r) => { r.components[0].sources[0].kind = 'web'; }, /Component 1 source 1 kind must be one of/);
  });

  it('rejects a saving on a finding that is not about cost', () => {
    rejects((r) => { r.findings[2].saving = { low: 1, high: 2 }; }, /Finding 3 saving is only for cost findings/);
  });

  it('rejects lists over their limits', () => {
    const L = COST_REVIEW_LIMITS;
    const comp = (i: number) => ({ id: `x${i}`, name: `C${i}`, monthlyCost: { low: 0, high: 0 } });
    rejects((r) => { r.components = Array.from({ length: L.components + 1 }, (_, i) => comp(i)); r.connections = []; r.findings = []; }, /The components has 61 entries \(max 60\)/);
    rejects((r) => { r.connections = Array.from({ length: L.connections + 1 }, () => ({ from: 'c1', to: 'c2' })); }, /The connections has 121 entries \(max 120\)/);
    rejects((r) => { r.findings = Array.from({ length: L.findings + 1 }, (_, i) => ({ id: `g${i}`, title: 't', category: 'operations', severity: 'low', effort: 'S' })); }, /The findings has 41 entries \(max 40\)/);
    rejects((r) => { r.assumptions = Array.from({ length: L.assumptions + 1 }, (_, i) => ({ id: `b${i}`, label: 'l', value: 'v', source: 'user' })); r.components.forEach((c: Any) => { c.assumptionIds = []; }); }, /The assumptions has 41 entries \(max 40\)/);
    rejects((r) => { r.components[0].sources = Array.from({ length: L.sources + 1 }, () => ({ kind: 'file', ref: 'a' })); }, /Component 1 sources has 11 entries \(max 10\)/);
    rejects((r) => { r.findings[0].sources = Array.from({ length: L.sources + 1 }, () => ({ kind: 'file', ref: 'a' })); }, /Finding 1 sources has 11 entries \(max 10\)/);
    rejects((r) => { r.summary = 'x'.repeat(L.summaryChars + 1); }, /The summary is too long/);
  });

  it('rejects a review over 300,000 characters', () => {
    assert.equal(COST_REVIEW_LIMITS.jsonChars, 300_000);
    const r = fullReview();
    r.padding = 'x'.repeat(300_001);
    assert.throws(() => validateCostReview(JSON.stringify(r)), (e: unknown) => e instanceof CostReviewError && /The review is too big/.test((e as Error).message));
    assert.throws(() => validateCostReview(r), (e: unknown) => e instanceof CostReviewError && /The review is too big/.test((e as Error).message));
  });

  it('rejects a review without components, and input that is not a review', () => {
    rejects((r) => { r.components = []; r.connections = []; r.findings = []; }, /^The review has no components/);
    assert.throws(() => validateCostReview('{not json'), (e: unknown) => e instanceof CostReviewError && /not valid JSON/.test((e as Error).message));
    assert.throws(() => validateCostReview([1]), (e: unknown) => e instanceof CostReviewError && /The review must be an object/.test((e as Error).message));
    rejects((r) => { delete r.title; }, /The title is missing/);
  });

  it('scrubs secrets in every text field', () => {
    const key = 'AKIAIOSFODNN7EXAMPLE';
    const secret = 'aws_secret_access_key = wJalrXUtnFEMI/K7MDENG/bPxRfiCYEXAMPLEKEY';
    const input = fullReview();
    input.summary = `Found ${key} and ${secret} in the repo.`;
    input.findings[0].fix = `Rotate ${key}; ${secret}`;
    input.assumptions[0].value = `${secret} ${key}`;
    input.questions = [`Who owns ${key}?`];
    const r = validateCostReview(input);
    const out = JSON.stringify(r);
    assert.equal(out.includes(key), false);
    assert.equal(out.includes('wJalrXUtnFEMI'), false);
    assert.match(r.summary, /\[aws key removed\]/);
    assert.match(r.findings[0].fix, /aws_secret_access_key = \[removed\]/);
    assert.match(r.assumptions[0].value, /\[aws key removed\]/);
  });
});

describe('effort on findings', () => {
  const noEffort = (r: Any, i: number) => { delete r.findings[i].effort; };

  it('is optional on a non-cost finding and stays absent', () => {
    const r = fullReview();
    noEffort(r, 2);
    const v = validateCostReview(r);
    assert.equal('effort' in v.findings[2], false);
    const md = costReviewMarkdown(deriveCostReview(v), { title: 'T', version: 1, createdAt: '2026-12-09' });
    assert.match(md, /reliability, severity medium, effort not given\./);
    assert.doesNotMatch(md, /undefined/);
  });

  it('is required on a cost finding, and a given value must be S, M or L on any category', () => {
    rejects((r) => noEffort(r, 0), /Finding 1 effort is missing/);
    rejects((r) => { r.findings[2].effort = 'XL'; }, /Finding 3 effort must be one of/);
  });

  it('reports every problem, grouped, and stays short', () => {
    const r = fullReview();
    r.findings = Array.from({ length: 12 }, (_, i) => ({ id: `g${i}`, title: 't', category: 'cost', severity: 'low', componentIds: ['c1'] }));
    r.findings[3].severity = 'urgent';
    assert.throws(() => validateCostReview(r), (e: unknown) => {
      const m = (e as Error).message;
      assert.match(m, /Findings 1-3, 5-12: effort is missing\./);
      assert.match(m, /Finding 4 severity must be one of/);
      return true;
    });
    r.findings = Array.from({ length: 40 }, (_, i) => ({ id: `g${i}`, title: 't', category: 'cost', severity: 'low', componentIds: [`x${i}`] }));
    r.findings.forEach((f: Any, i: number) => { f.effort = i % 2 ? 'XL' : undefined; });
    assert.throws(() => validateCostReview(r), (e: unknown) => {
      assert.ok((e as Error).message.length < 2500, 'bounded');
      assert.match((e as Error).message, /more problems/);
      return true;
    });
  });

  it('accepts a review shaped like an agent output: cost findings with effort, the rest without', () => {
    const r = fullReview();
    r.findings = [
      ...r.findings.filter((f: Any) => f.category === 'cost'),
      ...['security', 'reliability', 'performance', 'operations'].map((category, i) => ({ id: `n${i}`, title: `Note ${i}`, category, severity: 'medium', componentIds: ['c1'], why: 'w', fix: 'f', sources: [] })),
    ];
    const v = validateCostReview(r);
    assert.equal(v.findings.length, 6);
    assert.ok(v.findings.slice(2).every((f) => f.effort === undefined));
  });
});

describe('deriveCostReview', () => {
  it('adds components and other billed spend, caps savings, sets statuses and counts assumptions', () => {
    const d = deriveCostReview(validateCostReview(fullReview()));
    // components 150–260, plus 29 billed elsewhere on both ends
    assert.deepEqual(d.totals.monthly, { low: 179, high: 289 });
    assert.equal(d.totals.billedOther, 29);
    assert.deepEqual(d.totals.saving, { low: 65, high: 135 });
    assert.deepEqual(d.statuses, { c1: 'saving', c2: 'saving', c3: 'ok' });
    assert.equal(d.assumedCount, 2);
    // spent: the billed NAT Gateway (150) and the 29 billed elsewhere
    assert.equal(d.totals.spent, 179);
    assert.deepEqual(d.health, { failed: 1, degraded: 0, failedConnections: 1 });
    // The review itself is carried over unchanged.
    assert.equal(d.title, 'Loan portal');
    assert.equal(d.components.length, 3);
  });

  it('caps the saving at the monthly total, end by end', () => {
    const r = fullReview();
    r.billedOther = [];
    r.findings[1].saving = { low: 140, high: 300 };
    const d = deriveCostReview(validateCostReview(r));
    assert.deepEqual(d.totals.monthly, { low: 150, high: 260 });
    assert.deepEqual(d.totals.saving, { low: 145, high: 260 });
    r.findings[1].saving = { low: 160, high: 200 };
    assert.deepEqual(deriveCostReview(validateCostReview(r)).totals.saving, { low: 150, high: 215 });
  });

  it('marks a component with only non-cost findings or a zero saving as optimise', () => {
    const r = fullReview();
    r.findings[0].saving = { low: 0, high: 0 };
    r.findings[2].componentIds = ['c3'];
    const d = deriveCostReview(validateCostReview(r));
    assert.deepEqual(d.statuses, { c1: 'optimise', c2: 'saving', c3: 'optimise' });
  });

  it('keeps sums free of floating-point noise', () => {
    const r = fullReview();
    r.components = [
      { id: 'c1', name: 'A', monthlyCost: { low: 0.1, high: 0.1 } },
      { id: 'c2', name: 'B', monthlyCost: { low: 0.2, high: 0.2 } },
    ];
    r.connections = []; r.findings = []; r.billedOther = [];
    r.assumptions = [];
    assert.deepEqual(deriveCostReview(validateCostReview(r)).totals.monthly, { low: 0.3, high: 0.3 });
  });
});

describe('costReviewFromReply', () => {
  it('picks the last json fence and gives null when there is none', () => {
    const reply = 'First:\n```json\n{"title":"old","components":[]}\n```\nThen:\n```json\n{"title":"new","components":[]}\n```\nDone.';
    assert.equal(costReviewFromReply(reply)?.trim(), '{"title":"new","components":[]}');
    assert.equal(costReviewFromReply('no blocks here'), null);
    assert.equal(costReviewFromReply('```bash\nls\n```'), null);
  });

  it('survives a code fence inside a Markdown field', () => {
    const review = fullReview();
    review.findings[1].fix = 'Run:\n```bash\naws ec2 create-vpc-endpoint --service-name com.amazonaws.ap-southeast-1.s3\n```\nThen remove the route.';
    const reply = `The review is written.\n\n\`\`\`json\n${JSON.stringify(review, null, 2)}\n\`\`\`\n\nTotal about $180-290 a month.`;
    const out = costReviewFromReply(reply);
    assert.ok(out, 'no block found');
    assert.deepEqual(JSON.parse(out), review);
    assert.match(validateCostReview(out).findings[1].fix, /```bash/);
  });

  it('takes the last valid json block, and falls back to an earlier one when the last is broken', () => {
    const a = JSON.stringify({ title: 'A', components: [] });
    const b = JSON.stringify({ title: 'B', components: [] });
    const two = `\`\`\`json\n${a}\n\`\`\`\ntext\n\`\`\`json\n${b}\n\`\`\``;
    assert.equal(JSON.parse(costReviewFromReply(two)!).title, 'B');
    const lastBroken = `\`\`\`json\n${a}\n\`\`\`\n\`\`\`json\n{"title": "C", "components": [\n\`\`\``;
    assert.equal(JSON.parse(costReviewFromReply(lastBroken)!).title, 'A');
    const lastNotReview = `\`\`\`json\n${a}\n\`\`\`\n\`\`\`json\n{"ok": true}\n\`\`\``;
    assert.equal(JSON.parse(costReviewFromReply(lastNotReview)!).title, 'A');
  });

  it('gives null when no json block parses to a review', () => {
    assert.equal(costReviewFromReply('```json\n{"title": "X", "components": [\n```\nand ```json\n{"title": "Y"}\n```'), null);
    assert.equal(costReviewFromReply('```json\n["components"]\n```'), null);
    assert.equal(costReviewFromReply('```json\n{"components": []}'), null, 'an unclosed block');
  });

  it('bounds its work on a hostile reply (2,000 markers and fences)', () => {
    const valid = JSON.stringify({ title: 'V', components: [] });
    const hostile = '```json\n{\n```\n'.repeat(2000);
    const notObjects = '```json\nnot json\n```\n'.repeat(2000);
    const t0 = Date.now();
    assert.equal(costReviewFromReply(hostile), null);
    assert.equal(costReviewFromReply(notObjects), null);
    assert.equal(JSON.parse(costReviewFromReply(`${hostile}\`\`\`json\n${valid}\n\`\`\``)!).title, 'V', 'the last block is still found');
    assert.equal(JSON.parse(costReviewFromReply(`\`\`\`json\n${valid}\n\`\`\`\n${notObjects}`)!).title, 'V', 'markers not followed by { cost no parse');
    assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`);
  });
});

describe('composeCostReviewPrompt', () => {
  const base = {
    title: 'Loan portal review',
    repos: [{ name: 'infra', slug: 'infra', default_branch: 'main' }],
    knowledge: true,
    workload: { text: 'About 500 loan applications a day, spikes at month end.', numbers: { users: 2000, requestsPerDay: 50000, peakMultiplier: 3, storageGb: 750, filesPerMonth: 15000, dataTransferGbPerMonth: 120 } },
    region: 'ap-southeast-1',
    useAwsAccount: true,
    allowCostExplorer: true,
  };

  it('carries the workload, numbers, region and the file name', () => {
    const p = composeCostReviewPrompt(base);
    assert.match(p, /About 500 loan applications a day/);
    for (const n of ['2000', '50000', '750', '15000', '120']) assert.ok(p.includes(n), `missing ${n}`);
    assert.match(p, /peak/i);
    assert.ok(p.includes('ap-southeast-1'));
    assert.ok(p.includes(COST_REVIEW_FILE));
    assert.equal(COST_REVIEW_FILE, 'cost-review.json');
    assert.ok(p.includes('repos/infra/'));
    assert.ok(p.includes('docs/md/'));
    assert.ok(p.includes('"monthlyCost"'), 'embeds the format');
  });

  it('asks for AWS and Cost Explorer reads only when chosen', () => {
    const all = composeCostReviewPrompt(base);
    assert.match(all, /get-cost-and-usage/);
    assert.match(all, /at most 20/);
    assert.match(all, /describe/);
    assert.match(all, /list/);

    const noCe = composeCostReviewPrompt({ ...base, allowCostExplorer: false });
    assert.doesNotMatch(noCe, /get-cost-and-usage/);
    assert.doesNotMatch(noCe, /at most 20/);
    assert.match(noCe, /aws \.\.\. describe/);

    const none = composeCostReviewPrompt({ ...base, useAwsAccount: false, allowCostExplorer: false });
    assert.doesNotMatch(none, /get-cost-and-usage/);
    assert.doesNotMatch(none, /at most 20/);
    assert.doesNotMatch(none, /aws \.\.\. describe/);
    assert.match(none, /no AWS account/i);
  });

  it('always asks for assumed labels, no keys and whole-group costs', () => {
    for (const p of [
      composeCostReviewPrompt(base),
      composeCostReviewPrompt({ ...base, repos: [], knowledge: false, workload: { text: '', numbers: {} }, useAwsAccount: false, allowCostExplorer: false }),
    ]) {
      assert.match(p, /"assumed"/);
      assert.match(p, /never write .*keys/i);
      assert.match(p, /monthlyCost.*whole group/i);
      assert.match(p, /no ``` .*inside JSON string values/i);
    }
  });

  it('asks for health checks from the account only when it may read it, and always for zones and kinds', () => {
    const withAws = composeCostReviewPrompt(base);
    assert.match(withAws, /describe-alarms --state-value ALARM/);
    assert.match(withAws, /"health"/);
    const none = composeCostReviewPrompt({ ...base, useAwsAccount: false, allowCostExplorer: false });
    assert.doesNotMatch(none, /describe-alarms/);
    assert.match(none, /leave "health" out/);
    for (const p of [withAws, none]) {
      assert.match(p, /"zones"/);
      assert.match(p, /"kind": "workload" when it runs code/);
    }
  });

  it('says when no workload was given', () => {
    const p = composeCostReviewPrompt({ ...base, workload: { text: '', numbers: {} } });
    assert.match(p, /No workload was given/);
  });
});

describe('costReviewMarkdown', () => {
  const meta = { title: 'Loan portal', version: 3, createdAt: '2026-12-09T10:00:00.000Z' };

  it('renders totals, other billed, findings by saving, assumptions and the estimate note', () => {
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(fullReview())), meta);
    assert.match(md, /^# Loan portal/);
    assert.match(md, /version 3/i);
    assert.match(md, /\$179–\$289 per month/);
    assert.match(md, /Other billed: \$29/);
    assert.match(md, /\$65–\$135 per month/);
    // f2 (saving 120) before f1 (saving 15) before f3 (no saving)
    const i2 = md.indexOf('NAT Gateway carries S3 traffic');
    const i1 = md.indexOf('Lambdas on x86');
    const i3 = md.indexOf('Single AZ');
    assert.ok(i2 > 0 && i2 < i1 && i1 < i3, `order: ${i2} ${i1} ${i3}`);
    assert.match(md, /\| Assumption \| Value \| Source \|/);
    assert.match(md, /\| Average document size \| 2 MB \| assumed \|/);
    assert.match(md, /Is the 7-year retention a regulatory need\?/);
    assert.match(md, /Cost Explorer: denied/);
    assert.ok(md.includes('These are estimates, not a quote.'));
  });

  it('orders findings without savings by severity and leaves out an empty other-billed line', () => {
    const r = fullReview();
    r.billedOther = [];
    r.findings = [
      { id: 'g1', title: 'Low one', category: 'operations', severity: 'low', effort: 'S', componentIds: ['c1'] },
      { id: 'g2', title: 'High one', category: 'security', severity: 'high', effort: 'M', componentIds: ['c1'] },
      { id: 'g3', title: 'Medium one', category: 'performance', severity: 'medium', effort: 'L', componentIds: ['c1'] },
    ];
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(r)), meta);
    assert.doesNotMatch(md, /Other billed/);
    assert.ok(md.indexOf('High one') < md.indexOf('Medium one') && md.indexOf('Medium one') < md.indexOf('Low one'));
  });

  it('lists the recommendations, one line each, ahead of the findings', () => {
    const r = fullReview();
    r.findings = [
      { id: 'g1', title: 'Low one', category: 'operations', severity: 'low', componentIds: ['c1'] },
      { id: 'g2', title: 'High one', category: 'security', severity: 'high', effort: 'M', componentIds: ['c1'] },
      { id: 'g3', title: 'Saves', category: 'cost', severity: 'low', effort: 'L', saving: { low: 5, high: 9 }, componentIds: ['c1'] },
    ];
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(r)), meta);
    const section = md.slice(md.indexOf('## Recommendations'), md.indexOf('## Findings'));
    const lines = section.split('\n').filter((l) => /^\d+\. /.test(l));
    assert.equal(lines.length, 3);
    assert.match(lines[0], /^1\. .*: Saves \(saves \$5–\$9 per month, severity low, effort L\)$/);
    assert.match(lines[1], /^2\. .*: High one \(security, severity high, effort M\)$/);
    assert.match(lines[2], /Low one \(operations, severity low, effort not given\)$/);
  });

  it('escapes table cells', () => {
    const r = fullReview();
    r.assumptions[1].value = 'a | b';
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(r)), meta);
    assert.ok(md.includes('a \\| b'));
  });

  it('shows what was spent, the zone and health of each component, and what failed', () => {
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(fullReview())), meta);
    assert.match(md, /Billed \(spent\): \$179 per month/);
    assert.match(md, /Failed: 1 components, degraded: 0, failed connections: 1/);
    assert.match(md, /\| Document processing Lambdas \| lambda \| workload \| Loan VPC \|.*\| failed \|/);
    assert.match(md, /## Failed and degraded\n\n- Document processing Lambdas: failed\. Alarm doc-errors in ALARM\n- API Gateway → Document processing Lambdas \(invokes\): failed/);
  });

  it('reads a version stored before the floor plan (no zones, kinds or health)', () => {
    const d: Any = deriveCostReview(validateCostReview(fullReview()));
    delete d.zones;
    delete d.health;
    delete d.totals.spent;
    for (const c of d.components) { delete c.kind; delete c.health; delete c.zone; }
    for (const c of d.connections) delete c.health;
    const md = costReviewMarkdown(d as never, meta);
    assert.match(md, /## Components/);
    assert.doesNotMatch(md, /Failed and degraded|Billed \(spent\)/);
  });
});

describe('citations in sources', () => {
  const cites = [
    { kind: 'repo', repo: 'shop', path: 'infra/vpc.ts', lines: [41, 48], commit: 'abc1234' },
    { kind: 'doc', doc: 'design-1a2b3c.md', section: 'Costs' },
    { kind: 'attachment', name: 'notes.txt', lines: [1, 3] },
    { kind: 'run', command: 'aws ec2 describe-nat-gateways' },
  ];

  it('accepts every citation kind next to the legacy shape', () => {
    const r = fullReview();
    r.findings[0].sources = [...cites, { kind: 'file', ref: 'infra/lambda.ts:41' }];
    const v = validateCostReview(r);
    assert.deepEqual(v.findings[0].sources.slice(0, 4), cites);
    assert.deepEqual(v.findings[0].sources[4], { kind: 'file', ref: 'infra/lambda.ts:41' });
  });

  it('drops a person citation and a malformed one with a note instead of failing the review', () => {
    const r = fullReview();
    r.findings[0].sources = [
      { kind: 'person', by: 'me', at: '2026-12-10', statement: 'ok' },
      { kind: 'repo', repo: 'shop', path: 'a', lines: [5, 1], commit: 'abc1234' },
      cites[3],
    ];
    const s = validateCostReview(r).findings[0].sources;
    assert.equal(s.length, 3);
    assert.match((s[0] as { ref: string }).ref, /^ignored citation: person citations are made in the portal/);
    assert.match((s[1] as { ref: string }).ref, /^ignored citation: .*lines/);
    assert.deepEqual(s[2], cites[3]);
  });

  it('scrubs secrets and flattens line breaks in citation fields', () => {
    const r = fullReview();
    r.findings[0].sources = [{ kind: 'run', command: 'curl -H "x: AKIAABCDEFGHIJKLMNOP"\n  --fail' }];
    const c = validateCostReview(r).findings[0].sources[0] as { command: string };
    assert.doesNotMatch(c.command, /AKIAABCDEFGHIJKLMNOP/);
    assert.doesNotMatch(c.command, /\n/);
  });

  it('the prompt asks for commits and shows the citation shapes', () => {
    const p = composeCostReviewPrompt({ title: 'T', repos: [], knowledge: false, workload: { text: '', numbers: {} }, region: 'ap-southeast-1', useAwsAccount: false, allowCostExplorer: false });
    assert.match(p, /git rev-parse HEAD/);
    for (const k of ['"kind":"repo"', '"kind":"doc"', '"kind":"attachment"', '"kind":"run"']) assert.ok(p.includes(k), k);
  });

  it('the Markdown export prints each finding\'s status and reason, and the source', () => {
    const r = fullReview();
    r.findings[1].sources = [cites[0]];
    const md = costReviewMarkdown(deriveCostReview(validateCostReview(r)), {
      title: 'T', version: 1, createdAt: '2026-12-10',
      verification: { f2: { status: 'unsupported', reason: 'The file says nothing about NAT', checkedAt: '', key: '', sources: [] } },
    });
    assert.match(md, /Verification: unsupported\. The file says nothing about NAT/);
    assert.match(md, /Verification: not verified/);
    assert.match(md, /repo shop\/infra\/vpc\.ts:41-48@abc1234/);
  });
});

describe('LAYERS', () => {
  it('keeps the spec order the viewer copies', () => {
    assert.deepEqual([...LAYERS], ['edge', 'api', 'compute', 'data', 'messaging', 'network', 'security', 'observability', 'other']);
    const typed: CostReview['components'][number]['layer'] = LAYERS[0];
    assert.equal(typed, 'edge');
  });
});
