import { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { ProjectPage } from '../../components/ProjectPage.jsx';
import { SetupSteps } from '../../components/SetupSteps.jsx';

// ── Overview tab ──────────────────────────────────────────────────────────────

function Overview({ projectId, repos, members, setupSteps }) {
  const [settings, setSettings] = useState(null);

  useEffect(() => {
    api.get('/api/settings').then((s) => {
      setSettings(s);
    }).catch(() => {});
  }, []);

  const providerMode = settings?.provider?.mode;
  const isSsoAuth    = providerMode === 'bedrock' && settings?.provider?.bedrockAuth === 'sso';
  const hasProvider  = Boolean(providerMode && providerMode !== 'demo' && (!isSsoAuth || settings?.provider?.sso?.signedIn));
  const hasRepo      = repos?.some((r) => r.status === 'ready');
  const hasMember    = (members?.length ?? 0) > 1; // more than just the owner

  const linkStyle = { color: 'var(--link, var(--accent))' };
  const base = `#/p/${encodeURIComponent(projectId)}/settings`;

  const checks = [
    {
      label: 'Model provider configured',
      ok: hasProvider,
      fix: <a href="#/settings" style={linkStyle}>Settings › Provider</a>,
    },
    {
      label: 'At least one repository cloned and ready',
      ok: hasRepo,
      fix: <a href={`${base}/repositories`} style={linkStyle}>Repositories</a>,
    },
    {
      label: 'At least one team member added',
      ok: hasMember,
      fix: <a href={`${base}/team`} style={linkStyle}>Team and permissions</a>,
    },
  ];

  return (
    <div className="stack">
      <section aria-labelledby="setup-overview-steps">
        <h2 id="setup-overview-steps">Project setup</h2>
        <SetupSteps steps={setupSteps ?? []} />
      </section>
      <h2>Before agents can run</h2>
      <ul className="checklist">
        {checks.map((c) => (
          <li key={c.label} className={`checklist-item ${c.ok ? 'ok' : 'pending'}`}>
            <span className="checklist-icon" aria-hidden="true">{c.ok ? '✓' : '○'}</span>
            <span>{c.label}</span>
            {!c.ok && (
              <span className="muted small">
                {' '}— not yet{c.fix ? <> · {c.fix}</> : ''}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

/**
 * The project's Overview: the setup steps and what agents still need.
 * @param {{ projectId: string, user: object, setupSteps?: object[] }} props
 */
export function ProjectHub({ projectId, user, setupSteps }) {
  return (
    <ProjectPage projectId={projectId} user={user} title="Setup">
      {({ repos, members }) => <Overview projectId={projectId} repos={repos} members={members} setupSteps={setupSteps} />}
    </ProjectPage>
  );
}

export default ProjectHub;
