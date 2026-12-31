/**
 * ARVUM Phase 1B-2 Increment 1 — Companion Weather Repositories & Offline Replay
 *
 * Strictly additive companion interfaces and pure in-memory implementations.
 * Does NOT modify Phase 1A ArvumRepositories or Phase 1B-1 inMemoryRepositories.ts.
 *
 * GUARANTEES:
 * - Explicit non-empty farmId tenant isolation on every method.
 * - Defensive structuredClone on every read and write.
 * - Single-transition linkSnapshotId preserving envelopeHash immutability.
 * - Trace append verifies recommendation & envelope FK, tenant, and hash parity.
 * - Pure offline verifyRecommendationReplay checks Steps 1–6 end-to-end.
 */

import {
  computeSnapshotHash,
  type ArvumRepositories,
  type DataOrigin,
  type DecisionInputSnapshot,
  type RecommendationRecord,
  type WeatherSnapshot,
} from '../../contracts';
import type {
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

export interface WeatherQueryRepository {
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

function clone<T>(value: T): T {
  return structuredClone(value);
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
  const traceIdByRecommendationId = new Map<string, string>();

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
    if (
      criteria.sinceValidToUtc !== undefined &&
      snap.validToUtc < criteria.sinceValidToUtc
    ) {
      return false;
    }
    return true;
  };

  const weatherQuery: WeatherQueryRepository = {
    async listByFarm(farmId, criteria) {
      assertTenantId(farmId, 'weatherQuery.listByFarm');
      const all = await resolveSnapshotsForFarm(farmId);
      const filtered = all
        .filter((s) => s.farmId === farmId && matchesCriteria(s, criteria))
        .sort((a, b) => (a.validToUtc < b.validToUtc ? 1 : a.validToUtc > b.validToUtc ? -1 : 0));
      const limited =
        criteria?.limit !== undefined && criteria.limit >= 0
          ? filtered.slice(0, criteria.limit)
          : filtered;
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
      const limited =
        options?.limit !== undefined && options.limit >= 0
          ? items.slice(0, options.limit)
          : items;
      return limited.map(clone);
    },

    async append(envelope) {
      assertTenantId(envelope.farmId, 'envelopes.append');
      const check = WeatherIngestionEnvelopeSchema.safeParse(envelope);
      if (!check.success) {
        throw new Error(
          `Invalid WeatherIngestionEnvelope: ${check.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }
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
      if (env.envelopePurpose !== 'ADVISORY_CANDIDATE') {
        throw new Error(
          `Cannot link snapshot to envelope "${envelopeId}" with purpose=${env.envelopePurpose}.`
        );
      }
      if (env.actualModelId === null || env.isMultiModelBlended !== false) {
        throw new Error(
          `Cannot link snapshot to envelope "${envelopeId}" without single attributed actualModelId.`
        );
      }
      const snap = await baseRepos.weather.getById(farmId, weatherSnapshotId);
      if (!snap || snap.farmId !== farmId) {
        throw new Error(
          `WeatherSnapshot "${weatherSnapshotId}" not found for farm "${farmId}".`
        );
      }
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
      const traceId = traceIdByRecommendationId.get(recommendationId);
      if (!traceId) return null;
      const found = tracesById.get(traceId);
      if (!found || found.farmId !== farmId) return null;
      return clone(found);
    },

    async listByFarm(farmId, options) {
      assertTenantId(farmId, 'traces.listByFarm');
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
      const limited =
        options?.limit !== undefined && options.limit >= 0
          ? items.slice(0, options.limit)
          : items;
      return limited.map(clone);
    },

    async append(trace) {
      assertTenantId(trace.farmId, 'traces.append');
      const check = RecommendationEvaluationTraceSchema.safeParse(trace);
      if (!check.success) {
        throw new Error(
          `Invalid RecommendationEvaluationTrace: ${check.error.issues
            .map((i) => `${i.path.join('.')}: ${i.message}`)
            .join('; ')}`
        );
      }
      const valid = check.data;
      if (tracesById.has(valid.id)) {
        throw new Error(`Duplicate RecommendationEvaluationTrace id: ${valid.id}`);
      }
      if (traceIdByRecommendationId.has(valid.recommendationId)) {
        throw new Error(
          `Trace already exists for recommendationId "${valid.recommendationId}" (1:1 constraint).`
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
      traceIdByRecommendationId.set(valid.recommendationId, valid.id);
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
  reprojectEvaluatedAtUtc?: string;
}

export interface ReplayVerificationResult {
  ok: boolean;
  steps: {
    step1InputSnapshotHash: boolean;
    step2TraceHash: boolean;
    step3EnvelopeHash: boolean | 'SKIPPED';
    step4RawByteHashes: boolean | 'SKIPPED';
    step5CrossEntityLinkage: boolean;
    step6ProjectorParity: boolean | 'SKIPPED';
  };
  failures: string[];
}

function rainfallArraysEqual(
  a: ReadonlyArray<WeatherSnapshot['forecastRainfall'][number]>,
  b: ReadonlyArray<WeatherSnapshot['forecastRainfall'][number]>
): boolean {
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
 * Verifies end-to-end tamper-evidence and replay parity across recommendation,
 * trace, envelope, raw HTTP response bytes, and projected WeatherSnapshot v1.
 */
export function verifyRecommendationReplay(
  input: ReplayVerificationInput
): ReplayVerificationResult {
  const failures: string[] = [];
  const { recommendation, trace, envelope, weatherSnapshot } = input;

  // Step 1: DecisionInputSnapshot hash integrity
  const computedInputHash = computeSnapshotHash(recommendation.inputSnapshot);
  const step1InputSnapshotHash =
    computedInputHash === recommendation.inputSnapshotHash;
  if (!step1InputSnapshotHash) {
    failures.push('STEP1_INPUT_SNAPSHOT_HASH_MISMATCH');
  }

  // Step 2: Trace hash integrity
  const computedTraceHash = computeTraceHash(trace);
  const step2TraceHash = computedTraceHash === trace.traceHash;
  if (!step2TraceHash) {
    failures.push('STEP2_TRACE_HASH_MISMATCH');
  }

  // Step 3: Envelope hash integrity (optional)
  let step3EnvelopeHash: boolean | 'SKIPPED' = 'SKIPPED';
  if (envelope != null) {
    const computedEnvHash = computeEnvelopeHash(envelope);
    step3EnvelopeHash = computedEnvHash === envelope.envelopeHash;
    if (!step3EnvelopeHash) {
      failures.push('STEP3_ENVELOPE_HASH_MISMATCH');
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

  // Step 5: Cross-entity linkage & tenant parity
  let step5CrossEntityLinkage = true;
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
  }

  // Step 6: Deterministic projector re-execution parity (optional)
  let step6ProjectorParity: boolean | 'SKIPPED' = 'SKIPPED';
  if (envelope != null && weatherSnapshot != null) {
    const evalAt =
      input.reprojectEvaluatedAtUtc ??
      weatherSnapshot.freshness.evaluatedAtUtc ??
      recommendation.evaluatedAtUtc;
    const replayProj = projectEnvelopeToWeatherSnapshot({
      envelope,
      snapshotId: weatherSnapshot.id,
      evaluatedAtUtc: evalAt,
      forecastRainfallSourceMethod:
        weatherSnapshot.forecastRainfall[0]?.sourceMethod ?? 'GRIDDED_MODEL',
      fromCache: weatherSnapshot.cacheMetadata.fromCache,
    });
    if (!replayProj.ok) {
      step6ProjectorParity = false;
      failures.push(`STEP6_REPROJECTION_REJECTED:${replayProj.reasons.join(',')}`);
    } else {
      const rp = replayProj.snapshot;
      const parity =
        rp.provider === weatherSnapshot.provider &&
        rp.issuedAtUtc === weatherSnapshot.issuedAtUtc &&
        rp.validFromUtc === weatherSnapshot.validFromUtc &&
        rp.validToUtc === weatherSnapshot.validToUtc &&
        rp.tempMeanC === weatherSnapshot.tempMeanC &&
        rp.tempMinC === weatherSnapshot.tempMinC &&
        rp.tempMaxC === weatherSnapshot.tempMaxC &&
        rp.humidityPct === weatherSnapshot.humidityPct &&
        rp.windSpeedKmh === weatherSnapshot.windSpeedKmh &&
        rp.raMJm2Day === weatherSnapshot.raMJm2Day &&
        rp.rsMJm2Day === weatherSnapshot.rsMJm2Day &&
        rp.etoMethod === weatherSnapshot.etoMethod &&
        rainfallArraysEqual(rp.observedRainfall, weatherSnapshot.observedRainfall) &&
        rainfallArraysEqual(rp.forecastRainfall, weatherSnapshot.forecastRainfall);
      step6ProjectorParity = parity;
      if (!parity) {
        failures.push('STEP6_PROJECTED_SNAPSHOT_PARITY_MISMATCH');
      }
    }
  }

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
    failures,
  };
}
