/**
 * ARVUM Phase 1B-2 Increment 1 — Companion Weather Ingestion Contracts
 *
 * Strictly additive companion module under src/adapters/weather/.
 * Zero modifications to frozen Phase 1A (src/contracts/**), Stage 5A, or
 * Phase 1B-1 (src/adapters/*.ts).
 *
 * DESIGN INVARIANTS:
 * - Closed strict Zod schemas reject unknown keys and undefined values.
 * - Explicit null remains distinct from 0 across all numeric fields.
 * - Modelled soil moisture lives EXCLUSIVELY inside WeatherIngestionEnvelope
 *   and is never mapped to SensorReading or physical sensor provenance.
 * - Freshness keeps all 4 metrics distinct and leaves thresholds null (UNKNOWN)
 *   until formally approved; negative timestamp skew flags
 *   INVALID_FUTURE_TIMESTAMP instead of clamping to 0.
 * - Hash integrity detects tampering; it NEVER proves provider authenticity.
 */

import { z } from 'zod';
import {
  DataOriginSchema,
  NonEmptyStringSchema,
  RainfallWindowSchema,
  Sha256HexSchema,
  UtcIsoTimestampSchema,
  IanaTimezoneSchema,
  GeoCoordinatesSchema,
  parseStrictUtcMs,
} from '../../contracts';

export const ENVELOPE_SCHEMA_VERSION = '1.0.0' as const;
export const TRACE_SCHEMA_VERSION = '1.0.0' as const;
export const PROJECTOR_VERSION = '1.0.0-weather-v1' as const;

export const HASH_AUTHENTICITY_DISCLAIMER =
  'SHA-256 hashes verify byte and canonical-structure integrity after receipt; they do NOT prove provider authenticity or origin non-repudiation.' as const;

/** Canonical blended multi-model IDs that can NEVER be advisory-eligible. */
export const BLENDED_MODEL_IDS: ReadonlySet<string> = new Set(['best_match']);

/** Canonical model IDs restricted strictly to RESEARCH_ONLY (never ADVISORY_CANDIDATE). */
export const RESEARCH_ONLY_MODEL_IDS: ReadonlySet<string> = new Set([
  'best_match',
  'icon_global',
  'icon_seamless',
]);

/**
 * Strict non-trimming non-empty string schema for provider unit tokens (D-03).
 * Prevents Zod `.trim()` from mutating raw unit strings between
 * computeEnvelopeHash() and WeatherIngestionEnvelopeSchema.safeParse().
 */
export const RawUnitStringSchema = z
  .string()
  .refine((s) => s.trim().length > 0, 'Unit string must not be empty or whitespace-only.');

// --- Shared Companion Enums ---

export const EnvelopePurposeSchema = z.enum([
  'ADVISORY_CANDIDATE',
  'RESEARCH_ONLY',
  'FAILED_ATTEMPT',
]);
export type EnvelopePurpose = z.infer<typeof EnvelopePurposeSchema>;

export const ModelAttributionBasisSchema = z.enum([
  'EXPLICIT_RESPONSE_FIELD',
  'REQUEST_PLUS_META_CORROBORATED',
  'REQUEST_ONLY_UNCORROBORATED',
  'BLENDED_UNATTRIBUTED',
  'CONTRADICTORY',
  'UNAVAILABLE',
]);
export type ModelAttributionBasis = z.infer<typeof ModelAttributionBasisSchema>;

export const MetaAvailabilityStateSchema = z.enum([
  'FETCHED_AND_MATCHED',
  'NOT_FETCHED',
  'FETCH_FAILED',
  'SCHEMA_INVALID',
  'CONTRADICTORY',
]);
export type MetaAvailabilityState = z.infer<typeof MetaAvailabilityStateSchema>;

export const ForecastCoverageStateSchema = z.enum([
  'COVERAGE_FULL',
  'COVERAGE_PARTIAL',
  'COVERAGE_EXPIRED',
  'COVERAGE_UNKNOWN',
]);
export type ForecastCoverageState = z.infer<typeof ForecastCoverageStateSchema>;

export const FreshnessFlagSchema = z.enum([
  'INVALID_FUTURE_TIMESTAMP',
  'MODEL_INIT_MISSING',
  'MODEL_AVAILABILITY_MISSING',
  'CACHE_RETRIEVAL_MISSING',
  'CORE_COVERAGE_MISSING',
  'TARGET_WINDOW_MISSING',
  'WEATHER_FRESHNESS_MAX_AGE_UNSET',
  'READING_FRESHNESS_MAX_AGE_UNSET',
  'MODEL_RUN_AGE_EXCEEDED',
  'CACHE_FETCH_AGE_EXCEEDED',
  'COVERAGE_NOT_FULL',
]);
export type FreshnessFlag = z.infer<typeof FreshnessFlagSchema>;

export const PrecipitationProbabilityAttributionSchema = z.enum([
  'AUXILIARY_UNATTRIBUTED_SOURCE',
  'MODEL_NATIVE',
  'UNKNOWN',
]);
export type PrecipitationProbabilityAttribution = z.infer<
  typeof PrecipitationProbabilityAttributionSchema
>;

export const SoilLayerSchemeOwnerSchema = z.enum([
  'ECMWF',
  'GFS',
  'ICON',
  'UNKNOWN',
]);
export type SoilLayerSchemeOwner = z.infer<typeof SoilLayerSchemeOwnerSchema>;

// --- Envelope Sub-Schemas ---

export const VariableAvailabilityEntrySchema = z
  .object({
    variableName: NonEmptyStringSchema,
    presentCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
    firstValidUtc: UtcIsoTimestampSchema.nullable(),
    lastValidUtc: UtcIsoTimestampSchema.nullable(),
    isTruncated: z.boolean(),
    isNativeToModel: z.boolean(),
    isAliasedToLayer: NonEmptyStringSchema.nullable(),
  })
  .strict()
  .superRefine((entry, ctx) => {
    if (entry.presentCount > entry.totalCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['presentCount'],
        message: 'presentCount cannot exceed totalCount.',
      });
    }
    if (entry.presentCount === 0 && (entry.firstValidUtc !== null || entry.lastValidUtc !== null)) {
      ctx.addIssue({
        code: 'custom',
        path: ['firstValidUtc'],
        message: 'Empty variable (presentCount=0) must have null firstValidUtc and lastValidUtc.',
      });
    }
    if (entry.firstValidUtc !== null && entry.lastValidUtc !== null) {
      const firstMs = parseStrictUtcMs(entry.firstValidUtc);
      const lastMs = parseStrictUtcMs(entry.lastValidUtc);
      if (firstMs !== null && lastMs !== null && lastMs < firstMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['lastValidUtc'],
          message: 'lastValidUtc must be >= firstValidUtc.',
        });
      }
    }
  });
export type VariableAvailabilityEntry = z.infer<typeof VariableAvailabilityEntrySchema>;

export const PrecipitationSeriesSummarySchema = z
  .object({
    unit: RawUnitStringSchema,
    totalMmOrNull: z.number().finite().min(0).nullable(),
    windowFromUtc: UtcIsoTimestampSchema.nullable(),
    windowToUtc: UtcIsoTimestampSchema.nullable(),
    slotCount: z.number().int().min(0),
    nonNullCount: z.number().int().min(0),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (s.nonNullCount > s.slotCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['nonNullCount'],
        message: 'nonNullCount cannot exceed slotCount.',
      });
    }
    if (s.windowFromUtc !== null && s.windowToUtc !== null) {
      const fromMs = parseStrictUtcMs(s.windowFromUtc);
      const toMs = parseStrictUtcMs(s.windowToUtc);
      if (fromMs !== null && toMs !== null && toMs < fromMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['windowToUtc'],
          message: 'windowToUtc must be >= windowFromUtc.',
        });
      }
    }
  });
export type PrecipitationSeriesSummary = z.infer<typeof PrecipitationSeriesSummarySchema>;

export const PrecipitationProbabilitySummarySchema = z
  .object({
    unit: RawUnitStringSchema,
    maxPct: z.number().finite().min(0).max(100).nullable(),
    firstWindowPct: z.number().finite().min(0).max(100).nullable(),
    nonZeroCount: z.number().int().min(0),
    presentCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
    lastValidUtc: UtcIsoTimestampSchema.nullable(),
    horizonMismatchHours: z.number().finite().nullable(),
    attributionStatus: PrecipitationProbabilityAttributionSchema,
  })
  .strict()
  .superRefine((p, ctx) => {
    if (p.presentCount > p.totalCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['presentCount'],
        message: 'presentCount cannot exceed totalCount.',
      });
    }
    if (p.nonZeroCount > p.presentCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['nonZeroCount'],
        message: 'nonZeroCount cannot exceed presentCount.',
      });
    }
  });
export type PrecipitationProbabilitySummary = z.infer<
  typeof PrecipitationProbabilitySummarySchema
>;

export const ProviderEtoSummarySchema = z
  .object({
    valueMmDay: z.number().finite().min(0).nullable(),
    methodLabel: NonEmptyStringSchema,
    unit: RawUnitStringSchema,
    sourceWindowFromUtc: UtcIsoTimestampSchema.nullable(),
    sourceWindowToUtc: UtcIsoTimestampSchema.nullable(),
    nonNullCount: z.number().int().min(0),
    slotCount: z.number().int().min(0),
  })
  .strict()
  .superRefine((e, ctx) => {
    if (e.nonNullCount > e.slotCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['nonNullCount'],
        message: 'nonNullCount cannot exceed slotCount.',
      });
    }
    if (e.sourceWindowFromUtc !== null && e.sourceWindowToUtc !== null) {
      const fromMs = parseStrictUtcMs(e.sourceWindowFromUtc);
      const toMs = parseStrictUtcMs(e.sourceWindowToUtc);
      if (fromMs !== null && toMs !== null && toMs < fromMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['sourceWindowToUtc'],
          message: 'sourceWindowToUtc must be >= sourceWindowFromUtc.',
        });
      }
    }
  });
export type ProviderEtoSummary = z.infer<typeof ProviderEtoSummarySchema>;

export const ModelledSoilMoistureValuesSummarySchema = z
  .object({
    firstValueM3M3: z.number().finite().min(0).max(1).nullable(),
    minValueM3M3: z.number().finite().min(0).max(1).nullable(),
    maxValueM3M3: z.number().finite().min(0).max(1).nullable(),
    meanValueM3M3: z.number().finite().min(0).max(1).nullable(),
  })
  .strict();
export type ModelledSoilMoistureValuesSummary = z.infer<
  typeof ModelledSoilMoistureValuesSummarySchema
>;

export const ModelledSoilMoistureLayerSchema = z
  .object({
    /** Hard marker: modelled NWP output, NEVER a physical SensorReading. */
    classification: z.literal('MODELLED_NWP_ONLY'),
    layerName: NonEmptyStringSchema,
    depthTopCm: z.number().int().min(0),
    depthBottomCm: z.number().int().gt(0),
    unit: RawUnitStringSchema,
    schemeOwner: SoilLayerSchemeOwnerSchema,
    isNativeToModel: z.boolean(),
    isAliasedToLayer: NonEmptyStringSchema.nullable(),
    presentCount: z.number().int().min(0),
    totalCount: z.number().int().min(0),
    valuesSummary: ModelledSoilMoistureValuesSummarySchema,
  })
  .strict()
  .superRefine((layer, ctx) => {
    if (layer.depthBottomCm <= layer.depthTopCm) {
      ctx.addIssue({
        code: 'custom',
        path: ['depthBottomCm'],
        message: 'depthBottomCm must be strictly greater than depthTopCm.',
      });
    }
    if (layer.presentCount > layer.totalCount) {
      ctx.addIssue({
        code: 'custom',
        path: ['presentCount'],
        message: 'presentCount cannot exceed totalCount.',
      });
    }
  });
export type ModelledSoilMoistureLayer = z.infer<typeof ModelledSoilMoistureLayerSchema>;

export const CoreMeteorologicalSummarySchema = z
  .object({
    tempMeanC: z.number().finite().nullable(),
    tempMinC: z.number().finite().nullable(),
    tempMaxC: z.number().finite().nullable(),
    humidityPct: z.number().finite().min(0).max(100).nullable(),
    windSpeedKmh: z.number().finite().min(0).nullable(),
    shortwaveRadiationSumMJm2: z.number().finite().min(0).nullable(),
    windowFromUtc: UtcIsoTimestampSchema.nullable(),
    windowToUtc: UtcIsoTimestampSchema.nullable(),
  })
  .strict()
  .superRefine((c, ctx) => {
    if (c.tempMinC !== null && c.tempMaxC !== null && c.tempMinC > c.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMinC'],
        message: 'tempMinC must be <= tempMaxC.',
      });
    }
    if (c.tempMinC !== null && c.tempMeanC !== null && c.tempMeanC < c.tempMinC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be >= tempMinC.',
      });
    }
    if (c.tempMaxC !== null && c.tempMeanC !== null && c.tempMeanC > c.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be <= tempMaxC.',
      });
    }
    if (c.windowFromUtc !== null && c.windowToUtc !== null) {
      const fromMs = parseStrictUtcMs(c.windowFromUtc);
      const toMs = parseStrictUtcMs(c.windowToUtc);
      if (fromMs !== null && toMs !== null && toMs < fromMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['windowToUtc'],
          message: 'windowToUtc must be >= windowFromUtc.',
        });
      }
    }
  });
export type CoreMeteorologicalSummary = z.infer<typeof CoreMeteorologicalSummarySchema>;

export const FallbackLineageSchema = z
  .object({
    isFallback: z.boolean(),
    primaryRequestedModelId: NonEmptyStringSchema.nullable(),
    /** Surrogate FK excluded from envelopeHash / traceHash. */
    primaryEnvelopeId: NonEmptyStringSchema.nullable(),
    /** Immutable digest included in envelopeHash / traceHash. */
    primaryEnvelopeHash: Sha256HexSchema.nullable(),
    reasonCode: NonEmptyStringSchema.nullable(),
    detail: z.string().nullable(),
  })
  .strict()
  .superRefine((fb, ctx) => {
    if (fb.isFallback) {
      if (fb.primaryRequestedModelId === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['primaryRequestedModelId'],
          message: 'Fallback lineage requires primaryRequestedModelId when isFallback=true.',
        });
      }
      if (fb.reasonCode === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['reasonCode'],
          message: 'Fallback lineage requires reasonCode when isFallback=true.',
        });
      }
    } else {
      if (
        fb.primaryRequestedModelId !== null ||
        fb.primaryEnvelopeId !== null ||
        fb.primaryEnvelopeHash !== null ||
        fb.reasonCode !== null ||
        fb.detail !== null
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['isFallback'],
          message:
            'Non-fallback lineage must keep primary model, envelope, reason, and detail fields null.',
        });
      }
    }
  });
export type FallbackLineage = z.infer<typeof FallbackLineageSchema>;

export const LicenceAndAttributionSchema = z
  .object({
    licenceId: NonEmptyStringSchema,
    commercialUsePermitted: z.boolean(),
    attributionText: NonEmptyStringSchema,
    termsUrl: NonEmptyStringSchema,
  })
  .strict();
export type LicenceAndAttribution = z.infer<typeof LicenceAndAttributionSchema>;

export const ObservedFreshnessMetricsSchema = z
  .object({
    state: z.enum(['FRESH', 'STALE', 'UNKNOWN']),
    /** evaluatedAtUtc - modelInitializationTimeUtc (null if operand missing or negative skew). */
    modelRunAgeSeconds: z.number().finite().min(0).nullable(),
    /** modelAvailabilityTimeUtc - modelInitializationTimeUtc (constant per run; null if missing or negative skew). */
    providerPublicationLagSeconds: z.number().finite().min(0).nullable(),
    /** evaluatedAtUtc - retrievalTimeUtc (null if operand missing or negative skew). */
    cacheFetchAgeSeconds: z.number().finite().min(0).nullable(),
    forecastCoverageState: ForecastCoverageStateSchema,
    targetWindowStartUtc: UtcIsoTimestampSchema.nullable(),
    targetWindowEndUtc: UtcIsoTimestampSchema.nullable(),
    /** Policy thresholds remain null until formally approved. */
    maxRunAgeSeconds: z.number().finite().min(0).nullable(),
    maxCacheAgeSeconds: z.number().finite().min(0).nullable(),
    readingAgeSeconds: z.number().finite().min(0).nullable(),
    readingMaxAgeSeconds: z.number().finite().min(0).nullable(),
    flags: z.array(FreshnessFlagSchema),
  })
  .strict()
  .superRefine((m, ctx) => {
    const seenFlags = new Set<string>();
    m.flags.forEach((flag, idx) => {
      if (seenFlags.has(flag)) {
        ctx.addIssue({
          code: 'custom',
          path: ['flags', idx],
          message: `Duplicate freshness flag "${flag}" is not allowed.`,
        });
      }
      seenFlags.add(flag);
    });

    if (m.targetWindowStartUtc !== null && m.targetWindowEndUtc !== null) {
      const startMs = parseStrictUtcMs(m.targetWindowStartUtc);
      const endMs = parseStrictUtcMs(m.targetWindowEndUtc);
      if (startMs !== null && endMs !== null && endMs < startMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['targetWindowEndUtc'],
          message: 'targetWindowEndUtc must be >= targetWindowStartUtc.',
        });
      }
    }

    if (m.state === 'FRESH') {
      if (m.maxRunAgeSeconds === null || m.maxCacheAgeSeconds === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['state'],
          message: 'FRESH state requires non-null maxRunAgeSeconds and maxCacheAgeSeconds.',
        });
      }
      if (m.modelRunAgeSeconds === null || m.cacheFetchAgeSeconds === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['state'],
          message: 'FRESH state requires non-null modelRunAgeSeconds and cacheFetchAgeSeconds.',
        });
      }
      if (
        m.modelRunAgeSeconds !== null &&
        m.maxRunAgeSeconds !== null &&
        m.modelRunAgeSeconds > m.maxRunAgeSeconds
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['modelRunAgeSeconds'],
          message: 'FRESH state cannot have modelRunAgeSeconds > maxRunAgeSeconds.',
        });
      }
      if (
        m.cacheFetchAgeSeconds !== null &&
        m.maxCacheAgeSeconds !== null &&
        m.cacheFetchAgeSeconds > m.maxCacheAgeSeconds
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['cacheFetchAgeSeconds'],
          message: 'FRESH state cannot have cacheFetchAgeSeconds > maxCacheAgeSeconds.',
        });
      }
      if (m.forecastCoverageState !== 'COVERAGE_FULL') {
        ctx.addIssue({
          code: 'custom',
          path: ['forecastCoverageState'],
          message: 'FRESH state requires forecastCoverageState === COVERAGE_FULL.',
        });
      }
    }
  });
export type ObservedFreshnessMetrics = z.infer<typeof ObservedFreshnessMetricsSchema>;

// --- Main Companion Entity: WeatherIngestionEnvelope ---

export interface WeatherIngestionEnvelope {
  id: string;
  envelopeSchemaVersion: string;
  farmId: string;
  envelopePurpose: EnvelopePurpose;
  weatherSnapshotId: string | null;
  origin: 'REAL' | 'SIMULATED' | 'DEMO' | 'UNKNOWN';
  provider: string;
  providerEndpoint: string;
  metaEndpoint: string | null;
  requestedModelId: string;
  actualModelId: string | null;
  modelAttributionBasis: ModelAttributionBasis;
  isMultiModelBlended: boolean | null;
  modelInitializationTimeUtc: string | null;
  modelAvailabilityTimeUtc: string | null;
  modelUpdateIntervalSeconds: number | null;
  modelTemporalResolutionSeconds: number | null;
  metaAvailabilityState: MetaAvailabilityState;
  retrievalTimeUtc: string;
  metaRetrievalTimeUtc: string | null;
  providerRequestId: string | null;
  httpStatus: number | null;
  rawResponseHash: string | null;
  rawResponseByteLength: number | null;
  rawResponseContentType: string | null;
  rawMetaResponseHash: string | null;
  rawMetaResponseByteLength: number | null;
  requestedCoordinates: { lat: number; lon: number };
  returnedGridCoordinates: { lat: number; lon: number } | null;
  gridOffsetMeters: number | null;
  elevationM: number | null;
  timezone: string;
  validFromUtc: string | null;
  validToUtc: string | null;
  requestedHorizonHours: number;
  coreCoverageStartUtc: string | null;
  coreCoverageEndUtc: string | null;
  variableAvailability: VariableAvailabilityEntry[];
  originalUnits: Record<string, string>;
  coreSummary: CoreMeteorologicalSummary | null;
  precipitationSummary: PrecipitationSeriesSummary | null;
  rainSummary: PrecipitationSeriesSummary | null;
  /** Deterministic hash-bound 48h precipitation total for FORECAST_NEXT_48H projection & replay. */
  precipitation48hSummary: PrecipitationSeriesSummary | null;
  /** Deterministic hash-bound 48h rain total (kept distinct from precipitation). */
  rain48hSummary: PrecipitationSeriesSummary | null;
  /** Count of malformed non-numeric, non-null provider values encountered during parsing. */
  malformedValueCount: number;
  precipitationProbability: PrecipitationProbabilitySummary | null;
  providerEtoMmDay: ProviderEtoSummary | null;
  /** Strictly NWP-modelled outputs; NEVER mapped to SensorReading. */
  modelledSoilMoistureLayers: ModelledSoilMoistureLayer[];
  fallbackLineage: FallbackLineage;
  failureReasonCode: string | null;
  licenceAndAttribution: LicenceAndAttribution;
  /** RFC 8785 JCS SHA-256 over hash preimage (excludes id, envelopeHash, weatherSnapshotId, primaryEnvelopeId, createdAtUtc). */
  envelopeHash: string;
  createdAtUtc: string;
}

export const WeatherIngestionEnvelopeBaseSchema = z
  .object({
    id: NonEmptyStringSchema,
    envelopeSchemaVersion: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    envelopePurpose: EnvelopePurposeSchema,
    weatherSnapshotId: NonEmptyStringSchema.nullable(),
    origin: DataOriginSchema,
    provider: NonEmptyStringSchema,
    providerEndpoint: NonEmptyStringSchema,
    metaEndpoint: NonEmptyStringSchema.nullable(),
    requestedModelId: NonEmptyStringSchema,
    actualModelId: NonEmptyStringSchema.nullable(),
    modelAttributionBasis: ModelAttributionBasisSchema,
    isMultiModelBlended: z.boolean().nullable(),
    modelInitializationTimeUtc: UtcIsoTimestampSchema.nullable(),
    modelAvailabilityTimeUtc: UtcIsoTimestampSchema.nullable(),
    modelUpdateIntervalSeconds: z.number().int().positive().nullable(),
    modelTemporalResolutionSeconds: z.number().int().positive().nullable(),
    metaAvailabilityState: MetaAvailabilityStateSchema,
    retrievalTimeUtc: UtcIsoTimestampSchema,
    metaRetrievalTimeUtc: UtcIsoTimestampSchema.nullable(),
    providerRequestId: NonEmptyStringSchema.nullable(),
    httpStatus: z.number().int().min(100).max(599).nullable(),
    rawResponseHash: Sha256HexSchema.nullable(),
    rawResponseByteLength: z.number().int().min(0).nullable(),
    rawResponseContentType: NonEmptyStringSchema.nullable(),
    rawMetaResponseHash: Sha256HexSchema.nullable(),
    rawMetaResponseByteLength: z.number().int().min(0).nullable(),
    requestedCoordinates: GeoCoordinatesSchema,
    returnedGridCoordinates: GeoCoordinatesSchema.nullable(),
    gridOffsetMeters: z.number().finite().min(0).nullable(),
    elevationM: z.number().finite().nullable(),
    timezone: IanaTimezoneSchema,
    validFromUtc: UtcIsoTimestampSchema.nullable(),
    validToUtc: UtcIsoTimestampSchema.nullable(),
    requestedHorizonHours: z.number().finite().min(0),
    coreCoverageStartUtc: UtcIsoTimestampSchema.nullable(),
    coreCoverageEndUtc: UtcIsoTimestampSchema.nullable(),
    variableAvailability: z.array(VariableAvailabilityEntrySchema),
    originalUnits: z.record(z.string(), z.string()),
    coreSummary: CoreMeteorologicalSummarySchema.nullable(),
    precipitationSummary: PrecipitationSeriesSummarySchema.nullable(),
    rainSummary: PrecipitationSeriesSummarySchema.nullable(),
    precipitation48hSummary: PrecipitationSeriesSummarySchema.nullable(),
    rain48hSummary: PrecipitationSeriesSummarySchema.nullable(),
    malformedValueCount: z.number().int().min(0),
    precipitationProbability: PrecipitationProbabilitySummarySchema.nullable(),
    providerEtoMmDay: ProviderEtoSummarySchema.nullable(),
    modelledSoilMoistureLayers: z.array(ModelledSoilMoistureLayerSchema),
    fallbackLineage: FallbackLineageSchema,
    failureReasonCode: NonEmptyStringSchema.nullable(),
    licenceAndAttribution: LicenceAndAttributionSchema,
    envelopeHash: Sha256HexSchema,
    createdAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export function validateEnvelopeCrossFieldRules(
  env: WeatherIngestionEnvelope,
  ctx: z.RefinementCtx
): void {
  if ((env.rawResponseHash === null) !== (env.rawResponseByteLength === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['rawResponseHash'],
      message: 'rawResponseHash and rawResponseByteLength must both be set or both be null.',
    });
  }
  if ((env.rawMetaResponseHash === null) !== (env.rawMetaResponseByteLength === null)) {
    ctx.addIssue({
      code: 'custom',
      path: ['rawMetaResponseHash'],
      message: 'rawMetaResponseHash and rawMetaResponseByteLength must both be set or both be null.',
    });
  }
  if (env.envelopePurpose !== 'ADVISORY_CANDIDATE' && env.weatherSnapshotId !== null) {
    ctx.addIssue({
      code: 'custom',
      path: ['weatherSnapshotId'],
      message: `envelopePurpose=${env.envelopePurpose} cannot link to an advisory weatherSnapshotId.`,
    });
  }

  // Canonical blended & research-only model restrictions (F-01, F-09).
  if (
    BLENDED_MODEL_IDS.has(env.requestedModelId) ||
    (env.actualModelId !== null && BLENDED_MODEL_IDS.has(env.actualModelId))
  ) {
    if (env.envelopePurpose === 'ADVISORY_CANDIDATE') {
      ctx.addIssue({
        code: 'custom',
        path: ['envelopePurpose'],
        message: `Blended model "${env.requestedModelId}" cannot carry envelopePurpose=ADVISORY_CANDIDATE.`,
      });
    }
    if (env.isMultiModelBlended !== true) {
      ctx.addIssue({
        code: 'custom',
        path: ['isMultiModelBlended'],
        message: `Blended model "${env.requestedModelId}" requires isMultiModelBlended === true.`,
      });
    }
    if (env.actualModelId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['actualModelId'],
        message: `Blended model "${env.requestedModelId}" requires actualModelId === null.`,
      });
    }
    if (
      env.envelopePurpose !== 'FAILED_ATTEMPT' &&
      env.modelAttributionBasis !== 'BLENDED_UNATTRIBUTED'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['modelAttributionBasis'],
        message: `Blended model "${env.requestedModelId}" requires modelAttributionBasis=BLENDED_UNATTRIBUTED.`,
      });
    }
  }
  if (
    RESEARCH_ONLY_MODEL_IDS.has(env.requestedModelId) ||
    (env.actualModelId !== null && RESEARCH_ONLY_MODEL_IDS.has(env.actualModelId))
  ) {
    if (env.envelopePurpose === 'ADVISORY_CANDIDATE') {
      ctx.addIssue({
        code: 'custom',
        path: ['envelopePurpose'],
        message: `Research-only model "${env.requestedModelId}" cannot carry envelopePurpose=ADVISORY_CANDIDATE.`,
      });
    }
  }

  if (env.isMultiModelBlended === true) {
    if (env.actualModelId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['actualModelId'],
        message: 'Blended multi-model responses must set actualModelId === null.',
      });
    }
    if (env.weatherSnapshotId !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['weatherSnapshotId'],
        message: 'Blended multi-model responses cannot link to an advisory weatherSnapshotId.',
      });
    }
  }
  if (
    (env.modelAttributionBasis === 'BLENDED_UNATTRIBUTED' ||
      env.modelAttributionBasis === 'REQUEST_ONLY_UNCORROBORATED' ||
      env.modelAttributionBasis === 'CONTRADICTORY' ||
      env.modelAttributionBasis === 'UNAVAILABLE') &&
    env.actualModelId !== null
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['actualModelId'],
      message: `modelAttributionBasis=${env.modelAttributionBasis} requires actualModelId === null.`,
    });
  }
  if (
    (env.modelAttributionBasis === 'EXPLICIT_RESPONSE_FIELD' ||
      env.modelAttributionBasis === 'REQUEST_PLUS_META_CORROBORATED') &&
    env.actualModelId === null
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['actualModelId'],
      message: `modelAttributionBasis=${env.modelAttributionBasis} requires a non-null actualModelId.`,
    });
  }

  if (
    env.envelopePurpose === 'ADVISORY_CANDIDATE' &&
    env.actualModelId !== null &&
    env.actualModelId !== env.requestedModelId
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['actualModelId'],
      message: `ADVISORY_CANDIDATE requires actualModelId (${env.actualModelId}) to match requestedModelId (${env.requestedModelId}).`,
    });
  }

  // metaAvailabilityState coherence (F-09, N-03).
  if (
    env.modelAttributionBasis === 'REQUEST_PLUS_META_CORROBORATED' &&
    env.metaAvailabilityState !== 'FETCHED_AND_MATCHED'
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['metaAvailabilityState'],
      message: `modelAttributionBasis=REQUEST_PLUS_META_CORROBORATED requires metaAvailabilityState=FETCHED_AND_MATCHED (got ${env.metaAvailabilityState}).`,
    });
  }
  if (env.metaAvailabilityState === 'FETCHED_AND_MATCHED') {
    if (env.rawMetaResponseHash === null || env.rawMetaResponseByteLength === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['rawMetaResponseHash'],
        message:
          'metaAvailabilityState=FETCHED_AND_MATCHED requires non-null rawMetaResponseHash and rawMetaResponseByteLength.',
      });
    }
    if (env.modelInitializationTimeUtc === null || env.modelAvailabilityTimeUtc === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['modelInitializationTimeUtc'],
        message:
          'metaAvailabilityState=FETCHED_AND_MATCHED requires non-null modelInitializationTimeUtc and modelAvailabilityTimeUtc.',
      });
    }
    if (env.metaEndpoint === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['metaEndpoint'],
        message: 'metaAvailabilityState=FETCHED_AND_MATCHED requires a non-null metaEndpoint.',
      });
    }
  }

  // Reject duplicate variableAvailability and modelledSoilMoistureLayers entries (N-07).
  const seenVariables = new Set<string>();
  env.variableAvailability.forEach((entry, idx) => {
    if (seenVariables.has(entry.variableName)) {
      ctx.addIssue({
        code: 'custom',
        path: ['variableAvailability', idx, 'variableName'],
        message: `Duplicate variableAvailability entry "${entry.variableName}" is not allowed.`,
      });
    }
    seenVariables.add(entry.variableName);
  });
  const seenSoilLayers = new Set<string>();
  env.modelledSoilMoistureLayers.forEach((layer, idx) => {
    if (seenSoilLayers.has(layer.layerName)) {
      ctx.addIssue({
        code: 'custom',
        path: ['modelledSoilMoistureLayers', idx, 'layerName'],
        message: `Duplicate modelledSoilMoistureLayers entry "${layer.layerName}" is not allowed.`,
      });
    }
    seenSoilLayers.add(layer.layerName);
  });

  // Timestamp ordering invariants (F-09).
  if (env.modelInitializationTimeUtc !== null && env.modelAvailabilityTimeUtc !== null) {
    const initMs = parseStrictUtcMs(env.modelInitializationTimeUtc);
    const availMs = parseStrictUtcMs(env.modelAvailabilityTimeUtc);
    if (initMs !== null && availMs !== null && availMs < initMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['modelAvailabilityTimeUtc'],
        message: 'modelAvailabilityTimeUtc must be >= modelInitializationTimeUtc.',
      });
    }
  }
  if (env.modelInitializationTimeUtc !== null) {
    const initMs = parseStrictUtcMs(env.modelInitializationTimeUtc);
    const fetchMs = parseStrictUtcMs(env.retrievalTimeUtc);
    if (initMs !== null && fetchMs !== null && fetchMs < initMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['retrievalTimeUtc'],
        message: 'retrievalTimeUtc must be >= modelInitializationTimeUtc.',
      });
    }
  }
  if (env.validFromUtc !== null && env.validToUtc !== null) {
    const fromMs = parseStrictUtcMs(env.validFromUtc);
    const toMs = parseStrictUtcMs(env.validToUtc);
    if (fromMs !== null && toMs !== null && toMs < fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['validToUtc'],
        message: 'validToUtc must be >= validFromUtc.',
      });
    }
  }
  if (env.coreCoverageStartUtc !== null && env.coreCoverageEndUtc !== null) {
    const fromMs = parseStrictUtcMs(env.coreCoverageStartUtc);
    const toMs = parseStrictUtcMs(env.coreCoverageEndUtc);
    if (fromMs !== null && toMs !== null && toMs < fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['coreCoverageEndUtc'],
        message: 'coreCoverageEndUtc must be >= coreCoverageStartUtc.',
      });
    }
  }
  if (env.envelopePurpose === 'FAILED_ATTEMPT' && env.failureReasonCode === null) {
    ctx.addIssue({
      code: 'custom',
      path: ['failureReasonCode'],
      message: 'FAILED_ATTEMPT envelopes must record a non-null failureReasonCode.',
    });
  }
}

// --- Companion Audit Entity: RecommendationEvaluationTrace ---

export interface RecommendationEvaluationTrace {
  id: string;
  traceSchemaVersion: string;
  farmId: string;
  recommendationId: string;
  weatherSnapshotId: string | null;
  /** Surrogate FK excluded from traceHash. */
  weatherIngestionEnvelopeId: string | null;
  /** Immutable digest link included in traceHash. */
  weatherIngestionEnvelopeHash: string | null;
  actualModelId: string | null;
  modelInitializationTimeUtc: string | null;
  modelAttributionBasis: ModelAttributionBasis | null;
  projectorVersion: string | null;
  appliedRainfallPolicyId: string | null;
  rainfallPolicyVersion: string | null;
  rainfallPolicyParamsHash: string | null;
  observedRainfallSources: Array<{
    window: 'OBSERVED_TRAILING_24H' | 'OBSERVED_TRAILING_72H' | 'FORECAST_NEXT_24H' | 'FORECAST_NEXT_48H' | 'HISTORICAL_DAILY';
    fromUtc: string;
    toUtc: string;
    totalMm: number | null;
    sourceMethod: 'GAUGE' | 'GRIDDED_MODEL' | 'SIMULATED_PRESET' | 'MISSING';
  }>;
  forecastRainfallSources: Array<{
    window: 'OBSERVED_TRAILING_24H' | 'OBSERVED_TRAILING_72H' | 'FORECAST_NEXT_24H' | 'FORECAST_NEXT_48H' | 'HISTORICAL_DAILY';
    fromUtc: string;
    toUtc: string;
    totalMm: number | null;
    sourceMethod: 'GAUGE' | 'GRIDDED_MODEL' | 'SIMULATED_PRESET' | 'MISSING';
  }>;
  fallbackLineage: FallbackLineage | null;
  unresolvedPolicies: string[];
  freshnessPolicyVersion: string | null;
  observedFreshnessMetrics: ObservedFreshnessMetrics;
  engineVersion: string;
  inputSnapshotHash: string;
  /** RFC 8785 JCS SHA-256 over trace preimage (excludes id, weatherIngestionEnvelopeId, primaryEnvelopeId, traceHash, recordedAtUtc). */
  traceHash: string;
  recordedAtUtc: string;
}

const OBSERVED_WINDOWS = new Set([
  'OBSERVED_TRAILING_24H',
  'OBSERVED_TRAILING_72H',
  'HISTORICAL_DAILY',
]);
const FORECAST_WINDOWS = new Set(['FORECAST_NEXT_24H', 'FORECAST_NEXT_48H']);

export const RecommendationEvaluationTraceBaseSchema = z
  .object({
    id: NonEmptyStringSchema,
    traceSchemaVersion: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    recommendationId: NonEmptyStringSchema,
    weatherSnapshotId: NonEmptyStringSchema.nullable(),
    weatherIngestionEnvelopeId: NonEmptyStringSchema.nullable(),
    weatherIngestionEnvelopeHash: Sha256HexSchema.nullable(),
    actualModelId: NonEmptyStringSchema.nullable(),
    modelInitializationTimeUtc: UtcIsoTimestampSchema.nullable(),
    modelAttributionBasis: ModelAttributionBasisSchema.nullable(),
    projectorVersion: NonEmptyStringSchema.nullable(),
    appliedRainfallPolicyId: NonEmptyStringSchema.nullable(),
    rainfallPolicyVersion: NonEmptyStringSchema.nullable(),
    rainfallPolicyParamsHash: Sha256HexSchema.nullable(),
    observedRainfallSources: z.array(RainfallWindowSchema),
    forecastRainfallSources: z.array(RainfallWindowSchema),
    fallbackLineage: FallbackLineageSchema.nullable(),
    unresolvedPolicies: z.array(NonEmptyStringSchema),
    freshnessPolicyVersion: NonEmptyStringSchema.nullable(),
    observedFreshnessMetrics: ObservedFreshnessMetricsSchema,
    engineVersion: NonEmptyStringSchema,
    inputSnapshotHash: Sha256HexSchema,
    traceHash: Sha256HexSchema,
    recordedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export function validateTraceCrossFieldRules(
  trace: RecommendationEvaluationTrace,
  ctx: z.RefinementCtx
): void {
  if (
    (trace.weatherIngestionEnvelopeId === null) !==
    (trace.weatherIngestionEnvelopeHash === null)
  ) {
    ctx.addIssue({
      code: 'custom',
      path: ['weatherIngestionEnvelopeHash'],
      message:
        'weatherIngestionEnvelopeId and weatherIngestionEnvelopeHash must both be set or both be null.',
    });
  }
  if (trace.appliedRainfallPolicyId !== null) {
    if (trace.rainfallPolicyVersion === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['rainfallPolicyVersion'],
        message: 'appliedRainfallPolicyId requires rainfallPolicyVersion.',
      });
    }
    if (trace.rainfallPolicyParamsHash === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['rainfallPolicyParamsHash'],
        message: 'appliedRainfallPolicyId requires rainfallPolicyParamsHash.',
      });
    }
  }

  // Reject duplicate unresolvedPolicies entries (F-15).
  const seenPolicies = new Set<string>();
  trace.unresolvedPolicies.forEach((policy, i) => {
    if (seenPolicies.has(policy)) {
      ctx.addIssue({
        code: 'custom',
        path: ['unresolvedPolicies', i],
        message: `Duplicate unresolvedPolicies entry "${policy}" is not allowed.`,
      });
    }
    seenPolicies.add(policy);
  });

  // Reject invalid bucket placement and duplicate window entries (F-09).
  const seenObservedKeys = new Set<string>();
  trace.observedRainfallSources.forEach((win, i) => {
    if (!OBSERVED_WINDOWS.has(win.window)) {
      ctx.addIssue({
        code: 'custom',
        path: ['observedRainfallSources', i, 'window'],
        message: `Window ${win.window} is not valid in observedRainfallSources.`,
      });
    }
    const key =
      win.window === 'HISTORICAL_DAILY'
        ? `${win.window}\0${win.fromUtc}\0${win.toUtc}`
        : win.window;
    if (seenObservedKeys.has(key)) {
      ctx.addIssue({
        code: 'custom',
        path: ['observedRainfallSources', i],
        message: `Duplicate observedRainfallSources entry for window "${win.window}".`,
      });
    }
    seenObservedKeys.add(key);
  });

  const seenForecastWindows = new Set<string>();
  trace.forecastRainfallSources.forEach((win, i) => {
    if (!FORECAST_WINDOWS.has(win.window)) {
      ctx.addIssue({
        code: 'custom',
        path: ['forecastRainfallSources', i, 'window'],
        message: `Window ${win.window} is not valid in forecastRainfallSources.`,
      });
    }
    if (seenForecastWindows.has(win.window)) {
      ctx.addIssue({
        code: 'custom',
        path: ['forecastRainfallSources', i],
        message: `Duplicate forecastRainfallSources entry for window "${win.window}".`,
      });
    }
    seenForecastWindows.add(win.window);
  });
}

// --- Freshness Policy & Pure 4-Metric Calculator ---

export interface FreshnessPolicyConfig {
  readonly policyVersion: string | null;
  readonly maxRunAgeSeconds: number | null;
  readonly maxCacheAgeSeconds: number | null;
}

export const UNRESOLVED_FRESHNESS_POLICY: FreshnessPolicyConfig = Object.freeze({
  policyVersion: null,
  maxRunAgeSeconds: null,
  maxCacheAgeSeconds: null,
});

function computeDeltaSeconds(params: {
  laterUtc: string | null;
  earlierUtc: string | null;
  missingFlag: FreshnessFlag;
  flags: FreshnessFlag[];
}): { seconds: number | null; skewed: boolean } {
  if (params.laterUtc === null || params.earlierUtc === null) {
    params.flags.push(params.missingFlag);
    return { seconds: null, skewed: false };
  }
  const laterMs = parseStrictUtcMs(params.laterUtc);
  const earlierMs = parseStrictUtcMs(params.earlierUtc);
  if (laterMs === null || earlierMs === null) {
    params.flags.push(params.missingFlag);
    return { seconds: null, skewed: false };
  }
  const diffSeconds = (laterMs - earlierMs) / 1000;
  if (diffSeconds < 0) {
    params.flags.push('INVALID_FUTURE_TIMESTAMP');
    return { seconds: null, skewed: true };
  }
  return { seconds: diffSeconds, skewed: false };
}

/**
 * Pure 4-metric freshness calculator.
 * - Never invents thresholds (maxRunAgeSeconds / maxCacheAgeSeconds default to null).
 * - Never clamps negative clock skew to 0 (sets null + INVALID_FUTURE_TIMESTAMP).
 * - Keeps freshness state UNKNOWN while any required threshold is unset.
 * - Rejects reversed coverage/target windows without claiming COVERAGE_FULL.
 */
export function computeForecastFreshnessMetrics(params: {
  evaluatedAtUtc: string;
  modelInitializationTimeUtc: string | null;
  modelAvailabilityTimeUtc: string | null;
  retrievalTimeUtc: string | null;
  coreCoverageStartUtc: string | null;
  coreCoverageEndUtc: string | null;
  targetWindowStartUtc: string | null;
  targetWindowEndUtc: string | null;
  policy?: FreshnessPolicyConfig;
  readingAgeSeconds?: number | null;
  readingMaxAgeSeconds?: number | null;
}): ObservedFreshnessMetrics {
  const policy = params.policy ?? UNRESOLVED_FRESHNESS_POLICY;
  const flags: FreshnessFlag[] = [];

  const runAge = computeDeltaSeconds({
    laterUtc: params.evaluatedAtUtc,
    earlierUtc: params.modelInitializationTimeUtc,
    missingFlag: 'MODEL_INIT_MISSING',
    flags,
  });

  const pubLag = computeDeltaSeconds({
    laterUtc: params.modelAvailabilityTimeUtc,
    earlierUtc: params.modelInitializationTimeUtc,
    missingFlag: 'MODEL_AVAILABILITY_MISSING',
    flags,
  });

  const cacheAge = computeDeltaSeconds({
    laterUtc: params.evaluatedAtUtc,
    earlierUtc: params.retrievalTimeUtc,
    missingFlag: 'CACHE_RETRIEVAL_MISSING',
    flags,
  });

  let forecastCoverageState: ForecastCoverageState = 'COVERAGE_UNKNOWN';
  let windowOrderInvalid = false;
  if (params.coreCoverageStartUtc === null || params.coreCoverageEndUtc === null) {
    flags.push('CORE_COVERAGE_MISSING');
  } else if (params.targetWindowStartUtc === null || params.targetWindowEndUtc === null) {
    flags.push('TARGET_WINDOW_MISSING');
  } else {
    const covStart = parseStrictUtcMs(params.coreCoverageStartUtc);
    const covEnd = parseStrictUtcMs(params.coreCoverageEndUtc);
    const tgtStart = parseStrictUtcMs(params.targetWindowStartUtc);
    const tgtEnd = parseStrictUtcMs(params.targetWindowEndUtc);
    if (covStart === null || covEnd === null || tgtStart === null || tgtEnd === null) {
      flags.push('CORE_COVERAGE_MISSING');
    } else if (covEnd < covStart || tgtEnd < tgtStart) {
      windowOrderInvalid = true;
      forecastCoverageState = 'COVERAGE_UNKNOWN';
      flags.push('INVALID_FUTURE_TIMESTAMP');
    } else if (covEnd < tgtStart) {
      forecastCoverageState = 'COVERAGE_EXPIRED';
    } else if (covStart <= tgtStart && covEnd >= tgtEnd) {
      forecastCoverageState = 'COVERAGE_FULL';
    } else {
      forecastCoverageState = 'COVERAGE_PARTIAL';
    }
  }

  const maxRun = policy.maxRunAgeSeconds;
  const maxCache = policy.maxCacheAgeSeconds;
  if (maxRun === null || maxCache === null) {
    flags.push('WEATHER_FRESHNESS_MAX_AGE_UNSET');
  }
  const readingMaxAge = params.readingMaxAgeSeconds ?? null;
  if (readingMaxAge === null) {
    flags.push('READING_FRESHNESS_MAX_AGE_UNSET');
  }

  const anySkew = runAge.skewed || pubLag.skewed || cacheAge.skewed || windowOrderInvalid;
  let state: 'FRESH' | 'STALE' | 'UNKNOWN' = 'UNKNOWN';

  if (anySkew || maxRun === null || maxCache === null) {
    state = 'UNKNOWN';
  } else {
    const runExceeded = runAge.seconds !== null && runAge.seconds > maxRun;
    const cacheExceeded = cacheAge.seconds !== null && cacheAge.seconds > maxCache;
    const coverageBad =
      forecastCoverageState === 'COVERAGE_EXPIRED' ||
      forecastCoverageState === 'COVERAGE_PARTIAL';

    if (runExceeded) flags.push('MODEL_RUN_AGE_EXCEEDED');
    if (cacheExceeded) flags.push('CACHE_FETCH_AGE_EXCEEDED');
    if (coverageBad) flags.push('COVERAGE_NOT_FULL');

    if (runExceeded || cacheExceeded || coverageBad) {
      state = 'STALE';
    } else if (
      runAge.seconds !== null &&
      cacheAge.seconds !== null &&
      forecastCoverageState === 'COVERAGE_FULL'
    ) {
      state = 'FRESH';
    } else {
      state = 'UNKNOWN';
    }
  }

  return {
    state,
    modelRunAgeSeconds: runAge.seconds,
    providerPublicationLagSeconds: pubLag.seconds,
    cacheFetchAgeSeconds: cacheAge.seconds,
    forecastCoverageState,
    targetWindowStartUtc: params.targetWindowStartUtc,
    targetWindowEndUtc: params.targetWindowEndUtc,
    maxRunAgeSeconds: maxRun,
    maxCacheAgeSeconds: maxCache,
    readingAgeSeconds: params.readingAgeSeconds ?? null,
    readingMaxAgeSeconds: readingMaxAge,
    flags: Array.from(new Set(flags)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0)),
  };
}
