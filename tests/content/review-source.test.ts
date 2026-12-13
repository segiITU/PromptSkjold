import { __resetLanguageForTests } from '../../src/shared/i18n/core';
import { reviewSourceLabel } from '../../src/content/review-source';

describe('the label that says what the review is about', () => {
  afterEach(() => __resetLanguageForTests());

  test('names the kind of file and the file in Danish', () => {
    __resetLanguageForTests('da');
    expect(reviewSourceLabel({ kind: 'file', fileKind: 'pdf', name: 'rapport.pdf' })).toBe('PDF-indhold: rapport.pdf');
    expect(reviewSourceLabel({ kind: 'file', fileKind: 'docx', name: 'brev.docx' })).toBe('Word-indhold: brev.docx');
    expect(reviewSourceLabel({ kind: 'prompt' })).toBe('Tekst i promptfeltet');
    expect(reviewSourceLabel({ kind: 'paste' })).toBe('Indsat tekst');
  });

  test('says which file of several it is', () => {
    __resetLanguageForTests('da');
    expect(reviewSourceLabel({ kind: 'file', fileKind: 'pdf', name: 'a.pdf', position: { index: 2, total: 3 } })).toBe(
      '2 af 3 · PDF-indhold: a.pdf',
    );
    expect(reviewSourceLabel({ kind: 'file', fileKind: 'pdf', name: 'a.pdf', position: { index: 1, total: 1 } })).toBe(
      'PDF-indhold: a.pdf',
    );
  });

  test('in English', () => {
    __resetLanguageForTests('en');
    expect(reviewSourceLabel({ kind: 'file', fileKind: 'pdf', name: 'document.pdf' })).toBe('PDF content: document.pdf');
    expect(reviewSourceLabel({ kind: 'prompt' })).toBe('Text in the prompt field');
  });
});
