import { StandInOrigins } from '../../src/shared/stand-in-origin';

describe('where the stand-ins of a conversation came from', () => {
  test('a stand-in emitted only into an attached file is withheld', () => {
    const origins = new StandInOrigins();
    origins.note(['[PERSON_1]'], 'text');
    origins.note(['[CPR_1]', '[PERSON_2]'], 'file');
    expect([...origins.withheld()].sort()).toEqual(['[CPR_1]', '[PERSON_2]']);
  });

  test('text wins: a stand-in that was also pasted or typed is not withheld', () => {
    const origins = new StandInOrigins();
    origins.note(['[PERSON_1]'], 'file');
    origins.note(['[PERSON_1]'], 'text');
    expect([...origins.withheld()]).toEqual([]);

    const later = new StandInOrigins();
    later.note(['[PERSON_1]'], 'text');
    later.note(['[PERSON_1]'], 'file');
    expect([...later.withheld()]).toEqual([]);
  });

  test('a stored record keeps the file marks, and its other tokens count as text', () => {
    const origins = new StandInOrigins();
    origins.load({ tokens: ['[PERSON_1]', '[EMAIL_1]'], fileTokens: ['[EMAIL_1]'] });
    expect([...origins.withheld()]).toEqual(['[EMAIL_1]']);
    // [PERSON_1] came from text in an earlier session, so a file now using it does not hide it
    origins.note(['[PERSON_1]'], 'file');
    expect([...origins.withheld()]).toEqual(['[EMAIL_1]']);
  });

  test('loading a new record keeps what this session emitted and drops the previous record', () => {
    const origins = new StandInOrigins();
    origins.load({ tokens: ['[EMAIL_1]'], fileTokens: ['[EMAIL_1]'] });
    origins.note(['[CPR_1]'], 'file');
    origins.load({ tokens: [], fileTokens: [] });
    expect([...origins.withheld()]).toEqual(['[CPR_1]']);
  });

  test('clear forgets everything this session noted (a switch to another conversation)', () => {
    const origins = new StandInOrigins();
    origins.note(['[CPR_1]'], 'file');
    origins.clear();
    expect([...origins.withheld()]).toEqual([]);
  });

  test('the marks to store: this session\'s file-only stand-ins, and the text ones to unmark', () => {
    const origins = new StandInOrigins();
    origins.load({ tokens: ['[EMAIL_1]'], fileTokens: ['[EMAIL_1]'] });
    origins.note(['[CPR_1]'], 'file');
    origins.note(['[EMAIL_1]', '[PERSON_1]'], 'text');
    const marks = origins.marksToStore();
    expect(marks.add.sort()).toEqual(['[CPR_1]']);
    expect(marks.remove.sort()).toEqual(['[EMAIL_1]', '[PERSON_1]']);
  });
});
