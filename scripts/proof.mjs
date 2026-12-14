#!/usr/bin/env node
/**
 * npm run proof -- <name> [--before] [--out <dir>]
 *
 * Runs proof/<name>.proof.ts against the real built portal and records a captioned video of it (see proof/lib.ts).
 *   (no flag)  builds this branch, writes qa/proof/<name>/after.webm, after.json and proof.md
 *   --before   builds origin/main_v3 in a temporary worktree and runs the same script against it:
 *              before.webm, before.json (a fix that is not on main_v3 yet should fail its steps there)
 * `npm run qa` and `npm run qa:full` never run this and never require its output.
 */
import { execFileSync, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const USAGE = 'usage: npm run proof -- <name> [--before] [--out <dir>]';
const BASE_REF = 'origin/main_v3';

// The same rule as isValidProofName in proof/lib.ts (kept here so this file stays plain JavaScript).
const NAME = /^[a-z0-9][a-z0-9-]{0,60}$/;

export function parseArgs(argv) {
  let name;
  let before = false;
  let out;
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i];
    if (a === '--before') before = true;
    else if (a === '--out') {
      out = argv[++i];
      if (out === undefined || out.startsWith('--')) throw new Error(`--out needs a folder\n${USAGE}`);
    }
    else if (a.startsWith('--')) throw new Error(`unknown option ${a}\n${USAGE}`);
    else name = a;
  }
  if (name === undefined) throw new Error(USAGE);
  if (!NAME.test(name)) throw new Error(`invalid proof name: ${name} (lowercase letters, digits and dashes only)`);
  return { name, before, out };
}

export function planRun(args, ctx) {
  const label = args.before ? 'before' : 'after';
  const worktree = args.before ? path.join(os.tmpdir(), `proof-base-${args.name}-${process.pid}`) : null;
  const outDir = args.out ?? path.join(ctx.root, 'qa', 'proof', args.name);
  const env = { PROOF_OUT: outDir, PROOF_LABEL: label, PROOF_COMMIT: args.before ? ctx.baseCommit : ctx.commit };
  if (worktree) env.PROOF_ENTRY_CWD = worktree;
  return { scriptPath: path.join(ctx.root, 'proof', `${args.name}.proof.ts`), outDir, label, worktree, env };
}

const git = (...a) => execFileSync('git', a, { cwd: ROOT, encoding: 'utf8' }).trim();

/**
 * Runs a command with its output shown. A SIGINT or SIGTERM sent to this process is forwarded to the command, and the
 * returned promise then resolves with 130 or 143, so the caller still gets to clean up (a synchronous spawn would let
 * the signal kill this process first and leave the worktree behind).
 */
export function runCommand(cmd, args, cwd, env = process.env) {
  return new Promise((resolve) => {
    const child = spawn(cmd, args, { cwd, env, stdio: 'inherit' });
    let received = null;
    const forward = (signal) => { received = signal; child.kill(signal); };
    const onInt = () => forward('SIGINT');
    const onTerm = () => forward('SIGTERM');
    process.on('SIGINT', onInt);
    process.on('SIGTERM', onTerm);
    const done = (code) => {
      process.off('SIGINT', onInt);
      process.off('SIGTERM', onTerm);
      resolve(received === 'SIGINT' ? 130 : received === 'SIGTERM' ? 143 : code);
    };
    child.on('error', () => done(1));
    child.on('exit', (code, signal) => done(code ?? (signal === 'SIGINT' ? 130 : signal === 'SIGTERM' ? 143 : 1)));
  });
}

function listProofs() {
  const dir = path.join(ROOT, 'proof');
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => f.endsWith('.proof.ts')).map((f) => f.replace('.proof.ts', '')) : [];
}

async function main() {
  const args = parseArgs(process.argv.slice(2));
  const plan = planRun(args, {
    root: ROOT,
    commit: git('rev-parse', '--short', 'HEAD'),
    baseCommit: args.before ? git('rev-parse', '--short', BASE_REF) : '',
    baseRef: BASE_REF,
  });
  if (!fs.existsSync(plan.scriptPath)) {
    console.error(`No proof script proof/${args.name}.proof.ts. Existing: ${listProofs().join(', ') || '(none)'}`);
    return 2;
  }

  let status;
  try {
    if (plan.worktree) {
      console.log(`Building ${BASE_REF} in ${plan.worktree} …`);
      git('worktree', 'add', '--detach', plan.worktree, BASE_REF);
      for (const dir of ['', 'agent-runner', 'kiro-runner']) {
        const from = path.join(ROOT, dir, 'node_modules');
        if (fs.existsSync(from)) fs.symlinkSync(from, path.join(plan.worktree, dir, 'node_modules'), 'dir');
      }
      status = await runCommand(process.execPath, ['scripts/build.mjs'], plan.worktree);
    } else {
      console.log('Building this branch …');
      status = await runCommand(process.execPath, ['scripts/build.mjs'], ROOT);
    }
    if (status !== 0) { console.error('The build failed.'); return status; }
    console.log(`Recording ${plan.label} run of proof/${args.name}.proof.ts …`);
    status = await runCommand(process.execPath, ['--disable-warning=ExperimentalWarning', '--import', 'tsx', plan.scriptPath], ROOT, { ...process.env, ...plan.env });
  } finally {
    if (plan.worktree) {
      try { git('worktree', 'remove', '--force', plan.worktree); } catch { /* already gone */ }
      fs.rmSync(plan.worktree, { recursive: true, force: true });
      try { git('worktree', 'prune'); } catch { /* best effort */ }
    }
  }
  console.log(`\nProof (${plan.label}) ${status === 0 ? 'done' : 'FAILED'}: ${plan.outDir}`);
  return status;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main().then((code) => process.exit(code), (err) => { console.error(err.message); process.exit(2); });
}
