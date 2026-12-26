import { useState, useEffect } from 'react';
import { api } from '../../lib/api.js';
import { navigate, navigateReplace, parseRoute } from '../../lib/router.js';
import { Icon } from '../../components/Icon.jsx';
import { useConfirm, ConfirmDialog } from '../../components/ConfirmDialog.jsx';
import { useToast, ToastShelf } from '../../components/Toast.jsx';
import { ModuleLayout } from '../../components/ModuleLayout.jsx';
import { useProjectAccess } from '../../lib/useProjectAccess.js';
import { useMayEdit } from '../../lib/useProjectAccess.js';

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

// ── Permission rules ────────────────────────────────────────

const RULE_GROUPS = [{ id: 'standard', name: 'Standard' }, { id: 'core-safe', name: 'Core Safe' }];

function Permissions({ projectId, toast }) {
  const [groups, setGroups] = useState([]);
  const [currentGroupId, setCurrentGroupId] = useState(null);
  const [toolRules, setToolRules] = useState([]);
  const [loaded, setLoaded] = useState(false);
  const [loadError, setLoadError] = useState(null);
  const [attempt, setAttempt] = useState(0);
  const [busy, setBusy] = useState(false);
  const [newTool, setNewTool] = useState('');
  const [newAction, setNewAction] = useState('allow');

  useEffect(() => {
    setLoadError(null);
    api.get(`/api/projects/${projectId}/permissions`).then((r) => {
      setCurrentGroupId(r.groupOverride || null);
      setToolRules(r.toolRules || []);
      setLoaded(true);
    }).catch(setLoadError);
    api.get('/api/admin/permissions').then((r) => {
      // We only have built-in groups for now
      setGroups(RULE_GROUPS);
    }).catch(() => {});
  }, [projectId, attempt]);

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
      {/* Only owner members may read or change the rules; the server's answer decides, not canManage. */}
      {loadError?.status === 403 && <p className="muted small">Only project owners can see and change permission rules.</p>}
      {loadError && loadError.status !== 403 && (
        <div>
          <p className="error-note" role="alert">Could not load the permission rules: {loadError.message || 'Request failed'}</p>
          <button type="button" className="btn" onClick={() => setAttempt((n) => n + 1)}>Try again</button>
        </div>
      )}

      {loaded && (
        <>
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
              {/* Only admins are offered groups; a saved override must still show for other owners. */}
              {currentGroupId && !groups.some((g) => g.id === currentGroupId) && (
                <option value={currentGroupId}>{RULE_GROUPS.find((g) => g.id === currentGroupId)?.name ?? currentGroupId}</option>
              )}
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
              <select value={newAction} onChange={(e) => setNewAction(e.target.value)} aria-label="Action" style={{ width: 'auto' }}>
                <option value="allow">Allow</option>
                <option value="ask">Ask</option>
                <option value="block">Block</option>
              </select>
              <button type="button" className="btn" onClick={addToolRule}>Add</button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

// ── Team and permissions ──────────────────────────────────────────────────────

const ROLE_BADGE = { owner: 'badge-primary', editor: 'badge-info', viewer: 'badge-neutral' };

function RoleBadge({ role }) {
  return <span className={`badge ${ROLE_BADGE[role] || 'badge-neutral'}`}>{role}</span>;
}

/**
 * The project's members (the address names the open one) and, below, its permission rules.
 * @param {{ projectId: string, user: object, selectedId?: string }} props
 */
export function Team({ projectId, user, selectedId }) {
  const canEdit = useMayEdit();
  const { members, setMembers, canManage, state, error, reload } = useProjectAccess(projectId, user);
  const [showModal, setShowModal] = useState(false);
  const { confirmState, requestConfirm } = useConfirm();
  const { toasts, toast, removeToast } = useToast();
  const base = `/p/${encodeURIComponent(projectId)}/settings/team`;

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
      const drop = () => setMembers((prev) => prev.filter((m) => m.user_id !== userId));
      if (parseRoute().rest[1] !== userId) return drop();
      // Leave the address first, so it never reads as naming a missing member.
      window.addEventListener('hashchange', drop, { once: true });
      navigateReplace(base);
    } catch (err) {
      toast(err.message || 'Failed to remove member', 'error');
    }
  };

  // Members only: a failing repositories request must not hide who was just added.
  const refreshMembers = async () => {
    try {
      const r = await api.get(`/api/projects/${projectId}/members`);
      setMembers(() => r.members || []);
    } catch { /* best effort */ }
  };

  const myRole = members.find((m) => m.user_id === user?.id)?.role;
  const missing = state === 'ready' && selectedId && !members.some((m) => m.user_id === selectedId);

  const details = (m) => (
    <>
      <div className="module-actions">
        <h2>{m.name}</h2>
        <RoleBadge role={m.role} />
      </div>
      <p className="muted small">{m.email}</p>
      {canManage && (
        <div className="module-actions">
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
          {m.user_id !== user?.id && (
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
      )}
    </>
  );

  return (
    <div className="page">
      <ModuleLayout
        title="Team and permissions"
        help="Who can work on this project, and what agents may do in it."
        action={canEdit ? { label: 'Add member', onClick: () => setShowModal(true) } : undefined}
        filters={missing && <p className="error-note" role="status">This person is no longer in the project</p>}
        items={members.map((m) => ({ ...m, id: m.user_id }))}
        selectedId={selectedId}
        onSelect={(userId) => navigate(`${base}/${encodeURIComponent(userId)}`)}
        renderRow={(m) => ({ title: m.name, line: m.email, status: <RoleBadge role={m.role} /> })}
        renderDetails={details}
        state={state}
        error={error}
        onRetry={reload}
        empty={{ title: 'No members yet', body: 'Add one to work on this project together.' }}
      />

      {state === 'ready' && <Permissions key={myRole} projectId={projectId} toast={toast} />}

      {showModal && (
        <AddMemberModal
          projectId={projectId}
          onClose={() => setShowModal(false)}
          onAdded={() => {
            setShowModal(false);
            refreshMembers();
          }}
        />
      )}
      <ConfirmDialog state={confirmState} />
      <ToastShelf toasts={toasts} onRemove={removeToast} />
    </div>
  );
}
