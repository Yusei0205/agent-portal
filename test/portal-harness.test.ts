/**
 * The shared portal harness: starts a built portal on a free port with a temp data dir, and talks to its API with the
 * session cookie and the "confirm your password" retry. A tiny stand-in server plays the portal, so no build is needed.
 */
import { describe, it, after } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { startPortal, createApi, freePort } from './ui/portal-harness.ts';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'harness-test-'));
after(() => fs.rmSync(dir, { recursive: true, force: true }));

const stub = path.join(dir, 'stub-portal.mjs');
fs.writeFileSync(stub, `
import http from 'node:http';
let confirms = 0;
http.createServer((req, res) => {
  const json = (code, body, headers = {}) => { res.writeHead(code, { 'content-type': 'application/json', ...headers }); res.end(JSON.stringify(body)); };
  const cookie = req.headers.cookie ?? '';
  if (req.url === '/api/health') return json(200, { ok: true });
  if (req.url === '/api/login') return json(200, { ok: true }, { 'set-cookie': 'sid=abc; Path=/' });
  if (req.url === '/api/auth/confirm') { confirms++; return json(200, { ok: true }, { 'set-cookie': 'reauth=1; Path=/' }); }
  if (req.url === '/api/needs-reauth') return cookie.includes('reauth=1') ? json(200, { done: true }) : json(403, { code: 'reauth_required' });
  if (req.url === '/api/confirm-count') return json(200, { confirms });
  if (req.url === '/api/echo-cookie') return json(200, { cookie });
  json(404, { error: 'nope' });
}).listen(Number(process.env.PORT), '127.0.0.1');
`);
const dying = path.join(dir, 'dying-portal.mjs');
fs.writeFileSync(dying, `process.stderr.write('boom: cannot open the database\\n'); process.exit(3);`);

describe('portal harness', () => {
  it('startPortal resolves when health is ok and stop() ends the process', async () => {
    const portal = await startPortal({ dataDir: path.join(dir, 'd1'), entry: stub, cwd: dir });
    try {
      assert.equal((await fetch(`${portal.base}/api/health`)).status, 200);
      assert.ok(fs.existsSync(path.join(dir, 'd1')), 'the data dir was created');
    } finally { portal.stop(); }
    await assert.rejects(fetch(`${portal.base}/api/health`));
    portal.cleanup();
    assert.equal(fs.existsSync(path.join(dir, 'd1')), false, 'cleanup removes the data dir');
  });

  it("startPortal rejects with the server's stderr when the entry exits early", async () => {
    await assert.rejects(
      startPortal({ dataDir: path.join(dir, 'd2'), entry: dying, cwd: dir }),
      /boom: cannot open the database/,
    );
  });

  it('two portals started together get different ports', async () => {
    const [a, b] = await Promise.all([
      startPortal({ dataDir: path.join(dir, 'a'), entry: stub, cwd: dir }),
      startPortal({ dataDir: path.join(dir, 'b'), entry: stub, cwd: dir }),
    ]);
    try { assert.notEqual(a.port, b.port); } finally { a.stop(); b.stop(); }
  });

  it('freePort returns a port nothing listens on', async () => {
    const port = await freePort();
    assert.ok(port >= 1024 && port <= 65535);
    await assert.rejects(fetch(`http://127.0.0.1:${port}/`));
  });

  it('api.post confirms the password once on reauth_required and keeps both cookies', async () => {
    const portal = await startPortal({ dataDir: path.join(dir, 'd3'), entry: stub, cwd: dir });
    try {
      const api = createApi(portal.base, 'pw');
      await api.post('/api/login', {});
      assert.equal(api.cookie(), 'sid=abc');
      assert.deepEqual(await api.post('/api/needs-reauth', {}), { done: true });
      assert.match(api.cookie(), /sid=abc/);
      assert.match(api.cookie(), /reauth=1/);
      assert.deepEqual(await api.get('/api/confirm-count'), { confirms: 1 });
      assert.match((await api.get('/api/echo-cookie')).cookie, /sid=abc; reauth=1/);
    } finally { portal.stop(); }
  });
});
