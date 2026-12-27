/**
 * ARVUM Phase 1A — Six-Dimensional Provenance & Quality Model
 *
 * Pure domain contracts (zero I/O, zero browser/storage dependencies).
 * Keeps origin, collection method, validation state, sensor calibration,
 * freshness, and fault/availability diagnostics strictly orthogonal.
 *
 * Note: Weather snapshots structurally forbid sensor calibration via
 * WeatherSnapshot.sensorCalibration: { applicability: 'NOT_APPLICABLE' }.
 */

import { parseStrictUtcMs } from './snapshot';

export type DataOrigin = 'REAL' | 'SIMULATED' | 'DEMO' | 'UNKNOWN';

export type CollectionMethod =
  | 'LIVE_SENSOR'
  | 'MANUAL_ENTRY_VISUAL'
  | 'MANUAL_ENTRY_HANDHELD_METER'
  | 'IMPORTED'
  | 'DERIVED'
  | 'UNKNOWN';

export type ValidationState =
  | 'VALIDATED'
  | 'UNVALIDATED'
  | 'PENDING_VALIDATION'
  | 'REJECTED';

export type CalibrationOrientation = 'DRY_GT_WET' | 'WET_GT_DRY' | 'UNKNOWN';

export type CalibrationReferenceSource =
  | 'FIELD_TWO_POINT'
  | 'LAB_BENCH'
  | 'DEFAULT_PLACEHOLDER'
  | 'NONE';

export type ApplicableCalibrationStatus =
  | 'CALIBRATED'
  | 'CALIBRATION_IN_PROGRESS'
  | 'UNCALIBRATED'
  | 'UNKNOWN'
  | 'DEMO_REFERENCE';

export type SensorCalibrationState =
  | {
      applicability: 'NOT_APPLICABLE';
    }
  | {
      applicability: 'APPLICABLE';
      calibrationId: string | null;
      status: ApplicableCalibrationStatus;
      orientation: CalibrationOrientation;
      referenceSource: CalibrationReferenceSource;
    };

export type FreshnessState = 'FRESH' | 'STALE' | 'UNKNOWN';

export type TimezoneCertainty =
  | 'UTC_EXACT'
  | 'LOCAL_OFFSET_KNOWN'
  | 'LOCAL_AMBIGUOUS'
  | 'MISSING';

export interface FreshnessInfo {
  state: FreshnessState;
  observedAtUtc: string | null;
  evaluatedAtUtc: string | null;
  ageSeconds: number | null;
  /** Policy-driven threshold; null until domain evidence sets a value. */
  maxAgeSeconds: number | null;
  timezoneCertainty: TimezoneCertainty;
}

export type FaultCode =
  | 'ADC_OUT_OF_RANGE'
  | 'DISCONNECTED_WIRE'
  | 'PROBE_SHORT'
  | 'HARDWARE_TIMEOUT'
  | 'CRC_OR_PARSE_ERROR'
  | 'IMPLAUSIBLE_MOISTURE'
  | 'NON_FINITE_VALUE'
  | 'LEGACY_UNVERIFIED';

export type MeasurementAvailability =
  | 'PRESENT'
  | 'MISSING'
  | 'READ_FAILED'
  | 'OFFLINE';

export interface DiagnosticCondition {
  availability: MeasurementAvailability;
  faults: FaultCode[];
  detail: string | null;
  /** Optional rule identifier that produced hardware diagnostic faults. */
  hardwareFaultRuleId: string | null;
}

export interface SourceInputRef {
  entityType:
    | 'SENSOR_READING'
    | 'WEATHER_SNAPSHOT'
    | 'SENSOR_CALIBRATION'
    | 'BENCHMARK';
  entityId: string;
}

export interface MeasurementProvenance {
  origin: DataOrigin;
  collectionMethod: CollectionMethod;
  validationState: ValidationState;
  sensorCalibration: SensorCalibrationState;
  freshness: FreshnessInfo;
  diagnostics: DiagnosticCondition;
  /** Required non-empty when collectionMethod === 'DERIVED'. */
  sourceInputs: SourceInputRef[];
}

export const AGE_TIMESTAMP_TOLERANCE_SECONDS = 2 as const;

export type ProvenanceCompatibilityCode =
  | 'NON_REAL_CLAIMS_LIVE_SENSOR'
  | 'SIMULATED_CLAIMS_MANUAL_ENTRY'
  | 'NON_REAL_CLAIMS_VALIDATED';

export interface ProvenanceCompatibilityViolation {
  code: ProvenanceCompatibilityCode;
  field: 'collectionMethod' | 'validationState';
  message: string;
}

export interface ProvenanceInvariantViolation {
  code:
    | ProvenanceCompatibilityCode
    | 'DEMO_OR_SIMULATED_CLAIMS_PHYSICAL_CALIBRATION'
    | 'REAL_CLAIMS_DEMO_REFERENCE_CALIBRATION'
    | 'CALIBRATED_WITH_UNKNOWN_ORIGIN'
    | 'CALIBRATED_MISSING_EVIDENCE'
    | 'DERIVED_MISSING_SOURCE_INPUTS'
    | 'NON_PRESENT_HAS_MOISTURE_VALUE'
    | 'MISSING_RETAINS_RAW_ADC'
    | 'OFFLINE_RETAINS_RAW_ADC'
    | 'PRESENT_WITHOUT_ANY_VALUE'
    | 'READ_FAILED_MISSING_FAULT_CODE'
    | 'INVALID_FRESHNESS_TIMESTAMP'
    | 'FRESH_MISSING_OBSERVED_OR_AGE'
    | 'FRESH_MISSING_EVALUATED_AT'
    | 'OBSERVED_AFTER_EVALUATED'
    | 'AGE_TIMESTAMP_MISMATCH'
    | 'FRESH_EXCEEDS_MAX_AGE'
    | 'NEGATIVE_AGE_SECONDS';
  message: string;
  field?: 'collectionMethod' | 'validationState';
}

/**
 * Single source of truth for origin / collectionMethod / validationState
 * compatibility across SensorReading, WeatherSnapshot, and DecisionInputSnapshot.
 *
 * - Structural schema validity is NOT physical measurement validation.
 * - DEMO and SIMULATED origins can never claim LIVE_SENSOR collection.
 * - SIMULATED origin cannot claim MANUAL_ENTRY_* (DEMO retains legacy
 *   MANUAL_ENTRY_VISUAL compatibility only when validationState !== 'VALIDATED').
 * - DEMO, SIMULATED, and UNKNOWN origins can never claim VALIDATED status.
 *   Validation status alone never promotes UNKNOWN to REAL.
 * - UNKNOWN origin retains LIVE_SENSOR compatibility strictly for unverified/
 *   pending legacy records (e.g., unpaired ESP32 pins).
 */
export function checkOriginCollectionValidationCompatibility(params: {
  origin: DataOrigin;
  collectionMethod: CollectionMethod;
  validationState: ValidationState;
}): ProvenanceCompatibilityViolation[] {
  const { origin, collectionMethod, validationState } = params;
  const violations: ProvenanceCompatibilityViolation[] = [];

  if (
    (origin === 'DEMO' || origin === 'SIMULATED') &&
    collectionMethod === 'LIVE_SENSOR'
  ) {
    violations.push({
      code: 'NON_REAL_CLAIMS_LIVE_SENSOR',
      field: 'collectionMethod',
      message: `${origin} origin cannot claim collectionMethod=LIVE_SENSOR.`,
    });
  }

  if (
    origin === 'SIMULATED' &&
    (collectionMethod === 'MANUAL_ENTRY_VISUAL' ||
      collectionMethod === 'MANUAL_ENTRY_HANDHELD_METER')
  ) {
    violations.push({
      code: 'SIMULATED_CLAIMS_MANUAL_ENTRY',
      field: 'collectionMethod',
      message: `SIMULATED origin cannot claim collectionMethod=${collectionMethod}.`,
    });
  }

  if (
    (origin === 'DEMO' || origin === 'SIMULATED' || origin === 'UNKNOWN') &&
    validationState === 'VALIDATED'
  ) {
    violations.push({
      code: 'NON_REAL_CLAIMS_VALIDATED',
      field: 'validationState',
      message: `${origin} origin cannot claim validationState=VALIDATED; validation alone never promotes non-REAL or UNKNOWN data.`,
    });
  }

  return violations;
}

/**
 * Pure runtime invariant checker for measurement provenance paired with
 * raw/derived numeric observation values. Does NOT treat rawAdc === 0 as
 * invalid or faulty; hardware fault interpretation belongs strictly to
 * verified hardware diagnostic rules.
 *
 * Note: For READ_FAILED, rawAdc may be retained as diagnostic evidence of a
 * faulty sample; MISSING and OFFLINE strictly forbid rawAdc !== null.
 */
export function checkProvenanceInvariants(params: {
  provenance: MeasurementProvenance;
  moisturePct: number | null;
  rawAdc: number | null;
}): ProvenanceInvariantViolation[] {
  const { provenance, moisturePct, rawAdc } = params;
  const violations: ProvenanceInvariantViolation[] = [];

  for (const compat of checkOriginCollectionValidationCompatibility({
    origin: provenance.origin,
    collectionMethod: provenance.collectionMethod,
    validationState: provenance.validationState,
  })) {
    violations.push({
      code: compat.code,
      message: compat.message,
      field: compat.field,
    });
  }

  if (provenance.sensorCalibration.applicability === 'APPLICABLE') {
    const cal = provenance.sensorCalibration;
    if (
      (provenance.origin === 'DEMO' || provenance.origin === 'SIMULATED') &&
      cal.status === 'CALIBRATED'
    ) {
      violations.push({
        code: 'DEMO_OR_SIMULATED_CLAIMS_PHYSICAL_CALIBRATION',
        message: `${provenance.origin} data cannot claim genuine physical CALIBRATED status; use DEMO_REFERENCE, UNCALIBRATED, or UNKNOWN.`,
      });
    }

    if (provenance.origin === 'UNKNOWN' && cal.status === 'CALIBRATED') {
      violations.push({
        code: 'CALIBRATED_WITH_UNKNOWN_ORIGIN',
        message: 'UNKNOWN origin data cannot claim physical CALIBRATED status.',
      });
    }

    if (provenance.origin === 'REAL' && cal.status === 'DEMO_REFERENCE') {
      violations.push({
        code: 'REAL_CLAIMS_DEMO_REFERENCE_CALIBRATION',
        message: 'REAL data cannot reference DEMO_REFERENCE calibration status.',
      });
    }

    if (cal.status === 'CALIBRATED') {
      if (
        cal.calibrationId === null ||
        cal.calibrationId.trim().length === 0 ||
        (cal.referenceSource !== 'FIELD_TWO_POINT' &&
          cal.referenceSource !== 'LAB_BENCH')
      ) {
        violations.push({
          code: 'CALIBRATED_MISSING_EVIDENCE',
          message:
            'CALIBRATED status requires a non-empty calibrationId and FIELD_TWO_POINT or LAB_BENCH referenceSource.',
        });
      }
    }
  }

  if (
    provenance.collectionMethod === 'DERIVED' &&
    provenance.sourceInputs.length === 0
  ) {
    violations.push({
      code: 'DERIVED_MISSING_SOURCE_INPUTS',
      message: 'DERIVED measurements must retain at least one sourceInputs reference.',
    });
  }

  if (
    provenance.diagnostics.availability !== 'PRESENT' &&
    moisturePct !== null
  ) {
    violations.push({
      code: 'NON_PRESENT_HAS_MOISTURE_VALUE',
      message: `availability=${provenance.diagnostics.availability} must have moisturePct === null, not a fabricated value.`,
    });
  }

  if (provenance.diagnostics.availability === 'MISSING' && rawAdc !== null) {
    violations.push({
      code: 'MISSING_RETAINS_RAW_ADC',
      message: 'MISSING state must set rawAdc === null rather than retaining a numeric sample.',
    });
  }

  if (provenance.diagnostics.availability === 'OFFLINE' && rawAdc !== null) {
    violations.push({
      code: 'OFFLINE_RETAINS_RAW_ADC',
      message: 'OFFLINE state must set rawAdc === null rather than retaining a stale reading.',
    });
  }

  if (
    provenance.diagnostics.availability === 'PRESENT' &&
    moisturePct === null &&
    rawAdc === null
  ) {
    violations.push({
      code: 'PRESENT_WITHOUT_ANY_VALUE',
      message: 'availability=PRESENT requires at least one of moisturePct or rawAdc to be non-null.',
    });
  }

  if (
    provenance.diagnostics.availability === 'READ_FAILED' &&
    provenance.diagnostics.faults.length === 0
  ) {
    violations.push({
      code: 'READ_FAILED_MISSING_FAULT_CODE',
      message: 'READ_FAILED events must record at least one explicit fault code.',
    });
  }

  const { freshness } = provenance;
  if (
    freshness.ageSeconds !== null &&
    (!Number.isFinite(freshness.ageSeconds) || freshness.ageSeconds < 0)
  ) {
    violations.push({
      code: 'NEGATIVE_AGE_SECONDS',
      message: 'freshness.ageSeconds must be a finite number >= 0 when present.',
    });
  }

  const obsMs =
    freshness.observedAtUtc !== null
      ? parseStrictUtcMs(freshness.observedAtUtc)
      : null;
  const evalMs =
    freshness.evaluatedAtUtc !== null
      ? parseStrictUtcMs(freshness.evaluatedAtUtc)
      : null;

  if (freshness.observedAtUtc !== null && obsMs === null) {
    violations.push({
      code: 'INVALID_FRESHNESS_TIMESTAMP',
      message: `freshness.observedAtUtc must be strict UTC ISO-8601, got "${freshness.observedAtUtc}".`,
    });
  }
  if (freshness.evaluatedAtUtc !== null && evalMs === null) {
    violations.push({
      code: 'INVALID_FRESHNESS_TIMESTAMP',
      message: `freshness.evaluatedAtUtc must be strict UTC ISO-8601, got "${freshness.evaluatedAtUtc}".`,
    });
  }

  if (obsMs !== null && evalMs !== null) {
    if (obsMs > evalMs) {
      violations.push({
        code: 'OBSERVED_AFTER_EVALUATED',
        message: 'freshness.observedAtUtc cannot be later than freshness.evaluatedAtUtc.',
      });
    } else if (
      freshness.ageSeconds !== null &&
      Number.isFinite(freshness.ageSeconds) &&
      freshness.ageSeconds >= 0
    ) {
      const expectedAgeSeconds = (evalMs - obsMs) / 1000;
      if (
        Math.abs(freshness.ageSeconds - expectedAgeSeconds) >
        AGE_TIMESTAMP_TOLERANCE_SECONDS
      ) {
        violations.push({
          code: 'AGE_TIMESTAMP_MISMATCH',
          message: `freshness.ageSeconds (${freshness.ageSeconds}) disagrees with evaluatedAtUtc - observedAtUtc (${expectedAgeSeconds}s) beyond tolerance (${AGE_TIMESTAMP_TOLERANCE_SECONDS}s).`,
        });
      }
    }
  }

  if (freshness.state === 'FRESH') {
    if (freshness.observedAtUtc === null || freshness.ageSeconds === null) {
      violations.push({
        code: 'FRESH_MISSING_OBSERVED_OR_AGE',
        message: 'freshness.state=FRESH requires non-null observedAtUtc and ageSeconds.',
      });
    } else if (
      freshness.maxAgeSeconds !== null &&
      freshness.ageSeconds > freshness.maxAgeSeconds
    ) {
      violations.push({
        code: 'FRESH_EXCEEDS_MAX_AGE',
        message: 'freshness.state=FRESH cannot have ageSeconds strictly greater than maxAgeSeconds.',
      });
    }
    if (freshness.evaluatedAtUtc === null) {
      violations.push({
        code: 'FRESH_MISSING_EVALUATED_AT',
        message: 'freshness.state=FRESH requires non-null evaluatedAtUtc.',
      });
    }
  }

  return violations;
}

export const MAX_ADC_RESOLUTION_BITS = 32;

/**
 * Pure helper validating raw ADC strictly at the generic numerical level.
 * Accepts 0 as a valid finite non-negative integer and enforces an upper bound
 * ONLY when adcResolutionBits is explicitly provided and verified (1..32).
 */
export function isNumericallyValidRawAdc(
  rawAdc: number | null,
  adcResolutionBits: number | null
): boolean {
  if (rawAdc === null) return true;
  if (!Number.isInteger(rawAdc) || rawAdc < 0) return false;
  if (adcResolutionBits === null) return true;
  if (
    !Number.isInteger(adcResolutionBits) ||
    adcResolutionBits < 1 ||
    adcResolutionBits > MAX_ADC_RESOLUTION_BITS
  ) {
    return false;
  }
  const maxValue = 2 ** adcResolutionBits - 1;
  return rawAdc <= maxValue;
}
