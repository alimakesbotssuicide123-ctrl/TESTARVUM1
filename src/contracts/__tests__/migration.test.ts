import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, it } from 'node:test';
import {
  LEGACY_STORAGE_KEY,
  buildAttestationQuarantineKey,
  buildDuplicateFieldQuarantineKey,
  buildFieldQuarantineKey,
  buildInvalidRootQuarantineKey,
  buildMalformedRootSectionQuarantineKey,
  buildMigrationDryRunReport,
  buildUnidentifiedFieldQuarantineKey,
  buildUnrecognizedRootKeyQuarantineKey,
  computeClassificationRunHash,
  computeMigrationBatchHash,
  evaluateMigrationReconciliation,
} from '../index';
import type { LegacyManualAttestation } from '../index';
import { LEGACY_FIXTURE_PAYLOAD, T0 } from './fixtures';

describe('Static Purity Check Across All src/contracts/*.ts Modules', () => {
  it('contains zero browser, storage, filesystem, network, backend, or AI runtime references', () => {
    const dir = resolve('src/contracts');
    const files = readdirSync(dir).filter((f) => f.endsWith('.ts'));
    assert.ok(files.length >= 9);

    const forbidden = [
      /\blocalStorage\b/,
      /\bsessionStorage\b/,
      /\bindexedDB\b/,
      /\bwindow\./,
      /\btypeof\s+window\b/,
      /\bdocument\./,
      /\btypeof\s+document\b/,
      /\bglobalThis\b/,
      /\bnode:fs\b/,
      /\bnode:crypto\b/,
      /\bfrom\s+['"]fs['"]/,
      /\bfetch\s*\(/,
      /\baxios\b/,
      /\bXMLHttpRequest\b/,
      /\bsupabase\b/i,
      /\bfirebase\b/i,
      /\bgemini\b/i,
      /\bopenai\b/i,
      /@google\/genai/,
      /\bprocess\.env\b/,
    ];

    for (const file of files) {
      const source = readFileSync(resolve(dir, file), 'utf8');
      const codeOnly = source
        .replace(/\/\*[\s\S]*?\*\//g, '')
        .replace(/\/\/.*$/gm, '');
      for (const rx of forbidden) {
        assert.equal(
          rx.test(codeOnly),
          false,
          `Forbidden token ${rx} found in src/contracts/${file}`
        );
      }
    }
  });
});

describe('Pure Legacy Migration Spec (Preview-Only, Full Accounting)', () => {
  it('accounts for all root sections, preserves full agronomic data, and classifies all 5 legacy scenarios', () => {
    const attestations = {
      'fld-user-manual-attested': {
        fieldId: 'fld-user-manual-attested',
        attestedRealWorld: true as const,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER' as const,
        note: 'Measured with farm handheld TDR probe',
      },
    };
    const report = buildMigrationDryRunReport(LEGACY_FIXTURE_PAYLOAD, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: attestations,
    });

    assert.equal(report.batch.status, 'DRY_RUN');
    assert.equal(report.reconciliationBalanced, true);
    assert.equal(report.hasDuplicateIdConflict, false);
    assert.ok(report.rootSections);
    assert.equal(report.rootSections.systemMode, 'simulation');
    assert.equal(report.rootSections.weatherPreset, 'dry');
    assert.equal(report.rootSections.historyLog.length, 1);
    assert.equal(report.rootSections.unrecognizedRootKeys.length, 0);

    assert.equal(report.batch.summaryCounts.sourceFields, 6);
    assert.equal(report.batch.summaryCounts.classifiedDemo, 1);
    assert.equal(report.batch.summaryCounts.classifiedRealAttested, 1);
    assert.equal(report.batch.summaryCounts.classifiedUnknown, 2);
    assert.equal(report.batch.summaryCounts.classifiedSimulated, 1);
    assert.equal(report.batch.summaryCounts.quarantinedFields, 1);
    assert.equal(report.batch.summaryCounts.syntheticDemoAdcStripped, 2);
    assert.equal(report.batch.summaryCounts.legacyUnverifiedAdcStripped, 1);

    const byId = new Map(
      report.classifiedFields.map((f) => [f.legacyFieldId, f])
    );

    // 1. Seeded Block C (matching real Stage 5A simulationData.ts) stays DEMO
    const blockC = byId.get('fld-east-pomegranate')!;
    assert.equal(blockC.origin, 'DEMO');
    assert.equal(blockC.rawAdc, null);
    assert.equal(blockC.syntheticDemoAdcStripped, true);
    assert.equal(blockC.legacyUnverifiedAdcStripped, false);
    assert.equal(blockC.legacyCalibrationStatusRaw, 'CALIBRATED');
    assert.equal(blockC.legacySensorStatusRaw, 'nominal');
    assert.equal(blockC.preservedAgronomicData.cropType, 'Pomegranate');
    assert.equal(blockC.preservedAgronomicData.variety, 'Bhagwa');
    assert.equal(blockC.preservedAgronomicData.soilType, 'Sandy');
    assert.equal(blockC.preservedAgronomicData.areaValue, 1.2);
    assert.equal(blockC.preservedAgronomicData.areaUnit, 'Hectares');
    assert.equal(blockC.preservedAgronomicData.history.length, 2);

    // 2. Farmer-attested real manual reading -> REAL + PENDING_VALIDATION
    const attested = byId.get('fld-user-manual-attested')!;
    assert.equal(attested.origin, 'REAL');
    assert.equal(attested.legacyUnverifiedAdcStripped, true);
    assert.equal(attested.syntheticDemoAdcStripped, false);
    assert.equal(attested.preservedAgronomicData.cropType, 'Tomato');

    // 3. Ambiguous manual entry without attestation -> UNKNOWN
    const ambiguous = byId.get('fld-user-manual-ambiguous')!;
    assert.equal(ambiguous.origin, 'UNKNOWN');
    assert.equal(ambiguous.timezoneCertainty, 'MISSING');

    // 4. Unpaired ESP32 pin with rawAdc === 0 preserved numerically & calibration NOT upgraded
    const esp32 = byId.get('fld-user-esp32-unpaired')!;
    assert.equal(esp32.origin, 'UNKNOWN');
    assert.equal(esp32.deviceRef, null);
    assert.equal(esp32.pinLabel, 'GPIO 35');
    assert.equal(esp32.rawAdc, 0);
    assert.equal(esp32.preservedDryAdcRef, 3200);
    assert.equal(esp32.preservedWetAdcRef, 1100);
    assert.equal(esp32.legacyCalibrationStatusRaw, 'CALIBRATED');
    assert.equal(esp32.calibrationUnverified, true);
    assert.equal(
      esp32.sensorCalibration.applicability === 'APPLICABLE' &&
        esp32.sensorCalibration.status,
      'UNKNOWN'
    );

    // 5. Simulated Probe -> SIMULATED
    const sim = byId.get('fld-user-sim')!;
    assert.equal(sim.origin, 'SIMULATED');
    assert.equal(sim.syntheticDemoAdcStripped, true);
    assert.equal(sim.rawAdc, null);

    // 6. Corrupt entry quarantined
    assert.equal(report.quarantineRecords.length, 1);
    assert.equal(report.quarantineRecords[0].rawRecordKey, 'field:5:fld-corrupt-area');
    assert.equal(report.quarantineRecords[0].reasonCode, 'INVALID_AREA_VALUE');
  });

  it('keeps batchHash stable across attestation changes while changing classificationRunHash', () => {
    const withoutAtt = buildMigrationDryRunReport(LEGACY_FIXTURE_PAYLOAD, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    const withAtt = buildMigrationDryRunReport(LEGACY_FIXTURE_PAYLOAD, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: {
        'fld-user-manual-attested': {
          fieldId: 'fld-user-manual-attested',
          attestedRealWorld: true,
          attestedByUserId: 'usr-owner-01',
          collectionMethod: 'MANUAL_ENTRY_VISUAL',
          note: 'Farmer inspected soil moisture directly',
        },
      },
    });

    assert.equal(withoutAtt.batch.batchHash, withAtt.batch.batchHash);
    assert.notEqual(
      withoutAtt.batch.classificationRunHash,
      withAtt.batch.classificationRunHash
    );
    assert.equal(
      withoutAtt.batch.batchHash,
      computeMigrationBatchHash({
        sourceKey: LEGACY_STORAGE_KEY,
        rawJson: LEGACY_FIXTURE_PAYLOAD,
      })
    );
    assert.equal(
      withoutAtt.batch.classificationRunHash,
      computeClassificationRunHash({ batchHash: withoutAtt.batch.batchHash })
    );
    assert.ok(withoutAtt.batch.id.startsWith('mig-preview-'));
    assert.ok(withAtt.batch.id.startsWith('mig-preview-'));
    assert.notEqual(withoutAtt.batch.id, withAtt.batch.id);
  });

  it('quarantines ALL entries sharing a duplicate field ID (no silent winner)', () => {
    const dupPayload = JSON.stringify({
      fields: [
        {
          id: 'fld-dup',
          name: 'First Copy',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 30,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-dup',
          name: 'Second Copy',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Ripening',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 20,
          dataSource: 'Manual Entry',
        },
      ],
    });
    const report = buildMigrationDryRunReport(dupPayload, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(report.hasDuplicateIdConflict, true);
    assert.equal(report.classifiedFields.length, 0);
    assert.equal(report.quarantineRecords.length, 2);
    assert.equal(report.batch.summaryCounts.duplicateIdConflicts, 2);
    assert.equal(report.batch.summaryCounts.quarantinedFields, 2);
    assert.equal(report.reconciliationBalanced, true);
    assert.ok(
      report.quarantineRecords.every((q) => q.reasonCode === 'DUPLICATE_FIELD_ID')
    );
  });

  it('surfaces invalid ADC diagnostics, offline/fault sensorStatus, unrecognized root keys, and invalid attestations', () => {
    const edgePayload = JSON.stringify({
      unexpectedKey: { note: 'preserve me in quarantine' },
      fields: [
        {
          id: 'fld-bad-adc',
          name: 'Bad ADC Node',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Live ESP32 Pin',
          adcValue: -5,
          sensorStatus: 'fault',
          calibrationStatus: 'SENSOR_FAULT',
        },
        {
          id: 'fld-offline',
          name: 'Offline Node',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Live ESP32 Pin',
          adcValue: 12.5,
          sensorStatus: 'offline',
        },
        {
          id: 'fld-mismatch-att',
          name: 'Mismatched Attestation Field',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
      ],
    });

    const report = buildMigrationDryRunReport(edgePayload, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: {
        'fld-mismatch-att': {
          fieldId: 'WRONG-ID',
          attestedRealWorld: true,
          attestedByUserId: 'usr-01',
          collectionMethod: 'MANUAL_ENTRY_VISUAL',
          note: 'Mismatched ID should be ignored',
        },
      },
    });

    assert.equal(report.reconciliationBalanced, true);
    assert.equal(report.batch.summaryCounts.unrecognizedRootKeys, 1);
    assert.ok(
      report.quarantineRecords.some((q) => q.reasonCode === 'UNRECOGNIZED_ROOT_KEY')
    );

    const byId = new Map(
      report.classifiedFields.map((f) => [f.legacyFieldId, f])
    );
    const badAdc = byId.get('fld-bad-adc')!;
    assert.equal(badAdc.rawAdc, null);
    assert.ok(badAdc.faults.includes('ADC_OUT_OF_RANGE'));
    assert.ok(badAdc.faults.includes('LEGACY_UNVERIFIED'));
    assert.equal(badAdc.legacyCalibrationStatusRaw, 'SENSOR_FAULT');

    const offline = byId.get('fld-offline')!;
    assert.equal(offline.legacySensorStatusRaw, 'offline');
    assert.equal(offline.moisturePct, null);
    assert.equal(offline.rawAdc, null);
    assert.equal(offline.legacyOfflineMoistureRaw, 25);
    assert.equal(offline.legacyOfflineAdcRaw, 12.5);
    assert.equal(offline.malformedAdcRaw, 12.5);
    assert.ok(offline.faults.includes('ADC_OUT_OF_RANGE'));

    const mismatch = byId.get('fld-mismatch-att')!;
    assert.equal(mismatch.origin, 'UNKNOWN');
    assert.ok(mismatch.notes.some((n) => n.includes('Ignored invalid attestation')));
    assert.equal(report.batch.summaryCounts.orphanAttestations, 1);
    const mismatchDisp = report.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-mismatch-att'
    );
    assert.ok(mismatchDisp);
    assert.equal(mismatchDisp.status, 'QUARANTINED_INVALID_ATTESTATION');
    assert.ok(mismatchDisp.quarantineRecordId);
    const mismatchQr = report.quarantineRecords.find(
      (q) => q.id === mismatchDisp.quarantineRecordId
    );
    assert.ok(mismatchQr);
    assert.equal(mismatchQr.reasonCode, 'INVALID_ATTESTATION');
    assert.deepEqual(mismatchQr.rawPayload, {
      fieldId: 'WRONG-ID',
      attestedRealWorld: true,
      attestedByUserId: 'usr-01',
      collectionMethod: 'MANUAL_ENTRY_VISUAL',
      note: 'Mismatched ID should be ignored',
    });
  });

  it('preserves sensorCalibrated, unknown field keys, malformed metadata, malformed root sections, and orphan attestations (F-01, F-09)', () => {
    const complexPayload = JSON.stringify({
      farm: 'not-an-object',
      systemMode: 'turbo',
      weatherPreset: 'monsoon-invalid',
      historyLog: { broken: true },
      fields: [
        {
          id: 'fld-meta-rich',
          name: 'Rich Metadata Plot',
          areaValue: 1.5,
          areaUnit: 'Hectares',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 29,
          dataSource: 'Manual Entry',
          sensorCalibrated: true,
          soilPh: 'not-a-number',
          drainageNotes: 42,
          customVendorTag: { probeBatch: 'B-12' },
          dryAdcRef: 3100,
          wetAdcRef: 950,
        },
        {
          id: 'fld-demo-bad-adc',
          name: 'Block C - East Orchard',
          areaValue: 1.2,
          areaUnit: 'Hectares',
          growthStage: 'Ripening',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 25,
          dataSource: 'Simulated Probe',
          adcValue: 'corrupt-adc',
          dryAdcRef: 2500,
          wetAdcRef: 2500,
        },
        {
          id: 'fld-cal-edge',
          name: 'Calibration Edge Plot',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Vegetative',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 22,
          dataSource: 'Live ESP32 Pin',
          dryAdcRef: 3000,
          wetAdcRef: 'bad-wet-ref',
        },
      ],
    });

    const report = buildMigrationDryRunReport(complexPayload, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: {
        'fld-meta-rich': {
          fieldId: 'fld-meta-rich',
          attestedRealWorld: true,
          attestedByUserId: 'usr-owner-01',
          collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER',
          note: 'Measured directly',
        },
        'fld-does-not-exist': {
          fieldId: 'fld-does-not-exist',
          attestedRealWorld: true,
          attestedByUserId: 'usr-owner-01',
          collectionMethod: 'MANUAL_ENTRY_VISUAL',
          note: 'Orphaned attestation',
        },
      },
    });

    assert.equal(report.reconciliationBalanced, true);
    assert.ok(report.rootSections);
    assert.equal(report.rootSections.historyLogPresent, true);
    assert.deepEqual(report.rootSections.historyLogRaw, { broken: true });
    assert.equal(report.batch.summaryCounts.malformedRootSections, 4);
    assert.equal(report.batch.summaryCounts.orphanAttestations, 1);
    assert.equal(report.batch.summaryCounts.fieldsWithUnknownKeys, 1);
    assert.equal(report.batch.summaryCounts.fieldsWithMalformedMetadata, 1);

    const reasons = new Set(report.quarantineRecords.map((q) => q.reasonCode));
    assert.ok(reasons.has('MALFORMED_FARM_SECTION'));
    assert.ok(reasons.has('INVALID_SYSTEM_MODE'));
    assert.ok(reasons.has('INVALID_WEATHER_PRESET'));
    assert.ok(reasons.has('MALFORMED_HISTORY_LOG'));
    assert.ok(reasons.has('ORPHAN_ATTESTATION'));

    const byId = new Map(report.classifiedFields.map((f) => [f.legacyFieldId, f]));

    // F-01 & F-08: sensorCalibrated, unknownFieldKeys, malformedMetadata, and Manual Entry refs preserved
    const rich = byId.get('fld-meta-rich')!;
    assert.equal(rich.origin, 'REAL');
    assert.equal(rich.preservedAgronomicData.sensorCalibrated, true);
    assert.deepEqual(rich.preservedAgronomicData.unknownFieldKeys, {
      customVendorTag: { probeBatch: 'B-12' },
    });
    assert.ok(
      rich.preservedAgronomicData.malformedMetadata.some(
        (m) => m.field === 'soilPh' && m.rawValue === 'not-a-number'
      )
    );
    assert.ok(
      rich.preservedAgronomicData.malformedMetadata.some(
        (m) => m.field === 'drainageNotes' && m.rawValue === 42
      )
    );
    assert.equal(rich.preservedDryAdcRef, 3100);
    assert.equal(rich.preservedWetAdcRef, 950);
    assert.equal(rich.calibrationUnverified, true);

    // F-04 & F-08: non-numeric adcValue on SIMULATED records malformedAdcRaw & fault; equal refs diagnosed
    const badSim = byId.get('fld-demo-bad-adc')!;
    assert.equal(badSim.malformedAdcRaw, 'corrupt-adc');
    assert.ok(badSim.faults.includes('CRC_OR_PARSE_ERROR'));
    assert.equal(badSim.preservedDryAdcRefRaw, 2500);
    assert.equal(badSim.preservedWetAdcRefRaw, 2500);
    assert.ok(badSim.calibrationRefDiagnostics.length > 0);

    // F-08: one-sided / wrong-typed calibration refs preserved verbatim with diagnostics
    const calEdge = byId.get('fld-cal-edge')!;
    assert.equal(calEdge.preservedDryAdcRefRaw, 3000);
    assert.equal(calEdge.preservedWetAdcRefRaw, 'bad-wet-ref');
    assert.ok(calEdge.calibrationRefDiagnostics.length > 0);
  });

  it('rejects non-strict UTC evaluatedAtUtc and balances malformed JSON / invalid root shape', () => {
    assert.throws(() =>
      buildMigrationDryRunReport(LEGACY_FIXTURE_PAYLOAD, {
        sourceKey: LEGACY_STORAGE_KEY,
        evaluatedAtUtc: '2026-12-26T06:00:00+05:30',
      })
    );

    const malformed = buildMigrationDryRunReport('{not json', {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(malformed.batch.status, 'FAILED');
    assert.equal(malformed.batch.summaryCounts.rootQuarantined, 1);
    assert.equal(malformed.reconciliationBalanced, true);
    assert.equal(malformed.quarantineRecords[0].reasonCode, 'MALFORMED_JSON');

    const badShape = buildMigrationDryRunReport('{"fields":"nope"}', {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(badShape.batch.status, 'FAILED');
    assert.equal(badShape.batch.summaryCounts.rootQuarantined, 1);
    assert.equal(badShape.reconciliationBalanced, true);
    assert.equal(badShape.quarantineRecords[0].reasonCode, 'INVALID_ROOT_SHAPE');

    // Malformed JSON and invalid root shape with attestations still quarantine those attestations.
    const orphanAtt = {
      'fld-any': {
        fieldId: 'fld-any',
        attestedRealWorld: true as const,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL' as const,
        note: 'Passed with broken root',
      },
    };
    const malformedWithAtt = buildMigrationDryRunReport('{not json', {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: orphanAtt,
    });
    assert.equal(malformedWithAtt.reconciliationBalanced, true);
    assert.equal(malformedWithAtt.attestationDispositions.length, 1);
    assert.equal(
      malformedWithAtt.attestationDispositions[0].status,
      'ORPHAN_NONEXISTENT_FIELD'
    );
    assert.ok(
      malformedWithAtt.quarantineRecords.some(
        (q) => q.reasonCode === 'ORPHAN_ATTESTATION'
      )
    );
  });

  it('preserves wrong-typed esp32Pin, lastUpdated, sensorStatus, and calibrationStatus without silent null coercion (F-01)', () => {
    const payload = JSON.stringify({
      fields: [
        {
          id: 'fld-bad-meta-a',
          name: 'Malformed Meta A',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 24,
          dataSource: 'Live ESP32 Pin',
          esp32Pin: 35,
          lastUpdated: 1700000000,
          sensorStatus: { nested: 'bad', code: 503 },
          calibrationStatus: true,
        },
        {
          id: 'fld-bad-meta-b',
          name: 'Malformed Meta B',
          areaValue: 2,
          areaUnit: 'Hectares',
          growthStage: 'Vegetative',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 28,
          dataSource: 'Live ESP32 Pin',
          esp32Pin: { pin: 'GPIO 34', board: 'ESP32-S3' },
          lastUpdated: { epoch: 1700000001, tz: 'IST' },
          sensorStatus: false,
          calibrationStatus: { status: 'CALIBRATED', unverified: true },
        },
      ],
    });

    const report = buildMigrationDryRunReport(payload, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });

    assert.equal(report.reconciliationBalanced, true);
    assert.deepEqual(report.reconciliationIssues, []);
    assert.equal(report.batch.summaryCounts.fieldsWithMalformedMetadata, 2);
    assert.equal(report.batch.summaryCounts.fieldsWithUnknownKeys, 0);

    const byId = new Map(report.classifiedFields.map((f) => [f.legacyFieldId, f]));
    const fieldA = byId.get('fld-bad-meta-a')!;
    const fieldB = byId.get('fld-bad-meta-b')!;

    assert.deepEqual(fieldA.preservedAgronomicData.unknownFieldKeys, {});
    assert.deepEqual(fieldB.preservedAgronomicData.unknownFieldKeys, {});

    const metaA = new Map(
      fieldA.preservedAgronomicData.malformedMetadata.map((m) => [m.field, m])
    );
    assert.deepEqual(metaA.get('esp32Pin')?.rawValue, 35);
    assert.deepEqual(metaA.get('lastUpdated')?.rawValue, 1700000000);
    assert.deepEqual(metaA.get('sensorStatus')?.rawValue, { nested: 'bad', code: 503 });
    assert.deepEqual(metaA.get('calibrationStatus')?.rawValue, true);
    assert.equal(fieldA.pinLabel, null);
    assert.equal(fieldA.legacyTimestampRaw, null);
    assert.equal(fieldA.legacySensorStatusRaw, null);
    assert.equal(fieldA.legacyCalibrationStatusRaw, null);

    const metaB = new Map(
      fieldB.preservedAgronomicData.malformedMetadata.map((m) => [m.field, m])
    );
    assert.deepEqual(metaB.get('esp32Pin')?.rawValue, { pin: 'GPIO 34', board: 'ESP32-S3' });
    assert.deepEqual(metaB.get('lastUpdated')?.rawValue, { epoch: 1700000001, tz: 'IST' });
    assert.deepEqual(metaB.get('sensorStatus')?.rawValue, false);
    assert.deepEqual(metaB.get('calibrationStatus')?.rawValue, {
      status: 'CALIBRATED',
      unverified: true,
    });

    for (const key of ['esp32Pin', 'lastUpdated', 'sensorStatus', 'calibrationStatus']) {
      for (const idx of [0, 1]) {
        const entry = report.propertyAccounting.find(
          (p) => p.path === `fields[${idx}].${key}`
        );
        assert.ok(entry, `Expected accounting entry for fields[${idx}].${key}`);
        assert.equal(entry.disposition, 'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC');
      }
    }
  });

  it('accounts for multiple unknown keys, malformed history entries, and ALL attestation dispositions (F-09)', () => {
    const payload = JSON.stringify({
      historyLog: [
        { event: 'ok', at: '2026-12-26T00:00:00.000Z' },
        null,
        42,
        'corrupt-history-entry',
      ],
      fields: [
        {
          id: 'fld-manual-ok',
          name: 'Valid Manual Field',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 30,
          dataSource: 'Manual Entry',
          history: { malformed: true, entries: [1, 2] },
          vendorMetaA: { nested: { depth: [1, { keep: true }] } },
          vendorMetaB: ['alpha', 2, null],
          vendorMetaC: false,
        },
        {
          id: 'fld-quarantined',
          name: 'Invalid Area Field',
          areaValue: -3,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-dup-att',
          name: 'Dup 1',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 20,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-dup-att',
          name: 'Dup 2',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 21,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-bad-att',
          name: 'Invalid Attestation Target',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-esp-att',
          name: 'Non-Manual Target',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Live ESP32 Pin',
        },
      ],
    });

    const attestations: Record<string, LegacyManualAttestation> = {
      'fld-manual-ok': {
        fieldId: 'fld-manual-ok',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_HANDHELD_METER',
        note: 'Valid attestation',
      },
      'fld-missing': {
        fieldId: 'fld-missing',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'No such field',
      },
      'fld-quarantined': {
        fieldId: 'fld-quarantined',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Targets quarantined field',
      },
      'fld-dup-att': {
        fieldId: 'fld-dup-att',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Targets duplicate field ID',
      },
      'fld-bad-att': {
        fieldId: 'WRONG-FIELD-ID',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Mismatched ID',
      },
      'fld-esp-att': {
        fieldId: 'fld-esp-att',
        attestedRealWorld: true,
        attestedByUserId: 'usr-owner-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Non-manual source',
      },
    };

    const report = buildMigrationDryRunReport(payload, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: attestations,
    });

    assert.equal(report.reconciliationBalanced, true);
    assert.deepEqual(report.reconciliationIssues, []);
    assert.deepEqual(report.schemaValidationErrors, []);

    // All quarantine IDs must be strictly unique.
    const qIds = report.quarantineRecords.map((q) => q.id);
    assert.equal(new Set(qIds).size, qIds.length);

    // Multiple unknown nested keys preserved verbatim.
    const manualField = report.classifiedFields.find(
      (f) => f.legacyFieldId === 'fld-manual-ok'
    )!;
    assert.deepEqual(manualField.preservedAgronomicData.unknownFieldKeys, {
      vendorMetaA: { nested: { depth: [1, { keep: true }] } },
      vendorMetaB: ['alpha', 2, null],
      vendorMetaC: false,
    });
    assert.ok(
      manualField.preservedAgronomicData.malformedMetadata.some(
        (m) =>
          m.field === 'history' &&
          JSON.stringify(m.rawValue) === JSON.stringify({ malformed: true, entries: [1, 2] })
      )
    );
    assert.equal(
      report.propertyAccounting.find((p) => p.path === 'fields[0].history')?.disposition,
      'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC'
    );

    // Malformed non-object historyLog entries explicitly diagnosed and preserved verbatim.
    assert.deepEqual(report.rootSections?.historyLog, [
      { event: 'ok', at: '2026-12-26T00:00:00.000Z' },
      null,
      42,
      'corrupt-history-entry',
    ]);
    assert.equal(
      report.propertyAccounting.find((p) => p.path === 'root.historyLog[0]')?.disposition,
      'PRESERVED'
    );
    for (const badIdx of [1, 2, 3]) {
      assert.equal(
        report.propertyAccounting.find((p) => p.path === `root.historyLog[${badIdx}]`)
          ?.disposition,
        'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC'
      );
    }

    // Every attestation has its exact expected disposition and quarantined attestations keep verbatim payload.
    const dispByKey = new Map(
      report.attestationDispositions.map((d) => [d.attestationKey, d])
    );
    assert.equal(dispByKey.get('fld-manual-ok')?.status, 'APPLIED');
    assert.equal(dispByKey.get('fld-manual-ok')?.quarantineRecordId, null);

    const expectedQuarantined: Array<[string, string, string]> = [
      ['fld-missing', 'ORPHAN_NONEXISTENT_FIELD', 'ORPHAN_ATTESTATION'],
      ['fld-quarantined', 'QUARANTINED_INVALID_FIELD', 'ATTESTATION_ON_QUARANTINED_FIELD'],
      ['fld-dup-att', 'QUARANTINED_DUPLICATE_FIELD', 'ATTESTATION_ON_DUPLICATE_FIELD'],
      ['fld-bad-att', 'QUARANTINED_INVALID_ATTESTATION', 'INVALID_ATTESTATION'],
      ['fld-esp-att', 'QUARANTINED_NON_MANUAL_SOURCE', 'UNUSED_ATTESTATION_NON_MANUAL_SOURCE'],
    ];
    for (const [key, expectedStatus, expectedReason] of expectedQuarantined) {
      const disp = dispByKey.get(key);
      assert.ok(disp, `Missing disposition for ${key}`);
      assert.equal(disp.status, expectedStatus);
      assert.ok(disp.quarantineRecordId);
      const qr = report.quarantineRecords.find((q) => q.id === disp.quarantineRecordId);
      assert.ok(qr, `Missing quarantine record for ${key}`);
      assert.equal(qr.reasonCode, expectedReason);
      assert.deepEqual(qr.rawPayload, attestations[key]);
    }
    assert.equal(report.batch.summaryCounts.orphanAttestations, 5);
    // Duplicate and quarantined fields must NEVER be classified / attached.
    assert.equal(
      report.classifiedFields.some((f) => f.legacyFieldId === 'fld-dup-att'),
      false
    );
    assert.equal(
      report.classifiedFields.some((f) => f.legacyFieldId === 'fld-quarantined'),
      false
    );
  });

  it('fails reconciliationBalanced on nested drops, malformed QuarantineRecords, unaccounted keys, incomplete field accounting, duplicate quarantine IDs, and invalid batches (F-09)', () => {
    const sourceObj = {
      farm: { name: 'Test Farm' },
      systemMode: 'manual',
      fields: [
        {
          id: 'fld-base',
          name: 'Base Plot',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
          customNested: { outer: { keepMe: 'critical-value', count: 3 } },
        },
        {
          id: 'fld-bad',
          name: 'Bad Plot',
          areaValue: 0,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const attestations: Record<string, LegacyManualAttestation> = {
      'fld-bad': {
        fieldId: 'fld-bad',
        attestedRealWorld: true,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'On quarantined field',
      },
    };
    const baseReport = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: attestations,
    });
    assert.equal(baseReport.reconciliationBalanced, true);

    const makeReconcileArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(baseReport.batch),
      rootSections: structuredClone(baseReport.rootSections),
      classifiedFields: structuredClone(baseReport.classifiedFields),
      classifiedFieldIndices: new Map([[0, structuredClone(baseReport.classifiedFields[0])]]),
      quarantineRecords: structuredClone(baseReport.quarantineRecords),
      propertyAccounting: structuredClone(baseReport.propertyAccounting),
      attestationsByFieldId: structuredClone(attestations),
      attestationDispositions: structuredClone(baseReport.attestationDispositions),
    });

    // Baseline passes.
    assert.equal(evaluateMigrationReconciliation(makeReconcileArgs()).balanced, true);

    // 1. Nested source property omitted during transformation.
    const nestedDrop = makeReconcileArgs();
    const nestedClone = nestedDrop.classifiedFieldIndices.get(0)!;
    nestedClone.preservedAgronomicData.unknownFieldKeys = {
      customNested: { outer: { count: 3 } },
    };
    const resNested = evaluateMigrationReconciliation(nestedDrop);
    assert.equal(resNested.balanced, false);
    assert.ok(resNested.issues.some((i) => i.includes('customNested')));

    // 2. Malformed QuarantineRecord (empty id + invalid timestamp).
    const badQr = makeReconcileArgs();
    badQr.quarantineRecords[0].id = '';
    badQr.quarantineRecords[0].quarantinedAtUtc = 'not-utc';
    const resBadQr = evaluateMigrationReconciliation(badQr);
    assert.equal(resBadQr.balanced, false);
    assert.ok(resBadQr.issues.some((i) => i.includes('QuarantineRecord')));

    // 3. Unaccounted root property.
    const missingRoot = makeReconcileArgs();
    missingRoot.propertyAccounting = missingRoot.propertyAccounting.filter(
      (p) => p.path !== 'root.systemMode'
    );
    const resMissingRoot = evaluateMigrationReconciliation(missingRoot);
    assert.equal(resMissingRoot.balanced, false);
    assert.ok(resMissingRoot.issues.some((i) => i.includes('root.systemMode')));

    // 4. Incomplete field property accounting.
    const missingFieldProp = makeReconcileArgs();
    missingFieldProp.propertyAccounting = missingFieldProp.propertyAccounting.filter(
      (p) => p.path !== 'fields[0].soilType'
    );
    const resMissingFieldProp = evaluateMigrationReconciliation(missingFieldProp);
    assert.equal(resMissingFieldProp.balanced, false);
    assert.ok(resMissingFieldProp.issues.some((i) => i.includes('fields[0].soilType')));

    // 5. Duplicate QuarantineRecord ID.
    const dupQr = makeReconcileArgs();
    dupQr.quarantineRecords[1].id = dupQr.quarantineRecords[0].id;
    const resDupQr = evaluateMigrationReconciliation(dupQr);
    assert.equal(resDupQr.balanced, false);
    assert.ok(resDupQr.issues.some((i) => i.includes('Duplicate QuarantineRecord id')));

    // 6. MigrationBatch schema failure (id === classificationRunHash).
    const badBatch = makeReconcileArgs();
    badBatch.batch.id = badBatch.batch.classificationRunHash;
    const resBadBatch = evaluateMigrationReconciliation(badBatch);
    assert.equal(resBadBatch.balanced, false);
    assert.ok(resBadBatch.issues.some((i) => i.includes('MigrationBatch schema validation failed')));

    // 7. Missing attestation disposition.
    const missingAttDisp = makeReconcileArgs();
    missingAttDisp.attestationDispositions = [];
    const resMissingAtt = evaluateMigrationReconciliation(missingAttDisp);
    assert.equal(resMissingAtt.balanced, false);
    assert.ok(resMissingAtt.issues.some((i) => i.includes('no recorded disposition')));

    // 8. Altered quarantined attestation rawPayload.
    const alteredAttQr = makeReconcileArgs();
    const attDisp = alteredAttQr.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-bad'
    )!;
    const attQr = alteredAttQr.quarantineRecords.find(
      (q) => q.id === attDisp.quarantineRecordId
    )!;
    attQr.rawPayload = { tampered: true };
    const resAlteredAtt = evaluateMigrationReconciliation(alteredAttQr);
    assert.equal(resAlteredAtt.balanced, false);
    assert.ok(resAlteredAtt.issues.some((i) => i.includes('rawPayload does not match')));
  });

  it('rejects duplicate/extra attestation dispositions and reused quarantine IDs (F-09A)', () => {
    const sourceObj = {
      fields: [
        {
          id: 'fld-q1',
          name: 'Invalid Area 1',
          areaValue: -1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-q2',
          name: 'Invalid Area 2',
          areaValue: -2,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 26,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const attestations: Record<string, LegacyManualAttestation> = {
      'fld-q1': {
        fieldId: 'fld-q1',
        attestedRealWorld: true,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'First quarantined field',
      },
      'fld-q2': {
        fieldId: 'fld-q2',
        attestedRealWorld: true,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Second quarantined field',
      },
    };
    const base = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: attestations,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map<number, (typeof base.classifiedFields)[number]>(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationsByFieldId: structuredClone(attestations),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // 1. Duplicate identical attestationDisposition.
    const dupIdentical = makeArgs();
    dupIdentical.attestationDispositions.push(
      structuredClone(dupIdentical.attestationDispositions[0])
    );
    const resDupIdentical = evaluateMigrationReconciliation(dupIdentical);
    assert.equal(resDupIdentical.balanced, false);
    assert.ok(
      resDupIdentical.issues.some((i) =>
        i.includes('Duplicate attestationDisposition for key')
      )
    );

    // 2. Duplicate conflicting attestationDisposition.
    const dupConflict = makeArgs();
    dupConflict.attestationDispositions.push({
      ...structuredClone(dupConflict.attestationDispositions[0]),
      status: 'APPLIED',
      quarantineRecordId: null,
    });
    const resDupConflict = evaluateMigrationReconciliation(dupConflict);
    assert.equal(resDupConflict.balanced, false);
    assert.ok(
      resDupConflict.issues.some((i) => i.includes('conflicting statuses'))
    );

    // 3. Extra attestationDisposition with no source attestation.
    const extraDisp = makeArgs();
    extraDisp.attestationDispositions.push({
      attestationKey: 'fld-ghost',
      fieldId: 'fld-ghost',
      status: 'ORPHAN_NONEXISTENT_FIELD',
      quarantineRecordId: null,
      detail: 'Injected ghost disposition',
    });
    const resExtra = evaluateMigrationReconciliation(extraDisp);
    assert.equal(resExtra.balanced, false);
    assert.ok(
      resExtra.issues.some((i) =>
        i.includes('Extra attestationDisposition "fld-ghost"')
      )
    );

    // 4. Reused quarantineRecordId across two non-applied attestations.
    const reusedQr = makeArgs();
    const firstQId = reusedQr.attestationDispositions[0].quarantineRecordId;
    reusedQr.attestationDispositions[1].quarantineRecordId = firstQId;
    const resReused = evaluateMigrationReconciliation(reusedQr);
    assert.equal(resReused.balanced, false);
    assert.ok(
      resReused.issues.some((i) => i.includes('reuses QuarantineRecord id'))
    );
  });

  it('rejects duplicate identical and conflicting propertyAccounting paths (F-09B)', () => {
    const sourceObj = {
      systemMode: 'manual',
      fields: [
        {
          id: 'fld-ok',
          name: 'OK Field',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const base = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map([[0, structuredClone(base.classifiedFields[0])]]),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // Duplicate identical path.
    const dupSame = makeArgs();
    dupSame.propertyAccounting.push(structuredClone(dupSame.propertyAccounting[0]));
    const resDupSame = evaluateMigrationReconciliation(dupSame);
    assert.equal(resDupSame.balanced, false);
    assert.ok(
      resDupSame.issues.some((i) => i.includes('Duplicate propertyAccounting path'))
    );

    // Duplicate conflicting path.
    const dupConflicting = makeArgs();
    const target = dupConflicting.propertyAccounting.find(
      (p) => p.path === 'root.systemMode'
    )!;
    dupConflicting.propertyAccounting.push({
      ...structuredClone(target),
      disposition: 'QUARANTINED',
    });
    const resDupConflicting = evaluateMigrationReconciliation(dupConflicting);
    assert.equal(resDupConflicting.balanced, false);
    assert.ok(
      resDupConflicting.issues.some((i) =>
        i.includes('with conflicting dispositions')
      )
    );
  });

  it('verifies root quarantine rawPayload for unrecognized keys, malformed sections, and invalid/malformed roots (F-09C)', () => {
    const sourceObj = {
      farm: 'not-an-object',
      systemMode: 'autonomous-illegal',
      unrecognizedVendorBlob: { keep: [1, 2, { deep: 'secret' }] },
      fields: [],
    };
    const base = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map<number, (typeof base.classifiedFields)[number]>(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // 1. Altered unrecognized root key rawPayload.
    const alteredUnknown = makeArgs();
    const unknownQr = alteredUnknown.quarantineRecords.find(
      (q) => q.reasonCode === 'UNRECOGNIZED_ROOT_KEY'
    )!;
    unknownQr.rawPayload = { keep: [1, 2, { deep: 'TAMPERED' }] };
    const resUnknown = evaluateMigrationReconciliation(alteredUnknown);
    assert.equal(resUnknown.balanced, false);
    assert.ok(
      resUnknown.issues.some((i) =>
        i.includes('Quarantined root property root.unrecognizedVendorBlob rawPayload does not match')
      )
    );

    // 2. Missing unrecognized root key QuarantineRecord.
    const missingUnknown = makeArgs();
    missingUnknown.quarantineRecords = missingUnknown.quarantineRecords.filter(
      (q) => q.reasonCode !== 'UNRECOGNIZED_ROOT_KEY'
    );
    const resMissingUnknown = evaluateMigrationReconciliation(missingUnknown);
    assert.equal(resMissingUnknown.balanced, false);
    assert.ok(
      resMissingUnknown.issues.some((i) =>
        i.includes('Missing UNRECOGNIZED_ROOT_KEY QuarantineRecord for root.unrecognizedVendorBlob')
      )
    );

    // 3. Altered malformed farm section rawPayload.
    const alteredFarm = makeArgs();
    const farmQr = alteredFarm.quarantineRecords.find(
      (q) => q.reasonCode === 'MALFORMED_FARM_SECTION'
    )!;
    farmQr.rawPayload = 'substituted-farm';
    const resFarm = evaluateMigrationReconciliation(alteredFarm);
    assert.equal(resFarm.balanced, false);
    assert.ok(
      resFarm.issues.some((i) =>
        i.includes('Quarantined malformed root section root.farm rawPayload does not match')
      )
    );

    // 4. Altered malformed systemMode rawPayload.
    const alteredMode = makeArgs();
    const modeQr = alteredMode.quarantineRecords.find(
      (q) => q.reasonCode === 'INVALID_SYSTEM_MODE'
    )!;
    modeQr.rawPayload = 'other-mode';
    const resMode = evaluateMigrationReconciliation(alteredMode);
    assert.equal(resMode.balanced, false);
    assert.ok(
      resMode.issues.some((i) =>
        i.includes('Quarantined malformed root section root.systemMode rawPayload does not match')
      )
    );

    // 5. MALFORMED_JSON rawPayload altered relative to rawJson.
    const rawBad = '{broken json';
    const badJsonReport = buildMigrationDryRunReport(rawBad, {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(badJsonReport.reconciliationBalanced, true);
    const tamperedJsonQrs = structuredClone(badJsonReport.quarantineRecords);
    tamperedJsonQrs[0].rawPayload = '{substituted json';
    const resBadJson = evaluateMigrationReconciliation({
      parsedRoot: null,
      rawJson: rawBad,
      batch: structuredClone(badJsonReport.batch),
      rootSections: null,
      classifiedFields: [],
      classifiedFieldIndices: new Map(),
      quarantineRecords: tamperedJsonQrs,
      propertyAccounting: structuredClone(badJsonReport.propertyAccounting),
      attestationDispositions: [],
    });
    assert.equal(resBadJson.balanced, false);
    assert.ok(
      resBadJson.issues.some((i) =>
        i.includes('MALFORMED_JSON root QuarantineRecord rawPayload does not match')
      )
    );

    // 6. INVALID_ROOT_SHAPE rawPayload altered relative to parsedRoot.
    const invalidShape = [1, 'two', { three: 3 }];
    const badShapeReport = buildMigrationDryRunReport(JSON.stringify(invalidShape), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(badShapeReport.reconciliationBalanced, true);
    const tamperedShapeQrs = structuredClone(badShapeReport.quarantineRecords);
    tamperedShapeQrs[0].rawPayload = [1, 'two', { three: 999 }];
    const resBadShape = evaluateMigrationReconciliation({
      parsedRoot: structuredClone(invalidShape),
      batch: structuredClone(badShapeReport.batch),
      rootSections: null,
      classifiedFields: [],
      classifiedFieldIndices: new Map(),
      quarantineRecords: tamperedShapeQrs,
      propertyAccounting: structuredClone(badShapeReport.propertyAccounting),
      attestationDispositions: [],
    });
    assert.equal(resBadShape.balanced, false);
    assert.ok(
      resBadShape.issues.some((i) =>
        i.includes('INVALID_ROOT_SHAPE root QuarantineRecord rawPayload does not match')
      )
    );
  });

  it('verifies quarantined field rawPayload per exact occurrence (incl. duplicate IDs with distinct payloads) and subkey accounting (F-09D, F-09E)', () => {
    const sourceObj = {
      fields: [
        {
          id: 'fld-dup',
          name: 'First Dup',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 18,
          dataSource: 'Manual Entry',
          dupMarker: 'occurrence-zero',
        },
        {
          id: 'fld-dup',
          name: 'Second Dup',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Vegetative',
          irrigationMethod: 'Sprinkler',
          soilType: 'Sandy',
          moisture: 32,
          dataSource: 'Manual Entry',
          dupMarker: 'occurrence-one',
        },
        {
          id: 'fld-bad-area',
          name: 'Bad Area',
          areaValue: -5,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
          vendorNested: { keep: 'nested-value' },
        },
      ],
    };
    const base = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map<number, (typeof base.classifiedFields)[number]>(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // F-09D: Swapping duplicate field occurrence payloads (#0 vs #1) must fail.
    const swappedDup = makeArgs();
    const q0 = swappedDup.quarantineRecords.find(
      (q) => q.rawRecordKey === 'field-duplicate:0:fld-dup'
    )!;
    const q1 = swappedDup.quarantineRecords.find(
      (q) => q.rawRecordKey === 'field-duplicate:1:fld-dup'
    )!;
    const tmpPayload = q0.rawPayload;
    q0.rawPayload = q1.rawPayload;
    q1.rawPayload = tmpPayload;
    const resSwapped = evaluateMigrationReconciliation(swappedDup);
    assert.equal(resSwapped.balanced, false);
    assert.ok(
      resSwapped.issues.some((i) =>
        i.includes('fields[0] ("field-duplicate:0:fld-dup") rawPayload does not match')
      )
    );
    assert.ok(
      resSwapped.issues.some((i) =>
        i.includes('fields[1] ("field-duplicate:1:fld-dup") rawPayload does not match')
      )
    );

    // F-09D: Altered single quarantined field rawPayload must fail.
    const alteredField = makeArgs();
    const qBad = alteredField.quarantineRecords.find(
      (q) => q.rawRecordKey === 'field:2:fld-bad-area'
    )!;
    qBad.rawPayload = { ...(qBad.rawPayload as Record<string, unknown>), areaValue: 5 };
    const resAlteredField = evaluateMigrationReconciliation(alteredField);
    assert.equal(resAlteredField.balanced, false);
    assert.ok(
      resAlteredField.issues.some((i) =>
        i.includes('fields[2] ("field:2:fld-bad-area") rawPayload does not match')
      )
    );

    // F-09D: Missing quarantined field QuarantineRecord must fail.
    const missingFieldQr = makeArgs();
    missingFieldQr.quarantineRecords = missingFieldQr.quarantineRecords.filter(
      (q) => q.rawRecordKey !== 'field:2:fld-bad-area'
    );
    const resMissingFieldQr = evaluateMigrationReconciliation(missingFieldQr);
    assert.equal(resMissingFieldQr.balanced, false);
    assert.ok(
      resMissingFieldQr.issues.some((i) =>
        i.includes('Missing QuarantineRecord for quarantined field occurrence fields[2]')
      )
    );

    // F-09E: Removing one known subkey from quarantined field accounting must fail.
    const missingKnownSubkey = makeArgs();
    missingKnownSubkey.propertyAccounting = missingKnownSubkey.propertyAccounting.filter(
      (p) => p.path !== 'fields[2].moisture'
    );
    const resMissingKnown = evaluateMigrationReconciliation(missingKnownSubkey);
    assert.equal(resMissingKnown.balanced, false);
    assert.ok(
      resMissingKnown.issues.some((i) =>
        i.includes('Missing property disposition for quarantined field property fields[2].moisture')
      )
    );

    // F-09E: Removing one unknown subkey from quarantined field accounting must fail.
    const missingUnknownSubkey = makeArgs();
    missingUnknownSubkey.propertyAccounting = missingUnknownSubkey.propertyAccounting.filter(
      (p) => p.path !== 'fields[2].vendorNested'
    );
    const resMissingUnknownSub = evaluateMigrationReconciliation(missingUnknownSubkey);
    assert.equal(resMissingUnknownSub.balanced, false);
    assert.ok(
      resMissingUnknownSub.issues.some((i) =>
        i.includes('Missing property disposition for quarantined field property fields[2].vendorNested')
      )
    );

    // F-09E: Non-QUARANTINED disposition on quarantined field subkey must fail.
    const wrongSubkeyDisp = makeArgs();
    const targetSub = wrongSubkeyDisp.propertyAccounting.find(
      (p) => p.path === 'fields[2].vendorNested'
    )!;
    targetSub.disposition = 'PRESERVED';
    const resWrongSub = evaluateMigrationReconciliation(wrongSubkeyDisp);
    assert.equal(resWrongSub.balanced, false);
    assert.ok(
      resWrongSub.issues.some((i) =>
        i.includes('Quarantined field property fields[2].vendorNested must have disposition QUARANTINED')
      )
    );
  });

  it('enforces exact parity, ordering, bounds, uniqueness, and duplicate-ID exclusion between classifiedFields and classifiedFieldIndices (F-09F)', () => {
    const sourceObj = {
      fields: [
        {
          id: 'fld-a',
          name: 'Field A',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 20,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-b',
          name: 'Field B',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Vegetative',
          irrigationMethod: 'Drip',
          soilType: 'Sandy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-d',
          name: 'Dup 1',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 22,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-d',
          name: 'Dup 2',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 23,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const base = buildMigrationDryRunReport(JSON.stringify(sourceObj), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
    });
    assert.equal(base.reconciliationBalanced, true);
    assert.equal(base.classifiedFields.length, 2);

    const makeArgs = () => ({
      parsedRoot: structuredClone(sourceObj),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map([
        [0, structuredClone(base.classifiedFields[0])],
        [1, structuredClone(base.classifiedFields[1])],
      ]),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // 1. Empty classifiedFields.
    const emptyArr = makeArgs();
    emptyArr.classifiedFields = [];
    const resEmpty = evaluateMigrationReconciliation(emptyArr);
    assert.equal(resEmpty.balanced, false);
    assert.ok(
      resEmpty.issues.some((i) => i.includes('classifiedFields.length (0)'))
    );

    // 2. Reordered classifiedFields relative to ascending source indices.
    const reordered = makeArgs();
    reordered.classifiedFields = [
      reordered.classifiedFields[1],
      reordered.classifiedFields[0],
    ];
    const resReordered = evaluateMigrationReconciliation(reordered);
    assert.equal(resReordered.balanced, false);
    assert.ok(
      resReordered.issues.some((i) =>
        i.includes('classifiedFields[0] does not match classifiedFieldIndices entry for source index 0')
      )
    );

    // 3. Extra entry in classifiedFields.
    const extraEntry = makeArgs();
    extraEntry.classifiedFields.push(structuredClone(extraEntry.classifiedFields[0]));
    const resExtra = evaluateMigrationReconciliation(extraEntry);
    assert.equal(resExtra.balanced, false);
    assert.ok(
      resExtra.issues.some((i) => i.includes('classifiedFields.length (3)'))
    );

    // 4. Out-of-range index in classifiedFieldIndices.
    const badIndex = makeArgs();
    badIndex.classifiedFieldIndices.set(99, structuredClone(base.classifiedFields[0]));
    const resBadIndex = evaluateMigrationReconciliation(badIndex);
    assert.equal(resBadIndex.balanced, false);
    assert.ok(
      resBadIndex.issues.some((i) => i.includes('out-of-range or non-integer source index: 99'))
    );

    // 5. Duplicate legacyFieldId inside classifiedFieldIndices.
    const dupLegacyId = makeArgs();
    dupLegacyId.classifiedFieldIndices.set(1, {
      ...structuredClone(base.classifiedFields[1]),
      legacyFieldId: 'fld-a',
    });
    dupLegacyId.classifiedFields[1] = structuredClone(
      dupLegacyId.classifiedFieldIndices.get(1)!
    );
    const resDupLegacy = evaluateMigrationReconciliation(dupLegacyId);
    assert.equal(resDupLegacy.balanced, false);
    assert.ok(
      resDupLegacy.issues.some((i) =>
        i.includes('Duplicate legacyFieldId "fld-a" appears in classifiedFieldIndices')
      )
    );

    // 6. Duplicate source field ID improperly placed in classifiedFieldIndices.
    const dupInClassified = makeArgs();
    const fakeDupRec = {
      ...structuredClone(base.classifiedFields[0]),
      legacyFieldId: 'fld-d',
    };
    dupInClassified.classifiedFieldIndices.set(2, fakeDupRec);
    dupInClassified.classifiedFields.push(structuredClone(fakeDupRec));
    const resDupInClassified = evaluateMigrationReconciliation(dupInClassified);
    assert.equal(resDupInClassified.balanced, false);
    assert.ok(
      resDupInClassified.issues.some((i) =>
        i.includes('Duplicate field ID "fld-d" at fields[2] must be quarantined, not classified')
      )
    );
  });

  it('prevents rawRecordKey namespace collisions across attestation.*, root.*, fields[0], and #index field IDs (Prompt 04J Defect A)', () => {
    const mkInvalidField = (id: string) => ({
      id,
      name: `Field ${id}`,
      areaValue: -1,
      areaUnit: 'Acres',
      growthStage: 'Initial',
      irrigationMethod: 'Drip',
      soilType: 'Loamy',
      moisture: 25,
      dataSource: 'Manual Entry',
    });
    const mkValidField = (id: string) => ({
      ...mkInvalidField(id),
      areaValue: 2,
    });

    // 1. All required literal field IDs (invalid & valid) reconcile cleanly without false failures.
    for (const id of [
      'attestation.example',
      'attestation.field-001',
      'attestation.',
      'attestation:colon',
      'root.extra',
      'root.farm',
      'fields[0]',
      'fld-dup#0',
    ]) {
      const invalidRep = buildMigrationDryRunReport(
        JSON.stringify({ fields: [mkInvalidField(id)] }),
        { sourceKey: LEGACY_STORAGE_KEY, evaluatedAtUtc: T0 }
      );
      assert.equal(
        invalidRep.reconciliationBalanced,
        true,
        `Invalid field "${id}" should reconcile cleanly: ${invalidRep.reconciliationIssues.join('; ')}`
      );
      assert.equal(invalidRep.quarantineRecords.length, 1);
      assert.equal(
        invalidRep.quarantineRecords[0].rawRecordKey,
        buildFieldQuarantineKey(0, id)
      );
      assert.equal(invalidRep.quarantineRecords[0].reasonCode, 'INVALID_AREA_VALUE');
      assert.deepEqual(invalidRep.quarantineRecords[0].rawPayload, mkInvalidField(id));

      const validRep = buildMigrationDryRunReport(
        JSON.stringify({ fields: [mkValidField(id)] }),
        { sourceKey: LEGACY_STORAGE_KEY, evaluatedAtUtc: T0 }
      );
      assert.equal(validRep.reconciliationBalanced, true);
      assert.equal(validRep.classifiedFields.length, 1);
      assert.equal(validRep.classifiedFields[0].legacyFieldId, id);
    }

    // 2. Duplicate attestation.dup field IDs reconcile cleanly with distinct occurrence keys.
    const dupAttIdRep = buildMigrationDryRunReport(
      JSON.stringify({
        fields: [mkValidField('attestation.dup'), mkValidField('attestation.dup')],
      }),
      { sourceKey: LEGACY_STORAGE_KEY, evaluatedAtUtc: T0 }
    );
    assert.equal(dupAttIdRep.reconciliationBalanced, true);
    assert.deepEqual(
      dupAttIdRep.quarantineRecords.map((q) => q.rawRecordKey),
      [
        buildDuplicateFieldQuarantineKey(0, 'attestation.dup'),
        buildDuplicateFieldQuarantineKey(1, 'attestation.dup'),
      ]
    );
    assert.ok(
      dupAttIdRep.quarantineRecords.every((q) => q.reasonCode === 'DUPLICATE_FIELD_ID')
    );

    // 3. Combined overlap scenario:
    //    - orphan attestation "example" vs field "attestation.example" & "attestation:example"
    //    - unknown root key "extra" vs field "root.extra"
    //    - malformed root section "farm" vs field "root.farm"
    //    - missing-ID field at fields[0] vs literal field id "fields[0]"
    //    - duplicate "fld-dup" occurrences vs literal field id "fld-dup#0"
    const overlapPayload = {
      farm: 'bad-farm',
      extra: { rootSecret: true },
      fields: [
        {
          name: 'Missing ID field',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 20,
          dataSource: 'Manual Entry',
        },
        mkInvalidField('fields[0]'),
        mkInvalidField('attestation.example'),
        mkInvalidField('attestation:example'),
        mkInvalidField('root.extra'),
        mkInvalidField('root.farm'),
        mkValidField('fld-dup'),
        mkValidField('fld-dup'),
        mkInvalidField('fld-dup#0'),
      ],
    };
    const overlapAttestations: Record<string, LegacyManualAttestation> = {
      example: {
        fieldId: 'example',
        attestedRealWorld: true,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Orphan overlapping attestation.* and attestation:* field IDs',
      },
    };
    const overlapRep = buildMigrationDryRunReport(JSON.stringify(overlapPayload), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: overlapAttestations,
    });
    assert.equal(
      overlapRep.reconciliationBalanced,
      true,
      `Combined overlap payload failed: ${overlapRep.reconciliationIssues.join('; ')}`
    );
    assert.deepEqual(overlapRep.reconciliationIssues, []);
    const allKeys = overlapRep.quarantineRecords.map((q) => q.rawRecordKey);
    assert.equal(
      new Set(allKeys).size,
      allKeys.length,
      'Every quarantine category must produce a strictly unique rawRecordKey'
    );
    assert.ok(allKeys.includes(buildMalformedRootSectionQuarantineKey('farm')));
    assert.ok(allKeys.includes(buildUnrecognizedRootKeyQuarantineKey('extra')));
    assert.ok(allKeys.includes(buildUnidentifiedFieldQuarantineKey(0)));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(1, 'fields[0]')));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(2, 'attestation.example')));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(3, 'attestation:example')));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(4, 'root.extra')));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(5, 'root.farm')));
    assert.ok(allKeys.includes(buildDuplicateFieldQuarantineKey(6, 'fld-dup')));
    assert.ok(allKeys.includes(buildDuplicateFieldQuarantineKey(7, 'fld-dup')));
    assert.ok(allKeys.includes(buildFieldQuarantineKey(8, 'fld-dup#0')));
    assert.ok(allKeys.includes(buildAttestationQuarantineKey('example')));

    // 4. Invalid root key uses root-invalid:<sourceKey> and never collides with valid field IDs.
    const invalidRootRep = buildMigrationDryRunReport('{not-json', {
      sourceKey: 'arvum_v2_state',
      evaluatedAtUtc: T0,
    });
    assert.equal(invalidRootRep.reconciliationBalanced, true);
    assert.equal(
      invalidRootRep.quarantineRecords[0].rawRecordKey,
      buildInvalidRootQuarantineKey('arvum_v2_state')
    );

    // 5. Unnamespaced rawRecordKey fails reconciliation.
    const badPrefix = structuredClone(invalidRootRep.quarantineRecords);
    badPrefix[0].rawRecordKey = 'arvum_v2_state';
    const badPrefixRes = evaluateMigrationReconciliation({
      parsedRoot: null,
      rawJson: '{not-json',
      batch: structuredClone(invalidRootRep.batch),
      rootSections: null,
      classifiedFields: [],
      classifiedFieldIndices: new Map(),
      quarantineRecords: badPrefix,
      propertyAccounting: structuredClone(invalidRootRep.propertyAccounting),
      attestationDispositions: [],
    });
    assert.equal(badPrefixRes.balanced, false);
    assert.ok(
      badPrefixRes.issues.some((i) => i.includes('unnamespaced or unrecognized rawRecordKey'))
    );
  });

  it('rejects cross-kind attestation quarantine hijacking even with identical rawPayload (Prompt 04J Defect B)', () => {
    const sharedPayload = {
      fieldId: 'fld-target',
      attestedRealWorld: true as const,
      attestedByUserId: 'usr-01',
      collectionMethod: 'MANUAL_ENTRY_VISUAL' as const,
      note: 'Identical payload across field, root, and attestation records',
    };

    // Valid baseline: quarantined field + unknown root + two quarantined attestations.
    const src = {
      extraRoot: structuredClone(sharedPayload),
      fields: [
        {
          id: 'fld-valid',
          name: 'Valid Manual Field',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        sharedPayload, // invalid field (missing id/name/area etc.) with identical rawPayload
      ],
    };
    const atts: Record<string, LegacyManualAttestation> = {
      'fld-valid': {
        fieldId: 'fld-valid',
        attestedRealWorld: true,
        attestedByUserId: 'usr-01',
        collectionMethod: 'MANUAL_ENTRY_VISUAL',
        note: 'Valid applied attestation',
      },
      'fld-target': structuredClone(sharedPayload),
      'fld-other': structuredClone(sharedPayload),
    };
    const base = buildMigrationDryRunReport(JSON.stringify(src), {
      sourceKey: LEGACY_STORAGE_KEY,
      evaluatedAtUtc: T0,
      attestationsByFieldId: atts,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(src),
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map([[0, structuredClone(base.classifiedFields[0])]]),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationsByFieldId: structuredClone(atts),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    const fieldQrId = base.quarantineRecords.find(
      (q) => q.rawRecordKey === buildUnidentifiedFieldQuarantineKey(1)
    )!.id;
    const rootQrId = base.quarantineRecords.find(
      (q) => q.rawRecordKey === buildUnrecognizedRootKeyQuarantineKey('extraRoot')
    )!.id;
    const otherAttQrId = base.quarantineRecords.find(
      (q) => q.rawRecordKey === buildAttestationQuarantineKey('fld-other')
    )!.id;

    // 1. Prompt 04I attack: non-applied attestation links to field QuarantineRecord with identical payload.
    const hijackField = makeArgs();
    hijackField.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-target'
    )!.quarantineRecordId = fieldQrId;
    const resHijackField = evaluateMigrationReconciliation(hijackField);
    assert.equal(resHijackField.balanced, false);
    assert.ok(
      resHijackField.issues.some((i) => i.includes('wrong quarantine category/key'))
    );
    assert.ok(
      resHijackField.issues.some((i) => i.includes('non-attestation reasonCode'))
    );

    // 2. Non-applied attestation links to root QuarantineRecord with identical payload.
    const hijackRoot = makeArgs();
    hijackRoot.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-target'
    )!.quarantineRecordId = rootQrId;
    const resHijackRoot = evaluateMigrationReconciliation(hijackRoot);
    assert.equal(resHijackRoot.balanced, false);
    assert.ok(
      resHijackRoot.issues.some((i) => i.includes('wrong quarantine category/key'))
    );

    // 3. Non-applied attestation links to an unrelated attestation's QuarantineRecord (even before reuse check).
    const hijackOtherAtt = makeArgs();
    const targetDisp = hijackOtherAtt.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-target'
    )!;
    const otherDisp = hijackOtherAtt.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-other'
    )!;
    // Swap their linked QR IDs so neither is reused, yet both cross-link!
    const tmpId = targetDisp.quarantineRecordId;
    targetDisp.quarantineRecordId = otherAttQrId;
    otherDisp.quarantineRecordId = tmpId;
    const resSwappedAtt = evaluateMigrationReconciliation(hijackOtherAtt);
    assert.equal(resSwappedAtt.balanced, false);
    assert.ok(
      resSwappedAtt.issues.some((i) =>
        i.includes('Non-applied attestation "fld-target" links to wrong quarantine category/key')
      )
    );
    assert.ok(
      resSwappedAtt.issues.some((i) =>
        i.includes('Non-applied attestation "fld-other" links to wrong quarantine category/key')
      )
    );

    // 4. Non-applied attestation whose QR has mismatched reasonCode must fail.
    const badReason = makeArgs();
    const targetQr = badReason.quarantineRecords.find(
      (q) => q.rawRecordKey === buildAttestationQuarantineKey('fld-target')
    )!;
    targetQr.reasonCode = 'UNUSED_ATTESTATION_NON_MANUAL_SOURCE';
    const resBadReason = evaluateMigrationReconciliation(badReason);
    assert.equal(resBadReason.balanced, false);
    assert.ok(
      resBadReason.issues.some((i) => i.includes('mismatched reasonCode'))
    );

    // 5. APPLIED attestation carrying a non-null quarantineRecordId must fail.
    const appliedWithQr = makeArgs();
    appliedWithQr.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-valid'
    )!.quarantineRecordId = fieldQrId;
    const resAppliedWithQr = evaluateMigrationReconciliation(appliedWithQr);
    assert.equal(resAppliedWithQr.balanced, false);
    assert.ok(
      resAppliedWithQr.issues.some((i) =>
        i.includes('Applied attestation "fld-valid" must not link to a QuarantineRecord')
      )
    );

    // 6. Field QuarantineRecord spoofed with an attestation reasonCode must fail.
    const spoofedFieldReason = makeArgs();
    spoofedFieldReason.quarantineRecords.find(
      (q) => q.rawRecordKey === buildUnidentifiedFieldQuarantineKey(1)
    )!.reasonCode = 'ORPHAN_ATTESTATION';
    const resSpoofedField = evaluateMigrationReconciliation(spoofedFieldReason);
    assert.equal(resSpoofedField.balanced, false);
    assert.ok(
      resSpoofedField.issues.some((i) => i.includes('invalid non-field reasonCode'))
    );
  });

  it('independently verifies exact field quarantine reasonCode including non-duplicate, missing-ID, non-object, and duplicate records (Prompt 04L Finding A)', () => {
    const raw = {
      fields: [
        {
          id: 'fld-bad-area',
          name: 'Bad Area',
          areaValue: -5,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          name: 'No ID',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        'not-an-object',
        {
          id: 'fld-dup',
          name: 'Dup 0',
          areaValue: 1,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 20,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-dup',
          name: 'Dup 1',
          areaValue: 2,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 30,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const rawJson = JSON.stringify(raw);
    const base = buildMigrationDryRunReport(rawJson, {
      sourceKey: 'arvum_v2_state',
      evaluatedAtUtc: T0,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeArgs = () => ({
      parsedRoot: structuredClone(raw),
      rawJson,
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: new Map(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // 1. Legitimate report passes verbatim.
    assert.equal(evaluateMigrationReconciliation(makeArgs()).balanced, true);

    // 2. Non-duplicate field reason changed to another otherwise-valid field reason fails.
    const driftField = makeArgs();
    driftField.quarantineRecords.find(
      (q) => q.rawRecordKey === buildFieldQuarantineKey(0, 'fld-bad-area')
    )!.reasonCode = 'MISSING_FIELD_ID';
    const resDriftField = evaluateMigrationReconciliation(driftField);
    assert.equal(resDriftField.balanced, false);
    assert.ok(
      resDriftField.issues.some((i) =>
        i.includes('mismatched reasonCode "MISSING_FIELD_ID" (expected "INVALID_AREA_VALUE")')
      )
    );

    // 3. Non-duplicate field reason changed to root reason fails.
    const rootReason = makeArgs();
    rootReason.quarantineRecords.find(
      (q) => q.rawRecordKey === buildFieldQuarantineKey(0, 'fld-bad-area')
    )!.reasonCode = 'UNRECOGNIZED_ROOT_KEY';
    const resRootReason = evaluateMigrationReconciliation(rootReason);
    assert.equal(resRootReason.balanced, false);
    assert.ok(
      resRootReason.issues.some((i) => i.includes('invalid non-field reasonCode'))
    );
    assert.ok(
      resRootReason.issues.some((i) => i.includes('mismatched reasonCode'))
    );

    // 4. Non-duplicate field reason changed to attestation reason fails.
    const attReason = makeArgs();
    attReason.quarantineRecords.find(
      (q) => q.rawRecordKey === buildFieldQuarantineKey(0, 'fld-bad-area')
    )!.reasonCode = 'ORPHAN_ATTESTATION';
    const resAttReason = evaluateMigrationReconciliation(attReason);
    assert.equal(resAttReason.balanced, false);
    assert.ok(
      resAttReason.issues.some((i) => i.includes('invalid non-field reasonCode'))
    );

    // 5. Duplicate-field reason changed away from DUPLICATE_FIELD_ID fails.
    const dupDrift = makeArgs();
    dupDrift.quarantineRecords.find(
      (q) => q.rawRecordKey === buildDuplicateFieldQuarantineKey(3, 'fld-dup')
    )!.reasonCode = 'INVALID_AREA_VALUE';
    const resDupDrift = evaluateMigrationReconciliation(dupDrift);
    assert.equal(resDupDrift.balanced, false);
    assert.ok(
      resDupDrift.issues.some((i) => i.includes('must have reasonCode DUPLICATE_FIELD_ID'))
    );

    // 6. Missing-ID record reason changed fails.
    const missingIdDrift = makeArgs();
    missingIdDrift.quarantineRecords.find(
      (q) => q.rawRecordKey === buildUnidentifiedFieldQuarantineKey(1)
    )!.reasonCode = 'INVALID_FIELD_OBJECT';
    const resMissingIdDrift = evaluateMigrationReconciliation(missingIdDrift);
    assert.equal(resMissingIdDrift.balanced, false);
    assert.ok(
      resMissingIdDrift.issues.some((i) =>
        i.includes('mismatched reasonCode "INVALID_FIELD_OBJECT" (expected "MISSING_FIELD_ID")')
      )
    );

    // 7. Non-object field record reason changed fails.
    const nonObjDrift = makeArgs();
    nonObjDrift.quarantineRecords.find(
      (q) => q.rawRecordKey === buildUnidentifiedFieldQuarantineKey(2)
    )!.reasonCode = 'MISSING_FIELD_ID';
    const resNonObjDrift = evaluateMigrationReconciliation(nonObjDrift);
    assert.equal(resNonObjDrift.balanced, false);
    assert.ok(
      resNonObjDrift.issues.some((i) =>
        i.includes('mismatched reasonCode "MISSING_FIELD_ID" (expected "INVALID_FIELD_OBJECT")')
      )
    );
  });

  it('strictly validates attestation disposition status and propertyAccounting disposition across all 6 statuses (Prompt 04L Findings B & C)', () => {
    const mkField = (id: string, areaValue: number, dataSource: string) => ({
      id,
      name: `Field ${id}`,
      areaValue,
      areaUnit: 'Acres',
      growthStage: 'Initial',
      irrigationMethod: 'Drip',
      soilType: 'Loamy',
      moisture: 25,
      dataSource,
    });
    const mkAtt = (fieldId: string) => ({
      fieldId,
      attestedRealWorld: true as const,
      collectionMethod: 'MANUAL_ENTRY_VISUAL' as const,
      attestedByUserId: 'usr-owner-01',
      attestedAtUtc: T0,
      note: `Attested ${fieldId}`,
    });

    const raw = {
      fields: [
        mkField('fld-applied', 2, 'Manual Entry'),
        mkField('fld-dup', 1, 'Manual Entry'),
        mkField('fld-dup', 2, 'Manual Entry'),
        mkField('fld-invalid-field', -1, 'Manual Entry'),
        mkField('fld-bad-att', 2, 'Manual Entry'),
        mkField('fld-demo', 2, 'Simulated Probe'),
      ],
    };
    const atts = {
      'fld-applied': mkAtt('fld-applied'),
      'fld-orphan': mkAtt('fld-orphan'),
      'fld-dup': mkAtt('fld-dup'),
      'fld-invalid-field': mkAtt('fld-invalid-field'),
      'fld-bad-att': { ...mkAtt('fld-bad-att'), attestedByUserId: '' },
      'fld-demo': mkAtt('fld-demo'),
    };
    const rawJson = JSON.stringify(raw);
    const base = buildMigrationDryRunReport(rawJson, {
      sourceKey: 'arvum_v2_state',
      evaluatedAtUtc: T0,
      attestationsByFieldId: atts,
    });
    assert.equal(base.reconciliationBalanced, true);

    // Confirm all 6 legitimate statuses are present and pass.
    const seenStatuses = new Set(base.attestationDispositions.map((d) => d.status));
    assert.deepEqual(
      seenStatuses,
      new Set([
        'APPLIED',
        'ORPHAN_NONEXISTENT_FIELD',
        'QUARANTINED_DUPLICATE_FIELD',
        'QUARANTINED_INVALID_FIELD',
        'QUARANTINED_INVALID_ATTESTATION',
        'QUARANTINED_NON_MANUAL_SOURCE',
      ])
    );

    const makeIdxMap = () => {
      const m = new Map<number, (typeof base.classifiedFields)[number]>();
      for (const rec of base.classifiedFields) {
        const idx = raw.fields.findIndex((f) => f.id === rec.legacyFieldId);
        m.set(idx, structuredClone(rec));
      }
      return m;
    };

    const makeArgs = () => ({
      parsedRoot: structuredClone(raw),
      rawJson,
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: makeIdxMap(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationsByFieldId: structuredClone(atts),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // Finding B.1: Unknown status string fails closed.
    const bogusStatus = makeArgs();
    (
      bogusStatus.attestationDispositions.find(
        (d) => d.attestationKey === 'fld-orphan'
      )! as { status: string }
    ).status = 'BOGUS_CUSTOM_STATUS';
    const resBogus = evaluateMigrationReconciliation(bogusStatus);
    assert.equal(resBogus.balanced, false);
    assert.ok(
      resBogus.issues.some((i) =>
        i.includes('invalid or unsupported disposition status "BOGUS_CUSTOM_STATUS"')
      )
    );

    // Finding B.2: Empty status string fails closed.
    const emptyStatus = makeArgs();
    (
      emptyStatus.attestationDispositions.find(
        (d) => d.attestationKey === 'fld-orphan'
      )! as { status: string }
    ).status = '';
    const resEmpty = evaluateMigrationReconciliation(emptyStatus);
    assert.equal(resEmpty.balanced, false);
    assert.ok(
      resEmpty.issues.some((i) =>
        i.includes('invalid or unsupported disposition status ""')
      )
    );

    // Finding B.3: Incorrect status/reasonCode combination fails closed.
    const wrongCode = makeArgs();
    wrongCode.quarantineRecords.find(
      (q) => q.rawRecordKey === buildAttestationQuarantineKey('fld-demo')
    )!.reasonCode = 'ORPHAN_ATTESTATION';
    const resWrongCode = evaluateMigrationReconciliation(wrongCode);
    assert.equal(resWrongCode.balanced, false);
    assert.ok(resWrongCode.issues.some((i) => i.includes('mismatched reasonCode')));

    // Finding B.4: APPLIED with non-null quarantineRecordId fails closed.
    const appliedWithQr = makeArgs();
    appliedWithQr.attestationDispositions.find(
      (d) => d.attestationKey === 'fld-applied'
    )!.quarantineRecordId = base.quarantineRecords[0].id;
    const resAppliedQr = evaluateMigrationReconciliation(appliedWithQr);
    assert.equal(resAppliedQr.balanced, false);
    assert.ok(
      resAppliedQr.issues.some((i) => i.includes('must not link to a QuarantineRecord'))
    );

    // Finding B.5: Every non-applied status with null quarantineRecordId fails closed.
    for (const key of [
      'fld-orphan',
      'fld-dup',
      'fld-invalid-field',
      'fld-bad-att',
      'fld-demo',
    ]) {
      const nullQr = makeArgs();
      nullQr.attestationDispositions.find(
        (d) => d.attestationKey === key
      )!.quarantineRecordId = null;
      const resNullQr = evaluateMigrationReconciliation(nullQr);
      assert.equal(resNullQr.balanced, false, `Expected failure for null QR on ${key}`);
      assert.ok(
        resNullQr.issues.some((i) => i.includes('missing a valid QuarantineRecord')),
        `Expected missing QuarantineRecord error for ${key}`
      );
    }

    // Finding C.1: APPLIED attestation rejects non-TRANSFORMED propertyAccounting dispositions.
    for (const badDisp of [
      'QUARANTINED',
      'PRESERVED',
      'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
    ] as const) {
      const badAppliedAcct = makeArgs();
      badAppliedAcct.propertyAccounting.find(
        (p) => p.path === 'attestations.fld-applied'
      )!.disposition = badDisp;
      const resBadApplied = evaluateMigrationReconciliation(badAppliedAcct);
      assert.equal(resBadApplied.balanced, false);
      assert.ok(
        resBadApplied.issues.some((i) =>
          i.includes(`must have disposition TRANSFORMED, got "${badDisp}"`)
        )
      );
    }

    // Finding C.2: Every non-applied attestation rejects non-QUARANTINED propertyAccounting dispositions.
    for (const key of [
      'fld-orphan',
      'fld-dup',
      'fld-invalid-field',
      'fld-bad-att',
      'fld-demo',
    ]) {
      for (const badDisp of [
        'TRANSFORMED',
        'PRESERVED',
        'UNSUPPORTED_WITH_EXPLICIT_DIAGNOSTIC',
      ] as const) {
        const badAcct = makeArgs();
        badAcct.propertyAccounting.find(
          (p) => p.path === `attestations.${key}`
        )!.disposition = badDisp;
        const resBadAcct = evaluateMigrationReconciliation(badAcct);
        assert.equal(
          resBadAcct.balanced,
          false,
          `Expected failure for ${key} accounting disposition ${badDisp}`
        );
        assert.ok(
          resBadAcct.issues.some((i) =>
            i.includes(`must have disposition QUARANTINED, got "${badDisp}"`)
          )
        );
      }
    }

    // Finding C.3: Missing and duplicate attestation propertyAccounting entries fail closed.
    const missingAcct = makeArgs();
    missingAcct.propertyAccounting = missingAcct.propertyAccounting.filter(
      (p) => p.path !== 'attestations.fld-orphan'
    );
    const resMissingAcct = evaluateMigrationReconciliation(missingAcct);
    assert.equal(resMissingAcct.balanced, false);
    assert.ok(
      resMissingAcct.issues.some((i) =>
        i.includes('Missing property disposition for attestations.fld-orphan')
      )
    );

    const dupAcct = makeArgs();
    dupAcct.propertyAccounting.push(
      structuredClone(
        dupAcct.propertyAccounting.find((p) => p.path === 'attestations.fld-orphan')!
      )
    );
    const resDupAcct = evaluateMigrationReconciliation(dupAcct);
    assert.equal(resDupAcct.balanced, false);
    assert.ok(
      resDupAcct.issues.some((i) =>
        i.includes('Duplicate propertyAccounting path "attestations.fld-orphan"')
      )
    );
  });

  it('enforces exact reverse membership and rejects unexpected or malformed propertyAccounting entries (Prompt 04N)', () => {
    const raw = {
      farm: { name: 'Oak Grove' },
      historyLog: [{ ts: T0, action: 'boot' }, 'non-object-entry'],
      extraRoot: { preserved: true },
      fields: [
        {
          id: 'fld-ok',
          name: 'OK Field',
          areaValue: 3,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
        {
          id: 'fld-bad',
          name: 'Bad Field',
          areaValue: -2,
          areaUnit: 'Acres',
          growthStage: 'Initial',
          irrigationMethod: 'Drip',
          soilType: 'Loamy',
          moisture: 25,
          dataSource: 'Manual Entry',
        },
      ],
    };
    const atts = {
      'fld-ok': {
        fieldId: 'fld-ok',
        attestedRealWorld: true as const,
        collectionMethod: 'MANUAL_ENTRY_VISUAL' as const,
        attestedByUserId: 'usr-owner-01',
        attestedAtUtc: T0,
        note: 'Verified real field',
      },
      'fld-orphan': {
        fieldId: 'fld-orphan',
        attestedRealWorld: true as const,
        collectionMethod: 'MANUAL_ENTRY_VISUAL' as const,
        attestedByUserId: 'usr-owner-01',
        attestedAtUtc: T0,
        note: 'Orphan attestation',
      },
    };
    const rawJson = JSON.stringify(raw);
    const base = buildMigrationDryRunReport(rawJson, {
      sourceKey: 'arvum_v2_state',
      evaluatedAtUtc: T0,
      attestationsByFieldId: atts,
    });
    assert.equal(base.reconciliationBalanced, true);

    const makeIdxMap = () => {
      const m = new Map<number, (typeof base.classifiedFields)[number]>();
      for (const rec of base.classifiedFields) {
        const idx = raw.fields.findIndex((f) => f.id === rec.legacyFieldId);
        m.set(idx, structuredClone(rec));
      }
      return m;
    };
    const makeArgs = () => ({
      parsedRoot: structuredClone(raw),
      rawJson,
      batch: structuredClone(base.batch),
      rootSections: structuredClone(base.rootSections),
      classifiedFields: structuredClone(base.classifiedFields),
      classifiedFieldIndices: makeIdxMap(),
      quarantineRecords: structuredClone(base.quarantineRecords),
      propertyAccounting: structuredClone(base.propertyAccounting),
      attestationsByFieldId: structuredClone(atts),
      attestationDispositions: structuredClone(base.attestationDispositions),
    });

    // Legitimate baseline with root, historyLog, unknown root, classified/quarantined fields, and attestations passes.
    assert.equal(evaluateMigrationReconciliation(makeArgs()).balanced, true);

    // 1. Unexpected extra paths (exact Prompt 04M probes + field/history/resembling/fabricated paths) must all fail.
    for (const unexpectedPath of [
      'attestations.ghost',
      'root.ghost',
      'fields[99].moisture',
      'fields[0]',
      'fields[0].nonExistentKey',
      'root.historyLog[2]',
      'totally.fabricated.path',
    ]) {
      const extra = makeArgs();
      extra.propertyAccounting.push({
        path: unexpectedPath,
        disposition: 'QUARANTINED',
        detail: 'unexpected extra entry',
      });
      const res = evaluateMigrationReconciliation(extra);
      assert.equal(res.balanced, false, `Expected failure for unexpected path ${unexpectedPath}`);
      assert.ok(
        res.issues.some((i) =>
          i.includes(`Unexpected propertyAccounting path "${unexpectedPath}"`)
        ),
        `Expected reverse-membership error for ${unexpectedPath}, got ${JSON.stringify(res.issues)}`
      );
    }

    // 2. Removing a legitimate entry fails.
    const removed = makeArgs();
    removed.propertyAccounting = removed.propertyAccounting.filter(
      (p) => p.path !== 'root.historyLog[1]'
    );
    const resRemoved = evaluateMigrationReconciliation(removed);
    assert.equal(resRemoved.balanced, false);
    assert.ok(
      resRemoved.issues.some((i) =>
        i.includes('Missing property disposition for root.historyLog[1]')
      )
    );

    // 3. Duplicating a legitimate entry fails.
    const duplicated = makeArgs();
    duplicated.propertyAccounting.push(
      structuredClone(duplicated.propertyAccounting.find((p) => p.path === 'root.farm')!)
    );
    const resDup = evaluateMigrationReconciliation(duplicated);
    assert.equal(resDup.balanced, false);
    assert.ok(
      resDup.issues.some((i) => i.includes('Duplicate propertyAccounting path "root.farm"'))
    );

    // 4. Changing an existing path to an unexpected path fails both directions.
    const renamed = makeArgs();
    renamed.propertyAccounting.find((p) => p.path === 'root.farm')!.path = 'root.farmRenamed';
    const resRenamed = evaluateMigrationReconciliation(renamed);
    assert.equal(resRenamed.balanced, false);
    assert.ok(
      resRenamed.issues.some((i) =>
        i.includes('Missing property disposition for root.farm')
      )
    );
    assert.ok(
      resRenamed.issues.some((i) =>
        i.includes('Unexpected propertyAccounting path "root.farmRenamed"')
      )
    );

    // 5. Tampering with an existing disposition while also adding an extra entry fails both checks.
    const combo = makeArgs();
    combo.propertyAccounting.find((p) => p.path === 'attestations.fld-ok')!.disposition =
      'QUARANTINED';
    combo.propertyAccounting.push({
      path: 'attestations.ghost',
      disposition: 'QUARANTINED',
      detail: 'extra',
    });
    const resCombo = evaluateMigrationReconciliation(combo);
    assert.equal(resCombo.balanced, false);
    assert.ok(resCombo.issues.some((i) => i.includes('must have disposition TRANSFORMED')));
    assert.ok(
      resCombo.issues.some((i) =>
        i.includes('Unexpected propertyAccounting path "attestations.ghost"')
      )
    );

    // 6. Malformed propertyAccounting path / disposition values fail closed.
    const emptyPath = makeArgs();
    emptyPath.propertyAccounting.push({
      path: '',
      disposition: 'QUARANTINED',
      detail: 'empty path',
    });
    const resEmptyPath = evaluateMigrationReconciliation(emptyPath);
    assert.equal(resEmptyPath.balanced, false);
    assert.ok(
      resEmptyPath.issues.some((i) => i.includes('Malformed propertyAccounting entry'))
    );

    const badDisp = makeArgs();
    (
      badDisp.propertyAccounting.find((p) => p.path === 'root.farm')! as {
        disposition: string;
      }
    ).disposition = 'BOGUS_DISPOSITION';
    const resBadDisp = evaluateMigrationReconciliation(badDisp);
    assert.equal(resBadDisp.balanced, false);
    assert.ok(
      resBadDisp.issues.some((i) => i.includes('has invalid disposition "BOGUS_DISPOSITION"'))
    );

    // 7. Malformed root report also rejects unexpected extra propertyAccounting paths.
    const invalidRootBase = buildMigrationDryRunReport('{not json', {
      sourceKey: 'arvum_v2_state',
      evaluatedAtUtc: T0,
    });
    assert.equal(invalidRootBase.reconciliationBalanced, true);
    const invalidRootExtra = evaluateMigrationReconciliation({
      parsedRoot: null,
      rawJson: '{not json',
      batch: invalidRootBase.batch,
      rootSections: null,
      classifiedFields: [],
      classifiedFieldIndices: new Map(),
      quarantineRecords: invalidRootBase.quarantineRecords,
      propertyAccounting: [
        ...invalidRootBase.propertyAccounting,
        { path: 'root.ghost', disposition: 'QUARANTINED', detail: 'extra' },
      ],
      attestationDispositions: [],
    });
    assert.equal(invalidRootExtra.balanced, false);
    assert.ok(
      invalidRootExtra.issues.some((i) =>
        i.includes('Unexpected propertyAccounting path "root.ghost"')
      )
    );
  });
});
