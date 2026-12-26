/**
 * Realistic footage: the director model writes one text-to-video prompt per shot, a generative video model (Wan 2.2
 * on fal.ai) makes each clip, and the renderer joins them with captions and a synthesized soundtrack.
 * The key comes from PORTAL_VIDEO_FAL_KEY. Every clip is a paid request. Caller must get explicit confirmation.
 */
const MODEL = 'fal-ai/wan/v2.2-a14b/text-to-video';

const FAL_HOST = /(^|\.)fal\.(run|ai|media)$/;

function trusted(url: string) {
  const u = new URL(url);
  if (u.username || u.password || u.port || u.protocol !== 'https:' || !FAL_HOST.test(u.hostname)) throw new Error('The video provider returned an unexpected address.');
  return u.toString();
}

/** One clip as MP4 bytes. `request` is injectable for tests. */
export async function generateClip(key: string, prompt: string, portrait: boolean, signal?: AbortSignal, request: typeof fetch = fetch, pollMs = 4000): Promise<Buffer> {
  signal=AbortSignal.any([AbortSignal.timeout(600000),...(signal?[signal]:[])]);
  const headers = { Authorization: 'Key ' + key, 'Content-Type': 'application/json' };
  const call = async (url: string, init?: RequestInit) => {
    if(new URL(url).origin!=='https://queue.fal.run') throw new Error('Unexpected provider queue address.');
    const r = await request(url, { redirect: 'error', signal, headers, ...init });
    if (!r.ok) throw new Error(`Video provider returned HTTP ${r.status}${r.status === 401 || r.status === 403 ? ' (check PORTAL_VIDEO_FAL_KEY and your fal.ai balance)' : ''}`);
    return r.json() as Promise<any>;
  };
  const queued = await call('https://queue.fal.run/' + MODEL, {
    method: 'POST',
    body: JSON.stringify({ prompt, aspect_ratio: portrait ? '9:16' : '16:9', resolution: '720p', enable_prompt_expansion: true, enable_output_safety_checker: true, num_frames: 81, frames_per_second: 16 }),
  });
  const statusUrl = trusted(queued.status_url), resultUrl = trusted(queued.response_url);
  const deadline = Date.now() + 10 * 60_000;
  for (;;) {
    const s = await call(statusUrl);
    if (s.status === 'COMPLETED') break;
    if (s.status !== 'IN_QUEUE' && s.status !== 'IN_PROGRESS') throw new Error('The video provider stopped the request (' + String(s.status) + ').');
    if (Date.now() > deadline) throw new Error('The video provider took longer than 10 minutes.');
    await new Promise(r => setTimeout(r, pollMs));
  }
  const result = await call(resultUrl);
  const file = await request(trusted(String(result?.video?.url)), { redirect: 'error', signal });
  if (!file.ok) throw new Error('Could not download the clip (HTTP ' + file.status + ').');
  if(!file.body)throw new Error('Empty video download.');
  const reader=file.body.getReader(), chunks:Uint8Array[]=[];
  let total=0;
  try {
    for(;;){
      const {done,value}=await reader.read();
      if(done)break;
      total+=value.length;
      if(total>32*1024*1024)throw new Error('The generated clip exceeds 32 MB.');
      chunks.push(value);
    }
  } finally { await reader.cancel(); }
  const bytes = Buffer.concat(chunks);
  if (bytes.toString('ascii', 4, 8) !== 'ftyp') throw new Error('The video provider did not return an MP4.');
  return bytes;
}
