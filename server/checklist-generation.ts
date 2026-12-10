/**
 * Lifecycle checklist written by an agent (Setup › Checklists, "Generate lifecycle checklist").
 *
 * One single-run session (the cost review pattern) of at most 3 turns. The agent writes checklist-rows.json; each row's
 * "why needed" is verified on the subscription of the person who clicked. Supported rows are merged at once; the rest go back
 * to the session as one follow-up turn (at most 2 rounds). Rows still not supported after that, or when the session can take
 * no further turn, are merged as `pending` with their verdict and listed in one Inbox item.
 * State: setting `checklist.generation.<projectId>` = {workflowId, round, ...}.
 */
import fs from 'node:fs';
import path from 'node:path';
import type { Row } from './db.ts';
import { getDb } from './db.ts';
import { getSetting, setSetting } from './settings.ts';
import { HttpError, badRequest, newId, now, parseJson, withLock } from './util.ts';
import { config } from './config.ts';
import { emit } from './events.ts';
import { resolveCreateAi } from './create-ai.ts';
import { repoContext, stageKnowledgeDocs } from './create-context.ts';
import { validateAttachmentIds, stageAttachmentsToWorkDir, buildAttachmentPromptBlock } from './ai-attachments.ts';
import { createWorkDir } from './workflows/working-copies.ts';
import { getSessionsRepository } from './repositories/sessions.ts';
import { getProjectRow } from './project-access.ts';
import { turnsInProcessing } from './checklist-turns.ts';
import { createInboxItem } from './inbox.ts';
import { parseCitation } from './evidence.ts';
import { redactSecrets } from './agentcore-memory.ts';
import type { Citation } from './evidence.ts';
import { verifyClaims } from './evidence-verify.ts';
import { CITATION_SHAPES, COST_REVIEW_LIMITS, costReviewFromReply } from './cost-review-spec.ts';
import { findRunFile, runEvents, finalReply } from './cost-reviews.ts';
import { readChecklist, writeChecklist, ChecklistConflict } from './repositories/project-checklists.ts';
import { KINDS, stableId, claimText } from './project-checklist-analysis.ts';
import type { Checklist, ChecklistItem } from './project-checklist-analysis.ts';

export const ROWS_FILE = 'checklist-rows.json';
const MAX_ROWS = 60;
const SEND_BACK_ROUNDS = 2;
/** Verdicts the agent can fix with better citations (§5). `not verified` (no sign-in, cap, verifier failure) is not sent back. */
const SEND_BACK = new Set(['unsupported', 'partly', 'source missing', 'no citation']);
/** A session that ended this long ago without closing its generation was cut off (for example by a restart). */
const STALL_MS = 5 * 60_000;

interface Generation {
  workflowId: string; round: number; attachmentIds: string[];
  /** Rows sent back in the current round, merged with their verdict if the round brings nothing better. */
  held?: ChecklistItem[];
  finishedAt?: string; error?: string;
}

const key = (projectId: string) => `checklist.generation.${projectId}`;
export function readGeneration(projectId: string): Generation | null {
  return parseJson<Generation | null>(getSetting(getDb(), key(projectId)), null);
}
/** Only the generation that owns the setting writes it, so a run that outlived a newer click cannot overwrite it. */
async function saveGeneration(projectId: string, gen: Generation): Promise<void> {
  const current = readGeneration(projectId);
  if (current && current.workflowId !== gen.workflowId) return;
  await setSetting(getDb(), key(projectId), JSON.stringify(gen));
}

type RunStarter = (workflowId: string) => Promise<void>;
async function startGenerationRun(workflowId: string): Promise<void> {
  const prepError = await (await import('./agent/repo-prep.ts')).prepareReposBeforeRun(workflowId);
  if (prepError) {
    await failChecklistGeneration(workflowId, prepError);
    await getSessionsRepository().updateWorkflow(workflowId, { status: 'failed', updated_at: now() });
    return;
  }
  await (await import('./workflows/driver.ts')).startRun(workflowId);
}
let runStarter: RunStarter = startGenerationRun;
/** Tests replace how a run is started, so no agent is reached. null puts the real one back. */
export function setChecklistRunStarterForTests(fn: RunStarter | null): void { runStarter = fn ?? startGenerationRun; }

function prompt(o: { project: string; repos: { name: string; slug: string; branch: string }[]; docs: boolean; targets: string[] }): string {
  return [
    'Lifecycle checklist request',
    `Write the lifecycle checklist of the project "${o.project}": the things that have to be done, and by whom, to set it up, build it, deploy it, secure it, connect third parties and go live.`,
    o.repos.length ? `The code is in:\n${o.repos.map((r) => `- "${r.name}": a read-only copy of the ${r.branch} branch is in repos/${r.slug}/`).join('\n')}` : 'There is no code to read.',
    o.docs ? 'Project documents (solution design, FSD, notes) are in docs/md/ in your working folder.' : '',
    'Attached files, if any, are in your working folder.',
    o.targets.length ? `Deployment targets already listed: ${o.targets.join(', ')}.` : '',
    `Give rows of six kinds: "setup", "build", "deployment", "security", "third_party" and "golive". A row is one thing to do that the sources show is needed; leave out what they do not support.`,
    `Every row cites why it is needed in "needCitations", with sources the portal can open and check (at most 5 per row; a row with none is sent back): ${CITATION_SHAPES}`,
    `"owner" is "team" (us), "client" or "vendor". Third-party rows name who must act, and every row we are waiting on says what we wait for and from whom in "waitingFor".`,
    `Write ${ROWS_FILE} in your working folder (not inside repos/), at most ${MAX_ROWS} rows, in exactly this shape:`,
    '{"rows":[{"kind":"third_party","category":"Access","requirement":"The client creates the IAM role the portal deploys with","owner":"client","waitingFor":"IAM role ARN from the client","needCitations":[{"kind":"doc","doc":"design-1a2b3c.md","section":"Access"}]}]}',
    'When the file is written, end your reply with the same JSON in one fenced ```json block (the portal reads it from there when it cannot see your folder).',
    'Do not change anything inside repos/ and do not create any other file. Never write access keys, secret keys, passwords or tokens.',
  ].filter(Boolean).join('\n');
}

/** POST /api/projects/:id/checklists/lifecycle: stage the sources and start the session. 409 while one runs. */
export async function startChecklistGeneration(project: { id: string; slug: string; name?: string }, userId: string, body: Record<string, unknown>): Promise<string> {
  // shortcut: in-process lock; two portal instances could both start one. Upgrade to a conditional write if that matters.
  return withLock(key(project.id), async () => {
    const sessions = getSessionsRepository();
    // Running until its state is finished, also while a finished turn is being verified.
    const gen = await settleGeneration(project.id);
    if (gen && !gen.finishedAt) throw new HttpError(409, 'A lifecycle checklist is already being generated. Wait for it to finish.');
    const docIds = [...new Set((Array.isArray(body.docIds) ? body.docIds : []).map(String))];
    if (docIds.length > COST_REVIEW_LIMITS.docs) throw badRequest(`Pick at most ${COST_REVIEW_LIMITS.docs} Knowledge documents`);
    const { repoIds, promptRepos } = await repoContext(project.id, Array.isArray(body.repoIds) ? body.repoIds.map(String) : [], COST_REVIEW_LIMITS.repos);
    const attachmentIds = Array.isArray(body.attachmentIds) ? body.attachmentIds.map(String) : [];
    let attachmentRows: Row[] = [];
    if (attachmentIds.length) {
      const { error, rows } = await validateAttachmentIds(project.id, attachmentIds);
      if (error) throw badRequest(error);
      attachmentRows = (rows ?? []) as Row[];
    }
    const ai = await resolveCreateAi(userId, body);
    const workflowId = newId('w_');
    const workDir = await createWorkDir(workflowId, path.join(config.dataDir, 'projects', project.slug));
    let goal: string;
    try {
      const staged = attachmentRows.length ? await stageAttachmentsToWorkDir(attachmentRows, workDir) : [];
      const docs = await stageKnowledgeDocs(project.id, project.slug, docIds, workDir);
      if (!repoIds.length && !docs && !staged.length) throw badRequest('Pick a repository, a ready Knowledge document or an attachment for the agent to read.');
      const targets = (await readChecklist(project.id))?.targets.map((t) => `${t.name} (${t.provider})`) ?? [];
      goal = prompt({ project: project.name ?? 'project', repos: promptRepos, docs: docs > 0, targets });
      if (staged.length) goal += buildAttachmentPromptBlock(staged);
    } catch (e) {
      fs.rmSync(workDir, { recursive: true, force: true });
      throw e;
    }
    const ts = now();
    await sessions.createWorkflow({
      id: workflowId, project_id: project.id, goal, status: 'pending', engine: ai.engine,
      // A one-shot run cannot ask for approval, and the agent has to write the file.
      trust_tools: ai.engine === 'demo' ? 0 : 1,
      lead_agent: null, workspace_id: null, output_files_enabled: 0, repo_ids: JSON.stringify(repoIds),
      // The first turn and at most two send-back turns.
      iteration_count: 0, max_iterations: 1 + SEND_BACK_ROUNDS,
      credential_id: ai.credential_id, model: ai.model, aws_access: 'none', created_by: userId, created_at: ts, updated_at: ts,
    });
    await sessions.updateWorkflow(workflowId, { work_dir: workDir });
    await setSetting(getDb(), key(project.id), JSON.stringify({ workflowId, round: 0, attachmentIds: attachmentRows.map((a) => String(a.id)) } satisfies Generation));
    try { emit(project.id, { type: 'workflow.created', id: workflowId }); } catch { /* best effort */ }
    const start = runStarter;
    setTimeout(() => {
      start(workflowId).catch(async (e) => {
        await failChecklistGeneration(workflowId, `The run could not start: ${String((e as Error)?.message ?? e)}`).catch(() => undefined);
        const wf = await sessions.getWorkflowById(workflowId).catch(() => null);
        if (wf?.status === 'pending') await sessions.updateWorkflow(workflowId, { status: 'failed', updated_at: now() }).catch(() => undefined);
      });
    }, 0);
    return workflowId;
  });
}

/**
 * The generation state, closed out first when its session ended without closing it (a restart while a turn was being
 * verified): held rows go to the Inbox and the state gets `finishedAt` with an error note. Called on read and before a start.
 */
export async function settleGeneration(projectId: string): Promise<Generation | null> {
  const gen = readGeneration(projectId);
  if (!gen || gen.finishedAt || turnsInProcessing.has(gen.workflowId)) return gen;
  const sessions = getSessionsRepository();
  const wf = await sessions.getWorkflowById(gen.workflowId);
  if (wf && (wf.status === 'pending' || wf.status === 'running' || await sessions.getActiveRun(gen.workflowId))) return gen;
  // Idle since the latest of the run's end and the session's last change (last_turn_at alone can be a turn's start).
  const run = (await sessions.listRunsByWorkflow(gen.workflowId, 1))[0];
  const last = Math.max(0, ...[wf?.updated_at, wf?.last_turn_at, run?.finished_at].map((t) => Date.parse(String(t ?? ''))).filter((t) => !Number.isNaN(t)));
  if (wf && Date.now() - last < STALL_MS) return gen;
  await finish(projectId, gen, gen.held ?? [], 'The generation stopped before it finished. Generate again if rows are missing.');
  return readGeneration(projectId);
}

/** Whether `workflowId` is the project's unfinished lifecycle checklist generation (review-lifecycle.ts). */
export function isChecklistGeneration(projectId: string, workflowId: string): boolean {
  const gen = readGeneration(projectId);
  return Boolean(gen && gen.workflowId === workflowId && !gen.finishedAt);
}

/** The agent's rows as checklist items; an invalid row is skipped and a bad citation dropped, each with a note. */
function readRows(source: string): { items: ChecklistItem[]; notes: string[]; dropped: Map<string, string> } {
  const parsed = JSON.parse(source) as { rows?: unknown };
  if (!Array.isArray(parsed?.rows)) throw new Error(`${ROWS_FILE} has no "rows" list`);
  const items: ChecklistItem[] = [], notes: string[] = [], dropped = new Map<string, string>();
  for (const [n, raw] of parsed.rows.slice(0, MAX_ROWS).entries()) {
    const r = (raw && typeof raw === 'object' ? raw : {}) as Record<string, unknown>;
    // Agent-written text is scrubbed like a cost review field: secrets redacted, one line, capped.
    const text = (v: unknown, max: number) => typeof v === 'string' && v.trim() && v.length <= max ? redactSecrets(v.replace(/\s*\n\s*/g, ' ').trim()) : '';
    const category = text(r.category, 120), requirement = text(r.requirement, 1000);
    if (!KINDS.includes(r.kind as ChecklistItem['kind']) || !category || !requirement || !['team', 'client', 'vendor'].includes(String(r.owner))) {
      notes.push(`rows[${n}] was ignored: it needs a kind of ${KINDS.join(', ')}, a category, a requirement (up to 1000 characters) and an owner of team, client or vendor`);
      continue;
    }
    const kind = r.kind as ChecklistItem['kind'];
    const cites: Citation[] = [], bad: string[] = [];
    for (const [c, v] of (Array.isArray(r.needCitations) ? r.needCitations : []).slice(0, 5).entries()) {
      try {
        const cite = parseCitation(v, `needCitations[${c}]`) as Record<string, unknown>;
        for (const k of ['repo', 'path', 'doc', 'section', 'name', 'command']) {
          if (typeof cite[k] !== 'string') continue;
          if ((cite[k] as string).length > COST_REVIEW_LIMITS.shortChars) throw new Error(`needCitations[${c}].${k} is longer than ${COST_REVIEW_LIMITS.shortChars} characters`);
          cite[k] = text(cite[k], COST_REVIEW_LIMITS.shortChars);
        }
        cites.push(cite as Citation);
      } catch (e) { bad.push(redactSecrets((e as Error).message)); }
    }
    const id = stableId(`lifecycle:${kind}:${category}:${requirement}`);
    if (bad.length) dropped.set(id, `${bad.length} citation${bad.length > 1 ? 's' : ''} ignored: ${bad.join('; ')}`);
    const waitingFor = text(r.waitingFor, 500);
    items.push({
      id, targetId: '', kind, category, resource: 'Project', requirement, evidence: [], status: 'pending', notes: '',
      reviewedBy: null, reviewedAt: null, owner: r.owner as ChecklistItem['owner'],
      ...(waitingFor ? { waitingFor } : {}), ...(cites.length ? { needCitations: cites } : {}),
    });
  }
  return { items, notes, dropped };
}

const same = (i: ChecklistItem) => `${i.kind}\n${i.category}\n${i.requirement}`;

/** Add rows not already in the checklist (same kind, category and requirement) and not deleted by a person. */
async function mergeRows(projectId: string, rows: ChecklistItem[]): Promise<void> {
  for (let attempt = 0; rows.length; attempt++) {
    const previous = await readChecklist(projectId);
    const base: Checklist = previous ?? { version: 1, revision: 0, generatedAt: null, updatedAt: now(), targets: [], items: [], suppressed: [], analysis: [] };
    const seen = new Set(base.items.map(same));
    const add = rows.filter((r) => !base.suppressed.includes(r.id) && !seen.has(same(r)) && seen.add(same(r)));
    if (!add.length) return;
    // shortcut: rows past the 600-item limit are dropped without a note; add one if projects reach it.
    const items = [...base.items, ...add].slice(0, 600);
    try { await writeChecklist(projectId, previous, { ...base, revision: base.revision + 1, updatedAt: now(), items }); return; }
    catch (e) { if (!(e instanceof ChecklistConflict) || attempt >= 2) throw e; }
  }
}

/** End the generation: merge the rows still not supported as pending with their verdict, and list them for a person. */
async function finish(projectId: string, gen: Generation, rows: ChecklistItem[], error = ''): Promise<void> {
  try {
    await mergeRows(projectId, rows);
    if (rows.length) {
      await createInboxItem({
        type: 'blocked', projectId, workflowId: gen.workflowId,
        payload: {
          kind: 'checklist-unverified',
          message: `${rows.length} lifecycle checklist row${rows.length > 1 ? 's are' : ' is'} not supported by ${rows.length > 1 ? 'their' : 'its'} citations: check or sign off in Setup › Checklists. ${rows.map((r) => `${r.requirement.slice(0, 80)} (${r.verification?.need?.status})`).join('; ')}`,
          rows: rows.map((r) => ({ id: r.id, kind: r.kind, requirement: r.requirement, status: r.verification?.need?.status, reason: r.verification?.need?.reason })),
        },
      });
    }
  } catch (e) { error = error || `The checklist rows could not be stored: ${(e as Error).message}`; }
  const { held: _held, ...rest } = gen;
  await saveGeneration(projectId, { ...rest, finishedAt: now(), ...(error ? { error: error.slice(0, 600) } : {}) });
}

/** A turn of the generation ended (review-lifecycle.ts): verify its rows, merge, send back or finish. */
export async function processChecklistGeneration(workflowId: string, runId: string, workDir: string): Promise<void> {
  turnsInProcessing.add(workflowId);
  try {
    const wf = await getSessionsRepository().getWorkflowById(workflowId);
    if (!wf?.project_id) return;
    const projectId = String(wf.project_id);
    const gen = readGeneration(projectId);
    if (!gen || gen.workflowId !== workflowId || gen.finishedAt) return;
    await processTurn(projectId, wf, gen, runId, workDir);
  } finally { turnsInProcessing.delete(workflowId); }
}

async function processTurn(projectId: string, wf: { created_by?: unknown }, gen: Generation, runId: string, workDir: string): Promise<void> {
  const sessions = getSessionsRepository();
  const workflowId = gen.workflowId;
  let rows: ReturnType<typeof readRows>;
  try {
    const file = findRunFile(workDir, ROWS_FILE);
    let source = file ? fs.readFileSync(file, 'utf8') : '';
    // A later round must not read this round's file again.
    if (file) fs.rmSync(file, { force: true });
    if (!source.trim()) source = costReviewFromReply(finalReply(await runEvents(runId)), 'rows') ?? '';
    if (!source.trim()) throw new Error(`The agent finished without writing ${ROWS_FILE}.`);
    rows = readRows(source);
  } catch (e) {
    await finish(projectId, gen, gen.held ?? [], (e as Error).message);
    return;
  }
  try {
    const project = await getProjectRow(projectId);
    const ctx = { projectId, projectSlug: String(project?.slug ?? ''), cache: new Map<string, Promise<unknown>>(), runId: runId || undefined, attachmentIds: gen.attachmentIds };
    const result = await verifyClaims(rows.items.map((i) => ({ id: i.id, text: claimText(i, 'need'), citations: i.needCitations ?? [] })), { ...ctx, userId: String(wf.created_by ?? '') });
    for (const i of rows.items) {
      const note = rows.dropped.get(i.id);
      i.verification = { need: note ? { ...result[i.id], reason: `${result[i.id].reason} (${note})` } : result[i.id] };
      // Server-set: where the row's run and attachment citations are read from on a later Verify or open.
      i.origin = { ...(runId ? { runId } : {}), attachmentIds: gen.attachmentIds };
    }
    const rest = rows.items.filter((i) => SEND_BACK.has(String(i.verification?.need?.status)));
    // Supported rows, and rows the verifier could not judge (a person can Verify them later), are merged at once.
    await mergeRows(projectId, rows.items.filter((i) => !rest.includes(i)));
    let current = gen;
    if (rest.length && gen.round < SEND_BACK_ROUNDS) {
      const round = gen.round + 1;
      current = { ...gen, round, held: rest };
      await saveGeneration(projectId, current);
      const body = [
        `Round ${round} of ${SEND_BACK_ROUNDS}: these checklist rows are not supported by their citations. Rewrite ${ROWS_FILE} with only these rows, each with citations that show why it is needed (leave a row out only if it is not needed), and end your reply with the same JSON in a \`\`\`json block.`,
        ...rest.map((i) => `- ${i.id} [${i.kind}] ${i.category}: ${i.requirement} — ${i.verification?.need?.status}: ${i.verification?.need?.reason}`),
        ...rows.notes.map((n) => `- ${n}`),
      ].join('\n');
      await sessions.appendWorkflowEvent({ workflow_id: workflowId, kind: 'human', body, data: JSON.stringify({ by: 'system', checklistSendBack: round }), created_at: now() });
      // continueWithQueuedMessages never throws: false means no turn could start (for example the iteration limit).
      if (await (await import('./workflows/driver.ts')).continueWithQueuedMessages(workflowId)) return;
    }
    await finish(projectId, current, rest);
  } catch (e) {
    await finish(projectId, gen, gen.held ?? [], `The checklist rows could not be checked: ${(e as Error).message}`);
  }
}

/** The run failed or was cancelled: rows held for a send-back still go to a person. */
export async function failChecklistGeneration(workflowId: string, reason: string): Promise<void> {
  const wf = await getSessionsRepository().getWorkflowById(workflowId);
  if (!wf?.project_id) return;
  const gen = readGeneration(String(wf.project_id));
  if (!gen || gen.workflowId !== workflowId || gen.finishedAt) return;
  await finish(String(wf.project_id), gen, gen.held ?? [], reason);
}
