/**
 * Review lifecycle wiring.
 *
 * Registers a hook in the agent runner so that when a p6 run that belongs to
 * a review finishes, the review row is updated with real stats (tokens, tool
 * calls, duration, …) and auto-post fires if post_mode='auto'.
 *
 * Imported by server/index.ts to activate at startup.
 */

import { getReviewsRepository } from './repositories/reviews.ts';
import { getSessionsRepository } from './repositories/sessions.ts';
import { getDiagramRepository } from './repositories/diagrams-data.ts';
import { getGeneratedDocRepository } from './repositories/generated-docs-data.ts';
import { getPresentationRepository } from './repositories/presentations-data.ts';
import path from 'node:path';
import { pushToOrigin } from './agent/runner-repos.ts';
import { one, all, run as dbRun } from './db.ts';
import type { Row } from './db.ts';
import { now } from './util.ts';
import { addRunLifecycleHook } from './agent/runner.ts';
import { processReviewReport, triggerAutoPost, getPrCommentMode, readReviewFixReport } from './review.ts';
import type { ReviewFixReport } from './review.ts';
import { config } from './config.ts';
import { turnsInProcessing } from './checklist-turns.ts';
import fs from 'node:fs';
import { execFile } from 'node:child_process';
import { isFixModeReview } from './review-fix-mode.ts';
import { getSetting, setSetting } from './settings.ts';
import { getDb } from './db.ts';
import { scrubSecrets } from './pull-requests.ts';
import { asksWithoutRule, WRITE_TOOLS } from './agent/tool-policy.ts';

import { getLatestRunRow, getProjectRow, getWorkflowRow } from './project-access.ts';
// ── Run-log entry ─────────────────────────────────────────────────────────────

export interface RunLogEntry {
  ts: string;
  type: 'llm' | 'tool' | 'tool_result' | 'error' | 'system';
  name?: string;
  input?: string;
  output?: string;
  text?: string;
  input_tokens?: number;
  output_tokens?: number;
  cache_write_tokens?: number;
  cache_read_tokens?: number;
}

// ── Assistant text capture ────────────────────────────────────────────────────

/**
 * Concatenate the full (untruncated) text from all assistant-text events for a
 * run. This is stored as the review summary so await processReviewOutput() can parse
 * findings from it.
 */
async function collectAssistantText(runId: string): Promise<string> {
  const events = (await getSessionsRepository().listRunEvents(runId, 20000)) as unknown as Row[];
  const parts: string[] = [];
  let streamed = '';
  const flush = () => { if (streamed.trim()) parts.push(streamed); streamed = ''; };
  for (const ev of events) {
    if (ev.type !== 'assistant-text') {
      if (ev.type === 'tool-start') flush();
      continue;
    }
    try {
      const payload = JSON.parse(String(ev.payload ?? '{}')) as Record<string, unknown>;
      const text = String(payload.text ?? '');
      // A delta can split a JSON key or contain only whitespace. Preserve it verbatim.
      if (payload.stream === true) streamed += text;
      else { flush(); if (text.trim()) parts.push(text); }
    } catch { /* skip malformed events */ }
  }
  flush();
  return parts.join('\n\n');
}

// ── Log builder ───────────────────────────────────────────────────────────────

async function buildRunLog(runId: string): Promise<{
  log: RunLogEntry[];
  toolCalls: number;
  llmRequests: number;
  retryCount: number;
  filesReviewed: number;
  cacheWriteTokens: number;
  cacheReadTokens: number;
}> {
  const events = (await getSessionsRepository().listRunEvents(runId, 20000)) as unknown as Row[];

  const log: RunLogEntry[] = [];
  let toolCalls = 0;
  let llmRequests = 0;
  let retryCount = 0;
  let cacheWriteTokens = 0;
  let cacheReadTokens = 0;
  const filesRead = new Set<string>();

  for (const ev of events) {
    const ts = String(ev.created_at ?? now());
    let payload: Record<string, unknown> = {};
    try { payload = JSON.parse(String(ev.payload ?? '{}')); } catch { /* skip */ }

    const evType = String(ev.type ?? '');

    switch (evType) {
      case 'assistant-text': {
        llmRequests++;
        const entry: RunLogEntry = {
          ts, type: 'llm',
          text: String(payload.text ?? '').slice(0, 500),
        };
        if (payload.input_tokens != null) entry.input_tokens = Number(payload.input_tokens);
        if (payload.output_tokens != null) entry.output_tokens = Number(payload.output_tokens);
        if (payload.cache_write_tokens != null) {
          entry.cache_write_tokens = Number(payload.cache_write_tokens);
          cacheWriteTokens += Number(payload.cache_write_tokens);
        }
        if (payload.cache_read_tokens != null) {
          entry.cache_read_tokens = Number(payload.cache_read_tokens);
          cacheReadTokens += Number(payload.cache_read_tokens);
        }
        log.push(entry);
        break;
      }
      case 'tool-start': {
        toolCalls++;
        const toolName = String(payload.toolName ?? payload.tool_name ?? '');
        const toolInput = String(payload.toolInput ?? payload.tool_input ?? '');
        log.push({ ts, type: 'tool', name: toolName, input: toolInput.slice(0, 200) });
        // Count unique file reads (used as proxy for files_reviewed)
        if (['Read', 'read_file', 'str_replace_editor', 'view', 'cat'].includes(toolName)) {
          try {
            const inp = JSON.parse(toolInput) as Record<string, unknown>;
            const fp = inp.file_path ?? inp.path ?? inp.command ?? '';
            if (fp) filesRead.add(String(fp));
          } catch { /* skip */ }
        }
        break;
      }
      case 'tool-end': {
        const toolName = String(payload.toolName ?? payload.tool_name ?? '');
        log.push({ ts, type: 'tool_result', name: toolName, output: String(payload.output ?? '').slice(0, 300) });
        break;
      }
      case 'tool-blocked': {
        const toolName = String(payload.toolName ?? payload.tool_name ?? '');
        log.push({ ts, type: 'system', name: toolName, text: `Blocked: ${String(payload.reason ?? '')}` });
        break;
      }
      case 'run-failed': {
        log.push({ ts, type: 'error', text: String(payload.error ?? '').slice(0, 500) });
        break;
      }
      case 'retry': {
        retryCount++;
        log.push({ ts, type: 'system', text: `Retry #${retryCount}: ${String(payload.reason ?? '')}` });
        break;
      }
      default:
        break;
    }
  }

  return { log, toolCalls, llmRequests, retryCount, filesReviewed: filesRead.size, cacheWriteTokens, cacheReadTokens };
}

// ── Lifecycle handler ─────────────────────────────────────────────────────────

export async function handleReviewLifecycle(
  workflowId: string,
  runId: string,
  event: 'start' | 'done' | 'failed' | 'cancelled',
): Promise<void> {
  const reviews = getReviewsRepository();
  const review = await reviews.getByWorkflowId(workflowId);
  if (!review) return;

  if (event === 'start') {
    if (review.status !== 'running') {
      await reviews.update(review.id, { status: 'running', started_at: review.started_at ?? now() });
    }
    return;
  }

  // Terminal: a cancelled (aborted) run must not leave the review stuck in 'running'.
  // The review never completed, so mark it failed so it can be deleted or re-run.
  if (event === 'cancelled') {
    if (review.status === 'running' || review.status === 'pending') {
      await reviews.update(review.id, { status: 'failed' });
    }
    return;
  }

  const succeeded = event === 'done';

  // Read aggregate token counts from the run
  const runRow = (await getSessionsRepository().getRunById(runId)) as unknown as Row | null;
  const inputTokens = Number(runRow?.input_tokens ?? 0);
  const outputTokens = Number(runRow?.output_tokens ?? 0);

  const startedAt = String(runRow?.started_at ?? review.started_at ?? now());
  const finishedAt = String(runRow?.finished_at ?? now());

  let durationMs: number | null = null;
  try {
    const start = new Date(startedAt).getTime();
    const end = new Date(finishedAt).getTime();
    if (Number.isFinite(start) && Number.isFinite(end) && end >= start) {
      durationMs = end - start;
    }
  } catch { /* skip */ }

  const {
    log,
    toolCalls,
    llmRequests,
    retryCount,
    filesReviewed,
    cacheWriteTokens,
    cacheReadTokens,
  } = await buildRunLog(runId);

  // provider_id / model_id: prefer what's already on the review (set at creation),
  // fall back to what the run row reports
  const providerId = review.provider_id ?? (String(runRow?.provider ?? '') || null);
  const modelId = review.model_id ?? (String(runRow?.model ?? '') || null);

  await reviews.update(review.id, {
    status: succeeded ? 'done' : 'failed',
    started_at: startedAt,
    duration_ms: durationMs,
    input_tokens: inputTokens,
    cache_write_tokens: cacheWriteTokens,
    cache_read_tokens: cacheReadTokens,
    output_tokens: outputTokens,
    llm_requests: llmRequests,
    retry_count: retryCount,
    tool_calls: toolCalls,
    files_reviewed: filesReviewed,
    run_log: JSON.stringify(log),
    provider_id: providerId,
    model_id: modelId,
  });

  if (succeeded) {
    // Capture the agent's full text output.
    // raw_output  — full untruncated transcript, used by await processReviewOutput() for
    //               finding extraction and kept for audit/re-parsing.
    // summary     — bounded human-readable snippet (≤ 4 KB) for list-view display.
    const assistantText = await collectAssistantText(runId);
    if (assistantText) {
      const humanSummary = assistantText.length > 4000
        ? assistantText.slice(0, 4000) + '\n…[truncated]'
        : assistantText;
      await reviews.update(review.id, { raw_output: assistantText, summary: humanSummary });
    }

    // Derive the run's work directory so await processReviewOutput() can also scan
    // any findings files the agent wrote (findings.json, review.md, etc.).
    const projectRow = review.project_id
      ? (await getProjectRow(review.project_id))
      : null;
    const slug = String(projectRow?.slug ?? 'unknown');
    const workDir = path.join(config.dataDir, 'projects', slug, 'work', runId);

    // Parse findings from whatever the agent produced.
    const { count: findingCount, reported } = await processReviewReport(review.id, workDir);

    // If the agent produced no text output at all (not just zero findings),
    // the run cannot be considered a valid review — mark it failed so an
    // empty finding set is never mistaken for a clean review.
    if (!assistantText && findingCount === 0) {
      await reviews.update(review.id, { status: 'failed' });
      return;
    }

    // The reply held no readable findings report (it is not a report with zero findings): it was not a clean review.
    if (!reported) {
      await reviews.update(review.id, {
        status: 'failed',
        summary: `${NO_REPORT_NOTE}

${assistantText.slice(0, 3900)}`,
      });
      return;
    }

    // A fix-mode review (autonomous delivery): push the reviewer's commits to the PR branch and record what was fixed.
    // Delivery waits for this record before it looks at CI or merges.
    const workflow = await getSessionsRepository().getWorkflowById(workflowId);
    if (workflow && isFixModeReview(workflow.goal)) await recordReviewFixes(review, workflow, assistantText, runId);

    // The review is done with its findings stored: auto-fix may take the medium and worse ones (only when the project's auto-fix is
    // on; see autofix/review-source.ts). In the background, and it never throws into the review flow.
    import('./autofix/review-source.ts')
      .then((m) => m.emitReviewFindings(review.id))
      .catch((e) => console.error('[review] auto-fix intake failed:', e instanceof Error ? e.message : e));

    // Fire auto-post if the review was set to auto-post, or if the global
    // prCommentMode is 'automatic' (F10).
    const shouldAutoPost = review.post_mode === 'auto' || getPrCommentMode() === 'automatic';
    if (shouldAutoPost) {
      triggerAutoPost(review.id, review.project_id ?? undefined).catch(() => { /* best effort */ });
    }
  }
}

// ── Fix-mode reviews ──────────────────────────────────────────────────────────

/** A shell command as it is compared: an engine's `bash -lc '…'` wrapper and a leading `cd folder &&` removed. */
export function plainCommand(command: string): string {
  let text = command.trim();
  const wrapped = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(?:'([\s\S]*)'|"([\s\S]*)"|(\S+))$/.exec(text);
  if (wrapped) text = (wrapped[1]?.replaceAll(`'\\''`, "'") ?? wrapped[2]?.replace(/\\(["\\$`])/g, '$1') ?? wrapped[3]).trim();
  return text.replace(/^(?:cd\s+(?:"[^"]*"|'[^']*'|[^\s;&|]+)\s*&&\s*)+/, '').trim();
}

/** Whether a command's own exit status can stand for a check: not only looking, and nothing that hides a failure. */
function canBeCheck(command: string): boolean {
  if (/[|;&\n]/.test(command.replace(/\d*>&\d*|&>|&&/g, ' '))) return false;
  return command.split('&&').some((part) => {
    const one = part.trim();
    return one !== '' && !/^(git|cd|true|:)(\s|$)/.test(one) && asksWithoutRule('Bash', { command: one }, null);
  });
}

/**
 * A reported pass counts only when the portal recorded the reviewer running that very command and the last such call did
 * not fail: the report alone is the reviewer's word.
 */
export function confirmChecks(checks: ReviewFixReport['verification'], events: Row[]): Array<ReviewFixReport['verification'][number] & { confirmed: boolean }> {
  const calls = new Map<string, string>();
  const passed = new Map<string, boolean>();
  for (const ev of events) {
    if (ev.type !== 'tool-start' && ev.type !== 'tool-end') continue;
    let p: any;
    try { p = JSON.parse(String(ev.payload ?? '{}')); } catch { continue; }
    if (!p.toolCallId) continue;
    if (ev.type === 'tool-start') {
      let input: any;
      try { input = JSON.parse(String(p.toolInput)); } catch { continue; }
      if (typeof input?.command === 'string' && !input.run_in_background && !WRITE_TOOLS.has(p.toolName)) calls.set(p.toolCallId, plainCommand(input.command).slice(0, 300));
    } else if (calls.has(p.toolCallId) && p.status !== 'in_progress') {
      passed.set(calls.get(p.toolCallId)!, p.status === 'completed');
    }
  }
  return checks.map((c) => {
    const command = plainCommand(c.command);
    return { ...c, confirmed: c.result === 'pass' && canBeCheck(command) && passed.get(command) === true };
  });
}

export interface ReviewFixResult extends Omit<ReviewFixReport, 'verification'> {
  /** `confirmed`: the portal recorded the reviewer running this command, and it passed. */
  verification: Array<ReviewFixReport['verification'][number] & { confirmed?: boolean }>;
  /** The commit pushed to the PR branch, or null when the reviewer committed nothing (or the push failed). */
  pushedSha: string | null;
  /** Why the reviewer's fixes could not be pushed; delivery then asks a person. */
  error: string | null;
  note: string | null;
  at: string;
}
const fixKey = (reviewId: string) => `review-fix:${reviewId}`;

export async function saveReviewFixResult(reviewId: string, result: ReviewFixResult): Promise<void> {
  await setSetting(getDb(), fixKey(reviewId), JSON.stringify(result));
}

export function getReviewFixResult(reviewId: string): ReviewFixResult | null {
  try { return JSON.parse(getSetting(getDb(), fixKey(reviewId)) || 'null'); } catch { return null; }
}

/** Test seam: the git calls of the fix push. */
export const _reviewFixGit = {
  run: (cwd: string, args: string[], env: Record<string, string> = {}): Promise<string> => new Promise((resolve, reject) => {
    execFile('git', args, { cwd, env: { ...process.env, ...env, GIT_TERMINAL_PROMPT: '0' }, timeout: 120_000, windowsHide: true, maxBuffer: 8 * 1024 * 1024 },
      (err, stdout, stderr) => err ? reject(new Error(scrubSecrets(String(stderr || err.message)).slice(0, 500))) : resolve(String(stdout)));
  }),
};

/**
 * Push exactly the reviewer's committed fixes (descendants of the reviewed head) to the PR branch with a plain push, so a branch
 * that moved meanwhile is refused by the host. Uncommitted changes are never pushed: the reviewer commits only verified fixes.
 */
async function recordReviewFixes(review: { id: string; repo_id: string | null; head_ref: string; source_sha: string | null }, workflow: { id: string; work_dir?: unknown; project_id?: string | null }, assistantText: string, runId: string): Promise<void> {
  const report = readReviewFixReport(assistantText);
  const verification = confirmChecks(report.verification, (await getSessionsRepository().listRunEvents(runId, 20000)) as unknown as Row[]);
  const result: ReviewFixResult = { ...report, verification, pushedSha: null, error: null, note: null, at: now() };
  try {
    const { resolveRepos } = await import('./session-pr.ts');
    const { getPullRequestSettings } = await import('./project-settings-pr.ts');
    const { isProtectedBranch } = await import('./agent/runner-finalize.ts');
    const repo = (await resolveRepos(workflow as any)).find((r) => String(r.record.id) === review.repo_id);
    const dir = repo && workflow.work_dir ? path.join(String(workflow.work_dir), 'repos', repo.runnerName) : '';
    if (!repo || !dir || !fs.existsSync(path.join(dir, '.git'))) throw new Error('The review workspace is not on this machine, so the reviewer\'s fixes could not be pushed.');
    const git = (args: string[], env?: Record<string, string>) => _reviewFixGit.run(dir, args, env);
    const head = (await git(['rev-parse', 'HEAD'])).trim();
    if ((await git(['status', '--porcelain', '--untracked-files=normal'])).trim()) result.note = 'The reviewer left uncommitted changes; they were not pushed.';
    if (!review.source_sha || head === review.source_sha) { await save(); return; }
    await git(['merge-base', '--is-ancestor', review.source_sha, head]).catch(() => { throw new Error('The reviewer rewrote the reviewed commits, so nothing was pushed.'); });
    const settings = getPullRequestSettings(String(workflow.project_id ?? ''));
    if (isProtectedBranch(review.head_ref, settings.protectedBranches, String((repo.record as any).default_branch || '') || null)) throw new Error(`Refusing to push reviewer fixes to protected branch ${review.head_ref}.`);
    await pushToOrigin(
      (remote) => git(['-c', 'push.followTags=false', 'push', '--no-verify', '--no-follow-tags', remote, `${head}:refs/heads/${review.head_ref}`], repo.env),
      () => git(['config', '--get', 'remote.origin.url']),
    );
    result.pushedSha = head;
  } catch (e) {
    result.error = scrubSecrets(e instanceof Error ? e.message : String(e)).slice(0, 500);
  }
  await save();
  async function save(): Promise<void> { await saveReviewFixResult(review.id, result); }
}

const NO_REPORT_NOTE = "The reviewer's reply did not contain a readable findings report, so this review is not counted as clean. Open the run for its full output and start a new review.";

// Register hook when this module is imported
addRunLifecycleHook(async (workflowId, runId, event) => {
  // Before any await: a lifecycle checklist turn counts as being processed from the moment it ends (settleGeneration).
  if (event === 'done') turnsInProcessing.add(workflowId);
  let handedOver = false;
  try {
    await handleReviewLifecycle(workflowId, runId, event);
    handedOver = await handleArtifactLifecycle(workflowId, event);
  } finally {
    if (!handedOver) turnsInProcessing.delete(workflowId);
  }
});

// ── Artifact lifecycle (diagrams / generated-docs / presentations) ────────────

/**
 * On workflow done/failed/cancelled, update the status of any artifact
 * (diagram, generated_doc, presentation) that references this workflow.
 * This runs fire-and-forget so it never blocks the runner.
 */
/** Why the latest run of a generated document, diagram or presentation did not finish, in a sentence the page can show. */
export function describeRunFailure(run: { stop_reason?: unknown; error?: unknown } | null | undefined): string {
  const stop = String(run?.stop_reason ?? '').trim();
  const error = String(run?.error ?? '').trim();
  if (stop) return `Generation stopped: ${stop}. Try again, or choose a smaller scope.`.slice(0, 400);
  if (error) return `Generation failed: ${error}`.slice(0, 400);
  return 'Generation failed';
}

async function failureReason(workflowId: string): Promise<string> {
  try { return describeRunFailure(await getLatestRunRow(workflowId)); } catch { return 'Generation failed'; }
}

async function handleArtifactLifecycle(
  workflowId: string,
  event: 'start' | 'done' | 'failed' | 'cancelled',
): Promise<boolean> {
  if (event === 'start') return false;

  const wf = await getWorkflowRow(workflowId);
  const workDir = wf ? String(wf.work_dir ?? '') : '';

  // An agent's run of test cases: read its results into the sheet and the history.
  try {
    const { isCaseRunWorkflow, finishCaseRun } = await import('./testing/case-runs.ts');
    if (await isCaseRunWorkflow(workflowId)) {
      await finishCaseRun(workflowId, workDir, event);
      return false;
    }
  } catch (e) { console.warn('[case-runs] could not close the run:', e instanceof Error ? e.message : e); }

  const projectId = wf?.project_id ? String(wf.project_id) : null;
  const diagrams = projectId ? ((await getDiagramRepository().listByProject(projectId)) as unknown as Row[]) : [];
  const gdocs = projectId ? ((await getGeneratedDocRepository().listByProject(projectId)) as unknown as Row[]) : [];
  const diagram = diagrams.find((d) => d.pending_workflow_id === workflowId);
  const gdoc = gdocs.find((d) => d.workflow_id === workflowId && d.status === 'generating');
  const pres = (await getPresentationRepository().getByWorkflowId(workflowId)) as unknown as Row | null;
  const { blueprintForWorkflow } = await import('./blueprints.ts');
  const blueprint = projectId ? await blueprintForWorkflow(projectId, workflowId).catch(() => null) : null;
  const { costReviewForWorkflow } = await import('./cost-reviews.ts');
  const costReview = projectId ? await costReviewForWorkflow(projectId, workflowId).catch(() => null) : null;
  const { isChecklistGeneration } = await import('./checklist-generation.ts');
  const checklistGen = projectId ? isChecklistGeneration(projectId, workflowId) : false;

  if (event === 'done') {
    const latestRunId = async (): Promise<string> => {
      const r = await getLatestRunRow(workflowId);
      return r ? String(r.id) : '';
    };

    if (diagram) {
      import('./diagrams.ts').then(async ({ processDiagramOutput }) => {
        await processDiagramOutput(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { /* best effort */ });
    }
    if (gdoc) {
      import('./generated-docs.ts').then(async ({ processDocOutput }) => {
        await processDocOutput(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { /* best effort */ });
    }
    if (blueprint) {
      import('./blueprints.ts').then(async ({ processBlueprintOutput }) => {
        await processBlueprintOutput(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { /* best effort */ });
    }
    if (costReview) {
      import('./cost-reviews.ts').then(async ({ processCostReviewOutput }) => {
        await processCostReviewOutput(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { /* best effort */ });
    }
    if (checklistGen) {
      import('./checklist-generation.ts').then(async ({ processChecklistGeneration }) => {
        await processChecklistGeneration(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { turnsInProcessing.delete(workflowId); });
    }
    if (pres) {
      import('./presentations.ts').then(async ({ processPresentationOutput }) => {
        await processPresentationOutput(workflowId, await latestRunId(), workDir).catch(() => { /* best effort */ });
      }).catch(() => { /* best effort */ });
    }
  } else {
    // failed or cancelled — mark artifacts as failed, with the reason the run recorded (a time limit, for example)
    try {
      const reason = await failureReason(workflowId);
      if (diagram) {
        await getDiagramRepository().update(String(diagram.id), { status: 'error', error: reason, pending_workflow_id: null });
      }
      if (gdoc) {
        await getGeneratedDocRepository().update(String(gdoc.id), { status: 'failed', error: reason });
      }
      if (blueprint) {
        const { failBlueprintRun } = await import('./blueprints.ts');
        await failBlueprintRun(workflowId, reason);
      }
      if (costReview) {
        const { failCostReviewRun } = await import('./cost-reviews.ts');
        await failCostReviewRun(workflowId, reason);
      }
      if (checklistGen) {
        const { failChecklistGeneration } = await import('./checklist-generation.ts');
        await failChecklistGeneration(workflowId, reason);
      }
      if (pres && pres.status === 'generating') {
        await getPresentationRepository().update(String(pres.id), { status: 'failed', error: reason });
      }
    } catch { /* best effort */ }
  }
  /** Handed to processChecklistGeneration, which clears turnsInProcessing itself. */
  return event === 'done' && checklistGen;
}
