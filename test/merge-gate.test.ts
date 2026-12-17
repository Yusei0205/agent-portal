import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
// @ts-expect-error plain ESM script without types
import { gateDecision } from '../scripts/merge-gate.mjs';

const head = 'abc1234def5678abc1234def5678abc1234def56';
const proof = { summary: { mode: 'full', verdict: 'PASS', ok: true, commit: 'abc1234' }, head, dirty: false, checksExit: 0 };

describe('merge gate hook', () => {
  it('allows ordinary commands and pushes of feature branches', () => {
    assert.equal(gateDecision('npm test'), null);
    assert.equal(gateDecision('git push -u origin fix/x'), null);
    assert.equal(gateDecision('git push origin HEAD:refs/heads/feat/y'), null);
  });

  it('refuses any push to main or main_v3', () => {
    for (const cmd of ['git push origin main', 'git push origin main_v3', 'git push -f origin HEAD:main_v3', 'git push origin +HEAD:refs/heads/main', 'cd x && git push origin main_v3']) {
      assert.match(gateDecision(cmd) ?? '', /not allowed/, cmd);
    }
  });

  it('merges only with a full, non-failing QA report for HEAD, a clean tree and green PR checks', () => {
    assert.equal(gateDecision('gh pr merge 12 --squash', proof), null);
    assert.equal(gateDecision('gh pr merge 12', { ...proof, summary: { ...proof.summary, verdict: 'PASS WITH GAPS' } }), null);
    const refused: Array<[string, object]> = [
      ['No QA report', { ...proof, summary: undefined }],
      ['quick run', { ...proof, summary: { ...proof.summary, mode: 'quick' } }],
      ['is FAIL', { ...proof, summary: { ...proof.summary, verdict: 'FAIL', ok: false } }],
      ['not HEAD', { ...proof, head: 'fff0000' + head.slice(7) }],
      ['uncommitted', { ...proof, dirty: true }],
      ['not all green', { ...proof, checksExit: 8 }],
    ];
    for (const [why, facts] of refused) assert.match(gateDecision('gh pr merge 12 --squash', facts) ?? '', new RegExp(why), why);
  });

  it('ignores the words in quoted text and heredocs, such as a commit message', () => {
    assert.equal(gateDecision('git commit -m "refuses gh pr merge without proof; git push origin main is refused"'), null);
    assert.equal(gateDecision("git commit -q -m 'gh pr merge needs qa:full' && git log -1"), null);
    assert.equal(gateDecision("git commit -F - <<'EOF'\ngh pr merge 12\ngit push origin main\nEOF\ngit status"), null);
    assert.match(gateDecision('git commit -m "x" && gh pr merge 12', {}) ?? '', /No QA report/);
    assert.match(gateDecision("echo 'hi' && git push origin main") ?? '', /not allowed/);
  });

  it('blocks through the hook protocol: exit 2 with the reason on stderr', () => {
    let status = 0, stderr = '';
    try { execFileSync(process.execPath, ['scripts/merge-gate.mjs'], { input: JSON.stringify({ tool_input: { command: 'git push origin main_v3' } }), stdio: 'pipe' }); }
    catch (e: any) { status = e.status; stderr = String(e.stderr); }
    assert.equal(status, 2);
    assert.match(stderr, /Merge gate: Pushing to main/);
    execFileSync(process.execPath, ['scripts/merge-gate.mjs'], { input: JSON.stringify({ tool_input: { command: 'ls' } }) });
  });
});
