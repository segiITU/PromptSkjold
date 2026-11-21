import type { LocalAiUnloadTimeoutMs, NerModelKey, NerWebGpuDtype, Settings } from './message-types';
import { defaultGroupsEnabled, GROUP_DEFAULTS_VERSION } from './category-groups';
import NER_MODEL_REGISTRY from './ner-models.json';

/** Curated LLM chat URLs where paste interception is active. */
export const DEFAULT_CURATED_URLS = [
  'https://chat.openai.com',
  'https://chatgpt.com',
  'https://claude.ai',
  'https://gemini.google.com',
  'https://copilot.microsoft.com',
  'https://copilot.com',
];

/** Minimum text length to trigger PII analysis on paste. */
export const MIN_PASTE_LENGTH = 10;

/** Maximum text length before chunking for NER. */
export const MAX_TEXT_LENGTH = 5000;

/** How often (ms) to re-read the URL for same-document navigation. */
export const CONVERSATION_URL_POLL_MS = 500;

/** Delay (ms) before de-anonymizing a streaming response. */
export const RESPONSE_DEBOUNCE_MS = 500;

/** How long (ms) the "no PII found" indicator stays visible. */
export const NO_PII_INDICATOR_MS = 1500;

/** How long (ms) the post-anonymization chip stays visible. */
export const CHIP_FADE_MS = 5000;

/** Offscreen document idle timeout before closing (ms). */
export const OFFSCREEN_IDLE_MS = 600_000 satisfies LocalAiUnloadTimeoutMs;
export const LOCAL_AI_ACTIVITY_WINDOW_MS = 30_000;
export const LOCAL_AI_ACTIVITY_HEARTBEAT_MS = 15_000;
export const LOCAL_AI_UNLOAD_TIMEOUT_CHOICES: readonly LocalAiUnloadTimeoutMs[] = [
  60_000,
  300_000,
  600_000,
  1_800_000,
  null,
];

export type NerDtype = 'q8' | 'fp16' | 'q4f16';

/**
 * WebGPU artifact choices exposed on the options page. Order matters for the
 * UI: the low-memory default comes first.
 */
export const NER_WEBGPU_DTYPE_CHOICES: readonly NerWebGpuDtype[] = ['q4f16'];

/**
 * External-data companion file for an ONNX artifact whose weights live outside
 * the protobuf. `path` must match the `location` recorded inside the .onnx
 * graph; `data` is the asset path relative to the model directory, fetched at
 * session creation and handed to ONNX Runtime.
 */
export interface NerExternalDataAsset {
  path: string;
  data: string;
}

/** Maps a dtype to the Transformers.js model file suffix it loads. */
export const NER_DTYPE_FILE_SUFFIX: Readonly<Record<NerDtype, string>> = {
  q8: '_quantized',
  fp16: '_fp16',
  q4f16: '_q4f16',
};

/** A curated ONNX artifact for one WebGPU dtype choice. */
export interface NerWebGpuArtifact {
  requiredAssets: readonly string[];
  /** External weight files accompanying the artifact, if any. */
  externalData?: readonly NerExternalDataAsset[];
}

export interface NerModelDefinition {
  key: NerModelKey;
  label: string;
  modelId: string;
  assetBasePath: string;
  requiredAssets: readonly string[];
  /** Skip WebGPU detection and always run on this device (tiny models gain nothing from the GPU). */
  preferredDevice?: 'wasm' | 'webgpu';
  /** ONNX dtype used for the browser CPU/WASM path. Defaults to q8 for older models. */
  wasmDtype?: NerDtype;
  /** Default WebGPU dtype when the user expressed no preference. */
  webGpuDtype?: NerDtype;
  /** Curated non-q8 artifacts, keyed by dtype. */
  webGpuArtifacts?: Partial<Readonly<Record<NerDtype, NerWebGpuArtifact>>>;
  /** Which label map and thresholds apply (src/offscreen/ner-provider.ts). */
  labels: NerLabelProfile;
  /** How `npm run fetch:model` gets the files (build scripts only). */
  source?: {
    vendorDir?: string;
    download?: { url: string; sha256: string; to: string };
    prepare?: string;
  };
}

/** The label sets the provider knows how to map onto the extension's entity types. */
export type NerLabelProfile = 'ai4privacy' | 'bardsai' | 'hikmaai';

/**
 * The model this build packages, set by the build (PROMPTSKJOLD_NER_MODEL, via webpack's DefinePlugin;
 * see scripts/ner-model-selection.js). Tests and tools without the define get the registry's default.
 */
declare const __PROMPTSKJOLD_NER_MODEL__: string | undefined;
const BUILD_NER_MODEL: string =
  typeof __PROMPTSKJOLD_NER_MODEL__ === 'string' ? __PROMPTSKJOLD_NER_MODEL__ : NER_MODEL_REGISTRY.default;

export const DEFAULT_NER_MODEL: NerModelKey = BUILD_NER_MODEL as NerModelKey;

/**
 * The model registry lives in ./ner-models.json so the build scripts can read it too (choose a model with
 * PROMPTSKJOLD_NER_MODEL; add one by following docs/developer/model-assets.md). Notes per model:
 * - bardsai: the CPU/WebGPU artifacts ship as ONNX external data, because an embedded-weights protobuf makes
 *   ORT copy all weights through the never-shrinking wasm heap several times during session init.
 * - bardsai-mini: 22 MB int8 build of bardsai/eu-pii-multi-mini-preview with the vocabulary pruned to Danish
 *   and English, weights embedded (small enough). Published as ermias-ai/da-pii-mini-preview-21m; credit the
 *   base model (see THIRD_PARTY_NOTICES.md).
 * - hikmaai: inactive; its fp16 artifact still embeds the weights. Repackage as external data before use.
 */
export const NER_MODELS: readonly NerModelDefinition[] = NER_MODEL_REGISTRY.models as unknown as readonly NerModelDefinition[];

export const ACTIVE_NER_MODELS: readonly NerModelDefinition[] = NER_MODELS.filter(
  (model) => model.key === DEFAULT_NER_MODEL
);

export function runtimeNerModelKey(key: NerModelKey | undefined): NerModelKey {
  return key && ACTIVE_NER_MODELS.some((model) => model.key === key)
    ? key
    : DEFAULT_NER_MODEL;
}

/**
 * True when the loaded model runs on the CPU (wasm) by design, so "WebGPU was
 * not used" is not a degradation worth warning about (small models are faster there).
 */
export function isCpuFallback(status: { device?: string; model?: NerModelKey } | null | undefined): boolean {
  if (!status || status.device !== 'wasm') return false;
  return !(status.model && nerModelDefinitionFor(status.model).preferredDevice === 'wasm');
}

export function nerModelDefinitionFor(key: NerModelKey): NerModelDefinition {
  return NER_MODELS.find((model) => model.key === key) ?? NER_MODELS[0];
}

/** One entry in the merged model + GPU precision picker. */
export interface NerModelChoice {
  /** Composite select value: `key` or `key@dtype`. */
  value: string;
  key: NerModelKey;
  /** WebGPU dtype this entry selects; null when the model offers no choice. */
  dtype: NerWebGpuDtype | null;
  label: string;
}

function webGpuDtypeChoicesFor(model: NerModelDefinition): readonly NerWebGpuDtype[] {
  return NER_WEBGPU_DTYPE_CHOICES.filter((dtype) => model.webGpuArtifacts?.[dtype]);
}

/**
 * Flattens models into picker entries shared by the popup and the options
 * page. A model with multiple curated WebGPU artifacts appears once per
 * dtype, labelled "Label (dtype)".
 */
export function nerModelChoices(
  models: readonly NerModelDefinition[] = ACTIVE_NER_MODELS,
): NerModelChoice[] {
  return models.flatMap((model): NerModelChoice[] => {
    const dtypes = webGpuDtypeChoicesFor(model);
    if (dtypes.length < 2) {
      return [{ value: model.key, key: model.key, dtype: null, label: model.label }];
    }
    return dtypes.map((dtype) => ({
      value: `${model.key}@${dtype}`,
      key: model.key,
      dtype,
      label: `${model.label} (${dtype})`,
    }));
  });
}

/** Select value matching the persisted model + dtype settings. */
export function nerModelChoiceValue(
  key: NerModelKey,
  dtype: NerWebGpuDtype | undefined,
  models: readonly NerModelDefinition[] = ACTIVE_NER_MODELS,
): string {
  const choices = nerModelChoices(models);
  const wanted = dtype ?? DEFAULT_SETTINGS.nerWebGpuDtype;
  const match = choices.find(
    (choice) => choice.key === key && (choice.dtype === null || choice.dtype === wanted),
  );
  return (match ?? choices.find((choice) => choice.key === key) ?? choices[0]).value;
}

/** Inverse of {@link nerModelChoiceValue}: settings patch for a select value. */
export function parseNerModelChoice(
  value: string,
): { nerModel: NerModelKey; nerWebGpuDtype?: NerWebGpuDtype } {
  const [key, dtype] = value.split('@');
  const nerModel = key as NerModelKey;
  return dtype && (NER_WEBGPU_DTYPE_CHOICES as readonly string[]).includes(dtype)
    ? { nerModel, nerWebGpuDtype: dtype as NerWebGpuDtype }
    : { nerModel };
}

/** Default extension settings. */
export const DEFAULT_SETTINGS: Settings = {
  enabled: true,
  // Off by default: the console log is a side channel (screen shares, bug reports).
  // It was on while the local transformer NER bundle was stabilised; testers who
  // need the `[PG:ner]` breadcrumbs switch it on in the popup settings.
  debug: false,
  minConfidence: 0.5,
  sensitivityMode: 'global',
  groupThresholds: {},
  contextBoost: 0.15,
  contextWindow: 5,
  curatedUrls: DEFAULT_CURATED_URLS,
  allowlist: [],
  blocklist: [],
  nerProvider: 'transformers',
  nerModel: DEFAULT_NER_MODEL,
  // q4f16 external data keeps the offscreen document around 1 GB while loaded.
  nerWebGpuDtype: 'q4f16',
  groupsEnabled: defaultGroupsEnabled(),
  groupDefaultsVersion: GROUP_DEFAULTS_VERSION,
  // The vault is enabled by default; consistency across sessions is the
  // primary value-add and the storage cost is negligible.
  // "Remember across conversations" is opt-in: off unless the user switches it on.
  identityVaultEnabled: false,
  // Conservative default — placeholder mode is what existing tests rely
  // on and is the easiest behaviour to explain to a new user. Users who
  // want better LLM response quality flip this to `synthetic`.
  defaultReplacementMode: 'placeholder',
  // Existing users see no change — `dark` matches what the popup and
  // options page have always rendered.
  theme: 'dark',
  // Preserve the behavior shipped by the clipboard-interception slices:
  // users can opt out from the popup if the copy toast feels intrusive.
  clipboardInterceptEnabled: true,
  skipCodeBlocks: false,
  // Privacy-safe default: an explicit cancel asks what to do with the pending paste.
  cancelDetectionBehavior: 'ask',
  localAiUnloadTimeoutMs: OFFSCREEN_IDLE_MS,
  keepLocalAiLoadedWhileActive: true,
  autoWarmLocalAiOnActiveSupportedPage: true,
  // Text recognition ships in the package, so it is on by default (the user can switch it off).
  imageCheckEnabled: true,
  // Excel and PowerPoint files are not read unless the user switches this on (they can be large and slow).
  officeCheckEnabled: false,
  syntheticLocale: 'auto',
  protectionMode: 'anonymize',
};

/** Placeholder format for anonymized entities. */
export function placeholder(type: string, index: number): string {
  return `[${type}_${index}]`;
}

/** Regex to match placeholders in text (e.g., [PERSON_1], [EMAIL_2]). */
export const PLACEHOLDER_REGEX = /\[([A-Z_]+)_(\d+)\]/g;
