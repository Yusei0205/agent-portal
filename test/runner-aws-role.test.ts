/**
 * A session without AWS access (aws_access 'none') must not act as the cloud runner's own AWS role.
 *
 *   - the portal sends `noRunnerRole: true` to the Claude and Kiro runners for such a session, and nothing new otherwise
 *   - it stops a run whose runner does not confirm the role is gone (an image from before the field), and never retries
 *     without the field
 *   - both runners' validators take the field
 *   - the env each runner builds: no role variables where the agent could use them, the role kept where it is needed
 *     (Claude Code's own Bedrock calls on the machine-role path)
 *   - agent-runner's shell wrapper (CLAUDE_CODE_SHELL_PREFIX), run for real: it strips the variables and leaves the
 *     command's quoting, exit code, stdin, working folder and output as they were
 *   - a 'project' session on a Bedrock path: Claude Code keeps its model credential, and the wrappers give every shell
 *     the project's keys and none of the role; an image from before awsEnvForShell makes the run fail clearly
 *
 * No network: the AgentCore invoker is a stand-in, and the wrapper runs local shell commands with a made-up env.
 */
import { describe, it, afterEach } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync, spawnSync, type SpawnSyncOptionsWithStringEncoding } from 'node:child_process';
import {
  RUNNER_ROLE_VARS, SHELL_AWS_PREFIX, removeRunnerRole, claudeRunnerAwsEnv, kiroRunnerAwsEnv, scrubEnvForShell,
} from '../server/agent/env-scrub.ts';
import { validatePayload as validateClaude } from '../agent-runner/src/validate.ts';
import { validatePayload as validateKiro } from '../kiro-runner/src/validate.ts';
import {
  _setAgentCoreInvokerOverride, invokeAgentCore, RunnerRoleNotRemovedError, RunnerShellAwsUnsupportedError, type AgentCoreSSEEvent,
} from '../server/agent/kiro-agentcore.ts';
import { runClaudeViaAgentCore } from '../server/agent/claude-agentcore.ts';
import type { RunContext } from '../server/agent/types.ts';

const WRAPPER = path.join(process.cwd(), 'agent-runner', 'src', 'no-aws-role-shell.sh');
const SHELL = path.join(process.cwd(), 'agent-runner', 'src', 'no-aws-role', 'bash');
const WRAPPERS = { prefix: WRAPPER, shell: SHELL };
const ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:1:runtime/x';
const windows = process.platform === 'win32';
const gitRoot = windows
  ? path.resolve(execFileSync('git', ['--exec-path'], { encoding: 'utf8' }).trim(), '../../..')
  : '';
const bash = windows ? path.join(gitRoot, 'bin/bash.exe') : '/bin/bash';
const quote = (value: string): string => `'${value.replace(/'/g, `'\\''`)}'`;
const shellPath = (filename: string): string => windows ? filename.replace(/\\/g, '/') : filename;

function invokeShell(script: string, args: string[], options: SpawnSyncOptionsWithStringEncoding) {
  if (!windows) return spawnSync(script, args, options);
  const env = { ...options.env, PATH: `${path.join(gitRoot, 'usr/bin')};${options.env?.PATH ?? ''}` };
  const bashArgs = script === bash ? args : [shellPath(script), ...args];
  return spawnSync(bash, bashArgs, { ...options, env });
}

function executableMode(filename: string): number {
  if (!windows) return fs.statSync(filename).mode;
  const entry = execFileSync('git', ['ls-files', '--stage', '--', shellPath(filename)], { encoding: 'utf8' });
  return Number.parseInt(entry.split(' ', 1)[0], 8);
}

/** What a runner container's environment holds: its role, and a few ordinary variables. */
const ROLE_ENV: Record<string, string> = {
  PATH: process.env.PATH ?? '/usr/bin:/bin',
  AWS_REGION: 'ap-southeast-1',
  AWS_DEFAULT_REGION: 'ap-southeast-1',
  AWS_ACCESS_KEY_ID: 'AKIAROLEROLEROLEROLE',
  AWS_SECRET_ACCESS_KEY: 'role-secret',
  AWS_SESSION_TOKEN: 'role-session',
  AWS_SECURITY_TOKEN: 'role-security',
  AWS_BEARER_TOKEN_BEDROCK: 'role-bearer',
  AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/role-guid',
  AWS_CONTAINER_CREDENTIALS_FULL_URI: 'http://169.254.170.23/v1/credentials',
  AWS_CONTAINER_AUTHORIZATION_TOKEN: 'role-auth',
  AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE: '/var/run/role-token',
  AWS_WEB_IDENTITY_TOKEN_FILE: '/var/run/web-identity',
  AWS_ROLE_ARN: 'arn:aws:iam::1:role/runner',
  AWS_ROLE_SESSION_NAME: 'runner',
  AWS_PROFILE: 'runner',
  AWS_DEFAULT_PROFILE: 'runner',
  AWS_CONFIG_FILE: '/etc/aws/config',
  AWS_SHARED_CREDENTIALS_FILE: '/etc/aws/credentials',
};

const hasRoleVar = (env: Record<string, string>): string[] => RUNNER_ROLE_VARS.filter((k) => k in env);

describe('removeRunnerRole', () => {
  it('takes out every role variable, turns off instance metadata, and keeps the rest', () => {
    const env = removeRunnerRole({ ...ROLE_ENV, HOME: '/w' });
    assert.deepEqual(hasRoleVar(env), []);
    assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true');
    assert.equal(env.AWS_REGION, 'ap-southeast-1', 'the region is not a credential');
    assert.equal(env.HOME, '/w');
  });

  it('covers every credential variable the container env above holds', () => {
    for (const k of Object.keys(ROLE_ENV)) {
      if (k === 'PATH' || k === 'AWS_REGION' || k === 'AWS_DEFAULT_REGION') continue;
      assert.ok(RUNNER_ROLE_VARS.includes(k), `${k} is in RUNNER_ROLE_VARS`);
    }
  });
});

describe('agent-runner: the AWS part of Claude Code\'s env', () => {
  const scrubbed = () => ({ ...scrubEnvForShell(ROLE_ENV), HOME: '/work' });
  const bedrockEnv = { AWS_ACCESS_KEY_ID: 'AKIAPERSONPERSONPERS', AWS_SECRET_ACCESS_KEY: 'person-secret', AWS_REGION: 'us-east-1' };
  const awsEnv = { AWS_ACCESS_KEY_ID: 'AKIAPROJECTPROJECTPR', AWS_SECRET_ACCESS_KEY: 'project-secret' };
  const auth = { kind: 'api_key', secret: 'sk-ant-x' };

  describe("aws_access 'project': unchanged", () => {
    it('machine-role Bedrock: the role is back for Claude Code, and no shell wrapper', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, {}, WRAPPERS);
      assert.equal(env.AWS_ACCESS_KEY_ID, ROLE_ENV.AWS_ACCESS_KEY_ID);
      assert.equal(env.AWS_SECRET_ACCESS_KEY, ROLE_ENV.AWS_SECRET_ACCESS_KEY);
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, ROLE_ENV.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI);
      assert.equal(env.AWS_PROFILE, 'runner');
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, undefined);
      assert.equal(env.CLAUDE_CODE_SHELL, undefined);
      assert.equal(env.AWS_EC2_METADATA_DISABLED, undefined);
    });

    it('the person\'s Bedrock access replaces the role', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { bedrockEnv }, WRAPPERS);
      assert.equal(env.AWS_ACCESS_KEY_ID, bedrockEnv.AWS_ACCESS_KEY_ID);
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, undefined);
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, undefined);
    });

    it('an Anthropic credential with the project\'s account: the project\'s keys, not the role', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { auth, awsEnv }, WRAPPERS);
      assert.equal(env.AWS_ACCESS_KEY_ID, awsEnv.AWS_ACCESS_KEY_ID);
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, undefined);
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, undefined);
    });

    it('an Anthropic credential without the project\'s account keeps today\'s env', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { auth }, WRAPPERS);
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, ROLE_ENV.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI);
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, undefined);
    });
  });

  describe("aws_access 'project' on a Bedrock path: the project's keys for the shells only", () => {
    const shellKeys = (env: Record<string, string>) => Object.fromEntries(Object.entries(env).filter(([k]) => k.startsWith(SHELL_AWS_PREFIX)));

    it('machine-role Bedrock: Claude Code keeps the role for its model calls, the keys wait for the wrappers', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { awsEnv }, WRAPPERS);
      assert.equal(env.AWS_ACCESS_KEY_ID, ROLE_ENV.AWS_ACCESS_KEY_ID, 'Claude Code\'s credential chain is the role, not the project');
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, ROLE_ENV.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI);
      assert.equal(env.AWS_EC2_METADATA_DISABLED, undefined, 'Claude Code itself may need the metadata fallback');
      assert.deepEqual(shellKeys(env), { PORTAL_SHELL_AWS_ACCESS_KEY_ID: awsEnv.AWS_ACCESS_KEY_ID, PORTAL_SHELL_AWS_SECRET_ACCESS_KEY: awsEnv.AWS_SECRET_ACCESS_KEY });
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL);
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, WRAPPER);
    });

    it('the person\'s Bedrock access: their keys stay for Claude Code, the project\'s wait for the wrappers', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { bedrockEnv, awsEnv }, WRAPPERS);
      assert.equal(env.AWS_ACCESS_KEY_ID, bedrockEnv.AWS_ACCESS_KEY_ID);
      assert.equal(env.PORTAL_SHELL_AWS_ACCESS_KEY_ID, awsEnv.AWS_ACCESS_KEY_ID);
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL);
    });

    it('never with noRunnerRole: no keys at all', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { awsEnv, noRunnerRole: true }, WRAPPERS);
      assert.deepEqual(shellKeys(env), {});
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL);
    });
  });

  describe("aws_access 'none' (noRunnerRole)", () => {
    it('an Anthropic credential: no role variable at all, metadata off, and every command through the wrapper', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { auth, noRunnerRole: true }, WRAPPERS);
      assert.deepEqual(hasRoleVar(env), []);
      assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true');
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, WRAPPER);
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL);
      assert.equal(env.AWS_REGION, 'ap-southeast-1');
    });

    it('the person\'s Bedrock access: only their keys for Claude Code, metadata off, commands through the wrapper', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { bedrockEnv, noRunnerRole: true }, WRAPPERS);
      assert.deepEqual(hasRoleVar(env).sort(), ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY']);
      assert.equal(env.AWS_ACCESS_KEY_ID, bedrockEnv.AWS_ACCESS_KEY_ID, 'that is how the model is reached');
      assert.equal(env.AWS_REGION, 'us-east-1');
      assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true');
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, WRAPPER, 'the shell does not get the person\'s keys either');
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL, 'nor does any shell Claude Code starts');
    });

    it('machine-role Bedrock: Claude Code keeps the role for its model calls, and every command goes through the wrapper', () => {
      const env = claudeRunnerAwsEnv(scrubbed(), ROLE_ENV, { noRunnerRole: true }, WRAPPERS);
      assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, ROLE_ENV.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI);
      assert.equal(env.AWS_ACCESS_KEY_ID, ROLE_ENV.AWS_ACCESS_KEY_ID);
      assert.equal(env.AWS_EC2_METADATA_DISABLED, undefined, 'Claude Code itself may need the metadata fallback');
      assert.equal(env.CLAUDE_CODE_SHELL_PREFIX, WRAPPER);
      assert.equal(env.CLAUDE_CODE_SHELL, SHELL, 'the snapshot, env probe and outer shells too');
    });

    it('never touches the input env', () => {
      const base = scrubbed();
      const copy = { ...base };
      claudeRunnerAwsEnv(base, ROLE_ENV, { auth, noRunnerRole: true }, WRAPPERS);
      assert.deepEqual(base, copy);
    });
  });
});

describe('kiro-runner: the AWS part of kiro-cli\'s env', () => {
  const scrubbed = () => scrubEnvForShell(ROLE_ENV);

  it("'project' with the project's account: the account's keys, the container role out (unchanged)", () => {
    const env = kiroRunnerAwsEnv(scrubbed(), { awsEnv: { AWS_ACCESS_KEY_ID: 'AKIAPROJECTPROJECTPR', AWS_SECRET_ACCESS_KEY: 's' } });
    assert.equal(env.AWS_ACCESS_KEY_ID, 'AKIAPROJECTPROJECTPR');
    assert.equal(env.AWS_CONTAINER_CREDENTIALS_RELATIVE_URI, undefined);
    assert.equal(env.AWS_EC2_METADATA_DISABLED, undefined);
  });

  it("'project' without an account: the env is left as it was", () => {
    const before = scrubbed();
    assert.deepEqual(kiroRunnerAwsEnv({ ...before }, {}), before);
  });

  it("'none': no role variable at all and the metadata fallback off", () => {
    const env = kiroRunnerAwsEnv(scrubbed(), { noRunnerRole: true });
    assert.deepEqual(hasRoleVar(env), []);
    assert.equal(env.AWS_EC2_METADATA_DISABLED, 'true');
    assert.equal(env.AWS_REGION, 'ap-southeast-1');
  });
});

describe('the runners\' validators take noRunnerRole', () => {
  const token = { accessToken: 'a', expiresAt: '2030-01-01T00:00:00Z', refreshToken: 'r', region: 'us-east-1', startUrl: 'https://x.awsapps.com/start' };

  it('agent-runner', () => {
    const on = validateClaude({ runId: 'r', prompt: 'p', noRunnerRole: true });
    assert.ok(on.ok && on.payload.noRunnerRole === true);
    const off = validateClaude({ runId: 'r', prompt: 'p' });
    assert.ok(off.ok && off.payload.noRunnerRole === undefined);
    assert.deepEqual(validateClaude({ runId: 'r', prompt: 'p', noRunnerRole: 'yes' }), { ok: false, error: '"noRunnerRole" must be a boolean' });
  });

  it('agent-runner takes awsEnvForShell', () => {
    const on = validateClaude({ runId: 'r', prompt: 'p', awsEnv: { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b' }, awsEnvForShell: true });
    assert.ok(on.ok && on.payload.awsEnvForShell === true && on.payload.awsEnv?.AWS_ACCESS_KEY_ID === 'a');
    const off = validateClaude({ runId: 'r', prompt: 'p' });
    assert.ok(off.ok && off.payload.awsEnvForShell === undefined);
    assert.deepEqual(validateClaude({ runId: 'r', prompt: 'p', awsEnvForShell: 1 }), { ok: false, error: '"awsEnvForShell" must be a boolean' });
  });

  it('kiro-runner', () => {
    const on = validateKiro({ mode: 'kiro-run', runId: 'r', prompt: 'p', token, noRunnerRole: true });
    assert.ok(on.ok && on.payload.mode === 'kiro-run' && on.payload.noRunnerRole === true);
    const off = validateKiro({ mode: 'kiro-run', runId: 'r', prompt: 'p', token });
    assert.ok(off.ok && off.payload.mode === 'kiro-run' && off.payload.noRunnerRole === undefined);
    assert.equal(validateKiro({ mode: 'kiro-run', runId: 'r', prompt: 'p', token, noRunnerRole: 1 }).ok, false);
  });
});

describe('agent-runner\'s shell wrapper (no-aws-role-shell.sh), run for real', () => {
  it('unsets exactly RUNNER_ROLE_VARS', () => {
    const text = fs.readFileSync(WRAPPER, 'utf8');
    const unset = /^unset ([\s\S]*?)\n(?!\s)/m.exec(text)?.[1] ?? '';
    assert.deepEqual(unset.replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean).sort(), [...RUNNER_ROLE_VARS].sort());
  });

  it('is executable', () => {
    assert.ok((executableMode(WRAPPER) & 0o111) !== 0);
  });

  /** As Claude Code's Bash tool runs it: `<shell> -c -l "'<wrapper>' '<command string>'"` (its own quoting, below). */
  const viaBashTool = (command: string, opts: { cwd?: string; input?: string } = {}) => invokeShell(bash, ['-c', `${quote(shellPath(WRAPPER))} ${quote(command)}`], {
    env: { ...ROLE_ENV, HOME: os.tmpdir() }, encoding: 'utf8', cwd: opts.cwd, input: opts.input,
  });

  it('the command finds none of the role variables and the metadata fallback off; other variables stay', () => {
    const r = viaBashTool('env');
    assert.equal(r.status, 0, r.stderr);
    const seen = new Set(r.stdout.split('\n').map((l) => l.split('=')[0]));
    assert.deepEqual(RUNNER_ROLE_VARS.filter((k) => seen.has(k)), []);
    assert.match(r.stdout, /^AWS_EC2_METADATA_DISABLED=true$/m);
    assert.match(r.stdout, /^AWS_REGION=ap-southeast-1$/m);
  });

  it('a child the command starts finds none either (nothing is left to inherit)', () => {
    const r = viaBashTool('sh -c \'echo "[${AWS_CONTAINER_CREDENTIALS_RELATIVE_URI-unset}][${AWS_ACCESS_KEY_ID-unset}]"\'');
    assert.equal(r.stdout.trim(), '[unset][unset]');
  });

  it('keeps quoting, expansions, pipes and the exit code', () => {
    const r = viaBashTool(`printf '%s|%s\\n' "it's" "a \\"b\\" $((6*7))" | tr a-z A-Z; exit 7`);
    assert.equal(r.stdout, 'IT\'S|A "B" 42\n');
    assert.equal(r.status, 7);
  });

  it('keeps stdin, stderr and the working folder', () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'no-role-shell-'));
    const r = viaBashTool('cat; echo oops >&2; pwd -P', { cwd: dir, input: 'from stdin\n' });
    const realDir = fs.realpathSync(dir);
    const shellDir = windows
      ? execFileSync(path.join(gitRoot, 'usr/bin/cygpath.exe'), ['-u', realDir], { encoding: 'utf8' }).trim()
      : realDir;
    assert.equal(r.stdout, `from stdin\n${shellDir}\n`);
    assert.equal(r.stderr, 'oops\n');
    fs.rmSync(dir, { recursive: true, force: true });
  });

  it('runs a stdio MCP server command the way Claude Code passes it (one quoted string)', () => {
    const r = invokeShell(WRAPPER, [`${quote(shellPath(process.execPath))} ${quote('-e')} ${quote('console.log(process.env.AWS_PROFILE ?? "none")')}`], {
      env: ROLE_ENV, encoding: 'utf8',
    });
    assert.equal(r.status, 0, r.stderr);
    assert.equal(r.stdout.trim(), 'none');
  });

  it('refuses anything but one command string', () => {
    const r = invokeShell(WRAPPER, ['echo', 'hi'], { env: ROLE_ENV, encoding: 'utf8' });
    assert.equal(r.status, 126);
    assert.equal(r.stdout, '');
  });
});

describe('agent-runner\'s Claude Code shell (no-aws-role/bash), run for real', () => {
  it('unsets exactly RUNNER_ROLE_VARS, and its path passes Claude Code\'s "contains bash and is executable" check', () => {
    const text = fs.readFileSync(SHELL, 'utf8');
    const unset = /^unset ([\s\S]*?)\n(?!\s)/m.exec(text)?.[1] ?? '';
    assert.deepEqual(unset.replace(/\\\n/g, ' ').split(/\s+/).filter(Boolean).sort(), [...RUNNER_ROLE_VARS].sort());
    assert.ok(SHELL.includes('bash'));
    assert.ok((executableMode(SHELL) & 0o111) !== 0);
  });

  it('a login shell that sources agent-written .bashrc and .profile (as the snapshot does) sees no role', () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'no-role-home-'));
    fs.writeFileSync(path.join(home, '.bashrc'), 'env > "$HOME/rc.txt"\n');
    fs.writeFileSync(path.join(home, '.profile'), 'env > "$HOME/profile.txt"\n');
    const r = invokeShell(SHELL, ['-c', '-l', 'source "$HOME/.bashrc"; echo "[${AWS_PROFILE-unset}]"; exit 4'], {
      env: { ...ROLE_ENV, HOME: home }, encoding: 'utf8',
    });
    assert.equal(r.status, 4, 'the exit code is the command\'s');
    assert.equal(r.stdout.trim(), '[unset]');
    for (const f of ['rc.txt', 'profile.txt']) {
      const dump = fs.readFileSync(path.join(home, f), 'utf8');
      const seen = new Set(dump.split('\n').map((l) => l.split('=')[0]));
      assert.deepEqual(RUNNER_ROLE_VARS.filter((k) => seen.has(k)), [], f);
      assert.match(dump, /^AWS_EC2_METADATA_DISABLED=true$/m);
    }
    fs.rmSync(home, { recursive: true, force: true });
  });

  it('passes every argument and stdin through to bash', () => {
    const r = invokeShell(SHELL, ['-c', 'printf "%s|" "$0" "$1"; cat', 'name', 'it\'s "x"'], { env: ROLE_ENV, encoding: 'utf8', input: 'in' });
    assert.equal(r.stdout, 'name|it\'s "x"|in');
  });
});

describe('agent-runner\'s wrappers with the project\'s keys (a Bedrock path), run for real', () => {
  // The env Claude Code gets on the machine-role path with the project's account (the role kept for its model calls).
  const env = () => ({
    ...claudeRunnerAwsEnv({ ...scrubEnvForShell(ROLE_ENV) }, ROLE_ENV,
      { awsEnv: { AWS_ACCESS_KEY_ID: 'AKIAPROJECTPROJECTPR', AWS_SECRET_ACCESS_KEY: 'project-secret', AWS_REGION: 'eu-west-1' } }, WRAPPERS),
    HOME: os.tmpdir(),
  });
  const probe = 'env | grep ^AWS_ | sort';
  const check = (out: string) => {
    assert.match(out, /^AWS_ACCESS_KEY_ID=AKIAPROJECTPROJECTPR$/m);
    assert.match(out, /^AWS_SECRET_ACCESS_KEY=project-secret$/m);
    assert.match(out, /^AWS_REGION=eu-west-1$/m, 'the account\'s region');
    assert.match(out, /^AWS_EC2_METADATA_DISABLED=true$/m);
    assert.doesNotMatch(out, /role/, `none of the role is left\n${out}`);
    for (const k of RUNNER_ROLE_VARS.filter((v) => v !== 'AWS_ACCESS_KEY_ID' && v !== 'AWS_SECRET_ACCESS_KEY')) assert.doesNotMatch(out, new RegExp(`^${k}=`, 'm'), k);
  };

  it('a Bash command (Claude Code\'s shell, then the prefix wrapper) acts as the project\'s account', () => {
    const r = invokeShell(SHELL, ['-c', '-l', `${quote(shellPath(WRAPPER))} ${quote(probe)}`], { env: env(), encoding: 'utf8' });
    assert.equal(r.status, 0, r.stderr);
    check(r.stdout);
  });

  it('the shell snapshot and env probe (Claude Code\'s shell alone) too', () => {
    const r = invokeShell(SHELL, ['-c', probe], { env: env(), encoding: 'utf8' });
    check(r.stdout);
  });

  it('a value with quotes or $ is passed as it is, never run', () => {
    const e = { ...env(), PORTAL_SHELL_AWS_SESSION_TOKEN: 'a"b$(echo x)`c`' };
    const r = invokeShell(WRAPPER, ['printf %s "$AWS_SESSION_TOKEN"'], { env: e, encoding: 'utf8' });
    assert.equal(r.stdout, 'a"b$(echo x)`c`');
  });

  it("'none' is unchanged: no keys reach the shell", () => {
    const e = { ...claudeRunnerAwsEnv({ ...scrubEnvForShell(ROLE_ENV) }, ROLE_ENV, { noRunnerRole: true }, WRAPPERS), HOME: os.tmpdir() };
    const r = invokeShell(SHELL, ['-c', '-l', `${quote(shellPath(WRAPPER))} ${quote(probe)}`], { env: e, encoding: 'utf8' });
    assert.equal(r.stdout.trim(), 'AWS_DEFAULT_REGION=ap-southeast-1\nAWS_EC2_METADATA_DISABLED=true\nAWS_REGION=ap-southeast-1');
  });
});

describe('the portal: noRunnerRole and the runner\'s confirmation', () => {
  afterEach(() => _setAgentCoreInvokerOverride(null));

  const collect = async (payload: Record<string, unknown>): Promise<unknown[]> => {
    const out: unknown[] = [];
    for await (const ev of invokeAgentCore(ARN, 'sess', payload)) out.push(ev);
    return out;
  };

  it('a runner that confirms: its confirmation is not passed on, the rest is', async () => {
    _setAgentCoreInvokerOverride(async function* () {
      yield { type: 'aws-role-removed' } as unknown as AgentCoreSSEEvent;
      yield { type: 'status', text: 'hi' } as unknown as AgentCoreSSEEvent;
    });
    assert.deepEqual(await collect({ mode: 'kiro-run', noRunnerRole: true }), [{ type: 'status', text: 'hi' }]);
  });

  it('a Kiro image from before the field (no confirmation): the run is stopped, the call hung up, and not retried', async () => {
    let calls = 0;
    let hungUp = false;
    let reachedAgent = false;
    _setAgentCoreInvokerOverride(async function* (_a, _s, _p, signal) {
      calls++;
      signal?.addEventListener('abort', () => { hungUp = true; }, { once: true });
      yield { type: 'status', text: 'kiro-cli ACP starting…' } as unknown as AgentCoreSSEEvent;
      reachedAgent = true;
      yield { type: 'text', text: 'running with the role' } as unknown as AgentCoreSSEEvent;
    });
    await assert.rejects(collect({ mode: 'kiro-run', noRunnerRole: true }), (e: Error) => {
      assert.ok(e instanceof RunnerRoleNotRemovedError);
      assert.match(e.message, /cloud Kiro runner did not confirm .* Rebuild and deploy the Kiro runner image/);
      return true;
    });
    assert.equal(calls, 1);
    assert.equal(hungUp, true);
    assert.equal(reachedAgent, false, 'nothing after the first event is read');
  });

  it('a Claude image from before the field rejects it: a clear error, never a retry without it', async () => {
    let calls = 0;
    _setAgentCoreInvokerOverride(async function* () {
      calls++;
      throw new Error('AgentCore returned HTTP 400: {"error":"Unknown field: \\"noRunnerRole\\""}');
    });
    await assert.rejects(collect({ mode: 'run', noRunnerRole: true, agent: 'lead' }), (e: Error) => {
      assert.ok(e instanceof RunnerRoleNotRemovedError);
      assert.match(e.message, /cloud Claude runner did not confirm/);
      return true;
    });
    assert.equal(calls, 1);
  });

  it('a Claude image from before awsEnvForShell rejects it: a clear error, never a retry without it', async () => {
    let calls = 0;
    _setAgentCoreInvokerOverride(async function* () {
      calls++;
      throw new Error('AgentCore returned HTTP 400: {"error":"Unknown field: \\"awsEnvForShell\\""}');
    });
    await assert.rejects(collect({ mode: 'run', awsEnv: { AWS_ACCESS_KEY_ID: 'a', AWS_SECRET_ACCESS_KEY: 'b' }, awsEnvForShell: true }), (e: Error) => {
      assert.ok(e instanceof RunnerShellAwsUnsupportedError);
      assert.match(e.message, /older than the portal .* Rebuild and deploy the Claude runner image/);
      return true;
    });
    assert.equal(calls, 1);
  });

  it('an error as the runner\'s first event is passed on as it is', async () => {
    _setAgentCoreInvokerOverride(async function* () {
      yield { type: 'error', message: 'boom' } as unknown as AgentCoreSSEEvent;
    });
    assert.deepEqual(await collect({ mode: 'kiro-run', noRunnerRole: true }), [{ type: 'error', message: 'boom' }]);
  });

  it('without the field nothing is asked of the runner', async () => {
    _setAgentCoreInvokerOverride(async function* () {
      yield { type: 'status', text: 'hi' } as unknown as AgentCoreSSEEvent;
    });
    assert.deepEqual(await collect({ mode: 'kiro-run' }), [{ type: 'status', text: 'hi' }]);
  });

  const ctx = () => ({
    run: {}, emit: () => {}, awaitInput: async () => ({ decision: 'allow', remember: false, message: '' }), allowed: new Set<string>(), signal: null,
  }) as unknown as RunContext;
  const claudeOpts = (over: Record<string, unknown> = {}) => ({
    runtimeArn: ARN, runId: 'run-1', prompt: 'p', model: 'claude-sonnet-4-5', auth: { kind: 'api_key' as const, secret: 'sk-ant-x' }, trustTools: true, ...over,
  });

  it('Claude with a person\'s credential: the field is sent for a session without AWS access, and not otherwise', async () => {
    const sent: Array<Record<string, unknown>> = [];
    _setAgentCoreInvokerOverride(async function* (_a, _s, payload) {
      sent.push(payload);
      if (payload.noRunnerRole) yield { type: 'aws-role-removed' } as unknown as AgentCoreSSEEvent;
      yield { type: 'result', stop_reason: 'end_turn', metrics: {} } as unknown as AgentCoreSSEEvent;
    });
    await runClaudeViaAgentCore(ctx(), claudeOpts({ noRunnerRole: true }));
    await runClaudeViaAgentCore(ctx(), claudeOpts());
    assert.equal(sent[0].noRunnerRole, true);
    assert.equal(sent[0].awsEnv, undefined);
    assert.ok(!('noRunnerRole' in sent[1]), "a 'project' session's payload has no new field");
  });
});
