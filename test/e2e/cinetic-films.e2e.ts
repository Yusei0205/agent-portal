/// <reference lib="dom" />
// Cinetic films, from test/e2e/briefs/cinetic-films.md. The AI model is a local stand-in reached through the portal's
// LiteLLM gateway setting. Page and route flows use the stand-in renderer (test/fixtures/fake-video-renderer.mjs), so they
// run everywhere. What only a real renderer can show (the MP4, the script checks, pace, voice) is skipped, with the
// reason, where the Python renderer is not installed (PORTAL_VIDEO_PYTHON).
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import http from 'node:http';
import type { AddressInfo } from 'node:net';
import path from 'node:path';
import { after, before, describe, test } from 'node:test';
import { fileURLToPath } from 'node:url';
import zlib from 'node:zlib';
import type { Page } from 'playwright';
import { e2e, type Api, type Portal } from './harness.ts';
import { newProject, open, person, until } from './support.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));

// ── Renderers ────────────────────────────────────────────────────────────────

const REAL_PYTHON = process.env.PORTAL_VIDEO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
const probe = spawnSync(REAL_PYTHON, [path.join(ROOT, 'dist', 'video-render', 'render.py'), 'check'], { encoding: 'utf8', timeout: 60_000 });
let real: { ok?: boolean; freeform?: boolean; cinetic?: boolean; ffmpeg?: string; error?: string; missing?: string[] } = {};
try { real = JSON.parse(probe.stdout.trim().split('\n').pop()!); } catch { real = { error: probe.error?.message ?? probe.stderr.slice(-300) }; }
const noRenderer = !(real.ok && real.freeform && real.cinetic)
  && `the Cinetic renderer is not installed (${real.missing?.join(', ') || real.error || 'free-form or Cinetic packages do not load'})`;

const ENV_KEYS = ['PORTAL_VIDEO_PYTHON', 'PORTAL_VIDEO_RENDERER', 'PORTAL_VIDEO_FAKE_VOICE'];
const originalEnv = Object.fromEntries(ENV_KEYS.map((k) => [k, process.env[k]]));
function useEnv(values: Record<string, string | undefined>) {
  for (const key of ENV_KEYS) {
    const value = key in values ? values[key] : originalEnv[key];
    if (value === undefined) delete process.env[key]; else process.env[key] = value;
  }
}
const standInRenderer = (script = path.join(ROOT, 'test', 'fixtures', 'fake-video-renderer.mjs')) =>
  ({ PORTAL_VIDEO_PYTHON: process.execPath, PORTAL_VIDEO_RENDERER: script });
const realRenderer = { PORTAL_VIDEO_PYTHON: REAL_PYTHON, PORTAL_VIDEO_RENDERER: undefined, PORTAL_VIDEO_FAKE_VOICE: '1' };

function realE2e(title: string, fn: (portal: Portal) => Promise<void>, timeout = 180_000) {
  if (noRenderer) test(title, { skip: noRenderer }, () => {});
  else e2e(title, fn, { timeout });
}

// ── The stand-in model ───────────────────────────────────────────────────────

const fence = (script: string) => '```python\n' + script + '\n```';
const AUDIO = `
def audio(seconds, rate):
    s = cinetic.Sound(seconds, rate)
    at = 0.2
    while at < seconds - 0.3:
        s.kick(at); s.tick(at + 0.25)
        at += 0.5
    return s.finish()
`;
const movingFilm = (mark = 'first cut', audio = AUDIO) => `# Fieldnote launch film, ${mark}
def setup(w, h):
    global paper
    paper = cinetic.plate("#f4f2ec")

def frame(t, w, h):
    def art(canvas):
        x = (t * 0.7 % 1) * w
        cinetic.box(canvas, (x - w * 0.2, h * 0.2, x + w * 0.2, h * 0.8), cinetic.paint("#e4572e"), 10)
    return cinetic.draw(paper, art)
${audio}`.trim();
const stillFilm = `# a film where nothing moves
def setup(w, h):
    global paper
    paper = cinetic.draw(cinetic.plate("#f4f2ec"), lambda c: cinetic.box(c, (w * .2, h * .3, w * .8, h * .7), cinetic.paint("#e4572e"), 10))

def frame(t, w, h):
    return paper
${AUDIO}`.trim();
// Moves for the first 2.5 seconds, then holds still.
const holdingFilm = movingFilm('long hold').replace('x = (t * 0.7 % 1) * w', 'x = min(t, 2.5) / 2.5 * w * 0.8');
const pictureFilm = `# shows the uploaded picture over the whole left half
def setup(w, h):
    global paper
    shot = cinetic.images[0]
    paper = cinetic.draw(cinetic.plate("#101010"), lambda c: cinetic.picture(c, shot, (0, 0, w // 2, h), fit="cover"))

def frame(t, w, h):
    def art(canvas):
        x = w * .5 + (t * 0.7 % 1) * w * .4
        cinetic.box(canvas, (x, h * .4, x + w * .1, h * .6), cinetic.paint("#f4f2ec"))
    return cinetic.draw(paper, art)
${AUDIO}`.trim();
const narratedFilm = `narration = [(0.5, "Fieldnote turns a voice memo into a checked report")]
${movingFilm('narrated', `
def audio(seconds, rate):
    return [0.0] * int(seconds * rate)
`)}`;
const directorShots = JSON.stringify({ music: false, shots: [{ caption: 'Orca echo', sky: '#000000', horizon: '#000000', camera: 'still', image: 0, objects: [] }] });

interface ModelCall { system: string; user: string; imageCount: number; raw: string }
interface Model { url: string; scripts: ModelCall[]; reply(fn: (call: ModelCall, n: number) => string): void; hold(): () => void }

/** A Chat Completions endpoint on this machine. Visual reviews are approved; everything else takes the scripted reply. */
async function startModel(): Promise<Model & { close(): void }> {
  let answer: (call: ModelCall, n: number) => string = () => fence(movingFilm());
  let gate: Promise<void> | null = null;
  const scripts: ModelCall[] = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (c) => { raw += c; });
    req.on('end', async () => {
      const body = JSON.parse(raw || '{}');
      const [system, user] = body.messages ?? [];
      const parts = Array.isArray(user?.content) ? user.content : [{ type: 'text', text: user?.content ?? '' }];
      const call: ModelCall = {
        system: String(system?.content ?? ''),
        user: parts.filter((p: any) => p.type === 'text').map((p: any) => p.text).join('\n'),
        imageCount: parts.filter((p: any) => p.type === 'image_url').length,
        raw,
      };
      const review = call.system.startsWith('Evaluate');
      let text = '{"approved":true,"issues":[]}';
      if (!review) {
        scripts.push(call);
        if (gate) await gate;
        text = answer(call, scripts.length);
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ choices: [{ message: { role: 'assistant', content: text } }] }));
    });
  });
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  server.unref();
  return {
    url: `http://127.0.0.1:${(server.address() as AddressInfo).port}`,
    scripts,
    reply(fn) { answer = fn; },
    hold() { let release!: () => void; gate = new Promise<void>((r) => { release = r; }); return () => { gate = null; release(); }; },
    close() { server.closeAllConnections(); server.close(); },
  };
}

// ── Steps ────────────────────────────────────────────────────────────────────

const api_ = (pid: string) => `/api/projects/${pid}/video`;

async function allow(api: Api, enabled = true) {
  const r = await api.put('/api/settings/packs/video/freeform', { enabled });
  assert.equal(r.status, 200);
}

async function setUp(portal: Portal, { on = true } = {}) {
  const model = await startModel();
  await portal.api.confirmPassword();
  const r = await portal.api.put('/api/settings', { provider: { mode: 'litellm' }, litellm: { baseUrl: model.url, model: 'stand-in' } });
  assert.equal(r.status, 200);
  if (on) await allow(portal.api);
  const pid = await newProject(portal.api, 'Films');
  return { model, pid, base: api_(pid) };
}

const directBody = (extra: object = {}) => ({
  prompt: 'Launch film for Fieldnote, an app that turns a voice memo into a checked report.', portrait: false, seconds: 5, notes: '',
  images: [] as string[], references: [] as object[], shareImages: false, cinetic: 'launch', voice: null, credentialId: null, model: null,
  effort: null, freeform: false, timeoutMinutes: 5, ...extra,
});
const filmPlan = (script = movingFilm()) => ({ music: false, shots: [{ caption: '', sky: '#000000', horizon: '#000000', camera: 'still', image: 0, objects: [], narration: '', script, cinetic: true }] });
const renderBody = (plan: unknown, extra: object = {}) => ({ title: 'Fieldnote', plan, portrait: false, seconds: 5, resolution: 720, voice: null, images: [], ...extra });

/** Plans and renders one film over the API, returning its library id and MP4. */
async function makeFilm(api: Api, base: string, direct: object = {}, render: object = {}) {
  const planned = await api.post(`${base}/direct`, directBody(direct));
  assert.equal(planned.status, 200, JSON.stringify(planned.body));
  const made = await api.post(`${base}/render`, renderBody(planned.body.plan, render));
  assert.equal(made.status, 200, JSON.stringify(made.body).slice(0, 600));
  assert.ok(made.body.id, 'the film was not kept in the library');
  return { id: made.body.id as string, mp4: Buffer.from(made.body.data, 'base64'), plan: planned.body.plan };
}

const download = async (portal: Portal, url: string, api = portal.api) => {
  const res = await fetch(`${portal.base}${url}`, { headers: { cookie: api.cookieHeader() } });
  return { status: res.status, type: res.headers.get('content-type') ?? '', disposition: res.headers.get('content-disposition') ?? '', bytes: Buffer.from(await res.arrayBuffer()) };
};

async function cineticTab(portal: Portal, pid: string): Promise<Page> {
  const p = await open(portal, `#/p/${pid}/create/video`);
  await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
  await p.getByLabel('Film type').waitFor();
  return p;
}
const generateButton = (p: Page) => p.getByRole('button', { name: 'Generate video' });
const scriptBox = (p: Page) => p.getByRole('textbox', { name: 'Film script' });
const openScript = async (p: Page) => {
  const title = p.getByText('Edit the film script');
  await title.waitFor();
  if (!(await scriptBox(p).isVisible())) await title.click();
  await scriptBox(p).waitFor();
};
const gallery = async (p: Page) => {
  await p.getByRole('tab', { name: /^Gallery/ }).click();
  return p.getByRole('region', { name: 'Your videos' });
};
const behind = (p: Page) => p.getByRole('list', { name: 'Progress log' }).innerText();

// ── Looking inside an MP4 ────────────────────────────────────────────────────

function ffmpeg(args: string[]) {
  const r = spawnSync(real.ffmpeg!, args, { maxBuffer: 64 * 1024 * 1024, timeout: 60_000 });
  return { out: r.stdout, log: r.stderr.toString() };
}
function inspect(file: string) {
  const { log } = ffmpeg(['-hide_banner', '-i', file]);
  const video = /Video: (\w+).*?, (\d+)x(\d+).*?, ([\d.]+) fps/.exec(log);
  const length = /Duration: (\d+):(\d+):([\d.]+)/.exec(log);
  assert.ok(video && length, log);
  const loud = /max_volume: (-?[\d.]+|-inf) dB/.exec(ffmpeg(['-hide_banner', '-i', file, '-vn', '-af', 'volumedetect', '-f', 'null', '-']).log)?.[1];
  return {
    video: video[1], width: Number(video[2]), height: Number(video[3]), fps: Number(video[4]),
    seconds: Math.round(Number(length[1]) * 3600 + Number(length[2]) * 60 + Number(length[3])),
    audio: /Audio: (\w+)/.exec(log)?.[1] ?? null,
    peakDb: loud === undefined || loud === '-inf' ? -Infinity : Number(loud),
  };
}
function keep(portal: Portal, name: string, bytes: Buffer) {
  const file = path.join(portal.artifacts.dir, name);
  fs.writeFileSync(file, bytes);
  return file;
}
/** The RGB of one pixel of the frame at `at` seconds, at (fx, fy) as fractions of the picture. */
function pixel(file: string, at: number, fx: number, fy: number): number[] {
  const { width, height } = inspect(file);
  const { out } = ffmpeg(['-v', 'error', '-ss', String(at), '-i', file, '-frames:v', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', '-']);
  const i = (Math.floor(fy * height) * width + Math.floor(fx * width)) * 3;
  return [out[i], out[i + 1], out[i + 2]];
}
function solidPng(r: number, g: number, b: number, size = 200): Buffer {
  const chunk = (type: string, data: Buffer) => {
    const head = Buffer.alloc(4); head.writeUInt32BE(data.length);
    const body = Buffer.concat([Buffer.from(type), data]);
    const crc = Buffer.alloc(4); crc.writeUInt32BE(zlib.crc32(body));
    return Buffer.concat([head, body, crc]);
  };
  const ihdr = Buffer.alloc(13); ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 2;
  const row = Buffer.concat([Buffer.from([0]), Buffer.from(Array.from({ length: size }, () => [r, g, b]).flat())]);
  return Buffer.concat([Buffer.from('89504e470d0a1a0a', 'hex'), chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(Buffer.concat(Array(size).fill(row)))), chunk('IEND', Buffer.alloc(0))]);
}

// ── Scenarios with the stand-in renderer ─────────────────────────────────────

describe('stand-in renderer', () => {
  before(() => useEnv(standInRenderer()));
  after(() => useEnv({}));

  e2e('cinetic is off on a new portal until an admin allows it in settings', async (portal) => {
    const { pid } = await setUp(portal, { on: false });
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Describe your video').fill('A film for Fieldnote');
    const alert = p.getByRole('alert').filter({ hasText: /free-form scripts/i });
    await alert.waitFor();
    assert.equal(await generateButton(p).isDisabled(), true);
    await portal.artifacts.screenshot(p, 'switch off');

    await alert.getByRole('link', { name: /Settings/ }).click();
    const box = p.getByRole('checkbox', { name: /Allow free-form scripts \(admins only\)/ });
    await box.waitFor();
    assert.equal(await box.isChecked(), false);
    await box.click();
    const password = p.getByRole('dialog').locator('input[type=password]');
    if (await password.waitFor({ timeout: 3000 }).then(() => true, () => false)) {
      await password.fill('e2e-password-123');
      await password.press('Enter');
    }
    await until('the switch to be saved', async () => (await portal.api.get(api_(pid))).body.freeformAllowed);

    await p.goto(`/#/p/${pid}/create/video`);
    await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
    await p.getByLabel('Describe your video').fill('A film for Fieldnote');
    await until('Generate video to be enabled', () => generateButton(p).isEnabled());
    assert.equal(await p.getByRole('alert').filter({ hasText: /free-form scripts/i }).count(), 0);

    // The form the brief describes.
    assert.deepEqual(await p.getByLabel('Film type').locator('option').allInnerTexts(), ['Launch', 'Feature', 'Product update', 'Explainer']);
    assert.deepEqual(await p.getByLabel('Format').locator('option').allInnerTexts(), ['16:9 Landscape', '9:16 Portrait']);
    assert.deepEqual(await p.getByRole('combobox', { name: 'Quality' }).locator('option').allInnerTexts(), ['720p', '1080p Full HD']);
    const duration = p.getByRole('slider');
    assert.deepEqual([await duration.getAttribute('min'), await duration.getAttribute('max'), await duration.inputValue()], ['5', '60', '20']);
    await p.getByRole('button', { name: 'Explainer', exact: true }).click();
    assert.match(await p.getByLabel('Describe your video').inputValue(), /eclipse/i);
    await portal.artifacts.screenshot(p, 'switch on');
  });

  e2e('a cinetic film from brief to gallery, script download and delete', async (portal) => {
    const { model, pid, base } = await setUp(portal);
    const script = movingFilm();
    model.reply(() => fence(script));
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Film type').selectOption({ label: 'Product update' });
    await p.getByLabel('Describe your video').fill('Fieldnote now checks reports as you speak.');
    await p.getByRole('slider').fill('10');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    assert.equal(model.scripts.length, 1);
    assert.match(model.scripts[0].system, /Product update/);
    assert.match(model.scripts[0].system, /10-second landscape/);
    await openScript(p);
    assert.equal(await scriptBox(p).inputValue(), script);
    await portal.artifacts.screenshot(p, 'finished film');

    const shelf = await gallery(p);
    for (const name of ['Play', 'Download', 'Script']) {
      await shelf.getByRole(name === 'Play' ? 'button' : 'link', { name, exact: true }).waitFor();
    }
    const [saved] = await Promise.all([p.waitForEvent('download'), shelf.getByRole('link', { name: 'Script', exact: true }).click()]);
    assert.equal(fs.readFileSync(await saved.path(), 'utf8'), script);
    await portal.artifacts.screenshot(p, 'gallery');

    const [{ id }] = (await portal.api.get(`${base}/library`)).body.videos;
    const got = await download(portal, `${base}/library/${id}/script`);
    assert.equal(got.status, 200);
    assert.equal(got.bytes.toString('utf8'), script);
    assert.match(got.disposition, /attachment.*\.py/);

    await shelf.getByRole('button', { name: /^Delete / }).click();
    await shelf.getByRole('button', { name: /^Confirm delete / }).click();
    await shelf.getByText('No saved videos yet').waitFor();
    assert.equal((await portal.api.get(`${base}/library/${id}/script`)).status, 404);
    assert.equal((await download(portal, `${base}/library/${id}`)).status, 404);
    await portal.artifacts.screenshot(p, 'deleted');
  });

  e2e('every way to run a film script is refused while the switch is off and to a project owner', async (portal) => {
    const { pid, base, model } = await setUp(portal, { on: false });
    const owner = await person(portal, 'Olive Owner', pid, 'owner');
    const attempts: [string, string, unknown][] = [
      ['direct', `${base}/direct`, directBody()],
      ['refine a previous film', `${base}/direct`, directBody({ cinetic: null, refine: { plan: filmPlan(), request: 'Bigger type' } })],
      ['preview', `${base}/preview`, renderBody(filmPlan())],
      ['render', `${base}/render`, renderBody(filmPlan())],
    ];
    const seen: Record<string, unknown> = {};
    const tryAll = async (who: string, api: Api) => {
      for (const [name, url, body] of attempts) {
        const r = await api.post(url, body);
        assert.equal(r.status, 403, `${who}, ${name}`);
        assert.match(r.body.error, /Settings.*Tools.*Video renderer/, `${who}, ${name}`);
        seen[`${who}: ${name}`] = r;
      }
    };
    await tryAll('admin, switch off', portal.api);
    await tryAll('owner, switch off', owner.api);
    await allow(portal.api);
    await tryAll('owner, switch on', owner.api);
    assert.equal(model.scripts.length, 0);
    assert.deepEqual((await portal.api.get(`${base}/library`)).body.videos, []);

    const p = await open(portal, `#/p/${pid}/create/video`, owner);
    await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
    await p.getByLabel('Describe your video').fill('A film');
    await p.getByRole('alert').filter({ hasText: /admins/i }).waitFor();
    assert.equal(await generateButton(p).isDisabled(), true);
    await portal.artifacts.screenshot(p, 'owner who is not an admin');
    portal.artifacts.golden('refusals', seen);
  });

  e2e('a film longer than 60 seconds or of an unknown type is refused with 400', async (portal) => {
    const { base, model } = await setUp(portal);
    const seen: Record<string, unknown> = {};
    for (const [name, url, body] of [
      ['direct 61 s', `${base}/direct`, directBody({ seconds: 61 })],
      ['direct 300 s', `${base}/direct`, directBody({ seconds: 300 })],
      ['unknown film type', `${base}/direct`, directBody({ cinetic: 'trailer' })],
      ['render 65 s', `${base}/render`, renderBody(filmPlan(), { seconds: 65 })],
      ['preview 65 s', `${base}/preview`, renderBody(filmPlan(), { seconds: 65 })],
    ] as const) {
      const r = await portal.api.post(url, body);
      assert.equal(r.status, 400, name);
      seen[name] = r;
    }
    assert.equal(model.scripts.length, 0);
    assert.equal((await portal.api.post(`${base}/direct`, directBody({ seconds: 60 }))).status, 200, '60 seconds is allowed');
    portal.artifacts.golden('refusals', seen);
  });

  e2e('the page says it could not write a working script after three attempts', async (portal) => {
    const { model, pid } = await setUp(portal);
    model.reply(() => fence(`# BAD\n${movingFilm()}`)); // the stand-in renderer rejects a script containing BAD
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Describe your video').fill('A film for Fieldnote');
    await generateButton(p).click();
    await p.getByRole('alert').filter({ hasText: /could not write a working script/i }).waitFor({ timeout: 60_000 });
    assert.equal(model.scripts.length, 3);
    assert.match(model.scripts[1].user, /is not allowed/, 'the model is told what was wrong');
    assert.equal(await generateButton(p).isEnabled(), true);
    await portal.artifacts.screenshot(p, 'gave up');
  });

  e2e('another project owner or another project cannot read a film script', async (portal) => {
    const { pid, base } = await setUp(portal);
    const owner = await person(portal, 'Olive Owner', pid, 'owner');
    const { id } = await makeFilm(portal.api, base);
    const other = await newProject(portal.api, 'Other');
    assert.equal((await download(portal, `${base}/library/${id}/script`)).status, 200);
    const wrongProject = await portal.api.get(`${api_(other)}/library/${id}/script`);
    const notTheirs = await owner.api.get(`${base}/library/${id}/script`);
    assert.equal(wrongProject.status, 404);
    assert.equal(notTheirs.status, 404);
    assert.ok([401, 403].includes((await portal.anonymous().get(`${base}/library/${id}/script`)).status));
    portal.artifacts.golden('refusals', { wrongProject, notTheirs });
  });

  e2e('a project editor or viewer gets 403 on every video library route and no script text', async (portal) => {
    const { pid, base } = await setUp(portal);
    const editor = await person(portal, 'Eddie Editor', pid, 'editor');
    const viewer = await person(portal, 'Vera Viewer', pid, 'viewer');
    const { id, plan } = await makeFilm(portal.api, base);
    const script = plan.shots[0].script as string;
    const seen: Record<string, unknown> = {};
    for (const [who, other] of [['editor', editor], ['viewer', viewer]] as const) {
      for (const [name, method, url] of [
        ['list', 'GET', `${base}/library`],
        ['video', 'GET', `${base}/library/${id}`],
        ['script', 'GET', `${base}/library/${id}/script`],
        ['delete', 'DELETE', `${base}/library/${id}`],
      ]) {
        const r = await other.api.call(method, url);
        assert.equal(r.status, 403, `${who}, ${name}: ${JSON.stringify(r.body).slice(0, 200)}`);
        const text = typeof r.body === 'string' ? r.body : JSON.stringify(r.body);
        for (const line of script.split('\n').filter((l) => l.trim().length > 12)) {
          assert.ok(!text.includes(line.trim()) && !text.includes(JSON.stringify(line.trim()).slice(1, -1)), `${who}, ${name} holds script text`);
        }
        seen[`${who}: ${name}`] = r;
      }
    }
    assert.equal((await download(portal, `${base}/library/${id}/script`)).bytes.toString('utf8'), script, 'the film is still there for its owner');
    portal.artifacts.golden('answers', seen);
  });

  async function reloadShowsTheFilm(portal: Portal, portrait: boolean) {
    const { model, pid } = await setUp(portal);
    const script = movingFilm();
    model.reply(() => fence(script));
    const release = model.hold();
    const brief = 'Fieldnote launch, shown after a reload';
    const p = await cineticTab(portal, pid);
    if (portrait) await p.getByLabel('Format').selectOption('portrait');
    await p.getByLabel('Film type').selectOption({ label: 'Feature' });
    await p.getByLabel('Describe your video').fill(brief);
    await p.getByRole('slider').fill('15');
    await generateButton(p).click();
    await until('the model to be asked', async () => model.scripts.length === 1);
    // A reload lands on the AI director tab (the mode buttons are disabled while a job is followed, so look there first).
    const assertDirectorEmpty = async () => {
      await p.getByText('Start with a brief').waitFor();
      await p.waitForLoadState('networkidle');
      assert.equal(await p.getByLabel('Describe your video').inputValue(), '', 'the AI director tab shows the film brief');
      assert.equal(await p.getByRole('button', { name: 'Apply changes' }).count(), 0);
    };
    const toCinetic = async () => {
      await p.reload();
      await assertDirectorEmpty();
      await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
    };
    await toCinetic();
    await p.getByRole('button', { name: 'Cancel', exact: true }).waitFor(); // still planning
    await portal.artifacts.screenshot(p, 'reload while planning');
    release();
    const shows = async (when: string) => {
      await p.getByText('Edit the film script').waitFor({ timeout: 15_000 }).catch(async () => {
        await portal.artifacts.screenshot(p, `missing ${when}`);
        assert.fail(`the Cinetic tab does not show the film ${when}`);
      });
      await openScript(p);
      assert.equal(await scriptBox(p).inputValue(), script);
      assert.equal(await p.getByLabel('Describe your video').inputValue(), brief);
      assert.equal(await p.getByLabel('Film type').inputValue(), 'feature');
      assert.equal(await p.getByLabel('Format').inputValue(), portrait ? 'portrait' : 'wide');
      await p.getByRole('img', { name: /preview/ }).first().waitFor();
    };
    await shows('after a reload during planning');
    await toCinetic();
    await shows('after a reload once planned');
    await portal.artifacts.screenshot(p, 'reload after planning');
    await p.getByRole('button', { name: 'AI director', exact: true }).click();
    await assertDirectorEmpty();
  }

  e2e('a reload during or after planning shows the film again on the cinetic tab only', (portal) => reloadShowsTheFilm(portal, false));
  e2e('a reload shows a portrait film again on the cinetic tab', (portal) => reloadShowsTheFilm(portal, true));

  e2e('AI director still works, has no script button, and its plan does not appear under cinetic', async (portal) => {
    const { model, pid, base } = await setUp(portal, { on: false });
    model.reply(() => directorShots);
    const p = await open(portal, `#/p/${pid}/create/video`);
    await p.getByLabel('Describe your video').fill('An orca swimming with its calls echoing');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    const shelf = await gallery(p);
    await shelf.getByRole('link', { name: 'Download', exact: true }).waitFor();
    assert.equal(await shelf.getByRole('link', { name: 'Script', exact: true }).count(), 0);
    const [{ id }] = (await portal.api.get(`${base}/library`)).body.videos;
    assert.equal((await portal.api.get(`${base}/library/${id}/script`)).status, 404);
    await portal.artifacts.screenshot(p, 'ai director gallery');

    await allow(portal.api);
    await p.reload();
    await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
    await p.getByText('Start with a brief').waitFor();
    await p.waitForLoadState('networkidle');
    assert.equal(await p.getByLabel('Describe your video').inputValue(), '');
    assert.equal(await p.getByText('Edit the film script').count(), 0);
    assert.equal(await p.getByRole('button', { name: 'Apply changes' }).count(), 0);
    await p.getByRole('button', { name: 'AI director', exact: true }).click();
    await p.getByRole('button', { name: 'Apply changes' }).waitFor();
    assert.equal(await p.getByLabel('Describe your video').inputValue(), 'An orca swimming with its calls echoing');
    await portal.artifacts.screenshot(p, 'ai director after reload');
  });

  e2e('motion graphics still renders a video', async (portal) => {
    const { pid } = await setUp(portal, { on: false });
    const p = await open(portal, `#/p/${pid}/create/video`);
    await p.getByRole('button', { name: 'Motion graphics' }).click();
    await p.getByLabel('Scene length').selectOption('2');
    await p.getByRole('button', { name: 'Render video' }).click();
    await p.getByRole('link', { name: /^Download (MP4|WEBM)$/ }).waitFor({ timeout: 60_000 });
    await portal.artifacts.screenshot(p, 'motion graphics video');
  });
});

describe('renderer without the cinetic packages', () => {
  before(() => useEnv(standInRenderer(path.join(ROOT, 'test', 'e2e', 'cinetic-renderer-without-packages.mjs'))));
  after(() => useEnv({}));

  e2e('the cinetic tab says the packages are missing and links to install while AI director works', async (portal) => {
    const { model, pid } = await setUp(portal);
    model.reply(() => directorShots);
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Describe your video').fill('A film');
    const alert = p.getByRole('alert').filter({ hasText: /Cinetic/ });
    await alert.waitFor();
    await alert.getByRole('link', { name: /Install/ }).waitFor();
    assert.equal(await generateButton(p).isDisabled(), true);
    await portal.artifacts.screenshot(p, 'packages missing');
    await p.getByRole('button', { name: 'AI director', exact: true }).click();
    await p.getByLabel('Describe your video').fill('An orca');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    await portal.artifacts.screenshot(p, 'ai director works');
  });
});

// ── Scenarios with the real renderer ─────────────────────────────────────────

describe('real renderer', () => {
  before(() => useEnv(realRenderer));
  after(() => useEnv({}));

  realE2e('the film is a 60 fps MP4 of the chosen length, size and shape with sound', async (portal) => {
    const { base } = await setUp(portal);
    const seen: Record<string, unknown> = {};
    for (const c of [
      { name: 'landscape-720p-5s', portrait: false, seconds: 5, resolution: 720, width: 1280, height: 720 },
      { name: 'portrait-1080p-10s', portrait: true, seconds: 10, resolution: 1080, width: 1080, height: 1920 },
    ]) {
      const { mp4 } = await makeFilm(portal.api, base, { portrait: c.portrait, seconds: c.seconds }, { portrait: c.portrait, seconds: c.seconds, resolution: c.resolution });
      const { peakDb, ...info } = inspect(keep(portal, `${c.name}.mp4`, mp4));
      assert.deepEqual(info, { video: 'h264', width: c.width, height: c.height, fps: 60, seconds: c.seconds, audio: 'aac' }, c.name);
      assert.ok(peakDb > -40, `${c.name} is silent (${peakDb} dB)`);
      seen[c.name] = info;
    }
    portal.artifacts.golden('films', seen);
  });

  realE2e('an uploaded picture appears in the film though it is not shared with the model', async (portal) => {
    const { model, pid, base } = await setUp(portal);
    model.reply(() => fence(pictureFilm));
    const png = solidPng(0, 200, 60);
    const p = await cineticTab(portal, pid);
    await p.locator('input[type=file]').setInputFiles({ name: 'product.png', mimeType: 'image/png', buffer: png });
    await p.getByText('Image 1 · product.png').waitFor();
    assert.equal(await p.getByRole('checkbox', { name: /Share images/ }).isChecked(), false);
    await p.getByLabel('Describe your video').fill('Show our product screenshot.');
    await p.getByRole('slider').fill('5');
    await p.getByRole('combobox', { name: 'Quality' }).selectOption('720');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    await portal.artifacts.screenshot(p, 'film with the picture');
    assert.equal(model.scripts[0].imageCount, 0);
    assert.ok(!model.scripts[0].raw.includes(png.toString('base64')), 'the picture was sent to the model');
    const [{ id }] = (await portal.api.get(`${base}/library`)).body.videos;
    const file = keep(portal, 'picture.mp4', (await download(portal, `${base}/library/${id}`)).bytes);
    const [r, g, b] = pixel(file, 2, 0.25, 0.5);
    assert.ok(r < 40 && g > 160 && b > 30 && b < 100, `the left half is rgb(${r},${g},${b}), not the uploaded green`);
  });

  realE2e('asking for narration adds a voice-over and otherwise there is none', async (portal) => {
    const { model, pid, base } = await setUp(portal);
    model.reply(() => fence(narratedFilm)); // its own soundtrack is silent: anything heard is the voice
    const p = await cineticTab(portal, pid);
    const make = async (prompt: string, count: number) => {
      await p.getByLabel('Describe your video').fill(prompt);
      await p.getByRole('slider').fill('5');
      await p.getByRole('combobox', { name: 'Quality' }).selectOption('720');
      await generateButton(p).click();
      const videos = await until('the film to be saved', async () => {
        const list = (await portal.api.get(`${base}/library`)).body.videos;
        return list.length === count && list;
      }, 60_000);
      await p.getByRole('link', { name: 'Download MP4' }).waitFor();
      return inspect(keep(portal, `film-${count}.mp4`, (await download(portal, `${base}/library/${videos[0].id}`)).bytes));
    };
    const spoken = await make('A film for Fieldnote with a voice-over.', 1);
    assert.match(model.scripts[0].system, /define narration/i);
    assert.ok(spoken.peakDb > -30, `no voice heard (${spoken.peakDb} dB)`);
    await portal.artifacts.screenshot(p, 'narrated');
    const quiet = await make('A film for Fieldnote.', 2);
    assert.match(model.scripts.at(-1)!.system, /do not define narration/i);
    assert.ok(quiet.peakDb < -60, `something is spoken without being asked (${quiet.peakDb} dB)`);
  });

  const faults: [string, string, RegExp, number][] = [
    ['a mistake', movingFilm().replace('x = (t * 0.7 % 1) * w', 'x = undefined_name * w'), /undefined_name/, 5],
    ['an import that is not allowed', `import os\n${movingFilm()}`, /import|allowed/i, 5],
    ['a title that does not fit', movingFilm().replace('    paper = cinetic.plate("#f4f2ec")', '    paper = cinetic.plate("#f4f2ec")\n    cinetic.title("Fieldnote turns every spoken word into a checked report " * 3, size=200, center=(.5, .5))'), /safe|fit|wide|line|title/i, 5],
    ['frames too slow to draw', movingFilm().replace('    def art(canvas):', '    n = 0\n    for i in range(40_000_000):\n        n += 1\n    def art(canvas):'), /slow|long/i, 60],
  ];
  for (const [name, script, problem, seconds] of faults) {
    realE2e(`a script with ${name} goes back to the model three times and then fails`, async (portal) => {
      const { model, base } = await setUp(portal);
      model.reply(() => fence(script));
      const r = await portal.api.post(`${base}/direct`, directBody({ seconds }));
      assert.equal(r.status, 502, JSON.stringify(r.body).slice(0, 600));
      assert.match(r.body.error, /could not write a working script/i);
      assert.equal(model.scripts.length, 3);
      const sent = JSON.parse(model.scripts[1].user);
      assert.match(sent.problem, problem);
      const after_ = await portal.api.get(`${base}/progress`);
      assert.equal(after_.body.busy, false);
      portal.artifacts.golden('answer', { status: r.status, attempts: model.scripts.length, saidNoWorkingScript: true });
      portal.artifacts.note(`Problem sent back to the model: ${sent.problem}`);
    }, 240_000);
  }

  realE2e('a corrected second attempt is accepted', async (portal) => {
    const { model, base } = await setUp(portal);
    model.reply((_call, n) => fence(n === 1 ? `import os\n${movingFilm()}` : movingFilm('corrected')));
    const r = await portal.api.post(`${base}/direct`, directBody());
    assert.equal(r.status, 200);
    assert.equal(model.scripts.length, 2);
    assert.match(r.body.plan.shots[0].script, /corrected/);
    portal.artifacts.golden('attempts', { attempts: model.scripts.length });
  });

  realE2e('an error in the edited script shows its line and the previous film stays, a fix renders', async (portal) => {
    const { model, pid, base } = await setUp(portal);
    const script = movingFilm();
    model.reply(() => fence(script));
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Describe your video').fill('A film for Fieldnote.');
    await p.getByRole('slider').fill('5');
    await p.getByRole('combobox', { name: 'Quality' }).selectOption('720');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    await openScript(p);

    const lines = script.split('\n');
    const at = lines.findIndex((l) => l.includes('x = (t * 0.7'));
    const broken = lines.map((l, i) => (i === at ? '        x = missing_width * w' : l)).join('\n');
    await scriptBox(p).fill(broken);
    await p.getByRole('button', { name: 'Refresh preview' }).click();
    const alert = p.getByRole('alert').filter({ hasText: /missing_width/ });
    await alert.waitFor({ timeout: 60_000 });
    await portal.artifacts.screenshot(p, 'error in the edited script');
    const said = await alert.innerText();
    portal.artifacts.note(`The page said: ${said}`);
    assert.match(said, new RegExp(`line ${at + 1}\\b`, 'i'), `the page does not name line ${at + 1}: ${said}`);
    assert.equal((await portal.api.get(`${base}/library`)).body.videos.length, 1);
    const stillOpen = async (when: string) => {
      await p.getByRole('button', { name: 'Refresh preview' }).waitFor(); // only there once the page is idle again
      assert.equal(await scriptBox(p).isVisible(), true, `the script editor closed ${when}`);
    };
    await stillOpen('after a preview that failed');

    const edited = script.replace('#e4572e', '#2a6fd0');
    await scriptBox(p).fill(edited);
    await p.getByRole('button', { name: 'Refresh preview' }).click();
    await p.getByRole('img', { name: /preview/ }).first().waitFor({ timeout: 60_000 });
    assert.equal(await p.getByRole('img', { name: /preview/ }).count(), 6);
    await stillOpen('after Refresh preview');
    assert.equal(await scriptBox(p).inputValue(), edited);
    await portal.artifacts.screenshot(p, 'editor open after refresh');
    await p.getByRole('button', { name: 'Render video' }).click();
    const videos = await until('the second film', async () => {
      const list = (await portal.api.get(`${base}/library`)).body.videos;
      return list.length === 2 && list;
    }, 60_000);
    const scripts = await Promise.all(videos.map(async (v: any) => (await download(portal, `${base}/library/${v.id}/script`)).bytes.toString('utf8')));
    assert.deepEqual(scripts, [edited, script], 'each film keeps the script that made it');

    await p.getByRole('link', { name: 'Download MP4' }).waitFor();
    model.reply(() => fence(movingFilm('second cut')));
    await p.getByLabel('Refine this scene').fill('Make it a second cut');
    await p.getByRole('button', { name: 'Apply changes' }).click();
    await until('the third film', async () => (await portal.api.get(`${base}/library`)).body.videos.length === 3, 60_000);
    assert.match(model.scripts.at(-1)!.user, /Make it a second cut/);
    await portal.artifacts.screenshot(p, 'after apply changes');
  });

  realE2e('after a reload a film with pictures asks for them again and keeps its script', async (portal) => {
    const { model, pid, base } = await setUp(portal);
    model.reply(() => fence(pictureFilm));
    const picture = { name: 'product.png', mimeType: 'image/png', buffer: solidPng(0, 200, 60) };
    const p = await cineticTab(portal, pid);
    await p.locator('input[type=file]').setInputFiles(picture);
    await p.getByText('Image 1 · product.png').waitFor();
    await p.getByLabel('Describe your video').fill('Show our product screenshot.');
    await p.getByRole('slider').fill('5');
    await p.getByRole('combobox', { name: 'Quality' }).selectOption('720');
    await generateButton(p).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });

    await p.reload();
    await p.getByRole('button', { name: 'Cinetic', exact: true }).click();
    const alert = p.getByRole('alert').filter({ hasText: /add .*again/i });
    await alert.waitFor({ timeout: 30_000 }).catch(async (err) => {
      await portal.artifacts.screenshot(p, 'no request to add the pictures');
      throw err;
    });
    assert.match(await alert.innerText(), /images|pictures/i);
    assert.equal(await p.getByText('Image 1 · product.png').count(), 0);
    await openScript(p);
    assert.equal(await scriptBox(p).inputValue(), pictureFilm);
    await portal.artifacts.screenshot(p, 'asked to add the pictures again');

    // Doing what the page asks brings the film back.
    await p.locator('input[type=file]').setInputFiles(picture);
    await p.getByText('Image 1 · product.png').waitFor();
    await p.getByRole('button', { name: 'Refresh preview' }).click();
    await p.getByRole('img', { name: /preview/ }).first().waitFor({ timeout: 60_000 });
    assert.equal(await scriptBox(p).inputValue(), pictureFilm);
    await p.getByRole('button', { name: 'Render video' }).click();
    await p.getByRole('link', { name: 'Download MP4' }).waitFor({ timeout: 60_000 });
    assert.equal((await portal.api.get(`${base}/library`)).body.videos.length, 2);
    await portal.artifacts.screenshot(p, 'rendered again with the picture');
  });

  async function slowFilm(portal: Portal, script: string) {
    const { model, pid, base } = await setUp(portal);
    model.reply(() => fence(script));
    const p = await cineticTab(portal, pid);
    await p.getByLabel('Describe your video').fill('A very calm film.');
    await p.getByRole('slider').fill('10');
    await p.getByRole('combobox', { name: 'Quality' }).selectOption('720');
    await generateButton(p).click();
    // Ends when the film is finished, or as soon as the model has been asked more often than the brief allows.
    const finished = p.getByRole('link', { name: 'Download MP4' });
    await until('the film to finish or a fourth model call', async () => (await finished.isVisible()) || model.scripts.length > 3, 90_000);
    await portal.artifacts.screenshot(p, 'slow film');
    portal.artifacts.note(`Model calls: ${model.scripts.length}. Behind the scenes:\n${(await behind(p)).slice(-1500)}`);
    assert.equal(model.scripts.length, 3, 'the first answer and two revisions, then accepted');
    assert.match(model.scripts[1].user, /Slow passage/);
    await finished.waitFor();
    assert.equal((await portal.api.get(`${base}/library`)).body.videos.length, 1);
    const log = await behind(p);
    assert.match(log, /slow passage|pace/i, `no note about the slow passage is left under Behind the scenes:\n${log}`);
  }
  realE2e('a film with a long hold goes back twice and is then accepted with a note behind the scenes', (portal) => slowFilm(portal, holdingFilm));
  realE2e('a film where nothing changes goes back twice and is then accepted', (portal) => slowFilm(portal, stillFilm));
});
