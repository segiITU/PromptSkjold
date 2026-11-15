import { isUnclearRead, readAnyRotation, readQuality, rotateGray, unrotateBox, type QuarterTurns } from '../../src/ocr/orientation';
import type { GrayImage, OcrResult, OcrWord } from '../../src/ocr/types';

function image(width: number, height: number, fill: (x: number, y: number) => number): GrayImage {
  const data = new Uint8ClampedArray(width * height);
  for (let y = 0; y < height; y++) for (let x = 0; x < width; x++) data[y * width + x] = fill(x, y);
  return { width, height, data };
}

function words(count: number, confidence: number, text = 'ordet'): OcrWord[] {
  return Array.from({ length: count }, () => ({ text, confidence, box: { x0: 0, y0: 0, x1: 1, y1: 1 } }));
}

function result(list: OcrWord[]): OcrResult {
  return { text: list.map((w) => w.text).join(' '), words: list, meanConfidence: 0, engineId: 'test', ms: 0 };
}

/** A page with enough letter-sized dark marks for the "is there text here at all" test to say yes. */
function pageWithMarks(): GrayImage {
  return image(400, 300, (x, y) => (x % 16 < 6 && y % 20 < 10 ? 0 : 255));
}

describe('rotateGray', () => {
  const source = image(3, 2, (x, y) => y * 3 + x); // 0 1 2 / 3 4 5

  test('a quarter turn clockwise puts the left column on top', () => {
    const turned = rotateGray(source, 1);
    expect([turned.width, turned.height]).toEqual([2, 3]);
    expect(Array.from(turned.data)).toEqual([3, 0, 4, 1, 5, 2]);
  });

  test('four quarter turns give the image back', () => {
    let current = source;
    for (let i = 0; i < 4; i++) current = rotateGray(current, 1);
    expect(Array.from(current.data)).toEqual(Array.from(source.data));
  });

  test('a half turn and a three-quarter turn match repeated quarter turns', () => {
    expect(Array.from(rotateGray(source, 2).data)).toEqual(Array.from(rotateGray(rotateGray(source, 1), 1).data));
    expect(Array.from(rotateGray(source, 3).data)).toEqual(
      Array.from(rotateGray(rotateGray(rotateGray(source, 1), 1), 1).data),
    );
  });
});

describe('unrotateBox', () => {
  test.each([1, 2, 3] as QuarterTurns[])('a box found after %i quarter turn(s) lands on the same pixels in the original', (turns) => {
    const width = 40;
    const height = 30;
    // One dark rectangle in the original.
    const box = { x0: 5, y0: 8, x1: 17, y1: 12 };
    const original = image(width, height, (x, y) => (x >= box.x0 && x < box.x1 && y >= box.y0 && y < box.y1 ? 0 : 255));
    const turned = rotateGray(original, turns);
    // Find the rectangle in the turned image.
    let x0 = Infinity, y0 = Infinity, x1 = -1, y1 = -1;
    for (let y = 0; y < turned.height; y++) {
      for (let x = 0; x < turned.width; x++) {
        if (turned.data[y * turned.width + x] === 0) {
          x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x + 1); y1 = Math.max(y1, y + 1);
        }
      }
    }
    expect(unrotateBox({ x0, y0, x1, y1 }, turns, width, height)).toEqual(box);
  });

  test('no turn leaves the box alone', () => {
    const box = { x0: 1, y0: 2, x1: 3, y1: 4 };
    expect(unrotateBox(box, 0, 10, 10)).toBe(box);
  });
});

describe('read quality', () => {
  test('only confident words with letters or digits count', () => {
    const quality = readQuality(result([...words(3, 90), ...words(2, 30), ...words(2, 95, '--')]));
    expect(quality).toMatchObject({ words: 7, goodWords: 3 });
  });

  test('much text of which most is unsure is unclear; little text is not', () => {
    expect(isUnclearRead(result([...words(10, 20), ...words(2, 90)]))).toBe(true);
    expect(isUnclearRead(result(words(3, 20)))).toBe(false);
    expect(isUnclearRead(result(words(12, 90)))).toBe(false);
  });
});

describe('readAnyRotation', () => {
  test('a clear upright read costs one read', async () => {
    const read = jest.fn(async () => ({ result: result(words(12, 90)) }));
    const out = await readAnyRotation(pageWithMarks(), read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ turns: 0, unclear: false });
  });

  test('a picture without letter-like marks is not turned', async () => {
    const read = jest.fn(async () => ({ result: result([]) }));
    const out = await readAnyRotation(image(200, 200, () => 255), read);
    expect(read).toHaveBeenCalledTimes(1);
    expect(out).toMatchObject({ turns: 0, unclear: false });
  });

  test('a sideways page is read in the turn that makes sense of it', async () => {
    const page = pageWithMarks();
    // The page only reads when turned three quarter turns (a photo taken with the phone on its side).
    const expected = rotateGray(page, 3);
    const read = jest.fn(async (img: GrayImage) => {
      const upright = img.width === expected.width && Array.from(img.data).every((v, i) => v === expected.data[i]);
      return { result: result(upright ? words(20, 92) : words(15, 18)) };
    });
    const out = await readAnyRotation(page, read);
    expect(out.turns).toBe(3);
    expect(out.unclear).toBe(false);
    expect(out.read.result.words).toHaveLength(20);
  });

  test('text that reads badly every way is reported as unclear', async () => {
    const read = jest.fn(async () => ({ result: result(words(15, 18)) }));
    const out = await readAnyRotation(pageWithMarks(), read);
    expect(read).toHaveBeenCalledTimes(4);
    expect(out.unclear).toBe(true);
  });

  test('turning stops at the first clear read', async () => {
    let calls = 0;
    const read = jest.fn(async () => ({ result: result(++calls === 2 ? words(20, 92) : words(15, 18)) }));
    const out = await readAnyRotation(pageWithMarks(), read);
    expect(read).toHaveBeenCalledTimes(2);
    expect(out.turns).toBe(1);
  });
});
