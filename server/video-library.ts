import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.ts';

/**
 * Finished videos kept on the server so a refresh does not lose them, and so a person can see what is stored and delete it.
 * One folder per person under the data directory (never the repository): <id>.mp4 plus <id>.json with the details.
 */
export interface LibraryVideo { id: string; projectId: string; title: string; seconds: number; bytes: number; createdAt: string; /** The film's Python source is kept beside it. */ script?: true }

const ID = /^[0-9a-f-]{36}$/;
const dirFor = (userId: string) => path.join(config.dataDir, 'videos', userId.replace(/[^\w-]/g, '_'));

export async function saveVideo(userId: string, projectId: string, title: string, seconds: number, mp4: Buffer, script?: string): Promise<LibraryVideo> {
  const dir = dirFor(userId);
  await fs.mkdir(dir, { recursive: true });
  const meta: LibraryVideo = { id: randomUUID(), projectId, title: title.trim().slice(0, 200) || 'Untitled video', seconds, bytes: mp4.length, createdAt: new Date().toISOString(), ...(script ? { script: true } : {}) };
  await fs.writeFile(path.join(dir, meta.id + '.mp4'), mp4);
  if (script) await fs.writeFile(path.join(dir, meta.id + '.py'), script);
  await fs.writeFile(path.join(dir, meta.id + '.json'), JSON.stringify(meta));
  return meta;
}

export async function listVideos(userId: string, projectId: string): Promise<LibraryVideo[]> {
  const dir = dirFor(userId);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  // A crash between writing a video and its details leaves an .mp4 nothing lists or deletes: remove it once it is an hour old
  // (younger ones may be a save in progress).
  for (const name of names.filter(n => n.endsWith('.mp4') && !names.includes(n.slice(0, -4) + '.json'))) {
    const file = path.join(dir, name);
    const st = await fs.stat(file).catch(() => null);
    if (st && Date.now() - st.mtimeMs > 3_600_000) await Promise.all([file, file.slice(0, -4) + '.py'].map(f => fs.rm(f, { force: true })));
  }
  const out: LibraryVideo[] = [];
  for (const name of names.filter(n => n.endsWith('.json'))) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as LibraryVideo;
      if (meta.projectId === projectId && ID.test(meta.id)) out.push(meta);
    } catch { /* a damaged entry is skipped */ }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

/** The video's file and size, without reading it: the gallery asks for small byte ranges (thumbnails, seeking). */
export async function videoFile(userId: string, id: string): Promise<{ file: string; size: number } | null> {
  if (!ID.test(id)) return null;
  const file = path.join(dirFor(userId), id + '.mp4');
  return fs.stat(file).then(st => ({ file, size: st.size }), () => null);
}

/** The Python source of a saved film, or null when it has none. */
export async function videoScript(userId: string, projectId: string, id: string): Promise<string | null> {
  if (!(await listVideos(userId, projectId)).some(v => v.id === id && v.script)) return null;
  return fs.readFile(path.join(dirFor(userId), id + '.py'), 'utf8').catch(() => null);
}

/** True when something was deleted. */
export async function deleteVideo(userId: string, projectId: string, id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  const dir = dirFor(userId);
  const meta = JSON.parse(await fs.readFile(path.join(dir, id + '.json'), 'utf8').catch(() => 'null')) as LibraryVideo | null;
  if (!meta || meta.projectId !== projectId) return false;
  await Promise.all(['.mp4', '.py', '.json'].map(ext => fs.rm(path.join(dir, id + ext), { force: true })));
  return true;
}
