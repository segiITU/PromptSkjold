/*
 * The NER model a build packages, chosen with one setting: PROMPTSKJOLD_NER_MODEL=<key> (default: the
 * registry's "default", today bardsai-mini). The key is checked against the model registry in
 * src/shared/ner-models.json, which src/shared/constants.ts exposes to the extension as NER_MODELS.
 * See docs/developer/model-assets.md.
 */
'use strict';

const path = require('path');
const registry = require('../src/shared/ner-models.json');

const NER_MODEL_ENV = 'PROMPTSKJOLD_NER_MODEL';

function nerModelKeys() {
  return registry.models.map((model) => model.key);
}

/** The assets of the artifact the CPU/WASM path loads (a dtype-specific artifact when the model names one). */
function runtimeAssets(model) {
  const artifact = model.wasmDtype && model.webGpuArtifacts ? model.webGpuArtifacts[model.wasmDtype] : undefined;
  return (artifact ? artifact.requiredAssets : model.requiredAssets);
}

/**
 * The model selected by `env`, with the paths the build needs:
 * - packagedDir: where it lands in dist/ (posix);
 * - preparedSourceDir: where the prepared files are read from (generated/<packagedDir>);
 * - requiredAssets: the files that must be there, relative to both.
 */
function selectedNerModel(env = process.env) {
  const key = (env[NER_MODEL_ENV] || registry.default).trim();
  const model = registry.models.find((candidate) => candidate.key === key);
  if (!model) {
    throw new Error(`Unknown ${NER_MODEL_ENV}="${key}". Registered models: ${nerModelKeys().join(', ')} (see src/shared/ner-models.json).`);
  }
  const prefix = `${model.assetBasePath}/`;
  const requiredAssets = runtimeAssets(model).map((asset) => {
    if (!asset.startsWith(prefix)) throw new Error(`Asset ${asset} of model ${key} is not under ${model.assetBasePath}.`);
    return asset.slice(prefix.length);
  });
  return {
    key,
    label: model.label,
    packagedDir: model.assetBasePath,
    preparedSourceDir: path.join('generated', ...model.assetBasePath.split('/')),
    requiredAssets,
    source: model.source || {},
  };
}

module.exports = { NER_MODEL_ENV, nerModelKeys, selectedNerModel };
