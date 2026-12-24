/**
 * Demo engine — simulates an agent run without calling any real AI.
 *
 * Produces a realistic sequence of events (thinking, file reads, a file write,
 * a bash command, then completion) in 3-5 seconds total. All tool calls go
 * through the standard guardrails check. Cost is always $0.00.
 */

import fs from 'node:fs';
import path from 'node:path';
import { sleep } from '../util.ts';
// Demo only pretends to use tools and has no "Trust all tools" choice, so only an explicit portal rule makes it ask.
import { evaluateRules } from './tool-policy.ts';
import type { RunContext } from './types.ts';
import { createChildSession } from '../delegation.ts';
import { getDelegationSettingsRepository } from '../repositories/delegation-settings.ts';
import { getSessionsRepository } from '../repositories/sessions.ts';

// ── Public entry point ────────────────────────────────────────────────────────

/**
 * Run the demo scenario. Emits events via ctx.emit() and respects cancellation.
 * Returns the final result text.
 */
export async function runDemo(ctx: RunContext): Promise<string> {
  const { run, emit, awaitInput } = ctx;
  const goal = run.goal;
  const shortGoal = goal.replace(/\s+/g, ' ').slice(0, 80);

  const pause = async (ms: number): Promise<void> => {
    if (ctx.signal?.aborted) throw new DOMException('Run cancelled', 'AbortError');
    await sleep(ms);
    if (ctx.signal?.aborted) throw new DOMException('Run cancelled', 'AbortError');
  };

  // ── Delegation simulation (F7) ────────────────────────────────────────────
  // When the goal contains "delegate:", create one child session to simulate
  // what an agent would do with the delegate_session tool.
  const delegationMatch = goal.match(/delegate:\s*(.+?)(?:\n|$)/i);
  if (delegationMatch && run.credentialOwnerId) {
    const delegationSettings = await getDelegationSettingsRepository().get();
    if (delegationSettings.enabled) {
      const delegatedTask = delegationMatch[1].trim();
      emit('assistant-text', { text: `I'll delegate the sub-task to a child session: "${delegatedTask}"` });
      await pause(200);

      try {
        const child = await createChildSession(run.workflowId, run.credentialOwnerId, delegatedTask, {
          title: `Delegated: ${delegatedTask.slice(0, 50)}`,
        });
        const childId = String(child.id);
        const childTitle = String(child.title || delegatedTask.slice(0, 60));
        emit('tool-start', { toolName: 'delegate_session', toolInput: JSON.stringify({ task: delegatedTask }) });
        await pause(100);
        emit('tool-end', { toolName: 'delegate_session', output: JSON.stringify({ childWorkflowId: childId, title: childTitle, status: 'started' }) });
        await pause(200);
        emit('assistant-text', { text: `Child session started (ID: ${childId}). I'll wait for it to finish.` });
      } catch (e: unknown) {
        const msg = (e as Error)?.message ?? String(e);
        emit('assistant-text', { text: `Could not delegate: ${msg}` });
      }
      await pause(300);
    }
  }

  // ── Sub-agent team simulation ─────────────────────────────────────────────
  // A goal containing "team:" plays out a small team of sub-agents, so the agents node view
  // can be tried without a real engine: a planner starts a researcher and a coder, and the coder starts a tester.
  if (/\bteam:/i.test(goal)) {
    const step = Math.max(300, Number(process.env.DEMO_TEAM_STEP_MS) || 1500);
    const start = (id: string, name: string, description: string, parentId?: string, depth = 0): void =>
      emit('subagent-started', { id, name, description, depth, ...(parentId ? { parentId } : {}) });
    const finish = (id: string, name: string, summary: string, stats: Record<string, number>, parentId?: string, depth = 0): void =>
      emit('subagent-finished', { id, name, summary, depth, ...stats, ...(parentId ? { parentId } : {}) });
    // What a sub-agent does is labelled with its name, as the Claude engine does, so each agent has its own transcript.
    const tool = (agent: string, toolName: string, input: Record<string, string>): void =>
      emit('tool-start', { toolCallId: '', toolName, toolInput: JSON.stringify(input), agent, status: 'in_progress' });
    const say = (agent: string, text: string): void => emit('assistant-text', { text, agent });
    start('t1', 'planner', 'Break the goal into tasks and hand them out');
    say('planner', 'Splitting this into research, a change and a test run.');
    await pause(step);
    start('t2', 'researcher', 'Read the code and list the files the change touches', 't1', 1);
    start('t3', 'coder', 'Make the change in the files the researcher found', 't1', 1);
    tool('researcher', 'Grep', { pattern: 'createReview', path: 'server' });
    tool('researcher', 'Read', { file_path: 'server/review.ts' });
    tool('coder', 'Read', { file_path: 'server/review.ts' });
    await pause(step);
    tool('researcher', 'Read', { file_path: 'test/review.test.ts' });
    say('researcher', 'Three files are involved: the review code, its test and the docs.');
    finish('t2', 'researcher', 'Found 3 files to change: server/review.ts, test/review.test.ts, docs.', { tokens: 4200, toolUses: 9, durationMs: step }, 't1', 1);
    tool('coder', 'Edit', { file_path: 'server/review.ts' });
    start('t4', 'tester', 'Run the tests for the changed files', 't3', 2);
    tool('tester', 'Bash', { command: 'npm run test:file -- test/review.test.ts' });
    await pause(step);
    say('tester', 'All 12 tests pass.');
    finish('t4', 'tester', 'All 12 tests pass.', { tokens: 1800, toolUses: 3, durationMs: step }, 't3', 2);
    say('coder', 'Changed the retry in the upload step and added a test for it.');
    finish('t3', 'coder', 'Changed 2 files and added a test.', { tokens: 9100, toolUses: 14, durationMs: step * 3 }, 't1', 1);
    await pause(200);
    finish('t1', 'planner', 'The change is made and its tests pass.', { tokens: 2500, toolUses: 2, durationMs: step * 4 });
  }

  // 1. Thinking text
  emit('assistant-text', { text: `I'll start by understanding the goal: "${shortGoal}". Let me look at the project structure first.` });
  await pause(400);

  // 2. Read CLAUDE.md
  const claudeMdPath = path.join(run.workDir, 'CLAUDE.md');
  const claudeContent = readFileSafe(claudeMdPath, '(no CLAUDE.md found)');
  const readToolInput = JSON.stringify({ file_path: 'CLAUDE.md', limit: 50 });

  const readDecision = evaluateRules(
    { command: 'Read CLAUDE.md', category: 'read' },
    run.permissions.rules,
    run.trusted,
  );
  if (readDecision.action === 'block') {
    emit('tool-blocked', { toolName: 'Read', reason: readDecision.reason });
  } else {
    emit('tool-start', { toolName: 'Read', toolInput: readToolInput });
    await pause(300);
    emit('tool-end', { toolName: 'Read', output: claudeContent.slice(0, 500) });
  }

  // 3. Read decisions.md
  const decisionsPath = path.join(run.workDir, 'docs', 'decisions.md');
  const decisionsContent = readFileSafe(decisionsPath, '(empty)');
  emit('tool-start', { toolName: 'Read', toolInput: JSON.stringify({ file_path: 'docs/decisions.md' }) });
  await pause(200);
  emit('tool-end', { toolName: 'Read', output: decisionsContent.slice(0, 300) });

  await pause(300);
  emit('assistant-text', { text: `I understand the project context. Now I'll work on: ${shortGoal}` });
  await pause(400);

  // 4. A bash command (read-only: ls)
  const lsCommand = 'ls -la';
  const lsInput = JSON.stringify({ command: lsCommand });
  const lsDecision = evaluateRules(
    { command: lsCommand, category: 'bash' },
    run.permissions.rules,
    run.trusted,
  );

  if (lsDecision.action === 'block') {
    emit('tool-blocked', { toolName: 'Bash', toolInput: lsInput, reason: lsDecision.reason });
  } else if (lsDecision.action === 'ask') {
    // Request approval
    emit('approval-request', {
      toolName: 'Bash',
      toolInput: lsInput,
      reason: 'This command will list the working directory.',
    });
    const resp = await awaitInput('Bash', { command: JSON.parse(lsInput).command });
    emit('approval-response', { toolName: 'Bash', decision: resp.decision });
    if (resp.decision === 'allow') {
      emit('tool-start', { toolName: 'Bash', toolInput: lsInput });
      await pause(300);
      emit('tool-end', { toolName: 'Bash', output: listWorkDir(run.workDir) });
    }
  } else {
    emit('tool-start', { toolName: 'Bash', toolInput: lsInput });
    await pause(300);
    emit('tool-end', { toolName: 'Bash', output: listWorkDir(run.workDir) });
  }

  await pause(400);

  // 5. Write a plan file
  const planContent = buildPlanContent(goal);
  const planRelPath = 'AGENT_PLAN.md';
  const planAbsPath = path.join(run.workDir, planRelPath);
  const writeInput = JSON.stringify({ file_path: planRelPath, content: planContent });

  const writeDecision = evaluateRules(
    { command: `Write ${planRelPath}`, category: 'write' },
    run.permissions.rules,
    run.trusted,
  );

  let wroteFile = false;
  if (writeDecision.action === 'block') {
    emit('tool-blocked', { toolName: 'Write', toolInput: writeInput, reason: writeDecision.reason });
  } else if (writeDecision.action === 'ask') {
    emit('approval-request', {
      toolName: 'Write',
      toolInput: writeInput,
      reason: `Write AGENT_PLAN.md with the action plan.`,
    });
    const resp = await awaitInput('Write', { file_path: planRelPath, content: planContent });
    emit('approval-response', { toolName: 'Write', decision: resp.decision });
    if (resp.decision === 'allow') {
      writeFileSafe(planAbsPath, planContent);
      emit('tool-start', { toolName: 'Write', toolInput: writeInput });
      await pause(350);
      emit('tool-end', { toolName: 'Write', output: `File written: ${planRelPath}` });
      wroteFile = true;
    }
  } else {
    writeFileSafe(planAbsPath, planContent);
    emit('tool-start', { toolName: 'Write', toolInput: writeInput });
    await pause(350);
    emit('tool-end', { toolName: 'Write', output: `File written: ${planRelPath}` });
    wroteFile = true;
  }

  await pause(300);

  // 6. Final summary
  const summary = wroteFile
    ? `Done. I analysed the goal and wrote an action plan to \`${planRelPath}\`.\n\n**Goal:** ${shortGoal}\n\n**Plan written.** Review \`AGENT_PLAN.md\` in the Changes tab and push when ready.`
    : `Done. I analysed the goal: "${shortGoal}".\n\nI could not write the plan file (write not approved). Here is what I would do:\n\n${planContent}`;

  // For code review workflows, emit a parseable findings block so that
  // review-lifecycle.ts can extract at least one finding and verify the
  // pipeline works end-to-end. Identified by the explicit workflow kind field
  // (set by review.ts for both initial runs and re-runs) rather than goal-string
  // sniffing, which missed the re-run goal prefix.
  const isReviewRun = run.kind === 'review';
  if (isReviewRun) {
    const findingsBlock = JSON.stringify([{
      file: 'src/demo-placeholder.ts',
      line: 1,
      severity: 'info',
      title: 'Demo review placeholder',
      body: 'Placeholder finding from the demo engine. No real code analysis was performed. Switch to a real model provider for actual code review.',
      confidence: 0.5,
    }]);
    emit('assistant-text', {
      text: `\n## Review Findings\n\n\`\`\`json\n${findingsBlock}\n\`\`\`\n`,
      input_tokens: 0,
      output_tokens: 0,
    });
    await pause(100);
  }

  emit('run-complete', { result: summary, cost_usd: 0 });
  // Record model used for this run
  try {
    await getSessionsRepository().updateRun(run.runId, { model: 'demo' });
  } catch { /* non-fatal */ }
  return summary;
}

// ── Helpers ───────────────────────────────────────────────────────────────────

function readFileSafe(filePath: string, fallback: string): string {
  try {
    return fs.readFileSync(filePath, 'utf8');
  } catch {
    return fallback;
  }
}

function writeFileSafe(filePath: string, content: string): void {
  try {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, content, 'utf8');
  } catch {
    // Non-fatal in demo mode
  }
}

function listWorkDir(workDir: string): string {
  try {
    const entries = fs.readdirSync(workDir);
    return entries.join('\n') || '(empty)';
  } catch {
    return '(cannot list directory)';
  }
}

function buildPlanContent(goal: string): string {
  const date = new Date().toISOString().slice(0, 10);
  return `# Agent Plan

_Generated by the demo agent on ${date}._

## Goal

${goal}

## Proposed Steps

1. Review the existing codebase and relevant documents.
2. Identify the components that need to change.
3. Implement the changes with tests.
4. Verify the implementation with the project's test suite.
5. Update documentation as needed.

## Notes

This plan was produced by the **Demo engine** — no real AI was called.
Switch to a real provider under **Settings › Model provider** for actual agent runs.
`;
}
