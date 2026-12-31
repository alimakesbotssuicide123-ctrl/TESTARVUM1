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

  it('hashes invalid UTF-8 raw bytes faithfully before JSON failure', () => {
    const res = parseDefaultEcmwf({ rawResponseBytes: INVALID_UTF8_RAW_BYTES });
    assert.equal(res.envelope.envelopePurpose, 'FAILED_ATTEMPT');
    assert.equal(res.envelope.failureReasonCode, 'INVALID_JSON');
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
    });
    assert.equal(replayBadSnap.ok, false);
    assert.equal(replayBadSnap.steps.step6ProjectorParity, false);
  });
});
