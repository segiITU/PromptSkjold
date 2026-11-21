const fs = require('fs');
const os = require('os');
const path = require('path');

const { selectedNerModel, nerModelKeys, NER_MODEL_ENV } = require('../../scripts/ner-model-selection');
const packaging = require('../../scripts/extension-packaging');
const { fetchPlan } = require('../../scripts/fetch-model');

describe('choosing the NER model at build time', () => {
  test('defaults to today\'s model', () => {
    const model = selectedNerModel({});
    expect(model.key).toBe('bardsai-mini');
    expect(model.packagedDir).toBe('models/ner/bardsai-mini-da-en');
    expect(model.preparedSourceDir).toBe(path.join('generated', 'models', 'ner', 'bardsai-mini-da-en'));
    expect(model.requiredAssets).toEqual(['config.json', 'tokenizer.json', 'tokenizer_config.json', 'onnx/model_quantized.onnx']);
  });

  test(`${NER_MODEL_ENV} picks another registered model, with the assets of its CPU/WASM artifact`, () => {
    const model = selectedNerModel({ [NER_MODEL_ENV]: 'bardsai' });
    expect(model.key).toBe('bardsai');
    expect(model.packagedDir).toBe('models/ner/bardsai-eu-pii-anonimization-multilang');
    expect(model.requiredAssets).toEqual([
      'config.json',
      'tokenizer.json',
      'tokenizer_config.json',
      'onnx/model_q4f16.onnx',
      'onnx/model_q4f16.onnx.data',
    ]);
  });

  test('an unknown key stops the build and names the valid ones', () => {
    expect(() => selectedNerModel({ [NER_MODEL_ENV]: 'gpt-7' })).toThrow(/gpt-7.*bardsai-mini/s);
    expect(nerModelKeys()).toEqual(expect.arrayContaining(['ai4privacy', 'bardsai', 'bardsai-mini', 'hikmaai']));
  });

  test('packaging copies, checks and reports the chosen model', () => {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-model-select-'));
    try {
      const env = { [NER_MODEL_ENV]: 'hikmaai' };
      const [modelPattern] = packaging.getNerAssetCopyPatterns(root, env);
      expect(modelPattern.from).toBe(path.resolve(root, 'generated', 'models', 'ner', 'hikmaai-distilbert-pii'));
      expect(modelPattern.to).toBe('models/ner/hikmaai-distilbert-pii');
      expect(packaging.missingPreparedModelAssets(root, env)).toEqual([
        'config.json',
        'tokenizer.json',
        'tokenizer_config.json',
        'onnx/model_quantized.onnx',
      ]);
      expect(packaging.modelAssetStatusMessage(['config.json'], env)).toContain(path.join('generated', 'models', 'ner', 'hikmaai-distilbert-pii'));
    } finally {
      fs.rmSync(root, { recursive: true, force: true });
    }
  });

  test('the build tells the extension which model it packaged', () => {
    expect(packaging.nerModelDefines({ [NER_MODEL_ENV]: 'bardsai' })).toEqual({ __PROMPTSKJOLD_NER_MODEL__: JSON.stringify('bardsai') });
    expect(packaging.nerModelDefines({})).toEqual({ __PROMPTSKJOLD_NER_MODEL__: JSON.stringify('bardsai-mini') });
  });

  test('fetch:model downloads a model that has a download, and points to the prepare script otherwise', () => {
    const mini = fetchPlan({});
    expect(mini.kind).toBe('download');
    expect(mini.outDir).toMatch(/generated[\\/]models[\\/]ner[\\/]bardsai-mini-da-en$/);
    expect(mini.sha256).toMatch(/^[0-9a-f]{64}$/);
    const multi = fetchPlan({ [NER_MODEL_ENV]: 'bardsai' });
    expect(multi).toEqual(expect.objectContaining({ kind: 'prepare', command: 'npm run prepare:model:bardsai' }));
  });
});
