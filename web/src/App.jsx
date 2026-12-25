import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from './lib/api.js';
import { useRoute, href, hashQuery, navigate, navigateReplace } from './lib/router.js';
import { placeOf, redirectFor } from './lib/places.js';
import { SectionBar } from './components/SectionBar.jsx';
import { CanEditContext, useCanEdit } from './lib/useProjectAccess.js';
import { Icon } from './components/Icon.jsx';
import { registerShortcuts, registerHandler, triggerShortcut, isEditingField } from './lib/shortcuts.js';
import { AppHeader } from './components/AppHeader.jsx';
import { CommandPalette } from './components/CommandPalette.jsx';
import { ShortcutsSheet } from './components/ShortcutsSheet.jsx';
import { CatMascot } from './components/CatMascot.jsx';
import { getTemplate, getActiveTemplateId, fetchAndApplyTheme } from './lib/theme.js';
import { subscribeGlobal } from './lib/events.js';
import { readPageState, usePageScroll } from './lib/page-context.js';
import { usePointerGlow } from './lib/usePointerGlow.js';
import { Rail, DEFAULT_RAIL_W, MIN_RAIL_W, MAX_RAIL_W } from './components/Rail.jsx';
import { Login, AcceptInvite, ResetPassword } from './pages/Auth.jsx';
import SetupWizard from './pages/setup/SetupWizard.jsx';
import { SessionsShell } from './pages/sessions/SessionsShell.jsx';
import Settings from './pages/settings/Settings.jsx';
import { Projects } from './pages/Projects.jsx';
import { NewProject } from './pages/NewProject.jsx';
import { Overview } from './pages/Overview.jsx';
import { ProjectSettings, SETTINGS_SECTIONS } from './pages/hub/ProjectSettings.jsx';
import { ProjectChecklists } from './pages/hub/ProjectChecklists.jsx';
import { AutoFix } from './pages/hub/AutoFix.jsx';
import { Pipelines } from './pages/hub/Pipelines.jsx';
import { CodeMap } from './pages/CodeMap.jsx';
import { PageHeader } from './components/PageHeader.jsx';
import { ProjectPage } from './components/ProjectPage.jsx';
import { Inbox } from './pages/Inbox.jsx';
import { Create } from './pages/Create.jsx';
import { Knowledge } from './pages/Knowledge.jsx';
import { Vault } from './pages/Vault.jsx';
import { AdminPanel } from './pages/AdminPanel.jsx';
import ReviewDetail from './pages/ReviewDetail.jsx';
import LoopSpecs from './pages/LoopSpecs.jsx';
import Automations from './pages/Automations.jsx';
import { ApiAccess } from './pages/ApiAccess.jsx';
import { ConnectHub } from './pages/ConnectHub.jsx';
import { Configuration } from './pages/Configuration.jsx';
import { ReviewsPage } from './pages/ReviewsPage.jsx';
import { TestsPage } from './pages/tests/TestsPage.jsx';
import { Dashboard } from './pages/Dashboard.jsx';
import { Usage } from './pages/Usage.jsx';
import { AgentCore } from './pages/AgentCore.jsx';
import { Account } from './pages/Account.jsx';
import { Feedback } from './pages/Feedback.jsx';
import { Help } from './pages/Help.jsx';
import { Architecture } from './pages/Architecture.jsx';
import { Onboarding } from './pages/Onboarding.jsx';
import { Tickets } from './pages/Tickets.jsx';
import Mail from './pages/Mail.jsx';

import { ReauthPrompt } from './components/ReauthPrompt.jsx';
import { SetupBanner } from './components/SetupBanner.jsx';
import { useProjectSetup } from './lib/useProjectSetup.js';
// ── Shortcut definitions (registered once at module load) ─────────────────────

registerShortcuts([
  // Global
  { id: 'cmd_palette',        keys: 'Ctrl K',       label: 'Command palette',       description: 'Search pages and actions',    group: 'Global'   },
  { id: 'shortcuts_sheet',    keys: '?',            label: 'Keyboard shortcuts',    description: 'Show all key bindings',       group: 'Global'   },
  // Navigate — project context
  { id: 'goto_sessions',      keys: 'g s',          label: 'Go to Sessions',        group: 'Navigate' },
  { id: 'goto_workspaces',    keys: 'g w',          label: 'Go to Repositories',    group: 'Navigate' },
  { id: 'goto_reviews',       keys: 'g r',          label: 'Go to Code reviews',         group: 'Navigate' },
  { id: 'goto_knowledge',     keys: 'g k',          label: 'Go to Knowledge',       group: 'Navigate' },
  { id: 'goto_vault_proj',    keys: 'g v',          label: 'Go to Vault',           group: 'Navigate' },
  { id: 'goto_create',        keys: 'g c',          label: 'Go to Documents, diagrams or decks',          group: 'Navigate' },
  { id: 'goto_integrations_p',keys: 'g i',          label: 'Go to Tools', group: 'Navigate' },
  { id: 'goto_tests',         keys: 'g h',          label: 'Go to Tests',           group: 'Navigate' },
  // Navigate — portal (always available)
  { id: 'goto_projects',      keys: 'g p',          label: 'Go to All projects',        group: 'Navigate' },
  { id: 'goto_inbox',         keys: 'g b',          label: 'Go to Inbox',           group: 'Navigate' },
  { id: 'goto_connections',   keys: 'g n',          label: 'Go to Git', group: 'Navigate' },
  { id: 'goto_integrations',  keys: 'g j',          label: 'Go to Tools', group: 'Navigate' },
  { id: 'goto_api',           keys: 'g e',          label: 'Go to API access',      group: 'Navigate' },
  { id: 'goto_users',         keys: 'g m',          label: 'Go to Users',           group: 'Navigate' },
  { id: 'goto_settings',      keys: 'g t',          label: 'Go to Settings',        group: 'Navigate' },
  { id: 'goto_credentials',   keys: 'g y',          label: 'Go to AI engines',    group: 'Navigate' },
  { id: 'goto_config',        keys: 'g x',          label: 'Go to Agent files',       group: 'Navigate' },
  { id: 'goto_dashboard',     keys: 'g d',          label: 'Go to Dashboard',        group: 'Navigate' },
  { id: 'goto_usage',         keys: 'g u',          label: 'Go to Usage',            group: 'Navigate' },
]);

// The menu's places and their sections are defined in lib/places.js.

// ── Shell ─────────────────────────────────────────────────────────────────────

function NotFound() {
  return (
    <div className="page">
      <h1>Page not found</h1>
      <p className="muted">
        There is no page at this address. It may be an old link. <a href="#/dashboard">Go to the dashboard</a>
      </p>
    </div>
  );
}

// Rail component lives in web/src/components/Rail.jsx

function Shell({ user, onSignOut }) {
  const route = useRoute();
  const canEdit = useCanEdit(route.projectId);
  const mainRef = useRef(null);
  usePageScroll(`${route.projectId || ''}:${route.tab}`, mainRef);
  usePointerGlow(mainRef, `${route.projectId || ''}:${route.tab}`);
  const [projects, setProjects] = useState(null);
  const [navOpen, setNavOpen] = useState(false);
  const [inboxCount, setInboxCount] = useState(0);
  const [collapsed, setCollapsed] = useState(() => {
    try {
      return localStorage.getItem('rail-collapsed') === '1';
    } catch {
      return false;
    }
  });
  // Rail width (expanded mode) — persisted in localStorage
  const [railWidth, setRailWidth] = useState(() => {
    try {
      const v = parseInt(localStorage.getItem('rail-w') || '', 10);
      return isNaN(v) ? DEFAULT_RAIL_W : Math.min(MAX_RAIL_W, Math.max(MIN_RAIL_W, v));
    } catch {
      return DEFAULT_RAIL_W;
    }
  });
  const [paletteOpen, setPaletteOpen]   = useState(false);
  const [shortcutsOpen, setShortcutsOpen] = useState(false);
  const inboxPollRef = useRef(null);
  // Ticket pre-fill for New Session dialog — set when user clicks
  // "Start session with this ticket" on the Tickets page.
  const [newSessionTicket, setNewSessionTicket] = useState(null);

  // Refs to keep key handler stale-closure-free
  const routeRef         = useRef(route);
  const userRef          = useRef(user);
  const paletteOpenRef   = useRef(paletteOpen);
  const shortcutsOpenRef = useRef(shortcutsOpen);
  const navOpenRef       = useRef(navOpen);
  routeRef.current         = route;
  userRef.current          = user;
  paletteOpenRef.current   = paletteOpen;
  shortcutsOpenRef.current = shortcutsOpen;
  navOpenRef.current       = navOpen;

  const loadProjects = useCallback(async () => {
    try {
      const r = await api.get('/api/projects');
      setProjects(r.projects || []);
    } catch {
      setProjects([]);
    }
  }, []);

  const loadInboxCount = useCallback(async () => {
    try {
      const r = await api.get('/api/inbox/count');
      setInboxCount(r.count ?? 0);
    } catch {
      // non-fatal — just don't update the badge
    }
  }, []);

  useEffect(() => {
    loadProjects();
    loadInboxCount();
    // Poll inbox count every 30 seconds
    inboxPollRef.current = setInterval(loadInboxCount, 30_000);
    return () => clearInterval(inboxPollRef.current);
  }, [loadProjects, loadInboxCount]);

  // Subscribe to portal-level SSE — live theme refresh
  useEffect(() => {
    const unsub = subscribeGlobal((event) => {
      if (event?.type === 'theme.changed') {
        fetchAndApplyTheme();
      }
    });
    return unsub;
  }, []);

  // Sync browser tab title and favicon with active template brand
  const [brandName, setBrandName] = useState(() => getTemplate(getActiveTemplateId())?.brand?.productName || 'Kyuubit');
  useEffect(() => {
    const onThemeChanged = () => {
      const tmpl = getTemplate(getActiveTemplateId());
      const productName = tmpl?.brand?.productName;
      if (productName) {
        document.title = productName;
        setBrandName(productName);
      }
      // Update favicon using faviconSvg (or logoSvg) from the template
      const svgSrc = tmpl?.brand?.faviconSvg || tmpl?.brand?.logoSvg;
      if (svgSrc) {
        const link = document.querySelector("link[rel='icon']");
        if (link) link.href = `data:image/svg+xml,${encodeURIComponent(svgSrc)}`;
      }
    };
    onThemeChanged(); // Run once on mount
    document.addEventListener('portal-theme-changed', onThemeChanged);
    return () => document.removeEventListener('portal-theme-changed', onThemeChanged);
  }, []);

  useEffect(() => {
    setNavOpen(false);
  }, [route.tab, route.projectId]);

  // ── Sign-out (shared by Rail and AppHeader) ───────────────────────────────
  const handleSignOut = useCallback(async () => {
    try { await api.post('/api/auth/logout'); } catch { /* best effort */ }
    onSignOut();
  }, [onSignOut]);

  // ── New session with pre-filled ticket (from Tickets page) ────────────────
  const handleNewSession = useCallback((ticket) => {
    setNewSessionTicket(ticket);
    navigate(`/p/${routeRef.current.projectId}/sessions`);
  }, []);

  // ── Shortcut handlers ─────────────────────────────────────────────────────
  useEffect(() => {
    const unPalette   = registerHandler('cmd_palette',     () => setPaletteOpen(true));
    const unShortcuts = registerHandler('shortcuts_sheet', () => setShortcutsOpen(true));
    return () => { unPalette(); unShortcuts(); };
  }, []);

  // ── Global keyboard handler ───────────────────────────────────────────────
  useEffect(() => {
    let firstKey     = null;
    let firstKeyTime = 0;
    const G_TIMEOUT  = 1500; // ms — window for second key of a sequence

    const onKeyDown = (e) => {
      // Never intercept while typing in a field
      if (isEditingField(e.target)) return;

      // Esc always closes open overlays from anywhere on the page,
      // even if focus is outside the dialog (e.g. on .shell).
      if (e.key === 'Escape' && !e.ctrlKey && !e.metaKey) {
        if (paletteOpenRef.current)   { setPaletteOpen(false);   return; }
        if (shortcutsOpenRef.current) { setShortcutsOpen(false); return; }
        // Close mobile nav drawer
        if (navOpenRef.current) { setNavOpen(false); return; }
      }

      // Let the palette / shortcuts dialogs handle their own keys
      if (paletteOpenRef.current || shortcutsOpenRef.current) return;

      // Suppress global shortcuts while any modal dialog is open (but still
      // let Esc bubble above so we can close dialogs with the g+key handler
      // doesn't accidentally fire while a dialog is in view).
      const hasOpenDialog = Boolean(
        document.querySelector('[role="dialog"][aria-modal="true"]'),
      );
      if (hasOpenDialog) return;

      const key = e.key.toLowerCase();
      const now = Date.now();

      // Ctrl+K / Cmd+K → open command palette
      if ((e.ctrlKey || e.metaKey) && key === 'k' && !e.shiftKey && !e.altKey) {
        e.preventDefault();
        setPaletteOpen(true);
        firstKey = null;
        return;
      }

      // Workspace shortcuts — route through the registry so IDE components
      // only need to registerHandler (no duplicate raw listeners anywhere)
      if (e.ctrlKey || e.metaKey) {
        if (key === 's' && !e.shiftKey && !e.altKey) {
          e.preventDefault(); triggerShortcut('ws_save'); return;
        }
        if (key === '`' && !e.shiftKey && !e.altKey) {
          e.preventDefault(); triggerShortcut('ws_term'); return;
        }
        if (e.shiftKey && e.key === 'E' && !e.altKey) {
          e.preventDefault(); triggerShortcut('ws_explore'); return;
        }
        if (e.shiftKey && e.key === 'G' && !e.altKey) {
          e.preventDefault(); triggerShortcut('ws_source'); return;
        }
      }

      // Alt+F → focus mode in a session (the conversation only)
      if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && key === 'f') {
        e.preventDefault(); triggerShortcut('ws_focus'); return;
      }

      // ? → open shortcuts sheet
      // Match e.key==='?' directly (produced by Shift+/ on US layout) or the
      // Shift+/ combination for non-US / headless layouts where e.key may be '/'.
      if ((e.key === '?' || (e.shiftKey && e.key === '/')) && !e.ctrlKey && !e.metaKey && !e.altKey) {
        e.preventDefault();
        setShortcutsOpen(true);
        firstKey = null;
        return;
      }

      // Begin two-key sequence: g + <letter>
      if (key === 'g' && !e.ctrlKey && !e.metaKey && !e.altKey) {
        firstKey     = 'g';
        firstKeyTime = now;
        return;
      }

      // Resolve two-key sequence
      if (firstKey === 'g' && now - firstKeyTime < G_TIMEOUT && !e.ctrlKey && !e.metaKey && !e.altKey) {
        firstKey = null;
        const pid = routeRef.current.projectId;
        const u   = userRef.current;
        switch (key) {
          case 's': navigate(pid ? `/p/${pid}/sessions`      : '/projects');      break;
          case 'w': navigate(pid ? `/p/${pid}/settings/repositories` : '/projects'); break;
          case 'r': if (pid) navigate(`/p/${pid}/reviews/code`);                  break;
          case 'k': if (pid) navigate(`/p/${pid}/knowledge`);                     break;
          case 'v': navigate(pid ? `/p/${pid}/vault`         : '/projects');      break;
          case 'c': if (pid) navigate(`/p/${pid}/create`);                        break;
          case 'i': navigate('/connect/tools');                                   break;
          case 'h': if (pid) navigate(`/p/${pid}/tests`);                         break;
          case 'p': navigate('/projects');                                         break;
          case 'b': navigate('/inbox');                                            break;
          case 'n': navigate('/connect/git');                              break;
          case 'j': navigate('/connect/tools');                                   break;
          case 'e': navigate('/api');                                              break;
          case 'm': if (u?.is_admin) navigate('/users');                          break;
          case 't': navigate('/settings');                                         break;
          case 'y': navigate('/config/sign-ins');                                  break;
          case 'x': navigate('/config');                                           break;
          case 'd': navigate('/dashboard');                                        break;
          case 'u': navigate('/usage');                                            break;
          default:  break;
        }
        return;
      }

      firstKey = null;
    };

    document.addEventListener('keydown', onKeyDown);
    return () => document.removeEventListener('keydown', onKeyDown);
  }, []); // empty — refs keep values current

  const toggleCollapse = () => {
    setCollapsed((c) => {
      const next = !c;
      try {
        localStorage.setItem('rail-collapsed', next ? '1' : '0');
      } catch {
        /* private mode */
      }
      return next;
    });
  };

  // Handle rail width change from separator drag / keyboard
  const handleRailWidthChange = useCallback((w, persist) => {
    setRailWidth(w);
    document.documentElement.style.setProperty('--rail-w', `${w}px`);
    if (persist) {
      try { localStorage.setItem('rail-w', String(w)); } catch {}
    }
  }, []);

  // Apply persisted rail width on mount
  useEffect(() => {
    document.documentElement.style.setProperty('--rail-w', `${railWidth}px`);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  // ── Old addresses and the landing page ───────────────────────────────────
  // Both use navigateReplace, so Back skips the old address instead of bouncing off it.
  const lastProjectId = () => {
    try { return localStorage.getItem('rail-last-project') || ''; } catch { return ''; }
  };
  const redirect = redirectFor(route, hashQuery(), {
    lastProjectId: lastProjectId(),
    lastCreateTab: readPageState(`create-tab:${route.projectId}`, ''),
  });
  useEffect(() => {
    if (!redirect) return;
    const { tab, projectId } = route;
    try {
      // /p/:pid/insights opens the Dashboard with that project preselected.
      if (tab === 'insights' && projectId) sessionStorage.setItem('dash-project', projectId);
      if (tab === 'integrations' && projectId) localStorage.setItem('rail-last-project', projectId);
    } catch { /* private mode */ }
    navigateReplace(redirect);
  }, [route]); // eslint-disable-line react-hooks/exhaustive-deps

  // Home: the last project's Overview, or All projects when it is gone (a list that failed to load is empty).
  useEffect(() => {
    if (route.projectId || route.tab !== 'home' || !projects) return;
    const last = lastProjectId();
    navigateReplace(projects.some((p) => p.id === last) ? href(last, 'overview') : '/projects');
  }, [route, projects]);

  // Resolve project object for pages that need it
  const currentProject = projects?.find((p) => p.id === route.projectId) ?? null;

  // navProjectId — the "currently selected" project for portal-scoped pages
  // (mirrors Rail's logic: prefer route.projectId, fall back to localStorage)
  const navProjectId = route.projectId || lastProjectId();
  // one load of the setup steps for the menu and the banner; refreshed on every route change
  const { steps: setupSteps, progress: setupProgress, sections: setupSections, reload: reloadSetup } =
    useProjectSetup(navProjectId, `${route.tab}/${(route.rest || []).join('/')}`, route.tab === 'overview');

  // Decide what to render in the main area
  const isSessionsRoute   = route.projectId && route.tab === 'sessions';
  const isNewProjectRoute = !route.projectId && route.tab === 'projects' && route.rest[0] === 'new';
  const isProjectsRoute   = !route.projectId && route.tab === 'projects' && !isNewProjectRoute;
  const isDashboardRoute  = !route.projectId && route.tab === 'dashboard';
  const isUsageRoute      = !route.projectId && route.tab === 'usage';
  const isAgentCoreRoute  = !route.projectId && route.tab === 'agentcore' && Boolean(user?.is_admin);
  const isOverviewRoute   = route.projectId && route.tab === 'overview';
  const isProjectSettingsRoute = route.projectId && route.tab === 'settings' && SETTINGS_SECTIONS.includes(route.rest[0]);
  const isReadinessRoute  = route.projectId && route.tab === 'readiness';
  const isAutofixRoute    = route.projectId && route.tab === 'autofix';
  const isPipelinesRoute  = route.projectId && route.tab === 'pipelines';
  const isCodeMapRoute    = route.projectId && route.tab === 'code-map';
  const isSettingsRoute   = !route.projectId && route.tab === 'settings';
  const isInboxRoute      = !route.projectId && route.tab === 'inbox';
  const isCreateRoute     = route.projectId && route.tab === 'create';
  const isKnowledgeRoute  = route.projectId && route.tab === 'knowledge';
  const isVaultRoute      = route.projectId && route.tab === 'vault';
  const isUsersRoute      = !route.projectId && route.tab === 'users';
  const isAccountRoute    = !route.projectId && route.tab === 'account';
  const isFeedbackRoute   = !route.projectId && route.tab === 'feedback';
  const isHelpRoute       = !route.projectId && route.tab === 'help';
  const isArchitectureRoute = !route.projectId && route.tab === 'architecture';
  const isOnboardingRoute = !route.projectId && route.tab === 'onboarding';
  const isLoopSpecsRoute  = route.projectId && route.tab === 'loop-specs';
  const isApiRoute        = !route.projectId && route.tab === 'api';
  const isConnectRoute     = !route.projectId && route.tab === 'connect';
  const isConfigRoute      = !route.projectId && route.tab === 'config';
  const isTestsRoute       = route.projectId && route.tab === 'tests';
  const isReviewsRoute     = route.projectId && route.tab === 'reviews';
  const isTicketsRoute     = route.projectId && route.tab === 'tickets';
  const isMailRoute        = route.projectId && route.tab === 'mail';
  const settingsSection = isProjectSettingsRoute ? route.rest[0] : null;

  return (
    <div
      className={`shell${collapsed ? ' rail-collapsed' : ''}${navOpen ? ' nav-open' : ''}`}
    >
      <a className="skip" href="#main">
        Skip to content
      </a>
      <ReauthPrompt />

      <Rail
        route={route}
        user={user}
        projects={projects}
        inboxCount={inboxCount}
        onSignOut={handleSignOut}
        onNavigate={() => setNavOpen(false)}
        collapsed={collapsed}
        onToggleCollapse={toggleCollapse}
        railWidth={railWidth}
        onRailWidthChange={handleRailWidthChange}
        setupProgress={setupProgress}
      />

      {/* Mobile drawer backdrop */}
      {navOpen && (
        <div
          className="drawer-backdrop"
          aria-hidden="true"
          onClick={() => setNavOpen(false)}
          onKeyDown={(e) => { if (e.key === 'Escape') setNavOpen(false); }}
        />
      )}

      {/* Right column: topbar (mobile) + app header + main */}
      <div className="shell-right">
        {/* Mobile topbar */}
        <div className="topbar">
          <button
            type="button"
            className="btn-icon"
            aria-label="Menu"
            onClick={() => setNavOpen((v) => !v)}
          >
            <Icon name="menu" />
          </button>
          <span className="topbar-title">{brandName}</span>
          <div style={{ marginLeft: 'auto', display: 'flex', gap: '4px' }}>
            <button
              type="button"
              className="btn-icon"
              aria-label="Command palette"
              onClick={() => setPaletteOpen(true)}
            >
              <Icon name="search" size={16} />
            </button>
          </div>
        </div>

        {/* App header — breadcrumb, palette trigger, theme, account */}
        <AppHeader
          route={route}
          user={user}
          projects={projects}
          inboxCount={inboxCount}
          onOpenPalette={() => setPaletteOpen(true)}
          onOpenShortcuts={() => setShortcutsOpen(true)}
          onSignOut={handleSignOut}
        />

        {/* A new key per page replays the short fade-in (CSS only, opacity only: a transform here would become the
            containing block of every fixed dialog inside the page, and a page must never wait for a script to show). */}
        <main
          ref={mainRef}
          key={`${route.projectId || ''}:${route.tab}`}
          id="main"
          className={`main main-enter${isSessionsRoute ? ' full-height' : ''}`}
          tabIndex={-1}
        >
          {!redirect && <SectionBar route={route} user={user} projectId={route.projectId} />}
          <CanEditContext.Provider value={canEdit}>
          {/* One line for a viewer; the pages not listed here say their own. */}
          {!redirect && !canEdit && !['overview', 'sessions', 'repositories', 'pull-requests', 'vault'].includes(placeOf(route)?.section.id ?? 'overview') && (
            <p className="viewer-note muted small">You can read this project. Editors and owners can make changes.</p>
          )}
          {(isSessionsRoute || settingsSection === 'repositories' || settingsSection === 'aws' || isCodeMapRoute) && <SetupBanner projectId={route.projectId} progress={setupProgress} />}
          {redirect || route.tab === 'home' ? null : isSessionsRoute ? (
            <SessionsShell
              projectId={route.projectId}
              project={currentProject}
              route={route}
              initialDialogTicket={newSessionTicket}
              onInitialDialogConsumed={() => setNewSessionTicket(null)}
            />
          ) : isNewProjectRoute ? (
            <NewProject user={user} createdId={route.rest[1]} step={route.rest[2]} onProjectsChange={loadProjects} />
          ) : isProjectsRoute ? (
            <Projects user={user} onProjectsChange={loadProjects} />
          ) : isDashboardRoute ? (
            <Dashboard user={user} projects={projects} />
          ) : isUsageRoute ? (
            <Usage projects={projects} />
          ) : isAgentCoreRoute ? (
            <AgentCore projects={projects} />
          ) : isOverviewRoute ? (
            <Overview projectId={route.projectId} project={currentProject} user={user} steps={setupSteps}
              progress={setupProgress} sections={setupSections} onReload={reloadSetup} />
          ) : isProjectSettingsRoute ? (
            <ProjectSettings projectId={route.projectId} section={settingsSection} itemId={route.rest[1]} user={user} />
          ) : isReadinessRoute ? (
            <ProjectPage projectId={route.projectId} user={user} title="Readiness">
              {({ repos, canEdit }) => (
                // The only page a checklist row asks to fix elsewhere is the pipeline alerts.
                <ProjectChecklists projectId={route.projectId} canEdit={canEdit} repos={repos}
                  onOpenTab={() => navigate(`/p/${route.projectId}/settings/alerts`)} />
              )}
            </ProjectPage>
          ) : isAutofixRoute ? (
            <ProjectPage projectId={route.projectId} user={user} title="Auto-fix">
              {({ members, canManage, toast, requestConfirm }) => (
                <AutoFix projectId={route.projectId} canManage={canManage} isAdmin={Boolean(user?.is_admin)} currentUserId={user?.id}
                  members={members} requestConfirm={requestConfirm} toast={toast} />
              )}
            </ProjectPage>
          ) : isPipelinesRoute ? (
            <ProjectPage projectId={route.projectId} user={user} title="Pipelines">
              {() => <Pipelines projectId={route.projectId} />}
            </ProjectPage>
          ) : isSettingsRoute ? (
            <Settings user={user} />
          ) : isInboxRoute ? (
            <Inbox />
          ) : isCreateRoute ? (
            <Create projectId={route.projectId} tab={route.rest?.[0]} />
          ) : isKnowledgeRoute ? (
            <Knowledge projectId={route.projectId} initialTab={route.rest?.[0]} />
          ) : isVaultRoute ? (
            <Vault projectId={route.projectId} user={user} />
          ) : isAccountRoute ? (
            <Account user={user} />
          ) : isFeedbackRoute ? (
            <Feedback user={user} route={route} />
          ) : isHelpRoute ? (
            <Help route={route} projectId={navProjectId} />
          ) : isArchitectureRoute ? (
            <Architecture route={route} />
          ) : isOnboardingRoute ? (
            <Onboarding route={route} onProjectsChange={loadProjects} />
          ) : isUsersRoute ? (
            <AdminPanel user={user} />
          ) : isLoopSpecsRoute ? (
            <LoopSpecs projectId={route.projectId} />
          ) : route.projectId && route.tab === 'automations' ? (
            <Automations key={route.projectId} projectId={route.projectId} />
          ) : isCodeMapRoute ? (
            <div className="page connect-hub">
              <PageHeader title="Code map" />
              <div className="connect-panel"><CodeMap projectId={route.projectId} /></div>
            </div>
          ) : isApiRoute ? (
            <ApiAccess />
          ) : isConnectRoute ? (
            <ConnectHub tab={route.rest?.[0]} user={user} projectId={navProjectId} />
          ) : isConfigRoute ? (
            <Configuration user={user} tab={route.rest?.[0]} />
          ) : isTestsRoute ? (
            <TestsPage projectId={route.projectId} route={route} />
          ) : isReviewsRoute ? (
            <ReviewsPage projectId={route.projectId} route={route} user={user} />
          ) : isTicketsRoute ? (
            <Tickets projectId={route.projectId} route={route} onNewSession={handleNewSession} />
          ) : isMailRoute ? (
            <Mail projectId={route.projectId} />
          ) : (
            <NotFound />
          )}
          </CanEditContext.Provider>
        </main>
      </div>

      {/* Global overlays */}
      <CommandPalette
        isOpen={paletteOpen}
        onClose={() => setPaletteOpen(false)}
        onOpenShortcuts={() => { setPaletteOpen(false); setShortcutsOpen(true); }}
        route={route}
        user={user}
      />
      <ShortcutsSheet
        isOpen={shortcutsOpen}
        onClose={() => setShortcutsOpen(false)}
      />
      <CatMascot projectId={route.projectId} inboxCount={inboxCount} route={route} user={user} />
    </div>
  );
}

// ── App root ─────────────────────────────────────────────────────────────────

export function App() {
  const [auth, setAuth] = useState({ loading: true });

  const load = useCallback(async () => {
    try {
      const s = await api.get('/api/auth/state');
      setAuth({ loading: false, needsSetup: s.needsSetup, user: s.user, googleEnabled: Boolean(s.googleEnabled), sessionExpired: Boolean(s.sessionExpired) });
    } catch (e) {
      setAuth({ loading: false, error: e });
    }
  }, []);

  useEffect(() => {
    load();
  }, [load]);

  // The session ended while the page was open (idle too long): go to the sign-in page with a notice.
  useEffect(() => {
    const onSignedOut = () => setAuth((a) => (a.user ? { loading: false, needsSetup: false, user: undefined, googleEnabled: a.googleEnabled, sessionExpired: true } : a));
    window.addEventListener('portal:signed-out', onSignedOut);
    return () => window.removeEventListener('portal:signed-out', onSignedOut);
  }, []);

  if (auth.loading) {
    return (
      <div className="splash">
        <div className="spinner" aria-label="Loading…" />
      </div>
    );
  }

  if (auth.error) {
    return (
      <div className="splash">
        <p className="muted">Could not reach the server. Please refresh.</p>
      </div>
    );
  }

  if (auth.needsSetup) {
    return <SetupWizard onDone={load} />;
  }

  // A reset link works whether or not someone is signed in on this browser.
  if (window.location.hash.startsWith('#/reset-password')) {
    return <ResetPassword onDone={() => { window.location.hash = '#/'; load(); }} />;
  }

  if (!auth.user) {
    if (window.location.hash.startsWith('#/accept-invite')) {
      return <AcceptInvite onDone={() => { window.location.hash = '#/'; load(); }} />;
    }
    return <Login onDone={load} googleEnabled={auth.googleEnabled} expired={Boolean(auth.sessionExpired)} />;
  }

  return <Shell user={auth.user} onSignOut={load} />;
}
