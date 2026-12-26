/**
 * Cost & architecture reviews API: an agent reviews a solution's AWS architecture and running cost as a structured spec, and
 * the portal draws it.
 *
 * A review is made by an agent session from what exists (Knowledge documents, repositories, attachments, a description of the
 * workload and, when chosen, the project's AWS account read-only), or imported from a cost-review.json someone already has.
 * See cost-review-spec.ts for the format, the checks, the derived totals and the prompt. Each new spec is a version.
 *
 * Routes:
 *   GET    /api/projects/:id/cost-reviews                          — list, limits, regions, the AWS account and engines (viewer)
 *   POST   /api/projects/:id/cost-reviews                          — create + start an agent run (editor)
 *   POST   /api/projects/:id/cost-reviews/import                   — create from a spec, no agent (editor)
 *   GET    /api/projects/:id/cost-reviews/:rid                     — the review and its latest version (viewer)
 *   DELETE /api/projects/:id/cost-reviews/:rid                     — delete with all versions (editor)
 *   POST   /api/projects/:id/cost-reviews/:rid/refresh             — a new run, optionally with changed inputs (editor)
 *   POST   /api/projects/:id/cost-reviews/:rid/import              — add a version from a spec (editor)
 *   GET    /api/projects/:id/cost-reviews/:rid/versions            — the versions, newest first, without specs (viewer)
 *   GET    /api/projects/:id/cost-reviews/:rid/versions/:v         — one version with its spec and verification, stale applied (viewer)
 *   POST   /api/projects/:id/cost-reviews/:rid/versions/:v/verify  — check the findings' citations (editor; 409 while generating)
 *   GET    /api/projects/:id/cost-reviews/:rid/versions/:v/download?format=json|md|docx — that version as a file (viewer)
 *
 * AWS keys reach the session only when the person ticks "Use the project's AWS account": the workflow is created with
 * aws_access 'none' otherwise, and the runner then passes no keys (agent/cloud-engine.ts awsEnvForWorkflow) and takes its own
 * AWS role away from the agent (dropsRunnerRole).
 */

import fs from 'node:fs';
import path from 'node:path';
import { notResultDir } from './agent/runner-files.ts';
import { router, sendJson } from './http.ts';
import type { PortalRequest, PortalResponse } from './http.ts';
import type { Row } from './db.ts';
import { now, str, badRequest, notFound, parseJson, newId, slugify } from './util.ts';
import { config } from './config.ts';
import { emit } from './events.ts';
import { resolveCreateAi, type CreateAi } from './create-ai.ts';
import { getSessionsRepository } from './repositories/sessions.ts';
import { getCostReviewRepository, type CostReviewRecord, type CostReviewVersionRecord } from './repositories/cost-reviews-data.ts';
import { verifyClaims, checkStale, repinStale, type Verification } from './evidence-verify.ts';
import type { Citation, ResolveContext } from './evidence.ts';
import { getAwsAccountsRepository } from './repositories/aws-accounts.ts';
import { getMemberRow, getProjectRow } from './project-access.ts';
import { readDefaultId } from './project-aws.ts';
import { runsOnAgentCore, forwardsProjectAwsKeys } from './agent/cloud-engine.ts';
import { repoContext, stageKnowledgeDocs } from './create-context.ts';
import { markdownToDocx } from './markdown-docx.ts';
import {
  validateAttachmentIds,
  stageAttachmentsToWorkDir,
  buildAttachmentPromptBlock,
  getAttachmentsView,
} from './ai-attachments.ts';
import { getAiAttachmentRepository } from './repositories/ai-attachments.ts';
import { createWorkDir } from './workflows/working-copies.ts';
import {
  COST_REVIEW_FILE,
  COST_REVIEW_LIMITS,
  CostReviewError,
  WORKLOAD_NUMBERS,
  composeCostReviewPrompt,
  costReviewFromReply,
  costReviewMarkdown,
  deriveCostReview,
  IGNORED_CITATION,
  validateCostReview,
  type CostReview,
  type DerivedCostReview,
  type WorkloadInput,
} from './cost-review-spec.ts';

/** At most this many reviews per project. */
const REVIEWS_PER_PROJECT = 100;
/** The prompt's limit on Cost Explorer calls (a rule for the agent, not a hard limit: about USD 0.20). */
const COST_EXPLORER_CALLS = 20;
const DEFAULT_REGION = 'ap-southeast-1';
const REGION_RE = /^[a-z]{2}(-[a-z]+)+-\d$/;
/** For the form's region picker; any other valid region code is accepted too. */
export const COST_REVIEW_REGIONS = [
  'ap-southeast-1', 'ap-southeast-2', 'ap-southeast-3', 'ap-southeast-5', 'ap-northeast-1', 'ap-northeast-2', 'ap-northeast-3',
  'ap-south-1', 'ap-east-1', 'us-east-1', 'us-east-2', 'us-west-1', 'us-west-2', 'ca-central-1', 'sa-east-1',
  'eu-west-1', 'eu-west-2', 'eu-west-3', 'eu-central-1', 'eu-north-1', 'eu-south-1', 'me-south-1', 'me-central-1', 'af-south-1',
];
const NO_SOURCE = 'Add at least one source: a repository, a ready Knowledge document, an attachment or a workload description';

/** What a review is made from, as stored on the record (JSON in `inputs`) and with each version. */
export interface CostReviewInputs {
  workload: WorkloadInput;
  region: string;
  useAwsAccount: boolean;
  allowCostExplorer: boolean;
  docIds: string[];
}

// ── Helpers ───────────────────────────────────────────────────────────────────

async function requireProjectAccess(
  req: PortalRequest,
  res: PortalResponse,
  projectId: string,
  level: 'viewer' | 'editor' = 'viewer',
): Promise<Row | null> {
  if (!req.user) {
    sendJson(res, 401, { error: 'Sign in to continue' });
    return null;
  }
  const project = await getProjectRow(projectId);
  if (!project) {
    sendJson(res, 404, { error: 'Project not found' });
    return null;
  }
  if (req.user.is_admin) return project;
  const member = await getMemberRow(projectId, req.user.id);
  if (!member) {
    sendJson(res, 404, { error: 'Project not found' });
    return null;
  }
  if (level === 'editor' && !['owner', 'editor'].includes(String(member.access))) {
    sendJson(res, 403, { error: 'You need editor access for this' });
    return null;
  }
  return project;
}

async function uniqueSlug(projectId: string, title: string): Promise<string> {
  const base = slugify(title) || 'cost-review';
  let slug = base;
  for (let n = 2; await getCostReviewRepository().slugExists(projectId, slug); n++) slug = `${base}-${n}`;
  return slug;
}

async function getReview(projectId: string, id: string): Promise<CostReviewRecord> {
  const r = await getCostReviewRepository().getByProjectAndId(projectId, id);
  if (!r) throw notFound('Cost review not found');
  return r;
}

function notifyProject(projectId: string, data: object): void {
  try { emit(String(projectId), { type: 'cost-reviews.updated', ...data }); } catch { /* events are best-effort */ }
}

function emptyInputs(region = DEFAULT_REGION): CostReviewInputs {
  return { workload: { text: '', numbers: {} }, region, useAwsAccount: false, allowCostExplorer: false, docIds: [] };
}

function storedInputs(r: Pick<CostReviewRecord, 'inputs'>): CostReviewInputs {
  const v = parseJson<Partial<CostReviewInputs>>(r.inputs, {});
  const base = emptyInputs();
  return {
    workload: { text: String(v.workload?.text ?? ''), numbers: { ...(v.workload?.numbers ?? {}) } },
    region: typeof v.region === 'string' && v.region ? v.region : base.region,
    useAwsAccount: v.useAwsAccount === true,
    allowCostExplorer: v.allowCostExplorer === true,
    docIds: Array.isArray(v.docIds) ? v.docIds.map(String) : [],
  };
}

async function reviewView(r: CostReviewRecord): Promise<object> {
  const attIds = parseJson<string[]>(r.attachment_ids, []);
  return {
    id: r.id,
    project_id: r.project_id,
    title: r.title,
    slug: r.slug,
    inputs: storedInputs(r),
    repo_ids: parseJson<string[]>(r.repo_ids, []),
    doc_ids: parseJson<string[]>(r.doc_ids, []),
    status: r.status,
    error: r.error,
    version: r.version,
    stats: parseJson<Record<string, number>>(r.stats, {}),
    // The run that is writing it now, or the last one that did.
    workflow_id: r.pending_workflow_id ?? r.workflow_id,
    generating: Boolean(r.pending_workflow_id),
    created_by: r.created_by,
    created_at: r.created_at,
    updated_at: r.updated_at,
    ...(await attachmentsOf(r.project_id, attIds)),
  };
}

/** The attachments a review was made from that are still kept, and how many are gone (swept a day after upload). */
async function attachmentsOf(projectId: string, ids: string[]): Promise<{ attachments: object[]; attachments_missing: number }> {
  const attachments = ids.length ? await getAttachmentsView(projectId, ids) : [];
  return { attachments, attachments_missing: ids.length - attachments.length };
}

/** The rows of the attachments that are still kept: a refresh re-reads those and skips the ones that are gone. */
async function keptAttachmentRows(projectId: string, ids: string[]): Promise<Row[]> {
  const repo = getAiAttachmentRepository();
  const found = await Promise.all(ids.map((id) => repo.getByIdForProject(id, projectId).catch(() => null)));
  return found.filter((row) => row != null) as unknown as Row[];
}

function versionView(v: { version: number; source: string; workflow_id: string | null; run_id: string | null; created_by: string | null; created_at: string }): object {
  return { version: v.version, source: v.source, workflow_id: v.workflow_id, run_id: v.run_id, created_by: v.created_by, created_at: v.created_at };
}

async function readAttachments(projectId: string, raw: unknown): Promise<{ ids: string[]; rows: Row[] }> {
  const ids = Array.isArray(raw) ? raw.map(String) : [];
  if (!ids.length) return { ids, rows: [] };
  const { error, rows } = await validateAttachmentIds(projectId, ids);
  if (error) throw badRequest(error);
  return { ids, rows: rows ?? [] };
}

function readDocIds(raw: unknown): string[] {
  const ids = [...new Set((Array.isArray(raw) ? raw : []).map(String))];
  if (ids.length > COST_REVIEW_LIMITS.docs) throw badRequest(`Pick at most ${COST_REVIEW_LIMITS.docs} Knowledge documents`);
  return ids;
}

/** One workload number: blank means not given; anything else must be a finite number of 0 or more. */
function readWorkloadNumber(key: keyof typeof WORKLOAD_NUMBERS, v: unknown): number | undefined {
  if (v === undefined || v === null || v === '') return undefined;
  const n = typeof v === 'number' ? v : typeof v === 'string' && v.trim() !== '' ? Number(v) : NaN;
  if (!Number.isFinite(n) || n < 0) throw badRequest(`workload.numbers.${key} (${WORKLOAD_NUMBERS[key]}) must be a number of 0 or more`);
  return n;
}

function readWorkload(raw: unknown, fallback: WorkloadInput): WorkloadInput {
  if (raw === undefined) return fallback;
  if (raw === null) return { text: '', numbers: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) throw badRequest('workload must be an object with text and numbers');
  const o = raw as Record<string, unknown>;
  const text = str(o.text, 'Workload description', { max: COST_REVIEW_LIMITS.workloadChars, optional: true }).trim();
  const rawNumbers = o.numbers ?? {};
  if (typeof rawNumbers !== 'object' || rawNumbers === null || Array.isArray(rawNumbers)) throw badRequest('workload.numbers must be an object');
  const numbers: WorkloadInput['numbers'] = {};
  for (const key of Object.keys(WORKLOAD_NUMBERS) as (keyof typeof WORKLOAD_NUMBERS)[]) {
    const n = readWorkloadNumber(key, (rawNumbers as Record<string, unknown>)[key]);
    if (n !== undefined) numbers[key] = n;
  }
  return { text, numbers };
}

/** The project's default AWS account, when it still exists. */
async function defaultAwsAccount(projectId: string): Promise<{ id: string; region: string } | null> {
  const id = readDefaultId(projectId);
  if (!id) return null;
  const acc = await getAwsAccountsRepository().getByIdAndProject(id, projectId).catch(() => null);
  return acc ? { id: acc.id, region: acc.region || DEFAULT_REGION } : null;
}

/**
 * Read the inputs of a create or refresh request over `base` (the stored inputs on a refresh), and check the AWS choices
 * against the project's account and the engine the run will use.
 */
async function readInputs(projectId: string, body: Record<string, unknown>, base: CostReviewInputs | null, ai: CreateAi): Promise<CostReviewInputs> {
  const account = await defaultAwsAccount(projectId);
  const workload = readWorkload(body.workload, base?.workload ?? { text: '', numbers: {} });
  let region = base?.region ?? account?.region ?? DEFAULT_REGION;
  if (body.region !== undefined && body.region !== null && body.region !== '') {
    if (typeof body.region !== 'string' || !REGION_RE.test(body.region.trim())) throw badRequest('Region must be an AWS region code, for example ap-southeast-1');
    region = body.region.trim();
  }
  const useAwsAccount = body.useAwsAccount === undefined ? (base?.useAwsAccount ?? false) : body.useAwsAccount === true;
  const allowCostExplorer = body.allowCostExplorer === undefined
    ? (useAwsAccount ? (base ? base.allowCostExplorer : true) : false)
    : body.allowCostExplorer === true;
  if (allowCostExplorer && !useAwsAccount) throw badRequest('Cost Explorer needs "Use the project\'s AWS account".');
  if (useAwsAccount) {
    if (!account) throw badRequest('This project has no default AWS account. Add one under Project settings › AWS, or leave "Use the project\'s AWS account" off.');
    if (!forwardsProjectAwsKeys(ai.engine)) throw badRequest('The project\'s AWS account can only be read by a Claude or Kiro agent that runs in the cloud. Pick one of those cloud sign-ins, or leave "Use the project\'s AWS account" off.');
  }
  return { workload, region, useAwsAccount, allowCostExplorer, docIds: base?.docIds ?? [] };
}

async function checkRoom(projectId: string): Promise<void> {
  if ((await getCostReviewRepository().listByProject(projectId)).length >= REVIEWS_PER_PROJECT) {
    throw badRequest(`A project can hold at most ${REVIEWS_PER_PROJECT} cost reviews. Delete one first.`);
  }
}

function reviewStats(d: DerivedCostReview): Record<string, number> {
  return {
    components: d.components.length,
    findings: d.findings.length,
    assumed: d.assumedCount,
    monthlyLow: d.totals.monthly.low,
    monthlyHigh: d.totals.monthly.high,
    savingLow: d.totals.saving.low,
    savingHigh: d.totals.saving.high,
  };
}

/** Store a checked spec, with its derived values, as the review's next version and mark it ready. */
async function storeVersion(
  r: CostReviewRecord,
  spec: CostReview,
  meta: { source: 'agent' | 'import'; workflowId: string | null; runId: string | null; userId: string | null },
): Promise<number> {
  // An agent's version ends its run; an import made while a run is going leaves that run alone.
  const repo = getCostReviewRepository();
  const derived = deriveCostReview(spec);
  const latest = await repo.getLatestVersion(r.id);
  const version = Math.max(r.version, latest?.version ?? 0) + 1;
  const ts = now();
  await repo.createVersion({
    review_id: r.id,
    version,
    spec: JSON.stringify(derived),
    inputs: r.inputs,
    source: meta.source,
    workflow_id: meta.workflowId,
    run_id: meta.runId,
    verification: null,
    created_by: meta.userId,
    created_at: ts,
  });
  await repo.update(r.project_id, r.id, {
    version,
    stats: JSON.stringify(reviewStats(derived)),
    status: meta.source === 'agent' || !r.pending_workflow_id ? 'ready' : 'generating',
    error: null,
    ...(meta.source === 'agent' ? { pending_workflow_id: null } : {}),
    updated_at: ts,
  });
  notifyProject(r.project_id, { id: r.id });
  return version;
}

// ── Verification ──────────────────────────────────────────────────────────────

const citationsOf = (f: DerivedCostReview['findings'][number]): Citation[] => f.sources.filter((s): s is Citation => !('ref' in s));

async function evidenceContext(r: CostReviewRecord, v: CostReviewVersionRecord): Promise<ResolveContext & { spec: DerivedCostReview | null }> {
  const project = await getProjectRow(r.project_id);
  const kept = await keptAttachmentRows(r.project_id, parseJson<string[]>(r.attachment_ids, []));
  return {
    projectId: r.project_id,
    projectSlug: String(project?.slug ?? ''),
    cache: new Map<string, Promise<unknown>>(),
    runId: v.run_id ?? undefined,
    attachmentIds: kept.map((a) => String(a.id)),
    spec: parseJson<DerivedCostReview | null>(v.spec, null),
  };
}

/**
 * One model call per batch of findings, on `userId`'s subscription; stores and returns the result. A repo citation that went
 * stale is first cited at the clone's head, and the version's spec keeps that commit. `requireModel`: a click.
 */
async function verifyVersion(r: CostReviewRecord, v: CostReviewVersionRecord, userId: string, requireModel = false): Promise<Record<string, Verification>> {
  const { spec: stored, ...ctx } = await evidenceContext(r, v);
  let repinned = false;
  const spec = stored && { ...stored, findings: await Promise.all(stored.findings.map(async (f) => {
    const sources = await Promise.all(f.sources.map(async (s) => 'ref' in s ? s : (await repinStale([s], ctx))[0]));
    if (sources.some((s, i) => s !== f.sources[i])) repinned = true;
    return { ...f, sources };
  })) };
  const claims = (spec?.findings ?? []).map((f) => ({ id: f.id, text: `${f.title}. ${f.why}`, citations: citationsOf(f) }));
  const result = await verifyClaims(claims, { ...ctx, userId, requireModel, previous: parseJson<Record<string, Verification> | undefined>(v.verification, undefined) });
  for (const f of spec?.findings ?? []) {
    const ignored = f.sources.filter((s): s is Extract<typeof s, { ref: string }> => 'ref' in s && s.ref.startsWith(IGNORED_CITATION));
    const note = ignored.length ? `${ignored.length} citation${ignored.length > 1 ? 's' : ''} ignored: ${ignored.map((s) => s.ref.slice(IGNORED_CITATION.length)).join('; ')}` : '';
    if (note && result[f.id] && !result[f.id].reason.includes(note)) result[f.id] = { ...result[f.id], reason: `${result[f.id].reason} (${note})` };
  }
  await getCostReviewRepository().setVersionVerification(r.id, v.version, result, repinned ? JSON.stringify(spec) : undefined);
  return result;
}

/** The stored verification with `stale` applied when a cited source changed since; no model call. */
async function currentVerification(r: CostReviewRecord, v: CostReviewVersionRecord): Promise<Record<string, Verification> | null> {
  const stored = parseJson<Record<string, Verification> | null>(v.verification, null);
  if (!stored) return null;
  const { spec, ...ctx } = await evidenceContext(r, v);
  const out = { ...stored };
  for (const f of spec?.findings ?? []) if (out[f.id]) out[f.id] = await checkStale(out[f.id], citationsOf(f), ctx);
  return out;
}

// ── Generation ────────────────────────────────────────────────────────────────

type RunStarter = (workflowId: string) => Promise<void>;

/** Get the repositories onto the runner, then start the run. */
async function startReviewRun(workflowId: string): Promise<void> {
  // Repositories first: the agent starts only once every chosen repository is on the runner.
  const prepError = await (await import('./agent/repo-prep.ts')).prepareReposBeforeRun(workflowId);
  if (prepError) {
    await failCostReviewRun(workflowId, prepError);
    await getSessionsRepository().updateWorkflow(workflowId, { status: 'failed', updated_at: now() });
    return;
  }
  const { startRun } = await import('./workflows/driver.ts');
  await startRun(workflowId);
}

let runStarter: RunStarter = startReviewRun;

/** Tests replace how a run is started, so no agent (and no AWS) is reached. null puts the real one back. */
export function setCostReviewRunStarterForTests(fn: RunStarter | null): void { runStarter = fn ?? startReviewRun; }

/**
 * Stage what the run reads and check that there is something to review: repositories, ready Knowledge documents (only
 * the staged ones count), attachments or a workload description. Returns the goal and the run folder, or throws 400.
 */
async function prepareRun(
  project: Row,
  title: string,
  inputs: CostReviewInputs,
  repoIds: string[],
  attachmentRows: Row[],
  workflowId: string,
): Promise<{ goal: string; workDir: string | null; repoIds: string[] }> {
  const projectId = String(project.id);
  const { repoIds: ids, promptRepos } = await repoContext(projectId, repoIds, COST_REVIEW_LIMITS.repos);
  let workDir: string | null = null;
  let staged: Awaited<ReturnType<typeof stageAttachmentsToWorkDir>> = [];
  let docs = 0;
  try {
    if (attachmentRows.length || inputs.docIds.length) {
      workDir = await createWorkDir(workflowId, path.join(config.dataDir, 'projects', String(project.slug)));
      if (attachmentRows.length) staged = await stageAttachmentsToWorkDir(attachmentRows, workDir);
      if (inputs.docIds.length) docs = await stageKnowledgeDocs(projectId, String(project.slug), inputs.docIds, workDir);
    }
    if (!ids.length && !docs && !staged.length && !inputs.workload.text) throw badRequest(NO_SOURCE);
  } catch (e) {
    if (workDir) fs.rmSync(workDir, { recursive: true, force: true });
    throw e;
  }
  let goal = composeCostReviewPrompt({
    title,
    repos: promptRepos.map((r) => ({ name: r.name, slug: r.slug, default_branch: r.branch })),
    knowledge: docs > 0,
    workload: inputs.workload,
    region: inputs.region,
    useAwsAccount: inputs.useAwsAccount,
    allowCostExplorer: inputs.allowCostExplorer,
  });
  if (staged.length) goal += buildAttachmentPromptBlock(staged);
  return { goal, workDir, repoIds: ids };
}

async function startCostReviewGeneration(
  r: CostReviewRecord,
  project: Row,
  inputs: CostReviewInputs,
  userId: string,
  attachmentRows: Row[],
  ai: CreateAi,
): Promise<string> {
  const workflowId = newId('w_');
  const { goal, workDir, repoIds } = await prepareRun(project, r.title, inputs, parseJson<string[]>(r.repo_ids, []), attachmentRows, workflowId);
  const ts = now();
  const sessions = getSessionsRepository();
  await sessions.createWorkflow({
    id: workflowId,
    project_id: r.project_id,
    goal,
    status: 'pending',
    engine: ai.engine,
    // A one-shot run cannot ask for approval, and the agent has to write the file. The guard still blocks every AWS write.
    trust_tools: ai.engine === 'demo' ? 0 : 1,
    lead_agent: r.lead_agent || null,
    workspace_id: null,
    output_files_enabled: 0,
    repo_ids: JSON.stringify(repoIds),
    iteration_count: 0,
    max_iterations: 1,
    credential_id: ai.credential_id,
    model: ai.model,
    // The project's AWS keys reach the session only when the person chose to use the account.
    aws_access: inputs.useAwsAccount ? 'project' : 'none',
    created_by: userId,
    created_at: ts,
    updated_at: ts,
  });
  if (workDir) await sessions.updateWorkflow(workflowId, { work_dir: workDir });

  await getCostReviewRepository().update(r.project_id, r.id, {
    status: 'generating',
    error: null,
    inputs: JSON.stringify(inputs),
    pending_workflow_id: workflowId,
    workflow_id: workflowId,
    updated_at: ts,
  });
  notifyProject(r.project_id, { id: r.id });
  try { emit(r.project_id, { type: 'workflow.created', id: workflowId }); } catch { /* best effort */ }

  const start = runStarter;
  setTimeout(() => { start(workflowId).catch((e) => failRunStart(workflowId, e)); }, 0);
  return workflowId;
}

/**
 * The run could not start (startRun throws before a run exists, for example at the concurrency limit): no lifecycle hook
 * will end it, so end it here. Otherwise the review waits for ever and Re-run answers 409. The session is marked failed
 * only while it is still pending, so a session another caller moved on is left alone.
 */
async function failRunStart(workflowId: string, e: unknown): Promise<void> {
  try {
    const msg = String((e as Error)?.message ?? e ?? '').trim() || 'unknown error';
    await failCostReviewRun(workflowId, `The run could not start: ${msg}`);
    const sessions = getSessionsRepository();
    const wf = await sessions.getWorkflowById(workflowId);
    if (wf?.status === 'pending') await sessions.updateWorkflow(workflowId, { status: 'failed', updated_at: now() });
  } catch (err) {
    console.warn('[cost-reviews] could not record a failed start:', err);
  }
}

/** The cost review a run is writing, if any. */
export async function costReviewForWorkflow(projectId: string, workflowId: string): Promise<CostReviewRecord | null> {
  return (await getCostReviewRepository().listByProject(projectId)).find((r) => r.pending_workflow_id === workflowId) ?? null;
}

/** A run ended without a review: keep the last version if there is one, and say why. */
export async function failCostReviewRun(workflowId: string, reason: string): Promise<void> {
  const wf = await getSessionsRepository().getWorkflowById(workflowId);
  if (!wf?.project_id) return;
  const r = await costReviewForWorkflow(String(wf.project_id), workflowId);
  if (!r) return;
  await getCostReviewRepository().update(r.project_id, r.id, {
    status: r.version > 0 ? 'ready' : 'error',
    error: reason.slice(0, 600),
    pending_workflow_id: null,
    updated_at: now(),
  });
  notifyProject(r.project_id, { id: r.id });
}

/** `name` (cost-review.json by default) in the run folder (not inside the repository copies). */
export function findRunFile(workDir: string, name = COST_REVIEW_FILE): string | null {
  if (!workDir || !fs.existsSync(workDir)) return null;
  const direct = path.join(workDir, name);
  if (fs.existsSync(direct)) return direct;
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 3) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && notResultDir(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === name) return full;
      if (entry.isDirectory()) {
        const found = walk(full, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(workDir, 0);
}

export async function runEvents(runId: string): Promise<{ type: string; payload: string }[]> {
  if (!runId) return [];
  return getSessionsRepository().listRunEvents(runId, 20000).catch(() => []);
}

export function finalReply(evs: { type: string; payload: string }[]): string {
  for (let i = evs.length - 1; i >= 0; i--) {
    if (evs[i].type !== 'run-complete') continue;
    try { return String((JSON.parse(evs[i].payload) as { result?: unknown }).result ?? ''); } catch { return ''; }
  }
  return '';
}

const SHELL_TOOLS = new Set(['bash', 'execute_bash', 'execute_command', 'shell', 'run_shell_command']);

/** The command of a shell tool call, from its recorded input (JSON with `command` or `cmd`, else the text itself). */
function shellCommand(toolInput: unknown): string {
  const raw = typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput ?? '');
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === 'object') {
      const o = v as Record<string, unknown>;
      return String(o.command ?? o.cmd ?? '');
    }
    return String(v);
  } catch {
    return raw;
  }
}

/** `aws ce …`, also with global options before the service (`aws --region ap-southeast-1 ce …`, `aws --no-cli-pager ce …`). */
const COST_EXPLORER_RE = /(^|[^\w-])aws\s+(?:--[\w-]+(?:[=\s]+[^\s-]\S*)?\s+)*ce\s/;

/**
 * How many shell tool calls of the run ran `aws ce …` (Cost Explorer, billed to the reviewed account), or null when that
 * cannot be known: a shell call whose command was not recorded (Kiro on AgentCore records every tool input as `{}`) might
 * have been one, and a figure about money billed to the account must not be a guess.
 */
export function countCostExplorerCalls(evs: { type: string; payload: string }[]): number | null {
  let n = 0;
  for (const ev of evs) {
    if (ev.type !== 'tool-start') continue;
    let p: { toolName?: unknown; toolInput?: unknown };
    try { p = JSON.parse(ev.payload) as typeof p; } catch { continue; }
    if (!SHELL_TOOLS.has(String(p.toolName ?? '').toLowerCase())) continue;
    const command = shellCommand(p.toolInput).trim();
    if (!command) return null;
    if (COST_EXPLORER_RE.test(command)) n++;
  }
  return n;
}

/**
 * Read the review a finished run wrote: cost-review.json in its folder, or else the last ```json block of its final reply
 * (a cloud runner's folder is not on this server). The server, not the agent, says how the AWS account and Cost Explorer
 * were used: a session without AWS access used neither, and the Cost Explorer calls are counted from its tool events.
 * Called when the run is done (review-lifecycle.ts).
 */
export async function processCostReviewOutput(workflowId: string, runId: string, workDir: string): Promise<void> {
  const wf = await getSessionsRepository().getWorkflowById(workflowId);
  if (!wf?.project_id) return;
  const r = await costReviewForWorkflow(String(wf.project_id), workflowId);
  if (!r) return;
  try {
    const evs = await runEvents(runId);
    const file = findRunFile(workDir);
    let source = file ? fs.readFileSync(file, 'utf8') : '';
    if (!source.trim()) source = costReviewFromReply(finalReply(evs)) ?? '';
    if (!source.trim()) {
      await failCostReviewRun(workflowId, `The agent finished without writing ${COST_REVIEW_FILE}. Try again.`);
      return;
    }
    const spec = validateCostReview(source);
    if (wf.aws_access === 'none') {
      if (spec.dataSources.awsAccount !== 'not-used' || spec.dataSources.costExplorer !== 'not-used') {
        spec.dataSources.notes = [...spec.dataSources.notes, 'The session had no AWS access: the account and Cost Explorer were not used.']
          .slice(0, COST_REVIEW_LIMITS.notes);
      }
      spec.dataSources.awsAccount = 'not-used';
      spec.dataSources.costExplorer = 'not-used';
    }
    // Kiro on AgentCore reports its tool calls without their input, so the count would be a silent 0: leave it unknown.
    // Only a run that was allowed Cost Explorer gets a count: elsewhere a "0 calls" line would only be noise.
    const calls = !storedInputs(r).allowCostExplorer || (wf.engine === 'kiro' && runsOnAgentCore('kiro')) ? null : countCostExplorerCalls(evs);
    if (calls !== null) spec.dataSources.costExplorerCalls = calls;
    const version = await storeVersion(r, spec, { source: 'agent', workflowId, runId: runId || null, userId: r.created_by });
    // The person who clicked generate pays for the check; a failure here must not undo the stored review.
    try {
      const stored = await getCostReviewRepository().getVersionByNumber(r.id, version);
      const clicked = String(wf.created_by ?? r.created_by ?? '');
      if (stored && clicked) { await verifyVersion(r, stored, clicked); notifyProject(r.project_id, { id: r.id, verified: version }); }
    } catch (e) { console.warn('[cost-reviews] verification failed:', e); }
  } catch (e) {
    const msg = e instanceof CostReviewError ? e.message : String((e as Error)?.message ?? e);
    await failCostReviewRun(workflowId, `The cost review could not be stored: ${msg}`);
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

function readSpec(body: Record<string, unknown>): CostReview {
  if (body.spec === undefined || body.spec === null || body.spec === '') throw badRequest('Paste or upload a cost review (spec)');
  try {
    return validateCostReview(body.spec);
  } catch (e) {
    if (e instanceof CostReviewError) throw badRequest(e.message);
    throw e;
  }
}

/** Whether the caller's default Create AI would get the project's AWS keys (Claude or Kiro in the cloud). */
async function cloudAvailable(userId: string): Promise<boolean> {
  try { return forwardsProjectAwsKeys((await resolveCreateAi(userId, {})).engine); } catch { return false; }
}

export function registerCostReviewRoutes(): void {
  router.get('/api/projects/:id/cost-reviews', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const projectId = String(project.id);
    const rows = await getCostReviewRepository().listByProject(projectId);
    const account = await defaultAwsAccount(projectId);
    sendJson(res, 200, {
      reviews: await Promise.all(rows.map(reviewView)),
      limits: {
        repos: COST_REVIEW_LIMITS.repos,
        docs: COST_REVIEW_LIMITS.docs,
        nameChars: COST_REVIEW_LIMITS.nameChars,
        workloadChars: COST_REVIEW_LIMITS.workloadChars,
        jsonChars: COST_REVIEW_LIMITS.jsonChars,
        perProject: REVIEWS_PER_PROJECT,
        costExplorerCalls: COST_EXPLORER_CALLS,
      },
      regions: COST_REVIEW_REGIONS,
      hasAwsAccount: Boolean(account),
      awsRegion: account?.region ?? null,
      cloudAvailable: await cloudAvailable(req.user!.id),
      // The engines whose runs get the project's AWS keys, so the form follows the sign-in picked in it.
      awsEngines: (['claude-code', 'kiro'] as const).filter((e) => forwardsProjectAwsKeys(e)),
    });
  });

  router.post('/api/projects/:id/cost-reviews', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const projectId = String(project.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const name = str(body.name, 'Name', { max: COST_REVIEW_LIMITS.nameChars, optional: true }).trim();
    const leadAgent = str((body.leadAgent as string) ?? '', 'Lead agent', { max: 200, optional: true }).trim();
    const docIds = readDocIds(body.docIds);
    const { repoIds } = await repoContext(projectId, Array.isArray(body.repoIds) ? body.repoIds.map(String) : [], COST_REVIEW_LIMITS.repos);
    const attachments = await readAttachments(projectId, body.attachmentIds);
    const ai = await resolveCreateAi(req.user!.id, body);
    const inputs = { ...(await readInputs(projectId, body, null, ai)), docIds };
    await checkRoom(projectId);

    const title = (name || `Cost review: ${String(project.name ?? 'project')}`).slice(0, COST_REVIEW_LIMITS.nameChars);
    const id = newId('cr_');
    const ts = now();
    const created = await getCostReviewRepository().create({
      id,
      project_id: projectId,
      title,
      slug: await uniqueSlug(projectId, title),
      repo_ids: JSON.stringify(repoIds),
      inputs: JSON.stringify(inputs),
      doc_ids: JSON.stringify(docIds),
      status: 'generating',
      error: null,
      lead_agent: leadAgent,
      attachment_ids: JSON.stringify(attachments.ids),
      created_by: req.user!.id,
      created_at: ts,
      updated_at: ts,
    });
    let workflowId: string;
    try {
      workflowId = await startCostReviewGeneration(created, project, inputs, req.user!.id, attachments.rows, ai);
    } catch (e) {
      await getCostReviewRepository().delete(projectId, id);
      throw e;
    }
    sendJson(res, 200, { review: await reviewView(await getReview(projectId, id)), workflowId });
  });

  router.post('/api/projects/:id/cost-reviews/import', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const projectId = String(project.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const spec = readSpec(body);
    const name = str(body.name, 'Name', { max: COST_REVIEW_LIMITS.nameChars, optional: true }).trim();
    await checkRoom(projectId);
    const title = (name || spec.title).slice(0, COST_REVIEW_LIMITS.nameChars);
    const ts = now();
    const created = await getCostReviewRepository().create({
      id: newId('cr_'),
      project_id: projectId,
      title,
      slug: await uniqueSlug(projectId, title),
      repo_ids: '[]',
      inputs: JSON.stringify(emptyInputs(REGION_RE.test(spec.region) ? spec.region : DEFAULT_REGION)),
      doc_ids: '[]',
      status: 'ready',
      error: null,
      lead_agent: '',
      attachment_ids: '[]',
      created_by: req.user!.id,
      created_at: ts,
      updated_at: ts,
    });
    await storeVersion(created, spec, { source: 'import', workflowId: null, runId: null, userId: req.user!.id });
    sendJson(res, 200, { review: await reviewView(await getReview(projectId, created.id)) });
  });

  router.get('/api/projects/:id/cost-reviews/:rid', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const r = await getReview(String(project.id), req.params.rid);
    const latest = await getCostReviewRepository().getLatestVersion(r.id);
    sendJson(res, 200, {
      review: await reviewView(r),
      spec: latest ? parseJson<DerivedCostReview | null>(latest.spec, null) : null,
      latestVersion: latest ? versionView(latest) : null,
    });
  });

  router.delete('/api/projects/:id/cost-reviews/:rid', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const r = await getReview(String(project.id), req.params.rid);
    await getCostReviewRepository().delete(r.project_id, r.id);
    notifyProject(r.project_id, { id: r.id, deleted: true });
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/projects/:id/cost-reviews/:rid/refresh', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const r = await getReview(String(project.id), req.params.rid);
    if (r.pending_workflow_id) {
      sendJson(res, 409, { error: 'The cost review is already being written. Wait for that run to finish.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    const ai = await resolveCreateAi(req.user!.id, body);
    const inputs = await readInputs(r.project_id, body, storedInputs(r), ai);
    // The files attached when it was created that are still kept (attachments are not tied to a review, so an upload is
    // swept a day after it was made, like any unused one). With none left and no other source, prepareRun answers 400.
    const kept = await keptAttachmentRows(r.project_id, parseJson<string[]>(r.attachment_ids, []));
    const workflowId = await startCostReviewGeneration(r, project, inputs, req.user!.id, kept, ai);
    sendJson(res, 202, { review: await reviewView(await getReview(r.project_id, r.id)), workflowId });
  });

  router.post('/api/projects/:id/cost-reviews/:rid/import', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const r = await getReview(String(project.id), req.params.rid);
    const spec = readSpec((req.body ?? {}) as Record<string, unknown>);
    const version = await storeVersion(r, spec, { source: 'import', workflowId: null, runId: null, userId: req.user!.id });
    sendJson(res, 200, { review: await reviewView(await getReview(r.project_id, r.id)), version });
  });

  router.get('/api/projects/:id/cost-reviews/:rid/versions', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const r = await getReview(String(project.id), req.params.rid);
    sendJson(res, 200, { versions: (await getCostReviewRepository().listVersions(r.id)).map(versionView) });
  });

  const readVersion = async (projectId: string, rid: string, v: string) => {
    const r = await getReview(projectId, rid);
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw badRequest('Version must be a whole number from 1');
    const version = await getCostReviewRepository().getVersionByNumber(r.id, n);
    if (!version) throw notFound('Version not found');
    return { r, version };
  };

  router.get('/api/projects/:id/cost-reviews/:rid/versions/:v', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const { r, version } = await readVersion(String(project.id), req.params.rid, req.params.v);
    sendJson(res, 200, {
      version: versionView(version),
      spec: parseJson<DerivedCostReview | null>(version.spec, null),
      inputs: parseJson<CostReviewInputs | null>(version.inputs, null),
      verification: await currentVerification(r, version),
    });
  });

  router.post('/api/projects/:id/cost-reviews/:rid/versions/:v/verify', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const { r, version } = await readVersion(String(project.id), req.params.rid, req.params.v);
    if (r.pending_workflow_id) {
      sendJson(res, 409, { error: 'The cost review is being written. Verify it when the run is done.' });
      return;
    }
    await verifyVersion(r, version, req.user!.id, true);
    // What a reload shows: the stored verdicts with `stale` applied.
    const fresh = (await getCostReviewRepository().getVersionByNumber(r.id, version.version)) ?? version;
    sendJson(res, 200, { verification: await currentVerification(r, fresh) });
  });

  router.get('/api/projects/:id/cost-reviews/:rid/versions/:v/download', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const format = req.query.get('format') || 'json';
    if (!['json', 'md', 'docx'].includes(format)) throw badRequest('Format must be json, md or docx');
    const { r, version } = await readVersion(String(project.id), req.params.rid, req.params.v);
    const spec = parseJson<DerivedCostReview | null>(version.spec, null);
    if (!spec) throw notFound('Version not found');
    const base = `${r.slug}-v${version.version}.cost-review`;
    let buf: Buffer;
    let type: string;
    if (format === 'json') {
      buf = Buffer.from(JSON.stringify(spec, null, 2), 'utf8');
      type = 'application/json; charset=utf-8';
    } else {
      const md = costReviewMarkdown(spec, { title: r.title, version: version.version, createdAt: version.created_at, verification: await currentVerification(r, version) });
      if (format === 'md') {
        buf = Buffer.from(md, 'utf8');
        type = 'text/markdown; charset=utf-8';
      } else {
        buf = (await markdownToDocx(md)).buffer;
        type = 'application/vnd.openxmlformats-officedocument.wordprocessingml.document';
      }
    }
    res.writeHead(200, {
      'Content-Type': type,
      'Content-Disposition': `attachment; filename="${base}.${format}"`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  });
}
