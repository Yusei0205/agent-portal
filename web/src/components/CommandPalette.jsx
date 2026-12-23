import { useEffect, useRef, useState } from 'react';
import { navigate } from '../lib/router.js';
import { PLACES, sectionsFor, sectionHref } from '../lib/places.js';
import { getTheme, setTheme } from '../lib/theme.js';
import { Icon } from './Icon.jsx';
import { HELP_TOPICS, plainText } from '../lib/help-content.js';
import { useOverlayDismiss } from '../lib/useOverlayDismiss.js';

// ── Page catalogue ────────────────────────────────────────────────────────────

// What the palette says about a section beyond its name. `id` keeps the id a page had before the menu changed;
// `keywords` are the names a page was known by, so the palette and the cat still find it.
const DETAILS = {
  overview:       { description: 'Project status and setup steps', keywords: ['setup', 'project setup'] },
  sessions:       { description: 'Start and manage agent sessions', keys: 'g s' },
  workflows:      { description: 'Scheduled and triggered agent runs' },
  'loop-specs':   { description: 'Specs that drive delegated sessions' },
  tickets:        { description: 'Jira tickets for this project' },
  mail:           { description: 'Project mail' },
  'code-reviews': { id: 'goto_reviews', description: 'Code reviews, branch scans & dashboard', keys: 'g r', keywords: ['reviews'] },
  'branch-scans': { description: 'Whole-branch code scans', keywords: ['reviews branch scans'] },
  tests:          { description: 'AI-assisted end-to-end and API tests', keys: 'g h' },
  'api-simulation': { description: 'A stand-in for an API that is not ready' },
  pipelines:      { description: 'CI runs and delivery', keywords: ['setup pipelines'] },
  autofix:        { description: 'Fix failing checks automatically', keywords: ['setup auto-fix'] },
  readiness:      { description: 'Readiness checklist', keywords: ['setup checklists'] },
  knowledge:      { description: 'Documents, decisions and learning', keys: 'g k' },
  learn:          { description: 'Learning material and quizzes' },
  vault:          { id: 'goto_vault_proj', description: 'Project secrets and files', keys: 'g v' },
  documents:      { description: 'Generate Word documents', keywords: ['create'] },
  diagrams:       { id: 'goto_create', description: 'Draw architecture and flow diagrams', keys: 'g c', keywords: ['create'] },
  decks:          { description: 'Generate slide decks and videos', keywords: ['create', 'video'] },
  blueprints:     { description: 'Plans drawn as diagrams and tasks', keywords: ['create blueprints'] },
  'cost-reviews': { description: 'AWS cost and architecture reviews', keywords: ['create cost review'] },
  'code-map':     { description: 'Functions, classes and files and how they connect' },
  repositories:   { id: 'goto_workspaces', description: 'Git repositories and named groups of them', keys: 'g w', keywords: ['workspaces', 'setup repositories'] },
  team:           { description: 'Members and what they may do', keywords: ['setup team', 'permissions'] },
  aws:            { description: 'AWS accounts for this project', keywords: ['workspaces aws', 'connections aws'] },
  alerts:         { description: 'Deploy failure alerts' },
  'pull-requests': { description: 'Pull request checks and merging', keywords: ['setup pull requests'] },
  dashboard:      { description: 'Portal-wide overview', keys: 'g d' },
  projects:       { description: 'All your projects', keys: 'g p' },
  inbox:          { description: 'Pending PR-review notifications', keys: 'g b' },
  git:            { id: 'goto_connections', description: 'Git hosts used to clone repositories', keys: 'g n', keywords: ['connections', 'git connections', 'connect'] },
  engines:        { id: 'goto_credentials', description: 'Your Codex, Kiro and Claude accounts', keys: 'g y', keywords: ['agent sign-ins', 'agent setup sign-ins', 'credentials'] },
  tools:          { id: 'goto_integrations', description: 'MCP tools and services, Jira and Google', keys: 'g j', keywords: ['connections', 'tools and services', 'integrations'] },
  telegram:       { description: 'Telegram bot' },
  'agent-files':  { id: 'goto_config', description: 'Edit ~/.codex, ~/.kiro and ~/.claude config', keys: 'g x', keywords: ['agent setup', 'configuration'] },
  profile:        { description: 'Your account' },
  usage:          { description: 'Dollars, credits and tokens by person, project and day', keys: 'g u' },
  api:            { description: 'Personal access tokens and MCP URL', keys: 'g e' },
  help:           { description: 'User guide to every feature of the portal' },
  onboarding:     { description: 'Walkthrough for new developers: frontend, backend, CI/CD, deployment, security' },
  architecture:   { description: 'How Kyuubit works: server, engines, data, cloud mode and where to change things' },
  feedback:       { description: 'Report a problem or an idea' },
  settings:       { description: 'Provider, tools and permissions', keys: 'g t' },
  users:          { description: 'Users, audit log and API tokens', keys: 'g m' },
  agentcore:      { description: 'AWS AgentCore services' },
};

export function buildNavItems(route, user) {
  const pid = route.projectId;
  // Every section the person can see; project ones only inside a project
  const items = PLACES.filter((p) => pid || p.scope === 'portal').flatMap((p) =>
    sectionsFor(p, user).map((s) => ({ id: `goto_${s.id}`, ...DETAILS[s.id], label: s.label, href: sectionHref(s, pid) })),
  );
  // One entry per guide topic, so "help reviews" jumps straight to it
  items.push(...HELP_TOPICS.map((t) => ({ id: `help_${t.id}`, label: `Help: ${t.title}`, description: plainText(t.summary), href: `#/help/${t.id}` })));
  return items;
}

function buildThemeItems(currentTheme) {
  return [
    { id: 'theme_light',  label: 'Theme: Light',  description: 'Switch to light theme',  action: () => setTheme('light'),  active: currentTheme === 'light'  },
    { id: 'theme_dark',   label: 'Theme: Dark',   description: 'Switch to dark theme',   action: () => setTheme('dark'),   active: currentTheme === 'dark'   },
    { id: 'theme_system', label: 'Theme: System', description: 'Follow your OS setting', action: () => setTheme('system'), active: currentTheme === 'system' },
  ];
}

// ── Fuzzy match ───────────────────────────────────────────────────────────────

/**
 * Returns true when every character in `query` appears in `text`
 * in order (case-insensitive). Empty query matches everything.
 */
function fuzzyMatch(query, text) {
  if (!query) return true;
  const q = query.toLowerCase();
  const t = text.toLowerCase();
  let qi = 0;
  for (let i = 0; i < t.length && qi < q.length; i++) {
    if (t[i] === q[qi]) qi++;
  }
  return qi === q.length;
}

function itemMatchesQuery(item, query) {
  if (!query) return true;
  return (
    fuzzyMatch(query, item.label) ||
    (item.description && fuzzyMatch(query, item.description)) ||
    !!item.keywords?.some((k) => fuzzyMatch(query, k))
  );
}

// ── Focus trap ────────────────────────────────────────────────────────────────

function useFocusTrap(ref, isOpen) {
  useEffect(() => {
    if (!isOpen || !ref.current) return;
    const el = ref.current;
    const getFocusable = () =>
      Array.from(el.querySelectorAll(
        'button:not(:disabled), [href], input:not(:disabled), [tabindex]:not([tabindex="-1"])',
      ));

    const onKeyDown = (e) => {
      if (e.key !== 'Tab') return;
      const focusable = getFocusable();
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last  = focusable[focusable.length - 1];
      if (e.shiftKey) {
        if (document.activeElement === first) { last.focus(); e.preventDefault(); }
      } else {
        if (document.activeElement === last)  { first.focus(); e.preventDefault(); }
      }
    };
    el.addEventListener('keydown', onKeyDown);
    return () => el.removeEventListener('keydown', onKeyDown);
  }, [ref, isOpen]);
}

// ── Key pill renderer ─────────────────────────────────────────────────────────

function KeyPills({ keys }) {
  if (!keys) return null;
  const parts = keys.split(' ');
  return (
    <span className="palette-item-keys" aria-label={`Shortcut: ${keys}`}>
      {parts.map((k, i) => (
        <kbd key={i} className="palette-key">{k}</kbd>
      ))}
    </span>
  );
}

// ── Command palette ───────────────────────────────────────────────────────────

/**
 * @param {{
 *   isOpen:          boolean,
 *   onClose:         () => void,
 *   onOpenShortcuts: () => void,
 *   route:           object,
 *   user:            object,
 * }} props
 */
export function CommandPalette({ isOpen, onClose, onOpenShortcuts, route, user }) {
  const [query, setQuery]         = useState('');
  const [activeIdx, setActiveIdx] = useState(0);
  const [theme, setThemeState]    = useState(() => getTheme());

  const dialogRef    = useRef(null);
  const inputRef     = useRef(null);
  const prevFocusRef = useRef(null);
  // Must be declared unconditionally — before any early return
  const activeItemRef = useRef(null);

  useFocusTrap(dialogRef, isOpen);

  // Track theme changes from outside
  useEffect(() => {
    const onStorage = () => setThemeState(getTheme());
    window.addEventListener('storage', onStorage);
    return () => window.removeEventListener('storage', onStorage);
  }, []);

  // Save focus and focus input on open
  useEffect(() => {
    if (isOpen) {
      prevFocusRef.current = document.activeElement;
      setTimeout(() => inputRef.current?.focus(), 0);
      setQuery('');
      setActiveIdx(0);
    } else {
      // Restore focus on close
      if (prevFocusRef.current && typeof prevFocusRef.current.focus === 'function') {
        prevFocusRef.current.focus();
      }
    }
  }, [isOpen]);

  // Build derived data unconditionally (hooks must not appear after this)
  const navItems    = buildNavItems(route, user);
  const themeItems  = buildThemeItems(theme);
  const actionItems = [
    { id: 'action_shortcuts', label: 'Keyboard shortcuts', description: 'Show all key bindings', keys: '?',
      action: () => { onClose(); onOpenShortcuts(); } },
    ...themeItems,
  ];
  const filteredNav    = navItems.filter(it => itemMatchesQuery(it, query));
  const filteredAction = actionItems.filter(it => itemMatchesQuery(it, query));
  const allItems   = [...filteredNav, ...filteredAction];
  const clampedIdx = Math.min(activeIdx, Math.max(0, allItems.length - 1));

  // Keep active item visible — must be before early return
  useEffect(() => {
    if (!isOpen) return;
    activeItemRef.current?.scrollIntoView({ block: 'nearest' });
  }, [clampedIdx, isOpen]);

  // Must be before early return — hook cannot be called after conditional return
  const overlayDismiss = useOverlayDismiss(onClose);

  if (!isOpen) return null;

  // Build sections (only non-empty)
  const sections = [];
  if (filteredNav.length > 0)    sections.push({ id: 'goto',    label: 'Go to',   items: filteredNav });
  if (filteredAction.length > 0) sections.push({ id: 'actions', label: 'Actions', items: filteredAction });

  const activateItem = (item) => {
    if (item.href) {
      navigate(item.href.replace(/^#/, ''));
      onClose();
    } else if (item.action) {
      item.action();
      // Theme actions can close immediately
      if (item.id.startsWith('theme_')) {
        setThemeState(getTheme());
        onClose();
      }
    }
  };

  const handleKeyDown = (e) => {
    if (e.key === 'Escape')    { e.preventDefault(); onClose(); return; }
    if (e.key === 'ArrowDown') { e.preventDefault(); setActiveIdx(i => Math.min(i + 1, allItems.length - 1)); return; }
    if (e.key === 'ArrowUp')   { e.preventDefault(); setActiveIdx(i => Math.max(i - 1, 0)); return; }
    if (e.key === 'Enter') {
      e.preventDefault();
      const item = allItems[clampedIdx];
      if (item) activateItem(item);
    }
  };

  let flatIdx = 0;

  return (
    <div
      className="palette-backdrop"
      onMouseDown={overlayDismiss.onMouseDown}
      onClick={overlayDismiss.onClick}
      role="presentation"
    >
      <div
        ref={dialogRef}
        className="palette-dialog"
        role="dialog"
        aria-modal="true"
        aria-label="Command palette"
        onKeyDown={handleKeyDown}
      >
        {/* Search — combobox pattern: input owns aria-expanded + aria-activedescendant */}
        <div className="palette-search-row">
          <span className="palette-search-icon" aria-hidden="true">
            <Icon name="search" size={16} />
          </span>
          <input
            ref={inputRef}
            id="palette-input"
            type="text"
            role="combobox"
            className="palette-search-input"
            placeholder="Search pages and actions…"
            value={query}
            onChange={(e) => { setQuery(e.target.value); setActiveIdx(0); }}
            aria-label="Search command palette"
            aria-autocomplete="list"
            aria-expanded={allItems.length > 0}
            aria-controls="palette-listbox"
            aria-activedescendant={
              allItems.length > 0 ? `palette-item-${allItems[clampedIdx]?.id}` : undefined
            }
            autoComplete="off"
          />
          <button
            type="button"
            className="palette-close-btn"
            onClick={onClose}
            aria-label="Close palette"
          >
            <Icon name="x" size={14} />
          </button>
        </div>

        {/* Results — listbox owned by the combobox input above */}
        <div
          id="palette-listbox"
          className="palette-results"
          role="listbox"
          aria-label="Commands"
        >
          {sections.length === 0 ? (
            <p className="palette-empty">No results for "{query}"</p>
          ) : (
            sections.map((section) => (
              <div key={section.id} role="group" aria-labelledby={`palette-sec-${section.id}`}>
                <div
                  id={`palette-sec-${section.id}`}
                  className="palette-section-label"
                  aria-hidden="true"
                >
                  {section.label}
                </div>
                {section.items.map((item) => {
                  const idx = flatIdx++;
                  const isActive = idx === clampedIdx;
                  return (
                    <button
                      key={item.id}
                      id={`palette-item-${item.id}`}
                      type="button"
                      role="option"
                      aria-selected={isActive}
                      ref={isActive ? activeItemRef : null}
                      className="palette-item"
                      /* tabIndex=-1: Tab key should not walk every option;
                         keyboard navigation is via ArrowUp/Down on the input. */
                      tabIndex={-1}
                      onClick={() => activateItem(item)}
                    >
                      <span className="palette-item-icon" aria-hidden="true">
                        {item.id.startsWith('goto_') ? (
                          <Icon name="external" size={15} />
                        ) : item.id.startsWith('theme_') ? (
                          item.id === 'theme_light' ? <Icon name="sun" size={15} /> :
                          item.id === 'theme_dark'  ? <Icon name="moon" size={15} /> :
                          <Icon name="monitor" size={15} />
                        ) : (
                          <Icon name="settings" size={15} />
                        )}
                      </span>
                      <span className="palette-item-body">
                        <span className="palette-item-label">
                          {item.label}
                          {item.active ? ' ✓' : ''}
                        </span>
                        {item.description && (
                          <span className="palette-item-desc">{item.description}</span>
                        )}
                      </span>
                      {item.keys && <KeyPills keys={item.keys} />}
                    </button>
                  );
                })}
              </div>
            ))
          )}
        </div>

        {/* Footer hints */}
        <div className="palette-footer" aria-hidden="true">
          <span className="palette-footer-hint">
            <kbd className="palette-key">↑↓</kbd> navigate
          </span>
          <span className="palette-footer-hint">
            <kbd className="palette-key">↵</kbd> open
          </span>
          <span className="palette-footer-hint">
            <kbd className="palette-key">Esc</kbd> close
          </span>
        </div>
      </div>
    </div>
  );
}
