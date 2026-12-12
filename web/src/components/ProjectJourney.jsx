import { useEffect, useState } from 'react';
import { api } from '../lib/api.js';
import { href } from '../lib/router.js';
import { InboxItem } from '../pages/Inbox.jsx';
import { MergeProof } from './MergeProof.jsx';

const decisionTypes = new Set(['approval', 'question', 'push', 'blocked']);
const reviewStatus = { pending: 'Queued', running: 'Reviewing', done: 'Reviewed by agent', failed: 'Review failed' };
const imageType = /^image\/(png|jpeg|webp|gif)$/;

async function loadEvidence(workflowId) {
  const base = `/api/workflows/${encodeURIComponent(workflowId)}/output-files`;
  const { files } = await api.get(base);
  const manifests = files.filter((file) => file.name === 'verification.json' && file.run_id && file.size_bytes <= 32_768);
  return (await Promise.all(manifests.slice(0, 4).map(async (manifest) => {
    const preview = await api.get(`${base}/${encodeURIComponent(manifest.id)}/preview`);
    if (preview.type !== 'text' || preview.truncated) return null;
    let report;
    try {
      report = JSON.parse(preview.content);
    } catch {
      return null;
    }
    if (!report || !['PASS', 'FAIL', 'BLOCKED'].includes(report.verdict)
      || typeof report.expected !== 'string' || typeof report.observed !== 'string') return null;
    const directory = manifest.path.slice(0, manifest.path.lastIndexOf('/') + 1);
    const screenshot = typeof report.artifacts?.screenshot === 'string'
      && files.find((file) => file.run_id === manifest.run_id && imageType.test(file.mime_type)
        && file.path === directory + report.artifacts.screenshot);
    return {
      id: manifest.id, createdAt: manifest.created_at, workflowId,
      title: typeof report.title === 'string' ? report.title.slice(0, 160) : 'Browser verification',
      expected: report.expected.slice(0, 600), observed: report.observed.slice(0, 600),
      verdict: report.verdict,
      commit: typeof report.commit === 'string' && /^[a-f0-9]{40}$/i.test(report.commit) ? report.commit : null,
      screenshotUrl: screenshot ? `${base}/${encodeURIComponent(screenshot.id)}/download?inline=1` : null,
      reportUrl: `${base}/${encodeURIComponent(manifest.id)}/download`,
    };
  }))).filter(Boolean);
}

function SectionMessage({ state, empty }) {
  if (!state) return <p className="muted" role="status">Loading…</p>;
  return <p className={state.error ? 'error-note' : 'muted'}>{state.error || empty}</p>;
}

function githubRepoUrl(repo) {
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:)([\w.-]+)\/([\w.-]+?)\/?$/i.exec(repo?.url ?? '');
  return match ? `https://github.com/${encodeURIComponent(match[1])}/${encodeURIComponent(match[2].replace(/\.git$/i, ''))}` : null;
}

function mergeLabel(review) {
  if (!review.merged_at) return reviewStatus[review.status] || review.status;
  return ({ mcp: 'Merged via agent tool', agent: 'Merged by autonomous delivery', external: 'Merged outside the portal', portal: 'Merged in portal', api: 'Merged via API' }[review.merge_source] || 'Merged');
}

export function RecentPullRequests({ projects, refreshKey }) {
  const projectKey = JSON.stringify(projects.map(({ id, name }) => ({ id, name })));
  const [result, setResult] = useState(null);

  useEffect(() => {
    let current = true;
    const load = async (project) => {
      const base = `/api/projects/${encodeURIComponent(project.id)}`;
      const { reviews } = await api.get(`${base}/reviews?type=pr&view=pull-requests&limit=6`);
      if (!reviews.length) return [];
      const { repos } = await api.get(`${base}/repos`).catch(() => ({ repos: [] }));
      return reviews.map((review) => ({ project, review, repo: repos.find((repo) => repo.id === review.repo_id) }));
    };
    Promise.allSettled(JSON.parse(projectKey).map(load)).then((responses) => {
      if (!current) return;
      const rows = responses.flatMap((response) => response.status === 'fulfilled' ? response.value : [])
        .sort((a, b) => String(b.review.merged_at || b.review.created_at).localeCompare(String(a.review.merged_at || a.review.created_at)))
        .slice(0, 6);
      setResult({ projectKey, rows, incomplete: responses.some((response) => response.status === 'rejected') });
    });
    return () => { current = false; };
  }, [projectKey, refreshKey]);

  const visible = result?.projectKey === projectKey ? result : null;
  return (
    <section className="panel db-journey db-recent-prs" aria-labelledby="recent-pull-requests">
      <h2 id="recent-pull-requests">Recent pull requests</h2>
      {!visible && <p className="muted" role="status">Loading pull requests…</p>}
      {visible?.incomplete && <p className="muted" role="status">Pull requests are unavailable for some projects.</p>}
      {visible && !visible.incomplete && !visible.rows.length && <p className="muted">PRs appear here when a portal review is started.</p>}
      {visible?.rows.length > 0 && <ul>{visible.rows.map(({ project, review, repo }) => {
        const base = githubRepoUrl(repo);
        return <li className="db-journey-pr" key={`${project.id}:${review.id}`}>
          <div>
            <a href={href(project.id, 'reviews', 'code', review.id)}><strong>#{review.pr_number} · {review.head_ref}</strong></a>
            <p className="muted">{project.name} · {review.repo_name || 'Repository'}</p>
          </div>
          <div>
            <span className={`badge ${review.merged_at ? 'badge-ok' : 'badge-neutral'}`}>{mergeLabel(review)}</span>
            {base && <p><a href={`${base}/pull/${review.pr_number}`}>Open PR #{review.pr_number} on GitHub</a></p>}
            {base && review.merge_commit_sha && <p><a href={`${base}/commit/${encodeURIComponent(review.merge_commit_sha)}`}>Merge commit {review.merge_commit_sha.slice(0, 8)}</a></p>}
          </div>
          <MergeProof delivery={review.delivery} merged={review.merge_source === 'agent'} />
        </li>;
      })}</ul>}
    </section>
  );
}

function PullRequest({ review, repo, pipelineRuns, projectId }) {
  const base = githubRepoUrl(repo);
  const reviewedCommit = review.source_sha || (!review.merged_at ? review.head_commit_sha : null);
  const checks = pipelineRuns.filter((run) => reviewedCommit && run.head_sha === reviewedCommit
    && run.branch === review.head_ref);
  const merge = review.merged_at ? mergeLabel(review) : 'Merge not recorded';
  return (
    <li className="db-journey-pr">
      <div>
        <a href={href(projectId, 'reviews', 'code', review.id)}><strong>#{review.pr_number} · {review.head_ref}</strong></a>
        <p className="muted">{review.repo_name || 'Repository'} → {review.base_ref}</p>
        {review.summary && <p className="db-journey-summary">{review.summary}</p>}
        <p className="muted">{reviewStatus[review.status] || review.status} · {review.finding_count} findings
          {reviewedCommit && <> · <code>{reviewedCommit.slice(0, 8)}</code></>}
        </p>
        {review.verdict && review.status === 'done' && !review.merged_at && <p className="muted">{review.verdict.reason}</p>}
        <MergeProof delivery={review.delivery} merged={review.merge_source === 'agent'} />
      </div>
      <div>
        <span className={`badge ${review.merged_at ? 'badge-ok' : 'badge-neutral'}`}>{merge}</span>
        {review.merge_commit_sha && (
          <p>{base ? <a href={`${base}/commit/${encodeURIComponent(review.merge_commit_sha)}`}>Merge commit {review.merge_commit_sha.slice(0, 8)}</a>
            : <code>{review.merge_commit_sha.slice(0, 8)}</code>}</p>
        )}
        <p className="muted">{checks.length
          ? checks.map((run) => `${run.workflow_name} · ${run.status.replaceAll('_', ' ')}`).join(' / ')
          : 'No pipeline results for reviewed commit'}</p>
        {base && <p><a href={`${base}/pull/${review.pr_number}`}>Open PR #{review.pr_number} on GitHub</a> · <a href={`${base}/pull/${review.pr_number}/checks`}>GitHub checks</a></p>}
      </div>
    </li>
  );
}

export function ProjectJourney({ projectId, projectName, refreshKey }) {
  const [sections, setSections] = useState({});
  const [inboxRevision, setInboxRevision] = useState(0);

  useEffect(() => {
    let current = true;
    const base = `/api/projects/${encodeURIComponent(projectId)}`;
    const request = (section, promise) => promise.then(
      (data) => { if (current) setSections((old) => ({ ...old, [section]: { data } })); },
      () => { if (current) setSections((old) => ({ ...old, [section]: { error: 'Could not load. Refresh the dashboard to retry.' } })); },
    );
    request('git', api.get('/api/git-connections'));
    request('repos', api.get(`${base}/repos`));
    request('aws', api.get(`${base}/aws-accounts`));
    request('reviews', api.get(`${base}/reviews?type=pr&view=pull-requests&limit=6`));
    request('pipelines', api.get(`${base}/pipelines?all=1`));
    request('evidence', api.get(`${base}/workflows?limit=8`).then(async ({ workflows }) => {
      const evidence = await Promise.allSettled(workflows.map(({ id }) => loadEvidence(id)));
      return {
        reports: evidence.flatMap((result) => result.status === 'fulfilled' ? result.value : [])
          .sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))).slice(0, 6),
        incomplete: evidence.some((result) => result.status === 'rejected'),
      };
    }));
    return () => { current = false; };
  }, [projectId, refreshKey]);

  useEffect(() => {
    let current = true;
    api.get(`/api/inbox?projectId=${encodeURIComponent(projectId)}&limit=50`).then(
      (data) => { if (current) setSections((old) => ({ ...old, inbox: { data } })); },
      () => { if (current) setSections((old) => ({ ...old, inbox: { error: 'Could not load project decisions.' } })); },
    );
    return () => { current = false; };
  }, [projectId, refreshKey, inboxRevision]);

  const repos = sections.repos?.data?.repos ?? [];
  const ready = repos.filter((repo) => repo.status === 'ready');
  const branches = [...new Set(ready.map((repo) => repo.default_branch).filter(Boolean))];
  const reviews = sections.reviews?.data?.reviews ?? [];
  const decisions = (sections.inbox?.data?.items ?? []).filter((item) => !item.resolved && decisionTypes.has(item.type));
  const reports = sections.evidence?.data?.reports ?? [];
  const pipelines = sections.pipelines?.data?.repos ?? [];
  const gitConnected = sections.git?.data?.connections?.some((connection) => connection.provider === 'github');
  const awsAccounts = sections.aws?.data?.accounts ?? [];
  const readiness = [
    ['GitHub connection', sections.git, gitConnected ? 'Connected' : 'Connect GitHub', '#/connect/git', gitConnected],
    ['Repository & target branch', sections.repos, branches.length ? branches.join(', ') : ready.length ? 'Branch not recorded' : 'Add or sync a repository', href(projectId, 'workspaces', 'repositories'), branches.length > 0],
    ['PR reviews', sections.reviews, reviews.some((review) => review.status === 'done') ? 'First review complete' : reviews.length ? 'Review started' : 'Start first review', href(projectId, 'reviews', 'code'), reviews.some((review) => review.status === 'done')],
    ['AWS environment', sections.aws, awsAccounts.length ? `${awsAccounts.length} linked` : 'Link AWS if needed', href(projectId, 'workspaces', 'aws'), awsAccounts.length > 0],
  ];
  const setupFirst = !decisions.length && Boolean(sections.repos?.data) && (!ready.length || !gitConnected);

  return (
    <section className="db-journey" aria-label="Project dashboard">
      <h2>{projectName || 'Project overview'}</h2>
      <div className={`db-journey-grid${setupFirst ? ' db-journey-setup-first' : ''}`}>
        <section className={`panel db-journey-readiness${setupFirst ? ' db-journey-priority' : ''}`} aria-labelledby="db-journey-readiness">
          <h3 id="db-journey-readiness">Project readiness</h3>
          <ul>{readiness.map(([label, state, status, link, done]) => (
            <li key={label}>
              <span>{label}</span>
              <a href={link} className={done ? 'muted' : undefined}>{state?.error ? 'Check setup' : state ? status : 'Loading…'}</a>
            </li>
          ))}</ul>
        </section>
        <section className={`panel db-journey-decisions${decisions.length ? ' db-journey-priority' : ''}`} aria-labelledby="db-journey-decisions">
          <h3 id="db-journey-decisions">Needs your decision</h3>
          {decisions.length ? (
            <>
              {decisions.slice(0, 2).map((item) => <InboxItem key={item.id} item={item} onResolved={() => setInboxRevision((n) => n + 1)} />)}
              <a href="#/inbox">Open Inbox</a>
            </>
          ) : <SectionMessage state={sections.inbox} empty="No decisions in the latest project Inbox items." />}
        </section>
        <section className="panel db-journey-reviews" aria-labelledby="db-journey-reviews">
          <header><h3 id="db-journey-reviews">Pull requests</h3><a href={href(projectId, 'reviews', 'code')}>Open reviews</a></header>
          {reviews.length ? <ul>{reviews.map((review) => <PullRequest key={review.id} review={review} projectId={projectId}
            repo={repos.find((repo) => repo.id === review.repo_id)}
            pipelineRuns={pipelines.find((repo) => repo.repoId === review.repo_id)?.runs ?? []} />)}</ul>
            : <SectionMessage state={sections.reviews} empty="PRs appear here when a portal review is started." />}
          {sections.pipelines?.error && <p className="muted">Pipeline results are unavailable.</p>}
        </section>
        <section className="panel db-journey-evidence" aria-labelledby="db-journey-evidence">
          <header><h3 id="db-journey-evidence">Verified work</h3><a href={href(projectId, 'setup', 'checklists')}>Open checklists</a></header>
          {reports.length ? <ul>{reports.map((report) => (
            <li key={report.id} className="db-journey-proof">
              <details>
                <summary><strong>{report.title}</strong> · {report.verdict} · {report.commit ? <code>{report.commit.slice(0, 8)}</code> : 'Commit not recorded'}</summary>
                <p>Expected · {report.expected}</p><p>Observed · {report.observed}</p>
                {report.screenshotUrl && <a href={report.screenshotUrl} target="_blank" rel="noreferrer">
                  <img src={report.screenshotUrl} loading="lazy" alt={`Screenshot for ${report.title}`} />
                </a>}
                <p><a href={report.reportUrl}>Download report</a> · <a href={href(projectId, 'sessions', report.workflowId)}>Open session</a></p>
              </details>
            </li>
          ))}</ul> : <SectionMessage state={sections.evidence} empty="No verification reports in recent sessions." />}
          {sections.evidence?.data?.incomplete && <p className="muted">Some session evidence could not be loaded.</p>}
        </section>
      </div>
    </section>
  );
}
