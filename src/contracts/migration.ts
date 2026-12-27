/**
 * ARVUM Phase 1A — Pure Legacy Migration Specification (PREVIEW-ONLY)
 *
 * STRICT BOUNDARY:
 * - Pure, side-effect-free contracts, classifiers, deterministic IDs,
 *   dry-run report builders, and quarantine data structures ONLY.
 * - ZERO browser/window/localStorage/fs/network imports or calls.
 * - ZERO automatic startup migration or writes to arvum_v2_state.
 * - Operates strictly on explicitly injected JSON strings / fixture objects.
 */

import type {
  AreaUnit,
  GrowthStage,
  IrrigationMethod,
  MigrationBatch,
  MigrationSummaryCounts,
  QuarantineRecord,
} from './entities';
import {
  type CollectionMethod,
  type DataOrigin,
  type FaultCode,
  type SensorCalibrationState,
  type ValidationState,
  isNumericallyValidRawAdc,
} from './provenance';
import {
  canonicalizeJson,
  isStrictUtcIsoTimestamp,
  sha256Hex,
} from './snapshot';
import { MigrationBatchSchema, QuarantineRecordSchema } from './schemas';

export const LEGACY_MIGRATOR_VERSION = '1.1.0' as const;
export const LEGACY_STORAGE_KEY = 'arvum_v2_state' as const;

export const KNOWN_SEEDED_DEMO_FIELD_IDS = new Set<string>([
  'fld-north-grapes',
  'fld-south-seedless',
  'fld-east-pomegranate',
  'fld-contrast-clay',
  'fld-contrast-sandy',
]);

const KNOWN_ROOT_KEYS = new Set<string>([
  'farm',
  'fields',
  'systemMode',
  'weatherPreset',
  'historyLog',
]);

const KNOWN_FIELD_KEYS = new Set<string>([
  'id',
  'name',
  'areaValue',
  'areaUnit',
  'cropType',
  'variety',
  'growthStage',
  'irrigationMethod',
  'soilType',
  'soilPh',
  'drainageNotes',
  'organicMatterNotes',
  'dataSource',
  'esp32Pin',
  'baselineThreshold',
  'moisture',
  'adcValue',
  'dryAdcRef',
  'wetAdcRef',
  'calibrationStatus',
  'sensorCalibrated',
  'sensorStatus',
  'lastUpdated',
  'history',
  'approvalAction',
  'approvalTimestamp',
  'approvalSnapshotKey',
]);

const VALID_SYSTEM_MODES = new Set<string>(['simulation', 'manual', 'live']);
const VALID_WEATHER_PRESETS = new Set<string>([
  'dry',
  'heatwave',
  'drizzle',
  'heavy_rain',
  'incomplete',
]);

export const QUARANTINE_KEY_PREFIXES = Object.freeze({
  rootInvalid: 'root-invalid',
  rootUnrecognized: 'root-unrecognized',
  rootMalformed: 'root-malformed',
  attestation: 'attestation',
  fieldDuplicate: 'field-duplicate',
  field: 'field',
  fieldUnidentified: 'field-unidentified',
} as const);

export const ATTESTATION_QUARANTINE_REASON_CODES: ReadonlySet<string> = new Set([
  'ORPHAN_ATTESTATION',
  'ATTESTATION_ON_DUPLICATE_FIELD',
  'ATTESTATION_ON_QUARANTINED_FIELD',
  'INVALID_ATTESTATION',
  'UNUSED_ATTESTATION_NON_MANUAL_SOURCE',
]);

export const ROOT_QUARANTINE_REASON_CODES: ReadonlySet<string> = new Set([
  'MALFORMED_JSON',
  'INVALID_ROOT_SHAPE',
  'UNRECOGNIZED_ROOT_KEY',
  'MALFORMED_FARM_SECTION',
  'INVALID_SYSTEM_MODE',
  'INVALID_WEATHER_PRESET',
  'MALFORMED_HISTORY_LOG',
]);

const ATTESTATION_STATUS_REASON_CODE = new Map<string, string>([
  ['ORPHAN_NONEXISTENT_FIELD', 'ORPHAN_ATTESTATION'],
  ['QUARANTINED_DUPLICATE_FIELD', 'ATTESTATION_ON_DUPLICATE_FIELD'],
  ['QUARANTINED_INVALID_FIELD', 'ATTESTATION_ON_QUARANTINED_FIELD'],
  ['QUARANTINED_INVALID_ATTESTATION', 'INVALID_ATTESTATION'],
  ['QUARANTINED_NON_MANUAL_SOURCE', 'UNUSED_ATTESTATION_NON_MANUAL_SOURCE'],
]);

const VALID_ATTESTATION_DISPOSITION_STATUSES: ReadonlySet<string> = new Set([
  'APPLIED',
  ...ATTESTATION_STATUS_REASON_CODE.keys(),
]);

const VALID_PROPERTY_DISPOSITIONS: ReadonlySet<string> = new Set([
  'PRESERVED',
  'TRANSFORMED',
  'QUARANTINED',
  'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
]);

const VALID_QUARANTINE_KEY_PREFIX_LIST: readonly string[] = Object.values(
  QUARANTINE_KEY_PREFIXES
).map((prefix) => `${prefix}:`);

export function buildInvalidRootQuarantineKey(sourceKey: string): string {
  return `${QUARANTINE_KEY_PREFIXES.rootInvalid}:${sourceKey}`;
}

export function buildUnrecognizedRootKeyQuarantineKey(rootKey: string): string {
  return `${QUARANTINE_KEY_PREFIXES.rootUnrecognized}:${rootKey}`;
}

export function buildMalformedRootSectionQuarantineKey(rootKey: string): string {
  return `${QUARANTINE_KEY_PREFIXES.rootMalformed}:${rootKey}`;
}

export function buildAttestationQuarantineKey(attestationKey: string): string {
  return `${QUARANTINE_KEY_PREFIXES.attestation}:${attestationKey}`;
}

export function buildDuplicateFieldQuarantineKey(
  sourceIndex: number,
  fieldId: string
): string {
  return `${QUARANTINE_KEY_PREFIXES.fieldDuplicate}:${sourceIndex}:${fieldId}`;
}

export function buildFieldQuarantineKey(
  sourceIndex: number,
  fieldId: string
): string {
  return `${QUARANTINE_KEY_PREFIXES.field}:${sourceIndex}:${fieldId}`;
}

export function buildUnidentifiedFieldQuarantineKey(
  sourceIndex: number
): string {
  return `${QUARANTINE_KEY_PREFIXES.fieldUnidentified}:${sourceIndex}`;
}

export interface MalformedMetadataEntry {
  field: string;
  rawValue: unknown;
  reason: string;
}

export interface LegacyManualAttestation {
  fieldId: string;
  attestedRealWorld: true;
  attestedByUserId: string;
  collectionMethod: 'MANUAL_ENTRY_VISUAL' | 'MANUAL_ENTRY_HANDHELD_METER';
  note: string;
}

export interface LegacyMigrationContext {
  sourceKey: string;
  /** Strict UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ). */
  evaluatedAtUtc: string;
  /** Optional explicit farmer attestations; NEVER inferred from UI labels. */
  attestationsByFieldId?: Record<string, LegacyManualAttestation>;
}

export interface PreservedLegacyFieldData {
  areaValue: number;
  areaUnit: AreaUnit;
  cropType: string | null;
  variety: string | null;
  growthStage: GrowthStage;
  irrigationMethod: IrrigationMethod;
  soilType: string;
  baselineThreshold: number | null;
  soilPh: number | null;
  drainageNotes: string | null;
  organicMatterNotes: string | null;
  sensorCalibrated: boolean | null;
  history: unknown[];
  approvalAction: string | null;
  approvalTimestamp: string | null;
  approvalSnapshotKey: string | null;
  /** Any field-level keys outside KNOWN_FIELD_KEYS preserved verbatim (zero silent drops). */
  unknownFieldKeys: Record<string, unknown>;
  /** Original raw values and reasons for optional metadata that failed type/range checks. */
  malformedMetadata: MalformedMetadataEntry[];
}

export interface ClassifiedLegacyField {
  legacyFieldId: string;
  name: string;
  origin: DataOrigin;
  collectionMethod: CollectionMethod;
  validationState: ValidationState;
  sensorCalibration: SensorCalibrationState;
  /** Always null unless real, non-demo, non-offline, non-synthetic proof exists. */
  rawAdc: number | null;
  /** Preserved non-numeric / malformed legacy adcValue for diagnostic inspection. */
  malformedAdcRaw: unknown;
  /** Original moisture value preserved strictly as diagnostic evidence when sensorStatus === 'offline'. */
  legacyOfflineMoistureRaw: unknown;
  /** Original adcValue preserved strictly as diagnostic evidence when sensorStatus === 'offline'. */
  legacyOfflineAdcRaw: unknown;
  /** True when numeric demo/simulated fixture adcValue was stripped. */
  syntheticDemoAdcStripped: boolean;
  /** True when unverified adcValue on a Manual Entry record was stripped. */
  legacyUnverifiedAdcStripped: boolean;
  /** Preserved display note only — never promoted to deviceRef. */
  pinLabel: string | null;
  deviceRef: null;
  sensorRef: null;
  /** Usable moisture reading; strictly null when legacy sensorStatus === 'offline'. */
  moisturePct: number | null;
  legacyTimestampRaw: string | null;
  legacySensorStatusRaw: string | null;
  legacyCalibrationStatusRaw: string | null;
  timezoneCertainty: 'LOCAL_AMBIGUOUS' | 'MISSING';
  faults: FaultCode[];
  notes: string[];
  preservedDryAdcRef: number | null;
  preservedWetAdcRef: number | null;
  /** Original raw values preserved even when equal, one-sided, wrong-typed, or out-of-range. */
  preservedDryAdcRefRaw: unknown;
  preservedWetAdcRefRaw: unknown;
  calibrationRefDiagnostics: string[];
  calibrationUnverified: boolean;
  /** Full preserved agronomic & configuration metadata (no silent drops). */
  preservedAgronomicData: PreservedLegacyFieldData;
}

export interface LegacyRootSectionsAccount {
  farm: unknown;
  systemMode: unknown;
  weatherPreset: unknown;
  historyLog: unknown[];
  /** Preserved original value when parsed.historyLog is present (even if non-array). */
  historyLogRaw: unknown;
  historyLogPresent: boolean;
  unrecognizedRootKeys: Array<{ key: string; value: unknown }>;
  malformedSections: Array<{ key: string; reasonCode: string; rawValue: unknown }>;
}

export type PropertyDisposition =
  | 'PRESERVED'
  | 'TRANSFORMED'
  | 'QUARANTINED'
  | 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC';

export interface PropertyAccountingEntry {
  /** Path into the parsed legacy source (e.g. "root.farm", "fields[0].esp32Pin"). */
  path: string;
  disposition: PropertyDisposition;
  detail: string;
}

export type AttestationDispositionStatus =
  | 'APPLIED'
  | 'ORPHAN_NONEXISTENT_FIELD'
  | 'QUARANTINED_DUPLICATE_FIELD'
  | 'QUARANTINED_INVALID_FIELD'
  | 'QUARANTINED_INVALID_ATTESTATION'
  | 'QUARANTINED_NON_MANUAL_SOURCE';

export interface AttestationDisposition {
  attestationKey: string;
  fieldId: string;
  status: AttestationDispositionStatus;
  detail: string;
  quarantineRecordId: string | null;
}

export interface MigrationReconciliationResult {
  balanced: boolean;
  issues: string[];
}

export interface LegacyMigrationDryRunReport {
  batch: MigrationBatch;
  rootSections: LegacyRootSectionsAccount | null;
  classifiedFields: ClassifiedLegacyField[];
  quarantineRecords: QuarantineRecord[];
  propertyAccounting: PropertyAccountingEntry[];
  attestationDispositions: AttestationDisposition[];
  schemaValidationErrors: string[];
  reconciliationIssues: string[];
  hasDuplicateIdConflict: boolean;
  reconciliationBalanced: boolean;
}

const VALID_GROWTH_STAGES = new Set<GrowthStage>([
  'Initial',
  'Vegetative',
  'Flowering/Fruit Set',
  'Ripening',
]);
const VALID_AREA_UNITS = new Set<AreaUnit>(['Hectares', 'Acres']);
const VALID_IRRIGATION_METHODS = new Set<IrrigationMethod>([
  'Drip',
  'Sprinkler',
  'Surface',
]);
const VALID_SOIL_TYPES = new Set<string>([
  'Clay/Vertisol',
  'Loamy',
  'Silty',
  'Sandy',
  'Mixed',
]);

function isPlainObject(value: unknown): value is Record<string, unknown> {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) {
    return false;
  }
  const proto = Object.getPrototypeOf(value);
  return proto === Object.prototype || proto === null;
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

function readOptionalString(
  rawField: Record<string, unknown>,
  key: string,
  malformed: MalformedMetadataEntry[]
): string | null {
  if (!(key in rawField) || rawField[key] === undefined || rawField[key] === null) {
    return null;
  }
  if (typeof rawField[key] === 'string') {
    return rawField[key] as string;
  }
  malformed.push({
    field: key,
    rawValue: rawField[key],
    reason: `Expected string or null for "${key}", got ${typeof rawField[key]}.`,
  });
  return null;
}

function readOptionalTrimmedString(
  rawField: Record<string, unknown>,
  key: string,
  malformed: MalformedMetadataEntry[]
): string | null {
  const value = readOptionalString(rawField, key, malformed);
  if (value === null) return null;
  const trimmed = value.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function deepValuesEqual(
  a: unknown,
  b: unknown,
  seen: WeakSet<object> = new WeakSet()
): boolean {
  if (Object.is(a, b)) return true;
  if (typeof a !== typeof b || a === null || b === null) return false;
  if (typeof a !== 'object' || typeof b !== 'object') return false;
  if (seen.has(a) || seen.has(b)) return false;
  seen.add(a);
  seen.add(b);
  try {
    if (Array.isArray(a) || Array.isArray(b)) {
      if (!Array.isArray(a) || !Array.isArray(b) || a.length !== b.length) {
        return false;
      }
      for (let i = 0; i < a.length; i += 1) {
        if (!deepValuesEqual(a[i], b[i], seen)) return false;
      }
      return true;
    }
    const keysA = Object.keys(a as Record<string, unknown>);
    const keysB = Object.keys(b as Record<string, unknown>);
    if (keysA.length !== keysB.length) return false;
    const recA = a as Record<string, unknown>;
    const recB = b as Record<string, unknown>;
    for (const key of keysA) {
      if (!Object.prototype.hasOwnProperty.call(recB, key)) return false;
      if (!deepValuesEqual(recA[key], recB[key], seen)) return false;
    }
    return true;
  } finally {
    seen.delete(a);
    seen.delete(b);
  }
}

function readOptionalFiniteNumber(
  rawField: Record<string, unknown>,
  key: string,
  malformed: MalformedMetadataEntry[]
): number | null {
  if (!(key in rawField) || rawField[key] === undefined || rawField[key] === null) {
    return null;
  }
  const val = rawField[key];
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val;
  }
  malformed.push({
    field: key,
    rawValue: val,
    reason: `Expected finite number or null for "${key}", got ${typeof val} (${String(val)}).`,
  });
  return null;
}

function inspectLegacyCalibrationRefs(rawField: Record<string, unknown>): {
  hasAnyRef: boolean;
  bothDistinctValid: boolean;
  preservedDryAdcRef: number | null;
  preservedWetAdcRef: number | null;
  preservedDryAdcRefRaw: unknown;
  preservedWetAdcRefRaw: unknown;
  diagnostics: string[];
} {
  const hasDry =
    'dryAdcRef' in rawField &&
    rawField.dryAdcRef !== undefined &&
    rawField.dryAdcRef !== null;
  const hasWet =
    'wetAdcRef' in rawField &&
    rawField.wetAdcRef !== undefined &&
    rawField.wetAdcRef !== null;
  const diagnostics: string[] = [];

  const rawDry = hasDry ? rawField.dryAdcRef : null;
  const rawWet = hasWet ? rawField.wetAdcRef : null;
  const dryOk =
    hasDry && typeof rawDry === 'number' && isNumericallyValidRawAdc(rawDry, null);
  const wetOk =
    hasWet && typeof rawWet === 'number' && isNumericallyValidRawAdc(rawWet, null);

  if (hasDry && !dryOk) {
    diagnostics.push(
      `Invalid legacy dryAdcRef (${String(rawDry)}) preserved verbatim; not promoted to calibration.`
    );
  }
  if (hasWet && !wetOk) {
    diagnostics.push(
      `Invalid legacy wetAdcRef (${String(rawWet)}) preserved verbatim; not promoted to calibration.`
    );
  }
  if (hasDry !== hasWet) {
    diagnostics.push(
      `One-sided legacy calibration reference (${hasDry ? 'dryAdcRef' : 'wetAdcRef'} only) preserved verbatim; incomplete pair cannot establish calibration.`
    );
  }
  if (dryOk && wetOk && rawDry === rawWet) {
    diagnostics.push(
      `Equal legacy dryAdcRef and wetAdcRef (${String(rawDry)}) preserved verbatim; distinct values are required for calibration.`
    );
  }

  return {
    hasAnyRef: hasDry || hasWet,
    bothDistinctValid: dryOk && wetOk && rawDry !== rawWet,
    preservedDryAdcRef: dryOk ? (rawDry as number) : null,
    preservedWetAdcRef: wetOk ? (rawWet as number) : null,
    preservedDryAdcRefRaw: rawDry,
    preservedWetAdcRefRaw: rawWet,
    diagnostics,
  };
}

function isValidAttestation(
  attestation: LegacyManualAttestation | undefined,
  expectedFieldId: string
): { valid: boolean; reason?: string } {
  if (!attestation) return { valid: false };
  if (attestation.fieldId !== expectedFieldId) {
    return {
      valid: false,
      reason: `Attestation fieldId "${attestation.fieldId}" does not match legacy field id "${expectedFieldId}".`,
    };
  }
  if (attestation.attestedRealWorld !== true) {
    return {
      valid: false,
      reason: 'Attestation attestedRealWorld must be explicitly true.',
    };
  }
  if (!isNonEmptyString(attestation.attestedByUserId)) {
    return {
      valid: false,
      reason: 'Attestation is missing a non-empty attestedByUserId.',
    };
  }
  if (!isNonEmptyString(attestation.note)) {
    return {
      valid: false,
      reason: 'Attestation is missing a non-empty justification note.',
    };
  }
  if (
    attestation.collectionMethod !== 'MANUAL_ENTRY_VISUAL' &&
    attestation.collectionMethod !== 'MANUAL_ENTRY_HANDHELD_METER'
  ) {
    return {
      valid: false,
      reason: `Unsupported attestation collectionMethod "${String(attestation.collectionMethod)}".`,
    };
  }
  return { valid: true };
}

/**
 * Computes the deterministic SHA-256 raw source snapshot identifier (batchHash).
 * Unique per (migratorVersion, sourceKey, raw payload bytes).
 * Does NOT change when farmer attestations change.
 */
export function computeMigrationBatchHash(params: {
  sourceKey: string;
  rawJson: string;
  migratorVersion?: string;
}): string {
  const version = params.migratorVersion ?? LEGACY_MIGRATOR_VERSION;
  return sha256Hex(
    canonicalizeJson({
      migratorVersion: version,
      rawPayloadDigest: sha256Hex(params.rawJson),
      sourceKey: params.sourceKey,
    })
  );
}

/**
 * Computes the deterministic SHA-256 classification run identifier
 * binding the source batchHash AND canonicalized attestation inputs.
 * Changes whenever farmer attestations change without mutating batchHash.
 */
export function computeClassificationRunHash(params: {
  batchHash: string;
  attestationsByFieldId?: Record<string, LegacyManualAttestation>;
}): string {
  const normalizedAttestations: Record<string, LegacyManualAttestation> = {};
  if (params.attestationsByFieldId) {
    const sortedKeys = Object.keys(params.attestationsByFieldId).sort((a, b) =>
      a < b ? -1 : a > b ? 1 : 0
    );
    for (const key of sortedKeys) {
      normalizedAttestations[key] = params.attestationsByFieldId[key];
    }
  }
  return sha256Hex(
    canonicalizeJson({
      attestations: normalizedAttestations,
      batchHash: params.batchHash,
    })
  );
}

/**
 * Conservatively classifies a single legacy field object from arvum_v2_state.
 * Returns either a ClassifiedLegacyField (preserving all agronomic metadata)
 * or a quarantine reason code.
 */
export function classifyLegacyField(
  rawField: unknown,
  context: LegacyMigrationContext
):
  | { ok: true; record: ClassifiedLegacyField }
  | { ok: false; reasonCode: string; detail: string } {
  if (!isPlainObject(rawField)) {
    return {
      ok: false,
      reasonCode: 'INVALID_FIELD_OBJECT',
      detail: 'Legacy field entry is not a plain object.',
    };
  }

  if (!isNonEmptyString(rawField.id)) {
    return {
      ok: false,
      reasonCode: 'MISSING_FIELD_ID',
      detail: 'Legacy field is missing a non-empty id.',
    };
  }
  if (!isNonEmptyString(rawField.name)) {
    return {
      ok: false,
      reasonCode: 'MISSING_FIELD_NAME',
      detail: 'Legacy field is missing a non-empty name.',
    };
  }

  if (
    typeof rawField.areaValue !== 'number' ||
    !Number.isFinite(rawField.areaValue) ||
    rawField.areaValue <= 0
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_AREA_VALUE',
      detail: 'Legacy field areaValue must be a finite number > 0.',
    };
  }
  if (
    typeof rawField.areaUnit !== 'string' ||
    !VALID_AREA_UNITS.has(rawField.areaUnit as AreaUnit)
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_AREA_UNIT',
      detail: `Unsupported areaUnit: ${String(rawField.areaUnit)}.`,
    };
  }
  if (
    typeof rawField.growthStage !== 'string' ||
    !VALID_GROWTH_STAGES.has(rawField.growthStage as GrowthStage)
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_GROWTH_STAGE',
      detail: `Unsupported growthStage: ${String(rawField.growthStage)}.`,
    };
  }
  if (
    typeof rawField.irrigationMethod !== 'string' ||
    !VALID_IRRIGATION_METHODS.has(rawField.irrigationMethod as IrrigationMethod)
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_IRRIGATION_METHOD',
      detail: `Unsupported irrigationMethod: ${String(rawField.irrigationMethod)}.`,
    };
  }
  if (
    typeof rawField.soilType !== 'string' ||
    !VALID_SOIL_TYPES.has(rawField.soilType)
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_SOIL_TYPE',
      detail: `Unsupported soilType: ${String(rawField.soilType)}.`,
    };
  }

  if (rawField.moisture !== null && rawField.moisture !== undefined) {
    if (
      typeof rawField.moisture !== 'number' ||
      !Number.isFinite(rawField.moisture) ||
      rawField.moisture < 0 ||
      rawField.moisture > 100
    ) {
      return {
        ok: false,
        reasonCode: 'INVALID_MOISTURE_VALUE',
        detail: `Invalid moisture value: ${String(rawField.moisture)}.`,
      };
    }
  }

  const fieldId = rawField.id.trim();
  const dataSource =
    typeof rawField.dataSource === 'string' ? rawField.dataSource : '';
  const malformedMetadata: MalformedMetadataEntry[] = [];
  const unknownFieldKeys: Record<string, unknown> = {};
  for (const key of Object.keys(rawField)) {
    if (!KNOWN_FIELD_KEYS.has(key)) {
      unknownFieldKeys[key] = rawField[key];
    }
  }

  const pinLabel = readOptionalTrimmedString(rawField, 'esp32Pin', malformedMetadata);
  const legacyTimestampRaw = readOptionalTrimmedString(
    rawField,
    'lastUpdated',
    malformedMetadata
  );
  const legacySensorStatusRaw = readOptionalTrimmedString(
    rawField,
    'sensorStatus',
    malformedMetadata
  );
  const legacyCalibrationStatusRaw = readOptionalTrimmedString(
    rawField,
    'calibrationStatus',
    malformedMetadata
  );
  const timezoneCertainty = legacyTimestampRaw ? 'LOCAL_AMBIGUOUS' : 'MISSING';
  const rawMoisturePct =
    typeof rawField.moisture === 'number' ? rawField.moisture : null;
  const isOffline = legacySensorStatusRaw === 'offline';

  // Preserve original offline values as diagnostic evidence; never expose them as usable readings.
  const moisturePct = isOffline ? null : rawMoisturePct;
  const legacyOfflineMoistureRaw = isOffline
    ? rawField.moisture !== undefined
      ? rawField.moisture
      : null
    : null;
  const legacyOfflineAdcRaw = isOffline
    ? rawField.adcValue !== undefined
      ? rawField.adcValue
      : null
    : null;

  const hasRawAdcPresent =
    'adcValue' in rawField &&
    rawField.adcValue !== undefined &&
    rawField.adcValue !== null;
  const hasRawAdcFiniteNumber =
    typeof rawField.adcValue === 'number' && Number.isFinite(rawField.adcValue);

  let sensorCalibrated: boolean | null = null;
  if (
    'sensorCalibrated' in rawField &&
    rawField.sensorCalibrated !== undefined &&
    rawField.sensorCalibrated !== null
  ) {
    if (typeof rawField.sensorCalibrated === 'boolean') {
      sensorCalibrated = rawField.sensorCalibrated;
    } else {
      malformedMetadata.push({
        field: 'sensorCalibrated',
        rawValue: rawField.sensorCalibrated,
        reason: `Expected boolean or null for "sensorCalibrated", got ${typeof rawField.sensorCalibrated}.`,
      });
    }
  }

  let history: unknown[] = [];
  if ('history' in rawField && rawField.history !== undefined && rawField.history !== null) {
    if (Array.isArray(rawField.history)) {
      history = [...rawField.history];
    } else {
      malformedMetadata.push({
        field: 'history',
        rawValue: rawField.history,
        reason: `Expected array for "history", got ${typeof rawField.history}.`,
      });
    }
  }

  const preservedAgronomicData: PreservedLegacyFieldData = {
    areaValue: rawField.areaValue,
    areaUnit: rawField.areaUnit as AreaUnit,
    cropType: readOptionalString(rawField, 'cropType', malformedMetadata),
    variety: readOptionalString(rawField, 'variety', malformedMetadata),
    growthStage: rawField.growthStage as GrowthStage,
    irrigationMethod: rawField.irrigationMethod as IrrigationMethod,
    soilType: rawField.soilType,
    baselineThreshold: readOptionalFiniteNumber(
      rawField,
      'baselineThreshold',
      malformedMetadata
    ),
    soilPh: readOptionalFiniteNumber(rawField, 'soilPh', malformedMetadata),
    drainageNotes: readOptionalString(rawField, 'drainageNotes', malformedMetadata),
    organicMatterNotes: readOptionalString(
      rawField,
      'organicMatterNotes',
      malformedMetadata
    ),
    sensorCalibrated,
    history,
    approvalAction: readOptionalString(rawField, 'approvalAction', malformedMetadata),
    approvalTimestamp: readOptionalString(
      rawField,
      'approvalTimestamp',
      malformedMetadata
    ),
    approvalSnapshotKey: readOptionalString(
      rawField,
      'approvalSnapshotKey',
      malformedMetadata
    ),
    unknownFieldKeys,
    malformedMetadata,
  };

  // Conservative calibration evidence check (never drop invalid/equal/one-sided refs).
  const calRefs = inspectLegacyCalibrationRefs(rawField);
  const notes: string[] = [];
  const faults: FaultCode[] = [];
  let malformedAdcRaw: unknown = null;

  if (Object.keys(unknownFieldKeys).length > 0) {
    notes.push(
      `Preserved unrecognized legacy field keys verbatim: ${Object.keys(unknownFieldKeys).sort().join(', ')}.`
    );
  }
  if (malformedMetadata.length > 0) {
    notes.push(
      `Preserved ${malformedMetadata.length} malformed optional metadata field(s) verbatim for review.`
    );
  }

  if (isOffline) {
    notes.push(
      'Legacy sensorStatus was "offline"; moisturePct and rawAdc set to null and original values retained solely as diagnostic offline evidence.'
    );
  } else if (legacySensorStatusRaw === 'fault') {
    faults.push('LEGACY_UNVERIFIED');
    notes.push(
      'Legacy sensorStatus was "fault"; retained as LEGACY_UNVERIFIED for manual review.'
    );
  }

  if (legacyCalibrationStatusRaw !== null) {
    notes.push(
      `Legacy calibrationStatus "${legacyCalibrationStatusRaw}" preserved verbatim; never auto-promoted to trusted CALIBRATED.`
    );
  }
  for (const diag of calRefs.diagnostics) {
    notes.push(diag);
  }

  // Case 1: Known seeded demo fixture (checked BEFORE dataSource label so Block C stays DEMO).
  if (KNOWN_SEEDED_DEMO_FIELD_IDS.has(fieldId)) {
    let syntheticDemoAdcStripped = false;
    if (hasRawAdcPresent) {
      if (hasRawAdcFiniteNumber) {
        syntheticDemoAdcStripped = true;
        notes.push(
          `Stripped synthetic/demo adcValue (${String(rawField.adcValue)}) from seeded fixture.`
        );
      } else {
        malformedAdcRaw = rawField.adcValue;
        faults.push(
          typeof rawField.adcValue === 'number'
            ? 'NON_FINITE_VALUE'
            : 'CRC_OR_PARSE_ERROR'
        );
        notes.push(
          `Detected malformed non-numeric/non-finite adcValue (${String(rawField.adcValue)}) on seeded DEMO fixture; preserved as malformedAdcRaw.`
        );
      }
    }
    return {
      ok: true,
      record: {
        legacyFieldId: fieldId,
        name: rawField.name.trim(),
        origin: 'DEMO',
        collectionMethod:
          dataSource === 'Manual Entry' ? 'MANUAL_ENTRY_VISUAL' : 'DERIVED',
        validationState: 'UNVALIDATED',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'DEMO_REFERENCE',
          orientation: 'UNKNOWN',
          referenceSource: 'DEFAULT_PLACEHOLDER',
        },
        rawAdc: null,
        malformedAdcRaw,
        legacyOfflineMoistureRaw,
        legacyOfflineAdcRaw,
        syntheticDemoAdcStripped,
        legacyUnverifiedAdcStripped: false,
        pinLabel,
        deviceRef: null,
        sensorRef: null,
        moisturePct,
        legacyTimestampRaw,
        legacySensorStatusRaw,
        legacyCalibrationStatusRaw,
        timezoneCertainty,
        faults,
        notes,
        preservedDryAdcRef: calRefs.preservedDryAdcRef,
        preservedWetAdcRef: calRefs.preservedWetAdcRef,
        preservedDryAdcRefRaw: calRefs.preservedDryAdcRefRaw,
        preservedWetAdcRefRaw: calRefs.preservedWetAdcRefRaw,
        calibrationRefDiagnostics: calRefs.diagnostics,
        calibrationUnverified: true,
        preservedAgronomicData,
      },
    };
  }

  // Case 2: Simulated Probe label.
  if (dataSource === 'Simulated Probe') {
    let syntheticDemoAdcStripped = false;
    if (hasRawAdcPresent) {
      if (hasRawAdcFiniteNumber) {
        syntheticDemoAdcStripped = true;
        notes.push(
          `Stripped simulated adcValue (${String(rawField.adcValue)}); never promoted to real hardware reading.`
        );
      } else {
        malformedAdcRaw = rawField.adcValue;
        faults.push(
          typeof rawField.adcValue === 'number'
            ? 'NON_FINITE_VALUE'
            : 'CRC_OR_PARSE_ERROR'
        );
        notes.push(
          `Detected malformed non-numeric/non-finite adcValue (${String(rawField.adcValue)}) on SIMULATED fixture; preserved as malformedAdcRaw.`
        );
      }
    }
    return {
      ok: true,
      record: {
        legacyFieldId: fieldId,
        name: rawField.name.trim(),
        origin: 'SIMULATED',
        collectionMethod: 'DERIVED',
        validationState: 'UNVALIDATED',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'DEMO_REFERENCE',
          orientation: 'UNKNOWN',
          referenceSource: 'DEFAULT_PLACEHOLDER',
        },
        rawAdc: null,
        malformedAdcRaw,
        legacyOfflineMoistureRaw,
        legacyOfflineAdcRaw,
        syntheticDemoAdcStripped,
        legacyUnverifiedAdcStripped: false,
        pinLabel,
        deviceRef: null,
        sensorRef: null,
        moisturePct,
        legacyTimestampRaw,
        legacySensorStatusRaw,
        legacyCalibrationStatusRaw,
        timezoneCertainty,
        faults,
        notes,
        preservedDryAdcRef: calRefs.preservedDryAdcRef,
        preservedWetAdcRef: calRefs.preservedWetAdcRef,
        preservedDryAdcRefRaw: calRefs.preservedDryAdcRefRaw,
        preservedWetAdcRefRaw: calRefs.preservedWetAdcRefRaw,
        calibrationRefDiagnostics: calRefs.diagnostics,
        calibrationUnverified: true,
        preservedAgronomicData,
      },
    };
  }

  // Case 3: Manual Entry label (NEVER promoted to REAL without valid explicit attestation).
  if (dataSource === 'Manual Entry') {
    const legacyUnverifiedAdcStripped = hasRawAdcPresent;
    if (legacyUnverifiedAdcStripped) {
      if (!hasRawAdcFiniteNumber) {
        malformedAdcRaw = rawField.adcValue;
        faults.push(
          typeof rawField.adcValue === 'number'
            ? 'NON_FINITE_VALUE'
            : 'CRC_OR_PARSE_ERROR'
        );
      }
      notes.push(
        `Stripped unverified legacy adcValue (${String(rawField.adcValue)}) from Manual Entry record.`
      );
    }

    const hasLegacyCalibrationEvidence =
      calRefs.hasAnyRef ||
      legacyCalibrationStatusRaw !== null ||
      sensorCalibrated !== null;
    if (hasLegacyCalibrationEvidence) {
      notes.push(
        'Legacy calibration metadata preserved on Manual Entry record; data attestation never verifies sensor calibration.'
      );
    }

    const rawAttestation = context.attestationsByFieldId?.[fieldId];
    const attCheck = isValidAttestation(rawAttestation, fieldId);

    if (rawAttestation && attCheck.valid) {
      notes.push(
        `Farmer-attested REAL origin by ${rawAttestation.attestedByUserId}: ${rawAttestation.note}`
      );
      return {
        ok: true,
        record: {
          legacyFieldId: fieldId,
          name: rawField.name.trim(),
          origin: 'REAL',
          collectionMethod: rawAttestation.collectionMethod,
          validationState: 'PENDING_VALIDATION',
          sensorCalibration: { applicability: 'NOT_APPLICABLE' },
          rawAdc: null,
          malformedAdcRaw,
          legacyOfflineMoistureRaw,
          legacyOfflineAdcRaw,
          syntheticDemoAdcStripped: false,
          legacyUnverifiedAdcStripped,
          pinLabel,
          deviceRef: null,
          sensorRef: null,
          moisturePct,
          legacyTimestampRaw,
          legacySensorStatusRaw,
          legacyCalibrationStatusRaw,
          timezoneCertainty,
          faults,
          notes,
          preservedDryAdcRef: calRefs.preservedDryAdcRef,
          preservedWetAdcRef: calRefs.preservedWetAdcRef,
          preservedDryAdcRefRaw: calRefs.preservedDryAdcRefRaw,
          preservedWetAdcRefRaw: calRefs.preservedWetAdcRefRaw,
          calibrationRefDiagnostics: calRefs.diagnostics,
          calibrationUnverified: hasLegacyCalibrationEvidence,
          preservedAgronomicData,
        },
      };
    }

    if (rawAttestation && !attCheck.valid) {
      notes.push(
        `Ignored invalid attestation for "${fieldId}": ${attCheck.reason ?? 'validation failed'}`
      );
    }

    notes.push(
      'Manual Entry UI label alone does not prove real-world origin; preserved as UNKNOWN pending review.'
    );
    return {
      ok: true,
      record: {
        legacyFieldId: fieldId,
        name: rawField.name.trim(),
        origin: 'UNKNOWN',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        validationState: 'PENDING_VALIDATION',
        sensorCalibration: { applicability: 'NOT_APPLICABLE' },
        rawAdc: null,
        malformedAdcRaw,
        legacyOfflineMoistureRaw,
        legacyOfflineAdcRaw,
        syntheticDemoAdcStripped: false,
        legacyUnverifiedAdcStripped,
        pinLabel,
        deviceRef: null,
        sensorRef: null,
        moisturePct,
        legacyTimestampRaw,
        legacySensorStatusRaw,
        legacyCalibrationStatusRaw,
        timezoneCertainty,
        faults,
        notes,
        preservedDryAdcRef: calRefs.preservedDryAdcRef,
        preservedWetAdcRef: calRefs.preservedWetAdcRef,
        preservedDryAdcRefRaw: calRefs.preservedDryAdcRefRaw,
        preservedWetAdcRefRaw: calRefs.preservedWetAdcRefRaw,
        calibrationRefDiagnostics: calRefs.diagnostics,
        calibrationUnverified: hasLegacyCalibrationEvidence,
        preservedAgronomicData,
      },
    };
  }

  // Case 4: Unpaired ESP32-labelled field (never infer a physical Device).
  if (dataSource === 'Live ESP32 Pin') {
    if (!faults.includes('LEGACY_UNVERIFIED')) {
      faults.push('LEGACY_UNVERIFIED');
    }
    notes.push(
      'ESP32 pin label retained strictly as pinLabel; no physical Device pairing verified.'
    );

    let preservedRawAdc: number | null = null;
    if (hasRawAdcPresent) {
      if (
        typeof rawField.adcValue === 'number' &&
        isNumericallyValidRawAdc(rawField.adcValue, null)
      ) {
        preservedRawAdc = isOffline ? null : rawField.adcValue;
      } else if (
        typeof rawField.adcValue === 'number' &&
        !Number.isFinite(rawField.adcValue)
      ) {
        malformedAdcRaw = rawField.adcValue;
        faults.push('NON_FINITE_VALUE');
        notes.push(
          `Invalid non-finite legacy adcValue (${String(rawField.adcValue)}) recorded as NON_FINITE_VALUE fault.`
        );
      } else {
        malformedAdcRaw = rawField.adcValue;
        faults.push('ADC_OUT_OF_RANGE');
        notes.push(
          `Invalid legacy adcValue (${String(rawField.adcValue)}) is not a non-negative integer; recorded as ADC_OUT_OF_RANGE fault.`
        );
      }
    }

    if (calRefs.bothDistinctValid) {
      notes.push(
        'Distinct numeric dry/wet ADC refs preserved as LEGACY_UNVERIFIED; not upgraded to CALIBRATED.'
      );
    }
    return {
      ok: true,
      record: {
        legacyFieldId: fieldId,
        name: rawField.name.trim(),
        origin: 'UNKNOWN',
        collectionMethod: 'LIVE_SENSOR',
        validationState: 'PENDING_VALIDATION',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'UNKNOWN',
          orientation: 'UNKNOWN',
          referenceSource: 'NONE',
        },
        rawAdc: preservedRawAdc,
        malformedAdcRaw,
        legacyOfflineMoistureRaw,
        legacyOfflineAdcRaw,
        syntheticDemoAdcStripped: false,
        legacyUnverifiedAdcStripped: false,
        pinLabel,
        deviceRef: null,
        sensorRef: null,
        moisturePct,
        legacyTimestampRaw,
        legacySensorStatusRaw,
        legacyCalibrationStatusRaw,
        timezoneCertainty,
        faults,
        notes,
        preservedDryAdcRef: calRefs.preservedDryAdcRef,
        preservedWetAdcRef: calRefs.preservedWetAdcRef,
        preservedDryAdcRefRaw: calRefs.preservedDryAdcRefRaw,
        preservedWetAdcRefRaw: calRefs.preservedWetAdcRefRaw,
        calibrationRefDiagnostics: calRefs.diagnostics,
        calibrationUnverified: true,
        preservedAgronomicData,
      },
    };
  }

  // Unknown data source label -> quarantine for manual inspection.
  return {
    ok: false,
    reasonCode: 'UNKNOWN_DATA_SOURCE',
    detail: `Unrecognized legacy dataSource: "${dataSource}".`,
  };
}

const OPTIONAL_STRING_KNOWN_KEYS = [
  'esp32Pin',
  'lastUpdated',
  'sensorStatus',
  'calibrationStatus',
  'cropType',
  'variety',
  'drainageNotes',
  'organicMatterNotes',
  'approvalAction',
  'approvalTimestamp',
  'approvalSnapshotKey',
] as const;

const OPTIONAL_NUMBER_KNOWN_KEYS = ['baselineThreshold', 'soilPh'] as const;

/**
 * Explicit, non-tautological migration reconciliation verifier.
 * Checks property-level dispositions, deep preservation of unknown/nested/history/
 * malformed-metadata values, attestation dispositions, duplicate quarantine IDs,
 * and Zod schema validity of the generated MigrationBatch & QuarantineRecords.
 *
 * NOTE: This performs explicit, testable accounting over the complete parsed
 * legacy source; it is NOT a cryptographic proof of external source completeness.
 */
export function evaluateMigrationReconciliation(params: {
  parsedRoot: unknown;
  rawJson?: string;
  batch: MigrationBatch;
  rootSections: LegacyRootSectionsAccount | null;
  classifiedFields: ClassifiedLegacyField[];
  classifiedFieldIndices: Map<number, ClassifiedLegacyField>;
  quarantineRecords: QuarantineRecord[];
  propertyAccounting: PropertyAccountingEntry[];
  attestationsByFieldId?: Record<string, LegacyManualAttestation>;
  attestationDispositions: AttestationDisposition[];
  schemaValidationErrors?: string[];
}): MigrationReconciliationResult {
  const issues: string[] = [];

  // F-09B & Prompt 04N: Require well-formed, strictly unique propertyAccounting entries
  // and build an independent expected-path inventory for exact reverse-membership checking.
  const accountingByPath = new Map<string, PropertyAccountingEntry>();
  const expectedAccountingPaths = new Set<string>();
  for (const entry of params.propertyAccounting) {
    if (
      !entry ||
      typeof entry !== 'object' ||
      typeof entry.path !== 'string' ||
      entry.path.length === 0
    ) {
      issues.push(
        `Malformed propertyAccounting entry with invalid path "${String((entry as { path?: unknown } | null | undefined)?.path)}".`
      );
      continue;
    }
    if (
      typeof entry.disposition !== 'string' ||
      !VALID_PROPERTY_DISPOSITIONS.has(entry.disposition)
    ) {
      issues.push(
        `Malformed propertyAccounting entry "${entry.path}" has invalid disposition "${String(entry.disposition)}".`
      );
    }
    const existing = accountingByPath.get(entry.path);
    if (existing) {
      if (existing.disposition !== entry.disposition) {
        issues.push(
          `Duplicate propertyAccounting path "${entry.path}" with conflicting dispositions: "${existing.disposition}" vs "${entry.disposition}".`
        );
      } else {
        issues.push(
          `Duplicate propertyAccounting path "${entry.path}" (disposition: "${entry.disposition}").`
        );
      }
      continue;
    }
    accountingByPath.set(entry.path, entry);
  }

  // 1. Validate MigrationBatch and every QuarantineRecord against actual schemas.
  const batchCheck = MigrationBatchSchema.safeParse(params.batch);
  if (!batchCheck.success) {
    issues.push(
      `MigrationBatch schema validation failed: ${batchCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    );
  }

  const quarantineById = new Map<string, QuarantineRecord>();
  const quarantineByRecordKey = new Map<string, QuarantineRecord[]>();
  for (const q of params.quarantineRecords) {
    const qCheck = QuarantineRecordSchema.safeParse(q);
    if (!qCheck.success) {
      issues.push(
        `QuarantineRecord "${String(q?.id)}" schema validation failed: ${qCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
      );
    }
    if (quarantineById.has(q.id)) {
      issues.push(`Duplicate QuarantineRecord id detected: "${q.id}".`);
    } else {
      quarantineById.set(q.id, q);
    }
    if (
      !VALID_QUARANTINE_KEY_PREFIX_LIST.some((prefix) =>
        q.rawRecordKey.startsWith(prefix)
      )
    ) {
      issues.push(
        `QuarantineRecord "${String(q?.id)}" has unnamespaced or unrecognized rawRecordKey "${String(q?.rawRecordKey)}".`
      );
    }
    const existingForKey = quarantineByRecordKey.get(q.rawRecordKey);
    if (existingForKey) {
      existingForKey.push(q);
    } else {
      quarantineByRecordKey.set(q.rawRecordKey, [q]);
    }
  }

  if (params.schemaValidationErrors && params.schemaValidationErrors.length > 0) {
    for (const err of params.schemaValidationErrors) {
      issues.push(err);
    }
  }

  // 2. Verify record counts & quarantine counts.
  const { summaryCounts } = params.batch;
  const accountedFields =
    summaryCounts.classifiedDemo +
    summaryCounts.classifiedSimulated +
    summaryCounts.classifiedRealAttested +
    summaryCounts.classifiedUnknown +
    summaryCounts.quarantinedFields;
  if (accountedFields !== summaryCounts.sourceFields) {
    issues.push(
      `Field count mismatch: accounted ${accountedFields} vs sourceFields ${summaryCounts.sourceFields}.`
    );
  }

  const expectedClassifiedCount =
    summaryCounts.classifiedDemo +
    summaryCounts.classifiedSimulated +
    summaryCounts.classifiedRealAttested +
    summaryCounts.classifiedUnknown;
  if (params.classifiedFields.length !== expectedClassifiedCount) {
    issues.push(
      `classifiedFields.length (${params.classifiedFields.length}) disagrees with summaryCounts classified total (${expectedClassifiedCount}).`
    );
  }

  const expectedQuarantineCount =
    summaryCounts.quarantinedFields +
    summaryCounts.rootQuarantined +
    summaryCounts.unrecognizedRootKeys +
    summaryCounts.malformedRootSections +
    summaryCounts.orphanAttestations;
  if (params.quarantineRecords.length !== expectedQuarantineCount) {
    issues.push(
      `Quarantine count mismatch: actual ${params.quarantineRecords.length} vs expected ${expectedQuarantineCount}.`
    );
  }

  // 3. Verify root properties, root quarantine payloads, malformed sections, historyLog elements, and deep equality.
  if (isPlainObject(params.parsedRoot) && Array.isArray(params.parsedRoot.fields)) {
    const parsed = params.parsedRoot;
    const sourceFields = params.parsedRoot.fields;

    for (const rootKey of Object.keys(parsed)) {
      const rootPath = `root.${rootKey}`;
      expectedAccountingPaths.add(rootPath);
      const acct = accountingByPath.get(rootPath);
      if (!acct) {
        issues.push(`Missing property disposition for ${rootPath}.`);
      }

      // F-09C: Verify unrecognized root keys have exact matching QuarantineRecord + verbatim rawPayload.
      if (!KNOWN_ROOT_KEYS.has(rootKey)) {
        if (acct && acct.disposition !== 'QUARANTINED') {
          issues.push(
            `Unrecognized root property ${rootPath} must have disposition QUARANTINED, got "${acct.disposition}".`
          );
        }
        const expectedRootKey = buildUnrecognizedRootKeyQuarantineKey(rootKey);
        const qMatches = (quarantineByRecordKey.get(expectedRootKey) ?? []).filter(
          (q) => q.reasonCode === 'UNRECOGNIZED_ROOT_KEY'
        );
        if (qMatches.length === 0) {
          issues.push(`Missing UNRECOGNIZED_ROOT_KEY QuarantineRecord for ${rootPath}.`);
        } else if (qMatches.length > 1) {
          issues.push(`Multiple UNRECOGNIZED_ROOT_KEY QuarantineRecords found for ${rootPath}.`);
        } else if (!deepValuesEqual(qMatches[0].rawPayload, parsed[rootKey])) {
          issues.push(
            `Quarantined root property ${rootPath} rawPayload does not match original source value.`
          );
        }
      }
    }

    // F-09C: Independently detect malformed known root sections directly from parsed source.
    const expectedMalformedRootSections: Array<{ key: string; reasonCode: string }> = [];
    if ('farm' in parsed && parsed.farm !== null && !isPlainObject(parsed.farm)) {
      expectedMalformedRootSections.push({
        key: 'farm',
        reasonCode: 'MALFORMED_FARM_SECTION',
      });
    }
    if (
      'systemMode' in parsed &&
      parsed.systemMode !== null &&
      (typeof parsed.systemMode !== 'string' || !VALID_SYSTEM_MODES.has(parsed.systemMode))
    ) {
      expectedMalformedRootSections.push({
        key: 'systemMode',
        reasonCode: 'INVALID_SYSTEM_MODE',
      });
    }
    if (
      'weatherPreset' in parsed &&
      parsed.weatherPreset !== null &&
      (typeof parsed.weatherPreset !== 'string' ||
        !VALID_WEATHER_PRESETS.has(parsed.weatherPreset))
    ) {
      expectedMalformedRootSections.push({
        key: 'weatherPreset',
        reasonCode: 'INVALID_WEATHER_PRESET',
      });
    }
    if ('historyLog' in parsed && !Array.isArray(parsed.historyLog)) {
      expectedMalformedRootSections.push({
        key: 'historyLog',
        reasonCode: 'MALFORMED_HISTORY_LOG',
      });
    }
    for (const ms of expectedMalformedRootSections) {
      const rootPath = `root.${ms.key}`;
      const acct = accountingByPath.get(rootPath);
      if (acct && acct.disposition !== 'QUARANTINED') {
        issues.push(
          `Malformed root section ${rootPath} (${ms.reasonCode}) must have disposition QUARANTINED, got "${acct.disposition}".`
        );
      }
      const expectedMalformedKey = buildMalformedRootSectionQuarantineKey(ms.key);
      const qMatches = (quarantineByRecordKey.get(expectedMalformedKey) ?? []).filter(
        (q) => q.reasonCode === ms.reasonCode
      );
      if (qMatches.length === 0) {
        issues.push(`Missing ${ms.reasonCode} QuarantineRecord for ${rootPath}.`);
      } else if (qMatches.length > 1) {
        issues.push(`Multiple ${ms.reasonCode} QuarantineRecords found for ${rootPath}.`);
      } else if (!deepValuesEqual(qMatches[0].rawPayload, parsed[ms.key])) {
        issues.push(
          `Quarantined malformed root section ${rootPath} rawPayload does not match original source value.`
        );
      }
    }

    if (params.rootSections === null) {
      issues.push('rootSections is unexpectedly null for a valid root object.');
    } else {
      if (summaryCounts.malformedRootSections !== params.rootSections.malformedSections.length) {
        issues.push(
          `malformedRootSections count (${summaryCounts.malformedRootSections}) disagrees with rootSections.malformedSections.length (${params.rootSections.malformedSections.length}).`
        );
      }
      if (summaryCounts.malformedRootSections !== expectedMalformedRootSections.length) {
        issues.push(
          `malformedRootSections count (${summaryCounts.malformedRootSections}) disagrees with detected malformed root sections (${expectedMalformedRootSections.length}).`
        );
      }
      if ('farm' in parsed && !deepValuesEqual(params.rootSections.farm, parsed.farm)) {
        issues.push('root.farm was not preserved verbatim in rootSections.farm.');
      }
      if ('historyLog' in parsed) {
        if (Array.isArray(parsed.historyLog)) {
          if (
            !deepValuesEqual(params.rootSections.historyLog, parsed.historyLog)
          ) {
            issues.push('root.historyLog array contents differ from preserved rootSections.historyLog.');
          }
          for (let i = 0; i < parsed.historyLog.length; i += 1) {
            const historyPath = `root.historyLog[${i}]`;
            expectedAccountingPaths.add(historyPath);
            if (!accountingByPath.has(historyPath)) {
              issues.push(`Missing property disposition for ${historyPath}.`);
            }
          }
        } else if (
          !deepValuesEqual(params.rootSections.historyLogRaw, parsed.historyLog)
        ) {
          issues.push('Malformed root.historyLog was not preserved verbatim in rootSections.historyLogRaw.');
        }
      }

      // 4. Verify every source field occurrence, quarantined payloads, property accounting, and classified parity.
      if (sourceFields.length !== summaryCounts.sourceFields) {
        issues.push(
          `parsed.fields.length (${sourceFields.length}) disagrees with summaryCounts.sourceFields (${summaryCounts.sourceFields}).`
        );
      }

      // Compute duplicate field IDs directly from sourceFields.
      const sourceIdCounts = new Map<string, number>();
      for (const rawField of sourceFields) {
        if (isPlainObject(rawField) && isNonEmptyString(rawField.id)) {
          const id = rawField.id.trim();
          sourceIdCounts.set(id, (sourceIdCounts.get(id) ?? 0) + 1);
        }
      }
      const duplicateSourceIds = new Set<string>(
        Array.from(sourceIdCounts.entries())
          .filter(([, count]) => count > 1)
          .map(([id]) => id)
      );

      // F-09F: Verify exact parity, bounds, uniqueness, and deterministic source order between classifiedFieldIndices and classifiedFields.
      const validIndexEntries: Array<[number, ClassifiedLegacyField]> = [];
      for (const [idx, rec] of params.classifiedFieldIndices.entries()) {
        if (!Number.isInteger(idx) || idx < 0 || idx >= sourceFields.length) {
          issues.push(
            `classifiedFieldIndices contains out-of-range or non-integer source index: ${String(idx)}.`
          );
          continue;
        }
        validIndexEntries.push([idx, rec]);
      }
      validIndexEntries.sort((a, b) => a[0] - b[0]);

      if (params.classifiedFields.length !== validIndexEntries.length) {
        issues.push(
          `classifiedFields length (${params.classifiedFields.length}) does not match classifiedFieldIndices size (${validIndexEntries.length}).`
        );
      } else {
        const seenClassifiedIds = new Set<string>();
        for (let pos = 0; pos < validIndexEntries.length; pos += 1) {
          const [sourceIdx, indexedRec] = validIndexEntries[pos];
          const arrayRec = params.classifiedFields[pos];
          if (!deepValuesEqual(arrayRec, indexedRec)) {
            issues.push(
              `classifiedFields[${pos}] does not match classifiedFieldIndices entry for source index ${sourceIdx}.`
            );
          }
          if (seenClassifiedIds.has(indexedRec.legacyFieldId)) {
            issues.push(
              `Duplicate legacyFieldId "${indexedRec.legacyFieldId}" appears in classifiedFieldIndices.`
            );
          } else {
            seenClassifiedIds.add(indexedRec.legacyFieldId);
          }
          const srcField = sourceFields[sourceIdx];
          if (isPlainObject(srcField) && isNonEmptyString(srcField.id)) {
            const trimmedSrcId = srcField.id.trim();
            if (indexedRec.legacyFieldId !== trimmedSrcId) {
              issues.push(
                `classifiedFieldIndices[${sourceIdx}].legacyFieldId ("${indexedRec.legacyFieldId}") does not match source field id ("${trimmedSrcId}").`
              );
            }
          }
        }
      }

      for (let i = 0; i < sourceFields.length; i += 1) {
        const rawField = sourceFields[i];
        const trimmedFieldId =
          isPlainObject(rawField) && isNonEmptyString(rawField.id)
            ? rawField.id.trim()
            : null;
        const isDuplicateId =
          trimmedFieldId !== null && duplicateSourceIds.has(trimmedFieldId);
        const classified = params.classifiedFieldIndices.get(i);

        if (isDuplicateId && classified) {
          issues.push(
            `Duplicate field ID "${trimmedFieldId}" at fields[${i}] must be quarantined, not classified.`
          );
          continue;
        }

        if (!classified) {
          // F-09E: Require top-level AND every subkey disposition to be QUARANTINED.
          const topFieldPath = `fields[${i}]`;
          expectedAccountingPaths.add(topFieldPath);
          const topAcct = accountingByPath.get(topFieldPath);
          if (!topAcct) {
            issues.push(`Missing quarantine disposition for ${topFieldPath}.`);
          } else if (topAcct.disposition !== 'QUARANTINED') {
            issues.push(
              `Quarantined field ${topFieldPath} must have disposition QUARANTINED, got "${topAcct.disposition}".`
            );
          }
          if (isPlainObject(rawField)) {
            for (const key of Object.keys(rawField)) {
              const propPath = `fields[${i}].${key}`;
              expectedAccountingPaths.add(propPath);
              const propAcct = accountingByPath.get(propPath);
              if (!propAcct) {
                issues.push(
                  `Missing property disposition for quarantined field property ${propPath}.`
                );
              } else if (propAcct.disposition !== 'QUARANTINED') {
                issues.push(
                  `Quarantined field property ${propPath} must have disposition QUARANTINED, got "${propAcct.disposition}".`
                );
              }
            }
          }

          // F-09D: Match QuarantineRecord by unambiguous category-namespaced occurrence key and deep-check rawPayload.
          const expectedRawRecordKey = isDuplicateId
            ? buildDuplicateFieldQuarantineKey(i, trimmedFieldId)
            : trimmedFieldId !== null
              ? buildFieldQuarantineKey(i, trimmedFieldId)
              : buildUnidentifiedFieldQuarantineKey(i);
          const fieldQuarantineMatches =
            quarantineByRecordKey.get(expectedRawRecordKey) ?? [];
          if (fieldQuarantineMatches.length === 0) {
            issues.push(
              `Missing QuarantineRecord for quarantined field occurrence fields[${i}] (expected rawRecordKey "${expectedRawRecordKey}").`
            );
          } else if (fieldQuarantineMatches.length > 1) {
            issues.push(
              `Multiple QuarantineRecords match quarantined field occurrence fields[${i}] ("${expectedRawRecordKey}").`
            );
          } else {
            const fieldQr = fieldQuarantineMatches[0];
            if (
              ATTESTATION_QUARANTINE_REASON_CODES.has(fieldQr.reasonCode) ||
              ROOT_QUARANTINE_REASON_CODES.has(fieldQr.reasonCode)
            ) {
              issues.push(
                `Quarantined field occurrence fields[${i}] ("${expectedRawRecordKey}") has invalid non-field reasonCode "${fieldQr.reasonCode}".`
              );
            }
            if (isDuplicateId) {
              if (fieldQr.reasonCode !== 'DUPLICATE_FIELD_ID') {
                issues.push(
                  `Duplicate field occurrence fields[${i}] ("${expectedRawRecordKey}") must have reasonCode DUPLICATE_FIELD_ID, got "${fieldQr.reasonCode}".`
                );
              }
            } else {
              const expectedClassification = classifyLegacyField(rawField, {
                sourceKey: params.batch.sourceKey,
                evaluatedAtUtc: params.batch.createdAtUtc,
                attestationsByFieldId: params.attestationsByFieldId,
              });
              if (expectedClassification.ok) {
                issues.push(
                  `Quarantined field occurrence fields[${i}] ("${expectedRawRecordKey}") is independently classifiable and must not be quarantined (reasonCode "${fieldQr.reasonCode}").`
                );
              } else if (fieldQr.reasonCode !== expectedClassification.reasonCode) {
                issues.push(
                  `Quarantined field occurrence fields[${i}] ("${expectedRawRecordKey}") has mismatched reasonCode "${fieldQr.reasonCode}" (expected "${expectedClassification.reasonCode}").`
                );
              }
            }
            if (!deepValuesEqual(fieldQr.rawPayload, rawField)) {
              issues.push(
                `Quarantined field occurrence fields[${i}] ("${expectedRawRecordKey}") rawPayload does not match original source field.`
              );
            }
          }
          continue;
        }
        if (!isPlainObject(rawField)) {
          issues.push(`Classified field at index ${i} did not originate from a plain object.`);
          continue;
        }

        const malformedMap = new Map<string, MalformedMetadataEntry>();
        for (const m of classified.preservedAgronomicData.malformedMetadata) {
          malformedMap.set(m.field, m);
        }

        for (const key of Object.keys(rawField)) {
          const path = `fields[${i}].${key}`;
          expectedAccountingPaths.add(path);
          if (!accountingByPath.has(path)) {
            issues.push(`Missing property disposition for ${path}.`);
            continue;
          }

          const rawVal = rawField[key];
          if (!KNOWN_FIELD_KEYS.has(key)) {
            if (
              !Object.prototype.hasOwnProperty.call(
                classified.preservedAgronomicData.unknownFieldKeys,
                key
              ) ||
              !deepValuesEqual(
                classified.preservedAgronomicData.unknownFieldKeys[key],
                rawVal
              )
            ) {
              issues.push(`Unknown property ${path} was dropped or altered during preservation.`);
            }
            continue;
          }

          // Deep-verify history array preservation.
          if (key === 'history' && rawVal !== undefined && rawVal !== null) {
            if (Array.isArray(rawVal)) {
              if (!deepValuesEqual(classified.preservedAgronomicData.history, rawVal)) {
                issues.push(`Field history array at ${path} was altered or omitted entries.`);
              }
            } else {
              const entry = malformedMap.get('history');
              if (!entry || !deepValuesEqual(entry.rawValue, rawVal)) {
                issues.push(`Malformed history at ${path} was not preserved in malformedMetadata.`);
              }
            }
            continue;
          }

          // Verify wrong-typed known optional string keys are never silently nulled.
          if (
            (OPTIONAL_STRING_KNOWN_KEYS as readonly string[]).includes(key) &&
            rawVal !== undefined &&
            rawVal !== null &&
            typeof rawVal !== 'string'
          ) {
            const entry = malformedMap.get(key);
            if (!entry || !deepValuesEqual(entry.rawValue, rawVal)) {
              issues.push(`Wrong-typed string metadata ${path} was silently discarded.`);
            }
            continue;
          }

          // Verify wrong-typed known optional numeric keys are never silently nulled.
          if (
            (OPTIONAL_NUMBER_KNOWN_KEYS as readonly string[]).includes(key) &&
            rawVal !== undefined &&
            rawVal !== null &&
            (typeof rawVal !== 'number' || !Number.isFinite(rawVal))
          ) {
            const entry = malformedMap.get(key);
            if (!entry || !deepValuesEqual(entry.rawValue, rawVal)) {
              issues.push(`Wrong-typed numeric metadata ${path} was silently discarded.`);
            }
            continue;
          }

          // Verify wrong-typed sensorCalibrated is never silently nulled.
          if (
            key === 'sensorCalibrated' &&
            rawVal !== undefined &&
            rawVal !== null &&
            typeof rawVal !== 'boolean'
          ) {
            const entry = malformedMap.get('sensorCalibrated');
            if (!entry || !deepValuesEqual(entry.rawValue, rawVal)) {
              issues.push(`Wrong-typed sensorCalibrated at ${path} was silently discarded.`);
            }
          }
        }
      }
    }
  } else {
    // F-09C: Invalid / unparseable root must be quarantined with matching rawPayload.
    expectedAccountingPaths.add('root');
    const rootAcct = accountingByPath.get('root');
    if (!rootAcct) {
      issues.push('Missing disposition for malformed/invalid root payload.');
    } else if (rootAcct.disposition !== 'QUARANTINED') {
      issues.push(
        `Malformed/invalid root payload must have disposition QUARANTINED, got "${rootAcct.disposition}".`
      );
    }
    const expectedInvalidRootKey = buildInvalidRootQuarantineKey(
      params.batch.sourceKey
    );
    const rootQrs = (
      quarantineByRecordKey.get(expectedInvalidRootKey) ?? []
    ).filter(
      (q) => q.reasonCode === 'MALFORMED_JSON' || q.reasonCode === 'INVALID_ROOT_SHAPE'
    );
    if (rootQrs.length === 0) {
      issues.push(
        `Missing MALFORMED_JSON / INVALID_ROOT_SHAPE QuarantineRecord for sourceKey "${params.batch.sourceKey}".`
      );
    } else if (rootQrs.length > 1) {
      issues.push(
        `Multiple root failure QuarantineRecords found for sourceKey "${params.batch.sourceKey}".`
      );
    } else {
      const rootQr = rootQrs[0];
      if (rootQr.reasonCode === 'MALFORMED_JSON') {
        if (params.rawJson !== undefined && !deepValuesEqual(rootQr.rawPayload, params.rawJson)) {
          issues.push(
            'MALFORMED_JSON root QuarantineRecord rawPayload does not match original rawJson string.'
          );
        }
      } else if (!deepValuesEqual(rootQr.rawPayload, params.parsedRoot)) {
        issues.push(
          'INVALID_ROOT_SHAPE root QuarantineRecord rawPayload does not match original parsed root payload.'
        );
      }
    }
  }

  // 5. F-09A: Verify every attestation has EXACTLY ONE explicit disposition (no duplicates, no extras, no reused quarantine IDs).
  const dispByKey = new Map<string, AttestationDisposition>();
  const usedAttestationQuarantineIds = new Set<string>();
  const sourceAttestationKeys = params.attestationsByFieldId
    ? Object.keys(params.attestationsByFieldId)
    : [];
  const sourceAttestationKeySet = new Set(sourceAttestationKeys);

  for (const d of params.attestationDispositions) {
    if (dispByKey.has(d.attestationKey)) {
      const existing = dispByKey.get(d.attestationKey)!;
      if (existing.status !== d.status) {
        issues.push(
          `Duplicate attestationDisposition for key "${d.attestationKey}" with conflicting statuses: "${existing.status}" vs "${d.status}".`
        );
      } else {
        issues.push(
          `Duplicate attestationDisposition for key "${d.attestationKey}" (status: "${d.status}").`
        );
      }
      continue;
    }
    if (!sourceAttestationKeySet.has(d.attestationKey)) {
      issues.push(
        `Extra attestationDisposition "${d.attestationKey}" does not correspond to any source attestation.`
      );
    }
    dispByKey.set(d.attestationKey, d);
  }

  if (params.attestationsByFieldId) {
    for (const attKey of sourceAttestationKeys) {
      const attPath = `attestations.${attKey}`;
      expectedAccountingPaths.add(attPath);
      const attAcct = accountingByPath.get(attPath);
      if (!attAcct) {
        issues.push(`Missing property disposition for ${attPath}.`);
      }
      const disp = dispByKey.get(attKey);
      if (!disp) {
        issues.push(`Attestation "${attKey}" has no recorded disposition.`);
        continue;
      }
      if (
        typeof disp.status !== 'string' ||
        !VALID_ATTESTATION_DISPOSITION_STATUSES.has(disp.status)
      ) {
        issues.push(
          `Attestation "${attKey}" has invalid or unsupported disposition status "${String(disp.status)}".`
        );
        continue;
      }
      if (disp.status === 'APPLIED') {
        if (attAcct && attAcct.disposition !== 'TRANSFORMED') {
          issues.push(
            `Applied attestation property ${attPath} must have disposition TRANSFORMED, got "${attAcct.disposition}".`
          );
        }
        if (disp.quarantineRecordId !== null) {
          issues.push(
            `Applied attestation "${attKey}" must not link to a QuarantineRecord ("${disp.quarantineRecordId}").`
          );
        }
      } else {
        const expectedAttKey = buildAttestationQuarantineKey(attKey);
        const expectedReasonCode = ATTESTATION_STATUS_REASON_CODE.get(disp.status);
        if (!expectedReasonCode) {
          issues.push(
            `Non-applied attestation "${attKey}" has unmapped disposition status "${disp.status}".`
          );
          continue;
        }
        if (attAcct && attAcct.disposition !== 'QUARANTINED') {
          issues.push(
            `Non-applied attestation property ${attPath} (${disp.status}) must have disposition QUARANTINED, got "${attAcct.disposition}".`
          );
        }
        if (!disp.quarantineRecordId || !quarantineById.has(disp.quarantineRecordId)) {
          issues.push(
            `Non-applied attestation "${attKey}" (${disp.status}) is missing a valid QuarantineRecord.`
          );
        } else if (usedAttestationQuarantineIds.has(disp.quarantineRecordId)) {
          issues.push(
            `Non-applied attestation "${attKey}" reuses QuarantineRecord id "${disp.quarantineRecordId}".`
          );
        } else {
          usedAttestationQuarantineIds.add(disp.quarantineRecordId);
          const qr = quarantineById.get(disp.quarantineRecordId)!;
          if (qr.rawRecordKey !== expectedAttKey) {
            issues.push(
              `Non-applied attestation "${attKey}" links to wrong quarantine category/key "${qr.rawRecordKey}" (expected "${expectedAttKey}").`
            );
          }
          if (!ATTESTATION_QUARANTINE_REASON_CODES.has(qr.reasonCode)) {
            issues.push(
              `Non-applied attestation "${attKey}" links to non-attestation reasonCode "${qr.reasonCode}".`
            );
          } else if (qr.reasonCode !== expectedReasonCode) {
            issues.push(
              `Non-applied attestation "${attKey}" (${disp.status}) links to mismatched reasonCode "${qr.reasonCode}" (expected "${expectedReasonCode}").`
            );
          }
          if (!deepValuesEqual(qr.rawPayload, params.attestationsByFieldId[attKey])) {
            issues.push(
              `Quarantined attestation "${attKey}" rawPayload does not match original attestation.`
            );
          }
        }
      }
    }
  }

  // Prompt 04N: Enforce exact reverse membership (no unexpected/unmapped propertyAccounting paths)
  // and confirm complete forward membership against the independently derived path inventory.
  for (const submittedPath of accountingByPath.keys()) {
    if (!expectedAccountingPaths.has(submittedPath)) {
      issues.push(
        `Unexpected propertyAccounting path "${submittedPath}" does not correspond to any source property.`
      );
    }
  }
  for (const expectedPath of expectedAccountingPaths) {
    if (!accountingByPath.has(expectedPath)) {
      const alreadyReported = issues.some((issue) =>
        issue.includes(`for ${expectedPath}.`) ||
        issue.includes(`for malformed/invalid root payload.`)
      );
      if (!alreadyReported) {
        issues.push(`Missing property disposition for ${expectedPath}.`);
      }
    }
  }

  return {
    balanced: issues.length === 0,
    issues,
  };
}

function finalizeReport(params: {
  parsedRoot: unknown;
  rawJson?: string;
  batch: MigrationBatch;
  rootSections: LegacyRootSectionsAccount | null;
  classifiedFields: ClassifiedLegacyField[];
  classifiedFieldIndices: Map<number, ClassifiedLegacyField>;
  quarantineRecords: QuarantineRecord[];
  propertyAccounting: PropertyAccountingEntry[];
  attestationsByFieldId?: Record<string, LegacyManualAttestation>;
  attestationDispositions: AttestationDisposition[];
  hasDuplicateIdConflict: boolean;
}): LegacyMigrationDryRunReport {
  const schemaValidationErrors: string[] = [];
  const batchCheck = MigrationBatchSchema.safeParse(params.batch);
  if (!batchCheck.success) {
    schemaValidationErrors.push(
      `MigrationBatch validation failed: ${batchCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
    );
  }
  for (const q of params.quarantineRecords) {
    const qCheck = QuarantineRecordSchema.safeParse(q);
    if (!qCheck.success) {
      schemaValidationErrors.push(
        `QuarantineRecord "${String(q?.id)}" validation failed: ${qCheck.error.issues.map((i) => `${i.path.join('.')}: ${i.message}`).join('; ')}`
      );
    }
  }

  const reconciliation = evaluateMigrationReconciliation({
    parsedRoot: params.parsedRoot,
    rawJson: params.rawJson,
    batch: params.batch,
    rootSections: params.rootSections,
    classifiedFields: params.classifiedFields,
    classifiedFieldIndices: params.classifiedFieldIndices,
    quarantineRecords: params.quarantineRecords,
    propertyAccounting: params.propertyAccounting,
    attestationsByFieldId: params.attestationsByFieldId,
    attestationDispositions: params.attestationDispositions,
    schemaValidationErrors,
  });

  return {
    batch: params.batch,
    rootSections: params.rootSections,
    classifiedFields: params.classifiedFields,
    quarantineRecords: params.quarantineRecords,
    propertyAccounting: params.propertyAccounting,
    attestationDispositions: params.attestationDispositions,
    schemaValidationErrors,
    reconciliationIssues: reconciliation.issues,
    hasDuplicateIdConflict: params.hasDuplicateIdConflict,
    reconciliationBalanced: reconciliation.balanced,
  };
}

/**
 * Pure dry-run migration report builder operating strictly on an injected
 * JSON string. Performs ZERO writes, reads no global storage, validates
 * evaluatedAtUtc, quarantines ALL entries sharing a duplicate field ID,
 * quarantines ALL non-applied attestations, preserves full agronomic data
 * and root sections, validates emitted batch/quarantine schemas, computes
 * deterministic batchHash + classificationRunHash, and runs explicit
 * property-level reconciliation accounting.
 */
export function buildMigrationDryRunReport(
  rawJson: string,
  context: LegacyMigrationContext
): LegacyMigrationDryRunReport {
  if (!isStrictUtcIsoTimestamp(context.evaluatedAtUtc)) {
    throw new Error(
      `Migration context.evaluatedAtUtc must be strict UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ), got "${context.evaluatedAtUtc}".`
    );
  }

  const batchHash = computeMigrationBatchHash({
    sourceKey: context.sourceKey,
    rawJson,
  });
  const classificationRunHash = computeClassificationRunHash({
    batchHash,
    attestationsByFieldId: context.attestationsByFieldId,
  });
  // Run-scoped preview placeholder derived from classificationRunHash (prefixed so
  // it never equals batchHash or classificationRunHash). Future DB persistence
  // must replace this with a database-generated surrogate UUID.
  const batchId = `mig-preview-${classificationRunHash.slice(0, 32)}`;

  const summaryCounts: MigrationSummaryCounts = {
    sourceFields: 0,
    classifiedDemo: 0,
    classifiedSimulated: 0,
    classifiedRealAttested: 0,
    classifiedUnknown: 0,
    quarantinedFields: 0,
    duplicateIdConflicts: 0,
    rootQuarantined: 0,
    malformedRootSections: 0,
    orphanAttestations: 0,
    fieldsWithUnknownKeys: 0,
    fieldsWithMalformedMetadata: 0,
    syntheticDemoAdcStripped: 0,
    legacyUnverifiedAdcStripped: 0,
    unverifiedCalibrations: 0,
    unrecognizedRootKeys: 0,
  };

  const classifiedFields: ClassifiedLegacyField[] = [];
  const classifiedFieldIndices = new Map<number, ClassifiedLegacyField>();
  const quarantineRecords: QuarantineRecord[] = [];
  const propertyAccounting: PropertyAccountingEntry[] = [];
  const attestationDispositions: AttestationDisposition[] = [];
  let qSeq = 0;
  const nextQuarantineId = (tag: string): string => {
    qSeq += 1;
    return `q-${classificationRunHash.slice(0, 12)}-${qSeq}-${tag}`;
  };

  const quarantineAllAttestationsForInvalidRoot = (reason: string): void => {
    if (!context.attestationsByFieldId) return;
    for (const attKey of Object.keys(context.attestationsByFieldId)) {
      const att = context.attestationsByFieldId[attKey];
      const qId = nextQuarantineId('att-root-fail');
      summaryCounts.orphanAttestations += 1;
      quarantineRecords.push({
        id: qId,
        batchId,
        rawRecordKey: buildAttestationQuarantineKey(attKey),
        rawPayload: att,
        reasonCode: 'ORPHAN_ATTESTATION',
        quarantinedAtUtc: context.evaluatedAtUtc,
      });
      attestationDispositions.push({
        attestationKey: attKey,
        fieldId: typeof att?.fieldId === 'string' ? att.fieldId : '',
        status: 'ORPHAN_NONEXISTENT_FIELD',
        detail: reason,
        quarantineRecordId: qId,
      });
      propertyAccounting.push({
        path: `attestations.${attKey}`,
        disposition: 'QUARANTINED',
        detail: reason,
      });
    }
  };

  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    quarantineRecords.push({
      id: nextQuarantineId('root'),
      batchId,
      rawRecordKey: buildInvalidRootQuarantineKey(context.sourceKey),
      rawPayload: rawJson,
      reasonCode: 'MALFORMED_JSON',
      quarantinedAtUtc: context.evaluatedAtUtc,
    });
    summaryCounts.rootQuarantined = 1;
    propertyAccounting.push({
      path: 'root',
      disposition: 'QUARANTINED',
      detail: 'Raw payload failed JSON.parse; preserved verbatim in QuarantineRecord.',
    });
    quarantineAllAttestationsForInvalidRoot(
      'Root payload failed JSON parsing; attestation quarantined verbatim.'
    );
    return finalizeReport({
      parsedRoot: null,
      rawJson,
      batch: {
        id: batchId,
        farmId: null,
        sourceKey: context.sourceKey,
        batchHash,
        classificationRunHash,
        status: 'FAILED',
        summaryCounts,
        createdAtUtc: context.evaluatedAtUtc,
      },
      rootSections: null,
      classifiedFields,
      classifiedFieldIndices,
      quarantineRecords,
      propertyAccounting,
      attestationsByFieldId: context.attestationsByFieldId,
      attestationDispositions,
      hasDuplicateIdConflict: false,
    });
  }

  if (!isPlainObject(parsed) || !Array.isArray(parsed.fields)) {
    quarantineRecords.push({
      id: nextQuarantineId('shape'),
      batchId,
      rawRecordKey: buildInvalidRootQuarantineKey(context.sourceKey),
      rawPayload: parsed,
      reasonCode: 'INVALID_ROOT_SHAPE',
      quarantinedAtUtc: context.evaluatedAtUtc,
    });
    summaryCounts.rootQuarantined = 1;
    propertyAccounting.push({
      path: 'root',
      disposition: 'QUARANTINED',
      detail: 'Parsed root is not a plain object with a fields array; preserved verbatim.',
    });
    quarantineAllAttestationsForInvalidRoot(
      'Root shape invalid; attestation quarantined verbatim.'
    );
    return finalizeReport({
      parsedRoot: parsed,
      rawJson,
      batch: {
        id: batchId,
        farmId: null,
        sourceKey: context.sourceKey,
        batchHash,
        classificationRunHash,
        status: 'FAILED',
        summaryCounts,
        createdAtUtc: context.evaluatedAtUtc,
      },
      rootSections: null,
      classifiedFields,
      classifiedFieldIndices,
      quarantineRecords,
      propertyAccounting,
      attestationsByFieldId: context.attestationsByFieldId,
      attestationDispositions,
      hasDuplicateIdConflict: false,
    });
  }

  // Account for every root section of arvum_v2_state + any unknown root keys.
  const unrecognizedRootKeys: Array<{ key: string; value: unknown }> = [];
  for (const key of Object.keys(parsed)) {
    if (!KNOWN_ROOT_KEYS.has(key)) {
      unrecognizedRootKeys.push({ key, value: parsed[key] });
      quarantineRecords.push({
        id: nextQuarantineId('rootkey'),
        batchId,
        rawRecordKey: buildUnrecognizedRootKeyQuarantineKey(key),
        rawPayload: parsed[key],
        reasonCode: 'UNRECOGNIZED_ROOT_KEY',
        quarantinedAtUtc: context.evaluatedAtUtc,
      });
      propertyAccounting.push({
        path: `root.${key}`,
        disposition: 'QUARANTINED',
        detail: `Unrecognized root key "${key}" preserved verbatim in QuarantineRecord.`,
      });
    }
  }
  summaryCounts.unrecognizedRootKeys = unrecognizedRootKeys.length;

  // Explicitly detect malformed root sections so nothing is silently coerced.
  const malformedSections: Array<{
    key: string;
    reasonCode: string;
    rawValue: unknown;
  }> = [];

  if ('farm' in parsed && parsed.farm !== null && !isPlainObject(parsed.farm)) {
    malformedSections.push({
      key: 'farm',
      reasonCode: 'MALFORMED_FARM_SECTION',
      rawValue: parsed.farm,
    });
  }
  if (
    'systemMode' in parsed &&
    parsed.systemMode !== null &&
    (typeof parsed.systemMode !== 'string' ||
      !VALID_SYSTEM_MODES.has(parsed.systemMode))
  ) {
    malformedSections.push({
      key: 'systemMode',
      reasonCode: 'INVALID_SYSTEM_MODE',
      rawValue: parsed.systemMode,
    });
  }
  if (
    'weatherPreset' in parsed &&
    parsed.weatherPreset !== null &&
    (typeof parsed.weatherPreset !== 'string' ||
      !VALID_WEATHER_PRESETS.has(parsed.weatherPreset))
  ) {
    malformedSections.push({
      key: 'weatherPreset',
      reasonCode: 'INVALID_WEATHER_PRESET',
      rawValue: parsed.weatherPreset,
    });
  }
  if ('historyLog' in parsed && !Array.isArray(parsed.historyLog)) {
    malformedSections.push({
      key: 'historyLog',
      reasonCode: 'MALFORMED_HISTORY_LOG',
      rawValue: parsed.historyLog,
    });
  }

  const malformedRootKeys = new Set(malformedSections.map((m) => m.key));
  for (const ms of malformedSections) {
    summaryCounts.malformedRootSections += 1;
    quarantineRecords.push({
      id: nextQuarantineId(`malformed-${ms.key}`),
      batchId,
      rawRecordKey: buildMalformedRootSectionQuarantineKey(ms.key),
      rawPayload: ms.rawValue,
      reasonCode: ms.reasonCode,
      quarantinedAtUtc: context.evaluatedAtUtc,
    });
    propertyAccounting.push({
      path: `root.${ms.key}`,
      disposition: 'QUARANTINED',
      detail: `Malformed root section "${ms.key}" (${ms.reasonCode}) preserved verbatim.`,
    });
  }

  // Record explicit dispositions for valid known root keys and historyLog entries.
  propertyAccounting.push({
    path: 'root.fields',
    disposition: 'TRANSFORMED',
    detail: `Processed ${parsed.fields.length} legacy field entries.`,
  });
  if ('farm' in parsed && !malformedRootKeys.has('farm')) {
    propertyAccounting.push({
      path: 'root.farm',
      disposition: 'PRESERVED',
      detail: 'Preserved verbatim in rootSections.farm.',
    });
  }
  if ('systemMode' in parsed && !malformedRootKeys.has('systemMode')) {
    propertyAccounting.push({
      path: 'root.systemMode',
      disposition: 'PRESERVED',
      detail: 'Preserved verbatim in rootSections.systemMode.',
    });
  }
  if ('weatherPreset' in parsed && !malformedRootKeys.has('weatherPreset')) {
    propertyAccounting.push({
      path: 'root.weatherPreset',
      disposition: 'PRESERVED',
      detail: 'Preserved verbatim in rootSections.weatherPreset.',
    });
  }
  if ('historyLog' in parsed && !malformedRootKeys.has('historyLog')) {
    const logArr = parsed.historyLog as unknown[];
    propertyAccounting.push({
      path: 'root.historyLog',
      disposition: 'PRESERVED',
      detail: `Preserved ${logArr.length} historyLog entries verbatim.`,
    });
    for (let i = 0; i < logArr.length; i += 1) {
      const entry = logArr[i];
      if (isPlainObject(entry)) {
        propertyAccounting.push({
          path: `root.historyLog[${i}]`,
          disposition: 'PRESERVED',
          detail: 'History log entry object preserved verbatim.',
        });
      } else {
        propertyAccounting.push({
          path: `root.historyLog[${i}]`,
          disposition: 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
          detail: `Unexpected non-object historyLog entry (${entry === null ? 'null' : typeof entry}) preserved verbatim.`,
        });
      }
    }
  }

  const rootSections: LegacyRootSectionsAccount = {
    farm: 'farm' in parsed ? parsed.farm : null,
    systemMode: 'systemMode' in parsed ? parsed.systemMode : null,
    weatherPreset: 'weatherPreset' in parsed ? parsed.weatherPreset : null,
    historyLog: Array.isArray(parsed.historyLog) ? [...parsed.historyLog] : [],
    historyLogRaw: 'historyLog' in parsed ? parsed.historyLog : null,
    historyLogPresent: 'historyLog' in parsed,
    unrecognizedRootKeys,
    malformedSections,
  };

  summaryCounts.sourceFields = parsed.fields.length;

  // Detect ALL duplicate field IDs up front (quarantine ALL conflicting occurrences).
  const idCounts = new Map<string, number>();
  for (const rawField of parsed.fields) {
    if (isPlainObject(rawField) && isNonEmptyString(rawField.id)) {
      const id = rawField.id.trim();
      idCounts.set(id, (idCounts.get(id) ?? 0) + 1);
    }
  }
  const duplicateIds = new Set<string>(
    Array.from(idCounts.entries())
      .filter(([, count]) => count > 1)
      .map(([id]) => id)
  );
  const hasDuplicateIdConflict = duplicateIds.size > 0;

  const classifiedByFieldId = new Map<string, { record: ClassifiedLegacyField; rawDataSource: string }>();
  const quarantinedFieldIds = new Set<string>();

  parsed.fields.forEach((rawField, index) => {
    if (isPlainObject(rawField) && isNonEmptyString(rawField.id)) {
      const id = rawField.id.trim();
      if (duplicateIds.has(id)) {
        summaryCounts.quarantinedFields += 1;
        summaryCounts.duplicateIdConflicts += 1;
        quarantinedFieldIds.add(id);
        quarantineRecords.push({
          id: nextQuarantineId(`dup-${index}`),
          batchId,
          rawRecordKey: buildDuplicateFieldQuarantineKey(index, id),
          rawPayload: rawField,
          reasonCode: 'DUPLICATE_FIELD_ID',
          quarantinedAtUtc: context.evaluatedAtUtc,
        });
        propertyAccounting.push({
          path: `fields[${index}]`,
          disposition: 'QUARANTINED',
          detail: `Duplicate field ID "${id}" quarantined verbatim.`,
        });
        for (const key of Object.keys(rawField)) {
          propertyAccounting.push({
            path: `fields[${index}].${key}`,
            disposition: 'QUARANTINED',
            detail: `Contained within quarantined duplicate field "${id}".`,
          });
        }
        return;
      }
    }

    const res = classifyLegacyField(rawField, context);
    if (!res.ok) {
      summaryCounts.quarantinedFields += 1;
      const rawKey =
        isPlainObject(rawField) && isNonEmptyString(rawField.id)
          ? buildFieldQuarantineKey(index, rawField.id.trim())
          : buildUnidentifiedFieldQuarantineKey(index);
      if (isPlainObject(rawField) && isNonEmptyString(rawField.id)) {
        quarantinedFieldIds.add(rawField.id.trim());
      }
      quarantineRecords.push({
        id: nextQuarantineId(`field-${index}`),
        batchId,
        rawRecordKey: rawKey,
        rawPayload: rawField,
        reasonCode: res.reasonCode,
        quarantinedAtUtc: context.evaluatedAtUtc,
      });
      propertyAccounting.push({
        path: `fields[${index}]`,
        disposition: 'QUARANTINED',
        detail: `Field quarantined (${res.reasonCode}): ${res.detail}`,
      });
      if (isPlainObject(rawField)) {
        for (const key of Object.keys(rawField)) {
          propertyAccounting.push({
            path: `fields[${index}].${key}`,
            disposition: 'QUARANTINED',
            detail: `Contained within quarantined field (${res.reasonCode}).`,
          });
        }
      }
      return;
    }

    const rec = res.record;
    classifiedFields.push(rec);
    classifiedFieldIndices.set(index, rec);
    if (isPlainObject(rawField)) {
      classifiedByFieldId.set(rec.legacyFieldId, {
        record: rec,
        rawDataSource: typeof rawField.dataSource === 'string' ? rawField.dataSource : '',
      });
      const malformedFields = new Set(
        rec.preservedAgronomicData.malformedMetadata.map((m) => m.field)
      );
      for (const key of Object.keys(rawField)) {
        const path = `fields[${index}].${key}`;
        if (!KNOWN_FIELD_KEYS.has(key)) {
          propertyAccounting.push({
            path,
            disposition: 'PRESERVED',
            detail: `Unknown field key "${key}" preserved verbatim in unknownFieldKeys.`,
          });
        } else if (malformedFields.has(key)) {
          propertyAccounting.push({
            path,
            disposition: 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
            detail: `Malformed legacy metadata "${key}" preserved verbatim in malformedMetadata.`,
          });
        } else if (
          key === 'adcValue' &&
          (rec.malformedAdcRaw !== null ||
            rec.syntheticDemoAdcStripped ||
            rec.legacyUnverifiedAdcStripped ||
            rec.legacySensorStatusRaw === 'offline')
        ) {
          propertyAccounting.push({
            path,
            disposition: 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
            detail: 'Legacy adcValue explicitly stripped or preserved as diagnostic evidence only.',
          });
        } else if (key === 'moisture' && rec.legacySensorStatusRaw === 'offline') {
          propertyAccounting.push({
            path,
            disposition: 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
            detail: 'Offline moisture nulled for usable reading and preserved in legacyOfflineMoistureRaw.',
          });
        } else if (
          (key === 'dryAdcRef' || key === 'wetAdcRef') &&
          rec.calibrationRefDiagnostics.length > 0
        ) {
          propertyAccounting.push({
            path,
            disposition: 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
            detail: `Legacy "${key}" preserved verbatim with calibration reference diagnostics.`,
          });
        } else if (key === 'history') {
          propertyAccounting.push({
            path,
            disposition: 'PRESERVED',
            detail: 'Field history array preserved verbatim in preservedAgronomicData.history.',
          });
        } else {
          propertyAccounting.push({
            path,
            disposition: 'TRANSFORMED',
            detail: `Known legacy property "${key}" classified/transformed into ClassifiedLegacyField.`,
          });
        }
      }
    }

    if (rec.origin === 'DEMO') summaryCounts.classifiedDemo += 1;
    else if (rec.origin === 'SIMULATED') summaryCounts.classifiedSimulated += 1;
    else if (rec.origin === 'REAL') summaryCounts.classifiedRealAttested += 1;
    else summaryCounts.classifiedUnknown += 1;

    if (Object.keys(rec.preservedAgronomicData.unknownFieldKeys).length > 0) {
      summaryCounts.fieldsWithUnknownKeys += 1;
    }
    if (rec.preservedAgronomicData.malformedMetadata.length > 0) {
      summaryCounts.fieldsWithMalformedMetadata += 1;
    }
    if (rec.syntheticDemoAdcStripped) {
      summaryCounts.syntheticDemoAdcStripped += 1;
    }
    if (rec.legacyUnverifiedAdcStripped) {
      summaryCounts.legacyUnverifiedAdcStripped += 1;
    }
    if (rec.calibrationUnverified) summaryCounts.unverifiedCalibrations += 1;
  });

  // Explicitly account for EVERY attestation (never silently drop unused/invalid/ambiguous ones).
  if (context.attestationsByFieldId) {
    for (const attKey of Object.keys(context.attestationsByFieldId)) {
      const att = context.attestationsByFieldId[attKey];
      const trimmedKey = attKey.trim();
      const attPath = `attestations.${attKey}`;
      const attFieldId = typeof att?.fieldId === 'string' ? att.fieldId : '';

      const recordQuarantinedAttestation = (
        status: Exclude<AttestationDispositionStatus, 'APPLIED'>,
        reasonCode: string,
        detail: string
      ): void => {
        const qId = nextQuarantineId('att');
        summaryCounts.orphanAttestations += 1;
        quarantineRecords.push({
          id: qId,
          batchId,
          rawRecordKey: buildAttestationQuarantineKey(attKey),
          rawPayload: att,
          reasonCode,
          quarantinedAtUtc: context.evaluatedAtUtc,
        });
        attestationDispositions.push({
          attestationKey: attKey,
          fieldId: attFieldId,
          status,
          detail,
          quarantineRecordId: qId,
        });
        propertyAccounting.push({
          path: attPath,
          disposition: 'QUARANTINED',
          detail,
        });
      };

      if (duplicateIds.has(trimmedKey)) {
        recordQuarantinedAttestation(
          'QUARANTINED_DUPLICATE_FIELD',
          'ATTESTATION_ON_DUPLICATE_FIELD',
          `Attestation targets duplicate field ID "${trimmedKey}"; never attached to ambiguous records.`
        );
        continue;
      }

      if (!idCounts.has(trimmedKey)) {
        recordQuarantinedAttestation(
          'ORPHAN_NONEXISTENT_FIELD',
          'ORPHAN_ATTESTATION',
          `Attestation targets nonexistent field ID "${trimmedKey}".`
        );
        continue;
      }

      if (quarantinedFieldIds.has(trimmedKey)) {
        recordQuarantinedAttestation(
          'QUARANTINED_INVALID_FIELD',
          'ATTESTATION_ON_QUARANTINED_FIELD',
          `Attestation targets quarantined/invalid field "${trimmedKey}".`
        );
        continue;
      }

      const target = classifiedByFieldId.get(trimmedKey);
      const attCheck = isValidAttestation(att, trimmedKey);
      if (!attCheck.valid) {
        recordQuarantinedAttestation(
          'QUARANTINED_INVALID_ATTESTATION',
          'INVALID_ATTESTATION',
          attCheck.reason ?? 'Attestation failed validation.'
        );
        continue;
      }

      if (
        !target ||
        target.rawDataSource !== 'Manual Entry' ||
        target.record.origin !== 'REAL'
      ) {
        recordQuarantinedAttestation(
          'QUARANTINED_NON_MANUAL_SOURCE',
          'UNUSED_ATTESTATION_NON_MANUAL_SOURCE',
          `Attestation for "${trimmedKey}" was not applied because the field is not an eligible Manual Entry record.`
        );
        continue;
      }

      attestationDispositions.push({
        attestationKey: attKey,
        fieldId: attFieldId,
        status: 'APPLIED',
        detail: `Attestation applied to Manual Entry field "${trimmedKey}" (origin promoted to REAL).`,
        quarantineRecordId: null,
      });
      propertyAccounting.push({
        path: attPath,
        disposition: 'TRANSFORMED',
        detail: `Applied farmer attestation to field "${trimmedKey}".`,
      });
    }
  }

  return finalizeReport({
    parsedRoot: parsed,
    batch: {
      id: batchId,
      farmId: null,
      sourceKey: context.sourceKey,
      batchHash,
      classificationRunHash,
      status: 'DRY_RUN',
      summaryCounts,
      createdAtUtc: context.evaluatedAtUtc,
    },
    rootSections,
    classifiedFields,
    classifiedFieldIndices,
    quarantineRecords,
    propertyAccounting,
    attestationsByFieldId: context.attestationsByFieldId,
    attestationDispositions,
    hasDuplicateIdConflict,
  });
}
