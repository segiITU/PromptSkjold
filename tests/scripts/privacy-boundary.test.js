const fs = require('fs');
const path = require('path');
const os = require('os');
const {
  checkBuiltPackage,
  checkManifestCsp,
  checkPrivacyBoundary,
  scanPackageNames,
  scanRuntimeNetworkPrimitives,
} = require('../../scripts/check-privacy-boundary');

const STRICT_CSP = "default-src 'self'; script-src 'self' 'wasm-unsafe-eval'; object-src 'self'; connect-src 'self' data: blob:";
const manifestWith = (policy) => ({ content_security_policy: { extension_pages: policy } });

function makeTempRepo(files) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-privacy-boundary-'));
  for (const [file, text] of Object.entries(files)) {
    const absolutePath = path.join(root, file);
    fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
    fs.writeFileSync(absolutePath, text);
  }
  return root;
}

const LOCAL_ONLY_NER_PROVIDER = `
async function defaultAssetExists(url) {
  const response = await fetch(url, { method: 'HEAD' });
  return response.ok;
}
function configureTransformersEnvironment(transformers, getExtensionUrl) {
  transformers.env.allowRemoteModels = false;
  transformers.env.allowLocalModels = true;
  transformers.env.localModelPath = getExtensionUrl(MODEL_ASSET_ROOT);
  transformers.env.useBrowserCache = false;
  transformers.env.useFSCache = false;
}
`;

describe('extension-page content security policy', () => {
  test('the repository manifest keeps extension pages off the network', () => {
    const manifest = JSON.parse(fs.readFileSync(path.join(__dirname, '..', '..', 'manifest.json'), 'utf8'));
    expect(checkManifestCsp(manifest)).toEqual([]);
  });

  test('a policy without connect-src or default-src is rejected', () => {
    const errors = checkManifestCsp(manifestWith("script-src 'self' 'wasm-unsafe-eval'; object-src 'self'"));
    expect(errors).toEqual([
      expect.stringContaining('must set default-src'),
      expect.stringContaining('must set connect-src'),
    ]);
  });

  test('a remote host in any directive is rejected', () => {
    expect(checkManifestCsp(manifestWith(`${STRICT_CSP} https://cdn.jsdelivr.net`))).toEqual(
      expect.arrayContaining([expect.stringContaining('https://cdn.jsdelivr.net')]),
    );
    expect(checkManifestCsp(manifestWith(`${STRICT_CSP}; img-src https://tracker.example`))).toEqual([
      expect.stringContaining('remote source in img-src'),
    ]);
  });

  test('a missing policy is rejected', () => {
    expect(checkManifestCsp({})).toEqual([expect.stringContaining('is missing')]);
  });
});

describe('built package check', () => {
  test('a host nobody has reviewed fails the check; reviewed hosts pass', () => {
    const root = makeTempRepo({
      'dist/manifest.json': JSON.stringify(manifestWith(STRICT_CSP)),
      'dist/offscreen/offscreen.js': 'const fallback = "https://cdn.jsdelivr.net/npm/x/"; const ns = "http://www.w3.org/2000/svg";',
      'dist/popup/popup.js': 'navigator.sendBeacon("https://collect.tracker.example/v1", data);',
    });
    const result = checkBuiltPackage(root);
    expect(result.skipped).toBe(false);
    expect(result.errors).toEqual([expect.stringContaining('"collect.tracker.example"')]);
  });

  test('a built manifest without the policy fails the check', () => {
    const root = makeTempRepo({
      'dist/manifest.json': JSON.stringify(manifestWith("script-src 'self'")),
    });
    expect(checkBuiltPackage(root).errors.length).toBeGreaterThan(0);
  });

  test('without a build there is nothing to check', () => {
    const root = makeTempRepo({ 'package.json': '{}' });
    expect(checkBuiltPackage(root)).toMatchObject({ skipped: true, errors: [] });
  });
});

describe('privacy boundary check', () => {
  test('accepts the current repository privacy boundary', () => {
    expect(checkPrivacyBoundary().errors).toEqual([]);
  });

  test('documents the approved packaged-asset fetch probe', () => {
    const result = checkPrivacyBoundary();

    expect(result.allowedRuntimeFindings).toEqual([
      expect.objectContaining({
        file: 'src/ocr/asset-store.ts',
        id: 'fetch',
        reason: expect.stringContaining('ship inside the extension package'),
      }),
      expect.objectContaining({
        file: 'src/offscreen/ner-provider.ts',
        id: 'fetch',
        reason: expect.stringContaining('packaged model/runtime files'),
      }),
    ]);
  });

  test('rejects unapproved runtime network primitives', () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ dependencies: {} }),
      'src/offscreen/ner-provider.ts': LOCAL_ONLY_NER_PROVIDER,
      'src/background/service-worker.ts': 'navigator.sendBeacon("https://telemetry.example", "{}");',
    });

    expect(checkPrivacyBoundary(root).errors).toEqual([
      expect.stringContaining('src/background/service-worker.ts:1 uses sendBeacon'),
    ]);
  });

  test('rejects analytics, telemetry, and crash-reporting dependencies', () => {
    expect(scanPackageNames({
      dependencies: {
        '@sentry/browser': '1.0.0',
        'posthog-js': '1.0.0',
        svelte: '5.0.0',
      },
    })).toEqual(['@sentry/browser', 'posthog-js']);
  });

  test('rejects remote model configuration changes', () => {
    const root = makeTempRepo({
      'package.json': JSON.stringify({ dependencies: {} }),
      'src/offscreen/ner-provider.ts': LOCAL_ONLY_NER_PROVIDER.replace(
        'transformers.env.allowRemoteModels = false',
        'transformers.env.allowRemoteModels = true'
      ),
    });

    expect(checkPrivacyBoundary(root).errors).toEqual([
      expect.stringContaining('Transformers.js must keep remote model loading disabled.'),
    ]);
  });

  test('runtime scanner reports raw findings before approval filtering', () => {
    const root = makeTempRepo({
      'src/offscreen/ner-provider.ts': LOCAL_ONLY_NER_PROVIDER,
    });

    expect(scanRuntimeNetworkPrimitives(root)).toEqual([
      expect.objectContaining({
        file: 'src/offscreen/ner-provider.ts',
        line: 3,
        id: 'fetch',
      }),
    ]);
  });
});
