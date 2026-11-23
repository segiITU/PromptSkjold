/** @jest-environment jsdom */

import { PasteInterceptor, type PasteInterceptorCallbacks } from '../../src/content/paste-interceptor';
import { insertTextCompat, type SiteAdapter } from '../../src/content/site-adapters/adapter-interface';
import { DEFAULT_SETTINGS } from '../../src/shared/constants';

describe('PasteInterceptor', () => {
  const adapter: SiteAdapter = {
    name: 'test',
    getInputElement: () => null,
    getResponseElements: () => [],
    insertText: jest.fn(),
    observeResponses: jest.fn() as unknown as SiteAdapter['observeResponses'],
  };

  const makeCallbacks = (): PasteInterceptorCallbacks & Record<string, jest.Mock> => ({
    onAnalyzing: jest.fn(),
    onNoPii: jest.fn(),
    onPiiDetected: jest.fn(),
    onError: jest.fn(),
    onCanceled: jest.fn(),
    onComposerLookup: jest.fn(),
  });

  /** A paste event carrying `text` as its clipboard payload. Composed, as a
   *  real one is, so it crosses a shadow boundary the way the browser's does. */
  const pasteEvent = (text: string): ClipboardEvent => {
    const event = new Event('paste', {
      bubbles: true,
      cancelable: true,
      composed: true,
    }) as ClipboardEvent;
    Object.defineProperty(event, 'clipboardData', {
      value: { getData: () => text },
    });
    return event;
  };

  beforeEach(() => {
    jest.resetAllMocks();
    document.body.replaceChildren();
    (chrome.storage.local.get as jest.Mock).mockResolvedValue({
      pg_settings: DEFAULT_SETTINGS,
    });
  });

  describe('text dropped into the message box', () => {
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    const dropEvent = (text: string, files = 0): DragEvent => {
      const event = new Event('drop', { bubbles: true, cancelable: true, composed: true }) as DragEvent;
      Object.defineProperty(event, 'dataTransfer', {
        value: { getData: () => text, files: { length: files }, types: files ? ['Files'] : ['text/plain'] },
      });
      return event;
    };

    function fixture() {
      const input = document.createElement('textarea');
      document.body.append(input);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor({ ...adapter, getInputElement: () => input, insertText: jest.fn() }, callbacks);
      interceptor.start();
      return { input, interceptor, callbacks };
    }

    it('holds dropped text and reviews it like a paste', async () => {
      const f = fixture();
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ type: 'PII_RESULT', payload: { spans: [] } });
      const event = dropEvent('Mette Hansen, CPR 010190-1234, mette@mail.dk');
      f.input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(true);
      await flush();
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ type: 'DETECT_PII' }));
      f.interceptor.stop();
    });

    it('leaves dropped files to the attachment check', () => {
      const f = fixture();
      const event = dropEvent('', 1);
      f.input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      f.interceptor.stop();
    });

    it('leaves text moved within the message box alone', () => {
      const f = fixture();
      f.input.dispatchEvent(new Event('dragstart', { bubbles: true, composed: true }));
      const event = dropEvent('Mette Hansen, CPR 010190-1234, mette@mail.dk');
      f.input.dispatchEvent(event);
      expect(event.defaultPrevented).toBe(false);
      f.interceptor.stop();
    });
  });

  describe('asynchronous paste ownership', () => {
    const flush = async () => { for (let i = 0; i < 8; i++) await Promise.resolve(); };
    const clean = { type: 'PII_RESULT', payload: { spans: [] } };
    const first = 'First private paste requiring review';
    const second = 'Second private paste requiring review';

    function fixture(callbacks = makeCallbacks(), waitForReady?: () => Promise<void>) {
      const input = document.createElement('textarea');
      document.body.append(input);
      const insertText = jest.fn();
      const interceptor = new PasteInterceptor({ ...adapter, getInputElement: () => input, insertText }, callbacks, { waitForReady });
      interceptor.start();
      return { input, interceptor, insertText, callbacks };
    }

    it('only analyzes the newest paste after initialization completes', async () => {
      let ready!: () => void;
      const pending = new Promise<void>(resolve => { ready = resolve; });
      const f = fixture(makeCallbacks(), () => pending);
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(clean);
      f.input.dispatchEvent(pasteEvent(first));
      const old = f.interceptor.reviewVersion;
      f.input.dispatchEvent(pasteEvent(second));
      expect(f.interceptor.isCurrentReview(old)).toBe(false);
      ready();
      await flush();
      expect(chrome.runtime.sendMessage).toHaveBeenCalledTimes(1);
      expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(expect.objectContaining({ payload: expect.objectContaining({ text: second }) }));
      expect(f.callbacks.onNoPii).toHaveBeenCalledWith(second);
      f.interceptor.stop();
    });

    it('does not dispatch an older detection after its settings load is superseded', async () => {
      let settings!: (value: unknown) => void;
      (chrome.storage.local.get as jest.Mock).mockImplementationOnce(() => new Promise(resolve => { settings = resolve; }));
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(clean);
      const f = fixture();
      f.input.dispatchEvent(pasteEvent(first));
      await flush();
      f.input.dispatchEvent(pasteEvent(second));
      await flush();
      settings({ pg_settings: DEFAULT_SETTINGS });
      await flush();
      const scans = (chrome.runtime.sendMessage as jest.Mock).mock.calls.filter(([message]) => message.type === 'DETECT_PII');
      expect(scans).toHaveLength(1);
      expect(scans[0][0].payload.text).toBe(second);
      expect(f.callbacks.onNoPii).toHaveBeenCalledTimes(1);
      f.interceptor.stop();
    });

    it('late responses cannot publish a result or clear the newer request cancellation target', async () => {
      let finishOld!: (value: unknown) => void;
      (chrome.runtime.sendMessage as jest.Mock).mockImplementation(message => {
        if (message.type === 'DETECT_PII' && message.payload.text === first) return new Promise(resolve => { finishOld = resolve; });
        if (message.type === 'DETECT_PII') return new Promise(() => undefined);
        return Promise.resolve({ type: 'DETECTION_CANCELED', payload: message.payload });
      });
      const f = fixture();
      f.input.dispatchEvent(pasteEvent(first));
      await flush();
      f.input.dispatchEvent(pasteEvent(second));
      await flush();
      const scans = (chrome.runtime.sendMessage as jest.Mock).mock.calls.filter(([message]) => message.type === 'DETECT_PII');
      finishOld(clean);
      await flush();
      expect(f.callbacks.onNoPii).not.toHaveBeenCalled();
      f.interceptor.cancelActiveDetection();
      expect(chrome.runtime.sendMessage).toHaveBeenLastCalledWith({ type: 'CANCEL_DETECTION', payload: { requestId: scans[1][0].payload.requestId } });
      f.interceptor.stop();
    });

    it('an older cancel decision cannot paste or discard the newer paste caret', async () => {
      let decision!: (value: 'paste-original') => void;
      const callbacks = makeCallbacks();
      callbacks.onExplicitCancelDecision = jest.fn(() => new Promise(resolve => { decision = resolve; }));
      (chrome.runtime.sendMessage as jest.Mock).mockImplementation(message => message.type === 'DETECT_PII'
        ? new Promise(() => undefined) : Promise.resolve({ type: 'DETECTION_CANCELED', payload: message.payload }));
      const f = fixture(callbacks);
      f.input.value = 'prefix suffix';
      f.input.setSelectionRange(0, 0);
      f.input.dispatchEvent(pasteEvent(first));
      await flush();
      f.interceptor.cancelActiveDetection();
      f.input.setSelectionRange(7, 7);
      f.input.dispatchEvent(pasteEvent(second));
      decision('paste-original');
      await flush();
      expect(f.insertText).not.toHaveBeenCalled();
      f.interceptor.pasteAnonymized('new reviewed text');
      expect(f.input.selectionStart).toBe(7);
      expect(f.insertText).toHaveBeenCalledWith(f.input, 'new reviewed text');
      f.interceptor.stop();
    });

    it('invalidates a review when the raw conversation URL changes, including query changes', async () => {
      const originalUrl = window.location.href;
      const f = fixture();
      let finish!: (value: unknown) => void;
      (chrome.runtime.sendMessage as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      try {
        f.input.dispatchEvent(pasteEvent(first));
        await flush();
        const version = f.interceptor.reviewVersion;
        window.history.pushState({}, '', '?different-conversation=1');
        expect(f.interceptor.isCurrentReview(version)).toBe(false);
        finish(clean);
        await flush();
        expect(f.callbacks.onNoPii).not.toHaveBeenCalled();
      } finally {
        f.interceptor.stop();
        window.history.replaceState({}, '', originalUrl);
      }
    });

    it('lets a delayed vault action reject a superseded review even for identical pasted text', async () => {
      let finishVault!: () => void;
      const pending = new Promise<void>(resolve => { finishVault = resolve; });
      const f = fixture();
      const span = { start: 0, end: 5, entity_type: 'PERSON', score: 1, text: 'First', source: 'manual' };
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ type: 'PII_RESULT', payload: { spans: [span] } });
      (f.callbacks.onPiiDetected as jest.Mock).mockImplementation(() => {
        const version = f.interceptor.reviewVersion;
        void pending.then(() => { if (f.interceptor.isCurrentReview(version)) f.interceptor.pasteAnonymized('old vault result'); });
      });
      f.input.dispatchEvent(pasteEvent(first));
      await flush();
      const old = f.interceptor.reviewVersion;
      f.input.dispatchEvent(pasteEvent(first));
      // Avoid scheduling a vault result for the second, still-held review.
      (f.callbacks.onPiiDetected as jest.Mock).mockImplementation(() => undefined);
      finishVault();
      await flush();
      expect(f.interceptor.isCurrentReview(old)).toBe(false);
      expect(f.insertText).not.toHaveBeenCalled();
      f.interceptor.stop();
    });

    it('stopping the interceptor invalidates callbacks waiting for inference', async () => {
      let finish!: (value: unknown) => void;
      (chrome.runtime.sendMessage as jest.Mock).mockImplementation(() => new Promise(resolve => { finish = resolve; }));
      const f = fixture();
      f.input.dispatchEvent(pasteEvent(first));
      await flush();
      const version = f.interceptor.reviewVersion;
      f.interceptor.stop();
      finish(clean);
      await flush();
      expect(f.interceptor.isCurrentReview(version)).toBe(false);
      expect(f.callbacks.onNoPii).not.toHaveBeenCalled();
    });
  });

  it('holds a qualifying paste before an existing ChatGPT capture listener can receive it', async () => {
    const input = document.createElement('div');
    input.contentEditable = 'true';
    document.body.append(input);

    const chatGptAdapter: SiteAdapter = {
      ...adapter,
      getInputElement: () => input,
    };
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(chatGptAdapter, callbacks);
    const chatGptCaptureListener = jest.fn();

    document.addEventListener('paste', chatGptCaptureListener, true);
    interceptor.start();

    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => 'Synthetic private text that needs a review before it can be pasted.' },
    });
    input.dispatchEvent(paste);

    expect(paste.defaultPrevented).toBe(true);
    expect(chatGptCaptureListener).not.toHaveBeenCalled();
    await Promise.resolve();
    expect(callbacks.onAnalyzing).toHaveBeenCalledTimes(1);

    interceptor.stop();
    document.removeEventListener('paste', chatGptCaptureListener, true);
  });

  it('registers the paste guard before settings initialization completes', async () => {
    const input = document.createElement('div');
    input.contentEditable = 'true';
    document.body.append(input);

    let finishInitialization: () => void = () => undefined;
    const initialization = new Promise<void>((resolve) => {
      finishInitialization = resolve;
    });
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(
      { ...adapter, getInputElement: () => input },
      callbacks,
      { waitForReady: () => initialization },
    );
    const pageCaptureListener = jest.fn();

    document.addEventListener('paste', pageCaptureListener, true);
    interceptor.start();

    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => 'Synthetic private text that is held while settings initialize.' },
    });
    input.dispatchEvent(paste);

    expect(paste.defaultPrevented).toBe(true);
    expect(pageCaptureListener).not.toHaveBeenCalled();
    expect(callbacks.onAnalyzing).not.toHaveBeenCalled();

    finishInitialization();
    await Promise.resolve();
    expect(callbacks.onAnalyzing).toHaveBeenCalledTimes(1);

    interceptor.stop();
    document.removeEventListener('paste', pageCaptureListener, true);
  });

  it('holds an initial paste when content initialization fails', async () => {
    const input = document.createElement('div');
    input.contentEditable = 'true';
    document.body.append(input);
    const callbacks = makeCallbacks();
    const failingAdapter: SiteAdapter = {
      ...adapter,
      getInputElement: () => input,
    };
    const interceptor = new PasteInterceptor(failingAdapter, callbacks, {
      waitForReady: async () => {
        throw new Error('Initial state could not be restored');
      },
    });
    interceptor.start();

    const paste = new Event('paste', { bubbles: true, cancelable: true }) as ClipboardEvent;
    Object.defineProperty(paste, 'clipboardData', {
      value: { getData: () => 'Synthetic private text that must not be silently lost.' },
    });
    input.dispatchEvent(paste);

    await Promise.resolve();
    await Promise.resolve();

    expect(callbacks.onError).toHaveBeenCalledWith('Initial state could not be restored');
    expect(failingAdapter.insertText).not.toHaveBeenCalled();

    interceptor.stop();
  });

  it('normalizes invalid NER model settings before detection requests', async () => {
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;
    (chrome.storage.local.get as jest.Mock).mockResolvedValueOnce({
      pg_settings: { ...DEFAULT_SETTINGS, nerModel: 'banana' },
    });
    (chrome.runtime.sendMessage as jest.Mock).mockResolvedValueOnce({
      type: 'PII_RESULT',
      payload: { requestId: 'test', spans: [] },
    });

    await interceptor.analyze('secret text');

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'DETECT_PII',
        payload: expect.objectContaining({
          config: expect.objectContaining({
            ner_provider: 'transformers',
            ner_model: 'bardsai-mini',
          }),
        }),
      })
    );
  });

  it('does not paste original text when the extension context was invalidated', async () => {
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;

    interceptor.pasteOriginal = jest.fn();
    (chrome.runtime.sendMessage as jest.Mock).mockRejectedValueOnce(
      new Error('Extension context invalidated.')
    );

    const warnSpy = jest.spyOn(console, 'warn').mockImplementation(() => {});
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    await interceptor.analyze('secret text');

    expect(callbacks.onError).toHaveBeenCalledWith(
      'Extension reloaded. Refresh this page and paste again.'
    );
    expect(interceptor.pasteOriginal).not.toHaveBeenCalled();
    expect(warnSpy).toHaveBeenCalled();
    expect(errorSpy).not.toHaveBeenCalled();

    warnSpy.mockRestore();
    errorSpy.mockRestore();
  });

  it('holds the original text for other detection errors', async () => {
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;

    interceptor.pasteOriginal = jest.fn();
    (chrome.runtime.sendMessage as jest.Mock).mockRejectedValueOnce(
      new Error('Unexpected detection failure')
    );

    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    await interceptor.analyze('secret text');

    expect(callbacks.onError).toHaveBeenCalledWith('Unexpected detection failure');
    expect(interceptor.pasteOriginal).not.toHaveBeenCalled();
    expect(errorSpy).toHaveBeenCalled();

    errorSpy.mockRestore();
  });

  it('sends a cancellation request and does not paste when the user cancels detection without a paste decision handler', async () => {
    const callbacks = makeCallbacks();
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;

    (chrome.runtime.sendMessage as jest.Mock).mockImplementation((message) => {
      if (message.type === 'DETECT_PII') {
        return new Promise(() => undefined);
      }
      return Promise.resolve({
        type: 'DETECTION_CANCELED',
        payload: { requestId: message.payload.requestId },
      });
    });

    interceptor.pasteOriginal = jest.fn();
    const detection = interceptor.analyze('secret text');
    await Promise.resolve();

    interceptor.cancelActiveDetection();

    expect(chrome.runtime.sendMessage).toHaveBeenCalledWith(
      expect.objectContaining({
        type: 'CANCEL_DETECTION',
        payload: expect.objectContaining({ requestId: expect.stringMatching(/^pg_/) }),
      })
    );
    expect(callbacks.onCanceled).toHaveBeenCalledWith(true);
    expect(callbacks.onCanceled).toHaveBeenCalledTimes(1);
    expect(interceptor.pasteOriginal).not.toHaveBeenCalled();

    void detection;
  });

  it('pastes original text when explicit cancellation decision chooses paste without checking', async () => {
    const callbacks = makeCallbacks();
    callbacks.onExplicitCancelDecision = jest.fn().mockResolvedValue('paste-original');
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;

    (chrome.runtime.sendMessage as jest.Mock).mockImplementation((message) => {
      if (message.type === 'DETECT_PII') return new Promise(() => undefined);
      return Promise.resolve({ type: 'DETECTION_CANCELED', payload: { requestId: message.payload.requestId } });
    });

    interceptor.pasteOriginal = jest.fn();
    const detection = interceptor.analyze('secret text');
    await Promise.resolve();

    interceptor.cancelActiveDetection();
    await Promise.resolve();

    expect(callbacks.onExplicitCancelDecision).toHaveBeenCalledWith('secret text');
    expect(interceptor.pasteOriginal).toHaveBeenCalledWith('secret text');
    void detection;
  });

  it('drops original text when explicit cancellation decision chooses don’t paste', async () => {
    const callbacks = makeCallbacks();
    callbacks.onExplicitCancelDecision = jest.fn().mockResolvedValue('drop');
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;

    (chrome.runtime.sendMessage as jest.Mock).mockImplementation((message) => {
      if (message.type === 'DETECT_PII') return new Promise(() => undefined);
      return Promise.resolve({ type: 'DETECTION_CANCELED', payload: { requestId: message.payload.requestId } });
    });

    interceptor.pasteOriginal = jest.fn();
    const detection = interceptor.analyze('secret text');
    await Promise.resolve();

    interceptor.cancelActiveDetection();
    await Promise.resolve();

    expect(callbacks.onExplicitCancelDecision).toHaveBeenCalledWith('secret text');
    expect(interceptor.pasteOriginal).not.toHaveBeenCalled();
    void detection;
  });

  it('ignores late detection results after explicit user cancellation wins the race', async () => {
    const callbacks = makeCallbacks();
    callbacks.onExplicitCancelDecision = jest.fn().mockResolvedValue('drop');
    const interceptor = new PasteInterceptor(adapter, callbacks) as any;
    let resolveDetection: (value: unknown) => void = () => undefined;

    (chrome.runtime.sendMessage as jest.Mock).mockImplementation((message) => {
      if (message.type === 'DETECT_PII') {
        return new Promise((resolve) => { resolveDetection = resolve; });
      }
      return Promise.resolve({ type: 'DETECTION_CANCELED', payload: { requestId: message.payload.requestId } });
    });

    const detection = interceptor.analyze('secret text');
    await Promise.resolve();
    interceptor.cancelActiveDetection();
    await Promise.resolve();

    resolveDetection({ type: 'PII_RESULT', payload: { requestId: 'late', spans: [{ start: 0, end: 6, entity_type: 'PERSON', score: 1, text: 'secret', source: 'manual' }] } });
    await detection;

    expect(callbacks.onPiiDetected).not.toHaveBeenCalled();
    expect(callbacks.onNoPii).not.toHaveBeenCalled();
  });

  describe('message box lookup reporting', () => {
    const LONG_ENOUGH = 'Synthetic private text that should have been reviewed.';

    it('still reviews a qualifying paste the adapter does not recognize', () => {
      // The signed-out ChatGPT case (#32): a real composer wearing markup the
      // adapter knows nothing about. Protection used to end here; now the
      // paste target itself is taken as the message box, and the guess is
      // reported rather than passed off as a healthy match.
      const composer = document.createElement('textarea');
      document.body.append(composer);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      const paste = pasteEvent(LONG_ENOUGH);
      composer.dispatchEvent(paste);

      expect(paste.defaultPrevented).toBe(true);
      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('generic');
      expect(callbacks.onComposerLookup).not.toHaveBeenCalledWith('none');

      interceptor.stop();
    });

    it('reviews a paste dispatched at a node inside a contenteditable composer', () => {
      const composer = document.createElement('div');
      composer.setAttribute('contenteditable', 'true');
      const paragraph = document.createElement('p');
      composer.append(paragraph);
      document.body.append(composer);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      // Browsers dispatch at the deepest editable node, not at the host.
      const paste = pasteEvent(LONG_ENOUGH);
      paragraph.dispatchEvent(paste);

      expect(paste.defaultPrevented).toBe(true);
      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('generic');

      interceptor.stop();
    });

    it('reviews a paste into a composer inside a shadow root', () => {
      // `event.target` is retargeted at the shadow host, which used to read
      // as a missing message box. The composed path names the real target.
      const host = document.createElement('div');
      document.body.append(host);
      const shadow = host.attachShadow({ mode: 'open' });
      const composer = document.createElement('textarea');
      shadow.append(composer);

      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      const paste = pasteEvent(LONG_ENOUGH);
      composer.dispatchEvent(paste);

      expect(paste.defaultPrevented).toBe(true);
      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('generic');

      interceptor.stop();
    });

    it('stays quiet for a paste too short to have been reviewed', () => {
      const composer = document.createElement('textarea');
      document.body.append(composer);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      composer.dispatchEvent(pasteEvent('short'));

      expect(callbacks.onComposerLookup).not.toHaveBeenCalled();

      interceptor.stop();
    });

    it('neither reviews nor reports a paste into a single-line field that is no composer', () => {
      // A search or settings field on a supported host. No site's message box
      // is an <input>, so this says nothing about whether the adapter still
      // matches — and a warning here would be a false alarm the user cannot
      // clear.
      const searchField = document.createElement('input');
      searchField.type = 'text';
      document.body.append(searchField);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      const paste = pasteEvent(LONG_ENOUGH);
      searchField.dispatchEvent(paste);

      expect(paste.defaultPrevented).toBe(false);
      expect(callbacks.onComposerLookup).not.toHaveBeenCalled();

      interceptor.stop();
    });

    it('stays quiet for a paste at a target that could not have accepted text', () => {
      // Chrome delivers Ctrl+V here with nothing focused. It is not evidence
      // that the adapter stopped matching, and it must not raise a warning.
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.start();

      document.body.dispatchEvent(pasteEvent(LONG_ENOUGH));

      expect(callbacks.onComposerLookup).not.toHaveBeenCalled();

      interceptor.stop();
    });

    it('stays quiet while interception is disabled', () => {
      const composer = document.createElement('textarea');
      document.body.append(composer);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);
      interceptor.setEnabled(false);
      interceptor.start();

      composer.dispatchEvent(pasteEvent(LONG_ENOUGH));

      expect(callbacks.onComposerLookup).not.toHaveBeenCalled();

      interceptor.stop();
    });

    it('reports a resolved message box so a stale warning clears', () => {
      const input = document.createElement('div');
      input.setAttribute('contenteditable', 'true');
      document.body.append(input);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(
        { ...adapter, getInputElement: () => input },
        callbacks,
      );
      interceptor.start();

      input.dispatchEvent(pasteEvent(LONG_ENOUGH));

      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('adapter');
      expect(callbacks.onComposerLookup).not.toHaveBeenCalledWith('generic');
      expect(callbacks.onComposerLookup).not.toHaveBeenCalledWith('none');

      interceptor.stop();
    });

    it('reports a lookup that succeeds for a paste aimed elsewhere on the page', () => {
      // A paste into a search field proves the adapter still matches, even
      // though this paste is none of the interceptor's business.
      const input = document.createElement('div');
      input.setAttribute('contenteditable', 'true');
      const elsewhere = document.createElement('input');
      document.body.append(input, elsewhere);
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(
        { ...adapter, getInputElement: () => input },
        callbacks,
      );
      interceptor.start();

      const paste = pasteEvent(LONG_ENOUGH);
      elsewhere.dispatchEvent(paste);

      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('adapter');
      expect(paste.defaultPrevented).toBe(false);

      interceptor.stop();
    });

    it('reports the missing message box when reviewed text has nowhere to land', () => {
      // The composer went away between the paste and the insert: review ran,
      // and its result would otherwise vanish without a word.
      const callbacks = makeCallbacks();
      const interceptor = new PasteInterceptor(adapter, callbacks);

      interceptor.pasteAnonymized('Redacted [PERSON_1] text.');

      expect(callbacks.onComposerLookup).toHaveBeenCalledWith('none');
      expect(adapter.insertText).not.toHaveBeenCalled();
    });

    it('inserts and reports success when the message box is still there', () => {
      const input = document.createElement('div');
      input.setAttribute('contenteditable', 'true');
      document.body.append(input);
      const callbacks = makeCallbacks();
      const insertingAdapter: SiteAdapter = {
        ...adapter,
        getInputElement: () => input,
        insertText: jest.fn(),
      };
      const interceptor = new PasteInterceptor(insertingAdapter, callbacks);

      interceptor.pasteAnonymized('Redacted [PERSON_1] text.');

      expect(insertingAdapter.insertText).toHaveBeenCalledWith(
        input,
        'Redacted [PERSON_1] text.',
      );
      expect(callbacks.onComposerLookup).not.toHaveBeenCalledWith('none');
    });

    it('inserts back into the composer the paste came from, not a fresh lookup', () => {
      // Review is asynchronous. Asking the adapter again afterwards means the
      // reviewed text can land somewhere other than where it was taken from —
      // or nowhere, if the adapter has stopped matching in the meantime.
      const composer = document.createElement('textarea');
      const decoy = document.createElement('div');
      decoy.setAttribute('contenteditable', 'true');
      document.body.append(composer, decoy);

      const callbacks = makeCallbacks();
      const insertText = jest.fn();
      let resolved: HTMLElement | null = null;
      const interceptor = new PasteInterceptor(
        { ...adapter, getInputElement: () => resolved, insertText },
        callbacks,
      );
      interceptor.start();

      composer.dispatchEvent(pasteEvent(LONG_ENOUGH));

      // The site rebuilds while detection runs and the adapter now matches
      // something else entirely.
      resolved = decoy;
      interceptor.pasteAnonymized('Redacted [PERSON_1] text.');

      expect(insertText).toHaveBeenCalledWith(composer, 'Redacted [PERSON_1] text.');

      interceptor.stop();
    });
  });

  describe('inserting into a message box that already holds text', () => {
    const reviewed = 'Skriv til [EMAIL_1] om sagen.';

    function editorFixture(callbacks = makeCallbacks()) {
      const editor = document.createElement('div');
      editor.setAttribute('contenteditable', 'true');
      editor.innerHTML = '<p>Tidligere tekst. Mere tekst.</p>';
      document.body.append(editor);
      const interceptor = new PasteInterceptor({ ...adapter, getInputElement: () => editor, insertText: insertTextCompat }, callbacks);
      interceptor.start();
      return { editor, interceptor, callbacks };
    }

    function caretAt(node: Node, offset: number) {
      const range = document.createRange();
      range.setStart(node, offset);
      range.collapse(true);
      const selection = window.getSelection()!;
      selection.removeAllRanges();
      selection.addRange(range);
    }

    it('lands at the caret of the paste even when the editor re-rendered its DOM and the selection moved elsewhere during the review', () => {
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(new Promise(() => undefined));
      const { editor, interceptor } = editorFixture();
      // caret after "Tidligere tekst. "
      caretAt(editor.querySelector('p')!.firstChild!, 'Tidligere tekst. '.length);
      editor.dispatchEvent(pasteEvent('Skriv til anna.berg@syntetisk-firma.test om sagen.'));
      // While the review is open: the user selects text in the review (the selection leaves the editor), and
      // the editor rebuilds its DOM with the same text (ProseMirror and Quill do this), so the saved range
      // points into nodes that are no longer in the page.
      const outside = document.createElement('div');
      outside.textContent = 'tekst i gennemsynet';
      document.body.append(outside);
      caretAt(outside.firstChild!, 3);
      editor.innerHTML = editor.innerHTML;
      interceptor.pasteAnonymized(reviewed);
      expect(editor.textContent).toBe('Tidligere tekst. ' + reviewed + 'Mere tekst.');
      expect(outside.textContent).toBe('tekst i gennemsynet');
      interceptor.stop();
    });

    it('says so instead of dropping the text silently when it cannot be inserted', () => {
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(new Promise(() => undefined));
      const callbacks = makeCallbacks();
      callbacks.onInsertFailed = jest.fn();
      const { editor, interceptor } = editorFixture(callbacks);
      caretAt(editor.querySelector('p')!.firstChild!, 3);
      editor.dispatchEvent(pasteEvent('Skriv til anna.berg@syntetisk-firma.test om sagen.'));
      // the page swallows every insertion
      (interceptor as unknown as { adapter: SiteAdapter }).adapter = { ...adapter, getInputElement: () => editor, insertText: () => undefined };
      jest.useFakeTimers();
      try {
        interceptor.pasteAnonymized(reviewed);
        expect(callbacks.onInsertFailed).not.toHaveBeenCalled(); // an editor may apply it a moment later
        jest.advanceTimersByTime(400);
        expect(callbacks.onInsertFailed).toHaveBeenCalledWith(reviewed);
      } finally {
        jest.useRealTimers();
      }
      interceptor.stop();
    });

    it('keeps the earlier text of a textarea and inserts at the saved caret', () => {
      (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue(new Promise(() => undefined));
      const input = document.createElement('textarea');
      input.value = 'Tidligere tekst. ';
      document.body.append(input);
      const interceptor = new PasteInterceptor({ ...adapter, getInputElement: () => input, insertText: insertTextCompat }, makeCallbacks());
      interceptor.start();
      input.setSelectionRange(input.value.length, input.value.length);
      input.dispatchEvent(pasteEvent('Skriv til anna.berg@syntetisk-firma.test om sagen.'));
      input.setSelectionRange(0, 0);
      interceptor.pasteAnonymized(reviewed);
      expect(input.value).toBe('Tidligere tekst. ' + reviewed);
      interceptor.stop();
    });
  });
});
