import { test } from 'node:test';
import assert from 'node:assert/strict';
import { previewShots, renderVideo, rendererStatus } from '../server/video-render.ts';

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
