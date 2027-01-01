/**
 * ARVUM Phase 1B-2 Increment 1 — Envelope-to-WeatherSnapshot v1 Projector
 *
 * Pure deterministic projector transforming an advisory-eligible
 * WeatherIngestionEnvelope into a frozen Phase 1A WeatherSnapshot v1.
 *
 * NON-NEGOTIABLE INVARIANTS:
 * - Zero edits to frozen WeatherSnapshot v1 schema.
 * - Rejects RESEARCH_ONLY, FAILED_ATTEMPT, best_match, icon_global,
 *   icon_seamless, uncorroborated, contradictory, or blended envelopes.
 * - Rejects REAL origin paired with SIMULATED_PRESET rainfall sourceMethod.
 * - Derives actual horizonHours strictly from validated [validFromUtc, validToUtc]
 *   span; rejects insufficient forecast/core coverage relative to requestedHorizonHours.
 * - Never substitutes rainSummary for missing precipitationSummary.
 * - Derives FORECAST_NEXT_48H deterministically from hash-bound precipitation48hSummary.
 * - Never substitutes Rs into Ra (raMJm2Day is strictly null).
 * - Never injects providerEtoMmDay into engine ET0 (etoMethod is strictly 'NONE').
 * - Never maps modelledSoilMoistureLayers to SensorReading or sensor fields.
 * - Never coerces missing/null rainfall to 0.
 * - Keeps observedRainfall[] strictly empty for FORECAST snapshots.
 * - Uses computeForecastFreshnessMetrics without inventing thresholds (UNKNOWN).
 * - Linking weatherSnapshotId back onto the cloned envelope leaves envelopeHash unchanged.
 */

import {
  WeatherSnapshotSchema,
  parseStrictUtcMs,
  type RainfallSourceMethod,
  type RainfallWindow,
  type WeatherSnapshot,
} from '../../contracts';
import {
  PROJECTOR_VERSION,
  UNRESOLVED_FRESHNESS_POLICY,
  computeForecastFreshnessMetrics,
  type FreshnessPolicyConfig,
  type ObservedFreshnessMetrics,
  type WeatherIngestionEnvelope,
} from './contracts';
import { WeatherIngestionEnvelopeSchema, computeEnvelopeHash } from './hashing';
import { isModelAdvisoryEligible } from './openMeteoParser';

export interface ProjectEnvelopeInput {
  envelope: WeatherIngestionEnvelope;
  snapshotId: string;
  evaluatedAtUtc: string;
  freshnessPolicy?: FreshnessPolicyConfig;
  forecastRainfallSourceMethod?: RainfallSourceMethod;
  fromCache?: boolean;
  /** Optional caller target window override; defaults to envelope precipitation window. */
  targetWindowStartUtc?: string | null;
  targetWindowEndUtc?: string | null;
}

export interface ProjectEnvelopeSuccess {
  ok: true;
  snapshot: WeatherSnapshot;
  linkedEnvelope: WeatherIngestionEnvelope;
  projectorVersion: typeof PROJECTOR_VERSION;
  observedFreshnessMetrics: ObservedFreshnessMetrics;
}

export interface ProjectEnvelopeRejection {
  ok: false;
  reasons: string[];
  projectorVersion: typeof PROJECTOR_VERSION;
}

export type ProjectEnvelopeResult = ProjectEnvelopeSuccess | ProjectEnvelopeRejection;

function formatGridRef(
  coords: { lat: number; lon: number } | null,
  actualModelId: string
): string | null {
  if (coords === null) return null;
  return `${actualModelId}@${coords.lat.toFixed(6)},${coords.lon.toFixed(6)}`;
}

function roundHours(value: number): number {
  return Math.round(value * 1000) / 1000;
}

/**
 * Infers positive slot duration (hours) strictly from hash-bound envelope
 * summaries when available (zero arbitrary assumptions).
 * Returns null if no multi-slot summary carries valid timestamps.
 */
function inferSlotStepHours(envelope: WeatherIngestionEnvelope): number | null {
  const candidates = [
    envelope.precipitation48hSummary,
    envelope.precipitationSummary,
    envelope.rain48hSummary,
    envelope.rainSummary,
  ];
  for (const s of candidates) {
    if (!s || s.slotCount < 2 || !s.windowFromUtc || !s.windowToUtc) continue;
    const fromMs = parseStrictUtcMs(s.windowFromUtc);
    const toMs = parseStrictUtcMs(s.windowToUtc);
    if (fromMs === null || toMs === null || toMs <= fromMs) continue;
    const stepHours = (toMs - fromMs) / (3_600_000 * (s.slotCount - 1));
    if (Number.isFinite(stepHours) && stepHours > 0) {
      return roundHours(stepHours);
    }
  }
  return null;
}

/**
 * Deterministically projects an advisory-eligible WeatherIngestionEnvelope
 * into a frozen WeatherSnapshot v1 validated against WeatherSnapshotSchema.
 */
export function projectEnvelopeToWeatherSnapshot(
  input: ProjectEnvelopeInput
): ProjectEnvelopeResult {
  let envelope: WeatherIngestionEnvelope;
  try {
    const rawEnvelope: unknown = input?.envelope;
    if (rawEnvelope === null || typeof rawEnvelope !== 'object' || Array.isArray(rawEnvelope)) {
      return {
        ok: false,
        reasons: ['ENVELOPE_SCHEMA_INVALID:root:Expected WeatherIngestionEnvelope object.'],
        projectorVersion: PROJECTOR_VERSION,
      };
    }

    // D-01 & NEW-02: Validate full schema, cross-field invariants, and canonical hash FIRST
    // inside an exception boundary so hostile getters or Proxy traps return structured rejection.
    const envelopeCheck = WeatherIngestionEnvelopeSchema.safeParse(rawEnvelope);
    if (!envelopeCheck.success) {
      const schemaReasons: string[] = [];
      for (const issue of envelopeCheck.error.issues) {
        if (
          issue.path.length === 1 &&
          issue.path[0] === 'envelopeHash' &&
          issue.message.includes('does not match')
        ) {
          schemaReasons.push('ENVELOPE_HASH_MISMATCH');
        } else {
          schemaReasons.push(
            `ENVELOPE_SCHEMA_INVALID:${issue.path.join('.')}:${issue.message}`
          );
        }
      }
      return {
        ok: false,
        reasons: Array.from(new Set(schemaReasons)),
        projectorVersion: PROJECTOR_VERSION,
      };
    }

    // D-02: Bind solely to parsed, decoupled envelopeCheck.data (never read rawEnvelope again).
    envelope = envelopeCheck.data;
  } catch (err) {
    return {
      ok: false,
      reasons: [
        `ENVELOPE_INSPECTION_FAILED:${err instanceof Error ? err.message : String(err)}`,
      ],
      projectorVersion: PROJECTOR_VERSION,
    };
  }
  const reasons: string[] = [];

  if (envelope.envelopePurpose !== 'ADVISORY_CANDIDATE') {
    reasons.push(`ENVELOPE_PURPOSE_${envelope.envelopePurpose}_NOT_PROJECTABLE`);
  }
  if (envelope.failureReasonCode !== null) {
    reasons.push(`ENVELOPE_HAS_FAILURE_REASON_${envelope.failureReasonCode}`);
  }
  if (envelope.isMultiModelBlended !== false) {
    reasons.push('MULTI_MODEL_BLENDED_OR_UNKNOWN_NOT_PROJECTABLE');
  }
  if (!isModelAdvisoryEligible(envelope.requestedModelId)) {
    reasons.push(`REQUESTED_MODEL_${envelope.requestedModelId}_NOT_ADVISORY_ELIGIBLE`);
  }
  if (envelope.actualModelId === null) {
    reasons.push('ACTUAL_MODEL_ID_MISSING');
  } else if (!isModelAdvisoryEligible(envelope.actualModelId)) {
    reasons.push(`MODEL_${envelope.actualModelId}_NOT_ADVISORY_ELIGIBLE`);
  }
  if (
    envelope.actualModelId !== null &&
    envelope.actualModelId !== envelope.requestedModelId
  ) {
    reasons.push(
      `MODEL_MISMATCH:requested=${envelope.requestedModelId},actual=${envelope.actualModelId}`
    );
  }
  if (
    envelope.modelAttributionBasis !== 'EXPLICIT_RESPONSE_FIELD' &&
    envelope.modelAttributionBasis !== 'REQUEST_PLUS_META_CORROBORATED'
  ) {
    reasons.push(`ATTRIBUTION_BASIS_${envelope.modelAttributionBasis}_NOT_PROJECTABLE`);
  }
  if (
    envelope.modelAttributionBasis === 'REQUEST_PLUS_META_CORROBORATED' &&
    envelope.metaAvailabilityState !== 'FETCHED_AND_MATCHED'
  ) {
    reasons.push(`META_CORROBORATION_STATE_${envelope.metaAvailabilityState}_INVALID`);
  }

  const rainfallSourceMethod: RainfallSourceMethod =
    input.forecastRainfallSourceMethod ?? 'GRIDDED_MODEL';

  if (envelope.origin === 'REAL' && rainfallSourceMethod === 'SIMULATED_PRESET') {
    reasons.push('REAL_ORIGIN_CANNOT_USE_SIMULATED_PRESET_RAINFALL');
  }

  // F-21 & N-01: Fail closed if rainfall summaries carry missing or non-'mm' units.
  if (envelope.precipitationSummary !== null && envelope.precipitationSummary.unit !== 'mm') {
    reasons.push(`INVALID_PRECIPITATION_UNIT:${envelope.precipitationSummary.unit}`);
  }
  if (
    envelope.precipitation48hSummary !== null &&
    envelope.precipitation48hSummary.unit !== 'mm'
  ) {
    reasons.push(`INVALID_PRECIPITATION_48H_UNIT:${envelope.precipitation48hSummary.unit}`);
  }
  if (
    envelope.rainSummary !== null &&
    (envelope.rainSummary.nonNullCount > 0 || envelope.rainSummary.totalMmOrNull !== null) &&
    envelope.rainSummary.unit !== 'mm'
  ) {
    reasons.push(`INVALID_RAIN_UNIT:${envelope.rainSummary.unit}`);
  }
  if (
    envelope.rain48hSummary !== null &&
    (envelope.rain48hSummary.nonNullCount > 0 || envelope.rain48hSummary.totalMmOrNull !== null) &&
    envelope.rain48hSummary.unit !== 'mm'
  ) {
    reasons.push(`INVALID_RAIN_48H_UNIT:${envelope.rain48hSummary.unit}`);
  }

  // NEW-01: Fail closed if populated core meteorological fields lack exact SI/contract units.
  if (envelope.coreSummary !== null) {
    const cs = envelope.coreSummary;
    const rawTempUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.temperature_2m'
    )
      ? envelope.originalUnits['hourly.temperature_2m']
      : undefined;
    if (cs.tempMeanC !== null || cs.tempMinC !== null || cs.tempMaxC !== null) {
      if (typeof rawTempUnit !== 'string' || rawTempUnit.trim().length === 0) {
        reasons.push('MISSING_TEMPERATURE_2M_UNIT');
      } else if (rawTempUnit !== '°C') {
        reasons.push(`INVALID_TEMPERATURE_2M_UNIT:${rawTempUnit}`);
      }
    }

    const rawRhUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.relative_humidity_2m'
    )
      ? envelope.originalUnits['hourly.relative_humidity_2m']
      : undefined;
    if (cs.humidityPct !== null) {
      if (typeof rawRhUnit !== 'string' || rawRhUnit.trim().length === 0) {
        reasons.push('MISSING_RELATIVE_HUMIDITY_2M_UNIT');
      } else if (rawRhUnit !== '%') {
        reasons.push(`INVALID_RELATIVE_HUMIDITY_2M_UNIT:${rawRhUnit}`);
      }
    }

    const rawWindUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.wind_speed_10m'
    )
      ? envelope.originalUnits['hourly.wind_speed_10m']
      : undefined;
    if (cs.windSpeedKmh !== null) {
      if (typeof rawWindUnit !== 'string' || rawWindUnit.trim().length === 0) {
        reasons.push('MISSING_WIND_SPEED_10M_UNIT');
      } else if (rawWindUnit !== 'km/h') {
        reasons.push(`INVALID_WIND_SPEED_10M_UNIT:${rawWindUnit}`);
      }
    }
  }

  // NEW-01: Fail closed if populated core meteorological fields lack exact SI/contract units.
  if (envelope.coreSummary !== null) {
    const cs = envelope.coreSummary;
    const rawTempUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.temperature_2m'
    )
      ? envelope.originalUnits['hourly.temperature_2m']
      : undefined;
    if (cs.tempMeanC !== null || cs.tempMinC !== null || cs.tempMaxC !== null) {
      if (typeof rawTempUnit !== 'string' || rawTempUnit.trim().length === 0) {
        reasons.push('MISSING_TEMPERATURE_2M_UNIT');
      } else if (rawTempUnit !== '°C') {
        reasons.push(`INVALID_TEMPERATURE_2M_UNIT:${rawTempUnit}`);
      }
    }

    const rawRhUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.relative_humidity_2m'
    )
      ? envelope.originalUnits['hourly.relative_humidity_2m']
      : undefined;
    if (cs.humidityPct !== null) {
      if (typeof rawRhUnit !== 'string' || rawRhUnit.trim().length === 0) {
        reasons.push('MISSING_RELATIVE_HUMIDITY_2M_UNIT');
      } else if (rawRhUnit !== '%') {
        reasons.push(`INVALID_RELATIVE_HUMIDITY_2M_UNIT:${rawRhUnit}`);
      }
    }

    const rawWindUnit = Object.prototype.hasOwnProperty.call(
      envelope.originalUnits,
      'hourly.wind_speed_10m'
    )
      ? envelope.originalUnits['hourly.wind_speed_10m']
      : undefined;
    if (cs.windSpeedKmh !== null) {
      if (typeof rawWindUnit !== 'string' || rawWindUnit.trim().length === 0) {
        reasons.push('MISSING_WIND_SPEED_10M_UNIT');
      } else if (rawWindUnit !== 'km/h') {
        reasons.push(`INVALID_WIND_SPEED_10M_UNIT:${rawWindUnit}`);
      }
    }
  }

  let actualSpanHours: number | null = null;
  if (envelope.validFromUtc === null || envelope.validToUtc === null) {
    reasons.push('ENVELOPE_MISSING_VALID_WINDOW');
  } else {
    const validFromMs = parseStrictUtcMs(envelope.validFromUtc);
    const validToMs = parseStrictUtcMs(envelope.validToUtc);
    if (validFromMs === null || validToMs === null || validToMs < validFromMs) {
      reasons.push('ENVELOPE_INVALID_VALID_WINDOW');
    } else {
      // F-04: Derive actual horizon strictly from validated [validFromUtc, validToUtc].
      actualSpanHours = roundHours((validToMs - validFromMs) / 3_600_000);
      const stepHours = inferSlotStepHours(envelope) ?? 0;
      const slotInclusiveCoverageHours = roundHours(actualSpanHours + stepHours);
      if (slotInclusiveCoverageHours < envelope.requestedHorizonHours) {
        reasons.push(
          `INSUFFICIENT_FORECAST_COVERAGE:actual=${slotInclusiveCoverageHours}h,span=${actualSpanHours}h,requested=${envelope.requestedHorizonHours}h`
        );
      }
      if (envelope.coreCoverageStartUtc !== null && envelope.coreCoverageEndUtc !== null) {
        const coreFromMs = parseStrictUtcMs(envelope.coreCoverageStartUtc);
        const coreToMs = parseStrictUtcMs(envelope.coreCoverageEndUtc);
        if (coreFromMs !== null && coreToMs !== null && coreToMs >= coreFromMs) {
          const coreSpanHours = roundHours((coreToMs - coreFromMs) / 3_600_000);
          const coreCoverageHours = roundHours(coreSpanHours + stepHours);
          if (coreCoverageHours < envelope.requestedHorizonHours) {
            reasons.push(
              `INSUFFICIENT_CORE_COVERAGE:actual=${coreCoverageHours}h,requested=${envelope.requestedHorizonHours}h`
            );
          }
        }
      }
    }
  }

  try {
    const expectedEnvelopeHash = computeEnvelopeHash(envelope);
    if (envelope.envelopeHash !== expectedEnvelopeHash) {
      reasons.push('ENVELOPE_HASH_MISMATCH');
    }
  } catch {
    reasons.push('ENVELOPE_HASH_COMPUTE_FAILED');
  }

  const targetWindowStartUtc =
    input.targetWindowStartUtc !== undefined
      ? input.targetWindowStartUtc
      : envelope.precipitationSummary?.windowFromUtc ?? envelope.validFromUtc;
  const targetWindowEndUtc =
    input.targetWindowEndUtc !== undefined
      ? input.targetWindowEndUtc
      : envelope.precipitationSummary?.windowToUtc ?? envelope.validToUtc;

  const observedFreshnessMetrics = computeForecastFreshnessMetrics({
    evaluatedAtUtc: input.evaluatedAtUtc,
    modelInitializationTimeUtc: envelope.modelInitializationTimeUtc,
    modelAvailabilityTimeUtc: envelope.modelAvailabilityTimeUtc,
    retrievalTimeUtc: envelope.retrievalTimeUtc,
    coreCoverageStartUtc: envelope.coreCoverageStartUtc,
    coreCoverageEndUtc: envelope.coreCoverageEndUtc,
    targetWindowStartUtc,
    targetWindowEndUtc,
    policy: input.freshnessPolicy ?? UNRESOLVED_FRESHNESS_POLICY,
  });

  if (observedFreshnessMetrics.flags.includes('INVALID_FUTURE_TIMESTAMP')) {
    reasons.push('INVALID_FUTURE_TIMESTAMP');
  }

  if (reasons.length > 0) {
    return {
      ok: false,
      reasons: Array.from(new Set(reasons)),
      projectorVersion: PROJECTOR_VERSION,
    };
  }

  // Narrowed after eligibility checks above.
  const actualModelId = envelope.actualModelId as string;
  const validFromUtc = envelope.validFromUtc as string;
  const validToUtc = envelope.validToUtc as string;
  const horizonHours = actualSpanHours as number;

  // F-13: Strictly use precipitationSummary (NEVER silently substitute rainSummary).
  const forecastRainfall: RainfallWindow[] = [];
  if (
    envelope.precipitationSummary !== null &&
    envelope.precipitationSummary.windowFromUtc !== null &&
    envelope.precipitationSummary.windowToUtc !== null
  ) {
    forecastRainfall.push({
      window: 'FORECAST_NEXT_24H',
      fromUtc: envelope.precipitationSummary.windowFromUtc,
      toUtc: envelope.precipitationSummary.windowToUtc,
      totalMm: envelope.precipitationSummary.totalMmOrNull,
      sourceMethod: rainfallSourceMethod,
    });
  }

  // F-13: Derive FORECAST_NEXT_48H deterministically from hash-bound envelope.precipitation48hSummary.
  if (
    envelope.precipitation48hSummary !== null &&
    envelope.precipitation48hSummary.windowFromUtc !== null &&
    envelope.precipitation48hSummary.windowToUtc !== null
  ) {
    forecastRainfall.push({
      window: 'FORECAST_NEXT_48H',
      fromUtc: envelope.precipitation48hSummary.windowFromUtc,
      toUtc: envelope.precipitation48hSummary.windowToUtc,
      totalMm: envelope.precipitation48hSummary.totalMmOrNull,
      sourceMethod: rainfallSourceMethod,
    });
  }

  const candidateSnapshot: WeatherSnapshot = {
    id: input.snapshotId,
    farmId: envelope.farmId,
    kind: 'FORECAST',
    origin: envelope.origin,
    collectionMethod: 'IMPORTED',
    validationState: 'UNVALIDATED',
    sensorCalibration: { applicability: 'NOT_APPLICABLE' },
    freshness: {
      state: observedFreshnessMetrics.state,
      observedAtUtc: envelope.modelInitializationTimeUtc,
      evaluatedAtUtc: input.evaluatedAtUtc,
      ageSeconds: observedFreshnessMetrics.modelRunAgeSeconds,
      maxAgeSeconds: observedFreshnessMetrics.maxRunAgeSeconds,
      timezoneCertainty:
        envelope.modelInitializationTimeUtc !== null ? 'UTC_EXACT' : 'MISSING',
    },
    provider: `${envelope.provider}:${actualModelId}`,
    stationOrGridRef: formatGridRef(envelope.returnedGridCoordinates, actualModelId),
    issuedAtUtc: envelope.modelInitializationTimeUtc,
    validFromUtc,
    validToUtc,
    // Exact instant-to-instant validated span [validFromUtc, validToUtc] in hours (F-04).
    horizonHours,
    observedRainfall: [],
    forecastRainfall,
    tempMeanC: envelope.coreSummary?.tempMeanC ?? null,
    tempMinC: envelope.coreSummary?.tempMinC ?? null,
    tempMaxC: envelope.coreSummary?.tempMaxC ?? null,
    humidityPct: envelope.coreSummary?.humidityPct ?? null,
    windSpeedKmh: envelope.coreSummary?.windSpeedKmh ?? null,
    // Invariant: Ra (extraterrestrial radiation) is astronomical only; NEVER substitute Rs.
    raMJm2Day: null,
    // Incoming solar radiation (Rs) kept strictly in rsMJm2Day slot.
    rsMJm2Day: envelope.coreSummary?.shortwaveRadiationSumMJm2 ?? null,
    // Invariant: provider ET0 stays audit-only in envelope; engine owns ET0 computation.
    etoMethod: 'NONE',
    cacheMetadata: {
      fetchedAtUtc: envelope.retrievalTimeUtc,
      expiresAtUtc: null,
      fromCache: input.fromCache ?? false,
      providerRequestId: envelope.providerRequestId,
    },
  };

  const validation = WeatherSnapshotSchema.safeParse(candidateSnapshot);
  if (!validation.success) {
    return {
      ok: false,
      reasons: validation.error.issues.map(
        (i) => `SNAPSHOT_SCHEMA_INVALID:${i.path.join('.')}:${i.message}`
      ),
      projectorVersion: PROJECTOR_VERSION,
    };
  }

  // Attach post-hoc projection linkage without modifying envelopeHash.
  const linkedEnvelope: WeatherIngestionEnvelope = {
    ...structuredClone(envelope),
    weatherSnapshotId: validation.data.id,
  };
  if (computeEnvelopeHash(linkedEnvelope) !== envelope.envelopeHash) {
    throw new Error('Invariant violated: linking weatherSnapshotId mutated envelopeHash.');
  }

  return {
    ok: true,
    snapshot: validation.data,
    linkedEnvelope,
    projectorVersion: PROJECTOR_VERSION,
    observedFreshnessMetrics,
  };
}
