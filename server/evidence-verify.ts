import { createHash } from 'node:crypto';
import { getDb } from './db.ts';
import { getSetting, setSetting } from './settings.ts';
import { now } from './util.ts';
import { getBudgetRepository } from './repositories/budget.ts';
import { selectAssistantModel, generateAssistantAnswer } from './assistant/provider.ts';
import type { AssistantModel } from './assistant/provider.ts';
import { resolveCitation } from './evidence.ts';
import { git } from './git.ts';
import { repoRefDir } from './repos.ts';
import type { Citation, ResolveContext } from './evidence.ts';

export type VerificationStatus = 'supported' | 'partly' | 'unsupported' | 'source missing' | 'no citation' | 'signed off' | 'stale' | 'not verified';
export interface Verification { status: VerificationStatus; reason: string; checkedAt: string; key: string; sources: Array<{ ref: string; hash: string }> }
export interface Claim { id: string; text: string; citations: Citation[] }

export const VERIFIER_PROMPT_VERSION = 1;
export const DEFAULT_MONTHLY_CAP = 200;
const BATCH = 40;
const JUDGED = new Set(['supported', 'partly', 'unsupported']);
const SYSTEM = 'You check whether claims are supported by the given source excerpts. Judge only from the excerpts, never from outside knowledge. '
  + 'Reply with one JSON object keyed by claim id, each value {"status":"supported"|"partly"|"unsupported","reason":"one line"}.';

let modelOverride: AssistantModel | Error | null = null;
/** An Error makes model selection throw. */
export function setVerifierModelForTest(m: AssistantModel | Error | null): void { modelOverride = m; }

const sha = (s: string) => createHash('sha256').update(s).digest('hex');

export async function verifyClaims(claims: Claim[], ctx: ResolveContext & { userId: string; previous?: Record<string, Verification> }): Promise<Record<string, Verification>> {
  const out: Record<string, Verification> = {};
  const done = (status: VerificationStatus, reason: string, key = '', sources: Verification['sources'] = []): Verification =>
    ({ status, reason, checkedAt: now(), key, sources });
  const ready: Array<{ claim: Claim; excerpts: string[]; sources: Verification['sources'] }> = [];
  for (const claim of claims) {
    if (!claim.citations.length) { out[claim.id] = done('no citation', 'The claim cites no source'); continue; }
    const res = await Promise.all(claim.citations.map(c => resolveCitation(c, ctx)));
    const bad = res.find(r => !r.ok);
    if (bad && !bad.ok) { out[claim.id] = done('source missing', bad.reason); continue; }
    const ok = res.flatMap(r => r.ok ? [r] : []);
    ready.push({ claim, excerpts: ok.map(r => r.excerpt), sources: ok.map(r => ({ ref: r.ref, hash: r.hash })) });
  }
  if (!ready.length) return out;

  let model: AssistantModel | null = null;
  let why = 'No Claude or Codex subscription sign-in';
  try {
    if (modelOverride instanceof Error) throw modelOverride;
    model = modelOverride ?? await selectAssistantModel(ctx.userId);
  } catch (e) { why = `Verifier model unavailable: ${(e as Error).message}`; }
  if (!model) {
    for (const r of ready) out[r.claim.id] = done('not verified', why);
    return out;
  }
  const todo: typeof ready = [];
  for (const r of ready) {
    const key = sha(JSON.stringify([r.claim.text, r.excerpts, model.model, VERIFIER_PROMPT_VERSION]));
    const prev = ctx.previous?.[r.claim.id];
    if (prev && prev.key === key && JUDGED.has(prev.status)) out[r.claim.id] = prev;
    else out[r.claim.id] = done('not verified', 'Verification did not complete', key, r.sources);
    if (!(prev && prev.key === key && JUDGED.has(prev.status))) todo.push(r);
  }

  const db = getDb();
  const cap = Number(getSetting(db, `evidence.cap.${ctx.projectId}`)) || DEFAULT_MONTHLY_CAP;
  const countKey = `evidence.calls.${ctx.projectId}.${now().slice(0, 7)}`;
  for (let i = 0; i < todo.length; i += BATCH) {
    const batch = todo.slice(i, i + BATCH);
    const used = Number(getSetting(db, countKey)) || 0;
    if (used >= cap) {
      for (const r of batch) out[r.claim.id] = { ...out[r.claim.id], reason: `Monthly verification limit reached (${cap})` };
      continue;
    }
    const user = batch.map(r => `Claim ${r.claim.id}: ${r.claim.text}\n${r.excerpts.map((e, n) => `Excerpt ${n + 1}:\n${e}`).join('\n')}`).join('\n\n---\n\n');
    let reply = '';
    try {
      reply = await generateAssistantAnswer(SYSTEM, user, ctx.userId, model, AbortSignal.timeout(60_000));
    } catch (e) {
      for (const r of batch) out[r.claim.id] = { ...out[r.claim.id], reason: `Verifier call failed: ${(e as Error).message}` };
    }
    // shortcut: read-modify-write counter, concurrent clicks may undercount; upgrade to an atomic increment if the cap must be exact.
    await setSetting(db, countKey, String(used + 1));
    await getBudgetRepository().record({ user_id: ctx.userId, project_id: ctx.projectId, workflow_id: null, run_id: null, cost_usd: 0, input_tokens: 0, output_tokens: 0, provider: 'verifier', model: model.model, created_at: now() });
    const parsed = parseReply(reply);
    for (const r of batch) {
      const v = parsed?.[r.claim.id];
      if (v && JUDGED.has(v.status) && typeof v.reason === 'string') out[r.claim.id] = { ...out[r.claim.id], status: v.status, reason: v.reason, checkedAt: now() };
    }
  }
  return out;
}

function parseReply(text: string): Record<string, { status: VerificationStatus; reason: unknown }> | null {
  const a = text.indexOf('{'), b = text.lastIndexOf('}');
  if (a < 0 || b < a) return null;
  try { const v = JSON.parse(text.slice(a, b + 1)); return v && typeof v === 'object' && !Array.isArray(v) ? v : null; } catch { return null; }
}

/** Re-resolves the sources; no model call. */
export async function checkStale(v: Verification, citations: Citation[], ctx: ResolveContext): Promise<Verification> {
  if (!v.sources.length) return v;
  const res = await Promise.all(citations.map(c => resolveCitation(c, ctx)));
  let changed = res.length !== v.sources.length || res.some((r, i) => !r.ok || r.hash !== v.sources[i].hash);
  // A cited commit never changes, so a repo citation is also read at the clone's current head: different text or a gone path is stale.
  for (const [i, c] of citations.entries()) {
    if (changed || c.kind !== 'repo') continue;
    const cwd = repoRefDir(ctx.projectSlug, c.repo);
    let head = '';
    for (const ref of ['origin/HEAD', 'HEAD']) {
      try { head = (await git(['rev-parse', '--verify', `${ref}^{commit}`], { cwd })).stdout.trim(); break; } catch { /* try the next */ }
    }
    if (!head) continue; // clone unreadable: the citation check above already passed, leave it
    const now = await resolveCitation({ ...c, commit: head }, ctx);
    changed = !now.ok || now.hash !== v.sources[i].hash;
  }
  return changed ? { ...v, status: 'stale' } : v;
}
