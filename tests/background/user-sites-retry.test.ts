import {
  addUserSite, effectiveStatus, PENDING_GRACE_MS, USER_SITES_KEY, USER_SITE_STATUS_KEY,
  type UserSite, type UserSiteStatusMap,
} from '../../src/shared/user-sites';
import { syncUserSites } from '../../src/background/user-sites';

describe('trying a site again', () => {
  const LONG_AGO = Date.now() - 2 * PENDING_GRACE_MS;

  let store: Record<string, unknown>;
  let granted: boolean;
  let request: jest.Mock;
  let syncs: Array<Promise<void>>;

  const status = () => (store[USER_SITE_STATUS_KEY] as UserSiteStatusMap)['chat.dk'];
  const sites = () => store[USER_SITES_KEY] as UserSite[];

  beforeEach(() => {
    syncs = [];
    const registered: Array<{ id: string }> = [];
    store = {
      [USER_SITES_KEY]: [{ host: 'chat.dk', addedAt: LONG_AGO }, { host: 'other.dk', addedAt: LONG_AGO }],
      [USER_SITE_STATUS_KEY]: { 'chat.dk': { state: 'error', reason: 'register-failed', detail: 'nope' } },
    };
    request = jest.fn(async () => granted);
    (globalThis as any).chrome = {
      storage: {
        local: {
          get: async (key: string) => ({ [key]: structuredClone(store[key]) }),
          set: async (value: Record<string, unknown>) => {
            // As in Chrome and the service worker: only a real change to the list starts a sync.
            const changed = USER_SITES_KEY in value
              && JSON.stringify(value[USER_SITES_KEY]) !== JSON.stringify(store[USER_SITES_KEY]);
            Object.assign(store, structuredClone(value));
            if (changed) syncs.push(syncUserSites());
          },
        },
      },
      permissions: { request, contains: async () => granted, remove: async () => true },
      scripting: {
        getRegisteredContentScripts: async () => registered,
        registerContentScripts: async (scripts: Array<{ id: string }>) => { registered.push(...scripts); },
        unregisterContentScripts: async () => undefined,
        executeScript: async () => [],
      },
      tabs: { query: async () => [] },
    };
  });

  test('sets it up when the access was already granted', async () => {
    granted = true;
    await addUserSite('chat.dk');
    await Promise.all(syncs);

    expect(status()).toEqual({ state: 'active' });
    expect(sites().map((site) => site.host)).toEqual(['chat.dk', 'other.dk']);
  });

  test('shows it as waiting, not refused, while the new prompt is open', async () => {
    granted = false;
    let answer: (value: boolean) => void = () => undefined;
    request.mockReturnValue(new Promise<boolean>((resolve) => { answer = resolve; }));
    const retried = addUserSite('chat.dk');
    await new Promise((resolve) => setTimeout(resolve, 20));
    await Promise.all(syncs);

    expect(effectiveStatus(sites()[0], status())).toEqual({ state: 'pending' });

    answer(false);
    await retried;
    expect(status()).toEqual({ state: 'error', reason: 'permission-denied' });
  });
});
