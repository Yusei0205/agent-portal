/**
 * Live updates on the local portal (web/src/lib/events.js) share one EventSource per stream.
 *
 * The local portal speaks HTTP/1.1, where the browser keeps at most six connections to one host across all tabs. The
 * session page used to open a project stream per component (page, cat, flow strip, agents), which with the global and
 * run streams used every connection, so the file explorer's request was never sent and spun forever.
 */

import { describe, it, beforeEach, afterEach, mock } from 'node:test';
import assert from 'node:assert/strict';

class FakeEventSource {
  static all: FakeEventSource[] = [];
  closed = false;
  onmessage: ((e: { data: string }) => void) | null = null;
  onerror: (() => void) | null = null;
  constructor(public url: string) { FakeEventSource.all.push(this); }
  close(): void { this.closed = true; }
  emit(data: unknown): void { this.onmessage?.({ data: JSON.stringify(data) }); }
  get open(): boolean { return !this.closed; }
}

const flush = async (): Promise<void> => { for (let i = 0; i < 5; i += 1) await new Promise((r) => setImmediate(r)); };
let seq = 0;

type Events = {
  subscribeProject: (id: string, fn: (e: any) => void) => () => void;
  subscribeGlobal: (fn: (e: any) => void) => () => void;
  _sharedStreamCount: () => number;
};

async function freshModule(): Promise<Events> {
  seq += 1;
  // @ts-ignore a plain JavaScript module (no declaration file); the query string gives each test its own state
  return import(`../web/src/lib/events.js?case=${seq}`);
}

describe('shared live-update streams', () => {
  const saved = { fetch: globalThis.fetch, es: (globalThis as any).EventSource, nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator') };

  beforeEach(() => {
    FakeEventSource.all = [];
    // These tests cover one tab: no Web Locks, so each page opens its own streams (Node 24 has navigator.locks).
    Object.defineProperty(globalThis, 'navigator', { value: {}, configurable: true, writable: true });
    (globalThis as any).EventSource = FakeEventSource;
    // The local portal has no AppSync, so the page falls back to Server-Sent Events.
    globalThis.fetch = (async () => ({ ok: true, json: async () => ({ enabled: false }) })) as any;
  });

  afterEach(() => {
    mock.timers.reset();
    globalThis.fetch = saved.fetch;
    (globalThis as any).EventSource = saved.es;
    if (saved.nav) Object.defineProperty(globalThis, 'navigator', saved.nav);
  });

  it('opens one connection for many subscribers to the same project and fans events out to all of them', async () => {
    const ev = await freshModule();
    const got: string[] = [];
    const offs = ['page', 'cat', 'flow', 'agents'].map((name) => ev.subscribeProject('p1', (e) => got.push(`${name}:${e.type}`)));
    ev.subscribeGlobal(() => undefined);
    await flush();

    const open = FakeEventSource.all.filter((s) => s.open);
    assert.equal(open.length, 2, 'one project stream and one global stream');
    const project = open.find((s) => s.url.includes('/projects/p1/events'))!;
    project.emit({ type: 'workflow.updated' });
    assert.deepEqual(got.sort(), ['agents:workflow.updated', 'cat:workflow.updated', 'flow:workflow.updated', 'page:workflow.updated']);

    offs[0]();
    offs[1]();
    offs[2]();
    assert.equal(project.closed, false, 'still open while one subscriber is left');
    offs[3]();
    assert.equal(project.closed, true, 'closed once the last subscriber leaves');
    assert.equal(ev._sharedStreamCount(), 1);
  });

  it('reconnects the shared stream after an error and keeps delivering to every subscriber', async () => {
    mock.timers.enable({ apis: ['setTimeout'] });
    const ev = await freshModule();
    const got: number[] = [];
    ev.subscribeProject('p2', () => got.push(1));
    ev.subscribeProject('p2', () => got.push(2));
    await flush();
    assert.equal(FakeEventSource.all.length, 1);

    FakeEventSource.all[0].onerror?.();
    assert.equal(FakeEventSource.all[0].closed, true);
    mock.timers.tick(3000);
    assert.equal(FakeEventSource.all.length, 2);
    FakeEventSource.all[1].emit({ type: 'x' });
    assert.deepEqual(got.sort(), [1, 2]);
  });

  it('one failing listener does not stop the others', async () => {
    const ev = await freshModule();
    const got: string[] = [];
    ev.subscribeProject('p3', () => { throw new Error('boom'); });
    ev.subscribeProject('p3', (e) => got.push(e.type));
    await flush();
    const errors = mock.method(console, 'error', () => undefined);
    FakeEventSource.all[0].emit({ type: 'ok' });
    errors.mock.restore();
    assert.deepEqual(got, ['ok']);
  });
});

/** Web Locks as the browser grants them: one holder per name, the next waiting request gets the lock when it is released. */
class FakeLocks {
  queues = new Map<string, Array<{ cb: () => unknown; resolve: (v: unknown) => void; reject: (e: unknown) => void }>>();
  held = new Set<string>();
  request(name: string, opts: { signal?: AbortSignal }, cb: () => unknown): Promise<unknown> {
    return new Promise((resolve, reject) => {
      const item = { cb, resolve, reject };
      const q = this.queues.get(name) ?? [];
      this.queues.set(name, q);
      q.push(item);
      opts.signal?.addEventListener('abort', () => {
        const i = q.indexOf(item);
        if (i >= 0) { q.splice(i, 1); reject(new Error('AbortError')); }
      });
      this.next(name);
    });
  }
  next(name: string): void {
    if (this.held.has(name)) return;
    const item = this.queues.get(name)?.shift();
    if (!item) return;
    this.held.add(name);
    Promise.resolve(item.cb()).then((v) => {
      this.held.delete(name);
      item.resolve(v);
      this.next(name);
    });
  }
}

/** BroadcastChannel between "tabs" of one test: every other open channel with the same name gets the message. */
class FakeBroadcastChannel {
  static all: FakeBroadcastChannel[] = [];
  onmessage: ((m: { data: unknown }) => void) | null = null;
  closed = false;
  constructor(public name: string) { FakeBroadcastChannel.all.push(this); }
  postMessage(data: unknown): void {
    for (const c of FakeBroadcastChannel.all) {
      if (c !== this && !c.closed && c.name === this.name) c.onmessage?.({ data: structuredClone(data) });
    }
  }
  close(): void { this.closed = true; }
}

describe('live-update streams shared across tabs', () => {
  const saved = {
    fetch: globalThis.fetch,
    es: (globalThis as any).EventSource,
    bc: (globalThis as any).BroadcastChannel,
    nav: Object.getOwnPropertyDescriptor(globalThis, 'navigator'),
  };

  beforeEach(() => {
    FakeEventSource.all = [];
    FakeBroadcastChannel.all = [];
    (globalThis as any).EventSource = FakeEventSource;
    (globalThis as any).BroadcastChannel = FakeBroadcastChannel;
    Object.defineProperty(globalThis, 'navigator', { value: { locks: new FakeLocks() }, configurable: true, writable: true });
    globalThis.fetch = (async () => ({ ok: true, json: async () => ({ enabled: false }) })) as any;
  });

  afterEach(() => {
    globalThis.fetch = saved.fetch;
    (globalThis as any).EventSource = saved.es;
    (globalThis as any).BroadcastChannel = saved.bc;
    if (saved.nav) Object.defineProperty(globalThis, 'navigator', saved.nav);
  });

  it('three tabs on the same session hold one connection per stream, and every tab gets the events', async () => {
    // Each fresh module is one tab: its own page state, the same browser (locks and channels).
    const tabs = [await freshModule(), await freshModule(), await freshModule()];
    const got: string[][] = [[], [], []];
    const offs = tabs.map((tab, i) => [
      tab.subscribeProject('s1', (e) => got[i].push(`project:${e.type}`)),
      tab.subscribeGlobal((e) => got[i].push(`global:${e.type}`)),
    ]);
    await flush();

    const open = FakeEventSource.all.filter((s) => s.open);
    assert.equal(open.length, 2, `one project and one global stream for all three tabs, got ${open.map((s) => s.url).join(', ')}`);
    open.find((s) => s.url.includes('/projects/s1/events'))!.emit({ type: 'workflow.updated' });
    open.find((s) => s.url === '/api/events')!.emit({ type: 'theme.changed' });
    for (const g of got) assert.deepEqual(g.sort(), ['global:theme.changed', 'project:workflow.updated']);

    for (const off of offs.flat()) off();
  });

  it('when the tab holding the stream leaves, the next tab opens it and keeps the others updated', async () => {
    const [a, b, c] = [await freshModule(), await freshModule(), await freshModule()];
    const got: string[] = [];
    const offA = a.subscribeProject('s2', () => undefined);
    await flush();
    const offB = b.subscribeProject('s2', (e) => got.push(`b:${e.type}`));
    const offC = c.subscribeProject('s2', (e) => got.push(`c:${e.type}`));
    await flush();
    assert.equal(FakeEventSource.all.length, 1, 'only the first tab connects');

    offA();
    await flush();
    assert.equal(FakeEventSource.all[0].closed, true, 'the first tab closed its stream');
    const live = FakeEventSource.all.filter((s) => s.open);
    assert.equal(live.length, 1, 'one of the other tabs took the stream over');
    live[0].emit({ type: 'after-handover' });
    assert.deepEqual(got.sort(), ['b:after-handover', 'c:after-handover']);

    offB();
    offC();
    await flush();
    assert.equal(FakeEventSource.all.filter((s) => s.open).length, 0, 'no stream left once every tab stopped listening');
  });
});
