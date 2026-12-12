/**
 * Shared kiro-cli command resolution.
 *
 * Prefer the native kiro-cli on PATH. Windows installations can also keep the
 * executable in Program Files or LOCALAPPDATA/kiro-cli/run/chat-cli-<version>.exe
 * without putting a launcher on this process's PATH. All callers use the same
 * resolver so detection, model listing, sign-in and sessions agree.
 *
 * When PORTAL_KIRO_FAKE is set (tests) the fake script is run through
 * process.execPath and the fake path is prepended to args.
 */

import fs from 'node:fs';
import path from 'node:path';

interface KiroLookupOptions {
  env?: NodeJS.ProcessEnv;
  platform?: NodeJS.Platform;
}

function windowsKiroPath(env: NodeJS.ProcessEnv): string | null {
  const isFile = (file: string): boolean => {
    try { return fs.statSync(file).isFile(); } catch { return false; }
  };
  // Preserve ordinary PATH lookup when a native executable is already present.
  const searchPath = env.PATH ?? env.Path ?? '';
  for (const entry of searchPath.split(';').filter(Boolean)) {
    if (isFile(path.join(entry.replace(/^"|"$/g, ''), 'kiro-cli.exe'))) return 'kiro-cli';
  }
  const candidates = [
    env.ProgramFiles && path.join(env.ProgramFiles, 'Kiro-Cli', 'kiro-cli.exe'),
    env['ProgramFiles(x86)'] && path.join(env['ProgramFiles(x86)'], 'Kiro-Cli', 'kiro-cli.exe'),
    env.LOCALAPPDATA && path.join(env.LOCALAPPDATA, 'Programs', 'Kiro-Cli', 'kiro-cli.exe'),
    env.USERPROFILE && path.join(env.USERPROFILE, '.local', 'bin', 'kiro-cli.exe'),
  ];
  for (const file of candidates) if (file && isFile(file)) return file;

  if (env.LOCALAPPDATA) {
    const runtime = path.join(env.LOCALAPPDATA, 'kiro-cli', 'run');
    try {
      const versions = fs.readdirSync(runtime)
        .map((file) => ({ file, match: /^chat-cli-(\d+)\.(\d+)\.(\d+)\.exe$/i.exec(file) }))
        .filter((entry) => entry.match && isFile(path.join(runtime, entry.file)))
        .sort((a, b) => {
          for (let i = 1; i <= 3; i++) {
            const delta = Number(b.match![i]) - Number(a.match![i]);
            if (delta) return delta;
          }
          return 0;
        });
      if (versions[0]) return path.join(runtime, versions[0].file);
    } catch { /* not installed here or inaccessible */ }
  }
  return null;
}

/**
 * Resolve the kiro-cli executable and full argument list for a spawn call.
 *
 * @param args  Arguments to pass to kiro-cli (e.g. ['whoami'], ['login', '--use-device-flow']).
 *              When PORTAL_KIRO_FAKE is active the fake-script path is prepended automatically.
 */
export function resolveKiroCmd(args: string[], options: KiroLookupOptions = {}): { cmd: string; fullArgs: string[] } {
  const env = options.env ?? process.env;
  const fake = env.PORTAL_KIRO_FAKE;
  if (fake) {
    return { cmd: process.execPath, fullArgs: [fake, ...args] };
  }
  const cmd = env.PORTAL_KIRO_CLI_PATH || ((options.platform ?? process.platform) === 'win32' ? windowsKiroPath(env) : null) || 'kiro-cli';
  return { cmd, fullArgs: args };
}
