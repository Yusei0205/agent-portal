/**
 * Unit tests for web/src/lib/onboarding-content.js — the Developer onboarding page's walkthrough content.
 *
 * Checks the tracks the page promises exist, every module is complete (guide, verify, root cause, explain)
 * and links only to https docs, each track has a hands-on workshop, icons exist, and the route, search and
 * progress helpers behave.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ONBOARDING_TRACKS, searchModules, resolveOnboardingRoute, onboardingHref, progressKey,
  loadProgress, saveProgress, trackProgress, moduleText, LS_ONBOARDING_PROGRESS, youtubeUrls,
  // @ts-expect-error — plain JS module without type declarations
} from '../web/src/lib/onboarding-content.js';
import {
  LS_LAB_SANDBOX, checkUrl, evaluateCheck, loadSandbox, sandboxHref, sandboxName, saveSandbox,
  // @ts-expect-error — plain JS module without type declarations
} from '../web/src/lib/onboarding-lab.js';
// @ts-expect-error — plain JS module without type declarations
import { placeOf } from '../web/src/lib/places.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');
// lab-shots.js imports the .jpg files, which only the web build can load, so read its keys and paths as text.
const LAB_SHOTS_SRC = read('web/src/lib/onboarding/lab-shots.js');
const LAB_SHOT_KEYS = [...LAB_SHOTS_SRC.matchAll(/'(lab-[a-z-]+)':/g)].map((x) => x[1]);

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('onboarding content', () => {
  it('has the nine tracks in order, the Portal workshop right after Foundations', () => {
    assert.deepEqual(ONBOARDING_TRACKS.map((t: any) => t.id),
      ['foundations', 'portal-lab', 'frontend', 'python', 'java', 'cicd', 'deployment', 'security', 'ai-security']);
  });

  it('covers the requested topics', () => {
    const text = (id: string) => ONBOARDING_TRACKS.find((t: any) => t.id === id).modules.map(moduleText).join(' ');
    for (const w of ['react', 'next.js', 'vue', 'tailwind', 'vite']) assert.ok(text('frontend').includes(w), `frontend: ${w}`);
    for (const w of ['root cause', 'stack trace', 'git bisect']) assert.ok(text('foundations').includes(w), `foundations: ${w}`);
    for (const w of ['pytest', 'fastapi', 'venv']) assert.ok(text('python').includes(w), `python: ${w}`);
    for (const w of ['maven', 'junit', 'spring boot']) assert.ok(text('java').includes(w), `java: ${w}`);
    for (const w of ['sonarqube', 'unit', 'approval']) assert.ok(text('cicd').includes(w), `cicd: ${w}`);
    for (const w of ['docker', 'kubernetes', 'aws']) assert.ok(text('deployment').includes(w), `deployment: ${w}`);
    for (const w of ['owasp', 'secret']) assert.ok(text('security').includes(w), `security: ${w}`);
    for (const w of ['prompt injection', 'red team', 'garak', 'promptfoo']) assert.ok(text('ai-security').includes(w), `ai-security: ${w}`);
  });

  it('has unique ids and complete modules', () => {
    const icons = read('web/src/components/Icon.jsx');
    assert.equal(new Set(ONBOARDING_TRACKS.map((t: any) => t.id)).size, ONBOARDING_TRACKS.length);
    for (const t of ONBOARDING_TRACKS) {
      assert.match(t.id, /^[a-z0-9-]+$/);
      assert.ok(t.label && t.summary && t.modules.length > 0, `${t.id}: incomplete`);
      assert.ok(new RegExp(`(^|\\s)'?${t.icon}'?:\\s`, 'm').test(icons), `${t.id}: no icon "${t.icon}"`);
      const ids = t.modules.map((m: any) => m.id);
      assert.equal(new Set(ids).size, ids.length, `${t.id}: duplicate module id`);
      for (const m of t.modules) {
        const where = `${t.id}/${m.id}`;
        assert.match(m.id, /^[a-z0-9-]+$/, where);
        assert.ok(m.title && m.summary && m.sections.length > 0, `${where}: incomplete`);
        for (const s of m.sections) assert.ok(s.heading && (s.items?.length || s.rows?.length), `${where}: empty section`);
        for (const s of m.sections) for (const r of s.rows ?? []) assert.equal(r.length, 2, `${where}: a row is [term, description]`);
        assert.ok(m.links?.length > 0, `${where}: needs at least one official docs link`);
        for (const l of m.links) {
          assert.ok(l.label, `${where}: link without label`);
          assert.equal(new URL(l.url).protocol, 'https:', `${where}: ${l.url}`);
        }
        if (m.code) assert.ok(m.code.label && m.code.text.trim(), `${where}: empty code sample`);
      }
    }
  });

  it('resolves routes with fallbacks', () => {
    assert.equal(resolveOnboardingRoute([]).track.id, 'foundations');
    assert.equal(resolveOnboardingRoute([]).module.id, ONBOARDING_TRACKS[0].modules[0].id);
    const r = resolveOnboardingRoute(['cicd', 'sonarqube']);
    assert.equal(r.track.id, 'cicd');
    assert.equal(r.module.id, 'sonarqube');
    assert.equal(resolveOnboardingRoute(['security', 'nope']).module.id, 'owasp');
    assert.equal(resolveOnboardingRoute(['nope']).track.id, 'foundations');
    assert.equal(onboardingHref('cicd', 'sonarqube'), '#/onboarding/cicd/sonarqube');
    assert.equal(onboardingHref('cicd'), '#/onboarding/cicd');
  });

  it('searches the open track by every word', () => {
    const fe = ONBOARDING_TRACKS.find((t: any) => t.id === 'frontend');
    assert.equal(searchModules(fe, '').length, fe.modules.length);
    assert.deepEqual(searchModules(fe, 'Tailwind theme').map((m: any) => m.id).includes('tailwind'), true);
    assert.equal(searchModules(fe, 'zzzz-not-there').length, 0);
    assert.deepEqual(searchModules(null, 'x'), []);
  });

  it('keeps progress in storage and counts it per track', () => {
    const storage = memoryStorage();
    assert.equal(loadProgress(storage).size, 0);
    const done = new Set([progressKey('java', 'java'), progressKey('java', 'spring-boot')]);
    saveProgress(done, storage);
    const back = loadProgress(storage);
    assert.deepEqual([...back].sort(), ['java/java', 'java/spring-boot']);
    const be = ONBOARDING_TRACKS.find((t: any) => t.id === 'java');
    assert.deepEqual(trackProgress(be, back), { finished: 2, total: be.modules.length });
    storage.setItem(LS_ONBOARDING_PROGRESS, '{broken');
    assert.equal(loadProgress(storage).size, 0);
  });

  it('gives every step notes, troubleshooting and a visual', () => {
    for (const t of ONBOARDING_TRACKS) {
      for (const m of t.modules) {
        const where = `${t.id}/${m.id}`;
        assert.ok(m.notes?.length > 0, `${where}: no notes`);
        assert.ok(m.troubleshooting?.length > 0, `${where}: no troubleshooting`);
        for (const r of m.troubleshooting) assert.ok(r.length === 2 && r[0] && r[1], `${where}: troubleshooting is [symptom, fix]`);
        assert.ok(m.visual || m.screenshot, `${where}: no visual or screenshot`);
        if (m.screenshot) assert.ok(LAB_SHOT_KEYS.includes(m.screenshot.key) && m.screenshot.alt && m.screenshot.caption, `${where}: screenshot needs a known key, alt text and a caption`);
        const v = m.visual ?? { kind: 'none' };
        assert.ok(['none', 'flow', 'layers', 'terminal', 'checks'].includes(v.kind), `${where}: unknown visual ${v.kind}`);
        if (v.kind === 'flow') assert.ok(v.steps.length > 1 && v.steps.every((x: any) => x.label && (!x.tone || ['ok', 'warn', 'gate'].includes(x.tone))), where);
        if (v.kind === 'layers') assert.ok(v.layers.length > 0 && v.layers.every((l: any) => l.label && l.items.length), where);
        if (v.kind === 'terminal') assert.ok(v.lines.length > 0, where);
        if (v.kind === 'checks') assert.ok(v.title && v.status && v.rows.every((r: any) => r.label && r.value && typeof r.ok === 'boolean'), where);
        if (m.video) {
          assert.match(m.video.id, /^[A-Za-z0-9_-]{11}$/, `${where}: bad YouTube id`);
          assert.ok(m.video.title && m.video.channel, `${where}: video needs a title and channel`);
        }
      }
    }
    const videos = ONBOARDING_TRACKS.flatMap((t: any) => t.modules.filter((m: any) => m.video));
    assert.ok(videos.length >= 15, 'most steps have a video');
  });

  it('gives every step a fresh-grad guide: scenarios, steps, verify, root cause and explain', () => {
    const httpsLinks = (text: string) => [...text.matchAll(/\]\((\S+?)\)/g)].map((x) => x[1]);
    for (const t of ONBOARDING_TRACKS) {
      for (const m of t.modules) {
        const where = `${t.id}/${m.id}`;
        assert.ok(m.useCases?.length > 0, `${where}: no use scenarios`);
        for (const r of m.useCases) assert.ok(r.length === 2 && r[0] && r[1], `${where}: a scenario is [situation, how]`);
        assert.ok(m.guide?.length >= 3, `${where}: step-by-step guide needs at least three steps`);
        for (const g of m.guide) assert.ok(g.title && (g.text || g.code), `${where}: empty guide step`);
        assert.ok(m.commands?.length > 0, `${where}: no example commands`);
        for (const r of m.commands) assert.ok(r.length === 2 && r[0] && r[1], `${where}: a command is [command, what it does]`);
        assert.ok(m.libraries?.length > 0, `${where}: no "where to find library info"`);
        assert.ok(m.verify?.length > 0, `${where}: no test and verify steps`);
        assert.ok(m.rootCause?.length > 0, `${where}: no root-cause steps`);
        assert.ok(m.explain?.length > 0, `${where}: no "explain it back" prompts`);
        const prose = [...m.libraries.flat(), ...m.guide.map((g: any) => g.text ?? ''), ...m.useCases.flat()].join(' ');
        for (const url of httpsLinks(prose)) assert.equal(new URL(url).protocol, 'https:', `${where}: ${url}`);
      }
    }
  });

  it('has a hands-on workshop in every track, each with steps and checkpoints', () => {
    for (const t of ONBOARDING_TRACKS) {
      const ws = t.modules.filter((m: any) => m.workshop);
      const hands = t.id === 'portal-lab' ? t.modules.filter((m: any) => m.lab) : ws;
      assert.ok(hands.length > 0, `${t.id}: no workshop`);
      for (const m of ws) {
        const w = m.workshop;
        const where = `${t.id}/${m.id}`;
        assert.ok(w.title && w.duration && w.goal, `${where}: workshop needs title, duration and goal`);
        assert.ok(w.steps.length >= 3, `${where}: workshop needs at least three steps`);
        for (const s of w.steps) assert.ok(s.title && (s.text || s.code), `${where}: empty workshop step`);
        assert.ok(w.checkpoints?.length > 0, `${where}: workshop needs checkpoints`);
      }
    }
  });

  it('builds YouTube links and thumbnails, and the page CSP allows the thumbnails', () => {
    assert.deepEqual(youtubeUrls('Tn6-PIqc4UM'), {
      watch: 'https://www.youtube.com/watch?v=Tn6-PIqc4UM',
      thumbnail: 'https://i.ytimg.com/vi/Tn6-PIqc4UM/hqdefault.jpg',
    });
    assert.ok(read('server/http.ts').includes("img-src 'self' data: blob: https://i.ytimg.com;"));
  });

  it('finds steps by their troubleshooting text', () => {
    const dep = ONBOARDING_TRACKS.find((t: any) => t.id === 'deployment');
    assert.deepEqual(searchModules(dep, 'CrashLoopBackOff').map((m: any) => m.id), ['kubernetes']);
  });

  it('finds steps by their guide and workshop text', () => {
    const ai = ONBOARDING_TRACKS.find((t: any) => t.id === 'ai-security');
    assert.ok(searchModules(ai, 'garak').map((m: any) => m.id).includes('ai-red-teaming'));
    const f = ONBOARDING_TRACKS.find((t: any) => t.id === 'foundations');
    assert.ok(searchModules(f, 'bisect').map((m: any) => m.id).includes('root-cause'));
  });

  it('is wired into the app: route, Help page and rail', () => {
    assert.ok(read('web/src/App.jsx').includes("!route.projectId && route.tab === 'onboarding'"));
    const at = placeOf({ projectId: null, tab: 'onboarding', rest: [] });
    assert.deepEqual([at?.place.id, at?.section.id], ['account', 'onboarding'], 'the menu and section bar stay lit on the onboarding page');
    assert.ok(read('web/src/pages/Help.jsx').includes('href="#/onboarding"'), 'Help links to onboarding');
    assert.ok(read('web/src/styles.css').includes("@import './styles/onboarding.css';"));
  });
});

describe('portal workshop', () => {
  const lab = ONBOARDING_TRACKS.find((t: any) => t.id === 'portal-lab');

  it('starts with the sandbox, ends with the clean-up, and checks real portal APIs', () => {
    const ids = lab.modules.map((m: any) => m.id);
    assert.equal(ids[0], 'sandbox');
    assert.equal(ids.at(-1), 'cleanup');
    assert.equal(lab.modules[0].lab.action, 'create');
    assert.equal(lab.modules.at(-1).lab.action, 'cleanup');
    const routes = ['server/repos.ts', 'server/knowledge.ts', 'server/workflows/crud.ts', 'server/testing/projects.ts'].map(read).join('\n');
    for (const m of lab.modules) {
      const where = `portal-lab/${m.id}`;
      assert.ok(m.lab, `${where}: every workshop step is hands-on`);
      assert.ok(m.lab.action || m.lab.open, `${where}: needs an action or a sandbox page to open`);
      if (!m.lab.check) continue;
      const c = m.lab.check;
      assert.ok(c.list && c.passed && c.missing, `${where}: a check needs list, passed and missing`);
      assert.match(routes, new RegExp(`router\\.get\\('/api/projects/:p?id/${c.api}'`), `${where}: no GET route for ${c.api}`);
      assert.match(routes, new RegExp(`${c.list}:`), `${where}: the ${c.api} answer has no "${c.list}" list`);
    }
  });

  it('ships every screenshot it shows, and the build and server can serve them', () => {
    for (const k of LAB_SHOT_KEYS) assert.ok(LAB_SHOTS_SRC.includes(`assets/onboarding/${k}.jpg`), `${k}: not imported`);
    for (const m of LAB_SHOTS_SRC.matchAll(/'(\.\.\/\.\.\/assets\/onboarding\/[a-z-]+\.jpg)'/g)) {
      assert.ok(fs.existsSync(path.join(root, 'web/src/lib/onboarding', m[1])), `${m[1]} is missing`);
    }
    assert.ok(read('scripts/build.mjs').includes("'.jpg': 'file'"), 'the web build loads .jpg files');
    assert.ok(read('scripts/build.mjs').includes("publicPath: '/assets'"), 'imported files resolve under /assets');
    assert.ok(read('server/http.ts').includes("'.jpg': 'image/jpeg'"), 'the server sends .jpg with an image type');
  });

  it('remembers the sandbox in storage and forgets it', () => {
    const storage = memoryStorage() as any;
    storage.removeItem = (k: string) => storage.setItem(k, 'null');
    assert.equal(loadSandbox(storage), null);
    saveSandbox({ id: 'p1', name: 'Workshop sandbox (2026-12-06)' }, storage);
    assert.deepEqual(loadSandbox(storage), { id: 'p1', name: 'Workshop sandbox (2026-12-06)' });
    saveSandbox(null, storage);
    assert.equal(loadSandbox(storage), null);
    storage.setItem(LS_LAB_SANDBOX, '{broken');
    assert.equal(loadSandbox(storage), null);
    storage.setItem(LS_LAB_SANDBOX, JSON.stringify({ name: 'no id' }));
    assert.equal(loadSandbox(storage), null);
    assert.equal(sandboxName(new Date('2026-12-06T10:00:00Z')), 'Workshop sandbox (2026-12-06)');
  });

  it('evaluates checks against the API answer and links into the sandbox', () => {
    const check = { api: 'repos', list: 'repos', where: { status: 'ready' }, min: 1 };
    assert.deepEqual(evaluateCheck(check, { repos: [{ status: 'cloning' }] }), { count: 0, passed: false });
    assert.deepEqual(evaluateCheck(check, { repos: [{ status: 'ready' }, { status: 'error' }] }), { count: 1, passed: true });
    assert.deepEqual(evaluateCheck(check, {}), { count: 0, passed: false });
    assert.deepEqual(evaluateCheck({ api: 'tests', list: 'testProjects' }, { testProjects: [{}] }), { count: 1, passed: true });
    assert.equal(checkUrl('p 1', check), '/api/projects/p%201/repos');
    assert.equal(sandboxHref('p1', ['workspaces', 'repositories']), '#/p/p1/workspaces/repositories');
    assert.equal(sandboxHref('p1'), '#/p/p1');
  });

  it('is wired in: the panel and screenshots render on each step, and the app refreshes its project list', () => {
    const page = read('web/src/pages/Onboarding.jsx');
    assert.ok(page.includes('<LabPanel') && page.includes('<LabScreenshot'));
    assert.ok(read('web/src/App.jsx').includes('<Onboarding route={route} onProjectsChange={loadProjects} />'));
    const panel = read('web/src/components/PortalLab.jsx');
    assert.ok(panel.includes("api.delete(`/api/projects/${id}`)"), 'clean-up deletes the sandbox project');
    assert.ok(panel.includes('/repos/${encodeURIComponent(r.id)}'), 'clean-up removes the repositories first');
  });
});
