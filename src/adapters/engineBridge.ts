/**
 * ARVUM Phase 1B-1 — Pure Safety-Guarded Engine-to-Contract Bridge
 *
 * Connects frozen Phase 1A domain contracts to the frozen Stage 5A
 * deterministic recommendation engine (`synthesizeFieldDecision`) WITHOUT
 * modifying either layer.
 *
 * NON-NEGOTIABLE GUARANTEES:
 * - Deterministic engine remains the sole authority for supported irrigation math.
 * - Zero universal soil-moisture threshold: preserves crop, variety, growth stage,
 *   soil profile (FC/PWP/AWC/infiltration), and MAD mode/value.
 * - Zero fabricated measurements: rejects missing/undefined/null/NaN/infinite
 *   moisture, blocks legacy Ra=32 and tMean +/- 5.5 fallbacks, keeps Rs separate
 *   from Ra, preserves maxAgeSeconds=null without inventing thresholds.
 * - Rainfall independence: evaluates effective rainfall safety even when ETo is
 *   unavailable, via an explicit policy-injection boundary. When no approved
 *   rainfall policy is supplied and rainfall windows exist, fails closed with
 *   REVIEW while preserving observedRainfall[] and forecastRainfall[] separately.
 * - Six-dimensional provenance preservation & strict DEMO/SIMULATED vs REAL isolation.
 * - Canonical DecisionInputSnapshot (v1.1.0) hashed with frozen RFC 8785 SHA-256.
 * - Zero network I/O, zero DB/auth, zero AI calls, zero pump/actuation logic.
 */

import {
  CROP_CATALOG,
  DecisionInputSnapshotSchema,
  FarmSchema,
  FieldSchema,
  MadConfigSchema,
  NORMALIZATION_POLICY_VERSION,
  RecommendationRecordSchema,
  SNAPSHOT_SCHEMA_VERSION,
  SOIL_CATALOG,
  SensorCalibrationSchema,
  SensorReadingSchema,
  WeatherSnapshotSchema,
  checkProvenanceInvariants,
  computeSnapshotHash,
  isNumericallyValidRawAdc,
  isStrictUtcIsoTimestamp,
} from '../contracts';
import type {
  CropProfile,
  DecisionInputSnapshot,
  EtoMethod,
  Farm,
  FaultCode,
  Field,
  FreshnessState,
  MeasurementAvailability,
  MeasurementProvenance,
  RainfallSourceMethod,
  RainfallWindow,
  RainfallWindowKind,
  RecommendationRecord,
  SensorCalibration,
  SensorReading,
  SoilProfile,
  WeatherSnapshot,
} from '../contracts';
import {
  EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
  SENSOR_FAULT_HIGH_ADC,
  SENSOR_FAULT_LOW_ADC,
} from '../data/simulationData';
import type {
  CalibrationStatus,
  DataSourceType,
  RecommendationResult,
  SystemMode,
  WeatherState,
} from '../types/arvum';
import {
  ET_FALLBACK_MESSAGE,
  RAIN_HOLD_MESSAGE,
  getEffectiveSensorStatus,
  synthesizeFieldDecision,
} from '../utils/recommendation';
import { computeExtraterrestrialRadiationResult } from './solar';

export const BRIDGE_ENGINE_VERSION = 'stage5a-1.0.0-bridge-1b1' as const;

export const LEGACY_ENGINE_SUPPORTED_MAD_MIN_PCT = 10 as const;
export const LEGACY_ENGINE_SUPPORTED_MAD_MAX_PCT = 80 as const;
export const LEGACY_ENGINE_LIVE_ADC_BITS = 12 as const;

/**
 * Explicitly distinguishes real farm advisory evaluations from simulated/demo
 * test contexts so DEMO/SIMULATED data can never qualify as REAL evidence.
 */
export type BridgeEvaluationContext = 'REAL_ADVISORY' | 'SIMULATED_DEMO';

/**
 * Explicit rainfall-window selection policy contract.
 *
 * UNRESOLVED DOMAIN POLICY:
 * Phase 1A stores `observedRainfall[]` and `forecastRainfall[]` separately and
 * no scalar precedence rule has been formally approved yet.
 * Callers MUST inject an approved policy to select a rainfall window; when
 * omitted and any rainfall window is present, the bridge fails closed with REVIEW.
 */
export type RainfallPolicyDecision =
  | {
      kind: 'SELECTED';
      sourceBucket: 'OBSERVED' | 'FORECAST';
      window: RainfallWindow;
      policyId: string;
    }
  | {
      kind: 'NONE_AVAILABLE';
      policyId: string;
    }
  | {
      kind: 'UNRESOLVED';
      reasonCode: string;
      detail: string;
    };

export interface RainfallSelectionPolicy {
  readonly policyId: string;
  selectRainfall(params: {
    weather: WeatherSnapshot;
    evaluatedAtUtc: string;
  }): RainfallPolicyDecision;
}

export interface UnresolvedRainfallSources {
  readonly observedRainfall: readonly RainfallWindow[];
  readonly forecastRainfall: readonly RainfallWindow[];
}

export interface BridgeEvaluationInput {
  recommendationId: string;
  farm: Farm;
  field: Field;
  reading: SensorReading | null;
  calibration: SensorCalibration | null;
  weather: WeatherSnapshot | null;
  evaluatedAtUtc: string;
  context: BridgeEvaluationContext;
  /**
   * Optional approved rainfall-window selection policy.
   * When omitted and weather contains observedRainfall[] or forecastRainfall[]
   * entries, evaluation fails closed with REVIEW (`RAINFALL_POLICY_UNRESOLVED`).
   */
  rainfallPolicy?: RainfallSelectionPolicy;
}

export interface BridgeEvaluationOutput {
  record: RecommendationRecord<DecisionInputSnapshot>;
  /** Original 6D provenance preserved untouched (never flattened). */
  preservedProvenance: MeasurementProvenance | null;
  /** Separate rainfall arrays preserved untouched when policy is unresolved or present. */
  rainfallSources: UnresolvedRainfallSources | null;
  /** Policy identifier applied when a rainfall selection policy was invoked. */
  appliedRainfallPolicyId: string | null;
  /** Explicit separation between generic ADC numeric validity and hardware fault rules. */
  adcDiagnostics: {
    rawAdc: number | null;
    adcResolutionBits: number | null;
    adcNumericallyValid: boolean;
    hardwareFaultDetected: boolean;
  };
  /** Unmodified Stage 5A engine output when the legacy engine was invoked. */
  legacyResult: RecommendationResult | null;
  /** Human-readable explanation of the outcome or fail-closed guard trigger. */
  explanation: string;
  /** Explicit record of unresolved domain policies preserved as null/unset. */
  unresolvedPolicies: string[];
  /** Preserved raw maxAgeSeconds values (null if unset; never invented). */
  freshnessPolicyObserved: {
    readingMaxAgeSeconds: number | null;
    weatherMaxAgeSeconds: number | null;
  };
  /** Explicit context tag proving demo/simulated isolation. */
  context: BridgeEvaluationContext;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function isPlainFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function deepCloneProvenance(
  provenance: MeasurementProvenance | null
): MeasurementProvenance | null {
  return provenance === null ? null : structuredClone(provenance);
}

function cloneRainfallSources(
  weather: WeatherSnapshot | null
): UnresolvedRainfallSources | null {
  if (weather === null) return null;
  return {
    observedRainfall: structuredClone(weather.observedRainfall),
    forecastRainfall: structuredClone(weather.forecastRainfall),
  };
}

function rainfallWindowsMatch(a: RainfallWindow, b: RainfallWindow): boolean {
  return (
    a.window === b.window &&
    a.fromUtc === b.fromUtc &&
    a.toUtc === b.toUtc &&
    a.totalMm === b.totalMm &&
    a.sourceMethod === b.sourceMethod
  );
}

function buildEmptyWeatherState(): WeatherState {
  return {
    preset: 'incomplete',
    weatherAvailable: false,
    rainfallMm: null,
    temperatureC: null,
    tempMinC: null,
    tempMaxC: null,
    humidityPct: null,
    windSpeedKmh: null,
    solarRadiationMJm2: null,
    conditions: 'Forecast Unavailable',
    stationLabel: 'ARVUM Phase 1B-1 Bridge · No ETo Inputs',
  };
}

function buildSnapshotWeatherAvailability(params: {
  weather: WeatherSnapshot | null;
  activeRainfallWindow: RainfallWindowKind | null;
  rainfallMm: number | null;
  rainfallSourceMethod: RainfallSourceMethod | null;
  tempMeanC: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  rsMJm2Day: number | null;
  etoMethod: EtoMethod;
  weatherFreshnessState: FreshnessState;
}): { weatherAvailable: boolean; weatherKind: 'OBSERVATION' | 'FORECAST' | null } {
  const { weather } = params;
  if (weather === null) {
    return { weatherAvailable: false, weatherKind: null };
  }
  const hasAnyWeatherPayload =
    params.activeRainfallWindow !== null ||
    params.rainfallMm !== null ||
    params.rainfallSourceMethod !== null ||
    params.tempMeanC !== null ||
    params.tempMinC !== null ||
    params.tempMaxC !== null ||
    params.humidityPct !== null ||
    params.windSpeedKmh !== null ||
    params.rsMJm2Day !== null ||
    params.weatherFreshnessState === 'FRESH' ||
    params.etoMethod !== 'NONE';
  return hasAnyWeatherPayload
    ? { weatherAvailable: true, weatherKind: weather.kind }
    : { weatherAvailable: false, weatherKind: null };
}

function safeDepletionInputSnapshotWeatherFreshness(
  weather: WeatherSnapshot | null,
  hasAnyWeatherPayload: boolean
): FreshnessState {
  if (weather === null) return 'UNKNOWN';
  if (!hasAnyWeatherPayload && weather.freshness.state === 'FRESH') {
    return 'UNKNOWN';
  }
  return weather.freshness.state;
}

function sanitizeNullableNumberForSnapshot(
  value: unknown,
  min?: number,
  max?: number
): number | null {
  if (!isPlainFiniteNumber(value)) return null;
  if (min !== undefined && value < min) return null;
  if (max !== undefined && value > max) return null;
  return value;
}

function sanitizeReadingIdForSnapshot(reading: SensorReading | null): string | null {
  if (reading === null || typeof reading.id !== 'string') return null;
  const trimmed = reading.id.trim();
  return trimmed.length > 0 ? trimmed : null;
}

function sanitizeObservedAtForSnapshot(reading: SensorReading | null): string | null {
  if (reading === null) return null;
  const candidate = reading.observedAtUtc;
  if (typeof candidate === 'string' && isStrictUtcIsoTimestamp(candidate)) {
    return candidate;
  }
  return null;
}

function buildReviewRecord(params: {
  input: BridgeEvaluationInput;
  snapshot: DecisionInputSnapshot;
  reasonCodes: string[];
  explanation: string;
  soilProfile: SoilProfile;
  cropProfile: CropProfile;
  legacyResult: RecommendationResult | null;
  appliedRainfallPolicyId: string | null;
  adcDiagnostics: BridgeEvaluationOutput['adcDiagnostics'];
  unresolvedPolicies: string[];
  effectiveRainfallMm?: number | null;
}): BridgeEvaluationOutput {
  const { input, snapshot, soilProfile, cropProfile } = params;
  const stageProfile = cropProfile.stages[input.field.growthStage];

  const snapshotCheck = DecisionInputSnapshotSchema.safeParse(snapshot);
  if (!snapshotCheck.success) {
    throw new Error(
      `Bridge produced invalid DecisionInputSnapshot: ${snapshotCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  const validSnapshot = snapshotCheck.data;
  const inputSnapshotHash = computeSnapshotHash(validSnapshot);

  const record: RecommendationRecord<DecisionInputSnapshot> = {
    id: input.recommendationId,
    farmId: input.farm.id,
    fieldId: input.field.id,
    readingId: validSnapshot.readingId,
    weatherSnapshotId: input.weather ? input.weather.id : null,
    supersededById: null,
    status: 'REVIEW',
    triggeredGate: 1,
    reasonCodes: Array.from(new Set(params.reasonCodes)),
    engineVersion: BRIDGE_ENGINE_VERSION,
    benchmarkVersion: validSnapshot.benchmarkVersion,
    inputSnapshot: validSnapshot,
    inputSnapshotHash,
    computedMetrics: {
      fcPct: soilProfile.fcPct,
      pwpPct: soilProfile.pwpPct,
      awcPct: soilProfile.awcPct,
      // Safety invariant: REVIEW guard exits never fabricate depletionPctOfAWC (never 0% -> 100%).
      depletionPctOfAWC: null,
      kcValue: stageProfile.kcValue,
      etoMmDay: null,
      etcMmDay: null,
      infiltrationFactor: soilProfile.infiltrationFactor,
      effectiveRainfallMm: params.effectiveRainfallMm ?? null,
      preStressEscalated: false,
    },
    evaluatedAtUtc: input.evaluatedAtUtc,
  };

  const recordCheck = RecommendationRecordSchema.safeParse(record);
  if (!recordCheck.success) {
    throw new Error(
      `Bridge produced invalid RecommendationRecord: ${recordCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  return {
    record: recordCheck.data as RecommendationRecord<DecisionInputSnapshot>,
    preservedProvenance: deepCloneProvenance(
      input.reading ? input.reading.provenance : null
    ),
    rainfallSources: cloneRainfallSources(input.weather),
    appliedRainfallPolicyId: params.appliedRainfallPolicyId,
    adcDiagnostics: params.adcDiagnostics,
    legacyResult: params.legacyResult,
    explanation: params.explanation,
    unresolvedPolicies: Array.from(new Set(params.unresolvedPolicies)),
    freshnessPolicyObserved: {
      readingMaxAgeSeconds: input.reading
        ? input.reading.provenance.freshness.maxAgeSeconds
        : null,
      weatherMaxAgeSeconds: input.weather
        ? input.weather.freshness.maxAgeSeconds
        : null,
    },
    context: input.context,
  };
}

function buildBaselineSnapshot(params: {
  input: BridgeEvaluationInput;
  cropProfile: CropProfile;
  soilProfile: SoilProfile;
  madValuePct: number;
  madHasOverrideReason: boolean;
  availability: MeasurementAvailability;
  moisturePct: number | null;
  faults: FaultCode[];
  hardwareFaultRuleId: string | null;
  missingInputs: string[];
  uncertaintyCodes: string[];
  activeRainfallWindow: RainfallWindowKind | null;
  rainfallMm: number | null;
  rainfallSourceMethod: RainfallSourceMethod | null;
  raMJm2Day: number | null;
  rsMJm2Day: number | null;
  etoMethod: EtoMethod;
  tempMeanC: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
}): DecisionInputSnapshot {
  const { input, cropProfile, soilProfile } = params;
  const reading = input.reading;
  const weather = input.weather;

  const calState = reading?.provenance.sensorCalibration;
  const sensorCalibrationStatus =
    calState === undefined
      ? 'UNKNOWN'
      : calState.applicability === 'NOT_APPLICABLE'
      ? 'NOT_APPLICABLE'
      : calState.status;
  const calibrationId =
    calState && calState.applicability === 'APPLICABLE'
      ? calState.calibrationId
      : null;
  const calibrationOrientation =
    calState && calState.applicability === 'APPLICABLE'
      ? calState.orientation
      : calState && calState.applicability === 'NOT_APPLICABLE'
      ? 'NOT_APPLICABLE'
      : 'UNKNOWN';

  const readingObservedAtUtc = sanitizeObservedAtForSnapshot(reading);
  const readingFreshnessState: FreshnessState =
    reading === null
      ? 'UNKNOWN'
      : reading.provenance.freshness.state === 'FRESH' &&
        readingObservedAtUtc === null
      ? 'UNKNOWN'
      : reading.provenance.freshness.state;

  const provisionalPayloadPresent =
    params.activeRainfallWindow !== null ||
    params.rainfallMm !== null ||
    params.rainfallSourceMethod !== null ||
    params.tempMeanC !== null ||
    params.tempMinC !== null ||
    params.tempMaxC !== null ||
    params.humidityPct !== null ||
    params.windSpeedKmh !== null ||
    params.rsMJm2Day !== null ||
    params.etoMethod !== 'NONE';

  const weatherFreshnessState = safeDepletionInputSnapshotWeatherFreshness(
    weather,
    provisionalPayloadPresent
  );

  const weatherAvailInfo = buildSnapshotWeatherAvailability({
    weather,
    activeRainfallWindow: params.activeRainfallWindow,
    rainfallMm: params.rainfallMm,
    rainfallSourceMethod: params.rainfallSourceMethod,
    tempMeanC: params.tempMeanC,
    tempMinC: params.tempMinC,
    tempMaxC: params.tempMaxC,
    humidityPct: params.humidityPct,
    windSpeedKmh: params.windSpeedKmh,
    rsMJm2Day: params.rsMJm2Day,
    etoMethod: params.etoMethod,
    weatherFreshnessState,
  });

  // Preserve valid provenance fields cleanly; if reading is missing, use UNKNOWN defaults.
  const origin = reading?.provenance.origin ?? 'UNKNOWN';
  const collectionMethod = reading?.provenance.collectionMethod ?? 'UNKNOWN';
  const validationState = reading?.provenance.validationState ?? 'UNVALIDATED';

  // Ensure non-REAL/UNKNOWN origins can never hold invalid snapshot combinations if raw reading was malformed.
  const safeValidationState =
    (origin === 'DEMO' || origin === 'SIMULATED' || origin === 'UNKNOWN') &&
    validationState === 'VALIDATED'
      ? 'UNVALIDATED'
      : validationState;
  const safeCalibrationStatus =
    (origin === 'DEMO' || origin === 'SIMULATED' || origin === 'UNKNOWN') &&
    sensorCalibrationStatus === 'CALIBRATED'
      ? 'UNKNOWN'
      : origin === 'REAL' && sensorCalibrationStatus === 'DEMO_REFERENCE'
      ? 'UNKNOWN'
      : sensorCalibrationStatus === 'CALIBRATED' && calibrationId === null
      ? 'UNKNOWN'
      : sensorCalibrationStatus;
  const safeCalibrationId =
    safeCalibrationStatus === 'NOT_APPLICABLE' ? null : calibrationId;
  const safeCalibrationOrientation =
    safeCalibrationStatus === 'NOT_APPLICABLE'
      ? 'NOT_APPLICABLE'
      : calibrationOrientation;
  const safeCollectionMethod =
    (origin === 'DEMO' || origin === 'SIMULATED') &&
    collectionMethod === 'LIVE_SENSOR'
      ? 'UNKNOWN'
      : origin === 'SIMULATED' &&
        (collectionMethod === 'MANUAL_ENTRY_VISUAL' ||
          collectionMethod === 'MANUAL_ENTRY_HANDHELD_METER')
      ? 'UNKNOWN'
      : collectionMethod;

  const safeFaults: FaultCode[] =
    params.availability === 'READ_FAILED' && params.faults.length === 0
      ? ['NON_FINITE_VALUE']
      : Array.from(new Set(params.faults));
  const safeHardwareFaultRuleId =
    safeFaults.length > 0 ? params.hardwareFaultRuleId : null;

  return {
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    normalizationPolicyVersion: NORMALIZATION_POLICY_VERSION,
    engineVersion: BRIDGE_ENGINE_VERSION,
    benchmarkVersion: input.field.benchmarkVersion,
    fieldId: input.field.id,
    readingId: sanitizeReadingIdForSnapshot(reading),
    readingObservedAtUtc,
    moisturePct: params.availability === 'PRESENT' ? params.moisturePct : null,
    availability: params.availability,
    faults: safeFaults,
    hardwareFaultRuleId: safeHardwareFaultRuleId,
    origin,
    collectionMethod: safeCollectionMethod,
    validationState: safeValidationState,
    sensorCalibrationStatus: safeCalibrationStatus,
    calibrationId: safeCalibrationId,
    calibrationOrientation: safeCalibrationOrientation,
    readingFreshnessState,
    cropProfileId: cropProfile.cropProfileId,
    resolvedCropType: cropProfile.cropType,
    resolvedVariety: cropProfile.varietyName,
    varietyMatchStatus: input.field.varietyMatchStatus,
    growthStage: input.field.growthStage,
    soilProfileId: soilProfile.soilProfileId,
    resolvedSoilType: soilProfile.soilType,
    madMode: input.field.madConfig.mode,
    madValuePct: params.madValuePct,
    madHasOverrideReason: params.madHasOverrideReason,
    weatherAvailable: weatherAvailInfo.weatherAvailable,
    weatherKind: weatherAvailInfo.weatherKind,
    weatherFreshnessState,
    activeRainfallWindow: params.activeRainfallWindow,
    rainfallMm: params.rainfallMm,
    rainfallSourceMethod: params.rainfallSourceMethod,
    tempMeanC: params.tempMeanC,
    tempMinC: params.tempMinC,
    tempMaxC: params.tempMaxC,
    humidityPct: params.humidityPct,
    windSpeedKmh: params.windSpeedKmh,
    raMJm2Day: params.raMJm2Day,
    rsMJm2Day: params.rsMJm2Day,
    etoMethod: params.etoMethod,
    missingInputs: Array.from(new Set(params.missingInputs)),
    uncertaintyCodes: Array.from(new Set(params.uncertaintyCodes)),
  };
}

/**
 * Evaluates a field recommendation strictly through Phase 1A validation,
 * six-dimensional provenance checks, safety guards, explicit rainfall policy
 * injection, and the frozen Stage 5A deterministic engine.
 */
export function evaluateFieldDecisionThroughBridge(
  input: BridgeEvaluationInput
): BridgeEvaluationOutput {
  if (!isStrictUtcIsoTimestamp(input.evaluatedAtUtc)) {
    throw new Error(
      `evaluatedAtUtc must be strict UTC ISO-8601, got "${String(input.evaluatedAtUtc)}".`
    );
  }

  const farmCheck = FarmSchema.safeParse(input.farm);
  if (!farmCheck.success) {
    throw new Error(
      `Invalid Farm contract: ${farmCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  const fieldCheck = FieldSchema.safeParse(input.field);
  if (!fieldCheck.success) {
    throw new Error(
      `Invalid Field contract: ${fieldCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  if (input.field.farmId !== input.farm.id) {
    throw new Error(
      `Tenant mismatch: field.farmId (${input.field.farmId}) !== farm.id (${input.farm.id}).`
    );
  }

  // Strictly require exact frozen catalog entries — never fall back to a universal threshold.
  const cropProfile = CROP_CATALOG[input.field.cropProfileId];
  if (!cropProfile) {
    throw new Error(
      `Unknown cropProfileId "${input.field.cropProfileId}" — refusing silent fallback to a generic or universal threshold.`
    );
  }
  const soilProfile = SOIL_CATALOG[input.field.soilProfileId];
  if (!soilProfile) {
    throw new Error(
      `Unknown soilProfileId "${input.field.soilProfileId}" — refusing silent fallback to a generic soil profile.`
    );
  }
  if (
    cropProfile.benchmarkVersion !== input.field.benchmarkVersion ||
    soilProfile.benchmarkVersion !== input.field.benchmarkVersion
  ) {
    throw new Error(
      `Benchmark version mismatch for field "${input.field.id}": field=${input.field.benchmarkVersion}, crop=${cropProfile.benchmarkVersion}, soil=${soilProfile.benchmarkVersion}.`
    );
  }

  const stageProfile = cropProfile.stages[input.field.growthStage];
  const unresolvedPolicies: string[] = [];
  const missingInputs: string[] = [];
  const uncertaintyCodes: string[] = [];

  if (input.context === 'SIMULATED_DEMO') {
    uncertaintyCodes.push('DEMO_OR_SIMULATED_CONTEXT');
  }
  if (cropProfile.isDemonstrationOrProvisional) {
    uncertaintyCodes.push('PROVISIONAL_CROP_BENCHMARK');
  }
  if (soilProfile.isDemonstrationOrProvisional) {
    uncertaintyCodes.push('PROVISIONAL_SOIL_BENCHMARK');
  }

  // Track maxAgeSeconds policy strictly as observed (never invent a threshold).
  if (
    input.reading !== null &&
    input.reading.provenance.freshness.maxAgeSeconds === null
  ) {
    unresolvedPolicies.push('READING_FRESHNESS_MAX_AGE_UNSET');
    uncertaintyCodes.push('READING_MAX_AGE_POLICY_UNSET');
  }
  if (
    input.weather !== null &&
    input.weather.freshness.maxAgeSeconds === null
  ) {
    unresolvedPolicies.push('WEATHER_FRESHNESS_MAX_AGE_UNSET');
    uncertaintyCodes.push('WEATHER_MAX_AGE_POLICY_UNSET');
  }

  // Crop-specific MAD resolution (never universal, never silently clamped).
  const madCheck = MadConfigSchema.safeParse(input.field.madConfig);
  const madDefaultPct = stageProfile.madTargetPct;
  const resolvedMadValuePct =
    input.field.madConfig.mode === 'PROFILE_DEFAULT'
      ? madDefaultPct
      : madCheck.success && input.field.madConfig.valuePct !== null
      ? input.field.madConfig.valuePct
      : madDefaultPct;
  const madHasOverrideReason =
    input.field.madConfig.mode === 'FARMER_OVERRIDE' &&
    typeof input.field.madConfig.overrideReason === 'string' &&
    input.field.madConfig.overrideReason.trim().length > 0;

  if (
    input.field.madConfig.mode === 'FARMER_OVERRIDE' &&
    madCheck.success &&
    input.field.madConfig.valuePct !== null &&
    !Number.isInteger(input.field.madConfig.valuePct)
  ) {
    uncertaintyCodes.push('MAD_OVERRIDE_ROUNDED_TO_INTEGER');
  }

  // Separate raw ADC numeric validity from hardware fault checks.
  const rawAdc = input.reading ? input.reading.rawAdc : null;
  const adcResolutionBits = input.reading ? input.reading.adcResolutionBits : null;
  const adcNumericallyValid = isNumericallyValidRawAdc(rawAdc, adcResolutionBits);
  let hardwareFaultDetected = false;

  // Extract sanitized weather numerics WITHOUT fabricating defaults.
  const wx = input.weather;
  const safeTempMeanC = wx ? sanitizeNullableNumberForSnapshot(wx.tempMeanC) : null;
  const safeTempMinC = wx ? sanitizeNullableNumberForSnapshot(wx.tempMinC) : null;
  const safeTempMaxC = wx ? sanitizeNullableNumberForSnapshot(wx.tempMaxC) : null;
  const safeHumidityPct = wx
    ? sanitizeNullableNumberForSnapshot(wx.humidityPct, 0, 100)
    : null;
  const safeWindSpeedKmh = wx
    ? sanitizeNullableNumberForSnapshot(wx.windSpeedKmh, 0)
    : null;
  const safeRsMJm2Day = wx
    ? sanitizeNullableNumberForSnapshot(wx.rsMJm2Day, 0)
    : null;

  // Guard B: Keep Ra strictly separate from Rs. Never fall back to hardcoded 32.
  let effectiveRaMJm2Day: number | null = null;
  if (wx !== null) {
    if (wx.raMJm2Day !== null) {
      effectiveRaMJm2Day = sanitizeNullableNumberForSnapshot(wx.raMJm2Day, 0);
      if (effectiveRaMJm2Day === null) {
        missingInputs.push('raMJm2Day');
      }
    } else if (input.farm.coordinates !== null) {
      const raResult = computeExtraterrestrialRadiationResult({
        latitudeDeg: input.farm.coordinates.lat,
        utcTimestamp: wx.validToUtc,
        timezone: input.farm.timezone,
      });
      if (raResult.ok) {
        effectiveRaMJm2Day = round2(raResult.raMJm2Day);
        uncertaintyCodes.push('RA_DERIVED_FAO56_EQ21');
      } else {
        missingInputs.push('raMJm2Day');
        uncertaintyCodes.push(`RA_DERIVATION_FAILED_${raResult.reasonCode}`);
      }
    } else {
      missingInputs.push('raMJm2Day');
      missingInputs.push('farm.coordinates');
    }
  }

  const makeGuardReview = (params: {
    reasonCodes: string[];
    explanation: string;
    availability?: MeasurementAvailability;
    moisturePct?: number | null;
    faults?: FaultCode[];
    hardwareFaultRuleId?: string | null;
    appliedRainfallPolicyId?: string | null;
    activeRainfallWindow?: RainfallWindowKind | null;
    rainfallMm?: number | null;
    rainfallSourceMethod?: RainfallSourceMethod | null;
    effectiveRainfallMm?: number | null;
  }): BridgeEvaluationOutput => {
    const reading = input.reading;
    const availability = params.availability ?? 'MISSING';
    const snapshot = buildBaselineSnapshot({
      input,
      cropProfile,
      soilProfile,
      madValuePct: resolvedMadValuePct,
      madHasOverrideReason,
      availability,
      moisturePct: params.moisturePct ?? null,
      faults:
        params.faults ?? (reading ? [...reading.provenance.diagnostics.faults] : []),
      hardwareFaultRuleId:
        params.hardwareFaultRuleId !== undefined
          ? params.hardwareFaultRuleId
          : reading?.hardwareFaultRuleId ?? null,
      missingInputs,
      uncertaintyCodes,
      activeRainfallWindow: params.activeRainfallWindow ?? null,
      rainfallMm: params.rainfallMm ?? null,
      rainfallSourceMethod: params.rainfallSourceMethod ?? null,
      raMJm2Day: effectiveRaMJm2Day,
      rsMJm2Day: safeRsMJm2Day,
      etoMethod: 'NONE',
      tempMeanC: safeTempMeanC,
      tempMinC: safeTempMinC,
      tempMaxC: safeTempMaxC,
      humidityPct: safeHumidityPct,
      windSpeedKmh: safeWindSpeedKmh,
    });

    return buildReviewRecord({
      input,
      snapshot,
      reasonCodes: params.reasonCodes,
      explanation: params.explanation,
      soilProfile,
      cropProfile,
      legacyResult: null,
      appliedRainfallPolicyId: params.appliedRainfallPolicyId ?? null,
      adcDiagnostics: {
        rawAdc,
        adcResolutionBits,
        adcNumericallyValid,
        hardwareFaultDetected,
      },
      unresolvedPolicies,
      effectiveRainfallMm: params.effectiveRainfallMm ?? null,
    });
  };

  // --- GUARD A1: Missing reading ---
  if (input.reading === null) {
    missingInputs.push('sensorReading');
    return makeGuardReview({
      reasonCodes: ['MISSING_SENSOR_READING'],
      explanation: 'No sensor reading provided; refusing to fabricate 0% moisture.',
      availability: 'MISSING',
      moisturePct: null,
      faults: [],
      hardwareFaultRuleId: null,
    });
  }

  const reading = input.reading;

  // --- Tenant / field scope check on reading ---
  if (reading.farmId !== input.farm.id || reading.fieldId !== input.field.id) {
    throw new Error(
      `Reading scope mismatch: expected (${input.farm.id}, ${input.field.id}), got (${reading.farmId}, ${reading.fieldId}).`
    );
  }

  // --- GUARD A2: Explicit pre-schema runtime moisture checks (undefined / null / NaN / +/-Infinity) ---
  const rawMoisture: unknown = reading.moisturePct;
  if (
    rawMoisture === undefined ||
    rawMoisture === null ||
    typeof rawMoisture !== 'number' ||
    !Number.isFinite(rawMoisture)
  ) {
    const isNonFinite =
      typeof rawMoisture === 'number' && !Number.isFinite(rawMoisture);
    missingInputs.push('moisturePct');
    return makeGuardReview({
      reasonCodes: [isNonFinite ? 'MOISTURE_NON_FINITE' : 'MOISTURE_MISSING_OR_NULL'],
      explanation: isNonFinite
        ? `Invalid non-finite moisture value (${String(rawMoisture)}); Gate 1 REVIEW without fabricating 0%.`
        : `Missing or null moisture value (${String(rawMoisture)}); Gate 1 REVIEW without fabricating 0%.`,
      availability:
        reading.provenance.diagnostics.availability === 'OFFLINE'
          ? 'OFFLINE'
          : isNonFinite
          ? 'READ_FAILED'
          : reading.provenance.diagnostics.availability === 'READ_FAILED'
          ? 'READ_FAILED'
          : 'MISSING',
      moisturePct: null,
      faults: isNonFinite
        ? [...reading.provenance.diagnostics.faults, 'NON_FINITE_VALUE']
        : [...reading.provenance.diagnostics.faults],
    });
  }

  if (reading.provenance.diagnostics.availability !== 'PRESENT') {
    missingInputs.push('moisturePct');
    return makeGuardReview({
      reasonCodes: [`READING_${reading.provenance.diagnostics.availability}`],
      explanation: `Reading availability is ${reading.provenance.diagnostics.availability}; Gate 1 REVIEW without fabricating depletion.`,
      availability: reading.provenance.diagnostics.availability,
      moisturePct: null,
    });
  }

  if (rawMoisture < 0 || rawMoisture > 100) {
    return makeGuardReview({
      reasonCodes: ['MOISTURE_OUT_OF_RANGE'],
      explanation: `Moisture (${rawMoisture}%) is outside valid physical percentage bounds [0, 100].`,
      availability: 'READ_FAILED',
      moisturePct: null,
      faults: [...reading.provenance.diagnostics.faults, 'IMPLAUSIBLE_MOISTURE'],
    });
  }

  // --- GUARD F1: Generic ADC numeric validity (distinct from hardware fault rules) ---
  if (!adcNumericallyValid) {
    return makeGuardReview({
      reasonCodes: ['ADC_NUMERICALLY_INVALID'],
      explanation: `rawAdc (${String(rawAdc)}) is outside generic numerical bounds for adcResolutionBits=${String(adcResolutionBits)}.`,
      availability: 'PRESENT',
      moisturePct: rawMoisture,
      faults: [...reading.provenance.diagnostics.faults, 'ADC_OUT_OF_RANGE'],
    });
  }

  // --- GUARD G: Validate full 6D provenance & SensorReading contract ---
  const readingCheck = SensorReadingSchema.safeParse(reading);
  if (!readingCheck.success) {
    const provViolations = checkProvenanceInvariants({
      provenance: reading.provenance,
      moisturePct: reading.moisturePct,
      rawAdc: reading.rawAdc,
    });
    const codes = [
      'PROVENANCE_OR_READING_CONTRACT_INVALID',
      ...provViolations.map((v) => v.code),
    ];
    return makeGuardReview({
      reasonCodes: codes,
      explanation: `Reading failed Phase 1A provenance/contract validation: ${readingCheck.error.issues
        .map((i) => i.message)
        .join('; ')}`,
      availability: 'READ_FAILED',
      moisturePct: null,
      faults: [...reading.provenance.diagnostics.faults, 'CRC_OR_PARSE_ERROR'],
    });
  }

  // Helper when reading itself is valid PRESENT with numeric moisturePct
  const validMoisturePct = rawMoisture;
  const makePresentGuardReview = (params: {
    reasonCodes: string[];
    explanation: string;
    appliedRainfallPolicyId?: string | null;
    activeRainfallWindow?: RainfallWindowKind | null;
    rainfallMm?: number | null;
    rainfallSourceMethod?: RainfallSourceMethod | null;
    effectiveRainfallMm?: number | null;
    faults?: FaultCode[];
  }): BridgeEvaluationOutput =>
    makeGuardReview({
      ...params,
      availability: 'PRESENT',
      moisturePct: validMoisturePct,
    });

  // --- GUARD I: DEMO / SIMULATED vs REAL context isolation ---
  const { provenance } = reading;
  if (
    input.context === 'REAL_ADVISORY' &&
    (provenance.origin === 'DEMO' || provenance.origin === 'SIMULATED')
  ) {
    return makePresentGuardReview({
      reasonCodes: ['NON_REAL_DATA_IN_REAL_CONTEXT'],
      explanation: `${provenance.origin} reading cannot be evaluated as real farmer advisory evidence in REAL_ADVISORY context.`,
    });
  }

  if (provenance.origin === 'UNKNOWN') {
    return makePresentGuardReview({
      reasonCodes: ['UNKNOWN_ORIGIN_REVIEW_REQUIRED'],
      explanation:
        'UNKNOWN origin reading requires manual verification and cannot produce automated irrigation advice.',
    });
  }

  // --- GUARD E: Validate MAD override compatibility with legacy engine [10, 80] ---
  if (!madCheck.success) {
    return makePresentGuardReview({
      reasonCodes: ['MAD_CONFIG_INVALID'],
      explanation: `Invalid field madConfig: ${madCheck.error.issues
        .map((i) => i.message)
        .join('; ')}`,
    });
  }

  if (input.field.madConfig.mode === 'FARMER_OVERRIDE') {
    const overridePct = input.field.madConfig.valuePct;
    if (
      overridePct === null ||
      !Number.isFinite(overridePct) ||
      overridePct < LEGACY_ENGINE_SUPPORTED_MAD_MIN_PCT ||
      overridePct > LEGACY_ENGINE_SUPPORTED_MAD_MAX_PCT
    ) {
      return makePresentGuardReview({
        reasonCodes: ['MAD_OVERRIDE_OUT_OF_ENGINE_RANGE'],
        explanation: `FARMER_OVERRIDE MAD (${String(overridePct)}%) is valid under Phase 1A (0, 100] only if supported by the legacy engine [${LEGACY_ENGINE_SUPPORTED_MAD_MIN_PCT}, ${LEGACY_ENGINE_SUPPORTED_MAD_MAX_PCT}]; failing closed with REVIEW instead of silently clamping.`,
      });
    }
  }

  // --- GUARD H1: Reading freshness ---
  if (provenance.freshness.state === 'STALE') {
    return makePresentGuardReview({
      reasonCodes: ['STALE_READING'],
      explanation:
        'Soil moisture reading freshness.state is STALE; failing closed with REVIEW rather than treating stale data as fresh.',
    });
  }
  if (provenance.freshness.state === 'UNKNOWN') {
    uncertaintyCodes.push('READING_FRESHNESS_UNKNOWN');
  }

  // --- GUARD F2: Live ADC resolution, calibration record, and explicit null checks ---
  const calState = provenance.sensorCalibration;
  let legacyCalibrationStatus: CalibrationStatus = 'CALIBRATED';
  let legacyDryAdcRef: number | null = null;
  let legacyWetAdcRef: number | null = null;

  if (
    provenance.collectionMethod === 'LIVE_SENSOR' &&
    reading.adcResolutionBits !== LEGACY_ENGINE_LIVE_ADC_BITS
  ) {
    return makePresentGuardReview({
      reasonCodes: ['UNSUPPORTED_LIVE_ADC_RESOLUTION'],
      explanation: `LIVE_SENSOR reading requires verified ${LEGACY_ENGINE_LIVE_ADC_BITS}-bit ADC compatibility for the Stage 5A engine; got adcResolutionBits=${String(reading.adcResolutionBits)}.`,
    });
  }

  if (calState.applicability === 'APPLICABLE') {
    if (calState.status === 'UNCALIBRATED') {
      return makePresentGuardReview({
        reasonCodes: ['SENSOR_UNCALIBRATED'],
        explanation:
          'Sensor calibration status is UNCALIBRATED; moisture reading cannot be trusted.',
      });
    }
    if (calState.status === 'CALIBRATION_IN_PROGRESS') {
      return makePresentGuardReview({
        reasonCodes: ['SENSOR_CALIBRATION_IN_PROGRESS'],
        explanation:
          'Sensor calibration is incomplete (CALIBRATION_IN_PROGRESS); awaiting second reference point.',
      });
    }
    if (calState.status === 'UNKNOWN') {
      return makePresentGuardReview({
        reasonCodes: ['SENSOR_CALIBRATION_UNKNOWN'],
        explanation:
          'Sensor calibration status is UNKNOWN; failing closed with REVIEW.',
      });
    }
    if (calState.status === 'DEMO_REFERENCE') {
      if (input.context === 'REAL_ADVISORY' || provenance.origin === 'REAL') {
        return makePresentGuardReview({
          reasonCodes: ['DEMO_REFERENCE_FORBIDDEN_IN_REAL_CONTEXT'],
          explanation:
            'DEMO_REFERENCE calibration cannot qualify for real advisory evaluations.',
        });
      }
      // Explicitly allowed in SIMULATED_DEMO context ONLY; preserved as DEMO_REFERENCE in snapshot.
      uncertaintyCodes.push('DEMO_REFERENCE_CALIBRATION_USED');
      if (input.calibration !== null) {
        legacyDryAdcRef = input.calibration.dryAdcRef;
        legacyWetAdcRef = input.calibration.wetAdcRef;
      }
      legacyCalibrationStatus = 'CALIBRATED';
    } else if (calState.status === 'CALIBRATED') {
      if (input.calibration === null) {
        missingInputs.push('sensorCalibration');
        return makePresentGuardReview({
          reasonCodes: ['CALIBRATED_MISSING_CALIBRATION_RECORD'],
          explanation:
            'CALIBRATED status requires an explicit verified SensorCalibration record.',
        });
      }
      const calCheck = SensorCalibrationSchema.safeParse(input.calibration);
      if (!calCheck.success) {
        return makePresentGuardReview({
          reasonCodes: ['CALIBRATION_RECORD_INVALID'],
          explanation: `SensorCalibration failed contract validation: ${calCheck.error.issues
            .map((i) => i.message)
            .join('; ')}`,
        });
      }
      const cal = calCheck.data;
      if (
        cal.id !== reading.calibrationId ||
        cal.farmId !== input.farm.id ||
        cal.fieldId !== input.field.id ||
        cal.supersededById !== null
      ) {
        return makePresentGuardReview({
          reasonCodes: ['CALIBRATION_RECORD_MISMATCH_OR_SUPERSEDED'],
          explanation:
            'Supplied SensorCalibration does not match active reading calibrationId, farmId, or fieldId.',
        });
      }
      if (
        cal.origin !== 'REAL' ||
        cal.verifiedByUserId === null ||
        (cal.method !== 'TWO_POINT_AIR_WATER' && cal.method !== 'FIELD_GRAVIMETRIC')
      ) {
        return makePresentGuardReview({
          reasonCodes: ['CALIBRATION_RECORD_UNVERIFIED'],
          explanation:
            'CALIBRATED status requires a REAL, user-verified TWO_POINT_AIR_WATER or FIELD_GRAVIMETRIC calibration record.',
        });
      }
      if (cal.dryAdcRef === null || cal.wetAdcRef === null) {
        missingInputs.push(
          ...(cal.dryAdcRef === null ? ['calibration.dryAdcRef'] : []),
          ...(cal.wetAdcRef === null ? ['calibration.wetAdcRef'] : [])
        );
        return makePresentGuardReview({
          reasonCodes: ['CALIBRATED_MISSING_ADC_REFS'],
          explanation:
            'CALIBRATED record has explicit null dryAdcRef or wetAdcRef; refusing legacy default fallback (3400/900).',
        });
      }
      if (provenance.collectionMethod === 'LIVE_SENSOR') {
        if (cal.adcResolutionBits !== LEGACY_ENGINE_LIVE_ADC_BITS) {
          return makePresentGuardReview({
            reasonCodes: ['UNSUPPORTED_LIVE_ADC_RESOLUTION'],
            explanation: `Calibration adcResolutionBits=${String(cal.adcResolutionBits)} is not supported by the Stage 5A ${LEGACY_ENGINE_LIVE_ADC_BITS}-bit engine.`,
          });
        }
        if (reading.rawAdc === null) {
          missingInputs.push('reading.rawAdc');
          return makePresentGuardReview({
            reasonCodes: ['CALIBRATED_MISSING_RAW_ADC'],
            explanation:
              'CALIBRATED LIVE_SENSOR reading has explicit null rawAdc; refusing to bypass hardware fault validation.',
          });
        }
      }
      legacyDryAdcRef = cal.dryAdcRef;
      legacyWetAdcRef = cal.wetAdcRef;
      legacyCalibrationStatus = 'CALIBRATED';
    }
  }

  // Separate hardware fault rule check (rawAdc === 0 is numerically valid, yet triggers ESP32 <50 fault rule).
  if (
    rawAdc !== null &&
    provenance.collectionMethod !== 'MANUAL_ENTRY_VISUAL' &&
    provenance.collectionMethod !== 'MANUAL_ENTRY_HANDHELD_METER' &&
    (rawAdc < SENSOR_FAULT_LOW_ADC || rawAdc > SENSOR_FAULT_HIGH_ADC)
  ) {
    hardwareFaultDetected = true;
    return makePresentGuardReview({
      reasonCodes: ['HARDWARE_ADC_FAULT_OUT_OF_SAFE_RANGE'],
      explanation: `rawAdc (${rawAdc}) is numerically valid for adcResolutionBits=${String(adcResolutionBits)} but violates hardware safe range (${SENSOR_FAULT_LOW_ADC}–${SENSOR_FAULT_HIGH_ADC}).`,
      faults: [...provenance.diagnostics.faults, 'ADC_OUT_OF_RANGE'],
    });
  }

  // --- Validate weather snapshot & context isolation ---
  let appliedRainfallPolicyId: string | null = null;
  let activeRainfallWindow: RainfallWindowKind | null = null;
  let selectedRainfallMm: number | null = null;
  let selectedRainfallSourceMethod: RainfallSourceMethod | null = null;

  if (wx !== null) {
    const wxCheck = WeatherSnapshotSchema.safeParse(wx);
    if (!wxCheck.success) {
      return makePresentGuardReview({
        reasonCodes: ['WEATHER_CONTRACT_INVALID'],
        explanation: `WeatherSnapshot failed contract validation: ${wxCheck.error.issues
          .map((i) => i.message)
          .join('; ')}`,
      });
    }
    if (wx.farmId !== input.farm.id) {
      throw new Error(
        `Weather tenant mismatch: weather.farmId (${wx.farmId}) !== farm.id (${input.farm.id}).`
      );
    }
    if (
      input.context === 'REAL_ADVISORY' &&
      (wx.origin === 'DEMO' || wx.origin === 'SIMULATED')
    ) {
      return makePresentGuardReview({
        reasonCodes: ['NON_REAL_WEATHER_IN_REAL_CONTEXT'],
        explanation: `${wx.origin} weather snapshot cannot be used in REAL_ADVISORY context.`,
      });
    }
    if (wx.freshness.state === 'STALE') {
      return makePresentGuardReview({
        reasonCodes: ['STALE_WEATHER'],
        explanation:
          'Weather snapshot freshness.state is STALE; failing closed with REVIEW rather than treating stale weather as fresh.',
      });
    }
    if (wx.freshness.state === 'UNKNOWN') {
      uncertaintyCodes.push('WEATHER_FRESHNESS_UNKNOWN');
    }

    // --- GUARD C: Explicit rainfall policy-injection boundary ---
    const hasRainfallWindows =
      wx.observedRainfall.length > 0 || wx.forecastRainfall.length > 0;
    if (hasRainfallWindows) {
      if (!input.rainfallPolicy) {
        unresolvedPolicies.push('RAINFALL_WINDOW_PRECEDENCE_UNRESOLVED');
        return makePresentGuardReview({
          reasonCodes: ['RAINFALL_POLICY_UNRESOLVED'],
          explanation:
            'Weather snapshot contains rainfall window data, but no approved RainfallSelectionPolicy was supplied; failing closed with REVIEW without combining or discarding observedRainfall[] and forecastRainfall[].',
        });
      }

      const policyDecision = input.rainfallPolicy.selectRainfall({
        weather: structuredClone(wx),
        evaluatedAtUtc: input.evaluatedAtUtc,
      });

      if (policyDecision.kind === 'UNRESOLVED') {
        unresolvedPolicies.push('RAINFALL_WINDOW_PRECEDENCE_UNRESOLVED');
        return makePresentGuardReview({
          reasonCodes: [policyDecision.reasonCode],
          explanation: policyDecision.detail,
          appliedRainfallPolicyId: input.rainfallPolicy.policyId,
        });
      }

      if (policyDecision.kind === 'SELECTED') {
        const candidateList =
          policyDecision.sourceBucket === 'OBSERVED'
            ? wx.observedRainfall
            : wx.forecastRainfall;
        const matched = candidateList.some((w) =>
          rainfallWindowsMatch(w, policyDecision.window)
        );
        if (!matched) {
          return makePresentGuardReview({
            reasonCodes: ['RAINFALL_POLICY_WINDOW_NOT_IN_SOURCE'],
            explanation: `RainfallSelectionPolicy "${policyDecision.policyId}" returned a window not present in weather.${policyDecision.sourceBucket === 'OBSERVED' ? 'observedRainfall' : 'forecastRainfall'}[].`,
            appliedRainfallPolicyId: policyDecision.policyId,
          });
        }
        appliedRainfallPolicyId = policyDecision.policyId;
        activeRainfallWindow = policyDecision.window.window;
        selectedRainfallSourceMethod = policyDecision.window.sourceMethod;
        selectedRainfallMm = policyDecision.window.totalMm;
        if (selectedRainfallMm === null) {
          missingInputs.push('rainfallMm');
        }
      } else {
        appliedRainfallPolicyId = policyDecision.policyId;
      }
    }
  } else {
    missingInputs.push('weatherSnapshot');
  }

  // --- GUARD D: Explicit ETo input completeness check (blocks tMean +/- 5.5 and Ra=32) ---
  if (wx !== null) {
    if (safeTempMeanC === null) missingInputs.push('tempMeanC');
    if (safeTempMinC === null) missingInputs.push('tempMinC');
    if (safeTempMaxC === null) missingInputs.push('tempMaxC');
    if (safeHumidityPct === null) missingInputs.push('humidityPct');
    if (safeWindSpeedKmh === null) missingInputs.push('windSpeedKmh');
  }

  const tempsOrdered =
    safeTempMeanC !== null &&
    safeTempMinC !== null &&
    safeTempMaxC !== null &&
    safeTempMinC <= safeTempMeanC &&
    safeTempMeanC <= safeTempMaxC;

  const canComputeEto =
    wx !== null &&
    tempsOrdered &&
    safeHumidityPct !== null &&
    safeWindSpeedKmh !== null &&
    effectiveRaMJm2Day !== null;

  const etoMethod: EtoMethod = canComputeEto ? 'HARGREAVES_SAMANI' : 'NONE';
  if (!canComputeEto) {
    uncertaintyCodes.push('ETO_UNAVAILABLE_STATIC_SOIL_FALLBACK');
  }

  // --- Map provenance strictly into legacy engine inputs WITHOUT losing real provenance ---
  let legacyDataSource: DataSourceType;
  let legacySystemMode: SystemMode;
  if (provenance.origin === 'DEMO' || provenance.origin === 'SIMULATED') {
    legacyDataSource = 'Simulated Probe';
    legacySystemMode = 'simulation';
  } else if (
    provenance.collectionMethod === 'MANUAL_ENTRY_VISUAL' ||
    provenance.collectionMethod === 'MANUAL_ENTRY_HANDHELD_METER'
  ) {
    legacyDataSource = 'Manual Entry';
    legacySystemMode = 'manual';
  } else if (provenance.collectionMethod === 'LIVE_SENSOR') {
    legacyDataSource = 'Live ESP32 Pin';
    legacySystemMode = 'live';
  } else {
    legacyDataSource = 'Manual Entry';
    legacySystemMode = 'manual';
  }

  const effectiveSensorStatus = getEffectiveSensorStatus(
    {
      sensorStatus:
        provenance.diagnostics.availability === 'OFFLINE'
          ? 'offline'
          : 'nominal',
      dataSource: legacyDataSource,
      calibrationStatus: legacyCalibrationStatus,
    },
    legacySystemMode
  );

  // Pass complete weather to legacy engine ONLY when all ETo inputs are explicitly present
  // and rainfall is known (otherwise pass incomplete weather so legacy never fabricates values).
  const legacyWeatherInput: WeatherState =
    canComputeEto && selectedRainfallMm !== null && wx !== null
      ? {
          preset: wx.kind === 'FORECAST' ? 'dry' : 'dry',
          weatherAvailable: true,
          rainfallMm: selectedRainfallMm,
          temperatureC: safeTempMeanC,
          tempMinC: safeTempMinC,
          tempMaxC: safeTempMaxC,
          humidityPct: safeHumidityPct,
          windSpeedKmh: safeWindSpeedKmh,
          // Strictly Ra — NEVER Rs.
          solarRadiationMJm2: effectiveRaMJm2Day,
          conditions: `${wx.provider} (${wx.kind})`,
          stationLabel: wx.stationOrGridRef ?? wx.provider,
        }
      : buildEmptyWeatherState();

  const madOverrideForEngine =
    input.field.madConfig.mode === 'FARMER_OVERRIDE'
      ? (input.field.madConfig.valuePct as number)
      : undefined;

  // For MANUAL_ENTRY_* where calibration is NOT_APPLICABLE, pass null adcValue to avoid fake demo ADC generation.
  const adcForEngine =
    calState.applicability === 'NOT_APPLICABLE' ? null : rawAdc;

  const legacyResult = synthesizeFieldDecision({
    moisture: validMoisturePct,
    adcValue: adcForEngine,
    dryAdcRef: legacyDryAdcRef,
    wetAdcRef: legacyWetAdcRef,
    calibrationStatus: legacyCalibrationStatus,
    sensorCalibrated: legacyCalibrationStatus === 'CALIBRATED',
    sensorStatus: effectiveSensorStatus,
    soilType: soilProfile.soilType,
    soilPh: input.field.soilPh,
    cropType: cropProfile.cropType,
    variety: cropProfile.varietyName,
    growthStage: input.field.growthStage,
    madOverridePct: madOverrideForEngine,
    weather: legacyWeatherInput,
    dataSource: legacyDataSource,
    systemMode: legacySystemMode,
  });

  // --- GUARD C (continued): Independent Rainfall Hold even when ETo is unavailable ---
  const independentEffectiveRainfallMm =
    selectedRainfallMm !== null
      ? round2(selectedRainfallMm * soilProfile.infiltrationFactor)
      : null;

  const shouldApplyIndependentRainHold =
    legacyResult.status !== 'REVIEW' &&
    !canComputeEto &&
    independentEffectiveRainfallMm !== null &&
    independentEffectiveRainfallMm >= EFFECTIVE_RAIN_HOLD_THRESHOLD_MM;

  const finalStatus = shouldApplyIndependentRainHold
    ? 'WAIT'
    : legacyResult.status;
  const finalTriggeredGate: 1 | 2 | 3 | 4 = shouldApplyIndependentRainHold
    ? 2
    : legacyResult.triggeredRule;

  const reasonCodes: string[] = [];
  if (shouldApplyIndependentRainHold) {
    reasonCodes.push('EFFECTIVE_RAIN_HOLD_WITHOUT_ETO');
  } else if (finalStatus === 'REVIEW') {
    reasonCodes.push(
      legacySystemMode === 'live' && legacyDataSource === 'Live ESP32 Pin'
        ? 'LIVE_HARDWARE_OFFLINE_IN_PROTOTYPE'
        : 'LEGACY_GATE1_REVIEW'
    );
  } else if (finalTriggeredGate === 2) {
    reasonCodes.push('EFFECTIVE_RAIN_HOLD');
  } else if (finalTriggeredGate === 3) {
    reasonCodes.push(
      legacyResult.diagnostics.preStressEscalated
        ? 'HIGH_ETC_PRE_STRESS_ESCALATION'
        : 'DEPLETION_ABOVE_MAD'
    );
  } else {
    reasonCodes.push('ADEQUATE_AVAILABLE_WATER');
  }

  const finalExplanation = shouldApplyIndependentRainHold
    ? `${RAIN_HOLD_MESSAGE} (${selectedRainfallMm} mm × ${soilProfile.infiltrationFactor} = ${independentEffectiveRainfallMm} mm effective rain ≥ ${EFFECTIVE_RAIN_HOLD_THRESHOLD_MM} mm). ${ET_FALLBACK_MESSAGE}`
    : legacyResult.explanation;

  const snapshot = buildBaselineSnapshot({
    input,
    cropProfile,
    soilProfile,
    madValuePct: resolvedMadValuePct,
    madHasOverrideReason,
    availability: 'PRESENT',
    moisturePct: validMoisturePct,
    faults: [...provenance.diagnostics.faults],
    hardwareFaultRuleId: reading.hardwareFaultRuleId,
    missingInputs,
    uncertaintyCodes,
    activeRainfallWindow,
    rainfallMm: selectedRainfallMm,
    rainfallSourceMethod: selectedRainfallSourceMethod,
    raMJm2Day: effectiveRaMJm2Day,
    rsMJm2Day: safeRsMJm2Day,
    etoMethod,
    tempMeanC: safeTempMeanC,
    tempMinC: safeTempMinC,
    tempMaxC: safeTempMaxC,
    humidityPct: safeHumidityPct,
    windSpeedKmh: safeWindSpeedKmh,
  });

  const snapshotCheck = DecisionInputSnapshotSchema.safeParse(snapshot);
  if (!snapshotCheck.success) {
    throw new Error(
      `Bridge produced invalid DecisionInputSnapshot: ${snapshotCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  const validSnapshot = snapshotCheck.data;
  const inputSnapshotHash = computeSnapshotHash(validSnapshot);

  const computedEffectiveRain =
    legacyResult.diagnostics.weatherIntelligence.effectiveRainfallMm ??
    independentEffectiveRainfallMm;

  const record: RecommendationRecord<DecisionInputSnapshot> = {
    id: input.recommendationId,
    farmId: input.farm.id,
    fieldId: input.field.id,
    readingId: validSnapshot.readingId,
    weatherSnapshotId: wx ? wx.id : null,
    supersededById: null,
    status: finalStatus,
    triggeredGate: finalTriggeredGate,
    reasonCodes: Array.from(new Set(reasonCodes)),
    engineVersion: BRIDGE_ENGINE_VERSION,
    benchmarkVersion: validSnapshot.benchmarkVersion,
    inputSnapshot: validSnapshot,
    inputSnapshotHash,
    computedMetrics: {
      fcPct: legacyResult.diagnostics.soilIntelligence.fcPct,
      pwpPct: legacyResult.diagnostics.soilIntelligence.pwpPct,
      awcPct: legacyResult.diagnostics.soilIntelligence.awcPct,
      depletionPctOfAWC:
        finalStatus === 'REVIEW'
          ? null
          : legacyResult.diagnostics.soilIntelligence.depletionPctOfAWC,
      kcValue: legacyResult.diagnostics.cropIntelligence.kcValue,
      etoMmDay: canComputeEto
        ? legacyResult.diagnostics.weatherIntelligence.etoMmDay
        : null,
      etcMmDay: canComputeEto
        ? legacyResult.diagnostics.weatherIntelligence.etcMmDay
        : null,
      infiltrationFactor:
        legacyResult.diagnostics.weatherIntelligence.infiltrationFactor,
      effectiveRainfallMm: computedEffectiveRain,
      preStressEscalated: shouldApplyIndependentRainHold
        ? false
        : legacyResult.diagnostics.preStressEscalated,
    },
    evaluatedAtUtc: input.evaluatedAtUtc,
  };

  const recordCheck = RecommendationRecordSchema.safeParse(record);
  if (!recordCheck.success) {
    throw new Error(
      `Bridge produced invalid RecommendationRecord: ${recordCheck.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }

  return {
    record: recordCheck.data as RecommendationRecord<DecisionInputSnapshot>,
    preservedProvenance: deepCloneProvenance(provenance),
    rainfallSources: cloneRainfallSources(wx),
    appliedRainfallPolicyId,
    adcDiagnostics: {
      rawAdc,
      adcResolutionBits,
      adcNumericallyValid,
      hardwareFaultDetected,
    },
    legacyResult,
    explanation: finalExplanation,
    unresolvedPolicies: Array.from(new Set(unresolvedPolicies)),
    freshnessPolicyObserved: {
      readingMaxAgeSeconds: provenance.freshness.maxAgeSeconds,
      weatherMaxAgeSeconds: wx ? wx.freshness.maxAgeSeconds : null,
    },
    context: input.context,
  };
}
