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

/** The AWS_* variables a session's cloud run gets: none when the session was started without AWS access. */
export async function awsEnvForWorkflow(
  wf: Pick<WorkflowRecord, 'project_id'> & { aws_access?: 'project' | 'none' },
): Promise<Record<string, string> | null> {
  if (wf.aws_access === 'none') return null;
  return projectAwsEnv(wf.project_id);
}
