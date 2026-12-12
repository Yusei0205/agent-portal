/**
 * Splits docs/architecture.md into what the Architecture page shows: an intro, then one section per `## ` heading,
 * each a list of blocks that are either Markdown text or a Mermaid diagram (a ```mermaid fence).
 * Pure functions, tested by test/architecture-page.test.ts.
 */

/** URL-safe id of a heading: "How a request flows" becomes "how-a-request-flows". */
export function slugify(title) {
  return String(title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'section';
}

/** Splits Markdown into text and mermaid blocks. */
export function splitBlocks(markdown) {
  const blocks = [];
  const re = /```mermaid[^\n]*\n([\s\S]*?)```/g;
  let last = 0;
  let m;
  while ((m = re.exec(markdown))) {
    const before = markdown.slice(last, m.index).trim();
    if (before) blocks.push({ type: 'md', text: before });
    blocks.push({ type: 'mermaid', text: m[1].trim() });
    last = m.index + m[0].length;
  }
  const rest = markdown.slice(last).trim();
  if (rest) blocks.push({ type: 'md', text: rest });
  return blocks;
}

/**
 * @param {string} source the Markdown of docs/architecture.md
 * @returns {{ title: string, intro: string, sections: { id: string, title: string, blocks: { type: 'md'|'mermaid', text: string }[] }[] }}
 */
export function parseArchitecture(source) {
  const text = String(source || '').replace(/\r\n/g, '\n');
  // Headings inside code fences must not split sections.
  const lines = text.split('\n');
  const parts = [{ title: '', body: [] }];
  let fenced = false;
  for (const line of lines) {
    if (/^```/.test(line)) fenced = !fenced;
    const h = !fenced && /^## (.+)$/.exec(line);
    if (h) parts.push({ title: h[1].trim(), body: [] });
    else parts[parts.length - 1].body.push(line);
  }
  const head = parts.shift();
  const titleLine = head.body.find((l) => /^# /.test(l));
  const intro = head.body.filter((l) => !/^# /.test(l)).join('\n').trim();
  const seen = new Set();
  const sections = parts.map((p) => {
    let id = slugify(p.title);
    while (seen.has(id)) id += '-2';
    seen.add(id);
    return { id, title: p.title, blocks: splitBlocks(p.body.join('\n')) };
  });
  return { title: titleLine ? titleLine.replace(/^# /, '').trim() : 'Architecture', intro, sections };
}
