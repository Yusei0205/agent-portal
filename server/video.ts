import { router, sendJson } from './http.ts';
import { requireProjectOwnerOrAdmin } from './project-access-routes.ts';
import { directVideo, directorInput, renderInput } from './video-director.ts';
import { previewShots, renderVideo, rendererStatus } from './video-render.ts';

const active = new Set<string>();
const progress = new Map<string, number>();

function invalidPlan(error: unknown) {
  return error instanceof SyntaxError || (error instanceof Error && (error.name === 'ZodError' || error.message === 'Invalid scene'));
}

export function registerVideoRoutes(): void {
  const route = '/api/projects/:id/video';
  const guard = async (req: any, res: any) => {
    if (!await requireProjectOwnerOrAdmin(req, res, req.params.id)) return false;
    if (req.authViaToken) { sendJson(res, 403, { error: 'Sign in through the portal to use AI director.' }); return false; }
    return true;
  };
  /** Renderer readiness: Python, ModernGL, numpy, Pillow, FFmpeg and an OpenGL context. */
  router.get(route, async (req, res) => {
    if (!await requireProjectOwnerOrAdmin(req, res, req.params.id)) return;
    sendJson(res, 200, await rendererStatus(req.query?.get('refresh') === '1'));
  });
  router.get(route + '/progress', async (req, res) => {
    if (!await guard(req, res)) return;
    sendJson(res, 200, { progress: progress.get(req.user!.id) ?? 0 });
  });
  /** The director model turns a brief into shots. The person picks the sign-in (provider), model and effort. */
  router.post(route + '/plan', async (req, res) => {
    if (!await guard(req, res)) return;
    const brief = directorInput.safeParse(req.body);
    if (!brief.success) return sendJson(res, 400, { error: 'Check the prompt, duration, model and reference files.' });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    try {
      const plan = await directVideo(brief.data, user);
      res.setHeader('Cache-Control', 'no-store');
      sendJson(res, 200, plan);
    } catch (error) {
      sendJson(res, 502, { error: invalidPlan(error) ? 'The model returned an invalid scene. Try a shorter brief, fewer shots or another model.' : 'Could not create a shot list. Check the selected sign-in and model, then retry.' });
    } finally { active.delete(user); }
  });
  /** One rendered frame per shot (PNG), so a plan can be judged before the full render. */
  router.post(route + '/preview', async (req, res) => {
    if (!await guard(req, res)) return;
    const input = renderInput.safeParse(req.body);
    if (!input.success) return sendJson(res, 400, { error: 'Invalid shot list or reference images.' });
    const status = await rendererStatus();
    if (!status.ok) return sendJson(res, 503, { error: 'The video renderer is not set up on this server.', renderer: status });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    try {
      res.setHeader('Cache-Control', 'no-store');
      sendJson(res, 200, { frames: await previewShots(input.data) });
    } catch (error) {
      sendJson(res, 502, { error: 'Could not render the preview. ' + (error as Error).message });
    } finally { active.delete(user); }
  });
  /** The MP4: GPU-rendered frames and a synthesized soundtrack, encoded by FFmpeg. */
  router.post(route + '/render', async (req, res) => {
    if (!await guard(req, res)) return;
    const input = renderInput.safeParse(req.body);
    if (!input.success) return sendJson(res, 400, { error: 'Invalid shot list or reference images.' });
    const status = await rendererStatus();
    if (!status.ok) return sendJson(res, 503, { error: 'The video renderer is not set up on this server.', renderer: status });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    progress.set(user, 0);
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    try {
      const video = await renderVideo(input.data, stop.signal, fraction => progress.set(user, fraction));
      res.setHeader('Cache-Control', 'no-store');
      sendJson(res, 200, { data: video.toString('base64') });
    } catch (error) {
      if (!stop.signal.aborted) sendJson(res, 502, { error: 'Could not render the video. ' + (error as Error).message });
    } finally { active.delete(user); progress.delete(user); }
  });
}
