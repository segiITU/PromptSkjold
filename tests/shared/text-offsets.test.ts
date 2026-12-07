import {
  byteLength,
  byteOffsetToStringIndex,
  sliceTextByByteOffsets,
  stringIndexToByteOffset,
} from '../../src/shared/text-offsets';

describe('text byte offset helpers', () => {
  test('round-trips UTF-8 byte offsets for non-ASCII entity spans', () => {
    const text = 'Anna Müller lives in München.';
    const startIndex = text.indexOf('Müller');
    const endIndex = startIndex + 'Müller'.length;
    const start = stringIndexToByteOffset(text, startIndex);
    const end = stringIndexToByteOffset(text, endIndex);

    expect(byteLength('Müller')).toBe(7);
    expect(start).toBe(new TextEncoder().encode(text.slice(0, startIndex)).length);
    expect(byteOffsetToStringIndex(text, start)).toBe(startIndex);
    expect(byteOffsetToStringIndex(text, end)).toBe(endIndex);
    expect(sliceTextByByteOffsets(text, start, end)).toBe('Müller');
  });

  test('clamps offsets that land outside or inside a multibyte character', () => {
    const text = 'A😀B';
    const emojiStart = stringIndexToByteOffset(text, 1);

    expect(byteOffsetToStringIndex(text, -1)).toBe(0);
    expect(byteOffsetToStringIndex(text, 999)).toBe(text.length);
    expect(byteOffsetToStringIndex(text, emojiStart + 1)).toBe(3);
  });
});

describe('text byte offset helpers on long texts', () => {
  // The conversions as they were before long texts got a lookup table.
  const reference = {
    toByte: (text: string, index: number) => new TextEncoder().encode(text.slice(0, Math.max(0, index))).length,
    toIndex: (text: string, byteOffset: number) => {
      if (byteOffset <= 0) return 0;
      let bytes = 0;
      let index = 0;
      for (const char of text) {
        if (bytes === byteOffset) return index;
        const cp = char.codePointAt(0)!;
        bytes += cp <= 0x7f ? 1 : cp <= 0x7ff ? 2 : cp <= 0xffff ? 3 : 4;
        index += char.length;
        if (bytes >= byteOffset) return index;
      }
      return text.length;
    },
  };

  function seeded(seed: number) {
    return () => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff;
      return seed / 0x7fffffff;
    };
  }

  const pieces = ['a', 'Ø', 'æ', ' ', '€', '😀', '\uD800', '\uDC00', '\u200B', 'ﬁ', '\n'];

  test.each([1, 2, 3])('match the per-call conversions exactly (seed %i)', (seed) => {
    const random = seeded(seed);
    let text = '';
    while (text.length < 6000) text += random() < 0.7 ? 'abc ' : pieces[Math.floor(random() * pieces.length)];
    const totalBytes = byteLength(text);
    for (let byte = -2; byte <= totalBytes + 2; byte += 1) {
      expect(byteOffsetToStringIndex(text, byte)).toBe(reference.toIndex(text, byte));
    }
    for (let index = -2; index <= text.length + 2; index += 1) {
      expect(stringIndexToByteOffset(text, index)).toBe(reference.toByte(text, index));
    }
  });

  test('ASCII text and switching between texts', () => {
    const ascii = 'x'.repeat(5000);
    const danish = 'ø'.repeat(5000);
    expect(byteOffsetToStringIndex(ascii, 4000)).toBe(4000);
    expect(byteOffsetToStringIndex(danish, 4000)).toBe(2000);
    expect(byteOffsetToStringIndex(danish, 4001)).toBe(2001);
    expect(stringIndexToByteOffset(ascii, 6000)).toBe(5000);
    expect(stringIndexToByteOffset(danish, 10)).toBe(20);
    expect(byteOffsetToStringIndex(ascii, 99999)).toBe(5000);
  });

  test('non-integer offsets behave as before', () => {
    const text = 'ø'.repeat(5000);
    expect(byteOffsetToStringIndex(text, 3.5)).toBe(reference.toIndex(text, 3.5));
    expect(stringIndexToByteOffset(text, 2.5)).toBe(reference.toByte(text, 2.5));
    expect(stringIndexToByteOffset(text, Number.NaN)).toBe(reference.toByte(text, Number.NaN));
  });
});
