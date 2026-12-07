const encoder = new TextEncoder();

export function byteLength(text: string): number {
  return encoder.encode(text).length;
}

/**
 * Texts from this length on get a lookup table, so converting every finding of
 * a long file costs one pass over the text instead of one pass per finding.
 */
const MIN_MAPPED_CHARS = 4096;

interface ByteIndexMap {
  text: string;
  totalBytes: number;
  /** null when the text is ASCII: byte offset and string index are the same. */
  byteToIndex: Int32Array | null;
  indexToByte: Int32Array | null;
}

// Only the last long text is kept, as the review converts the same text over and over.
let lastMap: ByteIndexMap | null = null;

function utf8Length(codePoint: number): number {
  return codePoint <= 0x7f ? 1 : codePoint <= 0x7ff ? 2 : codePoint <= 0xffff ? 3 : 4;
}

function mapFor(text: string): ByteIndexMap {
  if (lastMap?.text === text) return lastMap;
  if (!/[^\x00-\x7f]/.test(text)) {
    lastMap = { text, totalBytes: text.length, byteToIndex: null, indexToByte: null };
    return lastMap;
  }
  let totalBytes = 0;
  for (let i = 0; i < text.length; i += 1) {
    const codePoint = text.codePointAt(i)!;
    totalBytes += utf8Length(codePoint);
    if (codePoint > 0xffff) i += 1;
  }
  const byteToIndex = new Int32Array(totalBytes + 1);
  const indexToByte = new Int32Array(text.length + 1);
  let byte = 0;
  for (let i = 0; i < text.length; ) {
    const codePoint = text.codePointAt(i)!;
    const bytes = utf8Length(codePoint);
    const units = codePoint > 0xffff ? 2 : 1;
    // An offset inside a character rounds up to the end of that character.
    byteToIndex[byte] = i;
    for (let k = 1; k < bytes; k += 1) byteToIndex[byte + k] = i + units;
    indexToByte[i] = byte;
    // Between the two halves of a pair, the slice before it ends in a lone surrogate (3 bytes once encoded).
    if (units === 2) indexToByte[i + 1] = byte + 3;
    byte += bytes;
    i += units;
  }
  byteToIndex[totalBytes] = text.length;
  indexToByte[text.length] = totalBytes;
  lastMap = { text, totalBytes, byteToIndex, indexToByte };
  return lastMap;
}

export function stringIndexToByteOffset(text: string, stringIndex: number): number {
  if (text.length < MIN_MAPPED_CHARS || !Number.isInteger(stringIndex)) return byteLength(text.slice(0, Math.max(0, stringIndex)));
  const map = mapFor(text);
  const index = Math.max(0, Math.min(text.length, stringIndex));
  return map.indexToByte ? map.indexToByte[index] : index;
}

export function byteOffsetToStringIndex(text: string, byteOffset: number): number {
  if (byteOffset <= 0) return 0;
  if (text.length >= MIN_MAPPED_CHARS && Number.isInteger(byteOffset)) {
    const map = mapFor(text);
    if (byteOffset >= map.totalBytes) return text.length;
    return map.byteToIndex ? map.byteToIndex[byteOffset] : byteOffset;
  }

  let bytesSeen = 0;
  let stringIndex = 0;

  for (const char of text) {
    if (bytesSeen === byteOffset) return stringIndex;

    bytesSeen += utf8Length(char.codePointAt(0)!);
    stringIndex += char.length;

    if (bytesSeen >= byteOffset) return stringIndex;
  }

  return text.length;
}

export function sliceTextByByteOffsets(text: string, start: number, end: number): string {
  return text.slice(byteOffsetToStringIndex(text, start), byteOffsetToStringIndex(text, end));
}
