import { createReadStream } from 'node:fs';
import { pipeline } from 'node:stream/promises';
import { generateClip } from './video-footage.ts';
import { produce, productionInput } from './video-production.ts';
import { router, sendJson } from './http.ts';
import { requireProjectOwnerOrAdmin } from './project-access-routes.ts';
import { directVideo, directorInput, renderInput } from './video-director.ts';
import { saveVideo, listVideos, videoFile, videoScript, deleteVideo } from './video-library.ts';
import { freeformEnabled, previewShots, renderVideo, rendererStatus, voiceStatus } from './video-render.ts';

const active = new Set<string>();
const progress = new Map<string, number>();
/** What the server is doing for each person, newest last; the Video page shows it as "Behind the scenes". */
const logs = new Map<string, { at: number; text: string }[]>();
function note(user: string, text: string) {
  logs.set(user, [...(logs.get(user) ?? []), { at: Date.now(), text: text.slice(0, 400) }].slice(-80));
}
/** A film's pace note stays through its preview and render: it is the only word on what the director let pass. */
const fresh = (user: string, text: string, film = false) => { logs.set(user, film ? (logs.get(user) ?? []).filter(l => l.text.startsWith('Pace: ')) : []); note(user, text); };
const isFilm = (plan: { shots: { cinetic?: true }[] }) => plan.shots.some(s => s.cinetic);
/**
 * Each person's latest director job, kept apart from the request that started it: a refresh or a closed tab does not stop it,
 * and the page picks the result up again from /progress. Only Cancel (POST /direct/cancel) stops it.
 * shortcut: in memory, so a server restart forgets it; store it if jobs must survive restarts.
 */
interface DirectorJob {
  projectId: string; prompt: string; seconds: number; portrait: boolean; cinetic: string | null; stop: AbortController;
  busy: boolean; plan?: unknown; review?: unknown; error?: string;
}
const directorJobs = new Map<string, DirectorJob>();
/** Free-form scripts: only when an admin has turned them on in the portal, and only for admins (see freeformEnabled). */
const freeformAllowed = (req: { user?: { is_admin?: number } | null }) => freeformEnabled() && !!req.user?.is_admin;
const FREEFORM_OFF = 'Free-form scripts and Cinetic films are off: they run AI-written Python on this server. An admin can turn them on in Settings › Tools › Video renderer.';
const hasScript = (plan: { shots: { script?: string }[] } | undefined) => !!plan?.shots.some(s => s.script);
const why = (error: unknown) => (error instanceof Error ? error.message : String(error)).replace(/\s+/g, ' ').slice(0, 300);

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
    sendJson(res, 200, { ...await rendererStatus(req.query?.get('refresh') === '1'), freeformAllowed: freeformAllowed(req), footage: Boolean(process.env.PORTAL_VIDEO_FAL_KEY), voices: await voiceStatus() });
  });
  /** Finished videos kept on the server: list, play or download, delete. */
  router.get(route + '/library', async (req, res) => {
    if (!await guard(req, res)) return;
    const videos = await listVideos(req.user!.id, req.params.id);
    sendJson(res, 200, { videos, bytes: videos.reduce((n, v) => n + v.bytes, 0) });
  });
  router.get(route + '/library/:vid', async (req, res) => {
    if (!await guard(req, res)) return;
    const video = await videoFile(req.user!.id, req.params.vid);
    if (!video) return sendJson(res, 404, { error: 'Video not found.' });
    const { file, size } = video;
    const head = { 'Content-Type': 'video/mp4', 'Accept-Ranges': 'bytes', 'Cache-Control': 'private, no-store', 'Content-Disposition': 'inline; filename="kyuubit.mp4"' };
    // Byte ranges let the browser jump straight to a moment (the gallery thumbnail at 1 s, seeking in the player). Only the
    // asked bytes are read from disk.
    const m = /^bytes=(\d*)-(\d*)$/.exec(String(req.headers.range ?? ''));
    let start = 0, end = size - 1;
    if (m && (m[1] || m[2])) {
      start = m[1] ? Number(m[1]) : Math.max(0, size - Number(m[2]));
      end = m[1] && m[2] ? Math.min(Number(m[2]), size - 1) : size - 1;
      if (start >= size || start > end) {
        res.writeHead(416, { ...head, 'Content-Range': `bytes */${size}` });
        res.end();
        return;
      }
      res.writeHead(206, { ...head, 'Content-Length': end - start + 1, 'Content-Range': `bytes ${start}-${end}/${size}` });
    } else {
      res.writeHead(200, { ...head, 'Content-Length': size });
    }
    if (size === 0) { res.end(); return; }
    await pipeline(createReadStream(file, { start, end }), res).catch(() => { res.destroy(); });
  });
  /** The Python source of a Cinetic film, to keep or reuse. */
  router.get(route + '/library/:vid/script', async (req, res) => {
    if (!await guard(req, res)) return;
    const script = await videoScript(req.user!.id, req.params.id, req.params.vid);
    if (script === null) return sendJson(res, 404, { error: 'This video has no script.' });
    res.writeHead(200, { 'Content-Type': 'text/x-python; charset=utf-8', 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Disposition': 'attachment; filename="kyuubit-film.py"' });
    res.end(script);
  });
  router.delete(route + '/library/:vid', async (req, res) => {
    if (!await guard(req, res)) return;
    if (!await deleteVideo(req.user!.id, req.params.id, req.params.vid)) return sendJson(res, 404, { error: 'Video not found.' });
    sendJson(res, 200, { ok: true });
  });
  router.get(route + '/progress', async (req, res) => {
    if (!await guard(req, res)) return;
    const user = req.user!.id;
    const job = directorJobs.get(user);
    // The latest director job in this project, so a refreshed page can show its progress and result again.
    const director = job && job.projectId === req.params.id
      ? { busy: job.busy, prompt: job.prompt, seconds: job.seconds, portrait: job.portrait, ...(job.cinetic ? { cinetic: job.cinetic } : {}), plan: job.plan ?? null, review: job.review ?? null, error: job.error ?? null }
      : null;
    sendJson(res, 200, { progress: progress.get(user) ?? 0, busy: active.has(user), log: logs.get(user) ?? [], director });
  });
  router.post(route + '/direct', async (req,res) => {
    if (!await guard(req,res)) return;
    const parsed=productionInput.safeParse(req.body);
    if(!parsed.success) return sendJson(res,400,{error:'Check your prompt, images and review settings.'});
    if((parsed.data.freeform||parsed.data.cinetic||hasScript(parsed.data.refine?.plan))&&!freeformAllowed(req)) return sendJson(res,403,{error:FREEFORM_OFF});
    const user=req.user!.id;
    if(active.has(user)) return sendJson(res,409,{error:'A video is already generating for your account.'});
    active.add(user);
    fresh(user,'Preparing the visual brief');
    const stop=new AbortController();
    const job:DirectorJob={projectId:req.params.id,prompt:parsed.data.prompt.replace(/\nRequested adjustment: [\s\S]*$/,''),seconds:parsed.data.seconds,portrait:parsed.data.portrait,cinetic:parsed.data.cinetic,stop,busy:true};
    directorJobs.set(user,job);
    // The job runs on when the page is refreshed or closed: it is not tied to this request.
    try{
      const result=await produce(parsed.data,user,s=>note(user,s),stop.signal);
      Object.assign(job,result);
      res.setHeader('Cache-Control','no-store');
      sendJson(res,200,result);
    }catch(error){
      job.error=stop.signal.aborted?'Cancelled.':invalidPlan(error)?'Invalid shot list. Try a different model.':'Could not direct the video. '+why(error);
      if(stop.signal.aborted) note(user,'Cancelled');
      sendJson(res,stop.signal.aborted?499:502,{error:job.error});
    }finally{job.busy=false;active.delete(user);}
  });
  /** Cancel stops the person's running director job (a refresh does not). */
  router.post(route + '/direct/cancel', async (req,res) => {
    if (!await guard(req,res)) return;
    const job=directorJobs.get(req.user!.id);
    if(job?.busy) job.stop.abort(new Error('Cancelled'));
    sendJson(res,200,{ok:true,cancelled:!!job?.busy});
  });
  /** The director model turns a brief into shots. The person picks the sign-in (provider), model and effort. */
  router.post(route + '/plan', async (req, res) => {
    if (!await guard(req, res)) return;
    const brief = directorInput.safeParse(req.body);
    if (!brief.success) return sendJson(res, 400, { error: 'Check the prompt, duration, model and reference files.' });
    // A film is tried out with the uploaded pictures, which only /direct receives.
    if (brief.data.cinetic) return sendJson(res, 400, { error: 'Direct Cinetic films with /video/direct.' });
    if (brief.data.freeform && !freeformAllowed(req)) return sendJson(res, 403, { error: FREEFORM_OFF });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    fresh(user, 'Planning started');
    try {
      const plan = await directVideo(brief.data, user, text => note(user, text));
      res.setHeader('Cache-Control', 'no-store');
      sendJson(res, 200, plan);
    } catch (error) {
      note(user, 'Failed: ' + why(error));
      console.error('[video] director failed:', why(error));
      sendJson(res, 502, { error: invalidPlan(error) ? 'The model returned an invalid scene. Try a shorter brief, fewer shots or another model.' : 'Could not create a shot list: ' + why(error) });
    } finally { active.delete(user); }
  });
  /** One rendered frame per shot (PNG), so a plan can be judged before the full render. */
  router.post(route + '/preview', async (req, res) => {
    if (!await guard(req, res)) return;
    const input = renderInput.safeParse(req.body);
    if (!input.success) return sendJson(res, 400, { error: 'Invalid shot list or reference images.' });
    if (hasScript(input.data.plan) && !freeformAllowed(req)) return sendJson(res, 403, { error: FREEFORM_OFF });
    const status = await rendererStatus();
    if (!status.ok) return sendJson(res, 503, { error: 'The video renderer is not set up on this server.', renderer: status });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    fresh(user, `Rendering ${input.data.plan.shots.length} preview frame(s) with ModernGL on ${status.gpu ?? 'the GPU'}`, isFilm(input.data.plan));
    try {
      res.setHeader('Cache-Control', 'no-store');
      const frames = await previewShots(input.data);
      note(user, 'Preview ready');
      sendJson(res, 200, { frames });
    } catch (error) {
      note(user, 'Failed: ' + why(error));
      sendJson(res, 502, { error: 'Could not render the preview. ' + (error as Error).message });
    } finally { active.delete(user); }
  });
  // Paid generation is separate from preview, local export and automatic retries.
  router.post(route + '/footage', async(req,res)=>{
    if(!await guard(req,res))return;
    const {confirmClips,...job}=(req.body??{}) as Record<string,unknown>;
    const parsed=renderInput.safeParse(job);
    if(!parsed.success||!parsed.data.plan.shots.every(s=>s.footage))return sendJson(res,400,{error:'Every shot needs a footage prompt.'});
    if(hasScript(parsed.data.plan)&&!freeformAllowed(req))return sendJson(res,403,{error:FREEFORM_OFF});
    const input=parsed.data;
    if(confirmClips!==input.plan.shots.length)return sendJson(res,403,{error:'Confirm the exact number of paid clips.'});
    const key=process.env.PORTAL_VIDEO_FAL_KEY;
    if(!key)return sendJson(res,503,{error:'Configure PORTAL_VIDEO_FAL_KEY and restart.'});
    const user=req.user!.id;
    if(active.has(user))return sendJson(res,409,{error:'A video is already generating for your account.'});
    active.add(user);
    const stop=new AbortController();
    res.on('close',()=>{if(!res.writableEnded)stop.abort();});
    fresh(user,'Generating paid footage');
    try{
      const clips:Buffer[]=[];
      for(const shot of input.plan.shots){
        stop.signal.throwIfAborted();
        note(user,'Generating clip '+(clips.length+1)+' of '+input.plan.shots.length);
        clips.push(await generateClip(key,shot.footage!,input.portrait,stop.signal));
      }
      stop.signal.throwIfAborted();
      note(user,'Composing video and audio');
      const video=await renderVideo(input,stop.signal,n=>progress.set(user,n),input.resolution,clips);
      res.setHeader('Cache-Control','no-store');
      const saved=await saveVideo(user,req.params.id,input.title??'',input.seconds,video).catch(()=>null);
      sendJson(res,200,{data:video.toString('base64'),id:saved?.id});
    }catch{
      if(!stop.signal.aborted)sendJson(res,502,{error:'No finished MP4. Check fal.ai activity and billing before retrying.'});
    }finally{active.delete(user);progress.delete(user);}
  });
  /** The MP4: GPU-rendered frames and a synthesized soundtrack, encoded by FFmpeg. */
  router.post(route + '/render', async (req, res) => {
    if (!await guard(req, res)) return;
    const input = renderInput.safeParse(req.body);
    if (!input.success) return sendJson(res, 400, { error: 'Invalid shot list or reference images.' });
    if (hasScript(input.data.plan) && !freeformAllowed(req)) return sendJson(res, 403, { error: FREEFORM_OFF });
    const status = await rendererStatus();
    if (!status.ok) return sendJson(res, 503, { error: 'The video renderer is not set up on this server.', renderer: status });
    const user = req.user!.id;
    if (active.has(user)) return sendJson(res, 409, { error: 'A video is already generating for your account.' });
    active.add(user);
    progress.set(user, 0);
    fresh(user, `Rendering ${input.data.seconds}s of video on ${status.gpu ?? 'the GPU'}, then encoding with FFmpeg`, isFilm(input.data.plan));
    if (input.data.voice) note(user, `Voice-over with ${input.data.voice}: the voice file (about 60 MB) downloads the first time it is used`);
    let last = 0;
    const stop = new AbortController();
    res.on('close', () => { if (!res.writableEnded) stop.abort(); });
    try {
      const video = await renderVideo(input.data, stop.signal, fraction => { progress.set(user, fraction); if (fraction >= last + 0.1) { last = Math.floor(fraction * 10) / 10; note(user, `Frames rendered: ${Math.round(fraction * 100)}%`); } });
      note(user, `Encoded MP4 (${Math.round(video.length / 1024)} KB)`);
      res.setHeader('Cache-Control', 'no-store');
      const saved = await saveVideo(user, req.params.id, input.data.title ?? '', input.data.seconds, video, input.data.plan.shots.find(s => s.cinetic)?.script).catch((e) => { console.error("[video] library save failed:", why(e)); return null; });
      sendJson(res, 200, { data: video.toString('base64'), id: saved?.id });
    } catch (error) {
      note(user, stop.signal.aborted ? 'Cancelled' : 'Failed: ' + why(error));
      if (!stop.signal.aborted) sendJson(res, 502, { error: 'Could not render the video. ' + (error as Error).message });
    } finally { active.delete(user); progress.delete(user); }
  });
}
