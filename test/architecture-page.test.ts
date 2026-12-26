/**
 * Architecture page: docs/architecture.md is the single source of the in-portal Architecture page.
 * Checks the page can be built from it, that it is wired into the portal, and that the files and folders the guide
 * names still exist, so the guide does not rot as the code moves.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

// @ts-expect-error — plain JS module without type declarations
import { PLACES, sectionHref } from '../web/src/lib/places.js';
// @ts-expect-error — plain JS module without type declarations
import { parseArchitecture, splitBlocks, slugify } from '../web/src/lib/architecture-doc.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
const source = read('docs/architecture.md');

describe('architecture guide', () => {
  it('splits into sections with unique ids and diagrams', () => {
    const doc = parseArchitecture(source);
    assert.equal(doc.title, 'Kyuubit architecture');
    assert.ok(doc.intro.length > 20);
    const ids = doc.sections.map((s: any) => s.id);
    assert.equal(new Set(ids).size, ids.length);
    for (const want of ['the-60-second-picture', 'repository-map', 'engines-and-agent-safety', 'data-layer', 'working-on-the-code']) {
      assert.ok(ids.includes(want), `missing section ${want}`);
    }
    const diagrams = doc.sections.flatMap((s: any) => s.blocks).filter((b: any) => b.type === 'mermaid');
    assert.ok(diagrams.length >= 2);
    for (const d of diagrams) assert.match(d.text, /^(flowchart|sequenceDiagram|graph)\b/);
  });

  it('does not split on a heading inside a code fence', () => {
    const doc = parseArchitecture('# T\n\nintro\n\n## A\n\n```text\n## not a heading\n```\n\n## B\n\nx');
    assert.deepEqual(doc.sections.map((s: any) => s.title), ['A', 'B']);
    assert.deepEqual(splitBlocks('a\n```mermaid\nflowchart LR\n```\nb').map((b: any) => b.type), ['md', 'mermaid', 'md']);
    assert.equal(slugify('Where do I change X?'), 'where-do-i-change-x');
  });

  it('is wired into the portal', () => {
    assert.ok(read('web/src/App.jsx').includes("!route.projectId && route.tab === 'architecture'"));
    assert.ok(read('web/src/pages/Help.jsx').includes('href="#/architecture"'));
    const account = PLACES.find((p: any) => p.id === 'account');
    assert.equal(sectionHref(account.sections.find((s: any) => s.id === 'architecture'), null), '#/architecture');
    assert.ok(read('web/src/components/CommandPalette.jsx').includes('href: sectionHref(s, pid)'), 'the palette lists every section of PLACES');
    assert.ok(read('scripts/build.mjs').includes("'.md': 'text'"));
    assert.ok(read('web/src/pages/Architecture.jsx').includes('docs/architecture.md'));
  });

  it('names only files and folders that exist', () => {
    const tracked = execFileSync('git', ['ls-files', '--cached', '--others', '--exclude-standard'], { cwd: root, encoding: 'utf8' })
      .split('\n').filter(Boolean);
    const exists = (token: string): boolean => {
      const t = token.replace(/^\.\//, '');
      if (t.endsWith('/')) return tracked.some((f) => f.startsWith(t) || f.includes(`/${t}`));
      return tracked.some((f) => f === t || f.endsWith(`/${t}`));
    };
    const missing: string[] = [];
    for (const m of source.matchAll(/`([^`\n]+)`/g)) {
      const token = m[1];
      if (/[\s*<>{}=:$()|,]/.test(token)) continue;
      const fileLike = /\.(ts|js|jsx|mjs|md|json|yml|yaml|sh)$/.test(token) || token.endsWith('/');
      if (!fileLike || /^(dist|data|\.env)/.test(token) || token === 'portal.db' || token === 'index.html') continue;
      if (!exists(token)) missing.push(token);
    }
    assert.deepEqual([...new Set(missing)], [], 'the guide names files that do not exist');
  });
});
