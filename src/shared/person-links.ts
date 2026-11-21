import type { EntityType } from './message-types';

/**
 * One person, one stand-in. A text that names "Sebastian Gilson" and later just "Sebastian" or "Gilson" is
 * about one person, so the bare name gets the same placeholder ([PERSON_1]) or the matching part of the same
 * made-up name ("Mads Askelvig" ... "Mads").
 *
 * Deliberately narrow, to avoid tying two people together:
 * - only within the spans of one text (the full name must be in the same text);
 * - the bare mention is one word that equals a word of the full name exactly (case-sensitive);
 * - a word shared by two different full names ("Anna" in "Anna Berg" and "Anna Holm") links to neither;
 * - particles ("van", "der", "í") and initials ("P.") are never linked on their own.
 *
 * No DOM, no storage, no `chrome.*` access.
 */
export interface NameLink {
  /** The full name, as written in the text. */
  full: string;
  /** Which word of the full name the bare mention is. */
  tokenIndex: number;
  tokenCount: number;
}

type NameSpan = { text: string; entity_type: EntityType | string };

export function nameTokens(name: string): string[] {
  return name.trim().split(/\s+/u).filter(Boolean);
}

/** A word that can stand for the person on its own: a capitalised word (or a word of an all-lowercase name), not an initial. */
function linkableToken(token: string, siblings: string[]): boolean {
  if (/^\p{L}\.?$/u.test(token) || token.endsWith('.')) return false;
  if (token.length < 2) return false;
  const capitalisedName = siblings.some((other) => /^\p{Lu}/u.test(other));
  // In a capitalised name a lowercase word is a particle ("van der", "í", "de").
  if (capitalisedName && !/^\p{Lu}/u.test(token)) return false;
  return /^[\p{L}'’-]+$/u.test(token);
}

/** For each bare PERSON mention (by index in `spans`) that names one full name of the same spans, the link. */
export function linkPartialNames(spans: readonly NameSpan[]): Map<number, NameLink> {
  // word -> the distinct full names it occurs in, with its position
  const owners = new Map<string, Map<string, { tokenIndex: number; tokenCount: number }>>();
  for (const span of spans) {
    if (span.entity_type !== 'PERSON') continue;
    const tokens = nameTokens(span.text);
    if (tokens.length < 2) continue;
    tokens.forEach((token, tokenIndex) => {
      if (!linkableToken(token, tokens)) return;
      let byFull = owners.get(token);
      if (!byFull) owners.set(token, (byFull = new Map()));
      if (!byFull.has(span.text)) byFull.set(span.text, { tokenIndex, tokenCount: tokens.length });
    });
  }

  const links = new Map<number, NameLink>();
  spans.forEach((span, index) => {
    if (span.entity_type !== 'PERSON') return;
    const tokens = nameTokens(span.text);
    if (tokens.length !== 1 || tokens[0] !== span.text) return;
    const byFull = owners.get(span.text);
    if (!byFull || byFull.size !== 1) return;
    const [[full, at]] = [...byFull.entries()];
    links.set(index, { full, ...at });
  });
  return links;
}

/** The part of a full name's replacement that stands for the bare mention. */
export function partOfReplacement(replacement: string, link: NameLink): string {
  // A placeholder names the whole person: the bare mention gets the same one.
  if (/^\[[A-Z_]+_\d+\]$/.test(replacement)) return replacement;
  const words = nameTokens(replacement);
  if (words.length <= 1) return replacement;
  if (link.tokenIndex === 0) return words[0];
  if (link.tokenIndex === link.tokenCount - 1) return words[words.length - 1];
  return words.length === link.tokenCount ? words[link.tokenIndex] : words[words.length - 1];
}
