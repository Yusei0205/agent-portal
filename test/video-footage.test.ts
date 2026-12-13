import { setCallTextModelOverride } from '../server/testing/model-provider.ts';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

// No network: the video provider is a stub, and the renderer is the stand-in used by test/video.test.ts.
process.env.PORTAL_VIDEO_PYTHON = process.execPath;
process.env.PORTAL_VIDEO_RENDERER = fileURLToPath(new URL('./fixtures/fake-video-renderer.mjs', import.meta.url));
const { generateClip, footageClipCount } = await import('../server/video-footage.ts');
const { createTestServer, fetchJson, cleanup } = await import('./fixtures.ts');

const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from('ftypmp42'), Buffer.alloc(32)]);
const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });

test('a clip is requested, polled until completed, then downloaded', async () => {
  const calls: string[] = [];
  let polls = 0, sent: any = null, auth = '';
  const stub = (async (url: string, init?: RequestInit) => {
    calls.push(String(url));
    if (init?.headers) auth = (init.headers as Record<string, string>).Authorization;
    if (String(url).startsWith('https://queue.fal.run/fal-ai/wan')) {
      sent = JSON.parse(String(init?.body));
      return json({ status_url: 'https://queue.fal.run/s', response_url: 'https://queue.fal.run/r' });
    }
    if (url === 'https://queue.fal.run/s') return json({ status: ++polls < 2 ? 'IN_PROGRESS' : 'COMPLETED' });
    if (url === 'https://queue.fal.run/r') return json({ video: { url: 'https://v3.fal.media/clip.mp4' } });
    return new Response(new Uint8Array(mp4));
  }) as unknown as typeof fetch;
  const clip = await generateClip('KEY', 'a corgi dancing', true, undefined, stub, 1);
  assert.deepEqual(clip, mp4);
  assert.equal(auth, 'Key KEY');
  assert.equal(sent.aspect_ratio, '9:16');
  assert.equal(sent.prompt, 'a corgi dancing');
  assert.equal(polls, 2);
  assert.equal(calls.at(-1), 'https://v3.fal.media/clip.mp4');
});

test('a clip from an unexpected host or a file that is not an MP4 is refused', async () => {
  const run = (resultUrl: string, file: Buffer) => generateClip('K', 'prompt text here', false, undefined, (async (url: string) => {
    if (String(url).includes('/fal-ai/wan')) return json({ status_url: 'https://queue.fal.run/s', response_url: 'https://queue.fal.run/r' });
    if (url === 'https://queue.fal.run/s') return json({ status: 'COMPLETED' });
    if (url === 'https://queue.fal.run/r') return json({ video: { url: resultUrl } });
    return new Response(new Uint8Array(file));
  }) as unknown as typeof fetch, 1);
  await assert.rejects(run('https://evil.example/x.mp4', mp4), /unexpected address/);
  await assert.rejects(run('http://v3.fal.media/x.mp4', mp4), /unexpected address/);
  await assert.rejects(run('https://v3.fal.media/x.mp4', Buffer.from('not a video at all')), /did not return an MP4/);
  await assert.rejects(generateClip('K', 'prompt text here', false, undefined, (async () => json({}, 401)) as unknown as typeof fetch, 1), /HTTP 401.*fal\.ai balance/);
});

test('the number of clips follows the duration', () => {
  assert.deepEqual([6, 10, 15, 20, 30].map(footageClipCount), [1, 2, 3, 4, 6]);
});

test('the footage route plans prompts and refuses to generate without a key or without confirmation', async () => {
  delete process.env.PORTAL_VIDEO_FAL_KEY;
  const { baseUrl } = await createTestServer();
  try {
    const { cookie } = await fetchJson(baseUrl, '/api/auth/setup', { method: 'POST', body: { email: 'f@example.com', password: 'password1234', name: 'A', provider: 'demo' } });
    const p = await fetchJson(baseUrl, '/api/projects', { method: 'POST', cookie, body: { name: 'V' } });
    const url = '/api/projects/' + (p.body as { project: { id: string } }).project.id + '/video';
    assert.equal(((await fetchJson(baseUrl, url, { cookie })).body as any).footage.configured, false);
    let system = '';
    setCallTextModelOverride(async sys => { system = sys; return JSON.stringify({ music: true, shots: [{ caption: 'Paws up', prompt: 'A happy corgi stands on its hind legs and dances in a sunlit living room, handheld medium shot, warm light.' }, { caption: '', prompt: 'The same corgi bounces left and right on a wooden floor, static camera, warm afternoon light.' }] }); });
    const plan = await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { prompt: 'dancing corgi', notes: '', images: [], seconds: 10, portrait: true, visuals: 'footage' } });
    assert.equal(plan.status, 200);
    assert.match(system, /exactly 2 shot/);
    assert.equal((plan.body as any).shots[0].caption, 'Paws up');
    const body = { plan: plan.body, portrait: true };
    assert.equal((await fetchJson(baseUrl, url + '/footage', { method: 'POST', cookie, body })).status, 400);
    assert.equal((await fetchJson(baseUrl, url + '/footage', { method: 'POST', cookie, body: { ...body, confirmCharge: true } })).status, 503);
    setCallTextModelOverride(async () => JSON.stringify({ music: true, shots: [{ caption: '', objects: [] }] }));
    assert.equal((await fetchJson(baseUrl, url + '/plan', { method: 'POST', cookie, body: { prompt: 'x', notes: '', images: [], seconds: 6, portrait: false, visuals: 'footage' } })).status, 502);
  } finally { setCallTextModelOverride(null); await cleanup(); }
});
