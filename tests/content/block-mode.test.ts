import { blockedKind, blockedReviewCallbacks, type BlockableSink } from '../../src/content/block-mode';
import type { PiiSpan } from '../../src/shared/message-types';

const SPANS: PiiSpan[] = [{ start: 0, end: 5, entity_type: 'PERSON', score: 0.9, text: 'Mette', source: 'ner' }];

/** Sinks shaped like the content script's: what each review route does with an outcome. */
function pasteSink() {
  const interceptor = { pasteOriginal: jest.fn(), pasteAnonymized: jest.fn() };
  const sink: BlockableSink = {
    original: (text) => interceptor.pasteOriginal(text),
    anonymized: (text) => interceptor.pasteAnonymized(text),
    cancelled: jest.fn(), // would ask whether to paste the original
    blocked: jest.fn(),
  };
  return { sink, interceptor };
}

function submitSink() {
  const interceptor = { submitOriginal: jest.fn(), submitReplaced: jest.fn(), abandon: jest.fn() };
  const sink: BlockableSink = {
    original: () => interceptor.submitOriginal(),
    anonymized: (text) => interceptor.submitReplaced(text),
    cancelled: () => interceptor.abandon(),
  };
  return { sink, interceptor };
}

function fileSink(withConfirm = false) {
  const resolve = jest.fn();
  const file = { name: 'notat.txt' };
  const sink: BlockableSink = {
    origin: 'file',
    original: () => resolve(file),
    anonymized: () => resolve({ name: 'notat-anonymised.txt' }),
    extra: () => resolve({ name: 'notat-blacked.pdf' }),
    cancelled: () => resolve(null),
    ...(withConfirm ? { confirm: () => resolve({ name: 'billede-sort.png' }) } : {}),
  };
  return { sink, resolve };
}

function everyWayOut(callbacks: ReturnType<typeof blockedReviewCallbacks>) {
  callbacks.onConfirm(SPANS);
  callbacks.onPasteOriginal();
  callbacks.onExtraAction?.(SPANS);
}

describe('"Kun bloker" for each review route', () => {
  test('which route was held', () => {
    expect(blockedKind(pasteSink().sink, { paste: pasteSink().sink })).toBe('file');
    const paste = pasteSink().sink;
    const submit = submitSink().sink;
    expect(blockedKind(paste, { paste, submit })).toBe('paste');
    expect(blockedKind(submit, { paste, submit })).toBe('send');
    expect(blockedKind(fileSink().sink, { paste, submit })).toBe('file');
  });

  test('paste: nothing is inserted, not even after closing, and nobody is asked to paste the original', () => {
    const { sink, interceptor } = pasteSink();
    const callbacks = blockedReviewCallbacks(sink, 'Mette', () => true);
    everyWayOut(callbacks);
    callbacks.onCancel();
    expect(interceptor.pasteOriginal).not.toHaveBeenCalled();
    expect(interceptor.pasteAnonymized).not.toHaveBeenCalled();
    expect(sink.cancelled).not.toHaveBeenCalled();
    expect(sink.blocked).toHaveBeenCalledWith('Mette');
  });

  test('typed send: the message is not sent; closing abandons the send', () => {
    const { sink, interceptor } = submitSink();
    const callbacks = blockedReviewCallbacks(sink, 'Mette', () => true);
    everyWayOut(callbacks);
    expect(interceptor.submitOriginal).not.toHaveBeenCalled();
    expect(interceptor.submitReplaced).not.toHaveBeenCalled();
    callbacks.onCancel();
    expect(interceptor.abandon).toHaveBeenCalledTimes(1);
  });

  test('file (text, Word, Excel, PowerPoint, PDF text): not attached, neither original, replaced nor blacked out', () => {
    const { sink, resolve } = fileSink();
    const callbacks = blockedReviewCallbacks(sink, 'Mette', () => true);
    everyWayOut(callbacks);
    expect(resolve).not.toHaveBeenCalled();
    callbacks.onCancel();
    expect(resolve).toHaveBeenCalledWith(null);
  });

  test('image or scanned PDF: not attached and not blacked out', () => {
    const { sink, resolve } = fileSink(true);
    const callbacks = blockedReviewCallbacks(sink, 'Mette', () => true);
    everyWayOut(callbacks);
    expect(resolve).not.toHaveBeenCalled();
    callbacks.onCancel();
    expect(resolve).toHaveBeenCalledWith(null);
  });

  test('a review that is no longer current does nothing on close', () => {
    const { sink, interceptor } = submitSink();
    blockedReviewCallbacks(sink, 'Mette', () => false).onCancel();
    expect(interceptor.abandon).not.toHaveBeenCalled();
  });
});
