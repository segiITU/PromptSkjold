import { dragEdge, stepEdge, type Range } from '../../src/ui/overlay/span-resize';

const TEXT = 'Hej Sebastian Gilson, ring til +45 50930610 i dag.';
const at = (value: string): Range => {
  const start = TEXT.indexOf(value);
  return { start, end: start + value.length };
};
const show = (r: Range | null) => (r ? TEXT.slice(r.start, r.end) : null);

describe('dragging a finding\'s edge', () => {
  const spans = [at('Sebastian'), at('+45 50930610')];

  test('snaps to the word the pointer is in by default', () => {
    // end edge dragged into the middle of "Gilson" takes the whole word
    expect(show(dragEdge(TEXT, spans, 0, 'end', TEXT.indexOf('Gilson') + 3, false))).toBe('Sebastian Gilson');
    // start edge dragged into "Hej" takes it whole
    expect(show(dragEdge(TEXT, spans, 0, 'start', 1, false))).toBe('Hej Sebastian');
  });

  test('gives character precision with the modifier', () => {
    expect(show(dragEdge(TEXT, spans, 0, 'end', TEXT.indexOf('Gilson') + 3, true))).toBe('Sebastian Gil');
    expect(show(dragEdge(TEXT, spans, 0, 'start', TEXT.indexOf('Sebastian') + 2, true))).toBe('bastian');
  });

  test('a span can shrink but never becomes empty or only spaces', () => {
    expect(show(dragEdge(TEXT, spans, 0, 'end', TEXT.indexOf('Sebastian') + 4, false))).toBe('Sebastian');
    expect(show(dragEdge(TEXT, spans, 0, 'end', TEXT.indexOf('Sebastian') + 4, true))).toBe('Seba');
    expect(dragEdge(TEXT, spans, 0, 'end', TEXT.indexOf('Sebastian'), true)).toEqual({ start: 4, end: 5 });
    expect(dragEdge(TEXT, spans, 0, 'end', 0, true)).toEqual({ start: 4, end: 5 });
  });

  test('stops at the next finding instead of overlapping it', () => {
    expect(show(dragEdge(TEXT, spans, 0, 'end', TEXT.length, false))).toBe('Sebastian Gilson, ring til');
    expect(show(dragEdge(TEXT, spans, 1, 'start', 0, false))).toBe('Gilson, ring til +45 50930610');
  });

  test('stays inside the text', () => {
    expect(show(dragEdge(TEXT, spans, 1, 'end', 999, false))).toBe('+45 50930610 i dag');
    expect(show(dragEdge(TEXT, [at('Sebastian')], 0, 'start', -5, false))).toBe('Hej Sebastian');
  });

  test('keeps word-joined values together when snapping (e-mail, phone groups stay as written)', () => {
    const t = 'Skriv til mette.holm@syntetisk-firma.test nu';
    const span = { start: t.indexOf('mette'), end: t.indexOf('mette') + 5 };
    const r = dragEdge(t, [span], 0, 'end', t.indexOf('syntetisk') + 2, false)!;
    expect(t.slice(r.start, r.end)).toBe('mette.holm@syntetisk-firma.test');
  });
});

describe('moving an edge with the keyboard', () => {
  const spans = [at('Sebastian'), at('+45 50930610')];

  test('word steps grow and shrink the end and the start', () => {
    expect(show(stepEdge(TEXT, spans, 0, 'end', 1, 'word'))).toBe('Sebastian Gilson');
    expect(show(stepEdge(TEXT, spans, 0, 'start', -1, 'word'))).toBe('Hej Sebastian');
    const grown = [at('Sebastian Gilson'), spans[1]];
    expect(show(stepEdge(TEXT, grown, 0, 'end', -1, 'word'))).toBe('Sebastian');
    expect(show(stepEdge(TEXT, grown, 0, 'start', 1, 'word'))).toBe('Gilson');
  });

  test('character steps move one character', () => {
    expect(show(stepEdge(TEXT, spans, 0, 'end', -1, 'char'))).toBe('Sebastia');
    expect(show(stepEdge(TEXT, spans, 0, 'start', 1, 'char'))).toBe('ebastian');
  });

  test('a step that would empty the span or cross a neighbour changes nothing', () => {
    const one = [at('Gilson')];
    expect(stepEdge(TEXT, one, 0, 'start', 1, 'word')).toBeNull();
    const touching = [at('Sebastian'), at('Gilson')];
    expect(stepEdge(TEXT, touching, 0, 'end', 1, 'word')).toBeNull();
  });
});
