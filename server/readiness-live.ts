import type { Finding } from './readiness-rules.ts';
import { getPipelineSettings } from './pipelines/settings.ts';
import { getChatTarget, chatStatus } from './pipelines/chat.ts';

/** Project-level check, read live (never stored): are failed deploys wired to alert someone? */
export async function alertFinding(projectId: string): Promise<Finding> {
  const settings = await getPipelineSettings(projectId);
  const [target, status] = await Promise.all([getChatTarget(projectId), chatStatus(projectId)]);
  const gap = settings.deploy_workflows.length === 0 ? 'No deploy workflows selected'
    : !target ? 'No chat webhook set'
    : status.lastError !== null ? `Last alert failed: ${status.lastError}` : null;
  const detail = gap ?? 'Deploy workflows are selected and the chat webhook works.';
  return { state: gap ? 'missing' : 'found', detail, evidence: [], fixGoal: `Set up pipeline alerts for this project: ${detail}` };
}
