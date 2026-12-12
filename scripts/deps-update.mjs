// Reports outdated npm libraries in every package root and, with --apply, updates patch and minor versions only.
//   node scripts/deps-update.mjs            report only (npm run deps:check)
//   node scripts/deps-update.mjs --apply    update patch and minor, then typecheck, build and test (npm run deps:update)
//   --major                                 also allow major jumps (they update to "latest")
// Checks after applying: the repository's typecheck, build and tests, plus each updated runner's or infra's own scripts.
// The declared range style is kept ("^1.2.3" stays caret, an exact "1.2.3" stays exact).
// Packages listed in scripts/deps-pinned.json are never touched: [{ "name": "pkg", "root": "agent-runner" (optional), "reason": "why" }].
// If a check fails after applying, every changed package.json and package-lock.json is restored and the breaking update is reported.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const ROOTS = ['.', 'agent-runner', 'kiro-runner', 'codex-runner', 'cursor-runner', 'infra'];
const PINNED_FILE = path.join(repoRoot, 'scripts', 'deps-pinned.json');

const parse = (v) => {
  const m = /^(\d+)\.(\d+)\.(\d+)/.exec(String(v ?? ''));
  return m ? [Number(m[1]), Number(m[2]), Number(m[3])] : null;
};

/** 'patch' | 'minor' | 'major' | 'none' (same or older) | 'unknown' (a version that is not x.y.z). */
export function classifyJump(from, to) {
  const a = parse(from), b = parse(to);
  if (!a || !b) return 'unknown';
  if (b[0] !== a[0]) return b[0] > a[0] ? 'major' : 'none';
  if (b[1] !== a[1]) return b[1] > a[1] ? 'minor' : 'none';
  if (b[2] !== a[2]) return b[2] > a[2] ? 'patch' : 'none';
  return 'none';
}

/** Reads the pinned list; every entry needs a name and a reason. */
export function loadPinned(file = PINNED_FILE) {
  const list = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : [];
  for (const p of list) if (!p.name || !p.reason) throw new Error(`${file}: every entry needs "name" and "reason" (got ${JSON.stringify(p)})`);
  return list;
}

/** Finds the pinned reason for a package in a root. An entry without "root" applies to every root. */
export function pinnedReason(pinned, root, name) {
  return pinned.find((p) => p.name === name && (!p.root || p.root === root))?.reason ?? null;
}

/** Turns the JSON of `npm outdated --json` for one root into rows with the jump type. */
export function toRows(root, outdated) {
  return Object.entries(outdated ?? {}).map(([name, o]) => ({
    root, name, type: o.type, current: o.current ?? null, wanted: o.wanted, latest: o.latest,
    wantedJump: classifyJump(o.current, o.wanted), latestJump: classifyJump(o.current, o.latest),
  }));
}

/** Decides what to do with each row: { updates: [{...row, target, jump}], skipped: [{...row, why}] }. */
export function plan(rows, pinned, { major = false } = {}) {
  const updates = [], skipped = [];
  for (const r of rows) {
    const reason = pinnedReason(pinned, r.root, r.name);
    if (reason) { skipped.push({ ...r, why: `pinned: ${reason}` }); continue; }
    if (!r.current) { skipped.push({ ...r, why: 'not installed' }); continue; }
    // --major goes straight to latest, even when a patch or minor is also available.
    if (r.latestJump === 'major' && major) { updates.push({ ...r, target: r.latest, jump: 'major' }); continue; }
    // Latest within the same major beats "wanted": an exact pin ("1.2.3") has wanted === current.
    if (r.latestJump === 'patch' || r.latestJump === 'minor') { updates.push({ ...r, target: r.latest, jump: r.latestJump }); continue; }
    if (r.wantedJump === 'patch' || r.wantedJump === 'minor') { updates.push({ ...r, target: r.wanted, jump: r.wantedJump }); continue; }
    skipped.push({ ...r, why: r.latestJump === 'major' ? 'major (use --major)' : 'no installable patch or minor update' });
  }
  return { updates, skipped };
}

function defaultRun(args, cwd, stdio) {
  const r = spawnSync('npm', args, { cwd, encoding: 'utf8', shell: process.platform === 'win32', maxBuffer: 64 * 1024 * 1024, stdio: stdio ?? 'pipe' });
  return { status: r.status ?? 1, stdout: r.stdout ?? '', stderr: r.stderr ?? '' };
}

/** Runs `npm outdated --json` in a root; npm exits 1 when something is outdated, so stdout is used either way. */
export function npmOutdated(root, run = defaultRun) {
  const out = (run(['outdated', '--json'], path.join(repoRoot, root)).stdout ?? '').trim();
  if (!out) return {};
  const parsed = JSON.parse(out);
  if (parsed.error) throw new Error(`npm outdated failed in ${root}: ${parsed.error.summary ?? parsed.error.code}`);
  return parsed;
}

const filesOf = (roots) => roots.flatMap((r) => ['package.json', 'package-lock.json'].map((f) => path.join(repoRoot, r, f))).filter(existsSync);
const snapshot = (roots) => new Map(filesOf(roots).map((f) => [f, readFileSync(f)]));
const restore = (snap) => { for (const [f, buf] of snap) writeFileSync(f, buf); };

const readPkg = (root) => JSON.parse(readFileSync(path.join(repoRoot, root, 'package.json'), 'utf8'));

/** The `npm install` arguments that keep the declared range style: "^1.2.3" stays caret, "1.2.3" stays exact. */
export function installArgs(u, spec) {
  const prefix = /^[\^~]/.exec(String(spec ?? ''))?.[0] ?? '';
  return ['install', `${u.name}@${prefix}${u.target}`, ...(spec && !prefix ? ['--save-exact'] : [])];
}

/** Installs one update; returns null on success or the tail of npm's error. */
export function installUpdate(u, run = defaultRun, pkg = readPkg(u.root)) {
  const spec = pkg.dependencies?.[u.name] ?? pkg.devDependencies?.[u.name] ?? pkg.optionalDependencies?.[u.name];
  const r = run(installArgs(u, spec), path.join(repoRoot, u.root));
  return r.status === 0 ? null : (r.stderr || r.stdout).trim().split('\n').slice(-6).join(' | ');
}

/** The checks for each updated root: the repository's typecheck, build and tests, and each runner's or infra's own scripts. */
export function checksFor(roots, scriptsOf = (r) => readPkg(r).scripts ?? {}) {
  const checks = [];
  for (const root of [...new Set(['.', ...roots])]) {
    const scripts = scriptsOf(root);
    for (const name of ['typecheck', 'build', 'test']) {
      if (scripts[name]) checks.push({ root, name, args: name === 'test' ? ['test'] : ['run', name] });
    }
  }
  return checks;
}

/** Runs the checks for the updated roots; returns "root: step" of the first failure, or null. */
export function runChecks(roots, run = defaultRun, scriptsOf) {
  for (const c of checksFor(roots, scriptsOf)) {
    if (run(c.args, path.join(repoRoot, c.root), 'inherit').status !== 0) return `${c.root === '.' ? '' : c.root + ': '}${c.name}`;
  }
  return null;
}

const label = (u) => `${u.root === '.' ? '' : u.root + ': '}${u.name} ${u.current} -> ${u.target}`;

export function markdown({ rows, applied, skipped, failures, apply, major }) {
  const L = ['## Dependency update', ''];
  if (!rows.length) return [...L, 'All package roots are up to date.'].join('\n');
  L.push('| Root | Package | Current | Wanted | Latest | Jump |', '|---|---|---|---|---|---|');
  for (const r of rows) L.push(`| ${r.root} | ${r.name} | ${r.current ?? '-'} | ${r.wanted} | ${r.latest} | ${r.wantedJump !== 'none' ? r.wantedJump : r.latestJump} |`);
  L.push('');
  if (!apply) return [...L, 'Report only. Run `npm run deps:update` to apply patch and minor updates.'].join('\n');
  L.push(`**Applied${major ? ' (majors allowed)' : ' (patch and minor only)'}:** ${applied.length ? '' : 'none'}`, ...applied.map((u) => `- ${label(u)}`));
  if (skipped.length) L.push('', '**Skipped:**', ...skipped.map((s) => `- ${s.root === '.' ? '' : s.root + ': '}${s.name}: ${s.why}`));
  if (failures.length) L.push('', '**Rolled back, these updates broke the build:**', ...failures.map((f) => `- ${label(f.update)}: ${f.step} failed`));
  return L.join('\n');
}

/**
 * Installs the updates, checks them, and on any failure restores every touched package.json and lock file.
 * Returns { applied, failures, ciFailed }. `io` is injectable so the rollback path can be tested without npm.
 */
export function applyUpdates(updates, io = {}) {
  const { install = installUpdate, checks = runChecks, snap = snapshot, back = restore, ci = (r) => defaultRun(['ci'], path.join(repoRoot, r)).status === 0 } = io;
  const roots = [...new Set(updates.map((u) => u.root))];
  const saved = snap(roots);
  const applied = [], failures = [];
  for (const u of updates) {
    const err = install(u);
    if (err) failures.push({ update: u, step: `install (${err})` }); else applied.push(u);
  }
  const step = failures.length ? 'install' : applied.length ? checks(roots) : null;
  if (!step) return { applied, failures, ciFailed: [] };

  back(saved);
  if (!failures.length) {
    // Find the update that broke it: try each one alone and restore after each.
    for (const u of applied) {
      const err = install(u);
      const s = err ? `install (${err})` : checks([u.root]);
      if (s) failures.push({ update: u, step: s });
      back(saved);
    }
    if (!failures.length) failures.push({ update: { root: '.', name: 'the combination of updates', current: '?', target: '?' }, step });
  }
  // node_modules back in line with the restored lock files.
  const ciFailed = roots.filter((r) => !ci(r));
  return { applied: [], failures, ciFailed };
}

function main(argv) {
  const apply = argv.includes('--apply');
  const major = argv.includes('--major');
  const pinned = loadPinned();
  const rows = ROOTS.filter((r) => existsSync(path.join(repoRoot, r, 'package.json'))).flatMap((r) => toRows(r, npmOutdated(r)));
  const { updates, skipped } = plan(rows, pinned, { major });
  const ctx = { rows, applied: [], skipped, failures: [], apply, major };
  if (!apply) { console.log(markdown(ctx)); return 0; }

  const result = applyUpdates(updates);
  Object.assign(ctx, result);
  console.log(markdown(ctx));
  if (result.ciFailed.length) {
    console.error(`\nnpm ci failed in ${result.ciFailed.join(', ')} after the rollback; node_modules may not match the lock file. Run npm ci there.`);
    return 2;
  }
  return result.failures.length ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try { process.exit(main(process.argv.slice(2))); } catch (e) { console.error(e.message); process.exit(2); }
}
