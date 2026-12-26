import React, { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { approvalStates } from '../../lib/approvalState.js';
import { useRunStream } from '../../lib/useRunStream.js';
import { api } from '../../lib/api.js';
import { formatCost, formatCredits } from '../../lib/util.js';
import { formatBytes } from '../../lib/outputFileUtils.js';
import { Icon } from '../../components/Icon.jsx';
import { sanitizeMarkdown } from '../../lib/sanitize.js';
import { mergeConsecutiveAssistantText, collectThoughtParagraphs, mergeEventLists, placeRunNotes } from '../../lib/mergeEvents.js';
import { lastClearAt, afterClear } from '../../lib/clearBoundary.js';
import { findOutputFileMentions } from '../../lib/outputFileMatch.js';
import { linkConversationFiles } from '../../lib/conversationFiles.js';
import { OutputFilePreview } from './OutputFilePreview.jsx';
import { RunOutputsCard } from './RunOutputsCard.jsx';
import { PullRequestCards } from './PullRequestCard.jsx';
import { SessionAgentsStrip } from './SessionAgentsStrip.jsx';
import { SessionFlowStrip } from './SessionFlowStrip.jsx';
import { SessionExecution } from './SessionExecution.jsx';
import { summarizeExecution } from '../../lib/execution-summary.js';
import { editDiffLines } from '../../lib/edit-diff.js';
import { groupToolRuns, groupStats, lastPlanId } from '../../lib/tool-groups.js';
import { isSessionActive, sessionStatusPill } from '../../lib/session-status.js';
import { formatDuration } from '../../lib/agent-timeline.js';

// ── Markdown renderer ─────────────────────────────────────────────────────────

let _markedLib = null;
const WorkspaceFileContext = createContext(null);
let _markedLoadPromise = null;

function loadMarked() {
  if (_markedLib) return Promise.resolve(_markedLib);
  if (_markedLoadPromise) return _markedLoadPromise;
  _markedLoadPromise = import('marked')
    .then(({ marked }) => { _markedLib = marked; return marked; })
    .catch(() => null);
  return _markedLoadPromise;
}

function renderMarkdownToHtml(text) {
  if (!_markedLib || !text) return null;
  const raw = typeof _markedLib === 'function'
    ? _markedLib(text, { gfm: true, breaks: true })
    : _markedLib.parse(text, { gfm: true, breaks: true });
  // Preserve native artifact links before the sanitizer removes the sandbox scheme.
  return sanitizeMarkdown(String(raw).replace(/href="sandbox:(\/[^\"]*)"/gi, 'href="$1"'));
}

function _escapeHtml(s) {
  return String(s)
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;');
}

/**
 * Walk a DOM subtree and wrap text nodes containing output-file paths with
 * <button data-output-file-id="..."> elements. Skips <pre> subtrees (code blocks).
 * Modifies the DOM in place — called after safe HTML is written to the container.
 *
 * @param {Element} container
 * @param {Array<{id: string, path: string, name: string}>} outputFiles
 */
function linkifyDomOutputFiles(container, outputFiles) {
  if (!outputFiles.length) return;

  /**
   * Walk child nodes of `node`, skipping <pre> subtrees.
   * @param {Node} node
   */
  function walk(node) {
    // Skip <pre> (code block) subtrees entirely
    if (node.nodeType === 1 && ['PRE', 'A', 'BUTTON'].includes(node.nodeName)) return;

    for (const child of Array.from(node.childNodes)) {
      if (child.nodeType === 3) {
        // TEXT_NODE — check for path mentions
        replaceTextNode(/** @type {Text} */ (child));
      } else if (child.nodeType === 1) {
        walk(child);
      }
    }
  }

  /**
   * Replace a text node that contains at least one output-file mention with a
   * mix of text nodes and <button> elements.
   * @param {Text} textNode
   */
  function replaceTextNode(textNode) {
    const text = textNode.textContent ?? '';
    const mentions = findOutputFileMentions(text, outputFiles);
    if (!mentions.length) return;

    const frag = document.createDocumentFragment();
    let cursor = 0;
    for (const { start, end, file } of mentions) {
      if (start > cursor) {
        frag.appendChild(document.createTextNode(text.slice(cursor, start)));
      }
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'output-file-link';
      btn.dataset.outputFileId = file.id;
      btn.setAttribute('aria-label', `Preview output file: ${file.name}`);
      btn.textContent = text.slice(start, end);
      frag.appendChild(btn);
      cursor = end;
    }
    if (cursor < text.length) {
      frag.appendChild(document.createTextNode(text.slice(cursor)));
    }
    textNode.parentNode?.replaceChild(frag, textNode);
  }

  walk(container);
}

/**
 * Smooths streamed text. The agent's text reaches the browser in bursts (several chunks at once, then a pause),
 * so a message that grows is revealed at a steady pace that catches up with what has arrived: fast when far behind,
 * slow when close. Text that is already complete when the message first appears (history, a reload) is shown at once,
 * as is text that is replaced rather than extended and anyone who prefers reduced motion.
 */
function useSmoothText(text) {
  const [shown, setShown] = useState(text);
  const shownText = useRef(text);   // what is on screen right now
  const target = useRef(text);      // everything that has arrived
  const frame = useRef(0);
  const lastPaint = useRef(0);

  useEffect(() => {
    target.current = text;
    const reduced = typeof window !== 'undefined' && window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    const shownNow = shownText.current;
    // Animate only when what is on screen is still the beginning of the new text and the gap is modest.
    const extendsShown = text.startsWith(shownNow);
    if (reduced || !extendsShown || text.length - shownNow.length > 6000) {
      cancelAnimationFrame(frame.current);
      shownText.current = text;
      setShown(text);
      return undefined;
    }
    const tick = (t) => {
      const full = target.current;
      const have = shownText.current.length;
      const backlog = full.length - have;
      if (backlog <= 0) return;
      if (t - lastPaint.current >= 33) {            // about 30 repaints a second; markdown is not free
        lastPaint.current = t;
        let n = have + Math.max(1, Math.ceil(backlog * 0.18));
        const code = full.charCodeAt(n - 1);
        if (code >= 0xd800 && code <= 0xdbff) n += 1; // do not cut a surrogate pair in half
        shownText.current = full.slice(0, Math.min(n, full.length));
        setShown(shownText.current);
      }
      frame.current = requestAnimationFrame(tick);
    };
    cancelAnimationFrame(frame.current);
    frame.current = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(frame.current);
  }, [text]);

  return shown;
}

/**
 * MarkdownMessage renders agent text as sanitized markdown.
 * When `outputFiles` is provided, file path mentions become clickable
 * <button> elements that open the OutputFilePreview modal.
 *
 * @param {{
 *   text: string,
 *   outputFiles?: Array<{id: string, path: string, name: string,
 *                        download_url: string, preview_url: string,
 *                        vault_file_id: string | null}>,
 *   projectId?: string,
 *   vaultFolder?: string | null,
 * }} props
 */
function MarkdownMessage({ text: fullText, outputFiles = [], projectId, vaultFolder }) {
  const openWorkspaceFile = useContext(WorkspaceFileContext);
  const [fileError, setFileError] = useState(null);
  const text = useSmoothText(fullText);
  const [html, setHtml] = useState(() => renderMarkdownToHtml(fullText));
  const containerRef = useRef(null);
  const [previewFile, setPreviewFile] = useState(null);

  useEffect(() => {
    if (!text) { setHtml(''); return; }
    const rendered = renderMarkdownToHtml(text);
    if (rendered !== null) { setHtml(rendered); return; }
    let cancelled = false;
    loadMarked().then(() => {
      if (!cancelled) setHtml(renderMarkdownToHtml(text) ?? _escapeHtml(text));
    });
    return () => { cancelled = true; };
  }, [text]);

  // After the HTML is written to the DOM, linkify output-file path mentions.
  // We run this inside a layout effect (useEffect) so the DOM is already updated.
  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    linkConversationFiles(container, outputFiles);
    linkifyDomOutputFiles(container, outputFiles);
  // Re-run whenever HTML or outputFiles list changes
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [html, outputFiles]);

  const handleClick = useCallback((e) => {
    const workspace = e.target.closest('[data-workspace-file-path]');
    if (workspace) {
      e.preventDefault();
      setFileError(null);
      if (openWorkspaceFile) Promise.resolve(openWorkspaceFile(workspace.dataset.workspaceFilePath, Number(workspace.dataset.fileLine) || null)).catch(error => setFileError(error.message));
      else setFileError('Open this file from the session Explorer.');
      return;
    }
    const btn = e.target.closest('[data-output-file-id]');
    if (!btn) return;
    e.preventDefault();
    const fileId = btn.dataset.outputFileId;
    const file = outputFiles.find((f) => f.id === fileId);
    if (file) setPreviewFile(file);
  }, [outputFiles, openWorkspaceFile]);

  return (
    <>
      {html === null
        ? <pre className="live-text-block">{text}</pre>
        : (
          <div
            ref={containerRef}
            className="live-markdown-body"
            // eslint-disable-next-line react/no-danger
            dangerouslySetInnerHTML={{ __html: html }}
            onClick={handleClick}
          />
        )
      }
      {fileError && <div className="error-note" role="alert">{fileError}</div>}
      {previewFile && (
        <OutputFilePreview
          file={previewFile}
          projectId={projectId ?? ''}
          vaultFolder={vaultFolder ?? null}
          onClose={() => setPreviewFile(null)}
        />
      )}
    </>
  );
}

// ── Event pre-processing ──────────────────────────────────────────────────────

/**
 * Pair tool-start / tool-end events by toolCallId (new protocol) or tool name
 * (older protocol).  Each tool-start gets an `_end` property; matched tool-end
 * events are removed from the returned array so RunEvent never sees them.
 */
function pairToolEvents(events) {
  const result = [];
  const pendingById   = new Map(); // toolCallId → result-array index
  const pendingByName = new Map(); // toolName   → [result-array index] (FIFO)

  for (const ev of events) {
    if (ev.type === 'tool-start') {
      const callId = ev.payload?.toolCallId;
      const name   = ev.payload?.toolName || ev.payload?.tool || ev.payload?.name;
      const idx    = result.length;
      result.push({ ...ev, _end: null });
      if (callId) {
        pendingById.set(callId, idx);
      } else if (name) {
        if (!pendingByName.has(name)) pendingByName.set(name, []);
        pendingByName.get(name).push(idx);
      }
    } else if (ev.type === 'tool-end') {
      const callId = ev.payload?.toolCallId;
      const name   = ev.payload?.toolName || ev.payload?.tool || ev.payload?.name;
      if (callId && pendingById.has(callId)) {
        const idx = pendingById.get(callId);
        result[idx] = { ...result[idx], _end: ev };
        pendingById.delete(callId);
      } else if (name && pendingByName.has(name) && pendingByName.get(name).length > 0) {
        const arr = pendingByName.get(name);
        const idx = arr.shift();
        result[idx] = { ...result[idx], _end: ev };
        if (arr.length === 0) pendingByName.delete(name);
      }
      // Unmatched tool-end: silently drop (already shown via start row)
    } else {
      result.push(ev);
    }
  }

  return result;
}

/**
 * Derive whether to show the activity indicator, Kiro-chat style:
 *   - before the agent has done anything → "Thinking…"
 *   - while a tool is running → no indicator (the tool row has its own spinner)
 *   - after a tool finishes, until the next text or tool → "Working…"
 *   - once text streams, or the run ends → nothing
 * Walk backwards to find the most recent meaningful signal.
 */
function computeThinkingMeta(events) {
  for (let i = events.length - 1; i >= 0; i--) {
    const ev = events[i];
    const t  = ev.type;
    const at = new Date(ev.created_at || Date.now()).getTime();
    if (t === 'run-complete' || t === 'run-failed') {
      return { isThinking: false, startTime: null, label: null };
    }
    if (t === 'status' && ev.payload?.state === 'idle') {
      return { isThinking: false, startTime: null, label: null };
    }
    if (t === 'assistant-text') {
      return { isThinking: false, startTime: null, label: null };
    }
    if (t === 'tool-start') {
      // Paired by pairToolEvents: _end is null while the tool is still running.
      if (!ev._end) return { isThinking: false, startTime: null, label: null };
      return { isThinking: true, startTime: new Date(ev._end.created_at || Date.now()).getTime(), label: 'Working…' };
    }
    if (t === 'plan' || t === 'browser-navigate') {
      return { isThinking: true, startTime: at, label: 'Working…' };
    }
    if (t === 'status' && ev.payload?.state === 'thinking') {
      return { isThinking: true, startTime: at, label: 'Thinking…' };
    }
    if (t === 'human') {
      return { isThinking: true, startTime: at, label: 'Thinking…' };
    }
  }
  return { isThinking: false, startTime: null, label: null };
}

// ── Transcript normalisation ──────────────────────────────────────────────────

function normaliseTranscriptEvent(ev) {
  return {
    ...ev,
    type: ev.type ?? ev.kind,
    payload:
      typeof ev.payload === 'string'
        ? { text: ev.payload, body: ev.payload }
        : ev.payload ?? {},
  };
}

// ── useElapsed hook ───────────────────────────────────────────────────────────

function useElapsed(startTime) {
  const [elapsed, setElapsed] = useState(() =>
    startTime ? Math.floor((Date.now() - startTime) / 1000) : 0,
  );
  useEffect(() => {
    if (!startTime) { setElapsed(0); return; }
    setElapsed(Math.floor((Date.now() - startTime) / 1000));
    const id = setInterval(() => {
      setElapsed(Math.floor((Date.now() - startTime) / 1000));
    }, 1000);
    return () => clearInterval(id);
  }, [startTime]);
  return elapsed;
}

// ── Thinking indicator ────────────────────────────────────────────────────────

function ThinkingIndicator({ startTime, thoughts, agentName, label = 'Thinking…' }) {
  const elapsed = useElapsed(startTime);
  const [open, setOpen] = useState(false);

  return (
    <div
      className="live-event live-thinking"
      role="status"
      aria-live="polite"
      aria-label={`${agentName ?? 'Agent'}: ${label} ${elapsed > 0 ? elapsed + 's' : ''}`}
    >
      <div className="live-thinking-row">
        <span className="live-thinking-dots" aria-hidden="true">
          <span /><span /><span />
        </span>
        <span>{label}</span>
        {elapsed > 0 && (
          <span className="live-thinking-elapsed" aria-hidden="true">{elapsed}s</span>
        )}
        {thoughts.length > 0 && (
          <button
            type="button"
            className="live-thinking-toggle"
            onClick={() => setOpen((o) => !o)}
            aria-expanded={open}
            aria-label={open ? 'Hide reasoning' : 'Show reasoning'}
          >
            <Icon name={open ? 'chevronDown' : 'chevronRight'} size={12} aria-hidden="true" />
            {open ? 'Hide reasoning' : 'Reasoning'}
          </button>
        )}
      </div>
      {open && thoughts.length > 0 && (
        <div className="live-thoughts" aria-label="Agent reasoning">
          {thoughts.map((t, i) => (
            // eslint-disable-next-line react/no-array-index-key
            <p key={i} className="live-thought-text">{t}</p>
          ))}
        </div>
      )}
    </div>
  );
}

// ── Pending message bubble ────────────────────────────────────────────────────

function MessageFiles({ files, base, status = 'Uploaded' }) {
  if (!files?.length) return null;
  return <ul className="message-files" aria-label="Attachments">
    {files.map(({ name, size }, index) => {
      const url = base && base + '/' + index;
      const image = url && /\.(png|jpe?g|gif|webp)$/i.test(name);
      const info = <>
        {image ? <img src={url} alt="" loading="lazy" onError={e => { e.currentTarget.hidden = true; }} /> : <Icon name="file" size={20} />}
        <span><strong dir="auto">{name}</strong><small>{formatBytes(size)} · {status}</small></span>
        {url && <Icon name="download" size={15} />}
      </>;
      return <li key={index}>{url
        ? <a href={url} download={name} title={'Download ' + name}>{info}</a>
        : <div>{info}</div>}</li>;
    })}
  </ul>;
}

function PendingMessageBubble({ msg, onRetry }) {
  const { text, status, error } = msg;
  return (
    <div className="live-pending-message" aria-label="Your message">
      <div className="live-pending-message-wrap">
        <span className="live-message-label live-message-label--user" aria-hidden="true">You</span>
        <div className={`live-user-bubble${status === 'sending' ? ' live-user-bubble--sending' : ''}`}>
          {text}
          <MessageFiles files={msg.attachments} status={status === 'error' ? 'Message not sent' : status === 'sending' ? 'Sending…' : 'Uploaded'} />
        </div>
        {status === 'sending' && (
          <span className="live-pending-label" aria-live="polite">Sending…</span>
        )}
        {status === 'error' && (
          <div className="live-pending-error" role="alert">
            <span>{error || 'Failed to send'}</span>
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={() => onRetry(msg.clientId)}
              aria-label="Retry sending message"
            >
              Retry
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Tool call row ─────────────────────────────────────────────────────────────

function ToolCallRow({ event }) {
  const [expanded, setExpanded] = useState(false);
  const payload  = event.payload ?? {};
  const endPayload = event._end?.payload ?? null;

  const toolName = payload.toolName || payload.tool || payload.name || 'Tool';
  const rawInput = payload.toolInput ?? payload.input ?? payload.command ?? payload.path ?? '';
  const inputStr = typeof rawInput === 'string' ? rawInput : JSON.stringify(rawInput);
  const hasInput = inputStr !== '' && inputStr !== '{}' && inputStr !== '[]';
  const preview  = hasInput ? inputStr.replace(/\s+/g, ' ').slice(0, 200) : '';

  const isPending = !event._end && !event._interrupted;
  const failed    = endPayload?.status === 'failed';
  const diffLines = expanded ? editDiffLines(rawInput) : null;

  const output = endPayload?.output ?? endPayload?.result ?? null;
  const outText = output === null || output === undefined ? '' : (typeof output === 'string' ? output : JSON.stringify(output, null, 2));
  const outLines = outText.trim() ? outText.trimEnd().split('\n').length : 0;
  let summary = null;
  if (!isPending) {
    if (event._interrupted) summary = 'No result recorded';
    else if (failed) summary = 'failed';
    else summary = outLines > 0 ? `${outLines} line${outLines === 1 ? '' : 's'} of output` : 'done';
  }

  return (
    <div className={`live-event live-tool-call${failed ? ' live-tool-call--failed' : ''}`} aria-label={`Tool: ${toolName}`}>
      <button
        type="button"
        className="live-tool-call-row"
        onClick={() => setExpanded((o) => !o)}
        aria-expanded={expanded}
      >
        <span className={`live-tool-dot${isPending ? ' live-tool-dot--run' : failed ? ' live-tool-dot--fail' : ''}`} aria-label={event._interrupted ? 'No result recorded' : isPending ? 'In progress' : failed ? 'Failed' : 'Completed'} />
        <span className="live-tool-line">
          <span className="live-tool-name">{toolName}</span>
          {preview && <span className="live-tool-arg">{preview}</span>}
        </span>
        <Icon
          name={expanded ? 'chevronDown' : 'chevronRight'}
          size={12}
          style={{ marginLeft: 'auto', flexShrink: 0, color: 'var(--ink-3)' }}
          aria-hidden="true"
        />
      </button>
      {summary && <div className="live-tool-summary">{summary}</div>}
      {expanded && (
        <div>
          {diffLines ? (
            <pre className="live-tool-result live-diff" aria-label="Change">
              {diffLines.map((l, i) => (
                <span key={i} className={`live-diff-line live-diff-line--${l.kind}`}>{l.kind === 'add' ? '+ ' : l.kind === 'del' ? '- ' : ''}{l.text}</span>
              ))}
            </pre>
          ) : inputStr && (
            <pre className="live-tool-result">{inputStr}</pre>
          )}
          {outText && (
            <pre className="live-tool-result">{outText}</pre>
          )}
        </div>
      )}
    </div>
  );
}

// ── Tool activity group and plan card ─────────────────────────────────────────

/** A run of tool calls as one collapsible row: "Tool Activity (4) · 12.8s", open while something in it is still running. */
function ToolGroup({ calls }) {
  const stats = groupStats(calls);
  const [open, setOpen] = useState(stats.running > 0);
  // A group that is still running opens by itself; it does not close again on its own.
  useEffect(() => { if (stats.running > 0) setOpen(true); }, [stats.running]);
  return (
    <div className={`live-event live-tool-group${stats.failed ? ' live-tool-group--failed' : ''}`} aria-label={`Tool activity, ${stats.total} calls`}>
      <button type="button" className="live-tool-group-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className={`live-tool-dot${stats.running ? ' live-tool-dot--run' : stats.failed ? ' live-tool-dot--fail' : ''}`} aria-hidden="true" />
        <span className="live-tool-group-title">Tool Activity ({stats.total})</span>
        {!open && (
          <span className="live-tool-group-names">
            {stats.names.slice(0, 5).map((n) => (n.count > 1 ? `${n.name} ×${n.count}` : n.name)).join(' · ')}{stats.names.length > 5 ? ' …' : ''}
          </span>
        )}
        {stats.failed > 0 && <span className="live-tool-group-bad">{stats.failed} failed</span>}
        <span className="live-tool-group-time">{stats.running ? 'running…' : stats.durationMs === null ? '' : formatDuration(stats.durationMs)}</span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={12} aria-hidden="true" />
      </button>
      {open && <div className="live-tool-group-body">{calls.map((c, i) => <ToolCallRow key={c.id ?? i} event={c} />)}</div>}
    </div>
  );
}

/** The agent's task list in the conversation: "Plan 4 / 5 steps (80%)" with a bar and the steps. Only the newest is open. */
function PlanCard({ plan, defaultOpen }) {
  const [open, setOpen] = useState(defaultOpen);
  const pct = plan.total ? Math.round((plan.done / plan.total) * 100) : 0;
  return (
    <div className="live-event live-plan" aria-label="Plan">
      <button type="button" className="live-plan-head" aria-expanded={open} onClick={() => setOpen((o) => !o)}>
        <span className="live-plan-title">{plan.done === plan.total ? 'Plan complete' : 'Executing plan'}</span>
        <span className="live-plan-count">{plan.done} / {plan.total} steps ({pct}%)</span>
        <span className="live-plan-bar" aria-hidden="true"><i style={{ width: `${pct}%` }} /></span>
        <Icon name={open ? 'chevronUp' : 'chevronDown'} size={12} aria-hidden="true" />
      </button>
      {open && (
        <ul className="live-plan-steps">
          {plan.items.map((t, i) => (
            <li key={`${i}-${t.text}`} className={`live-plan-step live-plan-step--${t.status}`}>
              <span className="live-plan-mark" aria-hidden="true">{t.status === 'done' ? '✓' : t.status === 'active' ? '●' : '○'}</span>
              <span className="live-plan-text">{t.text}</span>
              <span className="live-plan-state">{t.status === 'done' ? 'done' : t.status === 'active' ? 'running…' : 'pending'}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

// ── Slash command event ───────────────────────────────────────────────────────

function SlashCommandEvent({ event }) {
  const cmd    = event.payload?.command || event.payload?.text || '';
  const result = event.payload?.result  || event.payload?.output || '';
  const user   = event.payload?.user    || 'user';
  return (
    <div className="live-slash-command" role="log" aria-label={`Slash command: ${cmd}`}>
      <Icon name="slash" size={13} aria-hidden="true" />
      <span>
        <strong>{user}</strong> ran the command{' '}
        <span className="live-slash-command-label">{cmd}</span>
      </span>
      {result && (
        <pre className="live-slash-command-result">
          {typeof result === 'string' ? result : JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
}

// ── Expandable tool result (legacy — standalone tool-end fallback) ─────────────

function ExpandableToolResult({ toolName, result }) {
  const [open, setOpen] = useState(false);
  const preview =
    typeof result === 'string'
      ? result.slice(0, 120)
      : JSON.stringify(result).slice(0, 120);

  return (
    <div className="live-event live-tool-end">
      <button
        type="button"
        className="live-tool-toggle"
        aria-expanded={open}
        onClick={() => setOpen((o) => !o)}
      >
        <Icon name={open ? 'chevronDown' : 'chevronRight'} size={13} />
        <span className="live-tool-name">{toolName}</span>
        {!open && <span className="muted live-tool-preview">{preview}</span>}
      </button>
      {open && (
        <pre className="live-tool-result">
          {typeof result === 'string' ? result : JSON.stringify(result, null, 2)}
        </pre>
      )}
    </div>
  );
}

// ── Approval card ─────────────────────────────────────────────────────────────

/** What became of each approval in this session (see lib/approvalState.js), so a reload shows answers, not buttons. */
const ApprovalStateContext = createContext({ resolutions: new Map(), endedRuns: new Set() });

function ApprovalCard({ event, workflowId, projectId, runId, onResolved }) {
  const payload     = event.payload;
  const inputId     = payload.inputId || payload.id || event.id;
  const inputHash   = payload.inputHash || null;
  const approvalRunId = event.run_id ?? runId;
  const description = payload.description || payload.command || payload.tool || payload.toolName || 'Approval required';
  let input = payload.input ?? payload.toolInput;
  if (typeof input === 'string') {
    try { input = JSON.parse(input); } catch { input = null; }
  }
  const [busy, setBusy]           = useState(false);
  const [resolved, setResolved]   = useState(false);
  const [resolutionLabel, setResolutionLabel] = useState('');
  const [error, setError]         = useState('');
  const { resolutions, endedRuns } = useContext(ApprovalStateContext);
  const saved = resolutions.get(String(inputId));

  const resolve = async (response, allowAll = false) => {
    setBusy(true);
    setError('');
    try {
      await api.post(`/api/projects/${projectId}/workflows/${workflowId}/runs/${approvalRunId}/input`, {
        inputId,
        response,
        allowAll,
        inputHash,
      });
      setResolved(true);
      setResolutionLabel(response === 'approve' ? (allowAll ? 'Approved all' : 'Approved') : 'Denied');
      if (onResolved) onResolved();
    } catch (e) {
      setError(e?.message || 'Could not submit. Please try again.');
      setBusy(false);
    }
  };

  if (resolved) {
    return (
      <div className="live-event live-approval-resolved" aria-label="Approval resolved">
        <Icon name="check" size={14} />
        {resolutionLabel}: {description}
      </div>
    );
  }

  // Answered earlier (here, in the Inbox, or by someone else), expired, or its turn is over: no buttons.
  if (saved || endedRuns.has(String(approvalRunId))) {
    const status = saved?.status ?? 'closed';
    const label = status === 'approved' ? (saved.allowAll ? 'Approved all' : 'Approved')
      : status === 'denied' ? 'Denied'
      : status === 'expired' ? 'Expired (nobody answered in time)'
      : 'No longer waiting';
    const good = status === 'approved';
    return (
      <div
        className={`live-event live-approval-resolved${good ? '' : ' is-muted'}`}
        aria-label={`Approval ${label.toLowerCase()}`}
      >
        <Icon name={good ? 'check' : status === 'denied' ? 'x' : 'clock'} size={14} />
        {label}{saved?.by ? ` by ${saved.by}` : ''}: {description}
      </div>
    );
  }

  return (
    <div className="live-event live-approval-card" role="group" aria-label="Approval request" aria-busy={busy} tabIndex={-1} data-pending-approval>
      <div className="live-approval-desc">
        <Icon name="warning" size={14} />
        <strong>Approval required:</strong> {description}
      </div>
      {payload.file && <div className="live-approval-cwd">File: <code>{payload.file}</code></div>}
      {typeof input?.command === 'string' && <pre className="live-approval-command">{input.command}</pre>}
      {typeof input?.cwd === 'string' && <div className="live-approval-cwd">Working directory: <code>{input.cwd}</code></div>}
      {busy && <div role="status">Submitting decision…</div>}
      {error && (
        <div className="live-approval-error" role="alert">
          {error}
          {' '}
          <button type="button" className="btn btn-sm btn-ghost" onClick={() => window.location.reload()}>
            Reload
          </button>
        </div>
      )}
      <div className="live-approval-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={() => resolve('approve')} disabled={busy}>
          Approve
        </button>
        <button
          type="button"
          className="btn btn-sm btn-primary"
          onClick={() => resolve('approve', true)}
          disabled={busy}
          title="Approve this and all similar future requests"
        >
          Approve all
        </button>
        <button type="button" className="btn btn-sm btn-danger" onClick={() => resolve('deny')} disabled={busy}>
          Deny
        </button>
      </div>
    </div>
  );
}

// ── MCP sign-in card ──────────────────────────────────────────────────────────

/**
 * An MCP server (e.g. Atlassian) needs the person to sign in before its tools work. The run waits for it.
 * Steps: open the sign-in page, approve, copy the 127.0.0.1 address the browser ends on (it does not load: the
 * sign-in finishes inside the portal), paste it here.
 */
function McpSignInCard({ event, projectId, runId }) {
  const { integrationId, name } = event.payload;
  const { endedRuns } = useContext(ApprovalStateContext);
  const base = `/api/projects/${projectId}/integrations/${integrationId}/oauth`;
  const [flow, setFlow]     = useState('');
  const [pasted, setPasted] = useState('');
  const [busy, setBusy]     = useState(false);
  const [error, setError]   = useState('');
  const [state, setState]   = useState('checking'); // checking | open | done | skipped

  useEffect(() => {
    let cancelled = false;
    api.get(`/api/projects/${projectId}/integrations`)
      .then((r) => {
        const me = (r.integrations || []).find((i) => i.id === integrationId);
        if (!cancelled) setState((prev) => (prev === 'checking' ? (me?.signedIn ? 'done' : 'open') : prev));
      })
      .catch(() => { if (!cancelled) setState((prev) => (prev === 'checking' ? 'open' : prev)); });
    return () => { cancelled = true; };
  }, [projectId, integrationId]);

  const openSignIn = async () => {
    setBusy(true); setError('');
    try {
      const r = await api.post(`${base}/start`, {});
      setFlow(r.flow);
      window.open(r.url, '_blank', 'noopener,noreferrer');
    } catch (e) { setError(e?.message || 'Could not start sign-in.'); }
    setBusy(false);
  };

  const finish = async () => {
    setBusy(true); setError('');
    try {
      await api.post(`${base}/finish`, { flow, pasted });
      setPasted('');
      setState('done');
    } catch (e) { setError(e?.message || 'Could not finish sign-in.'); }
    setBusy(false);
  };

  const skip = async () => {
    setBusy(true); setError('');
    try { await api.post(`${base}/skip`, { runId }); setState('skipped'); }
    catch (e) { setError(e?.message || 'Could not continue without it.'); }
    setBusy(false);
  };

  if (state === 'checking') return null;
  if (state === 'done' || state === 'skipped' || endedRuns.has(String(runId))) {
    return (
      <div className="live-event live-approval-resolved is-muted" aria-label="MCP sign-in">
        <Icon name={state === 'done' ? 'check' : 'clock'} size={14} />
        {state === 'done' ? `Signed in to ${name}` : state === 'skipped' ? `Continuing without ${name}` : `${name} sign-in is no longer needed`}
      </div>
    );
  }

  return (
    <div className="live-event live-approval-card" role="group" aria-label={`Sign in to ${name}`}>
      <div className="live-approval-desc">
        <Icon name="warning" size={14} />
        <strong>{name}</strong> needs you to sign in before its tools work.
      </div>
      <ol className="mcp-signin-steps">
        <li><button type="button" className="btn btn-sm btn-primary" onClick={openSignIn} disabled={busy}>Open the sign-in page</button> and approve the access.</li>
        <li>Your browser then opens an address starting with <code>http://127.0.0.1:38951/</code> that does not load. That is expected: the sign-in finishes here.</li>
        <li>Copy that whole address from the address bar and paste it below.</li>
      </ol>
      <input
        type="text"
        className="input"
        aria-label="Address from your browser"
        placeholder="http://127.0.0.1:38951/oauth/callback?code=…"
        value={pasted}
        onChange={(e) => setPasted(e.target.value)}
        disabled={busy}
      />
      {error && <div className="live-approval-error" role="alert">{error}</div>}
      <div className="live-approval-actions">
        <button type="button" className="btn btn-sm btn-primary" onClick={finish} disabled={busy || !flow || !pasted.trim()}>Finish sign-in</button>
        <button type="button" className="btn btn-sm btn-ghost" onClick={skip} disabled={busy}>Continue without it</button>
      </div>
    </div>
  );
}

// ── Event renderers ────────────────────────────────────────────────────────────

/**
 * Render a single run event.  The `event` object may have an `_end` property
 * (added by pairToolEvents) for tool-start events.
 */
/**
 * The start-up lines every run prints ("Running via AgentCore…", "kiro-cli ACP starting…", "Model: …",
 * "Included a recap of earlier turns") are useful once, when the session starts. A run that carries the
 * recap line is not the session's first, so its routine lines are left out.
 */
const ROUTINE_STATUS = /^(Included a recap of earlier turns|Running via AgentCore…?|kiro-cli ACP starting…?|Continuing in the same kiro-cli session\.?|Model: .+)$/;
function dropRoutineStatus(events) {
  const later = new Set();
  for (const e of events) {
    if (e.type === 'status' && e.run_id && e.payload?.text === 'Included a recap of earlier turns') later.add(e.run_id);
  }
  if (!later.size) return events;
  return events.filter((e) => !(e.type === 'status' && later.has(e.run_id) && ROUTINE_STATUS.test(String(e.payload?.text ?? ''))));
}

function RunEvent({ event, workflowId, projectId, runId, onResolved, agentName = 'Agent', outputFiles = [], vaultFolder, planOpenId = null }) {
  const { type, payload } = event;

  // ── Grouped tool calls and plan cards (made by groupToolRuns) ────────────
  if (type === 'tool-group') return <ToolGroup calls={event.calls} />;
  if (event._plan) return <PlanCard plan={event._plan} defaultOpen={event.id != null && event.id === planOpenId} />;

  // ── Human message ────────────────────────────────────────────────────────
  if (type === 'session-upload') return (
    <div className="live-event live-human-message">
      <div className="live-user-message-wrap">
        <span className="live-message-label">Session files</span>
        <MessageFiles files={event.attachments} />
      </div>
    </div>
  );
  if (type === 'human') {
    const text = typeof payload === 'string'
      ? payload
      : (payload?.text ?? payload?.body ?? payload?.message ?? '');
    if (!text) return null;
    return (
      <div className="live-event live-human-message" role="log" aria-label="Your message">
        <div className="live-user-message-wrap">
          <span className="live-message-label live-message-label--user" aria-hidden="true">You</span>
          <div className="live-user-bubble">{text}
            <MessageFiles files={event.attachments} base={`/api/projects/${projectId}/workflows/${workflowId}/chat-files/${event.id}`} />
          </div>
        </div>
      </div>
    );
  }

  // ── Slash command ────────────────────────────────────────────────────────
  if (type === 'slash-command' || type === 'workflow.command') {
    return <SlashCommandEvent event={event} />;
  }
  // A command the portal answered itself, saved as "<command>\n---\n<answer>"
  if (type === 'command-result') {
    const raw = typeof payload.text === 'string' ? payload.text : (payload.body || '');
    const cut = raw.indexOf('\n---\n');
    const command = cut >= 0 ? raw.slice(0, cut) : (payload.command || '');
    const result  = cut >= 0 ? raw.slice(cut + 5) : raw;
    return <SlashCommandEvent event={{ payload: { command, result, user: 'You' } }} />;
  }

  // ── Assistant text ────────────────────────────────────────────────────────
  if (type === 'assistant-text') {
    const text = payload.text || payload.content || '';
    if (!text) return null;
    return (
      <div className="live-event live-agent-message" role="log" aria-live="polite">
        <span className="live-message-label live-message-label--agent" aria-hidden="true">
          {payload.agent ? `${agentName} › ${payload.agent}` : agentName}
        </span>
        <div className="live-agent-bubble" aria-label="Agent output">
          <MarkdownMessage
            text={text}
            outputFiles={outputFiles}
            projectId={projectId}
            vaultFolder={vaultFolder}
          />
        </div>
      </div>
    );
  }

  // ── Agent thought — shown in ThinkingIndicator, not inline ──────────────
  if (type === 'agent-thought') return null;

  // ── Tool start (with paired end via _end) ────────────────────────────────
  if (type === 'tool-start') {
    return <ToolCallRow event={event} />;
  }

  // ── Tool end — merged into tool-start above; standalone fallback ─────────
  if (type === 'tool-end') {
    const toolName = payload.toolName || payload.tool || payload.name || 'Tool';
    const result   = payload.result ?? payload.output ?? '';
    return <ExpandableToolResult toolName={toolName} result={result} />;
  }

  // ── Tool blocked ─────────────────────────────────────────────────────────
  if (type === 'tool-blocked') {
    const reason = payload.reason || payload.command || 'Blocked';
    return (
      <div className="live-event live-tool-blocked" role="alert" aria-label="Blocked tool call">
        🚫 <strong>Blocked:</strong> {reason}
      </div>
    );
  }

  if (type === 'mcp-auth-required') {
    return <McpSignInCard event={event} projectId={projectId} runId={runId} />;
  }
  if (type === 'mcp-auth-resolved') return null;

  // ── Approval request ─────────────────────────────────────────────────────
  if (type === 'approval-request') {
    return (
      <ApprovalCard
        event={event}
        workflowId={workflowId}
        projectId={projectId}
        runId={runId}
        onResolved={onResolved}
      />
    );
  }

  // ── Plan checklist ────────────────────────────────────────────────────────
  if (type === 'plan') {
    const entries = Array.isArray(payload.entries) ? payload.entries : [];
    if (!entries.length) return null;
    return (
      <div className="live-event live-plan" aria-label="Agent plan">
        <div className="live-plan-header">Plan</div>
        <ul className="live-plan-list" role="list">
          {entries.map((entry, i) => {
            const st = entry.status || 'pending';
            const icon = st === 'done' ? '✓' : st === 'failed' ? '✗' : '○';
            return (
              // eslint-disable-next-line react/no-array-index-key
              <li key={i} className={`live-plan-item live-plan-item--${st}`}>
                <span className="live-plan-check" aria-hidden="true">{icon}</span>
                <span>{entry.content}</span>
              </li>
            );
          })}
        </ul>
      </div>
    );
  }

  // ── Browser navigate (visible row in chat) ────────────────────────────────
  if (type === 'browser-navigate') {
    const url = payload.url || '';
    return (
      <div className="live-event live-tool-start" aria-label={`Browser: navigate to ${url}`}>
        <Icon name="browser" size={13} aria-hidden="true" />
        <span className="live-tool-name">Browser:</span>
        <span className="live-tool-arg muted" title={url}>
          navigating to {url.length > 60 ? `${url.slice(0, 60)}…` : url}
        </span>
      </div>
    );
  }

  // ── Browser screenshot — shown in browser panel, not chat ────────────────
  if (type === 'browser-screenshot') return null;

  // ── Status with text (informational message) ─────────────────────────────
  if (type === 'status') {
    if (payload.state) return null; // handled by ThinkingIndicator
    const text = payload.text || '';
    if (!text) return null;
    return (
      <div className="live-event live-status-text" role="status" aria-live="polite">
        {text}
      </div>
    );
  }

  // ── Child session result ──────────────────────────────────────────────────
  // ── The session was moved to another engine ─────────────────────────────
  if (type === 'engine-switch') {
    const text = payload.text || payload.body || 'Switched engine';
    return (
      <div className="live-event live-engine-switch" role="note">
        <span className="live-engine-switch-line" aria-hidden="true" />
        <span className="live-engine-switch-text">
          <Icon name="refresh" size={12} /> {text}. The next turn starts with a recap of earlier turns.
        </span>
        <span className="live-engine-switch-line" aria-hidden="true" />
      </div>
    );
  }

  if (type === 'child-result' || event.kind === 'child-result') {
    const data = payload?.childTitle !== undefined ? payload : (
      (() => { try { return JSON.parse(payload?.body ?? event.body ?? '{}'); } catch { return {}; } })()
    );
    const childTitle  = payload?.childTitle ?? data?.childTitle ?? 'Child session';
    const childStatus = payload?.status     ?? data?.status     ?? 'done';
    const summary     = payload?.summary    ?? data?.summary    ?? payload?.body ?? event.body ?? '';
    const statusColor = childStatus === 'done' ? 'var(--ok)' : 'var(--danger)';
    return (
      <div
        className="live-event"
        style={{
          border: '1px solid color-mix(in srgb, var(--ok) 30%, transparent)',
          background: 'var(--ok-wash)',
          borderRadius: 'var(--radius)',
          margin: '8px 12px',
          padding: '8px 12px',
        }}
        role="log"
        aria-label={`Child session finished: ${childTitle}`}
      >
        <div style={{ display: 'flex', alignItems: 'center', gap: 8, marginBottom: summary ? 4 : 0 }}>
          <Icon name="check" size={14} style={{ color: statusColor, flexShrink: 0 }} />
          <span style={{ fontWeight: 600, fontSize: '0.85rem' }}>
            Child session &ldquo;{childTitle}&rdquo; finished:{' '}
            <span style={{ color: statusColor }}>{childStatus}</span>
          </span>
        </div>
        {summary && (
          <pre style={{ margin: 0, fontSize: '0.8rem', whiteSpace: 'pre-wrap', color: 'var(--ink-2)', paddingLeft: 22 }}>
            {summary}
          </pre>
        )}
      </div>
    );
  }

  // ── Subagent started / finished ───────────────────────────────────────────
  if (type === 'subagent-started' || type === 'subagent-finished' || type === 'subagent-failed') {
    const name = payload?.name || 'subagent';
    const what = type === 'subagent-started'
      ? `started${payload?.background ? ' in the background' : ''}`
      : type === 'subagent-finished' ? 'finished' : (payload?.status === 'stopped' ? 'stopped' : 'failed');
    const detail = type === 'subagent-started' ? payload?.description : payload?.summary;
    return (
      <div className="live-event live-status-text" role="status" aria-label={`Subagent ${name} ${what}`}>
        <Icon name="agents" size={13} style={{ marginRight: 6, verticalAlign: '-2px' }} />
        <strong>{name}</strong> {what}{detail ? `: ${detail.length > 160 ? `${detail.slice(0, 160)}…` : detail}` : ''}
      </div>
    );
  }

  // ── Subagent nudge ────────────────────────────────────────────────────────
  if (type === 'subagent-nudge') {
    const msg = payload?.message || payload?.text || 'Consider delegating heavy work to child sessions.';
    return (
      <div
        className="live-event"
        style={{
          display: 'flex',
          alignItems: 'flex-start',
          gap: 8,
          padding: '6px 12px',
          fontSize: '0.8rem',
          color: 'var(--ink-3)',
          margin: '4px 8px',
          background: 'var(--canvas-2)',
          borderRadius: 'var(--radius)',
        }}
        role="note"
        aria-label="Subagent nudge"
      >
        <Icon name="agents" size={13} style={{ flexShrink: 0, marginTop: 1 }} />
        <span>{msg}</span>
      </div>
    );
  }

  // ── Run complete ──────────────────────────────────────────────────────────
  if (type === 'run-complete') {
    // No per-turn "Done" row: the cost summary above the message box already carries the total.
    return null;
  }

  // ── Run failed ────────────────────────────────────────────────────────────
  if (type === 'run-failed') {
    const msg = payload.error || payload.message || 'Run failed';
    // The person pressed Esc, Ctrl+C or Stop: not an error. The conversation is kept; the next message goes on.
    if (msg === 'Cancelled') {
      return (
        <div className="live-event live-run-interrupted muted" role="status" aria-label="Interrupted" style={{ fontSize: '0.82rem', padding: '4px 0' }}>
          <Icon name="stop" size={12} /> Interrupted. Send a message to go on from here.
        </div>
      );
    }
    return (
      <div className="live-event live-run-failed" role="alert" aria-label="Run failed">
        <Icon name="warning" size={16} />
        {msg}
      </div>
    );
  }

  // Ignore cost-update
  return null;
}

// ── Running cost pill ──────────────────────────────────────────────────────────

function CostPill({ events }) {
  const last = [...events].reverse().find((e) => e.type === 'cost-update');
  if (!last) return null;
  // Kiro reports credits (it bills in credits, not dollars); the other engines report dollars.
  const credits = last.payload?.credits;
  const cost = last.payload?.cost_usd ?? last.payload?.total_usd;
  const text = credits != null ? formatCredits(credits) : cost != null ? formatCost(cost) : null;
  if (text == null) return null;
  return (
    <div className="live-cost-pill" aria-label={`${credits != null ? 'Credits used' : 'Running cost'}: ${text}`}>
      {text}
    </div>
  );
}

// ── Main component ─────────────────────────────────────────────────────────────

/**
 * Live agent output pane.
 *
 * @param {{
 *   runId:           string | null | undefined,
 *   workflowId:      string,
 *   projectId:       string,
 *   workflow?:       object | null,
 *   pendingMessages?: Array<{clientId:string,text:string,status:string,error?:string}>,
 *   onRemovePending?: (clientId:string) => void,
 *   onRetryPending?:  (clientId:string) => void,
 *   onBrowserEvent?:  (event:object)   => void,
 *   outputFiles?:    Array<object>,
 *   vaultFolder?:    string | null,
 * }} props
 */
export function SessionLive({
  runId,
  workflowId,
  projectId,
  workflow,
  pendingMessages = [],
  refreshKey = 0,
  onRemovePending,
  onRetryPending,
  onBrowserEvent,
  outputFiles = [],
  vaultFolder = null,
  onOpenWorkspaceFile,
  view = 'chat',
  onTelemetry,
}) {
  const { events, connected, error } = useRunStream(runId);
  const active = isSessionActive(workflow);

  const scrollRef      = useRef(null);
  const [autoScroll, setAutoScroll]   = useState(true);
  const userScrolled   = useRef(false);

  // Preview state for RunOutputsCard clicks in the chat feed.
  // { file: object, files: Array<object> } — files enables prev/next navigation.
  const [chatPreviewFile, setChatPreviewFile] = useState(null);

  // Transcript paging
  const [earlierEvents, setEarlierEvents]             = useState([]);
  const [nextCursor, setNextCursor]                   = useState(null);
  const [loadingEarlier, setLoadingEarlier]           = useState(false);
  const [loadedInitialTranscript, setLoadedInitialTranscript] = useState(false);
  // True once we have loaded the oldest page (nextCursor became null).
  // The goal bubble is only shown when we know there is no earlier history.
  const [reachedStart, setReachedStart]               = useState(false);
  // After /clear: show the messages from before it too.
  const [showBeforeClear, setShowBeforeClear]         = useState(false);

  // Ref that always mirrors current `events` — readable inside effects on runId
  // change before useRunStream resets its state.
  const latestEventsRef = useRef(events);
  latestEventsRef.current = events;

  // Track which browser events have already been forwarded to the parent
  const notifiedBrowserEventsRef = useRef(/** @type {Set<string>} */ (new Set()));

  // Track which pending messages have been consumed by matching human events
  const matchedPendingRef = useRef(/** @type {Set<string>} */ (new Set()));

  // ── Derived values ──────────────────────────────────────────────────────

  const agentName = workflow?.engine === 'codex' ? 'Codex' : workflow?.engine === 'cursor' ? 'Cursor' : workflow?.engine === 'kiro'         ? 'Kiro'
    : workflow?.engine === 'claude-code' ? 'Claude'
    : (workflow?.engine ? String(workflow.engine) : 'Agent');

  // Pair tool-start/tool-end before merging assistant-text
  const pairedEvents       = pairToolEvents(dropRoutineStatus(events));
  const displayEvents      = mergeConsecutiveAssistantText(pairedEvents, workflow?.engine);

  // Earlier events from transcript — filter out current run's events (already in stream)
  const pairedEarlierEvents   = pairToolEvents(
    dropRoutineStatus(earlierEvents.filter((e) => !(runId && e.run_id && e.run_id === runId))),
  );
  const displayEarlierEventsAll = mergeConsecutiveAssistantText(pairedEarlierEvents, workflow?.engine);

  const openingGoal = workflow?.initial_goal ?? workflow?.goal;
  const goalText = typeof openingGoal === 'string' ? openingGoal.trim() : '';
  // Show the goal bubble only once we know there is no earlier history (i.e.
  // the oldest page has been loaded).  This prevents the bubble from
  // disappearing or flickering when a session has more than one page of events.
  const showGoal = Boolean(goalText) && loadedInitialTranscript && reachedStart && (!lastClearAt(earlierEvents) || showBeforeClear);

  // Reasoning paragraphs from the current stream (streamed chunks joined as sent)
  const agentThoughts = collectThoughtParagraphs(events);

  // Determine activity state (Kiro-chat style: Thinking → tool rows → Working → text)
  const { isThinking: streamThinking, startTime: streamThinkingStart, label: streamLabel } =
    computeThinkingMeta(displayEvents);

  // A just-sent message shows "Thinking…" until the stream reports any activity
  // newer than the send. After that, the stream decides (tool rows have their own
  // spinners, so no extra indicator is shown while a tool runs).
  const pendingActive = pendingMessages.find((m) => m.status === 'sending' || m.status === 'sent');
  const lastStreamAt = displayEvents.length
    ? new Date(displayEvents[displayEvents.length - 1].created_at || 0).getTime()
    : 0;
  const pendingAwaitingActivity = Boolean(pendingActive) && lastStreamAt < (pendingActive.sentAt ?? 0);
  const isThinking = active ? pendingAwaitingActivity || streamThinking
    : pendingAwaitingActivity && pendingActive?.status === 'sending';
  const thinkingLabel = pendingAwaitingActivity ? 'Thinking…' : (streamLabel ?? 'Thinking…');

  // Start time for the indicator's elapsed counter
  const thinkingStartTime = pendingAwaitingActivity
    ? (pendingActive.sentAt ?? Date.now())
    : streamThinkingStart;

  // Dedup: skip human events from the stream that match a pending message
  // (the pending bubble is already visible)
  const pendingTextsMap = {};
  for (const m of pendingMessages) {
    if (m.status !== 'error') {
      pendingTextsMap[m.text] = (pendingTextsMap[m.text] || 0) + 1;
    }
  }
  const dedupedAll = displayEvents.filter((e) => {
    if (e.type !== 'human') return true;
    const text = e.payload?.text || e.payload?.body || e.payload?.message || '';
    if (pendingTextsMap[text] > 0) {
      pendingTextsMap[text]--;
      return false; // suppress — pending bubble is already shown
    }
    return true;
  });

  // Only the latest failure matters: an older "run failed" (for example "Kiro sign-in expired") is no longer
  // true once a later turn has run, so it is not shown again in the history.
  const isTerminal = (e) => e.type === 'run-complete' || e.type === 'run-failed';
  const lastTerminal = [...displayEarlierEventsAll, ...dedupedAll].filter(isTerminal).pop() ?? null;
  const dropStaleFailure = (e) => !(e.type === 'run-failed' && lastTerminal && e !== lastTerminal);
  // What became of each approval request (answered, expired, or its turn ended), from everything loaded so far.
  // Everything loaded so far, oldest first: the agents view reads each agent's own messages from it.
  const allEvents = React.useMemo(() => [...earlierEvents, ...events], [earlierEvents, events]);
  // Execution View: every tool call of the session, paired with its result, oldest first.
  const executionEvents = React.useMemo(
    () => (view === 'execution' || onTelemetry ? pairToolEvents(dropRoutineStatus(allEvents)) : null),
    [view, allEvents, onTelemetry],
  );
  const approvalState = React.useMemo(
    () => approvalStates([...earlierEvents, ...events], runId),
    [earlierEvents, events, runId],
  );
  useEffect(() => {
    if (!onTelemetry) return;
    const pendingApproval = (executionEvents || []).some((event) => event.type === 'approval-request'
      && !approvalState.resolutions.has(String(event.payload?.inputId || event.payload?.id || event.id))
      && !approvalState.endedRuns.has(String(event.run_id || runId)));
    onTelemetry({ events: executionEvents || [], summary: summarizeExecution(executionEvents || []), connected, pendingApproval, loaded: loadedInitialTranscript, error });
  }, [executionEvents, connected, loadedInitialTranscript, error, approvalState, runId, onTelemetry]);

  // A message typed while the agent works, a /command's answer or an engine switch made during or after the current
  // run sits at its place in time within that run, not among the earlier history above it.
  const placed = placeRunNotes(displayEarlierEventsAll, dedupedAll);
  const allEarlier = placed.earlier.filter(dropStaleFailure);
  const allCurrent = placed.current.filter(dropStaleFailure);
  // After /clear the chat starts again: what came before is hidden until asked for.
  const clearAt = lastClearAt([...allEarlier, ...allCurrent]);
  const cleared = Boolean(clearAt) && !showBeforeClear;
  const displayEarlierEvents = cleared ? afterClear(allEarlier, clearAt) : allEarlier;
  const dedupedDisplayEvents = cleared ? afterClear(allCurrent, clearAt) : allCurrent;
  // Runs of tool calls fold into one row and task-list updates become plan cards; only the newest plan is open.
  const groupedEarlier = groupToolRuns(displayEarlierEvents, { active: false });
  const groupedCurrent = groupToolRuns(dedupedDisplayEvents, { active });
  const planOpenId = lastPlanId(groupedCurrent) ?? lastPlanId(groupedEarlier);
  const hiddenByClear = cleared
    ? [...allEarlier, ...allCurrent].filter((e) => !(String(e.created_at || '') >= clearAt) && (e.type === 'human' || e.type === 'assistant-text')).length
    : 0;

  // ── New-run handling: when runId changes, persist current events ─────────

  const prevRunIdRef = useRef(runId);
  useEffect(() => {
    const prevRunId = prevRunIdRef.current;
    prevRunIdRef.current = runId;

    if (prevRunId && prevRunId !== runId) {
      // 1. Merge the completed run's full stream events into earlierEvents so they
      //    survive the stream reset that follows.
      if (latestEventsRef.current.length > 0) {
        const toSave = latestEventsRef.current;
        setEarlierEvents((prev) => mergeEventLists(prev, toSave));
      }

      // 2. Re-fetch the newest transcript page to pick up any new
      //    p6_workflow_events entries (e.g. a human follow-up that triggered
      //    this new run).  mergeEventLists deduplicates by src+id, so there
      //    will be no duplicates with events already in earlierEvents.
      if (workflowId && projectId) {
        api.get(
          `/api/projects/${projectId}/workflows/${workflowId}/transcript?limit=50`,
        ).then((data) => {
          // Only take workflow events (src 'w': human follow-ups, commands).
          // Run events are already covered by the saved stream copy above, and
          // the transcript coalesces streamed text into one event keyed by the
          // first chunk's id, so merging it with per-chunk stream events would
          // duplicate the previous answer.
          const normalised = (data.events ?? [])
            .filter((e) => e.src === 'w')
            .map(normaliseTranscriptEvent)
            .reverse();
          if (normalised.length > 0) {
            setEarlierEvents((prev) => mergeEventLists(prev, normalised));
          }
        }).catch(() => {}); // non-critical: transcript is a best-effort overlay
      }
    }

    // Reset browser-notification tracker for the new run
    notifiedBrowserEventsRef.current = new Set();
  // workflowId and projectId are stable for the lifetime of this component
  // mount.  runId is the only value that triggers a meaningful re-run.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [runId, workflowId, projectId]);

  // ── Browser events: notify parent ────────────────────────────────────────

  useEffect(() => {
    if (!onBrowserEvent) return;
    for (const ev of events) {
      if (ev.type !== 'browser-navigate' && ev.type !== 'browser-screenshot') continue;
      const key = ev.id ?? `${ev.type}-${ev.created_at}`;
      if (notifiedBrowserEventsRef.current.has(key)) continue;
      notifiedBrowserEventsRef.current.add(key);
      onBrowserEvent(ev);
    }
  }, [events, onBrowserEvent]);

  // ── Pending message deduplication: remove once human event confirms send ─

  // Saved human messages already used to confirm a pending bubble (so two identical messages sent
  // one after another are each matched to their own saved copy).
  const usedConfirmationsRef = useRef(/** @type {Set<string>} */ (new Set()));

  useEffect(() => {
    if (!onRemovePending || !pendingMessages.length) return;
    const active = pendingMessages.filter(
      (m) => m.status !== 'error' && !matchedPendingRef.current.has(m.clientId),
    );
    if (!active.length) return;

    const matchesMessage = (msg, ev) => {
      if (msg.text !== (ev.payload?.text || ev.payload?.body || ev.payload?.message || '')) return false;
      const files = msg.attachments || [];
      return files.length === (ev.attachments?.length || 0) &&
        files.every((file, i) => file.name === ev.attachments[i].name && file.size === ev.attachments[i].size);
    };

    for (const ev of events) {
      if (ev.type !== 'human') continue;
      const match = active.find((m) => matchesMessage(m, ev) && !matchedPendingRef.current.has(m.clientId));
      if (match) {
        matchedPendingRef.current.add(match.clientId);
        onRemovePending(match.clientId);
      }
    }

    // The saved copy of the message arrives through the transcript, not the run stream.
    for (const ev of earlierEvents) {
      if (ev.type !== 'human') continue;
      const key = `${ev.src ?? ''}:${ev.id ?? ''}`;
      if (usedConfirmationsRef.current.has(key)) continue;
      const savedAt = new Date(ev.created_at || 0).getTime();
      const match = active.find(
        (m) => matchesMessage(m, ev)
          && !matchedPendingRef.current.has(m.clientId)
          && savedAt >= (m.sentAt ?? 0) - 120_000,
      );
      if (match) {
        usedConfirmationsRef.current.add(key);
        matchedPendingRef.current.add(match.clientId);
        onRemovePending(match.clientId);
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [events, earlierEvents, pendingMessages]);

  // While a message the server accepted is still waiting to be confirmed, look for its saved copy.
  // Only the user's own messages are merged in, so agent replies already shown are not duplicated.
  const waitingKey = pendingMessages
    .filter((m) => m.status === 'sent' && !matchedPendingRef.current.has(m.clientId))
    .map((m) => m.clientId)
    .join(',');

  useEffect(() => {
    if (!waitingKey || !workflowId || !projectId) return undefined;
    let cancelled = false;
    let tries = 0;
    let timer = null;
    const tick = async () => {
      if (cancelled) return;
      tries += 1;
      try {
        const data = await api.get(`/api/projects/${projectId}/workflows/${workflowId}/transcript?limit=50`);
        if (cancelled) return;
        const saved = (data.events ?? [])
          .map(normaliseTranscriptEvent)
          .filter((e) => e.src === 'w' && e.type === 'human');
        if (saved.length) {
          setEarlierEvents((prev) => {
            const have = new Set(prev.map((e) => `${e.src ?? ''}:${e.id ?? ''}`));
            const add = saved.filter((e) => !have.has(`${e.src ?? ''}:${e.id ?? ''}`));
            if (!add.length) return prev;
            return [...prev, ...add].sort(
              (a, b) => new Date(a.created_at || 0).getTime() - new Date(b.created_at || 0).getTime(),
            );
          });
        }
      } catch { /* the transcript is non-critical; try again */ }
      if (!cancelled && tries < 15) timer = setTimeout(tick, 2000);
    };
    timer = setTimeout(tick, 400);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [waitingKey, workflowId, projectId]);

  // A /command was just answered by the portal: pull in its saved answer.
  useEffect(() => {
    if (!refreshKey || !workflowId || !projectId) return undefined;
    let cancelled = false;
    (async () => {
      try {
        const data = await api.get(`/api/projects/${projectId}/workflows/${workflowId}/transcript?limit=20`);
        if (cancelled) return;
        const saved = (data.events ?? [])
          .map(normaliseTranscriptEvent)
          .filter((e) => e.src === 'w' && (e.type === 'command-result' || e.type === 'human' || e.type === 'session-upload' || e.type === 'engine-switch'));
        setEarlierEvents((prev) => mergeEventLists(prev, saved.reverse()));
      } catch { /* non-critical */ }
    })();
    return () => { cancelled = true; };
  }, [refreshKey, workflowId, projectId]);

  // ── Transcript loading ────────────────────────────────────────────────────

  useEffect(() => {
    if (!workflowId || !projectId) return;
    setLoadedInitialTranscript(true);

    // Server max is 200 raw events per page, but consecutive streamed
    // assistant-text chunks are coalesced server-side, so each page typically
    // covers many turns.  We auto-load up to MAX_AUTO_PAGES pages so the full
    // history is visible without the user having to click "Load earlier turns".
    // Beyond this cap the "Load earlier" button lets them go further.
    const PAGE_LIMIT = 200;
    const MAX_AUTO_PAGES = 20;

    let cancelled = false;

    (async () => {
      try {
        let accEvents = [];
        let cursor = null;
        let fetchedPages = 0;

        while (fetchedPages < MAX_AUTO_PAGES) {
          const url =
            `/api/projects/${projectId}/workflows/${workflowId}/transcript?limit=${PAGE_LIMIT}` +
            (cursor ? `&cursor=${encodeURIComponent(cursor)}` : '');

          // eslint-disable-next-line no-await-in-loop
          const data = await api.get(url);
          if (cancelled) return;

          fetchedPages++;

          // Server returns newest-first; reverse each page to oldest-first before
          // prepending to the accumulator (which already holds newer events).
          const normalised = (data.events ?? []).map(normaliseTranscriptEvent).reverse();
          accEvents = [...normalised, ...accEvents];
          cursor = data.nextCursor ?? null;

          if (!cursor) {
            // Reached the very beginning of the session — goal bubble can show.
            setReachedStart(true);
            break;
          }
        }

        if (!cancelled && accEvents.length > 0) {
          setEarlierEvents(accEvents);
          setNextCursor(cursor);
        } else if (!cancelled && accEvents.length === 0) {
          // Empty session (no events yet): still mark start reached so the
          // goal bubble shows immediately.
          setReachedStart(true);
        }
      } catch { /* ignore — transcript is non-critical */ }
    })();

    return () => { cancelled = true; };
  // runId is intentionally NOT in deps: this effect runs once per session mount.
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [workflowId, projectId]);

  const loadEarlier = async () => {
    if (!nextCursor || loadingEarlier) return;
    setLoadingEarlier(true);
    const el          = scrollRef.current;
    const scrollBottom = el ? el.scrollHeight - el.scrollTop : 0;
    try {
      const data = await api.get(
        `/api/projects/${projectId}/workflows/${workflowId}/transcript?limit=200&cursor=${encodeURIComponent(nextCursor)}`,
      );
      setEarlierEvents((prev) => mergeEventLists(
        (data.events ?? []).map(normaliseTranscriptEvent).reverse(),
        prev,
      ));
      const newCursor = data.nextCursor ?? null;
      setNextCursor(newCursor);
      if (!newCursor) {
        // Reached the very beginning — show the goal bubble.
        setReachedStart(true);
      }
      if (el) {
        requestAnimationFrame(() => { el.scrollTop = el.scrollHeight - scrollBottom; });
      }
    } catch { /* ignore */ }
    finally { setLoadingEarlier(false); }
  };

  // ── Auto-scroll ───────────────────────────────────────────────────────────

  useEffect(() => {
    if (!autoScroll) return;
    const el = scrollRef.current;
    if (el) el.scrollTop = el.scrollHeight;
  }, [events, pendingMessages, isThinking, autoScroll]);

  const onScroll = useCallback(() => {
    const el = scrollRef.current;
    if (!el) return;
    const atBottom = el.scrollHeight - el.scrollTop - el.clientHeight < 40;
    if (!atBottom && !userScrolled.current) {
      userScrolled.current = true;
      setAutoScroll(false);
    } else if (atBottom) {
      userScrolled.current = false;
      setAutoScroll(true);
    }
  }, []);

  // ── Empty / error states ──────────────────────────────────────────────────

  if (!runId && !pendingMessages.length && !earlierEvents.length) {
    return (
      <div className="ws-placeholder" style={{ flex: 1 }}>
        <div className="ws-placeholder-icon">
          <Icon name="play" size={48} />
        </div>
        <p>Start a run to see live output</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="error-note" style={{ margin: 16 }} role="alert">
        {error}
      </div>
    );
  }

  return (
    <WorkspaceFileContext.Provider value={onOpenWorkspaceFile}>
    <ApprovalStateContext.Provider value={approvalState}>
    <div
      className="live-panel"
      style={{ flex: 1, display: 'flex', flexDirection: 'column', position: 'relative', overflow: 'hidden' }}
    >
      {/* Live graph of the agents working in this session (hidden until there are some) */}
      {workflowId && <SessionFlowStrip workflowId={workflowId} projectId={projectId} />}
      {workflowId && <SessionAgentsStrip workflowId={workflowId} projectId={projectId} workflow={workflow} events={allEvents} />}

      {/* Connection indicator */}
      {runId && (
        <div
          className="live-connection-status"
          style={{
            padding: '4px 12px',
            fontSize: '0.75rem',
            borderBottom: '1px solid var(--line-2)',
            color: 'var(--ink-3)',
            display: 'flex',
            alignItems: 'center',
            gap: 6,
            flexShrink: 0,
          }}
        >
          <span
            className={`dot ${active && connected ? 'dot-running' : 'dot-stopped'}`}
            style={{ width: 6, height: 6 }}
            aria-hidden="true"
          />
          {active ? (connected ? 'Live' : 'Connecting…') : (sessionStatusPill(workflow)?.label || 'History')}
        </div>
      )}

      {/* Execution View: the same session, as a task list, tool counts and a timeline (the conversation stays mounted, hidden) */}
      {view === 'execution' && executionEvents && (
        <div className="exe-scroll">
          <SessionExecution
            events={executionEvents}
            running={active}
            status={workflow?.status}
            planMode={Boolean(workflow?.plan_mode)}
            onOpenFile={onOpenWorkspaceFile ? (path) => onOpenWorkspaceFile(path) : undefined}
          />
        </div>
      )}

      {/* Event stream */}
      <div
        ref={scrollRef}
        className="live-scroll"
        onScroll={onScroll}
        style={{ flex: 1, overflowY: 'auto', padding: '8px 0', display: view === 'execution' ? 'none' : undefined }}
        role="log"
        aria-live="polite"
        aria-label="Agent conversation"
        aria-atomic="false"
        aria-relevant="additions"
      >
        {/* After /clear: what came before is hidden */}
        {cleared && hiddenByClear > 0 && (
          <div className="ide-load-more">
            <button type="button" className="btn btn-sm btn-ghost" onClick={() => setShowBeforeClear(true)}>
              <Icon name="chevron-up" size={13} />
              Show {hiddenByClear} earlier message{hiddenByClear === 1 ? '' : 's'} (before /clear)
            </button>
          </div>
        )}

        {/* Load earlier turns */}
        {nextCursor && !cleared && (
          <div className="ide-load-more">
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={loadEarlier}
              disabled={loadingEarlier}
              aria-label="Load earlier turns"
            >
              {loadingEarlier
                ? <span className="spinner" style={{ width: 12, height: 12 }} />
                : <Icon name="chevron-up" size={13} />}
              {loadingEarlier ? 'Loading…' : '↑ Load earlier turns'}
            </button>
          </div>
        )}

        {/* Opening message (session goal) */}
        {showGoal && (
          <div className="live-event live-human-message" role="log" aria-label="User message">
            <div className="live-user-bubble">{goalText}</div>
          </div>
        )}

        {/* Earlier (paged transcript) events */}
        {groupedEarlier.map((e, i) => {
          const key           = e.id ?? `earlier-${i}`;
          const isTerminal    = e.type === 'run-complete' || e.type === 'run-failed';
          const eventRunId    = e.run_id ?? null;
          const runFiles      = isTerminal && eventRunId
            ? outputFiles.filter((f) => f.run_id === eventRunId)
            : [];
          return (
            <React.Fragment key={key}>
              <RunEvent
                event={e}
                workflowId={workflowId}
                projectId={projectId}
                runId={e.run_id ?? runId}
                agentName={agentName}
                outputFiles={outputFiles}
                vaultFolder={vaultFolder}
                onResolved={undefined}
                planOpenId={planOpenId}
              />
              {runFiles.length > 0 && (
                <RunOutputsCard
                  files={runFiles}
                  workflowId={workflowId}
                  projectId={projectId}
                  vaultFolder={vaultFolder}
                  onPreview={(f, fs) => setChatPreviewFile({ file: f, files: fs })}
                />
              )}
            </React.Fragment>
          );
        })}

        {/* Waiting state — stream connected but nothing yet */}
        {active && events.length === 0 && connected && earlierEvents.length === 0 && !pendingMessages.length && (
          <div className="ws-placeholder" style={{ padding: '32px 16px', color: 'var(--ink-3)' }}>
            <div className="spinner" style={{ width: 20, height: 20 }} aria-label="Waiting for agent output…" />
            <p style={{ marginTop: 8 }}>Waiting for agent output…</p>
          </div>
        )}

        {/* Current run events (deduped against pending messages), with the chat notes made during or after it */}
        {groupedCurrent.map((e, i) => {
          // A note is a workflow event: its id can equal a run event's.
          const key        = `${e.src ?? 'r'}:${e.id ?? i}`;
          const isTerminal = e.type === 'run-complete' || e.type === 'run-failed';
          const runFiles   = isTerminal && runId
            ? outputFiles.filter((f) => f.run_id === runId)
            : [];
          return (
            <React.Fragment key={key}>
              <RunEvent
                event={e}
                workflowId={workflowId}
                projectId={projectId}
                runId={runId}
                agentName={agentName}
                outputFiles={outputFiles}
                vaultFolder={vaultFolder}
                onResolved={undefined}
                planOpenId={planOpenId}
              />
              {runFiles.length > 0 && (
                <RunOutputsCard
                  files={runFiles}
                  workflowId={workflowId}
                  projectId={projectId}
                  vaultFolder={vaultFolder}
                  onPreview={(f, fs) => setChatPreviewFile({ file: f, files: fs })}
                />
              )}
            </React.Fragment>
          );
        })}

        {/* Pull request cards: latest pull-request event per repository */}
        <PullRequestCards events={[...earlierEvents, ...events]} workflowId={workflowId} projectId={projectId} />

        {/* Pending (optimistic) user messages */}
        {pendingMessages.map((msg) => (
          <PendingMessageBubble
            key={msg.clientId}
            msg={msg}
            onRetry={onRetryPending ?? (() => {})}
          />
        ))}

        {/* Thinking indicator */}
        {isThinking && (
          <ThinkingIndicator
            startTime={thinkingStartTime}
            thoughts={agentThoughts}
            agentName={agentName}
            label={thinkingLabel}
          />
        )}
      </div>

      {/* Running cost overlay */}
      <CostPill events={events} />

      {/* Resume auto-scroll button */}
      {!autoScroll && (
        <button
          type="button"
          className="btn btn-sm"
          onClick={() => {
            setAutoScroll(true);
            userScrolled.current = false;
            const el = scrollRef.current;
            if (el) el.scrollTop = el.scrollHeight;
          }}
          style={{
            position: 'absolute',
            bottom: 12,
            left: '50%',
            transform: 'translateX(-50%)',
            zIndex: 2,
          }}
          aria-label="Scroll to latest output"
        >
          <Icon name="chevronDown" size={14} />
          Jump to latest
        </button>
      )}

      {/* Preview dialog — opened from RunOutputsCard file rows */}
      {chatPreviewFile && (
        <OutputFilePreview
          key={chatPreviewFile.file.id}
          file={chatPreviewFile.file}
          files={chatPreviewFile.files}
          projectId={projectId}
          vaultFolder={vaultFolder}
          onClose={() => setChatPreviewFile(null)}
        />
      )}
    </div>
    </ApprovalStateContext.Provider>
    </WorkspaceFileContext.Provider>
  );
}
