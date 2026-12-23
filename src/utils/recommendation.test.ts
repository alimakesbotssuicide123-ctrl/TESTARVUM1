import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluateFieldRecommendation,
  classifySoilPh,
  calculateFarmSummary,
  convertAreaToHectares,
  getDataSourceTag,
  getEffectiveSensorStatus,
  buildSnapshotKey,
} from './recommendation';
import { createInitialDemoFields } from '../data/simulationData';

test('Rule 1: Sensor anomaly and offline status return REVIEW ahead of rain and moisture', () => {
  const low = evaluateFieldRecommendation({
    moisture: 5,
    threshold: 30,
    rainfallMm: 12,
    sensorStatus: 'nominal',
  });
  assert.equal(low.status, 'REVIEW');
  assert.equal(low.explanation, 'Sensor anomaly detected; inspect hardware or soil contact');

  const high = evaluateFieldRecommendation({
    moisture: 95,
    threshold: 30,
    rainfallMm: 0,
    sensorStatus: 'nominal',
  });
  assert.equal(high.status, 'REVIEW');

  const fault = evaluateFieldRecommendation({
    moisture: 40,
    threshold: 30,
    rainfallMm: 0,
    sensorStatus: 'fault',
  });
  assert.equal(fault.status, 'REVIEW');

  const offline = evaluateFieldRecommendation({
    moisture: 25,
    threshold: 30,
    rainfallMm: 0,
    sensorStatus: 'offline',
  });
  assert.equal(offline.status, 'REVIEW');
  assert.match(offline.explanation, /offline/i);
});

test('Rule 2: Rainfall >= 5.0 mm returns WAIT even when moisture is below threshold', () => {
  const res = evaluateFieldRecommendation({
    moisture: 18,
    threshold: 35,
    rainfallMm: 5.0,
    sensorStatus: 'nominal',
  });
  assert.equal(res.status, 'WAIT');
  assert.equal(res.explanation, 'Imminent rainfall expected within 24h; postpone irrigation');
});

test('Rule 3: Moisture <= threshold returns IRRIGATE when rain < 5 mm and sensor nominal', () => {
  const res = evaluateFieldRecommendation({
    moisture: 30,
    threshold: 30,
    rainfallMm: 2.5,
    sensorStatus: 'nominal',
  });
  assert.equal(res.status, 'IRRIGATE');
  assert.equal(res.explanation, 'Moisture below management threshold for current growth stage');
});

test('Rule 4: Moisture > threshold returns WAIT', () => {
  const res = evaluateFieldRecommendation({
    moisture: 44,
    threshold: 38,
    rainfallMm: 0,
    sensorStatus: 'nominal',
  });
  assert.equal(res.status, 'WAIT');
  assert.equal(res.explanation, 'Root zone moisture currently adequate');
});

test('Soil pH classification covers Acidic, Neutral, Alkaline, and Not specified', () => {
  assert.equal(classifySoilPh(6.4), 'Acidic');
  assert.equal(classifySoilPh(6.5), 'Neutral');
  assert.equal(classifySoilPh(7.0), 'Neutral');
  assert.equal(classifySoilPh(7.5), 'Neutral');
  assert.equal(classifySoilPh(7.6), 'Alkaline');
  assert.equal(classifySoilPh(null), 'Not specified');
});

test('Area conversion and farm KPI summary calculate accurately across mixed units', () => {
  const fields = createInitialDemoFields();
  fields.push({
    ...fields[0],
    id: 'fld-acres',
    name: 'Test Acres Plot',
    areaValue: 2.47105,
    areaUnit: 'Acres',
    moisture: 2,
  });

  const evals = fields.map((f) =>
    evaluateFieldRecommendation({
      moisture: f.moisture,
      threshold: f.baselineThreshold,
      rainfallMm: 0,
      sensorStatus: f.sensorStatus,
    })
  );

  const summary = calculateFarmSummary(fields, evals);
  assert.equal(summary.fieldsMonitored, 4);
  assert.equal(summary.irrigateCount, 1);
  assert.equal(summary.waitCount, 2);
  assert.equal(summary.reviewCount, 1);
  assert.ok(Math.abs(summary.totalAreaHectares - 5.5) < 0.02);
  assert.ok(Math.abs(convertAreaToHectares(1, 'Acres') - 0.404686) < 1e-6);
});

test('Data source tags and live ESP32 offline status remain truthful', () => {
  const fields = createInitialDemoFields();
  const espField = { ...fields[0], dataSource: 'Live ESP32 Pin' as const };
  assert.equal(getDataSourceTag(espField.dataSource, 'simulation'), '[SIMULATED]');
  assert.equal(getDataSourceTag(espField.dataSource, 'manual'), '[MANUAL ENTRY]');
  assert.equal(getDataSourceTag(espField.dataSource, 'live'), '[LIVE SENSOR]');
  assert.equal(getEffectiveSensorStatus(espField, 'live'), 'offline');
  assert.equal(getEffectiveSensorStatus(espField, 'simulation'), 'nominal');
});

test('Snapshot key changes whenever moisture, threshold, rain, or sensor status changes', () => {
  const a = buildSnapshotKey(24, 30, 0, 'nominal');
  assert.notEqual(a, buildSnapshotKey(25, 30, 0, 'nominal'));
  assert.notEqual(a, buildSnapshotKey(24, 32, 0, 'nominal'));
  assert.notEqual(a, buildSnapshotKey(24, 30, 2.5, 'nominal'));
  assert.notEqual(a, buildSnapshotKey(24, 30, 0, 'fault'));
});
