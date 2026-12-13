#!/usr/bin/env node
/**
 * Claude Code PreToolUse hook (see .claude/settings.json): no merge without verification proof.
 *  - `git push` to main or main_v3 is always refused (work goes through a PR).
 *  - `gh pr merge` is refused unless qa/summary.json is a full run that is not FAIL, for the current HEAD, with no uncommitted
 *    tracked changes, and every check on the PR has passed (`gh pr checks` exits 0).
 * Reads the hook JSON on stdin; exit 2 with a reason on stderr blocks the command.
 */
import fs from 'node:fs';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const PROTECTED = /^(main|main_v3)$/;

/** The command with heredoc bodies and quoted strings blanked, so text in a commit message or echo is not read as a command. */
function commandWords(command) {
  return String(command ?? '')
    .replace(/<<-?\s*(['"]?)(\w+)\1[^\n]*\n[\s\S]*?\n\s*\2(?=\s|$)/g, ' ')
    .replace(/'[^']*'|"(?:\\.|[^"\\])*"/g, ' ');
}

/** The decision for one shell command. `facts` is only read for a merge. Returns null to allow, or the reason to refuse. */
export function gateDecision(command, facts = {}) {
  const cmd = commandWords(command);
  // shortcut: a bare `git push` (upstream implied) or `git -C dir push` is not inspected; resolve the upstream if that is ever used.
  for (const m of cmd.matchAll(/\bgit\s+push\b([^;&|]*)/g)) {
    const targets = m[1].trim().split(/\s+/).filter((a) => a && !a.startsWith('-')).slice(1);
    if (targets.some((t) => PROTECTED.test(t.split(':').pop().replace(/^refs\/heads\//, '').replace(/^\+/, '')))) {
      return 'Pushing to main or main_v3 is not allowed. Push a feature branch and open a PR (see the deliver skill).';
    }
  }
  if (!/\bgh\s+pr\s+merge\b/.test(cmd)) return null;
  const s = facts.summary;
  if (!s) return 'No QA report. Run `npm run qa:full` (or the qa-tester agent in full mode) on the PR head before merging.';
  if (s.mode !== 'full') return `The QA report is a ${s.mode} run. Merging needs \`npm run qa:full\`.`;
  if (s.verdict === 'FAIL' || s.ok === false) return 'The QA report is FAIL. Fix the issues in qa/report.md before merging.';
  if (!facts.head || !String(facts.head).startsWith(String(s.commit)) || String(s.commit).length < 7) return `The QA report is for ${s.commit}, not HEAD ${facts.head}. Run \`npm run qa:full\` again on the PR head.`;
  if (facts.dirty) return 'There are uncommitted tracked changes, so the QA report does not describe what is merged. Commit or drop them, then rerun QA.';
  if (facts.checksExit !== 0) return 'GitHub checks on the PR are not all green (`gh pr checks` did not pass). Wait for CI or fix it before merging.';
  return null;
}

function main() {
  let input = {};
  try { input = JSON.parse(fs.readFileSync(0, 'utf8') || '{}'); } catch { /* not a hook payload */ }
  const command = input?.tool_input?.command;
  const run = (bin, args) => execFileSync(bin, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  const facts = {};
  if (/\bgh\s+pr\s+merge\b/.test(commandWords(command))) {
    try { facts.summary = JSON.parse(fs.readFileSync('qa/summary.json', 'utf8')); } catch { /* no report */ }
    try { facts.head = run('git', ['rev-parse', 'HEAD']); } catch { /* not a repository */ }
    try { facts.dirty = Boolean(run('git', ['status', '--porcelain', '--untracked-files=no'])); } catch { facts.dirty = true; }
    const pr = /\bgh\s+pr\s+merge\s+(\d+|https:\/\/\S+)/.exec(commandWords(command))?.[1];
    try { execFileSync('gh', ['pr', 'checks', ...(pr ? [pr] : [])], { stdio: 'ignore' }); facts.checksExit = 0; } catch (e) { facts.checksExit = e?.status ?? 1; }
  }
  const reason = gateDecision(command, facts);
  if (reason) { process.stderr.write(`Merge gate: ${reason}\n`); process.exit(2); }
}

if (process.argv[1] && fileURLToPath(import.meta.url) === fs.realpathSync(process.argv[1])) main();
