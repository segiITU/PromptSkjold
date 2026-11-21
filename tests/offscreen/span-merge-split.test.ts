import { applySpanPostFilters } from '../../src/offscreen/span-post-filter';
import type { EntityType, PiiSpan } from '../../src/shared/message-types';

/** Span offsets in the pipeline are UTF-8 byte offsets. */
function find(text: string, needle: string, entity_type: EntityType, source: PiiSpan['source'] = 'ner', from = 0): PiiSpan {
  const index = text.indexOf(needle, from);
  if (index < 0) throw new Error(`"${needle}" not in text`);
  const start = Buffer.byteLength(text.slice(0, index));
  return { start, end: start + Buffer.byteLength(needle), entity_type, score: 0.9, text: needle, source };
}

const run = (text: string, spans: PiiSpan[], mergeSplitSpans = true): PiiSpan[] =>
  applySpanPostFilters(text, spans, { anchorAttributes: false, propagateNames: false, mergeSplitSpans });

const texts = (spans: PiiSpan[]): string[] => spans.map((s) => s.text);

describe('split ADDRESS detections are joined', () => {
  it('joins a street and number with the postcode and town after a comma', () => {
    const text = 'Borger bor Vestergade 14, 8600 Silkeborg og ringer.';
    const out = run(text, [find(text, 'Vestergade 14', 'ADDRESS'), find(text, '8600 Silkeborg', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Vestergade 14, 8600 Silkeborg']);
  });

  it('joins pieces that are only separated by a line break', () => {
    const text = 'Adresse:\nSkovstien 8\n8800 Viborg\nTlf.';
    const out = run(text, [find(text, 'Skovstien 8', 'ADDRESS'), find(text, '8800 Viborg', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Skovstien 8\n8800 Viborg']);
  });

  it('joins across a floor and side before the postcode', () => {
    const text = 'Bor på Vestergade 14, 2. th., 8600 Silkeborg nu';
    const out = run(text, [find(text, 'Vestergade 14', 'ADDRESS'), find(text, '8600 Silkeborg', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Vestergade 14, 2. th., 8600 Silkeborg']);
  });

  it('extends an address that starts at the postcode back over street and house number (UTF-8 offsets)', () => {
    const text = 'Bor på Rådhusgade 3, 2100 København Ø i dag';
    const out = run(text, [find(text, '2100 København Ø', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Rådhusgade 3, 2100 København Ø']);
    expect(Buffer.from(text).subarray(out[0].start, out[0].end).toString()).toBe('Rådhusgade 3, 2100 København Ø');
  });

  it('does not extend over words that are not a street and number', () => {
    const text = 'Se punkt 4 af 3 samt 2100 København Ø i dag';
    const out = run(text, [find(text, '2100 København Ø', 'ADDRESS')]);
    expect(texts(out)).toEqual(['2100 København Ø']);
  });

  it('joins a street name the model called a place with the address that starts at the house number', () => {
    const text = 'Borger bor Vestergade 14 8600 Silkeborg og ringer.';
    const out = run(text, [find(text, 'Vestergade', 'LOCATION'), find(text, '14 8600 Silkeborg', 'ADDRESS')]);
    expect(out.map((s) => [s.entity_type, s.text])).toEqual([['ADDRESS', 'Vestergade 14 8600 Silkeborg']]);
  });

  it('joins a street name and a postcode piece when the house number sits in the gap', () => {
    const text = 'Borger bor Vestergade 14   8600 Silkeborg nu';
    const out = run(text, [find(text, 'Vestergade', 'ADDRESS'), find(text, '8600 Silkeborg', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Vestergade 14   8600 Silkeborg']);
  });

  it('does not turn a place name before an unrelated number into an address', () => {
    const text = 'Møde i Silkeborg 2026 om budgettet';
    const out = run(text, [find(text, 'Silkeborg', 'LOCATION'), find(text, '2026 om', 'ADDRESS')]);
    expect(out.map((s) => s.entity_type)).toEqual(['LOCATION', 'ADDRESS']);
  });

  it('keeps two separate addresses apart', () => {
    const text = 'Fra Vestergade 14 til Nørregade 3, 8600 Silkeborg';
    const out = run(text, [find(text, 'Vestergade 14', 'ADDRESS'), find(text, 'Nørregade 3', 'ADDRESS'), find(text, '8600 Silkeborg', 'ADDRESS')]);
    expect(texts(out)).toEqual(['Vestergade 14', 'Nørregade 3, 8600 Silkeborg']);
  });
});

describe('split PERSON detections are joined', () => {
  it('joins first and last name separated by one space', () => {
    const text = 'Sagsbehandler Mette Hansen svarede.';
    const out = run(text, [find(text, 'Mette', 'PERSON'), find(text, 'Hansen', 'PERSON')]);
    expect(texts(out)).toEqual(['Mette Hansen']);
  });

  it('joins around one initial and a full stop', () => {
    const text = 'Formand Jens P. Nielsen åbnede mødet.';
    const out = run(text, [find(text, 'Jens', 'PERSON'), find(text, 'Nielsen', 'PERSON')]);
    expect(texts(out)).toEqual(['Jens P. Nielsen']);
  });

  it('does not join names in a list or in table cells', () => {
    const list = 'Deltagere: Rasmus, Marianne, Marietta';
    expect(texts(run(list, [find(list, 'Rasmus', 'PERSON'), find(list, 'Marianne', 'PERSON'), find(list, 'Marietta', 'PERSON')]))).toEqual([
      'Rasmus',
      'Marianne',
      'Marietta',
    ]);
    const cells = 'Navn   Mette   Hansen';
    expect(texts(run(cells, [find(cells, 'Mette', 'PERSON'), find(cells, 'Hansen', 'PERSON')]))).toEqual(['Mette', 'Hansen']);
    const lines = 'Annette\nClaus\nAnne-Marie';
    expect(texts(run(lines, [find(lines, 'Annette', 'PERSON'), find(lines, 'Claus', 'PERSON'), find(lines, 'Anne-Marie', 'PERSON')]))).toEqual([
      'Annette',
      'Claus',
      'Anne-Marie',
    ]);
  });

  it('joins a lowercase first and last name (lowercase text is checked too)', () => {
    const text = 'ring til sebastian gilson i morgen';
    const out = run(text, [find(text, 'sebastian', 'PERSON'), find(text, 'gilson', 'PERSON')]);
    expect(texts(out)).toEqual(['sebastian gilson']);
  });

  it('joins across a no-break space', () => {
    const text = 'Hej Sebastian Gilson';
    const out = run(text, [find(text, 'Sebastian', 'PERSON'), find(text, 'Gilson', 'PERSON')]);
    expect(texts(out)).toEqual(['Sebastian Gilson']);
  });

  it('does not join lowercase continuations or very long chains', () => {
    const text = 'Hans og Grethe Marie Anne Kirstine Sofie Larsen';
    const out = run(text, [find(text, 'Hans', 'PERSON'), find(text, 'Grethe Marie Anne', 'PERSON'), find(text, 'Kirstine Sofie Larsen', 'PERSON')]);
    expect(texts(out)).toEqual(['Hans', 'Grethe Marie Anne', 'Kirstine Sofie Larsen']);
  });
});

describe('merging only touches the same type', () => {
  it('keeps an address next to a person apart and can be switched off', () => {
    const text = 'Mette Hansen Vestergade 14, 8600 Silkeborg';
    const spans = [find(text, 'Mette Hansen', 'PERSON'), find(text, 'Vestergade 14', 'ADDRESS'), find(text, '8600 Silkeborg', 'ADDRESS')];
    expect(texts(run(text, spans))).toEqual(['Mette Hansen', 'Vestergade 14, 8600 Silkeborg']);
    expect(texts(run(text, spans, false))).toEqual(['Mette Hansen', 'Vestergade 14', '8600 Silkeborg']);
  });
});
