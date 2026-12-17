import { it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';

const DIR = '.claude/skills';

it("every skill in this repo's .claude/skills registers and credits its source", () => {
  const names = fs.readdirSync(DIR).filter((n) => fs.statSync(path.join(DIR, n)).isDirectory());
  assert.ok(names.length >= 10);
  for (const name of names) {
    const text = fs.readFileSync(path.join(DIR, name, 'SKILL.md'), 'utf8').replace(/\r\n/g, '\n');
    const front = /^---\n([\s\S]*?)\n---\n/.exec(text)?.[1] ?? '';
    assert.match(front, new RegExp(`^name: ${name}$`, 'm'), `${name}: front matter name`);
    assert.match(front, /^description: \S/m, `${name}: description`);
    const notice = path.join(DIR, name, 'NOTICE.txt');
    if (fs.existsSync(notice)) {
      assert.match(fs.readFileSync(notice, 'utf8'), /MIT License/, `${name}: notice`);
      assert.match(fs.readFileSync(path.join(DIR, name, 'LICENSE.txt'), 'utf8'), /Copyright \(c\) 2026 Lauren Tan/, `${name}: licence`);
    }
  }
});
