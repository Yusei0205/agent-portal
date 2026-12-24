/**
 * Credential scrubbing for agent shell commands.
 *
 * Pure module: no DB, HTTP, or portal-specific imports.
 *
 * AgentCore reuse: call scrubEnvForShell(env) inside the AgentCore microVM's
 * shell-tool wrapper before exec'ing any agent-requested command. This prevents
 * ANTHROPIC_API_KEY, AWS credential vars, portal secrets, and any other
 * *_SECRET / *_TOKEN / *_KEY var the portal set from leaking into agent shell
 * commands, even when the Claude Code sandbox is not active (Linux arm64 without
 * bubblewrap+socat). shouldScrubSdkEnv() governs whether CLAUDE_CODE_SUBPROCESS_ENV_SCRUB
 * is injected; that env var is only safe on Windows (it activates sandbox mode on Linux).
 *
 * In AgentCore you do not set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB — instead call
 * scrubEnvForShell() explicitly on every shell invocation.
 */

// ── Credential denylist ────────────────────────────────────────────────────────

/**
 * Exact variable names that must never reach agent shell commands.
 * These are model-provider and portal credentials.
 */
const DENYLIST_EXACT = new Set([
  'ANTHROPIC_API_KEY',
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'PORTAL_SECRET_KEY',
  'PORTAL_RUN_TOKEN',
  'PORTAL_API_TOKEN',
  'GITHUB_TOKEN',           // scrubbed unless a push step explicitly re-injects it
  'KIRO_API_KEY',
  'CURSOR_API_KEY',
  'CURSOR_AUTH_TOKEN',
  'LITELLM_API_KEY',
  'OPENAI_API_KEY',
  'GOOGLE_API_KEY',
  'COHERE_API_KEY',
]);

/**
 * Name patterns that identify credential variables (case-insensitive): any name with PASSWORD, PASSWD, SECRET, TOKEN
 * (not the TOKENS of a size limit such as MAX_THINKING_TOKENS), CREDENTIAL or ASKPASS in it, names ending in _KEY, the
 * SSH agent, the editor's Git sign-in and the database address.
 */
const DENYLIST_PATTERN: RegExp[] = [
  /PASSWORD|PASSWD|SECRET|TOKEN(?!S)|CREDENTIAL|ASKPASS/i,
  /_KEY$/i,
  /^SSH_AUTH_SOCK$|^VSCODE_GIT_|^DATABASE_URL$/i,
];

/** Names the patterns catch that hold no secret: a path or an address the AWS SDK or Claude Code needs. */
const NOT_SECRET = new Set([
  'AWS_SHARED_CREDENTIALS_FILE',
  'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'CLAUDE_CODE_CLIENT_KEY', // the path of a client certificate's key file
]);

/** An address that carries a user name and password, e.g. a proxy or database URL. */
const URL_WITH_PASSWORD = /^[a-z][a-z0-9+.-]*:\/\/[^\s/?#@]*:[^\s/?#@]*@/i;

// ── Public API ─────────────────────────────────────────────────────────────────

/**
 * Return a copy of `env` with all credential variables removed.
 *
 * Uses a combined denylist: exact names and name patterns (above), plus any value that is an address with a password.
 * Everything else (PATH, HOME, USER, NODE_*, etc.) passes through.
 *
 * This is the function to call in AgentCore shell-tool wrappers and in any
 * local runner path where CLAUDE_CODE_SUBPROCESS_ENV_SCRUB is not in effect.
 */
export function scrubEnvForShell(
  env: NodeJS.ProcessEnv | Record<string, string | undefined>,
): Record<string, string> {
  const result: Record<string, string> = {};
  for (const [k, v] of Object.entries(env)) {
    if (v === undefined) continue;
    if (isDeniedVar(k) || URL_WITH_PASSWORD.test(v)) continue;
    result[k] = v;
  }
  return result;
}

/**
 * Returns true if the variable name matches the denylist.
 * Exported for unit testing.
 */
export function isDeniedVar(name: string): boolean {
  if (DENYLIST_EXACT.has(name)) return true;
  return !NOT_SECRET.has(name) && DENYLIST_PATTERN.some((r) => r.test(name));
}

/**
 * The environment of an engine started on this machine for a person: the portal's own environment without its secrets,
 * then the run's own settings and sign-in (`runEnv`, from resolveCredentialEnv). When the run brings no sign-in of its
 * own, the one this machine was started with for that engine is kept, so a portal signed in that way keeps working.
 */
export function engineEnv(
  engine: 'claude-code' | 'kiro' | 'cursor',
  runEnv: Record<string, string> = {},
  processEnv: Record<string, string | undefined> = process.env,
): Record<string, string> {
  let keep: readonly string[] = [];
  if (engine === 'claude-code' && !runEnv.ANTHROPIC_API_KEY && !runEnv.CLAUDE_CODE_OAUTH_TOKEN) {
    if (!(runEnv.CLAUDE_CODE_USE_BEDROCK || processEnv.CLAUDE_CODE_USE_BEDROCK)) {
      keep = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN'];
    } else if (!runEnv.AWS_ACCESS_KEY_ID && !runEnv.AWS_PROFILE && !runEnv.AWS_BEARER_TOKEN_BEDROCK) {
      keep = RUNNER_ROLE_VARS; // Bedrock with this machine's own AWS sign-in
    }
  } else if (engine === 'kiro' && !runEnv.KIRO_API_KEY && !runEnv._PORTAL_IDC_TOKEN) {
    keep = ['KIRO_API_KEY'];
  } else if (engine === 'cursor' && !runEnv.CURSOR_API_KEY && !runEnv.CURSOR_AUTH_TOKEN) {
    keep = ['CURSOR_API_KEY', 'CURSOR_AUTH_TOKEN'];
  }
  const env = scrubEnvForShell(processEnv);
  for (const k of keep) if (processEnv[k] !== undefined) env[k] = processEnv[k]!;
  return { ...env, ...runEnv };
}

/**
 * Whether to inject CLAUDE_CODE_SUBPROCESS_ENV_SCRUB=1 into the Claude Code SDK
 * process environment.
 *
 * On Windows this env var only hides the variables from subprocesses — safe.
 * On Linux/macOS it also activates Claude Code's sandbox mode, which requires
 * bubblewrap + socat; without them every shell command fails with "Sandbox is
 * required but failed to initialize". Therefore it is off by default on Linux/macOS.
 *
 * AgentCore (Linux arm64): do NOT set CLAUDE_CODE_SUBPROCESS_ENV_SCRUB. Instead,
 * call scrubEnvForShell() explicitly on each shell tool invocation.
 *
 * PORTAL_AGENT_ENV_SCRUB=1 overrides to on; =0 overrides to off.
 */
export function shouldScrubSdkEnv(): boolean {
  const v = process.env.PORTAL_AGENT_ENV_SCRUB;
  if (v === '1') return true;
  if (v === '0') return false;
  return process.platform === 'win32';
}

// ── The cloud runner's own AWS role ───────────────────────────────────────────

/**
 * Every variable through which an AWS SDK or the AWS CLI finds an identity: keys, the runner's own role (its container
 * credentials endpoint), a web identity, a profile or a credentials file. A session started without AWS access
 * (aws_access 'none') must not act as the cloud runner's execution role, so the runners take these out of the agent's
 * environment (removeRunnerRole) and agent-runner's shell wrappers (agent-runner/src/no-aws-role-shell.sh and
 * agent-runner/src/no-aws-role/bash) unset the same list; a test keeps them equal.
 */
export const RUNNER_ROLE_VARS: readonly string[] = [
  'AWS_ACCESS_KEY_ID',
  'AWS_SECRET_ACCESS_KEY',
  'AWS_SESSION_TOKEN',
  'AWS_SECURITY_TOKEN',
  'AWS_BEARER_TOKEN_BEDROCK',
  'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
  'AWS_CONTAINER_CREDENTIALS_FULL_URI',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN',
  'AWS_CONTAINER_AUTHORIZATION_TOKEN_FILE',
  'AWS_WEB_IDENTITY_TOKEN_FILE',
  'AWS_ROLE_ARN',
  'AWS_ROLE_SESSION_NAME',
  'AWS_PROFILE',
  'AWS_DEFAULT_PROFILE',
  'AWS_CONFIG_FILE',
  'AWS_SHARED_CREDENTIALS_FILE',
];

/**
 * Takes every RUNNER_ROLE_VARS variable out of `env` (in place) and turns off the instance metadata fallback
 * (AWS_EC2_METADATA_DISABLED=true), so an AWS SDK or CLI started with it finds no credentials. Returns `env`.
 */
export function removeRunnerRole(env: Record<string, string>): Record<string, string> {
  for (const k of RUNNER_ROLE_VARS) delete env[k];
  env.AWS_EC2_METADATA_DISABLED = 'true';
  return env;
}

/**
 * Prefix of the variables that carry the project's AWS keys to agent-runner's shell wrappers on a Bedrock path
 * (PORTAL_SHELL_AWS_ACCESS_KEY_ID …); the wrappers export them as AWS_*. Keep equal to no-aws-role-shell.sh and
 * no-aws-role/bash (test/runner-aws-role.test.ts runs them).
 */
export const SHELL_AWS_PREFIX = 'PORTAL_SHELL_';

/** What the AWS part of the Claude Code env in agent-runner depends on (fields of the run's payload). */
export interface ClaudeRunnerAwsInputs {
  /** The person's Anthropic credential: Claude Code then needs no AWS identity of its own. */
  auth?: unknown;
  /** The person's own AWS access for Bedrock (used instead of the runner's role). */
  bedrockEnv?: Record<string, string>;
  /**
   * The project's AWS account for the agent's shell. With an Anthropic credential it replaces the role in Claude Code's
   * env; on a Bedrock path (no Anthropic credential) only the agent's shells get it, through the shell wrappers.
   */
  awsEnv?: Record<string, string>;
  /** The session runs without AWS access: the agent must not act as the runner's role. */
  noRunnerRole?: boolean;
}

/**
 * The AWS variables of the env agent-runner gives Claude Code (and so, unless a shell wrapper says otherwise, every
 * shell the agent runs). `sdkEnv` is the scrubbed env (credential-looking variables already removed); `processEnv` is
 * the runner's own environment. Returns a new object.
 *
 * - Claude Code on Bedrock through the runner's role: the role's variables are put back so the model calls work.
 * - The person's own Bedrock access (bedrockEnv): the role is taken out and their keys are used.
 * - An Anthropic credential with the project's AWS account (awsEnv): the role is taken out, the project's keys are
 *   given to the agent.
 * - The project's AWS account on a Bedrock path (awsEnv without an Anthropic credential): Claude Code keeps its model
 *   credential (the runner's role, or the person's Bedrock keys), and the project's keys go in as PORTAL_SHELL_AWS_*
 *   (SHELL_AWS_PREFIX), which no AWS SDK reads, so Claude Code's model calls are not made with them. Every shell Claude
 *   Code starts goes through the same wrappers as below, which take the model credential out and export the project's
 *   keys as AWS_* (and the region, when the account has one).
 * - noRunnerRole (the session has no AWS access): with an Anthropic credential or bedrockEnv Claude Code does not
 *   need the role, so it is taken out and the metadata fallback is turned off. On the machine-role Bedrock path Claude
 *   Code needs the role for its model calls, so it stays in Claude Code's own env. In every case every shell Claude
 *   Code starts (the shell snapshot, which sources ~/.bashrc in the agent-writable HOME, its env probe, each Bash
 *   command's outer shell) is `wrappers.shell` (CLAUDE_CODE_SHELL), and each Bash command and stdio MCP server also
 *   goes through `wrappers.prefix` (CLAUDE_CODE_SHELL_PREFIX): both start bash without any of these variables (the
 *   person's Bedrock keys included) and with the metadata fallback off. Claude Code's own process still holds what it
 *   needs, readable from a child through /proc (see FR-COST-2).
 */
export function claudeRunnerAwsEnv(
  sdkEnv: Record<string, string>,
  processEnv: Record<string, string | undefined>,
  p: ClaudeRunnerAwsInputs,
  wrappers: { prefix: string; shell: string },
): Record<string, string> {
  const env = { ...sdkEnv };
  // The runner's own credential chain, needed by Claude Code itself on the Bedrock path. (Harmless with an Anthropic
  // credential: the SDK ignores them.) In AgentCore production these are typically the container credentials
  // variables; in local testing explicit keys set via --env-file.
  const credVarsToRestore = ['AWS_ACCESS_KEY_ID', 'AWS_SECRET_ACCESS_KEY', 'AWS_SESSION_TOKEN', 'AWS_BEARER_TOKEN_BEDROCK'];
  const credChainVars = [
    'AWS_CONTAINER_CREDENTIALS_RELATIVE_URI',
    'AWS_CONTAINER_CREDENTIALS_FULL_URI',
    'AWS_WEB_IDENTITY_TOKEN_FILE',
    'AWS_ROLE_ARN',
    'AWS_ROLE_SESSION_NAME',
    'AWS_PROFILE',
    'AWS_CONFIG_FILE',
    'AWS_SHARED_CREDENTIALS_FILE',
  ];
  for (const k of [...credVarsToRestore, ...credChainVars]) {
    const v = processEnv[k];
    if (v !== undefined) env[k] = v;
  }

  // The person's own AWS access for Bedrock (pasted keys or an assumed role): the machine's role is taken out so the
  // model calls are made, and billed, as that account.
  if (p.bedrockEnv && !p.auth) {
    for (const k of [...credVarsToRestore, ...credChainVars]) delete env[k];
    Object.assign(env, p.bedrockEnv);
  }

  // The project's AWS account for the agent's shell. With an Anthropic credential the machine's own role is not
  // needed (it only serves Bedrock), so it is taken out and the agent can only act as the account it was given.
  if (p.awsEnv && p.auth) {
    for (const k of [...credVarsToRestore, ...credChainVars]) delete env[k];
    Object.assign(env, p.awsEnv);
  }

  // Never together with noRunnerRole (the portal sends one or the other); if both came, the session gets no AWS keys.
  const shellOnlyKeys = Boolean(p.awsEnv && !p.auth && !p.noRunnerRole);
  if (shellOnlyKeys) for (const [k, v] of Object.entries(p.awsEnv!)) env[SHELL_AWS_PREFIX + k] = v;

  if (p.noRunnerRole || shellOnlyKeys) {
    env.CLAUDE_CODE_SHELL = wrappers.shell;
    env.CLAUDE_CODE_SHELL_PREFIX = wrappers.prefix;
  }
  if (p.noRunnerRole) {
    if (p.auth) removeRunnerRole(env);
    else if (p.bedrockEnv) {
      // The role is already out (above); the person's keys stay for Claude Code's model calls.
      for (const k of RUNNER_ROLE_VARS) if (!(k in p.bedrockEnv)) delete env[k];
      env.AWS_EC2_METADATA_DISABLED = 'true';
    }
  }
  return env;
}

/**
 * The AWS variables of kiro-cli's environment in kiro-runner (in place; `childEnv` is the scrubbed env). Returns it.
 *
 * - The project's AWS account (awsEnv): the machine's own role credentials are taken out so the agent can only act
 *   as the account it was given.
 * - noRunnerRole (the session has no AWS access): every RUNNER_ROLE_VARS variable is taken out and the instance
 *   metadata fallback is turned off, so the agent's shell finds no AWS credentials.
 */
export function kiroRunnerAwsEnv(
  childEnv: Record<string, string>,
  p: { awsEnv?: Record<string, string>; noRunnerRole?: boolean },
): Record<string, string> {
  if (p.awsEnv) {
    for (const k of ['AWS_CONTAINER_CREDENTIALS_RELATIVE_URI', 'AWS_CONTAINER_CREDENTIALS_FULL_URI', 'AWS_CONTAINER_AUTHORIZATION_TOKEN', 'AWS_PROFILE', 'AWS_SESSION_TOKEN']) delete childEnv[k];
    Object.assign(childEnv, p.awsEnv);
  }
  if (p.noRunnerRole) removeRunnerRole(childEnv);
  return childEnv;
}
