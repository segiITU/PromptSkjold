import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test } from '@playwright/test';
import { clickExtensionShadowControl } from './closed-shadow-control';
import { ExtensionHarness } from './harness';

/**
 * Stand-ins put into an attached file are not offered for reveal: a reply that quotes only those gets no
 * "Vis originaler" banner, and a reply that quotes both kinds reveals (and copies) only the pasted ones.
 */

const EMAIL = 'anna.berg@syntetisk-firma.test';
const CPR = '140692-1234';

const MOCK_PAGE = `<!doctype html><html><body><main>
  <textarea id="prompt-textarea" style="width:500px;height:80px"></textarea>
  <input type="file" id="up">
  <div id="thread"></div>
</main><script>
  document.getElementById('up').addEventListener('change', async (e) => {
    for (const file of e.target.files) window.uploaded = await file.text();
  });
  window.reply = (text) => {
    const turn = document.createElement('div');
    turn.setAttribute('data-message-author-role', 'assistant');
    turn.textContent = text;
    document.getElementById('thread').appendChild(turn);
  };
</script></body></html>`;

let harness: ExtensionHarness;

test.setTimeout(120_000);

for (const identityVaultEnabled of [true, false]) {
  test.describe(`with cross-session memory ${identityVaultEnabled ? 'on' : 'off'}`, () => {
    test.beforeAll(async () => {
      harness = await ExtensionHarness.launch({
        buildDir: path.resolve('dist'),
        headless: true,
        viewport: { width: 1200, height: 800 },
        locale: 'en-US',
        timezoneId: 'Europe/Copenhagen',
        deepDiagnostics: false,
        recordTrace: false,
      });
      await harness.configure({
        enabled: true,
        nerProvider: 'off',
        imageCheckEnabled: true,
        identityVaultEnabled,
        clipboardInterceptEnabled: true,
        defaultReplacementMode: 'placeholder',
      });
    });

    test.afterAll(async () => {
      await harness?.close();
    });

    test('a reply with only a file stand-in gets no banner; with both, only the pasted one is revealed', async () => {
      const page = harness.page;
      await page.route('https://chatgpt.com/**', (route) =>
        route.fulfill({ status: 200, contentType: 'text/html', body: MOCK_PAGE }),
      );
      await page.goto('https://chatgpt.com/');
      await page.waitForSelector('#prompt-textarea');
      await page.waitForTimeout(1500);

      // 1. Paste text with an e-mail address and replace it.
      await page.focus('#prompt-textarea');
      await page.evaluate((text) => {
        const el = document.getElementById('prompt-textarea')!;
        const dt = new DataTransfer();
        dt.setData('text/plain', text);
        el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
      }, `Skriv til ${EMAIL} i dag.`);
      await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 15_000 });
      await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-confirm-btn' });
      await expect(page.locator('#prompt-textarea')).toHaveValue(/\[EMAIL_1\]/);

      // 2. Attach a text file with a CPR number and replace it.
      const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-stand-ins-'));
      const file = path.join(dir, 'notat.txt');
      fs.writeFileSync(file, `Sagen gælder CPR ${CPR}.`);
      await page.setInputFiles('#up', file);
      await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 15_000 });
      await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-confirm-btn' });
      await expect.poll(() => page.evaluate(() => (window as unknown as { uploaded?: string }).uploaded ?? '')).toContain('[CPR_1]');

      // 3. A reply that only quotes the file's stand-in: no banner.
      await page.evaluate(() => (window as unknown as { reply: (t: string) => void }).reply('Jeg har læst sagen om [CPR_1].'));
      await page.waitForTimeout(1500);
      await expect(page.locator('.pg-deanon-host')).toHaveCount(0);

      // 4. A reply that quotes both: a banner, and copying reveals only the pasted one.
      await page.evaluate(() => (window as unknown as { reply: (t: string) => void }).reply('Jeg skriver til [EMAIL_1] om [CPR_1].'));
      await expect(page.locator('.pg-deanon-host')).toHaveCount(1, { timeout: 10_000 });
      await clickExtensionShadowControl(page, '.pg-deanon-host', { id: 'pg-copy-btn' });
      await expect
        .poll(() => page.evaluate(() => navigator.clipboard.readText()))
        .toBe(`Jeg skriver til ${EMAIL} om [CPR_1].`);

      // 5. After a reload the file's stand-in is still not revealed.
      await page.reload();
      await page.waitForSelector('#prompt-textarea');
      await page.evaluate(() => (window as unknown as { reply: (t: string) => void }).reply('Igen: [CPR_1].'));
      await page.waitForTimeout(1500);
      await expect(page.locator('.pg-deanon-host')).toHaveCount(0);
    });
  });
}
