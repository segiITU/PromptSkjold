import path from 'node:path';
import { expect, test } from '@playwright/test';
import { ExtensionHarness } from './harness';

/**
 * CVR numbers through the built extension: with the "CVR-numre" switch on, any eight digits right after a CVR
 * keyword are found (no check digit required); with it off, nothing changes. Pattern rules only, so the
 * result does not depend on the model.
 */

const INPUTS: Array<[string, string]> = [
  ['cvr. 34859284', '34859284'],
  ['cvr er 48295748', '48295748'],
  ['CVR: 34 85 92 84', '34 85 92 84'],
  ['CVR-nr. 34859284', '34859284'],
  ['cvr nr 34859284', '34859284'],
  ['CVR-nummer 34859284', '34859284'],
  ['virksomhedsnummer 34859284', '34859284'],
  ['SE-nr. 34859284', '34859284'],
];

let harness: ExtensionHarness;

test.setTimeout(120_000);

test.beforeAll(async () => {
  harness = await ExtensionHarness.launch({
    buildDir: path.resolve('dist'),
    headless: true,
    viewport: { width: 420, height: 600 },
    locale: 'da-DK',
    timezoneId: 'Europe/Copenhagen',
    deepDiagnostics: false,
    recordTrace: false,
  });
});

test.afterAll(async () => {
  await harness.close();
});

async function findings(text: string): Promise<Array<[string, string]>> {
  const page = await harness.context.newPage();
  try {
    await page.goto(`chrome-extension://${harness.extensionId}/popup/popup.html`);
    const result = await page.evaluate(async (value) => {
      const response = (await chrome.runtime.sendMessage({
        type: 'DETECT_PII',
        payload: { text: value, requestId: `cvr_${Math.random()}` },
      })) as { payload?: { spans?: Array<{ entity_type: string; text: string }> } };
      return (response?.payload?.spans ?? []).map((span) => [span.entity_type, span.text] as [string, string]);
    }, text);
    return result;
  } finally {
    await page.close();
  }
}

async function setCvr(on: boolean): Promise<void> {
  await harness.serviceWorker.evaluate(async (value) => {
    const stored = (await chrome.storage.local.get('pg_settings')).pg_settings ?? {};
    await chrome.storage.local.set({ pg_settings: { ...stored, nerProvider: 'off', groupsEnabled: { ...stored.groupsEnabled, Company: value } } });
  }, on);
  await harness.configure({ enabled: true });
}

test('with the switch on, every keyword form finds the number', async () => {
  await setCvr(true);
  for (const [text, number] of INPUTS) {
    expect(await findings(text), text).toEqual([['CVR', number]]);
  }
  expect(await findings('Ordrenummer 34859284')).toEqual([]);
});

test('with the switch off, none of them is found', async () => {
  await setCvr(false);
  for (const [text] of INPUTS) {
    expect((await findings(text)).filter(([type]) => type === 'CVR'), text).toEqual([]);
  }
});
