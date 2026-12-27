import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  AGE_TIMESTAMP_TOLERANCE_SECONDS,
  checkOriginCollectionValidationCompatibility,
  checkProvenanceInvariants,
  isNumericallyValidRawAdc,
} from '../index';
import { makeProvenance } from './fixtures';

describe('Six-Dimensional Provenance Invariants', () => {
  it('accepts a valid calibrated, fresh, present REAL reading', () => {
    const violations = checkProvenanceInvariants({
      provenance: makeProvenance(),
      moisturePct: 24.5,
      rawAdc: 2150,
    });
    assert.deepEqual(violations, []);
  });

  it('allows STALE and UNCALIBRATED to coexist independently', () => {
    const provenance = makeProvenance({
      freshness: {
        state: 'STALE',
        observedAtUtc: '2026-12-25T00:00:00.000Z',
        evaluatedAtUtc: '2026-12-26T06:00:00.000Z',
        ageSeconds: 108000,
        maxAgeSeconds: 1800,
        timezoneCertainty: 'UTC_EXACT',
      },
      sensorCalibration: {
        applicability: 'APPLICABLE',
        calibrationId: null,
        status: 'UNCALIBRATED',
        orientation: 'UNKNOWN',
        referenceSource: 'NONE',
      },
    });
    const violations = checkProvenanceInvariants({
      provenance,
      moisturePct: 22,
      rawAdc: 2400,
    });
    assert.deepEqual(violations, []);
  });

  it('forbids DEMO and SIMULATED origins from claiming physical CALIBRATED status', () => {
    for (const origin of ['DEMO', 'SIMULATED'] as const) {
      const violations = checkProvenanceInvariants({
        provenance: makeProvenance({ origin }),
        moisturePct: 30,
        rawAdc: null,
      });
      assert.ok(
        violations.some(
          (v) => v.code === 'DEMO_OR_SIMULATED_CLAIMS_PHYSICAL_CALIBRATION'
        ),
        `Expected violation for origin=${origin}`
      );
    }
  });

  it('forbids REAL origin from claiming DEMO_REFERENCE calibration', () => {
    const violations = checkProvenanceInvariants({
      provenance: makeProvenance({
        origin: 'REAL',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'DEMO_REFERENCE',
          orientation: 'UNKNOWN',
          referenceSource: 'DEFAULT_PLACEHOLDER',
        },
      }),
      moisturePct: 25,
      rawAdc: 2000,
    });
    assert.ok(
      violations.some((v) => v.code === 'REAL_CLAIMS_DEMO_REFERENCE_CALIBRATION')
    );
  });

  it('requires calibrationId and physical referenceSource when CALIBRATED', () => {
    const noId = checkProvenanceInvariants({
      provenance: makeProvenance({
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'CALIBRATED',
          orientation: 'DRY_GT_WET',
          referenceSource: 'FIELD_TWO_POINT',
        },
      }),
      moisturePct: 25,
      rawAdc: 2000,
    });
    assert.ok(noId.some((v) => v.code === 'CALIBRATED_MISSING_EVIDENCE'));

    const placeholderRef = checkProvenanceInvariants({
      provenance: makeProvenance({
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: 'cal-001',
          status: 'CALIBRATED',
          orientation: 'DRY_GT_WET',
          referenceSource: 'DEFAULT_PLACEHOLDER',
        },
      }),
      moisturePct: 25,
      rawAdc: 2000,
    });
    assert.ok(
      placeholderRef.some((v) => v.code === 'CALIBRATED_MISSING_EVIDENCE')
    );
  });

  it('requires sourceInputs when collectionMethod is DERIVED', () => {
    const missing = checkProvenanceInvariants({
      provenance: makeProvenance({
        collectionMethod: 'DERIVED',
        sourceInputs: [],
      }),
      moisturePct: 26,
      rawAdc: null,
    });
    assert.ok(missing.some((v) => v.code === 'DERIVED_MISSING_SOURCE_INPUTS'));

    const valid = checkProvenanceInvariants({
      provenance: makeProvenance({
        collectionMethod: 'DERIVED',
        sourceInputs: [{ entityType: 'SENSOR_READING', entityId: 'rdg-001' }],
      }),
      moisturePct: 26,
      rawAdc: null,
    });
    assert.deepEqual(valid, []);
  });

  it('distinguishes PRESENT (incl. 0), MISSING, READ_FAILED, and OFFLINE', () => {
    // PRESENT with moisturePct === 0 is valid
    const presentZero = checkProvenanceInvariants({
      provenance: makeProvenance(),
      moisturePct: 0,
      rawAdc: null,
    });
    assert.deepEqual(presentZero, []);

    // PRESENT with both null is rejected
    const presentEmpty = checkProvenanceInvariants({
      provenance: makeProvenance(),
      moisturePct: null,
      rawAdc: null,
    });
    assert.ok(
      presentEmpty.some((v) => v.code === 'PRESENT_WITHOUT_ANY_VALUE')
    );

    // MISSING with moisturePct === 0 rejected
    const missingWithValue = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'MISSING',
          faults: [],
          detail: 'No sample received',
          hardwareFaultRuleId: null,
        },
      }),
      moisturePct: 0,
      rawAdc: null,
    });
    assert.ok(
      missingWithValue.some((v) => v.code === 'NON_PRESENT_HAS_MOISTURE_VALUE')
    );

    // MISSING with rawAdc retained rejected
    const missingWithRawAdc = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'MISSING',
          faults: [],
          detail: 'No sample received',
          hardwareFaultRuleId: null,
        },
      }),
      moisturePct: null,
      rawAdc: 1200,
    });
    assert.ok(
      missingWithRawAdc.some((v) => v.code === 'MISSING_RETAINS_RAW_ADC')
    );

    // READ_FAILED requires fault code
    const readFailedNoFault = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'READ_FAILED',
          faults: [],
          detail: 'Timeout',
          hardwareFaultRuleId: null,
        },
      }),
      moisturePct: null,
      rawAdc: null,
    });
    assert.ok(
      readFailedNoFault.some((v) => v.code === 'READ_FAILED_MISSING_FAULT_CODE')
    );

    const readFailedValid = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'READ_FAILED',
          faults: ['HARDWARE_TIMEOUT'],
          detail: 'I2C timeout',
          hardwareFaultRuleId: 'hw-timeout-v1',
        },
      }),
      moisturePct: null,
      rawAdc: null,
    });
    assert.deepEqual(readFailedValid, []);

    // OFFLINE rejects retained rawAdc
    const offlineWithRawAdc = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'OFFLINE',
          faults: [],
          detail: 'Device unreachable',
          hardwareFaultRuleId: null,
        },
      }),
      moisturePct: null,
      rawAdc: 1500,
    });
    assert.ok(
      offlineWithRawAdc.some((v) => v.code === 'OFFLINE_RETAINS_RAW_ADC')
    );

    const offlineValid = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'OFFLINE',
          faults: [],
          detail: 'Device unreachable',
          hardwareFaultRuleId: null,
        },
      }),
      moisturePct: null,
      rawAdc: null,
    });
    assert.deepEqual(offlineValid, []);
  });

  it('validates freshness invariants (negative age, FRESH missing observed/age, FRESH > maxAge)', () => {
    const negAge = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'UNKNOWN',
          observedAtUtc: null,
          evaluatedAtUtc: null,
          ageSeconds: -5,
          maxAgeSeconds: null,
          timezoneCertainty: 'MISSING',
        },
      }),
      moisturePct: 20,
      rawAdc: null,
    });
    assert.ok(negAge.some((v) => v.code === 'NEGATIVE_AGE_SECONDS'));

    const freshMissing = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: null,
          evaluatedAtUtc: null,
          ageSeconds: null,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'MISSING',
        },
      }),
      moisturePct: 20,
      rawAdc: null,
    });
    assert.ok(
      freshMissing.some((v) => v.code === 'FRESH_MISSING_OBSERVED_OR_AGE')
    );

    const freshTooOld = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T00:00:00.000Z',
          evaluatedAtUtc: '2026-12-26T06:00:00.000Z',
          ageSeconds: 21600,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 20,
      rawAdc: null,
    });
    assert.ok(freshTooOld.some((v) => v.code === 'FRESH_EXCEEDS_MAX_AGE'));
  });

  it('rejects UNKNOWN+CALIBRATED, invalid freshness timestamps, missing evaluatedAtUtc on FRESH, inverted timestamps, and age mismatches (F-03)', () => {
    const unknownCalibrated = checkProvenanceInvariants({
      provenance: makeProvenance({
        origin: 'UNKNOWN',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: 'cal-001',
          status: 'CALIBRATED',
          orientation: 'DRY_GT_WET',
          referenceSource: 'FIELD_TWO_POINT',
        },
      }),
      moisturePct: 24,
      rawAdc: 1800,
    });
    assert.ok(
      unknownCalibrated.some((v) => v.code === 'CALIBRATED_WITH_UNKNOWN_ORIGIN')
    );

    const badFreshTs = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T06:00:00Z',
          evaluatedAtUtc: 'not-utc',
          ageSeconds: 0,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.ok(
      badFreshTs.some((v) => v.code === 'INVALID_FRESHNESS_TIMESTAMP')
    );

    const freshMissingEval = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T06:00:00.000Z',
          evaluatedAtUtc: null,
          ageSeconds: 60,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.ok(
      freshMissingEval.some((v) => v.code === 'FRESH_MISSING_EVALUATED_AT')
    );

    const observedAfterEval = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T06:05:00.000Z',
          evaluatedAtUtc: '2026-12-26T06:00:00.000Z',
          ageSeconds: 0,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.ok(
      observedAfterEval.some((v) => v.code === 'OBSERVED_AFTER_EVALUATED')
    );

    const ageMismatch = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T06:00:00.000Z',
          evaluatedAtUtc: '2026-12-26T06:05:00.000Z',
          ageSeconds: 10,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.ok(ageMismatch.some((v) => v.code === 'AGE_TIMESTAMP_MISMATCH'));

    const withinTolerance = checkProvenanceInvariants({
      provenance: makeProvenance({
        freshness: {
          state: 'FRESH',
          observedAtUtc: '2026-12-26T06:00:00.000Z',
          evaluatedAtUtc: '2026-12-26T06:02:00.000Z',
          ageSeconds: 120 + AGE_TIMESTAMP_TOLERANCE_SECONDS,
          maxAgeSeconds: 1800,
          timezoneCertainty: 'UTC_EXACT',
        },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.deepEqual(withinTolerance, []);
  });

  it('allows READ_FAILED to retain diagnostic rawAdc while requiring moisturePct === null and a fault code', () => {
    const readFailedWithRawAdc = checkProvenanceInvariants({
      provenance: makeProvenance({
        diagnostics: {
          availability: 'READ_FAILED',
          faults: ['ADC_OUT_OF_RANGE'],
          detail: 'Captured diagnostic raw value during hardware fault',
          hardwareFaultRuleId: 'esp32-adc-v1',
        },
      }),
      moisturePct: null,
      rawAdc: 4095,
    });
    assert.deepEqual(readFailedWithRawAdc, []);
  });
});

describe('isNumericallyValidRawAdc (hardware diagnostics kept separate)', () => {
  it('accepts 0 as a valid non-negative integer with or without resolution bits', () => {
    assert.equal(isNumericallyValidRawAdc(0, 12), true);
    assert.equal(isNumericallyValidRawAdc(0, null), true);
    assert.equal(isNumericallyValidRawAdc(null, 12), true);
  });

  it('rejects negative and non-integer ADC values', () => {
    assert.equal(isNumericallyValidRawAdc(-1, null), false);
    assert.equal(isNumericallyValidRawAdc(10.5, 12), false);
    assert.equal(isNumericallyValidRawAdc(Number.NaN, null), false);
    assert.equal(isNumericallyValidRawAdc(Number.POSITIVE_INFINITY, null), false);
  });

  it('enforces upper bound ONLY when adcResolutionBits is specified (capped at 32)', () => {
    assert.equal(isNumericallyValidRawAdc(4095, 12), true);
    assert.equal(isNumericallyValidRawAdc(4096, 12), false);
    assert.equal(isNumericallyValidRawAdc(4096, null), true);
    assert.equal(isNumericallyValidRawAdc(65535, 16), true);
    assert.equal(isNumericallyValidRawAdc(100, 0), false);
    assert.equal(isNumericallyValidRawAdc(100, 33), false);
    assert.equal(isNumericallyValidRawAdc(1, 54), false);
  });
});

describe('checkOriginCollectionValidationCompatibility (F-03)', () => {
  const origins = ['REAL', 'SIMULATED', 'DEMO', 'UNKNOWN'] as const;
  const methods = [
    'LIVE_SENSOR',
    'MANUAL_ENTRY_VISUAL',
    'MANUAL_ENTRY_HANDHELD_METER',
    'IMPORTED',
    'DERIVED',
    'UNKNOWN',
  ] as const;
  const states = ['VALIDATED', 'UNVALIDATED', 'PENDING_VALIDATION', 'REJECTED'] as const;

  it('enforces the exact origin / collectionMethod / validationState matrix exhaustively', () => {
    for (const origin of origins) {
      for (const collectionMethod of methods) {
        for (const validationState of states) {
          const violations = checkOriginCollectionValidationCompatibility({
            origin,
            collectionMethod,
            validationState,
          });
          const codes = violations.map((v) => v.code);

          const expectNonRealLive =
            (origin === 'DEMO' || origin === 'SIMULATED') &&
            collectionMethod === 'LIVE_SENSOR';
          const expectSimManual =
            origin === 'SIMULATED' &&
            (collectionMethod === 'MANUAL_ENTRY_VISUAL' ||
              collectionMethod === 'MANUAL_ENTRY_HANDHELD_METER');
          const expectNonRealValidated =
            (origin === 'DEMO' || origin === 'SIMULATED' || origin === 'UNKNOWN') &&
            validationState === 'VALIDATED';

          assert.equal(
            codes.includes('NON_REAL_CLAIMS_LIVE_SENSOR'),
            expectNonRealLive,
            `NON_REAL_CLAIMS_LIVE_SENSOR mismatch for ${origin}/${collectionMethod}/${validationState}`
          );
          assert.equal(
            codes.includes('SIMULATED_CLAIMS_MANUAL_ENTRY'),
            expectSimManual,
            `SIMULATED_CLAIMS_MANUAL_ENTRY mismatch for ${origin}/${collectionMethod}/${validationState}`
          );
          assert.equal(
            codes.includes('NON_REAL_CLAIMS_VALIDATED'),
            expectNonRealValidated,
            `NON_REAL_CLAIMS_VALIDATED mismatch for ${origin}/${collectionMethod}/${validationState}`
          );

          // Ensure field pointers match exact violated dimension.
          for (const v of violations) {
            if (v.code === 'NON_REAL_CLAIMS_VALIDATED') {
              assert.equal(v.field, 'validationState');
            } else {
              assert.equal(v.field, 'collectionMethod');
            }
          }
        }
      }
    }
  });

  it('propagates compatibility violations through checkProvenanceInvariants with field pointers', () => {
    const simLive = checkProvenanceInvariants({
      provenance: makeProvenance({
        origin: 'SIMULATED',
        collectionMethod: 'LIVE_SENSOR',
        validationState: 'VALIDATED',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'DEMO_REFERENCE',
          orientation: 'UNKNOWN',
          referenceSource: 'DEFAULT_PLACEHOLDER',
        },
      }),
      moisturePct: 25,
      rawAdc: null,
    });
    const liveV = simLive.find((v) => v.code === 'NON_REAL_CLAIMS_LIVE_SENSOR');
    const valV = simLive.find((v) => v.code === 'NON_REAL_CLAIMS_VALIDATED');
    assert.ok(liveV);
    assert.equal(liveV.field, 'collectionMethod');
    assert.ok(valV);
    assert.equal(valV.field, 'validationState');

    // Legacy preserved cases produce zero compatibility violations.
    const demoLegacyManual = checkProvenanceInvariants({
      provenance: makeProvenance({
        origin: 'DEMO',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        validationState: 'UNVALIDATED',
        sensorCalibration: { applicability: 'NOT_APPLICABLE' },
      }),
      moisturePct: 24,
      rawAdc: null,
    });
    assert.deepEqual(demoLegacyManual, []);

    const unknownLegacyEsp = checkProvenanceInvariants({
      provenance: makeProvenance({
        origin: 'UNKNOWN',
        collectionMethod: 'LIVE_SENSOR',
        validationState: 'PENDING_VALIDATION',
        sensorCalibration: {
          applicability: 'APPLICABLE',
          calibrationId: null,
          status: 'UNKNOWN',
          orientation: 'UNKNOWN',
          referenceSource: 'NONE',
        },
      }),
      moisturePct: 24,
      rawAdc: 2100,
    });
    assert.deepEqual(unknownLegacyEsp, []);
  });
});
