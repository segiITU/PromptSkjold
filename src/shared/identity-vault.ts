/**
 * Privacy Guardrail — Identity Vault
 *
 * Global, cross-session, cross-provider mapping between detected PII and
 * the values used to anonymise it. The vault gives three properties that a
 * conversation-scoped EntityMap cannot:
 *
 *   1. **Consistency** — pasting "John Doe" today in ChatGPT and tomorrow in
 *      Claude resolves to the same placeholder, so the LLM sees a stable
 *      identity across sessions and the de-anonymisation step never
 *      ambiguates.
 *   2. **User control** — every record is inspectable and editable from the
 *      options page. The user owns the table; pinned records are immune
 *      to automatic mutation.
 *
 * Each record's replacement is its typed placeholder (`[PERSON_3]`).
 *
 * Storage uses a single `chrome.storage.local` key (`pg_identity_vault`).
 * Records are looked up by both exact original text and a normalised key
 * (lowercase + collapsed whitespace) so that "John Doe" and "john doe"
 * resolve to the same identity.
 *
 * The vault is intentionally NOT placed in `chrome.storage.sync` — vault
 * contents are plaintext PII and must not be replicated across devices
 * without an explicit user action (export/import, future feature).
 */

import { ENTITY_TYPES, type EntityType, type PiiSpan } from './message-types';
import { placeholder } from './constants';

/** A single identity stored in the vault. */
export interface IdentityRecord {
  /** Stable identifier (UUIDv4-ish) — used by UI to address the record. */
  id: string;
  /** Original text exactly as first observed. Whitespace preserved. */
  originalText: string;
  /** Normalised form used for lookup: lowercase, collapsed whitespace. */
  normalizedKey: string;
  /** Entity type assigned at creation; user can edit later. */
  entityType: EntityType;
  /** Typed placeholder (e.g. `[PERSON_3]`): what the anonymiser emits for this record. */
  placeholder: string;
  /** When pinned, automated logic must not mutate this record. The user
   *  is the only writer. Pinned records survive "Clear unused" actions. */
  pinned: boolean;
  /** Free-text note set by the user. Optional. */
  notes?: string;
  /** Wall-clock millis. */
  createdAt: number;
  updatedAt: number;
  lastSeenAt: number;
  /** How often the record has been hit by the anonymiser. */
  usageCount: number;
}

/** Persisted shape of the entire vault. */
export interface IdentityVaultData {
  records: IdentityRecord[];
  /** Monotonic per-type counters used to number placeholders. Lives at vault
   *  scope so numbering is consistent across conversations and providers. */
  counters: Partial<Record<EntityType, number>>;
  /** Schema version for future migrations. */
  version: number;
}

const VAULT_STORAGE_KEY = 'pg_identity_vault';

/**
 * Entries the user has not pinned are removed this long after they were last used. The vault holds original
 * values in plain text, so it should not keep them for longer than they are likely to be needed.
 */
export const VAULT_RETENTION_DAYS = 90;
export const VAULT_RETENTION_MS = VAULT_RETENTION_DAYS * 24 * 60 * 60 * 1000;

/**
 * Remove unpinned entries last used more than {@link VAULT_RETENTION_MS} ago. Returns how many were removed.
 * The counters stay, so a removed entry's placeholder number is never handed to another value.
 */
export function dropExpiredRecords(data: IdentityVaultData, now: number = Date.now()): number {
  const before = data.records.length;
  data.records = data.records.filter((record) => record.pinned || now - record.lastSeenAt <= VAULT_RETENTION_MS);
  return before - data.records.length;
}
const CURRENT_SCHEMA_VERSION = 1;

/** Fresh, empty vault state. */
export function emptyVaultData(): IdentityVaultData {
  return { records: [], counters: {}, version: CURRENT_SCHEMA_VERSION };
}

/** Normalise text for lookup: trim + collapse whitespace + lowercase. */
export function normalizeKey(text: string): string {
  return text.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** Generate a record id: a random UUID where the platform has one, a timestamp and
 *  `Math.random` suffix where it does not (older test runners). */
function makeId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') return `pg-${crypto.randomUUID()}`;
  const rand = Math.random().toString(36).slice(2, 10);
  return `pg-${Date.now().toString(36)}-${rand}`;
}

/** Validate that a parsed value is a usable record. Used during load to
 *  drop malformed entries instead of crashing the extension. Fields left by
 *  older versions (the made-up "synthetic" values) are ignored and dropped
 *  by {@link toRecord}. */
export function isIdentityRecord(value: unknown): value is IdentityRecord {
  if (!value || typeof value !== 'object') return false;
  const r = value as Partial<IdentityRecord>;
  return (
    typeof r.id === 'string' && r.id.length > 0 &&
    typeof r.originalText === 'string' && normalizeKey(r.originalText).length > 0 &&
    r.normalizedKey === normalizeKey(r.originalText) &&
    ENTITY_TYPES.includes(r.entityType as EntityType) &&
    typeof r.placeholder === 'string' && /^\[[A-Z_]+_[1-9]\d*\]$/.test(r.placeholder) &&
    ENTITY_TYPES.includes(/^\[([A-Z_]+)_\d+\]$/.exec(r.placeholder)?.[1] as EntityType) &&
    Number.isSafeInteger(Number(/_(\d+)\]$/.exec(r.placeholder)?.[1])) &&
    typeof r.pinned === 'boolean' &&
    typeof r.createdAt === 'number' && Number.isFinite(r.createdAt) &&
    typeof r.updatedAt === 'number' && Number.isFinite(r.updatedAt) &&
    typeof r.lastSeenAt === 'number' && Number.isFinite(r.lastSeenAt) &&
    Number.isSafeInteger(r.usageCount) && r.usageCount! >= 0 &&
    (r.notes === undefined || typeof r.notes === 'string')
  );
}

/** Just the fields a record has now; leftovers from older versions are not carried along. */
export function toRecord(r: IdentityRecord): IdentityRecord {
  const record: IdentityRecord = {
    id: r.id,
    originalText: r.originalText,
    normalizedKey: r.normalizedKey,
    entityType: r.entityType,
    placeholder: r.placeholder,
    pinned: r.pinned,
    createdAt: r.createdAt,
    updatedAt: r.updatedAt,
    lastSeenAt: r.lastSeenAt,
    usageCount: r.usageCount,
  };
  if (r.notes !== undefined) record.notes = r.notes;
  return record;
}

/**
 * Load the vault from chrome.storage.local. Always returns a usable
 * IdentityVaultData (synthesises an empty one if storage is empty or the
 * stored value is corrupted).
 */
export async function loadIdentityVault(): Promise<IdentityVaultData> {
  // chrome may be undefined in non-extension contexts (e.g. tests without
  // the harness). Caller is expected to mock it; we just return empty.
  if (typeof chrome === 'undefined' || !chrome.storage?.local) {
    return emptyVaultData();
  }
  const result = await chrome.storage.local.get(VAULT_STORAGE_KEY);
  const stored = result[VAULT_STORAGE_KEY];
  if (!stored || typeof stored !== 'object') return emptyVaultData();

  const records = Array.isArray(stored.records)
    ? stored.records.filter(isIdentityRecord).map(toRecord)
    : [];
  const counters: Partial<Record<EntityType, number>> = {};
  if (stored.counters && typeof stored.counters === 'object') {
    for (const [k, v] of Object.entries(stored.counters)) {
      if (ENTITY_TYPES.includes(k as EntityType) && typeof v === 'number' && v >= 0 && Number.isSafeInteger(v)) {
        counters[k as EntityType] = v;
      }
    }
  }
  return {
    records,
    counters,
    version: typeof stored.version === 'number' ? stored.version : CURRENT_SCHEMA_VERSION,
  };
}

/** Storage boundary for the background vault owner. UI/content use vault-client operations, never snapshots. */
export async function saveIdentityVault(data: IdentityVaultData): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.set({ [VAULT_STORAGE_KEY]: data });
}

/** Clear all vault contents. Used by debug/reset paths. */
export async function clearIdentityVault(): Promise<void> {
  if (typeof chrome === 'undefined' || !chrome.storage?.local) return;
  await chrome.storage.local.remove(VAULT_STORAGE_KEY);
}

/** Look up a record by normalised key + entity type. Returns undefined if
 *  there is no match. Lookup is intentionally type-scoped so the same text
 *  detected as different types (e.g. ambiguous "Berlin" — LOCATION vs
 *  ORGANIZATION) yields independent records. */
export function findRecord(
  data: IdentityVaultData,
  text: string,
  entityType: EntityType,
): IdentityRecord | undefined {
  const key = normalizeKey(text);
  return data.records.find(
    (r) => r.entityType === entityType && r.normalizedKey === key,
  );
}

/** All records, sorted most-recently-seen first. Cheap to compute and
 *  convenient for UI rendering. */
export function recordsByRecency(data: IdentityVaultData): IdentityRecord[] {
  return [...data.records].sort((a, b) => b.lastSeenAt - a.lastSeenAt);
}

/** Internal helper — number the next placeholder of a type. Bumps the counter. */
function provisionPlaceholder(data: IdentityVaultData, entityType: EntityType): string {
  const idx = (data.counters[entityType] ?? 0) + 1;
  if (!Number.isSafeInteger(idx) || idx < 1) throw new Error('Identity counter exhausted.');
  data.counters[entityType] = idx;
  return placeholder(entityType, idx);
}

/**
 * Result of upsertEntity: tells the caller whether a new record was
 * created so the UI can show feedback ("Added 'John Doe' to the vault").
 */
export interface UpsertResult {
  record: IdentityRecord;
  created: boolean;
}

/**
 * Look up or create a record for a detected span. The vault counter is
 * advanced only on creation, so re-pasting the same name many times never
 * inflates the placeholder index.
 *
 * Caller is responsible for persisting the updated `data` afterwards via
 * `saveIdentityVault`. Batching multiple upserts before a single save is
 * recommended to minimise storage round-trips.
 *
 * @param data — vault state, mutated in place.
 * @param span — detected PII span (text + entity type are the primary
 *   inputs; score and offsets are recorded only for telemetry).
 * @param now — current timestamp; injected for deterministic tests.
 */
export function upsertEntity(
  data: IdentityVaultData,
  span: PiiSpan,
  now: number = Date.now(),
): UpsertResult {
  const existing = findRecord(data, span.text, span.entity_type);
  if (existing) {
    existing.lastSeenAt = now;
    existing.usageCount += 1;
    // Update updatedAt only when a non-trivial mutation happens; bumping
    // it on every paste would make "recently edited" sorting useless.
    return { record: existing, created: false };
  }

  const record: IdentityRecord = {
    id: makeId(),
    originalText: span.text,
    normalizedKey: normalizeKey(span.text),
    entityType: span.entity_type,
    placeholder: provisionPlaceholder(data, span.entity_type),
    pinned: false,
    createdAt: now,
    updatedAt: now,
    lastSeenAt: now,
    usageCount: 1,
  };
  data.records.push(record);
  return { record, created: true };
}

/** Update fields on a record by id. Returns the updated record, or
 *  undefined if no matching id exists. */
export function updateRecord(
  data: IdentityVaultData,
  id: string,
  patch: Partial<Pick<IdentityRecord, 'pinned' | 'notes' | 'entityType'>>,
  now: number = Date.now(),
): IdentityRecord | undefined {
  const record = data.records.find((r) => r.id === id);
  if (!record) return undefined;

  if (patch.pinned !== undefined) {
    record.pinned = patch.pinned;
  }
  if (patch.notes !== undefined) {
    record.notes = patch.notes;
  }
  if (patch.entityType !== undefined) {
    record.entityType = patch.entityType;
  }
  record.updatedAt = now;
  return record;
}

/** Delete a record by id. Returns true if removed, false if no such id. */
export function deleteRecord(data: IdentityVaultData, id: string): boolean {
  const idx = data.records.findIndex((r) => r.id === id);
  if (idx === -1) return false;
  data.records.splice(idx, 1);
  return true;
}
