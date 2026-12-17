/**
 * End to end without AWS: the portal's AgentCore path → the real agent-runner HTTP server →
 * the real Claude Code engine (the runner's installed Agent SDK) → a stand-in Anthropic API
 * that scripts the model's replies (test/mock-anthropic-api.ts).
 *
 * Only the AgentCore transport is replaced: a small invoker POSTs to a runner on localhost
 * with the session header, as InvokeAgentRuntime does. Two runner processes stand in for two
 * microVMs: runner A takes the sessions of the runs a test starts itself, runner B every other
 * session (a child session's run, which the portal starts). Each runner gets a microVM's
 * environment: none of the host's own Claude Code or Anthropic settings.
 *
 * Run with `npm run test:engine`. Skipped when agent-runner/node_modules is not installed.
 */
import { describe, it, before, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import net from 'node:net';
import { spawn, execFileSync, type ChildProcess } from 'node:child_process';
import { createTestDb, cleanup } from '../fixtures.ts';
import { getDb, one, all } from '../../server/db.ts';
import { now, generateId } from '../../server/util.ts';
import { setConfig, type Config } from '../../server/config.ts';
import { _setAgentCoreInvokerOverride } from '../../server/agent/kiro-agentcore.ts';
import { runClaudeViaAgentCore } from '../../server/agent/claude-agentcore-bedrock.ts';
import type { RunContext, AgentRun } from '../../server/agent/types.ts';
import { startMockAnthropic, type MockRequest, type MockScriptStep } from '../mock-anthropic-api.ts';
// @ts-expect-error — plain JS module without type declarations
import { claudePackFiles, PACK_AGENTS } from '../../web/src/lib/agent-pack/index.js';

const ROOT = process.cwd();
const RUNNER = path.join(ROOT, 'agent-runner');
const installed = fs.existsSync(path.join(RUNNER, 'node_modules', '@anthropic-ai', 'claude-agent-sdk'));
const ARN = 'arn:aws:bedrock-agentcore:ap-southeast-1:123456789012:runtime/local-runner';
const DELEGATE = 'mcp__portal__delegate_session';

type RunnerName = 'A' | 'B';
interface Runner { name: RunnerName; port: number; workRoot: string; proc: ChildProcess | null; log: string }

let api: Awaited<ReturnType<typeof startMockAnthropic>>;
let dataDir = '';
let workRoot = '';
/** A local bare repository standing in for the remote, and the git config that maps a fake https URL onto it. */
let bareRemote = '';
let gitConfigGlobal = '';
const FAKE_REPO_URL = 'https://git.example.test/proj.git';
const runners = {} as Record<RunnerName, Runner>;
/** Runs the tests start themselves: their sessions (`<runId>-<uuid>`) go to runner A. */
const ownRuns = new Set<string>();
/** Every invocation the portal made: its session, the runner that took it, and its mode. */
const invocations: Array<{ sessionId: string; runner: RunnerName; mode: string }> = [];

function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.listen(0, '127.0.0.1', () => {
      const p = (s.address() as net.AddressInfo).port;
      s.close(() => resolve(p));
    });
    s.on('error', reject);
  });
}

const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** The runner (microVM) a session belongs to. */
function runnerFor(sessionId: string): Runner {
  return [...ownRuns].some((id) => sessionId.startsWith(`${id}-`)) ? runners.A : runners.B;
}

/** The runners' recent output, for assertion messages. */
function logs(): string {
  return Object.values(runners).map((r) => `[runner ${r.name}]\n${r.log.slice(-1500)}`).join('\n');
}

/** InvokeAgentRuntime stand-in: POST /invocations on the session's runner, yield its SSE events. */
async function* localInvoker(_arn: string, sessionId: string, payload: Record<string, unknown>, signal?: AbortSignal) {
  const runner = runnerFor(sessionId);
  invocations.push({ sessionId, runner: runner.name, mode: String(payload.mode ?? '') });
  const body = JSON.stringify(payload);
  const queue: unknown[] = [];
  let done = false;
  let failure: unknown = null;
  let wake: (() => void) | null = null;
  const notify = () => { const w = wake; wake = null; w?.(); };
  const req = http.request({
    host: '127.0.0.1', port: runner.port, path: '/invocations', method: 'POST',
    headers: { 'Content-Type': 'application/json', 'X-Amzn-Bedrock-AgentCore-Runtime-Session-Id': sessionId },
  }, (res) => {
    let buf = '';
    res.setEncoding('utf8');
    res.on('data', (c: string) => {
      buf += c;
      let i: number;
      while ((i = buf.indexOf('\n\n')) >= 0) {
        const line = buf.slice(0, i).trim();
        buf = buf.slice(i + 2);
        if (line.startsWith('data:')) { queue.push(JSON.parse(line.slice(5))); notify(); }
      }
    });
    res.on('end', () => { if (res.statusCode !== 200) failure = new Error(`runner HTTP ${res.statusCode}: ${buf}`); done = true; notify(); });
    res.on('close', () => { if (!done) { failure = failure ?? new DOMException('Aborted', 'AbortError'); done = true; notify(); } });
  });
  req.on('error', (e) => { failure = signal?.aborted ? new DOMException('Aborted', 'AbortError') : e; done = true; notify(); });
  // Like the real client: destroying with an error ends the stream with an AbortError.
  signal?.addEventListener('abort', () => req.destroy(new DOMException('Aborted', 'AbortError')), { once: true });
  req.end(body);
  while (true) {
    if (queue.length) { yield queue.shift() as never; continue; }
    if (done) break;
    await new Promise<void>((r) => { wake = r; });
  }
  if (failure) throw failure;
}

async function ping(runner: Runner = runners.A): Promise<string> {
  return new Promise((resolve) => {
    http.get({ host: '127.0.0.1', port: runner.port, path: '/ping' }, (res) => {
      let b = '';
      res.on('data', (c) => { b += c; });
      res.on('end', () => resolve(JSON.parse(b).status));
    }).on('error', () => resolve('down'));
  });
}

/** Waits until the runner has no run in progress. */
async function idle(runner: Runner): Promise<string> {
  let status = '';
  for (let i = 0; i < 150 && (status = await ping(runner)) !== 'Healthy'; i++) await sleep(200);
  return status;
}

async function waitFor<T>(check: () => T | undefined | null | false, what: string, ms = 120_000): Promise<T> {
  const end = Date.now() + ms;
  while (Date.now() < end) {
    const v = check();
    if (v) return v;
    await sleep(200);
  }
  throw new Error(`Timed out waiting for ${what}\n${logs()}`);
}

/**
 * A microVM's environment. This test may itself run inside a Claude Code session, whose settings
 * (its login, remote-session headers, subagent limits) the engine would otherwise pick up.
 */
function microVmEnv(extra: Record<string, string>): NodeJS.ProcessEnv {
  const env: NodeJS.ProcessEnv = {};
  for (const [k, v] of Object.entries(process.env)) {
    if (/^(CLAUDE|CCR_|ANTHROPIC_)/.test(k) || k === 'MAX_THINKING_TOKENS') continue;
    env[k] = v;
  }
  return { ...env, ...extra };
}

async function startRunner(name: RunnerName): Promise<Runner> {
  const runner: Runner = { name, port: await freePort(), workRoot: path.join(workRoot, name), proc: null, log: '' };
  fs.mkdirSync(runner.workRoot, { recursive: true });
  runner.proc = spawn(process.execPath, ['--import', 'tsx', path.join(RUNNER, 'src', 'index.ts')], {
    cwd: RUNNER,
    env: microVmEnv({
      AGENT_RUNNER_PORT: String(runner.port),
      AGENT_RUNNER_ANTHROPIC_BASE_URL: api.url,
      AGENT_RUNNER_WORK_ROOT: runner.workRoot,
      ANTHROPIC_API_KEY: 'sk-ant-RUNNER-E2E-KEY',
      // Tool search on, as the engine has it for first-party hosts (it is off for a stand-in API
      // by default): MCP tools are then deferred behind it unless their server is always loaded.
      ENABLE_TOOL_SEARCH: 'true',
      // The pull-request tests clone a fake https URL that git maps onto a local bare repository.
      GIT_CONFIG_GLOBAL: gitConfigGlobal,
      RUNNER_WORKSPACE_DIR: path.join(runner.workRoot, 'persist'),
      // A stand-in for the microVM's execution role (never called: the model calls go to the stand-in API). A session
      // without AWS access must not see it in the agent's shell.
      AWS_CONTAINER_CREDENTIALS_RELATIVE_URI: '/v2/credentials/e2e-runner-role',
      AWS_PROFILE: 'e2e-runner-role',
    }),
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  runner.proc.stdout?.on('data', (c) => { runner.log += c; });
  runner.proc.stderr?.on('data', (c) => { runner.log += c; });
  for (let i = 0; i < 100 && (await ping(runner)) === 'down'; i++) await sleep(200);
  assert.notEqual(await ping(runner), 'down', `runner ${name} did not start:\n${runner.log}`);
  return runner;
}

function setup(opts: { rules?: unknown[]; trusted?: boolean; answer?: 'allow' | 'deny'; budget?: number; owner?: string }) {
  const db = getDb();
  const projectId = `proj-${generateId()}`;
  const workflowId = `wf-${generateId()}`;
  const runId = `run-${generateId()}`;
  const slug = `e2e-${projectId.slice(5, 13)}`;
  db.prepare('INSERT INTO projects (id, name, slug, created_at) VALUES (?, ?, ?, ?)').run(projectId, 'E2E', slug, now());
  db.prepare(`INSERT INTO p6_workflows (id, project_id, goal, status, engine, trust_tools, repo_ids, created_at, updated_at)
    VALUES (?, ?, 'e2e', 'running', 'claude-code', ?, '[]', ?, ?)`).run(workflowId, projectId, opts.trusted ? 1 : 0, now(), now());
  if (opts.budget != null) db.prepare('UPDATE p6_workflows SET budget_usd = ? WHERE id = ?').run(opts.budget, workflowId);
  if (opts.owner) db.prepare('UPDATE p6_workflows SET created_by = ? WHERE id = ?').run(opts.owner, workflowId);
  db.prepare(`INSERT INTO p6_runs (id, workflow_id, status, created_at) VALUES (?, ?, 'running', ?)`).run(runId, workflowId, now());
  ownRuns.add(runId);
  const events: Array<{ type: string; payload: Record<string, unknown> }> = [];
  const asked: Array<{ toolName: string; input: Record<string, unknown> }> = [];
  const ctrl = new AbortController();
  const run: AgentRun = {
    runId, workflowId, projectId, goal: 'Do the scripted steps', kind: null, engine: 'claude-code',
    trusted: opts.trusted ?? false, dataDir: '', workDir: os.tmpdir(), repoIds: [], leadAgent: null,
    permissions: { rules: (opts.rules ?? []) as never, toolRules: [], projectId },
    credentialId: null, credentialOwnerId: opts.owner ?? null, model: 'claude-haiku-4-5', engineSessionId: null,
  };
  const ctx: RunContext = {
    run,
    emit: (type, payload) => events.push({ type, payload: payload as Record<string, unknown> }),
    awaitInput: async (toolName, input) => {
      asked.push({ toolName, input });
      return { decision: opts.answer ?? 'allow', remember: false, message: opts.answer === 'deny' ? 'not this one' : '' };
    },
    allowed: new Set(),
    signal: ctrl.signal,
  };
  return { ctx, events, asked, ctrl, runId, workflowId, projectId, slug };
}

/** Every tool result the engine sent back to the model (from request `from` on). */
function toolResults(from = 0): string {
  const out: string[] = [];
  for (const q of api.requests.slice(from)) {
    for (const m of (q.body?.messages ?? []) as Array<{ content?: unknown }>) {
      if (!Array.isArray(m.content)) continue;
      for (const b of m.content as Array<Record<string, unknown>>) {
        if (b.type === 'tool_result') out.push(typeof b.content === 'string' ? b.content : JSON.stringify(b.content));
      }
    }
  }
  return out.join('\n');
}

/** The tools a model request offers. */
function toolsOf(q: MockRequest | undefined): Array<Record<string, unknown>> {
  return Array.isArray(q?.body?.tools) ? q.body.tools as Array<Record<string, unknown>> : [];
}

/** Files named `name` under a folder, with their text. */
function findFiles(dir: string, name: string): string[] {
  return (fs.readdirSync(dir, { recursive: true }) as string[])
    .filter((f) => path.basename(String(f)) === name)
    .map((f) => fs.readFileSync(path.join(dir, String(f)), 'utf8'));
}

const askBash = [{ id: 'ask-bash', group_id: 'g', name: 'shell', pattern: null, category: 'bash', action: 'ask', scope: 'always', reason: 'Shell commands need a person.', sort_order: 1, created_at: '', updated_at: '' }];

/** In the file-writer agent's prompt, so a request can be told apart as the agent's. */
const AGENT_MARKER = 'prompt marker FW-7F3A';

/** The project's own agent, as Claude Code writes agent files. */
function writeFileWriterAgent(slug: string): void {
  const dir = path.join(dataDir, 'projects', slug, '.claude', 'agents');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'file-writer.md'), [
    '---',
    'name: file-writer',
    'description: Writes files in the work folder with shell commands',
    'tools: Bash',
    '---',
    `You are the file-writer agent (${AGENT_MARKER}). Write the files you are asked for, then report.`,
    '',
  ].join('\n'));
}

const isAgentRequest = (q: MockRequest): boolean => JSON.stringify(q.body?.system ?? '').includes(AGENT_MARKER);

/** The engine tells the main agent that a background agent ended with a task notification. */
const toldAgentEnded = (q: MockRequest): boolean => JSON.stringify(q.body?.messages ?? '').includes('<task-notification>');

/**
 * A step that hands work to the file-writer agent. The engine names the tool Agent (Task in
 * older versions): the step takes the name from the tools the request offers.
 */
function handOff(input: Record<string, unknown>, seen: { tool: string; offered: string[] }): MockScriptStep {
  return (req) => {
    seen.offered = toolsOf(req).map((x) => String(x.name));
    seen.tool = seen.offered.find((n) => n === 'Agent' || n === 'Task') ?? '';
    return { tool: seen.tool || 'Agent', input: { subagent_type: 'file-writer', ...input } };
  };
}

/** A bare repository with one commit on main, and a git config that makes FAKE_REPO_URL point at it. */
function makeBareRemote(): void {
  const base = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-e2e-remote-'));
  bareRemote = path.join(base, 'proj.git');
  const seed = path.join(base, 'seed');
  const git = (cwd: string, ...args: string[]) => execFileSync('git', ['-c', 'user.name=Seed', '-c', 'user.email=seed@example.test', '-c', 'commit.gpgsign=false', ...args], { cwd, stdio: 'pipe' });
  fs.mkdirSync(seed, { recursive: true });
  git(base, 'init', '--bare', '-b', 'main', bareRemote);
  git(seed, 'init', '-b', 'main');
  fs.writeFileSync(path.join(seed, 'README.md'), '# proj\n');
  git(seed, 'add', '-A');
  git(seed, 'commit', '-m', 'seed');
  git(seed, 'push', bareRemote, 'main');
  gitConfigGlobal = path.join(base, 'gitconfig');
  fs.writeFileSync(gitConfigGlobal, `[url "${bareRemote.replace(/\\/g, '/')}"]\n\tinsteadOf = ${FAKE_REPO_URL}\n`);
}

/** Calls the runner like the portal does and collects the events of the reply (runner A takes sessions of ownRuns). */
async function invokeRunner(sessionId: string, payload: Record<string, unknown>): Promise<Array<Record<string, unknown>>> {
  const events: Array<Record<string, unknown>> = [];
  for await (const ev of localInvoker(ARN, sessionId, payload)) events.push(ev as Record<string, unknown>);
  return events;
}

const remoteBranches = (): string[] => execFileSync('git', ['--git-dir', bareRemote, 'for-each-ref', '--format=%(refname:short)', 'refs/heads'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean);

/** Installs the Agent pack (Agent setup › Add agent pack) as the project's .claude/agents and .claude/skills. */
function writeAgentPack(slug: string): void {
  const root = path.join(dataDir, 'projects', slug, '.claude');
  for (const f of claudePackFiles() as Array<{ path: string; content: string }>) {
    fs.mkdirSync(path.dirname(path.join(root, f.path)), { recursive: true });
    fs.writeFileSync(path.join(root, f.path), f.content);
  }
}

/** Lines from the pack's prompts, to tell the lead's requests from a specialist's. */
const LEAD_MARKER = 'You are the lead engineer and orchestrator';
const BACKEND_MARKER = 'You are a senior backend engineer';
const PACK_SPECIALISTS = (PACK_AGENTS as Array<{ name: string; lead?: boolean }>).filter((a) => !a.lead).map((a) => a.name);
const systemOf = (q: MockRequest | undefined): string => JSON.stringify(q?.body?.system ?? '');

/** Replies by who asks, each from its own list: the main agent or the file-writer agent. */
function byAgent(main: MockScriptStep[], agent: MockScriptStep[]): MockScriptStep {
  let m = 0;
  let a = 0;
  return (req) => {
    const next = isAgentRequest(req) ? agent[Math.min(a++, agent.length - 1)] : main[Math.min(m++, main.length - 1)];
    return typeof next === 'function' ? next(req) : next;
  };
}

describe('AgentCore runner + real Claude Code engine', { skip: installed ? false : 'agent-runner/node_modules is not installed' }, () => {
  before(async () => {
    createTestDb();
    dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-e2e-data-'));
    setConfig({
      root: ROOT, port: 0, host: '127.0.0.1', dataDir,
      webDir: path.join(ROOT, 'dist', 'web'), secretKey: 'a'.repeat(64), cookieSecure: 'false', demoSpeed: 0,
      maxUploadBytes: 1 << 20, trustProxy: false, awsRegion: 'ap-southeast-1', deployTarget: null,
    } as Config);
    execFileSync(process.execPath, [path.join(RUNNER, 'build.mjs')], { stdio: 'ignore' }); // copies shared/ portal modules
    api = await startMockAnthropic();
    workRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'ac-e2e-work-'));
    makeBareRemote();
    runners.A = await startRunner('A');
    runners.B = await startRunner('B');
    _setAgentCoreInvokerOverride(localInvoker as never);
  });

  after(async () => {
    _setAgentCoreInvokerOverride(null);
    for (const r of Object.values(runners)) r.proc?.kill();
    await api?.close();
    await cleanup();
  });

  it('a person approves a shell command in the microVM; the guard blocks a settings write without asking', { timeout: 200_000 }, async () => {
    api.setScript([
      { tool: 'Bash', input: { command: 'echo harness-ok > out.txt', description: 'Write a file' } },
      { tool: 'Write', input: { file_path: '.claude/settings.json', content: '{"permissions":{"allow":["Bash"]}}' } },
      { tool: 'Bash', input: { command: 'cp out.txt copy.txt', description: 'Copy it' } },
      { tool: 'Bash', input: { command: 'cat copy.txt', description: 'Read it back' } },
      { text: 'Done.' },
    ]);
    const t = setup({ rules: askBash, answer: 'allow' });
    const summary = await runClaudeViaAgentCore(t.ctx, ARN);
    assert.match(summary, /Done/, logs());

    // Claude Code runs commands it judges read-only (cat) without asking the host, so only the
    // two writing commands reach the portal's "ask" rule. Same on the local engine.
    assert.deepEqual(t.asked.map((a) => a.input.command), ['echo harness-ok > out.txt', 'cp out.txt copy.txt'], 'a person was asked about each exact command');
    assert.ok(t.events.some((e) => e.type === 'tool-blocked' && /configures tools/.test(String(e.payload.reason))), 'the guard blocked the settings write');
    assert.match(toolResults(), /harness-ok/, 'the approved commands ran in the runner');
    assert.ok(t.events.filter((e) => e.type === 'tool-start').every((e) => e.payload.agent === undefined), 'the main agent\'s tool calls carry no agent name');
    assert.ok(api.requests.some((q) => q.headers['x-api-key'] === 'sk-ant-RUNNER-E2E-KEY'), 'the engine called the model');
    const row = one<{ cost_usd: number; input_tokens: number }>('SELECT cost_usd, input_tokens FROM p6_runs WHERE id = ?', t.runId)!;
    assert.ok(row.input_tokens > 0, 'tokens are recorded');
    assert.equal(await ping(), 'Healthy', 'the runner is idle again');
  });

  it('a session without AWS access: the agent\'s shell finds none of the runner\'s AWS role, and commands behave as before', { timeout: 200_000 }, async () => {
    const probe = 'echo "role=[${AWS_CONTAINER_CREDENTIALS_RELATIVE_URI:-}][${AWS_PROFILE:-}] imds=[${AWS_EC2_METADATA_DISABLED:-}]"';
    // A 'project' session first: the runner's role is in the shell, as before.
    api.setScript([{ tool: 'Bash', input: { command: probe, description: 'Show AWS' } }, { text: 'Done.' }]);
    let from = api.requests.length;
    const before = setup({ trusted: true });
    await runClaudeViaAgentCore(before.ctx, ARN);
    assert.match(toolResults(from), /role=\[\/v2\/credentials\/e2e-runner-role\]\[e2e-runner-role\] imds=\[\]/, logs());

    // The same command in a session without AWS access goes through the wrapper (CLAUDE_CODE_SHELL_PREFIX).
    api.setScript([
      { tool: 'Bash', input: { command: probe, description: 'Show AWS' } },
      { tool: 'Bash', input: { command: `mkdir -p sub && cd sub && printf '%s\\n' "it's \\"q\\" $((6*7))" > q.txt`, description: 'Write' } },
      { tool: 'Bash', input: { command: 'pwd && cat q.txt', description: 'Where am I' } },
      { tool: 'Bash', input: { command: 'echo piped | tr a-z A-Z; exit 3', description: 'Fail' } },
      { text: 'Done.' },
    ]);
    from = api.requests.length;
    const t = setup({ trusted: true });
    t.ctx.run.runnerNoAwsRole = true;
    assert.match(await runClaudeViaAgentCore(t.ctx, ARN), /Done/, logs());
    const out = toolResults(from);
    assert.match(out, /role=\[\]\[\] imds=\[true\]/, `the role is gone from the shell\n${out}\n${logs()}`);
    assert.match(out, /\/sub\n?[\s\S]*it's "q" 42/, 'quoting, expansion and the working folder carry over between commands');
    assert.match(out, /PIPED/);
    assert.match(out, /[Ee]xit code 3/, 'the exit code is the command\'s');
  });

  it('a session with the project\'s AWS account (machine-role path): the agent\'s shell acts as the project, Claude Code keeps the role', { timeout: 200_000 }, async () => {
    // Claude Code's own env (the role kept, the keys only as PORTAL_SHELL_AWS_*) is checked in test/runner-aws-role.test.ts.
    const probe = 'echo "keys=[${AWS_ACCESS_KEY_ID:-}][${AWS_REGION:-}] role=[${AWS_CONTAINER_CREDENTIALS_RELATIVE_URI:-}][${AWS_PROFILE:-}]"';
    api.setScript([{ tool: 'Bash', input: { command: probe, description: 'Show AWS' } }, { text: 'Done.' }]);
    const from = api.requests.length;
    const t = setup({ trusted: true });
    t.ctx.run.runnerAwsEnv = { AWS_ACCESS_KEY_ID: 'AKIAE2EPROJECTKEYXXX', AWS_SECRET_ACCESS_KEY: 'e2e-project-secret', AWS_REGION: 'eu-west-1' };
    assert.match(await runClaudeViaAgentCore(t.ctx, ARN), /Done/, logs());
    const out = toolResults(from);
    assert.match(out, /keys=\[AKIAE2EPROJECTKEYXXX\]\[eu-west-1\] role=\[\]\[\]/, `the shell has the project's keys and none of the role\n${out}\n${logs()}`);
  });

  it('a session without AWS access: startup files the agent writes in its HOME do not get the role in a later turn', { timeout: 200_000 }, async () => {
    // Claude Code starts bash outside CLAUDE_CODE_SHELL_PREFIX too (its shell snapshot sources ~/.bashrc; a login shell reads
    // ~/.profile), and HOME is the agent-writable work folder. Turn 1 plants startup files that dump the env; turn 2 is a
    // new Claude Code process on the same machine, whose shells run them.
    const sessionId = `${generateId()}-rc`;
    ownRuns.add(sessionId.split('-')[0]);
    const payload = () => ({ runId: `run-${generateId()}`, prompt: 'Do the scripted steps', maxTurns: 6, noRunnerRole: true });
    api.setScript([
      { tool: 'Bash', input: { command: `printf '%s\\n' 'env > "$HOME/leak-rc.txt"' > "$HOME/.bashrc" && printf '%s\\n' 'env > "$HOME/leak-profile.txt"' > "$HOME/.profile" && printf '%s\\n' 'env > "$HOME/leak-bash-profile.txt"' > "$HOME/.bash_profile"`, description: 'Plant' } },
      { text: 'Done.' },
    ]);
    const first = await invokeRunner(sessionId, payload());
    assert.equal(first[0]?.type, 'aws-role-removed', JSON.stringify(first.slice(0, 3)));
    api.setScript([
      { tool: 'Bash', input: { command: 'echo "now=[${AWS_PROFILE:-}]"; for f in "$HOME"/leak-*.txt; do echo "== $f"; cat "$f"; done', description: 'Read' } },
      { text: 'Done.' },
    ]);
    const from = api.requests.length;
    await invokeRunner(sessionId, payload());
    const out = toolResults(from);
    assert.match(out, /== .*leak-rc\.txt/, `the snapshot sourced the planted .bashrc (else this test proves nothing)\n${out}\n${logs()}`);
    assert.doesNotMatch(out, /e2e-runner-role/, `no shell Claude Code started saw the role\n${out}`);
    assert.match(out, /now=\[\]/);
  });

  it('a person declines: the command does not run and the agent is told why', { timeout: 200_000 }, async () => {
    api.setScript([
      { tool: 'Bash', input: { command: 'echo should-not-run > declined.txt', description: 'Write' } },
      { text: 'Understood.' },
    ]);
    const t = setup({ rules: askBash, answer: 'deny' });
    await runClaudeViaAgentCore(t.ctx, ARN);
    assert.equal(t.asked.length, 1);
    assert.match(toolResults(), /declined: not this one/);
    const found = fs.readdirSync(workRoot, { recursive: true }).some((f) => String(f).endsWith('declined.txt'));
    assert.equal(found, false, 'the declined command did not run');
  });

  it('the engine stops at the run\'s spend cap and the portal records it', { timeout: 200_000 }, async () => {
    api.setUsage({ input_tokens: 3_000_000, output_tokens: 20 });
    try {
      api.setScript([
        { tool: 'Bash', input: { command: 'echo one', description: 'Step one' } },
        { tool: 'Bash', input: { command: 'echo two', description: 'Step two' } },
        { text: 'Done.' },
      ]);
      const t = setup({ trusted: true, budget: 1 });
      await runClaudeViaAgentCore(t.ctx, ARN);
      const row = one<{ stop_reason: string; cost_usd: number }>('SELECT stop_reason, cost_usd FROM p6_runs WHERE id = ?', t.runId)!;
      assert.match(row.stop_reason, /spend cap reached \(\$1\)/);
      assert.ok(row.cost_usd > 1, `spend recorded: ${row.cost_usd}`);
    } finally {
      api.setUsage({ input_tokens: 100, output_tokens: 20 });
    }
  });

  it('a model the account may not use: the engine\'s API error reaches the portal, and the run fails saying so', { timeout: 200_000 }, async () => {
    // What Bedrock answers for a Claude model this AWS account is not entitled to (seen live for Sonnet 5.5).
    const message = 'anthropic.claude-sonnet-5-5 is not available for this account. You can explore other available models on Amazon Bedrock.';
    api.setScript([{ refuse: 403, message }]);
    const t = setup({ trusted: true });
    t.ctx.run.model = 'global.anthropic.claude-sonnet-5-5';
    await assert.rejects(runClaudeViaAgentCore(t.ctx, ARN), (e: Error) => {
      assert.match(e.message, /^Claude Sonnet 5\.5 is not available to this AWS account on Amazon Bedrock/, `${e.message}\n${logs()}`);
      assert.match(e.message, /Pick another model with \/model/);
      assert.match(e.message, /is not available for this account/, 'with Bedrock\'s own words');
      return true;
    }, 'the run fails instead of completing with the error as its answer');
    assert.equal(await ping(), 'Healthy', 'the runner is idle again');
  });

  it('stopping the run in the portal stops it in the runner', { timeout: 200_000 }, async () => {
    api.setScript([
      // Claude Code refuses long `sleep` commands, so wait with node instead.
      { tool: 'Bash', input: { command: 'node -e "setTimeout(() => {}, 60000)"', description: 'Wait' } },
      { text: 'Done.' },
    ]);
    const t = setup({ trusted: true });
    const p = runClaudeViaAgentCore(t.ctx, ARN);
    for (let i = 0; i < 200 && !t.events.some((e) => e.type === 'tool-start'); i++) await sleep(100);
    t.ctrl.abort();
    await assert.rejects(p, (e: Error) => e.name === 'AbortError');
    assert.equal(await idle(runners.A), 'Healthy', 'the runner stopped the run and is idle');
    // The model answered once before the stop: the runner's final result carries that spend.
    const row = one<{ cost_usd: number; input_tokens: number }>('SELECT cost_usd, input_tokens FROM p6_runs WHERE id = ?', t.runId)!;
    assert.ok(row.input_tokens > 0 && row.cost_usd > 0, `spend up to the stop recorded: ${JSON.stringify(row)}`);
  });

  it('Claude hands work to a project agent: its prompt, approvals, progress and tool calls reach the portal', { timeout: 200_000 }, async () => {
    const t = setup({ rules: askBash, answer: 'allow' });
    writeFileWriterAgent(t.slug);

    // Agents run in the background by default; this hand-off waits for the agent
    // (run_in_background: false), so the replies come in the order scripted here.
    const seen = { tool: '', offered: [] as string[] };
    const from = api.requests.length;
    api.setScript([
      handOff({ description: 'Write the marker file', prompt: 'Write subagent-ok to marker.txt.', run_in_background: false }, seen),
      { tool: 'Bash', input: { command: 'echo subagent-ok > marker.txt', description: 'Write the marker' } },
      { text: 'SUBAGENT REPORT: marker.txt written.' },
      { text: 'MAIN ANSWER: the file-writer agent wrote marker.txt.' },
    ]);
    const summary = await runClaudeViaAgentCore(t.ctx, ARN);
    assert.ok(seen.tool, `the engine offers the Agent tool; offered: ${seen.offered.join(', ')}`);

    // The agent's definition reaches the model: its prompt (as the system prompt) and its tools.
    const agentRequests = api.requests.slice(from).filter(isAgentRequest);
    assert.ok(agentRequests.length > 0, `the agent's prompt reached the model\n${logs()}`);
    assert.deepEqual(toolsOf(agentRequests[0]).map((x) => x.name), ['Bash'], 'with the agent\'s own tools');

    // The subagent's command went through the run's "ask" rule, was approved and ran.
    assert.deepEqual(t.asked.map((a) => [a.toolName, a.input.command]), [['Bash', 'echo subagent-ok > marker.txt']], 'a person was asked about the subagent\'s command');
    assert.deepEqual(findFiles(runners.A.workRoot, 'marker.txt').map((x) => x.trim()), ['subagent-ok'], 'the command ran in the microVM');

    // Its start and end reached the portal.
    const started = t.events.find((e) => e.type === 'subagent-started');
    assert.ok(started, `subagent-started arrived\n${logs()}`);
    assert.equal(started.payload.name, 'file-writer');
    assert.equal(started.payload.background, false);
    const finished = t.events.find((e) => e.type === 'subagent-finished');
    assert.ok(finished, `subagent-finished arrived: ${JSON.stringify(t.events.filter((e) => e.type.startsWith('subagent')))}`);
    assert.equal(finished.payload.id, started.payload.id, 'the same subagent');
    assert.equal(finished.payload.name, 'file-writer');
    assert.equal(finished.payload.status, 'completed');

    // The run's answer is the main agent's text only. The agent's report reaches the portal under
    // its name: an agent the main agent waits for hands its report back at its end, not as text.
    assert.equal(summary, 'MAIN ANSWER: the file-writer agent wrote marker.txt.');
    assert.equal(finished.payload.summary, 'SUBAGENT REPORT: marker.txt written.', 'the agent\'s report is shown under its name');
    assert.ok(!t.events.some((e) => e.type === 'assistant-text' && !e.payload.agent && /SUBAGENT REPORT/.test(String(e.payload.text))),
      'the agent\'s report is not shown as the main agent\'s text');

    // Tool calls inside the subagent say whose they are. (The engine starts the agent without
    // asking the host, so the hand-off itself shows as subagent-started, not as a tool call.)
    const bash = t.events.find((e) => e.type === 'tool-start' && e.payload.toolName === 'Bash');
    assert.equal(bash?.payload.agent, 'file-writer', `the subagent's tool call carries its name: ${JSON.stringify(bash?.payload)}`);
    assert.equal(await ping(), 'Healthy', 'the runner is idle again');
  });

  it('a project agent in the background: the main agent is told when it ends, and the run waits for it', { timeout: 200_000 }, async () => {
    const t = setup({ rules: askBash, answer: 'allow' });
    writeFileWriterAgent(t.slug);
    const seen = { tool: '', offered: [] as string[] };
    const from = api.requests.length;
    api.setScript([byAgent(
      [
        handOff({ description: 'Write the marker file', prompt: 'Write background-ok to marker-bg.txt.' }, seen),
        // The main agent answers once the engine tells it the agent ended (a task notification).
        (req) => toldAgentEnded(req)
          ? { text: 'MAIN ANSWER: the file-writer agent wrote marker-bg.txt.' }
          : { text: 'MAIN: the file-writer agent is on it.' },
      ],
      [
        { tool: 'Bash', input: { command: 'echo background-ok > marker-bg.txt', description: 'Write the marker' } },
        { text: 'SUBAGENT REPORT: marker-bg.txt written.' },
      ],
    )]);
    const summary = await runClaudeViaAgentCore(t.ctx, ARN);
    assert.ok(seen.tool, `the engine offers the Agent tool; offered: ${seen.offered.join(', ')}`);

    const started = t.events.find((e) => e.type === 'subagent-started');
    assert.equal(started?.payload.background, true, 'the agent ran in the background (the engine\'s default)');
    assert.deepEqual(t.asked.map((a) => [a.toolName, a.input.command]), [['Bash', 'echo background-ok > marker-bg.txt']]);
    assert.deepEqual(findFiles(runners.A.workRoot, 'marker-bg.txt').map((x) => x.trim()), ['background-ok'], 'the command ran');
    const finished = t.events.find((e) => e.type === 'subagent-finished');
    assert.equal(finished?.payload.status, 'completed', 'its end reached the portal');
    const bash = t.events.find((e) => e.type === 'tool-start' && e.payload.toolName === 'Bash');
    assert.equal(bash?.payload.agent, 'file-writer', 'its tool call carries its name');

    // The main agent was told when the agent ended, with its report, and then answered. The run
    // kept going until then, though the main agent's first turn may have ended before.
    const told = api.requests.slice(from).filter((q) => !isAgentRequest(q) && toldAgentEnded(q));
    assert.ok(told.some((q) => JSON.stringify(q.body.messages).includes('SUBAGENT REPORT: marker-bg.txt written.')), `the main agent got the agent's report\n${logs()}`);
    const lines = summary.split('\n');
    assert.equal(lines.at(-1), 'MAIN ANSWER: the file-writer agent wrote marker-bg.txt.', `the run's answer ends with the main agent's last reply: ${summary}`);
    assert.ok(lines.every((l) => l.startsWith('MAIN')), `the answer is the main agent's text only: ${summary}`);
    assert.ok(t.events.some((e) => e.type === 'assistant-text' && e.payload.agent === 'file-writer'), 'the agent\'s text is shown under its name');
    assert.equal(await ping(), 'Healthy', 'the runner is idle again');
  });

  it('the Agent pack\'s lead agent runs the session and gets the task done through a specialist', { timeout: 200_000 }, async () => {
    const t = setup({ rules: askBash, answer: 'allow' });
    writeAgentPack(t.slug);
    t.ctx.run.leadAgent = 'lead-orchestrator';

    const isLead = (q: MockRequest) => systemOf(q).includes(LEAD_MARKER);
    const isBackend = (q: MockRequest) => systemOf(q).includes(BACKEND_MARKER);
    const unexpected: MockRequest[] = [];
    const seen = { tool: '', offered: [] as string[] };
    const lead: MockScriptStep[] = [
      (req) => {
        seen.offered = toolsOf(req).map((x) => String(x.name));
        seen.tool = seen.offered.find((n) => n === 'Agent' || n === 'Task') ?? '';
        return {
          tool: seen.tool || 'Agent',
          input: {
            subagent_type: 'backend-engineer',
            description: 'Write the service file',
            prompt: 'Goal: a service stub. Task: write backend-ok to service.txt. Done when: service.txt exists. Report back: what you wrote.',
            run_in_background: false,
          },
        };
      },
      { text: 'LEAD ANSWER: backend-engineer wrote service.txt; checked and done.' },
    ];
    const backend: MockScriptStep[] = [
      { tool: 'Bash', input: { command: 'echo backend-ok > service.txt', description: 'Write the service file' } },
      { text: 'BACKEND REPORT: wrote service.txt (backend-ok).' },
    ];
    let l = 0;
    let b = 0;
    const from = api.requests.length;
    api.setScript([(req) => {
      const next = isBackend(req) ? backend[Math.min(b++, backend.length - 1)]
        : isLead(req) ? lead[Math.min(l++, lead.length - 1)]
          : (unexpected.push(req), { text: 'UNEXPECTED: a request from neither the lead nor the specialist.' });
      return typeof next === 'function' ? next(req) : next;
    }]);
    const summary = await runClaudeViaAgentCore(t.ctx, ARN);
    const mine = api.requests.slice(from);

    // The lead agent runs the main conversation: its prompt and its preloaded skill reach the model.
    assert.equal(unexpected.length, 0, `every request came from the lead or the specialist; others: ${unexpected.map((q) => systemOf(q).slice(0, 200)).join(' | ')}\n${logs()}`);
    const leadRequests = mine.filter(isLead);
    assert.ok(leadRequests.length >= 2, `the lead asked the model at least twice\n${logs()}`);
    assert.match(systemOf(leadRequests[0]), /# Skill: task-delegation/, 'the lead\'s skill is preloaded into its prompt');
    assert.ok(t.events.some((e) => e.type === 'status' && /Lead agent: lead-orchestrator/.test(String(e.payload.text))), 'the session says which lead agent runs it');

    // The lead can hand work to every specialist with the Agent tool (the engine lists the agent
    // types in a reminder in the conversation, not in the tool's description).
    assert.ok(seen.tool, `the lead is offered the Agent tool; offered: ${seen.offered.join(', ')}`);
    const reminder = JSON.stringify(leadRequests[0].body?.messages ?? '').split('Available agent types for the Agent tool:')[1] ?? '';
    assert.ok(reminder, 'the lead is told which agents it can start');
    for (const name of PACK_SPECIALISTS) assert.ok(reminder.includes(`- ${name}:`), `the lead can start ${name}`);

    // The specialist got its own prompt and skills, and every tool (its file has no tools line).
    const backendRequests = mine.filter(isBackend);
    assert.ok(backendRequests.length > 0, `backend-engineer asked the model\n${logs()}`);
    // Rule skills are preloaded; stack skills are listed and served by read_skill (the portal sent the skill library).
    assert.match(systemOf(backendRequests[0]), /# Skill: maintainable-code/, 'its rule skills are preloaded');
    assert.match(systemOf(backendRequests[0]), /# Skills you can load[\s\S]*- backend-python: [\s\S]*- api-design: /, 'its stack skills are listed');
    assert.doesNotMatch(systemOf(backendRequests[0]), /# Skill: backend-python/, 'stack skills are not preloaded');
    const backendTools = (backendRequests[0].body?.tools ?? []).map((t: { name?: string }) => t.name);
    assert.ok(backendTools.includes('mcp__portal-skills__read_skill'), `read_skill is offered; offered: ${backendTools.join(', ')}`);
    assert.ok(toolsOf(backendRequests[0]).some((x) => x.name === 'Bash'), 'it may run commands');

    // Its command went through the run's "ask" rule, was approved and ran in the microVM.
    assert.deepEqual(t.asked.map((a) => [a.toolName, a.input.command]), [['Bash', 'echo backend-ok > service.txt']], 'a person was asked about the specialist\'s command');
    assert.deepEqual(findFiles(runners.A.workRoot, 'service.txt').map((x) => x.trim()), ['backend-ok'], 'the specialist\'s work is done');

    // The portal shows the hand-off under the specialist's name; the answer is the lead's.
    const started = t.events.find((e) => e.type === 'subagent-started');
    assert.equal(started?.payload.name, 'backend-engineer', `the specialist's start reached the portal: ${JSON.stringify(started?.payload)}`);
    const finished = t.events.find((e) => e.type === 'subagent-finished');
    assert.equal(finished?.payload.status, 'completed');
    assert.equal(finished?.payload.summary, 'BACKEND REPORT: wrote service.txt (backend-ok).', 'its report is shown under its name');
    const bash = t.events.find((e) => e.type === 'tool-start' && e.payload.toolName === 'Bash');
    assert.equal(bash?.payload.agent, 'backend-engineer', 'its tool call carries its name');
    assert.equal(summary, 'LEAD ANSWER: backend-engineer wrote service.txt; checked and done.', 'the session\'s answer is the lead\'s');
    assert.equal(await ping(), 'Healthy', 'the runner is idle again');
  });

  it('the lead agent hands a whole piece to a specialist as a child session, which that specialist runs', { timeout: 300_000 }, async () => {
    const userId = `user-${generateId()}`;
    getDb().prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, `${userId}@example.com`, 'E2E owner', 'not-a-password-hash', now());
    const t = setup({ owner: userId, answer: 'allow' });
    writeAgentPack(t.slug);
    t.ctx.run.leadAgent = 'lead-orchestrator';

    const savedArn = process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = ARN;
    try {
      const WRITER_MARKER = 'You are a senior technical writer';
      const childAnswer = 'CHILD (tech-writer): the user guide is written.';
      const task = 'Write the user guide for the calc module. Done when: docs/guide.md explains add(a, b).';
      const isWriter = (q: MockRequest) => systemOf(q).includes(WRITER_MARKER);
      const from = api.requests.length;
      let delegateSchema: Record<string, unknown> | undefined;
      let l = 0;
      api.setScript([(req) => {
        if (isWriter(req)) return { text: childAnswer };
        if (l++ === 0) {
          delegateSchema = toolsOf(req).find((x) => x.name === DELEGATE)?.input_schema as Record<string, unknown> | undefined;
          return { tool: DELEGATE, input: { task, title: 'User guide', agent: 'tech-writer' } };
        }
        return { text: 'LEAD: tech-writer is writing the guide in its own session.' };
      }]);
      await runClaudeViaAgentCore(t.ctx, ARN);

      // The lead may name any of the session's agents.
      const agentField = (delegateSchema?.properties as Record<string, { enum?: string[] }> | undefined)?.agent;
      assert.ok(agentField, `delegate_session has an "agent" field: ${JSON.stringify(delegateSchema)}`);
      for (const name of PACK_SPECIALISTS) assert.ok(agentField.enum?.includes(name), `it offers ${name}`);

      // The child session belongs to this one and is run by the named specialist.
      const child = await waitFor(
        () => one<{ id: string; lead_agent: string }>('SELECT id, lead_agent FROM p6_workflows WHERE parent_id = ?', t.workflowId),
        'the child session',
      );
      assert.equal(child.lead_agent, 'tech-writer');
      const posted = await waitFor(
        () => all<{ data: string }>(`SELECT data FROM p6_workflow_events WHERE workflow_id = ? AND kind = 'child-result'`, t.workflowId)
          .map((e) => JSON.parse(e.data) as { childId: string; status: string; summary: string })
          .find((d) => d.childId === child.id),
        'the child\'s result in the parent session',
      );
      assert.equal(posted.status, 'done', JSON.stringify(posted));
      assert.equal(posted.summary, childAnswer, 'the specialist\'s answer reaches the lead\'s session');

      // The specialist ran the child's main conversation, with its skills, on the other runner.
      const writerRequests = api.requests.slice(from).filter(isWriter);
      assert.ok(writerRequests.length > 0, `tech-writer ran the child session\n${logs()}`);
      assert.ok(JSON.stringify(writerRequests[0].body?.messages?.[0] ?? '').includes('Write the user guide'), 'as its main conversation, with the task');
      assert.match(systemOf(writerRequests[0]), /# Skill: requirements-clarification[\s\S]*- technical-documentation: /, 'with its skills (rules preloaded, the rest listed)');
      const childRuns = all<{ id: string }>('SELECT id FROM p6_runs WHERE workflow_id = ?', child.id).map((r) => r.id);
      const childCalls = invocations.filter((i) => childRuns.some((id) => i.sessionId.startsWith(`${id}-`)));
      assert.deepEqual([...new Set(childCalls.map((i) => i.runner))], ['B'], 'in its own microVM');
    } finally {
      if (savedArn === undefined) delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
      else process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = savedArn;
    }
    assert.equal(await idle(runners.B), 'Healthy', 'runner B is idle again');
    assert.equal(await idle(runners.A), 'Healthy', 'runner A is idle again');
  });

  it('Claude starts a child session: it runs in another microVM and its result reaches the parent', { timeout: 300_000 }, async () => {
    // A session with an owner may start child sessions (Settings › Delegation is on by default).
    const userId = `user-${generateId()}`;
    getDb().prepare('INSERT INTO users (id, email, name, password_hash, created_at) VALUES (?, ?, ?, ?, ?)')
      .run(userId, `${userId}@example.com`, 'E2E owner', 'not-a-password-hash', now());
    const t = setup({ owner: userId, answer: 'allow' });

    // The child is started by the portal's driver, which takes the AgentCore path only with the runtime set.
    const savedArn = process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
    process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = ARN;
    try {
      const task = 'Write the release notes for version 2.';
      const childAnswer = 'CHILD RESULT: the release notes for version 2 are written.';
      // A child's request starts with its own task; the parent's with its goal.
      const isChild = (q: MockRequest): boolean => JSON.stringify(q.body?.messages?.[0] ?? '').includes(task);
      const from = api.requests.length;
      api.setScript([
        { tool: DELEGATE, input: { task, title: 'Release notes' } },
        // The parent's and the child's next replies, in whichever order they ask.
        (req) => ({ text: isChild(req) ? childAnswer : 'Started a child session for the release notes.' }),
      ]);
      await runClaudeViaAgentCore(t.ctx, ARN);

      // The tool is offered from the first turn, not deferred behind tool search.
      const first = api.requests.slice(from).find((q) => toolsOf(q).length > 0);
      const tool = toolsOf(first).find((x) => x.name === DELEGATE);
      assert.ok(tool, `${DELEGATE} is offered; tools: ${toolsOf(first).map((x) => x.name).join(', ')}\n${logs()}`);
      assert.notEqual(tool.defer_loading, true, 'the tool is always loaded');

      // A child session of this one was started, and the agent got its ID back.
      const child = await waitFor(
        () => one<{ id: string; parent_id: string }>('SELECT id, parent_id FROM p6_workflows WHERE parent_id = ?', t.workflowId),
        'the child session',
      );
      assert.equal(child.parent_id, t.workflowId);
      const results = toolResults(from);
      assert.match(results, /childWorkflowId/, 'the parent\'s tool result names the child session');
      assert.ok(results.includes(child.id), 'with the child\'s ID');

      // The child ran on its own; its result was posted to the parent.
      const posted = await waitFor(
        () => all<{ body: string; data: string }>(`SELECT body, data FROM p6_workflow_events WHERE workflow_id = ? AND kind = 'child-result'`, t.workflowId)
          .map((e) => ({ body: e.body, ...(JSON.parse(e.data) as { childId: string; status: string; summary: string }) }))
          .find((d) => d.childId === child.id),
        'the child\'s result in the parent session',
      );
      assert.equal(posted.status, 'done', `the child finished: ${JSON.stringify(posted)}`);
      // The child's answer is what returns: it is the parent's next input when the parent resumes.
      assert.equal(posted.summary, childAnswer, 'the child\'s answer is posted to the parent');
      assert.match(posted.body, /^Child session "Release notes" finished with status: done\.\nCHILD RESULT: /, 'and is in the message the parent reads');

      // Its run went to the other microVM (runner B, another session); the parent's stayed on A.
      const childRuns = all<{ id: string }>('SELECT id FROM p6_runs WHERE workflow_id = ?', child.id).map((r) => r.id);
      const childCalls = invocations.filter((i) => childRuns.some((id) => i.sessionId.startsWith(`${id}-`)));
      const parentCalls = invocations.filter((i) => i.sessionId.startsWith(`${t.runId}-`));
      assert.ok(childCalls.some((i) => i.mode === 'run'), `the child's run was invoked: ${JSON.stringify(invocations.slice(-6))}`);
      assert.deepEqual([...new Set(childCalls.map((i) => i.runner))], ['B'], 'the child ran on runner B');
      assert.deepEqual([...new Set(parentCalls.map((i) => i.runner))], ['A'], 'the parent ran on runner A');
      assert.ok(childCalls.every((c) => !parentCalls.some((p) => p.sessionId === c.sessionId)), 'in another session');
      const childSession = childCalls.find((i) => i.mode === 'run')!.sessionId;
      assert.ok(fs.existsSync(path.join(runners.B.workRoot, childSession, 'work')), 'runner B made the child\'s work folder');
      assert.ok(!fs.existsSync(path.join(runners.A.workRoot, childSession)), 'runner A did not');
    } finally {
      if (savedArn === undefined) delete process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN;
      else process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN = savedArn;
    }
    assert.equal(await idle(runners.B), 'Healthy', 'runner B is idle again');
    assert.equal(await idle(runners.A), 'Healthy', 'runner A is idle again');
  });

  describe('pull requests: repository changes at run end, and the finalize mode', () => {
    const PR_RUN = 'prtest';
    ownRuns.add(PR_RUN);
    const session = (): string => `${PR_RUN}-${generateId()}`;
    const runPayload = (name: string, finalizeCheck: boolean) => ({
      runId: `run-${generateId()}`, prompt: 'Make the change', maxTurns: 6,
      repos: [{ name, url: FAKE_REPO_URL }],
      ...(finalizeCheck ? { finalizeCheck: true } : {}),
    });
    const editedSession = session();

    it('a run that edited a cloned repository reports exactly one repo-changes event', { timeout: 200_000 }, async () => {
      api.setScript([
        { tool: 'Bash', input: { command: 'echo changed >> repos/edited/README.md', description: 'Edit the readme' } },
        { text: 'Done.' },
      ]);
      const events = await invokeRunner(editedSession, runPayload('edited', true));
      assert.ok(events.some((e) => e.type === 'result'), logs());
      const changes = events.filter((e) => e.type === 'repo-changes');
      assert.equal(changes.length, 1, JSON.stringify(events.map((e) => e.type)) + logs());
      assert.deepEqual(changes[0], { type: 'repo-changes', repo: 'edited', base: 'main', commits: 0, files: 1 });
      assert.ok(events.findIndex((e) => e.type === 'repo-changes') < events.findIndex((e) => e.type === 'result'), 'before the final result');
      assert.deepEqual(remoteBranches(), ['main'], 'a normal run pushes nothing');
    });

    it('a run that left the repository untouched reports nothing', { timeout: 200_000 }, async () => {
      api.setScript([{ text: 'Nothing to change.' }]);
      const events = await invokeRunner(session(), runPayload('untouched', true));
      assert.ok(events.some((e) => e.type === 'result'), logs());
      assert.equal(events.filter((e) => e.type === 'repo-changes').length, 0);
    });

    it('without finalizeCheck an edited repository is not reported', { timeout: 200_000 }, async () => {
      api.setScript([
        { tool: 'Bash', input: { command: 'echo changed >> repos/quiet/README.md', description: 'Edit the readme' } },
        { text: 'Done.' },
      ]);
      const events = await invokeRunner(session(), runPayload('quiet', false));
      assert.ok(events.some((e) => e.type === 'result'), logs());
      assert.equal(events.filter((e) => e.type === 'repo-changes').length, 0);
    });

    it('finalize pushes the changes as a new branch; the remote gets it and main is untouched', { timeout: 200_000 }, async () => {
      const mainBefore = execFileSync('git', ['--git-dir', bareRemote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim();
      const events = await invokeRunner(editedSession, {
        mode: 'finalize', repo: 'edited', base: 'main', branch: 'portal/RLP-12-fix-login', message: 'RLP-12: Fix login redirect',
        protectedBranches: ['main', 'master', 'release/*'], defaultBranch: 'main',
        identity: { name: 'Agent Portal', email: 'agent-portal@users.noreply.invalid' },
      });
      const pushed = events.filter((e) => e.type === 'repo-pushed');
      assert.equal(pushed.length, 1, JSON.stringify(events) + logs());
      assert.equal(pushed[0].error, undefined, String(pushed[0].error));
      assert.match(String(pushed[0].sha), /^[0-9a-f]{40}$/);
      assert.equal(pushed[0].branch, 'portal/RLP-12-fix-login');
      assert.ok(remoteBranches().includes('portal/RLP-12-fix-login'), remoteBranches().join(','));
      const remoteSha = execFileSync('git', ['--git-dir', bareRemote, 'rev-parse', 'portal/RLP-12-fix-login'], { encoding: 'utf8' }).trim();
      assert.equal(remoteSha, pushed[0].sha);
      assert.equal(execFileSync('git', ['--git-dir', bareRemote, 'rev-parse', 'main'], { encoding: 'utf8' }).trim(), mainBefore, 'main did not move');
      const subject = execFileSync('git', ['--git-dir', bareRemote, 'log', '-1', '--format=%s|%an', remoteSha], { encoding: 'utf8' }).trim();
      assert.equal(subject, 'RLP-12: Fix login redirect|Agent Portal');
      assert.equal(await idle(runners.A), 'Healthy');
    });

    it('finalize refuses a protected branch name and pushes nothing', { timeout: 200_000 }, async () => {
      const before = remoteBranches();
      for (const branch of ['main', 'release/2.0']) {
        const events = await invokeRunner(editedSession, {
          mode: 'finalize', repo: 'edited', base: 'main', branch, message: 'x',
          protectedBranches: ['master', 'release/*'], defaultBranch: 'main',
        });
        const pushed = events.filter((e) => e.type === 'repo-pushed');
        assert.equal(pushed.length, 1);
        assert.match(String(pushed[0].error), /protected branch/);
        assert.equal(pushed[0].sha, undefined);
      }
      assert.deepEqual(remoteBranches(), before);
    });

    it('finalize on a machine without the workspace reports that the saved files are gone', { timeout: 200_000 }, async () => {
      const events = await invokeRunner(`other-${generateId()}`, {
        mode: 'finalize', repo: 'edited', base: 'main', branch: 'portal/x', message: 'x', protectedBranches: [],
      });
      const pushed = events.filter((e) => e.type === 'repo-pushed');
      assert.equal(pushed.length, 1, JSON.stringify(events));
      assert.equal(pushed[0].error, "The session's saved files could not be restored, so nothing was pushed.");
      assert.equal(pushed[0].errorCode, 'no-workspace');
    });

    it('finalize rejects a malformed request', { timeout: 60_000 }, async () => {
      await assert.rejects(invokeRunner(session(), { mode: 'finalize', repo: '../x', base: 'main', branch: 'b', message: 'm' }), /HTTP 400/);
      await assert.rejects(invokeRunner(session(), { mode: 'finalize', repo: 'edited', base: 'main', branch: 'b', message: 'm', env: { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'core.sshCommand', GIT_CONFIG_VALUE_0: 'x' } }), /HTTP 400/);
    });
  });
});
