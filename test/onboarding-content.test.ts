/**
 * Unit tests for web/src/lib/onboarding-content.js — the Developer onboarding page's walkthrough content.
 *
 * Checks the tracks the page promises exist, every module is complete and links only to https docs,
 * icons exist, and the route, search and progress helpers behave.
 */
import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

import {
  ONBOARDING_TRACKS, searchModules, resolveOnboardingRoute, onboardingHref, progressKey,
  loadProgress, saveProgress, trackProgress, moduleText, LS_ONBOARDING_PROGRESS,
  // @ts-expect-error — plain JS module without type declarations
} from '../web/src/lib/onboarding-content.js';
// @ts-expect-error — plain JS module without type declarations
import { ONBOARDING_EXTRAS, youtubeUrls } from '../web/src/lib/onboarding-extras.js';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p: string) => fs.readFileSync(path.join(root, p), 'utf8');

function memoryStorage() {
  const m = new Map<string, string>();
  return { getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); } };
}

describe('onboarding content', () => {
  it('has the five tracks in order', () => {
    assert.deepEqual(ONBOARDING_TRACKS.map((t: any) => t.id), ['frontend', 'backend', 'cicd', 'deployment', 'security']);
  });

  it('covers the requested topics', () => {
    const text = (id: string) => ONBOARDING_TRACKS.find((t: any) => t.id === id).modules.map(moduleText).join(' ');
    for (const w of ['react', 'next.js', 'vue', 'tailwind', 'vite']) assert.ok(text('frontend').includes(w), `frontend: ${w}`);
    for (const w of ['python', 'java', 'spring boot']) assert.ok(text('backend').includes(w), `backend: ${w}`);
    for (const w of ['sonarqube', 'unit', 'approval']) assert.ok(text('cicd').includes(w), `cicd: ${w}`);
    for (const w of ['docker', 'kubernetes', 'aws']) assert.ok(text('deployment').includes(w), `deployment: ${w}`);
    for (const w of ['owasp', 'secret']) assert.ok(text('security').includes(w), `security: ${w}`);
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
    assert.equal(resolveOnboardingRoute([]).track.id, 'frontend');
    assert.equal(resolveOnboardingRoute([]).module.id, ONBOARDING_TRACKS[0].modules[0].id);
    const r = resolveOnboardingRoute(['cicd', 'sonarqube']);
    assert.equal(r.track.id, 'cicd');
    assert.equal(r.module.id, 'sonarqube');
    assert.equal(resolveOnboardingRoute(['security', 'nope']).module.id, 'owasp');
    assert.equal(resolveOnboardingRoute(['nope']).track.id, 'frontend');
    assert.equal(onboardingHref('cicd', 'sonarqube'), '#/onboarding/cicd/sonarqube');
    assert.equal(onboardingHref('cicd'), '#/onboarding/cicd');
  });

  it('searches the open track by every word', () => {
    const fe = ONBOARDING_TRACKS[0];
    assert.equal(searchModules(fe, '').length, fe.modules.length);
    assert.deepEqual(searchModules(fe, 'Tailwind theme').map((m: any) => m.id).includes('tailwind'), true);
    assert.equal(searchModules(fe, 'zzzz-not-there').length, 0);
    assert.deepEqual(searchModules(null, 'x'), []);
  });

  it('keeps progress in storage and counts it per track', () => {
    const storage = memoryStorage();
    assert.equal(loadProgress(storage).size, 0);
    const done = new Set([progressKey('backend', 'python'), progressKey('backend', 'java')]);
    saveProgress(done, storage);
    const back = loadProgress(storage);
    assert.deepEqual([...back].sort(), ['backend/java', 'backend/python']);
    const be = ONBOARDING_TRACKS.find((t: any) => t.id === 'backend');
    assert.deepEqual(trackProgress(be, back), { finished: 2, total: be.modules.length });
    storage.setItem(LS_ONBOARDING_PROGRESS, '{broken');
    assert.equal(loadProgress(storage).size, 0);
  });

  it('gives every step notes, troubleshooting and a visual, and only known extras', () => {
    const keys = new Set(ONBOARDING_TRACKS.flatMap((t: any) => t.modules.map((m: any) => progressKey(t.id, m.id))));
    for (const k of Object.keys(ONBOARDING_EXTRAS)) assert.ok(keys.has(k), `extras for unknown step ${k}`);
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

  it('is wired into the app: route, Help page and rail', () => {
    assert.ok(read('web/src/App.jsx').includes("!route.projectId && route.tab === 'onboarding'"));
    assert.ok(read('web/src/components/Rail.jsx').includes("activeFor: ['onboarding']"), 'the Help rail item stays lit on the onboarding page');
    assert.ok(read('web/src/pages/Help.jsx').includes('href="#/onboarding"'), 'Help links to onboarding');
    assert.ok(read('web/src/styles.css').includes("@import './styles/onboarding.css';"));
  });
});
