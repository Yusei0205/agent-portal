/** Row state for the checklist page, computed from the row as stored. Nothing is saved. */

export function rowState(item) {
  const status = item?.status;
  if (status === 'approved' || status === 'not_applicable') return 'done';
  if (status === 'blocked') return 'blocked';
  if (status === 'in_progress') return 'open';
  if (status === 'pending') {
    const found = item?.finding?.state;
    if (found === 'found' || found === 'not_applicable') return 'auto';
  }
  return 'open';
}

/** An open or blocked row that waits on the client or a vendor, or has a "Waiting for" note. */
export function isWaiting(item) {
  const state = rowState(item);
  if (state !== 'open' && state !== 'blocked') return false;
  return item.owner === 'client' || item.owner === 'vendor' || String(item.waitingFor ?? '').trim() !== '';
}

export function matchesFilter(item, filter) {
  const state = rowState(item);
  switch (filter) {
    case 'open': return state === 'open' || state === 'blocked';
    case 'blocked': return state === 'blocked';
    case 'waiting': return isWaiting(item);
    case 'done': return state === 'done' || state === 'auto';
    default: return true;
  }
}

/** `open` includes blocked rows, so it equals the count of the Open filter. */
export function summarize(items) {
  const count = (filter) => items.filter((item) => matchesFilter(item, filter)).length;
  return { total: items.length, done: count('done'), blocked: count('blocked'), waiting: count('waiting'), open: count('open') };
}
