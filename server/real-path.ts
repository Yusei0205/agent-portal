/**
 * Symlink-safe path utilities for guardrails.
 *
 * Used by server/agent/guard.ts and tool-policy.ts, so the cloud runners copy it too.
 */

import fs from 'node:fs';
import path from 'node:path';

// ── Helpers ────────────────────────────────────────────────────────────────────

/**
 * True when `target` is inside `base` (or equal to it).
 * Uses path normalisation only — does not resolve symlinks.
 */
export function isInsideDir(base: string, target: string): boolean {
  const rel = path.relative(path.resolve(base), path.resolve(target));
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel));
}

/**
 * The real path `p` resolves to once the system has followed its symbolic links
 * (and Windows short names). For a path whose leaf does not yet exist, resolves
 * through the nearest existing ancestor — so a file about to be written inside a
 * linked directory is correctly placed where the link leads. Null when a link on
 * the way leads nowhere: such a path is inside nothing and holds nothing.
 */
export function realPath(p: string): string | null {
  let cur = path.resolve(p);
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest.reverse());
    } catch {
      try {
        fs.readlinkSync(cur);
        return null; // there is a link here, and the system cannot follow it
      } catch { /* not a link */ }
      const parent = path.dirname(cur);
      if (parent === cur) return p; // reached filesystem root
      rest.push(path.basename(cur));
      cur = parent;
    }
  }
}

/**
 * isInsideDir with symbolic links followed on both sides. The real path decides; the target may be spelled under the
 * folder as given or under its real path.
 *
 * A symlink inside the working copy that points elsewhere is treated as
 * outside, preventing path-traversal via junctions or symlinks.
 *
 * Example: workDir/docs/link → /tmp/secret — isReallyInsideDir(workDir, workDir/docs/link/x) is false.
 */
export function isReallyInsideDir(base: string, target: string): boolean {
  const real = realPath(base);
  const to = realPath(target);
  if (real === null || to === null) return false;
  return (isInsideDir(base, target) || isInsideDir(real, target)) && isInsideDir(real, to);
}
