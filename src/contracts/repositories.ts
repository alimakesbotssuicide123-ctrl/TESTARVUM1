/**
 * ARVUM Phase 1A — Portable Repository Interfaces
 *
 * Interfaces ONLY — zero Supabase, Firebase, PostgreSQL, HTTP, or localStorage
 * adapter implementations exist in Phase 1A.
 * Every tenant-scoped method explicitly requires farmId to prevent cross-tenant leakage.
 */

import type {
  ApprovalDelegation,
  ApprovalRecord,
  AuditEvent,
  Farm,
  FarmMembership,
  FarmerAcknowledgement,
  Field,
  MigrationBatch,
  QuarantineRecord,
  RecommendationRecord,
  SensorCalibration,
  SensorReading,
  WeatherSnapshot,
} from './entities';
import type { DecisionInputSnapshot } from './snapshot';

export interface FarmRepository {
  getById(farmId: string): Promise<Farm | null>;
  listForUser(userId: string): Promise<Farm[]>;
  save(farm: Farm): Promise<void>;
  getMembership(farmId: string, userId: string): Promise<FarmMembership | null>;
  listMemberships(farmId: string): Promise<FarmMembership[]>;
  saveMembership(membership: FarmMembership): Promise<void>;
}

export interface ApprovalDelegationRepository {
  getById(farmId: string, delegationId: string): Promise<ApprovalDelegation | null>;
  listActiveForGrantee(
    farmId: string,
    granteeUserId: string,
    asOfUtc: string
  ): Promise<ApprovalDelegation[]>;
  append(delegation: ApprovalDelegation): Promise<void>;
  revoke(
    farmId: string,
    delegationId: string,
    revokedByUserId: string,
    revokedAtUtc: string,
    revokedReason: string
  ): Promise<void>;
}

export interface FieldRepository {
  getById(farmId: string, fieldId: string): Promise<Field | null>;
  listByFarm(farmId: string): Promise<Field[]>;
  save(field: Field): Promise<void>;
  delete(farmId: string, fieldId: string): Promise<void>;
}

export interface CalibrationRepository {
  getActiveForField(
    farmId: string,
    fieldId: string
  ): Promise<SensorCalibration | null>;
  listByField(farmId: string, fieldId: string): Promise<SensorCalibration[]>;
  append(calibration: SensorCalibration): Promise<void>;
  markSuperseded(
    farmId: string,
    calibrationId: string,
    supersededById: string
  ): Promise<void>;
}

export interface ReadingRepository {
  getLatestForField(
    farmId: string,
    fieldId: string
  ): Promise<SensorReading | null>;
  getByIdempotencyKey(
    farmId: string,
    idempotencyKey: string
  ): Promise<SensorReading | null>;
  listByField(
    farmId: string,
    fieldId: string,
    options?: { limit?: number; sinceUtc?: string }
  ): Promise<SensorReading[]>;
  append(reading: SensorReading): Promise<void>;
}

export interface WeatherRepository {
  getLatestForFarm(farmId: string): Promise<WeatherSnapshot | null>;
  getById(farmId: string, snapshotId: string): Promise<WeatherSnapshot | null>;
  append(snapshot: WeatherSnapshot): Promise<void>;
}

export interface RecommendationRepository {
  getLatestForField(
    farmId: string,
    fieldId: string
  ): Promise<RecommendationRecord<DecisionInputSnapshot> | null>;
  getById(
    farmId: string,
    recommendationId: string
  ): Promise<RecommendationRecord<DecisionInputSnapshot> | null>;
  listByField(
    farmId: string,
    fieldId: string,
    options?: { limit?: number }
  ): Promise<Array<RecommendationRecord<DecisionInputSnapshot>>>;
  append(
    record: RecommendationRecord<DecisionInputSnapshot>
  ): Promise<void>;
  markSuperseded(
    farmId: string,
    recommendationId: string,
    supersededById: string
  ): Promise<void>;
}

export interface AcknowledgementRepository {
  listByRecommendation(
    farmId: string,
    recommendationId: string
  ): Promise<FarmerAcknowledgement[]>;
  append(acknowledgement: FarmerAcknowledgement): Promise<void>;
}

export interface ApprovalRepository {
  getLatestForRecommendation(
    farmId: string,
    recommendationId: string
  ): Promise<ApprovalRecord | null>;
  listByField(farmId: string, fieldId: string): Promise<ApprovalRecord[]>;
  append(approval: ApprovalRecord): Promise<void>;
  markInvalidated(
    farmId: string,
    approvalId: string,
    reason: NonNullable<ApprovalRecord['invalidationReason']>
  ): Promise<void>;
}

export interface AuditRepository {
  listByFarm(
    farmId: string,
    options?: { limit?: number }
  ): Promise<AuditEvent[]>;
  append(event: AuditEvent): Promise<void>;
}

export interface MigrationRepository {
  /**
   * Raw source snapshot lookup by batchHash (farmId may be null for corrupt payloads).
   * Note: multiple classification runs with distinct attestations may share the same batchHash.
   */
  getBatchByHash(batchHash: string): Promise<MigrationBatch | null>;
  /** Lists all migration runs sharing a raw source snapshot batchHash (distinct classificationRunHash). */
  listBatchesBySourceHash(batchHash: string): Promise<MigrationBatch[]>;
  /** Idempotent run-level lookup by classificationRunHash (UNIQUE per batchHash + attestation inputs). */
  getBatchByClassificationRunHash(
    classificationRunHash: string
  ): Promise<MigrationBatch | null>;
  saveDryRunBatch(
    batch: MigrationBatch,
    quarantine: QuarantineRecord[]
  ): Promise<void>;
}

export interface ArvumRepositories {
  farms: FarmRepository;
  delegations: ApprovalDelegationRepository;
  fields: FieldRepository;
  calibrations: CalibrationRepository;
  readings: ReadingRepository;
  weather: WeatherRepository;
  recommendations: RecommendationRepository;
  acknowledgements: AcknowledgementRepository;
  approvals: ApprovalRepository;
  audit: AuditRepository;
  migrations: MigrationRepository;
}
