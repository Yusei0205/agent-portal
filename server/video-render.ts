import { spawn } from 'node:child_process';
import { promises as fs } from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type { z } from 'zod';
import type { renderInput } from './video-director.ts';

/**
 * Runs server/video-render/render.py: ModernGL + GLSL render the director's shots, numpy builds the geometry and the
 * soundtrack, Pillow draws captions and previews, FFmpeg encodes the MP4.
 * PORTAL_VIDEO_PYTHON points at another Python; PORTAL_VIDEO_RENDERER at another script (tests use it).
 */
const SCRIPT = process.env.PORTAL_VIDEO_RENDERER || path.join(path.dirname(fileURLToPath(import.meta.url)), 'video-render', 'render.py');
export const MAX_VIDEO_BYTES = 25 * 1024 * 1024;
export const INSTALL_HINT = 'pip install -r server/video-render/requirements.txt (Python 3.10+ with an OpenGL 3.3 driver; FFmpeg on PATH or via imageio-ffmpeg)';

type Job = z.infer<typeof renderInput>;
export interface RendererStatus { ok: boolean; missing?: string[]; gpu?: string; error?: string; install: string }

function python() { return process.env.PORTAL_VIDEO_PYTHON || (process.platform === 'win32' ? 'python' : 'python3'); }

/** Run the script; every stdout line that is JSON goes to onLine, the last one is returned. */
function run(args: string[], opts: { signal?: AbortSignal; timeoutMs: number; onLine?: (line: any) => void }): Promise<any> {
  return new Promise((resolve, reject) => {
    const child = spawn(python(), [SCRIPT, ...args], { stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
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
    child.on('error', error => finish(new Error((error as NodeJS.ErrnoException).code === 'ENOENT' ? `Python was not found (${python()}).` : error.message)));
    child.on('close', code => {
      if (code === 0) return finish();
      const detail = stderr.trim().split('\n').filter(Boolean).pop() || `exit code ${code}`;
      finish(new Error(detail));
    });
  });
}

let cached: { at: number; value: RendererStatus } | null = null;

export async function rendererStatus(force = false): Promise<RendererStatus> {
  if (!force && cached && Date.now() - cached.at < 30_000) return cached.value;
  let value: RendererStatus;
  try {
    const r = await run(['check'], { timeoutMs: 30_000 });
    value = { ok: !!r?.ok, missing: r?.missing, gpu: r?.gpu, error: r?.ok ? undefined : r?.error, install: INSTALL_HINT };
  } catch (error) {
    value = { ok: false, error: (error as Error).message, install: INSTALL_HINT };
  }
  cached = { at: Date.now(), value };
  return value;
}

async function stage(job: Job, extra: Record<string, unknown>) {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-video-'));
  const images: string[] = [];
  for (const [i, image] of job.images.entries()) {
    const file = path.join(dir, `image-${i + 1}.${image.mime_type === 'image/png' ? 'png' : image.mime_type === 'image/webp' ? 'webp' : 'jpg'}`);
    await fs.writeFile(file, Buffer.from(image.data, 'base64'));
    images.push(file);
  }
  const seed = [...JSON.stringify(job.plan)].reduce((n, c) => (n * 31 + c.charCodeAt(0)) >>> 0, 7);
  const file = path.join(dir, 'job.json');
  await fs.writeFile(file, JSON.stringify({ portrait: job.portrait, seconds: job.seconds, music: job.plan.music, shots: job.plan.shots, images, seed, ...extra, out: path.join(dir, 'video.mp4'), outDir: path.join(dir, 'preview') }));
  return { dir, file, out: path.join(dir, 'video.mp4') };
}

/** One PNG per shot (base64), drawn at the middle of the shot with its caption. */
export async function previewShots(job: Job, signal?: AbortSignal): Promise<{ shot: number; data: string }[]> {
  const work = await stage(job, {});
  try {
    const r = await run(['preview', work.file], { signal, timeoutMs: 120_000 });
    const files: string[] = r?.files ?? [];
    return await Promise.all(files.map(async (file, i) => ({ shot: i + 1, data: (await fs.readFile(file)).toString('base64') })));
  } finally { await fs.rm(work.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** The finished MP4 (720p unless height says otherwise, H.264 + AAC). Rejects above the 25 MB session output limit. */
export async function renderVideo(job: Job, signal?: AbortSignal, onProgress?: (fraction: number) => void, height = 720): Promise<Buffer> {
  const work = await stage(job, { height });
  try {
    await run(['render', work.file], { signal, timeoutMs: 15 * 60_000, onLine: l => { if (typeof l.progress === 'number') onProgress?.(l.progress); } });
    const stat = await fs.stat(work.out);
    if (stat.size > MAX_VIDEO_BYTES) throw new Error('The video is larger than 25 MB. Choose a shorter duration or fewer shots.');
    return await fs.readFile(work.out);
  } finally { await fs.rm(work.dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}

/** Join generated MP4 clips into one video: cropped to the format, captioned, with a synthesized soundtrack. */
export async function composeClips(clips: Buffer[], captions: string[], opts: { portrait: boolean; music: boolean; clipSeconds: number }, signal?: AbortSignal, onProgress?: (fraction: number) => void, height = 720): Promise<Buffer> {
  const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'portal-video-'));
  try {
    const files = await Promise.all(clips.map(async (bytes, i) => { const f = path.join(dir, `clip-${i + 1}.mp4`); await fs.writeFile(f, bytes); return f; }));
    const out = path.join(dir, 'video.mp4'), job = path.join(dir, 'job.json');
    await fs.writeFile(job, JSON.stringify({ clips: files, captions, portrait: opts.portrait, music: opts.music, clipSeconds: opts.clipSeconds, height, out, seed: clips.length * 17 }));
    await run(['compose', job], { signal, timeoutMs: 10 * 60_000, onLine: l => { if (typeof l.progress === 'number') onProgress?.(l.progress); } });
    const stat = await fs.stat(out);
    if (stat.size > MAX_VIDEO_BYTES) throw new Error('The video is larger than 25 MB. Choose a shorter duration.');
    return await fs.readFile(out);
  } finally { await fs.rm(dir, { recursive: true, force: true, maxRetries: 10, retryDelay: 200 }); }
}
