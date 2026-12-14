import {test} from 'node:test';
import assert from 'node:assert/strict';
import {generateClip} from '../server/video-footage.ts';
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
