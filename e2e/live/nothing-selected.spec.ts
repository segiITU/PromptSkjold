import fs from 'node:fs';
import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clickOverlayElement } from './overlay-click';
import { ExtensionHarness } from './harness';

/**
 * Nothing set to be replaced: the review's "Erstat og indsæt" button is off (disabled, with a line saying why),
 * Enter does not confirm, and neither the pasted nor the typed original gets through that way. "Indsæt uændret"
 * still works, and setting a finding back to Erstat turns the button on again.
 */

const MOCK_PAGE = `<!doctype html><html><body>
<main>
  <form id="f"><textarea id="prompt-textarea" style="width:500px;height:80px"></textarea>
  <button type="submit" data-testid="send-button">Send</button></form>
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
</script></body></html>`;

const PII = 'Skriv til anna.berg@syntetisk-firma.test om sagen.';
const SHOT_DIR = process.env.PG_SHOT_DIR;

let harness: ExtensionHarness;
let sent: string[];

test.setTimeout(120_000);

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
  await harness.configure({ nerProvider: 'off', enabled: true });
});

test.afterAll(async () => {
  await harness.close();
});

test.beforeEach(async () => {
  sent = [];
  const page = harness.page;
  await page.unroute('https://chatgpt.com/**').catch(() => undefined);
  await page.route('https://chatgpt.com/**', async (route) => {
    const url = new URL(route.request().url());
    if (url.pathname === '/backend-api/conversation') {
      sent.push(route.request().postData() ?? '');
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
  nodeId?: number;
  nodeName?: string;
  attributes?: string[];
  children?: CdpNode[];
  shadowRoots?: CdpNode[];
}

/** The attributes of the review's element with this id (the review lives in a closed shadow root). */
async function reviewElement(page: Page, id: string): Promise<Record<string, string> | null> {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('DOM.enable');
    const { root } = (await client.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
    const { nodeId } = (await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#pg-review-overlay-host' })) as { nodeId: number };
    if (!nodeId) return null;
    const { node } = (await client.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })) as { node: CdpNode };
    let found: Record<string, string> | null = null;
    const visit = (n: CdpNode): void => {
      const attrs = n.attributes ?? [];
      const map: Record<string, string> = {};
      for (let i = 0; i + 1 < attrs.length; i += 2) map[attrs[i]] = attrs[i + 1];
      if (map.id === id) found = map;
      for (const child of n.children ?? []) visit(child);
      for (const shadow of n.shadowRoots ?? []) visit(shadow);
    };
    visit(node);
    return found;
  } finally {
    await client.detach();
  }
}

async function openTypedReview(page: Page): Promise<void> {
  await page.fill('#prompt-textarea', PII);
  await page.press('#prompt-textarea', 'Enter');
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(600);
}

test('with nothing set to be replaced, the confirm button is off and Enter does nothing', async () => {
  const page = harness.page;
  await openTypedReview(page);
  expect(await reviewElement(page, 'pg-confirm-btn')).not.toHaveProperty('disabled');

  await clickOverlayElement(page, 'pk-mk'); // sets the only finding to "Behold"
  await expect.poll(async () => (await reviewElement(page, 'pg-confirm-btn'))?.['aria-disabled']).toBe('true');
  const button = await reviewElement(page, 'pg-confirm-btn');
  expect(button).toHaveProperty('disabled');
  expect(await reviewElement(page, 'pg-nothing-selected')).not.toBeNull();

  if (SHOT_DIR) {
    fs.mkdirSync(SHOT_DIR, { recursive: true });
    await page.screenshot({ path: path.join(SHOT_DIR, 'nothing-selected-da.png') });
  }

  await page.keyboard.press('Enter');
  await page.waitForTimeout(800);
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1);
  expect(sent).toEqual([]);
  await expect(page.locator('#prompt-textarea')).toHaveValue(PII);

  // setting the finding back to "Erstat" turns the button on again
  await clickOverlayElement(page, 'pk-mk');
  await expect.poll(async () => (await reviewElement(page, 'pg-confirm-btn'))?.['aria-disabled']).not.toBe('true');
  expect(await reviewElement(page, 'pg-confirm-btn')).not.toHaveProperty('disabled');
  expect(await reviewElement(page, 'pg-nothing-selected')).toBeNull();
});

test('"Indsæt uændret" leaves the unchanged message for the user to send when nothing is set to be replaced', async () => {
  const page = harness.page;
  await openTypedReview(page);
  await clickOverlayElement(page, 'pk-mk');
  await expect.poll(async () => (await reviewElement(page, 'pg-confirm-btn'))?.['aria-disabled']).toBe('true');
  await clickOverlayElement(page, 'pk-btn-outline');
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(0);
  await page.waitForTimeout(500);
  expect(sent).toEqual([]);
  await page.press('#prompt-textarea', 'Enter');
  await expect.poll(() => sent.length, { timeout: 10_000 }).toBe(1);
  expect(sent[0]).toContain('anna.berg@syntetisk-firma.test');
});
