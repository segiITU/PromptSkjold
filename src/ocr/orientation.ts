import { medianGlyphHeight } from './preprocess';
import type { GrayImage, OcrBox, OcrResult } from './types';

/** Quarter turns clockwise that were applied to an image before it was read. */
export type QuarterTurns = 0 | 1 | 2 | 3;

/** A word counts as read when the engine is at least this sure of it (0..100). */
const GOOD_WORD_CONFIDENCE = 60;
/** A word needs this many letters or digits in a row to count; shorter ones are too easy to produce from noise. */
const GOOD_WORD = /[\p{L}\p{N}]{3,}/u;
/** A read with at least this many good words, making up at least half of all words, is taken as it is. */
const CLEAR_MIN_GOOD_WORDS = 5;
const CLEAR_MIN_GOOD_SHARE = 0.5;
/** With this many words or more of which most are not good, the picture holds text that was not read. */
const UNCLEAR_MIN_WORDS = 8;

/** The image turned clockwise by a number of quarter turns. */
export function rotateGray(img: GrayImage, turns: QuarterTurns): GrayImage {
  if (turns === 0) return img;
  const { width: w, height: h, data } = img;
  const swap = turns !== 2;
  const width = swap ? h : w;
  const height = swap ? w : h;
  const out = new Uint8ClampedArray(width * height);
  for (let y = 0; y < h; y++) {
    for (let x = 0; x < w; x++) {
      let xr: number;
      let yr: number;
      if (turns === 1) {
        xr = h - 1 - y;
        yr = x;
      } else if (turns === 2) {
        xr = w - 1 - x;
        yr = h - 1 - y;
      } else {
        xr = y;
        yr = w - 1 - x;
      }
      out[yr * width + xr] = data[y * w + x];
    }
  }
  return { width, height, data: out };
}

/**
 * A box found in a turned image, as a box in the image before it was turned.
 * `width` and `height` are the size of the image before turning.
 */
export function unrotateBox(box: OcrBox, turns: QuarterTurns, width: number, height: number): OcrBox {
  switch (turns) {
    case 1:
      return { x0: box.y0, x1: box.y1, y0: height - box.x1, y1: height - box.x0 };
    case 2:
      return { x0: width - box.x1, x1: width - box.x0, y0: height - box.y1, y1: height - box.y0 };
    case 3:
      return { x0: width - box.y1, x1: width - box.y0, y0: box.x0, y1: box.x1 };
    default:
      return box;
  }
}

export interface ReadQuality {
  words: number;
  goodWords: number;
  /** Sum of the confidence of the good words; used to compare two reads of the same picture. */
  score: number;
}

export function readQuality(result: OcrResult): ReadQuality {
  let goodWords = 0;
  let score = 0;
  for (const word of result.words) {
    if (word.confidence >= GOOD_WORD_CONFIDENCE && GOOD_WORD.test(word.text)) {
      goodWords += 1;
      score += word.confidence;
    }
  }
  return { words: result.words.length, goodWords, score };
}

function isClear(quality: ReadQuality): boolean {
  return quality.goodWords >= CLEAR_MIN_GOOD_WORDS && quality.goodWords >= CLEAR_MIN_GOOD_SHARE * quality.words;
}

/** True when the engine saw a fair amount of text-like marks and was unsure of most of them. */
export function isUnclearRead(result: OcrResult): boolean {
  const quality = readQuality(result);
  return quality.words >= UNCLEAR_MIN_WORDS && quality.goodWords < CLEAR_MIN_GOOD_SHARE * quality.words;
}

export interface OrientedRead<T> {
  read: T;
  /** How the image was turned for this read. */
  turns: QuarterTurns;
  /** The best read still looks like text that was not read (tilted, blurred or handwritten). */
  unclear: boolean;
}

/**
 * Read an image, and when the result does not look like text, try it turned a quarter turn each way and
 * upside down. A photo of a letter taken sideways reads as nothing upright; without this it would pass as
 * "no personal data found".
 *
 * The extra reads only run when the picture has letter-like marks and the first read did not make sense of
 * them, so an ordinary upright document or a picture without text costs one read.
 */
export async function readAnyRotation<T extends { result: OcrResult }>(
  gray: GrayImage,
  read: (image: GrayImage) => Promise<T>,
): Promise<OrientedRead<T>> {
  const upright = await read(gray);
  let best: OrientedRead<T> = { read: upright, turns: 0, unclear: false };
  let bestQuality = readQuality(upright.result);

  const worthTurning = !isClear(bestQuality) && medianGlyphHeight(gray) > 0;
  if (worthTurning) {
    for (const turns of [1, 3, 2] as const) {
      const turned = await read(rotateGray(gray, turns));
      const quality = readQuality(turned.result);
      if (quality.score > bestQuality.score) {
        best = { read: turned, turns, unclear: false };
        bestQuality = quality;
      }
      if (isClear(bestQuality)) break;
    }
  }

  best.unclear = isUnclearRead(best.read.result);
  return best;
}
