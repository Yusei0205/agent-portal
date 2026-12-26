#!/usr/bin/env node
/**
 * Runs the test steps from CLAUDE.md and writes a short report for people and agents:
 *   qa/report.md   verdict, step table and one row per issue
 *   qa/summary.json  the same as data
 *   qa/logs/<step>.log  full output of each step (read only when an issue needs it)
 *
 *   npm run qa          quick: typecheck, test map, affected tests (for each commit)
 *   npm run qa:full     full: runner deps, typecheck, every test, test map, build, UI smoke, E2E specs, dependency audit (before push or merge)
 *   --base <ref>        compare against this ref for weakened tests (default origin/main_v3)
 *
 * The verdict is computed here from exit codes, never by an agent: FAIL, PASS WITH GAPS (skipped tests, untested changes)
 * or PASS. Files changed during the run, or tests weakened against the base, make it FAIL.
 */

import fs from 'node:fs';
import path from 'node:path';
import { spawn, execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_ISSUES_PER_STEP = 25;

export const STEPS = {
  quick: [
    { id: 'runner-builds', cmd: 'npm run build:runners' },
    { id: 'typecheck', cmd: 'npm run typecheck' },
    { id: 'test-map', cmd: 'npm run test:map:check' },
    { id: 'affected-tests', cmd: 'npm run test:affected', hidesSkips: true },
  ],
  full: [
    { id: 'runner-deps', cmd: 'npm ci --prefix agent-runner --no-audit --no-fund && npm ci --prefix kiro-runner --no-audit --no-fund' },
    { id: 'typecheck', cmd: 'npm run typecheck' },
    { id: 'tests', cmd: 'npm test' },
    { id: 'test-map', cmd: 'npm run test:map:check' },
    { id: 'build', cmd: 'npm run build' },
    { id: 'ui-smoke', cmd: 'npm run test:ui:fast' },
    { id: 'e2e', cmd: 'npm run test:e2e:fast' },
    { id: 'dependency-audit', cmd: 'npm run audit:check' },
  ],
};

const SETUP_PATTERNS = [
  /Executable doesn't exist/i,
  /Cannot find (module|package) '[^']+'/,
  /ERR_MODULE_NOT_FOUND/,
  /npm ERR! code E(NOTFOUND|AI_AGAIN|CONNRESET)/,
  /EADDRINUSE/,
];

const yamlValue = (line) => line.slice(line.indexOf(':') + 1).trim().replace(/^['"]|['"]$/g, '');

function tapFailures(lines) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const m = /^\s*not ok \d+ - (.+?)(?:\s+#.*)?$/.exec(lines[i]);
    if (!m) continue;
    let type = '', failureType = '', location = '', error = '';
    for (let j = i + 1; j < lines.length && j < i + 60; j++) {
      const t = lines[j].trim();
      if (t === '...' || /^(not )?ok \d+/.test(t)) break;
      if (t.startsWith('type:')) type = yamlValue(t);
      else if (t.startsWith('failureType:')) failureType = yamlValue(t);
      else if (t.startsWith('location:')) location = yamlValue(t);
      else if (t.startsWith('error:') && !error) {
        error = yamlValue(t);
        if (error === '|-' || error === '>-' || error === '|' || error === '') error = (lines[j + 1] ?? '').trim();
      }
    }
    if (type === 'suite' || failureType === 'subtestsFailed') continue;
    const where = location.replace(/^.*?(test\/[^:]+:\d+).*$/, '$1') || m[1];
    out.push({ where, problem: `${m[1]}: ${error || failureType || 'failed'}` });
  }
  return out;
}

/** Turns a step's output into issues: TypeScript errors, failed TAP tests, ✗ lines of the repo's runners, else the tail. */
export function extractIssues(output, exitCode) {
  const lines = output.split(/\r?\n/);
  let issues = [
    ...lines.filter((l) => /error TS\d+:/.test(l)).map((l) => {
      const m = /^(.+?\(\d+,\d+\)|.+?:\d+:\d+)[:\s-]+(error TS\d+: .*)$/.exec(l.trim());
      return m ? { where: m[1], problem: m[2] } : { where: '', problem: l.trim() };
    }),
    ...tapFailures(lines),
  ];
  if (!issues.length) {
    issues = lines.filter((l) => /^\s*(✗|ERROR\b|Error:|✖)/.test(l) && !/✗ Failed\s+\(/.test(l)).map((l) => ({ where: '', problem: l.trim() }));
  }
  if (!issues.length && exitCode !== 0) {
    const tail = lines.filter((l) => l.trim()).slice(-8).join(' | ');
    issues = [{ where: '', problem: `exit code ${exitCode}: ${tail}` }];
  }
  const setup = SETUP_PATTERNS.some((p) => p.test(output));
  const seen = new Set();
  return issues
    .filter((i) => !seen.has(i.where + i.problem) && seen.add(i.where + i.problem))
    .slice(0, MAX_ISSUES_PER_STEP)
    .map((i) => ({ ...i, problem: i.problem.slice(0, 300), kind: setup ? 'setup' : 'failure' }));
}

/** Test counts from TAP (`# pass N`) or the affected runner's summary. */
export function testCounts(output) {
  const last = (re) => { const all = [...output.matchAll(re)]; return all.length ? Number(all.at(-1)[1]) : null; };
  const pass = last(/^# pass (\d+)$/gm), fail = last(/^# fail (\d+)$/gm);
  if (pass !== null) return { pass, fail: fail ?? 0 };
  const passedModules = last(/✓ Passed\s+\((\d+)\)/g), failedModules = last(/✗ Failed\s+\((\d+)\)/g);
  if (passedModules !== null || failedModules !== null) return { passedModules: passedModules ?? 0, failedModules: failedModules ?? 0 };
  const smoke = [...output.matchAll(/^Results: (\d+) passed, (\d+) failed/gm)].at(-1);
  return smoke ? { pass: Number(smoke[1]), fail: Number(smoke[2]) } : null;
}

/** Tests that did not run: TAP `# SKIP` / `# TODO` leaves, with their reason. */
export function skippedTests(output) {
  const seen = new Set();
  for (const l of output.split(/\r?\n/)) {
    const m = /^\s*ok \d+ - (.+?) # (SKIP|TODO)\b ?(.*)$/.exec(l);
    if (m) seen.add(m[3] ? `${m[1]} (${m[3]})` : m[1]);
  }
  return [...seen];
}

const TEST_PATH = /^(test\/|.*\.test\.[cm]?[jt]sx?$)/;

/**
 * Looks for tests weakened against the base: deleted test files, new skip/only/todo, fewer assertions in a file,
 * tests dropped from the test map, new known failures or accepted advisories, and lines removed from CI.
 * Each is blocking until a person accepts it.
 */
export function weakenedTests({ nameStatus, diff }) {
  const issues = [];
  for (const line of nameStatus.split('\n').filter(Boolean)) {
    const [status, file] = line.split('\t');
    if (status.startsWith('D') && TEST_PATH.test(file)) issues.push({ where: file, problem: 'test file deleted' });
  }
  const asserts = new Map(), mapAdded = new Set(), mapRemoved = new Set();
  let file = '';
  for (const l of diff.split('\n')) {
    if (l.startsWith('+++ ')) { file = l.slice(6); continue; }
    if (l.startsWith('---') || !/^[+-]/.test(l)) continue;
    const added = l[0] === '+', text = l.slice(1).trim();
    const code = text.replace(/'(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*"|`(?:[^`\\]|\\.)*`/g, "''");
    if (file === 'test/test-map.json') {
      for (const [, t] of text.matchAll(/"(test\/[^"]+\.test\.[cm]?[jt]sx?)"/g)) (added ? mapAdded : mapRemoved).add(t);
    } else if (file === 'test/known-failures.json' && added && /"testName"/.test(text)) {
      issues.push({ where: file, problem: `known failure added: ${text.slice(0, 160)}` });
    } else if (file === 'scripts/audit-allowlist.json' && added && /"id"/.test(text)) {
      issues.push({ where: file, problem: `security advisory accepted: ${text.slice(0, 160)}` });
    } else if (file.startsWith('.github/workflows/') && !added && text) {
      issues.push({ where: file, problem: `CI line removed: ${text.slice(0, 160)}` });
    } else if (TEST_PATH.test(file)) {
      const n = (code.match(/\b(assert(\.\w+)?|expect)\s*\(/g) ?? []).length;
      asserts.set(file, (asserts.get(file) ?? 0) + (added ? n : -n));
      if (added && /\.(skip|only|todo)\s*\(|\{\s*(skip|only|todo)\s*:/.test(code)) {
        issues.push({ where: file, problem: `skip/only/todo added: ${text.slice(0, 160)}` });
      }
    }
  }
  for (const t of mapRemoved) if (!mapAdded.has(t)) issues.push({ where: 'test/test-map.json', problem: `${t} no longer in the test map` });
  for (const [f, delta] of asserts) if (delta < 0) issues.push({ where: f, problem: `${-delta} fewer assertions than the base` });
  return issues.map((i) => ({ ...i, kind: 'test-integrity' }));
}

const fmtTime = (ms) => (ms >= 60_000 ? `${Math.round(ms / 6000) / 10} min` : `${Math.round(ms / 100) / 10} s`);
const fmtCounts = (c) => (!c ? '' : 'pass' in c ? `${c.pass} passed, ${c.fail} failed` : `${c.passedModules} modules passed, ${c.failedModules} failed`);
const cell = (s) => String(s).replace(/\|/g, '\\|').replace(/\s+/g, ' ');

export function verdictOf(summary) {
  if (summary.steps.some((s) => !s.ok) || summary.integrity.length) return 'FAIL';
  return summary.steps.some((s) => s.skipped.length) ? 'PASS WITH GAPS' : 'PASS';
}

export function renderReport(summary) {
  const { mode, commit, base, startedAt, steps, integrity } = summary;
  const issues = [
    ...integrity.map((i) => ({ step: 'integrity', ...i })),
    ...steps.flatMap((s) => s.issues.map((i) => ({ step: s.id, ...i }))),
  ];
  const failedSteps = steps.filter((s) => !s.ok).length;
  const skipped = steps.flatMap((s) => s.skipped.map((t) => `${s.id}: ${t}`));
  const verdict = verdictOf(summary);
  const line = verdict === 'FAIL'
    ? `**FAIL.** ${issues.length} issue${issues.length === 1 ? '' : 's'}; ${failedSteps} of ${steps.length} steps failed${integrity.length ? `, ${integrity.length} integrity problem${integrity.length === 1 ? '' : 's'}` : ''}.`
    : verdict === 'PASS'
      ? `**PASS. No issues.** ${steps.length} of ${steps.length} steps passed${steps.some((s) => s.hidesSkips) ? '. This mode does not list skipped tests; `npm run qa:full` does.' : ' and no test was skipped.'}`
      : `**PASS WITH GAPS.** ${steps.length} of ${steps.length} steps passed, but ${skipped.length} test${skipped.length === 1 ? ' was' : 's were'} skipped and ${skipped.length === 1 ? 'is' : 'are'} not verified here.`;
  const out = [
    `# QA report (${mode})`,
    '',
    `${startedAt} · commit ${commit}${base ? ` · compared with ${base}` : ''}`,
    '',
    line,
    '',
    '| Step | Result | Time | Tests |',
    '| --- | --- | --- | --- |',
    ...steps.map((s) => `| ${s.id} | ${s.ok ? 'pass' : 'FAIL'} | ${fmtTime(s.durationMs)} | ${fmtCounts(s.counts)} |`),
  ];
  if (issues.length) {
    out.push('', '## Issues', '', '| # | Step | Kind | Where | Problem |', '| --- | --- | --- | --- | --- |');
    issues.forEach((i, n) => out.push(`| ${n + 1} | ${i.step} | ${i.kind} | ${cell(i.where)} | ${cell(i.problem)} |`));
    out.push('', 'Kinds: "failure" a test or check failed; "setup" the machine is missing something (browser, dependency, port);');
    out.push('"test-integrity" a test was weakened or the run changed files, which a person must accept.');
    const logs = steps.filter((s) => !s.ok).map((s) => `qa/logs/${s.id}.log`);
    if (logs.length) out.push('', `Full logs: ${logs.join(', ')}`);
  }
  if (skipped.length) {
    out.push('', '## Not verified (skipped)', '', ...skipped.slice(0, 40).map((t) => `- ${t}`));
    if (skipped.length > 40) out.push(`- … and ${skipped.length - 40} more`);
  }
  return out.join('\n') + '\n';
}

function runStep(step, logFile) {
  return new Promise((resolve) => {
    const started = Date.now();
    const log = fs.createWriteStream(logFile);
    let output = '';
    const child = spawn(step.cmd, { cwd: ROOT, shell: true, env: { ...process.env, FORCE_COLOR: '0', NO_COLOR: '1' } });
    const onData = (d) => { output += d; log.write(d); };
    child.stdout.on('data', onData);
    child.stderr.on('data', onData);
    child.on('close', (code) => log.end(() => resolve({ code: code ?? 1, output, durationMs: Date.now() - started })));
  });
}

const gitCmd = (args) => execFileSync('git', args, { cwd: ROOT, encoding: 'utf8', maxBuffer: 256 * 1024 * 1024 });

/** Working-tree state outside qa/: changes here during the run mean something edited code or tests while testing. */
function treeState(git) {
  try {
    return git(['status', '--porcelain', '--untracked-files=all', '--', '.', ':(exclude)qa', ':(exclude).test-pass-record.json'])
      + git(['diff', 'HEAD', '--', '.', ':(exclude)qa']);
  } catch { return null; }
}

export async function runQa({ mode = 'quick', base = 'origin/main_v3', outDir = path.join(ROOT, 'qa'), run = runStep, git = gitCmd, log = console.log } = {}) {
  const steps = STEPS[mode];
  if (!steps) throw new Error(`Unknown mode "${mode}": use quick or full`);
  fs.mkdirSync(path.join(outDir, 'logs'), { recursive: true });
  let commit = 'unknown';
  try { commit = git(['rev-parse', '--short', 'HEAD']).trim(); } catch {}
  const integrity = [];
  const mergeBaseOf = (ref) => { try { return git(['merge-base', ref, 'HEAD']).trim(); } catch { return ''; } };
  const mergeBase = mergeBaseOf(base) || (base === 'origin/main_v3' ? mergeBaseOf('main_v3') : '');
  try {
    if (!mergeBase) throw new Error('no merge base');
    integrity.push(...weakenedTests({ nameStatus: git(['diff', '--name-status', mergeBase]), diff: git(['diff', '-U0', mergeBase]) }));
  } catch {
    integrity.push({ where: base, problem: `cannot compare with ${base}: fetch it or pass --base <ref>`, kind: 'setup' });
  }
  const before = treeState(git);
  const summary = { mode, commit, base, startedAt: new Date().toISOString(), steps: [], integrity };
  for (const step of steps) {
    log(`▶ ${step.id}: ${step.cmd}`);
    const { code, output, durationMs } = await run(step, path.join(outDir, 'logs', `${step.id}.log`));
    const issues = extractIssues(output, code);
    const ok = code === 0;
    summary.steps.push({ id: step.id, ok, exitCode: code, durationMs, counts: testCounts(output), issues: ok ? [] : issues, skipped: skippedTests(output), ...(step.hidesSkips ? { hidesSkips: true } : {}) });
    log(`  ${ok ? '✓' : '✗'} ${step.id} (${fmtTime(durationMs)})`);
  }
  if (treeState(git) !== before) {
    integrity.push({ where: 'working tree', problem: 'files outside qa/ changed during the test run: results do not describe the code as it was', kind: 'test-integrity' });
  }
  summary.verdict = verdictOf(summary);
  summary.ok = summary.verdict !== 'FAIL';
  fs.writeFileSync(path.join(outDir, 'summary.json'), JSON.stringify(summary, null, 2));
  fs.writeFileSync(path.join(outDir, 'report.md'), renderReport(summary));
  return summary;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const at = process.argv.indexOf('--base');
  const summary = await runQa({ mode: process.argv.includes('--full') ? 'full' : 'quick', ...(at > 0 ? { base: process.argv[at + 1] } : {}) });
  console.log(`\n${summary.verdict}: see qa/report.md`);
  process.exit(summary.ok ? 0 : 1);
}
