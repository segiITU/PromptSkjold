import { isOwnOptionsUrl } from '../../src/background/options-url';
import {
  createVaultOperationExecutor,
  handleVaultMessage,
  isExtensionPageSender,
} from '../../src/background/vault-operations';
import {
  VAULT_RETENTION_MS,
  dropExpiredRecords,
  emptyVaultData,
  upsertEntity,
  type IdentityVaultData,
} from '../../src/shared/identity-vault';
import type { PiiSpan } from '../../src/shared/message-types';

const span = (text: string): PiiSpan => ({
  start: 0, end: new TextEncoder().encode(text).length, text, entity_type: 'PERSON', source: 'manual', score: 1,
});

const NOW = 1_800_000_000_000;

function vaultWith(entries: Array<{ text: string; age: number; pinned?: boolean }>): IdentityVaultData {
  const vault = emptyVaultData();
  for (const entry of entries) {
    const { record } = upsertEntity(vault, span(entry.text), NOW - entry.age);
    record.pinned = entry.pinned ?? false;
  }
  return vault;
}

describe('vault retention', () => {
  test('unpinned entries last used longer ago than the retention time are removed', () => {
    const vault = vaultWith([
      { text: 'Old Name', age: VAULT_RETENTION_MS + 1000 },
      { text: 'Recent Name', age: 1000 },
      { text: 'Pinned Old', age: VAULT_RETENTION_MS * 3, pinned: true },
    ]);
    expect(dropExpiredRecords(vault, NOW)).toBe(1);
    expect(vault.records.map((r) => r.originalText)).toEqual(['Recent Name', 'Pinned Old']);
  });

  test('a removed entry does not give its placeholder number to the next value', async () => {
    let stored = vaultWith([{ text: 'Old Name', age: VAULT_RETENTION_MS + 1000 }]);
    // The stored record is older than "now" on the real clock too.
    stored.records[0].lastSeenAt = Date.now() - VAULT_RETENTION_MS - 1000;
    const execute = createVaultOperationExecutor(
      async () => structuredClone(stored),
      async (next) => { stored = structuredClone(next); },
    );
    const result = await execute({ kind: 'anonymize', text: 'New Name', spans: [span('New Name')], mode: 'placeholder', locale: 'en' });
    expect(result.text).toBe('[PERSON_2]');
    expect(stored.records.map((r) => r.originalText)).toEqual(['New Name']);
  });
});

describe('who may change the vault', () => {
  const extensionId = 'test-extension-id';
  const contentScript = { id: extensionId, url: 'https://chatgpt.com/c/1', tab: { id: 7 } } as chrome.runtime.MessageSender;
  const optionsPage = { id: extensionId, url: 'chrome-extension://test/options/options.html', tab: { id: 8 } } as chrome.runtime.MessageSender;
  const popup = { id: extensionId, url: 'chrome-extension://test/popup/popup.html' } as chrome.runtime.MessageSender;

  beforeEach(() => {
    (chrome.runtime as unknown as { id: string }).id = extensionId;
    (chrome.storage.local.get as jest.Mock).mockResolvedValue({});
  });

  test('extension pages are told apart from content scripts by the address the browser reports', () => {
    expect(isExtensionPageSender(optionsPage)).toBe(true);
    expect(isExtensionPageSender(popup)).toBe(true);
    expect(isExtensionPageSender(contentScript)).toBe(false);
    expect(isExtensionPageSender({ id: 'another-extension', url: 'chrome-extension://test/options/options.html' })).toBe(false);
  });

  test.each(['delete', 'clear-unpinned', 'import', 'update'] as const)('a content script may not %s', (kind) => {
    const respond = jest.fn();
    const claimed = handleVaultMessage({ type: 'VAULT_OPERATION', payload: { kind, id: 'x', data: {}, patch: {} } }, contentScript, respond);
    expect(claimed).toBe(true);
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ type: 'VAULT_ERROR' }));
  });

  test('a content script may ask for new replacements', async () => {
    const respond = jest.fn();
    handleVaultMessage(
      { type: 'VAULT_OPERATION', payload: { kind: 'anonymize', text: 'Alice', spans: [span('Alice')], mode: 'placeholder', locale: 'en' } },
      contentScript,
      respond,
    );
    for (let i = 0; i < 20 && respond.mock.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ type: 'VAULT_RESULT' }));
  });

  test('the options page may clear the vault', async () => {
    const respond = jest.fn();
    handleVaultMessage({ type: 'VAULT_OPERATION', payload: { kind: 'clear-unpinned' } }, optionsPage, respond);
    for (let i = 0; i < 20 && respond.mock.calls.length === 0; i++) await new Promise((resolve) => setTimeout(resolve, 5));
    expect(respond).toHaveBeenCalledWith(expect.objectContaining({ type: 'VAULT_RESULT' }));
  });
});

describe('isOwnOptionsUrl', () => {
  test('only the options page of this extension is accepted', () => {
    expect(isOwnOptionsUrl('chrome-extension://test/options/options.html')).toBe(true);
    expect(isOwnOptionsUrl('chrome-extension://test/options/options.html?allowlist=Peter')).toBe(true);
    expect(isOwnOptionsUrl('chrome-extension://test/options/options.html#vault-section')).toBe(true);
    expect(isOwnOptionsUrl('https://evil.example/')).toBe(false);
    expect(isOwnOptionsUrl('chrome-extension://test/options/options.html.evil.example/')).toBe(false);
    expect(isOwnOptionsUrl('chrome-extension://other/options/options.html')).toBe(false);
    expect(isOwnOptionsUrl('javascript:alert(1)')).toBe(false);
    expect(isOwnOptionsUrl(undefined)).toBe(false);
  });
});
