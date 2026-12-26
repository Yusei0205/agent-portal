import fs from 'node:fs/promises';
import path from 'node:path';
import { router, sendJson } from './http.ts';
import type { PortalRequest, PortalResponse } from './http.ts';
import { config } from './config.ts';
import { getProjectRepository } from './repositories/projects.ts';
import { getAuthRepository } from './repositories/auth.ts';
import { getGitReposRepository } from './repositories/git-repos.ts';
import { readChecklist, writeChecklist, ChecklistConflict } from './repositories/project-checklists.ts';
import { parseCitation, parseEvidenceLines, formatEvidenceLines } from './evidence.ts';
import type { Citation, ResolveContext } from './evidence.ts';
import { verifyClaims, checkStale, repinStale, evidenceUsage, setEvidenceCap } from './evidence-verify.ts';
import { PROVIDERS, KINDS, analyzeRepository, generateChecklist, checklistMarkdown, claimText, ALERTS_ID } from './project-checklist-analysis.ts';
import type { Finding } from './readiness-rules.ts';
import { alertFinding } from './readiness-live.ts';
import { startChecklistGeneration, readGeneration, settleGeneration } from './checklist-generation.ts';
import type { Checklist, ChecklistItem, ChecklistTarget, RepoAnalysis } from './project-checklist-analysis.ts';

async function access(req: PortalRequest, res: PortalResponse, edit = false) {
  if (!req.user) { sendJson(res, 401, { error: 'Sign in to continue' }); return null; }
  const repo = getProjectRepository();
  const project = await repo.getProjectById(req.params.id);
  if (!project || project.archived) { sendJson(res, 404, { error: 'Project not found' }); return null; }
  if (req.user.is_admin) return project;
  const member = await repo.getMember(project.id, req.user.id);
  if (!member) { sendJson(res, 404, { error: 'Project not found' }); return null; }
  if (edit && !['owner', 'editor'].includes(member.access) && member.role !== 'owner') {
    sendJson(res, 403, { error: 'Project editor access required' }); return null;
  }
  return project;
}

export async function analyzeProject(projectId: string, slug: string): Promise<RepoAnalysis[]> {
  const repos = await getGitReposRepository().listByProject(projectId);
  const base = path.resolve(config.dataDir, 'projects', slug, 'repos');
  const results: RepoAnalysis[] = [];
  for (const repo of repos) {
    const root = path.resolve(base, repo.name);
    const relative = path.relative(base, root);
    let safe = relative !== '' && !relative.startsWith('..') && !path.isAbsolute(relative);
    try {
      const actualBase = await fs.realpath(base);
      const actualRoot = await fs.realpath(root);
      const actualRelative = path.relative(actualBase, actualRoot);
      safe = safe && actualRelative !== '' && !actualRelative.startsWith('..') && !path.isAbsolute(actualRelative);
    } catch { safe = false; }
    results.push(await analyzeRepository(root, safe ? repo : { ...repo, status: 'unavailable' }));
  }
  return results;
}

/** Called after clone/sync as well as by the explicit regenerate action. */
export async function regenerateProjectChecklist(projectId: string, slug: string, expectedRevision?: number): Promise<Checklist> {
  for (let attempt = 1; ; attempt++) {
    const previous = await readChecklist(projectId);
    // A page that is behind only the portal's own scans may go on; a scan keeps what is there.
    if (expectedRevision !== undefined && (expectedRevision > (previous?.revision ?? 0) || expectedRevision < (previous?.editedRevision ?? 0))) {
      throw new ChecklistConflict('Checklist changed. Reload before regenerating.');
    }
    const next = generateChecklist(previous, await analyzeProject(projectId, slug));
    try { await writeChecklist(projectId, previous, next); return next; }
    catch (error) {
      // The scan after a clone can write while this one reads the repositories.
      if (expectedRevision === undefined || attempt === 3 || !(error instanceof ChecklistConflict)) throw error;
    }
  }
}

function record(value: unknown): Record<string, unknown> {
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new Error('Expected an object.');
  return value as Record<string, unknown>;
}
function text(value: unknown, max: number, optional = false): string {
  if (typeof value !== 'string' || value.length > max || (!optional && !value.trim())) throw new Error(`Text must be ${optional ? '0' : '1'}–${max} characters.`);
  return value;
}
function identifier(value: unknown): string {
  const id = text(value, 100);
  if (!/^[a-zA-Z0-9_-]+$/.test(id)) throw new Error('Invalid item or provider id.');
  return id;
}
function list(value: unknown, max: number): unknown[] {
  if (!Array.isArray(value) || value.length > max) throw new Error(`Expected a list with up to ${max} entries.`);
  return value;
}
export function editChecklist(previous: Checklist | null, input: unknown, userId: string): Checklist {
  const body = record(input);
  if (body.revision !== (previous?.revision ?? 0)) throw new ChecklistConflict('Checklist changed. Reload before saving.');
  const targets: ChecklistTarget[] = list(body.targets, 20).map((v) => {
    const t = record(v);
    if (!PROVIDERS.includes(t.provider as ChecklistTarget['provider'])) throw new Error('Invalid provider.');
    return { id: identifier(t.id), provider: t.provider as ChecklistTarget['provider'], name: text(t.name, 120) };
  });
  if (new Set(targets.map((t) => t.id)).size !== targets.length) throw new Error('Provider ids must be unique.');
  const timestamp = new Date().toISOString();
  const signOffs = new Map<string, string>(body.signOff === undefined ? [] : list(body.signOff, 600).map((v) => { const s = record(v); return [identifier(s.itemId), text(s.statement, 1000)]; }));
  const items: ChecklistItem[] = list(body.items, 600).map((v) => {
    const i = record(v);
    const id = identifier(i.id);
    const old = previous?.items.find((item) => item.id === id);
    const targetId = text(i.targetId, 100, true);
    if (targetId && !targets.some((t) => t.id === targetId)) throw new Error('Item refers to an unknown provider.');
    if (!KINDS.includes(i.kind as ChecklistItem['kind'])) throw new Error('Invalid checklist kind.');
    if (i.owner !== undefined && !['team', 'client', 'vendor'].includes(String(i.owner))) throw new Error('Invalid owner.');
    const cites = (key: 'needCitations' | 'doneCitations') => i[key] === undefined ? undefined : list(i[key], 10).map((c, n) => parseCitation(c, `${key}[${n}]`));
    // The page's short-form "Evidence it is done" text: when it was edited (differs from the stored citations' form), it is
    // what the done citations are; otherwise `doneCitations` is, so an API client that edits the list directly still can.
    const doneText = i.doneEvidence === undefined ? undefined : text(i.doneEvidence, 5000, true);
    const doneLines = doneText === undefined || doneText.trim() === formatEvidenceLines(old?.doneCitations) ? undefined : parseEvidenceLines(doneText, 'Evidence it is done');
    if (doneLines && doneLines.length > 10) throw new Error('Evidence it is done: at most 10 lines.');
    if (!['pending', 'in_progress', 'approved', 'blocked', 'not_applicable'].includes(String(i.status))) throw new Error('Invalid review status.');
    const item: ChecklistItem = {
      id, targetId, kind: i.kind as ChecklistItem['kind'], category: text(i.category, 120), resource: text(i.resource, 240),
      requirement: text(i.requirement, 4000), evidence: list(i.evidence, 80).map((e) => text(e, 500)),
      status: i.status as ChecklistItem['status'], notes: text(i.notes, 4000, true), reviewedBy: old?.reviewedBy ?? null, reviewedAt: old?.reviewedAt ?? null,
    };
    if (i.owner !== undefined) item.owner = i.owner as ChecklistItem['owner'];
    if (i.waitingFor !== undefined && i.waitingFor !== '') item.waitingFor = text(i.waitingFor, 500);
    const need = cites('needCitations'), done = doneLines ?? cites('doneCitations');
    if (need?.length) item.needCitations = need;
    if (done?.length) item.doneCitations = done;
    // Verdicts and sign-off are server-set; changed citations or claim text void the old verdict until it is re-verified.
    const verification = { ...old?.verification };
    for (const [slot, key] of [['need', 'needCitations'], ['done', 'doneCitations']] as const) {
      if (!verification[slot] || !old) continue;
      if (JSON.stringify(old[key]) !== JSON.stringify(item[key])) verification[slot] = { status: 'not verified', reason: 'Citations changed; verify again', checkedAt: timestamp, key: '', sources: [] };
      else if (claimText(old, slot) !== claimText(item, slot)) verification[slot] = { status: 'not verified', reason: 'The requirement changed; verify again', checkedAt: timestamp, key: '', sources: [] };
    }
    if (verification.need || verification.done) item.verification = verification;
    if (old?.origin) item.origin = old.origin;
    const sign = signOffs.get(id);
    if (sign) item.signedOff = { by: userId, at: timestamp, statement: sign };
    else if (old?.signedOff) item.signedOff = old.signedOff;
    if (item.status === 'approved' && (old?.status !== 'approved' || old.verification?.done?.status === 'supported') && item.verification?.done?.status !== 'supported' && !item.signedOff) throw new Error('Needs supported evidence or a sign-off');
    if (!old || ['status', 'category', 'resource', 'requirement', 'notes', 'targetId', 'kind', 'evidence', 'owner', 'waitingFor', 'needCitations', 'doneCitations', 'signedOff'].some((key) => JSON.stringify(old[key as keyof ChecklistItem]) !== JSON.stringify(item[key as keyof ChecklistItem]))) {
      item.reviewedBy = userId; item.reviewedAt = timestamp;
    }
    return item;
  });
  if (new Set(items.map((i) => i.id)).size !== items.length) throw new Error('Item ids must be unique.');
  for (const id of signOffs.keys()) if (!items.some((i) => i.id === id)) throw new Error('Sign-off refers to an unknown item.');
  const deleted = previous?.items.filter((i) => !items.some((n) => n.id === i.id)).map((i) => i.id) ?? [];
  const suppressed = [...new Set([...(previous?.suppressed ?? []), ...deleted])].filter((id) => !items.some((i) => i.id === id));
  return { version: 1, revision: (previous?.revision ?? 0) + 1, generatedAt: previous?.generatedAt ?? null, updatedAt: timestamp, targets, items, suppressed, analysis: previous?.analysis ?? [], editedRevision: (previous?.revision ?? 0) + 1 };
}
const evidenceContext = (project: { id: string; slug: string }): ResolveContext => ({ projectId: project.id, projectSlug: project.slug, cache: new Map() });
/** A generated row cites its run and attachments: its `origin`, else the stored source refs (`run:<id>#…`, `attachment:<id>:…`). */
function itemContext(ctx: ResolveContext, i: ChecklistItem): ResolveContext {
  if (i.origin) return { ...ctx, runId: i.origin.runId, attachmentIds: i.origin.attachmentIds };
  const refs = [i.verification?.need, i.verification?.done].flatMap((v) => v?.sources ?? []).map((s) => s.ref);
  const runId = refs.find((r) => r.startsWith('run:'))?.slice(4).split('#')[0];
  return { ...ctx, runId, attachmentIds: refs.filter((r) => r.startsWith('attachment:')).map((r) => r.split(':')[1]) };
}
const citedBy = (i: ChecklistItem, slot: 'need' | 'done'): Citation[] => (slot === 'need' ? i.needCitations : i.doneCitations) ?? [];

/** What a reader sees: `stale` applied (no model call) and `legacyApproved` computed; never stored. */
async function present(project: { id: string; slug: string }, doc: Checklist | null): Promise<Checklist | null> {
  if (!doc) return doc;
  const ctx = evidenceContext(project);
  const findings = new Map(doc.analysis.flatMap((a) => Object.entries(a.findings ?? {})));
  const alerts = doc.items.some((i) => i.id === ALERTS_ID) ? await alertFinding(project.id).catch((): Finding => { const detail = 'Alert settings could not be read'; return { state: 'missing', detail, evidence: [], fixGoal: `Set up pipeline alerts for this project: ${detail}` }; }) : null;
  const ids = [...new Set(doc.items.flatMap((i) => [i.reviewedBy, i.signedOff?.by]).filter((id): id is string => !!id))];
  const names = new Map(await Promise.all(ids.map(async (id) => [id, (await getAuthRepository().getUserById(id))?.name ?? id] as const)));
  const items = await Promise.all(doc.items.map(async (i) => {
    const out: ChecklistItem = { ...i };
    if (i.reviewedBy) out.reviewedByName = names.get(i.reviewedBy);
    if (i.signedOff) out.signedOffByName = names.get(i.signedOff.by);
    if (i.verification) {
      out.verification = { ...i.verification };
      for (const slot of ['need', 'done'] as const) if (out.verification[slot]) out.verification[slot] = await checkStale(out.verification[slot]!, citedBy(i, slot), itemContext(ctx, i));
    }
    if (i.status === 'approved' && !i.verification?.done && !i.signedOff) out.legacyApproved = true;
    out.doneEvidence = formatEvidenceLines(i.doneCitations);
    const finding = i.id === ALERTS_ID ? alerts : findings.get(i.id);
    if (finding) {
      out.finding = finding;
      if (finding.state === 'missing') out.fix = i.id === ALERTS_ID ? { action: 'tab', tab: 'pipelines' } : { action: 'session', goal: finding.fixGoal };
    }
    return out;
  }));
  return { ...doc, items };
}
function failure(res: PortalResponse, error: unknown) {
  if (error instanceof ChecklistConflict) sendJson(res, 409, { error: error.message });
  else if ((error as Error).message.startsWith('Checklist is too large')) sendJson(res, 400, { error: (error as Error).message });
  else throw error;
}

export function registerProjectChecklistRoutes(): void {
  router.get('/api/projects/:id/checklists', async (req, res) => {
    const project = await access(req, res);
    if (!project) return;
    // Settle first: closing out a cut-off generation merges its held rows.
    const generation = await settleGeneration(project.id);
    sendJson(res, 200, { checklist: await present(project, await readChecklist(project.id)), generation });
  });
  router.post('/api/projects/:id/checklists/lifecycle', async (req, res) => {
    const project = await access(req, res, true);
    if (!project) return;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
    const workflowId = await startChecklistGeneration(project, req.user!.id, body);
    sendJson(res, 200, { workflowId, generation: readGeneration(project.id) });
  });
  router.post('/api/projects/:id/checklists/generate', async (req, res) => {
    const project = await access(req, res, true);
    if (!project) return;
    const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? req.body as Record<string, unknown> : {};
    if (!Number.isInteger(body.revision) || Number(body.revision) < 0) { sendJson(res, 400, { error: 'A revision is required.' }); return; }
    try { sendJson(res, 200, { checklist: await present(project, await regenerateProjectChecklist(project.id, project.slug, Number(body.revision))) }); }
    catch (error) { failure(res, error); }
  });
  router.put('/api/projects/:id/checklists', async (req, res) => {
    const project = await access(req, res, true);
    if (!project) return;
    const previous = await readChecklist(req.params.id);
    let next: Checklist;
    try { next = editChecklist(previous, req.body, req.user!.id); }
    catch (error) { sendJson(res, error instanceof ChecklistConflict ? 409 : 400, { error: (error as Error).message }); return; }
    try { await writeChecklist(req.params.id, previous, next); }
    catch (error) {
      if ((error as Error).message.startsWith('Checklist is too large')) { sendJson(res, 400, { error: (error as Error).message }); return; }
      failure(res, error); return;
    }
    sendJson(res, 200, { checklist: await present(project, next) });
  });
  router.post('/api/projects/:id/checklists/items/:itemId/verify', async (req, res) => {
    const project = await access(req, res, true);
    if (!project) return;
    const previous = await readChecklist(project.id);
    const item = previous?.items.find((i) => i.id === req.params.itemId);
    if (!previous || !item) { sendJson(res, 404, { error: 'Checklist item not found' }); return; }
    const ctx = itemContext(evidenceContext(project), item);
    // A repo citation that went stale is cited at the clone's head, so the claim is judged against the current code.
    const [needCitations, doneCitations] = await Promise.all([repinStale(citedBy(item, 'need'), ctx), repinStale(citedBy(item, 'done'), ctx)]);
    const checked: ChecklistItem = { ...item, ...(needCitations.length ? { needCitations } : {}), ...(doneCitations.length ? { doneCitations } : {}) };
    const claims = (['need', 'done'] as const).map((slot) => ({ id: slot, text: claimText(checked, slot), citations: citedBy(checked, slot) }));
    // A click with no sign-in throws (HttpError 400) before anything is written.
    const result = await verifyClaims(claims, { ...ctx, userId: req.user!.id, requireModel: true, previous: item.verification as Record<string, never> | undefined });
    const next: Checklist = { ...previous, revision: previous.revision + 1, editedRevision: previous.revision + 1, updatedAt: new Date().toISOString(), items: previous.items.map((i) => i.id === item.id ? { ...checked, verification: { need: result.need, done: result.done } } : i) };
    try { await writeChecklist(project.id, previous, next); } catch (error) { failure(res, error); return; }
    sendJson(res, 200, { checklist: await present(project, next) });
  });
  // The month's verifier calls and the monthly cap, shown where verification is started (checklists and cost reviews).
  router.get('/api/projects/:id/evidence/usage', async (req, res) => {
    const project = await access(req, res);
    if (!project) return;
    const member = req.user!.is_admin ? null : await getProjectRepository().getMember(project.id, req.user!.id);
    const canEdit = Boolean(req.user!.is_admin || (member && (['owner', 'editor'].includes(member.access) || member.role === 'owner')));
    sendJson(res, 200, { ...evidenceUsage(project.id), canEdit });
  });
  router.put('/api/projects/:id/evidence/usage', async (req, res) => {
    const project = await access(req, res, true);
    if (!project) return;
    const cap = (req.body as { cap?: unknown } | null)?.cap;
    if (!Number.isInteger(cap) || (cap as number) < 0 || (cap as number) > 10000) { sendJson(res, 400, { error: 'The monthly limit must be a whole number from 0 to 10000.' }); return; }
    await setEvidenceCap(project.id, cap as number);
    sendJson(res, 200, { ...evidenceUsage(project.id), canEdit: true });
  });
  router.get('/api/projects/:id/checklists/export', async (req, res) => {
    const project = await access(req, res);
    if (!project) return;
    const format = req.query.get('format') ?? 'json';
    if (!['json', 'markdown'].includes(format)) { sendJson(res, 400, { error: 'Choose json or markdown.' }); return; }
    const doc = await present(project, await readChecklist(req.params.id));
    if (!doc) { sendJson(res, 404, { error: 'Generate a checklist first.' }); return; }
    res.setHeader('Content-Disposition', `attachment; filename="checklists.${format === 'json' ? 'json' : 'md'}"`);
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Type', format === 'json' ? 'application/json; charset=utf-8' : 'text/markdown; charset=utf-8');
    res.end(format === 'json' ? JSON.stringify(doc, null, 2) : checklistMarkdown(doc));
  });
}
