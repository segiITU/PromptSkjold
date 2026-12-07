import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clickExtensionShadowControl } from './closed-shadow-control';
import { ExtensionHarness } from './harness';
import { buildBenchFile, type BenchFileKind } from './bench-files';
import { generateLongDocument, relocateGold } from '../../src/benchmark/long-documents';
import { scoreExample } from '../../src/benchmark/scorer';
import type { BenchmarkExample } from '../../src/benchmark/contracts';
import type { PiiSpan } from '../../src/shared/message-types';

/**
 * File-check benchmark in real headless Chromium with the built extension (dist/) and the packaged model.
 *
 *   npx playwright test -c e2e/live/playwright.bench.config.ts
 *
 * Part 1 (pipeline) sends each document straight to the detection pipeline from an extension page and reads back
 * the time per stage, the model coverage and recall per entity type against the generated gold.
 * Part 2 (attach) attaches 1, 5 and 20 files to a mock chat page and times the reviews as a user would see them,
 * confirming each review at once. Results are printed as BENCH lines and written to BENCH_OUT (JSON lines).
 *
 * BENCH_SIZES, BENCH_COUNTS and BENCH_KINDS narrow the matrix (comma-separated); BENCH_PARTS picks pipeline,attach.
 */

const list = (name: string, fallback: string): string[] => (process.env[name] ?? fallback).split(',').filter(Boolean);
const SIZES = list('BENCH_SIZES', '10000,50000,200000').map(Number);
const COUNTS = list('BENCH_COUNTS', '1,5,20').map(Number);
const KINDS = list('BENCH_KINDS', 'txt,docx,pdf') as BenchFileKind[];
const PARTS = list('BENCH_PARTS', 'pipeline,attach');
const OUT = process.env.BENCH_OUT;
/** Skip attach scenarios with more text than this in total (characters). */
const MAX_ATTACH_CHARS = Number(process.env.BENCH_MAX_ATTACH_CHARS ?? 4_000_000);

const MOCK_PAGE = `<!doctype html><html><body>
<main><input type="file" id="up" multiple></main>
<script>
  document.getElementById('up').addEventListener('change', async (e) => {
    for (const file of e.target.files) {
      await fetch('/backend-api/upload', { method: 'POST', body: JSON.stringify({ name: file.name, size: file.size }) });
    }
  });
</script></body></html>`;

function report(record: Record<string, unknown>): void {
  const line = JSON.stringify(record);
  console.log(`BENCH ${line}`);
  if (OUT) fs.appendFileSync(OUT, `${line}\n`);
}

function recallByType(example: BenchmarkExample, spans: PiiSpan[]): Record<string, string> {
  const scored = scoreExample(example, spans, {
    boundaryToleranceBytes: 2,
    minGoldCoverage: 0.8,
    minDetectionCoverage: 0.5,
    sampleLimit: 5,
  });
  const counts: Record<string, [number, number]> = {};
  for (const gold of example.goldSpans) (counts[gold.entity_type] ??= [0, 0])[1] += 1;
  for (const match of scored.matches) counts[match.gold.entity_type][0] += 1;
  const out = Object.fromEntries(Object.entries(counts).map(([type, [hit, all]]) => [type, `${hit}/${all}`]));
  return { ...out, FP: String(scored.falsePositives.length) };
}

let harness: ExtensionHarness;

test.describe.configure({ mode: 'serial' });
test.setTimeout(3 * 60 * 60_000);

test.beforeAll(async () => {
  harness = await ExtensionHarness.launch({
    buildDir: path.resolve('dist'),
    headless: true,
    viewport: { width: 1200, height: 800 },
    locale: 'da-DK',
    timezoneId: 'Europe/Copenhagen',
    deepDiagnostics: false,
    recordTrace: false,
  });
  await harness.configure({
    nerProvider: 'transformers',
    enabled: true,
    imageCheckEnabled: true,
    officeCheckEnabled: true,
  });
});

test.afterAll(async () => {
  await harness?.close();
});

async function extensionPage(): Promise<Page> {
  const page = await harness.context.newPage();
  await page.goto(`chrome-extension://${harness.extensionId}/TERMS.html`);
  return page;
}

test('pipeline: time per stage, coverage and recall per document', async () => {
  test.skip(!PARTS.includes('pipeline'));
  const page = await extensionPage();
  report({
    part: 'pipeline',
    scenario: 'environment',
    ...(await page.evaluate(async () => {
      const gpu = (navigator as Navigator & { gpu?: { requestAdapter(): Promise<unknown> } }).gpu;
      return {
        crossOriginIsolated,
        cores: navigator.hardwareConcurrency,
        webGpuAdapter: await gpu?.requestAdapter().then((a) => (a ? JSON.stringify((a as { info?: Record<string, unknown> }).info ?? {}, ["vendor", "architecture", "description", "isFallbackAdapter"]) : null)).catch(() => null),
      };
    })),
  });
  const cold =await page.evaluate(async () => {
    const started = performance.now();
    await chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: 'cold', text: 'Mette Hansen bor i Aarhus.' } });
    return Math.round(performance.now() - started);
  });
  report({ part: 'pipeline', scenario: 'cold-start', ms: cold });
  const short = await page.evaluate(async () => {
    const times: number[] = [];
    for (let i = 0; i < 5; i += 1) {
      const started = performance.now();
      await chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: `short-${i}`, text: 'Skriv til Mette Hansen på mette@firma.dk om mødet.' } });
      times.push(performance.now() - started);
    }
    return Math.round(times.sort((a, b) => a - b)[2]);
  });
  report({ part: 'pipeline', scenario: 'short-message', ms: short });

  // Cancel 2 s into a long check: how long until the check stops, and is the model still loaded afterwards?
  const cancel = await page.evaluate(async (text) => {
    const started = performance.now();
    const at = () => Math.round(performance.now() - started);
    let checkDoneAt = 0;
    const check = chrome.runtime
      .sendMessage({ type: 'DETECT_PII', payload: { requestId: 'cancel-me', text } })
      .then((response) => {
        checkDoneAt = at();
        return response;
      });
    await new Promise((resolve) => setTimeout(resolve, 2000));
    const cancelSentAt = at();
    await chrome.runtime.sendMessage({ type: 'CANCEL_DETECTION', payload: { requestId: 'cancel-me' } });
    const cancelAnsweredAt = at();
    const response = await check;
    const next = performance.now();
    await chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: 'after-cancel', text: 'Mette Hansen bor i Aarhus.' } });
    return {
      cancelSentAt,
      cancelAnsweredAt,
      checkDoneAt,
      stoppedMs: checkDoneAt - cancelSentAt,
      response: response?.type,
      nextShortMs: Math.round(performance.now() - next),
    };
  }, generateLongDocument({ targetChars: 200_000, seed: 99 }).text);
  report({ part: 'pipeline', scenario: 'cancel-200k', ...cancel });

  // The same 50k text twice (a file attached again).
  const repeat = await page.evaluate(async (text) => {
    const times: number[] = [];
    for (let i = 0; i < 2; i += 1) {
      const started = performance.now();
      await chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: `repeat-${i}`, text } });
      times.push(Math.round(performance.now() - started));
    }
    return { firstMs: times[0], secondMs: times[1] };
  }, generateLongDocument({ targetChars: 50_000, seed: 98 }).text);
  report({ part: 'pipeline', scenario: 'repeat-50k', ...repeat });

  for (const size of SIZES) {
    const doc = generateLongDocument({ targetChars: size, seed: size });
    for (const kind of KINDS.filter((k) => k !== 'docx')) {
      const result =
        kind === 'txt'
          ? await page.evaluate(async (text) => {
              const started = performance.now();
              const response = await chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: `txt-${text.length}`, text, file: true } });
              return { roundTripMs: Math.round(performance.now() - started), text, spans: response.payload.spans, timings: response.payload.timings };
            }, doc.text)
          : await page.evaluate(async (b64) => {
              const started = performance.now();
              const response = await chrome.runtime.sendMessage({
                type: 'OCR_IMAGE',
                payload: { requestId: `pdf-${b64.length}`, dataUrl: `data:application/pdf;base64,${b64}` },
              });
              const p = response.payload;
              return {
                roundTripMs: Math.round(performance.now() - started),
                text: p.text as string,
                spans: p.spans,
                timings: { totalMs: p.ms, extractMs: p.extractMs, stages: p.stages, nerCoverage: p.nerCoverage },
              };
            }, buildBenchFile('pdf', doc.text).toString('base64'));
      const gold = kind === 'txt' ? doc : relocateGold(doc, result.text);
      const coverage = result.timings?.nerCoverage;
      report({
        part: 'pipeline',
        kind,
        size,
        chars: result.text.length,
        roundTripMs: result.roundTripMs,
        offscreenMs: result.timings?.totalMs,
        extractMs: (result.timings as { extractMs?: number }).extractMs,
        stages: result.timings?.stages,
        coverage: coverage ? `${coverage.scannedChunks}/${coverage.totalChunks}` : 'full',
        goldLost: doc.goldSpans.length - gold.goldSpans.length,
        recall: recallByType(gold, result.spans),
      });
    }
  }
  await page.close();
});

test('attach: time to each review for several files at once', async () => {
  test.skip(!PARTS.includes('attach'));
  const page = harness.page;
  let received = 0;
  await page.route('https://chatgpt.com/**', async (route) => {
    if (new URL(route.request().url()).pathname === '/backend-api/upload') {
      received += 1;
      await route.fulfill({ status: 200, body: '{}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/html', body: MOCK_PAGE });
  });
  const scans: Array<Record<string, unknown>> = [];
  page.on('console', (message) => {
    const match = /\[PG:attach\] scan result ok \d+ items (\{.*\})$/.exec(message.text());
    if (match) scans.push({ at: Date.now(), ...JSON.parse(match[1]) });
  });
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-bench-'));

  for (const kind of KINDS) {
    for (const size of SIZES) {
      for (const count of COUNTS) {
        if (size * count > MAX_ATTACH_CHARS) continue;
        // A fresh offscreen document, so no result is reused from an earlier scenario; the model is warmed again
        // outside the timed part, as it would be on a chat page the user is working in.
        await harness.serviceWorker.evaluate(async () => {
          // eslint-disable-next-line @typescript-eslint/no-explicit-any
          if (await (chrome.offscreen as any).hasDocument()) await chrome.offscreen.closeDocument();
        });
        const warm = await extensionPage();
        await warm.evaluate(() =>
          chrome.runtime.sendMessage({ type: 'DETECT_PII', payload: { requestId: 'warm', text: 'Mette Hansen bor i Aarhus.' } }),
        );
        await warm.close();
        await page.goto('https://chatgpt.com/');
        await page.waitForSelector('#up', { state: 'attached' });
        await page.waitForTimeout(1000);
        received = 0;
        scans.length = 0;
        const files = Array.from({ length: count }, (_, i) => {
          const file = path.join(dir, `dokument-${kind}-${size}-${i + 1}.${kind}`);
          fs.writeFileSync(file, buildBenchFile(kind, generateLongDocument({ targetChars: size, seed: size + i }).text));
          return file;
        });

        const started = Date.now();
        await page.setInputFiles('#up', files);
        const reviews: number[] = [];
        for (let i = 0; i < count; i += 1) {
          await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 60 * 60_000 });
          reviews.push(Date.now() - started);
          // The next file's review can open the moment this one closes, so wait for this overlay to go.
          const overlay = await page.locator('#pg-review-overlay-host').elementHandle();
          await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-confirm-btn' });
          await page.waitForFunction((el) => !el?.isConnected, overlay, { timeout: 5 * 60_000 });
        }
        await expect.poll(() => received, { timeout: 10 * 60_000 }).toBe(count);
        const totalMs = Date.now() - started;
        const waits = reviews.map((at, i) => (i === 0 ? at : at - reviews[i - 1]));
        report({
          part: 'attach',
          kind,
          size,
          count,
          firstReviewMs: reviews[0],
          totalMs,
          maxWaitMs: Math.max(...waits),
          perFileScanMs: scans.map((scan) => scan.ms),
          // From the scan result reaching the page to its review being on screen (only where the review waited).
          scanToReviewMs: reviews.map((at, i) => {
            const scanAt = scans[i]?.at as number | undefined;
            const reviewAt = started + at;
            return scanAt && scanAt > started + (i === 0 ? 0 : reviews[i - 1]) ? reviewAt - scanAt : null;
          }),
          extractMs: scans.map((scan) => scan.extractMs),
          coverage: scans.map((scan) => {
            const coverage = scan.coverage as { scannedChunks: number; totalChunks: number } | undefined;
            return coverage ? `${coverage.scannedChunks}/${coverage.totalChunks}` : 'full';
          }),
        });
      }
    }
  }
  fs.rmSync(dir, { recursive: true, force: true });
});
