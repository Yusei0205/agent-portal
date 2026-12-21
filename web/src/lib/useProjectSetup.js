import { useEffect, useMemo, useState } from 'react';
import { api } from './api.js';
import { setupSteps, setupProgress } from './projectSetup.js';

const sources = (id) => ({
  git: '/api/git-connections',
  repos: `/api/projects/${id}/repos`,
  members: `/api/projects/${id}/members`,
  aws: `/api/projects/${id}/aws-accounts`,
  pipelineSettings: `/api/projects/${id}/pipelines/settings`,
  checklists: `/api/projects/${id}/checklists`,
  reviews: `/api/projects/${id}/reviews?type=pr&view=pull-requests&limit=6`,
});

// shortcut: seven requests per project change; move to one server endpoint if the menu feels slow
/** refreshKey: pass the route tab so the steps reload when the user moves on. */
export function useProjectSetup(projectId, refreshKey) {
  const [loaded, setLoaded] = useState({ id: null, sections: {} });
  useEffect(() => {
    if (!projectId) return undefined;
    let current = true;
    for (const [key, url] of Object.entries(sources(encodeURIComponent(projectId)))) {
      api.get(url).then(
        (data) => { if (current) setLoaded((o) => ({ id: projectId, sections: { ...(o.id === projectId ? o.sections : {}), [key]: { data } } })); },
        (error) => { if (current) setLoaded((o) => ({ id: projectId, sections: { ...(o.id === projectId ? o.sections : {}), [key]: { error: error?.message || String(error) } } })); },
      );
    }
    return () => { current = false; };
  }, [projectId, refreshKey]);
  return useMemo(() => {
    // a stale project's sections never show for the new one
    const steps = projectId ? setupSteps(projectId, loaded.id === projectId ? loaded.sections : {}) : [];
    return { steps, progress: setupProgress(steps) };
  }, [projectId, loaded]);
}
