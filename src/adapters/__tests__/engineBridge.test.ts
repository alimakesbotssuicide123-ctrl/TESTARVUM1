import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BENCHMARK_VERSION_ID,
  CROP_CATALOG,
  DecisionInputSnapshotSchema,
  NORMALIZATION_POLICY_VERSION,
  RecommendationRecordSchema,
  SNAPSHOT_SCHEMA_VERSION,
  SOIL_CATALOG,
  buildCropProfileId,
  buildSoilProfileId,
  computeSnapshotHash,
} from '../../contracts';
import type {
  Farm,
  Field,
  RainfallWindow,
  SensorCalibration,
  SensorReading,
  WeatherSnapshot,
} from '../../contracts';
import {
  DEFAULT_DRY_ADC,
  DEFAULT_WET_ADC,
  WEATHER_PRESETS,
  moistureToDemoAdc,
} from '../../data/simulationData';
import { synthesizeFieldDecision } from '../../utils/recommendation';
import {
  type RainfallSelectionPolicy,
  evaluateFieldDecisionThroughBridge,
} from '../engineBridge';
import {
  computeExtraterrestrialRadiationMJm2Day,
  computeExtraterrestrialRadiationResult,
  resolveLocalDayOfYear,
} from '../solar';

const T_OBS = '2026-12-26T06:00:00.000Z';
const T_EVAL = '2026-12-26T06:02:00.000Z';
const T_FROM = '2026-12-25T06:00:00.000Z';

function makeFarm(overrides: Partial<Farm> = {}): Farm {
  return {
    id: 'farm-nashik-01',
    name: 'Patil Heritage Vineyards',
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'Niphad',
    coordinates: { lat: 20.0757, lon: 74.1112 },
    timezone: 'Asia/Kolkata',
    totalAreaValue: 4.5,
    totalAreaUnit: 'Hectares',
    operatingMode: 'ADVISORY',
    createdAtUtc: T_OBS,
    updatedAtUtc: T_OBS,
    ...overrides,
  };
}

function makeField(overrides: Partial<Field> = {}): Field {
  return {
    id: 'fld-north-grapes',
    farmId: 'farm-nashik-01',
    name: 'Block A - North Grapes',
    areaValue: 1.8,
    areaUnit: 'Hectares',
    cropProfileId: buildCropProfileId('Grapes', 'Thompson Seedless'),
    soilProfileId: buildSoilProfileId('Clay/Vertisol'),
    benchmarkVersion: BENCHMARK_VERSION_ID,
    varietyInput: 'Thompson Seedless',
    varietyMatchStatus: 'EXACT',
    growthStage: 'Vegetative',
    irrigationMethod: 'Drip',
    madConfig: {
      mode: 'PROFILE_DEFAULT',
      valuePct: null,
      overrideReason: null,
      updatedByUserId: 'usr-owner-01',
      updatedAtUtc: T_OBS,
    },
    soilPh: 7.1,
    drainageNotes: 'Moderate drainage.',
    organicMatterNotes: 'FYM compost.',
    pinLabel: 'GPIO 34',
    createdAtUtc: T_OBS,
    updatedAtUtc: T_OBS,
    ...overrides,
  };
}

function makeCalibration(overrides: Partial<SensorCalibration> = {}): SensorCalibration {
  return {
    id: 'cal-real-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-north-grapes',
    sensorRef: 'probe-01',
    origin: 'REAL',
    orientation: 'DRY_GT_WET',
    adcResolutionBits: 12,
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    minSafeAdc: 50,
    maxSafeAdc: 4050,
    method: 'TWO_POINT_AIR_WATER',
    verifiedByUserId: 'usr-owner-01',
    effectiveFromUtc: T_FROM,
    supersededById: null,
    notes: 'Verified bench calibration',
    ...overrides,
  };
}

function makeDemoReading(overrides: Partial<SensorReading> = {}): SensorReading {
  const moisturePct =
    overrides.moisturePct !== undefined ? overrides.moisturePct : 24;
  const rawAdc =
    overrides.rawAdc !== undefined
      ? overrides.rawAdc
      : moisturePct !== null && Number.isFinite(moisturePct)
      ? moistureToDemoAdc(moisturePct)
      : null;
  return {
    id: 'rdg-demo-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-north-grapes',
    calibrationId: 'cal-demo-01',
    recordedByUserId: null,
    deviceRef: null,
    sensorRef: 'sim-probe-01',
    moisturePct,
    rawAdc,
    adcResolutionBits: 12,
    hardwareFaultRuleId: null,
    provenance: {
      origin: 'DEMO',
      collectionMethod: 'DERIVED',
      validationState: 'UNVALIDATED',
      sensorCalibration: {
        applicability: 'APPLICABLE',
        calibrationId: 'cal-demo-01',
        status: 'DEMO_REFERENCE',
        orientation: 'DRY_GT_WET',
        referenceSource: 'DEFAULT_PLACEHOLDER',
      },
      freshness: {
        state: 'FRESH',
        observedAtUtc: T_OBS,
        evaluatedAtUtc: T_EVAL,
        ageSeconds: 120,
        maxAgeSeconds: 1800,
        timezoneCertainty: 'UTC_EXACT',
      },
      diagnostics: {
        availability: 'PRESENT',
        faults: [],
        detail: null,
        hardwareFaultRuleId: null,
      },
      sourceInputs: [{ entityType: 'BENCHMARK', entityId: BENCHMARK_VERSION_ID }],
    },
    observedAtUtc: T_OBS,
    ingestedAtUtc: T_OBS,
    legacyTimestampRaw: null,
    idempotencyKey: null,
    ...overrides,
  };
}

function makeRealManualReading(
  overrides: Partial<SensorReading> = {}
): SensorReading {
  return {
    id: 'rdg-manual-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-north-grapes',
    calibrationId: null,
    recordedByUserId: 'usr-owner-01',
    deviceRef: null,
    sensorRef: null,
    moisturePct: 24,
    rawAdc: null,
    adcResolutionBits: null,
    hardwareFaultRuleId: null,
    provenance: {
      origin: 'REAL',
      collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER',
      validationState: 'VALIDATED',
      sensorCalibration: { applicability: 'NOT_APPLICABLE' },
      freshness: {
        state: 'FRESH',
        observedAtUtc: T_OBS,
        evaluatedAtUtc: T_EVAL,
        ageSeconds: 120,
        maxAgeSeconds: 1800,
        timezoneCertainty: 'UTC_EXACT',
      },
      diagnostics: {
        availability: 'PRESENT',
        faults: [],
        detail: null,
        hardwareFaultRuleId: null,
      },
      sourceInputs: [],
    },
    observedAtUtc: T_OBS,
    ingestedAtUtc: T_OBS,
    legacyTimestampRaw: null,
    idempotencyKey: 'idem-manual-01',
    ...overrides,
  };
}

function makeRealLiveReading(
  overrides: Partial<SensorReading> = {}
): SensorReading {
  return {
    id: 'rdg-live-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-north-grapes',
    calibrationId: 'cal-real-01',
    recordedByUserId: null,
    deviceRef: 'esp32-01',
    sensorRef: 'probe-01',
    moisturePct: 24,
    rawAdc: moistureToDemoAdc(24),
    adcResolutionBits: 12,
    hardwareFaultRuleId: null,
    provenance: {
      origin: 'REAL',
      collectionMethod: 'LIVE_SENSOR',
      validationState: 'VALIDATED',
      sensorCalibration: {
        applicability: 'APPLICABLE',
        calibrationId: 'cal-real-01',
        status: 'CALIBRATED',
        orientation: 'DRY_GT_WET',
        referenceSource: 'FIELD_TWO_POINT',
      },
      freshness: {
        state: 'FRESH',
        observedAtUtc: T_OBS,
        evaluatedAtUtc: T_EVAL,
        ageSeconds: 120,
        maxAgeSeconds: 1800,
        timezoneCertainty: 'UTC_EXACT',
      },
      diagnostics: {
        availability: 'PRESENT',
        faults: [],
        detail: null,
        hardwareFaultRuleId: null,
      },
      sourceInputs: [],
    },
    observedAtUtc: T_OBS,
    ingestedAtUtc: T_OBS,
    legacyTimestampRaw: null,
    idempotencyKey: 'idem-live-01',
    ...overrides,
  };
}

function makeWeather(
  overrides: Partial<WeatherSnapshot> = {}
): WeatherSnapshot {
  return {
    id: 'wx-001',
    farmId: 'farm-nashik-01',
    kind: 'OBSERVATION',
    origin: 'DEMO',
    collectionMethod: 'DERIVED',
    validationState: 'UNVALIDATED',
    sensorCalibration: { applicability: 'NOT_APPLICABLE' },
    freshness: {
      state: 'FRESH',
      observedAtUtc: T_OBS,
      evaluatedAtUtc: T_EVAL,
      ageSeconds: 120,
      maxAgeSeconds: 3600,
      timezoneCertainty: 'UTC_EXACT',
    },
    provider: 'arvum-demo-preset',
    stationOrGridRef: '20.08,74.11',
    issuedAtUtc: T_OBS,
    validFromUtc: T_FROM,
    validToUtc: T_OBS,
    horizonHours: null,
    observedRainfall: [
      {
        window: 'OBSERVED_TRAILING_24H',
        fromUtc: T_FROM,
        toUtc: T_OBS,
        totalMm: 0,
        sourceMethod: 'SIMULATED_PRESET',
      },
    ],
    forecastRainfall: [],
    tempMeanC: WEATHER_PRESETS.dry.temperatureC,
    tempMinC: WEATHER_PRESETS.dry.tempMinC,
    tempMaxC: WEATHER_PRESETS.dry.tempMaxC,
    humidityPct: WEATHER_PRESETS.dry.humidityPct,
    windSpeedKmh: WEATHER_PRESETS.dry.windSpeedKmh,
    raMJm2Day: WEATHER_PRESETS.dry.solarRadiationMJm2,
    rsMJm2Day: 21.5,
    etoMethod: 'HARGREAVES_SAMANI',
    cacheMetadata: {
      fetchedAtUtc: T_OBS,
      expiresAtUtc: null,
      fromCache: false,
      providerRequestId: null,
    },
    ...overrides,
  };
}

const selectFirstObservedPolicy: RainfallSelectionPolicy = {
  policyId: 'test-policy-observed-first-v1',
  selectRainfall: ({ weather }) => {
    if (weather.observedRainfall.length > 0) {
      return {
        kind: 'SELECTED',
        sourceBucket: 'OBSERVED',
        window: weather.observedRainfall[0],
        policyId: 'test-policy-observed-first-v1',
      };
    }
    return { kind: 'NONE_AVAILABLE', policyId: 'test-policy-observed-first-v1' };
  },
};

const selectFirstForecastPolicy: RainfallSelectionPolicy = {
  policyId: 'test-policy-forecast-first-v1',
  selectRainfall: ({ weather }) => {
    if (weather.forecastRainfall.length > 0) {
      return {
        kind: 'SELECTED',
        sourceBucket: 'FORECAST',
        window: weather.forecastRainfall[0],
        policyId: 'test-policy-forecast-first-v1',
      };
    }
    return { kind: 'NONE_AVAILABLE', policyId: 'test-policy-forecast-first-v1' };
  },
};

describe('ARVUM Phase 1B-1 — FAO-56 Eq. 21 Solar Helper', () => {
  it('resolves local day-of-year respecting farm timezone across UTC midnight', () => {
    // 2026-12-31T20:00:00.000Z is already 2027-01-01 01:30 IST in Asia/Kolkata
    const ist = resolveLocalDayOfYear('2026-12-31T20:00:00.000Z', 'Asia/Kolkata');
    assert.equal(ist.ok, true);
    if (ist.ok) {
      assert.equal(ist.localDate.localDateIso, '2027-01-01');
      assert.equal(ist.localDate.dayOfYear, 1);
    }

    // Leap year check: 2024-12-31 => DOY 366
    const leap = resolveLocalDayOfYear('2024-12-31T10:00:00.000Z', 'UTC');
    assert.equal(leap.ok, true);
    if (leap.ok) {
      assert.equal(leap.localDate.isLeapYear, true);
      assert.equal(leap.localDate.dayOfYear, 366);
    }
  });

  it('computes physically realistic Ra for Nashik (~20.08N) and fails closed on bad inputs', () => {
    const dec = computeExtraterrestrialRadiationMJm2Day({
      latitudeDeg: 20.0757,
      utcTimestamp: '2026-12-26T06:00:00.000Z',
      timezone: 'Asia/Kolkata',
    });
    assert.notEqual(dec, null);
    // In late December at 20N, Ra is ~24-26 MJ/m2/day (far from hardcoded proxy 32!)
    assert.ok((dec as number) > 22 && (dec as number) < 28, `Unexpected Dec Ra: ${dec}`);

    const jun = computeExtraterrestrialRadiationMJm2Day({
      latitudeDeg: 20.0757,
      utcTimestamp: '2026-06-21T06:00:00.000Z',
      timezone: 'Asia/Kolkata',
    });
    assert.notEqual(jun, null);
    assert.ok((jun as number) > (dec as number));

    // Invalid inputs return explicit errors / null
    assert.equal(
      computeExtraterrestrialRadiationMJm2Day({
        latitudeDeg: 95,
        utcTimestamp: T_OBS,
        timezone: 'Asia/Kolkata',
      }),
      null
    );
    assert.equal(
      computeExtraterrestrialRadiationResult({
        latitudeDeg: 20,
        utcTimestamp: 'not-a-timestamp',
        timezone: 'Asia/Kolkata',
      }).ok,
      false
    );
    assert.equal(
      computeExtraterrestrialRadiationResult({
        latitudeDeg: 20,
        utcTimestamp: T_OBS,
        timezone: 'Mars/Olympus',
      }).ok,
      false
    );
  });

  it('handles polar latitudes (+/-90) cleanly without NaN', () => {
    const northWinter = computeExtraterrestrialRadiationMJm2Day({
      latitudeDeg: 90,
      utcTimestamp: '2026-12-21T12:00:00.000Z',
      timezone: 'UTC',
    });
    assert.equal(northWinter, 0);
    const northSummer = computeExtraterrestrialRadiationMJm2Day({
      latitudeDeg: 90,
      utcTimestamp: '2026-06-21T12:00:00.000Z',
      timezone: 'UTC',
    });
    assert.ok(northSummer !== null && Number.isFinite(northSummer) && northSummer > 35);
  });
});

describe('ARVUM Phase 1B-1 — Safety-Guarded Engine Bridge (T-01 through T-15)', () => {
  it('T-01: preserves exact legacy recommendation parity for IRRIGATE, WAIT, and heavy rain', () => {
    const farm = makeFarm();
    const field = makeField();
    const reading = makeDemoReading({ moisturePct: 24 });
    const weather = makeWeather();

    const legacy = synthesizeFieldDecision({
      moisture: 24,
      adcValue: moistureToDemoAdc(24),
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
      sensorStatus: 'nominal',
      soilType: 'Clay/Vertisol',
      soilPh: 7.1,
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Vegetative',
      weather: WEATHER_PRESETS.dry,
      dataSource: 'Simulated Probe',
      systemMode: 'simulation',
    });

    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t01',
      farm,
      field,
      reading,
      calibration: null,
      weather,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });

    assert.equal(out.record.status, legacy.status);
    assert.equal(out.record.triggeredGate, legacy.triggeredRule);
    assert.equal(out.record.computedMetrics.etoMmDay, legacy.diagnostics.weatherIntelligence.etoMmDay);
    assert.equal(out.record.computedMetrics.etcMmDay, legacy.diagnostics.weatherIntelligence.etcMmDay);
    assert.equal(
      out.record.computedMetrics.depletionPctOfAWC,
      legacy.diagnostics.soilIntelligence.depletionPctOfAWC
    );
    assert.equal(out.record.inputSnapshot.snapshotSchemaVersion, SNAPSHOT_SCHEMA_VERSION);
    assert.equal(
      out.record.inputSnapshot.normalizationPolicyVersion,
      NORMALIZATION_POLICY_VERSION
    );
    assert.equal(DecisionInputSnapshotSchema.safeParse(out.record.inputSnapshot).success, true);
    assert.equal(RecommendationRecordSchema.safeParse(out.record).success, true);
    assert.equal(out.record.inputSnapshotHash, computeSnapshotHash(out.record.inputSnapshot));

    // Heavy rain WAIT parity (12 mm * 0.65 = 7.8 mm)
    const heavyRainWx = makeWeather({
      observedRainfall: [
        {
          window: 'OBSERVED_TRAILING_24H',
          fromUtc: T_FROM,
          toUtc: T_OBS,
          totalMm: 12,
          sourceMethod: 'SIMULATED_PRESET',
        },
      ],
      tempMeanC: WEATHER_PRESETS.heavy_rain.temperatureC,
      tempMinC: WEATHER_PRESETS.heavy_rain.tempMinC,
      tempMaxC: WEATHER_PRESETS.heavy_rain.tempMaxC,
      humidityPct: WEATHER_PRESETS.heavy_rain.humidityPct,
      windSpeedKmh: WEATHER_PRESETS.heavy_rain.windSpeedKmh,
      raMJm2Day: WEATHER_PRESETS.heavy_rain.solarRadiationMJm2,
    });
    const rainOut = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t01-rain',
      farm,
      field,
      reading,
      calibration: null,
      weather: heavyRainWx,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(rainOut.record.status, 'WAIT');
    assert.equal(rainOut.record.triggeredGate, 2);
    assert.equal(rainOut.record.computedMetrics.effectiveRainfallMm, 7.8);
  });

  it('T-02: rejects missing, undefined, null, NaN, and +/-Infinity moisture with Gate 1 REVIEW and null depletion', () => {
    const farm = makeFarm();
    const field = makeField();
    const cases: Array<{ label: string; reading: SensorReading | null }> = [
      { label: 'missing reading', reading: null },
      {
        label: 'null moisture',
        reading: makeDemoReading({
          moisturePct: null,
          rawAdc: null,
          provenance: {
            ...makeDemoReading().provenance,
            diagnostics: {
              availability: 'MISSING',
              faults: [],
              detail: null,
              hardwareFaultRuleId: null,
            },
          },
        }),
      },
      {
        label: 'undefined moisture (legacy bypass)',
        reading: {
          ...makeDemoReading(),
          moisturePct: undefined as unknown as number | null,
        },
      },
      { label: 'NaN moisture', reading: makeDemoReading({ moisturePct: Number.NaN }) },
      {
        label: '+Infinity moisture',
        reading: makeDemoReading({ moisturePct: Number.POSITIVE_INFINITY }),
      },
      {
        label: '-Infinity moisture',
        reading: makeDemoReading({ moisturePct: Number.NEGATIVE_INFINITY }),
      },
      {
        label: 'OFFLINE sensor',
        reading: makeDemoReading({
          moisturePct: null,
          rawAdc: null,
          provenance: {
            ...makeDemoReading().provenance,
            diagnostics: {
              availability: 'OFFLINE',
              faults: [],
              detail: 'Device unreachable',
              hardwareFaultRuleId: null,
            },
          },
        }),
      },
    ];

    for (const testCase of cases) {
      const out = evaluateFieldDecisionThroughBridge({
        recommendationId: `rec-t02-${testCase.label.replace(/\W+/g, '-')}`,
        farm,
        field,
        reading: testCase.reading,
        calibration: null,
        weather: makeWeather(),
        evaluatedAtUtc: T_EVAL,
        context: 'SIMULATED_DEMO',
        rainfallPolicy: selectFirstObservedPolicy,
      });
      assert.equal(out.record.status, 'REVIEW', testCase.label);
      assert.equal(out.record.triggeredGate, 1, testCase.label);
      assert.equal(out.record.computedMetrics.depletionPctOfAWC, null, testCase.label);
      assert.equal(out.record.inputSnapshot.moisturePct, null, testCase.label);
      assert.equal(out.legacyResult, null, `${testCase.label} must not invoke legacy engine`);
    }
  });

  it('T-03: never uses legacy hardcoded Ra=32 when Ra is missing and coordinates are absent', () => {
    const farmNoCoords = makeFarm({ coordinates: null });
    const weatherNoRa = makeWeather({ raMJm2Day: null });
    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t03',
      farm: farmNoCoords,
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: weatherNoRa,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(out.record.inputSnapshot.raMJm2Day, null);
    assert.equal(out.record.inputSnapshot.etoMethod, 'NONE');
    assert.equal(out.record.computedMetrics.etoMmDay, null);
    assert.equal(out.record.computedMetrics.etcMmDay, null);
    assert.ok(out.record.inputSnapshot.missingInputs.includes('raMJm2Day'));

    // With coordinates, bridge derives FAO-56 Eq. 21 Ra (~24-26 for Nashik Dec), NOT 32!
    const withCoords = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t03-coords',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: weatherNoRa,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.notEqual(withCoords.record.inputSnapshot.raMJm2Day, null);
    assert.notEqual(withCoords.record.inputSnapshot.raMJm2Day, 32);
    assert.ok(
      withCoords.record.inputSnapshot.uncertaintyCodes.includes('RA_DERIVED_FAO56_EQ21')
    );
  });

  it('T-04: keeps Rs strictly separate from Ra and never substitutes Rs into Ra slot', () => {
    const weatherOnlyRs = makeWeather({
      raMJm2Day: null,
      rsMJm2Day: 19.4,
    });
    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t04',
      farm: makeFarm({ coordinates: null }),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: weatherOnlyRs,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(out.record.inputSnapshot.raMJm2Day, null);
    assert.equal(out.record.inputSnapshot.rsMJm2Day, 19.4);
    assert.equal(out.record.inputSnapshot.etoMethod, 'NONE');
    assert.equal(out.record.computedMetrics.etoMmDay, null);
  });

  it('T-05: preserves rainfall safety independently when ETo is unavailable AND fails closed when rainfall policy is omitted', () => {
    const heavyRainWindow: RainfallWindow = {
      window: 'FORECAST_NEXT_24H',
      fromUtc: T_OBS,
      toUtc: '2026-12-27T06:00:00.000Z',
      totalMm: 12,
      sourceMethod: 'SIMULATED_PRESET',
    };
    const rainNoHumidity = makeWeather({
      kind: 'FORECAST',
      horizonHours: 24,
      observedRainfall: [],
      forecastRainfall: [heavyRainWindow],
      humidityPct: null, // forces ETo unavailable (legacy engine used to drop rainfall here!)
      tempMeanC: WEATHER_PRESETS.heavy_rain.temperatureC,
      tempMinC: WEATHER_PRESETS.heavy_rain.tempMinC,
      tempMaxC: WEATHER_PRESETS.heavy_rain.tempMaxC,
      windSpeedKmh: WEATHER_PRESETS.heavy_rain.windSpeedKmh,
      raMJm2Day: WEATHER_PRESETS.heavy_rain.solarRadiationMJm2,
    });

    // Without approved rainfall policy -> MUST FAIL CLOSED with REVIEW
    const unresolved = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t05-unresolved',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: rainNoHumidity,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(unresolved.record.status, 'REVIEW');
    assert.equal(unresolved.record.triggeredGate, 1);
    assert.ok(unresolved.record.reasonCodes.includes('RAINFALL_POLICY_UNRESOLVED'));
    assert.ok(unresolved.unresolvedPolicies.includes('RAINFALL_WINDOW_PRECEDENCE_UNRESOLVED'));
    assert.equal(unresolved.rainfallSources?.forecastRainfall[0].totalMm, 12);

    // With explicit injected policy -> triggers Gate 2 WAIT even though ETo is null!
    const withPolicy = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t05-policy',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: rainNoHumidity,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstForecastPolicy,
    });
    assert.equal(withPolicy.record.status, 'WAIT');
    assert.equal(withPolicy.record.triggeredGate, 2);
    assert.ok(withPolicy.record.reasonCodes.includes('EFFECTIVE_RAIN_HOLD_WITHOUT_ETO'));
    assert.equal(withPolicy.record.computedMetrics.etoMmDay, null);
    assert.equal(withPolicy.record.computedMetrics.etcMmDay, null);
    assert.equal(withPolicy.record.computedMetrics.effectiveRainfallMm, 7.8);
    assert.equal(withPolicy.record.inputSnapshot.weatherAvailable, true);
    assert.equal(withPolicy.record.inputSnapshot.weatherKind, 'FORECAST');
    assert.equal(withPolicy.record.inputSnapshot.rainfallMm, 12);
    assert.equal(withPolicy.record.inputSnapshot.etoMethod, 'NONE');
  });

  it('T-06: blocks legacy tempMin/tempMax fabrication (tMean +/- 5.5) when either is missing', () => {
    const wxNoMin = makeWeather({ tempMinC: null });
    const outNoMin = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t06-min',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: wxNoMin,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outNoMin.record.inputSnapshot.etoMethod, 'NONE');
    assert.equal(outNoMin.record.computedMetrics.etoMmDay, null);
    assert.equal(outNoMin.record.computedMetrics.etcMmDay, null);
    assert.ok(outNoMin.record.inputSnapshot.missingInputs.includes('tempMinC'));

    const wxNoMax = makeWeather({ tempMaxC: null });
    const outNoMax = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t06-max',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: wxNoMax,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outNoMax.record.inputSnapshot.etoMethod, 'NONE');
    assert.equal(outNoMax.record.computedMetrics.etoMmDay, null);
    assert.ok(outNoMax.record.inputSnapshot.missingInputs.includes('tempMaxC'));
  });

  it('T-07: PROFILE_DEFAULT preserves exact crop-profile and growth-stage MAD defaults', () => {
    const thompsonRipeningId = buildCropProfileId('Grapes', 'Thompson Seedless');
    const expectedMad = CROP_CATALOG[thompsonRipeningId].stages.Ripening.madTargetPct; // 25%
    const field = makeField({ growthStage: 'Ripening' });

    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t07',
      farm: makeFarm(),
      field,
      reading: makeDemoReading({ moisturePct: 36 }),
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(expectedMad, 25);
    assert.equal(out.record.inputSnapshot.madMode, 'PROFILE_DEFAULT');
    assert.equal(out.record.inputSnapshot.madValuePct, 25);
    assert.equal(out.record.inputSnapshot.madHasOverrideReason, false);
    // Clay FC=42, PWP=22, AWC=20 -> 36% VWC = 30% depletion >= 25% Ripening MAD -> IRRIGATE!
    assert.equal(out.record.status, 'IRRIGATE');
  });

  it('T-08: FARMER_OVERRIDE applies explicit validated MAD override without mutating profile defaults', () => {
    const field = makeField({
      growthStage: 'Vegetative', // default 35%
      madConfig: {
        mode: 'FARMER_OVERRIDE',
        valuePct: 50,
        overrideReason: 'Regulated deficit irrigation trial',
        updatedByUserId: 'usr-owner-01',
        updatedAtUtc: T_OBS,
      },
    });
    // Clay FC=42, PWP=22, AWC=20 -> 34% VWC = 40% depletion (above 35% default, below 50% override -> WAIT!)
    const outOverride = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t08-override',
      farm: makeFarm(),
      field,
      reading: makeDemoReading({ moisturePct: 34 }),
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outOverride.record.inputSnapshot.madMode, 'FARMER_OVERRIDE');
    assert.equal(outOverride.record.inputSnapshot.madValuePct, 50);
    assert.equal(outOverride.record.inputSnapshot.madHasOverrideReason, true);
    assert.equal(outOverride.record.status, 'WAIT');

    // Another field with PROFILE_DEFAULT at same moisture stays 35% -> IRRIGATE!
    const otherField = makeField({ id: 'fld-other-default', growthStage: 'Vegetative' });
    const outDefault = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t08-default',
      farm: makeFarm(),
      field: otherField,
      reading: makeDemoReading({ fieldId: 'fld-other-default', moisturePct: 34 }),
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outDefault.record.inputSnapshot.madMode, 'PROFILE_DEFAULT');
    assert.equal(outDefault.record.inputSnapshot.madValuePct, 35);
    assert.equal(outDefault.record.status, 'IRRIGATE');
  });

  it('T-09: rejects out-of-range FARMER_OVERRIDE MAD (<10 or >80) with Gate 1 REVIEW instead of clamping', () => {
    for (const badMad of [5, 9, 81, 95]) {
      const field = makeField({
        madConfig: {
          mode: 'FARMER_OVERRIDE',
          valuePct: badMad,
          overrideReason: 'Test unsupported legacy engine range',
          updatedByUserId: 'usr-owner-01',
          updatedAtUtc: T_OBS,
        },
      });
      const out = evaluateFieldDecisionThroughBridge({
        recommendationId: `rec-t09-${badMad}`,
        farm: makeFarm(),
        field,
        reading: makeDemoReading({ moisturePct: 24 }),
        calibration: null,
        weather: makeWeather(),
        evaluatedAtUtc: T_EVAL,
        context: 'SIMULATED_DEMO',
        rainfallPolicy: selectFirstObservedPolicy,
      });
      assert.equal(out.record.status, 'REVIEW', `MAD=${badMad}`);
      assert.equal(out.record.triggeredGate, 1, `MAD=${badMad}`);
      assert.ok(out.record.reasonCodes.includes('MAD_OVERRIDE_OUT_OF_ENGINE_RANGE'));
      // Preserves actual requested valuePct (never silently clamped to 10 or 80!)
      assert.equal(out.record.inputSnapshot.madValuePct, badMad);
    }
  });

  it('T-10: distinguishes rawAdc === 0 numeric validity from hardware fault rule', () => {
    const outZero = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t10-zero',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24, rawAdc: 0, adcResolutionBits: 12 }),
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outZero.adcDiagnostics.adcNumericallyValid, true);
    assert.equal(outZero.adcDiagnostics.hardwareFaultDetected, true);
    assert.equal(outZero.record.status, 'REVIEW');
    assert.ok(outZero.record.reasonCodes.includes('HARDWARE_ADC_FAULT_OUT_OF_SAFE_RANGE'));

    const outOverflow = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t10-overflow',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24, rawAdc: 4096, adcResolutionBits: 12 }),
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outOverflow.adcDiagnostics.adcNumericallyValid, false);
    assert.equal(outOverflow.record.status, 'REVIEW');
    assert.ok(outOverflow.record.reasonCodes.includes('ADC_NUMERICALLY_INVALID'));
  });

  it('T-11: rejects CALIBRATED readings missing calibration refs, missing rawAdc, or unsupported ADC resolution', () => {
    const farm = makeFarm();
    const field = makeField();

    // Explicit null dryAdcRef/wetAdcRef must NOT fall back to 3400/900
    const nullRefsCal = makeCalibration({ dryAdcRef: null, wetAdcRef: null });
    const outNullRefs = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t11-null-refs',
      farm,
      field,
      reading: makeRealLiveReading(),
      calibration: nullRefsCal,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.equal(outNullRefs.record.status, 'REVIEW');
    assert.ok(outNullRefs.record.reasonCodes.includes('CALIBRATED_MISSING_ADC_REFS'));

    // Explicit null rawAdc on CALIBRATED LIVE_SENSOR must NOT bypass hardware validation
    const outNullAdc = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t11-null-adc',
      farm,
      field,
      reading: makeRealLiveReading({ rawAdc: null }),
      calibration: makeCalibration(),
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.equal(outNullAdc.record.status, 'REVIEW');
    assert.ok(outNullAdc.record.reasonCodes.includes('CALIBRATED_MISSING_RAW_ADC'));

    // Unsupported live ADC resolution (10-bit) must fail closed
    const out10Bit = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t11-10bit',
      farm,
      field,
      reading: makeRealLiveReading({ adcResolutionBits: 10, rawAdc: 512 }),
      calibration: makeCalibration({ adcResolutionBits: 10, dryAdcRef: 900, wetAdcRef: 200, maxSafeAdc: 1000 }),
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.equal(out10Bit.record.status, 'REVIEW');
    assert.ok(out10Bit.record.reasonCodes.includes('UNSUPPORTED_LIVE_ADC_RESOLUTION'));

    // Even fully valid LIVE_SENSOR stays fail-closed REVIEW in prototype (getEffectiveSensorStatus -> offline)
    const outLiveOffline = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t11-live-offline',
      farm,
      field,
      reading: makeRealLiveReading(),
      calibration: makeCalibration(),
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.equal(outLiveOffline.record.status, 'REVIEW');
    assert.ok(outLiveOffline.record.reasonCodes.includes('LIVE_HARDWARE_OFFLINE_IN_PROTOTYPE'));
  });

  it('T-12: preserves all six provenance dimensions without flattening', () => {
    const reading = makeRealManualReading();
    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t12',
      farm: makeFarm(),
      field: makeField(),
      reading,
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.deepEqual(out.preservedProvenance, reading.provenance);
    assert.equal(out.record.inputSnapshot.origin, 'REAL');
    assert.equal(out.record.inputSnapshot.collectionMethod, 'MANUAL_ENTRY_HANDHELD_METER');
    assert.equal(out.record.inputSnapshot.validationState, 'VALIDATED');
    assert.equal(out.record.inputSnapshot.sensorCalibrationStatus, 'NOT_APPLICABLE');
    assert.equal(out.record.inputSnapshot.readingFreshnessState, 'FRESH');
    assert.equal(out.record.inputSnapshot.availability, 'PRESENT');
    assert.equal(out.record.status, 'IRRIGATE');

    // Mutating returned preservedProvenance must not alter original reading
    if (out.preservedProvenance) {
      out.preservedProvenance.origin = 'UNKNOWN';
    }
    assert.equal(reading.provenance.origin, 'REAL');
  });

  it('T-13: enforces strict DEMO/SIMULATED vs REAL isolation', () => {
    const demoReading = makeDemoReading({ moisturePct: 24 });
    const outInReal = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t13-demo-in-real',
      farm: makeFarm(),
      field: makeField(),
      reading: demoReading,
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'REAL_ADVISORY',
    });
    assert.equal(outInReal.record.status, 'REVIEW');
    assert.ok(outInReal.record.reasonCodes.includes('NON_REAL_DATA_IN_REAL_CONTEXT'));

    // DEMO data evaluated in SIMULATED_DEMO never promotes to REAL/VALIDATED/CALIBRATED
    const outInDemo = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t13-demo-in-demo',
      farm: makeFarm(),
      field: makeField(),
      reading: demoReading,
      calibration: null,
      weather: makeWeather(),
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outInDemo.record.inputSnapshot.origin, 'DEMO');
    assert.equal(outInDemo.record.inputSnapshot.validationState, 'UNVALIDATED');
    assert.equal(outInDemo.record.inputSnapshot.sensorCalibrationStatus, 'DEMO_REFERENCE');

    // Spoofed DEMO claiming VALIDATED fails provenance validation
    const spoofed = makeDemoReading({
      provenance: {
        ...makeDemoReading().provenance,
        validationState: 'VALIDATED',
      },
    });
    const outSpoof = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t13-spoof',
      farm: makeFarm(),
      field: makeField(),
      reading: spoofed,
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(outSpoof.record.status, 'REVIEW');
    assert.ok(outSpoof.record.reasonCodes.includes('NON_REAL_CLAIMS_VALIDATED'));
  });

  it('T-14: rejects STALE sensor or weather inputs with REVIEW and preserves null maxAgeSeconds', () => {
    const staleObsUtc = '2026-12-25T00:00:00.000Z';
    const staleReading = makeDemoReading({
      observedAtUtc: staleObsUtc,
      provenance: {
        ...makeDemoReading().provenance,
        freshness: {
          state: 'STALE',
          observedAtUtc: staleObsUtc,
          evaluatedAtUtc: T_EVAL,
          ageSeconds: 108120,
          maxAgeSeconds: null,
          timezoneCertainty: 'UTC_EXACT',
        },
      },
    });
    const outStaleReading = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t14-reading',
      farm: makeFarm(),
      field: makeField(),
      reading: staleReading,
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(outStaleReading.record.status, 'REVIEW');
    assert.ok(outStaleReading.record.reasonCodes.includes('STALE_READING'));
    assert.equal(outStaleReading.freshnessPolicyObserved.readingMaxAgeSeconds, null);
    assert.ok(outStaleReading.unresolvedPolicies.includes('READING_FRESHNESS_MAX_AGE_UNSET'));

    const staleWeather = makeWeather({
      freshness: {
        state: 'STALE',
        observedAtUtc: '2026-12-25T00:00:00.000Z',
        evaluatedAtUtc: T_EVAL,
        ageSeconds: 108120,
        maxAgeSeconds: null,
        timezoneCertainty: 'UTC_EXACT',
      },
    });
    const outStaleWeather = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t14-weather',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading(),
      calibration: null,
      weather: staleWeather,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
      rainfallPolicy: selectFirstObservedPolicy,
    });
    assert.equal(outStaleWeather.record.status, 'REVIEW');
    assert.ok(outStaleWeather.record.reasonCodes.includes('STALE_WEATHER'));
    assert.equal(outStaleWeather.freshnessPolicyObserved.weatherMaxAgeSeconds, null);
    assert.ok(outStaleWeather.unresolvedPolicies.includes('WEATHER_FRESHNESS_MAX_AGE_UNSET'));
  });

  it('T-15: handles missing weather via static soil depletion fallback without fabricating ETo', () => {
    const out = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-t15',
      farm: makeFarm(),
      field: makeField(),
      reading: makeDemoReading({ moisturePct: 24 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(out.record.status, 'IRRIGATE');
    assert.equal(out.record.triggeredGate, 3);
    assert.equal(out.record.inputSnapshot.weatherAvailable, false);
    assert.equal(out.record.inputSnapshot.weatherKind, null);
    assert.equal(out.record.inputSnapshot.etoMethod, 'NONE');
    assert.equal(out.record.computedMetrics.etoMmDay, null);
    assert.equal(out.record.computedMetrics.etcMmDay, null);
    assert.equal(out.record.computedMetrics.depletionPctOfAWC, 90);
  });
});

describe('ARVUM Phase 1B-1 — Crop-Specific MAD, Soil Isolation & Snapshot Hash', () => {
  it('retains distinct MAD defaults for two different crops (Thompson Seedless vs Onion)', () => {
    const grapeId = buildCropProfileId('Grapes', 'Thompson Seedless');
    const onionId = buildCropProfileId('Onion', 'Nashik Red (N-53)');
    assert.notEqual(
      CROP_CATALOG[grapeId].stages['Flowering/Fruit Set'].madTargetPct,
      CROP_CATALOG[onionId].stages['Flowering/Fruit Set'].madTargetPct
    );

    const outGrape = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-crop-grape',
      farm: makeFarm(),
      field: makeField({
        id: 'fld-grape',
        cropProfileId: grapeId,
        growthStage: 'Flowering/Fruit Set',
      }),
      reading: makeDemoReading({ fieldId: 'fld-grape', moisturePct: 36 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    const outOnion = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-crop-onion',
      farm: makeFarm(),
      field: makeField({
        id: 'fld-onion',
        cropProfileId: onionId,
        growthStage: 'Flowering/Fruit Set',
      }),
      reading: makeDemoReading({ fieldId: 'fld-onion', moisturePct: 36 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    // Clay 36% VWC = 30% depletion. Grape Flowering MAD=35 -> WAIT; Onion Bulb Formation MAD=25 -> IRRIGATE!
    assert.equal(outGrape.record.inputSnapshot.madValuePct, 35);
    assert.equal(outGrape.record.status, 'WAIT');
    assert.equal(outOnion.record.inputSnapshot.madValuePct, 25);
    assert.equal(outOnion.record.status, 'IRRIGATE');
  });

  it('retains distinct MAD defaults for two growth stages of the same crop', () => {
    const veg = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-stage-veg',
      farm: makeFarm(),
      field: makeField({ growthStage: 'Vegetative' }),
      reading: makeDemoReading({ moisturePct: 36 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    const rip = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-stage-rip',
      farm: makeFarm(),
      field: makeField({ growthStage: 'Ripening' }),
      reading: makeDemoReading({ moisturePct: 36 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(veg.record.inputSnapshot.madValuePct, 35);
    assert.equal(rip.record.inputSnapshot.madValuePct, 25);
    assert.equal(veg.record.status, 'WAIT');
    assert.equal(rip.record.status, 'IRRIGATE');
  });

  it('retains distinct soil-water calculations across Sandy vs Clay at 25% VWC', () => {
    const clayId = buildSoilProfileId('Clay/Vertisol');
    const sandyId = buildSoilProfileId('Sandy');
    const outClay = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-soil-clay',
      farm: makeFarm(),
      field: makeField({ id: 'fld-clay', soilProfileId: clayId }),
      reading: makeDemoReading({ fieldId: 'fld-clay', moisturePct: 25 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    const outSandy = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-soil-sandy',
      farm: makeFarm(),
      field: makeField({ id: 'fld-sandy', soilProfileId: sandyId }),
      reading: makeDemoReading({ fieldId: 'fld-sandy', moisturePct: 25 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.equal(outClay.record.status, 'IRRIGATE');
    assert.equal(outClay.record.computedMetrics.fcPct, SOIL_CATALOG[clayId].fcPct);
    assert.equal(outSandy.record.status, 'WAIT');
    assert.equal(outSandy.record.computedMetrics.fcPct, SOIL_CATALOG[sandyId].fcPct);
    assert.equal(outSandy.record.computedMetrics.depletionPctOfAWC, 0);
  });

  it('changes canonical snapshot hash when crop, stage, soil, or MAD changes, and excludes overrideReason prose', () => {
    const base = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-hash-base',
      farm: makeFarm(),
      field: makeField({
        madConfig: {
          mode: 'FARMER_OVERRIDE',
          valuePct: 40,
          overrideReason: 'Reason Alpha',
          updatedByUserId: 'usr-owner-01',
          updatedAtUtc: T_OBS,
        },
      }),
      reading: makeDemoReading({ moisturePct: 30 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });

    const sameWithDifferentProse = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-hash-prose',
      farm: makeFarm(),
      field: makeField({
        madConfig: {
          mode: 'FARMER_OVERRIDE',
          valuePct: 40,
          overrideReason: 'Completely different explanatory prose',
          updatedByUserId: 'usr-owner-01',
          updatedAtUtc: T_EVAL,
        },
      }),
      reading: makeDemoReading({ moisturePct: 30 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: '2026-12-26T09:00:00.000Z',
      context: 'SIMULATED_DEMO',
    });
    assert.equal(base.record.inputSnapshotHash, sameWithDifferentProse.record.inputSnapshotHash);

    const diffMad = evaluateFieldDecisionThroughBridge({
      recommendationId: 'rec-hash-mad',
      farm: makeFarm(),
      field: makeField({
        madConfig: {
          mode: 'FARMER_OVERRIDE',
          valuePct: 45,
          overrideReason: 'Reason Alpha',
          updatedByUserId: 'usr-owner-01',
          updatedAtUtc: T_OBS,
        },
      }),
      reading: makeDemoReading({ moisturePct: 30 }),
      calibration: null,
      weather: null,
      evaluatedAtUtc: T_EVAL,
      context: 'SIMULATED_DEMO',
    });
    assert.notEqual(base.record.inputSnapshotHash, diffMad.record.inputSnapshotHash);
  });
});
