/**
 * Blueprints, the text side: the structured spec an agent writes (blueprint.json), the checks it must pass before it is
 * stored, and what the agent is asked. Nothing here touches the database or the file system.
 *
 * A blueprint explains a system to people: a plain-language summary, a block diagram of its parts, request flows step by
 * step, before/after comparisons, a task breakdown, decisions and open questions. The agent writes data, never HTML: the
 * portal draws it with its own viewer (web/src/components/BlueprintViewer.jsx), so it follows the theme and no agent-written
 * code runs in the portal. Every diagram is Mermaid and passes the same checks as a stored diagram (diagram-text.ts).
 */
import { validateMermaid, DiagramError, READABLE_NODES, type PromptRepo } from './diagram-text.ts';

export const BLUEPRINT_MODES = ['revisit', 'design'] as const;
export type BlueprintMode = (typeof BLUEPRINT_MODES)[number];

export const MODE_LABELS: Record<BlueprintMode, string> = {
  revisit: 'Explain an existing system',
  design: 'Design a new system or change',
};

export const BLUEPRINT_LIMITS = {
  /** The whole spec as JSON. Kept well under a DynamoDB item (400 KB). */
  jsonChars: 300_000,
  titleChars: 120,
  briefChars: 4000,
  repos: 8,
  perProject: 100,
  markdownChars: 20_000,
  shortChars: 300,
  textChars: 2000,
  components: 60,
  files: 30,
  flows: 12,
  steps: 40,
  changes: 12,
  risks: 20,
  tasks: 80,
  dependsOn: 20,
  decisions: 20,
  questions: 30,
};

export const CHANGE_KINDS = ['added', 'changed', 'removed'] as const;
export const TASK_SIZES = ['S', 'M', 'L'] as const;

export interface BlueprintComponent { id: string; name: string; description: string; files: string[] }
export interface BlueprintStep { text: string; from: string; to: string; files: string[] }
export interface BlueprintFlow { id: string; title: string; description: string; mermaid: string; steps: BlueprintStep[] }
export interface BlueprintSide { mermaid: string; text: string }
export interface BlueprintFileChange { path: string; change: (typeof CHANGE_KINDS)[number]; note: string }
export interface BlueprintChange {
  title: string;
  before: BlueprintSide;
  after: BlueprintSide;
  files: BlueprintFileChange[];
  risks: string[];
}
export interface BlueprintTask {
  id: string;
  title: string;
  description: string;
  size: (typeof TASK_SIZES)[number] | '';
  depends_on: string[];
}
export interface BlueprintDecision { title: string; context: string; decision: string; consequences: string }

export interface Blueprint {
  version: 1;
  title: string;
  summary: { simple: string; detail: string };
  architecture: { mermaid: string; notes: string; components: BlueprintComponent[] } | null;
  flows: BlueprintFlow[];
  changes: BlueprintChange[];
  tasks: BlueprintTask[];
  decisions: BlueprintDecision[];
  open_questions: string[];
}

/** The spec could not be stored; the message says why and is fit for the person who asked for it. */
export class BlueprintError extends Error {}

// ── Reading untrusted input ───────────────────────────────────────────────────

type Obj = Record<string, unknown>;

function isObj(v: unknown): v is Obj {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function text(v: unknown, where: string, max: number, required = false): string {
  if (v === undefined || v === null) {
    if (required) throw new BlueprintError(`${where} is missing.`);
    return '';
  }
  if (typeof v !== 'string') throw new BlueprintError(`${where} must be text.`);
  const s = v.replace(/\r\n?/g, '\n').trim();
  if (required && !s) throw new BlueprintError(`${where} is empty.`);
  if (s.length > max) throw new BlueprintError(`${where} is too long (${s.length} characters; max ${max}).`);
  return s;
}

function list(v: unknown, where: string, max: number): unknown[] {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) throw new BlueprintError(`${where} must be a list.`);
  if (v.length > max) throw new BlueprintError(`${where} has ${v.length} entries (max ${max}).`);
  return v;
}

function strings(v: unknown, where: string, max: number, chars = BLUEPRINT_LIMITS.shortChars): string[] {
  return list(v, where, max).map((x, i) => text(x, `${where} ${i + 1}`, chars)).filter(Boolean);
}

function obj(v: unknown, where: string): Obj {
  if (!isObj(v)) throw new BlueprintError(`${where} must be an object.`);
  return v;
}

/** An id the viewer can use as an anchor and the steps can point at. */
function ident(v: unknown, where: string, fallback: string): string {
  const s = text(v, where, 80) || fallback;
  if (!/^[A-Za-z0-9_.-]+$/.test(s)) throw new BlueprintError(`${where} may only hold letters, digits, ".", "_" and "-".`);
  return s;
}

async function diagram(v: unknown, where: string, required = false): Promise<string> {
  const src = text(v, where, 1_000_000, required);
  if (!src) return '';
  try {
    return (await validateMermaid(src)).source;
  } catch (e) {
    const msg = e instanceof DiagramError ? e.message : String((e as Error)?.message ?? e);
    throw new BlueprintError(`${where}: ${msg.replace(/^The diagram /, 'the diagram ')}`);
  }
}

function unique(ids: string[], where: string): void {
  const seen = new Set<string>();
  for (const id of ids) {
    if (seen.has(id)) throw new BlueprintError(`${where} "${id}" is used twice.`);
    seen.add(id);
  }
}

/**
 * Check an agent's blueprint and return a clean copy: known fields only, trimmed text, every diagram parsed by Mermaid.
 * Throws BlueprintError with a message for the person.
 */
export async function validateBlueprint(input: unknown): Promise<Blueprint> {
  let raw = input;
  if (typeof raw === 'string') {
    if (raw.length > BLUEPRINT_LIMITS.jsonChars) throw new BlueprintError(`The blueprint is too big (${raw.length} characters; max ${BLUEPRINT_LIMITS.jsonChars}).`);
    try { raw = JSON.parse(raw); } catch (e) { throw new BlueprintError(`The blueprint is not valid JSON: ${String((e as Error).message).slice(0, 200)}`); }
  } else if (JSON.stringify(raw ?? null).length > BLUEPRINT_LIMITS.jsonChars) {
    throw new BlueprintError(`The blueprint is too big (max ${BLUEPRINT_LIMITS.jsonChars} characters).`);
  }
  const b = obj(raw, 'The blueprint');
  const L = BLUEPRINT_LIMITS;

  const title = text(b.title, 'The title', L.titleChars, true);
  const summaryIn = typeof b.summary === 'string' ? { simple: b.summary } : obj(b.summary ?? {}, 'The summary');
  const summary = {
    simple: text(summaryIn.simple, 'The summary', L.markdownChars, true),
    detail: text(summaryIn.detail, 'The detailed summary', L.markdownChars),
  };

  let architecture: Blueprint['architecture'] = null;
  if (b.architecture !== undefined && b.architecture !== null) {
    const a = obj(b.architecture, 'The architecture');
    const components = list(a.components, 'The components', L.components).map((c, i) => {
      const o = obj(c, `Component ${i + 1}`);
      return {
        id: ident(o.id, `Component ${i + 1} id`, `c${i + 1}`),
        name: text(o.name, `Component ${i + 1} name`, L.shortChars, true),
        description: text(o.description, `Component ${i + 1} description`, L.textChars),
        files: strings(o.files, `Component ${i + 1} file`, L.files),
      };
    });
    unique(components.map((c) => c.id), 'The component id');
    architecture = {
      mermaid: await diagram(a.mermaid, 'The architecture diagram', true),
      notes: text(a.notes, 'The architecture notes', L.markdownChars),
      components,
    };
  }

  const flows: BlueprintFlow[] = [];
  for (const [i, f] of list(b.flows, 'The flows', L.flows).entries()) {
    const o = obj(f, `Flow ${i + 1}`);
    const where = `Flow ${i + 1}`;
    flows.push({
      id: ident(o.id, `${where} id`, `flow-${i + 1}`),
      title: text(o.title, `${where} title`, L.shortChars, true),
      description: text(o.description, `${where} description`, L.textChars),
      mermaid: await diagram(o.mermaid, `${where} diagram`),
      steps: list(o.steps, `${where} steps`, L.steps).map((s, j) => {
        const st = typeof s === 'string' ? { text: s } : obj(s, `${where} step ${j + 1}`);
        return {
          text: text(st.text, `${where} step ${j + 1}`, L.textChars, true),
          from: text(st.from, `${where} step ${j + 1} from`, L.shortChars),
          to: text(st.to, `${where} step ${j + 1} to`, L.shortChars),
          files: strings(st.files, `${where} step ${j + 1} file`, L.files),
        };
      }),
    });
    if (!flows[i].mermaid && !flows[i].steps.length) throw new BlueprintError(`${where} needs a diagram or steps.`);
  }
  unique(flows.map((f) => f.id), 'The flow id');

  const changes: BlueprintChange[] = [];
  for (const [i, c] of list(b.changes, 'The changes', L.changes).entries()) {
    const o = obj(c, `Change ${i + 1}`);
    const where = `Change ${i + 1}`;
    const side = async (v: unknown, name: string): Promise<BlueprintSide> => {
      const s = typeof v === 'string' ? { text: v } : obj(v ?? {}, `${where} ${name}`);
      return { mermaid: await diagram(s.mermaid, `${where} ${name} diagram`), text: text(s.text, `${where} ${name} text`, L.markdownChars) };
    };
    const change: BlueprintChange = {
      title: text(o.title, `${where} title`, L.shortChars, true),
      before: await side(o.before, 'before'),
      after: await side(o.after, 'after'),
      files: list(o.files, `${where} files`, L.files * 4).map((fc, j) => {
        const fo = typeof fc === 'string' ? { path: fc } : obj(fc, `${where} file ${j + 1}`);
        const kind = text(fo.change, `${where} file ${j + 1} change`, 20) || 'changed';
        if (!CHANGE_KINDS.includes(kind as BlueprintFileChange['change'])) {
          throw new BlueprintError(`${where} file ${j + 1} change must be one of: ${CHANGE_KINDS.join(', ')}.`);
        }
        return {
          path: text(fo.path, `${where} file ${j + 1} path`, L.shortChars, true),
          change: kind as BlueprintFileChange['change'],
          note: text(fo.note, `${where} file ${j + 1} note`, L.textChars),
        };
      }),
      risks: strings(o.risks, `${where} risk`, L.risks, L.textChars),
    };
    if (!change.before.mermaid && !change.before.text && !change.after.mermaid && !change.after.text) {
      throw new BlueprintError(`${where} needs a before or an after.`);
    }
    changes.push(change);
  }

  const tasks: BlueprintTask[] = list(b.tasks, 'The tasks', L.tasks).map((t, i) => {
    const o = typeof t === 'string' ? { title: t } : obj(t, `Task ${i + 1}`);
    const size = text(o.size, `Task ${i + 1} size`, 4).toUpperCase();
    if (size && !(TASK_SIZES as readonly string[]).includes(size)) {
      throw new BlueprintError(`Task ${i + 1} size must be one of: ${TASK_SIZES.join(', ')}.`);
    }
    return {
      id: ident(o.id, `Task ${i + 1} id`, `t${i + 1}`),
      title: text(o.title, `Task ${i + 1} title`, L.shortChars, true),
      description: text(o.description, `Task ${i + 1} description`, L.textChars),
      size: size as BlueprintTask['size'],
      depends_on: strings(o.depends_on, `Task ${i + 1} dependency`, L.dependsOn, 80),
    };
  });
  unique(tasks.map((t) => t.id), 'The task id');
  const taskIds = new Set(tasks.map((t) => t.id));
  for (const t of tasks) {
    for (const d of t.depends_on) {
      if (!taskIds.has(d)) throw new BlueprintError(`Task "${t.id}" depends on "${d}", which is not a task.`);
      if (d === t.id) throw new BlueprintError(`Task "${t.id}" depends on itself.`);
    }
  }

  const decisions = list(b.decisions, 'The decisions', L.decisions).map((d, i) => {
    const o = obj(d, `Decision ${i + 1}`);
    return {
      title: text(o.title, `Decision ${i + 1} title`, L.shortChars, true),
      context: text(o.context, `Decision ${i + 1} context`, L.textChars),
      decision: text(o.decision, `Decision ${i + 1} decision`, L.textChars, true),
      consequences: text(o.consequences, `Decision ${i + 1} consequences`, L.textChars),
    };
  });

  const open_questions = strings(b.open_questions, 'Open question', L.questions, L.textChars);

  if (!architecture && !flows.length && !changes.length && !tasks.length) {
    throw new BlueprintError('The blueprint needs at least one of: architecture, flows, changes or tasks.');
  }

  return { version: 1, title, summary, architecture, flows, changes, tasks, decisions, open_questions };
}

/** What the viewer shows in a list: how much of each section there is. */
export function blueprintStats(b: Blueprint): Record<string, number> {
  return {
    components: b.architecture?.components.length ?? 0,
    flows: b.flows.length,
    changes: b.changes.length,
    tasks: b.tasks.length,
    decisions: b.decisions.length,
    questions: b.open_questions.length,
  };
}

// ── The agent's reply ─────────────────────────────────────────────────────────

/** The blueprint in an agent's final reply when its file is not on this server: the last ```json block that has a title. */
export function blueprintFromReply(reply: string): string | null {
  const blocks = [...String(reply ?? '').matchAll(/```(?:json|blueprint)[^\S\r\n]*\r?\n([\s\S]*?)```/gi)].map((m) => m[1]);
  for (let i = blocks.length - 1; i >= 0; i--) {
    if (/"title"\s*:/.test(blocks[i])) return blocks[i];
  }
  return null;
}

// ── What the agent is asked ───────────────────────────────────────────────────

export const BLUEPRINT_FILE = 'blueprint.json';

/** The format, said once so the prompt and the docs agree. */
export const BLUEPRINT_FORMAT = `{
  "title": "short name",
  "summary": {
    "simple": "Markdown for anyone: what it is, why it exists, how it works, in plain words (5-12 sentences)",
    "detail": "Markdown for engineers: the important modules, data, trade-offs and where to start reading"
  },
  "architecture": {
    "mermaid": "flowchart LR ... (the block diagram of the parts and how they connect)",
    "notes": "Markdown: anything the picture cannot say",
    "components": [{ "id": "api", "name": "API server", "description": "what it does", "files": ["repo/path/file.ts"] }]
  },
  "flows": [{
    "id": "login",
    "title": "Sign in",
    "description": "one sentence",
    "mermaid": "sequenceDiagram ... (one request from start to finish)",
    "steps": [{ "text": "The browser posts the email and password to /api/auth/login", "from": "Browser", "to": "API server", "files": ["repo/server/auth.ts:120"] }]
  }],
  "changes": [{
    "title": "what changes",
    "before": { "mermaid": "flowchart LR ...", "text": "Markdown: how it works today" },
    "after":  { "mermaid": "flowchart LR ...", "text": "Markdown: how it works afterwards" },
    "files": [{ "path": "repo/path/file.ts", "change": "added | changed | removed", "note": "why" }],
    "risks": ["what could break and how to check it"]
  }],
  "tasks": [{ "id": "t1", "title": "verb-first task", "description": "what done looks like", "size": "S | M | L", "depends_on": [] }],
  "decisions": [{ "title": "", "context": "", "decision": "", "consequences": "" }],
  "open_questions": ["what a person still has to decide"]
}`;

const MODE_GUIDE: Record<BlueprintMode, string> = {
  revisit:
    'Explain the system as it is today, so someone who has not seen it for months (or ever) can understand it in ten minutes. Fill "summary", "architecture" and two to five of the most important "flows". Add "changes" only for improvements you recommend (before = today, after = proposed), "tasks" for the work those need, and "open_questions" for anything you could not tell from the code. Base every box, arrow and step on code you read.',
  design:
    'Design what the brief asks for. Fill "summary", "architecture" (the target design), the main "flows" of the new design, "changes" (before = today, after = the design; skip it if there is nothing yet), "tasks" (a buildable breakdown in order, with dependencies) and "decisions" (the important choices and why). Put what a person must decide in "open_questions" instead of guessing.',
};

/** The first line is a marker the demo provider can recognise; the rest is what a real agent follows. */
export function composeBlueprintPrompt(mode: BlueprintMode, title: string, repos: PromptRepo[], brief = ''): string {
  const where = repos.map((r) => `- "${r.name}": a read-only copy of the ${r.default_branch} branch is in repos/${r.slug}/`).join('\n');
  return [
    `Blueprint request: ${mode}`,
    `Write the blueprint "${title}". A blueprint explains a system to people with a plain-language summary, a block diagram, request flows step by step, before/after comparisons and a task breakdown.`,
    repos.length ? `The code is in ${repos.length === 1 ? 'this repository' : 'these repositories'}:\n${where}` : 'There is no code yet: work from the brief and any attached files.',
    brief.trim() ? `Brief: ${brief.trim()}` : '',
    `What to cover: ${MODE_GUIDE[mode]}`,
    repos.length ? 'Explore selectively (manifests, entry points, route and handler registrations, configuration, infrastructure code, and the code graph if one is loaded) rather than reading every file.' : '',
    `Write the result as JSON to the file ${BLUEPRINT_FILE} in your working folder (not inside repos/), in exactly this shape (leave out a section you have nothing for):`,
    BLUEPRINT_FORMAT,
    `Rules: every "mermaid" value is one valid Mermaid diagram as a JSON string (use \\n for new lines): flowchart for blocks and before/after, sequenceDiagram for flows. Keep each readable, at most about ${READABLE_NODES} nodes, short plain labels (quote labels with punctuation). No HTML, no click or href directives, no %%{init} directives. Step texts are one sentence each, in order, so they can be read aloud as a walkthrough. Cite files as repo-name/path/to/file.ext:line. Never copy secrets or credentials into the blueprint.`,
    `When the file is written, end your reply with the same JSON in one fenced \`\`\`json block (the portal reads it from there when it cannot see your folder), then one sentence on what the blueprint covers.`,
    'Do not change anything inside repos/ and do not create any other file.',
  ].filter(Boolean).join('\n');
}
