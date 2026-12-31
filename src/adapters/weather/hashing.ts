/**
 * ARVUM Phase 1B-2 Increment 1 — Raw Byte & Canonical Weather Hashing
 *
 * Strictly separates:
 * 1. Raw response-body byte hashing (`sha256Bytes` over exact received Uint8Array
 *    bytes prior to JSON parsing, UTF-8 decoding, or canonicalization).
 * 2. Structured envelope/trace canonical hashing (`envelopeHash`, `traceHash`)
 *    reusing frozen Phase 1A RFC 8785 JCS (`canonicalizeJson`) + FIPS 180-4 SHA-256
 *    (`sha256Hex`).
 *
 * SECURITY DISCLAIMER:
 * SHA-256 hashing provides tamper-evident INTEGRITY only. It NEVER proves
 * provider authenticity or origin non-repudiation.
 */

import { canonicalizeJson, sha256Hex } from '../../contracts';
import type {
  ModelledSoilMoistureLayer,
  PrecipitationSeriesSummary,
  RecommendationEvaluationTrace,
  VariableAvailabilityEntry,
  WeatherIngestionEnvelope,
} from './contracts';
import {
  RecommendationEvaluationTraceBaseSchema,
  WeatherIngestionEnvelopeBaseSchema,
  validateEnvelopeCrossFieldRules,
  validateTraceCrossFieldRules,
} from './contracts';

// --- Pure-TS FIPS 180-4 SHA-256 over exact raw bytes (zero node:crypto) ---

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

/**
 * Exact FIPS 180-4 SHA-256 directly over raw bytes (no UTF-8 decoding).
 * Preserves byte-level fidelity even for arbitrary or malformed byte sequences.
 */
export function sha256Bytes(bytes: Uint8Array): string {
  if (!(bytes instanceof Uint8Array)) {
    throw new TypeError('sha256Bytes expects a Uint8Array.');
  }

  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

function compareUtf16(a: string, b: string): number {
  return a < b ? -1 : a > b ? 1 : 0;
}

/**
 * Sorts strings deterministically WITHOUT silently deduplicating them.
 * Duplicates are rejected explicitly by RecommendationEvaluationTraceSchema /
 * ObservedFreshnessMetricsSchema (F-15).
 */
function sortStringsPreservingDuplicates(items: readonly string[]): string[] {
  return [...items].sort(compareUtf16);
}

function clonePrecipSummary(
  summary: PrecipitationSeriesSummary | null
): Record<string, unknown> | null {
  if (summary === null) return null;
  return {
    unit: summary.unit,
    totalMmOrNull: summary.totalMmOrNull,
    windowFromUtc: summary.windowFromUtc,
    windowToUtc: summary.windowToUtc,
    slotCount: summary.slotCount,
    nonNullCount: summary.nonNullCount,
  };
}

function sortVariableAvailability(
  entries: readonly VariableAvailabilityEntry[]
): VariableAvailabilityEntry[] {
  return [...entries]
    .map((e) => ({
      variableName: e.variableName,
      presentCount: e.presentCount,
      totalCount: e.totalCount,
      firstValidUtc: e.firstValidUtc,
      lastValidUtc: e.lastValidUtc,
      isTruncated: e.isTruncated,
      isNativeToModel: e.isNativeToModel,
      isAliasedToLayer: e.isAliasedToLayer,
    }))
    .sort((a, b) => compareUtf16(a.variableName, b.variableName));
}

function sortSoilMoistureLayers(
  layers: readonly ModelledSoilMoistureLayer[]
): ModelledSoilMoistureLayer[] {
  return [...layers]
    .map((l) => ({
      classification: l.classification,
      layerName: l.layerName,
      depthTopCm: l.depthTopCm,
      depthBottomCm: l.depthBottomCm,
      unit: l.unit,
      schemeOwner: l.schemeOwner,
      isNativeToModel: l.isNativeToModel,
      isAliasedToLayer: l.isAliasedToLayer,
      presentCount: l.presentCount,
      totalCount: l.totalCount,
      valuesSummary: {
        firstValueM3M3: l.valuesSummary.firstValueM3M3,
        minValueM3M3: l.valuesSummary.minValueM3M3,
        maxValueM3M3: l.valuesSummary.maxValueM3M3,
        meanValueM3M3: l.valuesSummary.meanValueM3M3,
      },
    }))
    .sort((a, b) => compareUtf16(a.layerName, b.layerName));
}

function clonePlainStringRecord(record: Record<string, string>): Record<string, string> {
  const out: Record<string, string> = {};
  for (const key of Object.keys(record).sort(compareUtf16)) {
    out[key] = record[key];
  }
  return out;
}

export type WeatherEnvelopeHashInput = Omit<
  WeatherIngestionEnvelope,
  'id' | 'envelopeHash' | 'weatherSnapshotId' | 'createdAtUtc'
>;

/**
 * Approved WeatherIngestionEnvelope hash preimage builder.
 *
 * EXPLICITLY EXCLUDES:
 * - id (surrogate primary key)
 * - envelopeHash (self-hash, avoids circularity)
 * - weatherSnapshotId (post-hoc projection linkage FK)
 * - fallbackLineage.primaryEnvelopeId (surrogate FK; immutable primaryEnvelopeHash IS included)
 * - createdAtUtc (DB/repository write clock)
 */
export function buildEnvelopeHashPreimage(
  input: WeatherEnvelopeHashInput
): Record<string, unknown> {
  return {
    envelopeSchemaVersion: input.envelopeSchemaVersion,
    farmId: input.farmId,
    envelopePurpose: input.envelopePurpose,
    origin: input.origin,
    provider: input.provider,
    providerEndpoint: input.providerEndpoint,
    metaEndpoint: input.metaEndpoint,
    requestedModelId: input.requestedModelId,
    actualModelId: input.actualModelId,
    modelAttributionBasis: input.modelAttributionBasis,
    isMultiModelBlended: input.isMultiModelBlended,
    modelInitializationTimeUtc: input.modelInitializationTimeUtc,
    modelAvailabilityTimeUtc: input.modelAvailabilityTimeUtc,
    modelUpdateIntervalSeconds: input.modelUpdateIntervalSeconds,
    modelTemporalResolutionSeconds: input.modelTemporalResolutionSeconds,
    metaAvailabilityState: input.metaAvailabilityState,
    retrievalTimeUtc: input.retrievalTimeUtc,
    metaRetrievalTimeUtc: input.metaRetrievalTimeUtc,
    providerRequestId: input.providerRequestId,
    httpStatus: input.httpStatus,
    rawResponseHash: input.rawResponseHash,
    rawResponseByteLength: input.rawResponseByteLength,
    rawResponseContentType: input.rawResponseContentType,
    rawMetaResponseHash: input.rawMetaResponseHash,
    rawMetaResponseByteLength: input.rawMetaResponseByteLength,
    requestedCoordinates: {
      lat: input.requestedCoordinates.lat,
      lon: input.requestedCoordinates.lon,
    },
    returnedGridCoordinates:
      input.returnedGridCoordinates === null
        ? null
        : {
            lat: input.returnedGridCoordinates.lat,
            lon: input.returnedGridCoordinates.lon,
          },
    gridOffsetMeters: input.gridOffsetMeters,
    elevationM: input.elevationM,
    timezone: input.timezone,
    validFromUtc: input.validFromUtc,
    validToUtc: input.validToUtc,
    requestedHorizonHours: input.requestedHorizonHours,
    coreCoverageStartUtc: input.coreCoverageStartUtc,
    coreCoverageEndUtc: input.coreCoverageEndUtc,
    variableAvailability: sortVariableAvailability(input.variableAvailability),
    originalUnits: clonePlainStringRecord(input.originalUnits),
    coreSummary:
      input.coreSummary === null
        ? null
        : {
            tempMeanC: input.coreSummary.tempMeanC,
            tempMinC: input.coreSummary.tempMinC,
            tempMaxC: input.coreSummary.tempMaxC,
            humidityPct: input.coreSummary.humidityPct,
            windSpeedKmh: input.coreSummary.windSpeedKmh,
            shortwaveRadiationSumMJm2: input.coreSummary.shortwaveRadiationSumMJm2,
            windowFromUtc: input.coreSummary.windowFromUtc,
            windowToUtc: input.coreSummary.windowToUtc,
          },
    precipitationSummary: clonePrecipSummary(input.precipitationSummary),
    rainSummary: clonePrecipSummary(input.rainSummary),
    precipitation48hSummary: clonePrecipSummary(input.precipitation48hSummary),
    rain48hSummary: clonePrecipSummary(input.rain48hSummary),
    malformedValueCount: input.malformedValueCount,
    precipitationProbability:
      input.precipitationProbability === null
        ? null
        : {
            unit: input.precipitationProbability.unit,
            maxPct: input.precipitationProbability.maxPct,
            firstWindowPct: input.precipitationProbability.firstWindowPct,
            nonZeroCount: input.precipitationProbability.nonZeroCount,
            presentCount: input.precipitationProbability.presentCount,
            totalCount: input.precipitationProbability.totalCount,
            lastValidUtc: input.precipitationProbability.lastValidUtc,
            horizonMismatchHours: input.precipitationProbability.horizonMismatchHours,
            attributionStatus: input.precipitationProbability.attributionStatus,
          },
    providerEtoMmDay:
      input.providerEtoMmDay === null
        ? null
        : {
            valueMmDay: input.providerEtoMmDay.valueMmDay,
            methodLabel: input.providerEtoMmDay.methodLabel,
            unit: input.providerEtoMmDay.unit,
            sourceWindowFromUtc: input.providerEtoMmDay.sourceWindowFromUtc,
            sourceWindowToUtc: input.providerEtoMmDay.sourceWindowToUtc,
            nonNullCount: input.providerEtoMmDay.nonNullCount,
            slotCount: input.providerEtoMmDay.slotCount,
          },
    modelledSoilMoistureLayers: sortSoilMoistureLayers(
      input.modelledSoilMoistureLayers
    ),
    fallbackLineage: {
      isFallback: input.fallbackLineage.isFallback,
      primaryRequestedModelId: input.fallbackLineage.primaryRequestedModelId,
      // primaryEnvelopeId intentionally EXCLUDED (surrogate FK); primaryEnvelopeHash IS included.
      primaryEnvelopeHash: input.fallbackLineage.primaryEnvelopeHash,
      reasonCode: input.fallbackLineage.reasonCode,
      detail: input.fallbackLineage.detail,
    },
    failureReasonCode: input.failureReasonCode,
    licenceAndAttribution: {
      licenceId: input.licenceAndAttribution.licenceId,
      commercialUsePermitted: input.licenceAndAttribution.commercialUsePermitted,
      attributionText: input.licenceAndAttribution.attributionText,
      termsUrl: input.licenceAndAttribution.termsUrl,
    },
  };
}

/** Computes canonical RFC 8785 JCS SHA-256 hash of a WeatherIngestionEnvelope. */
export function computeEnvelopeHash(input: WeatherEnvelopeHashInput): string {
  const preimage = buildEnvelopeHashPreimage(input);
  return sha256Hex(canonicalizeJson(preimage));
}

export type TraceHashInput = Omit<
  RecommendationEvaluationTrace,
  'id' | 'traceHash' | 'weatherIngestionEnvelopeId' | 'recordedAtUtc'
>;

/**
 * Approved RecommendationEvaluationTrace hash preimage builder.
 *
 * EXPLICITLY EXCLUDES:
 * - id (surrogate primary key)
 * - traceHash (self-hash, avoids circularity)
 * - weatherIngestionEnvelopeId (surrogate FK; immutable weatherIngestionEnvelopeHash IS included)
 * - fallbackLineage.primaryEnvelopeId (surrogate FK; immutable primaryEnvelopeHash IS included)
 * - recordedAtUtc (DB/repository write clock)
 */
export function buildTraceHashPreimage(
  input: TraceHashInput
): Record<string, unknown> {
  return {
    traceSchemaVersion: input.traceSchemaVersion,
    farmId: input.farmId,
    recommendationId: input.recommendationId,
    weatherSnapshotId: input.weatherSnapshotId,
    weatherIngestionEnvelopeHash: input.weatherIngestionEnvelopeHash,
    actualModelId: input.actualModelId,
    modelInitializationTimeUtc: input.modelInitializationTimeUtc,
    modelAttributionBasis: input.modelAttributionBasis,
    projectorVersion: input.projectorVersion,
    appliedRainfallPolicyId: input.appliedRainfallPolicyId,
    rainfallPolicyVersion: input.rainfallPolicyVersion,
    rainfallPolicyParamsHash: input.rainfallPolicyParamsHash,
    observedRainfallSources: input.observedRainfallSources.map((w) => ({
      window: w.window,
      fromUtc: w.fromUtc,
      toUtc: w.toUtc,
      totalMm: w.totalMm,
      sourceMethod: w.sourceMethod,
    })),
    forecastRainfallSources: input.forecastRainfallSources.map((w) => ({
      window: w.window,
      fromUtc: w.fromUtc,
      toUtc: w.toUtc,
      totalMm: w.totalMm,
      sourceMethod: w.sourceMethod,
    })),
    fallbackLineage:
      input.fallbackLineage === null
        ? null
        : {
            isFallback: input.fallbackLineage.isFallback,
            primaryRequestedModelId: input.fallbackLineage.primaryRequestedModelId,
            primaryEnvelopeHash: input.fallbackLineage.primaryEnvelopeHash,
            reasonCode: input.fallbackLineage.reasonCode,
            detail: input.fallbackLineage.detail,
          },
    unresolvedPolicies: sortStringsPreservingDuplicates(input.unresolvedPolicies),
    freshnessPolicyVersion: input.freshnessPolicyVersion,
    observedFreshnessMetrics: {
      state: input.observedFreshnessMetrics.state,
      modelRunAgeSeconds: input.observedFreshnessMetrics.modelRunAgeSeconds,
      providerPublicationLagSeconds:
        input.observedFreshnessMetrics.providerPublicationLagSeconds,
      cacheFetchAgeSeconds: input.observedFreshnessMetrics.cacheFetchAgeSeconds,
      forecastCoverageState: input.observedFreshnessMetrics.forecastCoverageState,
      targetWindowStartUtc: input.observedFreshnessMetrics.targetWindowStartUtc,
      targetWindowEndUtc: input.observedFreshnessMetrics.targetWindowEndUtc,
      maxRunAgeSeconds: input.observedFreshnessMetrics.maxRunAgeSeconds,
      maxCacheAgeSeconds: input.observedFreshnessMetrics.maxCacheAgeSeconds,
      readingAgeSeconds: input.observedFreshnessMetrics.readingAgeSeconds,
      readingMaxAgeSeconds: input.observedFreshnessMetrics.readingMaxAgeSeconds,
      flags: sortStringsPreservingDuplicates(input.observedFreshnessMetrics.flags),
    },
    engineVersion: input.engineVersion,
    inputSnapshotHash: input.inputSnapshotHash,
  };
}

/** Computes canonical RFC 8785 JCS SHA-256 hash of a RecommendationEvaluationTrace. */
export function computeTraceHash(input: TraceHashInput): string {
  const preimage = buildTraceHashPreimage(input);
  return sha256Hex(canonicalizeJson(preimage));
}

/** Computes canonical RFC 8785 JCS SHA-256 hash of arbitrary plain JSON rainfall policy parameters. */
export function computeRainfallPolicyParamsHash(params: unknown): string {
  return sha256Hex(canonicalizeJson(params));
}

// --- Full Strict Schemas Binding Cross-Field Rules + Canonical Hashes ---

export const WeatherIngestionEnvelopeSchema =
  WeatherIngestionEnvelopeBaseSchema.superRefine((env, ctx) => {
    validateEnvelopeCrossFieldRules(env, ctx);
    try {
      const expectedHash = computeEnvelopeHash(env);
      if (env.envelopeHash !== expectedHash) {
        ctx.addIssue({
          code: 'custom',
          path: ['envelopeHash'],
          message: 'envelopeHash does not match canonical RFC 8785 SHA-256 of envelope preimage.',
        });
      }
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        path: ['envelopeHash'],
        message: `Failed to compute envelopeHash: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

export const RecommendationEvaluationTraceSchema =
  RecommendationEvaluationTraceBaseSchema.superRefine((trace, ctx) => {
    validateTraceCrossFieldRules(trace, ctx);
    try {
      const expectedHash = computeTraceHash(trace);
      if (trace.traceHash !== expectedHash) {
        ctx.addIssue({
          code: 'custom',
          path: ['traceHash'],
          message: 'traceHash does not match canonical RFC 8785 SHA-256 of trace preimage.',
        });
      }
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        path: ['traceHash'],
        message: `Failed to compute traceHash: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });
