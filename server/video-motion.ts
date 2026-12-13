import { promises as fs } from 'node:fs';
import path from 'node:path';
import { z } from 'zod';
import { renderMotion, type MotionPlan } from '../web/src/lib/video-render.js';
import { findBrowser } from './docimage.ts';

const plan = z.object({
  scenes: z.array(z.object({
    title: z.string().trim().min(1).max(72),
    image: z.string().regex(/^[\w -]+\.(png|jpe?g|webp)$/i).optional(),
  }).strict()).min(1).max(6),
  portrait: z.boolean().default(false),
  theme: z.enum(['night', 'mint', 'dawn']).default('night'),
  seconds: z.number().int().min(2).max(6).default(4),
}).strict();

export const VIDEO_GUIDANCE = `- For motion graphics, short title sequences and video explainers, use the portal video renderer instead of writing Python or installing encoders. Write video.storyboard.json in the run folder (outside repos) with e.g. {"theme":"night","portrait":false,"seconds":4,"scenes":[{"title":"A new beginning","image":"cover.jpg"},{"title":"What comes next?"}]}. Choose night, dawn or mint, 2–6 seconds per scene, 1–6 scenes, concise titles up to 72 characters. Optional images must be existing PNG/JPEG/WebP files up to 5 MB beside the storyboard with simple names. Omit image for animated abstract graphics. The portal renders a silent HD video after your turn and adds it to Outputs. Do not claim success before rendering. For 3D scenes planned by an AI director with music, the person uses Create → Video → AI director.`;

async function readRegularFile(file: string, limit: number) {
  const stat = await fs.lstat(file);
  if (!stat.isFile() || stat.size > limit) throw new Error('Video input is not a regular file or exceeds the size limit.');
  return fs.readFile(file);
}

async function encode(input: MotionPlan, signal: AbortSignal) {
  const { chromium } = await import('playwright-core');
  const executablePath = findBrowser();
  const browser = await chromium.launch(executablePath ? { executablePath } : { channel: process.env.PLAYWRIGHT_CHANNEL || 'chrome' });
  const close = () => { void browser.close().catch(() => {}); };
  const timeout = setTimeout(close, 60000);
  signal.addEventListener('abort', close, { once: true });
  try {
    signal.throwIfAborted();
    const page = await browser.newPage();
    await page.route('**/*', route => route.abort());
    // Only the bundled renderer is executable. The storyboard is passed as data.
    await page.addScriptTag({content: 'window.renderMotion = ' + renderMotion.toString()});
    return await page.evaluate(async data => {
      const blob = await (globalThis as any).renderMotion(data);
      const bytes = new Uint8Array(await blob.arrayBuffer());
      if (!bytes.length || bytes.length > 25 * 1024 * 1024) throw new Error('Video exceeds the 25 MB session output limit. Shorten the storyboard.');
      let raw = '';
      for (let i=0; i<bytes.length; i+=32768) raw += String.fromCharCode(...bytes.subarray(i,i+32768));
      return { base64: btoa(raw), extension: blob.type === 'video/mp4' ? 'mp4' : 'webm' };
    }, input);
  } finally {
    clearTimeout(timeout);
    signal.removeEventListener('abort', close);
    await browser.close();
  }
}

export async function renderSessionVideo(workDir: string, baseline: Map<string,string>, signal: AbortSignal, onStart: () => void) {
  const name = 'video.storyboard.json';
  const file = path.join(workDir, name);
  const stat = await fs.lstat(file).catch((err: NodeJS.ErrnoException) => {
    if (err.code !== 'ENOENT') throw err;
    return null;
  });
  if (!stat || baseline.get(name) === `${stat.size}:${Math.round(stat.mtimeMs)}`) return;
  const input = plan.parse(JSON.parse((await readRegularFile(file, 16384)).toString('utf8')));
  onStart();
  for (const scene of input.scenes) {
    if (!scene.image) continue;
    const data = await readRegularFile(path.join(workDir,scene.image), 5 * 1024 * 1024);
    const type = path.extname(scene.image).slice(1).toLowerCase().replace(/^jpg$/, 'jpeg');
    scene.image = `data:image/${type};base64,${data.toString('base64')}`;
  }
  const result = await encode(input, signal);
  signal.throwIfAborted();
  const output = `motion-${Date.now()}.${result.extension}`;
  await fs.writeFile(path.join(workDir,output), Buffer.from(result.base64,'base64'), {flag:'wx'});
  return output;
}
