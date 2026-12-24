/** Citations: where a claim comes from, and the mechanical check that the source says what is claimed. */
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { config } from './config.ts';
import { git } from './git.ts';
import { repoRefDir } from './repos.ts';
import { restoreFile } from './durable-files.ts';
import { convertToMarkdown } from './convert.ts';
import { splitPassages } from './knowledge-answer.ts';
import { redactSecrets } from './agentcore-memory.ts';
import { getKnowledgeRepository } from './repositories/knowledge.ts';
import { getAiAttachmentRepository } from './repositories/ai-attachments.ts';
import { getSessionsRepository } from './repositories/sessions.ts';

export const EXCERPT_CHARS = 1500;

export type Citation =
  | { kind: 'repo'; repo: string; path: string; lines: [number, number]; commit: string }
  | { kind: 'doc'; doc: string; section: string }
  | { kind: 'attachment'; name: string; lines: [number, number] }
  | { kind: 'run'; command: string }
  | { kind: 'person'; by: string; at: string; statement: string };

/** `cache`: one per request, so a citation, a run's events or a converted attachment is read once. */
export interface ResolveContext { projectId: string; projectSlug: string; runId?: string; attachmentIds?: string[]; cache?: Map<string, Promise<unknown>> }

function memo<T>(ctx: ResolveContext, key: string, fn: () => Promise<T>): Promise<T> {
  if (!ctx.cache) return fn();
  let p = ctx.cache.get(key) as Promise<T> | undefined;
  if (!p) { p = fn(); ctx.cache.set(key, p); }
  return p;
}
export type Resolved = { ok: true; excerpt: string; hash: string; ref: string } | { ok: false; reason: string };

function str(o: Record<string, unknown>, k: string, where: string): string {
  const v = o[k];
  if (typeof v !== 'string' || !v.trim()) throw new Error(`${where}.${k} must be a non-empty string`);
  return v;
}

function lines(o: Record<string, unknown>, where: string): [number, number] {
  const l = o.lines;
  if (!Array.isArray(l) || l.length !== 2 || !l.every((n) => Number.isInteger(n) && n >= 1) || l[0] > l[1]) {
    throw new Error(`${where}.lines must be [start, end] with 1 <= start <= end`);
  }
  return [l[0], l[1]];
}

export function parseCitation(v: unknown, where: string, opts: { allowPerson?: boolean } = {}): Citation {
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new Error(`${where} must be a citation object`);
  const o = v as Record<string, unknown>;
  switch (o.kind) {
    case 'repo': {
      const commit = str(o, 'commit', where);
      if (!/^[0-9a-f]{7,40}$/i.test(commit)) throw new Error(`${where}.commit must be a git commit hash`);
      return { kind: 'repo', repo: str(o, 'repo', where), path: str(o, 'path', where), lines: lines(o, where), commit };
    }
    case 'doc': return { kind: 'doc', doc: str(o, 'doc', where), section: str(o, 'section', where) };
    case 'attachment': return { kind: 'attachment', name: str(o, 'name', where), lines: lines(o, where) };
    case 'run': return { kind: 'run', command: str(o, 'command', where) };
    case 'person':
      if (!opts.allowPerson) throw new Error(`${where}: a person citation cannot be written by the agent`);
      return { kind: 'person', by: str(o, 'by', where), at: str(o, 'at', where), statement: str(o, 'statement', where) };
    default: throw new Error(`${where}.kind must be repo, doc, attachment or run`);
  }
}

const missing = (why: string): Resolved => ({ ok: false, reason: `source missing: ${why}` });

function done(text: string, ref: string): Resolved {
  const excerpt = redactSecrets(text).slice(0, EXCERPT_CHARS);
  return { ok: true, excerpt, hash: createHash('sha256').update(excerpt).digest('hex'), ref };
}

function slice(text: string, [a, b]: [number, number]): string | null {
  const all = text.replace(/\r\n/g, '\n').split('\n');
  return a > all.length ? null : all.slice(a - 1, b).join('\n');
}

/** The command of a shell tool call from its recorded input (JSON with `command`/`cmd`, else the text itself). */
function commandOf(toolInput: unknown): string {
  const raw = typeof toolInput === 'string' ? toolInput : JSON.stringify(toolInput ?? '');
  try {
    const v = JSON.parse(raw) as unknown;
    if (v && typeof v === 'object') { const o = v as Record<string, unknown>; return String(o.command ?? o.cmd ?? ''); }
    return String(v);
  } catch { return raw; }
}

async function resolveRepo(c: Extract<Citation, { kind: 'repo' }>, ctx: ResolveContext): Promise<Resolved> {
  const rel = path.posix.normalize(c.path.replace(/\\/g, '/'));
  if (path.isAbsolute(c.path) || path.posix.isAbsolute(rel) || rel === '..' || rel.startsWith('../') || /[\\/]/.test(c.repo) || ['', '.', '..'].includes(c.repo)) {
    return missing(`${c.repo}:${c.path} is outside the repository`);
  }
  const cwd = repoRefDir(ctx.projectSlug, c.repo);
  if (!fs.existsSync(cwd)) return missing(`repository ${c.repo} is not cloned; sync the repository`);
  try { await git(['cat-file', '-e', `${c.commit}^{commit}`], { cwd }); } catch {
    return missing(`commit ${c.commit} is not in the clone of ${c.repo}; sync the repository`);
  }
  let text: string;
  try { text = (await git(['show', `${c.commit}:${rel}`], { cwd })).stdout; } catch {
    return missing(`${rel} does not exist at ${c.commit}`);
  }
  const got = slice(text, c.lines);
  if (got === null) return missing(`${rel} has fewer than ${c.lines[0]} lines at ${c.commit}`);
  return done(got, `${c.repo}@${c.commit}:${rel}:${c.lines[0]}-${c.lines[1]}`);
}

async function resolveDoc(c: Extract<Citation, { kind: 'doc' }>, ctx: ResolveContext): Promise<Resolved> {
  // Staged names are `<origname>-<first 6 chars of id>.md`; a full id is accepted too.
  const stem = c.doc.replace(/\.md$/i, '');
  const prefix = stem.slice(stem.lastIndexOf('-') + 1);
  const docs = await getKnowledgeRepository().listDocs(ctx.projectId);
  const doc = docs.find((d) => d.id === stem) ?? (prefix.length >= 6 ? docs.find((d) => d.id.startsWith(prefix)) : undefined);
  if (!doc) return missing(`document ${c.doc} is not in this project`);
  const file = path.join(config.dataDir, 'projects', ctx.projectSlug, 'docs', 'md', `${doc.id}.md`);
  if (!(await restoreFile(file))) return missing(`the text of ${c.doc} is not available`);
  const want = c.section.trim().toLowerCase();
  let md: string;
  try { md = fs.readFileSync(file, 'utf8'); } catch { return missing(`the text of ${c.doc} cannot be read`); }
  const hit = splitPassages(doc.id, doc.name, md).filter((p) => p.heading.toLowerCase() === want);
  if (!hit.length) return missing(`${c.doc} has no section "${c.section}"`);
  return done(hit.map((p) => p.text).join('\n\n'), `doc:${doc.id}#${c.section}`);
}

async function resolveAttachment(c: Extract<Citation, { kind: 'attachment' }>, ctx: ResolveContext): Promise<Resolved> {
  for (const id of ctx.attachmentIds ?? []) {
    const a = await getAiAttachmentRepository().getByIdForProject(id, ctx.projectId);
    if (!a || a.original_name !== c.name) continue;
    if (!(await restoreFile(a.file_path))) return missing(`attachment ${c.name} is no longer stored`);
    let md: string;
    try { md = await memo(ctx, `att:${a.id}`, () => convertToMarkdown(a.file_path, a.mime_type)); } catch { return missing(`attachment ${c.name} cannot be converted to text`); }
    const got = slice(md, c.lines);
    if (got === null) return missing(`${c.name} has fewer than ${c.lines[0]} lines`);
    return done(got, `attachment:${a.id}:${c.lines[0]}-${c.lines[1]}`);
  }
  return missing(`attachment ${c.name} is not attached`);
}

async function resolveRun(c: Extract<Citation, { kind: 'run' }>, ctx: ResolveContext): Promise<Resolved> {
  if (!ctx.runId) return missing('no run to look in');
  const evs = await memo(ctx, `run:${ctx.runId}`, () => getSessionsRepository().listRunEvents(ctx.runId!, 20000));
  type Payload = { toolName?: string; toolCallId?: string; toolInput?: unknown; output?: unknown };
  const parsed = evs.map((e): Payload | null => { try { return JSON.parse(e.payload) as Payload; } catch { return null; } });
  const want = c.command.trim();
  const matches = (p: Payload | null) => { const cmd = commandOf(p?.toolInput).trim(); return cmd === want || redactSecrets(cmd) === redactSecrets(want); };
  const starts = evs.flatMap((e, i) => e.type === 'tool-start' && parsed[i] && matches(parsed[i]) ? [i] : []);
  if (!starts.length) return missing(`the command "${want}" was not run in this run`);
  const i = starts[0], p = parsed[i]!;
  // Without a call id, a start pairs with the next end of its tool only when no other call of that tool could own that end:
  // the command ran once, no earlier call of the tool is still open, and no later one starts before the end.
  const ambiguous = missing('ambiguous: several calls overlap');
  if (!p.toolCallId) {
    if (starts.length > 1) return ambiguous;
    let open = 0;
    for (let k = 0; k < i; k++) if (parsed[k]?.toolName === p.toolName) open += evs[k].type === 'tool-start' ? 1 : evs[k].type === 'tool-end' ? -1 : 0;
    if (open > 0) return ambiguous;
  }
  for (let j = i + 1; j < evs.length; j++) {
    const e = parsed[j];
    if (!e) continue;
    if (!p.toolCallId && evs[j].type === 'tool-start' && e.toolName === p.toolName) return ambiguous;
    if (evs[j].type !== 'tool-end') continue;
    if (p.toolCallId ? e.toolCallId !== p.toolCallId : e.toolName !== p.toolName) continue;
    const out = typeof e.output === 'string' ? e.output : JSON.stringify(e.output ?? '');
    return done(`$ ${commandOf(p.toolInput).trim()}\n${out}`, `run:${ctx.runId}#${evs[j].id}`);
  }
  return missing(`the command "${want}" has no recorded output`);
}

/**
 * The short form a person types, one citation per line:
 *   repo: <repo>/<path>:<start>-<end> @ <commit>    doc: <file name> # <section>
 *   attachment: <file name>:<start>-<end>           run: <command>
 * (`:<line>` alone is one line). A person's own statement is a sign-off, not a citation line.
 */
export function parseEvidenceLines(text: string, where = 'evidence'): Citation[] {
  return text.split('\n').map((l) => l.trim()).filter(Boolean).map((line, n) => {
    const at = `${where} line ${n + 1}`;
    const m = /^(\w+)\s*:\s*(.*)$/.exec(line);
    const kind = m?.[1].toLowerCase(), rest = m?.[2].trim() ?? '';
    const span = (a: string, b?: string) => [Number(a), Number(b ?? a)];
    let o: Record<string, unknown> | null = null;
    if (kind === 'repo') { const r = /^([^/]+)\/(.+):(\d+)(?:-(\d+))?\s*@\s*(\S+)$/.exec(rest); if (r) o = { kind, repo: r[1], path: r[2], lines: span(r[3], r[4]), commit: r[5] }; }
    else if (kind === 'doc') { const r = /^(.+?)\s+#\s+(.+)$/.exec(rest); if (r) o = { kind, doc: r[1], section: r[2] }; }
    else if (kind === 'attachment') { const r = /^(.+):(\d+)(?:-(\d+))?$/.exec(rest); if (r) o = { kind, name: r[1], lines: span(r[2], r[3]) }; }
    else if (kind === 'run' && rest) o = { kind, command: rest };
    else if (kind === 'person') throw new Error(`${at}: a person's statement is recorded with Sign off, not as an evidence line`);
    if (!o) throw new Error(`${at} must look like "repo: <repo>/<path>:<start>-<end> @ <commit>", "doc: <file> # <section>", "attachment: <file>:<start>-<end>" or "run: <command>"`);
    return parseCitation(o, at);
  });
}

/** The short form of citations, as parseEvidenceLines reads it back. */
export function formatEvidenceLines(cites: Citation[] = []): string {
  return cites.map((c) => c.kind === 'repo' ? `repo: ${c.repo}/${c.path}:${c.lines[0]}-${c.lines[1]} @ ${c.commit}`
    : c.kind === 'doc' ? `doc: ${c.doc} # ${c.section}`
    : c.kind === 'attachment' ? `attachment: ${c.name}:${c.lines[0]}-${c.lines[1]}`
    : c.kind === 'run' ? `run: ${c.command}` : `person: ${c.statement}`).join('\n');
}

export function resolveCitation(c: Citation, ctx: ResolveContext): Promise<Resolved> {
  return memo(ctx, `cite:${JSON.stringify(c)}`, () => resolveUncached(c, ctx));
}

async function resolveUncached(c: Citation, ctx: ResolveContext): Promise<Resolved> {
  switch (c.kind) {
    case 'repo': return resolveRepo(c, ctx);
    case 'doc': return resolveDoc(c, ctx);
    case 'attachment': return resolveAttachment(c, ctx);
    case 'run': return resolveRun(c, ctx);
    case 'person': return done(c.statement, `person:${c.by}@${c.at}`);
  }
}
