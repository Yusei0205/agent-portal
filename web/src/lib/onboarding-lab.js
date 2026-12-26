// Portal workshop: the sandbox project kept in this browser, and the "Check my work" checks.

export const LS_LAB_SANDBOX = 'onboarding-lab-sandbox';

export function sandboxName(date = new Date()) {
  return `Workshop sandbox (${date.toISOString().slice(0, 10)})`;
}

export function loadSandbox(storage = globalThis.localStorage) {
  try {
    const s = JSON.parse(storage?.getItem(LS_LAB_SANDBOX) ?? 'null');
    return s && typeof s.id === 'string' && s.id ? { id: s.id, name: String(s.name ?? '') } : null;
  } catch {
    return null;
  }
}

export function saveSandbox(sandbox, storage = globalThis.localStorage) {
  try {
    if (sandbox) storage?.setItem(LS_LAB_SANDBOX, JSON.stringify({ id: sandbox.id, name: sandbox.name }));
    else storage?.removeItem(LS_LAB_SANDBOX);
  } catch { /* storage blocked */ }
}

export function checkUrl(projectId, check) {
  return `/api/projects/${encodeURIComponent(projectId)}/${check.api}`;
}

/** How many items in the API answer meet the check, and whether that is enough. */
export function evaluateCheck(check, data) {
  const list = Array.isArray(data?.[check.list]) ? data[check.list] : [];
  const where = Object.entries(check.where ?? {});
  const count = list.filter((item) => where.every(([k, v]) => item?.[k] === v)).length;
  return { count, passed: count >= (check.min ?? 1) };
}

/** The sandbox's page for an exercise, as a hash link. */
export function sandboxHref(projectId, open) {
  return `#/p/${[projectId, ...(open ?? [])].map(encodeURIComponent).join('/')}`;
}
