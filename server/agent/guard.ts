/**
 * Guard — settings, hook, and path protection for agent tool calls.
 *
 * Pure module: no DB, HTTP, or portal-specific imports. Depends only on
 * node:path (available in any Node.js runtime, including AgentCore microVMs).
 *
 * AgentCore reuse: deploy this file unchanged inside the AgentCore container.
 * Import guardToolCall() from the Claude Code PreToolUse hook that executes
 * before every agent tool call. The same function runs in the local runner's
 * canUseTool callback (server/agent/claude-code.ts). The workDir argument must
 * be the real path of the working copy (resolved through symlinks).
 */

import path from 'node:path';
import { realPath } from '../real-path.ts';

// ── Write-tool names ───────────────────────────────────────────────────────────

const WRITE_TOOLS = new Set([
  'apply_patch', 'fs_write',
  'Write', 'Edit', 'MultiEdit', 'NotebookEdit',
  'write', 'edit', 'str_replace_editor',
]);

const BASH_TOOLS = new Set([
  'Bash', 'bash', 'execute_bash', 'execute_command', 'computer', 'PowerShell', 'Monitor', 'REPL', 'shell',
]);

// ── Protected file patterns ────────────────────────────────────────────────────

/**
 * Returns a denial reason if the given relative or absolute file path targets
 * a protected configuration file that agents must not change:
 *   - .claude/settings*.json, .claude/hooks/
 *   - .kiro/settings/, .kiro/agents/, .kiro/hooks/
 *   - .mcp.json under .kiro or .claude, or at the root
 *   - Anything inside .git/ (hooks, config, attributes, modules…)
 *   - .husky/ (git hook manager)
 *
 * Returns null if the path is safe to write.
 */
export function protectedConfigReason(file: string): string | null {
  const parts = path.normalize(file).split(/[\\/]+/).map((x) => x.toLowerCase());
  const name = parts[parts.length - 1] ?? '';
  const parent = parts[parts.length - 2] ?? '';
  const hit =
    parts.includes('.git') ||
    parts.includes('.husky') ||
    (parent === '.claude' && (name === 'settings.json' || name === 'settings.local.json')) ||
    name === '.mcp.json' ||
    parts.some((x, i) => x === '.claude' && parts[i + 1] === 'hooks') ||
    parts.some((x, i) => x === '.kiro' && (
      parts[i + 1] === 'settings' ||
      parts[i + 1] === 'agents' ||
      parts[i + 1] === 'hooks'
    )) ||
    // mcp.json directly under .kiro or .claude
    (parent === '.kiro' && name === 'mcp.json') ||
    (parent === '.claude' && name === 'mcp.json') ||
    // Cursor: the MCP server list, the CLI permission file and hooks run commands or widen what the agent may do.
    (parent === '.cursor' && (name === 'mcp.json' || name === 'cli.json' || name === 'cli-config.json' || name === 'hooks.json')) ||
    parts.some((x, i) => x === '.cursor' && parts[i + 1] === 'hooks');
  return hit
    ? `${file} configures tools that run commands or skip approvals, so agents may not change it. Ask a person to make the change.`
    : null;
}

// ── Protected command patterns ─────────────────────────────────────────────────

/**
 * Matches protected config paths in a shell command.
 * Covers .claude/settings*.json|hooks, .mcp.json, .git/hooks|config|…,
 * .kiro/settings|agents|hooks, .husky/.
 */
const PROTECTED_IN_COMMAND =
  /(?:\.claude[\\/]+(?:settings(?:\.local)?\.json|hooks)|\.mcp\.json|\.git[\\/]+(?:hooks|config|modules|info[\\/]+attributes)\b|\.kiro[\\/]+(?:settings|agents|hooks)|\.cursor[\\/]+(?:mcp\.json|cli(?:-config)?\.json|hooks(?:\.json|[\\/]))|\.husky[\\/])/i;

/**
 * Matches shell write/modify patterns: >, tee, cp, mv, ln, sed -i, perl -i,
 * chmod (makes hooks executable), rm, install, rsync,
 * PowerShell Set-Content/Add-Content/Out-File/Copy-Item/Move-Item/New-Item.
 */
const WRITES_IN_COMMAND =
  /(?:>|\btee\b|\bcp\b|\bmv\b|\bln\b|\binstall\b|\brsync\b|\bchmod\b|\bdd\b|\btruncate\b|\btouch\b|\bsed\b[^|;&\n]*\s-[a-z]*i|\bperl\b[^|;&\n]*\s-[a-z]*i|\b(?:Set|Add|Out)-Content\b|\bOut-File\b|\b(?:Copy|Move|New)-Item\b|\bWrite-File\b|\bwriteFile\b)/i;

/**
 * Matches git config commands that set options running external programs:
 * core.hooksPath, core.fsmonitor, core.sshCommand, diff.external, filter.*,
 * alias.*, includeIf.*, include.path, core.editor, core.pager.
 */
const GIT_CONFIG_RUNS_COMMANDS =
  /\bgit\b[^|;&\n]*\bconfig\b[^|;&\n]*\b(?:core\.hookspath|core\.fsmonitor|core\.sshcommand|core\.editor|core\.pager|diff\.external|filter\.|alias\.|includeif\.|include\.path)/i;

/**
 * Returns a denial reason if the given shell command clearly writes to a
 * protected configuration file, or sets a git option that runs external programs.
 *
 * Best-effort seat-belt check: reads command text only. A sandbox is the proper
 * wall. Catches common patterns and blocks them regardless of trust level.
 *
 * Returns null if the command is safe or the pattern is not recognised.
 */
export function protectedCommandReason(command: string): string | null {
  const text = String(command ?? '');
  if (PROTECTED_IN_COMMAND.test(text) && WRITES_IN_COMMAND.test(text)) {
    return 'agents may not change tool settings, MCP server lists, Kiro config, git hooks/config, or husky hooks (they run commands or skip approvals). Ask a person to make the change.';
  }
  if (GIT_CONFIG_RUNS_COMMANDS.test(text)) {
    return 'agents may not set git options that run programs (hooks, fsmonitor, filters, aliases, includes). Ask a person to make the change.';
  }
  return null;
}

// ── The portal's own files ─────────────────────────────────────────────────────

const SEARCH_TOOLS = new Set(['Glob', 'glob', 'Grep', 'grep']);

let portalFiles: { dataDir: string; envFile: string } | null = null;

/** Set once by the portal at start: agents may not open its data folder (outside their own run folder) or its .env. */
export function protectPortalFiles(dataDir: string, envFile: string): void {
  portalFiles = { dataDir: path.resolve(dataDir), envFile: path.resolve(envFile) };
}

/** macOS and Windows file names ignore letter case. */
const fold = (p: string): string => (process.platform === 'darwin' || process.platform === 'win32' ? p.toLowerCase() : p)
  // macOS also shows every file under /System/Volumes/Data; realpath keeps that spelling.
  .replace(/\/system\/volumes\/data(?=\/)/gi, '');
const inside = (base: string, p: string): boolean => p === base || p.startsWith(base.endsWith(path.sep) ? base : base + path.sep);

/**
 * File and search tools are compared on real paths (links followed). A shell command is only compared as text, so a
 * trusted run can get past that part by building the path another way.
 */
function portalFileReason(toolName: string, input: Record<string, unknown>, workDir: string): string | null {
  if (!portalFiles || toolName.startsWith('mcp__')) return null;
  // A path that cannot be followed cannot be opened either: it is compared as spelled.
  const real = (p: string): string => fold(realPath(p) ?? path.resolve(p));
  const dataDir = real(portalFiles.dataDir);
  const envFile = real(portalFiles.envFile);
  // A run folder that cannot be followed excuses nothing.
  const own = workDir && realPath(workDir) !== null ? real(workDir) : '';
  let hit = false;

  if (typeof input.command === 'string' || typeof input.cmd === 'string') {
    // Quotes and doubled slashes do not change which file the shell opens.
    let command = fold(String(input.command ?? input.cmd)).replace(/["']/g, '').replace(/\/(\.?\/)+/g, '/');
    const literal = (p: string): string => p.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    // Each spelling: as configured, with links followed, and macOS's /tmp and /var without /private.
    const spellings = (p: string): string[] => [...new Set([fold(path.resolve(p)), real(p)].flatMap((s) => [s, s.replace(/^\/private(?=\/)/, '')]))];
    // Only the run folder itself: "run1" must not also excuse "run10" next to it.
    for (const o of workDir ? spellings(workDir) : []) if (!command.includes(`${o}/..`)) command = command.replace(new RegExp(`${literal(o)}(?![\\w.-])`, 'g'), '');
    // The whole name only: `.env.example` or a `data-backup` folder next door are not the portal's files.
    hit = [...spellings(portalFiles.dataDir), ...spellings(portalFiles.envFile)]
      .some((p) => new RegExp(`${literal(p)}(?![\\w.-])`).test(command));
  }

  const search = SEARCH_TOOLS.has(toolName);
  const base = String(input.path ?? '');
  const targets = [input.file_path, input.path, input.new_path, input.notebook_path,
    ...(Array.isArray(input.operations) ? input.operations.map((o) => (o as { path?: unknown } | null)?.path) : [])]
    .filter((p): p is string => typeof p === 'string' && p !== '');
  if (toolName.toLowerCase() === 'glob') {
    // The folder a glob starts in: the part before its first wildcard.
    const pattern = String(input.pattern ?? '');
    const wild = pattern.search(/[*?[{]/);
    const fixed = wild < 0 ? pattern : pattern.slice(0, pattern.lastIndexOf('/', wild) + 1);
    // Without a run folder (cloud) a relative pattern stays relative: it is not measured from this process's folder.
    const from = path.isAbsolute(fixed) ? fixed : path.join(base, fixed || '.');
    targets.push(workDir ? path.resolve(workDir, from) : from);
  } else if (search && !base && workDir) targets.push(workDir);

  for (const given of targets) {
    if (!workDir && !path.isAbsolute(given)) continue;
    const file = real(path.resolve(workDir || '.', given));
    if (file === envFile || (inside(dataDir, file) && !(own && inside(own, file)))) hit = true;
    // A search that starts above a protected place would read it.
    if (search && !(own && inside(own, file)) && (inside(file, dataDir) || inside(file, envFile))) hit = true;
  }
  return hit ? "Blocked by Agent Portal: this belongs to the portal itself (its data folder or .env file), so agents may not open it." : null;
}

// ── Ready hook ─────────────────────────────────────────────────────────────────

/**
 * Single entry point for Claude Code canUseTool / PreToolUse hooks.
 *
 * Returns null to allow the call, or a non-empty string (the denial reason) to
 * block it. Covers Write/Edit/MultiEdit/NotebookEdit and Bash/execute_bash.
 *
 * For write tools the caller is responsible for the inside-workDir check; this
 * function only checks whether the target is a protected config file.
 * Use isReallyInsideDir from server/real-path.ts for the boundary check.
 *
 * AgentCore: pass the container's workDir as-is; it is already the real path.
 */
export function guardToolCall(
  toolName: string,
  input: Record<string, unknown>,
  workDir: string,
): string | null {
  const portal = portalFileReason(toolName, input, workDir);
  if (portal) return portal;
  if (WRITE_TOOLS.has(toolName)) {
    const relPath = String(
      input.file_path ?? input.path ?? input.new_path ?? input.notebook_path ?? '',
    );
    if (relPath) {
      // By its name and by where it leads: a link must not give a protected file another name.
      const real = workDir ? realPath(path.resolve(workDir, relPath)) : null;
      const reason = protectedConfigReason(relPath) ?? (real && protectedConfigReason(real));
      // Where the file would land is unknown. Kiro has no other write check than this guard.
      if (workDir && real === null) return 'Blocked by Agent Portal: a link on the way leads nowhere.';
      if (reason) return `Blocked by Agent Portal: ${reason}`;
    }
  }
  if (BASH_TOOLS.has(toolName)) {
    const command = String(input.command ?? input.cmd ?? '');
    if (command) {
      const reason = protectedCommandReason(command);
      if (reason) return `Blocked by Agent Portal: ${reason}`;
    }
  }
  return null;
}
