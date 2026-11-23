/**
 * Tests for the vault-aware anonymisation pathway. Validates the
 * cross-session consistency promise: pasting the same identity through
 * different conversations always yields the same placeholder, and
 * de-anonymisation reverses it.
 */

import { anonymizeWithVault } from '../../src/shared/anonymizer';
import {
  deAnonymizeWithVault,
  hasReversibleContent,
} from '../../src/shared/de-anonymizer';
import { emptyVaultData } from '../../src/shared/identity-vault';
import { EntityMap } from '../../src/shared/entity-map';
import type { PiiSpan } from '../../src/shared/message-types';

function makeSpan(start: number, end: number, type: string, text: string): PiiSpan {
  return { start, end, entity_type: type as any, score: 0.9, text, source: 'regex' };
}

describe('anonymizeWithVault', () => {
  test('emits typed placeholders, like the legacy anonymizer', () => {
    const vault = emptyVaultData();
    const text = 'Hi, I am Alice and you can reach me at alice@test.com';
    const spans = [
      makeSpan(9, 14, 'PERSON', 'Alice'),
      makeSpan(39, 53, 'EMAIL', 'alice@test.com'),
    ];

    const r = anonymizeWithVault(text, spans, vault);

    expect(r.text).toBe('Hi, I am [PERSON_1] and you can reach me at [EMAIL_1]');
    expect(r.recordsTouched).toHaveLength(2);
    expect(vault.records).toHaveLength(2);
  });

  test('cross-session: re-anonymising the same paste reuses placeholders', () => {
    const vault = emptyVaultData();
    const text1 = 'Alice met Bob.';
    const spans1 = [
      makeSpan(0, 5, 'PERSON', 'Alice'),
      makeSpan(10, 13, 'PERSON', 'Bob'),
    ];
    const r1 = anonymizeWithVault(text1, spans1, vault);
    expect(r1.text).toBe('[PERSON_1] met [PERSON_2].');

    // Simulate: user closes browser, opens later, pastes same text in a
    // different LLM. Same vault is loaded.
    const text2 = 'Hi Alice and Bob!';
    const spans2 = [
      makeSpan(3, 8, 'PERSON', 'Alice'),
      makeSpan(13, 16, 'PERSON', 'Bob'),
    ];
    const r2 = anonymizeWithVault(text2, spans2, vault);
    expect(r2.text).toBe('Hi [PERSON_1] and [PERSON_2]!');

    // Counter did not advance.
    expect(vault.counters.PERSON).toBe(2);
  });

  test('round-trip: anonymize → de-anonymize', () => {
    const vault = emptyVaultData();
    const text = 'My friend Alice lives in Berlin.';
    const spans = [
      makeSpan(10, 15, 'PERSON', 'Alice'),
      makeSpan(25, 31, 'LOCATION', 'Berlin'),
    ];

    const r = anonymizeWithVault(text, spans, vault);
    expect(r.text).toBe('My friend [PERSON_1] lives in [LOCATION_1].');

    const reversed = deAnonymizeWithVault('Sure, [PERSON_1] enjoys [LOCATION_1] very much.', vault);
    expect(reversed).toBe('Sure, Alice enjoys Berlin very much.');
  });

  test('records carry no made-up values', () => {
    const vault = emptyVaultData();
    anonymizeWithVault('Alice here', [makeSpan(0, 5, 'PERSON', 'Alice')], vault);
    expect(Object.keys(vault.records[0]).sort()).toEqual(
      ['createdAt', 'entityType', 'id', 'lastSeenAt', 'normalizedKey', 'originalText', 'pinned', 'placeholder', 'updatedAt', 'usageCount'],
    );
  });

  test('hasReversibleContent flags known placeholders only', () => {
    const vault = emptyVaultData();
    anonymizeWithVault('Alice here', [makeSpan(0, 5, 'PERSON', 'Alice')], vault);

    expect(hasReversibleContent('Hi [PERSON_1]', vault)).toBe(true);
    expect(hasReversibleContent('Nothing here', vault)).toBe(false);
  });

  test('mangled placeholders are restored via the vault path', () => {
    const vault = emptyVaultData();
    const text = 'Alice met Bob.';
    const spans = [
      makeSpan(0, 5, 'PERSON', 'Alice'),
      makeSpan(10, 13, 'PERSON', 'Bob'),
    ];
    anonymizeWithVault(text, spans, vault);

    // Each form the LLM might emit is reversed.
    expect(deAnonymizeWithVault('Hi PERSON 1 and PERSON_2!', vault)).toBe(
      'Hi Alice and Bob!',
    );
    expect(deAnonymizeWithVault('Hi [person_1] and [PERSON 2]!', vault)).toBe(
      'Hi Alice and Bob!',
    );
    expect(deAnonymizeWithVault('Hi PERSON1 and PERSON2!', vault)).toBe(
      'Hi Alice and Bob!',
    );
    // Mixed canonical + mangled in one response.
    expect(deAnonymizeWithVault('[PERSON_1] and PERSON 2.', vault)).toBe(
      'Alice and Bob.',
    );
  });

  test('externally-provided EntityMap mirrors vault choices', () => {
    const vault = emptyVaultData();
    const map = new EntityMap();
    const text = 'Hi Alice';
    const spans = [makeSpan(3, 8, 'PERSON', 'Alice')];
    const r = anonymizeWithVault(text, spans, vault, map);

    expect(r.entityMap).toBe(map);
    expect(map.getOriginal('[PERSON_1]')).toBe('Alice');
  });
});
