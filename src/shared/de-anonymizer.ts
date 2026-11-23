import { EntityMap } from './entity-map';
import { PLACEHOLDER_REGEX } from './constants';
import type { IdentityVaultData } from './identity-vault';
import {
  findVariantMatches,
  parsePlaceholder,
  type VariantMatch,
} from './placeholder-variants';

/**
 * De-anonymize text by replacing placeholders with their original values.
 *
 * Two passes: first the strict-canonical pass (cheap regex, exact match),
 * then a tolerant variant pass that catches the common LLM-mangling forms
 * (`PERSON 1`, `[person_1]`, dropped brackets, etc.) gated against the
 * entity map's known placeholders. See
 * `docs/prd-placeholder-restoration-robustness.md`.
 *
 * @param text - Text containing placeholders like [PERSON_1], [EMAIL_1]
 * @param entityMap - The entity map containing placeholder → original mappings
 * @returns The de-anonymized text with original values restored
 */
export function deAnonymize(text: string, entityMap: EntityMap): string {
  // Pass 1 — strict canonical. Self-delimiting; no boundary check needed.
  const working = text.replace(PLACEHOLDER_REGEX, (match) => {
    const original = entityMap.getOriginal(match);
    return original !== undefined ? original : match;
  });

  // Pass 2 — mangled placeholders, gated by the known canonical set so
  // arbitrary all-caps tokens are never touched.
  return applyVariantMatches(working, entityMap.entries(), (canonical) =>
    entityMap.getOriginal(canonical),
  );
}

/**
 * Find all placeholders present in a text.
 * Returns an array of placeholder strings found.
 *
 * Strict canonical-only: callers who want a fast canonical-form check
 * still have one. Use `findVariantMatches` from `placeholder-variants`
 * for tolerant matching.
 */
export function findPlaceholders(text: string): string[] {
  const matches: string[] = [];
  let match: RegExpExecArray | null;
  const regex = new RegExp(PLACEHOLDER_REGEX.source, 'g');
  while ((match = regex.exec(text)) !== null) {
    matches.push(match[0]);
  }
  return matches;
}

/**
 * Check if a text contains any placeholders.
 *
 * Strict canonical-only — see `findPlaceholders`.
 */
export function hasPlaceholders(text: string): boolean {
  const regex = new RegExp(PLACEHOLDER_REGEX.source);
  return regex.test(text);
}

/** Internal: apply a set of variant matches as substitutions in
 *  apply-safe (left-to-right, non-overlapping) order. */
function applyVariantMatches(
  text: string,
  knownEntries: Iterable<readonly [string, string] | [string, string]>,
  resolveOriginal: (canonical: string) => string | undefined,
): string {
  const knownPlaceholders: string[] = [];
  for (const entry of knownEntries) {
    const key = entry[0];
    if (parsePlaceholder(key)) knownPlaceholders.push(key);
  }
  if (knownPlaceholders.length === 0) return text;

  const matches = findVariantMatches(text, knownPlaceholders);
  if (matches.length === 0) return text;

  let result = '';
  let cursor = 0;
  for (const match of matches) {
    const original = resolveOriginal(match.canonical);
    if (original === undefined) continue;
    result += text.slice(cursor, match.start);
    result += original;
    cursor = match.end;
  }
  result += text.slice(cursor);
  return result;
}

/**
 * Vault-aware de-anonymisation. Reverses placeholders ([PERSON_1]) back to
 * the original text the user pasted.
 *
 * Pass order:
 *   1. Strict canonical placeholder substitution.
 *   2. Mangled-placeholder pass (variant matcher gated by the known set).
 */
export function deAnonymizeWithVault(
  text: string,
  vaultData: IdentityVaultData,
): string {
  // Pass 1 — strict canonical placeholder substitution.
  let working = text.replace(PLACEHOLDER_REGEX, (match) => {
    const record = vaultData.records.find((r) => r.placeholder === match);
    return record ? record.originalText : match;
  });

  // Pass 2 — mangled-placeholder substitution.
  working = applyVariantMatches(
    working,
    vaultData.records.map((r) => [r.placeholder, r.originalText] as const),
    (canonical) =>
      vaultData.records.find((r) => r.placeholder === canonical)?.originalText,
  );

  return working;
}

/** Returns true when the text contains any reversible placeholder from the
 *  vault. Used by the response observer to decide whether to attach the
 *  de-anon banner. Tolerant of mangled placeholder forms — see
 *  `placeholder-variants`. */
export function hasReversibleContent(
  text: string,
  vaultData: IdentityVaultData,
): boolean {
  const knownPlaceholders = vaultData.records.map((r) => r.placeholder);
  return findVariantMatches(text, knownPlaceholders).length > 0;
}

/** Re-export for callers that want direct access to the variant matcher
 *  (used by the de-anon banner). */
export { findVariantMatches };
export type { VariantMatch };
