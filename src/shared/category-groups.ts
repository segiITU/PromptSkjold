import type { EntityType, GroupName } from './message-types';

export const GROUP_NAMES: readonly GroupName[] = [
  'Identity',
  'Contact',
  'Financial',
  'Password',
  'Company',
  'Location',
  'Network',
  'Organization',
  'Low-signal',
];

export const GROUP_MEMBERS: Readonly<Record<GroupName, readonly EntityType[]>> = {
  Identity: ['PERSON', 'USERNAME', 'ID_DOCUMENT', 'BIRTH_DATE', 'JOB_TITLE'],
  Contact: ['EMAIL', 'PHONE', 'ADDRESS'],
  Financial: ['CREDIT_CARD', 'IBAN', 'BANK_ACCOUNT', 'SSN', 'CPR', 'FINANCIAL_INFO'],
  Company: ['CVR'],
  Network: ['IP_ADDRESS'],
  Location: ['LOCATION'],
  Password: ['PASSWORD'],
  Organization: ['ORGANIZATION'],
  'Low-signal': ['URL', 'DATE', 'MISC'],
};

export const GROUP_DEFAULT_ON: Readonly<Record<GroupName, boolean>> = {
  Identity: true,
  Contact: true,
  Financial: true,
  Company: false,
  Password: true,
  Location: false,
  Network: false,
  Organization: false,
  'Low-signal': false,
};

/**
 * The defaults before version 1 of GROUP_DEFAULT_ON. Settings stored without
 * `groupDefaultsVersion` wrote every group out, so a stored value equal to
 * this default is taken as never changed and follows the current default.
 */
export const LEGACY_GROUP_DEFAULT_ON: Readonly<Record<GroupName, boolean>> = {
  Identity: true,
  Contact: true,
  Financial: true,
  Company: false,
  Password: true,
  Location: true,
  Network: true,
  Organization: true,
  'Low-signal': false,
};

/** Bumped whenever GROUP_DEFAULT_ON changes in a way stored settings should follow. */
export const GROUP_DEFAULTS_VERSION = 1;

const ENTITY_TO_GROUP: Partial<Record<EntityType, GroupName>> = {};
for (const [group, types] of Object.entries(GROUP_MEMBERS) as [GroupName, EntityType[]][]) {
  for (const type of types) {
    ENTITY_TO_GROUP[type] = group;
  }
}

export function groupForEntity(entityType: EntityType): GroupName | null {
  return ENTITY_TO_GROUP[entityType] ?? null;
}

export function entitiesForGroup(group: GroupName): readonly EntityType[] {
  return GROUP_MEMBERS[group];
}

export function defaultGroupsEnabled(): Record<GroupName, boolean> {
  return { ...GROUP_DEFAULT_ON };
}

/** Filter spans to only those whose group is enabled. */
export function filterByGroup(
  spans: import('./message-types').PiiSpan[],
  groupsEnabled: Record<GroupName, boolean>,
): import('./message-types').PiiSpan[] {
  return spans.filter((span) => {
    const group = groupForEntity(span.entity_type);
    return group !== null && groupsEnabled[group] !== false;
  });
}
