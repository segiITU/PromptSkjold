/**
 * Span arithmetic for resizing a finding in the text review: dragging one of its edges, or moving an edge with
 * the keyboard. Positions are string indices into the reviewed text.
 *
 * Rules:
 * - an edge snaps to whole words by default; `precise` (Alt held while dragging) gives single characters;
 * - a word is a run of non-space characters without the punctuation around it ("Gilson," is "Gilson"), so an
 *   e-mail address or a hyphenated name stays one word;
 * - a span never becomes empty or only spaces, and leading or trailing spaces are trimmed off;
 * - a span stops at its neighbours (it never overlaps or swallows another finding) and stays inside the text.
 *
 * No DOM, no stores.
 */
export interface Range {
  start: number;
  end: number;
}

export type Edge = 'start' | 'end';

const LEADING_PUNCT = /^[("'«“[{]+/u;
const TRAILING_PUNCT = /[,;:!?.)\]}"'»”]+$/u;

/** The words of the text, as ranges. */
export function words(text: string): Range[] {
  const out: Range[] = [];
  for (const match of text.matchAll(/\S+/gu)) {
    let start = match.index ?? 0;
    let end = start + match[0].length;
    const lead = LEADING_PUNCT.exec(match[0])?.[0].length ?? 0;
    const trail = TRAILING_PUNCT.exec(match[0].slice(lead))?.[0].length ?? 0;
    start += lead;
    end -= trail;
    if (end > start) out.push({ start, end });
  }
  return out;
}

/** How far the span at `index` may reach without touching another finding. */
function limits(text: string, spans: readonly Range[], index: number): Range {
  const own = spans[index];
  let lo = 0;
  let hi = text.length;
  spans.forEach((other, i) => {
    if (i === index) return;
    if (other.end <= own.start) lo = Math.max(lo, other.end);
    else if (other.start >= own.end) hi = Math.min(hi, other.start);
  });
  return { start: lo, end: hi };
}

function trimmed(text: string, range: Range): Range | null {
  let { start, end } = range;
  while (start < end && /\s/u.test(text[start])) start++;
  while (end > start && /\s/u.test(text[end - 1])) end--;
  return end > start ? { start, end } : null;
}

function clamp(value: number, lo: number, hi: number): number {
  return Math.min(Math.max(value, lo), hi);
}

/** Drag one edge of span `index` to text position `to`. Returns the new range, or null if it cannot change. */
export function dragEdge(text: string, spans: readonly Range[], index: number, edge: Edge, to: number, precise: boolean): Range | null {
  const own = spans[index];
  if (!own) return null;
  const { start: lo, end: hi } = limits(text, spans, index);
  const list = words(text);
  let next: Range;
  if (edge === 'end') {
    let end = clamp(to, own.start + 1, hi);
    if (!precise) {
      const inWord = list.find((w) => w.start < end && end <= w.end);
      const before = [...list].reverse().find((w) => w.end <= end && w.end > own.start);
      const snapped = inWord && inWord.end <= hi ? inWord.end : before?.end;
      end = snapped ?? end;
    }
    next = { start: own.start, end };
  } else {
    let start = clamp(to, lo, own.end - 1);
    if (!precise) {
      const inWord = list.find((w) => w.start <= start && start < w.end);
      const after = list.find((w) => w.start >= start && w.start < own.end);
      const snapped = inWord && inWord.start >= lo ? inWord.start : after?.start;
      start = snapped ?? start;
    }
    next = { start, end: own.end };
  }
  const result = trimmed(text, next);
  if (!result) return precise ? { start: own.start, end: own.start + 1 } : { ...own };
  return result;
}

/**
 * Move one edge of span `index` by one word or one character (`direction` -1 or 1). Returns the new range,
 * or null when the step would empty the span, cross a neighbour or leave the text.
 */
export function stepEdge(
  text: string,
  spans: readonly Range[],
  index: number,
  edge: Edge,
  direction: -1 | 1,
  unit: 'word' | 'char',
): Range | null {
  const own = spans[index];
  if (!own) return null;
  const { start: lo, end: hi } = limits(text, spans, index);
  let next: Range | null = null;
  if (unit === 'char') {
    next = edge === 'end' ? { start: own.start, end: own.end + direction } : { start: own.start + direction, end: own.end };
  } else {
    const list = words(text);
    if (edge === 'end') {
      const target = direction > 0
        ? list.find((w) => w.end > own.end)
        : [...list].reverse().find((w) => w.end < own.end && w.end > own.start);
      if (target) next = { start: own.start, end: target.end };
    } else {
      const target = direction < 0
        ? [...list].reverse().find((w) => w.start < own.start)
        : list.find((w) => w.start > own.start && w.start < own.end);
      if (target) next = { start: target.start, end: own.end };
    }
  }
  if (!next || next.start < lo || next.end > hi || next.end <= next.start) return null;
  const result = trimmed(text, next);
  if (!result || (result.start === own.start && result.end === own.end)) return null;
  return result;
}
