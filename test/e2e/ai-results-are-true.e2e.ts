/// <reference lib="dom" />
// test/e2e/briefs/ai-results-are-true.md: a run that fails says so, and a document is what the run wrote. The real
// Claude Code engine against a local stand-in for the model API.
import assert from 'node:assert/strict';
import { after } from 'node:test';
import { e2e, type Api } from './harness.ts';
import { claudeStandIn, ENDED, newProject, quietGet, setupAnthropic, startSession, until } from './support.ts';

const mock = await claudeStandIn();
after(() => mock.close());

const REFUSAL = 'This account may not use that model (e2e)';
const NO_DOCUMENT = /^The agent finished without writing (anything into )?document\.md, so there is no document\. Try again, or choose a different model\.$/;

const sh = (command: string) => ({ tool: 'Bash', input: { command, description: command } });

async function makeDocument(api: Api, pid: string, name: string) {
  const made = await api.post(`/api/projects/${pid}/generated-docs`, { name, docType: 'runbook', trustAllTools: true });
  assert.ok(made.status < 300, `document not started: ${made.status} ${made.body.error}`);
  const id = made.body.doc.id;
  return until(`document ${name} to end`, async () => {
    const doc = (await api.get(`/api/projects/${pid}/generated-docs/${id}`)).body.doc;
    return !/pending|queued|generating|running/i.test(doc.status) && doc;
  }, 60_000);
}

e2e('ai results: a refused model fails the session with the model\'s words', async (portal) => {
  await setupAnthropic(portal);
  const pid = await newProject(portal.api, 'Refused');
  mock.setScript([{ refuse: 400, message: REFUSAL }]);
  const s = await startSession(portal.api, pid, true);
  const run = await until('the run to end', async () => {
    const body = await quietGet(portal.api, portal.base, `/api/projects/${pid}/workflows/${s.id}/runs/${s.runId}`);
    return ENDED.includes(body.run.status) && body.run;
  }, 60_000);
  assert.ok(['error', 'failed'].includes(run.status), `the run ended as ${run.status}`);
  assert.match(run.error ?? '', new RegExp(REFUSAL.replace(/[()]/g, '\\$&')));
  const p = await portal.page();
  await p.goto(`/#/p/${pid}/sessions/${s.id}`);
  await p.getByText(REFUSAL).first().waitFor();
  await p.getByText('Failed', { exact: true }).first().waitFor();
  await portal.artifacts.screenshot(p, 'session failed');
}, { fresh: true });

e2e('ai results: a document is what the run wrote in document.md, or it failed', async (portal) => {
  await setupAnthropic(portal);
  const pid = await newProject(portal.api, 'Documents');
  // documents run on a person's own sign-in
  const signIn = await portal.api.post('/api/credentials', { engine: 'claude-code', mode: 'api_key', secret: 'fake-key', isDefault: true });
  assert.equal(signIn.status, 201, String(signIn.body.error));
  const p = await portal.page();

  mock.setScript([sh("printf '# Restart steps\\n\\nWritten by the run.\\n' > document.md"), { text: 'Done.' }]);
  const good = await makeDocument(portal.api, pid, 'Good runbook');
  assert.equal(good.status.toLowerCase(), 'ready', String(good.error));
  const file = await fetch(`${portal.base}/api/projects/${pid}/generated-docs/${good.id}/download?format=md`, { headers: { cookie: portal.api.cookieHeader() } });
  const text = await file.text();
  assert.equal(file.status, 200, text.slice(0, 200));
  assert.match(text, /Written by the run\./);
  assert.doesNotMatch(text, /Project ID:/, 'the document holds the run\'s CLAUDE.md');

  for (const [name, steps] of [
    ['Nothing written', [{ text: 'Here is your runbook, in words only.' }]],
    ['Blank file', [sh("printf '  \\n\\n' > document.md"), { text: 'Done.' }]],
    ['Another file', [sh("printf '# Notes\\n' > notes.md"), { text: 'Done.' }]],
  ] as const) {
    mock.setScript([...steps]);
    const doc = await makeDocument(portal.api, pid, name);
    assert.ok(/fail|error/i.test(doc.status), `${name}: ${doc.status}`);
    // the brief's exact sentence is checked in findings.e2e.ts
    assert.match(String(doc.error), NO_DOCUMENT, name);
  }

  mock.setScript([{ refuse: 400, message: REFUSAL }]);
  const refused = await makeDocument(portal.api, pid, 'Refused runbook');
  assert.ok(/fail|error/i.test(refused.status), `refused: ${refused.status}`);
  assert.ok(JSON.stringify(refused).includes('Generation failed: '), JSON.stringify(refused).slice(0, 400));
  assert.ok(JSON.stringify(refused).includes(REFUSAL), 'the model\'s words are missing');

  await p.goto(`/#/p/${pid}/create/documents`);
  await p.getByText('Refused runbook').first().waitFor();
  await p.getByText('Failed', { exact: true }).first().waitFor();
  await portal.artifacts.screenshot(p, 'documents list');
}, { fresh: true });

e2e('ai results: an API key with no chosen model sends claude-sonnet-4-5', async (portal) => {
  await setupAnthropic(portal);
  const pid = await newProject(portal.api, 'Models');
  mock.requests.length = 0;
  mock.setScript([{ text: 'done' }]);
  const s = await startSession(portal.api, pid, true);
  await until('the run to end', async () => ENDED.includes((await quietGet(portal.api, portal.base, `/api/projects/${pid}/workflows/${s.id}/runs/${s.runId}`)).run.status), 60_000);
  const sent = [...new Set(mock.requests.filter((r) => r.body.tools?.length).map((r) => r.body.model))];
  assert.deepEqual(sent.map((m) => String(m).replace(/-\d{8}$/, '')), ['claude-sonnet-4-5']);
  portal.artifacts.note(`Model sent: ${sent.join(', ')}`);
}, { fresh: true });
