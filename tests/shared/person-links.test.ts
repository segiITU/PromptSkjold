import { linkPartialNames, partOfReplacement } from '../../src/shared/person-links';
import type { EntityType } from '../../src/shared/message-types';

const span = (text: string, entity_type: EntityType = 'PERSON') => ({ text, entity_type });

describe('linkPartialNames', () => {
  test('a bare first or last name of a full name in the same text links to it', () => {
    const links = linkPartialNames([span('Sebastian Gilson'), span('Sebastian'), span('Gilson')]);
    expect(links.get(0)).toBeUndefined();
    expect(links.get(1)).toEqual({ full: 'Sebastian Gilson', tokenIndex: 0, tokenCount: 2 });
    expect(links.get(2)).toEqual({ full: 'Sebastian Gilson', tokenIndex: 1, tokenCount: 2 });
  });

  test('an earlier bare mention links too', () => {
    const links = linkPartialNames([span('Gilson'), span('Sebastian Gilson')]);
    expect(links.get(0)).toEqual({ full: 'Sebastian Gilson', tokenIndex: 1, tokenCount: 2 });
  });

  test('a shared first name of two different people is ambiguous and links to neither', () => {
    const links = linkPartialNames([span('Anna Berg'), span('Anna Holm'), span('Anna'), span('Berg')]);
    expect(links.get(0)).toBeUndefined();
    expect(links.get(1)).toBeUndefined();
    expect(links.get(2)).toBeUndefined();
    expect(links.get(3)).toEqual({ full: 'Anna Berg', tokenIndex: 1, tokenCount: 2 });
  });

  test('the same full name twice is one person, not an ambiguity', () => {
    const links = linkPartialNames([span('Anna Berg'), span('Anna Berg'), span('Anna')]);
    expect(links.get(2)).toEqual({ full: 'Anna Berg', tokenIndex: 0, tokenCount: 2 });
  });

  test('matching is exact and case-sensitive for capitalised names', () => {
    const links = linkPartialNames([span('Sebastian Gilson'), span('sebastian'), span('GILSON'), span('Sebastians')]);
    expect(links.size).toBe(0);
  });

  test('particles and initials are not names on their own', () => {
    const links = linkPartialNames([span('Sebastian van der Gilson'), span('van'), span('Jens P. Nielsen'), span('P.')]);
    expect(links.size).toBe(0);
  });

  test('only PERSON spans take part', () => {
    const links = linkPartialNames([span('Sebastian Gilson'), span('Gilson', 'ORGANIZATION')]);
    expect(links.size).toBe(0);
  });
});

describe('partOfReplacement', () => {
  test('a placeholder stands for the whole person, so a bare name gets the same placeholder', () => {
    expect(partOfReplacement('[PERSON_1]', { full: 'Sebastian Gilson', tokenIndex: 1, tokenCount: 2 })).toBe('[PERSON_1]');
  });

  test('a made-up name gives its own first or last name', () => {
    expect(partOfReplacement('Mads Askelvig', { full: 'Sebastian Gilson', tokenIndex: 0, tokenCount: 2 })).toBe('Mads');
    expect(partOfReplacement('Mads Askelvig', { full: 'Sebastian Gilson', tokenIndex: 1, tokenCount: 2 })).toBe('Askelvig');
    expect(partOfReplacement('Mads Askelvig', { full: 'Sebastian Bjørn Gilson', tokenIndex: 2, tokenCount: 3 })).toBe('Askelvig');
    expect(partOfReplacement('Mads Askelvig', { full: 'Sebastian Bjørn Gilson', tokenIndex: 1, tokenCount: 3 })).toBe('Askelvig');
    expect(partOfReplacement('Mads Ole Askelvig', { full: 'Sebastian Bjørn Gilson', tokenIndex: 1, tokenCount: 3 })).toBe('Ole');
  });
});
