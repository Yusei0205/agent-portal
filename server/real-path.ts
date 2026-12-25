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
 * The real path `p` resolves to once symbolic links (and Windows short names)
 * are followed. A link counts by where it leads, whether or not that exists yet. For a path whose leaf does not yet exist, resolves through the
 * nearest existing ancestor — so a file about to be written inside a linked
 * directory is correctly placed where the link leads. Null when the links cannot
 * be followed to an end (a loop, too many): such a path is inside nothing and holds nothing.
 */
export function realPath(p: string): string | null {
  return follow(path.resolve(p), { left: 40 });
}

/** `realPath`, with the number of links to missing places that may still be followed: more means a loop. */
function follow(p: string, links: { left: number }): string | null {
  let cur = p;
  const rest: string[] = [];
  for (;;) {
    try {
      return path.join(fs.realpathSync.native(cur), ...rest.reverse());
    } catch {
      let to: string | null = null;
      try { to = fs.readlinkSync(cur); } catch { /* not a link */ }
      if (to !== null) {
        if (links.left-- <= 0) return null;
        // Its target may not exist yet. `..` in it is taken from where the part before it really is, as the system does.
        const root = path.isAbsolute(to) ? path.parse(to).root : '';
        let at: string | null = root || follow(path.dirname(cur), links);
        for (const part of to.slice(root.length).split(path.sep === '/' ? '/' : /[\\/]/)) {
          if (at === null) break;
          if (part !== '..') at = path.join(at, part);
          else {
            const real = follow(at, links);
            at = real === null ? null : path.dirname(real);
          }
        }
        if (at === null) return null;
        cur = at;
        continue;
      }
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
