import { useEffect, useState } from 'react';
import { api } from '../../lib/api.js';
import { Icon } from '../../components/Icon.jsx';
import { PageHeader } from '../../components/PageHeader.jsx';
import { ProjectPage } from '../../components/ProjectPage.jsx';
import { ModelPicker } from '../sessions/NewSessionDialog.jsx';
import { ProjectAws } from '../ProjectAws.jsx';
import { AlertSettings } from './Pipelines.jsx';
import { Repositories } from './Repositories.jsx';
import { Team } from './Team.jsx';

// ── Pull requests ─────────────────────────────────────────────────────────────

function PullRequests({ projectId, canEdit, toast }) {
  const [settings, setSettings] = useState(null);
  const [error, setError] = useState(null);
  const [busy, setBusy] = useState(false);
  const [newBranch, setNewBranch] = useState('');
  const [repos, setRepos] = useState([]);
  const [ciRepo, setCiRepo] = useState('');
  const [ciPr, setCiPr] = useState(null);

  useEffect(() => {
    let live = true;
    api.get(`/api/projects/${projectId}/pull-request-settings`)
      .then((r) => { if (live) setSettings(r); })
      .catch((e) => { if (live) setError(e.message || 'Could not load the pull request settings'); });
    return () => { live = false; };
  }, [projectId]);

  useEffect(() => {
    let live = true;
    api.get(`/api/projects/${projectId}/repos`).then((r) => { if (live) setRepos((r.repos || []).filter((x) => /github\.com/i.test(x.url || ''))); }).catch(() => {});
    return () => { live = false; };
  }, [projectId]);

  const addCi = async () => {
    setBusy(true); setCiPr(null);
    try { setCiPr(await api.post(`/api/projects/${projectId}/pull-request-settings/ci-workflow`, { repoId: ciRepo })); }
    catch (err) { toast(err.message || 'Could not open the pull request', 'error'); }
    finally { setBusy(false); }
  };

  const save = async (patch) => {
    setBusy(true);
    try {
      setSettings(await api.put(`/api/projects/${projectId}/pull-request-settings`, patch));
      return true;
    } catch (err) {
      toast(err.message || 'Failed to save the pull request settings', 'error');
      return false;
    } finally {
      setBusy(false);
    }
  };

  const addBranch = async () => {
    const name = newBranch.trim();
    if (!name) return;
    if (await save({ protectedBranches: [...settings.protectedBranches, name] })) setNewBranch('');
  };

  if (error) return <div className="error-note" role="alert">{error}</div>;
  if (!settings) return <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>;

  return (
    <div className="stack" role="group" aria-label="Pull requests">
      <label className="checkbox-label">
        <input
          type="checkbox"
          checked={settings.openPullRequests}
          disabled={!canEdit || busy}
          onChange={(e) => save({ openPullRequests: e.target.checked })}
        />
        Open a pull request when a session fixes code
      </label>
      <label className="check-label"><input type="checkbox" checked={Boolean(settings.reviewAllSessions)} disabled={!canEdit || busy}
        onChange={(event) => save({ reviewAllSessions: event.target.checked })} />
        Include coding sessions without a Jira ticket: create a PR and start its review when work finishes
      </label>
      <p className="muted small">Merge is an explicit action in Reviews unless the session’s creator enables autonomous delivery for that session.</p>

      <div>
        <h2>Repositories without CI</h2>
        <label className="check-label"><input type="checkbox" checked={Boolean(settings.mergeWithoutCi)} disabled={!canEdit || busy}
          onChange={(event) => save({ mergeWithoutCi: event.target.checked })} />
          Merge on a clean review when the repository has no CI
        </label>
        <p className="muted small">Off by default. When on, autonomous delivery merges a repository that never reports a check, but only after a clean review that fixes and verifies, in which the reviewer ran the repository’s own checks (tests, typecheck, build or lint) and none failed. A repository with nothing to run is left for a person. The merge record says that no CI ran.</p>
        {repos.length > 0 && (
          <div className="row wrap gap-sm">
            <div className="field">
              <label htmlFor="pr-ci-repo">Add a CI workflow</label>
              <select id="pr-ci-repo" className="input" value={ciRepo} disabled={!canEdit || busy} onChange={(e) => { setCiRepo(e.target.value); setCiPr(null); }}>
                <option value="">Choose a repository</option>
                {repos.map((r) => <option key={r.id} value={r.id}>{r.name}</option>)}
              </select>
            </div>
            <button type="button" className="btn" disabled={!canEdit || busy || !ciRepo} onClick={addCi}>Open a pull request that adds CI</button>
          </div>
        )}
        <p className="muted small">Opens a pull request that adds a GitHub Actions workflow (install, test, build) to a Node project that has none. You review and merge it.</p>
        {ciPr && <p className="small" role="status">{ciPr.existing ? 'A pull request already exists: ' : 'Opened: '}<a href={ciPr.url} target="_blank" rel="noreferrer">{ciPr.url}</a>{ciPr.testScript ? '' : ' (this project has no npm test script yet, so the check only builds)'}</p>}
      </div>

      <div>
        <h2>Who reviews them</h2>
        <p className="muted small">The review of a pull request a session opens runs on the engine and model chosen here, using the sign-in of the person whose session opened it. Portal default uses the portal&rsquo;s own provider.</p>
        <div className="row wrap gap-sm">
          <div className="field">
            <label htmlFor="pr-review-engine">Engine</label>
            <select
              id="pr-review-engine"
              value={settings.reviewEngine ?? ''}
              disabled={!canEdit || busy}
              onChange={(e) => save({ reviewEngine: e.target.value || null })}
            >
              <option value="">Portal default</option>
              <option value="claude-code">Claude</option>
              <option value="kiro">Kiro</option>
              <option value="codex">Codex</option>
              <option value="cursor">Cursor</option>
            </select>
          </div>
          {settings.reviewEngine && canEdit && (
            <ModelPicker
              engine={settings.reviewEngine}
              credentialId=""
              value={settings.reviewModel ?? ''}
              onChange={(m) => save({ reviewModel: m || null })}
            />
          )}
        </div>
        {settings.reviewEngine && !canEdit && <p className="small">Model: {settings.reviewModel ?? 'engine default'}</p>}
      </div>

      <div>
        <h2>Branches that are never pushed to</h2>
        {settings.protectedBranches.length === 0 && (
          <p className="muted small">No branches listed.</p>
        )}
        <div className="stack">
          {settings.protectedBranches.map((b) => (
            <div key={b} className="card row-between">
              <span className="small"><strong>{b}</strong></span>
              {canEdit && (
                <button
                  type="button"
                  className="btn-icon"
                  disabled={busy}
                  onClick={() => save({ protectedBranches: settings.protectedBranches.filter((x) => x !== b) })}
                  aria-label={`Remove ${b} from the protected branches`}
                >
                  <Icon name="x" size={14} />
                </button>
              )}
            </div>
          ))}
        </div>
        {canEdit && (
          <div className="row gap-sm" style={{ marginTop: '1em' }}>
            <input
              type="text"
              value={newBranch}
              onChange={(e) => setNewBranch(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); addBranch(); } }}
              placeholder="Branch name (e.g. release/*)"
              aria-label="Branch name"
              style={{ flex: 1 }}
            />
            <button type="button" className="btn" onClick={addBranch} disabled={busy || !newBranch.trim()}>Add</button>
          </div>
        )}
        <p className="muted small">The repository's default branch is always protected. A * at the end matches any branch that starts with the same text, for example release/*.</p>
      </div>
      {!canEdit && <p className="muted small">Only project editors can change these settings.</p>}
    </div>
  );
}

// ── Project settings ──────────────────────────────────────────────────────────

export const SETTINGS_SECTIONS = ['repositories', 'team', 'aws', 'alerts', 'pull-requests'];

/**
 * One section of Project settings; `itemId` is the open repository or member.
 * @param {{ projectId: string, section: string, itemId?: string, user: object }} props
 */
export function ProjectSettings({ projectId, section, itemId, user }) {
  if (section === 'repositories') return <Repositories projectId={projectId} selectedId={itemId} />;
  if (section === 'team') return <Team projectId={projectId} user={user} selectedId={itemId} />;
  if (section === 'aws') {
    return (
      <div className="page connect-hub">
        <PageHeader title="AWS" />
        <div className="connect-panel"><ProjectAws projectId={projectId} /></div>
      </div>
    );
  }
  if (section === 'alerts') {
    return (
      <ProjectPage key={section} projectId={projectId} user={user} title="Alerts">
        {({ canManage, toast, requestConfirm }) => (
          <AlertSettings projectId={projectId} canManage={canManage} toast={toast} requestConfirm={requestConfirm} />
        )}
      </ProjectPage>
    );
  }
  return (
    <ProjectPage key={section} projectId={projectId} user={user} title="Pull requests">
      {({ canEdit, toast }) => <PullRequests projectId={projectId} canEdit={canEdit} toast={toast} />}
    </ProjectPage>
  );
}
