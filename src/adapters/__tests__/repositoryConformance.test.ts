/**
 * ARVUM Phase 1B-1 — Reusable ArvumRepositories Conformance Test Suite
 *
 * Exported as a provider-agnostic suite factory so future persistence adapters
 * (e.g. PostgreSQL in Phase 1B-2) can be verified against the exact same
 * contract invariants as the in-memory reference implementation.
 */

import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import {
  BENCHMARK_VERSION_ID,
  buildCropProfileId,
  buildSoilProfileId,
  sha256Hex,
} from '../../contracts';
import type {
  ArvumRepositories,
  AuditEvent,
  Farm,
  Field,
  MigrationBatch,
  QuarantineRecord,
  SensorCalibration,
} from '../../contracts';
import {
  T0,
  T1,
  T2,
  T3,
  makeApprovalDelegation,
  makeApprovalRecord,
  makeDecisionSnapshot,
  makeRecommendationRecord,
  makeSensorReading,
  makeWeatherSnapshot,
} from '../../contracts/__tests__/fixtures';
import { createInMemoryRepositories } from '../inMemoryRepositories';

const FARM_A = 'farm-nashik-01';
const FARM_B = 'farm-punjab-02';

function makeFarm(id: string): Farm {
  return {
    id,
    name: `Farm ${id}`,
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'Niphad',
    coordinates: { lat: 20.0757, lon: 74.1112 },
    timezone: 'Asia/Kolkata',
    totalAreaValue: 3.5,
    totalAreaUnit: 'Hectares',
    operatingMode: 'ADVISORY',
    createdAtUtc: T0,
    updatedAtUtc: T0,
  };
}

function makeField(farmId: string, fieldId: string): Field {
  return {
    id: fieldId,
    farmId,
    name: `Field ${fieldId}`,
    areaValue: 1.2,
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
      updatedAtUtc: T0,
    },
    soilPh: 7.0,
    drainageNotes: '',
    organicMatterNotes: '',
    pinLabel: null,
    createdAtUtc: T0,
    updatedAtUtc: T0,
  };
}

function makeCalibration(
  farmId: string,
  fieldId: string,
  id: string,
  effectiveFromUtc: string = T0
): SensorCalibration {
  return {
    id,
    farmId,
    fieldId,
    sensorRef: 'probe-01',
    origin: 'REAL',
    orientation: 'DRY_GT_WET',
    adcResolutionBits: 12,
    dryAdcRef: 3400,
    wetAdcRef: 900,
    minSafeAdc: 50,
    maxSafeAdc: 4050,
    method: 'TWO_POINT_AIR_WATER',
    verifiedByUserId: 'usr-owner-01',
    effectiveFromUtc,
    supersededById: null,
    notes: null,
  };
}

function makeBatch(params: {
  id: string;
  batchHash: string;
  runHash: string;
  createdAtUtc: string;
}): MigrationBatch {
  return {
    id: params.id,
    farmId: FARM_A,
    sourceKey: 'arvum_v2_state',
    batchHash: params.batchHash,
    classificationRunHash: params.runHash,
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
      malformedRootSections: 0,
      orphanAttestations: 0,
      fieldsWithUnknownKeys: 0,
      fieldsWithMalformedMetadata: 0,
      syntheticDemoAdcStripped: 0,
      legacyUnverifiedAdcStripped: 0,
      unverifiedCalibrations: 0,
      unrecognizedRootKeys: 0,
    },
    createdAtUtc: params.createdAtUtc,
  };
}

export function registerRepositoryConformanceSuite(
  adapterName: string,
  factory: () => ArvumRepositories | Promise<ArvumRepositories>
): void {
  describe(`ArvumRepositories Conformance — ${adapterName}`, () => {
    it('enforces explicit non-empty farmId on every tenant-scoped operation', async () => {
      const repos = await factory();
      await assert.rejects(() => repos.farms.getById(''));
      await assert.rejects(() => repos.farms.getMembership('   ', 'usr-01'));
      await assert.rejects(() => repos.fields.listByFarm(''));
      await assert.rejects(() => repos.fields.getById('', 'fld-001'));
      await assert.rejects(() => repos.calibrations.getActiveForField('', 'fld-001'));
      await assert.rejects(() => repos.readings.getLatestForField('', 'fld-001'));
      await assert.rejects(() => repos.readings.getByIdempotencyKey('', 'idem-001'));
      await assert.rejects(() => repos.weather.getLatestForFarm(''));
      await assert.rejects(() => repos.recommendations.getLatestForField('', 'fld-001'));
      await assert.rejects(() => repos.acknowledgements.listByRecommendation('', 'rec-001'));
      await assert.rejects(() => repos.approvals.listByField('', 'fld-001'));
      await assert.rejects(() => repos.audit.listByFarm(''));
      await assert.rejects(() => repos.delegations.listActiveForGrantee('', 'usr-agro-01', T1));
    });

    it('strictly isolates reads, writes, supersessions, and deletes across tenants', async () => {
      const repos = await factory();
      await repos.farms.save(makeFarm(FARM_A));
      await repos.farms.save(makeFarm(FARM_B));

      await repos.farms.saveMembership({
        id: 'mem-a',
        farmId: FARM_A,
        userId: 'usr-a',
        role: 'OWNER',
        status: 'ACTIVE',
        createdAtUtc: T0,
      });
      await repos.farms.saveMembership({
        id: 'mem-b',
        farmId: FARM_B,
        userId: 'usr-b',
        role: 'OWNER',
        status: 'ACTIVE',
        createdAtUtc: T0,
      });

      assert.deepEqual(
        (await repos.farms.listForUser('usr-a')).map((f) => f.id),
        [FARM_A]
      );
      assert.equal(await repos.farms.getMembership(FARM_A, 'usr-b'), null);

      await repos.fields.save(makeField(FARM_A, 'fld-shared-id'));
      await repos.fields.save(makeField(FARM_B, 'fld-shared-id'));
      assert.equal((await repos.fields.getById(FARM_A, 'fld-shared-id'))?.farmId, FARM_A);
      assert.equal((await repos.fields.getById(FARM_B, 'fld-shared-id'))?.farmId, FARM_B);
      await repos.fields.delete(FARM_A, 'fld-shared-id');
      assert.equal(await repos.fields.getById(FARM_A, 'fld-shared-id'), null);
      assert.equal((await repos.fields.getById(FARM_B, 'fld-shared-id'))?.farmId, FARM_B);

      const recA = makeRecommendationRecord(makeDecisionSnapshot({ fieldId: 'fld-001' }), {
        id: 'rec-a',
        farmId: FARM_A,
      });
      const recB = makeRecommendationRecord(makeDecisionSnapshot({ fieldId: 'fld-001' }), {
        id: 'rec-b',
        farmId: FARM_B,
      });
      await repos.recommendations.append(recA);
      await repos.recommendations.append(recB);
      assert.equal(await repos.recommendations.getById(FARM_A, 'rec-b'), null);
      await assert.rejects(() => repos.recommendations.markSuperseded(FARM_A, 'rec-a', 'rec-b'));

      const wxA = makeWeatherSnapshot({ id: 'wx-a', farmId: FARM_A });
      await repos.weather.append(wxA);
      assert.equal(await repos.weather.getById(FARM_B, 'wx-a'), null);
      assert.equal(await repos.weather.getLatestForFarm(FARM_B), null);
    });

    it('enforces defensive-copy isolation on reads and writes', async () => {
      const repos = await factory();
      const field = makeField(FARM_A, 'fld-copy');
      await repos.fields.save(field);
      field.name = 'MUTATED_CALLER_SIDE';
      assert.equal((await repos.fields.getById(FARM_A, 'fld-copy'))?.name, 'Field fld-copy');

      const readField = await repos.fields.getById(FARM_A, 'fld-copy');
      assert.ok(readField);
      readField.name = 'MUTATED_AFTER_READ';
      assert.equal((await repos.fields.getById(FARM_A, 'fld-copy'))?.name, 'Field fld-copy');

      const del = makeApprovalDelegation({ id: 'del-copy', farmId: FARM_A });
      await repos.delegations.append(del);
      del.fieldIds.push('fld-hijack');
      assert.deepEqual(
        (await repos.delegations.getById(FARM_A, 'del-copy'))?.fieldIds,
        ['fld-001']
      );
    });

    it('enforces reading idempotency keys (exact replay succeeds, conflicting payload throws)', async () => {
      const repos = await factory();
      const r1 = makeSensorReading({
        id: 'rdg-idem-1',
        farmId: FARM_A,
        idempotencyKey: 'key-001',
        moisturePct: 24.5,
      });
      await repos.readings.append(r1);
      // Exact replay is a safe no-op
      await repos.readings.append(structuredClone(r1));
      assert.equal((await repos.readings.getByIdempotencyKey(FARM_A, 'key-001'))?.id, 'rdg-idem-1');
      // Same key in another tenant is independent
      assert.equal(await repos.readings.getByIdempotencyKey(FARM_B, 'key-001'), null);

      // Conflicting payload under same (farmId, idempotencyKey) must fail
      const conflicting = makeSensorReading({
        id: 'rdg-idem-2',
        farmId: FARM_A,
        idempotencyKey: 'key-001',
        moisturePct: 31.0,
      });
      await assert.rejects(() => repos.readings.append(conflicting));
    });

    it('separates migration batchHash from classificationRunHash and supports exact replay', async () => {
      const repos = await factory();
      const sourceHash = sha256Hex('raw-source-snapshot-1');
      const runHash1 = sha256Hex('run-1-attestation-none');
      const runHash2 = sha256Hex('run-2-attestation-confirmed');

      const b1 = makeBatch({
        id: 'mig-batch-001',
        batchHash: sourceHash,
        runHash: runHash1,
        createdAtUtc: T0,
      });
      const q1: QuarantineRecord[] = [
        {
          id: 'q-001',
          batchId: 'mig-batch-001',
          rawRecordKey: 'fields.0',
          rawPayload: { bad: true },
          reasonCode: 'INVALID_FIELD',
          quarantinedAtUtc: T0,
        },
      ];
      await repos.migrations.saveDryRunBatch(b1, q1);
      // Exact idempotent replay succeeds
      await repos.migrations.saveDryRunBatch(structuredClone(b1), structuredClone(q1));

      // Second run with same batchHash but distinct classificationRunHash succeeds
      const b2 = makeBatch({
        id: 'mig-batch-002',
        batchHash: sourceHash,
        runHash: runHash2,
        createdAtUtc: T1,
      });
      await repos.migrations.saveDryRunBatch(b2, []);

      assert.equal((await repos.migrations.getBatchByClassificationRunHash(runHash1))?.id, 'mig-batch-001');
      assert.equal((await repos.migrations.getBatchByClassificationRunHash(runHash2))?.id, 'mig-batch-002');
      assert.equal((await repos.migrations.listBatchesBySourceHash(sourceHash)).length, 2);
      assert.equal((await repos.migrations.getBatchByHash(sourceHash))?.id, 'mig-batch-002');

      // Conflicting payload under existing classificationRunHash must throw
      await assert.rejects(() =>
        repos.migrations.saveDryRunBatch({ ...b1, status: 'COMMITTED' }, q1)
      );
    });

    it('enforces single-transition supersession on calibrations and recommendations', async () => {
      const repos = await factory();
      const c1 = makeCalibration(FARM_A, 'fld-001', 'cal-1', T0);
      const c2 = makeCalibration(FARM_A, 'fld-001', 'cal-2', T1);
      await repos.calibrations.append(c1);
      await repos.calibrations.append(c2);
      await assert.rejects(() => repos.calibrations.markSuperseded(FARM_A, 'cal-1', 'cal-1'));
      await repos.calibrations.markSuperseded(FARM_A, 'cal-1', 'cal-2');
      await assert.rejects(() => repos.calibrations.markSuperseded(FARM_A, 'cal-1', 'cal-2'));
      assert.equal((await repos.calibrations.getActiveForField(FARM_A, 'fld-001'))?.id, 'cal-2');

      const r1 = makeRecommendationRecord(makeDecisionSnapshot({ fieldId: 'fld-001' }), {
        id: 'rec-1',
        farmId: FARM_A,
        evaluatedAtUtc: T0,
      });
      const r2 = makeRecommendationRecord(
        makeDecisionSnapshot({ fieldId: 'fld-001', moisturePct: 22 }),
        { id: 'rec-2', farmId: FARM_A, evaluatedAtUtc: T1 }
      );
      await repos.recommendations.append(r1);
      await repos.recommendations.append(r2);
      await repos.recommendations.markSuperseded(FARM_A, 'rec-1', 'rec-2');
      await assert.rejects(() => repos.recommendations.markSuperseded(FARM_A, 'rec-1', 'rec-2'));
      assert.equal((await repos.recommendations.getLatestForField(FARM_A, 'fld-001'))?.id, 'rec-2');
    });

    it('enforces append-only audit events, single invalidation on approvals, and acknowledgements', async () => {
      const repos = await factory();
      const evt: AuditEvent = {
        id: 'aud-1',
        farmId: FARM_A,
        actorUserId: 'usr-owner-01',
        eventType: 'RECOMMENDATION_EVALUATED',
        entityRef: 'rec-1',
        payloadDigest: sha256Hex('payload'),
        occurredAtUtc: T0,
      };
      await repos.audit.append(evt);
      await assert.rejects(() => repos.audit.append(evt));
      assert.equal((await repos.audit.listByFarm(FARM_A)).length, 1);
      assert.equal((await repos.audit.listByFarm(FARM_B)).length, 0);
      assert.equal('delete' in repos.audit, false);
      assert.equal('update' in repos.audit, false);

      const snap = makeDecisionSnapshot({ fieldId: 'fld-001' });
      const apr = makeApprovalRecord(snap, { id: 'apr-1', farmId: FARM_A });
      await repos.approvals.append(apr);
      await repos.approvals.markInvalidated(FARM_A, 'apr-1', 'RECOMMENDATION_SUPERSEDED');
      await assert.rejects(() =>
        repos.approvals.markInvalidated(FARM_A, 'apr-1', 'REVOKED_BY_FARMER')
      );
      assert.equal(
        (await repos.approvals.getLatestForRecommendation(FARM_A, 'rec-001'))?.invalidationReason,
        'RECOMMENDATION_SUPERSEDED'
      );

      await repos.acknowledgements.append({
        id: 'ack-1',
        farmId: FARM_A,
        recommendationId: 'rec-001',
        actorUserId: 'usr-owner-01',
        inputSnapshotHash: apr.inputSnapshotHash,
        acknowledgedAtUtc: T0,
        note: 'Seen',
      });
      assert.equal(
        (await repos.acknowledgements.listByRecommendation(FARM_A, 'rec-001')).length,
        1
      );
    });

    it('enforces delegation expiry windows and irrevocable revocation', async () => {
      const repos = await factory();
      const del = makeApprovalDelegation({
        id: 'del-exp',
        farmId: FARM_A,
        granteeUserId: 'usr-agro-01',
        grantedAtUtc: T1,
        expiresAtUtc: T2,
      });
      await repos.delegations.append(del);

      // Before grantedAtUtc -> inactive
      assert.equal(
        (await repos.delegations.listActiveForGrantee(FARM_A, 'usr-agro-01', T0)).length,
        0
      );
      // Inside window -> active
      assert.equal(
        (await repos.delegations.listActiveForGrantee(FARM_A, 'usr-agro-01', T1)).length,
        1
      );
      // After expiresAtUtc -> expired
      assert.equal(
        (await repos.delegations.listActiveForGrantee(FARM_A, 'usr-agro-01', T3)).length,
        0
      );
      // Cross-tenant lookup -> empty
      assert.equal(
        (await repos.delegations.listActiveForGrantee(FARM_B, 'usr-agro-01', T1)).length,
        0
      );

      // Revoke and verify inactive + cannot double-revoke
      await repos.delegations.revoke(
        FARM_A,
        'del-exp',
        'usr-owner-01',
        T1,
        'Agronomist engagement ended early'
      );
      assert.equal(
        (await repos.delegations.listActiveForGrantee(FARM_A, 'usr-agro-01', T1)).length,
        0
      );
      await assert.rejects(() =>
        repos.delegations.revoke(FARM_A, 'del-exp', 'usr-owner-01', T2, 'Second attempt')
      );
    });
  });
}

registerRepositoryConformanceSuite('InMemoryRepositories', createInMemoryRepositories);
