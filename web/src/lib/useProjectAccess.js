import { useCallback, useEffect, useState } from 'react';
import { api } from './api.js';

/** What `user` may do in a project with these members (the server decides again on every write). */
export function projectRights(members, user) {
  const mine = members.find((m) => m.user_id === user?.id);
  const isAdmin = Boolean(user?.is_admin);
  return {
    canEdit: isAdmin || ['editor', 'owner'].includes(String(mine?.access ?? mine?.role ?? '')),
    canManage: isAdmin || String(mine?.access ?? '') === 'owner',
  };
}

/**
 * A project with its members and repositories, and what `user` may do in it (the server decides again on every write).
 * `canEdit`: editors, owners and admins. `canManage`: owners and admins.
 * `reload` keeps what is shown if it fails. The caller remounts for another project.
 */
export function useProjectAccess(projectId, user) {
  const [data, setData] = useState({ state: 'loading', project: null, members: [], repos: [], error: '' });

  const reload = useCallback(async () => {
    setData((d) => (d.state === 'ready' ? d : { ...d, state: 'loading', error: '' }));
    try {
      const [p, r] = await Promise.all([api.get(`/api/projects/${projectId}`), api.get(`/api/projects/${projectId}/repos`)]);
      setData({ state: 'ready', project: p.project, members: p.members || [], repos: r.repos || [], error: '' });
    } catch (err) {
      setData((d) => (d.state === 'ready' ? d : { ...d, state: err.status === 403 || err.status === 404 ? 'denied' : 'error', error: err.message || 'Failed to load project' }));
    }
  }, [projectId]);

  useEffect(() => { reload(); }, [reload]);

  const setMembers = useCallback((next) => setData((d) => ({ ...d, members: next(d.members) })), []);

  return {
    ...data,
    setMembers,
    reload,
    ...projectRights(data.members, user),
  };
}
