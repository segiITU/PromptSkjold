/** @jest-environment jsdom */

import { TextDecoder, TextEncoder } from 'util';
import { get } from 'svelte/store';
import type { PiiSpan } from '../../src/shared/message-types';

(global as unknown as { TextEncoder: typeof TextEncoder }).TextEncoder = TextEncoder;
(global as unknown as { TextDecoder: typeof TextDecoder }).TextDecoder = TextDecoder;

const { ReviewOverlay } = require('../../src/ui/overlay/overlay') as typeof import('../../src/ui/overlay/overlay');
const { OverlayModel } = require('../../src/ui/overlay/overlay-model') as typeof import('../../src/ui/overlay/overlay-model');

const TEXT = 'Ring til Anna Berit på anna@example.com nu';
function span(text: string, type: PiiSpan['entity_type'], score: number): PiiSpan {
  const start = TEXT.indexOf(text);
  return { start, end: start + text.length, entity_type: type, score, text, source: 'ner' };
}

function callbacks() {
  return {
    onConfirm: jest.fn(),
    onPasteOriginal: jest.fn(),
    onCancel: jest.fn(),
    onExtraAction: jest.fn(),
    onFeedback: jest.fn(),
    onAddToAllowlist: jest.fn(),
    onEditDetails: jest.fn(),
  };
}

const spans = () => [span('Anna Berit', 'PERSON', 0.9), span('anna@example.com', 'EMAIL', 0.8)];

describe('the review when nothing is set to be replaced', () => {
  it('cannot be confirmed once every finding is set to keep', () => {
    const cb = callbacks();
    const model = new OverlayModel(TEXT, spans(), cb, 0.5);
    expect(get(model.canConfirm)).toBe(true);
    model.toggle(0, false);
    model.toggle(1, false);
    expect(get(model.canConfirm)).toBe(false);

    expect(model.confirm()).toEqual([]);
    expect(cb.onConfirm).not.toHaveBeenCalled();
    expect(model.isDestroyed()).toBe(false);
  });

  it('still lets the user send or paste unchanged, and cancel', () => {
    const cb = callbacks();
    const model = new OverlayModel(TEXT, spans(), cb, 0.5);
    model.toggle(0, false);
    model.toggle(1, false);
    model.pasteOriginal();
    expect(cb.onPasteOriginal).toHaveBeenCalledTimes(1);
    const other = callbacks();
    const second = new OverlayModel(TEXT, spans(), other, 0.5);
    second.toggle(0, false);
    second.toggle(1, false);
    second.cancel();
    expect(other.onCancel).toHaveBeenCalledTimes(1);
  });

  it('Enter does nothing, and confirms again once a finding is back on replace', () => {
    const cb = callbacks();
    const overlay = new ReviewOverlay(TEXT, spans(), cb, 0.5);
    overlay.show();
    const model = (overlay as unknown as { model: InstanceType<typeof OverlayModel> }).model;
    model.toggle(0, false);
    model.toggle(1, false);

    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }));
    expect(cb.onConfirm).not.toHaveBeenCalled();
    expect(document.getElementById('pg-review-overlay-host')).not.toBeNull();

    model.toggle(1, true);
    document.dispatchEvent(new KeyboardEvent('keydown', { key: 'Enter', cancelable: true, bubbles: true }));
    expect(cb.onConfirm).toHaveBeenCalledTimes(1);
    expect(cb.onConfirm.mock.calls[0][0]).toHaveLength(1);
  });

  it('the confidence slider turns the confirm button off and on again', () => {
    const model = new OverlayModel(TEXT, spans(), callbacks(), 0.5);
    model.setThreshold(0.95);
    expect(get(model.enabledCount)).toBe(0);
    expect(get(model.canConfirm)).toBe(false);
    model.setThreshold(0.5);
    expect(get(model.canConfirm)).toBe(true);
  });

  it('a manually marked item counts as something to replace', () => {
    const model = new OverlayModel(TEXT, spans(), callbacks(), 0.5);
    model.toggle(0, false);
    model.toggle(1, false);
    expect(get(model.canConfirm)).toBe(false);
    model.addManual('Ring', 'PERSON');
    expect(get(model.canConfirm)).toBe(true);
  });

  it('the picture review keeps its own confirm even with nothing set to replace', () => {
    const cb = callbacks();
    const model = new OverlayModel(TEXT, spans(), cb, 0.5, undefined, undefined, {
      image: { url: 'blob:x', boxesFor: () => [] },
    });
    model.toggle(0, false);
    model.toggle(1, false);
    expect(get(model.canConfirm)).toBe(true);
    model.confirm();
    expect(cb.onConfirm).toHaveBeenCalledWith([]);
  });
});
