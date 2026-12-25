/**
 * Whether a check a fix-mode reviewer reports is a real, passed one: the portal recorded the reviewer's shell running that
 * command and it succeeded, and the command is one whose exit status can stand for a check. The report alone is the
 * reviewer's word, and no CI may stand behind it, so anything unclear does not count.
 */
import path from 'node:path';
import { asksWithoutRule } from './agent/tool-policy.ts';
import type { Row } from './db.ts';
import type { ReviewFixReport } from './review.ts';

export type ConfirmedCheck = ReviewFixReport['verification'][number] & { confirmed?: boolean; ran?: string[] };
interface Part { folder: string; command: string }

const SHELL_TOOLS = new Set(['Bash', 'bash', 'execute_bash', 'execute_command', 'PowerShell', 'shell']);
/** Looking, installing and shell plumbing: their success says nothing about the change. */
const NOT_A_CHECK = /^(?:(?:env|exit|git|gh|cd|true|false|:|echo|printf|cat|head|tail|ls|pwd|which|grep|rg|find|wc|sed|jq|awk|sort|diff|stat|file|du|df|test|\[|sleep|set|export|source|\.|mkdir|touch|cp|mv|rm)(?=\s|$)|(?:npm|pnpm|bun) (?:ci|install|i|add)\b|(?:npm|pnpm|yarn|bun) (?:ls|list)\b|(?:npm|pnpm|yarn|bun) run(?:-script)?(?: -\S+)*$|make(?: \S+)* (?:-n|--dry-run|--just-print)(?= |$)|yarn(?:$| (?:install|add)\b)|(?:pip3?|python3? -m pip|poetry|bundle|composer|brew|apt|apt-get|uv|uv pip) (?:install|sync|add)\b|go (?:mod|get)\b|(?:node|npm|pnpm|yarn) -v$)|(?:^|\s)(?:--version|--help|-V)$/;

/** The folder of a `cd`, seen from the repository's root: each review has a run folder of its own. */
const insideRepo = (folder: string) => folder.replace(/^(?:.*?\/)?repos\/[^/]+(?:\/|$)/, '').replace(/^(?:\.(?:\/|$))+|\/+$/g, '');

/** A folder as seen from the run folder, so that an absolute path and a relative one compare. */
function fromRunFolder(folder: string, runFolder: string): string {
  const inside = folder && runFolder ? path.relative(runFolder, path.resolve(runFolder, folder)) : folder;
  return inside.startsWith('..') ? folder : inside;
}

/**
 * A command as the commands it runs one after the other (`a && b`), each with its folder. Null when its exit status can
 * hide a failure. An engine's `bash -lc '…'` wrapper, `CI=1`-style settings and a trailing `2>&1` do not matter; a pipe
 * passes only as `set -o pipefail && … | tail -N`.
 */
function readCommand(raw: string, runFolder = '', cwd = ''): Part[] | null {
  let text = raw.trim();
  const wrapped = /^(?:\S*\/)?(?:ba|z)?sh\s+-l?c\s+(?:'([\s\S]*)'|"([\s\S]*)"|(\S+))$/.exec(text);
  if (wrapped) text = (wrapped[1]?.replaceAll(`'\\''`, "'") ?? wrapped[2]?.replace(/\\(["\\$`])/g, '$1') ?? wrapped[3]).trim();
  if (/!|\$\(|`/.test(text)) return null;
  const piped = /\s*\|\s*tail(?:\s+-n)?\s+-?\d+$/.exec(text);
  if (piped) text = text.slice(0, piped.index);
  if (/[|;&\n]/.test(text.replace(/\d*>&\d*|&>|&&/g, ' '))) return null;
  const parts: Part[] = [];
  let folder = cwd;
  let pipefail = false;
  for (const segment of text.split('&&')) {
    const command = segment.trim().replace(/\s*2>&1$/, '').replace(/^(?:[A-Za-z_]\w*=[\w.:,-]*\s+)+/, '');
    const cd = /^cd\s+(?:"([^"]*)"|'([^']*)'|(\S+))$/.exec(command);
    if (command === 'set -o pipefail') pipefail = true;
    else if (cd) { const to = cd[1] ?? cd[2] ?? cd[3]; folder = folder && !to.startsWith('/') ? `${folder}/${to}` : to; }
    else if (command) parts.push({ folder: insideRepo(fromRunFolder(folder, runFolder)), command });
  }
  return parts.length && (!piped || pipefail) ? parts : null;
}

const key = (p: Part) => `${p.folder}\0${p.command}`;
function isCheck(command: string): boolean {
  const own = command.replace(/^(?:(?:sudo|env|time) +(?:(?:-\S+|[A-Za-z_]\w*=\S*) +)*)+/, '');
  return !NOT_A_CHECK.test(own) && asksWithoutRule('Bash', { command: own }, null);
}

/** The folder a call ran in, where the engine records it beside the command (Codex, Cursor, Kiro). */
const callFolder = (input: any): string => [input.cwd, input.working_dir, input.workingDirectory].find((v) => typeof v === 'string' && v) ?? '';

/** What one reported check is, as it is compared between review rounds: folder and command. */
export const checkKeys = (check: ConfirmedCheck): string[] => check.ran ?? readCommand(check.command)?.map(key) ?? [check.command];

/** A reported pass counts only when the last recorded run of each command in it succeeded. */
export function confirmChecks(checks: ReviewFixReport['verification'], events: Row[], runFolder = ''): Array<ReviewFixReport['verification'][number] & { confirmed: boolean; ran?: string[] }> {
  const calls = new Map<string, Part[]>();
  const runs = new Map<string, Part & { passed: boolean }>();
  for (const ev of events) {
    if (ev.type !== 'tool-start' && ev.type !== 'tool-end') continue;
    let p: any;
    try { p = JSON.parse(String(ev.payload ?? '{}')); } catch { continue; }
    if (!p.toolCallId) continue;
    if (ev.type === 'tool-start') {
      let input: any;
      try { input = JSON.parse(String(p.toolInput)); } catch { continue; }
      if (typeof input?.command !== 'string' || !(SHELL_TOOLS.has(p.toolName) || p.kind === 'execute')) continue;
      const parts = readCommand(input.command, runFolder, callFolder(input));
      // An engine that names the folder and leaves it empty says nothing about where this ran: only a `cd` does.
      const nowhere = input.workingDirectory === '' && !/(?:^|&&|['"])\s*cd\s/.test(input.command);
      // Until it ends a run has not passed, also when an earlier one of the same command did.
      for (const part of parts ?? []) runs.set(key(part), { ...part, passed: false });
      if (parts && !input.run_in_background && !nowhere) calls.set(p.toolCallId, parts);
    } else if (p.status !== 'in_progress') {
      for (const part of calls.get(p.toolCallId) ?? []) runs.set(key(part), { ...part, passed: p.status === 'completed' });
    }
  }
  // An engine may not say where a command ran: a claim without a folder is then worth nothing beside two folders for that command.
  const named = new Map<string, Set<string>>();
  for (const part of checks.flatMap((c) => readCommand(c.command, runFolder) ?? [])) if (part.folder) named.set(part.command, (named.get(part.command) ?? new Set()).add(part.folder));
  return checks.map((c) => {
    // The report keeps 300 characters of a command: a longer one was cut, and its end could hide a failure.
    const parts = c.command.length < 300 ? readCommand(c.command, runFolder) : null;
    // A claim that names no folder stands for every folder the command ran in.
    const found = (parts ?? []).map((part) => [...runs.values()].filter((r) => r.command === part.command && (!part.folder || r.folder === part.folder)));
    const confirmed = c.result === 'pass' && !!parts && parts.some((part) => isCheck(part.command))
      && !parts.some((part) => !part.folder && (named.get(part.command)?.size ?? 0) > 1) && found.every((list) => list.length > 0 && list.every((r) => r.passed));
    const ran = found.flatMap((list, i) => (list.length ? list : [parts![i]]).map(key));
    // Stored only where the runs say more than the command alone does: a folder, or several of them.
    return { ...c, confirmed, ...(parts && ran.join() !== checkKeys(c).join() ? { ran } : {}) };
  });
}
