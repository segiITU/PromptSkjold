import {
  createTransformersNerProvider,
  resetNerProviderCachesForTests,
  wasmThreadCount,
  type NerTokenizerLike,
  type TokenClassificationItem,
} from '../../src/offscreen/ner-provider';
import { sliceTextByByteOffsets } from '../../src/shared/text-offsets';

const extensionUrl = (path: string) => `chrome-extension://test/${path}`;

function makeEnv(): any {
  return {
    allowRemoteModels: true,
    allowLocalModels: false,
    localModelPath: '',
    useBrowserCache: true,
    useFSCache: true,
    useWasmCache: true,
    backends: { onnx: { wasm: {} } },
  };
}

/** One piece per word, so a text of N words costs N positions and chunks are easy to reason about. */
const tokenizer: NerTokenizerLike = {
  model_max_length: 50,
  tokenize(input, options) {
    const pieces = (input.match(/\S+/g) ?? []).map((word) => `▁${word}`);
    return options?.add_special_tokens ? ['<s>', ...pieces, '</s>'] : pieces;
  },
};

/** Labels every word starting with "Navn" as a name. */
function nameTagger(text: string): TokenClassificationItem[] {
  const pieces = tokenizer.tokenize(text, { add_special_tokens: true });
  return pieces.flatMap((piece, index) =>
    piece.startsWith('▁Navn') ? [{ index, entity: 'B-PERSON_NAME', score: 0.99, word: piece.slice(1) }] : []
  );
}

function makeClassifier(onCall?: (input: string) => void): any {
  const classifier: any = jest.fn(async (input: string) => {
    onCall?.(input);
    return nameTagger(input);
  });
  classifier.tokenizer = tokenizer;
  return classifier;
}

function provider(classifier: any) {
  return createTransformersNerProvider({
    modelKey: 'bardsai',
    getExtensionUrl: extensionUrl,
    assetExists: async () => true,
    detectWebGpu: async () => false,
    loadTransformers: async () => ({ env: makeEnv(), pipeline: async () => classifier }),
  });
}

const words = Array.from({ length: 400 }, (_, i) => (i % 37 === 5 ? `Navn${i}` : `ord${i}`));
const TEXT = words.join(' ');

beforeEach(() => resetNerProviderCachesForTests());

describe('between chunks', () => {
  test('a message that arrives during a long check is handled before the check ends', async () => {
    const events: string[] = [];
    let calls = 0;
    const classifier = makeClassifier(() => {
      calls += 1;
      events.push(`chunk ${calls}`);
      if (calls === 1) {
        const channel = new MessageChannel();
        channel.port1.onmessage = () => {
          channel.port1.close();
          events.push('message');
        };
        channel.port2.postMessage(null);
      }
    });
    await provider(classifier).detect(TEXT);
    expect(calls).toBeGreaterThan(3);
    expect(events.indexOf('message')).toBeGreaterThan(0);
    expect(events.indexOf('message')).toBeLessThan(events.length - 1);
  });

  test('a cancel during a long check stops it after the chunk being read', async () => {
    const controller = new AbortController();
    let calls = 0;
    const classifier = makeClassifier(() => {
      calls += 1;
      if (calls === 1) setTimeout(() => controller.abort(), 0);
    });
    await expect(provider(classifier).detect(TEXT, controller.signal)).rejects.toThrow(/canceled/i);
    expect(calls).toBeLessThan(4);
  });
});

describe('run options', () => {
  function budgetedProvider(classifier: any) {
    return createTransformersNerProvider({
      modelKey: 'bardsai',
      getExtensionUrl: extensionUrl,
      assetExists: async () => true,
      detectWebGpu: async () => false,
      loadTransformers: async () => ({ env: makeEnv(), pipeline: async () => classifier }),
      // Every text is a long one here, and the provider's own budget is spent after the first part.
      longTextChars: 10,
      longTextBudgetMs: 0,
    });
  }

  test('progress is reported after each part, ending at the total', async () => {
    const reports: Array<[number, number]> = [];
    await provider(makeClassifier()).detect(TEXT, undefined, { onProgress: (scanned, total) => reports.push([scanned, total]) });
    const total = reports[0][1];
    expect(total).toBeGreaterThan(1);
    expect(reports).toEqual(Array.from({ length: total }, (_, i) => [i + 1, total]));
  });

  test("a file's budget replaces the provider's own", async () => {
    let calls = 0;
    const counting = () => makeClassifier(() => {
      calls += 1;
    });
    const paste = budgetedProvider(counting());
    await paste.detect(TEXT);
    expect(paste.getLastTiming?.()?.coverage).toMatchObject({ mode: 'partial', budgetExhausted: true });
    const pasteCalls = calls;

    calls = 0;
    const file = budgetedProvider(counting());
    await file.detect(TEXT, undefined, { longTextBudgetMs: 60_000 });
    expect(file.getLastTiming?.()?.coverage).toMatchObject({ mode: 'full', budgetExhausted: false });
    expect(calls).toBeGreaterThan(pasteCalls);
  });
});

describe('wasmThreadCount', () => {
  test('one thread without cross-origin isolation', () => {
    expect(wasmThreadCount({ crossOriginIsolated: false, navigator: { hardwareConcurrency: 16 } })).toBe(1);
    expect(wasmThreadCount({})).toBe(1);
  });

  test('half the cores, at most four, when isolated', () => {
    expect(wasmThreadCount({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 2 } })).toBe(1);
    expect(wasmThreadCount({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 6 } })).toBe(3);
    expect(wasmThreadCount({ crossOriginIsolated: true, navigator: { hardwareConcurrency: 16 } })).toBe(4);
  });
});
