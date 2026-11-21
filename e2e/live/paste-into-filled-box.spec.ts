import path from 'node:path';
import { expect, test, type Page } from '@playwright/test';
import { clickExtensionShadowControl } from './closed-shadow-control';
import { clickOverlayElement } from './overlay-click';
import { ExtensionHarness } from './harness';

/**
 * Regression: pasting text with personal data into a message box that already holds text, marking a word
 * in the review and confirming "Erstat og indsæt" must insert the replaced text at the original caret and
 * leave the earlier text as it was. Rich editors (ProseMirror on ChatGPT and Claude, Quill on Gemini)
 * rebuild their DOM when the selection leaves them, which used to move the saved caret to the start of the
 * box; the mocks below do the same.
 */

const PII = 'Skriv til anna.berg@syntetisk-firma.test om sagen fra Hillerød.';
const REBUILD_ON_OUTSIDE_SELECTION = `<script>
  const ed = document.querySelector('[contenteditable="true"]');
  document.addEventListener('selectionchange', () => {
    const s = getSelection();
    if (s.rangeCount && !ed.contains(s.anchorNode)) ed.innerHTML = ed.innerHTML;
  });
</script>`;
const editor = (attrs: string) =>
  `<div ${attrs} contenteditable="true" style="width:600px;min-height:80px;border:1px solid #999"><p>Tidligere tekst.</p></div>`;

const SITES = [
  { name: 'ChatGPT textarea', url: 'https://chatgpt.com/', sel: '#prompt-textarea', html: '<textarea id="prompt-textarea" style="width:600px;height:100px">Tidligere tekst. </textarea>', before: 'Tidligere tekst. ' },
  { name: 'ChatGPT ProseMirror', url: 'https://chatgpt.com/', sel: '#prompt-textarea', html: editor('id="prompt-textarea" class="ProseMirror"') + REBUILD_ON_OUTSIDE_SELECTION, before: 'Tidligere tekst.' },
  { name: 'Claude', url: 'https://claude.ai/new', sel: '[contenteditable="true"]', html: `<fieldset>${editor('role="textbox" class="ProseMirror"')}</fieldset>` + REBUILD_ON_OUTSIDE_SELECTION, before: 'Tidligere tekst.' },
  { name: 'Gemini Quill', url: 'https://gemini.google.com/app', sel: '.ql-editor', html: `<rich-textarea>${editor('class="ql-editor" role="textbox"')}</rich-textarea>` + REBUILD_ON_OUTSIDE_SELECTION, before: 'Tidligere tekst.' },
];

let harness: ExtensionHarness;

test.setTimeout(120_000);

test.beforeAll(async () => {
  harness = await ExtensionHarness.launch({
    buildDir: path.resolve('dist'),
    headless: true,
    viewport: { width: 1280, height: 800 },
    locale: 'da-DK',
    timezoneId: 'Europe/Copenhagen',
    deepDiagnostics: false,
    recordTrace: false,
  });
  await harness.configure({ nerProvider: 'off', enabled: true, defaultReplacementMode: 'placeholder', identityVaultEnabled: false });
});

test.afterAll(async () => {
  await harness.close();
});

async function originalPaneBox(page: Page): Promise<number[]> {
  const client = await page.context().newCDPSession(page);
  try {
    await client.send('DOM.enable');
    const { root } = (await client.send('DOM.getDocument', { depth: 0 })) as { root: { nodeId: number } };
    const { nodeId } = (await client.send('DOM.querySelector', { nodeId: root.nodeId, selector: '#pg-review-overlay-host' })) as { nodeId: number };
    const { node } = (await client.send('DOM.describeNode', { nodeId, depth: -1, pierce: true })) as { node: any };
    let hit: any = null;
    const visit = (n: any): void => {
      const attrs: string[] = n.attributes ?? [];
      const at = attrs.indexOf('class');
      if (!hit && at >= 0 && attrs[at + 1].split(/\s+/).includes('pg-original-text')) hit = n;
      for (const child of n.children ?? []) visit(child);
      for (const shadow of n.shadowRoots ?? []) visit(shadow);
    };
    visit(node);
    const { model } = (await client.send('DOM.getBoxModel', { backendNodeId: hit.backendNodeId })) as { model: { border: number[] } };
    return model.border;
  } finally {
    await client.detach();
  }
}

async function run(site: (typeof SITES)[number], mark: boolean): Promise<string> {
  const page = harness.page;
  const origin = new URL(site.url).origin;
  await page.unroute(`${origin}/**`).catch(() => undefined);
  await page.route(`${origin}/**`, (route) => route.fulfill({ status: 200, contentType: 'text/html', body: `<!doctype html><html><body><main>${site.html}</main></body></html>` }));
  await page.goto(site.url);
  await page.waitForSelector(site.sel);
  await page.waitForTimeout(1500);
  await page.click(site.sel);
  // caret at the end of the earlier text
  await page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    if (el instanceof HTMLTextAreaElement) return el.setSelectionRange(el.value.length, el.value.length);
    const range = document.createRange();
    range.selectNodeContents(el);
    range.collapse(false);
    getSelection()!.removeAllRanges();
    getSelection()!.addRange(range);
  }, site.sel);
  await page.evaluate(({ text, sel }) => {
    const el = document.querySelector(sel)!;
    const dt = new DataTransfer();
    dt.setData('text/plain', text);
    el.dispatchEvent(new ClipboardEvent('paste', { clipboardData: dt, bubbles: true, cancelable: true }));
  }, { text: PII, sel: site.sel });
  await expect(page.locator('#pg-review-overlay-host')).toHaveCount(1, { timeout: 15_000 });
  await page.waitForTimeout(1600);
  if (mark) {
    // Select the first word of the pasted text in the review and add it with "Marker som personoplysning".
    const pane = await originalPaneBox(page);
    await page.mouse.dblclick(pane[0] + 15, pane[1] + 14);
    await page.waitForTimeout(400);
    await clickOverlayElement(page, 'pk-btn-sm', 1);
    await page.waitForTimeout(300);
  }
  await clickExtensionShadowControl(page, '#pg-review-overlay-host', { id: 'pg-confirm-btn' });
  await page.waitForTimeout(800);
  return page.evaluate((sel) => {
    const el = document.querySelector(sel) as HTMLElement;
    return el instanceof HTMLTextAreaElement ? el.value : el.textContent ?? '';
  }, site.sel);
}

for (const site of SITES) {
  test(`${site.name}: marked and replaced text lands after the earlier text`, async () => {
    const value = await run(site, true);
    expect(value).toBe(`${site.before}[ADDRESS_1] til [EMAIL_1] om sagen fra Hillerød.`);
  });
}

test('without a manual mark it lands there too', async () => {
  const value = await run(SITES[1], false);
  expect(value).toBe('Tidligere tekst.Skriv til [EMAIL_1] om sagen fra Hillerød.');
});
