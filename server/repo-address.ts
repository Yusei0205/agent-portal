/** Which addresses a repository can have, and which host a connection's sign-in belongs to. */
import path from 'node:path';

const ADDRESS_RULE = 'Use an https or SSH address.';

/** git-remote-codecommit's forms: codecommit::<region>://[<profile>@]<repo> and codecommit://[<profile>@]<repo>. */
const CODECOMMIT_HELPER = /^codecommit(::[a-z0-9-]+)?:\/\/([A-Za-z0-9][A-Za-z0-9._+=,-]*@)?[A-Za-z0-9._][A-Za-z0-9._-]*$/;

/** Why an address cannot be cloned from, or null. Folders on this machine need PORTAL_ALLOW_LOCAL_REPOS=1. */
export function repoAddressProblem(url: string): string | null {
  if (/^(https|ssh):\/\/[^/-]/i.test(url) && !url.includes('\\') && URL.canParse(url)) return null;
  if (/^git@[A-Za-z0-9][A-Za-z0-9.-]*:[^:]/.test(url) || CODECOMMIT_HELPER.test(url)) return null;
  if (process.env.PORTAL_ALLOW_LOCAL_REPOS === '1' &&
      (path.isAbsolute(url) || /^(file:\/\/|http:\/\/(127\.0\.0\.1|localhost|\[::1\])[:/])/i.test(url))) return null;
  return ADDRESS_RULE;
}

export function isCodeCommitUrl(url: string): boolean {
  return /^(vpce-[a-z0-9-]+\.)?git-codecommit(-fips)?\.[a-z0-9-]+\.(vpce\.)?amazonaws\.com(\.cn)?$/.test(URL.parse(url)?.hostname ?? '');
}

/** A "Host" as typed: git.example.com, optionally with a port. Lower case, or null when it is not a host. */
export function parseGitHost(value: unknown): string | null {
  const host = String(value ?? '').trim().toLowerCase();
  return /^(\[[0-9a-f:.]+\]|[a-z0-9_-]+(\.[a-z0-9_-]+)*)(:\d{1,5})?$/.test(host) && URL.canParse(`https://${host}`) ? host : null;
}

/** True when an http(s) address is on exactly this host and port (the port left out means the usual one). */
export function onHost(url: string, host: string): boolean {
  const u = URL.parse(url);
  return !!u && !url.includes('\\') && URL.parse(`${u.protocol}//${host}`)?.host === u.host;
}

/** The same http(s) address ending in .git, or null when there is nothing to add. GitLab redirects one to the other. */
export function dotGitForm(url: string): string | null {
  return /^https?:\/\/[^?#]+$/i.test(url) && !/\.git\/*$/i.test(url) ? url.replace(/\/+$/, '') + '.git' : null;
}

export const isRedirect = (error: unknown): boolean => /returned error: 30[12378]/.test(String((error as Error)?.message ?? error));
