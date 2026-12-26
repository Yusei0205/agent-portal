/**
 * IdeWorkspace — IDE-like session workspace.
 *
 * Layout:
 *   Header
 *   ┌─────────────────────────────────────────────────────┐
 *   │ Activity Bar │ Sidebar │ Editor │ Agent Panel       │
 *   ├─────────────────────────────────────────────────────┤
 *   │ (activity)   │            Terminal                  │
 *   └─────────────────────────────────────────────────────┘
 *   Status Bar
 *   Composer
 */

import { useCallback, useEffect, useRef, useState } from 'react';
import { useStopShortcut } from '../../lib/useStopShortcut.js';
import { addToHistory, idleHistory, stepHistory } from '../../lib/messageHistory.js';
import { parseMemoryNote, appendMemoryNote, parseShellCommand, sessionStatus } from '../../lib/session-status.js';
import {
  findMention, splitMentionPath, filterEntries, applyMention, searchHistory, backslashNewline, clearToLineStart,
} from '../../lib/composerKeys.js';
import { api } from '../../lib/api.js';
import { subscribeProject } from '../../lib/events.js';
import { navigate } from '../../lib/router.js';
import { reviewHandoffHref } from '../../lib/pullRequestCard.js';
import { registerHandler, registerShortcuts, triggerShortcut } from '../../lib/shortcuts.js';
import { Icon } from '../../components/Icon.jsx';
import { AttachmentPicker } from '../../components/AttachmentPicker.jsx';
import { useAttachmentLimits, formatMb, limitsHint } from '../../lib/attachment-limits.js';
import { SessionLive } from './SessionLive.jsx';
import { IdeHeader } from './IdeHeader.jsx';
import { IdeExplorer } from './IdeExplorer.jsx';
import { IdeEditor } from './IdeEditor.jsx';
import { DiffView, IdeSourceControl } from './IdeSourceControl.jsx';
import { SessionDelivery } from './SessionDelivery.jsx';
import { SessionCommandBar, SessionReviewOverview } from './SessionCommandBar.jsx';
import { SessionExecution } from './SessionExecution.jsx';
import { IdeTerminal } from './IdeTerminal.jsx';
import { IdeBrowser } from './IdeBrowser.jsx';
import { IdeAgents } from './IdeAgents.jsx';
import { resolveConversationPath } from '../../lib/conversationFiles.js';
import { IdeSessionPanel } from './IdeSessionPanel.jsx';
import { IdeStatusBar } from './IdeStatusBar.jsx';
import { IdeOutputs } from './IdeOutputs.jsx';
import { OUTPUT_FILES_CHANGED } from './AddToVaultButton.jsx';
import { OutputFilePreview } from './OutputFilePreview.jsx';
import { useCanEdit } from '../../lib/useProjectAccess.js';

// Pre-register workspace shortcuts so the palette / sheet always knows them
registerShortcuts([
  { id: 'ws_save',    keys: 'Ctrl S',       label: 'Save file',           group: 'Workspace' },
  { id: 'ws_term',    keys: 'Ctrl `',        label: 'Toggle terminal',     group: 'Workspace' },
  { id: 'ws_explore', keys: 'Ctrl Shift E', label: 'Toggle explorer',     group: 'Workspace' },
  { id: 'ws_source',  keys: 'Ctrl Shift G', label: 'Toggle source control', group: 'Workspace' },
  { id: 'ws_editor',  keys: 'Ctrl Shift B', label: 'Toggle editor panel', group: 'Workspace' },
  { id: 'ws_focus',   keys: 'Alt F',        label: 'Focus mode (conversation only)', group: 'Workspace' },
]);

// ── Local storage helpers ────────────────────────────────────────────────────

const LS_KEY = 'ide_layout';

function loadLayout() {
  try {
    const raw = localStorage.getItem(LS_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw);
    // Clamp persisted sidebar/editor widths to sensible bounds for the current
    // viewport.  A value saved on a wide desktop could leave almost no room for
    // the agent panel on a narrow screen.  The CSS mobile overrides also guard
    // against this, but JavaScript clamping prevents the flash of a mis-sized
    // layout before the first paint.
    const vw = typeof window !== 'undefined' ? window.innerWidth : 1280;
    if (parsed.sidebarW != null) {
      parsed.sidebarW = Math.max(140, Math.min(parsed.sidebarW, Math.floor((vw - 40) * 0.45)));
    }
    if (parsed.editorW != null) {
      parsed.editorW = Math.max(200, Math.min(parsed.editorW, Math.floor((vw - 40) * 0.6)));
    }
    return parsed;
  } catch { return {}; }
}

function saveLayout(layout) {
  try { localStorage.setItem(LS_KEY, JSON.stringify(layout)); } catch { /* ignore */ }
}

// ── Resize hooks ──────────────────────────────────────────────────────────────

/**
 * Horizontal resize hook (X axis).
 * onEnd receives the final clamped size so persist callbacks don't close over stale state.
 */
function useResize(initial, min, max, onEnd, invert = false) {
  const [size, setSize] = useState(initial);
  const dragging = useRef(false);
  const startPos = useRef(0);
  const startSize = useRef(0);

  const onMouseDown = useCallback((e) => {
    e.preventDefault();
    dragging.current = true;
    startPos.current = e.clientX;
    startSize.current = size;

    let lastSize = size;
    const onMove = (ev) => {
      if (!dragging.current) return;
      // A panel on the right edge grows when its handle is dragged to the left.
      const delta = invert ? startPos.current - ev.clientX : ev.clientX - startPos.current;
      lastSize = Math.min(max, Math.max(min, startSize.current + delta));
      setSize(lastSize);
    };
    const onUp = () => {
      dragging.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (onEnd) onEnd(lastSize); // pass final size so caller doesn't use stale closure
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [size, min, max, onEnd, invert]);

  return [size, setSize, onMouseDown];
}

/**
 * Vertical resize hook (Y axis — drag up to grow).
 * onEnd receives the final clamped size.
 */
function useResizeY(initial, min, max, onEnd) {
  const [size, setSize] = useState(initial);
  const dragging = useRef(false);
  const startPos = useRef(0);
  const startSize = useRef(0);

  const onMouseDown = useCallback((e) => {
    e.preventDefault();
    dragging.current = true;
    startPos.current = e.clientY;
    startSize.current = size;

    let lastSize = size;
    const onMove = (ev) => {
      if (!dragging.current) return;
      const delta = startPos.current - ev.clientY; // drag up = bigger terminal
      lastSize = Math.min(max, Math.max(min, startSize.current + delta));
      setSize(lastSize);
    };
    const onUp = () => {
      dragging.current = false;
      document.removeEventListener('mousemove', onMove);
      document.removeEventListener('mouseup', onUp);
      if (onEnd) onEnd(lastSize); // pass final size
    };
    document.addEventListener('mousemove', onMove);
    document.addEventListener('mouseup', onUp);
  }, [size, min, max, onEnd]);

  return [size, setSize, onMouseDown];
}

/** The side panel's tabs: one strip to switch between them without going back to the activity bar. */
const PANEL_TABS = [
  ['explorer', 'Files'],
  ['source', 'Changes'],
  ['browser', 'Browser'],
  ['outputs', 'Outputs'],
  ['agents', 'Agents'],
  ['session', 'Session'],
];

// ── Activity bar button ───────────────────────────────────────────────────────

function ActivityBtn({ icon, label, active, onClick, badge, flash }) {
  return (
    <button
      type="button"
      className={`ide-activity-btn${active ? ' is-active' : ''}${flash && !active ? ' ide-activity-btn--flash' : ''}`}
      onClick={onClick}
      aria-label={badge ? `${label} (${badge})` : label}
      aria-pressed={active}
      title={label}
    >
      <Icon name={icon} size={17} />
      {badge > 0 && (
        <span className="ide-activity-badge" aria-hidden="true">{badge > 99 ? '99+' : badge}</span>
      )}
    </button>
  );
}

// ── Composer localStorage keys / resize ──────────────────────────────────────

const LS_COMPOSER_HEIGHT = 'ide_composer_height';

/** Smallest composer height: one text line (32px) plus the composer's 16px padding. */
const COMPOSER_MIN_H = 48;

/** Clamp a composer height: one line minimum, max 70 % of the viewport. */
function clampComposerH(h) {
  return Math.min(Math.floor(window.innerHeight * 0.7), Math.max(COMPOSER_MIN_H, h));
}

function loadComposerH() {
  try {
    const raw = localStorage.getItem(LS_COMPOSER_HEIGHT);
    if (!raw) return null;
    const h = Number(raw);
    return isNaN(h) ? null : clampComposerH(h);
  } catch { return null; }
}

function saveComposerH(h) {
  try {
    if (h == null) { localStorage.removeItem(LS_COMPOSER_HEIGHT); }
    else           { localStorage.setItem(LS_COMPOSER_HEIGHT, String(h)); }
  } catch { /* ignore */ }
}

// ── Composer bar ──────────────────────────────────────────────────────────────

/**
 * True when the text is a "/name" command, as the server reads it (server/workflows/session-commands.ts):
 * a message that starts with a path, such as "/src/app.ts fails", is an ordinary message.
 */
export function isSlashCommand(text) {
  return /^\/[A-Za-z0-9][\w.-]{0,63}(?::[A-Za-z0-9][\w.-]{0,63}){0,3}(?:\s|$)/.test(text.trim());
}

/** What the command menu shows next to a command that is not one of the portal's own. */
const COMMAND_SOURCE_LABEL = { command: 'your command', skill: 'skill' };

/**
 * The choices behind "/model" and "/agent", as the command itself lists them: the models of the session's sign-in, or the
 * owner's agents, with "default" first. Used by the command menu and by the dropdowns under the message box.
 */
function loadChoiceOptions(kind, workflow) {
  const load = kind === 'model'
    ? api.get(`/api/engines/${encodeURIComponent(workflow.engine)}/models${workflow.credential_id ? `?credentialId=${encodeURIComponent(workflow.credential_id)}` : ''}`)
      .then((d) => (d.models ?? []).map((m) => ({ value: m.id, label: m.label && m.label !== m.id ? `${m.id} (${m.label})` : m.id, current: m.id === workflow.model })))
    : api.get(`/api/user-config/agents?engine=${encodeURIComponent(workflow.engine)}`)
      .then((d) => (d.agents ?? []).map((a) => ({ value: a.name, label: a.name, hint: a.description, current: a.name === workflow.lead_agent })));
  return load.then((items) => [
    { value: 'default', label: 'default', hint: kind === 'model' ? 'the engine’s own default' : 'no lead agent', current: kind === 'model' ? !workflow.model : !workflow.lead_agent },
    ...items,
  ]);
}

/** A small dropdown chip under the message box (Model, Agent): opens upward, loads its choices when opened. */
function PickerChip({ label, value, load, onPick, disabled }) {
  const [open, setOpen] = useState(false);
  const [items, setItems] = useState(null);
  const ref = useRef(null);
  useEffect(() => {
    if (!open) return undefined;
    let live = true;
    setItems(null);
    load().then((i) => { if (live) setItems(i); }).catch(() => { if (live) setItems([]); });
    const away = (e) => { if (ref.current && !ref.current.contains(e.target)) setOpen(false); };
    const esc = (e) => { if (e.key === 'Escape') setOpen(false); };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc);
    return () => { live = false; document.removeEventListener('mousedown', away); document.removeEventListener('keydown', esc); };
  }, [open]); // eslint-disable-line react-hooks/exhaustive-deps
  return (
    <span className="ws-chip-wrap" ref={ref}>
      <button type="button" className="ws-chip" aria-haspopup="listbox" aria-expanded={open} disabled={disabled} onClick={() => setOpen((o) => !o)}>
        <span className="ws-chip-label">{label}</span> <b>{value}</b> <Icon name="chevronDown" size={9} />
      </button>
      {open && (
        <ul className="ws-menu ws-chip-menu" role="listbox" aria-label={label}>
          {items === null && <li className="ws-menu-note">Loading…</li>}
          {items !== null && items.length === 0 && <li className="ws-menu-note">Nothing to choose from.</li>}
          {(items ?? []).map((o) => (
            <li key={o.value} role="option" aria-selected={o.current} onClick={() => { setOpen(false); onPick(o.value); }}>
              <code className="ws-menu-key">{o.current ? '● ' : ''}{o.label}</code>
              {o.hint && <span className="ws-menu-desc">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
    </span>
  );
}

/** Suggestions shown after a finished turn: they fill the box (nothing is sent) so the person can edit them first. */
const FOLLOW_UPS = [
  { label: 'Refine the result', text: 'Refine the result: ' },
  { label: 'Review the changes', text: '/review' },
  { label: 'Explain what you did', text: 'Explain what you did and why, step by step.' },
  { label: 'Run the tests', text: 'Run the tests and fix any failures.' },
];

export function ComposerBar({
  workflow,
  projectId,
  onSent,
  idleStopped,
  onDismissIdle,
  onOptimisticSend,
  onSendSuccess,
  onSendError,
  onCommandDone,
  onShellCommand,
}) {
  const [message, setMessage] = useState('');
  const [memoryNote, setMemoryNote] = useState(''); // what a "#note" just saved, shown for a few seconds
  useEffect(() => {
    if (!memoryNote) return undefined;
    const t = setTimeout(() => setMemoryNote(''), 7000);
    return () => clearTimeout(t);
  }, [memoryNote]);
  // A draft left by the New session dialog (e.g. "Update docs & skills"): shown in the box, never sent for the person.
  useEffect(() => {
    if (!workflow?.id) return;
    try {
      const key = `session-draft:${workflow.id}`;
      const draft = sessionStorage.getItem(key);
      if (draft) { sessionStorage.removeItem(key); setMessage((m) => m || draft); }
    } catch { /* storage unavailable: no draft */ }
  }, [workflow?.id]);
  const attachmentDetails = useRef([]);
  const [attachmentIds, setAttachmentIds] = useState([]);
  // 50 MB each on the cloud portal (files go straight to storage), 2 MB each on a local install; the portal says which.
  const attachLimits = useAttachmentLimits(workflow?.engine ?? '');
  const [attachmentsBusy, setAttachmentsBusy] = useState(false);
  const [attachmentReset, setAttachmentReset] = useState(0);
  const attachmentInputRef = useRef(null);
  const attachmentsChanged = useCallback((ids, uploading, files) => { attachmentDetails.current = files; setAttachmentIds(ids); setAttachmentsBusy(uploading); }, []);
  const [commands, setCommands] = useState(null);
  const [searching, setSearching] = useState(false); // Ctrl+R history search
  const [mentionOff, setMentionOff] = useState(null); // start of an @mention whose list was closed with Esc
  const [menuIdx, setMenuIdx]   = useState(0);
  const [busy, setBusy]       = useState(false);
  // Resume state — shown when workflow.resumable and not running
  const [resuming, setResuming]       = useState(false);
  const [resumeError, setResumeError] = useState(null);
  // A message sent while the agent is mid-turn is read when that turn ends (the agent does not see it before).
  const [queuedNote, setQueuedNote] = useState(false);
  const [queuedTexts, setQueuedTexts] = useState([]); // what was sent mid-turn, listed until the turn ends
  const [stoppingNow, setStoppingNow] = useState(false);
  // null = auto-grow with content; number = manually set height in pixels
  const [composerH, setComposerH] = useState(() => loadComposerH());
  const textareaRef = useRef(null);
  // Up arrow brings back what was sent before, as in a terminal. The list comes from the session's saved messages
  // and grows with what is sent here.
  const historyRef = useRef({ items: [], nav: { index: 0, draft: '' } });
  const composerRef = useRef(null);
  const rowRef      = useRef(null); // the input row: the height the person drags is this row's, not the whole box
  const isDragging  = useRef(false);
  const dragStartY  = useRef(0);
  const dragStartH  = useRef(0);

  const isRunning = workflow?.status === 'running' || workflow?.status === 'pending';
  useEffect(() => { if (!isRunning) { setQueuedNote(false); setQueuedTexts([]); setStoppingNow(false); } }, [isRunning]);

  // Esc or Ctrl+C stops the current turn, as in the terminal agents (Ctrl+C still copies when text is selected).
  // Tool mode, as in the CLI's mode switch: ask before tools run, or trust them all. Alt+M or the chip below the box.
  // Trusting needs a second press within a few seconds, so a stray key never lets the agent run commands unasked.
  const trusted = Boolean(workflow?.trust_tools);
  const asking = workflow?.engine === 'cursor'
    ? 'Cursor cannot ask: file edits run without asking and other commands are refused'
    : 'Tools ask before running';
  const [trustArmed, setTrustArmed] = useState(false);
  useEffect(() => {
    if (!trustArmed) return undefined;
    const t = setTimeout(() => setTrustArmed(false), 4000);
    return () => clearTimeout(t);
  }, [trustArmed]);
  // A portal command sent on its own (the draft in the box is left alone), e.g. from the dropdowns under the box.
  const runCommand = async (text, failure) => {
    try {
      await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/message`, { message: text, attachmentIds: [] });
      if (onCommandDone) onCommandDone();
    } catch (e) { setResumeError(e?.message || failure); }
  };
  // Plan mode: the agent reads and plans and changes nothing until it is turned off (/plan on, /plan off).
  const planOn = Boolean(workflow?.plan_mode);
  const togglePlanMode = () => { if (workflow?.id && !isRunning) runCommand(planOn ? '/plan off' : '/plan on', 'Could not change plan mode.'); };
  const toggleToolMode = async () => {
    if (!workflow?.id) return;
    if (!trusted && !trustArmed) { setTrustArmed(true); return; }
    setTrustArmed(false);
    await runCommand(trusted ? '/tools ask' : '/tools trust', 'Could not change the tool mode.');
  };
  const [stopHint, setStopHint] = useState('');
  const stopTurn = useCallback(async () => {
    if (!workflow?.id) return;
    setStopHint('Stopping…');
    try { await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/cancel`, { source: 'shortcut' }); setStopHint('Stopped'); }
    catch (e) { setStopHint(''); setResumeError(e?.message || 'Could not stop the current turn.'); }
  }, [projectId, workflow?.id]);
  useStopShortcut(isRunning, stopTurn);
  useEffect(() => { if (!isRunning && stopHint === 'Stopping…') setStopHint('Stopped'); if (isRunning && stopHint === 'Stopped') setStopHint(''); }, [isRunning, stopHint]);

  // The repositories are cloned into the session's storage in the background: say so, and hold the message box until
  // that is done (a message sent meanwhile would only wait for it). A preparation stuck for over 6 minutes is ignored.
  const repoKey = Array.isArray(workflow?.repo_ids) ? workflow.repo_ids.join(',') : '';
  const [cloning, setCloning] = useState(false);
  const [prep, setPrep] = useState(null);
  useEffect(() => {
    if (!workflow?.id || !repoKey) { setCloning(false); setPrep(null); return undefined; }
    let cancelled = false;
    let timer = null;
    let wasRunning = false;
    const tick = async () => {
      try {
        const d = await api.get(`/api/projects/${projectId}/workflows/${workflow.id}/repo-prep`);
        if (cancelled) return;
        const p = d.prep;
        // A server instance that has not seen the status yet answers with nothing: keep waiting, do not unlock.
        if (!p && wasRunning) { timer = setTimeout(tick, 3000); return; }
        const live = p?.state === 'running' && Date.now() - new Date(p.at).getTime() < 17 * 60_000;
        wasRunning = Boolean(live);
        setCloning(Boolean(live));
        setPrep(p ?? null);
        if (live) timer = setTimeout(tick, 3000);
      } catch {
        if (!cancelled) setCloning(false);
      }
    };
    tick();
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [workflow?.id, repoKey, projectId]);

  // Progress panel: while cloning, and the outcome afterwards (a result stays for a little, or until dismissed).
  const [dismissed, setDismissed] = useState(false);
  const items = prep?.items ?? [];
  const total = items.length || repoKey.split(',').filter(Boolean).length;
  const doneCount = items.filter((i) => i.state === 'done').length;
  const failedCount = items.filter((i) => i.state === 'failed').length;
  const overallPct = items.length
    ? Math.round(items.reduce((a, i) => a + (i.state === 'done' ? 100 : (typeof i.percent === 'number' ? i.percent : 0)), 0) / items.length)
    : 0;
  const recentlyFinished = prep && prep.state !== 'running' && Date.now() - new Date(prep.at).getTime() < 3 * 60_000;
  // A failure stays on screen until it is dismissed or fixed: it needs the person to act.
  const showPanel = !dismissed && (cloning || prep?.state === 'failed' || prep?.problem || (recentlyFinished && prep.state === 'done' && items.length > 0));
  const [retrying, setRetrying] = useState(false);
  const retryClone = async () => {
    setRetrying(true);
    try {
      const d = await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/repo-prep`, {});
      setPrep(d.prep ?? null);
      setCloning(d.prep?.state === 'running');
      setDismissed(false);
    } catch { /* the panel keeps showing the failure */ }
    finally { setRetrying(false); }
  };
  useEffect(() => { setDismissed(false); }, [workflow?.id, cloning]);
  useEffect(() => {
    if (!prep || prep.state !== 'done' || cloning) return undefined;
    const t = setTimeout(() => setDismissed(true), 25_000);
    return () => clearTimeout(t);
  }, [prep?.state, prep?.at, cloning]);

  const enginePlaceholder = isRunning
    ? 'Queue a follow-up for when this turn ends…'
    : workflow?.plan_mode
    ? 'Plan mode: say what you want planned…'
    : workflow?.engine === 'kiro'
      ? 'Ask Kiro to continue, refine, or run another task…'
      : workflow?.engine === 'claude-code'
      ? 'Ask Claude to continue, refine, or run another task…'
      : workflow?.engine === 'cursor'
      ? 'Ask Cursor to continue, refine, or run another task…'
      : 'Ask the agent to continue, refine, or run another task…';

  // Command menu: opens while a "/command" is being typed (no space yet). Names that start with what was typed
  // come first, then names that contain it.
  const typedCommand = !searching && message.startsWith('/') && !/\s/.test(message) ? message.slice(1).toLowerCase() : null;
  const menuItems = typedCommand === null || !commands
    ? []
    : [
      ...commands.filter((c) => c.name.startsWith(typedCommand)),
      ...(typedCommand ? commands.filter((c) => !c.name.startsWith(typedCommand) && c.name.includes(typedCommand)) : []),
    ];
  const showMenu = menuItems.length > 0;
  // "/model " and "/agent ": the choices are listed to pick from (arrow keys + Enter), as in the CLI, instead of
  // typing a name. The list is the one the command itself prints (models of the session's sign-in, the owner's agents).
  const argMatch = searching ? null : /^\/(model|agent) ([^\n]*)$/i.exec(message);
  const argCmd = argMatch ? argMatch[1].toLowerCase() : null;
  const argQuery = argMatch ? argMatch[2].trim().toLowerCase() : '';
  const [argOptions, setArgOptions] = useState({ cmd: null, items: [] });
  useEffect(() => {
    if (!argCmd || !workflow?.id || argOptions.cmd === `${workflow.id}:${argCmd}`) return undefined;
    let cancelled = false;
    const key = `${workflow.id}:${argCmd}`;
    loadChoiceOptions(argCmd, workflow)
      .then((items) => { if (!cancelled) setArgOptions({ cmd: key, items }); })
      .catch(() => { if (!cancelled) setArgOptions({ cmd: key, items: [] }); });
    return () => { cancelled = true; };
  }, [argCmd, workflow?.id, workflow?.engine, workflow?.credential_id, workflow?.model, workflow?.lead_agent, argOptions.cmd]);
  const argItems = argCmd && argOptions.cmd === `${workflow?.id}:${argCmd}`
    ? argOptions.items.filter((o) => !argQuery || o.value.toLowerCase().includes(argQuery) || o.label.toLowerCase().includes(argQuery))
    : [];
  const showArgMenu = !showMenu && argItems.length > 0 && !argItems.some((o) => o.value.toLowerCase() === argQuery);
  // Ctrl+R: search the messages sent before (the box holds the search words until one is picked).
  const historyHits = searching ? searchHistory(historyRef.current.items, message) : [];
  // "@path": files of the session's working copy, one folder level at a time, as in the CLI.
  const [caret, setCaret] = useState(0);
  const foundMention = !searching && !showMenu && !showArgMenu && !message.startsWith('/') ? findMention(message, caret) : null;
  const mention = foundMention && foundMention.start !== mentionOff ? foundMention : null;
  const mentionPath = mention ? splitMentionPath(mention.query) : null;
  const dirKey = mentionPath && workflow?.id ? `${workflow.id}:${mentionPath.dir}` : null;
  const dirCache = useRef(new Map());
  const [, setDirTick] = useState(0);
  useEffect(() => {
    if (!dirKey || dirCache.current.has(dirKey)) return;
    dirCache.current.set(dirKey, null);
    api.get(`/api/workflows/${workflow.id}/ide/tree?scope=work&path=${encodeURIComponent(mentionPath.dir)}`)
      .then((d) => dirCache.current.set(dirKey, d.entries ?? []))
      .catch(() => dirCache.current.set(dirKey, []))
      .finally(() => setDirTick((t) => t + 1));
  }, [dirKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const mentionItems = mention && dirKey ? filterEntries(dirCache.current.get(dirKey) ?? [], mentionPath.name) : [];
  const showMentionMenu = mentionItems.length > 0;
  const showSlashHint = !searching && isSlashCommand(message) && !showMenu && !showArgMenu;

  useEffect(() => {
    if (!workflow?.id) return undefined;
    let live = true;
    historyRef.current = { items: [], nav: idleHistory([]) };
    api.get(`/api/projects/${projectId}/workflows/${workflow.id}/message-history`)
      .then((d) => {
        if (!live) return;
        const items = (d.messages ?? []).reduce((list, m) => addToHistory(list, m), historyRef.current.items);
        historyRef.current = { items, nav: idleHistory(items) };
      })
      .catch(() => { /* the arrow keys then recall only what is sent from this page */ });
    return () => { live = false; };
  }, [projectId, workflow?.id]);

  // The session's commands: the portal's, /init and /review, and the owner's own commands and skills.
  useEffect(() => { setCommands(null); }, [workflow?.id, workflow?.engine]);
  // Fetched as soon as the session is known, not on the first "/" keystroke, so the menu is ready when it is typed.
  useEffect(() => {
    if (commands || !workflow?.id) return;
    api.get(`/api/projects/${projectId}/workflows/${workflow.id}/commands`)
      .then((d) => setCommands(d.commands ?? []))
      .catch(() => setCommands([]));
  }, [commands, projectId, workflow?.id]);

  useEffect(() => { setMenuIdx(0); }, [typedCommand, argCmd, argQuery, mention?.query, searching, searching ? message : '']);
  // A change of model or agent made elsewhere (or by the command) must show on the next listing.
  useEffect(() => { setArgOptions({ cmd: null, items: [] }); }, [workflow?.id, workflow?.model, workflow?.lead_agent]);

  const pickCommand = (c) => {
    // Commands whose usage has no argument placeholder (e.g. "/help") send immediately.
    // Commands that expect an argument (e.g. "/model <name>") fill the box so the user can complete it.
    if (c.usage === `/${c.name}`) {
      send(`/${c.name}`);
    } else {
      setMessage(`/${c.name} `);
      textareaRef.current?.focus();
    }
  };

  const pickMention = (entry) => {
    if (!mention || !entry) return;
    const r = applyMention(message, mention, entry.path, entry.type === 'directory');
    setMessage(r.value);
    setCaret(r.caret);
    setTimeout(() => { const t = textareaRef.current; if (t) { t.focus(); t.setSelectionRange(r.caret, r.caret); } setCaret(r.caret); }, 0);
  };

  // Auto-resize textarea height when in auto-grow mode
  useEffect(() => {
    const el = textareaRef.current;
    if (!el) return;
    if (composerH !== null) {
      el.style.height = ''; // manual mode: CSS (flex) drives the height
    } else {
      el.style.height = 'auto';
      el.style.height = `${el.scrollHeight}px`;
    }
  }, [message, composerH]);

  // Clamp the persisted height whenever the viewport resizes
  useEffect(() => {
    const onResize = () => setComposerH((h) => (h == null ? null : clampComposerH(h)));
    window.addEventListener('resize', onResize, { passive: true });
    return () => window.removeEventListener('resize', onResize);
  }, []);

  // ── Drag-handle pointer events (pointer capture → no text selection) ─────

  const onHandlePointerDown = (e) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    isDragging.current = true;
    dragStartY.current = e.clientY;
    // Start from measured height when still in auto-grow mode
    dragStartH.current = composerH !== null
      ? composerH
      : (rowRef.current?.offsetHeight ?? 48);
  };

  const onHandlePointerMove = (e) => {
    if (!isDragging.current) return;
    const delta = dragStartY.current - e.clientY; // drag up → taller
    setComposerH(clampComposerH(dragStartH.current + delta));
  };

  const onHandlePointerUp = (e) => {
    if (!isDragging.current) return;
    isDragging.current = false;
    const delta = dragStartY.current - e.clientY;
    const newH  = clampComposerH(dragStartH.current + delta);
    setComposerH(newH);
    saveComposerH(newH);
  };

  // Drag interrupted (touch cancel, capture lost): keep and save the height reached so far.
  const onHandlePointerCancel = () => {
    if (!isDragging.current) return;
    isDragging.current = false;
    setComposerH((h) => { saveComposerH(h); return h; });
  };

  // Double-click the handle → reset to auto-grow and clear saved height
  const onHandleDoubleClick = () => {
    setComposerH(null);
    saveComposerH(null);
  };

  // Keyboard resize: Arrow ±16 px (Shift ±64 px), Home → min, End → max
  const onHandleKeyDown = (e) => {
    const SMALL = 16;
    const LARGE = 64;
    const maxH  = Math.floor(window.innerHeight * 0.7);
    let handled = true;
    if (e.key === 'ArrowUp') {
      const step    = e.shiftKey ? LARGE : SMALL;
      const current = composerH ?? (rowRef.current?.offsetHeight ?? 48);
      const newH    = clampComposerH(current + step);
      setComposerH(newH);
      saveComposerH(newH);
    } else if (e.key === 'ArrowDown') {
      if (composerH != null) {
        const step = e.shiftKey ? LARGE : SMALL;
        const newH = clampComposerH(composerH - step);
        setComposerH(newH);
        saveComposerH(newH);
      }
    } else if (e.key === 'Home') {
      setComposerH(COMPOSER_MIN_H);
      saveComposerH(COMPOSER_MIN_H);
    } else if (e.key === 'End') {
      setComposerH(maxH);
      saveComposerH(maxH);
    } else {
      handled = false;
    }
    if (handled) e.preventDefault();
  };

  const handleResume = async () => {
    if (resuming || !workflow) return;
    setResuming(true);
    setResumeError(null);
    try {
      await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/resume`, {});
      if (onSent) onSent();
      textareaRef.current?.focus();
    } catch (e) {
      setResumeError(e.message);
    } finally {
      setResuming(false);
    }
  };

  const send = async (textOverride) => {
    // send is also the Send button's click handler, so only a string is a command picked from the menu.
    const text = (typeof textOverride === 'string' ? textOverride : message).trim() || (attachmentIds.length ? 'Please read the attached files.' : '');
    if (!text || busy || attachmentsBusy) return;
    // "!command": typed into the session's terminal, which opens. Nothing goes to the agent.
    const shell = typeof textOverride === 'string' ? null : parseShellCommand(text);
    if (shell && onShellCommand && !attachmentIds.length) {
      const items = addToHistory(historyRef.current.items, text);
      historyRef.current = { items, nav: idleHistory(items) };
      setMessage('');
      setResumeError(null);
      onShellCommand(shell);
      return;
    }
    // "#note": added to the owner's CLAUDE.md in Agent files, for the runs that come after.
    const note = typeof textOverride === 'string' ? null : parseMemoryNote(text);
    if (note && !attachmentIds.length) {
      if (workflow?.engine !== 'claude-code') { setResumeError('Memory notes are saved to CLAUDE.md, so they work in Claude Code sessions only. Start the message with "# " to send it as text.'); return; }
      setBusy(true);
      setResumeError(null);
      try {
        let existing = '';
        try { existing = (await api.get('/api/user-config/claude/file?path=CLAUDE.md')).content ?? ''; }
        catch (e) { if (e?.status !== 404) throw e; }
        await api.put('/api/user-config/claude/file', { path: 'CLAUDE.md', content: appendMemoryNote(existing, note) });
        setMemoryNote(`Saved to your CLAUDE.md in Agent files, used from the next turn: ${note}`);
        const items = addToHistory(historyRef.current.items, text);
        historyRef.current = { items, nav: idleHistory(items) };
        setMessage('');
      } catch (e) { setResumeError(e?.message || 'Could not save the note.'); }
      finally { setBusy(false); }
      return;
    }
    const sentAttachments = [...attachmentIds];
    const isSlash = isSlashCommand(text);
    if (isSlash && sentAttachments.length) {
      setResumeError('Send attachments with a message, not a slash command.');
      return;
    }
    const clientId = `pending-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    {
      const items = addToHistory(historyRef.current.items, text);
      historyRef.current = { items, nav: idleHistory(items) };
    }

    // Optimistic: show bubble immediately + clear composer (commands show their answer instead)
    if (!isSlash && onOptimisticSend) onOptimisticSend(clientId, text, sentAttachments, attachmentDetails.current);
    setMessage('');
    // Reset textarea to one line after send
    if (textareaRef.current) textareaRef.current.style.height = 'auto';
    setBusy(true);
    setResumeError(null);

    if (idleStopped && onDismissIdle) onDismissIdle();
    try {
      const res = await api.post(
        `/api/projects/${projectId}/workflows/${workflow.id}/message`,
        { message: text, attachmentIds: sentAttachments },
      );
      setAttachmentIds([]);
      setAttachmentReset(n => n + 1);
      if (res?.handled) {
        // The portal answered a command itself: show the answer, nothing runs.
        if (onCommandDone) onCommandDone();
        return;
      }
      if (isSlash && onOptimisticSend) onOptimisticSend(clientId, text);
      // The agent has the files, but a copy could not be kept in the Vault: say so instead of leaving it unnoticed.
      if (res?.vaultNotSaved?.length) {
        setResumeError(`Sent, but not kept in the Vault: ${res.vaultNotSaved.map((f) => f.name).join(', ')}. The agent still has the files.`);
      }
      // Always ask the server to start: it does nothing when a run is already going. The page's own idea of
      // "running" can be out of date right after a run ends, and skipping the start left the message unanswered.
      if (!res?.resumed) {
        const started = await api.post(
          `/api/projects/${projectId}/workflows/${workflow.id}/start`,
        ).catch((e) => {
          if (e?.status !== 409 && !isRunning) setResumeError(`Your message was saved, but the run did not start: ${e?.message || 'unknown error'}`);
          return null;
        });
        // A turn is already going: it started before this message, so it will not see it. It is read when the turn ends.
        if (started?.alreadyRunning && !isSlash) { setQueuedNote(true); setQueuedTexts((q) => [...q, text]); }
      }
      if (onSendSuccess) onSendSuccess(clientId);
      if (onSent) onSent();
    } catch (e) {
      if (onSendError) onSendError(clientId, e.message);
    } finally {
      setBusy(false);
    }
  };

  const handleKeyDown = (e) => {
    // Skip during IME composition (Chinese, Japanese, Korean, etc.)
    if (e.nativeEvent.isComposing || e.nativeEvent.keyCode === 229) return;
    if (showMenu) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMenuIdx((i) => (i + 1) % menuItems.length); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); setMenuIdx((i) => (i - 1 + menuItems.length) % menuItems.length); return; }
      if (e.key === 'Escape')    { e.preventDefault(); setMessage(''); return; }
      const picked = menuItems[Math.min(menuIdx, menuItems.length - 1)];
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey && picked.name !== typedCommand)) {
        e.preventDefault();
        pickCommand(picked);
        return;
      }
    }
    // Ctrl+R: reverse search through earlier messages. The box holds the search words; Enter puts the pick in the box
    // (it is not sent), Esc leaves the search and gives the box back empty.
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'r') {
      e.preventDefault();
      if (!searching) { setSearching(true); setMessage(''); }
      else if (historyHits.length) setMenuIdx((i) => (i + 1) % historyHits.length);
      return;
    }
    if (searching) {
      if (e.key === 'Escape') { e.preventDefault(); setSearching(false); setMessage(''); return; }
      if (e.key === 'ArrowDown') { e.preventDefault(); if (historyHits.length) setMenuIdx((i) => (i + 1) % historyHits.length); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); if (historyHits.length) setMenuIdx((i) => (i - 1 + historyHits.length) % historyHits.length); return; }
      if (e.key === 'Enter' || e.key === 'Tab') {
        e.preventDefault();
        const hit = historyHits[Math.min(menuIdx, historyHits.length - 1)];
        setSearching(false);
        if (hit !== undefined) { setMessage(hit); setTimeout(() => { const t = textareaRef.current; if (t) { t.focus(); t.setSelectionRange(hit.length, hit.length); } }, 0); }
        return;
      }
    }
    if (showMentionMenu) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMenuIdx((i) => (i + 1) % mentionItems.length); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); setMenuIdx((i) => (i - 1 + mentionItems.length) % mentionItems.length); return; }
      if (e.key === 'Escape')    { e.preventDefault(); setMentionOff(mention.start); return; } // closes the list, the text stays
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        pickMention(mentionItems[Math.min(menuIdx, mentionItems.length - 1)]);
        return;
      }
    }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'm') { e.preventDefault(); toggleToolMode(); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && e.key.toLowerCase() === 'p') { e.preventDefault(); togglePlanMode(); return; }
    if (e.altKey && !e.ctrlKey && !e.metaKey && !e.shiftKey && e.key.toLowerCase() === 'f') { e.preventDefault(); triggerShortcut('ws_focus'); return; }
    // Ctrl+U: clear back to the start of the line, as in a terminal.
    if (e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'u') {
      e.preventDefault();
      const el = e.currentTarget;
      const r = clearToLineStart(el.value, el.selectionStart);
      setMessage(r.value);
      setTimeout(() => textareaRef.current?.setSelectionRange(r.caret, r.caret), 0);
      return;
    }
    // "\" then Enter: a new line without sending, as in Claude Code.
    if (e.key === 'Enter' && !e.shiftKey && !e.ctrlKey && !e.metaKey) {
      const el = e.currentTarget;
      const r = el.selectionStart === el.selectionEnd ? backslashNewline(el.value, el.selectionStart) : null;
      if (r) {
        e.preventDefault();
        setMessage(r.value);
        setTimeout(() => textareaRef.current?.setSelectionRange(r.caret, r.caret), 0);
        return;
      }
    }
    if (showArgMenu) {
      if (e.key === 'ArrowDown') { e.preventDefault(); setMenuIdx((i) => (i + 1) % argItems.length); return; }
      if (e.key === 'ArrowUp')   { e.preventDefault(); setMenuIdx((i) => (i - 1 + argItems.length) % argItems.length); return; }
      if (e.key === 'Escape')    { e.preventDefault(); setMessage(''); return; }
      if (e.key === 'Tab' || (e.key === 'Enter' && !e.shiftKey)) {
        e.preventDefault();
        send(`/${argCmd} ${argItems[Math.min(menuIdx, argItems.length - 1)].value}`);
        return;
      }
    }
    // Up and Down walk through the messages sent before (when no menu is using the arrows).
    if ((e.key === 'ArrowUp' || e.key === 'ArrowDown') && !e.shiftKey && !e.altKey && !e.ctrlKey && !e.metaKey) {
      const el = e.currentTarget;
      const step = stepHistory(historyRef.current.items, historyRef.current.nav, e.key, {
        value: el.value, selStart: el.selectionStart, selEnd: el.selectionEnd,
      });
      if (step) {
        e.preventDefault();
        historyRef.current.nav = step.state;
        setMessage(step.value);
        setTimeout(() => { const t = textareaRef.current; if (t) t.setSelectionRange(step.value.length, step.value.length); }, 0);
        return;
      }
    }
    // Ctrl/Cmd+Enter → send (preserves old habit)
    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      send();
      return;
    }
    // Plain Enter (no Shift) → send
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      send();
      return;
    }
    // Shift+Enter → new line (textarea default behaviour, no preventDefault)
  };

  const maxH         = Math.floor(window.innerHeight * 0.7);
  const ariaValueNow = composerH ?? (rowRef.current?.offsetHeight ?? 48);

  return (
    <div
      ref={composerRef}
      className={`ws-composer${composerH !== null ? ' ws-composer--manual' : ''}${workflow?.plan_mode ? ' ws-composer--plan' : ''}`}
    >
      {/* Drag handle — top edge. Drag up to grow, drag down to shrink.
          Double-click resets to auto-grow. */}
      <div
        className="ws-composer-handle"
        role="separator"
        aria-orientation="horizontal"
        aria-label="Resize message box"
        aria-valuenow={ariaValueNow}
        aria-valuemin={COMPOSER_MIN_H}
        aria-valuemax={maxH}
        tabIndex={0}
        onPointerDown={onHandlePointerDown}
        onPointerMove={onHandlePointerMove}
        onPointerUp={onHandlePointerUp}
        onPointerCancel={onHandlePointerCancel}
        onLostPointerCapture={onHandlePointerCancel}
        onDoubleClick={onHandleDoubleClick}
        onKeyDown={onHandleKeyDown}
      />
      {idleStopped && (
        <div className="ide-idle-banner" role="alert">
          <Icon name="idle-stop" size={15} />
          <span className="ide-idle-banner-msg">
            Session stopped — idle for {idleStopped} minutes. Send a message to resume.
          </span>
          <button
            type="button"
            className="btn-icon"
            aria-label="Dismiss"
            onClick={onDismissIdle}
          >
            <Icon name="x" size={13} />
          </button>
        </div>
      )}
      {queuedNote && isRunning && (
        <div className="info-note" role="status" data-testid="queued-note" style={{ margin: '4px 8px', display: 'flex', gap: 8, alignItems: 'center', flexWrap: 'wrap' }}>
          <span>
            {queuedTexts.length > 1 ? `${queuedTexts.length} messages are` : 'Your message is'} saved, but the agent is still on its current turn and has not seen {queuedTexts.length > 1 ? 'them' : 'it'}. {queuedTexts.length > 1 ? 'It reads them' : 'It reads it'} when this turn ends.
          </span>
          {queuedTexts.length > 0 && (
            <ol className="ws-queue" aria-label="Queued messages">
              {queuedTexts.map((q, i) => <li key={`${i}-${q.slice(0, 20)}`} title={q}>{q}</li>)}
            </ol>
          )}
          <button
            type="button" className="btn btn-sm" disabled={stoppingNow}
            onClick={async () => {
              setStoppingNow(true);
              try {
                await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/cancel`, { source: 'send-now' });
                // Stopped: the saved message starts the next turn.
                await api.post(`/api/projects/${projectId}/workflows/${workflow.id}/start`).catch(() => undefined);
              } catch (e) { setResumeError(e?.message || 'Could not stop the current turn.'); } finally { setStoppingNow(false); }
            }}
          >{stoppingNow ? 'Stopping…' : 'Stop this turn and send now'}</button>
        </div>
      )}
      {resumeError && !(workflow?.resumable && !isRunning) && (
        <div className="error-note" role="alert" style={{ margin: '4px 8px' }}>{resumeError}</div>
      )}
      {workflow?.stop_reason === 'awaiting_message' && !isRunning && (
        <div className="ide-idle-banner" role="status">
          <span className="ide-idle-banner-msg">Ready. Send a message to continue this conversation.</span>
        </div>
      )}
      {workflow?.resumable && !isRunning && (
        <div className="ide-idle-banner" role="status">
          <span className="ide-idle-banner-msg">
            Reopen this conversation. The AI waits until you send a message.
          </span>
          {resumeError && (
            <span role="alert" style={{ fontSize: '0.78rem', color: 'var(--danger)', marginLeft: 4 }}>
              {resumeError}
            </span>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            onClick={handleResume}
            disabled={resuming}
            aria-label={`Resume session${workflow.title ? ': ' + workflow.title : ''}`}
            style={{ marginLeft: 'auto', flexShrink: 0 }}
          >
            {resuming ? 'Opening\u2026' : 'Resume'}
          </button>
        </div>
      )}
      {showMenu && (
        <ul className="ide-slash-menu ws-menu" role="listbox" aria-label="Commands">
          {menuItems.map((c, i) => (
            <li key={c.name} role="option" aria-selected={i === menuIdx}
              onMouseDown={(e) => { e.preventDefault(); pickCommand(c); }}
              onMouseEnter={() => setMenuIdx(i)}>
              <code className="ws-menu-key">{c.usage}</code>
              <span className="ws-menu-desc">{c.description}</span>
              {COMMAND_SOURCE_LABEL[c.source] && <span className="ws-menu-tag">{COMMAND_SOURCE_LABEL[c.source]}</span>}
            </li>
          ))}
        </ul>
      )}
      {showArgMenu && (
        <ul className="ide-slash-menu ws-menu" role="listbox" aria-label={argCmd === 'model' ? 'Models' : 'Agents'}>
          {argItems.map((o, i) => (
            <li key={o.value} role="option" aria-selected={i === menuIdx}
              onMouseDown={(e) => { e.preventDefault(); send(`/${argCmd} ${o.value}`); }}
              onMouseEnter={() => setMenuIdx(i)}>
              <code className="ws-menu-key">{o.current ? '● ' : ''}{o.label}</code>
              {o.hint && <span className="ws-menu-desc">{o.hint}</span>}
            </li>
          ))}
        </ul>
      )}
      {workflow?.stop_reason === 'awaiting_message' && !isRunning && !message && !searching && (
        <div className="ws-suggest" role="group" aria-label="Suggested follow-ups">
          {FOLLOW_UPS.map((f) => (
            <button
              key={f.label}
              type="button"
              className="ws-suggest-chip"
              onClick={() => { setMessage(f.text); setTimeout(() => { const t = textareaRef.current; if (t) { t.focus(); t.setSelectionRange(f.text.length, f.text.length); } }, 0); }}
            >{f.label}</button>
          ))}
        </div>
      )}
      {showMentionMenu && (
        <ul className="ide-slash-menu ws-menu" role="listbox" aria-label="Files">
          {mentionItems.map((en, i) => (
            <li key={en.path} role="option" aria-selected={i === menuIdx}
              onMouseDown={(ev) => { ev.preventDefault(); pickMention(en); }}
              onMouseEnter={() => setMenuIdx(i)}>
              <code className="ws-menu-key">{en.type === 'directory' ? `${en.name}/` : en.name}</code>
              <span className="ws-menu-desc">{en.path}</span>
            </li>
          ))}
        </ul>
      )}
      {searching && (
        <ul className="ide-slash-menu ws-menu" role="listbox" aria-label="Earlier messages">
          <li className="ws-menu-note" aria-hidden="true">
            {message.trim() ? (historyHits.length ? 'reverse search · Ctrl+R next · Enter use · Esc cancel' : 'no earlier message matches') : 'reverse search · type to find an earlier message'}
          </li>
          {historyHits.map((h, i) => (
            <li key={h} role="option" aria-selected={i === menuIdx}
              onMouseDown={(ev) => { ev.preventDefault(); setSearching(false); setMessage(h); textareaRef.current?.focus(); }}
              onMouseEnter={() => setMenuIdx(i)}>
              <span className="ws-menu-desc ws-menu-line">{h}</span>
            </li>
          ))}
        </ul>
      )}
      {memoryNote && <div className="info-note ws-memory-note" role="status">{memoryNote}</div>}
      {!searching && parseMemoryNote(message) !== null && !message.includes('\n') && (
        <div className="ide-slash-hint ws-line-hint" role="status">Enter saves this note to your CLAUDE.md (Agent files). Start with "# " to send it as a message.</div>
      )}
      {!searching && parseShellCommand(message) !== null && (
        <div className="ide-slash-hint ws-line-hint" role="status">Enter runs this in the session terminal. Nothing is sent to the agent.</div>
      )}
      {showSlashHint && (
        <div
          className="ide-slash-hint"
          role="status"
          aria-live="polite"
          style={{
            fontSize: '0.75rem',
            color: 'var(--ink-3)',
            padding: '2px 10px',
            borderTop: '1px solid var(--line)',
          }}
        >
          Type /help to see this session's commands, including your own commands and skills from Agent files.
        </div>
      )}
      {showPanel && (
        <div className={`clone-panel${prep?.state === 'done' ? ' is-done' : ''}${prep?.state === 'failed' ? ' is-failed' : ''}`} role="status" aria-live="polite">
          <div className="clone-panel-head">
            <span className="clone-panel-title">
              {cloning && `Checking out ${total} ${total === 1 ? 'repository' : 'repositories'} · ${doneCount} of ${total} done`}
              {!cloning && prep?.state === 'done' && `✓ ${total === 1 ? 'Repository' : 'Repositories'} ready · ${doneCount} of ${total}`}
              {!cloning && prep?.state === 'failed' && `✗ ${failedCount || 'Some'} of ${total} could not be checked out`}
            </span>
            {cloning && <span className="clone-panel-pct">{overallPct}%</span>}
            {!cloning && <button type="button" className="btn-icon" aria-label="Dismiss" title="Dismiss" onClick={() => setDismissed(true)} style={{ width: 22, height: 22 }}>×</button>}
          </div>
          {cloning && <div className="clone-bar clone-bar-total" data-state="working" data-known="yes"><i style={{ width: `${Math.max(2, overallPct)}%` }} /></div>}
          {items.map((i, n) => (
            <div key={i.name} className="clone-row">
              <div className="clone-row-line">
                <strong>{i.name}/</strong>
                <span className="muted">
                  {i.text}{i.detail ? ` · ${i.detail}` : ''}{items.length > 1 ? ` · repo ${n + 1} of ${items.length}` : ''}
                </span>
                {(i.state === 'working' && typeof i.percent === 'number') && <span className="clone-row-pct">{i.percent}%</span>}
                {i.state === 'done' && <span className="clone-row-pct">100%</span>}
              </div>
              <div className="clone-bar" data-state={i.state} data-known={typeof i.percent === 'number' ? 'yes' : 'no'}>
                <i style={i.state === 'working' && typeof i.percent === 'number' ? { width: `${Math.max(2, i.percent)}%` } : undefined} />
              </div>
            </div>
          ))}
          {!cloning && prep?.problem && (
            <div className="error-note" role="alert" style={{ fontSize: '0.8rem' }}>{prep.problem.text}</div>
          )}
          {!cloning && prep?.state === 'failed' && !prep?.problem && prep?.message && <div className="muted" style={{ fontSize: '0.76rem' }}>{prep.message}</div>}
          {!cloning && (prep?.state === 'failed' || prep?.problem) && (
            <div className="row" style={{ gap: 8, paddingTop: 4 }}>
              {prep?.problem && (
                <a className="btn btn-sm btn-primary" href={`#/p/${projectId}/settings/${prep.problem.fix === 'aws' ? 'aws' : 'repositories'}`}>
                  {prep.problem.fix === 'aws' ? 'Update AWS keys' : 'Update repository sign-in'}
                </a>
              )}
              <button type="button" className="btn btn-sm" onClick={retryClone} disabled={retrying}>{retrying ? 'Starting…' : 'Try again'}</button>
            </div>
          )}
          {cloning && prep?.message && prep.message !== 'Preparing repositories…' && <div className="muted" style={{ fontSize: '0.78rem', paddingTop: 2 }}>{prep.message} (large repositories can take a few minutes)</div>}
          {cloning && <div className="muted" style={{ fontSize: '0.74rem', paddingTop: 2 }}>You can type once the repositories are ready. Git only reports the file total near the end (checking out files); before that the count is of objects.</div>}
        </div>
      )}
      <AttachmentPicker key={workflow?.id + '-' + attachmentReset} projectId={projectId}
        fileInputRef={attachmentInputRef} dropTargetRef={composerRef} dropAreas=".ide-agent-panel" hideTrigger onAttachmentsChange={attachmentsChanged}
        disabled={busy || !workflow || cloning} purpose="chat" maxFileBytes={attachLimits.fileBytes} maxTotalBytes={attachLimits.totalBytes} />
      {attachmentIds.length > 0 && <span className="field-hint">{limitsHint(attachLimits)}</span>}
      <div className={`ws-composer-row${composerH !== null && composerH <= 56 ? ' ws-composer-row--compact' : ''}`} ref={rowRef} style={composerH !== null ? { height: composerH } : undefined}>
        <button
          type="button"
          className="btn-icon"
          title={`Attach images or documents (up to ${formatMb(attachLimits.fileBytes)} each)`}
          aria-label="Attach file"
          onClick={() => attachmentInputRef.current?.click()}
          disabled={busy || !workflow || cloning || attachmentIds.length >= 5}
        >
          <Icon name="attach" size={16} />
        </button>
        <span className="ws-composer-prompt" aria-hidden="true">{searching ? '⌕' : '>'}</span>
        <textarea
          ref={textareaRef}
          rows={1}
          className="ws-composer-input"
          placeholder={cloning ? 'Cloning the repositories…' : searching ? 'Search earlier messages…' : enginePlaceholder}
          value={message}
          onChange={(e) => { historyRef.current.nav = idleHistory(historyRef.current.items); setMessage(e.target.value); setCaret(e.target.selectionStart); }}
          onSelect={(e) => setCaret(e.target.selectionStart)}
          onBlur={() => { if (searching) setSearching(false); }}
          onKeyDown={handleKeyDown}
          disabled={!workflow || cloning}
          data-paste-files="true"
          aria-label="Message"
        />
        <div className="ws-composer-actions">
          <button
            type="button"
            className="btn-icon ws-slash-btn"
            aria-label="Commands"
            title="Commands (type / )"
            disabled={!workflow || cloning}
            onClick={() => { setSearching(false); setMessage((m) => (m.startsWith('/') ? m : '/')); textareaRef.current?.focus(); }}
          >
            <span aria-hidden="true" className="ws-slash-glyph">/</span>
          </button>
          {isRunning && !message.trim() && !attachmentIds.length && (
            <button
              type="button"
              className="btn btn-sm ws-stop-btn"
              onClick={stopTurn}
              aria-label="Stop this turn (Esc)"
              title="Stop this turn (Esc)"
            >
              <Icon name="stop" size={14} />
            </button>
          )}
          <button
            type="button"
            className="btn btn-sm btn-primary"
            style={isRunning && !message.trim() && !attachmentIds.length ? { display: 'none' } : undefined}
            onClick={send}
            disabled={busy || attachmentsBusy || (!message.trim() && !attachmentIds.length) || !workflow || cloning}
            aria-label="Send (Enter)"
            title="Send (Enter)"
          >
            {busy
              ? <span className="spinner" style={{ width: 14, height: 14 }} />
              : <Icon name="send" size={14} />}
          </button>
        </div>
      </div>
      <div className="ws-composer-hints">
        <button
          type="button"
          className={`ws-mode ws-mode-plan${planOn ? ' is-plan' : ''}`}
          onClick={togglePlanMode}
          disabled={!workflow || isRunning}
          aria-pressed={planOn}
          aria-label={planOn ? 'Plan mode is on: the agent only reads and plans. Turn it off' : 'Plan mode is off. Turn on: the agent only reads and plans'}
          title={isRunning ? 'Plan mode can change when the turn ends' : 'Plan mode (Alt+P): the agent reads and plans, and changes nothing'}
        >
          {planOn ? 'plan: on' : 'plan: off'}
        </button>
        <button
          type="button"
          className={`ws-mode${trusted ? ' is-trust' : ''}${trustArmed ? ' is-armed' : ''}`}
          onClick={toggleToolMode}
          disabled={!workflow}
          aria-label={trustArmed ? 'Press again to trust all tools' : trusted ? 'Tools run without asking. Switch to asking before tools run' : `${asking}. Switch to trusting all tools`}
          title={!trusted && workflow?.engine === 'cursor' ? `${asking} (Alt+M)` : 'Tool mode (Alt+M)'}
        >
          {trustArmed ? 'trust all tools? press again' : trusted ? 'tools: trusted' : 'tools: ask'}
        </button>
        
        {workflow?.id && ['kiro', 'claude-code', 'codex', 'cursor'].includes(workflow.engine) && (
          <>
            <PickerChip label="agent" value={workflow.lead_agent || 'default'} disabled={isRunning} load={() => loadChoiceOptions('agent', workflow)} onPick={(v) => runCommand(`/agent ${v}`, 'Could not switch the agent.')} />
          </>
        )}
        <span aria-hidden="true"><kbd>↵</kbd> send</span>
        <span aria-hidden="true"><kbd>⇧</kbd><kbd>↵</kbd> / <kbd>\</kbd><kbd>↵</kbd> new line</span>
        <span aria-hidden="true"><kbd>/</kbd> commands</span>
        <span aria-hidden="true"><kbd>@</kbd> files</span>
        <span aria-hidden="true"><kbd>!</kbd> shell</span>
        <span aria-hidden="true"><kbd>#</kbd> note</span>
        <span aria-hidden="true"><kbd>Ctrl</kbd><kbd>R</kbd> history</span>
        {isRunning && <span aria-hidden="true"><kbd>Esc</kbd> or <kbd>Ctrl</kbd><kbd>C</kbd> {stopHint === 'Stopping…' ? 'stopping…' : 'stop the turn'}</span>}
      </div>
    </div>
  );
}

// ── Main component ────────────────────────────────────────────────────────────

/**
 * @param {{
 *   id: string,
 *   project: { id: string, name: string },
 * }} props
 */
export function IdeWorkspace({ id, project }) {
  const canEdit = useCanEdit(project.id);
  const [data, setData]         = useState(null);
  const [loading, setLoading]   = useState(true);
  const [error, setError]       = useState(null);
  const [title, setTitle]       = useState(null); // inline rename override
  const [idleStopped, setIdleStopped] = useState(null); // minutes, or null
  const timerRef = useRef(null);

  // Optimistic send — messages sent but not yet confirmed by the stream
  const [pendingMessages, setPendingMessages] = useState([]);
  // Bumped when a /command was answered, so the chat re-reads the saved conversation
  const [commandTick, setCommandTick] = useState(0);

  // Browser panel live state (updated from stream events)
  const [browserLiveData, setBrowserLiveData] = useState(null);
  const [browserPopped, setBrowserPopped] = useState(false); // pop-out to main area
  const browserAutoOpenedRef = useRef(false);
  // Ref used by handleRemovePending to avoid double-removal
  const matchedPendingRef = useRef(new Set());

  // Output files state
  const [outputFiles, setOutputFiles] = useState([]);
  const [outputFilesLoading, setOutputFilesLoading] = useState(false);
  const [outputVaultFolder, setOutputVaultFolder] = useState(null);
  // File being previewed via the Outputs panel "eye" button
  const [previewOutputFile, setPreviewOutputFile] = useState(null);
  // Briefly true after output-files.updated fires — flashes the Outputs activity button.
  const [outputsHighlight, setOutputsHighlight] = useState(false);
  const outputsHighlightTimer = useRef(null);

  // ── Panel state ──────────────────────────────────────────────────────────

  const savedLayout = loadLayout();
  const initialMode = ['code', 'run', 'review'].includes(savedLayout.workspaceMode) ? savedLayout.workspaceMode : 'code';
  const [workspaceMode, setWorkspaceMode] = useState(initialMode);
  const workspaceRef = useRef(null);
  const [telemetry, setTelemetry] = useState(null);
  const [gitStatus, setGitStatus] = useState(null);
  const [gitError, setGitError] = useState(null);
  const [reviewDiff, setReviewDiff] = useState(null);
  const gitReadVersion = useRef(0);
  const handleGitStatus = useCallback((status) => { setGitStatus(status); setGitError(null); }, []);

  const [sidebarPanel, setSidebarPanel] = useState(savedLayout.workspaceMode ? savedLayout.sidebarPanel ?? null : window.innerWidth > 1050 ? 'explorer' : null);
  const [terminalOpen, setTerminalOpen] = useState(savedLayout.terminalOpen ?? false);
  // Editor panel: collapsed by default (false). Auto-expands when a file is opened.
  const [editorPanelOpen, setEditorPanelOpen] = useState(savedLayout.workspaceMode ? savedLayout.editorPanelOpen ?? true : true);

  // Persist callbacks accept the final size from onEnd so there are no stale-closure bugs.
  const persistSidebar  = useCallback((w) => saveLayout({ ...loadLayout(), sidebarW: w }), []);
  const persistTerminal = useCallback((h) => saveLayout({ ...loadLayout(), terminalH: h }), []);
  const persistEditorW  = useCallback((w) => saveLayout({ ...loadLayout(), editorW: w }), []);

  // The side panel (Files, Browser, Outputs, Agents…) sits to the right of the conversation by default, so the chat
  // stays the main workspace; the person can move it to the left, like an IDE explorer.
  const [panelSide, setPanelSide] = useState(savedLayout.workspaceMode && savedLayout.panelSide === 'right' ? 'right' : 'left');
  // Chat: the conversation. Execution: the same session as a task list, tool counts and a timeline.
  // Focus mode: only the conversation, full width (Alt+F). Not remembered: a new session opens with the panels back.
  const [focusMode, setFocusMode] = useState(false);
  const showReviewDiff = useCallback((diff) => {
    setReviewDiff(diff); setWorkspaceMode('review'); setEditorPanelOpen(true); setFocusMode(false);
  }, []);
  const selectMode = useCallback((mode) => {
    setWorkspaceMode(mode);
    setFocusMode(false);
    setPanelSide('left');
    setTerminalOpen(false);
    setEditorPanelOpen(true);
    const wide = (workspaceRef.current?.clientWidth || window.innerWidth) > 760;
    setSidebarPanel(wide && mode !== 'run' ? mode === 'review' ? 'source' : 'explorer' : null);
  }, []);
  useEffect(() => {
    document.dispatchEvent(new CustomEvent('portal:session-layout', { detail: { mode: workspaceMode } }));
    return () => document.dispatchEvent(new CustomEvent('portal:session-layout', { detail: { mode: null } }));
  }, [workspaceMode, loading]);
  useEffect(() => {
    document.dispatchEvent(new CustomEvent('portal:session-focus', { detail: focusMode }));
    return () => { if (focusMode) document.dispatchEvent(new CustomEvent('portal:session-focus', { detail: false })); };
  }, [focusMode]);
  const [sidebarW, setSidebarW, onSidebarDrag] = useResize(
    savedLayout.sidebarW ?? 300, 140, 520, persistSidebar, panelSide === 'right',
  );
  // Fix #1 & #2: terminal uses the Y-axis hook; onEnd receives final height.
  const [terminalH, setTerminalH, onTerminalDrag] = useResizeY(
    savedLayout.terminalH ?? 200, 80, 500, persistTerminal,
  );

  // Editor panel width — used when editorPanelOpen is true.
  const [editorW, setEditorW, onEditorDrag] = useResize(
    savedLayout.editorW ?? 460, 200, 800, persistEditorW,
  );

  // Open file tracking (passed from explorer to editor)
  const [openFile, setOpenFile] = useState(null);
  const openWorkspaceFile = useCallback(async (path, line) => {
    const resolved = await resolveConversationPath(api, id, path);
    setOpenFile({ scope: 'work', path: resolved, name: resolved.split('/').pop(), ext: '.' + resolved.split('.').pop(), line, key: `work:${resolved}` });
  }, [id]);

  // Persist panel visibility on change
  useEffect(() => {
    saveLayout({ ...loadLayout(), sidebarPanel, terminalOpen, editorPanelOpen, panelSide, workspaceMode });
  }, [sidebarPanel, terminalOpen, editorPanelOpen, panelSide, workspaceMode]);

  // Auto-expand editor panel when a file is opened from the explorer
  useEffect(() => {
    if (openFile) { setEditorPanelOpen(true); setWorkspaceMode('code'); setFocusMode(false); }
  // openFile object reference changes on every file-open, which is what we want.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [openFile]);

  // Clamp sidebarW whenever the viewport resizes so a value saved from a
  // wide desktop session can't leave the chat invisible on a narrow screen.
  useEffect(() => {
    const clamp = () => {
      const maxW = Math.max(140, Math.floor((window.innerWidth - 40) * 0.45));
      setSidebarW((w) => (w > maxW ? maxW : w));
      if ((workspaceRef.current?.clientWidth || window.innerWidth) <= 760) setSidebarPanel(null);
    };
    window.addEventListener('resize', clamp, { passive: true });
    return () => window.removeEventListener('resize', clamp);
  }, []);

  // ── Data loading ─────────────────────────────────────────────────────────

  const load = useCallback(async () => {
    try {
      const wData = await api.get(
        `/api/projects/${project.id}/workflows/${id}`,
      );
      setData(wData);
      setError(null);
    } catch (e) {
      setError(e.message);
    } finally {
      setLoading(false);
    }
  }, [id, project.id]);

  const loadGit = useCallback(async () => {
    const version = ++gitReadVersion.current;
    try {
      const status = await api.get(`/api/workflows/${id}/ide/git/status`);
      if (version === gitReadVersion.current) { setGitStatus(status); setGitError(null); }
    } catch (error) {
      if (version !== gitReadVersion.current) return;
      if (error.status === 404) { setGitStatus({ repos: [] }); setGitError(null); }
      else setGitError('Repository status could not be loaded. Use the Changes panel to retry.');
    }
  }, [id]);
  useEffect(() => {
    setGitStatus(null); setGitError(null); setTelemetry(null); setReviewDiff(null); setOpenFile(null); loadGit();
    return () => { gitReadVersion.current++; };
  }, [loadGit]);

  // Fetch session output files
  const loadOutputFiles = useCallback(async () => {
    setOutputFilesLoading(true);
    try {
      const res = await api.get(`/api/workflows/${encodeURIComponent(id)}/output-files`);
      setOutputFiles(res.files ?? []);
      setOutputVaultFolder(res.vaultFolder ?? null);
    } catch {
      // Non-fatal: outputs panel shows empty state
    } finally {
      setOutputFilesLoading(false);
    }
  }, [id]);

  // A file was added to the Vault from the Outputs panel or the chat card: reload the list so both show it.
  useEffect(() => {
    const onChanged = (e) => { if (e.detail?.workflowId === id) loadOutputFiles(); };
    window.addEventListener(OUTPUT_FILES_CHANGED, onChanged);
    return () => window.removeEventListener(OUTPUT_FILES_CHANGED, onChanged);
  }, [id, loadOutputFiles]);

  // Optimistic-send handlers
  const handleOptimisticSend = useCallback((clientId, text, attachmentIds = [], attachments = []) => {
    setPendingMessages((prev) => [
      ...prev,
      { clientId, text, attachmentIds, attachments, status: 'sending', sentAt: Date.now() },
    ]);
  }, []);

  const handleSendSuccess = useCallback((clientId) => {
    setPendingMessages((prev) =>
      prev.map((m) => m.clientId === clientId ? { ...m, status: 'sent' } : m),
    );
  }, []);

  const handleSendError = useCallback((clientId, errMsg) => {
    setPendingMessages((prev) =>
      prev.map((m) =>
        m.clientId === clientId ? { ...m, status: 'error', error: errMsg } : m,
      ),
    );
  }, []);

  const handleRemovePending = useCallback((clientId) => {
    setPendingMessages((prev) => prev.filter((m) => m.clientId !== clientId));
    matchedPendingRef.current?.delete(clientId);
  }, []);

  // Retry a failed pending message
  const handleRetryPending = useCallback(async (clientId) => {
    const msg = pendingMessages.find((m) => m.clientId === clientId);
    if (!msg) return;
    const wf = data?.workflow;
    if (!wf) return;

    setPendingMessages((prev) =>
      prev.map((m) =>
        m.clientId === clientId ? { ...m, status: 'sending', error: undefined } : m,
      ),
    );
    try {
      const res = await api.post(
        `/api/projects/${project.id}/workflows/${wf.id}/message`,
        { message: msg.text, attachmentIds: msg.attachmentIds ?? [] },
      );
      if (!res?.resumed) {
        await api.post(`/api/projects/${project.id}/workflows/${wf.id}/start`).catch(() => {});
      }
      setPendingMessages((prev) =>
        prev.map((m) => m.clientId === clientId ? { ...m, status: 'sent' } : m),
      );
      load();
    } catch (e) {
      setPendingMessages((prev) =>
        prev.map((m) =>
          m.clientId === clientId ? { ...m, status: 'error', error: e.message } : m,
        ),
      );
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pendingMessages, data, project.id, load]);

  // Browser event handler — updates live browser state and auto-opens panel once
  const handleBrowserEvent = useCallback((ev) => {
    setBrowserLiveData((prev) => {
      if (ev.type === 'browser-navigate') {
        return { ...prev, url: ev.payload?.url || prev?.url, recordedAt: new Date().toISOString() };
      }
      if (ev.type === 'browser-screenshot') {
        return {
          ...prev,
          url:              ev.payload?.url || prev?.url,
          screenshotBase64: ev.payload?.screenshotBase64 || prev?.screenshotBase64,
          recordedAt:       new Date().toISOString(),
        };
      }
      return prev;
    });
    // Open browser panel once on first browser event for this page visit
    if (!browserAutoOpenedRef.current) {
      browserAutoOpenedRef.current = true;
      setSidebarPanel('browser');
    }
  }, []);

  useEffect(() => {
    setLoading(true);
    setData(null);
    setTitle(null);
    setIdleStopped(null);
    load();
    loadOutputFiles();
  }, [load, loadOutputFiles]);

  // SSE project events
  useEffect(() => {
    const unsub = subscribeProject(project.id, (event) => {
      const reviewHref = reviewHandoffHref(event, id, project.id);
      if (reviewHref) { navigate(reviewHref); return; }
      if (event.type === 'workflow.renamed' && event.workflowId === id) {
        setTitle(event.title);
      }
      if (event.type === 'workflow.idle-stopped' && event.workflowId === id) {
        setIdleStopped(event.timeoutMinutes ?? '?');
        load();
      }
      if (
        (event.type === 'workflow.updated' && (event.workflowId ?? event.id) === id) ||
        event.type === 'run.updated'
      ) {
        clearTimeout(timerRef.current);
        timerRef.current = setTimeout(load, 300);
        // Also refresh output files when a run completes / updates
        loadOutputFiles();
        loadGit();
      }
      // Refresh transcript when a command result arrives in another tab
      if (event.type === 'workflow.command-result' && event.workflowId === id) {
        setCommandTick((k) => k + 1);
      }
      // Refresh output files when the backend signals new outputs for this workflow
      if (event.type === 'output-files.updated' && event.workflowId === id) {
        loadOutputFiles();
        // Briefly highlight the Outputs activity button — don't steal focus.
        setOutputsHighlight(true);
        clearTimeout(outputsHighlightTimer.current);
        outputsHighlightTimer.current = setTimeout(() => setOutputsHighlight(false), 2000);
      }
    });
    return () => { unsub(); clearTimeout(timerRef.current); clearTimeout(outputsHighlightTimer.current); };
  }, [project.id, id, load, loadOutputFiles, loadGit]);

  // ── Keyboard shortcuts — via registry only (no duplicate raw listeners) ────

  useEffect(() => {
    const unExplore  = registerHandler('ws_explore', () => setSidebarPanel((p) => p === 'explorer' ? null : 'explorer'));
    const unSource   = registerHandler('ws_source',  () => setSidebarPanel((p) => p === 'source'   ? null : 'source'));
    const unTerm     = registerHandler('ws_term',    () => setTerminalOpen((o) => !o));
    const unEditor   = registerHandler('ws_editor',  () => setEditorPanelOpen((o) => !o));
    const unFocus    = registerHandler('ws_focus',   () => setFocusMode((f) => !f));
    // ws_save handler is registered in IdeEditor; no need to re-register here.
    return () => { unExplore(); unSource(); unTerm(); unEditor(); unFocus(); };
  }, []);

  // ── Error / loading states ────────────────────────────────────────────────

  if (loading && !data) {
    return (
      <div style={{ display: 'grid', placeItems: 'center', flex: 1 }}>
        <div className="spinner" aria-label="Loading session…" />
      </div>
    );
  }

  if (error && !data) {
    return (
      <div className="error-note" style={{ margin: 24 }} role="alert">
        {error}
        <button
          type="button"
          className="btn btn-sm btn-ghost"
          onClick={load}
          style={{ marginLeft: 8 }}
        >
          Retry
        </button>
      </div>
    );
  }

  const workflow      = data?.workflow ? { ...data.workflow, status: sessionStatus(data.workflow) } : null;
  const latestRun     = data?.latestRun ?? null;
  const latestRunId   = latestRun?.id ?? null;
  const displayTitle  = title ?? workflow?.title ?? '';

  return (
    <div ref={workspaceRef} className={`ide-workspace session-studio session-studio--${workspaceMode}${focusMode ? ' ide-workspace--focus' : ''}`} aria-label="Session workspace" data-workspace-mode={workspaceMode}>
      {/* Header */}
      <IdeHeader
        workflow={workflow ? { ...workflow, title: displayTitle } : null}
        projectId={project.id}
        latestRun={latestRun}
        onStopped={load}
        onRenamed={(t) => setTitle(t)}
        onOpenBrowser={() => setSidebarPanel((p) => p === 'browser' ? null : 'browser')}
        onDelegated={() => setSidebarPanel('agents')}
        onEngineSwitched={() => { load(); setCommandTick((t) => t + 1); }}
      />

      {/* Body */}
      <SessionCommandBar mode={workspaceMode} onMode={selectMode} focus={focusMode} onFocus={() => setFocusMode((value) => !value)} onDecision={() => {
        setFocusMode(true);
        requestAnimationFrame(() => {
          const card = workspaceRef.current?.querySelector('[data-pending-approval]');
          card?.scrollIntoView({ block: 'center' });
          card?.focus({ preventScroll: true });
        });
      }} workflow={workflow} telemetry={telemetry} git={gitStatus} gitError={gitError} outputs={outputFiles}
        onFiles={() => { setFocusMode(false); setSidebarPanel('explorer'); }}
        onTerminal={() => { setFocusMode(false); setTerminalOpen((value) => focusMode ? true : !value); }} terminalOpen={terminalOpen}
        onOpenFile={openWorkspaceFile} onOutputs={() => { setFocusMode(false); setSidebarPanel('outputs'); }} onPreview={setPreviewOutputFile} />
      {workflow?.id && !['review', 'automation'].includes(workflow.kind) && (gitStatus?.repos?.length > 0 || workflow.auto_merge || workflow.branch) && (
        <SessionDelivery key={workflow.id} workflow={workflow} projectId={project.id} onPolicyChanged={load} />
      )}
      <div className={`ide-body ide-body--${panelSide}`}>
        {/* Activity bar */}
        <nav className="ide-activity-bar" aria-label="Activity bar">
          <ActivityBtn
            icon="explorer"
            label="Explorer (Ctrl+Shift+E)"
            active={sidebarPanel === 'explorer'}
            onClick={() => setSidebarPanel((p) => p === 'explorer' ? null : 'explorer')}
          />
          <ActivityBtn
            icon="source-control"
            label="Source Control (Ctrl+Shift+G)"
            active={sidebarPanel === 'source'}
            onClick={() => setSidebarPanel((p) => p === 'source' ? null : 'source')}
          />
          <ActivityBtn
            icon="browser"
            label="Browser"
            active={sidebarPanel === 'browser'}
            onClick={() => setSidebarPanel((p) => p === 'browser' ? null : 'browser')}
          />
          <ActivityBtn
            icon="agents"
            label="Agents activity"
            active={sidebarPanel === 'agents'}
            onClick={() => setSidebarPanel((p) => p === 'agents' ? null : 'agents')}
          />
          {/* Outputs panel — session artifacts */}
          <ActivityBtn
            icon="outputs"
            label="Outputs"
            active={sidebarPanel === 'outputs'}
            badge={outputFiles.length}
            flash={outputsHighlight}
            onClick={() => setSidebarPanel((p) => p === 'outputs' ? null : 'outputs')}
          />
          {/* Session panel — Activity / Context / Settings (re-homed from old SessionWorkspace) */}
          <ActivityBtn
            icon="history"
            label="Session (Activity, Context, Settings)"
            active={sidebarPanel === 'session'}
            onClick={() => setSidebarPanel((p) => p === 'session' ? null : 'session')}
          />
          <ActivityBtn
            icon="terminal"
            label="Toggle terminal (Ctrl+`)"
            active={terminalOpen}
            onClick={() => setTerminalOpen((o) => !o)}
          />
        </nav>

        {/* Sidebar */}
        {sidebarPanel && (
          <aside
            className="ide-sidebar"
            style={{ width: sidebarW }}
            aria-label={
              sidebarPanel === 'explorer' ? 'Explorer' :
              sidebarPanel === 'source'   ? 'Source control' :
              sidebarPanel === 'browser'  ? 'Browser' :
              sidebarPanel === 'agents'   ? 'Agents activity' :
              sidebarPanel === 'outputs'  ? 'Outputs' :
              sidebarPanel === 'session'  ? 'Session' :
              'Sidebar'
            }
          >
            <div className="ide-panel-header">
              <div className="ide-panel-tabs" role="tablist" aria-label="Side panel">
                {PANEL_TABS.map(([key, label]) => (
                  <button
                    key={key}
                    type="button"
                    role="tab"
                    aria-selected={sidebarPanel === key}
                    className={`ide-panel-tab${sidebarPanel === key ? ' is-active' : ''}`}
                    onClick={() => setSidebarPanel(key)}
                  >
                    {label}
                    {key === 'outputs' && outputFiles.length > 0 && <span className="ide-panel-tab-count">{outputFiles.length}</span>}
                  </button>
                ))}
              </div>
              <div className="ide-panel-header-actions">
                <button
                  type="button"
                  className="btn-icon"
                  style={{ width: 22, height: 22 }}
                  aria-label={panelSide === 'right' ? 'Move panel to the left' : 'Move panel to the right'}
                  title={panelSide === 'right' ? 'Move panel to the left' : 'Move panel to the right'}
                  onClick={() => setPanelSide((sd) => (sd === 'right' ? 'left' : 'right'))}
                >
                  <Icon name={panelSide === 'right' ? 'chevronLeft' : 'chevronRight'} size={12} />
                </button>
                <button
                  type="button"
                  className="btn-icon"
                  style={{ width: 22, height: 22 }}
                  aria-label="Close panel"
                  title="Close panel"
                  onClick={() => setSidebarPanel(null)}
                >
                  <Icon name="x" size={12} />
                </button>
              </div>
            </div>

            {sidebarPanel === 'explorer' && workflow && (
              <IdeExplorer
                onUploaded={() => setCommandTick(k => k + 1)}
                workflowId={id}
                onFileOpen={(file) => {
                  setOpenFile({ ...file, key: `${file.scope}:${file.path}` });
                }}
              />
            )}
            {sidebarPanel === 'source' && (
              <IdeSourceControl workflowId={id} onStatusChange={handleGitStatus} refreshKey={`${latestRun?.status || ''}:${telemetry?.summary?.files.length || 0}`} onDiffSelected={showReviewDiff} />
            )}
            {sidebarPanel === 'browser' && !browserPopped && (
              <IdeBrowser
                workflowId={id}
                projectId={project.id}
                liveData={browserLiveData}
                onPopOut={() => setBrowserPopped(true)}
              />
            )}
            {sidebarPanel === 'browser' && browserPopped && (
              <div className="idb-sidebar-popped-note">
                <Icon name="external" size={16} />
                <p>Browser is open in the main area</p>
                <button
                  type="button"
                  className="btn btn-sm btn-ghost"
                  onClick={() => setBrowserPopped(false)}
                >
                  Collapse
                </button>
              </div>
            )}
            {sidebarPanel === 'agents' && (
              <IdeAgents workflowId={id} projectId={project.id} workflow={workflow} />
            )}
            {sidebarPanel === 'outputs' && (
              <IdeOutputs
                outputFiles={outputFiles}
                loading={outputFilesLoading}
                workflowId={id}
                projectId={project.id}
                vaultFolder={outputVaultFolder}
                onPreview={(file) => setPreviewOutputFile(file)}
              />
            )}
            {sidebarPanel === 'session' && (
              <IdeSessionPanel
                workflow={workflow}
                workflowId={id}
                projectId={project.id}
              />
            )}

            {/* Resize handle */}
            <div
              className="ide-resize-handle-x"
              role="separator"
              aria-orientation="vertical"
              aria-label="Resize sidebar"
              tabIndex={0}
              onMouseDown={onSidebarDrag}
              onKeyDown={(e) => {
                if (e.key === 'ArrowRight') setSidebarW((w) => Math.min(520, w + 10));
                if (e.key === 'ArrowLeft')  setSidebarW((w) => Math.max(140, w - 10));
              }}
            />
          </aside>
        )}

        {/* Main content */}
        <div className="ide-main" style={{ position: 'relative' }}>
          <div className="ide-main-row">
            {/* Editor panel — conditionally rendered; auto-expands on file open */}
            {editorPanelOpen && (
              <div
                className="ide-editor-area session-work-pane"
                style={{ width: editorW }}
                aria-label={workspaceMode === 'run' ? 'Execution workspace' : workspaceMode === 'review' ? 'Review workspace' : 'Editor'}
              >
                <div className="session-work-pane-header"><Icon name={workspaceMode === 'run' ? 'activity' : workspaceMode === 'review' ? 'git-diff' : 'code-2'} size={14} aria-hidden="true" /><strong>{workspaceMode === 'run' ? 'Execution timeline' : workspaceMode === 'review' ? 'Changes & verification' : 'Workspace editor'}</strong><span>{workspaceMode === 'code' ? 'Ctrl+S to save' : 'Recorded session activity'}</span></div>
                {workspaceMode === 'run' ? <div className="session-timeline-scroll"><SessionExecution events={telemetry?.events || []} status={workflow?.status} running={['running', 'pending'].includes(workflow?.status)} onOpenFile={openWorkspaceFile} /></div> : workspaceMode === 'review' ? <div className="session-review-pane">
                  <SessionReviewOverview summary={telemetry?.summary} git={gitStatus} gitError={gitError} outputs={outputFiles} projectId={project.id} onBrowse={() => { setFocusMode(false); setSidebarPanel('source'); }} onOutputs={() => setSidebarPanel('outputs')} />
                  {reviewDiff ? <div className="session-review-diff"><div className="session-diff-heading"><code>{reviewDiff.path}</code><button type="button" className="btn-icon" aria-label="Close file diff" onClick={() => setReviewDiff(null)}><Icon name="x" size={12} /></button></div>{reviewDiff.loading ? <p role="status">Loading diff…</p> : reviewDiff.error ? <p className="error-note" role="alert">{reviewDiff.error}</p> : <DiffView diff={reviewDiff.diff} />}</div> : <div className="session-review-placeholder"><Icon name="git-diff" size={28} aria-hidden="true" /><p>Select a changed file to inspect its diff here.</p></div>}
                </div> : <IdeEditor
                  workflowId={id}
                  openFile={openFile}
                  onFileOpened={() => {}}
                />}
                {/* Resize handle on right edge of editor area */}
                <div
                  className="ide-resize-handle-x"
                  role="separator"
                  aria-orientation="vertical"
                  aria-label="Resize editor panel"
                  tabIndex={0}
                  onMouseDown={onEditorDrag}
                  onKeyDown={(e) => {
                    if (e.key === 'ArrowRight') setEditorW((w) => Math.min(800, w + 10));
                    if (e.key === 'ArrowLeft')  setEditorW((w) => Math.max(200, w - 10));
                  }}
                />
              </div>
            )}

            {/* Thin strip — always visible — toggles the editor panel */}
            <button
              type="button"
              className="ide-editor-toggle-strip"
              onClick={() => setEditorPanelOpen((o) => !o)}
              aria-label={editorPanelOpen ? 'Collapse editor panel' : 'Expand editor panel (Ctrl+Shift+B)'}
              aria-expanded={editorPanelOpen}
              title={editorPanelOpen ? 'Collapse editor panel (Ctrl+Shift+B)' : 'Expand editor panel (Ctrl+Shift+B)'}
            >
              <Icon name={editorPanelOpen ? 'chevronLeft' : 'chevronRight'} size={12} />
            </button>

            {/* Agent conversation panel — takes all remaining width */}
            <div
              className="ide-agent-panel"
              style={{ flex: 1, borderLeft: 'none' }}
              aria-label="Agent conversation"
            >
              <div className="session-conversation-header"><Icon name="agents" size={14} aria-hidden="true" /><strong>Agent conversation</strong><span>{focusMode ? 'Focus mode · Alt+F to return' : 'Message, inspect, decide'}</span></div>
              <SessionLive
                view="chat"
                onTelemetry={setTelemetry}
                onOpenWorkspaceFile={openWorkspaceFile}
                runId={latestRunId}
                workflowId={id}
                projectId={project.id}
                workflow={workflow}
                pendingMessages={pendingMessages}
                refreshKey={commandTick}
                onRemovePending={handleRemovePending}
                onRetryPending={handleRetryPending}
                onBrowserEvent={handleBrowserEvent}
                outputFiles={outputFiles}
                vaultFolder={outputVaultFolder}
              />
              {canEdit ? (
                <ComposerBar
                  workflow={workflow}
                  projectId={project.id}
                  onSent={load}
                  idleStopped={idleStopped}
                  onDismissIdle={() => setIdleStopped(null)}
                  onOptimisticSend={handleOptimisticSend}
                  onSendSuccess={handleSendSuccess}
                  onSendError={handleSendError}
                  onCommandDone={() => { load(); setCommandTick((k) => k + 1); }}
                  onShellCommand={(command) => { (window.__portalTermQueue ||= []).push({ workflowId: id, command, at: Date.now() }); setTerminalOpen(true); }}
                />
              ) : (
                <p className="muted small" style={{ padding: '10px 12px' }}>You can read this session. Editors and owners can send messages.</p>
              )}
            </div>
          </div>

          {/* Terminal panel */}
          {terminalOpen && (
            <div
              className="ide-terminal-panel"
              style={{ height: terminalH }}
              aria-label="Terminal"
            >
              {/* Resize handle at top — uses Y-axis drag (fix #1) */}
              <div
                className="ide-resize-handle-y"
                role="separator"
                aria-orientation="horizontal"
                aria-label="Resize terminal"
                tabIndex={0}
                onMouseDown={onTerminalDrag}
                onKeyDown={(e) => {
                  if (e.key === 'ArrowUp')   setTerminalH((h) => Math.min(500, h + 10));
                  if (e.key === 'ArrowDown') setTerminalH((h) => Math.max(80, h - 10));
                }}
              />
              <div className="ide-panel-header" style={{ paddingTop: 8 }}>
                <span className="ide-panel-header-title">Terminal</span>
                <div className="ide-panel-header-actions">
                  <button
                    type="button"
                    className="btn-icon"
                    style={{ width: 22, height: 22 }}
                    aria-label="Close terminal"
                    onClick={() => setTerminalOpen(false)}
                  >
                    <Icon name="x" size={12} />
                  </button>
                </div>
              </div>
              <IdeTerminal workflowId={id} engine={workflow?.engine} height={terminalH - 32} />
            </div>
          )}

          {/* Browser pop-out overlay — rendered in the main area */}
          {browserPopped && (
            <div className="idb-main-overlay" aria-label="Browser (expanded)">
              <IdeBrowser
                workflowId={id}
                projectId={project.id}
                liveData={browserLiveData}
                onPopIn={() => setBrowserPopped(false)}
                isPopped
              />
            </div>
          )}
        </div>
      </div>

      {/* Workspace status: model, context, tokens, cost and plan usage. */}
      <IdeStatusBar
        projectId={project.id}
        workflowId={id}
        engine={workflow?.engine}
        credentialId={workflow?.credential_id ?? null}
        hideAgent
        onModelChanged={() => { load(); setCommandTick((k) => k + 1); }}
      />

      {/* Output file preview modal (opened from Outputs panel) */}
      {previewOutputFile && (
        <OutputFilePreview
          key={previewOutputFile.id}
          file={previewOutputFile}
          files={outputFiles}
          projectId={project.id}
          vaultFolder={outputVaultFolder}
          onClose={() => setPreviewOutputFile(null)}
        />
      )}
    </div>
  );
}
