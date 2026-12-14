/**
 * Starts a built portal on a free port with a temporary data directory, and talks to its API.
 * Shared by the UI smoke suite (test/ui/smoke.ts) and the proof recordings (proof/lib.ts).
 */
import * as cp from 'node:child_process';
import * as fs from 'node:fs';
import * as net from 'node:net';

const DEFAULT_SECRET = '0000000000000000000000000000000000000000000000000000000000000001';
const START_TIMEOUT_MS = 15_000;

export interface PortalApi {
  post(path: string, body: unknown): Promise<any>;
  get(path: string): Promise<any>;
  /** The cookie header to send: the session cookie, plus the password-confirmation cookie once one was issued. */
  cookie(): string;
}

export interface PortalOptions {
  dataDir: string;
  port?: number;
  secret?: string;
  /** The server entry, relative to `cwd` (default dist/server.mjs). */
  entry?: string;
  cwd?: string;
}

export interface Portal {
  base: string;
  port: number;
  /** Ends the server process. */
  stop(): void;
  /** Removes the data directory. */
  cleanup(): void;
}

/** A TCP port nothing is listening on right now. */
export function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.on('error', reject);
    srv.listen(0, '127.0.0.1', () => {
      const { port } = srv.address() as net.AddressInfo;
      srv.close(() => resolve(port));
    });
  });
}

async function waitForHealth(base: string, deadline: number, failed: () => string | null): Promise<void> {
  while (Date.now() < deadline) {
    const dead = failed();
    if (dead) throw new Error(dead);
    try {
      if ((await fetch(`${base}/api/health`)).ok) return;
    } catch { /* not up yet */ }
    await new Promise((r) => setTimeout(r, 200));
  }
  throw new Error('Server did not become healthy within timeout');
}

export async function startPortal(o: PortalOptions): Promise<Portal> {
  const port = o.port ?? await freePort();
  const base = `http://127.0.0.1:${port}`;
  fs.rmSync(o.dataDir, { recursive: true, force: true });
  fs.mkdirSync(o.dataDir, { recursive: true });

  const proc = cp.spawn(
    process.execPath,
    ['--disable-warning=ExperimentalWarning', o.entry ?? 'dist/server.mjs'],
    {
      cwd: o.cwd ?? process.cwd(),
      env: { ...process.env, DATA_DIR: o.dataDir, PORTAL_SECRET_KEY: o.secret ?? DEFAULT_SECRET, PORT: String(port), NODE_ENV: 'test' },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  let exitCode: number | null = null;
  let errTail = '';
  proc.stdout?.on('data', () => {});
  proc.stderr?.on('data', (c: Buffer) => { errTail = (errTail + c.toString()).slice(-2000); });
  proc.on('exit', (code) => { exitCode = code ?? -1; });

  const portal: Portal = {
    base, port,
    stop() { try { proc.kill(); } catch { /* already gone */ } },
    cleanup() { try { fs.rmSync(o.dataDir, { recursive: true, force: true }); } catch { /* best effort */ } },
  };
  try {
    await waitForHealth(base, Date.now() + START_TIMEOUT_MS,
      () => (exitCode === null ? null : `Server exited ${exitCode} before ready: ${errTail.trim()}`));
  } catch (err) {
    portal.stop();
    throw err instanceof Error && errTail && !err.message.includes(errTail.trim())
      ? new Error(`${err.message}: ${errTail.trim()}`) : err;
  }
  return portal;
}

/** API calls with the session cookie kept between calls, the way the pages do. */
export function createApi(base: string, adminPassword: string): PortalApi {
  let cookie = '';

  async function send(method: 'GET' | 'POST', urlPath: string, body?: unknown, retried = false): Promise<any> {
    const headers: Record<string, string> = { 'x-requested-with': 'agent-portal' };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (cookie) headers['cookie'] = cookie;
    const res = await fetch(`${base}${urlPath}`, { method, headers, body: body === undefined ? undefined : JSON.stringify(body) });

    // Changes to what the portal trusts ask for the password again; confirm it once and repeat, as the page does.
    if (method === 'POST' && res.status === 403 && !retried && urlPath !== '/api/auth/confirm') {
      const again = await res.clone().json().catch(() => null) as any;
      if (again?.code === 'reauth_required') {
        const confirm = await fetch(`${base}/api/auth/confirm`, {
          method: 'POST',
          headers: { ...headers, 'content-type': 'application/json' },
          body: JSON.stringify({ password: adminPassword }),
        });
        if (!confirm.ok) throw new Error(`POST /api/auth/confirm: HTTP ${confirm.status}`);
        // The confirmation is a second cookie next to the session cookie: keep both.
        const reauth = confirm.headers.get('set-cookie')?.split(';')[0];
        if (reauth) cookie = `${cookie}; ${reauth}`;
        return send(method, urlPath, body, true);
      }
    }

    const ct = res.headers.get('content-type') ?? '';
    const data = ct.includes('application/json') ? await res.json() : await res.text();
    if (!res.ok) {
      const msg = (data && typeof data === 'object' && (data as any).error) || `HTTP ${res.status}`;
      throw new Error(`${method} ${urlPath}: ${msg}`);
    }
    const sc = res.headers.get('set-cookie');
    if (method === 'POST' && sc) cookie = sc.split(';')[0];
    return data;
  }

  return {
    post: (p, b) => send('POST', p, b),
    get: (p) => send('GET', p),
    cookie: () => cookie,
  };
}
