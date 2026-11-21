# Model Assets

PromptSkjold runs detection locally in the browser. Deterministic recognizers are built from Rust to WebAssembly, and optional transformer NER uses model assets packaged with the extension. The public beta source is published at `git@github.com:segiITU/PromptSkjold.git`.

## Default model (what the extension ships)

The default model, key `bardsai-mini`, is the 21.8 MB int8 Danish/English model published at <https://huggingface.co/ermias-ai/da-pii-mini-preview-21m>. Fetch it with:

```bash
npm run fetch:model
```

The script copies the committed tokenizer and config files from `vendor-data/model/bardsai-mini-da-en/` and downloads `onnx/model_quantized.onnx` into `generated/models/ner/bardsai-mini-da-en/`, checking its SHA-256 (`29dfc1c3...`, md5 `c4d3c42f...`). The sections below describe the larger multilingual BardsAI configuration, which is optional and not packaged by default.

## Choosing The Model At Build Time

One setting picks the NER model a build packages: the environment variable `PROMPTSKJOLD_NER_MODEL`, set to a key from the model registry (`src/shared/ner-models.json`). Without it the build uses the registry's `default`, today `bardsai-mini`.

```bash
PROMPTSKJOLD_NER_MODEL=bardsai-mini npm run fetch:model
PROMPTSKJOLD_NER_MODEL=bardsai-mini npm run build:ext
```

In PowerShell: `$env:PROMPTSKJOLD_NER_MODEL = 'bardsai-mini'` before the npm commands.

The key is checked against the registry, and an unknown key stops the build with the list of valid keys. The same key drives:

- `npm run fetch:model`: downloads the model if its registry entry has a download, and otherwise names the prepare script that builds it;
- the webpack copy step (from `generated/<assetBasePath>/` to `dist/<assetBasePath>/`) and the required-asset check (a warning, or an error with `NER_MODEL_ASSETS_REQUIRED=1`, `npm run validate:release-strict` and `npm run package:release`);
- the extension's default model (`DEFAULT_NER_MODEL` in `src/shared/constants.ts`, filled in by webpack's `DefinePlugin`), so the packaged model is the one that runs;
- the live-browser preflight and the NER smoke test in `e2e/live/`.

The selection logic is in `scripts/ner-model-selection.js`. End users cannot import a model; the choice is made when the extension is built.

## Adding A New Model, Step By Step

The steps below add a Hugging Face token-classification model exported to ONNX. Use synthetic text for every check, never real personal data.

### 1. Pick and check the model

- It must be a token-classification (NER) model with a fast tokenizer (`tokenizer.json`) that Transformers.js can load.
- Note its labels (`id2label` in `config.json`), its license and provenance (update `THIRD_PARTY_NOTICES.md` if it will ship), and its size. The browser loads the whole file into memory, so models under about 100 MB that run well on the CPU (`wasm`) are the practical range for the default package.
- Export to ONNX if the repository has none (for example with Optimum: `optimum-cli export onnx --task token-classification ...`). An int8 (`q8`) file is loaded as `onnx/model_quantized.onnx`, fp16 as `onnx/model_fp16.onnx`, and q4f16 as `onnx/model_q4f16.onnx`. Large weights belong in ONNX external data (`.onnx.data`, see the BardsAI sections below).

### 2. Add a registry entry

Add an object to `models` in `src/shared/ner-models.json`:

```json
{
  "key": "my-model",
  "label": "My model (Danish/English, 40 MB)",
  "modelId": "ner/my-model",
  "assetBasePath": "models/ner/my-model",
  "labels": "bardsai",
  "requiredAssets": [
    "models/ner/my-model/config.json",
    "models/ner/my-model/tokenizer.json",
    "models/ner/my-model/tokenizer_config.json",
    "models/ner/my-model/onnx/model_quantized.onnx"
  ],
  "wasmDtype": "q8",
  "preferredDevice": "wasm",
  "source": {
    "vendorDir": "vendor-data/model/my-model",
    "download": { "url": "https://huggingface.co/<org>/<repo>/resolve/<commit>/onnx/model_quantized.onnx", "sha256": "<64 hex characters>", "to": "onnx/model_quantized.onnx" }
  }
}
```

- `key`: also add it to the `NerModelKey` type in `src/shared/message-types.ts`.
- `modelId` and `assetBasePath`: the directory under `dist/` (`modelId` is the same path without `models/`). Every path in `requiredAssets` (and in `webGpuArtifacts`) must start with `assetBasePath/`; a unit test checks this.
- `requiredAssets`: the files of the q8 artifact. When the CPU path should use another precision, set `wasmDtype` and list that artifact under `webGpuArtifacts.<dtype>.requiredAssets` (with `externalData` for `.onnx.data` files); the build then packages and checks that artifact instead.
- dtype and device: `wasmDtype` is the precision on the CPU/WASM path (`q8` when absent), `webGpuDtype` the one on WebGPU, `preferredDevice: "wasm"` skips WebGPU for small models. A build that needs the WebGPU runtime files must also set `PG_WEBGPU_RUNTIME=1`.
- `labels`: which label map and threshold table apply (see step 3).
- `source`: either `download` (a pinned URL, its SHA-256 and where it goes; small files such as the tokenizer are copied from `vendorDir`, which you commit) or `prepare` (the npm command that builds the files under `generated/<assetBasePath>/`).

### 3. Map the labels to the extension's entity types

The model's labels must become the extension's entity types (`ENTITY_TYPES` in `src/shared/message-types.ts`: `PERSON`, `EMAIL`, `PHONE`, `ADDRESS`, `LOCATION`, `ORGANIZATION`, `CPR`, `IBAN`, ...).

- If the model predicts the same label set as an existing profile, set `labels` to it (`bardsai`, `ai4privacy` or `hikmaai`). No code change is needed.
- Otherwise add a label map and a threshold table in `src/offscreen/ner-provider.ts` (next to `BARDSAI_LABEL_MAP` and `BARDSAI_NER_THRESHOLD_BY_ENTITY_TYPE`), add the profile name to `NerLabelProfile` in `src/shared/constants.ts`, and route it in `mapTransformerLabelToEntityType` and `NER_THRESHOLDS_BY_PROFILE`. Map labels the extension has no type for to `MISC` (hidden by default) rather than dropping them, and keep the per-type thresholds in step with `ner_min_confidence` in `crate/src/pipeline.rs`.

### 4. Fetch or prepare the files

```bash
PROMPTSKJOLD_NER_MODEL=my-model npm run fetch:model
```

For a model with `source.download`, this copies the small files from `vendorDir`, downloads the weights and refuses them if the SHA-256 differs. For a model with `source.prepare`, it prints the prepare command to run instead (see the BardsAI sections below for a worked example). Either way the files end up in `generated/<assetBasePath>/`, which Git ignores.

### 5. Build with it

```bash
PROMPTSKJOLD_NER_MODEL=my-model NER_MODEL_ASSETS_REQUIRED=1 npm run build
```

Check that `dist/<assetBasePath>/` holds exactly the required assets, and load `dist/` as an unpacked extension. The popup shows the model's `label` once the model has loaded.

### 6. Check it

- `npm test`: the registry test (`tests/shared/ner-model-registry.test.ts`) checks every entry; the packaging tests (`tests/scripts/ner-model-selection.test.js`, `tests/scripts/extension-packaging.test.js`) check the build wiring.
- `npm test -- tests/release/local-ai-release-readiness.test.ts`: the release-readiness test, which keeps pattern detection and the degraded-state messages working whatever the model does.
- `PROMPTSKJOLD_NER_MODEL=my-model npm run test:e2e:harness`: the browser harness, including `e2e/live/ner-smoke.spec.ts`, which runs the packaged model on synthetic text.
- Compare detection quality on synthetic text before making it the default (`npm run benchmark:openpii` for the English benchmark).

To make it the default for every build, change `"default"` in `src/shared/ner-models.json` and run the full `npm run validate:release-strict`.

## Optional: BardsAI EU multilingual model

The official public beta package uses BardsAI EU multilingual NER assets prepared under:

```text
generated/models/ner/bardsai-eu-pii-anonimization-multilang/
```

Required release assets:

```text
config.json
tokenizer.json
tokenizer_config.json
onnx/model_q4f16.onnx
onnx/model_q4f16.onnx.data
onnx/model_fp16.onnx
onnx/model_fp16.onnx.data
```

Both generated transformer artifacts (`model_q4f16` and `model_fp16`) use ONNX external-data format: a small graph protobuf plus a `.onnx.data` weights sidecar. Embedded-weight protobufs force ONNX Runtime to copy all weights through the never-shrinking wasm heap during session init, which held multiple GB of RAM until the offscreen document closed. Only `model_q4f16` is packaged with the extension: it serves both the WebGPU path and the CPU/WASM fallback, and it is the only WebGPU dtype the UI offers (`NER_WEBGPU_DTYPE_CHOICES`). `model_fp16` stays in the generated directory as the baseline the q4f16 artifact is quantized from; neither it nor the q8 `model_quantized.onnx` artifact is packaged (see `EXCLUDED_MODEL_ASSET_GLOBS` in `scripts/extension-packaging.js`).

The generated directory is ignored by Git. Prepared model assets are release artifacts, not source files.

## Why Assets Are Not Committed

Model and runtime artifacts are not committed because they are large generated files with their own upstream licensing, provenance, and review requirements. Keeping them out of source control also makes the public repository easier to inspect and keeps the public initial commit focused on source code, tests, docs, and build scripts.

Official release packages must still include the prepared runtime assets. The release checklist should verify the exact package contents and attach the package checksum to the GitHub pre-release.

## Prepare BardsAI Assets

Create a Python environment for conversion tools:

```bash
python3 -m venv .venv
source .venv/bin/activate
python -m pip install -U pip
python -m pip install -U "huggingface_hub[cli]" onnx onnxruntime onnx-ir sympy tokenizers
```

Download the needed upstream files into the local source cache:

```bash
mkdir -p .model-sources
hf download bardsai/eu-pii-anonimization-multilang \
  --revision 6de9f686549277a3dd4233ebce14d8117ffbe128 \
  --include "config.json" \
  --include "tokenizer.json" \
  --include "tokenizer_config.json" \
  --include "vocab.txt" \
  --include "special_tokens_map.json" \
  --include "onnx/model.onnx" \
  --include "onnx/model_quantized.onnx" \
  --include "onnx/model_fp16.onnx" \
  --local-dir .model-sources/bardsai-eu-pii-anonimization-multilang
```

Prepare the runtime copy:

```bash
npm run prepare:model:bardsai -- \
  --source-dir .model-sources/bardsai-eu-pii-anonimization-multilang \
  --force
```

The prep script verifies tokenizer metadata, copies tokenizer files, copies or creates `model_quantized.onnx` as a generated comparison/byproduct artifact, copies or creates `model_fp16.onnx`, and writes an asset manifest. Release packaging excludes `model_quantized.onnx`; q4f16 is the active CPU/WASM fallback.

Repackage the embedded fp16 model as ONNX external data (in place, under `generated/models`):

```bash
npm run convert:model:external-data -- --model bardsai-fp16
```

Pass `--force` to overwrite an existing `model_fp16.onnx.data`. The script verifies that the `location` recorded inside the protobuf matches the file name the runtime passes to ONNX Runtime (`session_options.externalData` in `src/shared/constants.ts`) and runs the ONNX checker on the result.

Generate the q4f16 artifact pair:

```bash
npm run convert:model:q4f16:bardsai
```

The script quantizes the fp16 model (or creates an fp16 intermediate from `onnx/model.onnx`) with ONNX Runtime's MatMulNBits 4-bit weight-only quantization. Defaults are `bits=4`, `block_size=32`, symmetric weights, `QOperator` format, `MatMul` ops only; see `--help` for overrides. The output is written directly in external-data format (`model_q4f16.onnx` plus `model_q4f16.onnx.data`) together with a conversion manifest, so no separate external-data repackaging step is needed. Validation asserts that every external tensor records the `model_q4f16.onnx.data` location the runtime passes to ONNX Runtime via `session_options.externalData`, and the manifest records size and SHA-256 for both the graph and the weights sidecar. Pass `--force` to replace an existing output. The Python environment additionally needs `onnx-ir` for the MatMulNBits quantizer import.

## Reproducible Optimized Release Model

For the optimized BardsAI release model, start with a prepared **external-data**
fp16 baseline in a temporary directory, then run the single optimization command.
Keeping the baseline separate means the command can safely write the final
runtime model to the standard generated path.

```bash
npm run prepare:model:bardsai -- \
  --source-dir .model-sources/bardsai-eu-pii-anonimization-multilang \
  --output-dir /private/tmp/bardsai-fp16-baseline \
  --python .venv/bin/python \
  --force

node scripts/convert-onnx-to-external-data.js \
  --input /private/tmp/bardsai-fp16-baseline/onnx/model_fp16.onnx \
  --python .venv/bin/python \
  --force

npm run optimize:model:bardsai -- \
  --source-dir /private/tmp/bardsai-fp16-baseline \
  --output-dir generated/models/ner/bardsai-eu-pii-anonimization-multilang \
  --python .venv/bin/python \
  --force
```

The optimizer preserves the EU-script tokenizer rows, replaces the fp16 word
embedding table with per-row int8 plus fp16 scales, creates the q4f16 MatMul
artifact, and rejects label changes on the multilingual synthetic PII samples.
It never modifies the supplied baseline and only replaces the final output
after every transformation and validation succeeds, so a failed `--force` run
keeps the last working artifact. Both source and generated model directories
remain ignored by Git. Use Python 3.10 or newer for this step:
the required ONNX Runtime MatMulNBits API is unavailable in the Python 3.9
runtime bundled with older macOS releases.

If the source directory only has PyTorch or safetensors weights, export ONNX first with Optimum, then pass the exported directory to `prepare:model:bardsai`.

## Build With Assets Required

Use strict model enforcement for release validation:

```bash
NER_MODEL_ASSETS_REQUIRED=1 npm run build
```

This fails when the required files of the selected model are missing. A normal `npm run build` allows the extension to build without the transformer model so developers can run model-free checks.

## Optional Comparison Assets

The repository still contains preparation scripts for deprecated or comparison models:

- `npm run prepare:model:hikmaai`
- `npm run prepare:model:ai4privacy`
- `npm run convert:model:fp16`

These are not the standard public beta runtime model. AI4Privacy assets are treated as local research/prototype assets and are not included in the official beta package.

## Licensing Caveats

Project source code is Apache-2.0, but bundled model, runtime, font, and npm/Cargo dependencies keep their own licenses. Before packaging a public release:

1. Review upstream model license and provenance.
2. Review ONNX Runtime Web and transformers.js distribution terms.
3. Update `THIRD_PARTY_NOTICES.md` if bundled assets change.
4. Keep generated model sources and prepared assets out of Git.

Do not make benchmark, accuracy, compliance, or prevention claims from model inclusion alone.
