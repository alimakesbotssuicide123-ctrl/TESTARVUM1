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
import { computeEnvelopeHash } from './hashing';
import { isModelAdvisoryEligible } from './openMeteoParser';

export interface ProjectEnvelopeInput {
  envelope: WeatherIngestionEnvelope;
  snapshotId: string;
  evaluatedAtUtc: string;
  freshnessPolicy?: FreshnessPolicyConfig;
  forecastRainfallSourceMethod?: RainfallSourceMethod;
  /** Optional explicit 48h forecast precipitation total (mm or null). */
  forecastNext48h?: {
    fromUtc: string;
    toUtc: string;
    totalMm: number | null;
  } | null;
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

/**
 * Deterministically projects an advisory-eligible WeatherIngestionEnvelope
 * into a frozen WeatherSnapshot v1 validated against WeatherSnapshotSchema.
 */
export function projectEnvelopeToWeatherSnapshot(
  input: ProjectEnvelopeInput
): ProjectEnvelopeResult {
  const { envelope } = input;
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
  if (envelope.actualModelId === null) {
    reasons.push('ACTUAL_MODEL_ID_MISSING');
  } else if (!isModelAdvisoryEligible(envelope.actualModelId)) {
    reasons.push(`MODEL_${envelope.actualModelId}_NOT_ADVISORY_ELIGIBLE`);
  }
  if (
    envelope.modelAttributionBasis !== 'EXPLICIT_RESPONSE_FIELD' &&
    envelope.modelAttributionBasis !== 'REQUEST_PLUS_META_CORROBORATED'
  ) {
    reasons.push(`ATTRIBUTION_BASIS_${envelope.modelAttributionBasis}_NOT_PROJECTABLE`);
  }

  const rainfallSourceMethod: RainfallSourceMethod =
    input.forecastRainfallSourceMethod ?? 'GRIDDED_MODEL';

  if (envelope.origin === 'REAL' && rainfallSourceMethod === 'SIMULATED_PRESET') {
    reasons.push('REAL_ORIGIN_CANNOT_USE_SIMULATED_PRESET_RAINFALL');
  }

  if (envelope.validFromUtc === null || envelope.validToUtc === null) {
    reasons.push('ENVELOPE_MISSING_VALID_WINDOW');
  }

  const expectedEnvelopeHash = computeEnvelopeHash(envelope);
  if (envelope.envelopeHash !== expectedEnvelopeHash) {
    reasons.push('ENVELOPE_HASH_MISMATCH');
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

  // Build forecastRainfall[] strictly preserving null vs 0; never mix with observedRainfall[].
  const forecastRainfall: RainfallWindow[] = [];
  const primaryPrecip = envelope.precipitationSummary ?? envelope.rainSummary;
  if (
    primaryPrecip !== null &&
    primaryPrecip.windowFromUtc !== null &&
    primaryPrecip.windowToUtc !== null
  ) {
    forecastRainfall.push({
      window: 'FORECAST_NEXT_24H',
      fromUtc: primaryPrecip.windowFromUtc,
      toUtc: primaryPrecip.windowToUtc,
      totalMm: primaryPrecip.totalMmOrNull,
      sourceMethod: rainfallSourceMethod,
    });
  }
  if (input.forecastNext48h) {
    forecastRainfall.push({
      window: 'FORECAST_NEXT_48H',
      fromUtc: input.forecastNext48h.fromUtc,
      toUtc: input.forecastNext48h.toUtc,
      totalMm: input.forecastNext48h.totalMm,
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
    horizonHours: envelope.requestedHorizonHours,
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
