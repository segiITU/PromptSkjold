#!/usr/bin/env node
/*
 * Fetch the NER model the extension build packages.
 *
 * The model is the one chosen with PROMPTSKJOLD_NER_MODEL (default bardsai-mini; see
 * scripts/ner-model-selection.js and src/shared/ner-models.json). For a model with a download in the registry
 * ("source.download"), the tokenizer and config files committed under its "source.vendorDir" are copied and
 * the ONNX weights are downloaded from Hugging Face, verifying the pinned SHA-256 before the file is used. A
 * model without a download names the prepare script that builds its files ("source.prepare").
 * Output: generated/<assetBasePath>/ (git-ignored; packaged by the webpack build).
 *
 * Usage: [PROMPTSKJOLD_NER_MODEL=<key>] node scripts/fetch-model.js [--force]
 */
'use strict';

const crypto = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { NER_MODEL_ENV, selectedNerModel } = require('./ner-model-selection');

const ROOT = path.resolve(__dirname, '..');

/** What fetch:model does for the selected model. */
function fetchPlan(env = process.env) {
  const model = selectedNerModel(env);
  const outDir = path.join(ROOT, model.preparedSourceDir);
  const download = model.source.download;
  if (!download) {
    return {
      kind: 'prepare',
      key: model.key,
      outDir,
      command: model.source.prepare || null,
    };
  }
  const smallFiles = model.requiredAssets.filter((asset) => asset !== download.to);
  return {
    kind: 'download',
    key: model.key,
    outDir,
    url: download.url,
    sha256: download.sha256,
    target: path.join(outDir, ...download.to.split('/')),
    vendorDir: model.source.vendorDir ? path.join(ROOT, ...model.source.vendorDir.split('/')) : null,
    smallFiles,
  };
}

function sha256File(file) {
  return crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

function download(url, dest, redirects = 5) {
  return new Promise((resolve, reject) => {
    https
      .get(url, { headers: { 'User-Agent': 'prompt-skjold-fetch-model' } }, (res) => {
        if ([301, 302, 303, 307, 308].includes(res.statusCode) && res.headers.location) {
          res.resume();
          if (redirects <= 0) return reject(new Error('Too many redirects'));
          return resolve(download(new URL(res.headers.location, url).toString(), dest, redirects - 1));
        }
        if (res.statusCode !== 200) {
          res.resume();
          return reject(new Error(`Download failed: HTTP ${res.statusCode} for ${url}`));
        }
        const out = fs.createWriteStream(dest);
        res.pipe(out);
        out.on('finish', () => out.close(resolve));
        out.on('error', reject);
      })
      .on('error', reject);
  });
}

async function main(argv = process.argv.slice(2), env = process.env) {
  const force = argv.includes('--force');
  const plan = fetchPlan(env);
  if (plan.kind === 'prepare') {
    const how = plan.command ? `Run: ${plan.command}` : 'Its registry entry has no source; prepare the files by hand.';
    throw new Error(`Model "${plan.key}" has no download; build its files into ${path.relative(ROOT, plan.outDir)}. ${how} (see docs/developer/model-assets.md)`);
  }

  fs.mkdirSync(path.dirname(plan.target), { recursive: true });
  if (plan.vendorDir) {
    for (const name of plan.smallFiles) {
      const to = path.join(plan.outDir, ...name.split('/'));
      fs.mkdirSync(path.dirname(to), { recursive: true });
      fs.copyFileSync(path.join(plan.vendorDir, ...name.split('/')), to);
    }
  }

  if (!force && fs.existsSync(plan.target) && sha256File(plan.target) === plan.sha256) {
    console.log(`Model "${plan.key}" already present and verified: ${path.relative(ROOT, plan.target)}`);
    return;
  }

  const tmp = `${plan.target}.download`;
  console.log(`Downloading ${plan.url}`);
  await download(plan.url, tmp);
  const actual = sha256File(tmp);
  if (actual !== plan.sha256) {
    fs.rmSync(tmp, { force: true });
    throw new Error(`Checksum mismatch for the downloaded model.\n  expected ${plan.sha256}\n  actual   ${actual}`);
  }
  fs.renameSync(tmp, plan.target);
  console.log(`Model "${plan.key}" ready: ${path.relative(ROOT, plan.target)} (sha256 ${plan.sha256.slice(0, 12)}...)`);
}

if (require.main === module) {
  main().catch((error) => {
    console.error(error.message);
    process.exit(1);
  });
}

module.exports = { NER_MODEL_ENV, fetchPlan, main };
