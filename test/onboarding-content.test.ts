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

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('onboarding content', () => {
  it('has the eight tracks in order', () => {
    assert.deepEqual(ONBOARDING_TRACKS.map((t: any) => t.id),
      ['foundations', 'frontend', 'python', 'java', 'cicd', 'deployment', 'security', 'ai-security']);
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
        assert.ok(m.visual, `${where}: no visual`);
        const v = m.visual;
        assert.ok(['flow', 'layers', 'terminal', 'checks'].includes(v.kind), `${where}: unknown visual ${v.kind}`);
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
      assert.ok(ws.length > 0, `${t.id}: no workshop`);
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
    assert.ok(read('web/src/components/Rail.jsx').includes("activeFor: ['onboarding']"), 'the Help rail item stays lit on the onboarding page');
    assert.ok(read('web/src/pages/Help.jsx').includes('href="#/onboarding"'), 'Help links to onboarding');
    assert.ok(read('web/src/styles.css').includes("@import './styles/onboarding.css';"));
  });
});
