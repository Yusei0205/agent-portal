import { test } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { checkPrograms, previewShots, renderVideo, rendererStatus } from '../server/video-render.ts';

// The real renderer: ModernGL on the machine's OpenGL driver, numpy audio, Pillow, FFmpeg. Runs where those are installed
// (pip install -r server/video-render/requirements.txt) and says why when it cannot.
const status = await rendererStatus(true);

// CI installs the renderer, so there a missing renderer fails instead of skipping.
const skipUnlessReady = !status.ok && !process.env.CI && 'renderer not set up: ' + (status.error || status.missing?.join(', '));

test('the renderer is set up where the video tests must run for real (CI)', { skip: !process.env.CI && 'only enforced in CI' }, () => {
  assert.equal(status.ok, true, JSON.stringify(status));
});

const shot = (extra: object = {}) => ({
  image: 0, caption: 'Hello', sky: '#0a1534', horizon: '#4354ac', camera: 'orbit' as const,
  objects: [
    { shape: 'earth' as const, color: '#2a6fd0', position: [-1, -1, -2] as [number, number, number], size: [3, 3, 3] as [number, number, number], spin: [0, 1, 0] as [number, number, number] },
    { shape: 'lathe' as const, surface: 'metal' as const, profile: [[0, -.5], [.35, -.5], [.49, .1], [.16, .4], [.16, .5]] as [number, number][], color: '#f19451', position: [2, 0, 0] as [number, number, number], size: [1.5, 2.5, 1.5] as [number, number, number] },
  ],
  ...extra,
});
const job = (music: boolean) => ({ plan: { music, shots: [shot({ environment: 'space' }), shot({ camera: 'push' })] }, portrait: false, seconds: 2, images: [] });

test('the GPU renderer previews every shot as a PNG', { skip: skipUnlessReady }, async () => {
  const frames = await previewShots(job(false));
  assert.equal(frames.length, 2);
  for (const frame of frames) assert.equal(Buffer.from(frame.data, 'base64').subarray(1, 4).toString(), 'PNG');
});

test('the GPU renderer encodes an H.264 video with a synthesized AAC soundtrack', { skip: skipUnlessReady }, async () => {
  const progress: number[] = [];
  const mp4 = await renderVideo(job(true), undefined, p => progress.push(p), 180);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
  assert.ok(mp4.includes('avc1') && mp4.includes('mp4a'), 'an H.264 video track and an AAC audio track');
  assert.ok(progress.length > 1 && progress.at(-1)! <= 1, 'progress is reported while rendering');
  const silent = await renderVideo(job(false), undefined, undefined, 180);
  assert.ok(!silent.includes('mp4a'), 'no audio track when music is off');
});

test('cancelling stops a running render', { skip: skipUnlessReady }, async () => {
  const stop = new AbortController();
  const run = renderVideo({ ...job(false), seconds: 30 }, stop.signal, undefined, 360);
  setTimeout(() => stop.abort(), 600);
  await assert.rejects(run, /Cancelled/);
});

const program = 'def scene(g, t):\n    body = g.cache("b", lambda: g.lathe([[0, -.5], [.3, -.3], [.4, 0], [.2, .4], [0, .5]], 32))\n    m = g.copy(body)\n    p = g.positions(m)\n    p[:, 0] += 0.1 * np.sin(p[:, 1] * 4 + t * 6.28)\n    return [g.part(m, color="#101418", surface="gloss", rotation=[0, 0, -1.57], size=[1.2, 4, 1.2]), g.part(g.sphere(), color="#f2f4f5", position=[0.4, -0.2, 0.3], size=[1, .4, .5])]\n';

test('a scene program is checked, previewed and rendered', { skip: skipUnlessReady }, async () => {
  const shots = [{ caption: '', sky: '#04202e', horizon: '#1d6f8c', camera: 'orbit' as const, image: 0, objects: [], program }];
  assert.equal(await checkPrograms(shots), null);
  const frames = await previewShots({ plan: { music: false, shots }, portrait: false, seconds: 6, images: [] });
  assert.equal(Buffer.from(frames[0].data, 'base64').subarray(1, 4).toString(), 'PNG');
  const mp4 = await renderVideo({ plan: { music: false, shots }, portrait: false, seconds: 1, images: [] }, undefined, undefined, 180);
  assert.equal(mp4.toString('ascii', 4, 8), 'ftyp');
});

test('a scene program that could do harm or does not run is refused with a reason', { skip: skipUnlessReady }, async () => {
  const check = (source: string) => checkPrograms([{ program: source }]);
  assert.match((await check('import os\ndef scene(g, t):\n    return []'))!, /Shot 1: 'Import' is not allowed/);
  assert.match((await check('def scene(g, t):\n    return [g.__class__]'))!, /'__class__' is not allowed/);
  assert.match((await check('def scene(g, t):\n    x = f"{t}"\n    return []'))!, /JoinedStr/);
  assert.match((await check('def scene(g, t):\n    np.zeros(10**9)\n    return []'))!, /too large/);
  assert.match((await check('def scene(g, t):\n    return [g.part(g.sphere(), color="red")]'))!, /six-digit hex/);
  assert.match((await check('def scene(g, t):\n    return [g.part(g.sphere(), color="#112233", size=[1/0, 1, 1])]'))!, /ZeroDivisionError/);
  assert.match((await check('def helper(g):\n    return []'))!, /Define `def scene\(g, t\):`/);
});

function duration(mp4: Buffer) {
  const py = process.env.PORTAL_VIDEO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3');
  const exe = spawnSync(py, ['-c', 'import shutil,imageio_ffmpeg;print(shutil.which("ffmpeg") or imageio_ffmpeg.get_ffmpeg_exe())'], { encoding: 'utf8' }).stdout.trim();
  const out = spawnSync(exe, ['-hide_banner', '-i', 'pipe:0'], { input: mp4, encoding: 'utf8' }).stderr;
  const m = /Duration: (\d+):(\d+):([\d.]+)/.exec(out)!;
  return Number(m[1]) * 3600 + Number(m[2]) * 60 + Number(m[3]);
}

test('narration is mixed over the music and lengthens a shot that needs it', { skip: skipUnlessReady }, async () => {
  process.env.PORTAL_VIDEO_FAKE_VOICE = '1'; // a tone as long as the words would take: no Piper model, no network
  try {
    const long = 'one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen twenty';
    const plan = (narration: string) => ({ plan: { music: true, shots: [{ ...shot(), objects: [], narration }] }, portrait: false, seconds: 2, voice: 'en_US-lessac-medium' as const, images: [] });
    const short = duration(await renderVideo(plan(''), undefined, undefined, 180));
    const spoken = duration(await renderVideo(plan(long), undefined, undefined, 180));
    assert.ok(Math.abs(short - 2) < 0.2, 'no narration: the chosen duration (' + short + ')');
    assert.ok(spoken > 8 && spoken < 10, 'twenty words need about 8.6 s (' + spoken + ')');
  } finally { delete process.env.PORTAL_VIDEO_FAKE_VOICE; }
});
