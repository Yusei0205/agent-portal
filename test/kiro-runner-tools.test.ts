/** The runner forwards each Kiro tool call's input and output (real runner code against the fake kiro-cli). Linux and macOS only. */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { execFileSync } from 'node:child_process';

const here = path.dirname(fileURLToPath(import.meta.url));
const runnerDir = path.join(here, '..', 'kiro-runner');
if (process.platform !== 'win32' && !fs.existsSync(path.join(runnerDir, 'shared', 'runner-files.ts'))) {
  execFileSync(process.execPath, ['build.mjs'], { cwd: runnerDir, stdio: 'inherit' });
}
const { runKiroRun, disposeWarmKiro } = await import(pathToFileURL(path.join(runnerDir, 'src', 'run.ts')).href) as {
  runKiroRun(payload: unknown, emit: (e: Record<string, unknown>) => void, startMs: number): Promise<void>;
  disposeWarmKiro(): Promise<void>;
};
const skip = process.platform === 'win32' ? 'needs a kiro-cli shell script on the PATH' : false;

describe('Kiro runner: tool input and output', { skip }, () => {
  let bin = '';
  const saved = { PATH: process.env.PATH, SC: process.env.PORTAL_FAKE_KIRO_SCENARIO };
  before(() => {
    bin = fs.mkdtempSync(path.join(os.tmpdir(), 'fake-kiro-bin-'));
    fs.writeFileSync(path.join(bin, 'kiro-cli'), `#!/bin/sh\nexec node ${JSON.stringify(path.join(here, 'fake-kiro.mjs'))} "$@"\n`, { mode: 0o755 });
    process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  });
  after(async () => {
    await disposeWarmKiro();
    process.env.PATH = saved.PATH;
    if (saved.SC === undefined) delete process.env.PORTAL_FAKE_KIRO_SCENARIO; else process.env.PORTAL_FAKE_KIRO_SCENARIO = saved.SC;
    fs.rmSync(bin, { recursive: true, force: true });
  });

  it('emits tool with the input and tool-done with the output, cut at 1000 characters; a failed call ends too', async () => {
    process.env.PORTAL_FAKE_KIRO_SCENARIO = 'acp-tool-io';
    const events: Array<Record<string, unknown>> = [];
    await runKiroRun({
      mode: 'kiro-run', runId: 'tools-1', prompt: 'go',
      token: { accessToken: 'a', expiresAt: '2030-01-01T00:00:00Z', region: 'us-east-1', startUrl: 'https://d-1.awsapps.com/start' },
    }, (e) => { events.push(e); }, Date.now());
    const tools = events.filter((e) => e.type === 'tool');
    const done = events.filter((e) => e.type === 'tool-done');
    assert.equal(tools.length, 2, JSON.stringify(tools));
    assert.deepEqual([tools[0].toolCallId, tools[0].name, tools[0].input], ['tc-1', 'Bash', '{"command":"ls -la"}']);
    assert.equal(tools[1].input, '{"path":"/nope"}');
    assert.equal(done.length, 2, 'the in-progress update emits nothing: ' + JSON.stringify(done));
    assert.deepEqual([done[0].toolCallId, done[0].name, done[0].output, done[0].status], ['tc-1', 'Bash', 'x'.repeat(1000), 'completed']);
    assert.deepEqual([done[1].name, done[1].output, done[1].status], ['Read', 'no such file', 'failed']);
  });

  it('KIRO_LOG_TOOL_FRAMES logs tool frames without their title, input, output or meta text', async () => {
    await disposeWarmKiro(); // a warm kiro-cli keeps the scenario it started with
    process.env.PORTAL_FAKE_KIRO_SCENARIO = 'acp-tool-secret';
    process.env.KIRO_LOG_TOOL_FRAMES = '1';
    const lines: string[] = [];
    const realWrite = process.stdout.write;
    process.stdout.write = ((chunk: unknown) => { lines.push(String(chunk)); return true; }) as typeof process.stdout.write;
    try {
      await runKiroRun({
        mode: 'kiro-run', runId: 'tools-2', prompt: 'go',
        token: { accessToken: 'a', expiresAt: '2030-01-01T00:00:00Z', region: 'us-east-1', startUrl: 'https://d-1.awsapps.com/start' },
      }, () => {}, Date.now());
    } finally {
      process.stdout.write = realWrite;
      delete process.env.KIRO_LOG_TOOL_FRAMES;
    }
    const frames = lines.filter((l) => l.includes('"acp_frame"'));
    assert.ok(frames.length >= 2, 'the flag logs both tool frames');
    assert.ok(!lines.some((l) => l.includes('AKIAABCDEFGHIJKLMNOP')), 'no log line holds the secret');
  });
});
