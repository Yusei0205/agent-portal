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
import fs from 'node:fs';
import path from 'node:path';
import { guardToolCall } from './guard.ts';
import { isInsideDir, isReallyInsideDir, realPath } from '../real-path.ts';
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

/**
 * Engine tools besides READ_TOOLS that change nothing outside the session: planning aids, task lists and sub-agents (a
 * sub-agent's own tool calls are decided the same way). Any other tool name the portal does not know asks, except
 * connector tools (`mcp__*`), so a new engine version cannot add a silent tool. `Skill` asks too: some of the engine's
 * own skills run commands while they load, which no check sees.
 */
const QUIET_TOOLS = new Set([
  'TodoWrite', 'Task', 'Agent', 'EnterPlanMode', 'ExitPlanMode', 'NotebookRead', 'AskUserQuestion', 'ToolSearch',
  'TaskOutput', 'BashOutput', 'TaskStop', 'KillShell', 'KillBash', 'TaskCreate', 'TaskGet', 'TaskUpdate', 'TaskList',
  'ReportFindings', 'CronList', 'ListAgents', 'ListMcpResourcesTool', 'ReadMcpResourceTool', 'ReadMcpResourceDirTool',
]);

/** These move a session out of its own folder, where its file names are checked. */
export const DISALLOWED_TOOLS = ['EnterWorktree', 'ExitWorktree'];

/**
 * Claude Code answers some calls itself (commands it holds to be read-only) and never calls canUseTool for them. This
 * PreToolUse hook sends every call there, so the portal's rules, guard and approvals see it.
 */
export const ASK_EVERY_CALL = { hooks: [async () => ({ hookSpecificOutput: { hookEventName: 'PreToolUse' as const, permissionDecision: 'ask' as const } })] };

/**
 * Claude Code asks this WorktreeCreate hook for a folder before it makes a worktree, and makes none without an answer.
 * It covers what no tool input shows: a workflow script or an agent definition that asks for a worktree.
 */
export const NO_WORKTREES = { hooks: [async () => ({})] };

/**
 * The only text a look-only command may hold: letters, digits, spaces, `_ . / - = : , @ % +`, and quotes around those.
 * Inside quotes also `* ? | ( ) [ ] ^` (and a backslash in single quotes), which only a search pattern may use.
 * Everything a shell expands ($, backtick, globs and brackets outside quotes, ~, !, #, new lines) asks.
 */
const PLAIN_COMMAND = /^(?:[A-Za-z0-9 _./\-=:,@%+]|'[A-Za-z0-9 _./\-=:,@%+*?|()[\]^\\]*'|"[A-Za-z0-9 _./\-=:,@%+*?|()[\]^]*")+$/;
const PATTERN_ONLY = /[*?|()[\]^\\]/;
const GIT_LOOKS = new Set(['status', 'log', 'diff', 'show', 'rev-parse', 'ls-files', 'blame', 'branch']);
/** `git branch` with anything else (a name, -d, -m) changes branches. */
const BRANCH_LISTING = /^(-a|-r|-v|-vv|--all|--remotes|--list|--verbose|--show-current)$/;
/** grep and rg options whose value may be the next word. */
const LONG_WITH_VALUE = /^(regexp|glob|include|exclude|exclude-dir|type|max-count|context|after-context|before-context|sort|max-depth)$/;
/** "program option" pairs that take a number. Any other value asks: the programs differ in how they read it. */
const TAKES_NUMBER = /^((head|tail) [nc]|(grep|rg) ([mABCM]|max-count|context|after-context|before-context|max-depth)|du d|tree L|find (maxdepth|mindepth|size|mtime|mmin))$/;
/** Digits, with the sign or unit head, tail and find take (`+5`, `-1`, `10k`). */
const NUMBER = /^[+-]?\d+[a-zA-Z]?$/;
/**
 * The look-only programs and the only options each may carry: [letters, letters that take a value, long options].
 * Everything else asks, so nothing that writes, starts a program or follows links needs to be listed. A number such as
 * `-5` always passes. `find` options are whole words: [options without a value, options with one].
 */
const LOOK_ONLY: Record<string, [string, string, string]> = {
  cat: ['nbesuvtA', '', ''],
  head: ['qv', 'nc', 'lines bytes quiet'],
  tail: ['qvfFr', 'nc', 'lines bytes quiet follow'],
  ls: ['laAhtrSR1dFGpisnogucUqQmkCBTe', '', 'all almost-all human-readable color recursive directory sort time-style classify reverse group-directories-first'],
  grep: ['ivnrlLcwxHhoqsEFPGIazb', 'emABC', 'include exclude exclude-dir line-number recursive ignore-case extended-regexp fixed-strings count files-with-matches files-without-match word-regexp invert-match only-matching color context after-context before-context max-count regexp no-filename with-filename quiet no-messages'],
  rg: ['ivnlcwxHhoqsSFIuN', 'emABCgtTM', 'hidden no-ignore files count line-number no-line-number fixed-strings ignore-case smart-case glob type max-count context after-context before-context json heading no-heading with-filename no-filename color files-with-matches word-regexp invert-match sort max-depth'],
  find: ['print print0 empty prune not o a', 'name iname type maxdepth mindepth path ipath size mtime mmin', ''],
  wc: ['lwcmL', '', 'lines words bytes chars'],
  du: ['shackmgbx', 'd', 'summarize human-readable max-depth total all apparent-size bytes exclude'],
  tree: ['adfhsFCnpugDi', 'LPI', 'noreport dirsfirst gitignore'],
  stat: ['xnqlrsF', 'ftc', 'format printf'],
  file: ['bikhINp', '', 'mime mime-type mime-encoding brief no-dereference'],
  pwd: ['LP', '', ''],
  df: ['hkHmgiPTlaB', '', 'human-readable'],
  which: ['as', '', ''],
  echo: ['neE', '', ''],
  git: ['sbpzwiMC', 'nuUSGL', 'oneline stat name-only name-status cached staged porcelain short patch graph all decorate format pretty since until author grep word-diff no-color color no-pager abbrev-ref show-toplevel is-inside-work-tree others exclude-standard follow reverse max-count numstat shortstat summary no-merges merges first-parent branches tags remotes untracked-files ignored unified stage modified deleted line-porcelain'],
};

/**
 * Reads a command's words: which are operands, which are search or name patterns (never files), and the values glued
 * to short options. Null when an option is not in the program's list.
 */
function readArgs(program: string, args: string[]): { operands: number[]; patterns: Set<number>; glued: string[] } | null {
  const [flags, valued, long] = LOOK_ONLY[program];
  const search = program === 'grep' || program === 'rg';
  const operands: number[] = [];
  const patterns = new Set<number>();
  const glued: string[] = [];
  let patternGiven = false;
  const badNumber = (option: string, value = ''): boolean => TAKES_NUMBER.test(`${program} ${option}`) && !NUMBER.test(value);
  for (let i = 0; i < args.length; i++) {
    const word = args[i];
    if (word === '--' && program === 'find') return null; // find still reads options and actions after it
    if (word === '--') { operands.push(...args.map((_, j) => j).slice(i + 1)); break; }
    if (word.length < 2 || !word.startsWith('-')) operands.push(i);
    else if (/^-\d+$/.test(word)) continue;
    else if (program === 'find') {
      if (valued.split(' ').includes(word.slice(1))) {
        i++;
        if (badNumber(word.slice(1), args[i])) return null;
        if (/name$|path$/.test(word)) patterns.add(i);
      } else if (!flags.split(' ').includes(word.slice(1))) return null;
    } else if (word.startsWith('--')) {
      const name = word.slice(2).split('=')[0];
      if (!long.split(' ').includes(name)) return null;
      patternGiven ||= name === 'regexp' || (program === 'rg' && name === 'files');
      if (search && LONG_WITH_VALUE.test(name)) {
        // macOS grep reads the word after a bare `--context` as the pattern, GNU grep as the number.
        if (program === 'grep' && word === '--context') return null;
        const at = word.includes('=') ? i : ++i;
        if (badNumber(name, word.includes('=') ? word.slice(word.indexOf('=') + 1) : args[at])) return null;
        if (/^(regexp|glob|include|exclude|exclude-dir)$/.test(name)) patterns.add(at);
      }
    } else {
      for (let j = 1; j < word.length; j++) {
        if (valued.includes(word[j])) {
          const isPattern = search && (word[j] === 'e' || (program === 'rg' && word[j] === 'g'));
          patternGiven ||= word[j] === 'e';
          const at = j === word.length - 1 ? ++i : i; // the value is the next word, or the rest of this one
          if (badNumber(word[j], j === word.length - 1 ? args[at] : word.slice(j + 1))) return null;
          if (isPattern) patterns.add(at);
          else if (at === i && j < word.length - 1) glued.push(word.slice(j + 1));
          break;
        }
        if (!flags.includes(word[j])) return null;
      }
    }
  }
  if (search && !patternGiven && operands.length) patterns.add(operands.shift()!);
  return { operands, patterns, glued };
}

/** A longer command asks: checking every word of a very long one would stall the portal. */
const MAX_LOOK_ONLY = 1000;

/** Without a working folder to compare with (the rule preview), only a relative path counts as inside. */
function isInside(workDir: string | null, target: string, repoRoots: readonly string[]): boolean {
  if (target.startsWith('~') || /(^|[\\/])\.\.([\\/]|$)/.test(target)) return false;
  if (!workDir) return !path.isAbsolute(target);
  return isRunFile(workDir, path.resolve(workDir, target), repoRoots);
}

/** Under the run folder, or where a cloud runner says it linked its repositories to; both by where links lead. */
function isRunFile(workDir: string, abs: string, repoRoots: readonly string[]): boolean {
  if (isReallyInsideDir(workDir, abs)) return true;
  const real = realPath(abs);
  return real !== null && repoRoots.some((root) => isInsideDir(root, real));
}

/**
 * Commands that only look at files of the run folder, alone or piped into each other: known programs with only their
 * listed options, nothing the shell expands, every word resolving to a place inside, and every named file existing.
 */
function isLookOnly(command: string, workDir: string | null, repoRoots: readonly string[]): boolean {
  if (command.length > MAX_LOOK_ONLY) return false;
  // Split at a `|` outside quotes. `||`, a pipe at an end or an open quote do not give the command back.
  const parts = command.match(/(?:[^'"|]|'[^']*'|"[^"]*")+/g) ?? [];
  return parts.join('|') === command && parts.length > 0 && parts.every((part) => isOneLookOnly(part, workDir, repoRoots));
}

function isOneLookOnly(command: string, workDir: string | null, repoRoots: readonly string[]): boolean {
  // `HEAD~2`: a tilde after a letter or digit is not expanded by the shell.
  const checked = /^\s*git /.test(command) ? command.replace(/(?<=[A-Za-z0-9_])~\d*(?![^ .])/g, '') : command;
  if (!PLAIN_COMMAND.test(checked)) return false;
  const words = (command.match(/(?:[^ '"]|'[^']*'|"[^"]*")+/g) ?? []).map((w) => w.replace(/['"]/g, ''));
  const [program, ...rest] = words;
  if (!program || !Object.hasOwn(LOOK_ONLY, program)) return false;
  let args = rest;
  let start = '';
  if (program === 'git') {
    if (args[0] === '-C') { start = args[1] ?? ''; args = args.slice(2); }
    const sub = args[0] ?? '';
    args = args.slice(1);
    if (!GIT_LOOKS.has(sub)) return false;
    if (sub === 'branch') {
      if (!args.every((a) => BRANCH_LISTING.test(a))) return false;
      args = []; // already checked: its options are not the ones the other subcommands take
    }
  }
  // zsh replaces a word that starts with "=" by the path of a program.
  if (rest.some((word) => word.startsWith('='))) return false;
  const parsed = readArgs(program, args);
  if (!parsed) return false;
  const inside = (name: string): boolean => !name || (isInside(workDir, name, repoRoots)
    && (!start || path.isAbsolute(name) || isInside(workDir, path.join(start, name), repoRoots)));
  const namesInside = (word: string): boolean => !PATTERN_ONLY.test(word) && (word.startsWith('-')
    ? [...word.split('=').slice(1), word.includes('/') ? word.slice(word.indexOf('/')) : '']
    : [word, ...word.split('=')]).every(inside);
  // For git, `rest` also holds `-C <folder>` and the subcommand; git takes no patterns, so the positions do not matter.
  const toCheck = program === 'git' ? rest : args.filter((_, i) => !parsed.patterns.has(i));
  if (!toCheck.every(namesInside) || !parsed.glued.every(inside)) return false;
  if (!workDir) return true; // the rule preview has no folder to look in
  if (program === 'git') return isOwnRepo(workDir, start);
  // A name that is not under the run folder may be meant from another folder, so it asks.
  if (['echo', 'which', 'pwd', 'df'].includes(program)) return true;
  return parsed.operands.every((i) => args[i] === '-' || fs.existsSync(path.resolve(workDir, args[i])));
}

/**
 * git reads the config of its start folder, which can start programs. Only a repository the portal prepared passes: the
 * run folder or `repos/<name>`, with its own `.git`. A clone cannot carry that name, but it can carry a folder git
 * takes for a repository, and an unpacked archive can hold a `.git` anywhere.
 */
function isOwnRepo(workDir: string, start: string): boolean {
  const dir = path.resolve(workDir, start || '.');
  const parts = path.relative(workDir, dir).split(path.sep);
  if (dir !== path.resolve(workDir) && !(parts.length === 2 && parts[0] === 'repos')) return false;
  const real = realPath(dir);
  return real !== null && fs.existsSync(path.join(real, '.git'));
}

/**
 * Whether a session without "Trust all tools" asks a person about a call that no portal rule matches: shell commands
 * (except look-only ones inside the run folder), file changes, and file reads outside the run folder. The run's own
 * home is inside the run folder, so what an engine reads at its start does not ask.
 */
export function asksWithoutRule(toolName: string, input: Record<string, unknown>, workDir: string | null, repoRoots: readonly string[] = []): boolean {
  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    return !isLookOnly(command, workDir, repoRoots);
  }
  if (WRITE_TOOLS.has(toolName)) return true;
  if (!READ_TOOLS.has(toolName) && toolName !== 'NotebookRead') return !toolName.startsWith('mcp__') && !QUIET_TOOLS.has(toolName);
  const paths = [input.file_path, input.path, input.notebook_path, ...(toolName.toLowerCase() === 'glob' ? [input.pattern] : [])];
  // A glob such as "{..,a}/x" climbs out without a plain ".." part.
  if (toolName.toLowerCase() === 'glob' && String(input.pattern ?? '').includes('..')) return true;
  return paths.some((p) => typeof p === 'string' && p !== '' && !isInside(workDir, p, repoRoots));
}

/**
 * Why plan mode refuses a tool call, or null when it is allowed: reads, searches, planning aids and read-looking shell
 * commands pass; writes, other commands and tools that are not clearly reads are refused.
 */
export function planModeDenial(toolName: string, input: Record<string, unknown>, workDir: string | null = null, repoRoots: readonly string[] = []): string | null {
  if (READ_TOOLS.has(toolName) || QUIET_TOOLS.has(toolName)) return null;
  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    if (isLookOnly(command, workDir, repoRoots)) return null;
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
 * The files a call acts on, as an approval card names them: relative to the run folder when inside it, else in full.
 * Links are followed, so the name is that of the file that would be touched.
 */
export function approvalFile(toolName: string, input: Record<string, unknown>, workDir: string | null): string | undefined {
  if (toolName.startsWith('mcp__')) return undefined;
  const operations = Array.isArray(input.operations) ? input.operations.map((o) => (o as { path?: unknown } | null)?.path) : [];
  // Codex lists a patch's files here (a rename has two), and joins them in `file_path`.
  const changes = Array.isArray(input.changes)
    ? (input.changes as Array<{ path?: unknown; kind?: { move_path?: unknown } } | null>).flatMap((c) => [c?.path, c?.kind?.move_path])
    : null;
  const named = (changes ?? [input.file_path, input.path, input.notebook_path, input.new_path, ...operations])
    .filter((p): p is string => typeof p === 'string' && p !== '');
  // A line break or a direction mark in a name could make the card read as something else.
  const escaped = (name: string): string => name.replace(/[\p{Cc}\p{Bidi_Control}\u2028\u2029]/gu, (c) => `\\u${c.codePointAt(0)!.toString(16).padStart(4, '0')}`);
  const shown = named.map((p) => {
    if (!workDir) return escaped(p);
    const root = realPath(workDir);
    const file = realPath(path.resolve(workDir, p));
    if (file === null) return `${escaped(p)} (a link that leads nowhere)`;
    if (root !== null && isInsideDir(root, file)) return escaped(path.relative(root, file) || '.');
    return `${escaped(file)} (outside the session folder)`;
  });
  if (!shown.length) return undefined;
  const list = [...new Set(shown)].join(', ');
  // A cloud run's files are on its own machine: the portal cannot tell where they are.
  return workDir ? list : `${list} (on the cloud machine, not checked against the session folder)`;
}

/**
 * What "allow for the rest of this run" covers: one exact shell command, one web host for WebFetch, the real path of a
 * file read or search, or one other tool name. This prevents a single approval from covering any later variant.
 */
export function rememberKey(toolName: string, input: Record<string, unknown>, workDir: string | null = null): { key: string; scope: 'command' | 'host' | 'tool'; label: string } {
  if ((READ_TOOLS.has(toolName) && !/web/i.test(toolName)) || toolName === 'NotebookRead') {
    const real = [input.file_path, input.path, input.notebook_path]
      .filter((p): p is string => typeof p === 'string' && p !== '')
      .map((p) => path.resolve(workDir ?? '/', p))
      .map((p) => realPath(p) ?? p);
    if (toolName.toLowerCase() === 'glob') real.push(String(input.pattern ?? ''));
    if (real.length) return { key: `${toolName}\u0000${real.join('\u0000')}`, scope: 'command', label: real.join(' ') };
  }
  if (BASH_TOOLS.has(toolName) && toolName !== 'computer') {
    const command = String(input.command ?? input.cmd ?? canonicalJson(input));
    return { key: `Bash\u0000${command}`, scope: 'command', label: command };
  }
  // "For the rest of this run" covers the skill that was approved, not every skill.
  if (toolName === 'Skill') {
    const named = [input.skill, input.args].map((v) => String(v ?? ''));
    return { key: `Skill\u0000${named.join('\u0000')}`, scope: 'command', label: named.join(' ').trim() };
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
  /** Cloud runner: the real folders outside workDir that it linked its repositories into (runner-repos.ts linkedRepoFolders). */
  repoRoots?: readonly string[];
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
  if (DISALLOWED_TOOLS.includes(toolName)) return { action: 'deny', reason: 'A session stays in its own folder.' };
  if ((toolName === 'Agent' || toolName === 'Task') && (input.isolation != null || input.cwd != null)) {
    return { action: 'deny', reason: 'A sub-agent works in the folder of its session. Start it without isolation and without cwd.' };
  }

  if (c.planMode) {
    const denial = planModeDenial(toolName, input, c.workDir, c.repoRoots);
    if (denial) return { action: 'deny', reason: denial };
  }

  if (c.workDir && WRITE_TOOLS.has(toolName)) {
    const target = String(input.file_path ?? input.path ?? input.new_path ?? input.notebook_path ?? '');
    if (target && !isRunFile(c.workDir, path.resolve(c.workDir, target), c.repoRoots ?? [])) {
      return { action: 'deny', reason: `Write to "${target}" is outside the run working directory.` };
    }
  }

  const guardReason = guardToolCall(toolName, input, c.workDir ?? '');
  if (guardReason) return { action: 'deny', reason: guardReason };

  const rule = evaluateRules({ command: toolCommandStr(toolName, input), category: toolCategory(toolName) }, c.rules, c.trusted);
  if (rule.action === 'block') {
    return { action: 'deny', reason: rule.reason || `Tool "${toolName}" is blocked by portal guardrails.` };
  }
  if (rule.action === 'allow' && (rule.ruleId !== null || c.trusted || !asksWithoutRule(toolName, input, c.workDir, c.repoRoots))) {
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
