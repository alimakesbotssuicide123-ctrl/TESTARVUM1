/**
 * ARVUM Phase 1A — Reusable Pure Test Fixtures
 *
 * Strictly zero localStorage, zero browser globals, zero network I/O.
 * Block C fixture matches src/data/simulationData.ts:697-732 faithfully.
 */

import type {
  ApprovalDelegation,
  ApprovalRecord,
  AutomationAuthorizationContract,
  AutomationEligibilityInput,
  DecisionInputSnapshot,
  MeasurementProvenance,
  RecommendationRecord,
  SensorReading,
  WeatherSnapshot,
} from '../index';
import {
  BENCHMARK_VERSION_ID,
  NORMALIZATION_POLICY_VERSION,
  SNAPSHOT_SCHEMA_VERSION,
  buildCropProfileId,
  buildSoilProfileId,
  computeSnapshotHash,
} from '../index';

export const T0 = '2026-12-26T06:00:00.000Z';
export const T1 = '2026-12-26T06:30:00.000Z';
export const T2 = '2026-12-26T08:00:00.000Z';
export const T3 = '2026-12-26T10:00:00.000Z';

export function makeProvenance(
  overrides: Partial<MeasurementProvenance> = {}
): MeasurementProvenance {
  return {
    origin: 'REAL',
    collectionMethod: 'LIVE_SENSOR',
    validationState: 'VALIDATED',
    sensorCalibration: {
      applicability: 'APPLICABLE',
      calibrationId: 'cal-001',
      status: 'CALIBRATED',
      orientation: 'DRY_GT_WET',
      referenceSource: 'FIELD_TWO_POINT',
    },
    freshness: {
      state: 'FRESH',
      observedAtUtc: T0,
      evaluatedAtUtc: '2026-12-26T06:02:00.000Z',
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
    ...overrides,
  };
}

export function makeSensorReading(
  overrides: Partial<SensorReading> = {}
): SensorReading {
  return {
    id: 'rdg-001',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-001',
    calibrationId: 'cal-001',
    recordedByUserId: null,
    deviceRef: 'esp32-node-01',
    sensorRef: 'cap-probe-01',
    moisturePct: 24.5,
    rawAdc: 2150,
    adcResolutionBits: 12,
    hardwareFaultRuleId: null,
    provenance: makeProvenance(),
    observedAtUtc: T0,
    ingestedAtUtc: T0,
    legacyTimestampRaw: null,
    idempotencyKey: 'idem-001',
    ...overrides,
  };
}

export function makeWeatherSnapshot(
  overrides: Partial<WeatherSnapshot> = {}
): WeatherSnapshot {
  return {
    id: 'wx-snap-001',
    farmId: 'farm-nashik-01',
    kind: 'OBSERVATION',
    origin: 'REAL',
    collectionMethod: 'IMPORTED',
    validationState: 'VALIDATED',
    sensorCalibration: { applicability: 'NOT_APPLICABLE' },
    freshness: {
      state: 'FRESH',
      observedAtUtc: T0,
      evaluatedAtUtc: '2026-12-26T06:01:00.000Z',
      ageSeconds: 60,
      maxAgeSeconds: 3600,
      timezoneCertainty: 'UTC_EXACT',
    },
    provider: 'open-meteo',
    stationOrGridRef: '20.00,73.79',
    issuedAtUtc: T0,
    validFromUtc: '2026-12-25T06:00:00.000Z',
    validToUtc: T0,
    horizonHours: null,
    observedRainfall: [
      {
        window: 'OBSERVED_TRAILING_24H',
        fromUtc: '2026-12-25T06:00:00.000Z',
        toUtc: T0,
        totalMm: 0,
        sourceMethod: 'GRIDDED_MODEL',
      },
    ],
    forecastRainfall: [],
    tempMeanC: 26.5,
    tempMinC: 18.0,
    tempMaxC: 33.2,
    humidityPct: 52,
    windSpeedKmh: 9.4,
    raMJm2Day: 30.12,
    rsMJm2Day: 21.45,
    etoMethod: 'HARGREAVES_SAMANI',
    cacheMetadata: {
      fetchedAtUtc: T0,
      expiresAtUtc: T2,
      fromCache: false,
      providerRequestId: 'req-abc-123',
    },
    ...overrides,
  };
}

export function makeDecisionSnapshot(
  overrides: Partial<DecisionInputSnapshot> = {}
): DecisionInputSnapshot {
  return {
    snapshotSchemaVersion: SNAPSHOT_SCHEMA_VERSION,
    normalizationPolicyVersion: NORMALIZATION_POLICY_VERSION,
    engineVersion: 'stage5a-1.0.0',
    benchmarkVersion: BENCHMARK_VERSION_ID,
    fieldId: 'fld-001',
    readingId: 'rdg-001',
    readingObservedAtUtc: T0,
    moisturePct: 24.5,
    availability: 'PRESENT',
    faults: [],
    hardwareFaultRuleId: null,
    origin: 'REAL',
    collectionMethod: 'LIVE_SENSOR',
    validationState: 'VALIDATED',
    sensorCalibrationStatus: 'CALIBRATED',
    calibrationId: 'cal-001',
    calibrationOrientation: 'DRY_GT_WET',
    readingFreshnessState: 'FRESH',
    cropProfileId: buildCropProfileId('Grapes', 'Thompson Seedless'),
    resolvedCropType: 'Grapes',
    resolvedVariety: 'Thompson Seedless',
    varietyMatchStatus: 'EXACT',
    growthStage: 'Flowering/Fruit Set',
    soilProfileId: buildSoilProfileId('Clay/Vertisol'),
    resolvedSoilType: 'Clay/Vertisol',
    madMode: 'PROFILE_DEFAULT',
    madValuePct: 40,
    madHasOverrideReason: false,
    weatherAvailable: true,
    weatherKind: 'OBSERVATION',
    weatherFreshnessState: 'FRESH',
    activeRainfallWindow: 'OBSERVED_TRAILING_24H',
    rainfallMm: 0,
    rainfallSourceMethod: 'GRIDDED_MODEL',
    tempMeanC: 26.5,
    tempMinC: 18.0,
    tempMaxC: 33.2,
    humidityPct: 52,
    windSpeedKmh: 9.4,
    raMJm2Day: 30.12,
    rsMJm2Day: 21.45,
    etoMethod: 'HARGREAVES_SAMANI',
    missingInputs: [],
    uncertaintyCodes: [],
    ...overrides,
  };
}

export function makeRecommendationRecord(
  snapshot: DecisionInputSnapshot = makeDecisionSnapshot(),
  overrides: Partial<RecommendationRecord<DecisionInputSnapshot>> = {}
): RecommendationRecord<DecisionInputSnapshot> {
  return {
    id: 'rec-001',
    farmId: 'farm-nashik-01',
    fieldId: snapshot.fieldId,
    readingId: snapshot.readingId,
    weatherSnapshotId: 'wx-snap-001',
    supersededById: null,
    status: 'IRRIGATE',
    triggeredGate: 3,
    reasonCodes: ['DEPLETION_ABOVE_MAD'],
    engineVersion: snapshot.engineVersion,
    benchmarkVersion: snapshot.benchmarkVersion,
    inputSnapshot: snapshot,
    inputSnapshotHash: computeSnapshotHash(snapshot),
    computedMetrics: {
      fcPct: 42,
      pwpPct: 22,
      awcPct: 20,
      depletionPctOfAWC: 87.5,
      kcValue: 0.9,
      etoMmDay: 5.2,
      etcMmDay: 4.68,
      infiltrationFactor: 0.65,
      effectiveRainfallMm: 0,
      preStressEscalated: false,
    },
    evaluatedAtUtc: T0,
    ...overrides,
  };
}

export function makeApprovalRecord(
  snapshot: DecisionInputSnapshot,
  overrides: Partial<ApprovalRecord> = {}
): ApprovalRecord {
  return {
    id: 'apr-001',
    farmId: 'farm-nashik-01',
    fieldId: snapshot.fieldId,
    recommendationId: 'rec-001',
    actorUserId: 'usr-owner-01',
    decisionType: 'APPROVE_IRRIGATION',
    approvalPurpose: 'ACTUAL_IRRIGATION',
    delegationId: null,
    inputSnapshotHash: computeSnapshotHash(snapshot),
    reason: null,
    validUntilUtc: T2,
    invalidationReason: null,
    decidedAtUtc: T0,
    ...overrides,
  };
}

export function makeApprovalDelegation(
  overrides: Partial<ApprovalDelegation> = {}
): ApprovalDelegation {
  return {
    id: 'del-001',
    farmId: 'farm-nashik-01',
    granteeUserId: 'usr-agro-01',
    grantedByUserId: 'usr-owner-01',
    grantedByRole: 'OWNER',
    fieldIds: ['fld-001'],
    permissions: ['APPROVE_IRRIGATION'],
    reason: 'Seasonal harvest irrigation coverage',
    grantedAtUtc: T0,
    expiresAtUtc: T3,
    revokedAtUtc: null,
    revokedByUserId: null,
    revokedReason: null,
    ...overrides,
  };
}

export function makeEligibleAutomationInput(
  overrides: Partial<AutomationEligibilityInput> = {}
): AutomationEligibilityInput {
  return {
    recommendationStatus: 'IRRIGATE',
    operatingMode: 'AUTOMATIC',
    policyEnabled: true,
    emergencyStopEngaged: false,
    actorKind: 'HUMAN',
    approvalPurpose: 'ACTUAL_IRRIGATION',
    origin: 'REAL',
    validationState: 'VALIDATED',
    calibrationStatus: 'CALIBRATED',
    freshnessState: 'FRESH',
    availability: 'PRESENT',
    ...overrides,
  };
}

export function makeAutomationAuthorization(
  snapshotHash: string,
  overrides: Partial<AutomationAuthorizationContract> = {}
): AutomationAuthorizationContract {
  return {
    id: 'authz-001',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-001',
    recommendationId: 'rec-001',
    recommendationStatus: 'IRRIGATE',
    inputSnapshotHash: snapshotHash,
    policyId: 'pol-001',
    policyVersion: 3,
    authorizationBasis: {
      kind: 'FARMER_APPROVAL',
      approvalId: 'apr-001',
      approvalPurpose: 'ACTUAL_IRRIGATION',
    },
    permittedOperation: {
      action: 'START_IRRIGATION',
      maxRuntimeMinutes: 45,
      maxWaterLiters: 1200,
      allowedTimeWindowsLocal: [{ startHHMM: '06:00', endHHMM: '09:00' }],
    },
    validFromUtc: T0,
    validUntilUtc: T2,
    status: 'ACTIVE',
    invalidationReason: null,
    authorizedAtUtc: T0,
    ...overrides,
  };
}

export const LEGACY_FIXTURE_PAYLOAD = JSON.stringify({
  farm: {
    name: 'Patil Heritage Vineyards',
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'Niphad',
    coordinates: '20.0757° N, 74.1112° E',
    totalAreaValue: 4.5,
    totalAreaUnit: 'Hectares',
    updatedAt: '26/12/2026, 09:00 am',
  },
  systemMode: 'simulation',
  weatherPreset: 'dry',
  historyLog: [
    {
      id: 'log-seed-1',
      timestamp: '26/12/2026, 05:00 am',
      fieldId: 'fld-south-seedless',
      fieldName: 'Block B - South Seedless',
      moisturePct: 36,
      rainfallMm: 0,
      recommendation: 'WAIT',
      farmerAction: 'Pending',
      dataSourceTag: '[SIMULATED]',
      note: 'Demo seed log',
    },
  ],
  fields: [
    // 1. Seeded demo field matching actual Stage 5A Block C (src/data/simulationData.ts:697-732)
    {
      id: 'fld-east-pomegranate',
      name: 'Block C - East Orchard',
      areaValue: 1.2,
      areaUnit: 'Hectares',
      cropType: 'Pomegranate',
      variety: 'Bhagwa',
      growthStage: 'Ripening',
      irrigationMethod: 'Drip',
      soilType: 'Sandy',
      soilPh: 7.7,
      drainageNotes: 'Fast draining shallow red soil; monitor dry spikes.',
      organicMatterNotes: 'Low organic carbon noted; cover crop trial planned.',
      baselineThreshold: 40,
      moisture: 25,
      dataSource: 'Manual Entry',
      adcValue: 2775,
      esp32Pin: 'GPIO 32',
      calibrationStatus: 'CALIBRATED',
      sensorStatus: 'nominal',
      lastUpdated: '26/12/2026, 09:15 am',
      history: [
        { day: 'Mon', moisture: 31 },
        { day: 'Sun', moisture: 25 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
    // 2. Real farmer-attested Manual Entry field with unverified legacy ADC
    {
      id: 'fld-user-manual-attested',
      name: 'West Tomato Patch',
      areaValue: 0.75,
      areaUnit: 'Hectares',
      cropType: 'Tomato',
      variety: 'Abhinav Hybrid',
      growthStage: 'Vegetative',
      irrigationMethod: 'Drip',
      soilType: 'Clay/Vertisol',
      baselineThreshold: 38,
      moisture: 28,
      dataSource: 'Manual Entry',
      adcValue: 1999,
      lastUpdated: '26/12/2026, 10:00 am',
    },
    // 3. Ambiguous Manual Entry (no attestation -> UNKNOWN)
    {
      id: 'fld-user-manual-ambiguous',
      name: 'North Onion Plot',
      areaValue: 1.2,
      areaUnit: 'Acres',
      cropType: 'Onion',
      variety: 'Nashik Red (N-53)',
      growthStage: 'Initial',
      irrigationMethod: 'Surface',
      soilType: 'Silty',
      moisture: 40,
      dataSource: 'Manual Entry',
      lastUpdated: '',
    },
    // 4. Unpaired ESP32 pin with rawAdc === 0 and distinct dry/wet refs
    {
      id: 'fld-user-esp32-unpaired',
      name: 'South Vineyard Row 4',
      areaValue: 2.0,
      areaUnit: 'Acres',
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Ripening',
      irrigationMethod: 'Drip',
      soilType: 'Sandy',
      moisture: 18,
      dataSource: 'Live ESP32 Pin',
      adcValue: 0,
      esp32Pin: 'GPIO 35',
      dryAdcRef: 3200,
      wetAdcRef: 1100,
      calibrationStatus: 'CALIBRATED',
      sensorStatus: 'nominal',
      lastUpdated: 'Today 11:30',
    },
    // 5. Simulated Probe
    {
      id: 'fld-user-sim',
      name: 'Test Simulated Plot',
      areaValue: 1,
      areaUnit: 'Acres',
      cropType: 'Grapes',
      variety: 'Cabernet Sauvignon',
      growthStage: 'Vegetative',
      irrigationMethod: 'Sprinkler',
      soilType: 'Mixed',
      moisture: 35,
      dataSource: 'Simulated Probe',
      adcValue: 1750,
    },
    // 6. Corrupt / invalid entry -> quarantined verbatim
    {
      id: 'fld-corrupt-area',
      name: 'Broken Area Plot',
      areaValue: -2,
      areaUnit: 'Acres',
      growthStage: 'Vegetative',
      irrigationMethod: 'Drip',
      soilType: 'Loamy',
      moisture: 25,
      dataSource: 'Manual Entry',
    },
  ],
});
