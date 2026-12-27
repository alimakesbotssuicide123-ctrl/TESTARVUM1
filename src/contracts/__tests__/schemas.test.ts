import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  ActuationCommandContractSchema,
  ApprovalDelegationSchema,
  ApprovalRecordSchema,
  AuditEventSchema,
  AutomationAuthorizationSchema,
  AutomationPolicyContractSchema,
  ClientApprovalInputSchema,
  ClientCalibrationCreateInputSchema,
  ClientFarmCreateInputSchema,
  ClientFieldCreateInputSchema,
  ClientManualReadingInputSchema,
  DecisionInputSnapshotSchema,
  ExecutionResultContractSchema,
  FarmOverviewResponseSchema,
  GrantApprovalDelegationCommandSchema,
  MadConfigSchema,
  MigrationBatchSchema,
  QuarantineRecordSchema,
  RecommendationRecordSchema,
  RecommendationSummaryResponseSchema,
  RecordApprovalCommandSchema,
  SensorCalibrationSchema,
  SensorReadingSchema,
  WeatherSnapshotSchema,
  computeSnapshotHash,
} from '../index';
import type {
  ApprovalDelegationRepository,
  MigrationRepository,
} from '../index';
import {
  T0,
  T1,
  T2,
  T3,
  makeApprovalDelegation,
  makeApprovalRecord,
  makeAutomationAuthorization,
  makeDecisionSnapshot,
  makeProvenance,
  makeRecommendationRecord,
  makeSensorReading,
  makeWeatherSnapshot,
} from './fixtures';

const VALID_HASH = computeSnapshotHash(makeDecisionSnapshot());

describe('Layer 1: Strict Client Input Schemas', () => {
  it('rejects forbidden server-owned fields and invalid IANA timezones', () => {
    const validFarm = {
      name: 'Nashik Estate',
      country: 'India',
      state: 'Maharashtra',
      district: 'Nashik',
      village: 'Dindori',
      coordinates: { lat: 20.2, lon: 73.8 },
      timezone: 'Asia/Kolkata',
      totalAreaValue: 5,
      totalAreaUnit: 'Acres',
    };
    assert.equal(ClientFarmCreateInputSchema.safeParse(validFarm).success, true);
    assert.equal(
      ClientFarmCreateInputSchema.safeParse({ ...validFarm, userId: 'spoof' })
        .success,
      false
    );
    assert.equal(
      ClientFarmCreateInputSchema.safeParse({ ...validFarm, timezone: 'Invalid/Zone' })
        .success,
      false
    );

    assert.equal(
      ClientManualReadingInputSchema.safeParse({
        fieldId: 'fld-001',
        collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER',
        moisturePct: 0,
        observedAtUtc: T0,
        methodNote: null,
        origin: 'REAL',
      }).success,
      false
    );

    assert.equal(
      ClientFieldCreateInputSchema.safeParse({
        name: 'Block A',
        areaValue: 2,
        areaUnit: 'Acres',
        cropProfileId: 'crop:grapes:thompson-seedless',
        soilProfileId: 'soil:loamy',
        benchmarkVersion: '2026.1-provisional',
        varietyInput: 'Thompson Seedless',
        growthStage: 'Initial',
        irrigationMethod: 'Drip',
        madConfig: { mode: 'PROFILE_DEFAULT', valuePct: null, overrideReason: null },
        soilPh: 0,
        drainageNotes: '',
        organicMatterNotes: '',
        pinLabel: 'GPIO 34',
        deviceRef: 'spoofed-device',
      }).success,
      false
    );

    assert.equal(
      ClientApprovalInputSchema.safeParse({
        recommendationId: 'rec-001',
        expectedSnapshotHash: VALID_HASH,
        decisionType: 'APPROVE_IRRIGATION',
        approvalPurpose: 'ACTUAL_IRRIGATION',
        reason: null,
        inputSnapshotHash: VALID_HASH,
      }).success,
      false
    );
  });

  it('enforces calibration orientation vs ADC ordering and resolution bounds', () => {
    assert.equal(
      ClientCalibrationCreateInputSchema.safeParse({
        fieldId: 'fld-001',
        orientation: 'DRY_GT_WET',
        adcResolutionBits: 12,
        dryAdcRef: 3000,
        wetAdcRef: 0,
        method: 'TWO_POINT_AIR_WATER',
        notes: '0 accepted numerically',
      }).success,
      true
    );

    assert.equal(
      ClientCalibrationCreateInputSchema.safeParse({
        fieldId: 'fld-001',
        orientation: 'DRY_GT_WET',
        adcResolutionBits: 12,
        dryAdcRef: 500,
        wetAdcRef: 3000,
        method: 'TWO_POINT_AIR_WATER',
        notes: null,
      }).success,
      false
    );

    assert.equal(
      ClientCalibrationCreateInputSchema.safeParse({
        fieldId: 'fld-001',
        orientation: 'WET_GT_DRY',
        adcResolutionBits: 12,
        dryAdcRef: 3000,
        wetAdcRef: 500,
        method: 'TWO_POINT_AIR_WATER',
        notes: null,
      }).success,
      false
    );

    assert.equal(
      SensorCalibrationSchema.safeParse({
        id: 'cal-001',
        farmId: 'farm-01',
        fieldId: 'fld-001',
        sensorRef: null,
        origin: 'REAL',
        orientation: 'DRY_GT_WET',
        adcResolutionBits: 12,
        dryAdcRef: 3200,
        wetAdcRef: 900,
        minSafeAdc: 0,
        maxSafeAdc: 5000, // exceeds 12-bit max 4095
        method: 'TWO_POINT_AIR_WATER',
        verifiedByUserId: 'usr-01',
        effectiveFromUtc: T0,
        supersededById: null,
        notes: null,
      }).success,
      false
    );
  });
});

describe('Layer 2: Approved Permission & Delegation Contract', () => {
  const baseActor = {
    actorUserId: 'usr-owner-01',
    actorKind: 'HUMAN' as const,
    farmId: 'farm-nashik-01',
    membershipRole: 'OWNER' as const,
    membershipStatus: 'ACTIVE' as const,
    serverReceivedAtUtc: T1,
  };

  it('allows OWNER and MANAGER to approve ACTUAL_IRRIGATION on IRRIGATE with REAL origin', () => {
    for (const role of ['OWNER', 'MANAGER'] as const) {
      const res = RecordApprovalCommandSchema.safeParse({
        actor: { ...baseActor, membershipRole: role },
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'APPROVE_IRRIGATION',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: null,
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      });
      assert.equal(res.success, true, `Expected role=${role} allowed`);
    }
  });

  it('blocks VIEWER, AI_ADVISOR, and SYSTEM actors from approvals, overrides, and delegations', () => {
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: { ...baseActor, membershipRole: 'VIEWER' },
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'DISMISS',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: 'Trying to dismiss',
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );

    for (const actorKind of ['AI_ADVISOR', 'SYSTEM'] as const) {
      assert.equal(
        RecordApprovalCommandSchema.safeParse({
          actor: { ...baseActor, actorKind },
          fieldId: 'fld-001',
          payload: {
            recommendationId: 'rec-001',
            expectedSnapshotHash: VALID_HASH,
            decisionType: 'APPROVE_IRRIGATION',
            approvalPurpose: 'ACTUAL_IRRIGATION',
            reason: null,
          },
          recommendationStatus: 'IRRIGATE',
          readingOrigin: 'REAL',
          waitOverrideEnabled: false,
          activeDelegation: null,
        }).success,
        false
      );

      assert.equal(
        GrantApprovalDelegationCommandSchema.safeParse({
          actor: { ...baseActor, actorKind },
          granteeUserId: 'usr-agro-01',
          granteeRole: 'AGRONOMIST',
          fieldIds: ['fld-001'],
          permissions: ['APPROVE_IRRIGATION'],
          reason: 'Invalid AI grant',
          expiresAtUtc: T3,
        }).success,
        false
      );
    }
  });

  it('enforces scoped, revocable, non-expired ApprovalDelegation for AGRONOMIST', () => {
    const agroActor = {
      ...baseActor,
      actorUserId: 'usr-agro-01',
      membershipRole: 'AGRONOMIST' as const,
    };
    const approvePayload = {
      recommendationId: 'rec-001',
      expectedSnapshotHash: VALID_HASH,
      decisionType: 'APPROVE_IRRIGATION' as const,
      approvalPurpose: 'ACTUAL_IRRIGATION' as const,
      reason: null,
    };

    // Without delegation -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: approvePayload,
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );

    // With valid scoped delegation -> allowed
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: approvePayload,
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation(),
      }).success,
      true
    );

    // Wrong fieldId -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-other-field',
        payload: approvePayload,
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation(),
      }).success,
      false
    );

    // Revoked delegation -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: approvePayload,
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation({
          revokedAtUtc: T1,
          revokedByUserId: 'usr-owner-01',
          revokedReason: 'Coverage ended early',
        }),
      }).success,
      false
    );

    // Missing OVERRIDE_WAIT permission -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: {
          ...approvePayload,
          decisionType: 'OVERRIDE_WAIT',
          reason: 'Override attempt without permission',
        },
        recommendationStatus: 'WAIT',
        readingOrigin: 'REAL',
        waitOverrideEnabled: true,
        activeDelegation: makeApprovalDelegation({ permissions: ['APPROVE_IRRIGATION'] }),
      }).success,
      false
    );

    // Expired delegation -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: { ...agroActor, serverReceivedAtUtc: '2026-12-27T00:00:00.000Z' },
        fieldId: 'fld-001',
        payload: approvePayload,
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation(),
      }).success,
      false
    );

    // Agronomist cannot escalate or delegate
    assert.equal(
      GrantApprovalDelegationCommandSchema.safeParse({
        actor: agroActor,
        granteeUserId: 'usr-agro-02',
        granteeRole: 'AGRONOMIST',
        fieldIds: ['fld-001'],
        permissions: ['APPROVE_IRRIGATION'],
        reason: 'Privilege escalation attempt',
        expiresAtUtc: T3,
      }).success,
      false
    );

    // Self-delegation forbidden
    assert.equal(
      ApprovalDelegationSchema.safeParse(
        makeApprovalDelegation({ granteeUserId: 'usr-owner-01' })
      ).success,
      false
    );
  });

  it('allows DEMO/SIMULATED only for SIMULATED_DEMO approvals and blocks UNKNOWN from ACTUAL_IRRIGATION', () => {
    for (const origin of ['DEMO', 'SIMULATED'] as const) {
      assert.equal(
        RecordApprovalCommandSchema.safeParse({
          actor: baseActor,
          fieldId: 'fld-001',
          payload: {
            recommendationId: 'rec-001',
            expectedSnapshotHash: VALID_HASH,
            decisionType: 'APPROVE_IRRIGATION',
            approvalPurpose: 'ACTUAL_IRRIGATION',
            reason: null,
          },
          recommendationStatus: 'IRRIGATE',
          readingOrigin: origin,
          waitOverrideEnabled: false,
          activeDelegation: null,
        }).success,
        false
      );

      assert.equal(
        RecordApprovalCommandSchema.safeParse({
          actor: baseActor,
          fieldId: 'fld-001',
          payload: {
            recommendationId: 'rec-001',
            expectedSnapshotHash: VALID_HASH,
            decisionType: 'APPROVE_IRRIGATION',
            approvalPurpose: 'SIMULATED_DEMO',
            reason: null,
          },
          recommendationStatus: 'IRRIGATE',
          readingOrigin: origin,
          waitOverrideEnabled: false,
          activeDelegation: null,
        }).success,
        true
      );
    }

    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: baseActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'APPROVE_IRRIGATION',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: null,
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'UNKNOWN',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );
  });

  it('enforces DISMISS delegation, blocks DISMISS on WAIT, blocks REAL+SIMULATED_DEMO, blocks OWNER/MANAGER activeDelegation, and blocks inactive membership (F-02)', () => {
    const agroActor = {
      ...baseActor,
      actorUserId: 'usr-agro-01',
      membershipRole: 'AGRONOMIST' as const,
    };

    // AGRONOMIST DISMISS without delegation -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'DISMISS',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: 'Inspecting line pressure first',
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );

    // AGRONOMIST DISMISS with APPROVE_IRRIGATION-only delegation -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'DISMISS',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: 'Inspecting line pressure first',
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation({ permissions: ['APPROVE_IRRIGATION'] }),
      }).success,
      false
    );

    // AGRONOMIST DISMISS with valid DISMISS delegation -> allowed
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: agroActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'DISMISS',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: 'Line flushing scheduled',
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: makeApprovalDelegation({ permissions: ['DISMISS'] }),
      }).success,
      true
    );

    // DISMISS on WAIT blocked even for OWNER
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: baseActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'DISMISS',
          approvalPurpose: 'ACTUAL_IRRIGATION',
          reason: 'Trying to dismiss WAIT',
        },
        recommendationStatus: 'WAIT',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );

    // OWNER / MANAGER supplying non-null activeDelegation -> blocked
    for (const role of ['OWNER', 'MANAGER'] as const) {
      assert.equal(
        RecordApprovalCommandSchema.safeParse({
          actor: { ...baseActor, membershipRole: role },
          fieldId: 'fld-001',
          payload: {
            recommendationId: 'rec-001',
            expectedSnapshotHash: VALID_HASH,
            decisionType: 'APPROVE_IRRIGATION',
            approvalPurpose: 'ACTUAL_IRRIGATION',
            reason: null,
          },
          recommendationStatus: 'IRRIGATE',
          readingOrigin: 'REAL',
          waitOverrideEnabled: false,
          activeDelegation: makeApprovalDelegation(),
        }).success,
        false
      );
    }

    // REAL + SIMULATED_DEMO -> blocked
    assert.equal(
      RecordApprovalCommandSchema.safeParse({
        actor: baseActor,
        fieldId: 'fld-001',
        payload: {
          recommendationId: 'rec-001',
          expectedSnapshotHash: VALID_HASH,
          decisionType: 'APPROVE_IRRIGATION',
          approvalPurpose: 'SIMULATED_DEMO',
          reason: null,
        },
        recommendationStatus: 'IRRIGATE',
        readingOrigin: 'REAL',
        waitOverrideEnabled: false,
        activeDelegation: null,
      }).success,
      false
    );

    // REVOKED / INVITED membership -> blocked for approvals & delegations
    for (const membershipStatus of ['REVOKED', 'INVITED'] as const) {
      assert.equal(
        RecordApprovalCommandSchema.safeParse({
          actor: { ...baseActor, membershipStatus },
          fieldId: 'fld-001',
          payload: {
            recommendationId: 'rec-001',
            expectedSnapshotHash: VALID_HASH,
            decisionType: 'APPROVE_IRRIGATION',
            approvalPurpose: 'ACTUAL_IRRIGATION',
            reason: null,
          },
          recommendationStatus: 'IRRIGATE',
          readingOrigin: 'REAL',
          waitOverrideEnabled: false,
          activeDelegation: null,
        }).success,
        false
      );
      assert.equal(
        GrantApprovalDelegationCommandSchema.safeParse({
          actor: { ...baseActor, membershipStatus },
          granteeUserId: 'usr-agro-01',
          granteeRole: 'AGRONOMIST',
          fieldIds: ['fld-001'],
          permissions: ['APPROVE_IRRIGATION'],
          reason: 'Inactive grantor test',
          expiresAtUtc: T3,
        }).success,
        false
      );
    }

    // ApprovalRecordSchema: validUntilUtc <= decidedAtUtc rejected
    assert.equal(
      ApprovalRecordSchema.safeParse(
        makeApprovalRecord(makeDecisionSnapshot(), {
          decidedAtUtc: T1,
          validUntilUtc: T1,
        })
      ).success,
      false
    );

    // ApprovalDelegationSchema: partial revocation fields & revokedAtUtc < grantedAtUtc rejected
    assert.equal(
      ApprovalDelegationSchema.safeParse(
        makeApprovalDelegation({
          revokedAtUtc: T1,
          revokedByUserId: 'usr-owner-01',
          revokedReason: null,
        })
      ).success,
      false
    );
    assert.equal(
      ApprovalDelegationSchema.safeParse(
        makeApprovalDelegation({
          grantedAtUtc: T2,
          revokedAtUtc: T1,
          revokedByUserId: 'usr-owner-01',
          revokedReason: 'Before grant',
        })
      ).success,
      false
    );
  });
});

describe('Layer 3 & Layer 4: Cross-Field Entity & Projection Schemas', () => {
  it('enforces PROFILE_DEFAULT MAD nullability in persisted MadConfigSchema', () => {
    assert.equal(
      MadConfigSchema.safeParse({
        mode: 'PROFILE_DEFAULT',
        valuePct: null,
        overrideReason: null,
        updatedByUserId: 'usr-01',
        updatedAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      MadConfigSchema.safeParse({
        mode: 'PROFILE_DEFAULT',
        valuePct: 35,
        overrideReason: null,
        updatedByUserId: 'usr-01',
        updatedAtUtc: T0,
      }).success,
      false
    );
    assert.equal(
      MadConfigSchema.safeParse({
        mode: 'PROFILE_DEFAULT',
        valuePct: null,
        overrideReason: 'Should be null',
        updatedByUserId: 'usr-01',
        updatedAtUtc: T0,
      }).success,
      false
    );
  });

  it('enforces WeatherSnapshot NOT_APPLICABLE, validTo >= validFrom, horizonHours, window kinds, FRESH observedAtUtc, and temp ordering', () => {
    assert.equal(WeatherSnapshotSchema.safeParse(makeWeatherSnapshot()).success, true);

    // Reject APPLICABLE sensorCalibration on weather
    assert.equal(
      WeatherSnapshotSchema.safeParse({
        ...makeWeatherSnapshot(),
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: 'cal-1',
          status: 'CALIBRATED',
          orientation: 'DRY_GT_WET',
          referenceSource: 'FIELD_TWO_POINT',
        },
      }).success,
      false
    );

    assert.equal(
      WeatherSnapshotSchema.safeParse(makeWeatherSnapshot({ horizonHours: 24 })).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({ kind: 'FORECAST', horizonHours: null })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({ validFromUtc: T2, validToUtc: T0 })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          observedRainfall: [
            {
              window: 'FORECAST_NEXT_24H',
              fromUtc: T0,
              toUtc: T2,
              totalMm: 5,
              sourceMethod: 'GRIDDED_MODEL',
            },
          ],
        })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          freshness: {
            state: 'FRESH',
            observedAtUtc: null,
            evaluatedAtUtc: T0,
            ageSeconds: 0,
            maxAgeSeconds: 3600,
            timezoneCertainty: 'MISSING',
          },
        })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({ tempMinC: 35, tempMaxC: 20, tempMeanC: 25 })
      ).success,
      false
    );
  });

  it('enforces SensorReading rawAdc===0, calibrationId/observedAtUtc sync, LIVE_SENSOR applicability, and provenance invariants', () => {
    assert.equal(
      SensorReadingSchema.safeParse(makeSensorReading({ rawAdc: 0 })).success,
      true
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({ rawAdc: 5000, adcResolutionBits: 12 })
      ).success,
      false
    );
    // Mismatched top-level calibrationId
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({ calibrationId: 'cal-different' })
      ).success,
      false
    );
    // Mismatched observedAtUtc
    assert.equal(
      SensorReadingSchema.safeParse(makeSensorReading({ observedAtUtc: T1 }))
        .success,
      false
    );
    // LIVE_SENSOR cannot claim NOT_APPLICABLE calibration
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          provenance: makeProvenance({
            sensorCalibration: { applicability: 'NOT_APPLICABLE' },
          }),
        })
      ).success,
      false
    );
    // Provenance invariant enforced through SensorReadingSchema
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          provenance: makeProvenance({ origin: 'DEMO' }),
        })
      ).success,
      false
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          moisturePct: null,
          rawAdc: 1000,
          provenance: makeProvenance({
            diagnostics: {
              availability: 'OFFLINE',
              faults: [],
              detail: 'offline',
              hardwareFaultRuleId: null,
            },
          }),
        })
      ).success,
      false
    );
  });

  it('enforces DecisionInputSnapshot and RecommendationRecord cross-field & hash consistency', () => {
    const snap = makeDecisionSnapshot();
    assert.equal(DecisionInputSnapshotSchema.safeParse(snap).success, true);
    assert.equal(
      DecisionInputSnapshotSchema.safeParse(
        makeDecisionSnapshot({ availability: 'OFFLINE', moisturePct: 24.5 })
      ).success,
      false
    );
    assert.equal(
      DecisionInputSnapshotSchema.safeParse(
        makeDecisionSnapshot({ weatherAvailable: false, rainfallMm: 5 })
      ).success,
      false
    );
    assert.equal(
      DecisionInputSnapshotSchema.safeParse(
        makeDecisionSnapshot({ origin: 'DEMO', sensorCalibrationStatus: 'CALIBRATED' })
      ).success,
      false
    );

    const rec = makeRecommendationRecord(snap);
    assert.equal(RecommendationRecordSchema.safeParse(rec).success, true);
    assert.equal(
      RecommendationRecordSchema.safeParse({
        ...rec,
        inputSnapshotHash: '0'.repeat(64),
      }).success,
      false
    );
    assert.equal(
      RecommendationRecordSchema.safeParse({
        ...rec,
        fieldId: 'fld-mismatch',
      }).success,
      false
    );
    assert.equal(
      RecommendationRecordSchema.safeParse({
        ...rec,
        computedMetrics: { ...rec.computedMetrics, awcPct: 99 },
      }).success,
      false
    );
  });

  it('enforces AutomationAuthorization state, policy match, clock times, and missing entity schemas', () => {
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH)
      ).success,
      true
    );
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH, {
          status: 'ACTIVE',
          invalidationReason: 'EXPIRED',
        })
      ).success,
      false
    );
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH, {
          status: 'REVOKED',
          invalidationReason: null,
        })
      ).success,
      false
    );
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH, {
          permittedOperation: {
            action: 'START_IRRIGATION',
            maxRuntimeMinutes: 30,
            maxWaterLiters: 500,
            allowedTimeWindowsLocal: [{ startHHMM: '25:61', endHHMM: '09:00' }],
          },
        })
      ).success,
      false
    );
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH, {
          authorizationBasis: {
            kind: 'AUTOMATION_POLICY_OPT_IN',
            policyId: 'pol-999',
            policyVersion: 3,
            optInEventId: 'evt-1',
          },
        })
      ).success,
      false
    );

    assert.equal(
      AuditEventSchema.safeParse({
        id: 'aud-001',
        farmId: 'farm-01',
        actorUserId: 'usr-01',
        eventType: 'APPROVAL_RECORDED',
        entityRef: 'apr-001',
        payloadDigest: VALID_HASH,
        occurredAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      MigrationBatchSchema.safeParse({
        id: 'mig-abc',
        farmId: null,
        sourceKey: 'arvum_v2_state',
        batchHash: VALID_HASH,
        classificationRunHash: VALID_HASH,
        status: 'DRY_RUN',
        summaryCounts: {
          sourceFields: 1,
          classifiedDemo: 1,
          classifiedSimulated: 0,
          classifiedRealAttested: 0,
          classifiedUnknown: 0,
          quarantinedFields: 0,
          duplicateIdConflicts: 0,
          rootQuarantined: 0,
          syntheticDemoAdcStripped: 0,
          legacyUnverifiedAdcStripped: 0,
          unverifiedCalibrations: 1,
          unrecognizedRootKeys: 0,
          malformedRootSections: 0,
          orphanAttestations: 0,
          fieldsWithUnknownKeys: 0,
          fieldsWithMalformedMetadata: 0,
        },
        createdAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      QuarantineRecordSchema.safeParse({
        id: 'q-1',
        batchId: 'mig-abc',
        rawRecordKey: 'fld-bad',
        rawPayload: { id: 'fld-bad' },
        reasonCode: 'INVALID_AREA_VALUE',
        quarantinedAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      AutomationPolicyContractSchema.safeParse({
        id: 'pol-001',
        policyVersion: 1,
        farmId: 'farm-01',
        fieldId: 'fld-001',
        enabled: false,
        maxSingleRunMinutes: 30,
        maxDailyWaterLiters: 1000,
        allowedTimeWindowsLocal: [{ startHHMM: '06:00', endHHMM: '09:00' }],
        emergencyStopEngaged: false,
        updatedByUserId: 'usr-01',
        updatedAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      ActuationCommandContractSchema.safeParse({
        id: 'cmd-001',
        farmId: 'farm-01',
        fieldId: 'fld-001',
        authorizationSource: { kind: 'FARMER_APPROVAL', approvalId: 'apr-001' },
        requestedDurationMinutes: 20,
        requestedMaxLiters: 500,
        commandState: 'QUEUED',
        issuedAtUtc: T0,
      }).success,
      true
    );
    assert.equal(
      ExecutionResultContractSchema.safeParse({
        id: 'exec-001',
        farmId: 'farm-01',
        fieldId: 'fld-001',
        commandId: 'cmd-001',
        confirmedState: 'COMPLETED_CONFIRMED',
        confirmationSource: 'FLOW_METER',
        measuredDurationMinutes: 20,
        measuredVolumeLiters: 480,
        faultCode: null,
        reportedAtUtc: T2,
      }).success,
      true
    );

    assert.equal(
      RecommendationSummaryResponseSchema.safeParse({
        id: 'rec-001',
        fieldId: 'fld-001',
        status: 'IRRIGATE',
        triggeredGate: 3,
        inputSnapshotHash: VALID_HASH,
        origin: 'REAL',
        evaluatedAtUtc: T0,
        isSuperseded: false,
      }).success,
      true
    );
    assert.equal(
      FarmOverviewResponseSchema.safeParse({
        id: 'farm-01',
        name: 'Nashik Vineyard',
        district: 'Nashik',
        state: 'Maharashtra',
        country: 'India',
        operatingMode: 'ADVISORY',
        role: 'OWNER',
        fieldCount: 5,
      }).success,
      true
    );
  });

  it('enforces cross-field calibration, reading, weather, snapshot, and automation authorization tightening (F-03, F-06)', () => {
    const baseCal = {
      id: 'cal-001',
      farmId: 'farm-01',
      fieldId: 'fld-001',
      sensorRef: null,
      origin: 'REAL' as const,
      orientation: 'DRY_GT_WET' as const,
      adcResolutionBits: 12,
      dryAdcRef: 3200,
      wetAdcRef: 900,
      minSafeAdc: 0,
      maxSafeAdc: 4095,
      method: 'TWO_POINT_AIR_WATER' as const,
      verifiedByUserId: 'usr-01',
      effectiveFromUtc: T0,
      supersededById: null,
      notes: null,
    };
    assert.equal(SensorCalibrationSchema.safeParse(baseCal).success, true);
    assert.equal(
      SensorCalibrationSchema.safeParse({ ...baseCal, origin: 'DEMO' }).success,
      false
    );
    assert.equal(
      SensorCalibrationSchema.safeParse({
        ...baseCal,
        origin: 'UNKNOWN',
        method: 'FIELD_GRAVIMETRIC',
      }).success,
      false
    );
    assert.equal(
      SensorCalibrationSchema.safeParse({
        ...baseCal,
        origin: 'REAL',
        method: 'DEMO_PLACEHOLDER',
      }).success,
      false
    );
    assert.equal(
      SensorCalibrationSchema.safeParse({
        ...baseCal,
        origin: 'REAL',
        verifiedByUserId: null,
      }).success,
      false
    );

    // SensorReading: hardwareFaultRuleId mismatch & MANUAL_ENTRY_VISUAL with rawAdc
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({ hardwareFaultRuleId: 'rule-mismatch' })
      ).success,
      false
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: 1200,
          provenance: makeProvenance({
            collectionMethod: 'MANUAL_ENTRY_VISUAL',
            sensorCalibration: { applicability: 'NOT_APPLICABLE' },
          }),
        })
      ).success,
      false
    );

    // WeatherSnapshot: FRESH without evaluatedAtUtc, age > maxAge, age mismatch, observed > evaluated
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          freshness: {
            state: 'FRESH',
            observedAtUtc: T0,
            evaluatedAtUtc: null,
            ageSeconds: 60,
            maxAgeSeconds: 3600,
            timezoneCertainty: 'UTC_EXACT',
          },
        })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          freshness: {
            state: 'FRESH',
            observedAtUtc: T0,
            evaluatedAtUtc: T2,
            ageSeconds: 7200,
            maxAgeSeconds: 3600,
            timezoneCertainty: 'UTC_EXACT',
          },
        })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          freshness: {
            state: 'FRESH',
            observedAtUtc: T0,
            evaluatedAtUtc: T1,
            ageSeconds: 10,
            maxAgeSeconds: 3600,
            timezoneCertainty: 'UTC_EXACT',
          },
        })
      ).success,
      false
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          freshness: {
            state: 'FRESH',
            observedAtUtc: T1,
            evaluatedAtUtc: T0,
            ageSeconds: 0,
            maxAgeSeconds: 3600,
            timezoneCertainty: 'UTC_EXACT',
          },
        })
      ).success,
      false
    );

    // DecisionInputSnapshot cross-field invariants
    const invalidSnapshots: Array<Partial<ReturnType<typeof makeDecisionSnapshot>>> = [
      { snapshotSchemaVersion: '9.9.9' },
      { normalizationPolicyVersion: '2.0.0-invalid' },
      { availability: 'PRESENT', moisturePct: null },
      { availability: 'READ_FAILED', moisturePct: null, faults: [] },
      { readingFreshnessState: 'FRESH', readingObservedAtUtc: null },
      { hardwareFaultRuleId: 'esp32-adc-v1', faults: [] },
      { origin: 'UNKNOWN', sensorCalibrationStatus: 'CALIBRATED' },
      { sensorCalibrationStatus: 'CALIBRATED', calibrationId: null },
      {
        sensorCalibrationStatus: 'NOT_APPLICABLE',
        calibrationId: 'cal-001',
        calibrationOrientation: 'NOT_APPLICABLE',
      },
      { madMode: 'PROFILE_DEFAULT', madHasOverrideReason: true },
      { weatherAvailable: false, activeRainfallWindow: 'OBSERVED_TRAILING_24H', rainfallMm: null },
      { weatherAvailable: false, rainfallSourceMethod: 'GRIDDED_MODEL', rainfallMm: null },
      {
        weatherAvailable: false,
        weatherKind: null,
        weatherFreshnessState: 'FRESH',
        activeRainfallWindow: null,
        rainfallMm: null,
        rainfallSourceMethod: null,
        tempMeanC: null,
        tempMinC: null,
        tempMaxC: null,
        humidityPct: null,
        windSpeedKmh: null,
        raMJm2Day: null,
        rsMJm2Day: null,
        etoMethod: 'NONE',
      },
      { weatherAvailable: true, weatherKind: null },
    ];
    for (const override of invalidSnapshots) {
      assert.equal(
        DecisionInputSnapshotSchema.safeParse(makeDecisionSnapshot(override)).success,
        false,
        `Expected snapshot rejection for ${JSON.stringify(override)}`
      );
    }

    // AutomationAuthorizationSchema: authorizedAtUtc > validUntilUtc rejected (F-06)
    assert.equal(
      AutomationAuthorizationSchema.safeParse(
        makeAutomationAuthorization(VALID_HASH, {
          authorizedAtUtc: '2026-12-26T09:00:00.000Z',
        })
      ).success,
      false
    );
  });

  it('keeps repository interfaces aligned with revokedReason and batch/run hash lookups (F-12)', () => {
    const _delegationRepo = {
      async getById() { return null; },
      async listActiveForGrantee() { return []; },
      async append() {},
      async revoke(_farmId, _delegationId, _revokedByUserId, _revokedAtUtc, _revokedReason) {},
    } satisfies ApprovalDelegationRepository;

    const _migrationRepo = {
      async getBatchByHash() { return null; },
      async listBatchesBySourceHash() { return []; },
      async getBatchByClassificationRunHash() { return null; },
      async saveDryRunBatch() {},
    } satisfies MigrationRepository;

    assert.equal(typeof _delegationRepo.revoke, 'function');
    assert.equal(typeof _migrationRepo.listBatchesBySourceHash, 'function');
    assert.equal(typeof _migrationRepo.getBatchByClassificationRunHash, 'function');
  });

  it('rejects OBSERVATION with forecastRainfall and DEMO with LIVE_SENSOR in WeatherSnapshotSchema (F-03)', () => {
    const forecastWindow = [
      {
        window: 'FORECAST_NEXT_24H' as const,
        fromUtc: T0,
        toUtc: T2,
        totalMm: 14,
        sourceMethod: 'GRIDDED_MODEL' as const,
      },
    ];

    // OBSERVATION + non-empty forecastRainfall -> rejected.
    const obsWithForecast = WeatherSnapshotSchema.safeParse(
      makeWeatherSnapshot({
        kind: 'OBSERVATION',
        horizonHours: null,
        forecastRainfall: forecastWindow,
      })
    );
    assert.equal(obsWithForecast.success, false);
    assert.ok(
      obsWithForecast.error.issues.some((i) => i.path[0] === 'forecastRainfall')
    );

    // Valid FORECAST + non-empty forecastRainfall -> accepted.
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          kind: 'FORECAST',
          horizonHours: 24,
          forecastRainfall: forecastWindow,
        })
      ).success,
      true
    );

    // DEMO + LIVE_SENSOR -> rejected.
    const demoLive = WeatherSnapshotSchema.safeParse(
      makeWeatherSnapshot({
        origin: 'DEMO',
        collectionMethod: 'LIVE_SENSOR',
      })
    );
    assert.equal(demoLive.success, false);
    assert.ok(demoLive.error.issues.some((i) => i.path[0] === 'collectionMethod'));

    // Valid REAL + LIVE_SENSOR -> accepted.
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          origin: 'REAL',
          collectionMethod: 'LIVE_SENSOR',
        })
      ).success,
      true
    );
  });

  it('rejects MigrationBatch id collisions with batchHash and classificationRunHash (F-12)', () => {
    const batchHash = 'a'.repeat(64);
    const runHash = 'b'.repeat(64);
    const baseBatch = {
      id: 'mig-surrogate-01',
      farmId: null,
      sourceKey: 'arvum_v2_state',
      batchHash,
      classificationRunHash: runHash,
      status: 'DRY_RUN' as const,
      summaryCounts: {
        sourceFields: 1,
        classifiedDemo: 1,
        classifiedSimulated: 0,
        classifiedRealAttested: 0,
        classifiedUnknown: 0,
        quarantinedFields: 0,
        duplicateIdConflicts: 0,
        rootQuarantined: 0,
        syntheticDemoAdcStripped: 0,
        legacyUnverifiedAdcStripped: 0,
        unverifiedCalibrations: 1,
        unrecognizedRootKeys: 0,
        malformedRootSections: 0,
        orphanAttestations: 0,
        fieldsWithUnknownKeys: 0,
        fieldsWithMalformedMetadata: 0,
      },
      createdAtUtc: T0,
    };

    assert.equal(MigrationBatchSchema.safeParse(baseBatch).success, true);

    const collidesWithBatchHash = MigrationBatchSchema.safeParse({
      ...baseBatch,
      id: batchHash,
    });
    assert.equal(collidesWithBatchHash.success, false);
    assert.ok(collidesWithBatchHash.error.issues.some((i) => i.path[0] === 'id'));

    const collidesWithRunHash = MigrationBatchSchema.safeParse({
      ...baseBatch,
      id: runHash,
    });
    assert.equal(collidesWithRunHash.success, false);
    assert.ok(collidesWithRunHash.error.issues.some((i) => i.path[0] === 'id'));
  });

  it('enforces centralized origin / collectionMethod / validationState compatibility across WeatherSnapshot, SensorReading, and DecisionInputSnapshot (F-03)', () => {
    const demoRefCal = {
      applicability: 'APPLICABLE' as const,
      calibrationId: null,
      status: 'DEMO_REFERENCE' as const,
      orientation: 'UNKNOWN' as const,
      referenceSource: 'DEFAULT_PLACEHOLDER' as const,
    };
    const unknownCal = {
      applicability: 'APPLICABLE' as const,
      calibrationId: null,
      status: 'UNKNOWN' as const,
      orientation: 'UNKNOWN' as const,
      referenceSource: 'NONE' as const,
    };
    const benchInput = [{ entityType: 'BENCHMARK' as const, entityId: 'bench-1' }];

    // Rejected across all 3 schemas: DEMO/SIMULATED + LIVE_SENSOR,
    // DEMO/SIMULATED/UNKNOWN + VALIDATED, SIMULATED + MANUAL_ENTRY_*.
    const rejectedCases = [
      { origin: 'DEMO' as const, collectionMethod: 'LIVE_SENSOR' as const, validationState: 'UNVALIDATED' as const, expectedField: 'collectionMethod' },
      { origin: 'SIMULATED' as const, collectionMethod: 'LIVE_SENSOR' as const, validationState: 'UNVALIDATED' as const, expectedField: 'collectionMethod' },
      { origin: 'SIMULATED' as const, collectionMethod: 'MANUAL_ENTRY_VISUAL' as const, validationState: 'UNVALIDATED' as const, expectedField: 'collectionMethod' },
      { origin: 'SIMULATED' as const, collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER' as const, validationState: 'UNVALIDATED' as const, expectedField: 'collectionMethod' },
      { origin: 'DEMO' as const, collectionMethod: 'DERIVED' as const, validationState: 'VALIDATED' as const, expectedField: 'validationState' },
      { origin: 'SIMULATED' as const, collectionMethod: 'DERIVED' as const, validationState: 'VALIDATED' as const, expectedField: 'validationState' },
      { origin: 'UNKNOWN' as const, collectionMethod: 'UNKNOWN' as const, validationState: 'VALIDATED' as const, expectedField: 'validationState' },
      { origin: 'UNKNOWN' as const, collectionMethod: 'LIVE_SENSOR' as const, validationState: 'VALIDATED' as const, expectedField: 'validationState' },
    ];

    for (const c of rejectedCases) {
      const wxRes = WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          origin: c.origin,
          collectionMethod: c.collectionMethod,
          validationState: c.validationState,
        })
      );
      assert.equal(wxRes.success, false, `WeatherSnapshot should reject ${JSON.stringify(c)}`);
      assert.ok(
        wxRes.error.issues.some((i) => i.path[0] === c.expectedField),
        `WeatherSnapshot expected path [${c.expectedField}] for ${JSON.stringify(c)}`
      );

      const rdgRes = SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: null,
          provenance: makeProvenance({
            origin: c.origin,
            collectionMethod: c.collectionMethod,
            validationState: c.validationState,
            sensorCalibration: c.origin === 'UNKNOWN' ? unknownCal : demoRefCal,
            sourceInputs: c.collectionMethod === 'DERIVED' ? benchInput : [],
          }),
        })
      );
      assert.equal(rdgRes.success, false, `SensorReading should reject ${JSON.stringify(c)}`);
      assert.ok(
        rdgRes.error.issues.some(
          (i) => i.path[0] === 'provenance' && i.path[1] === c.expectedField
        ),
        `SensorReading expected path ['provenance', '${c.expectedField}'] for ${JSON.stringify(c)}`
      );

      const snapRes = DecisionInputSnapshotSchema.safeParse(
        makeDecisionSnapshot({
          origin: c.origin,
          collectionMethod: c.collectionMethod,
          validationState: c.validationState,
          sensorCalibrationStatus: c.origin === 'UNKNOWN' ? 'UNKNOWN' : 'DEMO_REFERENCE',
          calibrationId: null,
          calibrationOrientation: 'UNKNOWN',
        })
      );
      assert.equal(snapRes.success, false, `DecisionInputSnapshot should reject ${JSON.stringify(c)}`);
      assert.ok(
        snapRes.error.issues.some((i) => i.path[0] === c.expectedField),
        `DecisionInputSnapshot expected path [${c.expectedField}] for ${JSON.stringify(c)}`
      );
    }

    // Allowed combinations preserved across schemas.
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          origin: 'REAL',
          collectionMethod: 'LIVE_SENSOR',
          validationState: 'VALIDATED',
        })
      ).success,
      true
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          origin: 'DEMO',
          collectionMethod: 'DERIVED',
          validationState: 'UNVALIDATED',
        })
      ).success,
      true
    );
    assert.equal(
      WeatherSnapshotSchema.safeParse(
        makeWeatherSnapshot({
          origin: 'SIMULATED',
          collectionMethod: 'DERIVED',
          validationState: 'UNVALIDATED',
        })
      ).success,
      true
    );

    assert.equal(
      SensorReadingSchema.safeParse(makeSensorReading()).success,
      true
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          provenance: makeProvenance({
            origin: 'REAL',
            collectionMethod: 'LIVE_SENSOR',
            validationState: 'UNVALIDATED',
          }),
        })
      ).success,
      true
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: null,
          provenance: makeProvenance({
            origin: 'DEMO',
            collectionMethod: 'DERIVED',
            validationState: 'UNVALIDATED',
            sensorCalibration: demoRefCal,
            sourceInputs: benchInput,
          }),
        })
      ).success,
      true
    );
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: null,
          provenance: makeProvenance({
            origin: 'SIMULATED',
            collectionMethod: 'DERIVED',
            validationState: 'UNVALIDATED',
            sensorCalibration: demoRefCal,
            sourceInputs: benchInput,
          }),
        })
      ).success,
      true
    );
    // Legacy seeded Block C compatibility: DEMO + MANUAL_ENTRY_VISUAL + UNVALIDATED.
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: null,
          provenance: makeProvenance({
            origin: 'DEMO',
            collectionMethod: 'MANUAL_ENTRY_VISUAL',
            validationState: 'UNVALIDATED',
            sensorCalibration: { applicability: 'NOT_APPLICABLE' },
          }),
        })
      ).success,
      true
    );
    // Legacy unpaired ESP32 compatibility: UNKNOWN + LIVE_SENSOR + PENDING_VALIDATION.
    assert.equal(
      SensorReadingSchema.safeParse(
        makeSensorReading({
          calibrationId: null,
          rawAdc: 1950,
          provenance: makeProvenance({
            origin: 'UNKNOWN',
            collectionMethod: 'LIVE_SENSOR',
            validationState: 'PENDING_VALIDATION',
            sensorCalibration: unknownCal,
          }),
        })
      ).success,
      true
    );

    assert.equal(
      DecisionInputSnapshotSchema.safeParse(makeDecisionSnapshot()).success,
      true
    );
    assert.equal(
      DecisionInputSnapshotSchema.safeParse(
        makeDecisionSnapshot({
          origin: 'DEMO',
          collectionMethod: 'DERIVED',
          validationState: 'UNVALIDATED',
          sensorCalibrationStatus: 'DEMO_REFERENCE',
          calibrationId: null,
          calibrationOrientation: 'UNKNOWN',
        })
      ).success,
      true
    );
  });
});
