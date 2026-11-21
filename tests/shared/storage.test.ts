import { DEFAULT_CURATED_URLS, DEFAULT_SETTINGS } from '../../src/shared/constants';
import { loadSettings, saveSettings } from '../../src/shared/storage';

describe('settings storage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  test('loads the default transformer NER provider when no setting is stored', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({});

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({
        nerProvider: 'transformers',
        nerModel: 'bardsai-mini',
        clipboardInterceptEnabled: true,
        cancelDetectionBehavior: 'ask',
        localAiUnloadTimeoutMs: 600000,
        keepLocalAiLoadedWhileActive: true,
        autoWarmLocalAiOnActiveSupportedPage: true,
      })
    );
  });

  test('debug logging is off unless the user switches it on', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({});
    expect(DEFAULT_SETTINGS.debug).toBe(false);
    await expect(loadSettings()).resolves.toEqual(expect.objectContaining({ debug: false }));

    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({ pg_settings: { ...DEFAULT_SETTINGS, debug: true } });
    await expect(loadSettings()).resolves.toEqual(expect.objectContaining({ debug: true }));
  });

  test('persists a selected NER provider mode', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({ nerProvider: 'fixture' });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({ nerProvider: 'fixture' }),
    });
  });

  test('persists the BardsAI mini model as an active transformer NER model selection', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({ nerModel: 'bardsai-mini' });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({ nerModel: 'bardsai-mini' }),
    });
  });

  test('normalizes invalid stored NER provider modes to the default', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: { ...DEFAULT_SETTINGS, nerProvider: 'banana' },
    });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ nerProvider: 'transformers' })
    );
  });

  test('normalizes invalid stored NER model keys to the default', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: { ...DEFAULT_SETTINGS, nerModel: 'banana' },
    });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ nerModel: 'bardsai-mini' })
    );
  });

  test('defaults missing and invalid WebGPU dtype preferences to the low-memory artifact', async () => {
    const { nerWebGpuDtype: _omitted, ...storedBeforeFlag } = DEFAULT_SETTINGS;
    (chrome.storage.local.get as jest.Mock)
      .mockResolvedValueOnce({ pg_settings: storedBeforeFlag })
      .mockResolvedValueOnce({ pg_settings: { ...DEFAULT_SETTINGS, nerWebGpuDtype: 'q8' } });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ nerWebGpuDtype: 'q4f16' })
    );
    // 'q8' is a valid artifact but never a WebGPU preference — reject it too.
    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ nerWebGpuDtype: 'q4f16' })
    );
  });

  test('normalizes obsolete WebGPU dtype preferences to q4f16 on save', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({ nerWebGpuDtype: 'fp16' as never });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({ nerWebGpuDtype: 'q4f16' }),
    });
  });

  test('defaults existing stored settings to clipboard interception enabled', async () => {
    const { clipboardInterceptEnabled: _omitted, ...storedBeforeFlag } = DEFAULT_SETTINGS;
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: storedBeforeFlag,
    });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ clipboardInterceptEnabled: true })
    );
  });

  test('persists clipboard interception preference', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({ clipboardInterceptEnabled: false });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({ clipboardInterceptEnabled: false }),
    });
  });

  test('normalizes missing and invalid cancel detection behavior to ask', async () => {
    const { cancelDetectionBehavior: _omitted, ...storedBeforeFlag } = DEFAULT_SETTINGS;
    (chrome.storage.local.get as jest.Mock)
      .mockResolvedValueOnce({ pg_settings: storedBeforeFlag })
      .mockResolvedValueOnce({ pg_settings: { ...DEFAULT_SETTINGS, cancelDetectionBehavior: 'banana' } });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ cancelDetectionBehavior: 'ask' })
    );
    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({ cancelDetectionBehavior: 'ask' })
    );
  });

  test('persists a valid cancel detection behavior', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({ cancelDetectionBehavior: 'paste-original' });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({ cancelDetectionBehavior: 'paste-original' }),
    });
  });

  test('normalizes Local AI runtime lifecycle settings', async () => {
    const { localAiUnloadTimeoutMs: _timeout, keepLocalAiLoadedWhileActive: _keep, autoWarmLocalAiOnActiveSupportedPage: _warm, ...storedBeforeFlags } = DEFAULT_SETTINGS;
    (chrome.storage.local.get as jest.Mock)
      .mockResolvedValueOnce({ pg_settings: storedBeforeFlags })
      .mockResolvedValueOnce({
        pg_settings: {
          ...DEFAULT_SETTINGS,
          localAiUnloadTimeoutMs: 42,
          keepLocalAiLoadedWhileActive: 'yes',
          autoWarmLocalAiOnActiveSupportedPage: 'no',
        },
      });

    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({
        localAiUnloadTimeoutMs: 600000,
        keepLocalAiLoadedWhileActive: true,
        autoWarmLocalAiOnActiveSupportedPage: true,
      })
    );
    await expect(loadSettings()).resolves.toEqual(
      expect.objectContaining({
        localAiUnloadTimeoutMs: 600000,
        keepLocalAiLoadedWhileActive: true,
        autoWarmLocalAiOnActiveSupportedPage: true,
      })
    );
  });

  test('persists valid Local AI runtime lifecycle settings', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: DEFAULT_SETTINGS,
    });

    await saveSettings({
      localAiUnloadTimeoutMs: null,
      keepLocalAiLoadedWhileActive: false,
      autoWarmLocalAiOnActiveSupportedPage: true,
    });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({
        localAiUnloadTimeoutMs: null,
        keepLocalAiLoadedWhileActive: false,
        autoWarmLocalAiOnActiveSupportedPage: true,
      }),
    });
  });

  test('adds newly supported chat hosts to a curatedUrls list stored before they existed', async () => {
    // Settings written by an older install, holding only the hosts that were
    // curated back then. Without reconciling, the stored array shadows the
    // defaults for good and a site added in a later release never activates
    // the toolbar icon or Local AI warm-up for this user.
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: {
        ...DEFAULT_SETTINGS,
        curatedUrls: ['https://chat.openai.com', 'https://claude.ai'],
      },
    });

    const settings = await loadSettings();

    expect(settings.curatedUrls).toEqual(expect.arrayContaining([...DEFAULT_CURATED_URLS]));
  });

  test('keeps stored curated URLs the defaults do not know about, without duplicating defaults', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: {
        ...DEFAULT_SETTINGS,
        curatedUrls: ['https://claude.ai', 'https://chat.example-corp.test'],
      },
    });

    const settings = await loadSettings();

    expect(settings.curatedUrls).toEqual(expect.arrayContaining([...DEFAULT_CURATED_URLS]));
    expect(settings.curatedUrls).toContain('https://chat.example-corp.test');
    expect(new Set(settings.curatedUrls).size).toBe(settings.curatedUrls.length);
  });

  test('falls back to the default curated URLs when the stored value is not an array', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: { ...DEFAULT_SETTINGS, curatedUrls: 'https://claude.ai' },
    });

    const settings = await loadSettings();

    expect(settings.curatedUrls).toEqual([...DEFAULT_CURATED_URLS]);
    // A copy, so nothing downstream can mutate the shared default list.
    expect(settings.curatedUrls).not.toBe(DEFAULT_CURATED_URLS);
  });

  test('writes the reconciled curated URL list back when settings are saved', async () => {
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: { ...DEFAULT_SETTINGS, curatedUrls: ['https://claude.ai'] },
    });

    await saveSettings({ enabled: true });

    expect(chrome.storage.local.set).toHaveBeenCalledWith({
      pg_settings: expect.objectContaining({
        curatedUrls: expect.arrayContaining([...DEFAULT_CURATED_URLS]),
      }),
    });
  });

  describe('what happens when personal data is found', () => {
    test('anonymise is the default', async () => {
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({});
      expect((await loadSettings()).protectionMode).toBe('anonymize');
    });

    test('block-only is kept, anything else falls back to anonymise', async () => {
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({ pg_settings: { ...DEFAULT_SETTINGS, protectionMode: 'block' } });
      expect((await loadSettings()).protectionMode).toBe('block');
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({ pg_settings: { ...DEFAULT_SETTINGS, protectionMode: 'banana' } });
      expect((await loadSettings()).protectionMode).toBe('anonymize');
    });
  });

  describe('category defaults', () => {
    const NEW_DEFAULTS = {
      Identity: true,
      Contact: true,
      Financial: true,
      Company: false,
      Password: true,
      Location: false,
      Network: false,
      Organization: false,
      'Low-signal': false,
    };

    test('a new install gets only Identity, Contact, Financial and Password', async () => {
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({});
      const settings = await loadSettings();
      expect(settings.groupsEnabled).toEqual(NEW_DEFAULTS);
    });

    test('settings saved before the new defaults follow them where the old default was untouched', async () => {
      // Stored by an earlier build: every group written out, no defaults marker.
      const legacy = {
        Identity: true,
        Contact: true,
        Financial: true,
        Network: true,
        Location: true,
        Password: true,
        Organization: true,
        'Low-signal': false,
      };
      const { groupDefaultsVersion: _ignored, ...withoutMarker } = DEFAULT_SETTINGS;
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
        pg_settings: { ...withoutMarker, groupsEnabled: legacy },
      });
      const settings = await loadSettings();
      expect(settings.groupsEnabled).toEqual(NEW_DEFAULTS);
    });

    test('a group the user changed away from the old default keeps that choice', async () => {
      const { groupDefaultsVersion: _ignored, ...withoutMarker } = DEFAULT_SETTINGS;
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
        pg_settings: {
          ...withoutMarker,
          groupsEnabled: {
            Identity: false,
            Contact: true,
            Financial: true,
            Network: true,
            Location: true,
            Password: false,
            Organization: true,
            'Low-signal': true,
          },
        },
      });
      const settings = await loadSettings();
      expect(settings.groupsEnabled).toEqual({
        ...NEW_DEFAULTS,
        Identity: false,
        Password: false,
        'Low-signal': true,
      });
    });

    test('choices saved under the new defaults are kept as they are', async () => {
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
        pg_settings: {
          ...DEFAULT_SETTINGS,
          groupsEnabled: { ...NEW_DEFAULTS, Network: true, Organization: true },
        },
      });
      const settings = await loadSettings();
      expect(settings.groupsEnabled).toEqual({ ...NEW_DEFAULTS, Network: true, Organization: true });
    });

    test('saving stamps the defaults marker so the migration runs once', async () => {
      const { groupDefaultsVersion: _ignored, ...withoutMarker } = DEFAULT_SETTINGS;
      (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({ pg_settings: withoutMarker });
      await saveSettings({ debug: true });
      expect(chrome.storage.local.set).toHaveBeenCalledWith({
        pg_settings: expect.objectContaining({ groupDefaultsVersion: DEFAULT_SETTINGS.groupDefaultsVersion }),
      });
    });
  });
});
