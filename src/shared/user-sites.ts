import { DEFAULT_CURATED_URLS } from './constants';

/**
 * Sites the user added themselves ("Add a site").
 *
 * Two storage keys: the list (what the user asked for), written by the
 * extension pages, and the status (how far the setup got), written by the pages
 * and the service worker. Change the status only through
 * {@link updateUserSiteStatuses}, or one of them can overwrite the other.
 */
export const USER_SITES_KEY = 'pg_user_sites';
export const USER_SITE_STATUS_KEY = 'pg_user_site_status';
/**
 * Sites where a check has actually run: `host -> time of the first check`. Written by the content script on
 * the site. "Set up" only says the scripts were registered; this says the message box was found and a text
 * was read, which is what the user needs to know about a site nobody has tested.
 */
export const USER_SITE_VERIFIED_KEY = 'pg_user_site_verified';

/** A pending site that still has no permission after this long counts as refused. */
export const PENDING_GRACE_MS = 5 * 60 * 1000;

export interface UserSite {
  host: string;
  /** When the user added it, or last tried it again. */
  addedAt: number;
}

export type UserSiteState = 'pending' | 'active' | 'error';
export type UserSiteErrorReason = 'permission-denied' | 'register-failed';

export interface UserSiteStatus {
  state: UserSiteState;
  reason?: UserSiteErrorReason;
  /** Raw browser error text, for the debug view only. */
  detail?: string;
}

export type UserSiteStatusMap = Record<string, UserSiteStatus>;

export type ParseSiteFailure = 'empty' | 'invalid' | 'builtin' | 'too-broad' | 'shared-hosting' | 'duplicate';
export type ParseSiteResult =
  | { ok: true; host: string }
  | { ok: false; reason: ParseSiteFailure };

/** Second-level labels that make `co.uk`-style public suffixes. */
const SUFFIX_LABELS = new Set(['co', 'com', 'org', 'net', 'gov', 'edu', 'ac', 'or', 'ne', 'go']);

/**
 * Hosting suffixes where every customer gets a subdomain. Adding the suffix itself would put the extension
 * on thousands of unrelated sites, so only a site under it (`alice.github.io`) can be added.
 */
const SHARED_HOSTING_SUFFIXES = new Set([
  'github.io', 'pages.dev', 'workers.dev', 'vercel.app', 'netlify.app', 'herokuapp.com', 'blogspot.com',
  'web.app', 'firebaseapp.com', 'appspot.com', 'onrender.com', 'azurewebsites.net', 'glitch.me', 'wixsite.com',
  'amazonaws.com', 'cloudfront.net', 'azurestaticapps.net', 'windows.net', 'sharepoint.com', 'googleusercontent.com',
  'hf.space', 'streamlit.app', 'replit.app', 'repl.co', 'lovable.app', 'fly.dev', 'railway.app', 'ngrok.io',
  'ngrok-free.app', 'gitlab.io', 'surge.sh', 'deno.dev', 'myshopify.com', 'wordpress.com', 'weebly.com',
  'squarespace.com', 'webflow.io', 'framer.app', 'bubbleapps.io', 'notion.site', 'cloudflareaccess.com',
]);

const LABEL =/^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?)$/;

function builtinHosts(): string[] {
  return DEFAULT_CURATED_URLS.map((url) => new URL(url).hostname);
}

export function isBuiltinHost(host: string): boolean {
  return builtinHosts().some((builtin) => host === builtin || host.endsWith(`.${builtin}`));
}

/**
 * Turn what the user typed (`chat.dk`, `https://www.chat.dk/login`) into the
 * bare host we protect. A leading `www.` and `*.` are dropped: the match
 * pattern already covers subdomains, and people who type `www.chat.dk` mean
 * the site, not only that one name. Only https sites are supported.
 */
export function parseSiteInput(raw: string, existing: readonly string[] = []): ParseSiteResult {
  let text = (raw ?? '').trim().toLowerCase();
  if (!text) return { ok: false, reason: 'empty' };
  if (/^http:\/\//.test(text)) return { ok: false, reason: 'invalid' };
  text = text.replace(/^https:\/\//, '').replace(/^\*\./, '');

  let host: string;
  try {
    const url = new URL(`https://${text}`);
    if (url.port || url.username || url.password) return { ok: false, reason: 'invalid' };
    host = url.hostname; // punycodes international names
  } catch {
    return { ok: false, reason: 'invalid' };
  }
  host = host.replace(/^www\./, '').replace(/\.$/, '');

  const labels = host.split('.');
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label))) {
    return { ok: false, reason: 'invalid' };
  }
  if (/^\d+$/.test(labels[labels.length - 1])) return { ok: false, reason: 'invalid' }; // IP address
  if (labels[labels.length - 1].length < 2) return { ok: false, reason: 'invalid' };
  // `co.uk` would hand the extension every site under it.
  if (labels.length === 2 && SUFFIX_LABELS.has(labels[0]) && labels[1].length === 2) {
    return { ok: false, reason: 'too-broad' };
  }
  if (SHARED_HOSTING_SUFFIXES.has(host)) return { ok: false, reason: 'shared-hosting' };
  if (isBuiltinHost(host)) return { ok: false, reason: 'builtin' };
  if (existing.includes(host)) return { ok: false, reason: 'duplicate' };
  return { ok: true, host };
}

/** Chrome match pattern for a host: `*.` also matches the bare host itself. */
export function originPattern(host: string): string {
  return `https://*.${host}/*`;
}

export function contentScriptId(host: string): string {
  return `pg-user-${host}`;
}

export function hostFromContentScriptId(id: string): string | null {
  const match = /^pg-user-(.+?)(?:-main)?$/.exec(id);
  return match ? match[1] : null;
}

export function urlMatchesHost(url: string | undefined, host: string): boolean {
  if (!url) return false;
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:' && (parsed.hostname === host || parsed.hostname.endsWith(`.${host}`));
  } catch {
    return false;
  }
}

/**
 * True when the page is one of the built-in sites. Compares the parsed host, not the start of the text:
 * `https://claude.ai.evil.example` and `https://claude.ai@evil.example` both begin with a built-in address.
 */
export function isCuratedUrl(url: string | undefined, curatedUrls: readonly string[] = DEFAULT_CURATED_URLS): boolean {
  if (!url) return false;
  try {
    const page = new URL(url);
    if (page.protocol !== 'https:' || page.port !== '') return false;
    return curatedUrls.some((curated) => {
      try {
        return page.hostname === new URL(curated).hostname;
      } catch {
        return false;
      }
    });
  } catch {
    return false;
  }
}

export function findUserSiteHost(url: string | undefined, hosts: readonly string[]): string | null {
  return hosts.find((host) => urlMatchesHost(url, host)) ?? null;
}

/**
 * What to show for a site. The worker records `active`/`error`; a site that is
 * still waiting for permission long after it was added is shown as refused,
 * because the popup that asked may have closed before it could say so.
 */
export function effectiveStatus(
  site: UserSite,
  status: UserSiteStatus | undefined,
  now: number = Date.now(),
): UserSiteStatus {
  if (status && status.state !== 'pending') return status;
  if (now - site.addedAt > PENDING_GRACE_MS) return { state: 'error', reason: 'permission-denied' };
  return { state: 'pending' };
}

// --- Storage (extension pages and service worker) ---

function normalizeSites(raw: unknown): UserSite[] {
  if (!Array.isArray(raw)) return [];
  const seen = new Set<string>();
  const sites: UserSite[] = [];
  for (const entry of raw) {
    const host = typeof entry?.host === 'string' ? entry.host : '';
    if (!host || seen.has(host)) continue;
    seen.add(host);
    sites.push({ host, addedAt: typeof entry.addedAt === 'number' ? entry.addedAt : 0 });
  }
  return sites;
}

export async function loadUserSites(): Promise<UserSite[]> {
  const result = await chrome.storage.local.get(USER_SITES_KEY);
  return normalizeSites(result[USER_SITES_KEY]);
}

export async function loadUserSiteHosts(): Promise<string[]> {
  return (await loadUserSites()).map((site) => site.host);
}

async function saveUserSites(sites: UserSite[]): Promise<void> {
  await chrome.storage.local.set({ [USER_SITES_KEY]: sites });
}

export async function loadUserSiteStatuses(): Promise<UserSiteStatusMap> {
  const result = await chrome.storage.local.get(USER_SITE_STATUS_KEY);
  const raw = result[USER_SITE_STATUS_KEY];
  return raw && typeof raw === 'object' ? (raw as UserSiteStatusMap) : {};
}

/**
 * Read, change and save the statuses as one step. The lock is shared by every page and the service worker of
 * the extension, so no other update can land between the read and the save. Return the same object to save nothing.
 */
export async function updateUserSiteStatuses(
  change: (latest: UserSiteStatusMap) => UserSiteStatusMap | Promise<UserSiteStatusMap>,
): Promise<void> {
  await navigator.locks.request(USER_SITE_STATUS_KEY, async () => {
    const latest = await loadUserSiteStatuses();
    const next = await change(latest);
    if (next !== latest) await chrome.storage.local.set({ [USER_SITE_STATUS_KEY]: next });
  });
}

/**
 * Add a site, or try one again, and ask Chrome for access to it. Must be called from a click
 * handler: the permission prompt needs a user gesture, so the request starts
 * before anything is awaited. If the page that asked closes while the prompt
 * is open (the toolbar popup does), the service worker finishes the job when
 * the permission arrives.
 */
export async function addUserSite(host: string): Promise<{ granted: boolean }> {
  const request = chrome.permissions.request({ origins: [originPattern(host)] });
  // Before the list, because the service worker starts the setup when the list changes and may finish at once.
  await updateUserSiteStatuses((latest) => ({ ...latest, [host]: { state: 'pending' } }));
  // On a retry the new time is what starts the setup again, and gives the new prompt its own waiting time.
  const sites = await loadUserSites();
  const entry: UserSite = { host, addedAt: Date.now() };
  await saveUserSites(sites.some((site) => site.host === host)
    ? sites.map((site) => (site.host === host ? entry : site))
    : [...sites, entry]);

  let granted = false;
  try {
    granted = await request;
  } catch {
    granted = false;
  }
  if (!granted) {
    await updateUserSiteStatuses((latest) => ({ ...latest, [host]: { state: 'error', reason: 'permission-denied' } }));
  }
  return { granted };
}

export async function loadUserSiteVerified(): Promise<Record<string, number>> {
  const result = await chrome.storage.local.get(USER_SITE_VERIFIED_KEY);
  const raw = result[USER_SITE_VERIFIED_KEY];
  return raw && typeof raw === 'object' ? (raw as Record<string, number>) : {};
}

/** Record that a check has run on a site the user added. Does nothing for a site already recorded. */
export async function markUserSiteVerified(host: string, now: number = Date.now()): Promise<void> {
  const verified = await loadUserSiteVerified();
  if (verified[host]) return;
  await chrome.storage.local.set({ [USER_SITE_VERIFIED_KEY]: { ...verified, [host]: now } });
}

/** Remove a site; the service worker drops its scripts and revokes the permission. */
export async function removeUserSite(host: string): Promise<void> {
  const sites = await loadUserSites();
  await saveUserSites(sites.filter((site) => site.host !== host));
  await updateUserSiteStatuses(({ [host]: _removed, ...others }) => others);
  const verified = await loadUserSiteVerified();
  if (verified[host]) {
    delete verified[host];
    await chrome.storage.local.set({ [USER_SITE_VERIFIED_KEY]: verified });
  }
}

export interface UserSitesSnapshot {
  sites: UserSite[];
  statuses: UserSiteStatusMap;
  /** Sites where a check has actually run (see {@link USER_SITE_VERIFIED_KEY}). */
  verified?: Record<string, number>;
}

/** Call `onChange` now and whenever the list or status changes. Returns the unsubscribe. */
export function watchUserSites(onChange: (snapshot: UserSitesSnapshot) => void): () => void {
  const read = async (): Promise<void> => {
    onChange({ sites: await loadUserSites(), statuses: await loadUserSiteStatuses(), verified: await loadUserSiteVerified() });
  };
  const listener = (changes: Record<string, unknown>, area: string): void => {
    if (area === 'local' && (USER_SITES_KEY in changes || USER_SITE_STATUS_KEY in changes || USER_SITE_VERIFIED_KEY in changes)) void read();
  };
  chrome.storage.onChanged.addListener(listener);
  void read();
  return () => chrome.storage.onChanged.removeListener(listener);
}
