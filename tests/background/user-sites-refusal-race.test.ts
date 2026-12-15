import { USER_SITES_KEY, USER_SITE_STATUS_KEY, type UserSiteStatusMap } from '../../src/shared/user-sites';

/**
 * The options page and the service worker both write the status of a site. Storage calls here take
 * time both ways, and each case makes the worker one tick slower, as on a busy machine, so that its reads and
 * writes fall before, between and after those of the page.
 */
describe('a refusal while the service worker is syncing', () => {
  const TICKS = Array.from({ length: 24 }, (_, tick) => tick);
  const REFUSED = { state: 'error', reason: 'permission-denied' };

  let store: Record<string, unknown>;
  let answerPrompt: (granted: boolean) => void;
  let syncs: Array<Promise<void>>;
  let addUserSite: (host: string) => Promise<{ granted: boolean }>;
  let removeUserSite: (host: string) => Promise<void>;
  let syncUserSites: () => Promise<void>;

  const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  const ticks = async (count: number): Promise<void> => {
    for (let i = 0; i < count; i += 1) await tick();
  };
  const settled = async (): Promise<void> => { await Promise.all(syncs); };
  const status = (): UserSiteStatusMap => store[USER_SITE_STATUS_KEY] as UserSiteStatusMap;

  async function start(sites: string[], browserLag: number): Promise<void> {
    jest.resetModules();
    syncs = [];
    store = { [USER_SITES_KEY]: sites.map((host) => ({ host, addedAt: Date.now() })) };
    const prompt = new Promise<boolean>((resolve) => { answerPrompt = resolve; });
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: async (key: string) => {
            await tick();
            const value = structuredClone(store[key]);
            await tick(); // the answer travels back; the store can change meanwhile
            return { [key]: value };
          },
          set: async (value: Record<string, unknown>) => {
            const copy = structuredClone(value);
            await tick();
            Object.assign(store, copy);
            // As in the service worker: a change to the list starts a sync.
            if (USER_SITES_KEY in copy) syncs.push(syncUserSites());
            await tick();
          },
        },
      },
      permissions: { request: () => prompt, contains: async () => { await ticks(browserLag); return false; }, remove: async () => true },
      scripting: { getRegisteredContentScripts: async () => [] },
    };
    ({ syncUserSites } = await import('../../src/background/user-sites'));
    ({ addUserSite, removeUserSite } = await import('../../src/shared/user-sites'));
  }

  test.each(TICKS)('is kept when the sync for the new site waits %i ticks for the browser', async (lag) => {
    await start([], lag);
    answerPrompt(false);
    await addUserSite('chat.dk');
    await settled();

    expect(status()['chat.dk']).toEqual(REFUSED);
  });

  test.each(TICKS)('is kept for a site added during a sync that waits %i ticks for the browser', async (lag) => {
    await start(['first.dk'], lag);
    const earlier = syncUserSites();
    answerPrompt(false);
    await addUserSite('chat.dk');
    await earlier;
    await settled();

    expect(status()['chat.dk']).toEqual(REFUSED);
    expect(status()['first.dk']).toEqual({ state: 'pending' });
  });

  test.each(TICKS)('a site removed during a sync that waits %i ticks for the browser leaves no status behind', async (lag) => {
    await start(['first.dk', 'chat.dk'], lag);
    const earlier = syncUserSites();
    await removeUserSite('chat.dk');
    await earlier;
    await settled();

    expect(status()).toEqual({ 'first.dk': { state: 'pending' } });
  });
});
