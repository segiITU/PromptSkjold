import { detectionText } from '../../src/offscreen/detection-text';
import type { PiiSpan } from '../../src/shared/message-types';

const utf8 = (s: string) => new TextEncoder().encode(s).length;

/** A span over `value` in `text`, in UTF-8 byte offsets like the detector gives them. */
function spanOver(text: string, value: string): PiiSpan {
  const at = text.indexOf(value);
  if (at < 0) throw new Error(`${value} not in ${text}`);
  return {
    entity_type: 'CPR', start: utf8(text.slice(0, at)), end: utf8(text.slice(0, at + value.length)),
    score: 0.9, text: value, source: 'regex',
  } as PiiSpan;
}

describe('detectionText', () => {
  it('passes ordinary text through untouched', () => {
    const readable = detectionText('Mette Hansen, CPR 010190-1234, æøå');
    expect(readable.text).toBe('Mette Hansen, CPR 010190-1234, æøå');
    const spans = [spanOver(readable.text, '010190-1234')];
    expect(readable.restore(spans)).toBe(spans);
  });

  it('reads through a zero-width space and covers it in the original', () => {
    const original = 'Søren har CPR 0101​90-1234 nu';
    const readable = detectionText(original);
    expect(readable.text).toBe('Søren har CPR 010190-1234 nu');
    const [span] = readable.restore([spanOver(readable.text, '010190-1234')]);
    expect(span.text).toBe('0101​90-1234');
    expect(span.start).toBe(utf8(original.slice(0, original.indexOf('0101'))));
    expect(span.end).toBe(utf8(original.slice(0, original.indexOf(' nu'))));
  });

  it('reads full-width digits as ordinary ones', () => {
    const original = 'CPR ０１０１９０-１２３４ tak';
    const readable = detectionText(original);
    expect(readable.text).toBe('CPR 010190-1234 tak');
    const [span] = readable.restore([spanOver(readable.text, '010190-1234')]);
    expect(span.text).toBe('０１０１９０-１２３４');
    expect(span.start).toBe(4);
    expect(span.end).toBe(4 + utf8(span.text));
  });

  it('keeps emoji and soft hyphens straight', () => {
    const original = '😀 mette­.hansen@gmail.com 👍';
    const readable = detectionText(original);
    expect(readable.text).toBe('😀 mette.hansen@gmail.com 👍');
    const [span] = readable.restore([{ ...spanOver(readable.text, 'mette.hansen@gmail.com'), entity_type: 'EMAIL' }]);
    expect(span.text).toBe('mette­.hansen@gmail.com');
    expect(span.start).toBe(utf8('😀 '));
  });
});
