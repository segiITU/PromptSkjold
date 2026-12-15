// The suite asserts English copy; production defaults to Danish (see src/shared/i18n/core.ts).
(globalThis as any).__PK_DEFAULT_LANGUAGE__ = 'en';

// Mock Chrome extension APIs for testing
(globalThis as any).chrome = {
  storage: {
    local: {
      get: jest.fn().mockResolvedValue({}),
      set: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
    },
    // Where conversation records go for a profile with cross-session memory
    // switched off. Present here because production code must degrade rather
    // than fail when it is missing — tests that need it to be absent delete it
    // explicitly.
    session: {
      get: jest.fn().mockResolvedValue({}),
      set: jest.fn().mockResolvedValue(undefined),
      remove: jest.fn().mockResolvedValue(undefined),
      setAccessLevel: jest.fn().mockResolvedValue(undefined),
    },
  },
  runtime: {
    getURL: jest.fn((path: string) => `chrome-extension://test/${path}`),
    sendMessage: jest.fn().mockResolvedValue({}),
  },
  i18n: {
    getUILanguage: () => 'en',
  },
  tabs: {
    query: jest.fn().mockResolvedValue([]),
    sendMessage: jest.fn().mockResolvedValue(undefined),
  },
};

// Web Locks, which Chrome has in pages and workers but Node 20 and jsdom lack: one holder at a time, in order.
const lockTails = new Map<string, Promise<unknown>>();
const locks = {
  request<T>(name: string, run: () => Promise<T>): Promise<T> {
    const result = (lockTails.get(name) ?? Promise.resolve()).then(run);
    lockTails.set(name, result.catch(() => undefined));
    return result;
  },
};
if (typeof navigator === 'undefined') {
  Object.defineProperty(globalThis, 'navigator', { configurable: true, value: { locks } });
} else {
  Object.defineProperty(navigator, 'locks', { configurable: true, value: locks });
}
