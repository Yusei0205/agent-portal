// Developer onboarding tracks. Shape and conventions: see the PR description and test/onboarding-content.test.ts.

import foundations from './onboarding/foundations.js';
import lab from './onboarding/lab.js';
import frontend from './onboarding/frontend.js';
import python from './onboarding/python.js';
import java from './onboarding/java.js';
import cicd from './onboarding/cicd.js';
import deployment from './onboarding/deployment.js';
import security from './onboarding/security.js';
import aiSecurity from './onboarding/ai-security.js';
import foundationsGuides from './onboarding/guides/foundations.js';
import labGuides from './onboarding/guides/lab.js';
import frontendGuides from './onboarding/guides/frontend.js';
import pythonGuides from './onboarding/guides/python.js';
import javaGuides from './onboarding/guides/java.js';
import cicdGuides from './onboarding/guides/cicd.js';
import deploymentGuides from './onboarding/guides/deployment.js';
import securityGuides from './onboarding/guides/security.js';
import aiSecurityGuides from './onboarding/guides/ai-security.js';

export const ONBOARDING_REVIEWED = '2026-12';

const TRACKS = [
  [foundations, foundationsGuides],
  [lab, labGuides],
  [frontend, frontendGuides],
  [python, pythonGuides],
  [java, javaGuides],
  [cicd, cicdGuides],
  [deployment, deploymentGuides],
  [security, securityGuides],
  [aiSecurity, aiSecurityGuides],
];

export const ONBOARDING_TRACKS = TRACKS.map(([track, guides]) => ({
  ...track,
  modules: track.modules.map((m) => ({ ...m, ...(guides[m.id] ?? {}) })),
}));

export function plainText(text) {
  return String(text ?? '').replace(/\*\*([^*]+)\*\*/g, '$1').replace(/`([^`]+)`/g, '$1');
}

export function moduleText(mod) {
  const parts = [mod.title, mod.summary, ...(mod.tags ?? [])];
  for (const s of mod.sections ?? []) {
    parts.push(s.heading, ...(s.items ?? []));
    for (const [term, desc] of s.rows ?? []) parts.push(term, desc);
  }
  parts.push(...(mod.notes ?? []), ...(mod.verify ?? []), ...(mod.rootCause ?? []), ...(mod.explain ?? []));
  for (const rows of [mod.troubleshooting, mod.useCases, mod.commands, mod.libraries]) {
    for (const [a, b] of rows ?? []) parts.push(a, b);
  }
  for (const step of [...(mod.guide ?? []), ...(mod.workshop?.steps ?? [])]) parts.push(step.title, step.text, step.code);
  if (mod.workshop) parts.push(mod.workshop.title, mod.workshop.goal);
  if (mod.video) parts.push(mod.video.title);
  if (mod.code) parts.push(mod.code.label, mod.code.text);
  for (const l of mod.links ?? []) parts.push(l.label);
  return plainText(parts.join(' ')).toLowerCase();
}

export function searchModules(track, query) {
  const words = String(query ?? '').toLowerCase().split(/\s+/).filter(Boolean);
  if (!track) return [];
  if (words.length === 0) return track.modules;
  return track.modules.filter((m) => {
    const text = moduleText(m);
    return words.every((w) => text.includes(w));
  });
}

export function resolveOnboardingRoute(rest = []) {
  const track = ONBOARDING_TRACKS.find((t) => t.id === rest[0]) ?? ONBOARDING_TRACKS[0];
  const mod = track.modules.find((m) => m.id === rest[1]) ?? track.modules[0];
  return { track, module: mod };
}

export function onboardingHref(trackId, moduleId) {
  return `#/onboarding/${encodeURIComponent(trackId)}${moduleId ? `/${encodeURIComponent(moduleId)}` : ''}`;
}

export function progressKey(trackId, moduleId) {
  return `${trackId}/${moduleId}`;
}

export const LS_ONBOARDING_PROGRESS = 'portal-onboarding-progress';

export function loadProgress(storage = globalThis.localStorage) {
  try {
    const raw = JSON.parse(storage?.getItem(LS_ONBOARDING_PROGRESS) ?? '[]');
    return new Set(Array.isArray(raw) ? raw.filter((k) => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

export function saveProgress(done, storage = globalThis.localStorage) {
  try { storage?.setItem(LS_ONBOARDING_PROGRESS, JSON.stringify([...done])); } catch { /* private mode */ }
}

export function trackProgress(track, done) {
  const finished = track.modules.filter((m) => done.has(progressKey(track.id, m.id))).length;
  return { finished, total: track.modules.length };
}

export function youtubeUrls(id) {
  const v = encodeURIComponent(id);
  return {
    watch: `https://www.youtube.com/watch?v=${v}`,
    thumbnail: `https://i.ytimg.com/vi/${v}/hqdefault.jpg`,
  };
}
