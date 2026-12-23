import { href } from './router.js';

/**
 * Turn the responses of the existing endpoints into the seven setup steps.
 * @param {string | null} projectId
 * @param {Record<string, { data?: any, error?: any } | undefined>} sections
 */
export function setupSteps(projectId, sections) {
  const s = sections || {};
  const repos = s.repos?.data?.repos ?? [];
  const ready = repos.filter((r) => r.status === 'ready');
  const branches = [...new Set(ready.map((r) => r.default_branch).filter(Boolean))];
  const reviews = s.reviews?.data?.reviews ?? [];
  const reviewed = reviews.some((r) => r.status === 'done');
  const accounts = s.aws?.data?.accounts ?? [];
  const members = s.members?.data?.members ?? [];
  const settings = s.pipelineSettings?.data?.settings;
  const chat = s.pipelineSettings?.data?.chat;
  const alertGap = !settings?.deploy_workflows?.length ? 'No deploy workflows selected'
    : !chat?.hint ? 'No chat webhook set'
    : chat.status?.lastError === null ? null
    : chat.status?.lastError ? 'Last alert failed' : 'Alert status unknown';
  // git connections are per user, so a repo someone else connected (or a non-GitHub host) counts too
  const ownGit = Boolean(s.git?.data?.connections?.some((c) => c.provider === 'github'));
  const gitAccess = ownGit || ready.some((r) => r.provider !== 'github' || r.connection_id);
  // without an own connection, only the repositories can tell whether someone else's covers the project
  const gitFrom = !ownGit && s.git?.data && !s.repos?.data ? s.repos : s.git;
  const reviewedChecklist = Boolean(s.checklists?.data?.checklist?.items?.some((i) => i.reviewedAt));

  const step = (id, label, optional, key, done, doneText, openText, action, link, from = s) => {
    const sec = from[key];
    const state = sec && 'error' in sec ? 'check' : !sec ? 'loading' : done ? 'done' : 'open';
    const status = state === 'check' ? 'Check setup' : state === 'loading' ? 'Loading…' : done ? doneText : openText;
    return { id, key, label, optional, state, status, action, href: link };
  };
  return [
    step('github', 'Git access', false, 'git', gitAccess, 'Connected', 'Connect your git host', 'connect your git host', '#/connect/git', { git: gitFrom }),
    step('repository', 'Repository & target branch', false, 'repos', ready.length > 0,
      branches.length ? branches.join(', ') : 'Branch not recorded',
      'Add or sync a repository', 'add a repository', href(projectId, 'settings', 'repositories')),
    step('team', 'Team members', false, 'members', members.length > 1, `${members.length} members`,
      'Invite your team', 'invite your team', href(projectId, 'settings', 'team')),
    step('aws', 'AWS environment', true, 'aws', accounts.length > 0, `${accounts.length} linked`,
      'Link AWS if needed', 'link AWS', href(projectId, 'settings', 'aws')),
    step('alerts', 'Pipeline alerts', false, 'pipelineSettings', !alertGap, 'Set', alertGap ?? '',
      'add pipeline alerts', href(projectId, 'settings', 'alerts')),
    step('checklist', 'Readiness checklist', false, 'checklists', reviewedChecklist, 'Reviewed',
      'Review checklist', 'review the readiness checklist', href(projectId, 'readiness')),
    step('review', 'First PR review', false, 'reviews', reviewed, 'First review complete',
      reviews.length ? 'Review started' : 'Start first review', 'run a first PR review', href(projectId, 'reviews', 'code')),
  ];
}

/** @param {ReturnType<typeof setupSteps>} steps */
export function setupProgress(steps) {
  const required = steps.filter((x) => !x.optional);
  return {
    done: steps.filter((x) => x.state === 'done').length,
    total: steps.length,
    requiredOpen: required.filter((x) => x.state !== 'done').length,
    next: required.find((x) => x.state !== 'done') ?? null,
    loading: steps.some((x) => x.state === 'loading'),
  };
}

/** What the last scan knows about one repository (`checklist.analysis` of its id). Claims nothing the scan did not check. */
export function repoChecks(analysis) {
  if (!analysis) return 'Not scanned yet';
  const findings = Object.values(analysis.findings ?? {});
  const missing = findings.filter((f) => f.state === 'missing').length;
  if (missing) return `${missing} missing`;
  if (analysis.status !== 'ready') return 'Not checked here';
  return findings.length && !analysis.warnings?.length ? 'Nothing missing' : 'Not fully checked';
}
