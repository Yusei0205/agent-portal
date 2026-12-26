// Which place and section every address belongs to, and where old addresses went. Pure: no React, no browser storage.

/** @typedef {{ id: string, label: string, tab: string, sub?: string, also?: string[], adminOnly?: boolean }} Section */
/** @typedef {{ id: string, label: string, icon: string, scope: 'project'|'portal', sections: Section[] }} Place */

const place = (scope, id, label, icon, sections) => ({ id, label, icon, scope, sections });
/** `address` is `tab` or `tab/sub`. */
const section = (id, label, address, extra = {}) => {
  const [tab, sub] = address.split('/');
  return { id, label, tab, ...(sub && { sub }), ...extra };
};

/** @type {Place[]} */
export const PLACES = [
  place('project', 'overview', 'Overview', 'layout-dashboard', [
    section('overview', 'Overview', 'overview'),
  ]),
  place('project', 'work', 'Work', 'terminal', [
    section('sessions', 'Sessions', 'sessions'),
    section('workflows', 'Workflows', 'automations'),
    section('loop-specs', 'Loop specs', 'loop-specs'),
    section('tickets', 'Tickets', 'tickets'),
    section('mail', 'Mail', 'mail'),
  ]),
  place('project', 'quality', 'Quality', 'git-pull-request', [
    section('code-reviews', 'Code reviews', 'reviews/code', { also: ['reviews', 'reviews/dashboard'] }),
    section('branch-scans', 'Branch scans', 'reviews/branch-scans'),
    section('tests', 'Tests', 'tests'),
    section('api-simulation', 'API simulation', 'tests/simulation'),
    section('pipelines', 'Pipelines', 'pipelines'),
    section('autofix', 'Auto-fix', 'autofix'),
  ]),
  place('project', 'readiness', 'Readiness', 'check', [
    section('readiness', 'Readiness', 'readiness'),
  ]),
  place('project', 'library', 'Library', 'knowledge', [
    section('knowledge', 'Knowledge', 'knowledge'),
    section('learn', 'Learn', 'knowledge/learn'),
    section('vault', 'Vault', 'vault'),
    section('documents', 'Documents', 'create/documents'),
    section('diagrams', 'Diagrams', 'create/diagrams', { also: ['create'] }),
    section('decks', 'Decks and video', 'create/decks', { also: ['create/video'] }),
    section('blueprints', 'Blueprints', 'create/blueprints'),
    section('cost-reviews', 'Cost review', 'create/cost-reviews'),
    section('code-map', 'Code map', 'code-map'),
  ]),
  place('project', 'project-settings', 'Project settings', 'sliders', [
    section('repositories', 'Repositories', 'settings/repositories'),
    section('team', 'Team and permissions', 'settings/team'),
    section('aws', 'AWS', 'settings/aws'),
    section('alerts', 'Alerts', 'settings/alerts'),
    section('pull-requests', 'Pull requests', 'settings/pull-requests'),
  ]),
  place('portal', 'dashboard', 'Dashboard', 'layout-dashboard', [
    section('dashboard', 'Dashboard', 'dashboard'),
  ]),
  place('portal', 'projects', 'All projects', 'projects', [
    section('projects', 'All projects', 'projects'),
  ]),
  place('portal', 'inbox', 'Inbox', 'inbox', [
    section('inbox', 'Inbox', 'inbox'),
  ]),
  place('portal', 'sign-ins', 'My sign-ins', 'key', [
    section('git', 'Git', 'connect/git'),
    section('engines', 'AI engines', 'config/sign-ins'),
    section('tools', 'Tools', 'connect/tools'),
    section('telegram', 'Telegram', 'connect/telegram'),
    section('agent-files', 'Agent files', 'config/agents', { also: ['config'] }),
  ]),
  place('portal', 'account', 'Account', 'user', [
    section('profile', 'Profile', 'account'),
    section('usage', 'Usage', 'usage'),
    section('api', 'API access', 'api'),
    section('help', 'Help', 'help'),
    section('onboarding', 'Onboarding', 'onboarding'),
    section('architecture', 'Architecture', 'architecture'),
    section('feedback', 'Feedback', 'feedback'),
  ]),
  place('portal', 'admin', 'Admin', 'shield-user', [
    section('settings', 'Settings', 'settings'),
    section('users', 'Users', 'users', { adminOnly: true }),
    section('agentcore', 'AgentCore', 'agentcore', { adminOnly: true }),
  ]),
];

/** The place and section a route belongs to; the longest matching address wins. */
export function placeOf(route) {
  const scope = route.projectId ? 'project' : 'portal';
  const path = [route.tab, ...(route.rest || [])];
  let best = null;
  let length = 0;
  for (const p of PLACES.filter((x) => x.scope === scope)) {
    for (const s of p.sections) {
      for (const address of [s.sub ? `${s.tab}/${s.sub}` : s.tab, ...(s.also || [])]) {
        const parts = address.split('/');
        if (parts.length > length && parts.every((part, i) => part === path[i])) {
          best = { place: p, section: s };
          length = parts.length;
        }
      }
    }
  }
  return best;
}

export function sectionsFor(place, user) {
  return place.sections.filter((s) => !s.adminOnly || user?.is_admin);
}

const projectHref = (projectId, path) => `#/p/${encodeURIComponent(projectId)}/${path}`;

export function sectionHref(section, projectId) {
  const path = section.sub ? `${section.tab}/${section.sub}` : section.tab;
  if (PLACES.find((p) => p.sections.includes(section))?.scope === 'portal') return `#/${path}`;
  return projectId ? projectHref(projectId, path) : '#/projects';
}

const SETUP_PAGES = {
  team: 'settings/team',
  permissions: 'settings/team',
  'pull-requests': 'settings/pull-requests',
  repositories: 'settings/repositories',
  checklists: 'readiness',
  autofix: 'autofix',
  pipelines: 'pipelines',
};
const WORKSPACE_PAGES = { aws: 'settings/aws', 'code-map': 'code-map' };
const CREATE_TABS = ['diagrams', 'documents', 'decks', 'video', 'blueprints', 'cost-reviews'];

/** Where a moved address goes now, as a path without its query; null when the address has not moved. */
function movedTo({ projectId, tab, rest = [] }, { lastProjectId, lastCreateTab }) {
  const [first, second] = rest;
  const id = first && encodeURIComponent(first);
  if (tab === 'insights') return '#/dashboard';
  if (tab === 'integrations') return '#/connect/tools';
  if (tab === 'learn' || tab === 'simulation') {
    const pid = projectId || lastProjectId;
    return pid ? projectHref(pid, tab === 'learn' ? 'knowledge/learn' : 'tests/simulation') : '#/projects';
  }
  if (projectId) {
    const to = (path) => projectHref(projectId, path);
    if (tab === 'settings' && first === 'team' && second === 'permissions') return to('settings/team');
    if (tab === 'settings' && !first) return to('settings/repositories');
    if (tab === 'setup') return to(SETUP_PAGES[first] ?? 'overview');
    if (tab === 'workspaces') return to(WORKSPACE_PAGES[first] ?? 'settings/repositories');
    if (tab === 'create' && !first) return to(`create/${CREATE_TABS.includes(lastCreateTab) ? lastCreateTab : 'diagrams'}`);
    if (tab === 'review') return to(id ? `reviews/code/${id}` : 'reviews/code');
    if (tab === 'branchscans') return to(id ? `reviews/branch-scans/${id}` : 'reviews/branch-scans');
    return null;
  }
  if (tab === 'aws' || tab === 'connections') return '#/connect/git';
  if (tab === 'credentials') return '#/config/sign-ins';
  if (tab === 'connect' && (first === 'sign-ins' || first === 'models')) return '#/config/sign-ins';
  if (tab === 'connect' && (!first || first === 'code-hosts')) return '#/connect/git';
  if (tab === 'reviews') return lastProjectId ? projectHref(lastProjectId, 'reviews/dashboard') : '#/projects';
  if (tab === 'admin') return '#/users';
  // Jira's sign-in returns to this older form.
  if (tab === 'projects' && second === 'tickets') return projectHref(first, 'tickets');
  return null;
}

/** The new address of an old one, with its query (the text after `?`) kept. */
export function redirectFor(route, query, last = {}) {
  const target = movedTo(route, last);
  return target && query ? `${target}?${query}` : target;
}
