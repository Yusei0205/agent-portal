import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import { config } from './config.ts';
import { getDb } from './db.ts';
import { getSetting, setSetting } from './settings.ts';
import type { renderInput } from './video-director.ts';
import { scrubEnvForShell } from './agent/env-scrub.ts';

/**
 * Runs server/video-render/render.py: ModernGL + GLSL render the director's shots, numpy builds the geometry and the
 * soundtrack, Pillow draws captions and previews, FFmpeg encodes the MP4.
 * PORTAL_VIDEO_PYTHON points at another Python; PORTAL_VIDEO_RENDERER at another script (tests use it).
 */
const SCRIPT = process.env.PORTAL_VIDEO_RENDERER || path.join(path.dirname(fileURLToPath(import.meta.url)), 'video-render', 'render.py');
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;

/**
 * Free-form shots run Python written by the AI (or posted in a plan) on this server, and freeform.py's checks are not a security
 * boundary: a script reached C functions through numpy. So they are off until an admin turns them on (Settings › Tools ›
 * Video renderer), and then only admins may use them.
 */
const FREEFORM_SETTING = 'video.freeform';
export const freeformEnabled = () => getSetting(getDb(), FREEFORM_SETTING) === 'true';
export const setFreeformEnabled = (on: boolean) => setSetting(getDb(), FREEFORM_SETTING, String(on));
export const INSTALL_HINT = 'pip install --user -r server/video-render/requirements.txt (Python 3.9+ with an OpenGL 3.3 driver)';

type Job = z.input<typeof renderInput>;
export type ReferenceImage = NonNullable<Job['images']>[number];

/** Piper voices the director can use. Each downloads once (about 60 MB) into the voice folder on first use. */
export const VOICES = [
  { id: 'en_US-lessac-medium', label: 'Lessac · US English, female', lang: 'English' },
  { id: 'en_US-amy-medium', label: 'Amy · US English, female', lang: 'English' },
  { id: 'en_US-ryan-medium', label: 'Ryan · US English, male', lang: 'English' },
  { id: 'en_GB-alan-medium', label: 'Alan · British English, male', lang: 'English' },
  { id: 'en_GB-jenny_dioco-medium', label: 'Jenny · British English, female', lang: 'English' },
  { id: 'zh_CN-huayan-medium', label: 'Huayan · Mandarin Chinese, female', lang: 'Mandarin Chinese' },
  { id: 'es_ES-davefx-medium', label: 'Davefx · Spanish, male', lang: 'Spanish' },
  { id: 'fr_FR-siwis-medium', label: 'Siwis · French, female', lang: 'French' },
  { id: 'de_DE-thorsten-medium', label: 'Thorsten · German, male', lang: 'German' },
] as const;
export const VOICE_IDS = VOICES.map(v => v.id) as [string, ...string[]];
export const voiceDir = () => {
  if (process.env.PORTAL_VIDEO_VOICE_DIR) return process.env.PORTAL_VIDEO_VOICE_DIR;
  try { return path.join(config.dataDir, 'video-voices'); } catch { return path.resolve('data', 'video-voices'); } // before the server has loaded its config (standalone tests)
};
export interface RendererStatus { ok: boolean; missing?: string[]; gpu?: string; error?: string; install: string; freeform?: boolean; freeformError?: string; cinetic?: boolean; cineticError?: string }

/** Which voices are already on this server (the others download when first used). */
export async function voiceStatus() {
  return Promise.all(VOICES.map(async v => ({ ...v, ready: await fs.access(path.join(voiceDir(), v.id + '.onnx')).then(() => true, () => false) })));
}

export function videoPython() { return process.env.PORTAL_VIDEO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'); }
/** The renderer's Python packages, next to render.py (also in dist/video-render). */
export const VIDEO_REQUIREMENTS = path.join(path.dirname(fileURLToPath(import.meta.url)), 'video-render', 'requirements.txt');

/** Run the script; every stdout line that is JSON goes to onLine, the last one is returned. */
function run(args: string[], opts: { signal?: AbortSignal; timeoutMs: number; onLine?: (line: any) => void }): Promise<any> {
  return new Promise((resolve, reject) => {
    opts.signal?.throwIfAborted();
    const child = spawn(videoPython(), [SCRIPT, ...args], { env:{...scrubEnvForShell(process.env),PYTHONDONTWRITEBYTECODE:'1'}, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
    let buffer = '', last: any = null, stderr = '', done = false;
    const finish = (error?: Error) => {
      if (done) return;
      done = true;
      clearTimeout(timer);
      opts.signal?.removeEventListener('abort', onAbort);
      if (child.exitCode === null) child.kill();
      error ? reject(error) : resolve(last);
    };
    const timer = setTimeout(() => finish(new Error('The renderer took too long and was stopped.')), opts.timeoutMs);
    const onAbort = () => finish(new Error('Cancelled'));
    opts.signal?.addEventListener('abort', onAbort, { once: true });
    child.stdout.on('data', chunk => {
      buffer += chunk;
      let at: number;
      while ((at = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, at).trim();
        buffer = buffer.slice(at + 1);
        try { last = JSON.parse(line); opts.onLine?.(last); } catch { /* not a JSON line */ }
      }
    });
    child.stderr.on('data', chunk => { stderr = (stderr + chunk).slice(-4000); });
    child.on('error', error => finish(new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? `Python was not found (${videoPython()}).` : error.message)));
    child.on('close', code => {
      if (code === 0) return finish();
      const detail = stderr.trim().split('\n').filter(Boolean).pop() || `exit code ${code}`;
      finish(new Error(detail));
    });
  });
}

let cached: { at: number; value: RendererStatus } | null = null;

/** Run each shot's scene program at the review instants, midpoint and boundaries. Resolves to the first problem found, or null when all is well. */
export async function checkPrograms(shots: { program?: string; canvas?: string; script?: string; look?: string; cinetic?: boolean }[], signal?: AbortSignal, seconds?: number, film?: { portrait: boolean; voice: string | null; images: ReferenceImage[] }): Promise<string | null> {
  if (!shots.some(s => s.program || s.canvas || s.script)) return null;
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-video-'));
  try {
    const file = path.join(dir, 'job.json');
    await fs.writeFile(file, JSON.stringify({ shots, ...(seconds ? { seconds } : {}), ...(film ? { portrait: film.portrait, voice: film.voice, images: await writeImages(dir, film.images) } : {}) }));
    // A film is timed at full size, up to a minute (freeform.py stops it at 90 s).
    const r = await run(['validate', file], { signal, timeoutMs: film ? 100_000 : 40_000 });
    return r?.ok ? null : String(r?.error || 'The scene program failed.');
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

export async function rendererStatus(force = false): Promise<RendererStatus> {
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.value;
  let value: RendererStatus;
  try {
    const r = await run(['check'], { timeoutMs: 30_000 });
    value = { ok: !!r?.ok, missing: r?.missing, gpu: r?.gpu, error: r?.ok ? undefined : r?.error, install: INSTALL_HINT, freeform: r?.freeform, freeformError: r?.freeformError, cinetic: r?.cinetic, cineticError: r?.cineticError };
  } catch (error) {
    value = { ok: false, error: (error as Error).message, install: INSTALL_HINT };
  }
  cached = { at: Date.now(), value };
  return value;
}

async function writeImages(dir: string, list: ReferenceImage[]): Promise<string[]> {
  const images: string[] = [];
  for (const [i, image] of list.entries()) {
    const file = path.join(dir, `image-${i + 1}.${image.mime_type === 'image/png' ? 'png' : image.mime_type === 'image/webp' ? 'webp' : 'jpg'}`);
    await fs.writeFile(file, Buffer.from(image.data, 'base64'));
    images.push(file);
  }
  return images;
}

async function stage(job: Job, extra: Record<string, unknown>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-video-'));
  const images = await writeImages(dir, job.images ?? []);
  const seed = [...JSON.stringify(job.plan)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const file = path.join(dir, 'job.json');
  await fs.writeFile(file, JSON.stringify({ portrait: job.portrait, seconds: job.seconds, music: job.plan.music, shots: job.plan.shots, images, seed, voice: job.voice ?? null, voiceDir: voiceDir(), ...extra, out: path.join(dir, 'video.mp4'), outDir: path.join(dir, 'preview') }));
  return { dir, file, out: path.join(dir, 'video.mp4') };
}

export async function reviewFrames(job: Job, signal?: AbortSignal) {
  const work = await stage(job, {});
  try {
    // A film's review also draws ten small frames a second to measure its pace (freeform.py stops it at 180 s).
    const result = await run(['review', work.file], {signal, timeoutMs:job.plan.shots[0]?.cinetic?190_000:120_000});
    const data = await fs.readFile(path.join(work.dir,'review.jpg'));
    return {data, issues:result.issues as string[], pace:(result.pace ?? []) as string[]};
  } finally { await fs.rm(work.dir,{recursive:true,force:true,maxRetries:10,retryDelay:200}); }
}

/** PNGs (base64) with captions: six per shot across the shot (`at` 0..1), or one per shot from an older renderer. */
export async function previewShots(job: Job, signal?: AbortSignal): Promise<{ shot: number; at?: number; data: string }[]> {
  const work = await stage(job, {});
  try {
    const r = await run(['preview', work.file], { signal, timeoutMs: 120_000 });
    const files: string[] = r?.files ?? [];
    const shots: number[] | undefined = r?.shots, at: number[] | undefined = r?.at;
    return await Promise.all(files.map(async (file, i) => ({ shot: shots?.[i] ?? i + 1, ...(at ? { at: at[i] } : {}), data: (await fs.readFile(file)).toString('base64') })));
  } finally { await fs.rm(work.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** Full renders get 20 minutes, or 40 seconds per second of video for long videos (200 minutes at 5 minutes). */
export const renderTimeoutMs = (seconds: number) => Math.max(20 * 60_000, seconds * 40_000);

/** The finished MP4 (1080p unless height says otherwise, H.264 + AAC). Rejects above the 25 MB session output limit. */
export async function renderVideo(job: Job, signal?: AbortSignal, onProgress?: (fraction: number) => void, height:number = job.resolution ?? 1080, clips?:Buffer[]): Promise<Buffer> {
  const work = await stage(job, { height });
  try {
    if(clips){
      if(clips.length!==job.plan.shots.length)throw new Error('Missing footage clips.');
      const paths=await Promise.all(clips.map(async (bytes,i)=>{
        const file=path.join(work.dir,i+'.mp4');
        await fs.writeFile(file,bytes);
        return file;
      }));
      const staged=JSON.parse(await fs.readFile(work.file,'utf8'));
      await fs.writeFile(work.file,JSON.stringify({...staged,clips:paths}));
    }
    await run(['render', work.file], { signal, timeoutMs: renderTimeoutMs(job.seconds), onLine: l => { if (typeof l.progress === 'number') onProgress?.(l.progress); } });
    const stat = await fs.stat(work.out);
    if (stat.size > MAX_VIDEO_BYTES) throw new Error('The video is larger than 25 MB. Choose a shorter duration or fewer shots.');
    return await fs.readFile(work.out);
  } finally { await fs.rm(work.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}
