/**
 * Client-side SSE subscriptions.
 *
 * subscribeProject(projectId, onEvent) — project-scoped SSE stream.
 * subscribeGlobal(onEvent)             — portal-level SSE stream (no project).
 *
 * Both return an unsubscribe function that closes the connection.
 */

import { realtimeAvailable, subscribeChannel } from './realtime.js';

/**
 * One EventSource per URL, shared by every subscriber on the page and by every tab of the portal.
 *
 * The local portal is served over HTTP/1.1, where a browser allows only six open connections to one host across all
 * its tabs. The session page alone used to open a separate project stream for the page, the cat, the flow strip and
 * the agents list; with the global stream and the run stream that used up every connection, so plain requests such as
 * the file explorer's never got sent and spun forever. Sharing the stream keeps it to one connection per channel.
 *
 * Across tabs the same holds: with the same session open in three tabs, each tab's global, project and run streams
 * took nine connections, so the second and third tab never loaded their files. Where the browser has Web Locks and
 * BroadcastChannel, one tab (the one holding the lock named after the URL) keeps the EventSource open and passes every
 * frame to the other tabs over a BroadcastChannel. When that tab closes or stops listening, the lock passes to the next
 * tab that is waiting for it, which opens the stream in turn.
 *
 * @typedef {{
 *   listeners: Set<(event: Record<string, unknown>) => void>,
 *   es: EventSource | null,
 *   retryTimer: ReturnType<typeof setTimeout> | null,
 *   channel: BroadcastChannel | null,
 *   abort: AbortController | null,
 *   release: (() => void) | null,
 * }} SharedEntry
 * @type {Map<string, SharedEntry>}
 */
const shared = new Map();

/** True where tabs can share one stream: Web Locks elect the tab that connects, BroadcastChannel carries the frames. */
function canShareAcrossTabs() {
  return typeof BroadcastChannel === 'function'
    && typeof navigator !== 'undefined'
    && !!navigator.locks
    && typeof navigator.locks.request === 'function';
}

/** @param {SharedEntry} entry @param {Record<string, unknown>} data */
function dispatch(entry, data) {
  for (const listener of [...entry.listeners]) {
    try {
      listener(data);
    } catch (err) {
      console.error('[events] listener failed', err);
    }
  }
}

/** @param {string} url */
function connectShared(url) {
  const entry = shared.get(url);
  if (!entry) return;
  const es = new EventSource(url, { withCredentials: true });
  entry.es = es;

  es.onmessage = (e) => {
    let data;
    try {
      data = JSON.parse(e.data);
    } catch {
      return; // ignore malformed frames
    }
    if (entry.channel) {
      try { entry.channel.postMessage(data); } catch { /* the other tabs miss this frame; this tab still gets it */ }
    }
    dispatch(entry, data);
  };

  es.onerror = () => {
    es.close();
    if (entry.es === es) entry.es = null;
    if (shared.get(url) === entry) entry.retryTimer = setTimeout(() => connectShared(url), 3000);
  };
}

/**
 * Open the stream for a new entry: straight away in a browser without Web Locks, otherwise once this tab holds the
 * stream's lock (at once when no other tab has it). Until then the frames come from the tab that holds it.
 *
 * @param {string} url
 * @param {SharedEntry} entry
 */
function start(url, entry) {
  if (!canShareAcrossTabs()) {
    connectShared(url);
    return;
  }
  const name = `portal-sse:${url}`;
  entry.channel = new BroadcastChannel(name);
  entry.channel.onmessage = (m) => {
    // Frames from the tab that holds the stream; this tab has none of its own until it takes the lock over.
    if (!entry.es && m && m.data && typeof m.data === 'object') dispatch(entry, m.data);
  };
  entry.abort = new AbortController();
  navigator.locks.request(name, { signal: entry.abort.signal }, () => {
    if (shared.get(url) !== entry) return undefined;
    connectShared(url);
    // Hold the lock until this tab stops listening; closing the tab releases it as well.
    return new Promise((resolve) => { entry.release = () => resolve(undefined); });
  }).catch(() => { /* aborted: this tab stopped listening before its turn came */ });
}

/** @param {SharedEntry} entry */
function stop(entry) {
  if (entry.retryTimer) clearTimeout(entry.retryTimer);
  if (entry.es) { entry.es.close(); entry.es = null; }
  if (entry.abort) { entry.abort.abort(); entry.abort = null; }
  if (entry.release) { entry.release(); entry.release = null; }
  if (entry.channel) { entry.channel.close(); entry.channel = null; }
}

/**
 * Subscribe to a Server-Sent Events URL through the shared stream.
 *
 * @param {string} url
 * @param {(event: Record<string, unknown>) => void} onEvent
 * @returns {() => void} unsubscribe
 */
export function subscribeStream(url, onEvent) {
  let entry = shared.get(url);
  if (!entry) {
    entry = { listeners: new Set(), es: null, retryTimer: null, channel: null, abort: null, release: null };
    shared.set(url, entry);
    entry.listeners.add(onEvent);
    start(url, entry);
  } else {
    entry.listeners.add(onEvent);
  }
  const mine = entry;
  let closed = false;

  return function unsubscribe() {
    if (closed) return;
    closed = true;
    mine.listeners.delete(onEvent);
    if (mine.listeners.size > 0 || shared.get(url) !== mine) return;
    shared.delete(url);
    stop(mine);
  };
}

const subscribe = subscribeStream;

/** Number of open shared streams (for tests). */
export function _sharedStreamCount() {
  return shared.size;
}

/**
 * Use AppSync Events when the server has it enabled (cloud portal), otherwise Server-Sent Events.
 *
 * @param {string} channel AppSync channel
 * @param {string} sseUrl  SSE endpoint used when realtime is not enabled
 * @param {(event: Record<string, unknown>) => void} onEvent
 * @returns {() => void} unsubscribe
 */
function subscribeViaRealtimeOrSse(channel, sseUrl, onEvent) {
  let closed = false;
  let unsub = null;
  realtimeAvailable().then((enabled) => {
    if (closed) return;
    unsub = enabled ? subscribeChannel(channel, onEvent) : subscribe(sseUrl, onEvent);
  });
  return function unsubscribe() {
    closed = true;
    if (unsub) { unsub(); unsub = null; }
  };
}

/**
 * Subscribe to the project's SSE channel.
 *
 * @param {string} projectId
 * @param {(event: Record<string, unknown>) => void} onEvent
 * @returns {() => void} unsubscribe function
 */
export function subscribeProject(projectId, onEvent) {
  return subscribeViaRealtimeOrSse(
    `/project/${projectId}`,
    `/api/projects/${encodeURIComponent(projectId)}/events`,
    onEvent,
  );
}

/**
 * Subscribe to the global (portal-level) SSE channel.
 * The server sends events like { type: 'theme.changed', etag } here.
 *
 * @param {(event: Record<string, unknown>) => void} onEvent
 * @returns {() => void} unsubscribe function
 */
export function subscribeGlobal(onEvent) {
  return subscribeViaRealtimeOrSse('/global/portal', '/api/events', onEvent);
}
