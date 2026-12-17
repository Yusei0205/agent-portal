/**
 * Terse replies ("caveman" style) for a Claude session, chosen when the session is started.
 *
 * The portal bundles the caveman skill (server/bundled-skills.ts), but a Claude session loads no skills from disk, so the
 * skill alone changes nothing. When a session is started with the option on, the skill's instructions are added to its
 * first message (and a one-line reminder to later ones). The person can end it by saying "stop caveman" or "normal mode",
 * as the skill says. Nothing changes for a session that did not ask for it.
 */

import { getDb } from '../db.ts';
import { getSetting, setSetting } from '../settings.ts';
import { BUNDLED_SKILLS } from '../bundled-skills.ts';

const key = (workflowId: string): string => `session.${workflowId}.caveman`;

/** Is terse mode on for this session? */
export function cavemanMode(workflowId: string | null | undefined): boolean {
  if (!workflowId) return false;
  try { return getSetting(getDb(), key(workflowId)) === '1'; } catch { return false; }
}

export async function setCavemanMode(workflowId: string, on: boolean): Promise<void> {
  await setSetting(getDb(), key(workflowId), on ? '1' : '0');
}

/** The skill's instructions without its front matter. */
export function cavemanInstructions(): string {
  const skill = BUNDLED_SKILLS.find((s) => s.name === 'caveman')?.files['SKILL.md'] ?? '';
  return skill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
}

export const CAVEMAN_REMINDER = 'Reply style: caveman (terse), as set at the start of this session, until the person says "stop caveman" or "normal mode". Code, commands, paths, numbers and error text stay exact.';

/** The prompt with the terse-reply instructions added: in full on a session's first turn, as a reminder after that. */
export function withCavemanGuidance(prompt: string, on: boolean, firstTurn: boolean): string {
  if (!on) return prompt;
  const text = firstTurn
    ? `Reply style for this whole session, chosen by the person who started it. Follow these instructions in every reply:\n\n${cavemanInstructions()}`
    : CAVEMAN_REMINDER;
  return `${prompt}\n\n${text}`;
}

const ponytailKey = (workflowId: string): string => `session.${workflowId}.ponytail`;

/** Is lean-code (ponytail) mode on for this session? */
export function ponytailMode(workflowId: string | null | undefined): boolean {
  if (!workflowId) return false;
  try { return getSetting(getDb(), ponytailKey(workflowId)) === '1'; } catch { return false; }
}

export async function setPonytailMode(workflowId: string, on: boolean): Promise<void> {
  await setSetting(getDb(), ponytailKey(workflowId), on ? '1' : '0');
}

const bundled = (name: string, file: string): string => BUNDLED_SKILLS.find((s) => s.name === name)?.files[file] ?? '';

/**
 * The lean-code ruleset: ponytail's compact always-on version (AGENTS.md), then the laziness protocol (its SKILL.md without
 * front matter). It goes into the prompt, so every engine (Claude, Codex, Kiro, Cursor) follows it, not only those that read skills.
 */
export function ponytailInstructions(): string {
  const laziness = bundled('principle-laziness-protocol', 'SKILL.md').replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trim();
  return [bundled('ponytail', 'AGENTS.md').trim(), laziness].filter(Boolean).join('\n\n');
}

export const PONYTAIL_REMINDER = 'Coding rules: ponytail (the smallest change that fully solves the task), as set at the start of this session, until the person says "stop ponytail" or "normal mode".';

/**
 * The prompt with the ponytail rules put first, like a rules file, so they are not read as a note on the end of the message:
 * in full on a session's first turn, as a reminder after that.
 */
export function withPonytailGuidance(prompt: string, on: boolean, firstTurn: boolean): string {
  if (!on) return prompt;
  const text = firstTurn
    ? `Coding rules for this whole session, chosen by the person who started it. Follow them in all your work until the person says "stop ponytail" or "normal mode".\n\n${ponytailInstructions()}\n\n---\n\n`
    : `${PONYTAIL_REMINDER}\n\n`;
  return text + prompt;
}

/** The bundled principle skills, by name: a session's work folder has each under .claude/skills/<name>/SKILL.md. */
const PRINCIPLE_SKILLS = BUNDLED_SKILLS.map((s) => s.name).filter((n) => n.startsWith('principle-') || n === 'show-me-your-work' || n === 'why');

/** One line naming the principle skills, so an engine that does not load skills by itself (Codex, Kiro, Cursor) can open the one it needs. */
export const PRINCIPLES_INDEX = `Engineering principle skills are in .claude/skills/<name>/SKILL.md of the work folder: ${PRINCIPLE_SKILLS.join(', ')}. When one fits the task (a refactor, a bug's root cause, a design choice, proving a change works, explaining why something is the way it is), open it and follow it.`;

/**
 * Both session styles (terse replies, ponytail) for a session, and on its first turn the index of principle skills. Each engine
 * calls this on the prompt it sends.
 */
export function withSessionGuidance(prompt: string, workflowId: string | null | undefined, firstTurn: boolean): string {
  const withIndex = firstTurn ? `${prompt}\n\n${PRINCIPLES_INDEX}` : prompt;
  return withPonytailGuidance(withCavemanGuidance(withIndex, cavemanMode(workflowId), firstTurn), ponytailMode(workflowId), firstTurn);
}
