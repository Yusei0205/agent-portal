/**
 * useRunStream(runId)
 *
 * Subscribes to GET /api/runs/:id/events (SSE).
 * Replays historical events first (the server sends them on connect),
 * then receives live events as the run progresses.
 *
 * Returns:
 *   events    — array of event objects { id, run_id, type, payload, created_at }
 *   connected — true once the EventSource is open
 *   error     — string | null
 */

import { useEffect, useRef, useState } from 'react';
import { realtimeAvailable, subscribeChannel } from './realtime.js';
import { subscribeStream } from './events.js';
import { insertRunEvent, mergeRunEvents } from './runEventOrder.js';

/**
 * @param {string | null | undefined} runId
 * @returns {{ events: object[], connected: boolean, error: string | null }}
 */
export function useRunStream(runId) {
  const [state, setState] = useState({
    events: [],
    connected: false,
    error: null,
  });

  // The ids of the events already shown, so the replay a stream sends on connect and the history pages are not
  // shown twice.
  const seen = useRef(/** @type {Set<string | number>} */ (new Set()));

  useEffect(() => {
    if (!runId) {
      setState({ events: [], connected: false, error: null });
      return;
    }

    // Reset state on runId change
    seen.current = new Set();
    setState({ events: [], connected: false, error: null });

    const alive = { v: true };
    let unsubRealtime = null;
    let pollTimer = null;
    let onVisible = null;
    let done = false;

    const addEvent = (ev) => {
      if (!alive.v || !ev) return;
      if (ev.type === 'run-complete' || ev.type === 'run-failed') done = true;
      const key = ev.id ?? `${ev.type}-${ev.created_at}`;
      if (ev.id && seen.current.has(key)) return;
      if (ev.id) seen.current.add(key);
      setState((s) => ({ ...s, events: insertRunEvent(s.events, ev) }));
    };

    realtimeAvailable().then(async (enabled) => {
      if (!alive.v) return;
      // The stored events after the last one shown, in pages: a long run has tens of thousands of events, and one
      // request used to return only the first 5000, so a reloaded page stopped part of the way through the run.
      let lastId = 0;
      const loadHistory = async () => {
        for (let page = 0; page < 200 && alive.v; page += 1) {
          const res = await fetch(`/api/runs/${encodeURIComponent(runId)}/events/history?after=${lastId}&limit=2000`, { credentials: 'include' });
          if (!res.ok) return;
          const body = await res.json();
          const events = body.events ?? [];
          if (!events.length) return;
          // One state update per page: a long run is read in many pages of thousands of events.
          const fresh = [];
          for (const ev of events) {
            if (typeof ev.id === 'number' && ev.id > lastId) lastId = ev.id;
            if (ev.type === 'run-complete' || ev.type === 'run-failed') done = true;
            const key = ev.id ?? `${ev.type}-${ev.created_at}`;
            if (ev.id && seen.current.has(key)) continue;
            if (ev.id) seen.current.add(key);
            fresh.push(ev);
          }
          if (fresh.length && alive.v) setState((s) => ({ ...s, events: mergeRunEvents(s.events, fresh) }));
        }
      };

      if (!enabled) {
        // Local portal: the run's stream is shared with the other tabs showing this run (web/src/lib/events.js), so
        // three tabs on one session hold one connection instead of three. The tab that opens the stream gets the
        // stored events replayed on connect; a tab that joins a stream another tab already holds reads them from the
        // history endpoint. Events seen twice are dropped by id.
        unsubRealtime = subscribeStream(`/api/runs/${encodeURIComponent(runId)}/events`, (frame) => {
          // The server wraps each event as { type: 'event', event: {...} }
          if (frame && frame.type === 'event' && frame.event) addEvent(frame.event);
        });
        setState((s) => ({ ...s, connected: true, error: null }));
        try { await loadHistory(); } catch { /* live events still arrive */ }
        return;
      }

      // Cloud portal: subscribe first so nothing is missed, then load the stored history and merge by id.
      const queued = [];
      let historyLoaded = false;
      unsubRealtime = subscribeChannel(`/run/${runId}`, (ev) => {
        if (!historyLoaded) queued.push(ev); else addEvent(ev);
      });
      setState((s) => ({ ...s, connected: true, error: null }));

      try { await loadHistory(); } catch { /* live events still arrive */ }
      historyLoaded = true;
      for (const ev of queued) addEvent(ev);

      // Safety net: the live channel can miss events (a dropped connection, a late subscribe, a token that ran out
      // on a page left open). Until the run reports it has ended, ask for what is new every few seconds: cheap now,
      // since only events after the last one shown come back. Slower after 20 minutes, and never given up on while the
      // page is open and the run is going (a run can last hours). Every ask is a database read, so it backs off with the age of
      // the run (2.5 s, then 5 s after 2 minutes, then 15 s after 20 minutes) and does not ask at all while the tab is hidden:
      // coming back to the tab asks at once.
      const started = Date.now();
      const pollDelay = () => { const age = Date.now() - started; return age > 20 * 60_000 ? 15_000 : age > 2 * 60_000 ? 5000 : 2500; };
      const poll = async () => {
        if (!alive.v || done || Date.now() - started > 6 * 3600_000) return;
        if (!document.hidden) { try { await loadHistory(); } catch { /* try again */ } }
        if (alive.v && !done) pollTimer = setTimeout(poll, pollDelay());
      };
      pollTimer = setTimeout(poll, 2500);
      onVisible = () => {
        if (document.hidden || !alive.v || done) return;
        clearTimeout(pollTimer);
        poll();
      };
      document.addEventListener('visibilitychange', onVisible);
    });

    return () => {
      alive.v = false;
      if (onVisible) document.removeEventListener('visibilitychange', onVisible);
      if (pollTimer) clearTimeout(pollTimer);
      if (unsubRealtime) unsubRealtime();
    };
  }, [runId]);

  return state;
}

export default useRunStream;
