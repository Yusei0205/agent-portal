/**
 * Regression tests for server/kiro-cmd.ts — resolveKiroCmd()
 *
 * Guard: PATH lookup must be plain 'kiro-cli', never a guessed 'kiro-cli.cmd'.
 * Native Windows installations outside PATH must resolve to their executable.
 * Spawning 'kiro-cli.cmd' with shell:false
 * throws EINVAL on Windows when only kiro-cli.exe is on PATH, which caused
 * model listing and sign-in checks to report "not installed".
 */

import { describe, it, before, after, beforeEach, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { resolveKiroCmd } from '../server/kiro-cmd.ts';

// Keep the PATH-fallback assertions independent of tools installed on the host.
const resolveWithoutInstall = (args: string[]) => resolveKiroCmd(args, { env: {}, platform: 'win32' });

// ── Real command (PORTAL_KIRO_FAKE unset) ─────────────────────────────────────

describe('resolveKiroCmd — real binary', () => {
  let savedFake: string | undefined;

  before(() => {
    savedFake = process.env.PORTAL_KIRO_FAKE;
    delete process.env.PORTAL_KIRO_FAKE;
  });

  after(() => {
    if (savedFake !== undefined) {
      process.env.PORTAL_KIRO_FAKE = savedFake;
    } else {
      delete process.env.PORTAL_KIRO_FAKE;
    }
  });

  it('cmd is exactly "kiro-cli" (regression: never "kiro-cli.cmd")', () => {
    const { cmd } = resolveWithoutInstall(['whoami']);
    assert.equal(cmd, 'kiro-cli');
  });

  it('cmd does not end with .cmd regardless of platform', () => {
    const { cmd } = resolveWithoutInstall(['whoami']);
    assert.ok(!cmd.endsWith('.cmd'), `expected cmd not to end with .cmd, got: ${cmd}`);
  });

  it('cmd does not end with .exe regardless of platform', () => {
    // Node's CreateProcess / PATH resolution handles the extension automatically
    const { cmd } = resolveWithoutInstall(['whoami']);
    assert.ok(!cmd.endsWith('.exe'), `expected plain stem 'kiro-cli', got: ${cmd}`);
  });

  it('fullArgs equals the args passed in', () => {
    const { fullArgs } = resolveWithoutInstall(['chat', '--list-models', '--output-format', 'text']);
    assert.deepEqual(fullArgs, ['chat', '--list-models', '--output-format', 'text']);
  });

  it('works for whoami args', () => {
    const { cmd, fullArgs } = resolveWithoutInstall(['whoami']);
    assert.equal(cmd, 'kiro-cli');
    assert.deepEqual(fullArgs, ['whoami']);
  });

  it('works for login args', () => {
    const { cmd, fullArgs } = resolveWithoutInstall(['login', '--use-device-flow', '--license', 'free']);
    assert.equal(cmd, 'kiro-cli');
    assert.deepEqual(fullArgs, ['login', '--use-device-flow', '--license', 'free']);
  });
});

describe('Windows installations outside the inherited PATH', () => {
  let root: string;
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), 'portal-kiro-resolver-')); });
  afterEach(() => { fs.rmSync(root, { recursive: true, force: true }); });
  function binary(relative: string) {
    const file = path.join(root, relative);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, 'fixture');
    return file;
  }
  it('finds the newest installed runtime numerically, skipping unrelated files and directories', () => {
    binary('kiro-cli/run/chat-cli-3.4.0.exe');
    const newest = binary('kiro-cli/run/chat-cli-3.10.0.exe');
    binary('kiro-cli/run/chat-cli-3.9.0.exe');
    binary('kiro-cli/run/chat-cli-99.0.0.exe.heartbeat');
    fs.mkdirSync(path.join(root, 'kiro-cli/run/chat-cli-100.0.0.exe'));
    const args = ['chat', '--no-interactive', '--', 'text with spaces & symbols'];
    assert.deepEqual(resolveKiroCmd(args, { platform: 'win32', env: { LOCALAPPDATA: root } }), { cmd: newest, fullArgs: args });
  });
  it('recognizes the MSI location even when the portal has an old PATH', () => {
    const file = binary('Kiro-Cli/kiro-cli.exe');
    assert.equal(resolveKiroCmd(['whoami'], { platform: 'win32', env: { ProgramFiles: root } }).cmd, file);
  });
  it('prefers a native CLI already on PATH to a cached runtime', () => {
    const file = binary('path-bin/kiro-cli.exe');
    binary('kiro-cli/run/chat-cli-3.4.0.exe');
    assert.equal(resolveKiroCmd([], { platform: 'win32', env: { LOCALAPPDATA: root, Path: path.dirname(file) } }).cmd, 'kiro-cli');
  });
  it('supports a custom executable path without shell interpolation', () => {
    const file = binary('custom tools/kiro-cli.exe');
    assert.deepEqual(resolveKiroCmd(['--version'], { platform: 'win32', env: { PORTAL_KIRO_CLI_PATH: file } }), { cmd: file, fullArgs: ['--version'] });
  });
  it('leaves Linux PATH lookup unchanged', () => {
    binary('kiro-cli/run/chat-cli-3.4.0.exe');
    assert.equal(resolveKiroCmd([], { platform: 'linux', env: { LOCALAPPDATA: root } }).cmd, 'kiro-cli');
  });
});

// ── Fake binary (PORTAL_KIRO_FAKE set) ───────────────────────────────────────

describe('resolveKiroCmd — fake binary (test mode)', () => {
  const FAKE_PATH = '/path/to/fake-kiro.mjs';

  beforeEach(() => {
    process.env.PORTAL_KIRO_FAKE = FAKE_PATH;
  });

  afterEach(() => {
    delete process.env.PORTAL_KIRO_FAKE;
  });

  it('cmd is process.execPath when PORTAL_KIRO_FAKE is set', () => {
    const { cmd } = resolveKiroCmd(['whoami']);
    assert.equal(cmd, process.execPath);
  });

  it('fullArgs starts with fake path', () => {
    const { fullArgs } = resolveKiroCmd(['whoami']);
    assert.equal(fullArgs[0], FAKE_PATH);
    assert.equal(fullArgs[1], 'whoami');
  });

  it('fullArgs contains all original args after the fake path', () => {
    const { fullArgs } = resolveKiroCmd(['chat', '--list-models']);
    assert.deepEqual(fullArgs, [FAKE_PATH, 'chat', '--list-models']);
  });
});
