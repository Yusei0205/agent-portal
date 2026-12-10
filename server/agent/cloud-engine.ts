/**
 * Cloud-run helpers: which engines run on AgentCore, and which AWS keys a session's cloud run gets.
 */
import { projectAwsEnv } from '../project-aws.ts';
import type { WorkflowRecord } from '../repositories/sessions.ts';

/**
 * True when the engine runs in a separate AgentCore runner (Kiro / Claude / Codex / Cursor with a runtime ARN set).
 * Reads the environment at call time.
 */
export function runsOnAgentCore(engine: string): boolean {
  return (engine === 'kiro' && Boolean(process.env.PORTAL_KIRO_AGENTCORE_RUNTIME_ARN))
    || (engine === 'claude-code' && Boolean(process.env.PORTAL_CLAUDE_AGENTCORE_RUNTIME_ARN))
    || (engine === 'codex' && Boolean(process.env.PORTAL_CODEX_AGENTCORE_RUNTIME_ARN))
    || (engine === 'cursor' && Boolean(process.env.PORTAL_CURSOR_AGENTCORE_RUNTIME_ARN));
}

/**
 * True when a cloud run of the engine passes the project's AWS keys to the agent's shell: Claude and Kiro on AgentCore.
 * The Codex and Cursor runners take no AWS keys, so an agent there would read the runner's own role instead of the
 * project's account: the AWS account must not be offered or promised to those engines.
 */
export function forwardsProjectAwsKeys(engine: string): boolean {
  return (engine === 'claude-code' || engine === 'kiro') && runsOnAgentCore(engine);
}

/**
 * True when a cloud run of the session must not be able to act as the runner container's own AWS role: the session was
 * started without AWS access (aws_access 'none') and the engine is Claude or Kiro on AgentCore. The run's payload then
 * carries `noRunnerRole: true` (sent only then, so a 'project' session's payload is unchanged for any runner image).
 */
export function dropsRunnerRole(engine: string, wf: { aws_access?: 'project' | 'none' }): boolean {
  return wf.aws_access === 'none' && forwardsProjectAwsKeys(engine);
}

/** The AWS_* variables a session's cloud run gets: none when the session was started without AWS access. */
export async function awsEnvForWorkflow(
  wf: Pick<WorkflowRecord, 'project_id'> & { aws_access?: 'project' | 'none' },
): Promise<Record<string, string> | null> {
  if (wf.aws_access === 'none') return null;
  return projectAwsEnv(wf.project_id);
}
