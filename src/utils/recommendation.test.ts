import test from 'node:test';
import assert from 'node:assert/strict';
import {
  evaluatePlotRecommendation,
  calculateOverviewMetrics,
  buildSystemIntegrityItems,
  getEffectiveMoisture,
} from './recommendation';

test('Rule 1: Sensor integrity overrides rainfall and moisture threshold', () => {
  const lowFault = evaluatePlotRecommendation(5, 30, 10);
  assert.equal(lowFault.status, 'REVIEW');
  assert.equal(lowFault.triggeredRule, 1);
  assert.equal(
    lowFault.explanation,
    'Sensor integrity anomaly. Verify the reading before making an irrigation decision.'
  );

  const veryLowFault = evaluatePlotRecommendation(0, 30, 0);
  assert.equal(veryLowFault.status, 'REVIEW');

  const highFault = evaluatePlotRecommendation(95, 30, 0);
  assert.equal(highFault.status, 'REVIEW');
  assert.equal(highFault.triggeredRule, 1);

  const veryHighFault = evaluatePlotRecommendation(100, 35, 10);
  assert.equal(veryHighFault.status, 'REVIEW');
});

test('Rule 2: Rainfall forecast >= 5 mm returns WAIT even when soil is dry', () => {
  const rainAtBoundary = evaluatePlotRecommendation(18, 30, 5);
  assert.equal(rainAtBoundary.status, 'WAIT');
  assert.equal(rainAtBoundary.triggeredRule, 2);
  assert.equal(
    rainAtBoundary.explanation,
    'Rainfall is forecast. Consider delaying irrigation to avoid unnecessary water application.'
  );

  const heavyRain = evaluatePlotRecommendation(20, 35, 10);
  assert.equal(heavyRain.status, 'WAIT');
  assert.equal(heavyRain.triggeredRule, 2);
});

test('Rule 3: Moisture at or below threshold returns IRRIGATE when rain < 5 mm', () => {
  const belowThreshold = evaluatePlotRecommendation(26, 30, 0);
  assert.equal(belowThreshold.status, 'IRRIGATE');
  assert.equal(belowThreshold.triggeredRule, 3);
  assert.equal(
    belowThreshold.explanation,
    'Soil moisture is at or below the demonstration management threshold. Review the field conditions and consider irrigation.'
  );

  const exactThresholdWithLightRain = evaluatePlotRecommendation(30, 30, 2);
  assert.equal(exactThresholdWithLightRain.status, 'IRRIGATE');
  assert.equal(exactThresholdWithLightRain.triggeredRule, 3);
});

test('Rule 4: Moisture above threshold returns WAIT', () => {
  const adequate = evaluatePlotRecommendation(42, 35, 0);
  assert.equal(adequate.status, 'WAIT');
  assert.equal(adequate.triggeredRule, 4);
  assert.equal(
    adequate.explanation,
    'Soil moisture is above the demonstration management threshold.'
  );

  const boundaryAboveLow = evaluatePlotRecommendation(6, 5, 0);
  assert.equal(boundaryAboveLow.status, 'WAIT');
  const boundaryBelowHigh = evaluatePlotRecommendation(94, 30, 0);
  assert.equal(boundaryBelowHigh.status, 'WAIT');
});

test('Overview metrics calculate average moisture and attention count accurately', () => {
  const metrics = calculateOverviewMetrics([26, 42], ['IRRIGATE', 'WAIT']);
  assert.equal(metrics.monitoredPlots, 2);
  assert.equal(metrics.averageMoisture, 34);
  assert.equal(metrics.attentionCount, 1);

  const bothAttention = calculateOverviewMetrics([2, 20], ['REVIEW', 'IRRIGATE']);
  assert.equal(bothAttention.averageMoisture, 11);
  assert.equal(bothAttention.attentionCount, 2);

  const noneAttention = calculateOverviewMetrics([40, 50], ['WAIT', 'WAIT']);
  assert.equal(noneAttention.averageMoisture, 45);
  assert.equal(noneAttention.attentionCount, 0);
});

test('Fault state overrides slider reading without mutating slider value', () => {
  assert.equal(
    getEffectiveMoisture(26, { active: false, type: 'NONE', simulatedValue: null }),
    26
  );
  assert.equal(
    getEffectiveMoisture(26, { active: true, type: 'LOW_ANOMALY', simulatedValue: 2 }),
    2
  );
});

test('System integrity items never claim Connected and reflect sensor faults', () => {
  const normal = buildSystemIntegrityItems(false, false);
  assert.equal(normal.length, 7);
  assert.equal(normal.some((item) => item.status === 'Connected'), false);
  assert.equal(normal.find((item) => item.id === 'moisture-a')?.status, 'Simulated');
  assert.equal(normal.find((item) => item.id === 'esp32')?.status, 'Not connected');
  assert.equal(normal.find((item) => item.id === 'pump')?.status, 'Not connected');

  const faulted = buildSystemIntegrityItems(true, false);
  assert.equal(faulted.find((item) => item.id === 'moisture-a')?.status, 'Fault');
  assert.equal(faulted.find((item) => item.id === 'moisture-b')?.status, 'Simulated');
});
