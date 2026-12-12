import { getSetting, setSetting } from './settings.ts';
import { getDb } from './db.ts';

export const autoMergeKey = (id: string): string => `session-delivery:auto:${id}`;
export function sessionAutoMerge(id: string): boolean { return getSetting(getDb(), autoMergeKey(id)) === 'true'; }
export async function setSessionAutoMerge(id: string, enabled: boolean): Promise<void> { await setSetting(getDb(), autoMergeKey(id), JSON.stringify(enabled)); }
