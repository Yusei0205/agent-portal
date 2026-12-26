/**
 * Cost & architecture reviews, the text side: the structured spec an agent writes (cost-review.json), the checks it must
 * pass before it is stored, what the server derives from it, what the agent is asked, and the Markdown export. Nothing here
 * touches the database or the file system.
 *
 * A review lists a solution's AWS components with a monthly cost range each, how they connect, the assumptions behind the
 * numbers and findings (cost, reliability, security, performance, operations). The agent writes data, never HTML: the portal
 * draws it with its own viewer. Totals, statuses and the assumed count are derived here, never taken from the agent.
 */
import { redactSecrets } from './agentcore-memory.ts';
import type { PromptRepo } from './diagram-text.ts';
import { parseCitation, type Citation } from './evidence.ts';
import type { Verification } from './evidence-verify.ts';

export const COST_REVIEW_FILE = 'cost-review.json';

export const COST_REVIEW_LIMITS = {
  /** The whole spec as JSON. Kept well under a DynamoDB item (400 KB). */
  jsonChars: 300_000,
  nameChars: 120,
  titleChars: 120,
  workloadChars: 4000,
  summaryChars: 20_000,
  repos: 8,
  docs: 20,
  components: 60,
  connections: 120,
  findings: 40,
  assumptions: 40,
  sources: 10,
  billedOther: 40,
  zones: 20,
  notes: 20,
  questions: 30,
  idChars: 80,
  shortChars: 300,
  textChars: 4000,
  /** The most items one component may stand for (`count`). */
  count: 100_000,
};

/** In the order the viewer draws them (web/src/components/CostReviewViewer.jsx keeps a copy). */
export const LAYERS = ['edge', 'api', 'compute', 'data', 'messaging', 'network', 'security', 'observability', 'other'] as const;
export const CATEGORIES = ['cost', 'reliability', 'security', 'performance', 'operations'] as const;
export const SEVERITIES = ['high', 'medium', 'low'] as const;
export const EFFORTS = ['S', 'M', 'L'] as const;
export const EVIDENCE = ['design', 'code', 'deployed', 'billed'] as const;
export const ASSUMPTION_SOURCES = ['user', 'assumed', 'measured'] as const;
export const STAGES = ['design', 'building', 'running'] as const;
export const COST_BASES = ['estimated', 'billed'] as const;
export const SOURCE_KINDS = ['doc', 'file', 'aws', 'cost-explorer'] as const;
export const AWS_ACCOUNT_USES = ['used', 'denied', 'partial', 'not-used'] as const;
export const COST_EXPLORER_USES = ['used', 'denied', 'not-used'] as const;
export const HEALTH = ['healthy', 'degraded', 'failed', 'unknown'] as const;
export const COMPONENT_KINDS = ['workload', 'resource'] as const;
export const ZONE_KINDS = ['account', 'region', 'vpc', 'az', 'subnet', 'group'] as const;

export type Range = { low: number; high: number };
/** The legacy `{kind, ref}` text shape (counts as "no citation") or a citation the portal can open and check. */
export type CostReviewSource = { kind: (typeof SOURCE_KINDS)[number]; ref: string } | Citation;

/** What a person reads for a source. */
export function sourceLabel(s: CostReviewSource): string {
  if ('ref' in s) return `${s.kind} ${s.ref}`;
  switch (s.kind) {
    case 'repo': return `repo ${s.repo}/${s.path}:${s.lines[0]}-${s.lines[1]}@${s.commit.slice(0, 7)}`;
    case 'doc': return `doc ${s.doc}#${s.section}`;
    case 'attachment': return `attachment ${s.name}:${s.lines[0]}-${s.lines[1]}`;
    case 'run': return `run ${s.command}`;
    default: return `person ${s.by}`;
  }
}
export interface CostReviewAssumption { id: string; label: string; value: string; source: (typeof ASSUMPTION_SOURCES)[number] }
export type Health = (typeof HEALTH)[number];
export interface CostReviewZone { id: string; name: string; kind: (typeof ZONE_KINDS)[number] }
export interface CostReviewComponent {
  id: string;
  name: string;
  service: string;
  layer: (typeof LAYERS)[number];
  /** Workloads run the solution's code (functions, containers, instances); resources hold or carry data. */
  kind: (typeof COMPONENT_KINDS)[number];
  /** The zone (VPC, subnet, account...) it sits in on the floor plan. */
  zone?: string;
  health?: { status: Health; detail: string };
  count: number;
  config: string;
  evidence: (typeof EVIDENCE)[number];
  /** For the whole group (all `count` items). */
  monthlyCost: Range & { basis: (typeof COST_BASES)[number] };
  assumptionIds: string[];
  sources: CostReviewSource[];
}
export interface CostReviewConnection { from: string; to: string; label: string; health?: Exclude<Health, 'unknown'> }
export interface CostReviewFinding {
  id: string;
  title: string;
  category: (typeof CATEGORIES)[number];
  severity: (typeof SEVERITIES)[number];
  componentIds: string[];
  /** Monthly; cost findings only. */
  saving: Range | null;
  /** Required for cost findings; other categories may leave it out (never defaulted). */
  effort?: (typeof EFFORTS)[number];
  why: string;
  fix: string;
  sources: CostReviewSource[];
}
export interface CostReview {
  version: 1;
  title: string;
  summary: string;
  stage: (typeof STAGES)[number];
  region: string;
  pricedAt: string;
  currency: string;
  zones: CostReviewZone[];
  dataSources: {
    documents: number;
    repositories: number;
    awsAccount: (typeof AWS_ACCOUNT_USES)[number];
    costExplorer: (typeof COST_EXPLORER_USES)[number];
    notes: string[];
    /** Counted by the server from the session's tool events; dropped when the agent writes it. */
    costExplorerCalls?: number;
  };
  assumptions: CostReviewAssumption[];
  components: CostReviewComponent[];
  connections: CostReviewConnection[];
  findings: CostReviewFinding[];
  /** Billed spend not attributed to a component (Support, tax, unmodelled services). */
  billedOther: { service: string; monthly: number }[];
  questions: string[];
}

export type ComponentStatus = 'ok' | 'optimise' | 'saving';
export type DerivedCostReview = CostReview & {
  /** spent: billed components plus billedOther, what the account was actually charged. */
  totals: { monthly: Range; saving: Range; billedOther: number; spent: number };
  health: { failed: number; degraded: number; failedConnections: number };
  statuses: Record<string, ComponentStatus>;
  assumedCount: number;
};

/** The spec could not be stored; the message says why and is fit for the person who asked for it. */
export class CostReviewError extends Error {}

// ── Reading untrusted input ───────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function text(v: unknown, where: string, max: number, required = false): string {
  if (v === undefined || v === null) {
    if (required) throw new CostReviewError(`${where} is missing.`);
    return '';
  }
  if (typeof v !== 'string') throw new CostReviewError(`${where} must be text.`);
  const s = v.replace(/\r\n?/g, '\n').trim();
  if (required && !s) throw new CostReviewError(`${where} is empty.`);
  if (s.length > max) throw new CostReviewError(`${where} is too long (${s.length} characters; max ${max}).`);
  return redactSecrets(s);
}

/** Text shown on one line (a title, a name, a table cell, a list item): line breaks become spaces. */
function line(v: unknown, where: string, max: number, required = false): string {
  return text(v, where, max, required).replace(/\s*\n\s*/g, ' ');
}

function list(v: unknown, where: string, max: number): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new CostReviewError(`${where} must be a list.`);
  if (v.length > max) throw new CostReviewError(`${where} has ${v.length} entries (max ${max}).`);
  return v;
}

function strings(v: unknown, where: string, max: number, chars: number): string[] {
  return list(v, `${where}s`, max).map((x, i) => line(x, `${where} ${i + 1}`, chars)).filter(Boolean);
}

function obj(v: unknown, where: string): Obj {
  if (!isObj(v)) throw new CostReviewError(`${where} must be an object.`);
  return v;
}

/** An id the viewer can use as a key and other entries can point at. */
function ident(v: unknown, where: string, fallback: string): string {
  const s = text(v, where, COST_REVIEW_LIMITS.idChars) || fallback;
  if (!/^[A-Za-z0-9_.-]+$/.test(s)) throw new CostReviewError(`${where} may only hold letters, digits, ".", "_" and "-".`);
  return s;
}

function oneOf<T extends string>(v: unknown, where: string, values: readonly T[], fallback?: T): T {
  const s = text(v, where, 40);
  if (!s && fallback !== undefined) return fallback;
  if (!s) throw new CostReviewError(`${where} is missing.`);
  if (!(values as readonly string[]).includes(s)) throw new CostReviewError(`${where} must be one of: ${values.join(', ')}.`);
  return s as T;
}

/** The most one dollar amount may be, so every sum of them stays a finite number. */
export const MAX_MONEY = 1_000_000_000;

/** A dollar amount: a finite number from 0 to MAX_MONEY. */
function money(v: unknown, where: string): number {
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0) throw new CostReviewError(`${where} must be a number of 0 or more.`);
  if (v > MAX_MONEY) throw new CostReviewError(`${where} (${v}) is above the most a review takes, USD 1,000,000,000 a month. Check the figure.`);
  return v;
}

function whole(v: unknown, where: string, max: number, fallback: number, min = 0): number {
  if (v === undefined || v === null) return fallback;
  if (typeof v !== 'number' || !Number.isInteger(v) || v < min || v > max) throw new CostReviewError(`${where} must be a whole number from ${min} to ${max}.`);
  return v;
}

function range(v: unknown, where: string): Range {
  if (v === undefined || v === null) throw new CostReviewError(`${where} is missing.`);
  const o = obj(v, where);
  const low = money(o.low, `${where} low`);
  const high = money(o.high, `${where} high`);
  if (low > high) throw new CostReviewError(`${where} low (${low}) is above its high (${high}).`);
  return { low, high };
}

/**
 * A citation, with its text fields cleaned like any one-line field. One the portal cannot use (malformed, or a `person`
 * citation, which only the portal UI makes) must not cost the whole review: it becomes a legacy text source whose
 * ref says why it was ignored, and the finding then counts as "no citation" (see verifyVersion in cost-reviews.ts).
 */
export const IGNORED_CITATION = 'ignored citation: ';
function citation(o: Record<string, unknown>, where: string): CostReviewSource {
  try {
    const c = parseCitation(o, where) as Record<string, unknown>;
    for (const k of ['repo', 'path', 'doc', 'section', 'name', 'command']) {
      if (typeof c[k] === 'string') c[k] = line(c[k], `${where} ${k}`, COST_REVIEW_LIMITS.shortChars, true);
    }
    return c as Citation;
  } catch (e) {
    const why = o.kind === 'person' ? 'person citations are made in the portal' : String((e as Error).message);
    return { kind: 'file', ref: `${IGNORED_CITATION}${why}`.replace(/\s*\n\s*/g, ' ').slice(0, 250) };
  }
}

function sources(v: unknown, where: string): CostReviewSource[] {
  return list(v, `${where} sources`, COST_REVIEW_LIMITS.sources).map((s, i) => {
    const o = obj(s, `${where} source ${i + 1}`);
    if (typeof o.ref !== 'string' && ['repo', 'doc', 'attachment', 'run', 'person'].includes(String(o.kind))) {
      return citation(o, `${where} source ${i + 1}`);
    }
    return {
      kind: oneOf(o.kind, `${where} source ${i + 1} kind`, SOURCE_KINDS),
      ref: line(o.ref, `${where} source ${i + 1} ref`, COST_REVIEW_LIMITS.shortChars, true),
    };
  });
}

function unique(ids: string[], where: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new CostReviewError(`${where} "${id}" is used twice.`);
    seen.add(id);
  }
}

const KIND_PLURAL: Record<string, string> = { Finding: 'Findings', Component: 'Components', Connection: 'Connections', Assumption: 'Assumptions' };
const MAX_PROBLEM_LINES = 10;

/** Runs `fn` on every entry and keeps going after a problem, so the person sees all of them at once. */
function each<T, R>(items: T[], errors: string[], fn: (item: T, i: number) => R): R[] {
  const out: R[] = [];
  items.forEach((item, i) => {
    try { out.push(fn(item, i)); } catch (e) {
      if (!(e instanceof CostReviewError)) throw e;
      errors.push(e.message);
    }
  });
  return out;
}

/** Same problem on several entries becomes one line ("Findings 9-17: effort is missing."); the whole message stays short. */
function problemMessage(errors: string[]): string {
  const groups = new Map<string, { kind: string; nums: number[]; first: string }>();
  for (const m of errors) {
    const hit = /^(Finding|Component|Connection|Assumption) (\d+) (.*)$/s.exec(m);
    const key = hit ? `${hit[1]} ${hit[3]}` : m;
    const g = groups.get(key) ?? { kind: hit?.[1] ?? '', nums: [], first: m };
    if (hit) g.nums.push(Number(hit[2]));
    groups.set(key, g);
  }
  const lines = [...groups.entries()].map(([key, g]) => {
    if (g.nums.length < 2) return g.first.slice(0, 300);
    const runs: string[] = [];
    for (let i = 0; i < g.nums.length; ) {
      let j = i;
      while (j + 1 < g.nums.length && g.nums[j + 1] === g.nums[j] + 1) j++;
      runs.push(j > i ? `${g.nums[i]}-${g.nums[j]}` : String(g.nums[i]));
      i = j + 1;
    }
    return `${KIND_PLURAL[g.kind]} ${runs.join(', ')}: ${key.slice(g.kind.length + 1, 300)}`;
  });
  const shown = lines.slice(0, MAX_PROBLEM_LINES).join(' ');
  return lines.length > MAX_PROBLEM_LINES ? `${shown} And ${lines.length - MAX_PROBLEM_LINES} more problems.` : shown;
}

function throwProblems(errors: string[]): void {
  if (errors.length) throw new CostReviewError(problemMessage(errors));
}

/**
 * Check an agent's review and return a clean copy: known fields only, trimmed and secret-scrubbed text, every reference
 * resolved. Throws CostReviewError with a message for the person.
 */
export function validateCostReview(input: unknown): CostReview {
  const L = COST_REVIEW_LIMITS;
  let raw = input;
  if (typeof raw === 'string') {
    if (raw.length > L.jsonChars) throw new CostReviewError(`The review is too big (${raw.length} characters; max ${L.jsonChars}).`);
    try { raw = JSON.parse(raw); } catch (e) { throw new CostReviewError(`The review is not valid JSON: ${String((e as Error).message).slice(0, 200)}`); }
  } else if ((JSON.stringify(raw ?? null) ?? '').length > L.jsonChars) {
    throw new CostReviewError(`The review is too big (max ${L.jsonChars} characters).`);
  }
  const r = obj(raw, 'The review');

  const title = text(r.title, 'The title', L.titleChars, true);
  const summary = text(r.summary, 'The summary', L.summaryChars);
  const stage = oneOf(r.stage, 'The stage', STAGES, 'design');
  const region = text(r.region, 'The region', 40);
  const pricedAt = text(r.pricedAt, 'The price month', 40);
  const currency = text(r.currency, 'The currency', 10) || 'USD';

  const ds = obj(r.dataSources ?? {}, 'The data sources');
  const dataSources: CostReview['dataSources'] = {
    documents: whole(ds.documents, 'The number of documents', 10_000, 0),
    repositories: whole(ds.repositories, 'The number of repositories', 10_000, 0),
    awsAccount: oneOf(ds.awsAccount, 'The AWS account use', AWS_ACCOUNT_USES, 'not-used'),
    costExplorer: oneOf(ds.costExplorer, 'The Cost Explorer use', COST_EXPLORER_USES, 'not-used'),
    notes: strings(ds.notes, 'Data source note', L.notes, L.shortChars),
  };

  const errors: string[] = [];
  const zones: CostReviewZone[] = each(list(r.zones, 'The zones', L.zones), errors, (z, i) => {
    const o = obj(z, `Zone ${i + 1}`);
    return {
      id: ident(o.id, `Zone ${i + 1} id`, `z${i + 1}`),
      name: line(o.name, `Zone ${i + 1} name`, L.shortChars, true),
      kind: oneOf(o.kind, `Zone ${i + 1} kind`, ZONE_KINDS, 'group'),
    };
  });
  throwProblems(errors);
  unique(zones.map((z) => z.id), 'The zone id');
  const zoneIds = new Set(zones.map((z) => z.id));

  const assumptions: CostReviewAssumption[] = each(list(r.assumptions, 'The assumptions', L.assumptions), errors, (a, i) => {
    const o = obj(a, `Assumption ${i + 1}`);
    return {
      id: ident(o.id, `Assumption ${i + 1} id`, `a${i + 1}`),
      label: line(o.label, `Assumption ${i + 1} label`, L.shortChars, true),
      value: line(o.value, `Assumption ${i + 1} value`, L.shortChars, true),
      source: oneOf(o.source, `Assumption ${i + 1} source`, ASSUMPTION_SOURCES, 'assumed'),
    };
  });
  throwProblems(errors);
  unique(assumptions.map((a) => a.id), 'The assumption id');
  const assumptionIds = new Set(assumptions.map((a) => a.id));

  const components: CostReviewComponent[] = each(list(r.components, 'The components', L.components), errors, (c, i) => {
    const where = `Component ${i + 1}`;
    const o = obj(c, where);
    const cost = range(o.monthlyCost, `${where} monthly cost`);
    const ids = strings(o.assumptionIds, `${where} assumption`, L.assumptions, L.idChars);
    for (const id of ids) {
      if (!assumptionIds.has(id)) throw new CostReviewError(`${where} names "${id}", which is not an assumption.`);
    }
    const layer = oneOf(o.layer, `${where} layer`, LAYERS, 'other');
    const zone = text(o.zone, `${where} zone`, L.idChars);
    if (zone && !zoneIds.has(zone)) throw new CostReviewError(`${where} sits in "${zone}", which is not a zone.`);
    let health: CostReviewComponent['health'];
    if (o.health !== undefined && o.health !== null) {
      const h = obj(o.health, `${where} health`);
      health = { status: oneOf(h.status, `${where} health status`, HEALTH, 'unknown'), detail: text(h.detail, `${where} health detail`, L.shortChars) };
    }
    return {
      id: ident(o.id, `${where} id`, `c${i + 1}`),
      name: line(o.name, `${where} name`, L.shortChars, true),
      service: line(o.service, `${where} service`, L.shortChars),
      layer,
      kind: oneOf(o.kind, `${where} kind`, COMPONENT_KINDS, layer === 'compute' ? 'workload' : 'resource'),
      ...(zone ? { zone } : {}),
      ...(health ? { health } : {}),
      count: whole(o.count, `${where} count`, L.count, 1, 1),
      config: text(o.config, `${where} config`, L.shortChars),
      evidence: oneOf(o.evidence, `${where} evidence`, EVIDENCE, 'design'),
      monthlyCost: { ...cost, basis: oneOf((o.monthlyCost as Obj).basis, `${where} monthly cost basis`, COST_BASES, 'estimated') },
      assumptionIds: ids,
      sources: sources(o.sources, where),
    };
  });
  throwProblems(errors);
  if (!components.length) throw new CostReviewError('The review has no components: list at least one AWS service or part of the solution.');
  unique(components.map((c) => c.id), 'The component id');
  const componentIds = new Set(components.map((c) => c.id));

  const connections: CostReviewConnection[] = each(list(r.connections, 'The connections', L.connections), errors, (c, i) => {
    const where = `Connection ${i + 1}`;
    const o = obj(c, where);
    const from = text(o.from, `${where} from`, L.idChars, true);
    const to = text(o.to, `${where} to`, L.idChars, true);
    for (const id of [from, to]) {
      if (!componentIds.has(id)) throw new CostReviewError(`${where} points to "${id}", which is not a component.`);
    }
    const health = o.health === undefined || o.health === null ? undefined : oneOf(o.health, `${where} health`, ['healthy', 'degraded', 'failed'] as const);
    return { from, to, label: text(o.label, `${where} label`, L.shortChars), ...(health ? { health } : {}) };
  });

  const findings: CostReviewFinding[] = each(list(r.findings, 'The findings', L.findings), errors, (f, i) => {
    const where = `Finding ${i + 1}`;
    const o = obj(f, where);
    const category = oneOf(o.category, `${where} category`, CATEGORIES);
    const ids = strings(o.componentIds, `${where} component`, L.components, L.idChars);
    for (const id of ids) {
      if (!componentIds.has(id)) throw new CostReviewError(`${where} names "${id}", which is not a component.`);
    }
    let saving: Range | null = null;
    if (o.saving !== undefined && o.saving !== null) {
      if (category !== 'cost') throw new CostReviewError(`${where} saving is only for cost findings (this one is ${category}).`);
      saving = range(o.saving, `${where} saving`);
    }
    return {
      id: ident(o.id, `${where} id`, `f${i + 1}`),
      title: line(o.title, `${where} title`, L.shortChars, true),
      category,
      severity: oneOf(o.severity, `${where} severity`, SEVERITIES),
      componentIds: ids,
      saving,
      // Only cost findings must have an effort; for the rest a missing one stays missing.
      ...(category !== 'cost' && !text(o.effort, `${where} effort`, 40) ? {} : { effort: oneOf(o.effort, `${where} effort`, EFFORTS) }),
      why: text(o.why, `${where} why`, L.textChars),
      fix: text(o.fix, `${where} fix`, L.textChars),
      sources: sources(o.sources, where),
    };
  });
  throwProblems(errors);
  unique(findings.map((f) => f.id), 'The finding id');

  const billedOther = list(r.billedOther, 'The other billed spend', L.billedOther).map((b, i) => {
    const o = obj(b, `Other billed ${i + 1}`);
    return {
      service: line(o.service, `Other billed ${i + 1} service`, L.shortChars, true),
      monthly: money(o.monthly, `Other billed ${i + 1} monthly`),
    };
  });

  const questions = strings(r.questions, 'Question', L.questions, L.textChars);

  return { version: 1, title, summary, stage, region, pricedAt, currency, zones, dataSources, assumptions, components, connections, findings, billedOther, questions };
}

// ── Derived by the server ─────────────────────────────────────────────────────

/** Sums to the cent, so 0.1 + 0.2 shows as 0.3. */
function cents(n: number): number {
  return Math.round(n * 100) / 100;
}

/** Totals, statuses and the assumed count: derived here, never taken from the agent. */
export function deriveCostReview(r: CostReview): DerivedCostReview {
  const billedOther = cents(r.billedOther.reduce((s, b) => s + b.monthly, 0));
  const monthly = {
    low: cents(r.components.reduce((s, c) => s + c.monthlyCost.low, 0) + billedOther),
    high: cents(r.components.reduce((s, c) => s + c.monthlyCost.high, 0) + billedOther),
  };
  const costFindings = r.findings.filter((f) => f.category === 'cost' && f.saving);
  const saving = {
    low: Math.min(monthly.low, cents(costFindings.reduce((s, f) => s + f.saving!.low, 0))),
    high: Math.min(monthly.high, cents(costFindings.reduce((s, f) => s + f.saving!.high, 0))),
  };
  const statuses: Record<string, ComponentStatus> = {};
  for (const c of r.components) {
    const mine = r.findings.filter((f) => f.componentIds.includes(c.id));
    statuses[c.id] = mine.some((f) => f.category === 'cost' && (f.saving?.high ?? 0) > 0) ? 'saving' : mine.length ? 'optimise' : 'ok';
  }
  const spent = cents(r.components.filter((c) => c.monthlyCost.basis === 'billed').reduce((s, c) => s + c.monthlyCost.high, 0) + billedOther);
  return {
    ...r,
    totals: { monthly, saving, billedOther, spent },
    health: {
      failed: r.components.filter((c) => c.health?.status === 'failed').length,
      degraded: r.components.filter((c) => c.health?.status === 'degraded').length,
      failedConnections: r.connections.filter((c) => c.health === 'failed').length,
    },
    statuses,
    assumedCount: r.assumptions.filter((a) => a.source === 'assumed').length,
  };
}

// ── The agent's reply ─────────────────────────────────────────────────────────

/**
 * The review in an agent's final reply when its file is not on this server. Markdown fields may hold their own ``` fences, so a
 * block does not simply end at the next ```: from the last ```json marker backwards, take the shortest span up to a following
 * ``` that parses as JSON with `key` ("components" for a review). Null when no block does.
 *
 * The work is bounded for a hostile reply: a marker whose block does not start with `{` is skipped without parsing, and at
 * most REPLY_PARSE_ATTEMPTS spans are parsed in all.
 */
const REPLY_PARSE_ATTEMPTS = 200;

export function costReviewFromReply(reply: string, key = 'components'): string | null {
  const s = String(reply ?? '');
  const starts = [...s.matchAll(/```json[^\S\r\n]*\r?\n/gi)].map((m) => m.index! + m[0].length);
  let attempts = 0;
  for (let i = starts.length - 1; i >= 0; i--) {
    let first = starts[i];
    while (first < s.length && /\s/.test(s[first])) first++;
    if (s[first] !== '{') continue;
    for (let end = s.indexOf('```', starts[i]); end !== -1; end = s.indexOf('```', end + 3)) {
      if (++attempts > REPLY_PARSE_ATTEMPTS) return null;
      const block = s.slice(starts[i], end);
      try {
        const v: unknown = JSON.parse(block);
        if (isObj(v) && key in v) return block;
      } catch { /* the block goes on past this fence */ }
    }
  }
  return null;
}

// ── What the agent is asked ───────────────────────────────────────────────────

export const WORKLOAD_NUMBERS = {
  users: 'Users',
  requestsPerDay: 'Requests per day',
  peakMultiplier: 'Peak multiplier (peak load ÷ average load)',
  storageGb: 'Storage (GB)',
  filesPerMonth: 'Files per month',
  dataTransferGbPerMonth: 'Data transfer out (GB per month)',
} as const;

export type WorkloadInput = {
  text: string;
  numbers: Partial<Record<keyof typeof WORKLOAD_NUMBERS, number>>;
};

/** The format, said once so the prompt and the docs agree. */
export const COST_REVIEW_FORMAT = `{
  "version": 1,
  "title": "short name",
  "summary": "Markdown: what the solution is, what it costs, the most important findings (5-12 sentences)",
  "stage": "design | building | running",
  "region": "ap-southeast-1",
  "pricedAt": "2026-12 (the month the prices are from)",
  "currency": "USD",
  "dataSources": {
    "documents": 3, "repositories": 2,
    "awsAccount": "used | denied | partial | not-used",
    "costExplorer": "used | denied | not-used",
    "notes": ["what you could not read and why, e.g. ce:GetCostAndUsage denied; costs are estimates"]
  },
  "assumptions": [{ "id": "a1", "label": "Loan applications per day", "value": "500", "source": "user | assumed | measured" }],
  "zones": [{ "id": "vpc1", "name": "Production VPC", "kind": "account | region | vpc | az | subnet | group" }],
  "components": [{
    "id": "c1", "name": "Document processing Lambdas", "service": "lambda",
    "layer": "edge | api | compute | data | messaging | network | security | observability | other",
    "kind": "workload (runs code: functions, containers, instances, jobs) | resource (stores or carries data: tables, buckets, queues, gateways)",
    "zone": "vpc1",
    "health": { "status": "healthy | degraded | failed | unknown", "detail": "3 of 4 ECS tasks stopped: OutOfMemory (alarm api-5xx in ALARM)" },
    "count": 12, "config": "1024 MB, x86, ~2 s avg",
    "evidence": "design | code | deployed | billed",
    "monthlyCost": { "low": 40, "high": 90, "basis": "estimated | billed" },
    "assumptionIds": ["a1"],
    "sources": [{ "kind": "doc | file | aws | cost-explorer", "ref": "infra/lambda.ts:41" }]
  }],
  "connections": [{ "from": "c0", "to": "c1", "label": "invokes", "health": "healthy | degraded | failed" }],
  "findings": [{
    "id": "f1", "title": "NAT Gateway carries S3 traffic",
    "category": "cost | reliability | security | performance | operations",
    "severity": "high | medium | low",
    "componentIds": ["c5"],
    "saving": { "low": 120, "high": 180 },
    "effort": "S | M | L (every finding gets one)",
    "why": "Markdown", "fix": "Markdown",
    "sources": [{ "kind": "repo", "repo": "repo-name", "path": "infra/vpc.ts", "lines": [41, 48], "commit": "<git rev-parse HEAD in that repository>" }]
  }],
  "billedOther": [{ "service": "AWS Support", "monthly": 29 }],
  "questions": ["what a person still has to answer"]
}`;

/** The citation shapes an agent may write, for prompts (person citations come from the portal UI only). */
export const CITATION_SHAPES = '{"kind":"repo","repo":"repo-name","path":"path/in/repo","lines":[start,end],"commit":"<output of git rev-parse HEAD run in that repository>"}, {"kind":"doc","doc":"<file name in docs/md/>","section":"<heading>"}, {"kind":"attachment","name":"<attached file name>","lines":[start,end]}, or {"kind":"run","command":"<the exact shell command you ran>"}. Run git rev-parse HEAD in each repository you cite and use that commit.';

/** The goal of a cost review session: what to read, how to price it and the exact shape of cost-review.json. */
export function composeCostReviewPrompt(o: {
  title: string;
  repos: PromptRepo[];
  knowledge: boolean;
  workload: WorkloadInput;
  region: string;
  useAwsAccount: boolean;
  allowCostExplorer: boolean;
}): string {
  const L = COST_REVIEW_LIMITS;
  const where = o.repos.map((r) => `- "${r.name}": a read-only copy of the ${r.default_branch} branch is in repos/${r.slug}/`).join('\n');
  const numbers = (Object.keys(WORKLOAD_NUMBERS) as (keyof typeof WORKLOAD_NUMBERS)[])
    .filter((k) => typeof o.workload.numbers[k] === 'number')
    .map((k) => `- ${WORKLOAD_NUMBERS[k]}: ${o.workload.numbers[k]}`);
  const workloadText = o.workload.text.trim();
  const ce = o.useAwsAccount && o.allowCostExplorer;
  const steps = [
    `Read the sources. Infrastructure code (CDK, SAM, CloudFormation, Terraform, Serverless) is the strongest evidence of what exists; documents are the evidence for what is planned.`,
    o.useAwsAccount
      ? `Use the AWS CLI read-only (aws ... describe, list and get calls only) in region ${o.region} to confirm what is deployed and to spot idle or forgotten resources (unattached volumes, old snapshots, idle NAT gateways, over-provisioned capacity). An AccessDenied is not a reason to stop: note it in "dataSources" (awsAccount "partial" or "denied") and carry on. Never create, change or delete anything.`
      : `There is no AWS account to read: work from the code and documents only and set "awsAccount" to "not-used".`,
    o.useAwsAccount
      ? `Check health: CloudWatch alarms in ALARM (aws cloudwatch describe-alarms --state-value ALARM), failed CloudFormation stacks, ECS services with stopped or failing tasks, Lambda errors and throttles in the last 24 hours, unhealthy load balancer targets, RDS or cache instances not "available". Give each component a "health" with a one-line "detail" naming what you saw, and set a connection's "health" to "failed" or "degraded" when calls along it fail. A component you could not check is "unknown".`
      : `Without an AWS account, give a component "health" only when the code or documents show it failing (for example a failing deployment or a known outage); otherwise leave "health" out.`,
    ce
      ? `Try aws ce get-cost-and-usage for the last 3 full months, grouped by service. Make at most 20 Cost Explorer calls in total (each costs about USD 0.01, billed to that account). If it is denied, set "costExplorer" to "denied", add a note and carry on with estimates. If it works, the costs it shows are "billed" (evidence and basis), and billed spend that fits no component goes into "billedOther".`
      : `Do not call Cost Explorer: set "costExplorer" to "not-used".`,
    `Price everything else from public AWS on-demand prices for ${o.region}, as a low-high monthly range in USD with "basis": "estimated". Use the workload below first; for every number you need that was not given, propose one and list it in "assumptions" with "source": "assumed" (values you read from the account are "measured", values from the user are "user"), and link it from the components it affects.`,
    `Place the components on a floor plan: list the VPCs, subnets, accounts or other groupings they sit in as "zones" and give each component its "zone" (leave it out for global or managed services outside any VPC). Mark each component "kind": "workload" when it runs code, else "resource".`,
    `Find improvements: cost (right-sizing, Graviton, Savings Plans or Reserved Instances, storage classes, lifecycle rules, VPC endpoints instead of NAT, on-demand vs provisioned, log retention, idle resources...) and architecture (reliability, security, performance, operations). Each finding names its components, why, the fix, the effort, its sources and, for cost findings only, the monthly saving range. Every finding, whatever its category, gets an "effort" of S, M or L.`,
    `Write ${COST_REVIEW_FILE} in your working folder (not inside repos/).`,
  ];
  return [
    'Cost review request',
    `Write the cost and architecture review "${o.title}": the solution's AWS components with an estimated monthly cost range each, how they connect, the assumptions behind the numbers, and findings that improve the design or cut cost.`,
    o.repos.length ? `The code is in ${o.repos.length === 1 ? 'this repository' : 'these repositories'}:\n${where}` : 'There is no code to read.',
    o.knowledge ? 'Project documents (solution design, FSD, notes) are in docs/md/ in your working folder.' : '',
    'Attached files, if any, are in your working folder.',
    `Region: ${o.region}.`,
    workloadText || numbers.length
      ? ['Expected workload, from the user:', workloadText, ...numbers].filter(Boolean).join('\n')
      : 'No workload was given: propose the numbers you need and mark each as "assumed".',
    `Steps:\n${steps.map((s, i) => `${i + 1}. ${s}`).join('\n')}`,
    `Write the result as JSON in exactly this shape (leave out what you have nothing for; at most ${L.components} components, ${L.connections} connections, ${L.findings} findings, ${L.assumptions} assumptions, ${L.sources} sources per entry):`,
    COST_REVIEW_FORMAT,
    `Rules: every "monthlyCost" is for the whole group (all "count" items), not one item. Costs are numbers in USD per month with low <= high. Every number that was not given by the user or measured is marked "assumed" in "assumptions". "saving" only on "cost" findings, otherwise leave it out. Ids are short (letters, digits, "-", "_", "."), and every "from", "to", "componentIds" and "assumptionIds" entry names an existing id. Markdown fields are plain Markdown: no HTML, and no \`\`\` code fences inside JSON string values (indent code by four spaces instead). Cite each finding with sources the portal can open and check (a finding with none is marked "no citation"): ${CITATION_SHAPES} Never write access keys, secret keys, passwords, tokens or account credentials into the review.`,
    `When the file is written, end your reply with the same JSON in one fenced \`\`\`json block (the portal reads it from there when it cannot see your folder), then one sentence on the total and the biggest saving.`,
    'Do not change anything inside repos/ and do not create any other file.',
  ].filter(Boolean).join('\n');
}

// ── Markdown export ───────────────────────────────────────────────────────────

function usd(n: number): string {
  return `$${n.toLocaleString('en-US', { maximumFractionDigits: 2 })}`;
}

function usdRange(r: Range): string {
  return r.low === r.high ? usd(r.low) : `${usd(r.low)}–${usd(r.high)}`;
}

function cell(s: string | number): string {
  return String(s).replace(/\|/g, '\\|').replace(/\s*\n\s*/g, ' ');
}

function table(head: string[], rows: (string | number)[][]): string {
  return [
    `| ${head.join(' | ')} |`,
    `| ${head.map(() => '---').join(' | ')} |`,
    ...rows.map((r) => `| ${r.map(cell).join(' | ')} |`),
  ].join('\n');
}

const SEVERITY_RANK: Record<string, number> = { high: 0, medium: 1, low: 2 };
const EFFORT_RANK: Record<string, number> = { S: 0, M: 1, L: 2 };

/** Findings as the viewer steps through them: biggest saving first, then the most severe, then the smallest effort (none last). */
export function orderFindings(findings: CostReviewFinding[]): CostReviewFinding[] {
  return [...findings].sort(
    (a, b) => (b.saving?.high ?? 0) - (a.saving?.high ?? 0)
      || SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity]
      || (EFFORT_RANK[a.effort ?? ''] ?? 3) - (EFFORT_RANK[b.effort ?? ''] ?? 3),
  );
}

/** The review as a Markdown document to hand to a client (and the source of the Word export). */
export function costReviewMarkdown(r: DerivedCostReview, meta: { title: string; version: number; createdAt: string; verification?: Record<string, Verification> | null }): string {
  const names = new Map(r.components.map((c) => [c.id, c.name]));
  const out: string[] = [
    `# ${meta.title}`,
    `Cost & architecture review, version ${meta.version}, ${meta.createdAt.slice(0, 10)}. Region ${r.region || 'not stated'}, prices from ${r.pricedAt || 'not stated'}, ${r.currency}. Stage: ${r.stage}.`,
  ];
  if (r.summary) out.push('## Summary', r.summary);

  out.push(
    '## Totals',
    [
      `- Estimated monthly cost: ${usdRange(r.totals.monthly)} per month`,
      r.billedOther.length ? `- Other billed: ${usd(r.totals.billedOther)} per month (${r.billedOther.map((b) => `${b.service} ${usd(b.monthly)}`).join(', ')})` : '',
      r.totals.spent > 0 ? `- Billed (spent): ${usd(r.totals.spent)} per month` : '',
      `- Possible saving: ${usdRange(r.totals.saving)} per month`,
      r.health?.failed || r.health?.degraded ? `- Failed: ${r.health.failed} components, degraded: ${r.health.degraded}, failed connections: ${r.health.failedConnections}` : '',
      `- Findings: ${r.findings.length}`,
      `- Assumed values: ${r.assumedCount}`,
    ].filter(Boolean).join('\n'),
  );

  const ds = r.dataSources;
  out.push(
    '## Data sources',
    [
      `- Documents: ${ds.documents}`,
      `- Repositories: ${ds.repositories}`,
      `- AWS account: ${ds.awsAccount}`,
      `- Cost Explorer: ${ds.costExplorer}${ds.costExplorer === 'used' ? '' : ' (costs are estimates)'}`,
      ...(typeof ds.costExplorerCalls === 'number' ? [`- Cost Explorer calls: ${ds.costExplorerCalls}`] : []),
      ...ds.notes.map((n) => `- ${n}`),
    ].join('\n'),
  );

  // Versions stored before the floor plan have no zones, kinds or health.
  const zones = new Map((r.zones ?? []).map((z) => [z.id, z.name]));
  out.push(
    '## Components',
    table(
      ['Component', 'Service', 'Kind', 'Zone', 'Layer', 'Count', 'Monthly cost', 'Basis', 'Evidence', 'Health', 'Status'],
      r.components.map((c) => [c.name, c.service, c.kind, zones.get(c.zone ?? '') ?? '', c.layer, c.count, usdRange(c.monthlyCost), c.monthlyCost.basis, c.evidence, c.health?.status ?? 'unknown', r.statuses[c.id] ?? 'ok']),
    ),
  );
  const troubled = r.components.filter((c) => c.health?.status === 'failed' || c.health?.status === 'degraded');
  const badLinks = r.connections.filter((c) => c.health === 'failed' || c.health === 'degraded');
  if (troubled.length || badLinks.length) {
    out.push('## Failed and degraded', [
      ...troubled.map((c) => `- ${c.name}: ${c.health!.status}${c.health!.detail ? `. ${c.health!.detail}` : ''}`),
      ...badLinks.map((c) => `- ${names.get(c.from)} → ${names.get(c.to)}${c.label ? ` (${c.label})` : ''}: ${c.health}`),
    ].join('\n'));
  }

  if (r.findings.length) {
    const ordered = orderFindings(r.findings);
    out.push(
      '## Recommendations',
      ordered.map((f, i) => `${i + 1}. ${f.componentIds.map((id) => names.get(id) ?? id).join(', ') || 'General'}: ${f.title} (${f.saving ? `saves ${usdRange(f.saving)} per month` : f.category}, severity ${f.severity}, effort ${f.effort ?? 'not given'})`).join('\n'),
      '## Findings',
    );
    for (const [i, f] of ordered.entries()) {
      out.push(
        `### ${i + 1}. ${f.title}`,
        [
          `${f.category}, severity ${f.severity}, effort ${f.effort ?? 'not given'}${f.saving ? `, saving ${usdRange(f.saving)} per month` : ''}.`,
          f.componentIds.length ? `Components: ${f.componentIds.map((id) => names.get(id) ?? id).join(', ')}.` : '',
        ].filter(Boolean).join(' '),
      );
      if (f.why) out.push(`**Why:** ${f.why}`);
      if (f.fix) out.push(`**Fix:** ${f.fix}`);
      if (f.sources.length) out.push(`Sources: ${f.sources.map(sourceLabel).join('; ')}`);
      const v = meta.verification?.[f.id];
      out.push(`Verification: ${v ? `${v.status}. ${v.reason}` : 'not verified'}`);
    }
  }

  if (r.assumptions.length) {
    out.push('## Assumptions', table(['Assumption', 'Value', 'Source'], r.assumptions.map((a) => [a.label, a.value, a.source])));
  }
  if (r.questions.length) out.push('## Open questions', r.questions.map((q) => `- ${q}`).join('\n'));

  out.push(
    '## Note',
    'These are estimates, not a quote. Costs are monthly ranges from public AWS on-demand prices and the assumptions above, unless marked billed; check them against your own bill before deciding.',
  );
  return `${out.join('\n\n')}\n`;
}
