import { anonymize, anonymizeWithVault } from '../../src/shared/anonymizer';
import { EntityMap } from '../../src/shared/entity-map';
import { emptyVaultData } from '../../src/shared/identity-vault';
import type { EntityType, PiiSpan } from '../../src/shared/message-types';

/** Spans for every listed occurrence, in order (ASCII text, so byte offsets equal indices). */
function spansFor(text: string, items: Array<[EntityType, string]>): PiiSpan[] {
  const spans: PiiSpan[] = [];
  let from = 0;
  for (const [entity_type, value] of items) {
    const start = text.indexOf(value, from);
    if (start < 0) throw new Error(`${value} not found`);
    spans.push({ start, end: start + value.length, entity_type, score: 0.95, text: value, source: 'ner' });
    from = start + value.length;
  }
  return spans;
}

const TEXT = 'Hej, jeg hedder Sebastian Gilson. Sebastian svarer om formiddagen, og Gilson tager telefonen.';
const ITEMS: Array<[EntityType, string]> = [['PERSON', 'Sebastian Gilson'], ['PERSON', 'Sebastian'], ['PERSON', 'Gilson']];

const TWO_ANNAS = 'Anna Berg og Anna Holm kommer. Anna Berg tager referat, og Anna ringer bagefter.';
const ANNA_ITEMS: Array<[EntityType, string]> = [['PERSON', 'Anna Berg'], ['PERSON', 'Anna Holm'], ['PERSON', 'Anna Berg'], ['PERSON', 'Anna']];

describe('one person, one stand-in (without cross-session memory)', () => {
  test('later bare first and last names get the full name\'s placeholder', () => {
    const r = anonymize(TEXT, spansFor(TEXT, ITEMS));
    expect(r.text).toBe('Hej, jeg hedder [PERSON_1]. [PERSON_1] svarer om formiddagen, og [PERSON_1] tager telefonen.');
    expect(r.entityMap.getOriginal('[PERSON_1]')).toBe('Sebastian Gilson');
    expect(r.entityMap.size).toBe(1);
  });

  test('two people sharing a first name stay two, and the bare shared name gets its own', () => {
    const r = anonymize(TWO_ANNAS, spansFor(TWO_ANNAS, ANNA_ITEMS));
    expect(r.text).toBe('[PERSON_1] og [PERSON_2] kommer. [PERSON_1] tager referat, og [PERSON_3] ringer bagefter.');
  });

  test('continues an earlier map of the conversation', () => {
    const map = new EntityMap({ '[PERSON_1]': 'Mette Holm' });
    const r = anonymize(TEXT, spansFor(TEXT, ITEMS), map);
    expect(r.text).toBe('Hej, jeg hedder [PERSON_2]. [PERSON_2] svarer om formiddagen, og [PERSON_2] tager telefonen.');
  });
});

describe('one person, one stand-in (with the identity vault)', () => {
  test('placeholder mode: one record, one placeholder everywhere', () => {
    const vault = emptyVaultData();
    const r = anonymizeWithVault(TEXT, spansFor(TEXT, ITEMS), vault, 'placeholder');
    expect(r.text).toBe('Hej, jeg hedder [PERSON_1]. [PERSON_1] svarer om formiddagen, og [PERSON_1] tager telefonen.');
    expect(vault.records.filter((record) => record.entityType === 'PERSON').map((record) => record.originalText)).toEqual(['Sebastian Gilson']);
    expect(r.entityMap.getOriginal('[PERSON_1]')).toBe('Sebastian Gilson');
  });

  test('synthetic mode: the bare names become the first and last name of the same made-up person', () => {
    const vault = emptyVaultData();
    const r = anonymizeWithVault(TEXT, spansFor(TEXT, ITEMS), vault, 'synthetic', undefined, 'da');
    const synthetic = vault.records[0].syntheticValue;
    const [first, last] = synthetic.split(' ');
    expect(first && last).toBeTruthy();
    expect(r.text).toBe(`Hej, jeg hedder ${synthetic}. ${first} svarer om formiddagen, og ${last} tager telefonen.`);
    expect(vault.records).toHaveLength(1);
    // The bare made-up names still lead back to the person's own names.
    expect(r.entityMap.getOriginal(first)).toBe('Sebastian');
    expect(r.entityMap.getOriginal(last)).toBe('Gilson');
    expect(r.entityMap.getOriginal(synthetic)).toBe('Sebastian Gilson');
  });

  test('a later conversation reuses the same record for the full and the bare names', () => {
    const vault = emptyVaultData();
    anonymizeWithVault('Sebastian Gilson skrev.', spansFor('Sebastian Gilson skrev.', [['PERSON', 'Sebastian Gilson']]), vault, 'placeholder');
    anonymizeWithVault('Mette Holm skrev.', spansFor('Mette Holm skrev.', [['PERSON', 'Mette Holm']]), vault, 'placeholder');
    const r = anonymizeWithVault(TEXT, spansFor(TEXT, ITEMS), vault, 'placeholder');
    expect(r.text).toBe('Hej, jeg hedder [PERSON_1]. [PERSON_1] svarer om formiddagen, og [PERSON_1] tager telefonen.');
  });

  test('two people sharing a first name stay two', () => {
    const vault = emptyVaultData();
    const r = anonymizeWithVault(TWO_ANNAS, spansFor(TWO_ANNAS, ANNA_ITEMS), vault, 'placeholder');
    expect(r.text).toBe('[PERSON_1] og [PERSON_2] kommer. [PERSON_1] tager referat, og [PERSON_3] ringer bagefter.');
  });

  test('replacements report the linked stand-in at the bare name\'s own position (file replacement uses these)', () => {
    const vault = emptyVaultData();
    const r = anonymizeWithVault(TEXT, spansFor(TEXT, ITEMS), vault, 'placeholder');
    expect(r.replacements.map((rep) => [TEXT.slice(rep.start, rep.end), rep.text])).toEqual([
      ['Sebastian Gilson', '[PERSON_1]'],
      ['Sebastian', '[PERSON_1]'],
      ['Gilson', '[PERSON_1]'],
    ]);
  });
});
