import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BENCHMARK_VERSION_ID,
  CROP_CATALOG,
  CURRENT_BENCHMARK_VERSION,
  SOIL_CATALOG,
  buildCropProfileId,
  buildSoilProfileId,
  computeSnapshotHash,
  evaluateAuthorizationValidity,
  evaluateAutomationEligibility,
  resolveCatalogRefs,
} from '../index';
import { CROP_BENCHMARKS } from '../../data/simulationData';
import {
  T0,
  T1,
  makeAutomationAuthorization,
  makeDecisionSnapshot,
  makeEligibleAutomationInput,
} from './fixtures';

describe('Versioned Agronomic Catalogue Wrapper & Immutability', () => {
  it('exposes soil profiles with pinned provisional benchmarkVersion', () => {
    const clay = SOIL_CATALOG[buildSoilProfileId('Clay/Vertisol')];
    assert.ok(clay);
    assert.equal(clay.benchmarkVersion, BENCHMARK_VERSION_ID);
    assert.equal(CURRENT_BENCHMARK_VERSION.status, 'PROVISIONAL');
    assert.equal(clay.soilType, 'Clay/Vertisol');
    assert.equal(clay.isDemonstrationOrProvisional, true);
    assert.ok(clay.fcPct > clay.pwpPct);
  });

  it('deep-freezes CROP_CATALOG, SOIL_CATALOG, and nested stage profiles without aliasing simulationData', () => {
    const thompsonId = buildCropProfileId('Grapes', 'Thompson Seedless');
    const thompson = CROP_CATALOG[thompsonId];
    assert.ok(thompson);
    assert.equal(Object.isFrozen(CURRENT_BENCHMARK_VERSION), true);
    assert.equal(Object.isFrozen(SOIL_CATALOG), true);
    assert.equal(Object.isFrozen(CROP_CATALOG), true);
    assert.equal(Object.isFrozen(thompson), true);
    assert.equal(Object.isFrozen(thompson.stages), true);
    assert.equal(Object.isFrozen(thompson.stages.Initial), true);

    const originalKc = CROP_BENCHMARKS.Grapes.varieties['Thompson Seedless'].stages.Initial.kcValue;
    assert.throws(() => {
      (thompson.stages.Initial as { kcValue: number }).kcValue = 999;
    });
    assert.equal(
      CROP_BENCHMARKS.Grapes.varieties['Thompson Seedless'].stages.Initial.kcValue,
      originalKc
    );
  });

  it('distinguishes lookup EXACT match from demonstration benchmark status (Bhagwa)', () => {
    const bhagwa = resolveCatalogRefs({
      cropType: 'Pomegranate',
      variety: 'Bhagwa',
      soilType: 'Sandy',
    });
    assert.equal(bhagwa.varietyMatchStatus, 'EXACT');
    assert.equal(bhagwa.cropProfile.isDemonstrationOrProvisional, true);
    assert.equal(bhagwa.cropProfile.stages.Ripening.benchmarkTag, '[Demonstration Benchmark]');
  });

  it('resolves exact variety matches for Grapes (Thompson Seedless & Cabernet Sauvignon)', () => {
    const thompson = resolveCatalogRefs({
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      soilType: 'Clay/Vertisol',
    });
    assert.equal(thompson.varietyMatchStatus, 'EXACT');
    assert.equal(thompson.benchmarkVersion, BENCHMARK_VERSION_ID);
    assert.equal(thompson.cropProfile.isVarietySpecific, true);

    const cabernet = resolveCatalogRefs({
      cropType: 'Grapes',
      variety: 'Cabernet Sauvignon',
      soilType: 'Loamy',
    });
    assert.equal(cabernet.varietyMatchStatus, 'EXACT');
    assert.equal(cabernet.cropProfile.isVarietySpecific, true);
  });

  it('falls back to GENERIC_FALLBACK for unknown variety of a known crop', () => {
    const res = resolveCatalogRefs({
      cropType: 'Grapes',
      variety: 'Unlisted Mystery Variety',
      soilType: 'Loamy',
    });
    assert.equal(res.varietyMatchStatus, 'GENERIC_FALLBACK');
    assert.equal(res.cropProfile.isVarietySpecific, false);
    assert.equal(res.cropProfile.isDemonstrationOrProvisional, true);
  });

  it('resolves Pomegranate, Onion, and Tomato catalogue entries', () => {
    for (const cropType of ['Pomegranate', 'Onion', 'Tomato'] as const) {
      const res = resolveCatalogRefs({
        cropType,
        variety: '',
        soilType: 'Mixed',
      });
      assert.equal(res.cropProfile.cropType, cropType);
      assert.equal(res.varietyMatchStatus, 'GENERIC_FALLBACK');
    }
  });

  it('marks Other / unrecognized cropType as CUSTOM_UNMATCHED', () => {
    const other = resolveCatalogRefs({
      cropType: 'Other',
      variety: 'Dragon Fruit',
      soilType: 'Sandy',
    });
    assert.equal(other.varietyMatchStatus, 'CUSTOM_UNMATCHED');

    const unknown = resolveCatalogRefs({
      cropType: 'Mango',
      variety: 'Alphonso',
      soilType: 'Loamy',
    });
    assert.equal(unknown.varietyMatchStatus, 'CUSTOM_UNMATCHED');
  });

  it('trims leading/trailing whitespace in cropType consistently across lookup and variety match (F-10)', () => {
    const grapes = resolveCatalogRefs({
      cropType: ' Grapes ',
      variety: ' Thompson Seedless ',
      soilType: 'Clay/Vertisol',
    });
    assert.equal(grapes.cropProfile.cropType, 'Grapes');
    assert.equal(grapes.varietyMatchStatus, 'EXACT');
    assert.equal(grapes.cropProfile.isVarietySpecific, true);

    const pomegranate = resolveCatalogRefs({
      cropType: ' Pomegranate ',
      variety: 'Bhagwa',
      soilType: 'Sandy',
    });
    assert.equal(pomegranate.cropProfile.cropType, 'Pomegranate');
    assert.equal(pomegranate.varietyMatchStatus, 'EXACT');
  });
});

describe('Future Automation Eligibility & Authorization Lifecycle', () => {
  it('allows eligibility only when ALL safety gates pass', () => {
    const res = evaluateAutomationEligibility(makeEligibleAutomationInput());
    assert.equal(res.eligible, true);
    assert.deepEqual(res.blockedReasons, []);
  });

  it('strictly blocks WAIT and REVIEW recommendations', () => {
    const waitRes = evaluateAutomationEligibility(
      makeEligibleAutomationInput({ recommendationStatus: 'WAIT' })
    );
    assert.equal(waitRes.eligible, false);
    assert.ok(waitRes.blockedReasons.includes('RECOMMENDATION_NOT_IRRIGATE'));

    const reviewRes = evaluateAutomationEligibility(
      makeEligibleAutomationInput({ recommendationStatus: 'REVIEW' })
    );
    assert.equal(reviewRes.eligible, false);
    assert.ok(reviewRes.blockedReasons.includes('RECOMMENDATION_NOT_IRRIGATE'));
  });

  it('blocks non-HUMAN actors, SIMULATED_DEMO approvals, non-AUTOMATIC mode, disabled policy, E-stop, non-REAL origin, unvalidated/uncalibrated/stale/offline', () => {
    const cases: Array<[Parameters<typeof makeEligibleAutomationInput>[0], string]> = [
      [{ actorKind: 'AI_ADVISOR' }, 'ACTOR_NOT_HUMAN'],
      [{ actorKind: 'SYSTEM' }, 'ACTOR_NOT_HUMAN'],
      [{ approvalPurpose: 'SIMULATED_DEMO' }, 'APPROVAL_NOT_FOR_ACTUAL_IRRIGATION'],
      [{ operatingMode: 'ADVISORY' }, 'OPERATING_MODE_NOT_AUTOMATIC'],
      [{ policyEnabled: false }, 'POLICY_DISABLED'],
      [{ emergencyStopEngaged: true }, 'EMERGENCY_STOP_ENGAGED'],
      [{ origin: 'DEMO' }, 'ORIGIN_NOT_REAL'],
      [{ origin: 'SIMULATED' }, 'ORIGIN_NOT_REAL'],
      [{ origin: 'UNKNOWN' }, 'ORIGIN_NOT_REAL'],
      [{ validationState: 'PENDING_VALIDATION' }, 'READING_NOT_VALIDATED'],
      [{ calibrationStatus: 'UNCALIBRATED' }, 'SENSOR_NOT_CALIBRATED'],
      [{ freshnessState: 'STALE' }, 'READING_NOT_FRESH'],
      [{ availability: 'OFFLINE' }, 'READING_NOT_PRESENT'],
    ];

    for (const [override, expectedCode] of cases) {
      const res = evaluateAutomationEligibility(
        makeEligibleAutomationInput(override)
      );
      assert.equal(res.eligible, false);
      assert.ok(
        res.blockedReasons.includes(expectedCode as never),
        `Expected ${expectedCode} for override ${JSON.stringify(override)}`
      );
    }
  });

  it('evaluates all invalidation/revocation events and fails closed on invalid or premature timestamps', () => {
    const hash = computeSnapshotHash(makeDecisionSnapshot());
    const authz = makeAutomationAuthorization(hash);

    const baseCtx = {
      currentFarmId: 'farm-nashik-01',
      currentFieldId: 'fld-001',
      currentPolicyId: 'pol-001',
      currentPolicyVersion: 3,
      currentRecommendationId: 'rec-001',
      currentSnapshotHash: hash,
      policyEnabled: true,
      emergencyStopOrFault: false,
      nowUtc: T1,
    };

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
      }),
      { status: 'ACTIVE', invalidationReason: null }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentFarmId: 'farm-other-02',
      }),
      { status: 'INVALIDATED', invalidationReason: 'FARM_MISMATCH' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentFieldId: 'fld-other-02',
      }),
      { status: 'INVALIDATED', invalidationReason: 'FIELD_MISMATCH' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentPolicyId: 'pol-other-99',
      }),
      { status: 'INVALIDATED', invalidationReason: 'POLICY_CHANGED' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        emergencyStopOrFault: true,
      }),
      { status: 'REVOKED', invalidationReason: 'FAULT_OR_EMERGENCY_STOP' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        policyEnabled: false,
      }),
      { status: 'REVOKED', invalidationReason: 'AUTOMATION_DISABLED' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentPolicyVersion: 4,
      }),
      { status: 'INVALIDATED', invalidationReason: 'POLICY_CHANGED' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentRecommendationId: 'rec-002',
      }),
      { status: 'INVALIDATED', invalidationReason: 'RECOMMENDATION_SUPERSEDED' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        currentSnapshotHash: '0'.repeat(64),
      }),
      { status: 'INVALIDATED', invalidationReason: 'INPUT_SNAPSHOT_CHANGED' }
    );

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        nowUtc: '2026-12-26T09:00:00.000Z',
      }),
      { status: 'EXPIRED', invalidationReason: 'EXPIRED' }
    );

    // Fail-closed: before validFromUtc
    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: authz,
        ...baseCtx,
        nowUtc: '2026-12-26T05:00:00.000Z',
      }),
      { status: 'INVALIDATED', invalidationReason: 'NOT_YET_VALID' }
    );

    // Fail-closed: authorizedAtUtc later than validFromUtc defines effective start
    const backdatedWindow = makeAutomationAuthorization(hash, {
      validFromUtc: T0,
      authorizedAtUtc: T1,
    });
    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: backdatedWindow,
        ...baseCtx,
        nowUtc: '2026-12-26T06:15:00.000Z',
      }),
      { status: 'INVALIDATED', invalidationReason: 'NOT_YET_VALID' }
    );
    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: backdatedWindow,
        ...baseCtx,
        nowUtc: T1,
      }),
      { status: 'ACTIVE', invalidationReason: null }
    );

    // Fail-closed: authorizedAtUtc > validUntilUtc or invalid authorizedAtUtc
    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: makeAutomationAuthorization(hash, {
          authorizedAtUtc: '2026-12-26T09:00:00.000Z',
        }),
        ...baseCtx,
      }),
      { status: 'INVALIDATED', invalidationReason: 'INVALID_TIMESTAMP' }
    );
    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: makeAutomationAuthorization(hash, {
          authorizedAtUtc: 'invalid-ts',
        }),
        ...baseCtx,
      }),
      { status: 'INVALIDATED', invalidationReason: 'INVALID_TIMESTAMP' }
    );

    // Fail-closed: unparseable / non-strict UTC timestamps
    for (const badTs of ['not-a-date', '2026-12-26T06:30:00Z', '2026-12-26T06:30:00+05:30']) {
      assert.deepEqual(
        evaluateAuthorizationValidity({
          authorization: authz,
          ...baseCtx,
          nowUtc: badTs,
        }),
        { status: 'INVALIDATED', invalidationReason: 'INVALID_TIMESTAMP' }
      );
    }

    assert.deepEqual(
      evaluateAuthorizationValidity({
        authorization: makeAutomationAuthorization(hash, {
          validFromUtc: T0,
          validUntilUtc: 'bad-timestamp',
        }),
        ...baseCtx,
      }),
      { status: 'INVALIDATED', invalidationReason: 'INVALID_TIMESTAMP' }
    );
  });
});
