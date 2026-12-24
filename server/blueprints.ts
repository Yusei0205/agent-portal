/**
 * Blueprints API: an agent explains a system (or designs one) as a structured spec, and the portal draws it.
 *
 * A blueprint is made by an agent session from a project's repositories and a brief (see blueprint-spec.ts for the format
 * and the prompt), or imported from a blueprint.json someone already has. Each new spec is a version; the latest is shown.
 *
 * Routes:
 *   GET    /api/projects/:id/blueprints                           — list, modes and limits (viewer)
 *   POST   /api/projects/:id/blueprints                           — create + start an agent run (editor)
 *   POST   /api/projects/:id/blueprints/import                    — create from a spec, no agent (editor)
 *   GET    /api/projects/:id/blueprints/:bid                      — the blueprint and its latest spec (viewer)
 *   DELETE /api/projects/:id/blueprints/:bid                      — delete with all versions (editor)
 *   POST   /api/projects/:id/blueprints/:bid/refresh              — start a new run, optionally with a new brief (editor)
 *   POST   /api/projects/:id/blueprints/:bid/import               — add a version from a spec (editor)
 *   GET    /api/projects/:id/blueprints/:bid/versions             — the versions, newest first, without specs (viewer)
 *   GET    /api/projects/:id/blueprints/:bid/versions/:v          — one version with its spec (viewer)
 *   GET    /api/projects/:id/blueprints/:bid/versions/:v/download — that spec as blueprint.json (viewer)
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
import { getGitReposRepository } from './repositories/git-repos.ts';
import { getBlueprintRepository, type BlueprintRecord } from './repositories/blueprints-data.ts';
import { runnerRepoFolder } from './agent/runner-repo-specs.ts';
import { getMemberRow, getProjectRow } from './project-access.ts';
import type { Repo } from './repos.ts';
import {
  validateAttachmentIds,
  stageAttachmentsToWorkDir,
  buildAttachmentPromptBlock,
  getAttachmentsView,
} from './ai-attachments.ts';
import { createWorkDir } from './workflows/working-copies.ts';
import {
  BLUEPRINT_FILE,
  BLUEPRINT_LIMITS,
  BLUEPRINT_MODES,
  BlueprintError,
  MODE_LABELS,
  blueprintFromReply,
  blueprintStats,
  composeBlueprintPrompt,
  validateBlueprint,
  type Blueprint,
  type BlueprintMode,
} from './blueprint-spec.ts';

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

function readMode(v: unknown): BlueprintMode {
  if (v === undefined || v === null || v === '') return 'revisit';
  if (!BLUEPRINT_MODES.includes(v as BlueprintMode)) throw badRequest(`Mode must be one of: ${BLUEPRINT_MODES.join(', ')}`);
  return v as BlueprintMode;
}

async function uniqueSlug(projectId: string, title: string): Promise<string> {
  const base = slugify(title) || 'blueprint';
  let slug = base;
  for (let n = 2; await getBlueprintRepository().slugExists(projectId, slug); n++) slug = `${base}-${n}`;
  return slug;
}

async function getBlueprint(projectId: string, id: string): Promise<BlueprintRecord> {
  const b = await getBlueprintRepository().getByProjectAndId(projectId, id);
  if (!b) throw notFound('Blueprint not found');
  return b;
}

function notifyProject(projectId: string, data: object): void {
  try { emit(String(projectId), { type: 'blueprints.updated', ...data }); } catch { /* events are best-effort */ }
}

async function blueprintView(b: BlueprintRecord): Promise<object> {
  const attIds = parseJson<string[]>(b.attachment_ids, []);
  return {
    id: b.id,
    project_id: b.project_id,
    title: b.title,
    slug: b.slug,
    mode: b.mode,
    mode_label: MODE_LABELS[b.mode as BlueprintMode] ?? b.mode,
    brief: b.brief,
    repo_ids: parseJson<string[]>(b.repo_ids, []),
    status: b.status,
    error: b.error,
    version: b.version,
    stats: parseJson<Record<string, number>>(b.stats, {}),
    // The run that is writing it now, or the last one that did.
    workflow_id: b.pending_workflow_id ?? b.workflow_id,
    generating: Boolean(b.pending_workflow_id),
    created_by: b.created_by,
    created_at: b.created_at,
    updated_at: b.updated_at,
    attachments: attIds.length ? await getAttachmentsView(b.project_id, attIds) : [],
  };
}

function versionView(v: { version: number; source: string; workflow_id: string | null; run_id: string | null; created_by: string | null; created_at: string }): object {
  return { version: v.version, source: v.source, workflow_id: v.workflow_id, run_id: v.run_id, created_by: v.created_by, created_at: v.created_at };
}

async function readRepos(projectId: string, raw: unknown): Promise<{ ids: string[]; repos: Repo[] }> {
  const list = Array.isArray(raw) ? raw : [];
  const ids = [...new Set(list.map(String))];
  if (ids.length > BLUEPRINT_LIMITS.repos) throw badRequest(`Pick at most ${BLUEPRINT_LIMITS.repos} repositories`);
  const repos: Repo[] = [];
  for (const id of ids) {
    const r = (await getGitReposRepository().getById(id)) as unknown as Repo | null;
    if (!r) throw badRequest(`Repository ${id} not found`);
    if (String(r.project_id) !== String(projectId)) throw badRequest('That repository belongs to another project');
    repos.push(r);
  }
  return { ids, repos };
}

async function checkRoom(projectId: string): Promise<void> {
  if ((await getBlueprintRepository().listByProject(projectId)).length >= BLUEPRINT_LIMITS.perProject) {
    throw badRequest(`A project can hold at most ${BLUEPRINT_LIMITS.perProject} blueprints. Delete one first.`);
  }
}

/** Store a checked spec as the blueprint's next version and mark it ready. */
async function storeVersion(
  b: BlueprintRecord,
  spec: Blueprint,
  meta: { source: 'agent' | 'import'; workflowId: string | null; runId: string | null; userId: string | null },
): Promise<number> {
  // An agent's version ends its run; an import made while a run is going leaves that run alone.
  const repo = getBlueprintRepository();
  const latest = await repo.getLatestVersion(b.id);
  const version = Math.max(b.version, latest?.version ?? 0) + 1;
  const ts = now();
  await repo.createVersion({
    blueprint_id: b.id,
    version,
    spec: JSON.stringify(spec),
    source: meta.source,
    workflow_id: meta.workflowId,
    run_id: meta.runId,
    created_by: meta.userId,
    created_at: ts,
  });
  await repo.update(b.project_id, b.id, {
    version,
    stats: JSON.stringify(blueprintStats(spec)),
    status: meta.source === 'agent' || !b.pending_workflow_id ? 'ready' : 'generating',
    error: null,
    ...(meta.source === 'agent' ? { pending_workflow_id: null } : {}),
    updated_at: ts,
  });
  notifyProject(b.project_id, { id: b.id });
  return version;
}

// ── Generation ────────────────────────────────────────────────────────────────

/** The goal prompt of a blueprint's run. */
export function buildBlueprintPrompt(b: Pick<BlueprintRecord, 'mode' | 'title' | 'brief'>, repos: Repo[]): string {
  const promptRepos = repos.map((r) => ({ name: r.name, slug: runnerRepoFolder(r.name), default_branch: r.default_branch ?? 'main' }));
  return composeBlueprintPrompt(readMode(b.mode), b.title, promptRepos, b.brief);
}

async function startBlueprintGeneration(b: BlueprintRecord, userId: string, attachmentRows: Row[], ai?: CreateAi): Promise<string> {
  const aiChoice = ai ?? await resolveCreateAi(userId, {});
  const repoIds = parseJson<string[]>(b.repo_ids, []);
  const repos: Repo[] = [];
  for (const id of repoIds) {
    const r = (await getGitReposRepository().getById(id)) as unknown as Repo | null;
    if (!r) throw badRequest('A repository of this blueprint was removed. Create the blueprint again.');
    repos.push(r);
  }
  let goal = buildBlueprintPrompt(b, repos);

  const workflowId = newId('w_');
  const ts = now();
  let preWorkDir: string | null = null;
  if (attachmentRows.length) {
    const project = await getProjectRow(b.project_id);
    if (project) {
      preWorkDir = await createWorkDir(workflowId, path.join(config.dataDir, 'projects', String(project.slug)));
      goal += buildAttachmentPromptBlock(await stageAttachmentsToWorkDir(attachmentRows, preWorkDir));
    }
  }

  const sessions = getSessionsRepository();
  await sessions.createWorkflow({
    id: workflowId,
    project_id: b.project_id,
    goal,
    status: 'pending',
    engine: aiChoice.engine,
    // A one-shot run cannot ask for approval, and the agent has to write the file.
    trust_tools: aiChoice.engine === 'demo' ? b.trust_tools : 1,
    lead_agent: b.lead_agent || null,
    workspace_id: null,
    output_files_enabled: 0,
    repo_ids: b.repo_ids,
    iteration_count: 0,
    max_iterations: 1,
    credential_id: aiChoice.credential_id,
    model: aiChoice.model,
    created_by: userId,
    created_at: ts,
    updated_at: ts,
  });
  if (preWorkDir) await sessions.updateWorkflow(workflowId, { work_dir: preWorkDir });

  await getBlueprintRepository().update(b.project_id, b.id, {
    status: 'generating',
    error: null,
    pending_workflow_id: workflowId,
    workflow_id: workflowId,
    updated_at: ts,
  });
  notifyProject(b.project_id, { id: b.id });
  try { emit(b.project_id, { type: 'workflow.created', id: workflowId }); } catch { /* best effort */ }

  setTimeout(async () => {
    try {
      // Repositories first: the agent starts only once every chosen repository is on the runner.
      const prepError = await (await import('./agent/repo-prep.ts')).prepareReposBeforeRun(workflowId);
      if (prepError) {
        await failBlueprintRun(workflowId, prepError);
        await sessions.updateWorkflow(workflowId, { status: 'failed', updated_at: now() });
        return;
      }
      const { startRun } = await import('./workflows/driver.ts');
      await startRun(workflowId);
    } catch {
      // runner errors are reported by the run itself
    }
  }, 0);

  return workflowId;
}

/** The blueprint a run is writing, if any. */
export async function blueprintForWorkflow(projectId: string, workflowId: string): Promise<BlueprintRecord | null> {
  return (await getBlueprintRepository().listByProject(projectId)).find((b) => b.pending_workflow_id === workflowId) ?? null;
}

/** A run ended without a blueprint: keep the last version if there is one, and say why. */
export async function failBlueprintRun(workflowId: string, reason: string): Promise<void> {
  const wf = await getSessionsRepository().getWorkflowById(workflowId);
  if (!wf?.project_id) return;
  const b = await blueprintForWorkflow(String(wf.project_id), workflowId);
  if (!b) return;
  await getBlueprintRepository().update(b.project_id, b.id, {
    status: b.version > 0 ? 'ready' : 'error',
    error: reason.slice(0, 600),
    pending_workflow_id: null,
    updated_at: now(),
  });
  notifyProject(b.project_id, { id: b.id });
}

/** blueprint.json in the run folder (not inside the repository copies). */
function findBlueprintFile(workDir: string): string | null {
  if (!workDir || !fs.existsSync(workDir)) return null;
  const direct = path.join(workDir, BLUEPRINT_FILE);
  if (fs.existsSync(direct)) return direct;
  const walk = (dir: string, depth: number): string | null => {
    if (depth > 3) return null;
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      if (entry.isDirectory() && notResultDir(entry.name)) continue;
      const full = path.join(dir, entry.name);
      if (entry.isFile() && entry.name === BLUEPRINT_FILE) return full;
      if (entry.isDirectory()) {
        const found = walk(full, depth + 1);
        if (found) return found;
      }
    }
    return null;
  };
  return walk(workDir, 0);
}

async function finalReply(runId: string): Promise<string> {
  if (!runId) return '';
  const evs = await getSessionsRepository().listRunEvents(runId, 20000).catch(() => []);
  for (let i = evs.length - 1; i >= 0; i--) {
    if (evs[i].type !== 'run-complete') continue;
    try { return String((JSON.parse(evs[i].payload) as { result?: unknown }).result ?? ''); } catch { return ''; }
  }
  return '';
}

/**
 * Read the blueprint a finished run wrote: blueprint.json in its folder, or else the last ```json block of its final reply
 * (a cloud runner's folder is not on this server). Called when the run is done (review-lifecycle.ts).
 */
export async function processBlueprintOutput(workflowId: string, runId: string, workDir: string): Promise<void> {
  const wf = await getSessionsRepository().getWorkflowById(workflowId);
  if (!wf?.project_id) return;
  const b = await blueprintForWorkflow(String(wf.project_id), workflowId);
  if (!b) return;
  try {
    const file = findBlueprintFile(workDir);
    let source = file ? fs.readFileSync(file, 'utf8') : '';
    if (!source.trim()) source = blueprintFromReply(await finalReply(runId)) ?? '';
    if (!source.trim()) {
      await failBlueprintRun(workflowId, `The agent finished without writing ${BLUEPRINT_FILE}. Try again.`);
      return;
    }
    const spec = await validateBlueprint(source);
    await storeVersion(b, spec, { source: 'agent', workflowId, runId: runId || null, userId: b.created_by });
  } catch (e) {
    const msg = e instanceof BlueprintError ? e.message : String((e as Error)?.message ?? e);
    await failBlueprintRun(workflowId, `The blueprint could not be stored: ${msg}`);
  }
}

// ── Routes ────────────────────────────────────────────────────────────────────

async function readAttachments(projectId: string, raw: unknown): Promise<{ ids: string[]; rows: Row[] }> {
  const ids = Array.isArray(raw) ? raw.map(String) : [];
  if (!ids.length) return { ids, rows: [] };
  const { error, rows } = await validateAttachmentIds(projectId, ids);
  if (error) throw badRequest(error);
  return { ids, rows: rows ?? [] };
}

async function readSpec(body: Record<string, unknown>): Promise<Blueprint> {
  if (body.spec === undefined || body.spec === null || body.spec === '') throw badRequest('Paste or upload a blueprint (spec)');
  try {
    return await validateBlueprint(body.spec);
  } catch (e) {
    if (e instanceof BlueprintError) throw badRequest(e.message);
    throw e;
  }
}

export function registerBlueprintRoutes(): void {
  router.get('/api/projects/:id/blueprints', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const rows = await getBlueprintRepository().listByProject(String(project.id));
    sendJson(res, 200, {
      blueprints: await Promise.all(rows.map(blueprintView)),
      modes: BLUEPRINT_MODES.map((id) => ({ id, label: MODE_LABELS[id] })),
      limits: {
        repos: BLUEPRINT_LIMITS.repos,
        briefChars: BLUEPRINT_LIMITS.briefChars,
        titleChars: BLUEPRINT_LIMITS.titleChars,
        jsonChars: BLUEPRINT_LIMITS.jsonChars,
        perProject: BLUEPRINT_LIMITS.perProject,
      },
    });
  });

  router.post('/api/projects/:id/blueprints', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const projectId = String(project.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mode = readMode(body.mode);
    const name = str(body.name, 'Name', { max: BLUEPRINT_LIMITS.titleChars, optional: true }).trim();
    const brief = str(body.brief, 'Brief', { max: BLUEPRINT_LIMITS.briefChars, optional: true }).trim();
    const leadAgent = str((body.leadAgent as string) ?? '', 'Lead agent', { max: 200, optional: true }).trim();
    const { ids: repoIds, repos } = await readRepos(projectId, body.repoIds);
    if (mode === 'revisit' && !repos.length) throw badRequest('Pick at least one repository to explain');
    if (mode === 'design' && !brief && !repos.length) throw badRequest('Describe what to design, or pick a repository');
    await checkRoom(projectId);
    const ai = await resolveCreateAi(req.user!.id, body);
    const attachments = await readAttachments(projectId, body.attachmentIds);

    const title = (name || (mode === 'design'
      ? `Design: ${brief.split('\n')[0]}`
      : `How ${repos.map((r) => r.name).join(', ')} works`)).slice(0, BLUEPRINT_LIMITS.titleChars);
    const id = newId('bp_');
    const ts = now();
    const created = await getBlueprintRepository().create({
      id,
      project_id: projectId,
      title,
      slug: await uniqueSlug(projectId, title),
      mode,
      brief,
      repo_ids: JSON.stringify(repoIds),
      status: 'generating',
      error: null,
      lead_agent: leadAgent,
      trust_tools: body.trustAllTools ? 1 : 0,
      attachment_ids: JSON.stringify(attachments.ids),
      created_by: req.user!.id,
      created_at: ts,
      updated_at: ts,
    });
    let workflowId: string;
    try {
      workflowId = await startBlueprintGeneration(created, req.user!.id, attachments.rows, ai);
    } catch (e) {
      await getBlueprintRepository().delete(projectId, id);
      throw e;
    }
    sendJson(res, 200, { blueprint: await blueprintView(await getBlueprint(projectId, id)), workflowId });
  });

  router.post('/api/projects/:id/blueprints/import', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const projectId = String(project.id);
    const body = (req.body ?? {}) as Record<string, unknown>;
    const spec = await readSpec(body);
    const name = str(body.name, 'Name', { max: BLUEPRINT_LIMITS.titleChars, optional: true }).trim();
    const { ids: repoIds } = await readRepos(projectId, body.repoIds);
    await checkRoom(projectId);
    const title = name || spec.title;
    const ts = now();
    const created = await getBlueprintRepository().create({
      id: newId('bp_'),
      project_id: projectId,
      title,
      slug: await uniqueSlug(projectId, title),
      mode: readMode(body.mode),
      brief: '',
      repo_ids: JSON.stringify(repoIds),
      status: 'ready',
      error: null,
      lead_agent: '',
      trust_tools: 0,
      attachment_ids: '[]',
      created_by: req.user!.id,
      created_at: ts,
      updated_at: ts,
    });
    await storeVersion(created, spec, { source: 'import', workflowId: null, runId: null, userId: req.user!.id });
    sendJson(res, 200, { blueprint: await blueprintView(await getBlueprint(projectId, created.id)) });
  });

  router.get('/api/projects/:id/blueprints/:bid', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const b = await getBlueprint(String(project.id), req.params.bid);
    const latest = await getBlueprintRepository().getLatestVersion(b.id);
    sendJson(res, 200, {
      blueprint: await blueprintView(b),
      spec: latest ? parseJson<Blueprint | null>(latest.spec, null) : null,
      latestVersion: latest ? versionView(latest) : null,
    });
  });

  router.delete('/api/projects/:id/blueprints/:bid', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const b = await getBlueprint(String(project.id), req.params.bid);
    await getBlueprintRepository().delete(b.project_id, b.id);
    notifyProject(b.project_id, { id: b.id, deleted: true });
    sendJson(res, 200, { ok: true });
  });

  router.post('/api/projects/:id/blueprints/:bid/refresh', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const b = await getBlueprint(String(project.id), req.params.bid);
    if (b.pending_workflow_id) {
      sendJson(res, 409, { error: 'The blueprint is already being written. Wait for that run to finish.' });
      return;
    }
    const body = (req.body ?? {}) as Record<string, unknown>;
    if (body.brief !== undefined) {
      const brief = str(body.brief, 'Brief', { max: BLUEPRINT_LIMITS.briefChars, optional: true }).trim();
      await getBlueprintRepository().update(b.project_id, b.id, { brief });
      b.brief = brief;
    }
    if (!b.brief && parseJson<string[]>(b.repo_ids, []).length === 0) {
      throw badRequest('This blueprint has no repositories and no brief to write it from. Import a new version instead.');
    }
    // The files attached when it was created, if they are still kept (attachments are not tied to a blueprint, so an
    // upload is swept a day after it was made, like any unused one).
    const kept = await readAttachments(b.project_id, parseJson<string[]>(b.attachment_ids, [])).catch(() => ({ rows: [] as Row[] }));
    const workflowId = await startBlueprintGeneration(b, req.user!.id, kept.rows, await resolveCreateAi(req.user!.id, body));
    sendJson(res, 202, { blueprint: await blueprintView(await getBlueprint(b.project_id, b.id)), workflowId });
  });

  router.post('/api/projects/:id/blueprints/:bid/import', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id, 'editor');
    if (!project) return;
    const b = await getBlueprint(String(project.id), req.params.bid);
    const spec = await readSpec((req.body ?? {}) as Record<string, unknown>);
    const version = await storeVersion(b, spec, { source: 'import', workflowId: null, runId: null, userId: req.user!.id });
    sendJson(res, 200, { blueprint: await blueprintView(await getBlueprint(b.project_id, b.id)), version });
  });

  router.get('/api/projects/:id/blueprints/:bid/versions', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const b = await getBlueprint(String(project.id), req.params.bid);
    sendJson(res, 200, { versions: (await getBlueprintRepository().listVersions(b.id)).map(versionView) });
  });

  const readVersion = async (projectId: string, bid: string, v: string) => {
    const b = await getBlueprint(projectId, bid);
    const n = Number(v);
    if (!Number.isInteger(n) || n < 1) throw badRequest('Version must be a whole number from 1');
    const version = await getBlueprintRepository().getVersionByNumber(b.id, n);
    if (!version) throw notFound('Version not found');
    return { b, version };
  };

  router.get('/api/projects/:id/blueprints/:bid/versions/:v', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const { version } = await readVersion(String(project.id), req.params.bid, req.params.v);
    sendJson(res, 200, { version: versionView(version), spec: parseJson<Blueprint | null>(version.spec, null) });
  });

  router.get('/api/projects/:id/blueprints/:bid/versions/:v/download', async (req: PortalRequest, res: PortalResponse) => {
    const project = await requireProjectAccess(req, res, req.params.id);
    if (!project) return;
    const { b, version } = await readVersion(String(project.id), req.params.bid, req.params.v);
    const buf = Buffer.from(JSON.stringify(parseJson<unknown>(version.spec, {}), null, 2), 'utf8');
    res.writeHead(200, {
      'Content-Type': 'application/json; charset=utf-8',
      'Content-Disposition': `attachment; filename="${b.slug}-v${version.version}.blueprint.json"`,
      'Content-Length': buf.length,
      'Cache-Control': 'no-store',
    });
    res.end(buf);
  });
}
