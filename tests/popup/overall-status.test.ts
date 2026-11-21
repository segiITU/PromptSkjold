import { overallStatus } from '../../src/popup/overall-status';
import { __resetLanguageForTests } from '../../src/shared/i18n/core';
import type { StatusPill } from '../../src/popup/popup-model.svelte';

const ok = (label: string): StatusPill => ({ label, tone: 'ok' });
const muted = (label: string): StatusPill => ({ label, tone: 'muted' });
const danger = (label: string): StatusPill => ({ label, tone: 'danger' });

describe('the one status line in the popup', () => {
  beforeEach(() => __resetLanguageForTests('da'));

  test('everything ready: one green "PromptSkjold er klar", with the parts as details', () => {
    const status = overallStatus({ enabled: true, ner: ok('Klar: da-pii-mini'), wasm: ok('Indlæst') });
    expect(status).toEqual({
      tone: 'ok',
      label: 'PromptSkjold er klar',
      details: ['Tjek: til', 'Lokal AI: Klar: da-pii-mini', 'Mønstre: Indlæst'],
    });
  });

  test('English', () => {
    __resetLanguageForTests('en');
    expect(overallStatus({ enabled: true, ner: ok('Ready'), wasm: ok('Loaded') }).label).toBe('PromptSkjold is ready');
  });

  test('the most important problem wins, in this order: checks off, patterns failed, Local AI failed, loading, pattern-only', () => {
    expect(overallStatus({ enabled: false, ner: danger('Fejlede'), wasm: danger('Ikke indlæst') })).toEqual(
      expect.objectContaining({ tone: 'muted', label: 'Tjek: fra' }),
    );
    expect(overallStatus({ enabled: true, ner: danger('Fejlede'), wasm: danger('Ikke indlæst') })).toEqual(
      expect.objectContaining({ tone: 'danger', label: 'Mønstre: Ikke indlæst' }),
    );
    expect(overallStatus({ enabled: true, ner: danger('Fejlede'), wasm: muted('Henter …') })).toEqual(
      expect.objectContaining({ tone: 'danger', label: 'Lokal AI: Fejlede' }),
    );
    expect(overallStatus({ enabled: true, ner: muted('Henter …'), wasm: muted('Henter …') })).toEqual(
      expect.objectContaining({ tone: 'muted', label: 'Mønstre: Henter …' }),
    );
    expect(overallStatus({ enabled: true, ner: muted('Henter …'), wasm: ok('Indlæst') })).toEqual(
      expect.objectContaining({ tone: 'muted', label: 'Lokal AI: Henter …' }),
    );
    expect(overallStatus({ enabled: true, ner: muted('fra'), wasm: ok('Indlæst') })).toEqual(
      expect.objectContaining({ tone: 'muted', label: 'Lokal AI: fra' }),
    );
  });

  test('details always list all three parts', () => {
    const status = overallStatus({ enabled: true, ner: muted('fra'), wasm: ok('Indlæst') });
    expect(status.details).toEqual(['Tjek: til', 'Lokal AI: fra', 'Mønstre: Indlæst']);
  });
});
