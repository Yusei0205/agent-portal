import { useState, useEffect, useCallback } from 'react';
import { api } from '../../lib/api.js';
import { navigate, navigateReplace } from '../../lib/router.js';
import { Icon } from '../../components/Icon.jsx';
import { useFocusTrap } from '../../lib/useFocusTrap.js';
import { useConfirm, ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../../components/Toast.jsx';
import { PageHeader, SectionHead } from '../../components/PageHeader.jsx';
import { ModelPicker } from '../sessions/NewSessionDialog.jsx';
import { ProjectChecklists } from './ProjectChecklists.jsx';
import { AutoFix } from './AutoFix.jsx';
import { Pipelines } from './Pipelines.jsx';
import { SetupSteps } from '../../components/SetupSteps.jsx';


// ── Add member modal ──────────────────────────────────────────────────────────

function AddMemberModal({ projectId, onClose, onAdded }) {
  const [users, setUsers] = useState([]);
  const [userId, setUserId] = useState('');
  const [role, setRole] = useState('editor');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState(null);

  useEffect(() => {
    api.get('/api/users').then((r) => setUsers(r.users || [])).catch(() => {});
  }, []);

  const submit = async (e) => {
    e.preventDefault();
    if (!userId) { setError('Please select a user'); return; }
    setBusy(true);
    setError(null);
    try {
      await api.post(`/api/projects/${projectId}/members`, { userId, role });
      onAdded();
    } catch (err) {
      setError(err.message || 'Failed to add member');
      setBusy(false);
    }
  };

  return (
    <div className="modal-backdrop" role="dialog" aria-modal="true" aria-labelledby="add-member-title">
      <div className="modal">
        <div className="modal-header">
          <h2 id="add-member-title">Add member</h2>
          <button type="button" className="btn-icon" onClick={onClose} aria-label="Close">
            <Icon name="x" size={16} />
          </button>
        </div>
        <form onSubmit={submit} className="stack">
          <div className="field">
            <label htmlFor="am-user">User <span aria-hidden="true">*</span></label>
            <select id="am-user" value={userId} onChange={(e) => setUserId(e.target.value)} required>
              <option value="">— select a user —</option>
              {users.map((u) => (
                <option key={u.id} value={u.id}>{u.name} ({u.email})</option>
              ))}
            </select>
          </div>
          <div className="field">
            <label htmlFor="am-role">Role</label>
            <select id="am-role" value={role} onChange={(e) => setRole(e.target.value)}>
              <option value="owner">Owner</option>
              <option value="editor">Editor</option>
              <option value="viewer">Viewer</option>
            </select>
          </div>
          {error && <div className="error-note" role="alert">{error}</div>}
          <div className="row gap-sm">
            <button type="submit" className="btn btn-primary" disabled={busy}>
              {busy ? 'Adding…' : 'Add member'}
            </button>
            <button type="button" className="btn" onClick={onClose}>Cancel</button>
          </div>
        </form>
      </div>
    </div>
  );
}

// ── Overview tab ──────────────────────────────────────────────────────────────

function OverviewTab({ projectId, repos, members, setupSteps, onNavigateTab }) {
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

  const linkBtnStyle = {
    color: 'var(--link, var(--accent))',
    background: 'none', border: 'none', cursor: 'pointer', padding: 0, font: 'inherit',
  };

  const checks = [
    {
      label: 'Model provider configured',
      ok: hasProvider,
      fix: <a href="#/settings" style={{ color: 'var(--link, var(--accent))' }}>Settings › Provider</a>,
    },
    {
      label: 'At least one repository cloned and ready',
      ok: hasRepo,
      fix: <button type="button" style={linkBtnStyle} onClick={() => onNavigateTab?.('repositories')}>Repositories tab</button>,
    },
    {
      label: 'At least one team member added',
      ok: hasMember,
      fix: <button type="button" style={linkBtnStyle} onClick={() => onNavigateTab?.('team')}>Team tab</button>,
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

// ── Team tab ──────────────────────────────────────────────────────────────────

function TeamTab({ projectId, members, setMembers, currentUserId, isAdmin, requestConfirm, toast }) {
  const [showModal, setShowModal] = useState(false);

  const changeRole = async (userId, role) => {
    try {
      await api.put(`/api/projects/${projectId}/members/${userId}`, { role });
      setMembers((prev) =>
        prev.map((m) => m.user_id === userId ? { ...m, role, access: role } : m),
      );
    } catch (err) {
      toast(err.message || 'Failed to change role', 'error');
    }
  };

  const removeMember = async (userId) => {
    const ok = await requestConfirm('Remove this member from the project?', 'Remove', 'danger');
    if (!ok) return;
    try {
      await api.delete(`/api/projects/${projectId}/members/${userId}`);
      setMembers((prev) => prev.filter((m) => m.user_id !== userId));
    } catch (err) {
      toast(err.message || 'Failed to remove member', 'error');
    }
  };

  const reload = async () => {
    try {
      const r = await api.get(`/api/projects/${projectId}/members`);
      setMembers(r.members || []);
    } catch { /* best effort */ }
  };

  const ROLE_BADGE = { owner: 'badge-primary', editor: 'badge-info', viewer: 'badge-neutral' };

  return (
    <div className="stack">
      <div className="row-between">
        <h2>Team &amp; members</h2>
        <button type="button" className="btn btn-primary" onClick={() => setShowModal(true)}>
          + Add member
        </button>
      </div>

      {members.length === 0 && (
        <p className="muted">No members yet.</p>
      )}

      <div className="stack">
        {members.map((m) => {
          const canEdit = isAdmin || (
            members.some((x) => x.user_id === currentUserId && x.role === 'owner')
          );
          return (
            <div key={m.user_id} className="card row-between">
              <div>
                <strong>{m.name}</strong>
                <span className="muted small" style={{ marginLeft: '0.5em' }}>{m.email}</span>
              </div>
              <div className="row gap-sm">
                <span className={`badge ${ROLE_BADGE[m.role] || 'badge-neutral'}`}>{m.role}</span>
                {canEdit && (
                  <select
                    value={m.role}
                    onChange={(e) => changeRole(m.user_id, e.target.value)}
                    aria-label={`Change role for ${m.name}`}
                    className="select-inline"
                  >
                    <option value="owner">Owner</option>
                    <option value="editor">Editor</option>
                    <option value="viewer">Viewer</option>
                  </select>
                )}
                {canEdit && m.user_id !== currentUserId && (
                  <button
                    type="button"
                    className="btn-icon"
                    onClick={() => removeMember(m.user_id)}
                    aria-label={`Remove ${m.name}`}
                    title="Remove member"
                  >
                    <Icon name="x" size={14} />
                  </button>
                )}
              </div>
            </div>
          );
        })}
      </div>

      {showModal && (
        <AddMemberModal
          projectId={projectId}
          onClose={() => setShowModal(false)}
          onAdded={() => {
            setShowModal(false);
            reload();
          }}
        />
      )}
    </div>
  );
}

// ── Permissions tab ───────────────────────────────────────────────────────────

function PullRequestsTab({ projectId, canEdit, toast }) {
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
      <h2>Pull requests</h2>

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
        <h3>Repositories without CI</h3>
        <label className="check-label"><input type="checkbox" checked={Boolean(settings.mergeWithoutCi)} disabled={!canEdit || busy}
          onChange={(event) => save({ mergeWithoutCi: event.target.checked })} />
          Merge on a clean review when the repository has no CI
        </label>
        <p className="muted small">Off by default. When on, autonomous delivery merges a repository that never reports a check, but only after a clean review in which the reviewer ran the repository’s tests and they passed. The merge record says that no CI ran.</p>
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
        <h3>Who reviews them</h3>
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
        <h3>Branches that are never pushed to</h3>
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

function PermissionsTab({ projectId, toast }) {
  const [groups, setGroups] = useState([]);
  const [currentGroupId, setCurrentGroupId] = useState(null);
  const [toolRules, setToolRules] = useState([]);
  const [busy, setBusy] = useState(false);
  const [newTool, setNewTool] = useState('');
  const [newAction, setNewAction] = useState('allow');

  useEffect(() => {
    api.get(`/api/projects/${projectId}/permissions`).then((r) => {
      setCurrentGroupId(r.rule_group_id || null);
      setToolRules(r.tool_rules || []);
    }).catch(() => {});
    api.get('/api/admin/permissions').then((r) => {
      // We only have built-in groups for now
      setGroups([{ id: 'standard', name: 'Standard' }, { id: 'core-safe', name: 'Core Safe' }]);
    }).catch(() => {});
  }, [projectId]);

  const saveGroupOverride = async (groupId) => {
    setBusy(true);
    try {
      await api.put(`/api/projects/${projectId}/permissions`, { ruleGroupId: groupId || null });
      setCurrentGroupId(groupId || null);
    } catch (err) {
      toast(err.message || 'Failed to save permission override', 'error');
    } finally {
      setBusy(false);
    }
  };

  const addToolRule = async () => {
    if (!newTool.trim()) return;
    try {
      const r = await api.post(`/api/projects/${projectId}/tool-rules`, {
        toolName: newTool.trim(),
        action: newAction,
        scope: 'always',
      });
      setToolRules((prev) => [...prev, r.rule]);
      setNewTool('');
    } catch (err) {
      toast(err.message || 'Failed to add tool rule', 'error');
    }
  };

  const removeToolRule = async (ruleId) => {
    try {
      await api.delete(`/api/projects/${projectId}/tool-rules/${ruleId}`);
      setToolRules((prev) => prev.filter((r) => r.id !== ruleId));
    } catch (err) {
      toast(err.message || 'Failed to remove tool rule', 'error');
    }
  };

  return (
    <div className="stack">
      <h2>Permissions</h2>

      <div className="field">
        <label htmlFor="perm-group">Rule group override</label>
        <select
          id="perm-group"
          value={currentGroupId || ''}
          onChange={(e) => saveGroupOverride(e.target.value)}
          disabled={busy}
        >
          <option value="">— use portal default —</option>
          {groups.map((g) => (
            <option key={g.id} value={g.id}>{g.name}</option>
          ))}
        </select>
      </div>

      <div>
        <h3>Project tool rules</h3>
        {toolRules.length === 0 && (
          <p className="muted small">No custom tool rules for this project.</p>
        )}
        <div className="stack">
          {toolRules.map((rule) => (
            <div key={rule.id} className="card row-between">
              <span className="small"><strong>{rule.tool_name}</strong> — {rule.action}</span>
              <button
                type="button"
                className="btn-icon"
                onClick={() => removeToolRule(rule.id)}
                aria-label={`Remove rule for ${rule.tool_name}`}
              >
                <Icon name="x" size={14} />
              </button>
            </div>
          ))}
        </div>

        <div className="row gap-sm" style={{ marginTop: '1em' }}>
          <input
            type="text"
            value={newTool}
            onChange={(e) => setNewTool(e.target.value)}
            placeholder="Tool name (e.g. Bash)"
            aria-label="Tool name"
            style={{ flex: 1 }}
          />
          <select value={newAction} onChange={(e) => setNewAction(e.target.value)} aria-label="Action">
            <option value="allow">Allow</option>
            <option value="ask">Ask</option>
            <option value="block">Block</option>
          </select>
          <button type="button" className="btn" onClick={addToolRule}>Add</button>
        </div>
      </div>
    </div>
  );
}

// ── ProjectHub ────────────────────────────────────────────────────────────────

const TABS = [
  { id: 'overview', label: 'Overview' },
  { id: 'team', label: 'Team & members' },
  { id: 'permissions', label: 'Permissions' },
  { id: 'pull-requests', label: 'Pull requests' },
  { id: 'checklists', label: 'Checklists' },
  { id: 'autofix', label: 'Auto-fix' },
  { id: 'pipelines', label: 'Pipelines' },
];

// Where each tab lives; the longest address that matches wins, so Permissions is not read as Team.
const TAB_PATHS = {
  overview: 'overview',
  team: 'settings/team',
  permissions: 'settings/team/permissions',
  'pull-requests': 'settings/pull-requests',
  checklists: 'readiness',
  autofix: 'autofix',
  pipelines: 'pipelines',
};

/** The tab a route shows, or null when the route is not one of the hub's. */
export function hubTabFor({ tab, rest }) {
  // shortcut: the alert settings are on the Pipelines tab until the Alerts page is built.
  if (tab === 'settings' && rest[0] === 'alerts') return 'pipelines';
  const path = `${[tab, ...rest].join('/')}/`;
  const matches = Object.entries(TAB_PATHS).filter(([, p]) => path.startsWith(`${p}/`));
  return matches.sort(([, a], [, b]) => b.length - a.length)[0]?.[0] ?? null;
}

/**
 * The active tab follows the address (see TAB_PATHS), so the menu and the setup steps see every tab change.
 * @param {{ projectId: string, user: object, initialTab?: string, setupSteps?: object[] }} props
 */
export function ProjectHub({ projectId, user, initialTab, setupSteps }) {
  const activeTab = TABS.some((t) => t.id === initialTab) ? initialTab : 'overview';
  const setActiveTab = (tab) => navigateReplace(`/p/${encodeURIComponent(projectId)}/${TAB_PATHS[tab]}`);
  const [project, setProject] = useState(null);
  const [members, setMembers] = useState([]);
  const [repos, setRepos] = useState([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState(null);

  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const [projR, repoR] = await Promise.all([
        api.get(`/api/projects/${projectId}`),
        api.get(`/api/projects/${projectId}/repos`),
      ]);
      setProject(projR.project);
      setMembers(projR.members || []);
      setRepos(repoR.repos || []);
    } catch (err) {
      setError(err.message || 'Failed to load project');
    } finally {
      setLoading(false);
    }
  }, [projectId]);

  useEffect(() => { load(); }, [load]);

  if (loading) {
    return (
      <div className="page">
        <div className="spinner-wrap"><div className="spinner" aria-label="Loading…" /></div>
      </div>
    );
  }

  if (error) {
    return (
      <div className="page">
        <div className="error-note" role="alert">{error}</div>
      </div>
    );
  }

  const isAdmin = Boolean(user?.is_admin);
  const currentUserId = user?.id;
  const myAccess = members.find((m) => m.user_id === currentUserId);
  const canEditPr = isAdmin || ['editor', 'owner'].includes(String(myAccess?.access ?? myAccess?.role ?? ''));

  return (
    <div className="page">
      <PageHeader
        title="Setup"
        description={project?.description ? `${project.name} — ${project.description}` : (project?.name || '')}
      />

      {/* Tab navigation */}
      <nav className="tab-nav" role="tablist" aria-label="Setup sections">
        {TABS.map((t) => (
          <button
            key={t.id}
            type="button"
            role="tab"
            aria-selected={activeTab === t.id}
            aria-controls={`tabpanel-${t.id}`}
            className={`tab-btn${activeTab === t.id ? ' is-active' : ''}`}
            onClick={() => setActiveTab(t.id)}
          >
            {t.label}
          </button>
        ))}
      </nav>

      {/* Tab panels */}
      <div role="tabpanel" id={`tabpanel-${activeTab}`} className="tab-panel">
        {activeTab === 'overview' && (
          <OverviewTab projectId={projectId} repos={repos} members={members} setupSteps={setupSteps} onNavigateTab={(t) => (t === 'repositories' ? navigate(`/p/${projectId}/settings/repositories`) : setActiveTab(t))} />
        )}
        {activeTab === 'team' && (
          <TeamTab
            projectId={projectId}
            members={members}
            setMembers={setMembers}
            currentUserId={currentUserId}
            isAdmin={isAdmin}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
        {activeTab === 'permissions' && (
          <PermissionsTab projectId={projectId} toast={toast} />
        )}
        {activeTab === 'pull-requests' && (
          <PullRequestsTab projectId={projectId} canEdit={canEditPr} toast={toast} />
        )}
        {activeTab === 'checklists' && <ProjectChecklists projectId={projectId} canEdit={canEditPr} repos={repos} onOpenTab={setActiveTab} />}
        {activeTab === 'autofix' && (
          <AutoFix
            projectId={projectId}
            canManage={isAdmin || String(myAccess?.access ?? '') === 'owner'}
            isAdmin={isAdmin}
            currentUserId={currentUserId}
            members={members}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
        {activeTab === 'pipelines' && (
          <Pipelines
            projectId={projectId}
            canManage={isAdmin || String(myAccess?.access ?? '') === 'owner'}
            requestConfirm={requestConfirm}
            toast={toast}
          />
        )}
      </div>
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}

export default ProjectHub;
