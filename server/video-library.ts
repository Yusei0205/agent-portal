import { promises as fs } from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { config } from './config.ts';

/**
 * Finished videos kept on the server so a refresh does not lose them, and so a person can see what is stored and delete it.
 * One folder per person under the data directory (never the repository): <id>.mp4 plus <id>.json with the details.
 */
export interface LibraryVideo { id: string; projectId: string; title: string; seconds: number; bytes: number; createdAt: string }

const ID = /^[0-9a-f-]{36}$/;
const dirFor = (userId: string) => path.join(config.dataDir, 'videos', userId.replace(/[^\w-]/g, '_'));

export async function saveVideo(userId: string, projectId: string, title: string, seconds: number, mp4: Buffer): Promise<LibraryVideo> {
  const dir = dirFor(userId);
  await fs.mkdir(dir, { recursive: true });
  const meta: LibraryVideo = { id: randomUUID(), projectId, title: title.trim().slice(0, 200) || 'Untitled video', seconds, bytes: mp4.length, createdAt: new Date().toISOString() };
  await fs.writeFile(path.join(dir, meta.id + '.mp4'), mp4);
  await fs.writeFile(path.join(dir, meta.id + '.json'), JSON.stringify(meta));
  return meta;
}

export async function listVideos(userId: string, projectId: string): Promise<LibraryVideo[]> {
  const dir = dirFor(userId);
  const names = await fs.readdir(dir).catch(() => [] as string[]);
  const out: LibraryVideo[] = [];
  for (const name of names.filter(n => n.endsWith('.json'))) {
    try {
      const meta = JSON.parse(await fs.readFile(path.join(dir, name), 'utf8')) as LibraryVideo;
      if (meta.projectId === projectId && ID.test(meta.id)) out.push(meta);
    } catch { /* a damaged entry is skipped */ }
  }
  return out.sort((a, b) => b.createdAt.localeCompare(a.createdAt));
}

export async function readVideo(userId: string, id: string): Promise<Buffer | null> {
  if (!ID.test(id)) return null;
  return fs.readFile(path.join(dirFor(userId), id + '.mp4')).catch(() => null);
}

/** True when something was deleted. */
export async function deleteVideo(userId: string, projectId: string, id: string): Promise<boolean> {
  if (!ID.test(id)) return false;
  const dir = dirFor(userId);
  const meta = JSON.parse(await fs.readFile(path.join(dir, id + '.json'), 'utf8').catch(() => 'null')) as LibraryVideo | null;
  if (!meta || meta.projectId !== projectId) return false;
  await Promise.all([fs.rm(path.join(dir, id + '.mp4'), { force: true }), fs.rm(path.join(dir, id + '.json'), { force: true })]);
  return true;
}
