/**
 * Proof recordings: a captioned video of a finished change working in the real portal.
 *
 * A proof script (proof/<name>.proof.ts) calls runProof(name, script) and describes the change as steps:
 *   await p.step('Send /clear', async () => { ... });
 * This file has the logic that needs no browser (names, steps, the regression walk, proof.md) and, further down,
 * the part that drives Chromium and records the video.
 */

// ── Logic without a browser ───────────────────────────────────────────────────

/** A proof name becomes a folder and a file name, so it may only hold lowercase letters, digits and dashes. */
export function isValidProofName(name: string): boolean {
  return /^[a-z0-9][a-z0-9-]{0,60}$/.test(name);
}

export type StepResult = { n: number; title: string; ok: boolean; ms: number; error?: string };

export function createStepRunner(caption: (text: string) => Promise<void>) {
  const steps: StepResult[] = [];
  let failedAt = 0;
  return {
    async step(title: string, fn: () => Promise<void>): Promise<void> {
      const n = steps.length + 1;
      if (failedAt) {
        steps.push({ n, title, ok: false, ms: 0, error: `skipped after step ${failedAt} failed` });
        return;
      }
      await caption(`${n}. ${title}`);
      const started = Date.now();
      try {
        await fn();
        steps.push({ n, title, ok: true, ms: Date.now() - started });
      } catch (err) {
        failedAt = n;
        steps.push({ n, title, ok: false, ms: Date.now() - started, error: err instanceof Error ? err.message : String(err) });
        throw err;
      }
    },
    results: (): StepResult[] => steps.map((s) => ({ ...s })),
    failed: (): boolean => failedAt > 0,
  };
}

export type WalkEntry = { path: string; ok: boolean; problem?: string };

/** Visits every path (also after a problem) so the report shows everything that broke, not only the first. */
export async function walkPages(visit: (path: string) => Promise<string | null>, paths: string[]): Promise<WalkEntry[]> {
  const out: WalkEntry[] = [];
  for (const path of paths) {
    try {
      const problem = await visit(path);
      out.push(problem ? { path, ok: false, problem } : { path, ok: true });
    } catch (err) {
      out.push({ path, ok: false, problem: err instanceof Error ? err.message : String(err) });
    }
  }
  return out;
}

export type ProofResult = {
  name: string;
  label: 'before' | 'after';
  commit: string;
  startedAt: string;
  steps: StepResult[];
  walk: WalkEntry[];
  video: string;
};

const failedAny = (r: ProofResult) => r.steps.some((s) => !s.ok) || r.walk.some((w) => !w.ok);

/** proof.md: one section per run, before first, so a reader sees the problem and then the fix. */
export function renderProofMd(results: ProofResult[]): string {
  const ordered = [...results].sort((a, b) => (a.label === b.label ? 0 : a.label === 'before' ? -1 : 1));
  const lines: string[] = [`# Proof: ${ordered[0]?.name ?? ''}`, ''];
  for (const r of ordered) {
    const bad = failedAny(r);
    const verdict = r.label === 'before'
      ? (bad ? 'Reproduces the problem (expected before the change)' : 'Passed: the base already behaves this way')
      : (bad ? 'FAILED' : 'PASSED');
    lines.push(`## ${r.label === 'before' ? 'Before' : 'After'}`, '',
      `Result: **${verdict}**`, '',
      `Commit \`${r.commit}\` · ${r.startedAt} · video: ${r.video}`, '',
      '| # | Step | Result | Seconds | Note |', '|---|---|---|---|---|');
    for (const s of r.steps) lines.push(`| ${s.n} | ${s.title} | ${s.ok ? 'PASS' : 'FAIL'} | ${(s.ms / 1000).toFixed(1)} | ${s.error ?? ''} |`);
    if (r.walk.length) {
      lines.push('', 'Other pages still work:', '', '| Page | Result | Note |', '|---|---|---|');
      for (const w of r.walk) lines.push(`| ${w.path} | ${w.ok ? 'PASS' : 'FAIL'} | ${w.problem ?? ''} |`);
    }
    lines.push('');
  }
  return lines.join('\n');
}
