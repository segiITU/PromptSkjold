import type { PiiSpan } from './message-types';
import { EntityMap } from './entity-map';
import { byteOffsetToStringIndex } from './text-offsets';
import { linkPartialNames, partOfReplacement, type NameLink } from './person-links';
import type { SyntheticLocale } from './language';
import {
  type IdentityVaultData,
  type IdentityRecord,
  type ReplacementMode,
  upsertEntity,
  activeReplacement,
} from './identity-vault';

/** One substitution, as positions (string indices) in the original text. */
export interface Replacement {
  start: number;
  end: number;
  text: string;
}

export interface AnonymizeResult {
  text: string;
  entityMap: EntityMap;
  /** What was put where, for callers that rebuild a document around the new text. */
  replacements: Replacement[];
}

/**
 * Vault-aware anonymisation result. In addition to the rendered text and
 * the conversation EntityMap (kept for backwards compatibility with the
 * de-anon banner), it returns the mutated vault data — the caller is
 * expected to persist it via `saveIdentityVault` — and the list of
 * records that were referenced. The latter is useful for telemetry /
 * "Items used in this paste" UI affordances.
 */
export interface VaultAnonymizeResult extends AnonymizeResult {
  vaultData: IdentityVaultData;
  recordsTouched: IdentityRecord[];
  /** Per replacement (same order): the full name a bare first or last name was linked to, or null. */
  links: Array<NameLink | null>;
}

/**
 * Anonymize text by replacing detected PII spans with typed placeholders.
 *
 * This is the simple, vault-less path retained for backwards compatibility
 * with tests and any caller that does not need cross-session memory.
 * Production code paths should prefer `anonymizeWithVault`.
 *
 * @param originalText - The original text
 * @param spans - Detected PII spans (must not overlap; run merger first)
 * @param existingMap - Optional existing EntityMap to extend (for multi-paste conversations)
 * @returns The anonymized text and the updated entity map
 */
export function anonymize(
  originalText: string,
  spans: PiiSpan[],
  existingMap?: EntityMap
): AnonymizeResult {
  const entityMap = existingMap || new EntityMap();

  if (spans.length === 0) {
    return { text: originalText, entityMap, replacements: [] };
  }

  // Sort spans by start position (should already be sorted from merger)
  const sorted = [...spans].sort((a, b) => a.start - b.start);
  // A bare first or last name of a person named in full here gets that person's placeholder.
  const links = linkPartialNames(sorted);

  let result = '';
  let cursor = 0;
  const replacements: Replacement[] = [];

  for (const [index, span] of sorted.entries()) {
    const start = byteOffsetToStringIndex(originalText, span.start);
    const end = byteOffsetToStringIndex(originalText, span.end);
    // Append text before this span
    result += originalText.slice(cursor, start);
    // Replace span with placeholder
    const link = links.get(index);
    const ph = entityMap.add(link ? { ...span, text: link.full } : span);
    result += ph;
    replacements.push({ start, end, text: ph });
    cursor = end;
  }

  // Append remaining text after last span
  result += originalText.slice(cursor);

  return { text: result, entityMap, replacements };
}

/**
 * Vault-aware anonymisation. Looks up each detected span in the vault
 * (creating a new record on miss) and emits the canonical replacement —
 * either the typed placeholder or a realistic synthetic value, depending
 * on the record's per-record `replacementMode` (with `defaultMode` as
 * fallback).
 *
 * Cross-session/cross-provider consistency is achieved naturally: the
 * vault is shared across all conversations and providers in
 * `chrome.storage.local`, so re-pasting the same identity always yields
 * the same replacement.
 *
 * The returned `entityMap` mirrors the chosen replacements so the
 * de-anonymisation banner can still operate without re-loading the
 * vault, and so the WASM-side merger view remains unaware of the vault.
 *
 * @param originalText — text to anonymise.
 * @param spans — detected PII spans, non-overlapping, sorted or unsorted.
 * @param vaultData — current vault state. Mutated in place; caller saves.
 * @param defaultMode — replacement mode to use for records that don't
 *   have an explicit `replacementMode` (effectively "global default").
 * @param existingMap — conversation-scoped EntityMap to extend.
 */
export function anonymizeWithVault(
  originalText: string,
  spans: PiiSpan[],
  vaultData: IdentityVaultData,
  defaultMode: ReplacementMode,
  existingMap?: EntityMap,
  locale?: SyntheticLocale,
): VaultAnonymizeResult {
  const entityMap = existingMap || new EntityMap();
  const recordsTouched: IdentityRecord[] = [];

  if (spans.length === 0) {
    return { text: originalText, entityMap, vaultData, recordsTouched, replacements: [], links: [] };
  }

  const sorted = [...spans].sort((a, b) => a.start - b.start);
  // A bare first or last name of a person named in full here belongs to that person's record.
  const links = linkPartialNames(sorted);
  let result = '';
  let cursor = 0;
  const replacements: Replacement[] = [];
  const linkList: Array<NameLink | null> = [];

  for (const [index, span] of sorted.entries()) {
    const start = byteOffsetToStringIndex(originalText, span.start);
    const end = byteOffsetToStringIndex(originalText, span.end);

    result += originalText.slice(cursor, start);

    const link = links.get(index);
    linkList.push(link ?? null);
    const { record } = upsertEntity(vaultData, link ? { ...span, text: link.full } : span, Date.now(), defaultMode, locale);
    recordsTouched.push(record);

    const whole = activeReplacement(record, defaultMode);
    const replacement = link ? partOfReplacement(whole, link) : whole;
    if (!link) entityMap.addExternal(replacement, record.originalText);
    // A made-up first or last name on its own leads back to the person's own first or last name.
    else if (replacement !== whole) entityMap.addExternal(replacement, span.text);
    result += replacement;
    replacements.push({ start, end, text: replacement });
    cursor = end;
  }

  result += originalText.slice(cursor);

  return { text: result, entityMap, vaultData, recordsTouched, replacements, links: linkList };
}
