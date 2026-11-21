import { holdEmptyConfirm } from '../../src/content/empty-confirm';
import type { PiiSpan } from '../../src/shared/message-types';

const SPAN: PiiSpan = { start: 0, end: 3, entity_type: 'PERSON', score: 0.9, text: 'Ada', source: 'ner' };

describe('confirm reached with nothing set to be replaced', () => {
  it('a paste is not inserted and nobody is asked to paste the original', () => {
    const sink = { cancelled: jest.fn() };
    const notify = jest.fn();
    expect(holdEmptyConfirm(sink, [], 'Ada secret', true, notify)).toBe('held');
    expect(notify).toHaveBeenCalledTimes(1);
    expect(sink.cancelled).not.toHaveBeenCalled();
  });

  it('a typed message is abandoned, not sent', () => {
    const sink = { cancelled: jest.fn() };
    expect(holdEmptyConfirm(sink, [], 'Ada secret', false, jest.fn())).toBe('held');
    expect(sink.cancelled).toHaveBeenCalledWith('Ada secret');
  });

  it('the picture review keeps its own confirm', () => {
    const sink = { cancelled: jest.fn(), confirm: jest.fn() };
    const notify = jest.fn();
    expect(holdEmptyConfirm(sink, [], 'x', false, notify)).toBe('proceed');
    expect(notify).not.toHaveBeenCalled();
    expect(sink.cancelled).not.toHaveBeenCalled();
  });

  it('proceeds as usual when something is set to be replaced', () => {
    const sink = { cancelled: jest.fn() };
    expect(holdEmptyConfirm(sink, [SPAN], 'Ada secret', true, jest.fn())).toBe('proceed');
  });
});
