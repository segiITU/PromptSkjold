import { GROUP_DEFAULT_ON, GROUP_NAMES, groupForEntity, filterByGroup, defaultGroupsEnabled } from '../../src/shared/category-groups';
import { DEFAULT_SETTINGS, placeholder } from '../../src/shared/constants';
import { detectionOptionsFromSettings } from '../../src/shared/detection-config';
import { ENTITY_TYPES, type PiiSpan } from '../../src/shared/message-types';
import { categoryOf } from '../../src/shared/design/categories';
import { da } from '../../src/shared/i18n/da';
import { en } from '../../src/shared/i18n/en';
import { FLAG_GROUPS } from '../../src/onboarding/content';

describe('CVR numbers', () => {
  test('are an entity type of their own, with placeholder [CVR_1]', () => {
    expect(ENTITY_TYPES).toContain('CVR');
    expect(placeholder('CVR', 1)).toBe('[CVR_1]');
  });

  test('have their own switch, right after "Adgangskoder", off by default', () => {
    expect(groupForEntity('CVR')).toBe('Company');
    expect(GROUP_DEFAULT_ON.Company).toBe(false);
    expect(GROUP_NAMES.slice(0, 5)).toEqual(['Identity', 'Contact', 'Financial', 'Password', 'Company']);
    expect(FLAG_GROUPS.map((group) => group.id).slice(0, 5)).toEqual(['Identity', 'Contact', 'Financial', 'Password', 'Company']);
    const span: PiiSpan = { start: 0, end: 8, entity_type: 'CVR', score: 0.95, text: '29403473', source: 'regex' };
    expect(filterByGroup([span], defaultGroupsEnabled())).toEqual([]);
    expect(filterByGroup([span], { ...defaultGroupsEnabled(), Company: true })).toEqual([span]);
  });

  test('are only looked for when the switch is on', () => {
    expect(detectionOptionsFromSettings(DEFAULT_SETTINGS).cvr_enabled).toBe(false);
    const on = { ...DEFAULT_SETTINGS, groupsEnabled: { ...DEFAULT_SETTINGS.groupsEnabled, Company: true } };
    expect(detectionOptionsFromSettings(on).cvr_enabled).toBe(true);
  });

  test('have a label, an icon and a switch label in Danish and English', () => {
    expect(da['entity.CVR']).toBe('CVR-nummer');
    expect(en['entity.CVR']).toBe('CVR number');
    expect(da['group.Company']).toBe('CVR-numre');
    expect(en['group.Company']).toBe('CVR numbers');
    expect(categoryOf('CVR')).toBe('org');
  });
});
