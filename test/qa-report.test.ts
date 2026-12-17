import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
// @ts-expect-error pure JavaScript CI helper has no declaration file
import { extractIssues, testCounts, skippedTests, weakenedTests, renderReport, runQa, STEPS } from '../scripts/qa-report.mjs';

const cleanGit = (args: string[]) => (args[0] === 'rev-parse' ? 'abc123\n' : args[0] === 'merge-base' ? 'base1\n' : '');
const quiet = () => {};

const TAP = `TAP version 13
# Subtest: test/a.test.ts
    # Subtest: adds numbers
    not ok 1 - adds numbers
      ---
      duration_ms: 1.2
      type: 'test'
      location: '/repo/test/a.test.ts:5:3'
      failureType: 'testCodeFailure'
      error: |-
        Expected values to be strictly equal:
      code: 'ERR_ASSERTION'
      ...
    ok 2 - keeps order
    ok 3 - talks to DynamoDB # SKIP DYNAMODB_ENDPOINT not set
not ok 1 - test/a.test.ts
  ---
  type: 'suite'
  failureType: 'subtestsFailed'
  ...
# pass 41
# fail 1
`;

describe('qa report', () => {
  it('reports only leaf test failures with their file and line', () => {
    assert.deepEqual(extractIssues(TAP, 1), [
      { where: 'test/a.test.ts:5', problem: 'adds numbers: Expected values to be strictly equal:', kind: 'failure' },
    ]);
    assert.deepEqual(testCounts(TAP), { pass: 41, fail: 1 });
  });

  it('reads TypeScript errors and the affected runner summary', () => {
    const tsc = "server/x.ts(3,7): error TS2322: Type 'string' is not assignable to type 'number'.";
    assert.deepEqual(extractIssues(tsc, 2), [
      { where: 'server/x.ts(3,7)', problem: "error TS2322: Type 'string' is not assignable to type 'number'.", kind: 'failure' },
    ]);
    const affected = 'Results: 9 passed, 0 failed\n  ✗ auth (backend)\n      ✗ rejects expired tokens (test/auth.test.ts)\n  ✓ Passed        (3): a, b, c\n  ✗ Failed        (1): auth';
    assert.deepEqual(extractIssues(affected, 1).map((i: { problem: string }) => i.problem), ['✗ auth (backend)', '✗ rejects expired tokens (test/auth.test.ts)']);
    assert.deepEqual(testCounts(affected), { passedModules: 3, failedModules: 1 });
    assert.deepEqual(testCounts('====\nResults: 216 passed, 0 failed\n'), { pass: 216, fail: 0 });
  });

  it('labels a missing browser as a setup problem and falls back to the output tail', () => {
    const [issue] = extractIssues("browserType.launch: Executable doesn't exist at /x/chromium_headless_shell-1248", 1);
    assert.equal(issue.kind, 'setup');
    assert.match(extractIssues('line one\nsomething broke', 3)[0].problem, /^exit code 3: line one \| something broke$/);
  });

  it('says PASS only when every step passed and nothing was skipped', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
    const clean = await runQa({ outDir, log: quiet, git: cleanGit, run: async () => ({ code: 0, output: '# pass 5\n# fail 0', durationMs: 1200 }) });
    assert.equal(clean.verdict, 'PASS');
    const report = fs.readFileSync(path.join(outDir, 'report.md'), 'utf8');
    assert.match(report, /\*\*PASS\. No issues\.\*\* 4 of 4 steps passed\. This mode does not list skipped tests; `npm run qa:full` does\./);
    assert.doesNotMatch(report, /## Issues|## Not verified/);

    const gaps = await runQa({
      outDir, log: quiet, git: cleanGit,
      run: async (step: { id: string }) => ({
        code: 0, output: step.id === 'runner-builds' ? '' : TAP.replace('not ok 1 - adds', 'ok 1 - adds'), durationMs: 5,
      }),
    });
    assert.equal(gaps.verdict, 'PASS WITH GAPS');
    const md = fs.readFileSync(path.join(outDir, 'report.md'), 'utf8');
    assert.match(md, /3 tests were skipped/);
    assert.match(md, /## Not verified \(skipped\)\n\n- typecheck: talks to DynamoDB \(DYNAMODB_ENDPOINT not set\)/);
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('fails with an issue table when a step fails', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
    const failing = await runQa({
      outDir, mode: 'full', log: quiet, git: cleanGit,
      run: async (step: { id: string }) => (step.id === 'tests' ? { code: 1, output: TAP, durationMs: 90_000 } : { code: 0, output: '', durationMs: 10 }),
    });
    assert.equal(failing.verdict, 'FAIL');
    assert.equal(failing.ok, false);
    assert.equal(failing.steps.length, STEPS.full.length);
    const summary = JSON.parse(fs.readFileSync(path.join(outDir, 'summary.json'), 'utf8'));
    const md = renderReport(summary);
    assert.match(md, new RegExp(`\\*\\*FAIL\\.\\*\\* 1 issue; 1 of ${STEPS.full.length} steps failed\\.`));
    assert.match(md, /\| 1 \| tests \| failure \| test\/a\.test\.ts:5 \| adds numbers/);
    assert.match(md, /qa\/logs\/tests\.log/);
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('fails when files change during the run, even if every step passed', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
    let statusCalls = 0;
    const git = (args: string[]) => (args[0] === 'status' ? (statusCalls++ ? ' M test/a.test.ts\n' : '') : cleanGit(args));
    const r = await runQa({ outDir, log: quiet, git, run: async () => ({ code: 0, output: '', durationMs: 1 }) });
    assert.equal(r.verdict, 'FAIL');
    assert.match(r.integrity[0].problem, /changed during the test run/);
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('fails when it cannot find the base to compare with', async () => {
    const outDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qa-'));
    const git = (args: string[]) => { if (args[0] === 'merge-base') throw new Error('unknown ref'); return ''; };
    const r = await runQa({ outDir, log: quiet, git, base: 'nope', run: async () => ({ code: 0, output: '', durationMs: 1 }) });
    assert.equal(r.verdict, 'FAIL');
    assert.match(r.integrity[0].problem, /cannot compare with nope/);
    fs.rmSync(outDir, { recursive: true, force: true });
  });

  it('flags tests weakened against the base and accepts honest additions', () => {
    const diff = [
      '+++ b/test/a.test.ts',
      "-  assert.equal(add(1, 2), 3);",
      "-  assert.ok(valid);",
      "+  assert.ok(true);",
      "+describe.skip('auth', () => {",
      '+++ b/test/known-failures.json',
      '+      "testName": "rejects expired tokens",',
      '+++ b/scripts/audit-allowlist.json',
      '+  { "id": "1234", "reason": "later" },',
      '+++ b/.github/workflows/ci.yml',
      '-        run: npm run test:ui',
      '+++ b/test/test-map.json',
      '-        "test/auth.test.ts",',
      '-        "test/b.test.ts"',
      '+        "test/b.test.ts",',
      '+        "test/c.test.ts"',
    ].join('\n');
    const problems = weakenedTests({ nameStatus: 'D\ttest/old.test.ts\nM\ttest/a.test.ts\nD\tserver/x.ts', diff })
      .map((i: { where: string; problem: string }) => `${i.where}: ${i.problem}`);
    assert.deepEqual(problems, [
      'test/old.test.ts: test file deleted',
      "test/a.test.ts: skip/only/todo added: describe.skip('auth', () => {",
      'test/known-failures.json: known failure added: "testName": "rejects expired tokens",',
      'scripts/audit-allowlist.json: security advisory accepted: { "id": "1234", "reason": "later" },',
      '.github/workflows/ci.yml: CI line removed: run: npm run test:ui',
      'test/test-map.json: test/auth.test.ts no longer in the test map',
      'test/a.test.ts: 1 fewer assertions than the base',
    ]);
    assert.deepEqual(weakenedTests({ nameStatus: 'A\ttest/c.test.ts', diff: "+++ b/test/c.test.ts\n+  assert.ok(x);\n+  const fixture = \"describe.skip('x')\";" }), []);
  });

  it('lists skipped tests with their reason', () => {
    assert.deepEqual(skippedTests(TAP), ['talks to DynamoDB (DYNAMODB_ENDPOINT not set)']);
  });

  it('rejects an unknown mode', async () => {
    await assert.rejects(runQa({ mode: 'nightly', log: () => {} }), /Unknown mode/);
  });
});

describe('qa-tester agent', () => {
  it('cannot edit files with its own tools and runs the verify-portal skill', () => {
    const claude = fs.readFileSync('.claude/agents/qa-tester.md', 'utf8').replace(/\r\n/g, '\n');
    assert.match(claude, /^tools: Bash, Read, Grep$/m);
    assert.match(claude, /skills:\n {2}- verify-portal/);
    const kiro = JSON.parse(fs.readFileSync('.kiro/agents/qa-tester.json', 'utf8'));
    assert.deepEqual(kiro.tools, ['read', 'shell']);
    assert.ok(fs.existsSync(kiro.resources[0].replace('skill://', '')));
  });
});
