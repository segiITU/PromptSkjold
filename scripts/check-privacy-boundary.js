const fs = require('fs');
const path = require('path');

const SOURCE_DIRS = ['src'];

const FORBIDDEN_RUNTIME_PATTERNS = [
  { id: 'fetch', regex: /\bfetch\s*\(/g },
  { id: 'XMLHttpRequest', regex: /\bXMLHttpRequest\b/g },
  { id: 'sendBeacon', regex: /\bsendBeacon\b/g },
  { id: 'WebSocket', regex: /\bWebSocket\b/g },
  { id: 'EventSource', regex: /\bEventSource\b/g },
  { id: 'remote-import', regex: /\bimportScripts\s*\(\s*['"]https?:\/\//g },
  { id: 'remote-script-url', regex: /<script\b[^>]+\bsrc=["']https?:\/\//g },
];

const ALLOWED_RUNTIME_FINDINGS = [
  {
    file: 'src/offscreen/ner-provider.ts',
    id: 'fetch',
    snippet: "fetch(url, { method: 'HEAD' })",
    reason: 'local extension asset existence check for packaged model/runtime files',
  },
  {
    file: 'src/ocr/asset-store.ts',
    id: 'fetch',
    snippet: 'fetch(chrome.runtime.getURL(',
    reason: 'reads the OCR language files that ship inside the extension package (a chrome-extension:// URL, no network)',
  },
];

const FORBIDDEN_PACKAGE_NAME_PATTERNS = [
  /(^|[/@-])analytics($|[/@-])/i,
  /(^|[/@-])telemetry($|[/@-])/i,
  /(^|[/@-])sentry($|[/@-])/i,
  /(^|[/@-])posthog($|[/@-])/i,
  /(^|[/@-])segment($|[/@-])/i,
  /(^|[/@-])mixpanel($|[/@-])/i,
  /(^|[/@-])amplitude($|[/@-])/i,
  /(^|[/@-])datadog($|[/@-])/i,
  /(^|[/@-])bugsnag($|[/@-])/i,
  /(^|[/@-])rollbar($|[/@-])/i,
  /(^|[/@-])newrelic($|[/@-])/i,
  /(^|[/@-])google-analytics($|[/@-])/i,
];

function posixPath(filePath) {
  return filePath.split(path.sep).join('/');
}

function walkFiles(rootDir, relativeDir) {
  const absoluteDir = path.join(rootDir, relativeDir);
  if (!fs.existsSync(absoluteDir)) return [];

  const entries = fs.readdirSync(absoluteDir, { withFileTypes: true });
  const files = [];
  for (const entry of entries) {
    const relativePath = path.join(relativeDir, entry.name);
    if (entry.isDirectory()) {
      files.push(...walkFiles(rootDir, relativePath));
    } else if (/\.(ts|js|svelte|html|css)$/.test(entry.name)) {
      files.push(posixPath(relativePath));
    }
  }
  return files;
}

function lineNumberForIndex(text, index) {
  return text.slice(0, index).split('\n').length;
}

function lineAt(text, index) {
  const before = text.lastIndexOf('\n', index);
  const after = text.indexOf('\n', index);
  return text.slice(before + 1, after === -1 ? text.length : after).trim();
}

function isAllowedRuntimeFinding(finding) {
  return ALLOWED_RUNTIME_FINDINGS.some((allowed) =>
    allowed.file === finding.file &&
    allowed.id === finding.id &&
    finding.lineText.includes(allowed.snippet)
  );
}

function scanRuntimeNetworkPrimitives(rootDir) {
  const findings = [];
  const files = SOURCE_DIRS.flatMap((dir) => walkFiles(rootDir, dir));

  for (const file of files) {
    const text = fs.readFileSync(path.join(rootDir, file), 'utf8');
    for (const pattern of FORBIDDEN_RUNTIME_PATTERNS) {
      pattern.regex.lastIndex = 0;
      for (const match of text.matchAll(pattern.regex)) {
        findings.push({
          file,
          line: lineNumberForIndex(text, match.index ?? 0),
          lineText: lineAt(text, match.index ?? 0),
          id: pattern.id,
        });
      }
    }
  }

  return findings;
}

function dependencyNames(packageJson) {
  return [
    ...Object.keys(packageJson.dependencies || {}),
    ...Object.keys(packageJson.devDependencies || {}),
    ...Object.keys(packageJson.optionalDependencies || {}),
    ...Object.keys(packageJson.peerDependencies || {}),
  ].sort();
}

function scanPackageNames(packageJson) {
  return dependencyNames(packageJson).filter((name) =>
    FORBIDDEN_PACKAGE_NAME_PATTERNS.some((pattern) => pattern.test(name))
  );
}

function checkTransformersLocalOnlyConfig(rootDir) {
  const file = 'src/offscreen/ner-provider.ts';
  const text = fs.readFileSync(path.join(rootDir, file), 'utf8');
  const requirements = [
    {
      snippet: 'transformers.env.allowRemoteModels = false',
      message: 'Transformers.js must keep remote model loading disabled.',
    },
    {
      snippet: 'transformers.env.allowLocalModels = true',
      message: 'Transformers.js must keep local model loading enabled.',
    },
    {
      snippet: 'transformers.env.localModelPath = getExtensionUrl(MODEL_ASSET_ROOT)',
      message: 'Transformers.js local model path must resolve through chrome.runtime.getURL.',
    },
    {
      snippet: 'transformers.env.useBrowserCache = false',
      message: 'Transformers.js browser cache must stay disabled for packaged assets.',
    },
    {
      snippet: 'transformers.env.useFSCache = false',
      message: 'Transformers.js filesystem cache must stay disabled for packaged assets.',
    },
  ];

  return requirements
    .filter((requirement) => !text.includes(requirement.snippet))
    .map((requirement) => `${file}: ${requirement.message}`);
}

/**
 * What the extension-page content security policy must contain. The source scan above only reads `src/`;
 * the libraries in the package (ONNX Runtime, transformers.js, tesseract.js, pdf.js) are not read by it and
 * carry fallback addresses of their own. This policy is what makes the browser refuse a request to them:
 * the offscreen document, popup and options page can only reach the extension's own files.
 */
const REQUIRED_CSP_DIRECTIVES = {
  'default-src': ["'self'"],
  'connect-src': ["'self'", 'data:', 'blob:'],
};

function parseCsp(policy) {
  const directives = {};
  for (const part of String(policy || '').split(';')) {
    const [name, ...values] = part.trim().split(/\s+/).filter(Boolean);
    if (name) directives[name.toLowerCase()] = values;
  }
  return directives;
}

function checkManifestCsp(manifest) {
  const policy = manifest && manifest.content_security_policy && manifest.content_security_policy.extension_pages;
  if (typeof policy !== 'string') return ['manifest.json: content_security_policy.extension_pages is missing.'];
  const errors = [];
  const directives = parseCsp(policy);
  for (const [name, expected] of Object.entries(REQUIRED_CSP_DIRECTIVES)) {
    const actual = directives[name];
    if (!actual) {
      errors.push(`manifest.json: the extension-page CSP must set ${name}.`);
      continue;
    }
    const extra = actual.filter((value) => !expected.includes(value));
    if (extra.length > 0) {
      errors.push(`manifest.json: the extension-page CSP allows ${extra.join(' ')} in ${name}; only ${expected.join(' ')} may be listed.`);
    }
  }
  for (const [name, values] of Object.entries(directives)) {
    const remote = values.filter((value) => /^(https?:|wss?:|\*)/i.test(value));
    if (remote.length > 0) errors.push(`manifest.json: the extension-page CSP names a remote source in ${name}: ${remote.join(' ')}.`);
  }
  return errors;
}

/**
 * Hosts whose addresses appear in the built package, each with the reason it is harmless. A host that is not
 * listed fails the check, so a new dependency or a changed fallback address has to be looked at by a person.
 */
const REVIEWED_PACKAGE_HOSTS = {
  'chat.openai.com': 'protected site (match pattern)',
  'chatgpt.com': 'protected site (match pattern)',
  'claude.ai': 'protected site (match pattern)',
  'gemini.google.com': 'protected site (match pattern)',
  'copilot.microsoft.com': 'protected site (match pattern)',
  'copilot.com': 'protected site (match pattern)',
  'cdn.jsdelivr.net': 'fallback address inside onnxruntime-web and tesseract.js; the paths are set to packaged files and connect-src/script-src refuse it',
  'huggingface.co': 'default model host inside transformers.js; remote models are switched off and connect-src refuses it',
  'github.com': 'links the user can open, and addresses in library comments and error texts',
  'gist.github.com': 'address in a library comment',
  'raw.githubusercontent.com': 'address in a library comment',
  'ermias.ai': 'publisher link the user can open',
  'svelte.dev': 'addresses in Svelte error and warning texts',
  'developer.mozilla.org': 'address in a library comment or error text',
  'web.dev': 'address in a library comment or error text',
  'www.w3.org': 'XML and SVG namespace names',
  'schemas.openxmlformats.org': 'Office file namespace names',
  'schemas.microsoft.com': 'Office file namespace names',
  'purl.org': 'Office file namespace names',
  'portal.example': 'placeholder address in an example text',
  'www.xfa.org': 'PDF form namespace name inside pdf.js',
  'ns.adobe.com': 'PDF metadata namespace name inside pdf.js',
};

const PACKAGE_TEXT_FILE = /\.(js|mjs|html|css|json)$/;
const PACKAGE_URL = /\b(?:https?|wss?):\/\/([a-z0-9](?:[a-z0-9.-]*[a-z0-9])?\.[a-z]{2,})(?=[/:"'`\s\\)?#]|$)/gi;

function walkAll(dir, out = []) {
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) walkAll(full, out);
    else out.push(full);
  }
  return out;
}

/** Hosts named in the text files of the built package, with one file each as an example. */
function scanPackageHosts(distDir) {
  const hosts = new Map();
  for (const file of walkAll(distDir)) {
    if (!PACKAGE_TEXT_FILE.test(file)) continue;
    const text = fs.readFileSync(file, 'utf8');
    for (const match of text.matchAll(PACKAGE_URL)) {
      const host = match[1].toLowerCase();
      if (!hosts.has(host)) hosts.set(host, posixPath(path.relative(distDir, file)));
    }
  }
  return hosts;
}

/**
 * Check the built package: its manifest carries the required CSP, and no file names a host nobody has
 * reviewed. Returns `{ errors, skipped }`; skipped is true when there is no build to look at.
 */
function checkBuiltPackage(rootDir = process.cwd()) {
  const distDir = path.join(rootDir, 'dist');
  const manifestPath = path.join(distDir, 'manifest.json');
  if (!fs.existsSync(manifestPath)) return { errors: [], skipped: true, hosts: [] };
  const errors = checkManifestCsp(JSON.parse(fs.readFileSync(manifestPath, 'utf8'))).map((error) => `dist/${error}`);
  const hosts = scanPackageHosts(distDir);
  for (const [host, file] of hosts) {
    if (!Object.prototype.hasOwnProperty.call(REVIEWED_PACKAGE_HOSTS, host)) {
      errors.push(`dist/${file} names the host "${host}", which is not in the reviewed list (scripts/check-privacy-boundary.js).`);
    }
  }
  return { errors, skipped: false, hosts: [...hosts.keys()].sort() };
}

function checkPrivacyBoundary(rootDir = process.cwd()) {
  const packageJson = JSON.parse(fs.readFileSync(path.join(rootDir, 'package.json'), 'utf8'));
  const runtimeFindings = scanRuntimeNetworkPrimitives(rootDir);
  const unapprovedRuntimeFindings = runtimeFindings.filter((finding) => !isAllowedRuntimeFinding(finding));
  const forbiddenPackages = scanPackageNames(packageJson);
  const transformerConfigErrors = checkTransformersLocalOnlyConfig(rootDir);
  const errors = [];

  const manifestPath = path.join(rootDir, 'manifest.json');
  if (fs.existsSync(manifestPath)) {
    errors.push(...checkManifestCsp(JSON.parse(fs.readFileSync(manifestPath, 'utf8'))));
  }

  for (const finding of unapprovedRuntimeFindings) {
    errors.push(`${finding.file}:${finding.line} uses ${finding.id}: ${finding.lineText}`);
  }

  for (const name of forbiddenPackages) {
    errors.push(`package.json declares forbidden analytics/telemetry/crash-reporting dependency "${name}".`);
  }

  errors.push(...transformerConfigErrors);

  return {
    errors,
    allowedRuntimeFindings: runtimeFindings.filter(isAllowedRuntimeFinding).map((finding) => ({
      ...finding,
      reason: ALLOWED_RUNTIME_FINDINGS.find((allowed) =>
        allowed.file === finding.file &&
        allowed.id === finding.id &&
        finding.lineText.includes(allowed.snippet)
      )?.reason,
    })),
  };
}

function main(argv = process.argv.slice(2)) {
  if (argv.includes('--dist')) {
    const built = checkBuiltPackage();
    if (built.skipped) {
      console.error('Built-package check failed: there is no dist/manifest.json. Run npm run build:ext first.');
      process.exitCode = 1;
      return;
    }
    if (built.errors.length > 0) {
      console.error(['Built-package check failed:', ...built.errors.map((error) => `- ${error}`)].join('\n'));
      process.exitCode = 1;
      return;
    }
    console.log(`Built-package check passed (${built.hosts.length} reviewed hosts named in dist/, CSP in place).`);
    return;
  }

  const result = checkPrivacyBoundary();
  if (result.errors.length > 0) {
    console.error(['Privacy boundary check failed:', ...result.errors.map((error) => `- ${error}`)].join('\n'));
    process.exitCode = 1;
    return;
  }

  const allowedSummary = result.allowedRuntimeFindings.map(
    (finding) => `${finding.file}:${finding.line} ${finding.id} (${finding.reason})`
  );
  console.log(
    [
      'Privacy boundary check passed.',
      ...allowedSummary.map((line) => `Allowed runtime network primitive: ${line}`),
    ].join('\n')
  );
}

if (require.main === module) {
  main();
}

module.exports = {
  REQUIRED_CSP_DIRECTIVES,
  REVIEWED_PACKAGE_HOSTS,
  checkBuiltPackage,
  checkManifestCsp,
  scanPackageHosts,
  ALLOWED_RUNTIME_FINDINGS,
  FORBIDDEN_PACKAGE_NAME_PATTERNS,
  checkPrivacyBoundary,
  scanPackageNames,
  scanRuntimeNetworkPrimitives,
};
