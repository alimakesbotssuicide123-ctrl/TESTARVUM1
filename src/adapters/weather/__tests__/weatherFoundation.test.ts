/**
 * ARVUM Phase 1B-2 Increment 1 — Offline Weather Integration Foundation Test Suite
 *
 * Covers all 16 required test categories strictly offline (zero network I/O).
 */

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import { WeatherSnapshotSchema } from '../../../contracts';
import {
  evaluateFieldDecisionThroughBridge,
  type RainfallSelectionPolicy,
} from '../../engineBridge';
import { createInMemoryRepositories } from '../../inMemoryRepositories';
import {
  OPEN_METEO_MODEL_CATALOG,
  PROJECTOR_VERSION,
  RecommendationEvaluationTraceSchema,
  WeatherIngestionEnvelopeSchema,
  buildRecommendationEvaluationTrace,
  computeEnvelopeHash,
  computeForecastFreshnessMetrics,
  computeRainfallPolicyParamsHash,
  computeTraceHash,
  createInMemoryWeatherFoundationRepositories,
  isModelAdvisoryEligible,
  parseOpenMeteoForecastToEnvelope,
  projectEnvelopeToWeatherSnapshot,
  sha256Bytes,
  verifyRecommendationReplay,
} from '../index';
import {
  HTTP_400_INVALID_MODEL_BYTES,
  INVALID_UTF8_RAW_BYTES,
  MALFORMED_JSON_BYTES,
  NASHIK_CITY_REF_COORDS,
  T_CREATED_UTC,
  T_ECMWF_IFS025_AVAIL_UNIX,
  T_ECMWF_IFS_AVAIL_UNIX,
  T_EVAL_UTC,
  T_FETCH_UTC,
  T_GFS_AVAIL_UNIX,
  T_ICON_AVAIL_UNIX,
  T_RUN_INIT_UNIX,
  T_RUN_INIT_UTC,
  buildBestMatchPayload,
  buildEcmwfIfs025PopMismatchPayload,
  buildEcmwfIfsPayload,
  buildGfsGlobalPayload,
  buildIconGlobalPayload,
  buildMetaBytes,
  makeRealCalibration,
  makeRealReading,
  makeTestFarm,
  makeTestField,
  utf8Bytes,
} from './fixtures';

function nodeSha256(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex');
}

function parseDefaultEcmwf(overrides: Partial<Parameters<typeof parseOpenMeteoForecastToEnvelope>[0]> = {}) {
  const rawResponseBytes =
    overrides.rawResponseBytes ??
    utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ includeAliasedIconSoil: true })));
  const rawMetaBytes =
    overrides.rawMetaBytes !== undefined
      ? overrides.rawMetaBytes
      : buildMetaBytes({ last_run_availability_time: T_ECMWF_IFS_AVAIL_UNIX });

  return parseOpenMeteoForecastToEnvelope({
    id: 'env-ecmwf-01',
    farmId: 'farm-nashik-01',
    requestedPurpose: 'ADVISORY_CANDIDATE',
    origin: 'REAL',
    requestedModelId: 'ecmwf_ifs',
    requestedCoordinates: NASHIK_CITY_REF_COORDS,
    timezone: 'Asia/Kolkata',
    requestedHorizonHours: 48,
    retrievalTimeUtc: T_FETCH_UTC,
    metaRetrievalTimeUtc: rawMetaBytes ? T_FETCH_UTC : null,
    createdAtUtc: T_CREATED_UTC,
    httpStatus: 200,
    rawResponseBytes,
    rawResponseContentType: 'application/json; charset=utf-8',
    metaEndpoint: OPEN_METEO_MODEL_CATALOG.ecmwf_ifs.metaEndpoint,
    rawMetaBytes,
    ...overrides,
  });
}

describe('1. Strict Zod schemas & unknown key rejection', () => {
  it('rejects unknown keys on WeatherIngestionEnvelope and RecommendationEvaluationTrace', () => {
    const parsed = parseDefaultEcmwf();
    const extraKeyEnv = { ...parsed.envelope, unexpectedField: 'boom' };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(extraKeyEnv).success, false);

    const farm = makeTestFarm();
    const field = makeTestField();
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;

    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-01',
      farm,
      field,
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });

    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-01',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      recordedAtUtc: T_EVAL_UTC,
    });
    const extraKeyTrace = { ...trace, extra: 123 };
    assert.equal(RecommendationEvaluationTraceSchema.safeParse(extraKeyTrace).success, false);
  });

  it('rejects mismatched rawResponseHash/rawResponseByteLength pairing and invalid cross-fields', () => {
    const parsed = parseDefaultEcmwf();
    const badRawPair = {
      ...parsed.envelope,
      rawResponseByteLength: null,
    };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(badRawPair).success, false);

    const badBlended = {
      ...parsed.envelope,
      isMultiModelBlended: true,
      // actualModelId still non-null violates cross-field invariant
    };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(badBlended).success, false);
  });
});

describe('2. Raw-byte SHA-256 hashing parity & byte sensitivity', () => {
  it('matches node:crypto SHA-256 on empty, ASCII, JSON, and invalid UTF-8 bytes', () => {
    const vectors = [
      new Uint8Array([]),
      utf8Bytes('weather-integrity-check'),
      utf8Bytes(JSON.stringify(buildEcmwfIfsPayload())),
      INVALID_UTF8_RAW_BYTES,
    ];
    for (const vec of vectors) {
      assert.equal(sha256Bytes(vec), nodeSha256(vec));
    }
  });

  it('produces distinct rawResponseHash for whitespace-reformatted identical JSON', () => {
    const obj = buildEcmwfIfsPayload();
    const compactBytes = utf8Bytes(JSON.stringify(obj));
    const prettyBytes = utf8Bytes(JSON.stringify(obj, null, 2));

    const r1 = parseDefaultEcmwf({ rawResponseBytes: compactBytes });
    const r2 = parseDefaultEcmwf({ rawResponseBytes: prettyBytes });

    assert.notEqual(r1.envelope.rawResponseHash, r2.envelope.rawResponseHash);
    assert.notEqual(r1.envelope.rawResponseByteLength, r2.envelope.rawResponseByteLength);
    assert.equal(r1.envelope.rawResponseHash, nodeSha256(compactBytes));
    assert.equal(r2.envelope.rawResponseHash, nodeSha256(prettyBytes));
    // envelopeHash includes rawResponseHash, so distinct raw bytes change envelopeHash
    assert.notEqual(r1.envelope.envelopeHash, r2.envelope.envelopeHash);
  });

  it('hashes invalid UTF-8 raw bytes faithfully before strict UTF-8 rejection', () => {
    const res = parseDefaultEcmwf({ rawResponseBytes: INVALID_UTF8_RAW_BYTES });
    assert.equal(res.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(res.envelope.failureReasonCode, 'INVALID_UTF8');
    assert.equal(res.envelope.rawResponseHash, nodeSha256(INVALID_UTF8_RAW_BYTES));
    assert.equal(res.envelope.rawResponseByteLength, INVALID_UTF8_RAW_BYTES.byteLength);
  });
});

describe('3. Canonical RFC 8785 envelope & trace hash determinism', () => {
  it('produces identical envelopeHash regardless of array/record insertion order', () => {
    const { envelope } = parseDefaultEcmwf();
    const reversedUnits: Record<string, string> = {};
    for (const key of Object.keys(envelope.originalUnits).reverse()) {
      reversedUnits[key] = envelope.originalUnits[key];
    }
    const permuted = {
      ...envelope,
      originalUnits: reversedUnits,
      variableAvailability: [...envelope.variableAvailability].reverse(),
      modelledSoilMoistureLayers: [...envelope.modelledSoilMoistureLayers].reverse(),
    };
    assert.equal(computeEnvelopeHash(permuted), envelope.envelopeHash);
  });

  it('produces identical traceHash regardless of unresolvedPolicies & flags order', () => {
    const parsed = parseDefaultEcmwf();
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;

    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-01',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });

    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-01',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      recordedAtUtc: T_EVAL_UTC,
    });
    const permuted = {
      ...trace,
      unresolvedPolicies: [...trace.unresolvedPolicies].reverse(),
      observedFreshnessMetrics: {
        ...trace.observedFreshnessMetrics,
        flags: [...trace.observedFreshnessMetrics.flags].reverse(),
      },
    };
    assert.equal(computeTraceHash(permuted), trace.traceHash);
  });
});

describe('4. Approved hash exclusions & digest inclusions', () => {
  it('excludes id, envelopeHash, weatherSnapshotId, primaryEnvelopeId, createdAtUtc from envelopeHash but includes primaryEnvelopeHash', () => {
    const primary = parseDefaultEcmwf({ id: 'env-primary-01' }).envelope;
    const fallbackRes = parseOpenMeteoForecastToEnvelope({
      id: 'env-gfs-fb-01',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'gfs_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildGfsGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.gfs_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_GFS_AVAIL_UNIX }),
      fallbackLineage: {
        isFallback: true,
        primaryRequestedModelId: 'ecmwf_ifs',
        primaryEnvelopeId: primary.id,
        primaryEnvelopeHash: primary.envelopeHash,
        reasonCode: 'MANUAL_OPERATOR_FALLBACK_TEST',
        detail: 'Explicit offline fallback lineage test.',
      },
    });
    const env = fallbackRes.envelope;

    const mutatedExcluded = {
      ...env,
      id: 'env-different-id',
      envelopeHash: '0'.repeat(64),
      weatherSnapshotId: 'wx-linked-later',
      createdAtUtc: '2099-01-01T00:00:00.000Z',
      fallbackLineage: {
        ...env.fallbackLineage,
        primaryEnvelopeId: 'env-primary-renamed',
      },
    };
    assert.equal(computeEnvelopeHash(mutatedExcluded), env.envelopeHash);

    const mutatedDigest = {
      ...env,
      fallbackLineage: {
        ...env.fallbackLineage,
        primaryEnvelopeHash: 'a'.repeat(64),
      },
    };
    assert.notEqual(computeEnvelopeHash(mutatedDigest), env.envelopeHash);
  });

  it('excludes id, traceHash, weatherIngestionEnvelopeId, primaryEnvelopeId, recordedAtUtc from traceHash but includes envelope & primary digests', () => {
    const primary = parseDefaultEcmwf({ id: 'env-primary-01' }).envelope;
    const gfs = parseOpenMeteoForecastToEnvelope({
      id: 'env-gfs-fb-02',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'gfs_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildGfsGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.gfs_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_GFS_AVAIL_UNIX }),
      fallbackLineage: {
        isFallback: true,
        primaryRequestedModelId: 'ecmwf_ifs',
        primaryEnvelopeId: primary.id,
        primaryEnvelopeHash: primary.envelopeHash,
        reasonCode: 'TEST_REASON',
        detail: null,
      },
    }).envelope;

    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: gfs,
      snapshotId: 'wx-gfs-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;

    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-gfs-01',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });

    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-gfs-01',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      recordedAtUtc: T_EVAL_UTC,
    });

    const mutatedExcluded = {
      ...trace,
      id: 'trc-different-id',
      traceHash: '0'.repeat(64),
      weatherIngestionEnvelopeId: 'env-renamed',
      recordedAtUtc: '2099-01-01T00:00:00.000Z',
      fallbackLineage: trace.fallbackLineage
        ? { ...trace.fallbackLineage, primaryEnvelopeId: 'env-primary-renamed' }
        : null,
    };
    assert.equal(computeTraceHash(mutatedExcluded), trace.traceHash);

    const mutatedEnvDigest = {
      ...trace,
      weatherIngestionEnvelopeHash: 'b'.repeat(64),
    };
    assert.notEqual(computeTraceHash(mutatedEnvDigest), trace.traceHash);

    const mutatedPrimaryDigest = {
      ...trace,
      fallbackLineage: trace.fallbackLineage
        ? { ...trace.fallbackLineage, primaryEnvelopeHash: 'c'.repeat(64) }
        : null,
    };
    assert.notEqual(computeTraceHash(mutatedPrimaryDigest), trace.traceHash);
  });
});

describe('5. Null vs 0 preservation & undefined unit sentinel', () => {
  it('preserves 0mm dry rainfall distinct from null incomplete rainfall window', () => {
    const dry = parseDefaultEcmwf();
    assert.equal(dry.envelope.precipitationSummary?.totalMmOrNull, 0);

    const partialPrecip = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(
          buildEcmwfIfsPayload({
            precipAtHour: (i) => (i === 5 ? null : 0),
          })
        )
      ),
    });
    assert.equal(partialPrecip.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.equal(partialPrecip.envelope.precipitationSummary?.nonNullCount, 23);

    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: partialPrecip.envelope,
      snapshotId: 'wx-null-rain',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    assert.equal(proj.snapshot.forecastRainfall[0].totalMm, null);
  });

  it('handles Open-Meteo "undefined" soil unit sentinel as unavailable null array', () => {
    const res = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(buildEcmwfIfsPayload({ undefinedUnitSoilLayer: true }))
      ),
    });
    assert.equal(res.envelope.originalUnits['hourly.soil_moisture_0_to_10cm'], 'undefined');
    const layer = res.envelope.modelledSoilMoistureLayers.find(
      (l) => l.layerName === 'soil_moisture_0_to_10cm'
    );
    assert.ok(layer);
    assert.equal(layer.presentCount, 0);
    assert.equal(layer.valuesSummary.firstValueM3M3, null);
    assert.equal(layer.valuesSummary.meanValueM3M3, null);
  });
});

describe('6. All 6 model attribution categories, advisory eligibility, soil aliasing & +12h pop mismatch', () => {
  it('covers all 6 modelAttributionBasis categories explicitly', () => {
    // 1. EXPLICIT_RESPONSE_FIELD
    const explicit = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(buildEcmwfIfsPayload({ explicitModelField: 'ecmwf_ifs' }))
      ),
      rawMetaBytes: null,
    });
    assert.equal(explicit.envelope.modelAttributionBasis, 'EXPLICIT_RESPONSE_FIELD');
    assert.equal(explicit.envelope.actualModelId, 'ecmwf_ifs');
    assert.equal(explicit.projectionEligible, true);

    // 2. REQUEST_PLUS_META_CORROBORATED
    const metaCorroborated = parseDefaultEcmwf();
    assert.equal(metaCorroborated.envelope.modelAttributionBasis, 'REQUEST_PLUS_META_CORROBORATED');
    assert.equal(metaCorroborated.envelope.actualModelId, 'ecmwf_ifs');
    assert.equal(metaCorroborated.projectionEligible, true);

    // 3. REQUEST_ONLY_UNCORROBORATED
    const uncorroborated = parseDefaultEcmwf({ rawMetaBytes: null });
    assert.equal(uncorroborated.envelope.modelAttributionBasis, 'REQUEST_ONLY_UNCORROBORATED');
    assert.equal(uncorroborated.envelope.actualModelId, null);
    assert.equal(uncorroborated.projectionEligible, false);

    // 4. BLENDED_UNATTRIBUTED (best_match)
    const blended = parseOpenMeteoForecastToEnvelope({
      id: 'env-best-match',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'best_match',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildBestMatchPayload())),
    });
    assert.equal(blended.envelope.modelAttributionBasis, 'BLENDED_UNATTRIBUTED');
    assert.equal(blended.envelope.envelopePurpose, 'RESEARCH_ONLY');
    assert.equal(blended.envelope.actualModelId, null);
    assert.equal(blended.envelope.isMultiModelBlended, true);
    assert.equal(blended.projectionEligible, false);
    assert.ok(blended.blockedReasons.includes('BLENDED_MODEL_NOT_ADVISORY_ELIGIBLE'));

    // 5. CONTRADICTORY (mismatched metaEndpoint)
    const contradictory = parseDefaultEcmwf({
      metaEndpoint: 'https://api.open-meteo.com/data/dwd_icon/static/meta.json',
    });
    assert.equal(contradictory.envelope.modelAttributionBasis, 'CONTRADICTORY');
    assert.equal(contradictory.envelope.actualModelId, null);
    assert.equal(contradictory.projectionEligible, false);
    assert.ok(contradictory.contradictions.some((c) => c.startsWith('META_ENDPOINT_MISMATCH')));

    // 6. UNAVAILABLE (HTTP 400 error JSON)
    const unavailable = parseDefaultEcmwf({
      httpStatus: 400,
      rawResponseBytes: HTTP_400_INVALID_MODEL_BYTES,
      rawMetaBytes: null,
    });
    assert.equal(unavailable.envelope.modelAttributionBasis, 'UNAVAILABLE');
    assert.equal(unavailable.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(unavailable.envelope.failureReasonCode, 'HTTP_ERROR_400');
    assert.equal(unavailable.envelope.rawResponseHash, nodeSha256(HTTP_400_INVALID_MODEL_BYTES));
  });

  it('forces icon_global and icon_seamless to RESEARCH_ONLY and blocks advisory projection', () => {
    assert.equal(isModelAdvisoryEligible('best_match'), false);
    assert.equal(isModelAdvisoryEligible('icon_global'), false);
    assert.equal(isModelAdvisoryEligible('icon_seamless'), false);
    assert.equal(isModelAdvisoryEligible('ecmwf_ifs'), true);
    assert.equal(isModelAdvisoryEligible('gfs_global'), true);

    const icon = parseOpenMeteoForecastToEnvelope({
      id: 'env-icon-01',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'icon_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildIconGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.icon_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_ICON_AVAIL_UNIX }),
    });
    assert.equal(icon.envelope.envelopePurpose, 'RESEARCH_ONLY');
    assert.equal(icon.projectionEligible, false);
    assert.ok(icon.blockedReasons.includes('MODEL_RESTRICTED_TO_RESEARCH_ONLY'));
    assert.equal(icon.envelope.precipitationProbability?.horizonMismatchHours, 12);
    assert.equal(
      icon.envelope.precipitationProbability?.attributionStatus,
      'AUXILIARY_UNATTRIBUTED_SOURCE'
    );

    const rejected = projectEnvelopeToWeatherSnapshot({
      envelope: icon.envelope,
      snapshotId: 'wx-icon-illegal',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(rejected.ok, false);
  });

  it('detects silent ECMWF soil-layer aliasing and +12h precipitation_probability mismatch', () => {
    const ifs = parseDefaultEcmwf();
    assert.ok(
      ifs.aliasedSoilLayers.some(
        (a) => a.layerName === 'soil_moisture_0_to_1cm' && a.aliasedTo === 'soil_moisture_0_to_7cm'
      )
    );
    assert.ok(
      ifs.aliasedSoilLayers.some(
        (a) => a.layerName === 'soil_moisture_9_to_27cm' && a.aliasedTo === 'soil_moisture_7_to_28cm'
      )
    );
    assert.ok(
      ifs.aliasedSoilLayers.some(
        (a) => a.layerName === 'soil_moisture_27_to_81cm' && a.aliasedTo === 'soil_moisture_28_to_100cm'
      )
    );

    const ifs025 = parseOpenMeteoForecastToEnvelope({
      id: 'env-ifs025-01',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'ecmwf_ifs025',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildEcmwfIfs025PopMismatchPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.ecmwf_ifs025.metaEndpoint,
      rawMetaBytes: buildMetaBytes({
        last_run_availability_time: T_ECMWF_IFS025_AVAIL_UNIX,
        temporal_resolution_seconds: 10800,
      }),
    });
    assert.equal(ifs025.envelope.precipitationProbability?.horizonMismatchHours, 12);
    assert.equal(
      ifs025.envelope.precipitationProbability?.attributionStatus,
      'AUXILIARY_UNATTRIBUTED_SOURCE'
    );
  });

  it('tracks trailing null truncation counts on variableAvailability', () => {
    const truncated = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(buildEcmwfIfsPayload({ hours: 48, trailingNullHours: 6 }))
      ),
    });
    const temp = truncated.envelope.variableAvailability.find(
      (v) => v.variableName === 'temperature_2m'
    );
    assert.ok(temp);
    assert.equal(temp.presentCount, 42);
    assert.equal(temp.totalCount, 48);
    assert.equal(temp.isTruncated, true);
  });
});

describe('7. Forecast vs observed rainfall separation & REVIEW gate without policy', () => {
  it('keeps observedRainfall empty for FORECAST snapshots and gates bridge with REVIEW when no rainfall policy supplied', () => {
    const wetRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(
          buildEcmwfIfsPayload({
            precipAtHour: (i) => (i < 12 ? 1.5 : 0),
            rainAtHour: (i) => (i < 12 ? 1.5 : 0),
          })
        )
      ),
    });
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: wetRes.envelope,
      snapshotId: 'wx-wet-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;

    assert.deepEqual(proj.snapshot.observedRainfall, []);
    assert.equal(proj.snapshot.forecastRainfall[0].window, 'FORECAST_NEXT_24H');
    assert.equal(proj.snapshot.forecastRainfall[0].totalMm, 18);

    const reviewOut = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-wet-review',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    assert.equal(reviewOut.record.status, 'REVIEW');
    assert.ok(reviewOut.record.reasonCodes.includes('RAINFALL_POLICY_UNRESOLVED'));
  });
});

describe('8. Rs vs Ra separation', () => {
  it('maps shortwaveRadiationSumMJm2 strictly to rsMJm2Day and leaves raMJm2Day null', () => {
    const { envelope } = parseDefaultEcmwf();
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope,
      snapshotId: 'wx-rad-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    assert.equal(proj.snapshot.rsMJm2Day, 16.24);
    assert.equal(proj.snapshot.raMJm2Day, null);
  });
});

describe('9. ET0 vs ETc separation & audit-only provider ET0', () => {
  it('retains provider ET0 strictly in envelope (ECMWF 3.68 vs GFS 4.45) and projects etoMethod=NONE', () => {
    const ecmwf = parseDefaultEcmwf();
    const gfs = parseOpenMeteoForecastToEnvelope({
      id: 'env-gfs-eto',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'REAL',
      requestedModelId: 'gfs_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildGfsGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.gfs_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_GFS_AVAIL_UNIX }),
    });

    assert.equal(ecmwf.envelope.providerEtoMmDay?.valueMmDay, 3.68);
    assert.equal(gfs.envelope.providerEtoMmDay?.valueMmDay, 4.45);

    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: ecmwf.envelope,
      snapshotId: 'wx-eto-check',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    assert.equal(proj.snapshot.etoMethod, 'NONE');
  });
});

describe('10. Modelled soil moisture isolation', () => {
  it('tags all layers MODELLED_NWP_ONLY and detects non-native distinct soil schemes as CONTRADICTORY', () => {
    const { envelope } = parseDefaultEcmwf();
    assert.ok(envelope.modelledSoilMoistureLayers.length > 0);
    for (const layer of envelope.modelledSoilMoistureLayers) {
      assert.equal(layer.classification, 'MODELLED_NWP_ONLY');
    }

    // Distinct non-native GFS soil layer inside an ECMWF request triggers CONTRADICTORY.
    const bad = buildEcmwfIfsPayload();
    (bad.hourly as Record<string, unknown>).soil_moisture_0_to_10cm = Array(48).fill(0.12);
    (bad.hourly_units as Record<string, string>).soil_moisture_0_to_10cm = 'm³/m³';
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(bad)) });
    assert.equal(res.envelope.modelAttributionBasis, 'CONTRADICTORY');
    assert.ok(res.contradictions.some((c) => c.includes('NON_NATIVE_SOIL_SCHEME_PRESENT')));
  });
});

describe('11. Timestamps & 4-metric freshness calculator', () => {
  it('computes all 4 metrics accurately, flags future clock skew without clamping to 0, and keeps thresholds unset as UNKNOWN', () => {
    const full = computeForecastFreshnessMetrics({
      evaluatedAtUtc: '2026-12-29T14:00:00.000Z',
      modelInitializationTimeUtc: T_RUN_INIT_UTC,
      modelAvailabilityTimeUtc: '2026-12-29T12:09:25.000Z',
      retrievalTimeUtc: T_FETCH_UTC,
      coreCoverageStartUtc: '2026-12-29T00:00:00.000Z',
      coreCoverageEndUtc: '2026-12-30T23:00:00.000Z',
      targetWindowStartUtc: '2026-12-29T00:00:00.000Z',
      targetWindowEndUtc: '2026-12-29T23:00:00.000Z',
    });
    assert.equal(full.state, 'UNKNOWN');
    assert.equal(full.maxRunAgeSeconds, null);
    assert.equal(full.maxCacheAgeSeconds, null);
    assert.equal(full.modelRunAgeSeconds, 8 * 3600);
    assert.equal(full.providerPublicationLagSeconds, T_ECMWF_IFS_AVAIL_UNIX - T_RUN_INIT_UNIX);
    assert.equal(full.cacheFetchAgeSeconds, 1800);
    assert.equal(full.forecastCoverageState, 'COVERAGE_FULL');

    // Negative clock skew (evaluatedAtUtc BEFORE modelInit)
    const skewed = computeForecastFreshnessMetrics({
      evaluatedAtUtc: '2026-12-29T05:00:00.000Z',
      modelInitializationTimeUtc: T_RUN_INIT_UTC,
      modelAvailabilityTimeUtc: '2026-12-29T12:09:25.000Z',
      retrievalTimeUtc: T_FETCH_UTC,
      coreCoverageStartUtc: '2026-12-29T00:00:00.000Z',
      coreCoverageEndUtc: '2026-12-30T23:00:00.000Z',
      targetWindowStartUtc: '2026-12-29T00:00:00.000Z',
      targetWindowEndUtc: '2026-12-29T23:00:00.000Z',
      policy: {
        policyVersion: 'test-v1',
        maxRunAgeSeconds: 86400,
        maxCacheAgeSeconds: 86400,
      },
    });
    assert.equal(skewed.state, 'UNKNOWN');
    assert.equal(skewed.modelRunAgeSeconds, null);
    assert.equal(skewed.cacheFetchAgeSeconds, null);
    assert.ok(skewed.flags.includes('INVALID_FUTURE_TIMESTAMP'));

    // Projector rejects future-skewed evaluation timestamp cleanly
    const parsed = parseDefaultEcmwf();
    const rej = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-skew',
      evaluatedAtUtc: '2026-12-29T05:00:00.000Z',
    });
    assert.equal(rej.ok, false);
    if (!rej.ok) {
      assert.ok(rej.reasons.includes('INVALID_FUTURE_TIMESTAMP'));
    }

    // Coverage states: PARTIAL, EXPIRED, UNKNOWN
    const partial = computeForecastFreshnessMetrics({
      evaluatedAtUtc: T_EVAL_UTC,
      modelInitializationTimeUtc: T_RUN_INIT_UTC,
      modelAvailabilityTimeUtc: null,
      retrievalTimeUtc: T_FETCH_UTC,
      coreCoverageStartUtc: '2026-12-29T06:00:00.000Z',
      coreCoverageEndUtc: '2026-12-29T18:00:00.000Z',
      targetWindowStartUtc: '2026-12-29T00:00:00.000Z',
      targetWindowEndUtc: '2026-12-29T23:00:00.000Z',
    });
    assert.equal(partial.forecastCoverageState, 'COVERAGE_PARTIAL');

    const expired = computeForecastFreshnessMetrics({
      evaluatedAtUtc: T_EVAL_UTC,
      modelInitializationTimeUtc: T_RUN_INIT_UTC,
      modelAvailabilityTimeUtc: null,
      retrievalTimeUtc: T_FETCH_UTC,
      coreCoverageStartUtc: '2026-12-28T00:00:00.000Z',
      coreCoverageEndUtc: '2026-12-28T12:00:00.000Z',
      targetWindowStartUtc: '2026-12-29T00:00:00.000Z',
      targetWindowEndUtc: '2026-12-29T23:00:00.000Z',
    });
    assert.equal(expired.forecastCoverageState, 'COVERAGE_EXPIRED');
  });
});

describe('12. REAL vs SIMULATED_PRESET / DEMO isolation', () => {
  it('rejects REAL origin with SIMULATED_PRESET rainfall and blocks DEMO weather in REAL_ADVISORY', () => {
    const { envelope } = parseDefaultEcmwf({ origin: 'REAL' });
    const badProj = projectEnvelopeToWeatherSnapshot({
      envelope,
      snapshotId: 'wx-bad-sim',
      evaluatedAtUtc: T_EVAL_UTC,
      forecastRainfallSourceMethod: 'SIMULATED_PRESET',
    });
    assert.equal(badProj.ok, false);
    if (!badProj.ok) {
      assert.ok(badProj.reasons.includes('REAL_ORIGIN_CANNOT_USE_SIMULATED_PRESET_RAINFALL'));
    }

    const demoEnv = parseDefaultEcmwf({ id: 'env-demo-01', origin: 'DEMO' });
    const demoProj = projectEnvelopeToWeatherSnapshot({
      envelope: demoEnv.envelope,
      snapshotId: 'wx-demo-01',
      evaluatedAtUtc: T_EVAL_UTC,
      forecastRainfallSourceMethod: 'SIMULATED_PRESET',
    });
    assert.equal(demoProj.ok, true);
    if (!demoProj.ok) return;

    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-demo-block',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: demoProj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    assert.equal(out.record.status, 'REVIEW');
    assert.ok(out.record.reasonCodes.includes('NON_REAL_WEATHER_IN_REAL_CONTEXT'));
  });
});

describe('13. Tenant isolation, defensive cloning, single-transition linking & FK checks', () => {
  it('enforces farmId isolation, single-transition linkSnapshotId, and recommendation/envelope FK checks', async () => {
    const base = createInMemoryRepositories();
    const repos = createInMemoryWeatherFoundationRepositories(base);

    const farmA = makeTestFarm({ id: 'farm-A' });
    const farmB = makeTestFarm({ id: 'farm-B' });
    await base.farms.save(farmA);
    await base.farms.save(farmB);
    await base.fields.save(makeTestField({ id: 'fld-A', farmId: 'farm-A' }));

    await assert.rejects(() => repos.envelopes.getById('', 'env-1'));
    await assert.rejects(() => repos.weatherQuery.listByFarm('   '));
    await assert.rejects(() => repos.traces.getById('', 'trc-1'));

    const envA = parseDefaultEcmwf({ id: 'env-A', farmId: 'farm-A' }).envelope;
    await repos.envelopes.append(envA);
    assert.equal(await repos.envelopes.getById('farm-B', 'env-A'), null);
    assert.equal(await repos.envelopes.getByHash('farm-B', envA.envelopeHash), null);
    assert.equal((await repos.envelopes.listByFarm('farm-B')).length, 0);

    // Defensive clone check
    const fetched = await repos.envelopes.getById('farm-A', 'env-A');
    assert.ok(fetched);
    fetched.requestedModelId = 'MUTATED';
    const refetched = await repos.envelopes.getById('farm-A', 'env-A');
    assert.equal(refetched?.requestedModelId, 'ecmwf_ifs');

    // Duplicate ID rejected
    await assert.rejects(() => repos.envelopes.append(envA));

    // Project and link snapshot
    const projA = projectEnvelopeToWeatherSnapshot({
      envelope: envA,
      snapshotId: 'wx-A-1',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(projA.ok, true);
    if (!projA.ok) return;
    await base.weather.append(projA.snapshot);

    // Cross-tenant link rejected
    await assert.rejects(() => repos.envelopes.linkSnapshotId('farm-B', 'env-A', 'wx-A-1'));

    // Valid link preserves envelopeHash
    const linked = await repos.envelopes.linkSnapshotId('farm-A', 'env-A', 'wx-A-1');
    assert.equal(linked.weatherSnapshotId, 'wx-A-1');
    assert.equal(linked.envelopeHash, envA.envelopeHash);

    // Re-link to same ID is idempotent; re-link to different ID rejected
    const relinkSame = await repos.envelopes.linkSnapshotId('farm-A', 'env-A', 'wx-A-1');
    assert.equal(relinkSame.weatherSnapshotId, 'wx-A-1');

    const envA2 = parseDefaultEcmwf({
      id: 'env-A-2',
      farmId: 'farm-A',
      rawResponseBytes: utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ hours: 72 }))),
    }).envelope;
    const projA2 = projectEnvelopeToWeatherSnapshot({
      envelope: envA2,
      snapshotId: 'wx-A-2',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(projA2.ok, true);
    if (!projA2.ok) return;
    await base.weather.append(projA2.snapshot);
    await assert.rejects(() => repos.envelopes.linkSnapshotId('farm-A', 'env-A', 'wx-A-2'));

    // Query repository filters cleanly
    const found = await repos.weatherQuery.getLatestMatching('farm-A', {
      kind: 'FORECAST',
      origin: 'REAL',
      provider: 'open-meteo:ecmwf_ifs',
    });
    assert.ok(found);
    assert.equal(found.id, 'wx-A-2');
    assert.equal(
      await repos.weatherQuery.getLatestMatching('farm-A', { origin: 'DEMO' }),
      null
    );
  });
});

describe('14. Deterministic projection & FAILED_ATTEMPT malformed payloads', () => {
  it('validates projected snapshots against frozen WeatherSnapshotSchema and stores malformed JSON as FAILED_ATTEMPT', () => {
    const okRes = parseDefaultEcmwf();
    const p1 = projectEnvelopeToWeatherSnapshot({
      envelope: okRes.envelope,
      snapshotId: 'wx-det-1',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    const p2 = projectEnvelopeToWeatherSnapshot({
      envelope: okRes.envelope,
      snapshotId: 'wx-det-1',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    if (!p1.ok || !p2.ok) return;
    assert.equal(p1.projectorVersion, PROJECTOR_VERSION);
    assert.deepEqual(p1.snapshot, p2.snapshot);
    assert.equal(WeatherSnapshotSchema.safeParse(p1.snapshot).success, true);
    assert.equal(p1.linkedEnvelope.envelopeHash, okRes.envelope.envelopeHash);

    const malformed = parseDefaultEcmwf({
      id: 'env-malformed',
      rawResponseBytes: MALFORMED_JSON_BYTES,
      rawMetaBytes: null,
    });
    assert.equal(malformed.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(malformed.envelope.failureReasonCode, 'INVALID_JSON');
    assert.equal(malformed.envelope.rawResponseHash, nodeSha256(MALFORMED_JSON_BYTES));
  });
});

describe('15 & 16. End-to-end trace integrity, recommendation linkage & offline replay Steps 1–6', () => {
  it('passes full Steps 1–6 replay verification with applied rainfall policy metadata and catches tampering', async () => {
    const rawResponseBytes = utf8Bytes(
      JSON.stringify(buildEcmwfIfsPayload({ includeAliasedIconSoil: true }))
    );
    const rawMetaBytes = buildMetaBytes({ last_run_availability_time: T_ECMWF_IFS_AVAIL_UNIX });

    const parsed = parseDefaultEcmwf({
      id: 'env-e2e-01',
      rawResponseBytes,
      rawMetaBytes,
    });
    assert.equal(parsed.projectionEligible, true);

    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-e2e-01',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;

    const policyParams = { window: 'FORECAST_NEXT_24H', holdThresholdMm: 5 };
    const rainfallPolicy: RainfallSelectionPolicy = {
      policyId: 'test-forecast-24h-policy',
      selectRainfall: ({ weather }) => {
        const win = weather.forecastRainfall.find((w) => w.window === 'FORECAST_NEXT_24H');
        return win
          ? {
              kind: 'SELECTED',
              sourceBucket: 'FORECAST',
              window: win,
              policyId: 'test-forecast-24h-policy',
            }
          : { kind: 'NONE_AVAILABLE', policyId: 'test-forecast-24h-policy' };
      },
    };

    const farm = makeTestFarm();
    const field = makeTestField();
    const reading = makeRealReading();
    const calibration = makeRealCalibration();

    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-e2e-01',
      farm,
      field,
      reading,
      calibration,
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
      rainfallPolicy,
    });

    // Missing rainfallPolicyMeta when policy was applied must throw
    assert.throws(() =>
      buildRecommendationEvaluationTrace({
        id: 'trc-bad',
        bridgeOutput: bridge,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: proj.snapshot,
        recordedAtUtc: T_EVAL_UTC,
      })
    );

    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-e2e-01',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      rainfallPolicyMeta: {
        policyId: 'test-forecast-24h-policy',
        version: '1.0.0-test',
        params: policyParams,
      },
      recordedAtUtc: T_EVAL_UTC,
    });
    assert.equal(
      trace.rainfallPolicyParamsHash,
      computeRainfallPolicyParamsHash(policyParams)
    );
    assert.equal(trace.weatherIngestionEnvelopeHash, proj.linkedEnvelope.envelopeHash);

    // Persist through base + companion repositories and enforce 1:1 trace uniqueness
    const base = createInMemoryRepositories();
    const repos = createInMemoryWeatherFoundationRepositories(base);
    await base.farms.save(farm);
    await base.fields.save(field);
    await base.weather.append(proj.snapshot);
    await base.recommendations.append(bridge.record);
    await repos.envelopes.append(proj.linkedEnvelope);
    await repos.traces.append(trace);
    await assert.rejects(() => repos.traces.append({ ...trace, id: 'trc-dup-rec' }));

    // Full Steps 1–6 replay verification PASS
    const replayOk = verifyRecommendationReplay({
      recommendation: bridge.record,
      trace,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      rawResponseBytes,
      rawMetaBytes,
      reprojectEvaluatedAtUtc: T_EVAL_UTC,
      reprojectFromCache: false,
      reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
    });
    assert.equal(replayOk.ok, true);
    assert.equal(replayOk.steps.step1InputSnapshotHash, true);
    assert.equal(replayOk.steps.step2TraceHash, true);
    assert.equal(replayOk.steps.step3EnvelopeHash, true);
    assert.equal(replayOk.steps.step4RawByteHashes, true);
    assert.equal(replayOk.steps.step5CrossEntityLinkage, true);
    assert.equal(replayOk.steps.step6ProjectorParity, true);

    // Tampered raw byte fails Step 4
    const tamperedBytes = new Uint8Array(rawResponseBytes);
    tamperedBytes[0] = tamperedBytes[0] ^ 0x01;
    const replayBadRaw = verifyRecommendationReplay({
      recommendation: bridge.record,
      trace,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      rawResponseBytes: tamperedBytes,
      rawMetaBytes,
      reprojectEvaluatedAtUtc: T_EVAL_UTC,
      reprojectFromCache: false,
      reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
    });
    assert.equal(replayBadRaw.ok, false);
    assert.equal(replayBadRaw.steps.step4RawByteHashes, false);
    assert.ok(replayBadRaw.failures.includes('STEP4_RAW_RESPONSE_BYTE_HASH_MISMATCH'));

    // Tampered projected snapshot fails Step 6
    const replayBadSnap = verifyRecommendationReplay({
      recommendation: bridge.record,
      trace,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: { ...proj.snapshot, rsMJm2Day: 99.9 },
      rawResponseBytes,
      rawMetaBytes,
      reprojectEvaluatedAtUtc: T_EVAL_UTC,
      reprojectFromCache: false,
      reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
    });
    assert.equal(replayBadSnap.ok, false);
    assert.equal(replayBadSnap.steps.step6ProjectorParity, false);
    assert.equal(
      replayOk.verificationTiers.fullEngineReplay,
      'NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS'
    );
  });
});

// =============================================================================
// Prompt 08B — Targeted Remediation & Regression Hardening Tests (F-01..F-19)
// =============================================================================

describe('17. Prompt 08B: NIST FIPS 180-4 SHA-256 vectors & padding boundaries', () => {
  it('matches official NIST vectors and 55/56/64/65/119/120/128-byte boundaries', () => {
    // Official FIPS 180-4 vectors
    assert.equal(
      sha256Bytes(utf8Bytes('')),
      'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855'
    );
    assert.equal(
      sha256Bytes(utf8Bytes('abc')),
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad'
    );
    assert.equal(
      sha256Bytes(utf8Bytes('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')),
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1'
    );
    for (const len of [55, 56, 63, 64, 65, 119, 120, 128, 257]) {
      const buf = new Uint8Array(len);
      for (let i = 0; i < len; i += 1) buf[i] = (i * 37 + 13) & 0xff;
      assert.equal(sha256Bytes(buf), nodeSha256(buf), `mismatch at length ${len}`);
    }
  });
});

describe('18. Prompt 08B: F-01 model attribution spoofing prevention', () => {
  it('prevents unknown requestedModelId + explicit best_match / icon_global / gfs_global / unlisted response model from becoming ADVISORY_CANDIDATE', () => {
    const cases: Array<{
      requested: string;
      responseModel: string;
      expectedBasis: string;
      expectedPurpose: string;
    }> = [
      {
        requested: 'unknown_vendor_model',
        responseModel: 'best_match',
        expectedBasis: 'BLENDED_UNATTRIBUTED',
        expectedPurpose: 'RESEARCH_ONLY',
      },
      {
        requested: 'unknown_vendor_model',
        responseModel: 'icon_global',
        expectedBasis: 'CONTRADICTORY',
        expectedPurpose: 'RESEARCH_ONLY',
      },
      {
        requested: 'unknown_vendor_model',
        responseModel: 'gfs_global',
        expectedBasis: 'CONTRADICTORY',
        expectedPurpose: 'ADVISORY_CANDIDATE',
      },
      {
        requested: 'ecmwf_ifs',
        responseModel: 'spoofed_unlisted_model',
        expectedBasis: 'CONTRADICTORY',
        expectedPurpose: 'ADVISORY_CANDIDATE',
      },
    ];

    for (const c of cases) {
      const payload = buildEcmwfIfsPayload({ explicitModelField: c.responseModel });
      const res = parseDefaultEcmwf({
        requestedModelId: c.requested,
        rawResponseBytes: utf8Bytes(JSON.stringify(payload)),
        rawMetaBytes: null,
        metaEndpoint: null,
      });
      assert.equal(res.envelope.modelAttributionBasis, c.expectedBasis, `${c.requested}/${c.responseModel}`);
      assert.equal(res.envelope.envelopePurpose, c.expectedPurpose, `${c.requested}/${c.responseModel}`);
      assert.equal(res.envelope.actualModelId, null, `${c.requested}/${c.responseModel}`);
      assert.equal(res.projectionEligible, false, `${c.requested}/${c.responseModel}`);
    }
  });
});

describe('19. Prompt 08B: F-02 strict timestamp calendar & UTC timezone safety', () => {
  it('rejects calendar rollover (2026-02-31), invalid months/hours, and loose Date.parse strings', () => {
    for (const badTime of [
      '2026-02-31T00:00',
      '2026-13-01T00:00',
      '2026-12-29T25:00',
      'Dec 29, 2026 00:00',
    ]) {
      const payload = buildEcmwfIfsPayload({ hours: 4 });
      ((payload.hourly as Record<string, unknown>).time as string[])[1] = badTime;
      const res = parseDefaultEcmwf({
        rawResponseBytes: utf8Bytes(JSON.stringify(payload)),
      });
      assert.equal(res.envelope.envelopePurpose, 'FAILED_ATTEMPT', badTime);
      assert.equal(res.envelope.failureReasonCode, 'INVALID_HOURLY_TIMESTAMP', badTime);
    }
  });

  it('accepts explicit Z and +05:30 offset timestamps and rejects non-UTC/DST response metadata', () => {
    // Explicit offset normalized to UTC
    const offsetPayload = buildEcmwfIfsPayload({ hours: 2 });
    (offsetPayload.hourly as Record<string, unknown>).time = [
      '2026-12-29T05:30:00+05:30',
      '2026-12-29T01:00:00Z',
    ];
    const okRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(JSON.stringify(offsetPayload)),
      requestedHorizonHours: 2,
    });
    assert.equal(okRes.envelope.validFromUtc, '2026-12-29T00:00:00.000Z');
    assert.equal(okRes.envelope.validToUtc, '2026-12-29T01:00:00.000Z');

    // Non-zero utc_offset_seconds / DST timezone rejected cleanly
    const dstPayload = buildEcmwfIfsPayload({ hours: 2 });
    dstPayload.utc_offset_seconds = -18000;
    dstPayload.timezone = 'America/New_York';
    const dstRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(JSON.stringify(dstPayload)),
    });
    assert.equal(dstRes.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(dstRes.envelope.failureReasonCode, 'UNSUPPORTED_NON_UTC_TIMEZONE');

    // Invalid timezone metadata type rejected
    const badTzPayload = buildEcmwfIfsPayload({ hours: 2 });
    badTzPayload.utc_offset_seconds = 1.5;
    const badTzRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(JSON.stringify(badTzPayload)),
    });
    assert.equal(badTzRes.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(badTzRes.envelope.failureReasonCode, 'INVALID_TIMEZONE_METADATA');
  });
});

describe('20. Prompt 08B: F-03 rainfall window contiguity, duplicates, irregular steps, negatives & units', () => {
  it('marks rainfall unresolved (null) and blocks projection on dropped hour, duplicate timestamp, irregular step, negative value, and wrong unit', () => {
    // Dropped hour 01:00 (step becomes 2h between index 0 and 1)
    const dropped = buildEcmwfIfsPayload({ hours: 48 });
    const hourlyDrop = dropped.hourly as Record<string, unknown>;
    for (const [k, v] of Object.entries(hourlyDrop)) {
      if (Array.isArray(v)) v.splice(1, 1);
      hourlyDrop[k] = v;
    }
    const dropRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(dropped)) });
    assert.equal(dropRes.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.equal(dropRes.projectionEligible, false);
    assert.ok(dropRes.blockedReasons.some((r) => r.startsWith('HOURLY_TIMESTAMP_DISCONTINUITY')));

    // Duplicate timestamp
    const dup = buildEcmwfIfsPayload({ hours: 48 });
    ((dup.hourly as Record<string, unknown>).time as string[])[3] =
      ((dup.hourly as Record<string, unknown>).time as string[])[2];
    const dupRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(dup)) });
    assert.equal(dupRes.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.equal(dupRes.projectionEligible, false);
    assert.ok(dupRes.blockedReasons.some((r) => r.includes('DUPLICATE_TIMESTAMP')));

    // Negative precipitation value must NOT be silently skipped
    const negRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(
        JSON.stringify(buildEcmwfIfsPayload({ precipAtHour: (i) => (i === 4 ? -1.5 : 0.2) }))
      ),
    });
    assert.equal(negRes.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.equal(negRes.projectionEligible, false);
    assert.ok(negRes.blockedReasons.includes('NEGATIVE_PRECIPITATION_VALUE'));

    // Wrong unit ("in") must leave totalMmOrNull null
    const badUnit = buildEcmwfIfsPayload({ hours: 48 });
    (badUnit.hourly_units as Record<string, string>).precipitation = 'in';
    const unitRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(badUnit)) });
    assert.equal(unitRes.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.equal(unitRes.projectionEligible, false);
    assert.ok(unitRes.blockedReasons.includes('INVALID_PRECIP_UNIT:in'));
  });
});

describe('21. Prompt 08B: F-04 actual forecast coverage & horizonHours derivation', () => {
  it('rejects 24-slot payload claiming requestedHorizonHours=48 and derives exact span hours for 48h and 72h payloads', () => {
    const short24 = parseDefaultEcmwf({
      requestedHorizonHours: 48,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ hours: 24 }))),
    });
    const rejShort = projectEnvelopeToWeatherSnapshot({
      envelope: short24.envelope,
      snapshotId: 'wx-short-24',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(rejShort.ok, false);
    if (!rejShort.ok) {
      assert.ok(rejShort.reasons.some((r) => r.startsWith('INSUFFICIENT_FORECAST_COVERAGE')));
    }

    const full48 = parseDefaultEcmwf({ requestedHorizonHours: 48 });
    const proj48 = projectEnvelopeToWeatherSnapshot({
      envelope: full48.envelope,
      snapshotId: 'wx-full-48',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj48.ok, true);
    if (proj48.ok) {
      // Exact instant-to-instant span 00:00 day 1 -> 23:00 day 2 = 47h
      assert.equal(proj48.snapshot.horizonHours, 47);
    }

    const full72 = parseDefaultEcmwf({
      requestedHorizonHours: 48,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ hours: 72 }))),
    });
    const proj72 = projectEnvelopeToWeatherSnapshot({
      envelope: full72.envelope,
      snapshotId: 'wx-full-72',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj72.ok, true);
    if (proj72.ok) {
      assert.equal(proj72.snapshot.horizonHours, 71);
    }
  });
});

describe('22. Prompt 08B: F-05, F-06, F-11, F-17 repository hardening', () => {
  it('enforces full provenance match on linkSnapshotId & pre-linked append, farm-scoped rec IDs, explicit F-06 limitation, and limit validation', async () => {
    const base = createInMemoryRepositories();
    const repos = createInMemoryWeatherFoundationRepositories(base);
    assert.equal(repos.weatherQuery.historyCompleteness, 'PARTIAL_DIRECT_APPEND_LIMITATION');

    const farmA = makeTestFarm({ id: 'farm-A' });
    const farmB = makeTestFarm({ id: 'farm-B' });
    await base.farms.save(farmA);
    await base.farms.save(farmB);
    await base.fields.save(makeTestField({ id: 'fld-A', farmId: 'farm-A' }));
    await base.fields.save(makeTestField({ id: 'fld-B', farmId: 'farm-B' }));

    // F-17: invalid pagination limits throw
    for (const badLimit of [-1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
      await assert.rejects(() => repos.weatherQuery.listByFarm('farm-A', { limit: badLimit }));
      await assert.rejects(() => repos.envelopes.listByFarm('farm-A', { limit: badLimit }));
      await assert.rejects(() => repos.traces.listByFarm('farm-A', { limit: badLimit }));
    }

    // F-05: reject linking REAL ecmwf_ifs envelope to DEMO gfs_global snapshot in same farm
    const ecmwfEnv = parseDefaultEcmwf({ id: 'env-ecmwf-prov', farmId: 'farm-A', origin: 'REAL' }).envelope;
    await repos.envelopes.append(ecmwfEnv);

    const gfsDemoEnv = parseOpenMeteoForecastToEnvelope({
      id: 'env-gfs-demo',
      farmId: 'farm-A',
      requestedPurpose: 'ADVISORY_CANDIDATE',
      origin: 'DEMO',
      requestedModelId: 'gfs_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildGfsGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.gfs_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_GFS_AVAIL_UNIX }),
    }).envelope;
    const gfsDemoProj = projectEnvelopeToWeatherSnapshot({
      envelope: gfsDemoEnv,
      snapshotId: 'wx-gfs-demo',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(gfsDemoProj.ok, true);
    if (!gfsDemoProj.ok) return;
    await base.weather.append(gfsDemoProj.snapshot);

    // linkSnapshotId rejects origin/provider mismatch
    await assert.rejects(() => repos.envelopes.linkSnapshotId('farm-A', 'env-ecmwf-prov', 'wx-gfs-demo'));

    // Pre-linked envelopes.append also rejects mismatch
    const badPrelinked = { ...ecmwfEnv, id: 'env-bad-prelink', weatherSnapshotId: 'wx-gfs-demo' };
    await assert.rejects(() => repos.envelopes.append(badPrelinked));

    // F-06: Demonstrate unlinked direct-append limitation accurately
    const env2 = parseDefaultEcmwf({ id: 'env-ecmwf-dir-1', farmId: 'farm-B' }).envelope;
    const p1 = projectEnvelopeToWeatherSnapshot({
      envelope: env2,
      snapshotId: 'wx-dir-1',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    const env3 = parseDefaultEcmwf({
      id: 'env-ecmwf-dir-2',
      farmId: 'farm-B',
      rawResponseBytes: utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ hours: 72 }))),
    }).envelope;
    const p2 = projectEnvelopeToWeatherSnapshot({
      envelope: env3,
      snapshotId: 'wx-dir-2',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(p1.ok, true);
    assert.equal(p2.ok, true);
    if (!p1.ok || !p2.ok) return;
    await base.weather.append(p1.snapshot);
    await base.weather.append(p2.snapshot);
    const farmBSnaps = await repos.weatherQuery.listByFarm('farm-B');
    // Only latest direct append (wx-dir-2) is enumerable from frozen Phase 1B-1 repo
    assert.deepEqual(
      farmBSnaps.map((s) => s.id),
      ['wx-dir-2']
    );

    // F-11: Cross-tenant identical recommendationId does NOT collide
    const sharedRecId = 'rec-shared-tenant-id';
    const bridgeA = evaluateFieldDecisionThroughBridge({
      recommendationId: sharedRecId,
      farm: farmA,
      field: makeTestField({ id: 'fld-A', farmId: 'farm-A' }),
      reading: makeRealReading({ id: 'rdg-A', farmId: 'farm-A', fieldId: 'fld-A', calibrationId: 'cal-A' }),
      calibration: makeRealCalibration({ id: 'cal-A', farmId: 'farm-A', fieldId: 'fld-A' }),
      weather: null,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    const bridgeB = evaluateFieldDecisionThroughBridge({
      recommendationId: sharedRecId,
      farm: farmB,
      field: makeTestField({ id: 'fld-B', farmId: 'farm-B' }),
      reading: makeRealReading({ id: 'rdg-B', farmId: 'farm-B', fieldId: 'fld-B', calibrationId: 'cal-B' }),
      calibration: makeRealCalibration({ id: 'cal-B', farmId: 'farm-B', fieldId: 'fld-B' }),
      weather: null,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    await base.recommendations.append(bridgeA.record);
    await base.recommendations.append(bridgeB.record);
    const traceA = buildRecommendationEvaluationTrace({
      id: 'trc-farm-A',
      bridgeOutput: bridgeA,
      recordedAtUtc: T_EVAL_UTC,
    });
    const traceB = buildRecommendationEvaluationTrace({
      id: 'trc-farm-B',
      bridgeOutput: bridgeB,
      recordedAtUtc: T_EVAL_UTC,
    });
    await repos.traces.append(traceA);
    await repos.traces.append(traceB);
    assert.equal((await repos.traces.getByRecommendationId('farm-A', sharedRecId))?.id, 'trc-farm-A');
    assert.equal((await repos.traces.getByRecommendationId('farm-B', sharedRecId))?.id, 'trc-farm-B');
  });
});

describe('23. Prompt 08B: F-07 full-field Step 6 replay parity & deterministic 48h replay', () => {
  it('catches tampering on origin, stationOrGridRef, horizonHours, freshness.state, cacheMetadata.providerRequestId, and reproduces FORECAST_NEXT_48H deterministically', () => {
    const rawResponseBytes = utf8Bytes(
      JSON.stringify(
        buildEcmwfIfsPayload({
          hours: 48,
          precipAtHour: (i) => (i < 24 ? 0.5 : 1.0),
          rainAtHour: (i) => (i < 24 ? 0.5 : 1.0),
        })
      )
    );
    const rawMetaBytes = buildMetaBytes({ last_run_availability_time: T_ECMWF_IFS_AVAIL_UNIX });
    const parsed = parseDefaultEcmwf({ rawResponseBytes, rawMetaBytes });
    assert.equal(parsed.envelope.precipitationSummary?.totalMmOrNull, 12);
    assert.equal(parsed.envelope.precipitation48hSummary?.totalMmOrNull, 36);

    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-step6-full',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    assert.equal(
      proj.snapshot.forecastRainfall.find((w) => w.window === 'FORECAST_NEXT_48H')?.totalMm,
      36
    );

    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-step6-full',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-step6-full',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      recordedAtUtc: T_EVAL_UTC,
    });

    // Unmodified passes (including deterministic FORECAST_NEXT_48H with zero caller override)
    const okRes = verifyRecommendationReplay({
      recommendation: bridge.record,
      trace,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      rawResponseBytes,
      rawMetaBytes,
      reprojectEvaluatedAtUtc: T_EVAL_UTC,
      reprojectFromCache: false,
      reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
    });
    assert.equal(okRes.ok, true);
    assert.equal(okRes.steps.step6ProjectorParity, true);
    assert.equal(okRes.verificationTiers.cryptographicLinkage, true);
    assert.equal(okRes.verificationTiers.projectorReconstruction, true);
    assert.equal(okRes.verificationTiers.fullEngineReplay, 'NOT_EXECUTED_REQUIRES_BRIDGE_INPUTS');

    const tampers: Array<[string, typeof proj.snapshot]> = [
      ['origin', { ...proj.snapshot, origin: 'DEMO' }],
      ['kind', { ...proj.snapshot, kind: 'OBSERVATION' }],
      ['stationOrGridRef', { ...proj.snapshot, stationOrGridRef: 'SPOOFED@0,0' }],
      ['horizonHours', { ...proj.snapshot, horizonHours: 999 }],
      ['validationState', { ...proj.snapshot, validationState: 'VALIDATED' }],
      [
        'freshness.state',
        { ...proj.snapshot, freshness: { ...proj.snapshot.freshness, state: 'STALE' } },
      ],
      [
        'cacheMetadata.providerRequestId',
        {
          ...proj.snapshot,
          cacheMetadata: { ...proj.snapshot.cacheMetadata, providerRequestId: 'spoof-req' },
        },
      ],
    ];
    for (const [label, tamperedSnap] of tampers) {
      const res = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: tamperedSnap,
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(res.ok, false, `expected tamper failure for ${label}`);
      assert.equal(res.steps.step6ProjectorParity, false, `expected step6 fail for ${label}`);
    }
  });
});

describe('24. Prompt 08B: F-09, F-10, F-12, F-13, F-14, F-15, F-16, F-18 hardening', () => {
  it('F-09 & F-15: rejects invalid schema states, timestamp inversions, non-fallback detail, and duplicate array entries', () => {
    const parsed = parseDefaultEcmwf();
    const env = parsed.envelope;

    // Non-fallback detail rejected
    const badFb = {
      ...env,
      fallbackLineage: { ...env.fallbackLineage, detail: 'should be null' },
    };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(badFb).success, false);

    // FETCHED_AND_MATCHED with missing rawMetaResponseHash rejected
    const badMetaState = {
      ...env,
      rawMetaResponseHash: null,
      rawMetaResponseByteLength: null,
    };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(badMetaState).success, false);

    // modelAvailabilityTimeUtc < modelInitializationTimeUtc rejected
    const badOrder = {
      ...env,
      modelAvailabilityTimeUtc: '2026-12-29T05:00:00.000Z',
    };
    assert.equal(WeatherIngestionEnvelopeSchema.safeParse(badOrder).success, false);

    // best_match with ADVISORY_CANDIDATE rejected even if hash recomputed
    const forgedBestMatch = {
      ...env,
      requestedModelId: 'best_match',
      envelopePurpose: 'ADVISORY_CANDIDATE' as const,
      isMultiModelBlended: true,
      actualModelId: null,
      modelAttributionBasis: 'BLENDED_UNATTRIBUTED' as const,
    };
    assert.equal(
      WeatherIngestionEnvelopeSchema.safeParse({
        ...forgedBestMatch,
        envelopeHash: computeEnvelopeHash(forgedBestMatch),
      }).success,
      false
    );

    // Duplicate flags & FRESH without thresholds rejected on trace
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: env,
      snapshotId: 'wx-f09',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-f09',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });
    const trace = buildRecommendationEvaluationTrace({
      id: 'trc-f09',
      bridgeOutput: bridge,
      envelope: proj.linkedEnvelope,
      weatherSnapshot: proj.snapshot,
      recordedAtUtc: T_EVAL_UTC,
    });
    const dupPolicy = {
      ...trace,
      unresolvedPolicies: ['POL_A', 'POL_A'],
    };
    assert.equal(
      RecommendationEvaluationTraceSchema.safeParse({
        ...dupPolicy,
        traceHash: computeTraceHash(dupPolicy),
      }).success,
      false
    );
    const dupFlag = {
      ...trace,
      observedFreshnessMetrics: {
        ...trace.observedFreshnessMetrics,
        flags: ['WEATHER_FRESHNESS_MAX_AGE_UNSET', 'WEATHER_FRESHNESS_MAX_AGE_UNSET'] as typeof trace.observedFreshnessMetrics.flags,
      },
    };
    assert.equal(
      RecommendationEvaluationTraceSchema.safeParse({
        ...dupFlag,
        traceHash: computeTraceHash(dupFlag),
      }).success,
      false
    );
    const bogusFresh = {
      ...trace,
      observedFreshnessMetrics: {
        ...trace.observedFreshnessMetrics,
        state: 'FRESH' as const,
      },
    };
    assert.equal(
      RecommendationEvaluationTraceSchema.safeParse({
        ...bogusFresh,
        traceHash: computeTraceHash(bogusFresh),
      }).success,
      false
    );
  });

  it('F-10: refuses meta corroboration when metaEndpoint is omitted and rejects avail < init in meta.json', () => {
    const omittedEndpoint = parseDefaultEcmwf({ metaEndpoint: null });
    assert.equal(omittedEndpoint.envelope.metaAvailabilityState, 'CONTRADICTORY');
    assert.equal(omittedEndpoint.envelope.modelAttributionBasis, 'CONTRADICTORY');
    assert.equal(omittedEndpoint.projectionEligible, false);
    assert.ok(omittedEndpoint.contradictions.includes('META_ENDPOINT_MISSING_FOR_RAW_META'));

    const invertedMeta = buildMetaBytes({
      last_run_initialisation_time: T_RUN_INIT_UNIX,
      last_run_availability_time: T_RUN_INIT_UNIX - 60,
    });
    const invRes = parseDefaultEcmwf({ rawMetaBytes: invertedMeta });
    assert.equal(invRes.envelope.metaAvailabilityState, 'SCHEMA_INVALID');
    assert.equal(invRes.projectionEligible, false);
  });

  it('F-12: flags model horizon ceiling violation on non-temperature sparse core variable', () => {
    const payload = buildEcmwfIfsPayload({ hours: 400 });
    const hourly = payload.hourly as Record<string, unknown>;
    // Keep temperature_2m short (48 slots) while wind_speed_10m spans 400h sparsely
    hourly.temperature_2m = Array.from({ length: 400 }, (_, i) => (i < 48 ? 22 : null));
    hourly.wind_speed_10m = Array.from({ length: 400 }, (_, i) =>
      i === 0 || i === 399 ? 8.5 : null
    );
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
    assert.equal(res.envelope.modelAttributionBasis, 'CONTRADICTORY');
    assert.ok(
      res.contradictions.some((c) => c.startsWith('CORE_HORIZON_EXCEEDS_MODEL_CEILING:wind_speed_10m'))
    );
  });

  it('F-13: does NOT silently substitute rainSummary when precipitationSummary is null', () => {
    const raw = parseDefaultEcmwf().envelope;
    const noPrecipEnv = {
      ...raw,
      precipitationSummary: null,
      precipitation48hSummary: null,
    };
    const forged = { ...noPrecipEnv, envelopeHash: computeEnvelopeHash(noPrecipEnv) };
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: forged,
      snapshotId: 'wx-no-precip',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (proj.ok) {
      assert.deepEqual(proj.snapshot.forecastRainfall, []);
    }
  });

  it('F-14: traceBuilder rejects unlinked or RESEARCH_ONLY envelopes when recommendation references a snapshot', () => {
    const parsed = parseDefaultEcmwf();
    const proj = projectEnvelopeToWeatherSnapshot({
      envelope: parsed.envelope,
      snapshotId: 'wx-f14',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(proj.ok, true);
    if (!proj.ok) return;
    const bridge = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-f14',
      farm: makeTestFarm(),
      field: makeTestField(),
      reading: makeRealReading(),
      calibration: makeRealCalibration(),
      weather: proj.snapshot,
      evaluatedAtUtc: T_EVAL_UTC,
      context: 'REAL_ADVISORY',
    });

    // Unlinked envelope rejected
    assert.throws(() =>
      buildRecommendationEvaluationTrace({
        id: 'trc-unlinked',
        bridgeOutput: bridge,
        envelope: parsed.envelope, // weatherSnapshotId === null
        weatherSnapshot: proj.snapshot,
        recordedAtUtc: T_EVAL_UTC,
      })
    );

    // RESEARCH_ONLY envelope rejected
    const researchIcon = parseOpenMeteoForecastToEnvelope({
      id: 'env-icon-f14',
      farmId: 'farm-nashik-01',
      requestedPurpose: 'RESEARCH_ONLY',
      origin: 'REAL',
      requestedModelId: 'icon_global',
      requestedCoordinates: NASHIK_CITY_REF_COORDS,
      timezone: 'Asia/Kolkata',
      requestedHorizonHours: 48,
      retrievalTimeUtc: T_FETCH_UTC,
      metaRetrievalTimeUtc: T_FETCH_UTC,
      createdAtUtc: T_CREATED_UTC,
      httpStatus: 200,
      rawResponseBytes: utf8Bytes(JSON.stringify(buildIconGlobalPayload())),
      metaEndpoint: OPEN_METEO_MODEL_CATALOG.icon_global.metaEndpoint,
      rawMetaBytes: buildMetaBytes({ last_run_availability_time: T_ICON_AVAIL_UNIX }),
    }).envelope;
    assert.throws(() =>
      buildRecommendationEvaluationTrace({
        id: 'trc-research',
        bridgeOutput: bridge,
        envelope: researchIcon,
        weatherSnapshot: proj.snapshot,
        recordedAtUtc: T_EVAL_UTC,
      })
    );
  });

  it('F-16 (meta) & F-17 (malformed numerics) & F-18 (daily alignment/units)', () => {
    // Invalid UTF-8 in meta.json => SCHEMA_INVALID
    const badMetaRes = parseDefaultEcmwf({ rawMetaBytes: INVALID_UTF8_RAW_BYTES });
    assert.equal(badMetaRes.envelope.metaAvailabilityState, 'SCHEMA_INVALID');
    assert.equal(badMetaRes.projectionEligible, false);

    // Malformed non-numeric entries increment malformedValueCount & block precip total
    const malPayload = buildEcmwfIfsPayload({ hours: 48 });
    ((malPayload.hourly as Record<string, unknown>).precipitation as unknown[])[2] = 'N/A';
    ((malPayload.hourly as Record<string, unknown>).temperature_2m as unknown[])[3] = true;
    const malRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(malPayload)) });
    assert.equal(malRes.envelope.malformedValueCount, 2);
    assert.equal(malRes.envelope.precipitationSummary?.totalMmOrNull, null);
    assert.ok(malRes.blockedReasons.includes('MALFORMED_PRECIPITATION_VALUE'));

    // Misaligned daily.time leaves daily ET0 null and avoids wrong-day daily shortwave sum
    const misDaily = buildEcmwfIfsPayload({ hours: 48 });
    (misDaily.daily as Record<string, unknown>).time = ['2026-12-30'];
    (misDaily.daily as Record<string, unknown>).et0_fao_evapotranspiration = [9.99];
    (misDaily.daily as Record<string, unknown>).shortwave_radiation_sum = [99.99];
    const misRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(misDaily)) });
    assert.equal(misRes.envelope.providerEtoMmDay?.valueMmDay, null);
    assert.notEqual(misRes.envelope.coreSummary?.shortwaveRadiationSumMJm2, 99.99);

    // Wrong daily units reject daily ET0 & daily shortwave
    const badUnitDaily = buildEcmwfIfsPayload({ hours: 48 });
    (badUnitDaily.daily_units as Record<string, string>).et0_fao_evapotranspiration = 'in';
    (badUnitDaily.daily_units as Record<string, string>).shortwave_radiation_sum = 'kJ/m²';
    const buRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(badUnitDaily)) });
    assert.equal(buRes.envelope.providerEtoMmDay?.valueMmDay, null);
    assert.notEqual(buRes.envelope.coreSummary?.shortwaveRadiationSumMJm2, 16.24);
  });
});

// =============================================================================
// Prompt 08C — F-21 Strict Weather Unit Validation Regression Tests
// =============================================================================

describe('25. Prompt 08C: F-21 strict unit validation (precipitation, rain, hourly ET0)', () => {
  it('1 & 4. preserves numeric totals when precipitation and rain explicitly supply mm units', () => {
    const payload = buildEcmwfIfsPayload({
      hours: 48,
      precipAtHour: (i) => (i < 24 ? 0.5 : 0.25),
      rainAtHour: (i) => (i < 24 ? 0.4 : 0.2),
    });
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
    assert.equal(res.projectionEligible, true);
    assert.equal(res.envelope.precipitationSummary?.unit, 'mm');
    assert.equal(res.envelope.precipitationSummary?.totalMmOrNull, 12);
    assert.equal(res.envelope.precipitation48hSummary?.unit, 'mm');
    assert.equal(res.envelope.precipitation48hSummary?.totalMmOrNull, 18);
    assert.equal(res.envelope.rainSummary?.unit, 'mm');
    assert.equal(res.envelope.rainSummary?.totalMmOrNull, 9.6);
    assert.equal(res.envelope.rain48hSummary?.unit, 'mm');
    assert.equal(res.envelope.rain48hSummary?.totalMmOrNull, 14.4);
  });

  it('2 & 10 & 12. rejects missing precipitation unit (omitted or blank) without assuming mm or zero and blocks projection', () => {
    for (const mode of ['omitted', 'blank'] as const) {
      const payload = buildEcmwfIfsPayload({
        hours: 48,
        precipAtHour: () => 1.0,
      });
      const units = payload.hourly_units as Record<string, string>;
      if (mode === 'omitted') {
        delete units.precipitation;
      } else {
        units.precipitation = '   ';
      }
      const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
      assert.equal(res.envelope.precipitationSummary?.unit, 'missing', mode);
      assert.equal(res.envelope.precipitationSummary?.totalMmOrNull, null, mode);
      assert.equal(res.envelope.precipitation48hSummary?.unit, 'missing', mode);
      assert.equal(res.envelope.precipitation48hSummary?.totalMmOrNull, null, mode);
      assert.equal(res.projectionEligible, false, mode);
      assert.ok(res.blockedReasons.includes('MISSING_PRECIP_UNIT'), mode);

      const proj = projectEnvelopeToWeatherSnapshot({
        envelope: res.envelope,
        snapshotId: `wx-f21-missing-precip-${mode}`,
        evaluatedAtUtc: T_EVAL_UTC,
      });
      assert.equal(proj.ok, false, mode);
      if (!proj.ok) {
        assert.ok(proj.reasons.includes('INVALID_PRECIPITATION_UNIT:missing'), mode);
      }
    }
  });

  it('3 & 10 & 12. rejects unsupported precipitation units (including Open-Meteo "undefined" sentinel) and blocks projection', () => {
    for (const badUnit of ['in', 'cm', 'undefined']) {
      const payload = buildEcmwfIfsPayload({
        hours: 48,
        precipAtHour: () => 0.5,
      });
      (payload.hourly_units as Record<string, string>).precipitation = badUnit;
      const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
      assert.equal(res.envelope.precipitationSummary?.unit, badUnit);
      assert.equal(res.envelope.precipitationSummary?.totalMmOrNull, null);
      assert.equal(res.envelope.precipitation48hSummary?.unit, badUnit);
      assert.equal(res.envelope.precipitation48hSummary?.totalMmOrNull, null);
      assert.equal(res.projectionEligible, false);
      assert.ok(res.blockedReasons.includes(`INVALID_PRECIP_UNIT:${badUnit}`));

      const proj = projectEnvelopeToWeatherSnapshot({
        envelope: res.envelope,
        snapshotId: `wx-f21-bad-precip-${badUnit}`,
        evaluatedAtUtc: T_EVAL_UTC,
      });
      assert.equal(proj.ok, false);
      if (!proj.ok) {
        assert.ok(proj.reasons.includes(`INVALID_PRECIPITATION_UNIT:${badUnit}`));
      }
    }
  });

  it('5 & 6 & 10 & 12. rejects missing or unsupported rain units when rain values are present (including hours 24-47 only) without substituting precipitation', () => {
    // Missing rain unit with numeric rain values in first 24h
    const missingRain = buildEcmwfIfsPayload({
      hours: 48,
      precipAtHour: () => 0.5,
      rainAtHour: () => 0.3,
    });
    delete (missingRain.hourly_units as Record<string, string>).rain;
    const missRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(missingRain)) });
    assert.equal(missRes.envelope.rainSummary?.unit, 'missing');
    assert.equal(missRes.envelope.rainSummary?.totalMmOrNull, null);
    assert.equal(missRes.envelope.rain48hSummary?.unit, 'missing');
    assert.equal(missRes.envelope.rain48hSummary?.totalMmOrNull, null);
    assert.equal(missRes.projectionEligible, false);
    assert.ok(missRes.blockedReasons.includes('MISSING_RAIN_UNIT'));
    assert.equal(missRes.envelope.precipitationSummary?.totalMmOrNull, 12);

    const missProj = projectEnvelopeToWeatherSnapshot({
      envelope: missRes.envelope,
      snapshotId: 'wx-f21-missing-rain',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(missProj.ok, false);
    if (!missProj.ok) {
      assert.ok(missProj.reasons.includes('INVALID_RAIN_UNIT:missing'));
    }

    // Unsupported rain unit ("in") with values only in hours 24-47
    const lateRain = buildEcmwfIfsPayload({
      hours: 48,
      precipAtHour: () => 0.5,
      rainAtHour: (i) => (i >= 24 ? 1.0 : null),
    });
    (lateRain.hourly_units as Record<string, string>).rain = 'in';
    const lateRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(lateRain)) });
    assert.equal(lateRes.envelope.rainSummary?.unit, 'in');
    assert.equal(lateRes.envelope.rainSummary?.totalMmOrNull, null);
    assert.equal(lateRes.envelope.rain48hSummary?.unit, 'in');
    assert.equal(lateRes.envelope.rain48hSummary?.totalMmOrNull, null);
    assert.equal(lateRes.projectionEligible, false);
    assert.ok(lateRes.blockedReasons.includes('INVALID_RAIN_UNIT:in'));

    const lateProj = projectEnvelopeToWeatherSnapshot({
      envelope: lateRes.envelope,
      snapshotId: 'wx-f21-late-rain',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(lateProj.ok, false);
    if (!lateProj.ok) {
      assert.ok(lateProj.reasons.includes('INVALID_RAIN_48H_UNIT:in'));
    }
  });

  it('11. does not create a false failure when optional rain variable is absent or all-null with undefined unit', () => {
    const noRain = buildEcmwfIfsPayload({ hours: 48, precipAtHour: () => 0.25 });
    delete (noRain.hourly as Record<string, unknown>).rain;
    delete (noRain.hourly_units as Record<string, string>).rain;
    const noRainRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(noRain)) });
    assert.equal(noRainRes.envelope.rainSummary, null);
    assert.equal(noRainRes.envelope.rain48hSummary, null);
    assert.equal(noRainRes.projectionEligible, true);
    assert.equal(noRainRes.envelope.precipitationSummary?.totalMmOrNull, 6);

    const noRainProj = projectEnvelopeToWeatherSnapshot({
      envelope: noRainRes.envelope,
      snapshotId: 'wx-f21-no-rain',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(noRainProj.ok, true);
    if (noRainProj.ok) {
      assert.equal(noRainProj.snapshot.forecastRainfall[0].totalMm, 6);
    }

    const allNullRain = buildEcmwfIfsPayload({ hours: 48, rainAtHour: () => null });
    (allNullRain.hourly_units as Record<string, string>).rain = 'undefined';
    const allNullRes = parseDefaultEcmwf({
      rawResponseBytes: utf8Bytes(JSON.stringify(allNullRain)),
    });
    assert.equal(allNullRes.envelope.rainSummary?.nonNullCount, 0);
    assert.equal(allNullRes.envelope.rainSummary?.totalMmOrNull, null);
    assert.equal(allNullRes.projectionEligible, true);
  });

  it('7, 8 & 9. requires explicit mm for hourly provider ET0 without blocking valid advisory projection', () => {
    // 7. Explicit mm remains valid
    const validEto = buildEcmwfIfsPayload({ hours: 48, includeDaily: false });
    const validRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(validEto)) });
    assert.equal(validRes.envelope.providerEtoMmDay?.unit, 'mm');
    assert.equal(validRes.envelope.providerEtoMmDay?.valueMmDay, 3.6);
    assert.equal(validRes.projectionEligible, true);

    // 8. Missing hourly ET0 unit => unavailable/null summary, advisory NOT blocked
    const missingEto = buildEcmwfIfsPayload({ hours: 48, includeDaily: false });
    delete (missingEto.hourly_units as Record<string, string>).et0_fao_evapotranspiration;
    const missRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(missingEto)) });
    assert.equal(missRes.envelope.providerEtoMmDay?.unit, 'missing');
    assert.equal(missRes.envelope.providerEtoMmDay?.valueMmDay, null);
    assert.equal(missRes.projectionEligible, true);
    const missProj = projectEnvelopeToWeatherSnapshot({
      envelope: missRes.envelope,
      snapshotId: 'wx-f21-missing-eto-unit',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(missProj.ok, true);
    if (missProj.ok) {
      assert.equal(missProj.snapshot.etoMethod, 'NONE');
    }

    // 9. Unsupported hourly ET0 unit => unavailable/null summary, advisory NOT blocked
    const badEto = buildEcmwfIfsPayload({ hours: 48, includeDaily: false });
    (badEto.hourly_units as Record<string, string>).et0_fao_evapotranspiration = 'in';
    const badRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(badEto)) });
    assert.equal(badRes.envelope.providerEtoMmDay?.unit, 'in');
    assert.equal(badRes.envelope.providerEtoMmDay?.valueMmDay, null);
    assert.equal(badRes.projectionEligible, true);
  });

  it('10. projector rejects forged envelope with numeric totalMmOrNull but missing/invalid unit', () => {
    const valid = parseDefaultEcmwf().envelope;
    const forgedPrecip = {
      ...valid,
      precipitationSummary: {
        ...valid.precipitationSummary!,
        unit: 'in',
        totalMmOrNull: 12,
      },
    };
    const forged = { ...forgedPrecip, envelopeHash: computeEnvelopeHash(forgedPrecip) };
    const rej = projectEnvelopeToWeatherSnapshot({
      envelope: forged,
      snapshotId: 'wx-f21-forged-unit',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(rej.ok, false);
    if (!rej.ok) {
      assert.ok(rej.reasons.includes('INVALID_PRECIPITATION_UNIT:in'));
    }
  });
});

// =============================================================================
// Prompt 08E — Final Blocker Remediation Regression Tests (N-01..N-04 & N-07)
// =============================================================================

describe('26. Prompt 08E (N-01): 48h precipitation & rain errors consistently block projection', () => {
  it('blocks projection when precipitation is negative in hours 24-47 only', () => {
    const payload = buildEcmwfIfsPayload({
      hours: 48,
      precipAtHour: (i) => (i === 30 ? -0.5 : 0),
    });
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
    assert.equal(res.envelope.precipitationSummary?.totalMmOrNull, 0);
    assert.equal(res.envelope.precipitation48hSummary?.totalMmOrNull, null);
    assert.ok(res.blockedReasons.includes('NEGATIVE_PRECIPITATION_VALUE'));
    assert.equal(res.projectionEligible, false);
  });

  it('blocks projection when precipitation is malformed in hours 24-47 only', () => {
    const payload = buildEcmwfIfsPayload({ hours: 48 });
    const precip = (payload.hourly as Record<string, unknown[]>).precipitation;
    precip[35] = 'N/A';
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
    assert.equal(res.envelope.precipitationSummary?.totalMmOrNull, 0);
    assert.equal(res.envelope.precipitation48hSummary?.totalMmOrNull, null);
    assert.ok(res.blockedReasons.includes('MALFORMED_PRECIPITATION_VALUE'));
    assert.equal(res.projectionEligible, false);
  });

  it('blocks projection when rain is negative or malformed in hours 0-23 (including all-malformed nonNullCount=0)', () => {
    const negRain = buildEcmwfIfsPayload({
      hours: 48,
      rainAtHour: (i) => (i === 5 ? -1.2 : 0),
    });
    const negRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(negRain)) });
    assert.equal(negRes.envelope.rainSummary?.totalMmOrNull, null);
    assert.ok(negRes.blockedReasons.includes('NEGATIVE_PRECIPITATION_VALUE'));
    assert.equal(negRes.projectionEligible, false);

    const allMalRain = buildEcmwfIfsPayload({ hours: 48 });
    (allMalRain.hourly as Record<string, unknown[]>).rain = Array.from({ length: 48 }, () => 'bad');
    const malRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(allMalRain)) });
    assert.equal(malRes.envelope.rainSummary?.nonNullCount, 0);
    assert.equal(malRes.envelope.rainSummary?.totalMmOrNull, null);
    assert.ok(malRes.blockedReasons.includes('MALFORMED_PRECIPITATION_VALUE'));
    assert.equal(malRes.projectionEligible, false);
  });

  it('blocks projection when rain is negative or malformed in hours 24-47 only', () => {
    const negLateRain = buildEcmwfIfsPayload({
      hours: 48,
      rainAtHour: (i) => (i === 40 ? -0.2 : 0),
    });
    const negRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(negLateRain)) });
    assert.equal(negRes.envelope.rainSummary?.totalMmOrNull, 0);
    assert.equal(negRes.envelope.rain48hSummary?.totalMmOrNull, null);
    assert.ok(negRes.blockedReasons.includes('NEGATIVE_PRECIPITATION_VALUE'));
    assert.equal(negRes.projectionEligible, false);

    const malLateRain = buildEcmwfIfsPayload({ hours: 48 });
    const rain = (malLateRain.hourly as Record<string, unknown[]>).rain;
    rain[42] = 'err';
    const malRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(malLateRain)) });
    assert.equal(malRes.envelope.rainSummary?.totalMmOrNull, 0);
    assert.equal(malRes.envelope.rain48hSummary?.totalMmOrNull, null);
    assert.ok(malRes.blockedReasons.includes('MALFORMED_PRECIPITATION_VALUE'));
    assert.equal(malRes.projectionEligible, false);
  });

  it('blocks invalid precipitation in a partial 36h payload without falsely blocking a valid 24h payload', () => {
    const partial36 = buildEcmwfIfsPayload({
      hours: 36,
      precipAtHour: (i) => (i === 30 ? -0.4 : 0),
    });
    const p36Res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(partial36)) });
    assert.ok(p36Res.blockedReasons.includes('NEGATIVE_PRECIPITATION_VALUE'));
    assert.equal(p36Res.projectionEligible, false);

    const valid24 = buildEcmwfIfsPayload({ hours: 24 });
    const v24Res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(valid24)) });
    assert.equal(v24Res.envelope.precipitation48hSummary, null);
    assert.equal(v24Res.blockedReasons.includes('PRECIPITATION_WINDOW_DISCONTINUOUS'), false);
    assert.equal(v24Res.projectionEligible, true);
  });

  it('keeps absent or all-null optional rain non-blocking and never substitutes rain for invalid precipitation', () => {
    const absentRain = buildEcmwfIfsPayload({ hours: 48 });
    delete (absentRain.hourly as Record<string, unknown>).rain;
    delete (absentRain.hourly_units as Record<string, unknown>).rain;
    const absentRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(absentRain)) });
    assert.equal(absentRes.projectionEligible, true);

    const allNullRain = buildEcmwfIfsPayload({ hours: 48, rainAtHour: () => null });
    const nullRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(allNullRain)) });
    assert.equal(nullRes.projectionEligible, true);

    const badPrecipGoodRain = buildEcmwfIfsPayload({
      hours: 48,
      precipAtHour: (i) => (i === 32 ? -1 : 2),
      rainAtHour: () => 1.5,
    });
    const badRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(badPrecipGoodRain)) });
    assert.equal(badRes.envelope.precipitation48hSummary?.totalMmOrNull, null);
    assert.equal(badRes.envelope.rain48hSummary?.totalMmOrNull, 72);
    assert.equal(badRes.projectionEligible, false);
  });
});

describe('27. Prompt 08E (N-02): strict unit validation for shortwave radiation, PoP, soil moisture, and daily ET0', () => {
  it('requires explicit hourly shortwave_radiation unit including during daily->hourly fallback', () => {
    for (const unitMode of ['missing', 'blank', 'unsupported'] as const) {
      const payload = buildEcmwfIfsPayload({ hours: 48, includeDaily: false });
      const units = payload.hourly_units as Record<string, string>;
      if (unitMode === 'missing') delete units.shortwave_radiation;
      else if (unitMode === 'blank') units.shortwave_radiation = '   ';
      else units.shortwave_radiation = 'kJ/m2';

      const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
      assert.equal(res.envelope.coreSummary?.shortwaveRadiationSumMJm2, null, `mode=${unitMode}`);

      const proj = projectEnvelopeToWeatherSnapshot({
        envelope: res.envelope,
        snapshotId: `wx-sw-${unitMode}`,
        evaluatedAtUtc: T_EVAL_UTC,
      });
      assert.equal(proj.ok, true);
      if (proj.ok) {
        assert.equal(proj.snapshot.rsMJm2Day, null);
        assert.equal(proj.snapshot.raMJm2Day, null);
      }
    }

    // Wrong-unit daily shortwave must NOT bypass strict hourly unit validation
    const wrongDaily = buildEcmwfIfsPayload({ hours: 48, includeDaily: true });
    (wrongDaily.daily_units as Record<string, string>).shortwave_radiation_sum = 'Wh/m2';
    delete (wrongDaily.hourly_units as Record<string, string>).shortwave_radiation;
    const wdRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(wrongDaily)) });
    assert.equal(wdRes.envelope.coreSummary?.shortwaveRadiationSumMJm2, null);

    // Explicit ASCII 'W/m2' succeeds when daily is absent
    const asciiSw = buildEcmwfIfsPayload({ hours: 48, includeDaily: false });
    (asciiSw.hourly_units as Record<string, string>).shortwave_radiation = 'W/m2';
    const okRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(asciiSw)) });
    assert.ok((okRes.envelope.coreSummary?.shortwaveRadiationSumMJm2 ?? 0) > 0);
  });

  it('never defaults missing, blank, or unsupported precipitation_probability units to "%"', () => {
    for (const [mode, expectedUnit] of [
      ['missing', 'missing'],
      ['blank', 'missing'],
      ['unsupported', 'ratio'],
    ] as const) {
      const payload = buildEcmwfIfsPayload({ hours: 48 });
      const units = payload.hourly_units as Record<string, string>;
      (payload.hourly as Record<string, unknown[]>).precipitation_probability = Array.from(
        { length: 48 },
        () => 60
      );
      if (mode === 'missing') delete units.precipitation_probability;
      else if (mode === 'blank') units.precipitation_probability = '   ';
      else units.precipitation_probability = 'ratio';

      const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
      const pop = res.envelope.precipitationProbability;
      assert.ok(pop);
      assert.equal(pop.unit, expectedUnit, `mode=${mode}`);
      assert.equal(pop.maxPct, null);
      assert.equal(pop.firstWindowPct, null);
      assert.equal(pop.nonZeroCount, 0);
      assert.equal(pop.presentCount, 0);
      assert.equal(pop.lastValidUtc, null);
      assert.equal(pop.horizonMismatchHours, null);
      assert.equal(pop.attributionStatus, 'UNKNOWN');
      assert.equal(pop.totalCount, 48);
    }
  });

  it('requires explicit volumetric unit (m³/m³ or m3/m3) for modelledSoilMoistureLayers', () => {
    for (const [mode, expectedUnit] of [
      ['missing', 'missing'],
      ['blank', 'missing'],
      ['unsupported', '%'],
      ['undefined-sentinel', 'undefined'],
    ] as const) {
      const payload = buildEcmwfIfsPayload({ hours: 48 });
      const units = payload.hourly_units as Record<string, string>;
      if (mode === 'missing') delete units.soil_moisture_0_to_7cm;
      else if (mode === 'blank') units.soil_moisture_0_to_7cm = '  ';
      else if (mode === 'unsupported') units.soil_moisture_0_to_7cm = '%';
      else units.soil_moisture_0_to_7cm = 'undefined';

      const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
      const layer = res.envelope.modelledSoilMoistureLayers.find(
        (l) => l.layerName === 'soil_moisture_0_to_7cm'
      );
      assert.ok(layer);
      assert.equal(layer.classification, 'MODELLED_NWP_ONLY');
      assert.equal(layer.unit, expectedUnit, `mode=${mode}`);
      assert.equal(layer.presentCount, 0);
      assert.equal(layer.totalCount, 48);
      assert.equal(layer.valuesSummary.firstValueM3M3, null);
      assert.equal(layer.valuesSummary.minValueM3M3, null);
      assert.equal(layer.valuesSummary.maxValueM3M3, null);
      assert.equal(layer.valuesSummary.meanValueM3M3, null);
    }

    // Explicit ASCII 'm3/m3' is accepted while remaining MODELLED_NWP_ONLY
    const asciiSoil = buildEcmwfIfsPayload({ hours: 48 });
    (asciiSoil.hourly_units as Record<string, string>).soil_moisture_0_to_7cm = 'm3/m3';
    const okRes = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(asciiSoil)) });
    const layer = okRes.envelope.modelledSoilMoistureLayers.find(
      (l) => l.layerName === 'soil_moisture_0_to_7cm'
    );
    assert.ok(layer);
    assert.equal(layer.classification, 'MODELLED_NWP_ONLY');
    assert.equal(layer.presentCount, 48);
    assert.ok(layer.valuesSummary.meanValueM3M3 !== null);
  });

  it('normalizes missing daily ET0 unit to "missing" (not "undefined")', () => {
    const payload = buildEcmwfIfsPayload({ hours: 48, includeDaily: true });
    delete (payload.daily_units as Record<string, string>).et0_fao_evapotranspiration;
    const res = parseDefaultEcmwf({ rawResponseBytes: utf8Bytes(JSON.stringify(payload)) });
    assert.equal(res.envelope.providerEtoMmDay?.unit, 'missing');
    assert.equal(res.envelope.providerEtoMmDay?.valueMmDay, null);
  });
});

describe('28. Prompt 08E (N-03 & N-07): projector validates full schema, model coupling, and meta corroboration', () => {
  it('rejects forged advisory envelopes with mismatched or ineligible requestedModelId even when envelopeHash is valid', () => {
    const base = parseDefaultEcmwf().envelope;
    const cases: Array<[string, Record<string, unknown>]> = [
      ['icon_global requested + ecmwf_ifs actual', { requestedModelId: 'icon_global', actualModelId: 'ecmwf_ifs' }],
      ['best_match requested + ecmwf_ifs actual', { requestedModelId: 'best_match', actualModelId: 'ecmwf_ifs' }],
      ['ecmwf_ifs025 requested + ecmwf_ifs actual', { requestedModelId: 'ecmwf_ifs025', actualModelId: 'ecmwf_ifs' }],
      [
        'REQUEST_PLUS_META_CORROBORATED with NOT_FETCHED meta',
        { modelAttributionBasis: 'REQUEST_PLUS_META_CORROBORATED', metaAvailabilityState: 'NOT_FETCHED' },
      ],
      [
        'REQUEST_PLUS_META_CORROBORATED with FETCH_FAILED meta',
        { modelAttributionBasis: 'REQUEST_PLUS_META_CORROBORATED', metaAvailabilityState: 'FETCH_FAILED' },
      ],
      [
        'reversed coreSummary window',
        {
          coreSummary: {
            ...base.coreSummary!,
            windowFromUtc: '2026-12-30T00:00:00.000Z',
            windowToUtc: '2026-12-29T00:00:00.000Z',
          },
        },
      ],
      [
        'reversed providerEtoMmDay window',
        {
          providerEtoMmDay: {
            ...base.providerEtoMmDay!,
            sourceWindowFromUtc: '2026-12-30T00:00:00.000Z',
            sourceWindowToUtc: '2026-12-29T00:00:00.000Z',
          },
        },
      ],
      [
        'duplicate variableAvailability entry',
        { variableAvailability: [base.variableAvailability[0], base.variableAvailability[0]] },
      ],
      [
        'duplicate modelledSoilMoistureLayers entry',
        { modelledSoilMoistureLayers: [base.modelledSoilMoistureLayers[0], base.modelledSoilMoistureLayers[0]] },
      ],
    ];

    for (const [label, patch] of cases) {
      const candidate = { ...base, ...patch } as typeof base;
      const forged = { ...candidate, envelopeHash: computeEnvelopeHash(candidate) };
      assert.equal(
        WeatherIngestionEnvelopeSchema.safeParse(forged).success,
        false,
        `schema should reject ${label}`
      );
      const proj = projectEnvelopeToWeatherSnapshot({
        envelope: forged,
        snapshotId: 'wx-n03-reject',
        evaluatedAtUtc: T_EVAL_UTC,
      });
      assert.equal(proj.ok, false, `projector should reject ${label}`);
    }

    // Extra unknown field rejected by strict schema inside projector
    const withUnknown = { ...base, unexpectedField: 'tamper' } as unknown as typeof base;
    const unknownProj = projectEnvelopeToWeatherSnapshot({
      envelope: withUnknown,
      snapshotId: 'wx-n03-unknown',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(unknownProj.ok, false);

    // Non-object envelope rejected without throwing
    const nonObjProj = projectEnvelopeToWeatherSnapshot({
      envelope: null as unknown as typeof base,
      snapshotId: 'wx-n03-null',
      evaluatedAtUtc: T_EVAL_UTC,
    });
    assert.equal(nonObjProj.ok, false);
  });
});

describe('29. Prompt 08E (N-04 & N-07): replay Step 6 never trusts weatherSnapshot self-references', () => {
  it('detects tampered fromCache, tampered sourceMethod (REAL and DEMO), both tampered, and missing independent evidence', async () => {
    for (const origin of ['REAL', 'DEMO'] as const) {
      const rawResponseBytes = utf8Bytes(JSON.stringify(buildEcmwfIfsPayload({ hours: 48 })));
      const rawMetaBytes = buildMetaBytes();
      const parsed = parseDefaultEcmwf({
        rawResponseBytes,
        rawMetaBytes,
        origin,
        requestedHorizonHours: 24,
      });
      const proj = projectEnvelopeToWeatherSnapshot({
        envelope: parsed.envelope,
        snapshotId: `wx-n04-${origin.toLowerCase()}`,
        evaluatedAtUtc: T_EVAL_UTC,
        fromCache: false,
        forecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(proj.ok, true);
      if (!proj.ok) return;

      const bridge = evaluateFieldDecisionThroughBridge({
        recommendationId: `rec-n04-${origin.toLowerCase()}`,
        farm: makeTestFarm(),
        field: makeTestField(),
        reading: makeRealReading(),
        calibration: makeRealCalibration(),
        weather: proj.snapshot,
        evaluatedAtUtc: T_EVAL_UTC,
        context: origin === 'REAL' ? 'REAL_ADVISORY' : 'SIMULATED_DEMO',
      });
      const trace = buildRecommendationEvaluationTrace({
        id: `trc-n04-${origin.toLowerCase()}`,
        bridgeOutput: bridge,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: proj.snapshot,
        recordedAtUtc: T_EVAL_UTC,
      });

      // Baseline passes with independent caller evidence
      const okRes = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: proj.snapshot,
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(okRes.ok, true);
      assert.equal(okRes.steps.step6ProjectorParity, true);

      // Tampered fromCache caught
      const badCache = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: {
          ...proj.snapshot,
          cacheMetadata: { ...proj.snapshot.cacheMetadata, fromCache: true },
        },
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(badCache.ok, false);
      assert.equal(badCache.steps.step6ProjectorParity, false);

      // Tampered forecastRainfall sourceMethod caught
      const badMethod = origin === 'REAL' ? 'GAUGE' : 'SIMULATED_PRESET';
      const badSource = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: {
          ...proj.snapshot,
          forecastRainfall: proj.snapshot.forecastRainfall.map((w) => ({
            ...w,
            sourceMethod: badMethod,
          })),
        },
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(badSource.ok, false);
      assert.equal(badSource.steps.step6ProjectorParity, false);

      // Both tampered simultaneously caught
      const badBoth = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: {
          ...proj.snapshot,
          cacheMetadata: { ...proj.snapshot.cacheMetadata, fromCache: true },
          forecastRainfall: proj.snapshot.forecastRainfall.map((w) => ({
            ...w,
            sourceMethod: badMethod,
          })),
        },
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(badBoth.ok, false);
      assert.equal(badBoth.steps.step6ProjectorParity, false);

      // Omitting reprojectFromCache returns UNVERIFIABLE and ok=false
      const missingCache = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: proj.snapshot,
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(missingCache.ok, false);
      assert.equal(missingCache.steps.step6ProjectorParity, 'UNVERIFIABLE');
      assert.equal(missingCache.verificationTiers.projectorReconstruction, 'UNVERIFIABLE');
      assert.ok(missingCache.failures.includes('STEP6_UNVERIFIABLE_MISSING_REPROJECT_FROM_CACHE'));

      // Omitting reprojectForecastRainfallSourceMethod returns UNVERIFIABLE even if snapshot rainfall is emptied
      const missingSource = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: { ...proj.snapshot, forecastRainfall: [] },
        rawResponseBytes,
        rawMetaBytes,
        reprojectEvaluatedAtUtc: T_EVAL_UTC,
        reprojectFromCache: false,
      });
      assert.equal(missingSource.ok, false);
      assert.equal(missingSource.steps.step6ProjectorParity, 'UNVERIFIABLE');
      assert.ok(
        missingSource.failures.includes(
          'STEP6_UNVERIFIABLE_MISSING_REPROJECT_FORECAST_RAINFALL_SOURCE_METHOD'
        )
      );

      // Tampered freshness.evaluatedAtUtc is caught using recommendation.evaluatedAtUtc fallback
      const badEval = verifyRecommendationReplay({
        recommendation: bridge.record,
        trace,
        envelope: proj.linkedEnvelope,
        weatherSnapshot: {
          ...proj.snapshot,
          freshness: {
            ...proj.snapshot.freshness,
            evaluatedAtUtc: '2026-12-29T14:05:00.000Z',
          },
        },
        rawResponseBytes,
        rawMetaBytes,
        reprojectFromCache: false,
        reprojectForecastRainfallSourceMethod: 'GRIDDED_MODEL',
      });
      assert.equal(badEval.ok, false);
      assert.equal(badEval.steps.step6ProjectorParity, false);
    }

    // N-07: weatherQuery rejects non-strict sinceValidToUtc
    const baseRepos = createInMemoryRepositories();
    const repos = createInMemoryWeatherFoundationRepositories(baseRepos);
    await assert.rejects(() =>
      repos.weatherQuery.listByFarm('farm-nashik-01', { sinceValidToUtc: 'not-a-timestamp' })
    );
  });
});



