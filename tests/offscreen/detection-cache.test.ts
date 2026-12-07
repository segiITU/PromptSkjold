import { DetectionCache, MIN_CACHED_CHARS, detectionCacheKey } from '../../src/offscreen/detection-cache';
import {
  detectWithExternalNer,
  resetNerProviderStateForTests,
  setNerProviderFactoryForTests,
} from '../../src/offscreen/detection';
import type { NerProvider } from '../../src/offscreen/ner-provider';
import type { PiiSpan } from '../../src/shared/message-types';

jest.mock('../../src/offscreen/wasm-bridge', () => ({
  detectPii: jest.fn(async (_text: string, _config: unknown, spans: PiiSpan[]) => spans),
}));

const LONG = `Mette Hansen ${'og resten af teksten '.repeat(200)}`;

function countingProvider(): { provider: NerProvider; calls: () => number } {
  let calls = 0;
  const provider: NerProvider = {
    mode: 'transformers',
    model: 'bardsai-mini',
    async detect() {
      calls += 1;
      return [{ start: 0, end: 12, entity_type: 'PERSON', score: 0.99, text: 'Mette Hansen', source: 'ner' }];
    },
  };
  return { provider, calls: () => calls };
}

afterEach(() => resetNerProviderStateForTests());

describe('DetectionCache', () => {
  test('keeps the most recently used entries', () => {
    const cache = new DetectionCache<number>();
    for (let i = 0; i < 30; i += 1) cache.set(`k${i}`, i, 10);
    expect(cache.size).toBeLessThanOrEqual(24);
    expect(cache.get('k0')).toBeUndefined();
    expect(cache.get('k29')).toBe(29);
  });

  test('drops old entries when the texts they stand for grow too large', () => {
    const cache = new DetectionCache<number>();
    cache.set('a', 1, 3_000_000);
    cache.set('b', 2, 3_000_000);
    expect(cache.get('a')).toBeUndefined();
    expect(cache.get('b')).toBe(2);
  });

  test('short texts get no key; the settings are part of the key', async () => {
    expect(await detectionCacheKey('kort', {})).toBeNull();
    const text = 'x'.repeat(MIN_CACHED_CHARS);
    const a = await detectionCacheKey(text, { ner_model: 'bardsai-mini' });
    const b = await detectionCacheKey(text, { ner_model: 'bardsai' });
    expect(a).toMatch(/^[0-9a-f]{64}\|/);
    expect(a).not.toBe(b);
    expect(a).not.toContain(text);
  });

  test('the time budget is part of the key, so a paste stopped early never stands in for a file', async () => {
    const text = 'x'.repeat(MIN_CACHED_CHARS);
    const paste = await detectionCacheKey(text, {});
    const file = await detectionCacheKey(text, {}, 120_000);
    expect(paste).not.toBe(file);
    expect(await detectionCacheKey(text, {}, 120_000)).toBe(file);
  });
});

describe('detectWithExternalNer reuses a recent result', () => {
  test('the same long text with the same settings is read once', async () => {
    const { provider, calls } = countingProvider();
    setNerProviderFactoryForTests(() => provider);
    const config = { ner_provider: 'transformers' as const, ner_model: 'bardsai-mini' as const };
    const first = await detectWithExternalNer(LONG, config);
    const second = await detectWithExternalNer(LONG, config);
    expect(calls()).toBe(1);
    expect(second.spans).toEqual(first.spans);
    expect(second.stages?.cached).toBe(true);
    // A caller changing the returned spans does not change what is kept.
    second.spans[0].text = 'changed';
    expect((await detectWithExternalNer(LONG, config)).spans[0].text).toBe('Mette Hansen');
  });

  test('other settings, or a model that was not available, mean a fresh read', async () => {
    const { provider, calls } = countingProvider();
    setNerProviderFactoryForTests(() => provider);
    await detectWithExternalNer(LONG, { ner_provider: 'transformers', min_confidence: 0.5 });
    await detectWithExternalNer(LONG, { ner_provider: 'transformers', min_confidence: 0.6 });
    expect(calls()).toBe(2);

    let failing = 0;
    jest.spyOn(console, 'error').mockImplementation(() => undefined);
    setNerProviderFactoryForTests(() => ({
      mode: 'transformers',
      async detect() {
        failing += 1;
        throw new Error('model missing');
      },
    }));
    await detectWithExternalNer(LONG, { ner_provider: 'transformers' });
    await detectWithExternalNer(LONG, { ner_provider: 'transformers' });
    expect(failing).toBeGreaterThanOrEqual(2);
  });
});
