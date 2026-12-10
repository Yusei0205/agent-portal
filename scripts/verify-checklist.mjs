import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const outputRoot = process.env.PORTAL_VERIFICATION_OUTPUT_DIR
  ? path.resolve(process.env.PORTAL_VERIFICATION_OUTPUT_DIR) : path.join(root, 'qa');
fs.mkdirSync(outputRoot, { recursive: true });
const output = fs.mkdtempSync(path.join(outputRoot, 'checklist-'));
const results = path.join(output, 'smoke.json');
const log = path.join(output, 'smoke.log');
const git = (...args) => execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim();
const head = git('rev-parse', 'HEAD');
const startedClean = git('status', '--porcelain') === '';
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

const fd = fs.openSync(log, 'w');
let run;
try {
  run = spawnSync(npm, ['run', 'test:ui'], {
    cwd: root,
    stdio: ['ignore', fd, fd],
    env: {
      ...process.env,
      SMOKE_LIST: '',
      SMOKE_PORT: process.env.SMOKE_PORT ?? '18788',
      CHECKLIST_PROOF_FILE: path.join(output, 'checklist.png'),
      SMOKE_ONLY: 'project-checklists',
      SMOKE_RESULTS_FILE: results,
      SMOKE_SHOTS: output,
    },
  });
} finally {
  fs.closeSync(fd);
}

let smoke;
try {
  smoke = JSON.parse(fs.readFileSync(results, 'utf8'));
} catch {
  // Startup failures and interrupted runs can leave no usable smoke report.
}
const section = smoke?.sections.find(({ id }) => id === 'checklist-persistence');
const unchangedHead = git('rev-parse', 'HEAD') === head;
const commit = startedClean && unchangedHead && git('status', '--porcelain') === '' ? head : null;
let verdict = 'BLOCKED';
let observed = 'The checklist scenario did not complete. See smoke.log.';
if (!unchangedHead) {
  observed = 'HEAD changed during the run. Repeat verification in a dedicated checkout.';
} else if (smoke?.completed && section?.ran && section.failed > 0) {
  verdict = 'FAIL';
  observed = section.failures.map(({ name, message }) => `${name}: ${message}`).join('\n');
} else if (run.status === 0 && smoke?.completed && section?.ran && section.passed > 0) {
  verdict = 'PASS';
  observed = 'Approval, review notes and reviewer attribution were present after reloading.';
}

const report = {
  title: 'Checklist approval survives reload',
  verdict,
  commit,
  expected: 'An approved checklist row retains its status, review notes and reviewer attribution after reload.',
  observed,
  artifacts: {
    log: 'smoke.log',
    ...(smoke && { smokeResults: 'smoke.json' }),
    ...(fs.existsSync(path.join(output, 'checklist.png')) && { screenshot: 'checklist.png' }),
  },
};
fs.writeFileSync(path.join(output, 'verification.json'), JSON.stringify(report, null, 2) + '\n');
console.log(`${verdict} ${path.join(output, 'verification.json')}`);
if (commit === null) console.log('This run is local evidence only. Repeat on a clean checkout for PR handoff.');
process.exitCode = verdict === 'PASS' ? 0 : 1;
