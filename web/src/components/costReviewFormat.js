/** Money and labels as the cost review viewer shows them. Estimates are ranges, so whole units are enough. */

const SYMBOLS = { USD: '$', EUR: '€', GBP: '£' };

/** One amount: "$1,234", "$12.5k" from 10,000 up; other currencies without a symbol as "1,234 SGD". */
export function money(n, currency = 'USD') {
  const value = Number(n) || 0;
  const body = value >= 10_000
    ? `${(value / 1000).toLocaleString('en-US', { maximumFractionDigits: 1 })}k`
    : value.toLocaleString('en-US', { maximumFractionDigits: 0 });
  const symbol = SYMBOLS[currency || 'USD'];
  return symbol ? `${symbol}${body}` : `${body} ${currency}`;
}

/** A range: "$40–$90", or one amount when low and high agree. */
export function formatRange(range, currency = 'USD') {
  if (!range) return 'n/a';
  return range.low === range.high ? money(range.low, currency) : `${money(range.low, currency)}–${money(range.high, currency)}`;
}

export const STATUS_LABELS = { ok: 'Fine', optimise: 'Could optimise', saving: 'Clear saving' };

export const HEALTH_LABELS = { healthy: 'Healthy', degraded: 'Degraded', failed: 'Failed', unknown: 'Not checked' };

/** A component's monthly cost as the floor plan labels it: what was billed, or the estimate. */
export function costLabel(component, currency = 'USD') {
  const range = formatRange(component?.monthlyCost, currency);
  return component?.monthlyCost?.basis === 'billed' ? `${range}/mo spent` : `~${range}/mo`;
}

export const CATEGORY_LABELS = {
  cost: 'Cost',
  reliability: 'Reliability',
  security: 'Security',
  performance: 'Performance',
  operations: 'Operations',
};

export const EFFORT_LABELS = { S: 'small', M: 'medium', L: 'large' };

export const AWS_ACCOUNT_LABELS = { used: 'read', denied: 'denied', partial: 'partly read', 'not-used': 'not used' };

/** The Cost Explorer badge: what the costs are based on. */
export function costExplorerLabel(use) {
  if (use === 'used') return 'Cost Explorer: used → billed costs';
  if (use === 'denied') return 'Cost Explorer: denied → estimates';
  return 'Cost Explorer: not used → estimates';
}

/** Shorten a label for a chip on the canvas; the full text stays in the accessible name. */
export function shorten(s, max) {
  const t = String(s ?? '');
  return t.length > max ? `${t.slice(0, max - 1)}…` : t;
}

/** The first sentence of a Markdown fix as plain text, cut to max characters. */
export function fixExcerpt(fix, max = 120) {
  const plain = String(fix ?? '').replace(/!?\[([^\]]*)\]\([^)]*\)|^\s*(?:#+|>)\s+|(\*\*|[*`])(?=\S)(.+?)\2/gm, (m, text, _mark, body) => text ?? body ?? '').replace(/\s+/g, ' ').trim();
  return shorten(plain.match(/^.*?[.!?](?=\s|$)/)?.[0] ?? plain, max);
}
