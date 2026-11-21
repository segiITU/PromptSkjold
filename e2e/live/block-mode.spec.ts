import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clickExtensionShadowControl } from './closed-shadow-control';
import { ExtensionHarness } from './harness';

/**
 * "Kun bloker": a paste with personal data is not inserted, a typed message is not sent and a file is not
 * attached. The review shows the findings and offers only closing: no replace, no send or paste unchanged,
 * no made-up values, also not by keyboard. Without findings everything goes through as normal.
 */

const MOCK_PAGE = `<!doctype html><html><body>
<main>
  <form id="f"><textarea id="prompt-textarea" style="width:500px;height:80px"></textarea>
  <button type="submit" data-testid="send-button">Send</button></form>
  <input type="file" id="up">
</main>
<script>
  document.getElementById('f').addEventListener('submit', (e) => {
    e.preventDefault();
    const text = document.getElementById('prompt-textarea').value;
    fetch('/backend-api/conversation', { method: 'POST', body: JSON.stringify({ text }) });
    document.getElementById('prompt-textarea').value = '';
  });
  document.getElementById('prompt-textarea').addEventListener('keydown', (e) => {
    if (e.key === 'Enter' && !e.shiftKey) {
      e.preventDefault();
      document.getElementById('f').requestSubmit();
    }
  });
  document.getElementById('up').addEventListener('change', async (e) => {
    for (const file of e.target.files) {
      await fetch('/backend-api/upload', { method: 'POST', body: await file.text() });
    }
  });
</script></body></html>`;

const PII = 'Skriv til anna.berg@syntetisk-firma.test om sagen.';

let harness: ExtensionHarness;
let sent: string[];
let uploaded: string[];

test.setTimeout(120_000);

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
  await harness.configure({ nerProvider: 'off', enabled: true, imageCheckEnabled: true, protectionMode: 'block' });
});

test.afterAll(async () => {
  await harness.close();
});

test.beforeEach(async () => {
  sent = [];
  uploaded = [];
  const page = harness.page;
  await page.unroute('https://chatgpt.com/**').catch(() => undefined);
  await page.route('https://chatgpt.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/backend-api/conversation') {
      sent.push(route.request().postData() ?? '');
      await route.fulfill({ status: 200, body: '{}' });
      return;
    }
    if (url.pathname === '/backend-api/upload') {
      uploaded.push(route.request().postData() ?? '');
      await route.fulfill({ status: 200, body: '{}' });
      return;
    }
    await route.fulfill({ status: 200, contentType: 'text/html', body: MOCK_PAGE });
  });
  await page.goto('https://chatgpt.com/');
  await page.waitForSelector('#prompt-textarea');
  await page.waitForTimeout(1500);
});

interface CdpNode {
  nodeName?: string;
  attributes?: string[];
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
}

/** Every control in the review a user could reach (buttons, fields, links, anything with a tabindex). */
async function reviewControls(page: Page): Promise<string[]> {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('DOM.enable');
    const { root } = (await client.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
    const { nodeId } = (await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#pg-review-overlay-host' })) as { nodeId: number };
    const { node } = (await client.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })) as { node: CdpNode };
    const found: string[] = [];
    const visit = (n: CdpNode): void => {
      const attrs = n.attributes ?? [];
      const get = (name: string) => {
        const at = attrs.indexOf(name);
        return at >= 0 ? attrs[at + 1] : undefined;
      };
      const tag = (n.nodeName ?? '').toLowerCase();
      const focusable = ['button', 'select', 'input', 'textarea', 'a', 'summary'].includes(tag) || get('tabindex') !== undefined;
      if (focusable && get('disabled') === undefined) found.push(`${tag}#${get('id') ?? ''}.${get('class') ?? ''}`);
      for (const child of n.children ?? []) visit(child);
      for (const shadow of n.shadowRoots ?? []) visit(shadow);
    };
    visit(node);
    return found;
  } finally {
    await client.detach();
  }
}

async function expectOnlyClose(page: Page): Promise<void> {
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(400);
  const controls = await reviewControls(page);
  // the X in the header and the one "Close" button: nothing else to reach, by mouse or keyboard
  expect(controls.sort()).toEqual(['button#.pk-x', 'button#pg-blocked-close.pk-btn pk-btn-primary'].sort());
}

test('a paste with personal data is not inserted', async () => {
  const page = harness.page;
  await page.focus('#prompt-textarea');
  await page.evaluate((text) => {
    const el = document.getElementById('prompt-textarea')!;
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, PII);
  await expectOnlyClose(page);
  await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-blocked-close' });
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(0);
  await page.waitForTimeout(500);
  await expect(page.locator('#prompt-textarea')).toHaveValue('');
  // no "paste the original instead?" question either
  await expect(page.locator('#pg-cancel-decision-host')).toHaveCount(0);
});

test('a typed message with personal data is not sent', async () => {
  const page = harness.page;
  await page.fill('#prompt-textarea', PII);
  await page.press('#prompt-textarea', 'Enter');
  await expectOnlyClose(page);
  // Focus starts on "Close", so Enter (the review's usual confirm key) only closes it
  await page.keyboard.press('Enter');
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(0);
  await page.waitForTimeout(800);
  expect(sent).toEqual([]);
  await expect(page.locator('#prompt-textarea')).toHaveValue(PII);
});

test('a file with personal data is not attached', async () => {
  const page = harness.page;
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'pg-block-'));
  const file = path.join(dir, 'notat.txt');
  fs.writeFileSync(file, PII);
  await page.setInputFiles('#up', file);
  await expectOnlyClose(page);
  await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-blocked-close' });
  await page.waitForTimeout(800);
  expect(uploaded).toEqual([]);
});

test('without findings everything goes through as normal', async () => {
  const page = harness.page;
  await page.fill('#prompt-textarea', 'Hvordan skriver jeg en god indledning?');
  await page.press('#prompt-textarea', 'Enter');
  await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(1);
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(0);
});
