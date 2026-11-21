import { get } from 'svelte/store';
import { OverlayModel } from '../../src/ui/overlay/overlay-model';
import type { PiiSpan } from '../../src/shared/message-types';

const TEXT = 'Hej Sebastian Gilson, ring på +45 50930610.';
function span(text: string, type: PiiSpan['entity_type']): PiiSpan {
  const start = TEXT.indexOf(text);
  return { start, end: start + text.length, entity_type: type, score: 0.9, text, source: 'ner' };
}

function makeModel(blocked: 'paste' | 'send' | 'file' | undefined) {
  const callbacks = {
    onConfirm: jest.fn(),
    onPasteOriginal: jest.fn(),
    onCancel: jest.fn(),
    onExtraAction: jest.fn(),
    onFeedback: jest.fn(),
    onAddToAllowlist: jest.fn(),
    onEditDetails: jest.fn(),
  };
  const model = new OverlayModel(TEXT, [span('Sebastian Gilson', 'PERSON'), span('+45 50930610', 'PHONE')], callbacks, 0.5, undefined, undefined, {
    blocked,
    extraAction: { label: 'Vedhæft sorte felter' },
  });
  return { model, callbacks };
}

describe('the review in "Kun bloker" mode', () => {
  test('replacing, sending unchanged and the extra action do nothing; closing is the only way out', () => {
    const { model, callbacks } = makeModel('paste');
    model.confirm();
    model.pasteOriginal();
    model.extraAction();
    expect(callbacks.onConfirm).not.toHaveBeenCalled();
    expect(callbacks.onPasteOriginal).not.toHaveBeenCalled();
    expect(callbacks.onExtraAction).not.toHaveBeenCalled();
    model.cancel();
    expect(callbacks.onCancel).toHaveBeenCalledTimes(1);
  });

  test('findings cannot be switched, resized, retyped or added to', () => {
    const { model } = makeModel('send');
    model.toggle(0, false);
    model.retype(1, 'CPR');
    expect(model.dragEdge(0, 'end', TEXT.length, false)).toBe(false);
    expect(model.addManual('ring', 'PERSON')).toBe(false);
    expect(get(model.spanStates).map((s) => [s.enabled, s.entityType])).toEqual([
      [true, 'PERSON'],
      [true, 'PHONE'],
    ]);
    expect(get(model.manualSpans)).toEqual([]);
  });

  test('the findings are shown highlighted, without resize grips', () => {
    const { model } = makeModel('file');
    const html = get(model.view).original.map((p) => p.html).join('');
    expect(html).toContain('pk-mk');
    expect(html).not.toContain('pk-h');
    expect(html).not.toContain('tabindex');
  });

  test('without block mode everything works as before', () => {
    const { model, callbacks } = makeModel(undefined);
    model.confirm();
    expect(callbacks.onConfirm).toHaveBeenCalledTimes(1);
  });
});
