/**
 * ARVUM Phase 1A — Approved Domain Entity Contracts
 *
 * Matches the frozen Prompt 03D relational ERD (33/33 FK parity), extended
 * cleanly with the Prompt 04B approved permission contracts
 * (ApprovalDelegation, ActorKind, ApprovalPurpose) and migration
 * classificationRunHash.
 *
 * Multi-user, multi-farm architecture from day one; no orphan organizationId.
 * Device/Sensor/Automation/Actuation tables are intentionally deferred.
 * Defining these contracts does NOT create an auth/authorization backend.
 */

import type {
  CalibrationOrientation,
  CollectionMethod,
  DataOrigin,
  FreshnessInfo,
  MeasurementProvenance,
  ValidationState,
} from './provenance';

export type RecommendationStatus = 'IRRIGATE' | 'WAIT' | 'REVIEW';

/** Actuation/operational mode (distinct from TelemetrySourceMode). */
export type OperatingMode = 'ADVISORY' | 'FARMER_APPROVED' | 'AUTOMATIC';

/** Input telemetry source mode (replaces overloaded legacy SystemMode). */
export type TelemetrySourceMode = 'SIMULATION' | 'MANUAL' | 'LIVE';

export type FarmRole = 'OWNER' | 'MANAGER' | 'AGRONOMIST' | 'VIEWER';
export type MembershipStatus = 'ACTIVE' | 'INVITED' | 'REVOKED';

/** Distinguishes human decision-makers from AI advisory or system actors. */
export type ActorKind = 'HUMAN' | 'AI_ADVISOR' | 'SYSTEM';

/** Strictly separates simulated demo approvals from actual irrigation authority. */
export type ApprovalPurpose = 'ACTUAL_IRRIGATION' | 'SIMULATED_DEMO';

/** Explicit permissions that OWNER/MANAGER may delegate to an AGRONOMIST. */
export type DelegatablePermission =
  | 'APPROVE_IRRIGATION'
  | 'OVERRIDE_WAIT'
  | 'DISMISS';

export type AreaUnit = 'Hectares' | 'Acres';
export type GrowthStage =
  | 'Initial'
  | 'Vegetative'
  | 'Flowering/Fruit Set'
  | 'Ripening';
export type IrrigationMethod = 'Drip' | 'Sprinkler' | 'Surface';
export type VarietyMatchStatus =
  | 'EXACT'
  | 'GENERIC_FALLBACK'
  | 'CUSTOM_UNMATCHED';

export type CalibrationMethod =
  | 'TWO_POINT_AIR_WATER'
  | 'FIELD_GRAVIMETRIC'
  | 'DEMO_PLACEHOLDER'
  | 'LEGACY_UNVERIFIED';

export type RainfallWindowKind =
  | 'OBSERVED_TRAILING_24H'
  | 'OBSERVED_TRAILING_72H'
  | 'FORECAST_NEXT_24H'
  | 'FORECAST_NEXT_48H'
  | 'HISTORICAL_DAILY';

export type RainfallSourceMethod =
  | 'GAUGE'
  | 'GRIDDED_MODEL'
  | 'SIMULATED_PRESET'
  | 'MISSING';

export type EtoMethod =
  | 'HARGREAVES_SAMANI'
  | 'FAO56_PENMAN_MONTEITH'
  | 'ARVUM_PROTOTYPE_HEURISTIC'
  | 'NONE';

export type ApprovalDecisionType =
  | 'APPROVE_IRRIGATION'
  | 'DISMISS'
  | 'OVERRIDE_WAIT';

export type ApprovalInvalidationReason =
  | 'INPUT_SNAPSHOT_CHANGED'
  | 'RECOMMENDATION_SUPERSEDED'
  | 'EXPIRED'
  | 'REVOKED_BY_FARMER';

export type MigrationBatchStatus = 'DRY_RUN' | 'COMMITTED' | 'FAILED';

export interface User {
  id: string;
  displayName: string;
  email: string | null;
  phone: string | null;
  createdAtUtc: string;
}

export interface GeoCoordinates {
  lat: number;
  lon: number;
}

export interface Farm {
  id: string;
  name: string;
  country: string;
  state: string;
  district: string;
  village: string;
  coordinates: GeoCoordinates | null;
  /** IANA timezone string, e.g. 'Asia/Kolkata'. */
  timezone: string;
  /** Strictly > 0. */
  totalAreaValue: number;
  totalAreaUnit: AreaUnit;
  /** Defaults to 'ADVISORY'; 'AUTOMATIC' is not enabled in prototype. */
  operatingMode: OperatingMode;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface FarmMembership {
  id: string;
  farmId: string;
  userId: string;
  role: FarmRole;
  status: MembershipStatus;
  createdAtUtc: string;
}

/**
 * Explicit, farm- & field-scoped, time-limited, revocable, auditable delegation
 * allowing an AGRONOMIST to exercise specifically granted permissions.
 * OWNER or MANAGER must be the grantor; AI_ADVISOR/SYSTEM/AGRONOMIST/VIEWER cannot delegate.
 */
export interface ApprovalDelegation {
  id: string;
  farmId: string;
  granteeUserId: string;
  grantedByUserId: string;
  grantedByRole: 'OWNER' | 'MANAGER';
  /** Explicit non-empty list of authorized field IDs within farmId. */
  fieldIds: string[];
  /** Explicit non-empty permissions granted (never exceeds grantor permissions). */
  permissions: DelegatablePermission[];
  reason: string;
  grantedAtUtc: string;
  expiresAtUtc: string;
  revokedAtUtc: string | null;
  revokedByUserId: string | null;
  /** Required non-empty audit reason when revokedAtUtc is non-null. */
  revokedReason: string | null;
}

export interface MadConfig {
  mode: 'PROFILE_DEFAULT' | 'FARMER_OVERRIDE';
  /** null when mode === 'PROFILE_DEFAULT' (derive from pinned CropProfile). */
  valuePct: number | null;
  /** Required non-empty when mode === 'FARMER_OVERRIDE'; null otherwise. */
  overrideReason: string | null;
  updatedByUserId: string | null;
  updatedAtUtc: string;
}

export interface Field {
  id: string;
  farmId: string;
  name: string;
  /** Strictly > 0. */
  areaValue: number;
  areaUnit: AreaUnit;
  cropProfileId: string;
  soilProfileId: string;
  benchmarkVersion: string;
  varietyInput: string;
  varietyMatchStatus: VarietyMatchStatus;
  growthStage: GrowthStage;
  irrigationMethod: IrrigationMethod;
  madConfig: MadConfig;
  /** Strictly diagnostic only — never triggers irrigation. */
  soilPh: number | null;
  drainageNotes: string;
  organicMatterNotes: string;
  /** Display wiring label ONLY — never promoted to a device identity. */
  pinLabel: string | null;
  createdAtUtc: string;
  updatedAtUtc: string;
}

export interface SensorCalibration {
  id: string;
  farmId: string;
  fieldId: string;
  /** Nullable opaque ref until hardware phase creates SENSOR table. */
  sensorRef: string | null;
  origin: DataOrigin;
  orientation: CalibrationOrientation;
  /** Verified ADC bit depth when known (1..32); null if unverified. */
  adcResolutionBits: number | null;
  dryAdcRef: number | null;
  wetAdcRef: number | null;
  /** Evidence-based safe operating bounds; null until hardware verified. */
  minSafeAdc: number | null;
  maxSafeAdc: number | null;
  method: CalibrationMethod;
  verifiedByUserId: string | null;
  effectiveFromUtc: string;
  supersededById: string | null;
  notes: string | null;
}

export interface SensorReading {
  id: string;
  farmId: string;
  fieldId: string;
  calibrationId: string | null;
  /** Present for manually entered/imported user submissions. */
  recordedByUserId: string | null;
  /** Nullable opaque refs until hardware phase creates DEVICE/SENSOR tables. */
  deviceRef: string | null;
  sensorRef: string | null;
  /** null for MISSING / READ_FAILED / OFFLINE — never fabricate 0. */
  moisturePct: number | null;
  /** Raw integer reading kept separate from hardware diagnostic interpretation. */
  rawAdc: number | null;
  adcResolutionBits: number | null;
  /** Optional rule ID describing hardware diagnostic classification (separate from rawAdc). */
  hardwareFaultRuleId: string | null;
  provenance: MeasurementProvenance;
  observedAtUtc: string | null;
  ingestedAtUtc: string;
  /** Original unparsed locale string preserved during legacy migrations only. */
  legacyTimestampRaw: string | null;
  idempotencyKey: string | null;
}

export interface RainfallWindow {
  window: RainfallWindowKind;
  fromUtc: string;
  toUtc: string;
  /** 0 is valid physical dry period; null is missing. */
  totalMm: number | null;
  sourceMethod: RainfallSourceMethod;
}

export interface WeatherCacheMetadata {
  fetchedAtUtc: string;
  expiresAtUtc: string | null;
  fromCache: boolean;
  providerRequestId: string | null;
}

export interface WeatherSnapshot {
  id: string;
  farmId: string;
  /** Cache state is NEVER represented as a weather kind. */
  kind: 'OBSERVATION' | 'FORECAST';
  origin: DataOrigin;
  collectionMethod: CollectionMethod;
  validationState: ValidationState;
  /** Weather snapshots are NEVER sensor-calibrated. */
  sensorCalibration: { applicability: 'NOT_APPLICABLE' };
  freshness: FreshnessInfo;
  provider: string;
  stationOrGridRef: string | null;
  issuedAtUtc: string | null;
  validFromUtc: string;
  validToUtc: string;
  /** null when kind === 'OBSERVATION'; non-null >= 0 when kind === 'FORECAST'. */
  horizonHours: number | null;
  observedRainfall: RainfallWindow[];
  forecastRainfall: RainfallWindow[];
  tempMeanC: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  /** Extraterrestrial radiation (Ra) — astronomical function of latitude and DOY only. */
  raMJm2Day: number | null;
  /** Incoming global solar radiation (Rs) — weather/cloud-dependent. Never swap into Ra slot. */
  rsMJm2Day: number | null;
  etoMethod: EtoMethod;
  cacheMetadata: WeatherCacheMetadata;
}

export interface ComputedRecommendationMetrics {
  fcPct: number;
  pwpPct: number;
  awcPct: number;
  depletionPctOfAWC: number | null;
  kcValue: number;
  etoMmDay: number | null;
  etcMmDay: number | null;
  infiltrationFactor: number;
  effectiveRainfallMm: number | null;
  preStressEscalated: boolean;
}

export interface RecommendationRecord<TSnapshot = unknown> {
  id: string;
  farmId: string;
  fieldId: string;
  readingId: string | null;
  /** Audit FK ONLY — explicitly EXCLUDED from inputSnapshotHash. */
  weatherSnapshotId: string | null;
  supersededById: string | null;
  status: RecommendationStatus;
  triggeredGate: 1 | 2 | 3 | 4;
  reasonCodes: string[];
  engineVersion: string;
  benchmarkVersion: string;
  inputSnapshot: TSnapshot;
  /** Lowercase 64-char SHA-256 hex digest of RFC 8785 canonical JSON snapshot. */
  inputSnapshotHash: string;
  computedMetrics: ComputedRecommendationMetrics;
  evaluatedAtUtc: string;
}

export interface FarmerAcknowledgement {
  id: string;
  farmId: string;
  recommendationId: string;
  actorUserId: string;
  inputSnapshotHash: string;
  acknowledgedAtUtc: string;
  note: string | null;
}

export interface ApprovalRecord {
  id: string;
  farmId: string;
  fieldId: string;
  recommendationId: string;
  actorUserId: string;
  decisionType: ApprovalDecisionType;
  /** Strictly separates ACTUAL_IRRIGATION authority from SIMULATED_DEMO records. */
  approvalPurpose: ApprovalPurpose;
  /** Set when acted on by a delegated AGRONOMIST; null for direct OWNER/MANAGER decisions. */
  delegationId: string | null;
  inputSnapshotHash: string;
  /** Mandatory non-empty for DISMISS and OVERRIDE_WAIT. */
  reason: string | null;
  validUntilUtc: string | null;
  invalidationReason: ApprovalInvalidationReason | null;
  decidedAtUtc: string;
}

export interface AuditEvent {
  id: string;
  farmId: string;
  /** null for system or future-device events. */
  actorUserId: string | null;
  eventType: string;
  entityRef: string;
  payloadDigest: string | null;
  occurredAtUtc: string;
}

export interface MigrationSummaryCounts {
  sourceFields: number;
  classifiedDemo: number;
  classifiedSimulated: number;
  classifiedRealAttested: number;
  classifiedUnknown: number;
  quarantinedFields: number;
  duplicateIdConflicts: number;
  rootQuarantined: number;
  malformedRootSections: number;
  orphanAttestations: number;
  fieldsWithUnknownKeys: number;
  fieldsWithMalformedMetadata: number;
  syntheticDemoAdcStripped: number;
  legacyUnverifiedAdcStripped: number;
  unverifiedCalibrations: number;
  unrecognizedRootKeys: number;
}

export interface MigrationBatch {
  /**
   * Future persistence: database surrogate UUID (distinct from batchHash and
   * classificationRunHash). In preview-only dry runs, populated with a
   * run-scoped placeholder derived from classificationRunHash so distinct
   * attestation runs never reuse an identifier.
   */
  id: string;
  /** Nullable when inspecting corrupt or pre-onboarding legacy snapshots. */
  farmId: string | null;
  sourceKey: string;
  /** Deterministic SHA-256 of (migratorVersion, sourceKey, rawJson); identifies raw source snapshot. */
  batchHash: string;
  /** Deterministic SHA-256 binding batchHash + canonicalized attestation inputs; unique per classification run. */
  classificationRunHash: string;
  status: MigrationBatchStatus;
  summaryCounts: MigrationSummaryCounts;
  createdAtUtc: string;
}

export interface QuarantineRecord {
  id: string;
  batchId: string;
  rawRecordKey: string;
  rawPayload: unknown;
  reasonCode: string;
  quarantinedAtUtc: string;
}
