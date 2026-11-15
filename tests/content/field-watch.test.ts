/** @jest-environment jsdom */

import { FieldWatch, type FieldKind } from '../../src/content/field-watch';

describe('FieldWatch', () => {
  let composer: HTMLTextAreaElement;
  let editBox: HTMLTextAreaElement;
  let adapterInput: HTMLElement | null;
  let kinds: FieldKind[];
  let warnings: number[];
  let countFindings: jest.Mock;
  let watch: FieldWatch;

  const type = (field: HTMLTextAreaElement, text: string) => {
    field.value = text;
    field.dispatchEvent(new Event('input', { bubbles: true, composed: true }));
  };

  const settle = async () => {
    jest.advanceTimersByTime(50);
    for (let i = 0; i < 5; i++) await Promise.resolve();
  };

  beforeEach(() => {
    jest.useFakeTimers();
    document.body.replaceChildren();
    composer = document.createElement('textarea');
    editBox = document.createElement('textarea');
    document.body.append(composer, editBox);
    adapterInput = composer;
    kinds = [];
    warnings = [];
    countFindings = jest.fn().mockResolvedValue(0);
    watch = new FieldWatch({
      adapterInput: () => adapterInput,
      countFindings,
      onField: (kind) => kinds.push(kind),
      onUncheckedFindings: (count) => warnings.push(count),
      minLength: 10,
      debounceMs: 20,
    });
    watch.setEnabled(true);
    watch.start();
  });

  afterEach(() => {
    watch.stop();
    jest.useRealTimers();
  });

  test('focusing the message box the adapter knows reports it as found', () => {
    composer.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(kinds).toEqual(['adapter']);
  });

  test('when the adapter finds no message box, the field in use is reported as taken on a guess', () => {
    adapterInput = null;
    editBox.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(kinds).toEqual(['generic']);
  });

  test('the message box is not checked while typing: it is checked when sent', async () => {
    type(composer, 'Peter Hansen bor i Odense');
    await settle();
    expect(countFindings).not.toHaveBeenCalled();
  });

  test('personal data typed into another box is reported once', async () => {
    countFindings.mockResolvedValue(2);
    type(editBox, 'Peter Hansen, 12 34 56 78');
    await settle();
    expect(kinds).toContain('unvouched');
    expect(warnings).toEqual([2]);

    // More typing with the findings still there does not repeat the warning.
    type(editBox, 'Peter Hansen, 12 34 56 78 og mere');
    await settle();
    expect(warnings).toEqual([2]);
  });

  test('the warning comes back after the box has been clean in between', async () => {
    countFindings.mockResolvedValueOnce(1).mockResolvedValueOnce(0).mockResolvedValueOnce(3);
    type(editBox, 'Peter Hansen skriver');
    await settle();
    type(editBox, 'ingenting at se her');
    await settle();
    type(editBox, 'Peter Hansen, Anna Olsen, 12 34 56 78');
    await settle();
    expect(warnings).toEqual([1, 3]);
  });

  test('short text is not checked', async () => {
    type(editBox, 'hej');
    await settle();
    expect(countFindings).not.toHaveBeenCalled();
  });

  test('a check that fails says nothing and is tried again on the next key press', async () => {
    countFindings.mockRejectedValueOnce(new Error('offscreen closed')).mockResolvedValueOnce(1);
    type(editBox, 'Peter Hansen skriver');
    await settle();
    expect(warnings).toEqual([]);
    type(editBox, 'Peter Hansen skriver');
    await settle();
    expect(warnings).toEqual([1]);
  });

  test('single-line inputs and a disabled watch are left alone', async () => {
    const search = document.createElement('input');
    document.body.append(search);
    search.dispatchEvent(new FocusEvent('focusin', { bubbles: true, composed: true }));
    expect(kinds).toEqual([]);

    watch.setEnabled(false);
    countFindings.mockResolvedValue(4);
    type(editBox, 'Peter Hansen, 12 34 56 78');
    await settle();
    expect(warnings).toEqual([]);
  });
});
