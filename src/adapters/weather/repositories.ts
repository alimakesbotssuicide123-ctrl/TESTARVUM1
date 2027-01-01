/**
 * ARVUM Phase 1B-2 Increment 1 — Companion Weather Repositories & Offline Replay
 *
 * Strictly additive companion interfaces and pure in-memory implementations.
 * Does NOT modify Phase 1A ArvumRepositories or Phase 1B-1 inMemoryRepositories.ts.
 *
 * GUARANTEES:
 * - Explicit non-empty farmId tenant isolation on every method.
 * - Farm-scoped recommendationId trace uniqueness (nested Map, zero cross-tenant collision).
 * - Defensive structuredClone on every read and write.
 * - Strict pagination limit validation (non-negative finite integers only).
 * - Single-transition linkSnapshotId & pre-linked append enforcing full
 *   snapshot-to-envelope provenance parity while preserving envelopeHash immutability.
 * - Explicit documentation & metadata for the in-memory direct-append query limitation
 *   (frozen Phase 1B-1 ArvumRepositories.weather lacks historical listByFarm).
 * - Pure offline verifyRecommendationReplay verifying Steps 1–6 with full
 *   projector field parity and explicit 3-tier verification disclosure.
 */

import {
  RainfallSourceMethodSchema,
  computeSnapshotHash,
  parseStrictUtcMs,
  type ArvumRepositories,
  type DataOrigin,
  type DecisionInputSnapshot,
  type RainfallSourceMethod,
  type RecommendationRecord,
  type WeatherSnapshot,
} from '../../contracts';
import type {
  FallbackLineage,
  FreshnessPolicyConfig,
  ObservedFreshnessMetrics,
  RecommendationEvaluationTrace,
  WeatherIngestionEnvelope,
} from './contracts';
import {
  RecommendationEvaluationTraceSchema,
  WeatherIngestionEnvelopeSchema,
  computeEnvelopeHash,
  computeTraceHash,
  sha256Bytes,
} from './hashing';
import { projectEnvelopeToWeatherSnapshot } from './projector';

// --- Companion Repository Interfaces ---

export interface WeatherQueryCriteria {
  kind?: 'OBSERVATION' | 'FORECAST';
  origin?: DataOrigin;
  provider?: string;
  sinceValidToUtc?: string;
  limit?: number;
}

/**
 * Companion read-only historical query interface over WeatherSnapshot records.
 *
 * PERSISTENT-BACKEND CONTRACT (F-06):
 * Production implementations MUST back this interface with an indexed,
 * farm-scoped store supporting filtering by kind, origin, provider, model, and
 * valid-time range across ALL historical snapshots (no single-latest truncation).
 *
 * The pure in-memory adapter below wraps frozen Phase 1B-1 ArvumRepositories
 * without modifying it. Because ArvumRepositories.weather exposes only getById
 * and getLatestForFarm, snapshots appended directly to baseRepos.weather prior
 * to a newer append (without going through envelopes.append/linkSnapshotId)
 * cannot be enumerated retroactively. This limitation is exposed explicitly via
 * `historyCompleteness` and `historyCompletenessNote`.
 */
export interface WeatherQueryRepository {
  readonly historyCompleteness: 'COMPLETE' | 'PARTIAL_DIRECT_APPEND_LIMITATION';
  readonly historyCompletenessNote: string;
  listByFarm(
    farmId: string,
    criteria?: WeatherQueryCriteria
  ): Promise<WeatherSnapshot[]>;
  getLatestMatching(
    farmId: string,
    criteria?: WeatherQueryCriteria
  ): Promise<WeatherSnapshot | null>;
}

export interface WeatherIngestionEnvelopeRepository {
  getById(
    farmId: string,
    envelopeId: string
  ): Promise<WeatherIngestionEnvelope | null>;
  getByHash(
    farmId: string,
    envelopeHash: string
  ): Promise<WeatherIngestionEnvelope | null>;
  listByFarm(
    farmId: string,
    options?: {
      envelopePurpose?: WeatherIngestionEnvelope['envelopePurpose'];
      requestedModelId?: string;
      limit?: number;
    }
  ): Promise<WeatherIngestionEnvelope[]>;
  append(envelope: WeatherIngestionEnvelope): Promise<void>;
  linkSnapshotId(
    farmId: string,
    envelopeId: string,
    weatherSnapshotId: string
  ): Promise<WeatherIngestionEnvelope>;
}

export interface RecommendationEvaluationTraceRepository {
  getById(
    farmId: string,
    traceId: string
  ): Promise<RecommendationEvaluationTrace | null>;
  getByRecommendationId(
    farmId: string,
    recommendationId: string
  ): Promise<RecommendationEvaluationTrace | null>;
  listByFarm(
    farmId: string,
    options?: { limit?: number }
  ): Promise<RecommendationEvaluationTrace[]>;
  append(trace: RecommendationEvaluationTrace): Promise<void>;
}

export interface WeatherFoundationRepositories {
  weatherQuery: WeatherQueryRepository;
  envelopes: WeatherIngestionEnvelopeRepository;
  traces: RecommendationEvaluationTraceRepository;
}

function assertTenantId(farmId: string, operation: string): void {
  if (typeof farmId !== 'string' || farmId.trim().length === 0) {
    throw new Error(`${operation} requires a non-empty farmId for tenant isolation.`);
  }
}

/** Rejects negative, NaN, Infinity, or non-integer pagination limits (F-17). */
function validateLimit(
  limit: number | undefined,
  operation: string
): number | undefined {
  if (limit === undefined) return undefined;
  if (
    typeof limit !== 'number' ||
    !Number.isFinite(limit) ||
    !Number.isInteger(limit) ||
    limit < 0
  ) {
    throw new Error(
      `${operation} received invalid limit (${String(limit)}): must be a non-negative finite integer.`
    );
  }
  return limit;
}

function clone<T>(value: T): T {
  return structuredClone(value);
}

/**
 * Verifies full provenance parity before linking an envelope to a WeatherSnapshot (F-05).
 * Applied consistently on BOTH pre-linked `envelopes.append` and `envelopes.linkSnapshotId`.
 */
function assertEnvelopeSnapshotProvenanceMatch(
  env: WeatherIngestionEnvelope,
  snap: WeatherSnapshot,
  operation: string
): void {
  if (env.envelopePurpose !== 'ADVISORY_CANDIDATE') {
    throw new Error(
      `${operation}: cannot link snapshot "${snap.id}" to envelope "${env.id}" with purpose=${env.envelopePurpose}.`
    );
  }
  if (env.actualModelId === null || env.isMultiModelBlended !== false) {
    throw new Error(
      `${operation}: cannot link snapshot "${snap.id}" to envelope "${env.id}" without single attributed actualModelId.`
    );
  }
  if (snap.farmId !== env.farmId) {
    throw new Error(
      `${operation}: tenant mismatch between envelope "${env.id}" (farm=${env.farmId}) and snapshot "${snap.id}" (farm=${snap.farmId}).`
    );
  }
  if (snap.kind !== 'FORECAST') {
    throw new Error(
      `${operation}: snapshot "${snap.id}" must have kind=FORECAST (got ${snap.kind}).`
    );
  }
  if (snap.origin !== env.origin) {
    throw new Error(
      `${operation}: origin mismatch between envelope "${env.id}" (${env.origin}) and snapshot "${snap.id}" (${snap.origin}).`
    );
  }
  const expectedProvider = `${env.provider}:${env.actualModelId}`;
  if (snap.provider !== expectedProvider) {
    throw new Error(
      `${operation}: provider mismatch between envelope "${env.id}" (expected=${expectedProvider}) and snapshot "${snap.id}" (got=${snap.provider}).`
    );
  }
  if (snap.issuedAtUtc !== env.modelInitializationTimeUtc) {
    throw new Error(
      `${operation}: issuedAtUtc mismatch between envelope "${env.id}" (${String(env.modelInitializationTimeUtc)}) and snapshot "${snap.id}" (${String(snap.issuedAtUtc)}).`
    );
  }
  if (snap.validFromUtc !== env.validFromUtc || snap.validToUtc !== env.validToUtc) {
    throw new Error(
      `${operation}: valid window mismatch between envelope "${env.id}" ([${String(env.validFromUtc)}, ${String(env.validToUtc)}]) and snapshot "${snap.id}" ([${snap.validFromUtc}, ${snap.validToUtc}]).`
    );
  }
}

/**
 * Pure in-memory implementation of the companion weather repositories.
 * Composes read-only lookups against baseRepos (ArvumRepositories) without
 * modifying Phase 1B-1 inMemoryRepositories.ts.
 */
export function createInMemoryWeatherFoundationRepositories(
  baseRepos: ArvumRepositories
): WeatherFoundationRepositories {
  const weatherIndexByFarm = new Map<string, WeatherSnapshot[]>();
  const envelopesById = new Map<string, WeatherIngestionEnvelope>();
  const tracesById = new Map<string, RecommendationEvaluationTrace>();
  // F-11: Farm-scoped nested map eliminates cross-tenant recommendationId collisions.
  const traceIdsByFarmAndRec = new Map<string, Map<string, string>>();

  const getFarmRecTraceId = (farmId: string, recommendationId: string): string | undefined =>
    traceIdsByFarmAndRec.get(farmId)?.get(recommendationId);

  const setFarmRecTraceId = (farmId: string, recommendationId: string, traceId: string): void => {
    let farmMap = traceIdsByFarmAndRec.get(farmId);
    if (!farmMap) {
      farmMap = new Map<string, string>();
      traceIdsByFarmAndRec.set(farmId, farmMap);
    }
    farmMap.set(recommendationId, traceId);
  };

  const trackSnapshotForQuery = (snapshot: WeatherSnapshot): void => {
    const existingList = weatherIndexByFarm.get(snapshot.farmId) ?? [];
    if (!existingList.some((s) => s.id === snapshot.id)) {
      existingList.push(clone(snapshot));
      weatherIndexByFarm.set(snapshot.farmId, existingList);
    }
  };

  const resolveSnapshotsForFarm = async (
    farmId: string
  ): Promise<WeatherSnapshot[]> => {
    const tracked = weatherIndexByFarm.get(farmId) ?? [];
    // Ensure latest snapshot appended directly to baseRepos.weather is visible too.
    // Older unlinked direct appends cannot be enumerated because frozen Phase 1B-1
    // ArvumRepositories.weather only exposes getById and getLatestForFarm (F-06).
    const latest = await baseRepos.weather.getLatestForFarm(farmId);
    if (latest !== null && !tracked.some((s) => s.id === latest.id)) {
      trackSnapshotForQuery(latest);
    }
    return [...(weatherIndexByFarm.get(farmId) ?? [])];
  };

  const matchesCriteria = (
    snap: WeatherSnapshot,
    criteria?: WeatherQueryCriteria
  ): boolean => {
    if (!criteria) return true;
    if (criteria.kind !== undefined && snap.kind !== criteria.kind) return false;
    if (criteria.origin !== undefined && snap.origin !== criteria.origin) return false;
    if (criteria.provider !== undefined && snap.provider !== criteria.provider) {
      return false;
    }
    if (criteria.sinceValidToUtc !== undefined) {
      const snapMs = parseStrictUtcMs(snap.validToUtc);
      const sinceMs = parseStrictUtcMs(criteria.sinceValidToUtc);
      if (snapMs === null || sinceMs === null || snapMs < sinceMs) {
        return false;
      }
    }
    return true;
  };

  const weatherQuery: WeatherQueryRepository = {
    historyCompleteness: 'PARTIAL_DIRECT_APPEND_LIMITATION',
    historyCompletenessNote:
      'In-memory adapter indexes snapshots linked through envelopes.append/linkSnapshotId plus only the single latest snapshot from frozen Phase 1B-1 baseRepos.weather.getLatestForFarm. Earlier direct appends to baseRepos.weather without envelope linking cannot be enumerated; persistent backends must implement full indexed farm-scoped historical querying.',

    async listByFarm(farmId, criteria) {
      assertTenantId(farmId, 'weatherQuery.listByFarm');
      const limit = validateLimit(criteria?.limit, 'weatherQuery.listByFarm');
      if (
        criteria?.sinceValidToUtc !== undefined &&
        parseStrictUtcMs(criteria.sinceValidToUtc) === null
      ) {
        throw new Error(
          `weatherQuery.listByFarm received invalid sinceValidToUtc (${String(criteria.sinceValidToUtc)}): must be a strict UTC ISO-8601 timestamp.`
        );
      }
      const all = await resolveSnapshotsForFarm(farmId);
      const filtered = all
        .filter((s) => s.farmId === farmId && matchesCriteria(s, criteria))
        .sort((a, b) => (a.validToUtc < b.validToUtc ? 1 : a.validToUtc > b.validToUtc ? -1 : 0));
      const limited = limit !== undefined ? filtered.slice(0, limit) : filtered;
      return limited.map(clone);
    },

    async getLatestMatching(farmId, criteria) {
      assertTenantId(farmId, 'weatherQuery.getLatestMatching');
      const list = await weatherQuery.listByFarm(farmId, { ...criteria, limit: 1 });
      return list[0] ?? null;
    },
  };

  const envelopes: WeatherIngestionEnvelopeRepository = {
    async getById(farmId, envelopeId) {
      assertTenantId(farmId, 'envelopes.getById');
      const found = envelopesById.get(envelopeId);
      if (!found || found.farmId !== farmId) return null;
      return clone(found);
    },

    async getByHash(farmId, envelopeHash) {
      assertTenantId(farmId, 'envelopes.getByHash');
      for (const env of envelopesById.values()) {
        if (env.farmId === farmId && env.envelopeHash === envelopeHash) {
          return clone(env);
        }
      }
      return null;
    },

    async listByFarm(farmId, options) {
      assertTenantId(farmId, 'envelopes.listByFarm');
      const limit = validateLimit(options?.limit, 'envelopes.listByFarm');
      const items: WeatherIngestionEnvelope[] = [];
      for (const env of envelopesById.values()) {
        if (env.farmId !== farmId) continue;
        if (
          options?.envelopePurpose !== undefined &&
          env.envelopePurpose !== options.envelopePurpose
        ) {
          continue;
        }
        if (
          options?.requestedModelId !== undefined &&
          env.requestedModelId !== options.requestedModelId
        ) {
          continue;
        }
        items.push(env);
      }
      items.sort((a, b) =>
        a.retrievalTimeUtc < b.retrievalTimeUtc
          ? 1
          : a.retrievalTimeUtc > b.retrievalTimeUtc
          ? -1
          : 0
      );
      const limited = limit !== undefined ? items.slice(0, limit) : items;
      return limited.map(clone);
    },

    async append(envelope) {
      // NEW-03 & NEW-02: Validate object shape and schema inside an exception boundary
      // BEFORE reading envelope.farmId or mutating repository state.
      let check: ReturnType<typeof WeatherIngestionEnvelopeSchema.safeParse>;
      try {
        if (!isPlainRecord(envelope)) {
          throw new Error(
            'Invalid WeatherIngestionEnvelope: expected a non-null plain object.'
          );
        }
        check = WeatherIngestionEnvelopeSchema.safeParse(envelope);
      } catch (err) {
        if (err instanceof Error && err.message.startsWith('Invalid WeatherIngestionEnvelope:')) {
          throw err;
        }
        throw new Error(
          `Invalid WeatherIngestionEnvelope: failed to inspect input (${err instanceof Error ? err.message : String(err)}).`
        );
      }
      if (!check.success) {
        throw new Error(
          `Invalid WeatherIngestionEnvelope: ${check.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }
      assertTenantId(check.data.farmId, 'envelopes.append');
      if (envelopesById.has(check.data.id)) {
        throw new Error(`Duplicate WeatherIngestionEnvelope id: ${check.data.id}`);
      }
      if (check.data.weatherSnapshotId !== null) {
        const snap = await baseRepos.weather.getById(
          check.data.farmId,
          check.data.weatherSnapshotId
        );
        if (!snap) {
          throw new Error(
            `Envelope references missing or cross-tenant weatherSnapshotId "${check.data.weatherSnapshotId}".`
          );
        }
        assertEnvelopeSnapshotProvenanceMatch(check.data, snap, 'envelopes.append');
        trackSnapshotForQuery(snap);
      }
      envelopesById.set(check.data.id, clone(check.data));
    },

    async linkSnapshotId(farmId, envelopeId, weatherSnapshotId) {
      assertTenantId(farmId, 'envelopes.linkSnapshotId');
      const env = envelopesById.get(envelopeId);
      if (!env || env.farmId !== farmId) {
        throw new Error(
          `WeatherIngestionEnvelope "${envelopeId}" not found for farm "${farmId}".`
        );
      }
      const snap = await baseRepos.weather.getById(farmId, weatherSnapshotId);
      if (!snap || snap.farmId !== farmId) {
        throw new Error(
          `WeatherSnapshot "${weatherSnapshotId}" not found for farm "${farmId}".`
        );
      }
      assertEnvelopeSnapshotProvenanceMatch(env, snap, 'envelopes.linkSnapshotId');

      if (env.weatherSnapshotId !== null) {
        if (env.weatherSnapshotId === weatherSnapshotId) {
          return clone(env);
        }
        throw new Error(
          `Envelope "${envelopeId}" is already linked to snapshot "${env.weatherSnapshotId}" (single-transition rule).`
        );
      }

      const updated: WeatherIngestionEnvelope = {
        ...clone(env),
        weatherSnapshotId,
      };
      if (computeEnvelopeHash(updated) !== env.envelopeHash) {
        throw new Error(
          `Invariant violated: linking snapshotId mutated envelopeHash for "${envelopeId}".`
        );
      }
      envelopesById.set(envelopeId, updated);
      trackSnapshotForQuery(snap);
      return clone(updated);
    },
  };

  const traces: RecommendationEvaluationTraceRepository = {
    async getById(farmId, traceId) {
      assertTenantId(farmId, 'traces.getById');
      const found = tracesById.get(traceId);
      if (!found || found.farmId !== farmId) return null;
      return clone(found);
    },

    async getByRecommendationId(farmId, recommendationId) {
      assertTenantId(farmId, 'traces.getByRecommendationId');
      const traceId = getFarmRecTraceId(farmId, recommendationId);
      if (!traceId) return null;
      const found = tracesById.get(traceId);
      if (!found || found.farmId !== farmId) return null;
      return clone(found);
    },

    async listByFarm(farmId, options) {
      assertTenantId(farmId, 'traces.listByFarm');
      const limit = validateLimit(options?.limit, 'traces.listByFarm');
      const items: RecommendationEvaluationTrace[] = [];
      for (const t of tracesById.values()) {
        if (t.farmId === farmId) items.push(t);
      }
      items.sort((a, b) =>
        a.recordedAtUtc < b.recordedAtUtc
          ? 1
          : a.recordedAtUtc > b.recordedAtUtc
          ? -1
          : 0
      );
      const limited = limit !== undefined ? items.slice(0, limit) : items;
      return limited.map(clone);
    },

    async append(trace) {
      // NEW-03 & NEW-02: Validate object shape and schema inside an exception boundary
      // BEFORE reading trace.farmId or mutating repository state.
      let check: ReturnType<typeof RecommendationEvaluationTraceSchema.safeParse>;
      try {
        if (!isPlainRecord(trace)) {
          throw new Error(
            'Invalid RecommendationEvaluationTrace: expected a non-null plain object.'
          );
        }
        check = RecommendationEvaluationTraceSchema.safeParse(trace);
      } catch (err) {
        if (
          err instanceof Error &&
          err.message.startsWith('Invalid RecommendationEvaluationTrace:')
        ) {
          throw err;
        }
        throw new Error(
          `Invalid RecommendationEvaluationTrace: failed to inspect input (${err instanceof Error ? err.message : String(err)}).`
        );
      }
      if (!check.success) {
        throw new Error(
          `Invalid RecommendationEvaluationTrace: ${check.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }
      const valid = check.data;
      assertTenantId(valid.farmId, 'traces.append');
      if (tracesById.has(valid.id)) {
        throw new Error(`Duplicate RecommendationEvaluationTrace id: ${valid.id}`);
      }
      if (getFarmRecTraceId(valid.farmId, valid.recommendationId) !== undefined) {
        throw new Error(
          `Trace already exists for farm "${valid.farmId}" and recommendationId "${valid.recommendationId}" (1:1 constraint).`
        );
      }

      const rec = await baseRepos.recommendations.getById(
        valid.farmId,
        valid.recommendationId
      );
      if (!rec || rec.farmId !== valid.farmId) {
        throw new Error(
          `Recommendation "${valid.recommendationId}" not found for farm "${valid.farmId}".`
        );
      }
      if (rec.inputSnapshotHash !== valid.inputSnapshotHash) {
        throw new Error(
          `Trace inputSnapshotHash mismatch for recommendation "${valid.recommendationId}".`
        );
      }
      if (rec.engineVersion !== valid.engineVersion) {
        throw new Error(
          `Trace engineVersion mismatch for recommendation "${valid.recommendationId}".`
        );
      }
      if (rec.weatherSnapshotId !== valid.weatherSnapshotId) {
        throw new Error(
          `Trace weatherSnapshotId (${String(valid.weatherSnapshotId)}) !== recommendation weatherSnapshotId (${String(rec.weatherSnapshotId)}).`
        );
      }

      if (valid.weatherIngestionEnvelopeId !== null) {
        const env = envelopesById.get(valid.weatherIngestionEnvelopeId);
        if (!env || env.farmId !== valid.farmId) {
          throw new Error(
            `Trace references missing or cross-tenant weatherIngestionEnvelopeId "${valid.weatherIngestionEnvelopeId}".`
          );
        }
        if (env.envelopeHash !== valid.weatherIngestionEnvelopeHash) {
          throw new Error(
            `Trace weatherIngestionEnvelopeHash mismatch for envelope "${valid.weatherIngestionEnvelopeId}".`
          );
        }
        if (
          valid.weatherSnapshotId !== null &&
          env.weatherSnapshotId !== valid.weatherSnapshotId
        ) {
          throw new Error(
            `Envelope "${valid.weatherIngestionEnvelopeId}" is linked to "${String(env.weatherSnapshotId)}", not trace weatherSnapshotId "${valid.weatherSnapshotId}".`
          );
        }
      }

      tracesById.set(valid.id, clone(valid));
      setFarmRecTraceId(valid.farmId, valid.recommendationId, valid.id);
    },
  };

  return { weatherQuery, envelopes, traces };
}

// --- Pure Offline Replay Verification (Steps 1–6) ---

export interface ReplayVerificationInput {
  recommendation: RecommendationRecord<DecisionInputSnapshot>;
  trace: RecommendationEvaluationTrace;
  envelope?: WeatherIngestionEnvelope | null;
  weatherSnapshot?: WeatherSnapshot | null;
  rawResponseBytes?: Uint8Array | null;
  rawMetaBytes?: Uint8Array | null;
  /**
   * Independent caller-supplied evaluation timestamp for Step 6 projector replay (D-04).
   * Required for Step 6 parity verification; NEVER derived from untrusted `weatherSnapshot`
   * or unhashed `recommendation.evaluatedAtUtc`.
   */
  reprojectEvaluatedAtUtc?: string;
  reprojectFreshnessPolicy?: FreshnessPolicyConfig;
  /**
   * Independent caller-supplied expected rainfall sourceMethod for Step 6 projector replay (D-07).
   * Required when the envelope projects one or more forecastRainfall entries; NEVER derived from `weatherSnapshot`.
   */
  reprojectForecastRainfallSourceMethod?: RainfallSourceMethod;
  /**
   * Independent caller-supplied expected cache flag for Step 6 projector replay.
   * Required for Step 6 parity verification; NEVER derived from untrusted `weatherSnapshot.cacheMetadata.fromCache`.
   */
  reprojectFromCache?: boolean;
  reprojectTargetWindowStartUtc?: string | null;
  reprojectTargetWindowEndUtc?: string | null;
}

export interface ReplayVerificationResult {
  ok: boolean;
  steps: {
    step1InputSnapshotHash: boolean;
    step2TraceHash: boolean;
    step3EnvelopeHash: boolean | 'SKIPPED';
    step4RawByteHashes: boolean | 'SKIPPED';
    step5CrossEntityLinkage: boolean;
    step6ProjectorParity: boolean | 'SKIPPED' | 'UNVERIFIABLE';
  };
  /**
   * Explicit verification tier disclosure (F-07):
   * This verifier checks cryptographic integrity/linkage and deterministic
   * projector reconstruction ONLY. Full deterministic engine re-execution
   * requires bridge inputs (farm/field/reading/calibration) and is explicitly
   * reported as NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS.
   */
  verificationTiers: {
    cryptographicLinkage: boolean;
    projectorReconstruction: boolean | 'SKIPPED' | 'UNVERIFIABLE';
    fullEngineReplay: 'NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS';
  };
  failures: string[];
}

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isValidRainfallWindowArray(
  value: unknown
): value is ReadonlyArray<WeatherSnapshot['forecastRainfall'][number]> {
  if (!Array.isArray(value)) return false;
  for (const item of value) {
    if (!isPlainRecord(item)) return false;
    if (
      typeof item.window !== 'string' ||
      typeof item.fromUtc !== 'string' ||
      typeof item.toUtc !== 'string' ||
      !(item.totalMm === null || (typeof item.totalMm === 'number' && Number.isFinite(item.totalMm))) ||
      typeof item.sourceMethod !== 'string'
    ) {
      return false;
    }
  }
  return true;
}

function rainfallArraysEqual(
  a: unknown,
  b: unknown
): boolean {
  if (!isValidRainfallWindowArray(a) || !isValidRainfallWindowArray(b)) return false;
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (
      a[i].window !== b[i].window ||
      a[i].fromUtc !== b[i].fromUtc ||
      a[i].toUtc !== b[i].toUtc ||
      a[i].totalMm !== b[i].totalMm ||
      a[i].sourceMethod !== b[i].sourceMethod
    ) {
      return false;
    }
  }
  return true;
}

/**
 * Compares weather-side freshness metrics produced by projector replay against
 * hash-bound trace.observedFreshnessMetrics (D-04). Reading-specific fields and
 * READING_FRESHNESS_MAX_AGE_UNSET are excluded because the projector has no reading input.
 */
function weatherFreshnessMetricsMatchTrace(
  projected: ObservedFreshnessMetrics,
  traced: ObservedFreshnessMetrics | null | undefined
): boolean {
  if (!isPlainRecord(traced)) return false;
  if (
    projected.state !== traced.state ||
    projected.modelRunAgeSeconds !== traced.modelRunAgeSeconds ||
    projected.providerPublicationLagSeconds !== traced.providerPublicationLagSeconds ||
    projected.cacheFetchAgeSeconds !== traced.cacheFetchAgeSeconds ||
    projected.forecastCoverageState !== traced.forecastCoverageState ||
    projected.targetWindowStartUtc !== traced.targetWindowStartUtc ||
    projected.targetWindowEndUtc !== traced.targetWindowEndUtc ||
    projected.maxRunAgeSeconds !== traced.maxRunAgeSeconds ||
    projected.maxCacheAgeSeconds !== traced.maxCacheAgeSeconds
  ) {
    return false;
  }
  if (!Array.isArray(traced.flags)) return false;
  const projFlags = projected.flags
    .filter((f) => f !== 'READING_FRESHNESS_MAX_AGE_UNSET')
    .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  const traceFlags = traced.flags
    .filter((f) => f !== 'READING_FRESHNESS_MAX_AGE_UNSET')
    .sort((x, y) => (x < y ? -1 : x > y ? 1 : 0));
  if (projFlags.length !== traceFlags.length) return false;
  for (let i = 0; i < projFlags.length; i += 1) {
    if (projFlags[i] !== traceFlags[i]) return false;
  }
  return true;
}

function envelopeProjectsForecastRainfall(env: unknown): boolean {
  if (!isPlainRecord(env)) return false;
  const hasSummaryWindow = (summary: unknown): boolean =>
    isPlainRecord(summary) &&
    typeof summary.windowFromUtc === 'string' &&
    typeof summary.windowToUtc === 'string';
  return (
    hasSummaryWindow(env.precipitationSummary) ||
    hasSummaryWindow(env.precipitation48hSummary)
  );
}

function fallbackLineageEqual(
  a: FallbackLineage | null,
  b: FallbackLineage | null
): boolean {
  if (a === null && b === null) return true;
  if (a === null || b === null) return false;
  return (
    a.isFallback === b.isFallback &&
    a.primaryRequestedModelId === b.primaryRequestedModelId &&
    a.primaryEnvelopeHash === b.primaryEnvelopeHash &&
    a.reasonCode === b.reasonCode &&
    a.detail === b.detail
  );
}

/**
 * Verifies end-to-end tamper-evidence, cross-entity provenance linkage, and
 * full-field projector reconstruction parity across recommendation, trace,
 * envelope, raw HTTP response bytes, and projected WeatherSnapshot v1.
 *
 * NOTE: Does NOT re-execute the deterministic recommendation engine itself;
 * `verificationTiers.fullEngineReplay` reports NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS.
 */
export function verifyRecommendationReplay(
  input: ReplayVerificationInput
): ReplayVerificationResult {
  const failures: string[] = [];
  const { recommendation, trace, envelope, weatherSnapshot } = input;

  // Step 1: DecisionInputSnapshot hash integrity
  let step1InputSnapshotHash = false;
  try {
    const computedInputHash = computeSnapshotHash(recommendation.inputSnapshot);
    step1InputSnapshotHash =
      computedInputHash === recommendation.inputSnapshotHash;
    if (!step1InputSnapshotHash) {
      failures.push('STEP1_INPUT_SNAPSHOT_HASH_MISMATCH');
    }
  } catch {
    step1InputSnapshotHash = false;
    failures.push('STEP1_INPUT_SNAPSHOT_HASH_COMPUTE_FAILED');
  }

  // Step 2: Trace hash integrity
  let step2TraceHash = false;
  try {
    const computedTraceHash = computeTraceHash(trace);
    step2TraceHash = computedTraceHash === trace.traceHash;
    if (!step2TraceHash) {
      failures.push('STEP2_TRACE_HASH_MISMATCH');
    }
  } catch {
    step2TraceHash = false;
    failures.push('STEP2_TRACE_HASH_COMPUTE_FAILED');
  }

  // Step 3: Envelope hash integrity (optional)
  let step3EnvelopeHash: boolean | 'SKIPPED' = 'SKIPPED';
  if (envelope != null) {
    try {
      const computedEnvHash = computeEnvelopeHash(envelope);
      step3EnvelopeHash = computedEnvHash === envelope.envelopeHash;
      if (!step3EnvelopeHash) {
        failures.push('STEP3_ENVELOPE_HASH_MISMATCH');
      }
    } catch {
      step3EnvelopeHash = false;
      failures.push('STEP3_ENVELOPE_HASH_COMPUTE_FAILED');
    }
  }

  // Step 4: Raw HTTP response & meta byte hashes (optional)
  let step4RawByteHashes: boolean | 'SKIPPED' = 'SKIPPED';
  if (input.rawResponseBytes != null || input.rawMetaBytes != null) {
    let ok = true;
    if (!envelope) {
      ok = false;
      failures.push('STEP4_RAW_BYTES_PROVIDED_WITHOUT_ENVELOPE');
    } else {
      if (input.rawResponseBytes != null) {
        const computedRaw = sha256Bytes(input.rawResponseBytes);
        if (computedRaw !== envelope.rawResponseHash) {
          ok = false;
          failures.push('STEP4_RAW_RESPONSE_BYTE_HASH_MISMATCH');
        }
        if (input.rawResponseBytes.byteLength !== envelope.rawResponseByteLength) {
          ok = false;
          failures.push('STEP4_RAW_RESPONSE_BYTE_LENGTH_MISMATCH');
        }
      }
      if (input.rawMetaBytes != null) {
        const computedMeta = sha256Bytes(input.rawMetaBytes);
        if (computedMeta !== envelope.rawMetaResponseHash) {
          ok = false;
          failures.push('STEP4_RAW_META_BYTE_HASH_MISMATCH');
        }
        if (input.rawMetaBytes.byteLength !== envelope.rawMetaResponseByteLength) {
          ok = false;
          failures.push('STEP4_RAW_META_BYTE_LENGTH_MISMATCH');
        }
      }
    }
    step4RawByteHashes = ok;
  }

  // Step 5: Cross-entity linkage & provenance parity
  let step5CrossEntityLinkage = true;
  try {
    if (trace.farmId !== recommendation.farmId) {
      step5CrossEntityLinkage = false;
      failures.push('STEP5_TRACE_FARM_ID_MISMATCH');
    }
    if (trace.recommendationId !== recommendation.id) {
      step5CrossEntityLinkage = false;
      failures.push('STEP5_TRACE_RECOMMENDATION_ID_MISMATCH');
    }
    if (trace.inputSnapshotHash !== recommendation.inputSnapshotHash) {
      step5CrossEntityLinkage = false;
      failures.push('STEP5_TRACE_INPUT_SNAPSHOT_HASH_MISMATCH');
    }
    if (trace.engineVersion !== recommendation.engineVersion) {
      step5CrossEntityLinkage = false;
      failures.push('STEP5_TRACE_ENGINE_VERSION_MISMATCH');
    }
    if (trace.weatherSnapshotId !== recommendation.weatherSnapshotId) {
      step5CrossEntityLinkage = false;
      failures.push('STEP5_TRACE_WEATHER_SNAPSHOT_ID_MISMATCH');
    }
    if (envelope != null) {
      if (envelope.farmId !== recommendation.farmId) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_ENVELOPE_FARM_ID_MISMATCH');
      }
      if (trace.weatherIngestionEnvelopeHash !== envelope.envelopeHash) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_TRACE_ENVELOPE_HASH_LINK_MISMATCH');
      }
      if (trace.actualModelId !== envelope.actualModelId) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_TRACE_ACTUAL_MODEL_MISMATCH');
      }
      if (trace.modelInitializationTimeUtc !== envelope.modelInitializationTimeUtc) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_TRACE_MODEL_INIT_MISMATCH');
      }
      if (trace.modelAttributionBasis !== envelope.modelAttributionBasis) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_TRACE_ATTRIBUTION_BASIS_MISMATCH');
      }
      if (!fallbackLineageEqual(trace.fallbackLineage, envelope.fallbackLineage)) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_TRACE_FALLBACK_LINEAGE_MISMATCH');
      }
      if (
        recommendation.weatherSnapshotId !== null &&
        envelope.weatherSnapshotId !== recommendation.weatherSnapshotId
      ) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_ENVELOPE_SNAPSHOT_ID_MISMATCH');
      }
    }
    if (weatherSnapshot != null) {
      if (weatherSnapshot.farmId !== recommendation.farmId) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_SNAPSHOT_FARM_ID_MISMATCH');
      }
      if (weatherSnapshot.id !== recommendation.weatherSnapshotId) {
        step5CrossEntityLinkage = false;
        failures.push('STEP5_SNAPSHOT_ID_MISMATCH');
      }
      if (envelope != null) {
        if (weatherSnapshot.kind !== 'FORECAST') {
          step5CrossEntityLinkage = false;
          failures.push('STEP5_SNAPSHOT_KIND_MISMATCH');
        }
        if (weatherSnapshot.origin !== envelope.origin) {
          step5CrossEntityLinkage = false;
          failures.push('STEP5_SNAPSHOT_ORIGIN_MISMATCH');
        }
        const expectedProvider =
          envelope.actualModelId !== null
            ? `${envelope.provider}:${envelope.actualModelId}`
            : null;
        if (expectedProvider === null || weatherSnapshot.provider !== expectedProvider) {
          step5CrossEntityLinkage = false;
          failures.push('STEP5_SNAPSHOT_PROVIDER_MISMATCH');
        }
        if (envelope.weatherSnapshotId !== weatherSnapshot.id) {
          step5CrossEntityLinkage = false;
          failures.push('STEP5_ENVELOPE_WEATHER_SNAPSHOT_ID_MISMATCH');
        }
      }
    }
  } catch {
    step5CrossEntityLinkage = false;
    failures.push('STEP5_LINKAGE_INSPECTION_FAILED');
  }

  // Step 6: Deterministic full-field projector re-execution parity (F-07, N-04, D-04, D-05, D-07, NEW-02)
  // NEVER derive expected projector inputs from untrusted weatherSnapshot or unhashed recommendation.evaluatedAtUtc.
  let step6ProjectorParity: boolean | 'SKIPPED' | 'UNVERIFIABLE' = 'SKIPPED';
  if (envelope != null && weatherSnapshot != null) {
    const shapeFailures: string[] = [];
    try {
      if (!isPlainRecord(weatherSnapshot)) {
        shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_SHAPE');
      } else {
        if (!isValidRainfallWindowArray(weatherSnapshot.forecastRainfall)) {
          shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_FORECAST_RAINFALL');
        }
        if (!isValidRainfallWindowArray(weatherSnapshot.observedRainfall)) {
          shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_OBSERVED_RAINFALL');
        }
        if (!isPlainRecord(weatherSnapshot.freshness)) {
          shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_FRESHNESS');
        }
        if (!isPlainRecord(weatherSnapshot.cacheMetadata)) {
          shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_CACHE_METADATA');
        }
        if (!isPlainRecord(weatherSnapshot.sensorCalibration)) {
          shapeFailures.push('STEP6_INVALID_WEATHER_SNAPSHOT_SENSOR_CALIBRATION');
        }
      }
    } catch {
      shapeFailures.push('STEP6_WEATHER_SNAPSHOT_INSPECTION_FAILED');
    }

    if (shapeFailures.length > 0) {
      step6ProjectorParity = false;
      failures.push(...shapeFailures);
    } else {
      const unverifiableReasons: string[] = [];

      if (input.reprojectEvaluatedAtUtc === undefined) {
        unverifiableReasons.push('STEP6_UNVERIFIABLE_MISSING_REPROJECT_EVALUATED_AT_UTC');
      } else if (
        typeof input.reprojectEvaluatedAtUtc !== 'string' ||
        parseStrictUtcMs(input.reprojectEvaluatedAtUtc) === null
      ) {
        unverifiableReasons.push('STEP6_INVALID_REPROJECT_EVALUATED_AT_UTC');
      }

      if (input.reprojectFromCache === undefined) {
        unverifiableReasons.push('STEP6_UNVERIFIABLE_MISSING_REPROJECT_FROM_CACHE');
      } else if (typeof input.reprojectFromCache !== 'boolean') {
        unverifiableReasons.push('STEP6_INVALID_REPROJECT_FROM_CACHE');
      }

      const needsForecastSourceMethod = envelopeProjectsForecastRainfall(envelope);
      if (input.reprojectForecastRainfallSourceMethod === undefined) {
        if (needsForecastSourceMethod) {
          unverifiableReasons.push(
            'STEP6_UNVERIFIABLE_MISSING_REPROJECT_FORECAST_RAINFALL_SOURCE_METHOD'
          );
        }
      } else if (
        !RainfallSourceMethodSchema.safeParse(input.reprojectForecastRainfallSourceMethod)
          .success
      ) {
        unverifiableReasons.push('STEP6_INVALID_REPROJECT_FORECAST_RAINFALL_SOURCE_METHOD');
      }

      if (unverifiableReasons.length > 0) {
        step6ProjectorParity = 'UNVERIFIABLE';
        failures.push(...unverifiableReasons);
      } else {
        try {
          const evalAt = input.reprojectEvaluatedAtUtc as string;
          const replayProj = projectEnvelopeToWeatherSnapshot({
            envelope,
            snapshotId: weatherSnapshot.id,
            evaluatedAtUtc: evalAt,
            freshnessPolicy: input.reprojectFreshnessPolicy,
            forecastRainfallSourceMethod: input.reprojectForecastRainfallSourceMethod,
            fromCache: input.reprojectFromCache,
            targetWindowStartUtc: input.reprojectTargetWindowStartUtc,
            targetWindowEndUtc: input.reprojectTargetWindowEndUtc,
          });
          if (!replayProj.ok) {
            step6ProjectorParity = false;
            failures.push(`STEP6_REPROJECTION_REJECTED:${replayProj.reasons.join(',')}`);
          } else {
            const rp = replayProj.snapshot;
            const step6Mismatches: string[] = [];
            const cmp = (field: string, expected: unknown, actual: unknown): void => {
              if (expected !== actual) step6Mismatches.push(field);
            };

            cmp('id', rp.id, weatherSnapshot.id);
            cmp('farmId', rp.farmId, weatherSnapshot.farmId);
            cmp('kind', rp.kind, weatherSnapshot.kind);
            cmp('origin', rp.origin, weatherSnapshot.origin);
            cmp('collectionMethod', rp.collectionMethod, weatherSnapshot.collectionMethod);
            cmp('validationState', rp.validationState, weatherSnapshot.validationState);
            cmp(
              'sensorCalibration.applicability',
              rp.sensorCalibration.applicability,
              weatherSnapshot.sensorCalibration.applicability
            );
            cmp('provider', rp.provider, weatherSnapshot.provider);
            cmp('stationOrGridRef', rp.stationOrGridRef, weatherSnapshot.stationOrGridRef);
            cmp('issuedAtUtc', rp.issuedAtUtc, weatherSnapshot.issuedAtUtc);
            cmp('validFromUtc', rp.validFromUtc, weatherSnapshot.validFromUtc);
            cmp('validToUtc', rp.validToUtc, weatherSnapshot.validToUtc);
            cmp('horizonHours', rp.horizonHours, weatherSnapshot.horizonHours);
            cmp('tempMeanC', rp.tempMeanC, weatherSnapshot.tempMeanC);
            cmp('tempMinC', rp.tempMinC, weatherSnapshot.tempMinC);
            cmp('tempMaxC', rp.tempMaxC, weatherSnapshot.tempMaxC);
            cmp('humidityPct', rp.humidityPct, weatherSnapshot.humidityPct);
            cmp('windSpeedKmh', rp.windSpeedKmh, weatherSnapshot.windSpeedKmh);
            cmp('raMJm2Day', rp.raMJm2Day, weatherSnapshot.raMJm2Day);
            cmp('rsMJm2Day', rp.rsMJm2Day, weatherSnapshot.rsMJm2Day);
            cmp('etoMethod', rp.etoMethod, weatherSnapshot.etoMethod);

            // Freshness sub-object (all 6 fields)
            cmp('freshness.state', rp.freshness.state, weatherSnapshot.freshness.state);
            cmp(
              'freshness.observedAtUtc',
              rp.freshness.observedAtUtc,
              weatherSnapshot.freshness.observedAtUtc
            );
            cmp(
              'freshness.evaluatedAtUtc',
              rp.freshness.evaluatedAtUtc,
              weatherSnapshot.freshness.evaluatedAtUtc
            );
            cmp(
              'freshness.ageSeconds',
              rp.freshness.ageSeconds,
              weatherSnapshot.freshness.ageSeconds
            );
            cmp(
              'freshness.maxAgeSeconds',
              rp.freshness.maxAgeSeconds,
              weatherSnapshot.freshness.maxAgeSeconds
            );
            cmp(
              'freshness.timezoneCertainty',
              rp.freshness.timezoneCertainty,
              weatherSnapshot.freshness.timezoneCertainty
            );

            // Cache metadata sub-object (all 4 fields)
            cmp(
              'cacheMetadata.fetchedAtUtc',
              rp.cacheMetadata.fetchedAtUtc,
              weatherSnapshot.cacheMetadata.fetchedAtUtc
            );
            cmp(
              'cacheMetadata.expiresAtUtc',
              rp.cacheMetadata.expiresAtUtc,
              weatherSnapshot.cacheMetadata.expiresAtUtc
            );
            cmp(
              'cacheMetadata.fromCache',
              rp.cacheMetadata.fromCache,
              weatherSnapshot.cacheMetadata.fromCache
            );
            cmp(
              'cacheMetadata.providerRequestId',
              rp.cacheMetadata.providerRequestId,
              weatherSnapshot.cacheMetadata.providerRequestId
            );

            if (!rainfallArraysEqual(rp.observedRainfall, weatherSnapshot.observedRainfall)) {
              step6Mismatches.push('observedRainfall');
            }
            if (!rainfallArraysEqual(rp.forecastRainfall, weatherSnapshot.forecastRainfall)) {
              step6Mismatches.push('forecastRainfall');
            }

            let crossCheckFailed = false;
            if (recommendation.evaluatedAtUtc !== evalAt) {
              crossCheckFailed = true;
              failures.push('STEP6_RECOMMENDATION_EVALUATED_AT_MISMATCH');
            }
            if (
              !weatherFreshnessMetricsMatchTrace(
                replayProj.observedFreshnessMetrics,
                trace.observedFreshnessMetrics
              )
            ) {
              crossCheckFailed = true;
              failures.push('STEP6_TRACE_FRESHNESS_METRICS_MISMATCH');
            }

            if (step6Mismatches.length > 0) {
              failures.push(
                `STEP6_PROJECTED_SNAPSHOT_PARITY_MISMATCH:${step6Mismatches.join(',')}`
              );
            }
            step6ProjectorParity = step6Mismatches.length === 0 && !crossCheckFailed;
          }
        } catch {
          step6ProjectorParity = false;
          failures.push('STEP6_WEATHER_SNAPSHOT_INSPECTION_FAILED');
        }
      }
    }
  }

  const cryptographicLinkage =
    step1InputSnapshotHash &&
    step2TraceHash &&
    step3EnvelopeHash !== false &&
    step4RawByteHashes !== false &&
    step5CrossEntityLinkage;

  return {
    ok: failures.length === 0,
    steps: {
      step1InputSnapshotHash,
      step2TraceHash,
      step3EnvelopeHash,
      step4RawByteHashes,
      step5CrossEntityLinkage,
      step6ProjectorParity,
    },
    verificationTiers: {
      cryptographicLinkage,
      projectorReconstruction: step6ProjectorParity,
      fullEngineReplay: 'NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS',
    },
    failures,
  };
}
