/**
 * ARVUM Phase 1B-1 — In-Memory Reference Implementation of ArvumRepositories
 *
 * Pure local reference adapter implementing all 11 frozen Phase 1A repository
 * interfaces. Zero database, HTTP, localStorage, or external service dependencies.
 *
 * ENFORCED INVARIANTS:
 * - Explicit non-empty farmId scoping on every tenant-scoped operation.
 * - Strict tenant isolation (no cross-tenant reads, writes, or supersessions).
 * - Defensive structuredClone() copies on every write and read.
 * - Idempotency key enforcement for sensor readings (conflicts throw).
 * - Classification-run hash separation for migration batches (multiple runs per batchHash).
 * - Safe single-transition supersession and invalidation chains.
 * - Append-only audit events, acknowledgements, readings, and weather snapshots.
 * - Delegation expiry and revocation enforcement.
 */

import {
  ApprovalDelegationSchema,
  ApprovalRecordSchema,
  AuditEventSchema,
  FarmMembershipSchema,
  FarmSchema,
  FarmerAcknowledgementSchema,
  FieldSchema,
  MigrationBatchSchema,
  QuarantineRecordSchema,
  RecommendationRecordSchema,
  SensorCalibrationSchema,
  SensorReadingSchema,
  WeatherSnapshotSchema,
  canonicalizeJson,
  parseStrictUtcMs,
} from '../contracts';
import type {
  AcknowledgementRepository,
  ApprovalDelegation,
  ApprovalDelegationRepository,
  ApprovalRecord,
  ApprovalRepository,
  ArvumRepositories,
  AuditEvent,
  AuditRepository,
  CalibrationRepository,
  DecisionInputSnapshot,
  Farm,
  FarmMembership,
  FarmRepository,
  FarmerAcknowledgement,
  Field,
  FieldRepository,
  MigrationBatch,
  MigrationRepository,
  QuarantineRecord,
  ReadingRepository,
  RecommendationRecord,
  RecommendationRepository,
  SensorCalibration,
  SensorReading,
  WeatherRepository,
  WeatherSnapshot,
} from '../contracts';

export type RepositoryErrorCode =
  | 'INVALID_FARM_ID'
  | 'INVALID_ARGUMENT'
  | 'VALIDATION_FAILED'
  | 'TENANT_MISMATCH'
  | 'DUPLICATE_ID'
  | 'IDEMPOTENCY_CONFLICT'
  | 'DUPLICATE_CLASSIFICATION_RUN_HASH'
  | 'NOT_FOUND'
  | 'FIELD_MISMATCH'
  | 'ALREADY_SUPERSEDED'
  | 'ALREADY_INVALIDATED'
  | 'ALREADY_REVOKED'
  | 'SELF_SUPERSESSION';

export class RepositoryError extends Error {
  public readonly code: RepositoryErrorCode;

  constructor(code: RepositoryErrorCode, message: string) {
    super(`${code}: ${message}`);
    this.name = 'RepositoryError';
    this.code = code;
  }
}

interface Sequenced<T> {
  seq: number;
  value: T;
}

function requireNonEmpty(value: string, label: string, code: RepositoryErrorCode): string {
  if (typeof value !== 'string' || value.trim().length === 0) {
    throw new RepositoryError(code, `${label} must be a non-empty string.`);
  }
  return value;
}

function requireFarmId(farmId: string): string {
  return requireNonEmpty(farmId, 'farmId', 'INVALID_FARM_ID');
}

function parseOrThrow<T>(
  label: string,
  result: { success: true; data: T } | { success: false; error: { issues: Array<{ path: PropertyKey[]; message: string }> } }
): T {
  if (!result.success) {
    const summary = result.error.issues
      .map((i) => `${i.path.map(String).join('.')}: ${i.message}`)
      .join('; ');
    throw new RepositoryError('VALIDATION_FAILED', `${label}: ${summary}`);
  }
  return result.data;
}

function compareDescByTimeThenSeq<T>(
  getTimeMs: (item: T) => number | null
): (a: Sequenced<T>, b: Sequenced<T>) => number {
  return (a, b) => {
    const tA = getTimeMs(a.value) ?? -Infinity;
    const tB = getTimeMs(b.value) ?? -Infinity;
    if (tB !== tA) return tB - tA;
    return b.seq - a.seq;
  };
}

function applyLimit<T>(items: T[], limit?: number): T[] {
  if (limit === undefined) return items;
  if (!Number.isInteger(limit) || limit < 0) {
    throw new RepositoryError(
      'INVALID_ARGUMENT',
      `limit must be a non-negative integer, got ${String(limit)}.`
    );
  }
  return items.slice(0, limit);
}

export function createInMemoryRepositories(): ArvumRepositories {
  let seqCounter = 0;
  const nextSeq = (): number => {
    seqCounter += 1;
    return seqCounter;
  };

  // Internal private stores — never exposed directly.
  const farmStore = new Map<string, Farm>();
  const membershipStore = new Map<string, Map<string, FarmMembership>>();
  const delegationStore = new Map<string, Map<string, Sequenced<ApprovalDelegation>>>();
  const fieldStore = new Map<string, Map<string, Field>>();
  const calibrationStore = new Map<string, Map<string, Sequenced<SensorCalibration>>>();
  const readingStore = new Map<string, Map<string, Sequenced<SensorReading>>>();
  const readingIdemStore = new Map<string, Map<string, string>>();
  const weatherStore = new Map<string, Map<string, Sequenced<WeatherSnapshot>>>();
  const recommendationStore = new Map<
    string,
    Map<string, Sequenced<RecommendationRecord<DecisionInputSnapshot>>>
  >();
  const acknowledgementStore = new Map<
    string,
    Map<string, Sequenced<FarmerAcknowledgement>>
  >();
  const approvalStore = new Map<string, Map<string, Sequenced<ApprovalRecord>>>();
  const auditStore = new Map<string, Map<string, Sequenced<AuditEvent>>>();
  const migrationByRunHash = new Map<
    string,
    Sequenced<{ batch: MigrationBatch; quarantine: QuarantineRecord[] }>
  >();
  const migrationByBatchId = new Map<string, string>();
  const migrationBySourceHash = new Map<string, string[]>();

  function getOrCreateMap<V>(root: Map<string, Map<string, V>>, farmId: string): Map<string, V> {
    let bucket = root.get(farmId);
    if (!bucket) {
      bucket = new Map<string, V>();
      root.set(farmId, bucket);
    }
    return bucket;
  }

  const farms: FarmRepository = {
    async getById(farmId: string): Promise<Farm | null> {
      requireFarmId(farmId);
      const found = farmStore.get(farmId);
      return found ? structuredClone(found) : null;
    },

    async listForUser(userId: string): Promise<Farm[]> {
      requireNonEmpty(userId, 'userId', 'INVALID_ARGUMENT');
      const results: Farm[] = [];
      for (const [farmId, members] of membershipStore.entries()) {
        const membership = members.get(userId);
        if (membership && membership.status === 'ACTIVE') {
          const farm = farmStore.get(farmId);
          if (farm) {
            results.push(structuredClone(farm));
          }
        }
      }
      return results.sort((a, b) => a.id.localeCompare(b.id));
    },

    async save(farm: Farm): Promise<void> {
      const valid = parseOrThrow('Farm', FarmSchema.safeParse(farm));
      requireFarmId(valid.id);
      farmStore.set(valid.id, structuredClone(valid));
    },

    async getMembership(farmId: string, userId: string): Promise<FarmMembership | null> {
      requireFarmId(farmId);
      requireNonEmpty(userId, 'userId', 'INVALID_ARGUMENT');
      const found = membershipStore.get(farmId)?.get(userId);
      return found ? structuredClone(found) : null;
    },

    async listMemberships(farmId: string): Promise<FarmMembership[]> {
      requireFarmId(farmId);
      const bucket = membershipStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .sort((a, b) => a.userId.localeCompare(b.userId))
        .map((m) => structuredClone(m));
    },

    async saveMembership(membership: FarmMembership): Promise<void> {
      const valid = parseOrThrow(
        'FarmMembership',
        FarmMembershipSchema.safeParse(membership)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(membershipStore, valid.farmId);
      bucket.set(valid.userId, structuredClone(valid));
    },
  };

  const delegations: ApprovalDelegationRepository = {
    async getById(farmId: string, delegationId: string): Promise<ApprovalDelegation | null> {
      requireFarmId(farmId);
      requireNonEmpty(delegationId, 'delegationId', 'INVALID_ARGUMENT');
      const found = delegationStore.get(farmId)?.get(delegationId);
      return found ? structuredClone(found.value) : null;
    },

    async listActiveForGrantee(
      farmId: string,
      granteeUserId: string,
      asOfUtc: string
    ): Promise<ApprovalDelegation[]> {
      requireFarmId(farmId);
      requireNonEmpty(granteeUserId, 'granteeUserId', 'INVALID_ARGUMENT');
      const asOfMs = parseStrictUtcMs(asOfUtc);
      if (asOfMs === null) {
        throw new RepositoryError(
          'INVALID_ARGUMENT',
          `asOfUtc must be strict UTC ISO-8601, got "${String(asOfUtc)}".`
        );
      }
      const bucket = delegationStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .filter(({ value }) => {
          if (value.granteeUserId !== granteeUserId) return false;
          if (value.revokedAtUtc !== null) return false;
          const grantedMs = parseStrictUtcMs(value.grantedAtUtc);
          const expiresMs = parseStrictUtcMs(value.expiresAtUtc);
          if (grantedMs === null || expiresMs === null) return false;
          return asOfMs >= grantedMs && asOfMs <= expiresMs;
        })
        .sort(compareDescByTimeThenSeq((d) => parseStrictUtcMs(d.grantedAtUtc)))
        .map((entry) => structuredClone(entry.value));
    },

    async append(delegation: ApprovalDelegation): Promise<void> {
      const valid = parseOrThrow(
        'ApprovalDelegation',
        ApprovalDelegationSchema.safeParse(delegation)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(delegationStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Delegation "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },

    async revoke(
      farmId: string,
      delegationId: string,
      revokedByUserId: string,
      revokedAtUtc: string,
      revokedReason: string
    ): Promise<void> {
      requireFarmId(farmId);
      requireNonEmpty(delegationId, 'delegationId', 'INVALID_ARGUMENT');
      requireNonEmpty(revokedByUserId, 'revokedByUserId', 'INVALID_ARGUMENT');
      requireNonEmpty(revokedReason, 'revokedReason', 'INVALID_ARGUMENT');
      const revokedMs = parseStrictUtcMs(revokedAtUtc);
      if (revokedMs === null) {
        throw new RepositoryError(
          'INVALID_ARGUMENT',
          `revokedAtUtc must be strict UTC ISO-8601, got "${String(revokedAtUtc)}".`
        );
      }
      const entry = delegationStore.get(farmId)?.get(delegationId);
      if (!entry) {
        throw new RepositoryError(
          'NOT_FOUND',
          `Delegation "${delegationId}" not found in farm "${farmId}".`
        );
      }
      if (entry.value.revokedAtUtc !== null) {
        throw new RepositoryError(
          'ALREADY_REVOKED',
          `Delegation "${delegationId}" is already revoked.`
        );
      }
      const grantedMs = parseStrictUtcMs(entry.value.grantedAtUtc);
      if (grantedMs === null || revokedMs < grantedMs) {
        throw new RepositoryError(
          'INVALID_ARGUMENT',
          'revokedAtUtc must be >= grantedAtUtc.'
        );
      }
      entry.value = structuredClone({
        ...entry.value,
        revokedAtUtc,
        revokedByUserId,
        revokedReason,
      });
    },
  };

  const fields: FieldRepository = {
    async getById(farmId: string, fieldId: string): Promise<Field | null> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const found = fieldStore.get(farmId)?.get(fieldId);
      return found ? structuredClone(found) : null;
    },

    async listByFarm(farmId: string): Promise<Field[]> {
      requireFarmId(farmId);
      const bucket = fieldStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .sort((a, b) => a.id.localeCompare(b.id))
        .map((f) => structuredClone(f));
    },

    async save(field: Field): Promise<void> {
      const valid = parseOrThrow('Field', FieldSchema.safeParse(field));
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(fieldStore, valid.farmId);
      bucket.set(valid.id, structuredClone(valid));
    },

    async delete(farmId: string, fieldId: string): Promise<void> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      fieldStore.get(farmId)?.delete(fieldId);
    },
  };

  const calibrations: CalibrationRepository = {
    async getActiveForField(
      farmId: string,
      fieldId: string
    ): Promise<SensorCalibration | null> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = calibrationStore.get(farmId);
      if (!bucket) return null;
      const active = Array.from(bucket.values())
        .filter(
          (entry) =>
            entry.value.fieldId === fieldId && entry.value.supersededById === null
        )
        .sort(compareDescByTimeThenSeq((c) => parseStrictUtcMs(c.effectiveFromUtc)));
      return active.length > 0 ? structuredClone(active[0].value) : null;
    },

    async listByField(
      farmId: string,
      fieldId: string
    ): Promise<SensorCalibration[]> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = calibrationStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .filter((entry) => entry.value.fieldId === fieldId)
        .sort(compareDescByTimeThenSeq((c) => parseStrictUtcMs(c.effectiveFromUtc)))
        .map((entry) => structuredClone(entry.value));
    },

    async append(calibration: SensorCalibration): Promise<void> {
      const valid = parseOrThrow(
        'SensorCalibration',
        SensorCalibrationSchema.safeParse(calibration)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(calibrationStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Calibration "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },

    async markSuperseded(
      farmId: string,
      calibrationId: string,
      supersededById: string
    ): Promise<void> {
      requireFarmId(farmId);
      requireNonEmpty(calibrationId, 'calibrationId', 'INVALID_ARGUMENT');
      requireNonEmpty(supersededById, 'supersededById', 'INVALID_ARGUMENT');
      if (calibrationId === supersededById) {
        throw new RepositoryError(
          'SELF_SUPERSESSION',
          `Calibration "${calibrationId}" cannot supersede itself.`
        );
      }
      const bucket = calibrationStore.get(farmId);
      const target = bucket?.get(calibrationId);
      const replacement = bucket?.get(supersededById);
      if (!target || !replacement) {
        throw new RepositoryError(
          'NOT_FOUND',
          `Both calibration "${calibrationId}" and "${supersededById}" must exist in farm "${farmId}".`
        );
      }
      if (target.value.fieldId !== replacement.value.fieldId) {
        throw new RepositoryError(
          'FIELD_MISMATCH',
          'Superseding calibration must belong to the same fieldId.'
        );
      }
      if (target.value.supersededById !== null) {
        throw new RepositoryError(
          'ALREADY_SUPERSEDED',
          `Calibration "${calibrationId}" is already superseded.`
        );
      }
      target.value = structuredClone({
        ...target.value,
        supersededById,
      });
    },
  };

  const readings: ReadingRepository = {
    async getLatestForField(
      farmId: string,
      fieldId: string
    ): Promise<SensorReading | null> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = readingStore.get(farmId);
      if (!bucket) return null;
      const matches = Array.from(bucket.values())
        .filter((entry) => entry.value.fieldId === fieldId)
        .sort(
          compareDescByTimeThenSeq((r) =>
            parseStrictUtcMs(r.observedAtUtc ?? r.ingestedAtUtc)
          )
        );
      return matches.length > 0 ? structuredClone(matches[0].value) : null;
    },

    async getByIdempotencyKey(
      farmId: string,
      idempotencyKey: string
    ): Promise<SensorReading | null> {
      requireFarmId(farmId);
      requireNonEmpty(idempotencyKey, 'idempotencyKey', 'INVALID_ARGUMENT');
      const readingId = readingIdemStore.get(farmId)?.get(idempotencyKey);
      if (!readingId) return null;
      const found = readingStore.get(farmId)?.get(readingId);
      return found ? structuredClone(found.value) : null;
    },

    async listByField(
      farmId: string,
      fieldId: string,
      options?: { limit?: number; sinceUtc?: string }
    ): Promise<SensorReading[]> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      let sinceMs: number | null = null;
      if (options?.sinceUtc !== undefined) {
        sinceMs = parseStrictUtcMs(options.sinceUtc);
        if (sinceMs === null) {
          throw new RepositoryError(
            'INVALID_ARGUMENT',
            `sinceUtc must be strict UTC ISO-8601, got "${String(options.sinceUtc)}".`
          );
        }
      }
      const bucket = readingStore.get(farmId);
      if (!bucket) return [];
      const sorted = Array.from(bucket.values())
        .filter((entry) => {
          if (entry.value.fieldId !== fieldId) return false;
          if (sinceMs !== null) {
            const ts = parseStrictUtcMs(
              entry.value.observedAtUtc ?? entry.value.ingestedAtUtc
            );
            return ts !== null && ts >= sinceMs;
          }
          return true;
        })
        .sort(
          compareDescByTimeThenSeq((r) =>
            parseStrictUtcMs(r.observedAtUtc ?? r.ingestedAtUtc)
          )
        )
        .map((entry) => structuredClone(entry.value));
      return applyLimit(sorted, options?.limit);
    },

    async append(reading: SensorReading): Promise<void> {
      const valid = parseOrThrow(
        'SensorReading',
        SensorReadingSchema.safeParse(reading)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(readingStore, valid.farmId);
      const idemBucket = getOrCreateMap(readingIdemStore, valid.farmId);

      if (valid.idempotencyKey !== null) {
        const existingId = idemBucket.get(valid.idempotencyKey);
        if (existingId !== undefined) {
          const existing = bucket.get(existingId);
          if (
            existing &&
            canonicalizeJson(existing.value) === canonicalizeJson(valid)
          ) {
            return;
          }
          throw new RepositoryError(
            'IDEMPOTENCY_CONFLICT',
            `Idempotency key "${valid.idempotencyKey}" already used with a different reading in farm "${valid.farmId}".`
          );
        }
      }

      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Reading "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }

      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
      if (valid.idempotencyKey !== null) {
        idemBucket.set(valid.idempotencyKey, valid.id);
      }
    },
  };

  const weather: WeatherRepository = {
    async getLatestForFarm(farmId: string): Promise<WeatherSnapshot | null> {
      requireFarmId(farmId);
      const bucket = weatherStore.get(farmId);
      if (!bucket) return null;
      const sorted = Array.from(bucket.values()).sort(
        compareDescByTimeThenSeq(
          (w) => parseStrictUtcMs(w.issuedAtUtc ?? w.validToUtc)
        )
      );
      return sorted.length > 0 ? structuredClone(sorted[0].value) : null;
    },

    async getById(farmId: string, snapshotId: string): Promise<WeatherSnapshot | null> {
      requireFarmId(farmId);
      requireNonEmpty(snapshotId, 'snapshotId', 'INVALID_ARGUMENT');
      const found = weatherStore.get(farmId)?.get(snapshotId);
      return found ? structuredClone(found.value) : null;
    },

    async append(snapshot: WeatherSnapshot): Promise<void> {
      const valid = parseOrThrow(
        'WeatherSnapshot',
        WeatherSnapshotSchema.safeParse(snapshot)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(weatherStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `WeatherSnapshot "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },
  };

  const recommendations: RecommendationRepository = {
    async getLatestForField(
      farmId: string,
      fieldId: string
    ): Promise<RecommendationRecord<DecisionInputSnapshot> | null> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = recommendationStore.get(farmId);
      if (!bucket) return null;
      const active = Array.from(bucket.values())
        .filter(
          (entry) =>
            entry.value.fieldId === fieldId && entry.value.supersededById === null
        )
        .sort(compareDescByTimeThenSeq((r) => parseStrictUtcMs(r.evaluatedAtUtc)));
      return active.length > 0 ? structuredClone(active[0].value) : null;
    },

    async getById(
      farmId: string,
      recommendationId: string
    ): Promise<RecommendationRecord<DecisionInputSnapshot> | null> {
      requireFarmId(farmId);
      requireNonEmpty(recommendationId, 'recommendationId', 'INVALID_ARGUMENT');
      const found = recommendationStore.get(farmId)?.get(recommendationId);
      return found ? structuredClone(found.value) : null;
    },

    async listByField(
      farmId: string,
      fieldId: string,
      options?: { limit?: number }
    ): Promise<Array<RecommendationRecord<DecisionInputSnapshot>>> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = recommendationStore.get(farmId);
      if (!bucket) return [];
      const sorted = Array.from(bucket.values())
        .filter((entry) => entry.value.fieldId === fieldId)
        .sort(compareDescByTimeThenSeq((r) => parseStrictUtcMs(r.evaluatedAtUtc)))
        .map((entry) => structuredClone(entry.value));
      return applyLimit(sorted, options?.limit);
    },

    async append(
      record: RecommendationRecord<DecisionInputSnapshot>
    ): Promise<void> {
      const valid = parseOrThrow(
        'RecommendationRecord',
        RecommendationRecordSchema.safeParse(record)
      ) as RecommendationRecord<DecisionInputSnapshot>;
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(recommendationStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Recommendation "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },

    async markSuperseded(
      farmId: string,
      recommendationId: string,
      supersededById: string
    ): Promise<void> {
      requireFarmId(farmId);
      requireNonEmpty(recommendationId, 'recommendationId', 'INVALID_ARGUMENT');
      requireNonEmpty(supersededById, 'supersededById', 'INVALID_ARGUMENT');
      if (recommendationId === supersededById) {
        throw new RepositoryError(
          'SELF_SUPERSESSION',
          `Recommendation "${recommendationId}" cannot supersede itself.`
        );
      }
      const bucket = recommendationStore.get(farmId);
      const target = bucket?.get(recommendationId);
      const replacement = bucket?.get(supersededById);
      if (!target || !replacement) {
        throw new RepositoryError(
          'NOT_FOUND',
          `Both recommendation "${recommendationId}" and "${supersededById}" must exist in farm "${farmId}".`
        );
      }
      if (target.value.fieldId !== replacement.value.fieldId) {
        throw new RepositoryError(
          'FIELD_MISMATCH',
          'Superseding recommendation must belong to the same fieldId.'
        );
      }
      if (target.value.supersededById !== null) {
        throw new RepositoryError(
          'ALREADY_SUPERSEDED',
          `Recommendation "${recommendationId}" is already superseded.`
        );
      }
      target.value = structuredClone({
        ...target.value,
        supersededById,
      });
    },
  };

  const acknowledgements: AcknowledgementRepository = {
    async listByRecommendation(
      farmId: string,
      recommendationId: string
    ): Promise<FarmerAcknowledgement[]> {
      requireFarmId(farmId);
      requireNonEmpty(recommendationId, 'recommendationId', 'INVALID_ARGUMENT');
      const bucket = acknowledgementStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .filter((entry) => entry.value.recommendationId === recommendationId)
        .sort(compareDescByTimeThenSeq((a) => parseStrictUtcMs(a.acknowledgedAtUtc)))
        .map((entry) => structuredClone(entry.value));
    },

    async append(acknowledgement: FarmerAcknowledgement): Promise<void> {
      const valid = parseOrThrow(
        'FarmerAcknowledgement',
        FarmerAcknowledgementSchema.safeParse(acknowledgement)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(acknowledgementStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Acknowledgement "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },
  };

  const approvals: ApprovalRepository = {
    async getLatestForRecommendation(
      farmId: string,
      recommendationId: string
    ): Promise<ApprovalRecord | null> {
      requireFarmId(farmId);
      requireNonEmpty(recommendationId, 'recommendationId', 'INVALID_ARGUMENT');
      const bucket = approvalStore.get(farmId);
      if (!bucket) return null;
      const matches = Array.from(bucket.values())
        .filter((entry) => entry.value.recommendationId === recommendationId)
        .sort(compareDescByTimeThenSeq((a) => parseStrictUtcMs(a.decidedAtUtc)));
      return matches.length > 0 ? structuredClone(matches[0].value) : null;
    },

    async listByField(farmId: string, fieldId: string): Promise<ApprovalRecord[]> {
      requireFarmId(farmId);
      requireNonEmpty(fieldId, 'fieldId', 'INVALID_ARGUMENT');
      const bucket = approvalStore.get(farmId);
      if (!bucket) return [];
      return Array.from(bucket.values())
        .filter((entry) => entry.value.fieldId === fieldId)
        .sort(compareDescByTimeThenSeq((a) => parseStrictUtcMs(a.decidedAtUtc)))
        .map((entry) => structuredClone(entry.value));
    },

    async append(approval: ApprovalRecord): Promise<void> {
      const valid = parseOrThrow(
        'ApprovalRecord',
        ApprovalRecordSchema.safeParse(approval)
      );
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(approvalStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `Approval "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },

    async markInvalidated(
      farmId: string,
      approvalId: string,
      reason: NonNullable<ApprovalRecord['invalidationReason']>
    ): Promise<void> {
      requireFarmId(farmId);
      requireNonEmpty(approvalId, 'approvalId', 'INVALID_ARGUMENT');
      const entry = approvalStore.get(farmId)?.get(approvalId);
      if (!entry) {
        throw new RepositoryError(
          'NOT_FOUND',
          `Approval "${approvalId}" not found in farm "${farmId}".`
        );
      }
      if (entry.value.invalidationReason !== null) {
        throw new RepositoryError(
          'ALREADY_INVALIDATED',
          `Approval "${approvalId}" is already invalidated with reason ${entry.value.invalidationReason}.`
        );
      }
      entry.value = structuredClone({
        ...entry.value,
        invalidationReason: reason,
      });
    },
  };

  const audit: AuditRepository = {
    async listByFarm(
      farmId: string,
      options?: { limit?: number }
    ): Promise<AuditEvent[]> {
      requireFarmId(farmId);
      const bucket = auditStore.get(farmId);
      if (!bucket) return [];
      const sorted = Array.from(bucket.values())
        .sort(compareDescByTimeThenSeq((e) => parseStrictUtcMs(e.occurredAtUtc)))
        .map((entry) => structuredClone(entry.value));
      return applyLimit(sorted, options?.limit);
    },

    async append(event: AuditEvent): Promise<void> {
      const valid = parseOrThrow('AuditEvent', AuditEventSchema.safeParse(event));
      requireFarmId(valid.farmId);
      const bucket = getOrCreateMap(auditStore, valid.farmId);
      if (bucket.has(valid.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `AuditEvent "${valid.id}" already exists in farm "${valid.farmId}".`
        );
      }
      bucket.set(valid.id, { seq: nextSeq(), value: structuredClone(valid) });
    },
  };

  const migrations: MigrationRepository = {
    async getBatchByHash(batchHash: string): Promise<MigrationBatch | null> {
      requireNonEmpty(batchHash, 'batchHash', 'INVALID_ARGUMENT');
      const runHashes = migrationBySourceHash.get(batchHash);
      if (!runHashes || runHashes.length === 0) return null;
      const entries = runHashes
        .map((h) => migrationByRunHash.get(h))
        .filter(
          (
            e
          ): e is Sequenced<{
            batch: MigrationBatch;
            quarantine: QuarantineRecord[];
          }> => e !== undefined
        )
        .sort(
          compareDescByTimeThenSeq((item) =>
            parseStrictUtcMs(item.batch.createdAtUtc)
          )
        );
      return entries.length > 0 ? structuredClone(entries[0].value.batch) : null;
    },

    async listBatchesBySourceHash(batchHash: string): Promise<MigrationBatch[]> {
      requireNonEmpty(batchHash, 'batchHash', 'INVALID_ARGUMENT');
      const runHashes = migrationBySourceHash.get(batchHash);
      if (!runHashes || runHashes.length === 0) return [];
      return runHashes
        .map((h) => migrationByRunHash.get(h))
        .filter(
          (
            e
          ): e is Sequenced<{
            batch: MigrationBatch;
            quarantine: QuarantineRecord[];
          }> => e !== undefined
        )
        .sort(
          compareDescByTimeThenSeq((item) =>
            parseStrictUtcMs(item.batch.createdAtUtc)
          )
        )
        .map((entry) => structuredClone(entry.value.batch));
    },

    async getBatchByClassificationRunHash(
      classificationRunHash: string
    ): Promise<MigrationBatch | null> {
      requireNonEmpty(
        classificationRunHash,
        'classificationRunHash',
        'INVALID_ARGUMENT'
      );
      const entry = migrationByRunHash.get(classificationRunHash);
      return entry ? structuredClone(entry.value.batch) : null;
    },

    async saveDryRunBatch(
      batch: MigrationBatch,
      quarantine: QuarantineRecord[]
    ): Promise<void> {
      const validBatch = parseOrThrow(
        'MigrationBatch',
        MigrationBatchSchema.safeParse(batch)
      );
      const validQuarantine = quarantine.map((q, idx) =>
        parseOrThrow(
          `QuarantineRecord[${idx}]`,
          QuarantineRecordSchema.safeParse(q)
        )
      );
      for (const q of validQuarantine) {
        if (q.batchId !== validBatch.id) {
          throw new RepositoryError(
            'INVALID_ARGUMENT',
            `QuarantineRecord "${q.id}" batchId (${q.batchId}) does not match batch.id (${validBatch.id}).`
          );
        }
      }

      const existing = migrationByRunHash.get(validBatch.classificationRunHash);
      if (existing) {
        const sameBatch =
          canonicalizeJson(existing.value.batch) ===
          canonicalizeJson(validBatch);
        const sameQuarantine =
          canonicalizeJson(existing.value.quarantine) ===
          canonicalizeJson(validQuarantine);
        if (sameBatch && sameQuarantine) {
          return; // Exact idempotent replay
        }
        throw new RepositoryError(
          'DUPLICATE_CLASSIFICATION_RUN_HASH',
          `classificationRunHash "${validBatch.classificationRunHash}" already exists with a different payload.`
        );
      }

      if (migrationByBatchId.has(validBatch.id)) {
        throw new RepositoryError(
          'DUPLICATE_ID',
          `MigrationBatch id "${validBatch.id}" already exists for another run.`
        );
      }

      migrationByRunHash.set(validBatch.classificationRunHash, {
        seq: nextSeq(),
        value: {
          batch: structuredClone(validBatch),
          quarantine: structuredClone(validQuarantine),
        },
      });
      migrationByBatchId.set(validBatch.id, validBatch.classificationRunHash);

      const list = migrationBySourceHash.get(validBatch.batchHash) ?? [];
      list.push(validBatch.classificationRunHash);
      migrationBySourceHash.set(validBatch.batchHash, list);
    },
  };

  return {
    farms,
    delegations,
    fields,
    calibrations,
    readings,
    weather,
    recommendations,
    acknowledgements,
    approvals,
    audit,
    migrations,
  };
}
