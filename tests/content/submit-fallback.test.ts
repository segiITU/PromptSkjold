/** @jest-environment jsdom */

import { SubmitInterceptor, type SubmitInterceptorCallbacks } from '../../src/content/submit-interceptor';
import type { SiteAdapter } from '../../src/content/site-adapters/adapter-interface';
import { DEFAULT_SETTINGS } from '../../src/shared/constants';

/**
 * What happens to a typed message when the site adapter no longer finds the message box
 * (the site changed its page). Enter used to pass straight through, unchecked and unannounced.
 */
describe('SubmitInterceptor when the adapter finds no message box', () => {
  let textarea: HTMLTextAreaElement;
  let adapterInput: HTMLElement | null;
  let interceptor: SubmitInterceptor;
  let callbacks: SubmitInterceptorCallbacks & Record<string, jest.Mock>;

  const adapter = (): SiteAdapter => ({
    name: 'test',
    sendButtonSelectors: ['button[data-testid="send-button"]'],
    getInputElement: () => adapterInput,
    getResponseElements: () => [],
    insertText: jest.fn(),
    observeResponses: jest.fn() as unknown as SiteAdapter['observeResponses'],
  });

  const enter = (target: HTMLElement): KeyboardEvent => {
    const event = new KeyboardEvent('keydown', { key: 'Enter', bubbles: true, cancelable: true, composed: true });
    target.dispatchEvent(event);
    return event;
  };

  const flush = async () => {
    for (let i = 0; i < 8; i++) await Promise.resolve();
  };

  beforeEach(() => {
    jest.resetAllMocks();
    document.body.replaceChildren();
    textarea = document.createElement('textarea');
    document.body.append(textarea);
    adapterInput = null;
    (chrome.storage.local.get as jest.Mock).mockResolvedValue({ pg_settings: DEFAULT_SETTINGS });
    callbacks = {
      onAnalyzing: jest.fn(),
      onNoPii: jest.fn(),
      onPiiDetected: jest.fn(),
      onError: jest.fn(),
      onCanceled: jest.fn(),
      onComposerMissing: jest.fn(),
      onGenericComposer: jest.fn(),
    };
    interceptor = new SubmitInterceptor(adapter(), callbacks);
    interceptor.start();
  });

  afterEach(() => interceptor.stop());

  test('Enter in the field being typed in is held and checked, and the guess is reported', async () => {
    const span = { start: 6, end: 23, entity_type: 'EMAIL', score: 0.95, text: 'peter@example.com', source: 'regex' };
    (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ type: 'PII_RESULT', payload: { spans: [span], timings: { totalMs: 1 } } });
    textarea.value = 'Email peter@example.com now';

    const event = enter(textarea);
    await flush();

    expect(event.defaultPrevented).toBe(true);
    expect(callbacks.onGenericComposer).toHaveBeenCalled();
    expect(callbacks.onPiiDetected).toHaveBeenCalledWith('Email peter@example.com now', [span], { totalMs: 1 });
  });

  test('a clean text is handed back to the page as an Enter key press', async () => {
    (chrome.runtime.sendMessage as jest.Mock).mockResolvedValue({ type: 'PII_RESULT', payload: { spans: [], timings: { totalMs: 1 } } });
    textarea.value = 'Hvad er hovedstaden i Frankrig?';
    const pageSaw = jest.fn((event: KeyboardEvent) => event.preventDefault());
    textarea.addEventListener('keydown', pageSaw);

    enter(textarea);
    await flush();
    jest.useFakeTimers();
    jest.advanceTimersByTime(1200);
    jest.useRealTimers();
    for (let i = 0; i < 40 && pageSaw.mock.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 50));

    expect(callbacks.onNoPii).toHaveBeenCalled();
    expect(pageSaw).toHaveBeenCalledTimes(1);
  });

  test('a single-line input is not taken for a message box', async () => {
    const search = document.createElement('input');
    search.value = 'Peter Hansen fra Odense';
    document.body.append(search);

    const event = enter(search);
    await flush();

    expect(event.defaultPrevented).toBe(false);
    expect(callbacks.onGenericComposer).not.toHaveBeenCalled();
  });

  test('while the adapter does find the message box, Enter in another field is left alone', async () => {
    const composer = document.createElement('textarea');
    document.body.append(composer);
    adapterInput = composer;
    textarea.value = 'Peter Hansen fra Odense';

    const event = enter(textarea);
    await flush();

    expect(event.defaultPrevented).toBe(false);
    expect(callbacks.onGenericComposer).not.toHaveBeenCalled();
    expect(chrome.runtime.sendMessage).not.toHaveBeenCalled();
  });
});
