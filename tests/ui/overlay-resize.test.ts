import { get } from 'svelte/store';
import { OverlayModel } from '../../src/ui/overlay/overlay-model';
import { createSelectionGate } from '../../src/ui/overlay/selection-gate';
import type { PiiSpan } from '../../src/shared/message-types';

const TEXT = 'Hej Sebastian Gilson fra Ærø, ring på +45 50930610.';
const enc = new TextEncoder();
function span(text: string, type: PiiSpan['entity_type'] = 'PERSON'): PiiSpan {
  const idx = TEXT.indexOf(text);
  const start = enc.encode(TEXT.slice(0, idx)).length;
  return { start, end: start + enc.encode(text).length, entity_type: type, score: 0.9, text, source: 'ner' };
}

function makeModel() {
  const onConfirm = jest.fn();
  const callbacks = { onConfirm, onFeedback: jest.fn(), onAddToAllowlist: jest.fn(), onEditDetails: jest.fn() } as never;
  const model = new OverlayModel(TEXT, [span('Sebastian'), span('Ærø', 'LOCATION'), span('+45 50930610', 'PHONE')], callbacks, 0.5);
  return { model, onConfirm };
}

describe('resizing a finding in the review', () => {
  test('dragging the end over the surname updates the text, the placeholder preview and what is replaced', () => {
    const { model, onConfirm } = makeModel();
    expect(model.dragEdge(0, 'end', TEXT.indexOf('Gilson') + 2, false)).toBe(true);
    const state = get(model.spanStates)[0];
    expect(state.span.text).toBe('Sebastian Gilson');
    expect(get(model.view).result[0].html).toContain('[PERSON_1]</span> fra');
    expect(get(model.view).result[0].html).not.toContain('Gilson');
    model.confirm();
    expect(onConfirm.mock.calls[0][0][0]).toEqual(expect.objectContaining({ text: 'Sebastian Gilson', start: 4, end: 20 }));
  });

  test('byte offsets stay right after non-ASCII text', () => {
    const { model } = makeModel();
    // "ring" comes after "Ærø": the phone's start moves back over it
    expect(model.dragEdge(2, 'start', TEXT.indexOf('ring'), false)).toBe(true);
    const phone = get(model.spanStates)[2].span;
    expect(phone.text).toBe('ring på +45 50930610');
    expect(new TextDecoder().decode(enc.encode(TEXT).slice(phone.start, phone.end))).toBe('ring på +45 50930610');
  });

  test('the keyboard moves an edge by a word, or a character with the modifier', () => {
    const { model } = makeModel();
    expect(model.stepEdge(0, 'end', 1, 'word')).toBe(true);
    expect(get(model.spanStates)[0].span.text).toBe('Sebastian Gilson');
    expect(model.stepEdge(0, 'end', -1, 'char')).toBe(true);
    expect(get(model.spanStates)[0].span.text).toBe('Sebastian Gilso');
  });

  test('a finding never grows into its neighbour', () => {
    const { model } = makeModel();
    model.dragEdge(0, 'end', TEXT.length, false);
    expect(get(model.spanStates)[0].span.text).toBe('Sebastian Gilson fra');
    expect(model.stepEdge(0, 'end', 1, 'word')).toBe(false);
  });

  test('a resize is an edit: the finding stays switched on and the slider no longer overrides it', () => {
    const { model } = makeModel();
    model.dragEdge(0, 'end', TEXT.indexOf('Gilson') + 1, false);
    model.setThreshold(0.99);
    expect(get(model.spanStates)[0].enabled).toBe(true);
  });
});

describe('dragging a handle and the mark dialog', () => {
  test('a drag that starts on a handle neither opens nor updates the dialog, and does not leave the gate stuck', () => {
    let selection: string | null = null;
    const commits: Array<string | null> = [];
    const gate = createSelectionGate(() => selection, (value) => commits.push(value));
    gate.pointerDown({ onHandle: true });
    selection = 'Gilson';
    gate.selectionChange();
    selection = null;
    gate.selectionChange();
    gate.pointerUp();
    expect(commits).toEqual([]);
    // the next ordinary selection still reaches the dialog
    gate.pointerDown();
    selection = 'Mette';
    gate.selectionChange();
    gate.pointerUp();
    expect(commits).toEqual(['Mette']);
    // and keyboard selection follows at once again
    selection = 'Mette Holm';
    gate.selectionChange();
    expect(commits).toEqual(['Mette', 'Mette Holm']);
  });
});
