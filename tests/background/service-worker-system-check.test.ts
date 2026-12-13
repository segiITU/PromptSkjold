import { DEFAULT_SETTINGS } from '../../src/shared/constants';
import { SYSTEM_CHECK_STORAGE_KEY, buildSystemCheckResult } from '../../src/shared/system-check-storage';

const operationOf = (message: any): any => message?.type === 'OFFSCREEN_REQUEST' ? message.payload : message;

const SETTINGS_KEY = 'pg_settings';

describe('background system compatibility orchestration', () => {
  let store: Record<string, unknown>;
  let installedListener: ((details?: { reason: string }) => Promise<void>) | undefined;
  let executeScript: jest.Mock;
  let tabsQuery: jest.Mock;
  let messageListener: ((message: unknown, sender: unknown, sendResponse: (response: unknown) => void) => boolean) | undefined;
  let storageChangedListener: ((changes: Record<string, { oldValue?: unknown; newValue?: unknown }>, areaName: string) => void) | undefined;
  let sendMessage: jest.Mock;
  let createDocument: jest.Mock;
  let closeDocument: jest.Mock;
  let hasDocument: jest.Mock;

  async function importWorker(): Promise<void> {
    jest.resetModules();
    store = {};
    installedListener = undefined;
    sendMessage = jest.fn().mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'COLLECT_SYSTEM_SIGNALS') {
        return { type: 'SYSTEM_SIGNALS', payload: { browserMemoryGb: 2, webGpu: 'available' } };
      }
      return {};
    });
    createDocument = jest.fn().mockResolvedValue(undefined);
    closeDocument = jest.fn().mockResolvedValue(undefined);
    hasDocument = jest.fn().mockResolvedValue(false);
    executeScript = jest.fn().mockResolvedValue([]);
    tabsQuery = jest.fn().mockResolvedValue([]);

    (globalThis as any).chrome = {
      storage: {
        local: {
          get: jest.fn(async (key: string) => ({ [key]: store[key] })),
          set: jest.fn(async (value: Record<string, unknown>) => { store = { ...store, ...value }; }),
          remove: jest.fn(async (key: string) => { delete store[key]; }),
        },
        onChanged: { addListener: jest.fn((listener) => { storageChangedListener = listener; }) },
      },
      runtime: {
        sendMessage,
        onMessage: { addListener: jest.fn((listener) => { messageListener = listener; }) },
        onInstalled: { addListener: jest.fn((listener) => { installedListener = listener; }) },
        onStartup: { addListener: jest.fn() },
        getURL: jest.fn((path: string) => `chrome-extension://test/${path}`),
        getManifest: jest.fn(() => ({
          content_scripts: [
            { matches: ['https://chatgpt.com/*', 'https://claude.ai/*'], js: ['content/content-script.js'] },
            { matches: ['https://chatgpt.com/*', 'https://claude.ai/*'], js: ['content/clipboard-interceptor-page.js'], world: 'MAIN' },
          ],
        })),
      },
      offscreen: {
        hasDocument,
        createDocument,
        closeDocument,
      },
      permissions: {
        onAdded: { addListener: jest.fn() },
        onRemoved: { addListener: jest.fn() },
      },
      scripting: { executeScript },
      tabs: {
        query: tabsQuery,
        get: jest.fn(),
        create: jest.fn(),
        onActivated: { addListener: jest.fn() },
        onUpdated: { addListener: jest.fn() },
      },
      action: {
        setIcon: jest.fn(),
        setBadgeText: jest.fn(),
      },
    };

    await import('../../src/background/service-worker');
  }

  async function flushAsyncWork(): Promise<void> {
    for (let i = 0; i < 20; i += 1) await Promise.resolve();
  }

  test('auto-disables transformer Local AI once on a first critical compatibility result', async () => {
    await importWorker();

    await installedListener?.();

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({
      nerProvider: 'off',
      nerModel: DEFAULT_SETTINGS.nerModel,
    }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      tier: 'critical',
      recommendation: 'auto-disable-local-ai',
      localAiState: 'off-low-memory-auto',
      criticalModal: 'pending',
    }));
    expect(createDocument).toHaveBeenCalledTimes(1);
  });

  test('a fresh install starts PromptSkjold in chatbot tabs that were already open', async () => {
    await importWorker();
    tabsQuery.mockImplementation(async (query: { url?: string[] }) =>
      Array.isArray(query?.url) && query.url.includes('https://chatgpt.com/*') ? [{ id: 7, url: 'https://chatgpt.com/c/1' }] : []);

    await installedListener?.({ reason: 'install' });

    expect(tabsQuery).toHaveBeenCalledWith({ url: ['https://chatgpt.com/*', 'https://claude.ai/*'] });
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ['content/clipboard-interceptor-page.js'], world: 'MAIN' });
    expect(executeScript).toHaveBeenCalledWith({ target: { tabId: 7 }, files: ['content/content-script.js'] });
  });

  test('an update leaves open tabs alone: the old copy still runs there', async () => {
    await importWorker();
    tabsQuery.mockResolvedValue([{ id: 7, url: 'https://chatgpt.com/c/1' }]);

    await installedListener?.({ reason: 'update' });

    expect(executeScript).not.toHaveBeenCalled();
  });

  test('does not disable Local AI on warning memory', async () => {
    await importWorker();
    sendMessage.mockImplementationOnce(async () => ({
      type: 'SYSTEM_SIGNALS',
      payload: { browserMemoryGb: 4, webGpu: 'available' },
    }));

    await installedListener?.();

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      tier: 'warning',
      localAiState: 'enabled',
    }));
  });

  test('existing low-memory override prevents repeated automatic disabling', async () => {
    await importWorker();
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100),
      localAiState: 'enabled-low-memory-override',
      lowMemoryOverride: true,
    };
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };

    await installedListener?.();

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(createDocument).not.toHaveBeenCalled();
  });

  test('re-enables Local AI when an old auto-disable record is no longer critical', async () => {
    await importWorker();
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 8, webGpu: 'available' }, 100),
      policyVersion: 1,
      tier: 'critical',
      recommendation: 'auto-disable-local-ai',
      localAiState: 'off-low-memory-auto',
      criticalModal: 'dismissed',
    };
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'off' };

    await installedListener?.();

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      policyVersion: 2,
      tier: 'ok',
      recommendation: 'none',
      localAiState: 'enabled',
      criticalModal: 'none',
    }));
    expect(createDocument).not.toHaveBeenCalled();
  });

  test('dismiss critical modal message persists dismissal', async () => {
    await importWorker();
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100),
      localAiState: 'off-low-memory-auto',
      criticalModal: 'pending',
    };

    const response = await new Promise((resolve) => {
      messageListener?.({ type: 'DISMISS_CRITICAL_LOCAL_AI_MODAL' }, {}, resolve);
    });

    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({ criticalModal: 'dismissed' }));
    expect(response).toEqual({
      ok: true,
      payload: expect.objectContaining({ criticalModal: 'dismissed' }),
    });
  });

  test('explicit Local AI enable on critical systems records low-memory override', async () => {
    await importWorker();
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100);
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'off' };

    const response = await new Promise((resolve) => {
      messageListener?.({ type: 'SET_LOCAL_AI_DETECTION', payload: { enabled: true } }, {}, resolve);
    });

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      localAiState: 'enabled-low-memory-override',
      lowMemoryOverride: true,
    }));
    expect(response).toEqual({
      type: 'SYSTEM_COMPATIBILITY_STATUS',
      payload: expect.objectContaining({ localAiState: 'enabled-low-memory-override' }),
    });
  });

  test('explicit Local AI off records user choice', async () => {
    await importWorker();
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 16, webGpu: 'available' }, 100);
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    hasDocument.mockResolvedValue(true);

    await new Promise((resolve) => {
      messageListener?.({ type: 'SET_LOCAL_AI_DETECTION', payload: { enabled: false } }, {}, resolve);
    });

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'off' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({ localAiState: 'off-user-choice' }));
    expect(closeDocument).toHaveBeenCalledTimes(1);
  });

  test('warmup message creates the NER offscreen document and returns model status', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') return { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'ready', model: 'bardsai' } };
      return {};
    });

    const response = await new Promise((resolve) => {
      messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
    });

    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'OFFSCREEN_REQUEST', payload: expect.objectContaining({ type: 'DETECT_PII' }) }));
    expect(response).toEqual({ type: 'NER_STATUS', payload: expect.objectContaining({ state: 'ready' }) });
  });

  test('progress of a file check goes to the tab that asked, only from the offscreen document and only while it runs', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    (chrome.runtime as any).id = 'test';
    const tabsSend = jest.fn().mockResolvedValue(undefined);
    (chrome.tabs as any).sendMessage = tabsSend;
    hasDocument.mockResolvedValue(true);
    let finish: (value: unknown) => void = () => undefined;
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return new Promise((resolve) => { finish = resolve; });
      return {};
    });
    const progress = { type: 'DETECTION_PROGRESS', payload: { requestId: 'file-1', scanned: 2, total: 5 } };
    const offscreen = { id: 'test', url: 'chrome-extension://test/offscreen/offscreen.html' };
    const page = { id: 'test', url: 'https://chatgpt.com/', tab: { id: 7 } };

    // The worker arms its idle-unload timer once the check is done; fake timers keep it from holding the test open.
    jest.useFakeTimers();
    try {
      const response = new Promise((resolve) => {
        messageListener?.({ type: 'DETECT_PII', payload: { requestId: 'file-1', text: 'Mette Hansen', file: true } }, page, resolve);
      });
      await flushAsyncWork();
      await flushAsyncWork();

      expect(messageListener?.(progress, offscreen, jest.fn())).toBe(false);
      messageListener?.(progress, page, jest.fn());
      messageListener?.(progress, { id: 'other', url: offscreen.url }, jest.fn());
      messageListener?.({ ...progress, payload: { ...progress.payload, requestId: 'other' } }, offscreen, jest.fn());
      expect(tabsSend).toHaveBeenCalledTimes(1);
      expect(tabsSend).toHaveBeenCalledWith(7, progress);

      finish({ type: 'PII_RESULT', payload: { requestId: 'file-1', spans: [] } });
      await response;
      messageListener?.(progress, offscreen, jest.fn());
      expect(tabsSend).toHaveBeenCalledTimes(1);
      // Let the worker arm its idle timer while the timers are still fake.
      await flushAsyncWork();
    } finally {
      jest.clearAllTimers();
      jest.useRealTimers();
    }
  });

  test('failed warmup flips Local AI to off and records a load failure reason', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 16, webGpu: 'available' }, 100);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') {
        return {
          type: 'NER_STATUS',
          payload: { mode: 'transformers', state: 'failed', message: 'WASM init failed' },
        };
      }
      return {};
    });

    jest.useFakeTimers();
    try {
      const pending = new Promise((resolve) => {
        messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
      });
      await jest.advanceTimersByTimeAsync(60_000);
      const response = await pending;

      expect(response).toEqual({
        type: 'NER_STATUS',
        payload: expect.objectContaining({ state: 'failed' }),
      });
    } finally {
      jest.useRealTimers();
    }
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'off' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      localAiState: 'off-load-failure',
      runtimeState: 'failed',
      loadFailure: expect.objectContaining({ message: 'WASM init failed' }),
    }));
  });

  test('a transient warmup failure is retried and does not turn Local AI off', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 16, webGpu: 'available' }, 100);
    let statusCalls = 0;
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') {
        statusCalls += 1;
        return statusCalls === 1
          ? { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'failed', message: 'Receiving end does not exist' } }
          : { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'ready', model: 'bardsai' } };
      }
      return {};
    });

    jest.useFakeTimers();
    try {
      const pending = new Promise((resolve) => {
        messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
      });
      await jest.advanceTimersByTimeAsync(60_000);

      expect(await pending).toEqual({ type: 'NER_STATUS', payload: expect.objectContaining({ state: 'ready' }) });
    } finally {
      jest.useRealTimers();
    }
    expect(statusCalls).toBe(2);
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).not.toEqual(expect.objectContaining({ localAiState: 'off-load-failure' }));
  });

  test('missing model assets are not retried', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 16, webGpu: 'available' }, 100);
    let statusCalls = 0;
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') {
        statusCalls += 1;
        return { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'failed', message: 'Missing transformer NER assets: models/x' } };
      }
      return {};
    });

    await new Promise((resolve) => {
      messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
    });

    expect(statusCalls).toBe(1);
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'off' }));
  });

  test('successful warmup persists runtimeState=ready in system-check storage', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') {
        return {
          type: 'NER_STATUS',
          payload: { mode: 'transformers', state: 'ready', model: 'bardsai', device: 'webgpu' },
        };
      }
      return {};
    });

    await new Promise((resolve) => {
      messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
    });

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({ runtimeState: 'ready' }));
  });

  test('retry after failure (re-enable then warmup ready) clears the load-failure marker', async () => {
    await importWorker();
    const failed = {
      ...buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100),
      localAiState: 'off-load-failure' as const,
      runtimeState: 'failed' as const,
      loadFailure: { message: 'old failure', at: 50 },
    };
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'off' };
    store[SYSTEM_CHECK_STORAGE_KEY] = failed;

    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') return { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'ready', model: 'bardsai' } };
      return {};
    });

    await new Promise((resolve) => {
      messageListener?.({ type: 'SET_LOCAL_AI_DETECTION', payload: { enabled: true } }, {}, resolve);
    });
    await new Promise((resolve) => {
      messageListener?.({ type: 'WARM_UP_LOCAL_AI', payload: { config: { ner_provider: 'transformers' } } }, {}, resolve);
    });

    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      localAiState: 'enabled',
      runtimeState: 'ready',
      loadFailure: undefined,
    }));
  });

  test('re-run system check updates stored compatibility without disabling Local AI on warning memory', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'COLLECT_SYSTEM_SIGNALS') {
        return { type: 'SYSTEM_SIGNALS', payload: { browserMemoryGb: 4, webGpu: 'available' } };
      }
      return {};
    });

    const response = await new Promise<any>((resolve) => {
      messageListener?.({ type: 'RE_RUN_SYSTEM_CHECK' }, {}, resolve);
    });

    expect(response.type).toBe('SYSTEM_COMPATIBILITY_STATUS');
    expect(response.payload).toEqual(expect.objectContaining({ tier: 'warning' }));
    expect(response.pendingCriticalRecommendation).toBe(false);
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({ tier: 'warning' }));
  });

  test('re-run that becomes critical with Local AI on flags a pending recommendation but does not disable yet', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'COLLECT_SYSTEM_SIGNALS') {
        return { type: 'SYSTEM_SIGNALS', payload: { browserMemoryGb: 2, webGpu: 'available' } };
      }
      return {};
    });

    const response = await new Promise<any>((resolve) => {
      messageListener?.({ type: 'RE_RUN_SYSTEM_CHECK' }, {}, resolve);
    });

    expect(response.payload).toEqual(expect.objectContaining({
      tier: 'critical',
      recommendation: 'auto-disable-local-ai',
      localAiState: 'enabled',
      criticalModal: 'none',
    }));
    expect(response.pendingCriticalRecommendation).toBe(true);
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
  });

  test('re-run preserves explicit low-memory override and does not flag a pending recommendation', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100),
      localAiState: 'enabled-low-memory-override',
      lowMemoryOverride: true,
    };
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'COLLECT_SYSTEM_SIGNALS') {
        return { type: 'SYSTEM_SIGNALS', payload: { browserMemoryGb: 2, webGpu: 'available' } };
      }
      return {};
    });

    const response = await new Promise<any>((resolve) => {
      messageListener?.({ type: 'RE_RUN_SYSTEM_CHECK' }, {}, resolve);
    });

    expect(response.pendingCriticalRecommendation).toBe(false);
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      lowMemoryOverride: true,
      localAiState: 'enabled-low-memory-override',
    }));
  });

  test('re-run does not request a NER offscreen document or call GET_NER_STATUS', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'COLLECT_SYSTEM_SIGNALS') {
        return { type: 'SYSTEM_SIGNALS', payload: { browserMemoryGb: 32, webGpu: 'available' } };
      }
      return {};
    });

    await new Promise<any>((resolve) => {
      messageListener?.({ type: 'RE_RUN_SYSTEM_CHECK' }, {}, resolve);
    });

    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(createDocument.mock.calls[0][0].url).toContain('system-check/system-check-offscreen.html');
    const nerLoadCalled = sendMessage.mock.calls.some(([msg]) => operationOf(msg)?.type === 'GET_NER_STATUS' || operationOf(msg)?.type === 'DETECT_PII');
    expect(nerLoadCalled).toBe(false);
  });

  test('accepting a critical recommendation disables Local AI and re-pends the modal', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100),
      localAiState: 'enabled',
      criticalModal: 'dismissed',
    };
    hasDocument.mockResolvedValue(true);

    const response = await new Promise<any>((resolve) => {
      messageListener?.({ type: 'APPLY_CRITICAL_RECOMMENDATION', payload: { accepted: true } }, {}, resolve);
    });

    expect(response.type).toBe('SYSTEM_COMPATIBILITY_STATUS');
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'off' }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({
      localAiState: 'off-low-memory-auto',
      criticalModal: 'pending',
    }));
    expect(closeDocument).toHaveBeenCalledTimes(1);
  });

  test('declining a critical recommendation preserves Local AI and records the decline', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'transformers' };
    store[SYSTEM_CHECK_STORAGE_KEY] = {
      ...buildSystemCheckResult({ browserMemoryGb: 2, webGpu: 'available' }, 100),
      localAiState: 'enabled',
    };

    const response = await new Promise<any>((resolve) => {
      messageListener?.({ type: 'APPLY_CRITICAL_RECOMMENDATION', payload: { accepted: false } }, {}, resolve);
    });

    expect(response.type).toBe('SYSTEM_COMPATIBILITY_STATUS');
    expect(store[SETTINGS_KEY]).toEqual(expect.objectContaining({ nerProvider: 'transformers' }));
    const stored = store[SYSTEM_CHECK_STORAGE_KEY] as any;
    expect(stored.localAiState).toBe('enabled');
    expect(typeof stored.recommendationDeclinedAt).toBe('number');
    expect(stored.criticalModal).not.toBe('pending');
  });

  test('Local AI off status requests do not create the NER offscreen document', async () => {
    await importWorker();
    store[SETTINGS_KEY] = { ...DEFAULT_SETTINGS, nerProvider: 'off' };

    const response = await new Promise((resolve) => {
      messageListener?.({ type: 'GET_NER_STATUS' }, {}, resolve);
    });

    expect(response).toEqual({
      type: 'NER_STATUS',
      payload: expect.objectContaining({ mode: 'off', state: 'unavailable' }),
    });
    expect(createDocument).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'OFFSCREEN_REQUEST', payload: expect.objectContaining({ type: 'GET_NER_STATUS' }) }));
  });

  test('turning the global toggle off closes the NER offscreen document', async () => {
    await importWorker();
    hasDocument.mockResolvedValue(true);

    storageChangedListener?.({
      [SETTINGS_KEY]: {
        oldValue: { ...DEFAULT_SETTINGS, nerProvider: 'transformers', enabled: true },
        newValue: { ...DEFAULT_SETTINGS, nerProvider: 'transformers', enabled: false },
      },
    }, 'local');
    await flushAsyncWork();

    expect(closeDocument).toHaveBeenCalledTimes(1);
  });

  test('settings writes while already disabled do not tear down the offscreen document', async () => {
    await importWorker();
    hasDocument.mockResolvedValue(true);
    const disabled = { ...DEFAULT_SETTINGS, nerProvider: 'transformers', enabled: false, localAiUnloadTimeoutMs: null };
    store[SETTINGS_KEY] = disabled;

    storageChangedListener?.({
      [SETTINGS_KEY]: {
        oldValue: disabled,
        newValue: { ...disabled, minConfidence: 0.7 },
      },
    }, 'local');
    await flushAsyncWork();

    expect(closeDocument).not.toHaveBeenCalled();
  });

  test('supported-page activity does not warm Local AI when active-page warmup is disabled', async () => {
    await importWorker();
    store[SETTINGS_KEY] = {
      ...DEFAULT_SETTINGS,
      autoWarmLocalAiOnActiveSupportedPage: false,
    };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 7, url: 'https://chatgpt.com/c/1' }]);

    const response = await new Promise((resolve) => {
      messageListener?.(
        { type: 'SUPPORTED_PAGE_ACTIVITY', payload: { visible: true } },
        { tab: { id: 7, url: 'https://chatgpt.com/c/1' } },
        resolve,
      );
    });

    expect(response).toEqual({ ok: true });
    expect(createDocument).not.toHaveBeenCalled();
    expect(sendMessage).not.toHaveBeenCalledWith(expect.objectContaining({ type: 'OFFSCREEN_REQUEST', payload: expect.objectContaining({ type: 'DETECT_PII' }) }));
  });

  test('supported-page activity can opt in to Local AI warmup on capable systems', async () => {
    await importWorker();
    store[SETTINGS_KEY] = {
      ...DEFAULT_SETTINGS,
      autoWarmLocalAiOnActiveSupportedPage: true,
    };
    store[SYSTEM_CHECK_STORAGE_KEY] = buildSystemCheckResult({ browserMemoryGb: 32, webGpu: 'available' }, 100);
    (chrome.tabs.query as jest.Mock).mockResolvedValue([{ id: 7, url: 'https://chatgpt.com/c/1' }]);
    sendMessage.mockImplementation(async (message) => {
      message = operationOf(message);
      if (message?.type === 'OFFSCREEN_PING') return { type: 'OFFSCREEN_PONG' };
      if (message?.type === 'DETECT_PII') return { type: 'PII_RESULT', payload: { requestId: message.payload.requestId, spans: [] } };
      if (message?.type === 'GET_NER_STATUS') return { type: 'NER_STATUS', payload: { mode: 'transformers', state: 'ready', model: 'bardsai' } };
      return {};
    });

    await new Promise((resolve) => {
      messageListener?.(
        { type: 'SUPPORTED_PAGE_ACTIVITY', payload: { visible: true } },
        { tab: { id: 7, url: 'https://chatgpt.com/c/1' } },
        resolve,
      );
    });
    await flushAsyncWork();

    expect(createDocument).toHaveBeenCalledTimes(1);
    expect(sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'OFFSCREEN_REQUEST', payload: expect.objectContaining({ type: 'DETECT_PII' }) }));
    expect(store[SYSTEM_CHECK_STORAGE_KEY]).toEqual(expect.objectContaining({ runtimeState: 'ready' }));
  });
});
