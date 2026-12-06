import type { PiiSpan } from '../shared/message-types';
import { buildOffsetMap } from './span-post-filter';

/**
 * Characters that change nothing on screen but split a value for the detector: zero-width space, joiners,
 * word joiner, byte-order mark and soft hyphen. "0101​90-1234" looks like a CPR number and must be found as one.
 */
const INVISIBLE = /[­​-‍⁠﻿]/;
/** Full-width ASCII ("０１０１９０-１２３４"), as typed with an East Asian keyboard or copied from some PDFs. */
const FULL_WIDTH = /[！-～]/;

export interface DetectionText {
  /** The text the detector reads. */
  text: string;
  /** Moves spans found in `text` back onto the original text. */
  restore(spans: PiiSpan[]): PiiSpan[];
}

/**
 * The text as the detector should read it. Plain text (nearly always) is passed through untouched; otherwise
 * invisible characters are dropped and full-width letters and digits become ordinary ones, and the spans found
 * are moved back so they cover the value as written, invisible characters included.
 */
export function detectionText(original: string): DetectionText {
  if (!INVISIBLE.test(original) && !FULL_WIDTH.test(original)) {
    return { text: original, restore: (spans) => spans };
  }
  let text = '';
  // For each UTF-16 unit of `text`, the index of the unit it came from in `original`.
  const from: number[] = [];
  for (let i = 0; i < original.length; i++) {
    const unit = original.charCodeAt(i);
    if (INVISIBLE.test(original[i])) continue;
    text += unit >= 0xff01 && unit <= 0xff5e ? String.fromCharCode(unit - 0xfee0) : original[i];
    from.push(i);
  }
  const textOffsets = buildOffsetMap(text);
  const originalOffsets = buildOffsetMap(original);
  return {
    text,
    restore: (spans) => spans.map((span) => {
      const start = textOffsets.toIndex(span.start);
      const end = textOffsets.toIndex(span.end);
      if (end <= start || start >= from.length) return span;
      const originalStart = from[start];
      const originalEnd = from[end - 1] + 1;
      return {
        ...span,
        start: originalOffsets.toByte(originalStart),
        end: originalOffsets.toByte(originalEnd),
        text: original.slice(originalStart, originalEnd),
      };
    }),
  };
}
