import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';

test('affected tests reuse verified work and rerun the right modules after a UI edit', () => {
  // Keep the fixture below the repository so its test processes can resolve tsx.
  fs.mkdirSync('qa', { recursive: true });
  const cwd = fs.mkdtempSync(path.resolve('qa/selection-'));
  const write = (file: string, body: string) => fs.writeFileSync(path.join(cwd, file), body);
  const env = { ...process.env, TEST_RECORD_FILE: path.join(cwd, 'passes.json') };
  Reflect.deleteProperty(env, 'NODE_TEST_CONTEXT');
  const run = () => execFileSync(process.execPath, ['scripts/test-affected.mjs', '--backend-only'], { cwd, env, encoding: 'utf8' });
  const readRuns = () => fs.readFileSync(path.join(cwd, 'runs'), 'utf8').trim().split('\n').sort();
  try {
    for (const dir of ['scripts', 'test', 'web/src']) fs.mkdirSync(path.join(cwd, dir), { recursive: true });
    for (const name of ['test-affected.mjs', 'test-pool.mjs']) {
      fs.copyFileSync('scripts/' + name, path.join(cwd, 'scripts', name));
    }
    const modules = Object.fromEntries(['video', 'inbox'].map(name => {
      const source = 'web/src/' + name + '.js';
      const file = 'test/' + name + '.test.ts';
      write(source, 'export const label = "initial";');
      write(file, `import { appendFileSync } from 'node:fs'; appendFileSync('runs', '${name}\\n');`);
      return [name, { sources: [source], tests: [file], smokeIds: [] }];
    }));
    write('test/test-map.json', JSON.stringify({ version: '1', modules, shared: [] }));
    run();
    assert.deepEqual(readRuns(), ['inbox', 'video']);
    run();
    assert.deepEqual(readRuns(), ['inbox', 'video'], 'an unchanged checkout needs no reruns');
    write('web/src/video.js', 'export const label = "updated";');
    run();
    assert.deepEqual(readRuns(), ['inbox', 'video', 'video']);
    write('web/src/unknown.js', 'export const label = "new";');
    run();
    assert.deepEqual(readRuns(), ['inbox', 'inbox', 'video', 'video', 'video'], 'unmapped code keeps the full fallback');
  } finally {
    fs.rmSync(cwd, { recursive: true, force: true });
  }
});
