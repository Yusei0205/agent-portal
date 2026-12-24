/**
 * Tool policy — the one decision every agent tool call goes through.
 *
 * Pure module: depends only on node:crypto, node:path, ./guard.ts and ../real-path.ts.
 * The portal's local engines import it directly; the AgentCore runners get the same
 * file at image build time (agent-runner/build.mjs, the Dockerfiles), so a tool call
 * is judged the same way on this machine and inside an AgentCore microVM.
 *
 * Order of checks (first hit wins):
 *   1. A file write must land inside the working folder, links followed.
 *   2. guardToolCall(): tool settings, MCP lists, git hooks/config, Kiro config.
 *   3. The run's permission rules (first match: allow, ask or block).
 *   4. No rule matched and the run is not trusted: asksWithoutRule() decides.
 *   5. For "ask": allowed earlier in this run → allow; a command too long to review → deny.
 */

import { createHash } from 'node:crypto';
import path from 'node:path';
import { guardToolCall } from './guard.ts';
import { isReallyInsideDir, realPath } from '../real-path.ts';
import { SKILL_TOOL_FULL_NAME } from './skill-library.ts';

// ── Tool families ─────────────────────────────────────────────────────────────

export const WRITE_TOOLS = new Set([
  'apply_patch', 'fs_write',
  'Write', 'Edit', 'MultiEdit', 'NotebookEdit',
  'write', 'edit', 'str_replace_editor',
]);

export const BASH_TOOLS = new Set([
  'Bash', 'bash', 'execute_bash', 'execute_command', 'computer', 'PowerShell', 'Monitor', 'REPL', 'shell',
]);

export const READ_TOOLS = new Set([
  'Read', 'read', 'Glob', 'glob', 'Grep', 'grep',
  'LS', 'ls', 'view', 'cat', 'fs_read',
  'WebSearch', 'WebFetch', 'web_search', 'web_fetch',
]);

/** Read-only tools besides READ_TOOLS: planning aids and sub-agents (a sub-agent's own tool calls are decided the same way). */
const PLAN_ALLOWED_EXTRA = new Set(['TodoWrite', 'Task', 'Agent', 'ExitPlanMode', 'NotebookRead']);

/**
 * The only text a look-only command may hold: letters, digits, spaces, `_ . / - = : , @ % +`, and quotes around those.
 * Everything a shell expands (globs, brackets, braces, $, ~, !, #, ^, backslash, new lines) is left out, so it asks.
 */
const PLAIN_COMMAND = /^(?:[A-Za-z0-9 _./\-=:,@%+]|'[A-Za-z0-9 _./\-=:,@%+]*'|"[A-Za-z0-9 _./\-=:,@%+]*")+$/;
const GIT_LOOKS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame']);
/** The look-only programs, each with the options that make it write a file, start a program or follow links. */
const LOOK_ONLY: Record<string, RegExp | null> = {
  cat: null, head: null, tail: null, pwd: null, df: null, which: null, echo: null,
  ls: /^-[^-]*L|^--deref/,
  grep: /^-[^-]*[RS]|^--deref/,
  rg: /^-[^-]*L|^--(fol|pre($|=)|hostname)/,
  find: /^-(follow|exec|ok|delete|fls|fprint|files0)|^-[EHPXdsx]*L/,
  wc: /^--f/,
  du: /^-[^-]*L|^--(deref|f)/,
  tree: /^-[^-]*[oRl]|^--output/,
  stat: /^-[^-]*L|^--deref/,
  file: /^-[^-]*[CLf]|^--(compile|deref|files)/,
  git: /^--(out|ext|textc|open)/,
};

/** Without a working folder to compare with (the rule preview), only a relative path counts as inside. */
function isInside(workDir: string | null, target: string): boolean {
  if (target.startsWith('~') || /(^|[\\/])\.\.([\\/]|$)/.test(target)) return false;
  if (!workDir) return !path.isAbsolute(target);
  const abs = path.resolve(workDir, target);
  // The cloud runner links `repos` (or one repository) to a folder elsewhere: those are still the run's own files.
  const repos = path.join(workDir, 'repos');
  const repo = path.join(repos, path.relative(repos, abs).split(path.sep)[0]);
  return [workDir, repos, repo].some((root) => isReallyInsideDir(root, abs));
}

/**
 * One plain command that only looks at files of the run folder: a known program, no character the shell expands, no
 * option that writes, runs or follows links, and every word that could name a file resolving to a place inside.
 */
function isLookOnly(command: string, workDir: string | null): boolean {
  if (!PLAIN_COMMAND.test(command)) return false;
  const words = (command.match(/(?:[^ '"]|'[^']*'|"[^"]*")+/g) ?? []).map((w) => w.replace(/['"]/g, ''));
  const [program, ...args] = words;
  if (!program || !Object.hasOwn(LOOK_ONLY, program)) return false;
  let gitDir = '';
  if (program === 'git') {
    if (args[0] === '-C') gitDir = args[1] ?? '';
    if (!GIT_LOOKS.has(args[args[0] === '-C' ? 2 : 0] ?? '')) return false;
  }
  const risky = LOOK_ONLY[program];
  return args.every((word) => {
    // zsh replaces a word that starts with "=" by the path of a program.
    if (word.startsWith('=') || risky?.test(word)) return false;
    const names = word.startsWith('-')
      ? [...word.split('=').slice(1), word.startsWith('--') ? '' : word.slice(2), word.includes('/') ? word.slice(word.indexOf('/')) : '']
      : [word, ...word.split('=')];
    return names.every((name) => !name || (isInside(workDir, name)
      && (!gitDir || path.isAbsolute(name) || isInside(workDir, path.join(gitDir, name)))));
  });
}

/**
 * Whether a session without "Trust all tools" asks a person about a call that no portal rule matches: shell commands
 * (except look-only ones inside the run folder), file changes, and file reads outside the run folder. The run's own
 * home is inside the run folder, so what an engine reads at its start does not ask.
 */
export function asksWithoutRule(toolName: string, input: Record<string, unknown>, workDir: string | null): boolean {
  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    return !isLookOnly(command, workDir);
  }
  if (WRITE_TOOLS.has(toolName)) return true;
  if (!READ_TOOLS.has(toolName) && toolName !== 'NotebookRead') return false;
  const paths = [input.file_path, input.path, input.notebook_path, ...(toolName.toLowerCase() === 'glob' ? [input.pattern] : [])];
  // A glob such as "{..,a}/x" climbs out without a plain ".." part.
  if (toolName.toLowerCase() === 'glob' && String(input.pattern ?? '').includes('..')) return true;
  return paths.some((p) => typeof p === 'string' && p !== '' && !isInside(workDir, p));
}

/**
 * Why plan mode refuses a tool call, or null when it is allowed: reads, searches, planning aids and read-looking shell
 * commands pass; writes, other commands and tools that are not clearly reads are refused.
 */
export function planModeDenial(toolName: string, input: Record<string, unknown>, workDir: string | null = null): string | null {
  if (READ_TOOLS.has(toolName) || PLAN_ALLOWED_EXTRA.has(toolName)) return null;
  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    if (isLookOnly(command, workDir)) return null;
  } else if (/^mcp__/.test(toolName) && /(^|_)(get|list|read|search|fetch|find|view|describe|query|lookup)/i.test(toolName.replace(/^mcp__[^_]+(?:_[^_]+)*?__/, ''))) {
    return null;
  }
  return 'Plan mode is on: this session may only read and plan. Describe the change in your plan instead; it can start once the person runs /plan off.';
}

export function toolCategory(name: string): string | null {
  if (WRITE_TOOLS.has(name)) return 'write';
  if (BASH_TOOLS.has(name)) return 'bash';
  if (READ_TOOLS.has(name)) return 'read';
  return null;
}

/** The text the permission rules are matched against. */
export function toolCommandStr(name: string, input: Record<string, unknown>): string {
  if (BASH_TOOLS.has(name)) return String(input.command ?? input.cmd ?? name);
  if (WRITE_TOOLS.has(name)) {
    const fp = String(input.file_path ?? input.path ?? input.new_path ?? '');
    return fp ? `${name} ${fp}` : name;
  }
  if (READ_TOOLS.has(name)) {
    const fp = String(input.file_path ?? input.path ?? input.query ?? '');
    return fp ? `${name} ${fp}` : name;
  }
  return name;
}

// ── Approval binding (FR-GUARD-8) ─────────────────────────────────────────────

/** The fields of a tool call that decide what it does. These are shown whole in the approval, never cut. */
const DECIDING_FIELDS = new Set(['command', 'url', 'file_path', 'notebook_path', 'path', 'pattern', 'branch']);

/** A shell command longer than this is refused instead of shown to a person: nobody can review it meaningfully. */
export const MAX_REVIEWABLE_COMMAND = 20_000;

/** JSON with sorted keys so the same tool call always produces the same text. */
export function canonicalJson(v: unknown): string {
  if (Array.isArray(v)) return `[${v.map(canonicalJson).join(',')}]`;
  if (v && typeof v === 'object') {
    return `{${Object.keys(v as object)
      .sort()
      .map((k) => `${JSON.stringify(k)}:${canonicalJson((v as Record<string, unknown>)[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(v ?? null);
}

/** SHA-256 fingerprint of one exact tool call. An approval must send it back. */
export function inputFingerprint(toolName: string, input: unknown): string {
  return createHash('sha256').update(canonicalJson({ tool: toolName, input })).digest('hex');
}

/** What an approval shows: deciding fields whole, other long strings cut at 4,000 characters. */
export function approvalView(input: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(input)) {
    out[k] = DECIDING_FIELDS.has(k) && typeof v === 'string' ? v : (typeof v === 'string' && v.length > 4000 ? v.slice(0, 4000) + `… (${v.length - 4000} more)` : v);
  }
  return out;
}

/**
 * What "allow for the rest of this run" covers: one exact shell command, one web host for WebFetch, the real path of a
 * file read or search, or one other tool name. This prevents a single approval from covering any later variant.
 */
export function rememberKey(toolName: string, input: Record<string, unknown>, workDir: string | null = null): { key: string; scope: 'command' | 'host' | 'tool'; label: string } {
  if ((READ_TOOLS.has(toolName) && !/web/i.test(toolName)) || toolName === 'NotebookRead') {
    const real = [input.file_path, input.path, input.notebook_path]
      .filter((p): p is string => typeof p === 'string' && p !== '')
      .map((p) => realPath(path.resolve(workDir ?? '/', p)));
    if (toolName.toLowerCase() === 'glob') real.push(String(input.pattern ?? ''));
    if (real.length) return { key: `${toolName}\u0000${real.join('\u0000')}`, scope: 'command', label: real.join(' ') };
  }
  if (BASH_TOOLS.has(toolName) && toolName !== 'computer') {
    const command = String(input.command ?? input.cmd ?? canonicalJson(input));
    return { key: `Bash\u0000${command}`, scope: 'command', label: command };
  }
  if (toolName === 'WebFetch' || toolName === 'web_fetch') {
    let host = '';
    try {
      host = new URL(String(input.url ?? '')).host.toLowerCase();
    } catch { /* not a URL — treat as exact */ }
    return host
      ? { key: `WebFetch\u0000${host}`, scope: 'host', label: host }
      : { key: `WebFetch\u0000${String(input.url ?? '')}`, scope: 'command', label: String(input.url ?? '') };
  }
  return { key: toolName, scope: 'tool', label: toolName };
}

// ── Permission rules ──────────────────────────────────────────────────────────

/** The fields of a permission rule the decision needs (a subset of the stored row). */
export interface PolicyRule {
  id: string;
  pattern: string | null;
  category: string | null;
  action: 'allow' | 'block' | 'ask';
  scope: 'always' | 'untrusted';
  reason: string | null;
}

export interface RuleDecision {
  action: 'allow' | 'block' | 'ask';
  reason: string;
  ruleId: string | null;
}

/** First matching rule wins; no match allows (decideToolCall and the rule preview then apply asksWithoutRule). Rules scoped "untrusted" are skipped for trusted runs. */
export function evaluateRules(
  cmd: { command: string; category: string | null },
  rules: readonly PolicyRule[],
  trusted: boolean,
): RuleDecision {
  for (const rule of rules) {
    if (rule.scope === 'untrusted' && trusted) continue;
    let matched = false;
    if (rule.pattern) {
      try {
        matched = new RegExp(rule.pattern, 'i').test(cmd.command);
      } catch {
        continue;
      }
    }
    if (!matched && rule.category) matched = rule.category === cmd.category;
    if (matched) return { action: rule.action, reason: rule.reason ?? '', ruleId: rule.id };
  }
  return { action: 'allow', reason: '', ruleId: null };
}

/** Keep only the fields a rule needs, for sending a run's rules to an AgentCore runner. */
export function toPolicyRules(rules: readonly PolicyRule[]): PolicyRule[] {
  return rules.map((r) => ({
    id: String(r.id),
    pattern: r.pattern ?? null,
    category: r.category ?? null,
    action: r.action,
    scope: r.scope,
    reason: r.reason ?? null,
  }));
}

// ── The decision ──────────────────────────────────────────────────────────────

export type ToolDecision =
  | { action: 'allow' }
  | { action: 'deny'; reason: string }
  | { action: 'ask'; reason: string; rememberKey: string; scope: 'command' | 'host' | 'tool'; label: string; inputHash: string };

export interface ToolCallCheck {
  toolName: string;
  input: Record<string, unknown>;
  /** The run's working folder. Null skips the inside-the-folder check (the folder is elsewhere, e.g. in a microVM). */
  workDir: string | null;
  rules: readonly PolicyRule[];
  trusted: boolean;
  /** Keys allowed earlier in this run (rememberKey().key). */
  allowed: ReadonlySet<string>;
  /** Plan mode is on for the session: only reads and plain look-only commands pass (planModeDenial). */
  planMode?: boolean;
}

/**
 * Whether "Trust tools" covers a call that is already waiting for a person: a plain shell, file or read call that the
 * portal rules allow once trusted. Connector confirmations, block/ask rules and engine requests for more sandbox,
 * network or root access are never covered: they keep waiting for a person.
 */
export function trustCovers(c: Omit<ToolCallCheck, 'trusted' | 'allowed'>): boolean {
  if (!BASH_TOOLS.has(c.toolName) && !WRITE_TOOLS.has(c.toolName) && !READ_TOOLS.has(c.toolName)) return false;
  if (['reason', 'networkApprovalContext', 'additionalPermissions', 'grantRoot'].some((k) => c.input[k] != null)) return false;
  return decideToolCall({ ...c, trusted: true, allowed: new Set() }).action === 'allow';
}

export function decideToolCall(c: ToolCallCheck): ToolDecision {
  const { toolName, input } = c;

  // The portal's own read_skill only returns skill text the portal supplied: nothing to approve, also in plan mode.
  if (toolName === SKILL_TOOL_FULL_NAME) return { action: 'allow' };

  if (c.planMode) {
    const denial = planModeDenial(toolName, input, c.workDir);
    if (denial) return { action: 'deny', reason: denial };
  }

  if (c.workDir && WRITE_TOOLS.has(toolName)) {
    const target = String(input.file_path ?? input.path ?? input.new_path ?? input.notebook_path ?? '');
    if (target && !isReallyInsideDir(c.workDir, path.resolve(c.workDir, target))) {
      return { action: 'deny', reason: `Write to "${target}" is outside the run working directory.` };
    }
  }

  const guardReason = guardToolCall(toolName, input, c.workDir ?? '');
  if (guardReason) return { action: 'deny', reason: guardReason };

  const rule = evaluateRules({ command: toolCommandStr(toolName, input), category: toolCategory(toolName) }, c.rules, c.trusted);
  if (rule.action === 'block') {
    return { action: 'deny', reason: rule.reason || `Tool "${toolName}" is blocked by portal guardrails.` };
  }
  if (rule.action === 'allow' && (rule.ruleId !== null || c.trusted || !asksWithoutRule(toolName, input, c.workDir))) {
    return { action: 'allow' };
  }

  const rk = rememberKey(toolName, input, c.workDir);
  if (c.allowed.has(rk.key)) return { action: 'allow' };

  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    if (command.length > MAX_REVIEWABLE_COMMAND) {
      return {
        action: 'deny',
        reason: `This command is ${command.length} characters long, too long for a person to review. Write a script file first, or split it into smaller steps.`,
      };
    }
  }

  return { action: 'ask', reason: rule.reason, rememberKey: rk.key, scope: rk.scope, label: rk.label, inputHash: inputFingerprint(toolName, input) };
}
