import registry from '../../src/shared/ner-models.json';
import { ACTIVE_NER_MODELS, DEFAULT_NER_MODEL, NER_MODELS, nerModelDefinitionFor } from '../../src/shared/constants';
import { nerThresholdForEntityType } from '../../src/offscreen/ner-provider';

describe('the NER model registry', () => {
  test('constants expose the registry, and without a build setting the default model is today\'s', () => {
    expect(NER_MODELS.map((model) => model.key)).toEqual(registry.models.map((model) => model.key));
    expect(DEFAULT_NER_MODEL).toBe('bardsai-mini');
    expect(registry.default).toBe('bardsai-mini');
    expect(ACTIVE_NER_MODELS.map((model) => model.key)).toEqual(['bardsai-mini']);
  });

  test('every entry is complete: assets under its base path, a label profile, a way to get the files', () => {
    for (const model of NER_MODELS) {
      expect(model.requiredAssets.length).toBeGreaterThan(0);
      for (const asset of model.requiredAssets) expect(asset.startsWith(`${model.assetBasePath}/`)).toBe(true);
      for (const artifact of Object.values(model.webGpuArtifacts ?? {})) {
        for (const asset of artifact!.requiredAssets) expect(asset.startsWith(`${model.assetBasePath}/`)).toBe(true);
      }
      expect(['ai4privacy', 'bardsai', 'hikmaai']).toContain(model.labels);
      expect(Boolean(model.source?.download || model.source?.prepare)).toBe(true);
    }
  });

  test('label maps and thresholds follow the registry\'s label profile', () => {
    expect(nerModelDefinitionFor('bardsai-mini').labels).toBe('bardsai');
    expect(nerThresholdForEntityType('IP_ADDRESS', 'bardsai-mini')).toBe(nerThresholdForEntityType('IP_ADDRESS', 'bardsai'));
    expect(nerThresholdForEntityType('IP_ADDRESS', 'hikmaai')).toBe(nerThresholdForEntityType('IP_ADDRESS', 'ai4privacy'));
  });
});
