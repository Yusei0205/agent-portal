import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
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
/**
 * refreshKey: pass the route (tab and sub-path) so the steps reload when the user moves on.
 * fresh: the Overview is open, so what it shows is fetched again even when its step is done.
 * `reload` fetches the repositories and the checklist again and resolves when both are in.
 */
export function useProjectSetup(projectId, refreshKey, fresh = false) {
  const [loaded, setLoaded] = useState({ id: null, sections: {} });
  const latest = useRef(loaded);
  latest.current = loaded;
  // only the current project may ask or be answered, and of each source only its newest request counts
  const currentId = useRef(projectId);
  currentId.current = projectId;
  const asked = useRef({});
  /** Settles once the source's newest request is in, even if this one was overtaken. */
  const fetchSection = useCallback((id, key) => {
    if (currentId.current !== id) return undefined;
    const request = {};
    asked.current[key] = request;
    const put = (value) => {
      if (currentId.current !== id) return undefined;
      if (asked.current[key] !== request) return asked.current[key].done;
      setLoaded((o) => ({ id, sections: { ...(o.id === id ? o.sections : {}), [key]: value } }));
      return undefined;
    };
    request.done = api.get(sources(encodeURIComponent(id))[key]).then(
      (data) => put({ data }),
      (error) => put({ error: error?.message || String(error), status: error?.status }),
    );
    return request.done;
  }, []);
  useEffect(() => {
    if (!projectId) return;
    // shortcut: done sections are not refetched until the project changes; a step that regresses shows done until then
    const prev = latest.current.id === projectId ? latest.current.sections : {};
    const done = new Set(setupSteps(projectId, prev).filter((x) => x.state === 'done').map((x) => x.key));
    if (fresh) for (const key of ['repos', 'checklists', 'members']) done.delete(key);
    for (const key of Object.keys(sources(''))) if (!done.has(key)) fetchSection(projectId, key);
  }, [projectId, refreshKey]);
  const reload = useCallback(
    () => Promise.all(['repos', 'checklists'].map((key) => projectId && fetchSection(projectId, key))),
    [projectId, fetchSection],
  );
  return useMemo(() => {
    // a stale project's sections never show for the new one
    const sections = projectId && loaded.id === projectId ? loaded.sections : {};
    const steps = projectId ? setupSteps(projectId, sections) : [];
    return { steps, progress: setupProgress(steps), sections, reload };
  }, [projectId, loaded, reload]);
}
