/**
 * ARVUM Phase 1B-2 Increment 1 — Companion Evaluation Trace Builder
 *
 * Builds an immutable, RFC 8785 hash-bound RecommendationEvaluationTrace from
 * a read-only Phase 1B-1 BridgeEvaluationOutput WITHOUT modifying engineBridge.ts.
 */

import type { WeatherSnapshot } from '../../contracts';
import type { BridgeEvaluationOutput } from '../engineBridge';
import {
  PROJECTOR_VERSION,
  TRACE_SCHEMA_VERSION,
  UNRESOLVED_FRESHNESS_POLICY,
  computeForecastFreshnessMetrics,
  type FreshnessPolicyConfig,
  type RecommendationEvaluationTrace,
  type WeatherIngestionEnvelope,
} from './contracts';
import {
  RecommendationEvaluationTraceSchema,
  computeRainfallPolicyParamsHash,
  computeTraceHash,
} from './hashing';

export interface RainfallPolicyAuditMeta {
  readonly policyId: string;
  readonly version: string;
  readonly params: unknown;
}

export interface BuildTraceInput {
  id: string;
  bridgeOutput: BridgeEvaluationOutput;
  recordedAtUtc: string;
  envelope?: WeatherIngestionEnvelope | null;
  weatherSnapshot?: WeatherSnapshot | null;
  rainfallPolicyMeta?: RainfallPolicyAuditMeta | null;
  freshnessPolicy?: FreshnessPolicyConfig;
  projectorVersion?: string | null;
  targetWindowStartUtc?: string | null;
  targetWindowEndUtc?: string | null;
}

/**
 * Pure trace builder consuming read-only BridgeEvaluationOutput.
 * Enforces cross-entity tenant, FK, advisory-eligibility, provenance, and
 * rainfall-policy audit parity (F-14).
 */
export function buildRecommendationEvaluationTrace(
  input: BuildTraceInput
): RecommendationEvaluationTrace {
  const { bridgeOutput } = input;
  const { record } = bridgeOutput;
  const envelope = input.envelope ?? null;
  const weatherSnapshot = input.weatherSnapshot ?? null;
  const freshnessPolicy = input.freshnessPolicy ?? UNRESOLVED_FRESHNESS_POLICY;

  if (envelope !== null && envelope.farmId !== record.farmId) {
    throw new Error(
      `Trace tenant mismatch: envelope.farmId (${envelope.farmId}) !== record.farmId (${record.farmId}).`
    );
  }
  if (weatherSnapshot !== null && weatherSnapshot.farmId !== record.farmId) {
    throw new Error(
      `Trace tenant mismatch: weatherSnapshot.farmId (${weatherSnapshot.farmId}) !== record.farmId (${record.farmId}).`
    );
  }
  if (
    weatherSnapshot !== null &&
    record.weatherSnapshotId !== weatherSnapshot.id
  ) {
    throw new Error(
      `Trace weatherSnapshotId mismatch: record (${String(record.weatherSnapshotId)}) !== snapshot (${weatherSnapshot.id}).`
    );
  }

  // F-14: Strict advisory envelope linkage when recommendation references a weatherSnapshotId.
  let hasVerifiedAdvisoryEnvelopeLink = false;
  if (envelope !== null && record.weatherSnapshotId !== null) {
    if (envelope.envelopePurpose !== 'ADVISORY_CANDIDATE') {
      throw new Error(
        `Trace envelope purpose invalid for advisory recommendation: envelopePurpose=${envelope.envelopePurpose}.`
      );
    }
    if (envelope.weatherSnapshotId === null) {
      throw new Error(
        `Trace envelope linkage missing: envelope "${envelope.id}" has weatherSnapshotId=null, expected "${record.weatherSnapshotId}".`
      );
    }
    if (envelope.weatherSnapshotId !== record.weatherSnapshotId) {
      throw new Error(
        `Trace envelope linkage mismatch: envelope.weatherSnapshotId (${envelope.weatherSnapshotId}) !== record.weatherSnapshotId (${record.weatherSnapshotId}).`
      );
    }
    if (weatherSnapshot !== null) {
      if (weatherSnapshot.origin !== envelope.origin) {
        throw new Error(
          `Trace origin mismatch: weatherSnapshot.origin (${weatherSnapshot.origin}) !== envelope.origin (${envelope.origin}).`
        );
      }
      const expectedProvider =
        envelope.actualModelId !== null
          ? `${envelope.provider}:${envelope.actualModelId}`
          : null;
      if (expectedProvider === null || weatherSnapshot.provider !== expectedProvider) {
        throw new Error(
          `Trace provider mismatch: weatherSnapshot.provider (${weatherSnapshot.provider}) !== expected (${String(expectedProvider)}).`
        );
      }
    }
    hasVerifiedAdvisoryEnvelopeLink = true;
  }

  let appliedRainfallPolicyId: string | null = null;
  let rainfallPolicyVersion: string | null = null;
  let rainfallPolicyParamsHash: string | null = null;

  if (bridgeOutput.appliedRainfallPolicyId !== null) {
    if (!input.rainfallPolicyMeta) {
      throw new Error(
        `Bridge applied rainfall policy "${bridgeOutput.appliedRainfallPolicyId}", so rainfallPolicyMeta (version + params) is required for an auditable trace.`
      );
    }
    if (input.rainfallPolicyMeta.policyId !== bridgeOutput.appliedRainfallPolicyId) {
      throw new Error(
        `rainfallPolicyMeta.policyId (${input.rainfallPolicyMeta.policyId}) !== bridgeOutput.appliedRainfallPolicyId (${bridgeOutput.appliedRainfallPolicyId}).`
      );
    }
    appliedRainfallPolicyId = input.rainfallPolicyMeta.policyId;
    rainfallPolicyVersion = input.rainfallPolicyMeta.version;
    rainfallPolicyParamsHash = computeRainfallPolicyParamsHash(
      input.rainfallPolicyMeta.params
    );
  }

  const observedRainfallSources = bridgeOutput.rainfallSources
    ? structuredClone([...bridgeOutput.rainfallSources.observedRainfall])
    : weatherSnapshot
    ? structuredClone(weatherSnapshot.observedRainfall)
    : [];

  const forecastRainfallSources = bridgeOutput.rainfallSources
    ? structuredClone([...bridgeOutput.rainfallSources.forecastRainfall])
    : weatherSnapshot
    ? structuredClone(weatherSnapshot.forecastRainfall)
    : [];

  const targetWindowStartUtc =
    input.targetWindowStartUtc !== undefined
      ? input.targetWindowStartUtc
      : envelope?.precipitationSummary?.windowFromUtc ??
        weatherSnapshot?.validFromUtc ??
        null;
  const targetWindowEndUtc =
    input.targetWindowEndUtc !== undefined
      ? input.targetWindowEndUtc
      : envelope?.precipitationSummary?.windowToUtc ??
        weatherSnapshot?.validToUtc ??
        null;

  const observedFreshnessMetrics = computeForecastFreshnessMetrics({
    evaluatedAtUtc: record.evaluatedAtUtc,
    modelInitializationTimeUtc:
      envelope?.modelInitializationTimeUtc ?? weatherSnapshot?.issuedAtUtc ?? null,
    modelAvailabilityTimeUtc: envelope?.modelAvailabilityTimeUtc ?? null,
    retrievalTimeUtc:
      envelope?.retrievalTimeUtc ?? weatherSnapshot?.cacheMetadata.fetchedAtUtc ?? null,
    coreCoverageStartUtc: envelope?.coreCoverageStartUtc ?? null,
    coreCoverageEndUtc: envelope?.coreCoverageEndUtc ?? null,
    targetWindowStartUtc,
    targetWindowEndUtc,
    policy: freshnessPolicy,
    readingMaxAgeSeconds: bridgeOutput.freshnessPolicyObserved.readingMaxAgeSeconds,
  });

  const unresolvedPolicies = Array.from(
    new Set([
      ...bridgeOutput.unresolvedPolicies,
      ...(freshnessPolicy.maxRunAgeSeconds === null ||
      freshnessPolicy.maxCacheAgeSeconds === null
        ? ['WEATHER_FRESHNESS_MAX_AGE_UNSET']
        : []),
    ])
  ).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));

  const draft: Omit<RecommendationEvaluationTrace, 'traceHash'> = {
    id: input.id,
    traceSchemaVersion: TRACE_SCHEMA_VERSION,
    farmId: record.farmId,
    recommendationId: record.id,
    weatherSnapshotId: record.weatherSnapshotId,
    weatherIngestionEnvelopeId: envelope?.id ?? null,
    weatherIngestionEnvelopeHash: envelope?.envelopeHash ?? null,
    actualModelId: envelope?.actualModelId ?? null,
    modelInitializationTimeUtc:
      envelope?.modelInitializationTimeUtc ?? weatherSnapshot?.issuedAtUtc ?? null,
    modelAttributionBasis: envelope?.modelAttributionBasis ?? null,
    projectorVersion:
      input.projectorVersion !== undefined
        ? input.projectorVersion
        : hasVerifiedAdvisoryEnvelopeLink
        ? PROJECTOR_VERSION
        : null,
    appliedRainfallPolicyId,
    rainfallPolicyVersion,
    rainfallPolicyParamsHash,
    observedRainfallSources,
    forecastRainfallSources,
    fallbackLineage: envelope ? structuredClone(envelope.fallbackLineage) : null,
    unresolvedPolicies,
    freshnessPolicyVersion: freshnessPolicy.policyVersion,
    observedFreshnessMetrics,
    engineVersion: record.engineVersion,
    inputSnapshotHash: record.inputSnapshotHash,
    recordedAtUtc: input.recordedAtUtc,
  };

  const traceHash = computeTraceHash(draft);
  const fullTrace: RecommendationEvaluationTrace = { ...draft, traceHash };

  const check = RecommendationEvaluationTraceSchema.safeParse(fullTrace);
  if (!check.success) {
    throw new Error(
      `Trace builder produced invalid RecommendationEvaluationTrace: ${check.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }
  return check.data;
}
