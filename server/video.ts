import { router, sendJson } from './http.ts';
import { requireProjectOwnerOrAdmin } from './project-access-routes.ts';

const model = 'gemini-omni-1.2-flash';
const active = new Set<string>();

export async function generateFootage(key: string, prompt: string, portrait: boolean, request = fetch): Promise<string> {
  const response = await request('https://generativelanguage.googleapis.com/v1beta/interactions', {
    method: 'POST', redirect: 'error', signal: AbortSignal.timeout(300000),
    headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key },
    body: JSON.stringify({
      model, input: prompt,
      response_format: { type: 'video', aspect_ratio: portrait ? '9:16' : '16:9', resolution: '1080p' },
    }),
  });
  if (!response.ok) throw new Error('Video provider returned HTTP ' + response.status);
  const body = await response.json() as {
    status?: string; steps?: { type: string; content?: { type: string; mime_type?: string; data?: string }[] }[];
  };
  const video = body.steps?.filter(step => step.type === 'model_output')
    .flatMap(step => step.content || []).find(item => item.type === 'video' && item.mime_type === 'video/mp4');
  if (body.status !== 'completed' || !video?.data || Buffer.from(video.data.slice(0,24),'base64').toString('ascii',4,8) !== 'ftyp') {
    throw new Error('No completed MP4 returned');
  }
  return video.data;
}

export function registerVideoRoutes(): void {
  const route = '/api/projects/:id/video';
  router.get(route, async (req,res) => {
    if (!await requireProjectOwnerOrAdmin(req,res,req.params.id)) return;
    sendJson(res,200,{ configured: Boolean(process.env.PORTAL_VIDEO_GEMINI_KEY), model });
  });
  router.post(route, async (req,res) => {
    if (!await requireProjectOwnerOrAdmin(req,res,req.params.id)) return;
    const { prompt, portrait, confirmCharge } = (req.body ?? {}) as Record<string,unknown>;
    if (req.authViaToken || confirmCharge !== true) return sendJson(res,403,{error:'Confirm paid generation from a signed-in browser.'});
    if (typeof prompt !== 'string' || !prompt.trim() || prompt.length > 4000 || typeof portrait !== 'boolean') {
      return sendJson(res,400,{ error:'Enter a prompt up to 4,000 characters and choose an orientation.' });
    }
    const key = process.env.PORTAL_VIDEO_GEMINI_KEY;
    if (!key) return sendJson(res,503,{error:'Set PORTAL_VIDEO_GEMINI_KEY on the server and restart the portal.'});
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res,409,{error:'A video is already generating for your account.'});
    active.add(user);
    try {
      const data = await generateFootage(key,prompt.trim(),portrait);
      res.setHeader('Cache-Control','no-store');
      sendJson(res,200,{data});
    } catch (error) {
      const detail = error instanceof Error && /^Video provider returned HTTP \d+$/.test(error.message) ? error.message + '. ' : '';
      sendJson(res,502,{error:detail+'No confirmed MP4. Check provider activity and billing before retrying.'});
    } finally { active.delete(user); }
  });
}
