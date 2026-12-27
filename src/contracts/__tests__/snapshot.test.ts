import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { describe, it } from 'node:test';
import {
  NORMALIZATION_POLICY_VERSION,
  canonicalizeJson,
  computeSnapshotHash,
  diffDecisionInputSnapshots,
  isApprovalValidForSnapshot,
  normalizeDecisionInputSnapshot,
  roundDecimalHalfAwayFromZero,
  sha256Hex,
} from '../index';
import {
  T1,
  T2,
  makeApprovalRecord,
  makeDecisionSnapshot,
} from './fixtures';

describe('Pure-TS FIPS 180-4 SHA-256 Parity vs node:crypto', () => {
  const vectors = [
    '',
    'abc',
    'The quick brown fox jumps over the lazy dog',
    'नाशिक द्राक्ष बागा — precision irrigation advisory 💧',
    JSON.stringify({ a: 1, b: 'x'.repeat(200), c: [true, false, null, 0] }),
    'a'.repeat(55),
    'a'.repeat(56),
    'a'.repeat(63),
    'a'.repeat(64),
    'a'.repeat(119),
    'a'.repeat(120),
    'a'.repeat(128),
  ];

  for (const [idx, text] of vectors.entries()) {
    it(`matches node:crypto for vector #${idx} (len=${text.length})`, () => {
      const expected = createHash('sha256').update(text, 'utf8').digest('hex');
      assert.equal(sha256Hex(text), expected);
    });
  }
});

describe('Official RFC 8785 (JCS) Canonical JSON Vectors & Rejection Rules', () => {
  it('matches RFC 8785 Section 3.2.2.3 number serialization vectors verbatim', () => {
    const numVectors: Array<[number, string]> = [
      [0, '0'],
      [-0, '0'],
      [1, '1'],
      [1e+2, '100'],
      [1e+20, '100000000000000000000'],
      [1e+21, '1e+21'],
      [1e-6, '0.000001'],
      [1e-7, '1e-7'],
      [333333333.33333329, '333333333.3333333'],
      [1e30, '1e+30'],
      [4.5, '4.5'],
      [2e-3, '0.002'],
      [0.000000000000000000000000001, '1e-27'],
    ];
    for (const [num, expected] of numVectors) {
      assert.equal(canonicalizeJson(num), expected);
    }
  });

  it('matches RFC 8785 Section 3.2.3 UTF-16 code-unit property sorting vector', () => {
    const obj: Record<string, string> = {};
    obj['\u20ac'] = 'Euro Sign';
    obj['\r'] = 'Carriage Return';
    obj['\ufb33'] = 'Hebrew Letter Dalet With Dagesh';
    obj['1'] = 'One';
    obj['\ud83d\ude00'] = 'Emoji: Grinning Face';
    obj['\u0080'] = 'Control';
    obj['\u00f6'] = 'Latin Small Letter O With Diaeresis';

    const expected =
      '{"\\r":"Carriage Return","1":"One","\u0080":"Control","\u00f6":"Latin Small Letter O With Diaeresis","\u20ac":"Euro Sign","\ud83d\ude00":"Emoji: Grinning Face","\ufb33":"Hebrew Letter Dalet With Dagesh"}';
    assert.equal(canonicalizeJson(obj), expected);
  });

  it('matches official RFC 8785 Appendix B sample object vector (2 backslashes)', () => {
    const sample = {
      numbers: [333333333.33333329, 1e30, 4.5, 2e-3, 0.000000000000000000000000001],
      string: '\u20ac$\u000f\nA\'\u0042\u0022\u005c\\"/' ,
      literals: [null, true, false],
    };
    const expected =
      String.raw`{"literals":[null,true,false],"numbers":[333333333.3333333,1e+30,4.5,0.002,1e-27],"string":"€$\u000f\nA'B\"\\\\\"/"}`;
    assert.equal(canonicalizeJson(sample), expected);
  });

  it('escapes a 3-backslash sequence deterministically as 6 escaped backslashes (F-05)', () => {
    const threeBackslashes = '\u0022\u005c\\\\"/';
    const expected = String.raw`"\"\\\\\\\"/"`;
    assert.equal(canonicalizeJson(threeBackslashes), expected);
  });

  it('escapes ASCII control characters per RFC 8785', () => {
    assert.equal(canonicalizeJson('\u0000'), '"\\u0000"');
    assert.equal(canonicalizeJson('\b'), '"\\b"');
    assert.equal(canonicalizeJson('\t'), '"\\t"');
    assert.equal(canonicalizeJson('\n'), '"\\n"');
    assert.equal(canonicalizeJson('\f'), '"\\f"');
    assert.equal(canonicalizeJson('\r'), '"\\r"');
    assert.equal(canonicalizeJson('\u000e'), '"\\u000e"');
    assert.equal(canonicalizeJson('\u001f'), '"\\u001f"');
    assert.equal(canonicalizeJson('/'), '"/"');
  });

  it('rejects sparse arrays, lone surrogates, non-plain objects, undefined, NaN, Infinity, and bigint', () => {
    // Sparse arrays
    const sparse = [1, , 3]; // eslint-disable-line no-sparse-arrays
    assert.throws(() => canonicalizeJson(sparse), /sparse/i);
    assert.throws(() => canonicalizeJson(new Array(2)), /sparse/i);
    assert.equal(canonicalizeJson([1, null, 3]), '[1,null,3]');

    // Lone UTF-16 surrogates in values and keys
    assert.throws(() => canonicalizeJson('\ud800'), /surrogate/i);
    assert.throws(() => canonicalizeJson('\udc00'), /surrogate/i);
    assert.throws(() => canonicalizeJson({ ['\ud800']: 'x' }), /surrogate/i);
    assert.equal(canonicalizeJson('💧'), '"💧"');

    // Non-plain objects
    assert.throws(() => canonicalizeJson(new Date('2026-01-01T00:00:00.000Z')), /non-plain/i);
    assert.throws(() => canonicalizeJson(new Number(5)), /non-plain/i);
    assert.throws(() => canonicalizeJson(new Map()), /non-plain/i);
    assert.throws(() => canonicalizeJson(new Set()), /non-plain/i);
    assert.throws(() => canonicalizeJson(/abc/), /non-plain/i);

    // Object.create(null) IS allowed
    const nullProto = Object.create(null) as Record<string, number>;
    nullProto.b = 2;
    nullProto.a = 1;
    assert.equal(canonicalizeJson(nullProto), '{"a":1,"b":2}');

    // Undefined / non-finite / bigint
    assert.throws(() => canonicalizeJson({ a: undefined }));
    assert.throws(() => canonicalizeJson([undefined]));
    assert.throws(() => canonicalizeJson({ a: Number.NaN }));
    assert.throws(() => canonicalizeJson({ a: Number.POSITIVE_INFINITY }));
    assert.throws(() => canonicalizeJson(10n));
  });

  it('rejects circular objects, circular arrays, and subclassed Arrays while allowing shared non-circular DAGs (F-07)', () => {
    const circularObj: Record<string, unknown> = { a: 1 };
    circularObj.self = circularObj;
    assert.throws(() => canonicalizeJson(circularObj), /circular/i);

    const circularArr: unknown[] = [1];
    circularArr.push(circularArr);
    assert.throws(() => canonicalizeJson(circularArr), /circular/i);

    const shared = { x: 1, y: 2 };
    assert.equal(
      canonicalizeJson({ first: shared, second: shared }),
      '{"first":{"x":1,"y":2},"second":{"x":1,"y":2}}'
    );

    class SubArray extends Array<number> {}
    const sub = new SubArray();
    sub.push(1, 2);
    assert.throws(() => canonicalizeJson(sub), /array|non-plain/i);
  });
});

describe('ARVUM Decimal Measurement Normalisation (round-half-away-from-zero)', () => {
  it('eliminates IEEE-754 float drift on boundary inputs', () => {
    assert.equal(roundDecimalHalfAwayFromZero(1.005, 2), 1.01);
    assert.equal(roundDecimalHalfAwayFromZero(35.855, 2), 35.86);
    assert.equal(roundDecimalHalfAwayFromZero(2.55, 1), 2.6);
    assert.equal(roundDecimalHalfAwayFromZero(-0.05, 1), -0.1);
    assert.equal(Object.is(roundDecimalHalfAwayFromZero(-0.04, 1), 0), true);
    assert.equal(roundDecimalHalfAwayFromZero(1.004999, 2), 1);
    assert.equal(roundDecimalHalfAwayFromZero(1e-7, 2), 0);
    assert.equal(roundDecimalHalfAwayFromZero(0, 2), 0);
    assert.equal(Object.is(roundDecimalHalfAwayFromZero(-0, 2), 0), true);
    assert.equal(roundDecimalHalfAwayFromZero(26.54, 1), 26.5);
    assert.equal(roundDecimalHalfAwayFromZero(26.55, 1), 26.6);
  });

  it('pins normalizationPolicyVersion & snapshotSchemaVersion and rejects unsupported versions (F-07)', () => {
    const base = makeDecisionSnapshot();
    const normalized = normalizeDecisionInputSnapshot(base);
    assert.equal(normalized.normalizationPolicyVersion, NORMALIZATION_POLICY_VERSION);
    assert.ok(canonicalizeJson(normalized).includes(NORMALIZATION_POLICY_VERSION));

    assert.throws(
      () =>
        normalizeDecisionInputSnapshot(
          makeDecisionSnapshot({ normalizationPolicyVersion: '2.0.0-bankers' })
        ),
      /normalizationPolicyVersion/i
    );
    assert.throws(
      () =>
        normalizeDecisionInputSnapshot(
          makeDecisionSnapshot({ snapshotSchemaVersion: '9.9.9' })
        ),
      /snapshotSchemaVersion/i
    );
  });

  it('rejects semantically out-of-bounds measurement fields during normalization (F-07)', () => {
    const invalidCases: Array<Partial<ReturnType<typeof makeDecisionSnapshot>>> = [
      { moisturePct: -0.1 },
      { moisturePct: 100.1 },
      { madValuePct: 0 },
      { madValuePct: 101 },
      { rainfallMm: -1 },
      { humidityPct: -5 },
      { humidityPct: 105 },
      { windSpeedKmh: -0.1 },
      { raMJm2Day: -2 },
      { rsMJm2Day: -1 },
      { tempMinC: 35, tempMaxC: 20, tempMeanC: 25 },
      { tempMinC: 15, tempMaxC: 30, tempMeanC: 10 },
      { tempMinC: 15, tempMaxC: 30, tempMeanC: 35 },
    ];
    for (const override of invalidCases) {
      assert.throws(
        () => normalizeDecisionInputSnapshot(makeDecisionSnapshot(override)),
        `Expected bounds rejection for ${JSON.stringify(override)}`
      );
    }
  });
});

describe('DecisionInputSnapshot Canonical Hashing & Approval Binding', () => {
  it('excludes weatherSnapshotId, rawAdc, notes, pinLabel, prose override, and evaluatedAtUtc', () => {
    const base = makeDecisionSnapshot();
    const withExtras = {
      ...base,
      weatherSnapshotId: 'wx-snap-different-id',
      rawAdc: 1234,
      notes: 'Farmer visited north block',
      pinLabel: 'GPIO 34',
      madOverrideReason: 'Free-text prose',
      evaluatedAtUtc: T2,
    };

    assert.equal(
      computeSnapshotHash(base),
      computeSnapshotHash(withExtras as typeof base)
    );
  });

  it('includes hardwareFaultRuleId in snapshot hash when changed', () => {
    const base = makeDecisionSnapshot({ hardwareFaultRuleId: null });
    const withRule = makeDecisionSnapshot({ hardwareFaultRuleId: 'esp32-adc-v1' });
    assert.notEqual(computeSnapshotHash(base), computeSnapshotHash(withRule));
    assert.deepEqual(diffDecisionInputSnapshots(base, withRule), ['hardwareFaultRuleId']);
  });

  it('keeps hash stable across identical weather refresh and invalidates on changed weather content', () => {
    const s1 = makeDecisionSnapshot();
    const s2IdenticalWeatherRefresh = makeDecisionSnapshot({
      tempMeanC: 26.54,
      raMJm2Day: 30.124,
    });
    assert.equal(
      computeSnapshotHash(s1),
      computeSnapshotHash(s2IdenticalWeatherRefresh)
    );

    const changedWeather = makeDecisionSnapshot({ rainfallMm: 12.5 });
    assert.notEqual(computeSnapshotHash(s1), computeSnapshotHash(changedWeather));
    assert.deepEqual(diffDecisionInputSnapshots(s1, changedWeather), ['rainfallMm']);
  });

  it('invalidates hash when readingId, readingObservedAtUtc, weatherKind, variety, benchmarkVersion, or engineVersion changes', () => {
    const base = makeDecisionSnapshot();
    const mutations: Array<Partial<typeof base>> = [
      { readingId: 'rdg-002' },
      { readingObservedAtUtc: T1 },
      { weatherKind: 'FORECAST' },
      { weatherFreshnessState: 'STALE' },
      { activeRainfallWindow: 'FORECAST_NEXT_24H' },
      { resolvedVariety: 'Cabernet Sauvignon' },
      { benchmarkVersion: '2026.2-validated' },
      { engineVersion: 'stage5b-2.0.0' },
    ];
    for (const m of mutations) {
      assert.notEqual(
        computeSnapshotHash(base),
        computeSnapshotHash(makeDecisionSnapshot(m))
      );
    }
  });

  it('keeps null strictly distinct from numeric 0 and sorts code arrays', () => {
    assert.notEqual(
      computeSnapshotHash(makeDecisionSnapshot({ rainfallMm: 0 })),
      computeSnapshotHash(makeDecisionSnapshot({ rainfallMm: null }))
    );
    assert.notEqual(
      computeSnapshotHash(makeDecisionSnapshot({ moisturePct: 0 })),
      computeSnapshotHash(makeDecisionSnapshot({ moisturePct: null }))
    );

    const a = makeDecisionSnapshot({
      faults: ['LEGACY_UNVERIFIED', 'HARDWARE_TIMEOUT', 'LEGACY_UNVERIFIED'],
      missingInputs: ['wind', 'ra'],
    });
    const b = makeDecisionSnapshot({
      faults: ['HARDWARE_TIMEOUT', 'LEGACY_UNVERIFIED'],
      missingInputs: ['ra', 'wind'],
    });
    assert.deepEqual(normalizeDecisionInputSnapshot(a).faults, [
      'HARDWARE_TIMEOUT',
      'LEGACY_UNVERIFIED',
    ]);
    assert.equal(computeSnapshotHash(a), computeSnapshotHash(b));
  });

  it('rejects non-strict UTC timestamps in readingObservedAtUtc', () => {
    for (const bad of [
      '2026-12-26T06:00:00+05:30',
      '2026-12-26T06:00:00Z',
      '2026-02-31T00:00:00.000Z',
      'invalid',
    ]) {
      assert.throws(() =>
        computeSnapshotHash(makeDecisionSnapshot({ readingObservedAtUtc: bad }))
      );
    }
  });

  it('validates approval binding and fails closed on invalid timestamps and SIMULATED_DEMO approvals', () => {
    const snap = makeDecisionSnapshot();
    const hash = computeSnapshotHash(snap);
    const approval = makeApprovalRecord(snap);

    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: true, reason: null }
    );

    // SIMULATED_DEMO approval cannot authorize ACTUAL_IRRIGATION
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { approvalPurpose: 'SIMULATED_DEMO' }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'SIMULATED_APPROVAL_ONLY' }
    );

    // Fail closed on invalid nowUtc or validUntilUtc
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: 'not-a-timestamp',
      }),
      { valid: false, reason: 'INVALID_TIMESTAMP' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { validUntilUtc: 'bad-date' }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_TIMESTAMP' }
    );

    // Superseded, changed hash, expired
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval,
        currentRecommendationId: 'rec-999',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'RECOMMENDATION_SUPERSEDED' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: 'f'.repeat(64),
        nowUtc: T1,
      }),
      { valid: false, reason: 'INPUT_SNAPSHOT_CHANGED' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: '2026-12-26T10:00:00.000Z',
      }),
      { valid: false, reason: 'EXPIRED' }
    );

    // Future / malformed decidedAtUtc and validUntilUtc <= decidedAtUtc (F-02)
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { decidedAtUtc: T2 }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'FUTURE_DECISION_TIMESTAMP' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { decidedAtUtc: 'bad-ts' }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_TIMESTAMP' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { decidedAtUtc: T1, validUntilUtc: T1 }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_TIMESTAMP' }
    );
  });

  it('rejects DISMISS, OVERRIDE_WAIT, malformed records, bad hashes, scope mismatches, and non-string expiry in isApprovalValidForSnapshot (F-02)', () => {
    const snap = makeDecisionSnapshot();
    const hash = computeSnapshotHash(snap);
    const approve = makeApprovalRecord(snap, { decisionType: 'APPROVE_IRRIGATION' });

    // Only APPROVE_IRRIGATION passes.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: approve,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
        currentFarmId: approve.farmId,
        currentFieldId: approve.fieldId,
      }),
      { valid: true, reason: null }
    );

    // DISMISS and OVERRIDE_WAIT MUST NOT pass irrigation approval validation.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { decisionType: 'DISMISS', reason: 'Not needed' }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'NOT_AN_IRRIGATION_APPROVAL' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, {
          decisionType: 'OVERRIDE_WAIT',
          reason: 'Override wait decision',
        }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'NOT_AN_IRRIGATION_APPROVAL' }
    );

    // Malformed decisionType.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: { ...approve, decisionType: 'FORCE_PUMP' as never },
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'NOT_AN_IRRIGATION_APPROVAL' }
    );

    // Non-object / array / incomplete / invalid enum approval records fail closed.
    for (const badApproval of [
      null,
      [],
      {},
      { ...approve, id: '' },
      { ...approve, farmId: '   ' },
      { ...approve, fieldId: '' },
      { ...approve, actorUserId: '' },
      { ...approve, recommendationId: '' },
      { ...approve, approvalPurpose: 'UNKNOWN_PURPOSE' },
      { ...approve, invalidationReason: 'BOGUS_REASON' },
    ]) {
      assert.deepEqual(
        isApprovalValidForSnapshot({
          approval: badApproval as never,
          currentRecommendationId: 'rec-001',
          currentSnapshotHash: hash,
          nowUtc: T1,
        }),
        { valid: false, reason: 'INVALID_APPROVAL_RECORD' }
      );
    }

    // Invalid SHA-256 hash format fails closed.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: { ...approve, inputSnapshotHash: 'not-a-sha256' },
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_SNAPSHOT_HASH' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: approve,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: 'XYZ',
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_SNAPSHOT_HASH' }
    );

    // Farm / field scope mismatch enforced when caller supplies context.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: approve,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
        currentFarmId: 'farm-other',
      }),
      { valid: false, reason: 'FARM_MISMATCH' }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: approve,
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
        currentFarmId: approve.farmId,
        currentFieldId: 'fld-other',
      }),
      { valid: false, reason: 'FIELD_MISMATCH' }
    );

    // Explicit validUntilUtc: null is permitted as non-expiring; non-string fails closed.
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: makeApprovalRecord(snap, { validUntilUtc: null }),
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: true, reason: null }
    );
    assert.deepEqual(
      isApprovalValidForSnapshot({
        approval: { ...approve, validUntilUtc: 12345 as never },
        currentRecommendationId: 'rec-001',
        currentSnapshotHash: hash,
        nowUtc: T1,
      }),
      { valid: false, reason: 'INVALID_TIMESTAMP' }
    );
  });
});
