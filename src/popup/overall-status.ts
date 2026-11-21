/**
 * The popup's single status line: "PromptSkjold er klar" with a green light when the check is on, the
 * pattern rules are loaded and Local AI is ready; otherwise the most important problem, in its own words and
 * colour. The three parts stay available as details.
 *
 * Order of importance: checks switched off, pattern rules not loaded (nothing is checked), Local AI failed,
 * something still loading, Local AI off or unavailable (pattern-only).
 */
import { t } from '../shared/i18n/core';
import type { StatusPill, StatusTone } from './popup-model.svelte';

export interface OverallStatus {
  tone: StatusTone;
  label: string;
  details: string[];
}

export function overallStatus(input: { enabled: boolean; ner: StatusPill; wasm: StatusPill }): OverallStatus {
  const { enabled, ner, wasm } = input;
  const protection = `${t('st.protection')}: ${enabled ? t('st.on') : t('st.off')}`;
  const localAi = `${t('st.localAi')}: ${ner.label}`;
  const engine = `${t('st.engine')}: ${wasm.label}`;
  const details = [protection, localAi, engine];

  if (!enabled) return { tone: 'muted', label: protection, details };
  if (wasm.tone === 'danger') return { tone: 'danger', label: engine, details };
  if (ner.tone === 'danger') return { tone: 'danger', label: localAi, details };
  if (wasm.tone !== 'ok') return { tone: wasm.tone, label: engine, details };
  if (ner.tone !== 'ok') return { tone: ner.tone, label: localAi, details };
  return { tone: 'ok', label: t('st.ready.all'), details };
}
