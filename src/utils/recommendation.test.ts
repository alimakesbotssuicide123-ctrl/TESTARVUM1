import assert from 'node:assert/strict';
import test from 'node:test';
import {
  BENCHMARK_TAG,
  createContrastDemoFields,
  WEATHER_PRESETS,
} from '../data/simulationData';
import {
  calculateFarmSummary,
  classifySoilPh,
  convertAreaToHectares,
  evaluateCropIntelligence,
  evaluateDataIntegrity,
  evaluateFieldRecord,
  evaluateSoilIntelligence,
  evaluateWeatherIntelligence,
  getDataSourceTag,
  synthesizeFieldDecision,
} from './recommendation';

test('Engine Test 1: Sensor wire disconnected (ADC 0 / fault) triggers REVIEW', () => {
  const res = synthesizeFieldDecision({
    moisture: 0,
    adcValue: 0,
    sensorCalibrated: true,
    sensorStatus: 'fault',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(res.status, 'REVIEW');
  assert.equal(res.triggeredRule, 1);
  assert.equal(res.diagnostics.dataIntegrity.valid, false);
});

test('DataIntegrityModule flags out-of-range ADC and uncalibrated sensors', () => {
  const highAdc = evaluateDataIntegrity({
    moisture: 35,
    adcValue: 5000,
    sensorCalibrated: true,
    sensorStatus: 'nominal',
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(highAdc.valid, false);
  assert.equal(highAdc.adcValid, false);

  const uncal = synthesizeFieldDecision({
    moisture: 25,
    adcValue: 2775,
    sensorCalibrated: false,
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(uncal.status, 'REVIEW');
  assert.equal(uncal.diagnostics.dataIntegrity.calibrated, false);
});

test('Engine Test 2: Severe moisture deficit (Vegetative Grapes in Black Clay) triggers IRRIGATE', () => {
  const res = synthesizeFieldDecision({
    moisture: 24,
    adcValue: 2800,
    sensorCalibrated: true,
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(res.status, 'IRRIGATE');
  assert.equal(res.triggeredRule, 3);
  assert.equal(res.diagnostics.soilIntelligence.depletionPctOfAWC, 90);
  assert.equal(res.diagnostics.cropIntelligence.madTargetPct, 35);
  assert.equal(res.diagnostics.cropIntelligence.kcMin, 0.4);
  assert.equal(res.diagnostics.cropIntelligence.kcMax, 0.6);
});

test('Engine Test 3: Low moisture + imminent heavy rain (12mm) computes effective rain and triggers WAIT', () => {
  const res = synthesizeFieldDecision({
    moisture: 24,
    adcValue: 2800,
    sensorCalibrated: true,
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.heavy_rain,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(res.status, 'WAIT');
  assert.equal(res.triggeredRule, 2);
  assert.equal(res.diagnostics.weatherIntelligence.rainHoldTriggered, true);
  assert.ok((res.diagnostics.weatherIntelligence.effectiveRainfallMm ?? 0) >= 4.0);
});

test('Light drizzle (2.5mm) yields low effective rainfall and does not suppress IRRIGATE', () => {
  const weatherRes = evaluateWeatherIntelligence({
    weather: WEATHER_PRESETS.drizzle,
    soilType: 'Clay/Vertisol',
  });
  assert.equal(weatherRes.rainHoldTriggered, false);
  assert.ok((weatherRes.effectiveRainfallMm ?? 0) < 4.0);
});

test('Engine Test 4: Identical 25% moisture yields IRRIGATE in Black Clay and WAIT in Sandy Soil', () => {
  const [clayField, sandyField] = createContrastDemoFields();
  assert.equal(clayField.moisture, 25);
  assert.equal(sandyField.moisture, 25);

  const clayEval = evaluateFieldRecord(clayField, WEATHER_PRESETS.dry, 'simulation');
  const sandyEval = evaluateFieldRecord(sandyField, WEATHER_PRESETS.dry, 'simulation');

  assert.equal(clayEval.status, 'IRRIGATE');
  assert.equal(sandyEval.status, 'WAIT');
  assert.ok(clayEval.diagnostics.soilIntelligence.depletionPctOfAWC >= 35);
  assert.equal(sandyEval.diagnostics.soilIntelligence.depletionPctOfAWC, 0);
});

test('Engine Test 5: Incomplete weather data safely falls back with explicit uncertainty note', () => {
  const res = synthesizeFieldDecision({
    moisture: 24,
    adcValue: 2800,
    sensorCalibrated: true,
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.incomplete,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(res.status, 'IRRIGATE');
  assert.equal(res.diagnostics.weatherIntelligence.weatherAvailable, false);
  assert.ok(
    res.diagnostics.uncertainties.some((u) =>
      u.toLowerCase().includes('weather forecast data is incomplete')
    )
  );
});

test('Soil pH is strictly diagnostic and NEVER triggers irrigation', () => {
  const phValues = [4.2, 6.8, 7.0, 9.1, null];
  const statuses = phValues.map((ph) =>
    synthesizeFieldDecision({
      moisture: 36,
      adcValue: 2500,
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      soilType: 'Loamy',
      soilPh: ph,
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Vegetative',
      weather: WEATHER_PRESETS.dry,
      dataSource: 'Simulated Probe',
      systemMode: 'simulation',
    }).status
  );
  assert.deepEqual(statuses, ['WAIT', 'WAIT', 'WAIT', 'WAIT', 'WAIT']);
  assert.equal(classifySoilPh(5.4), 'Acidic');
  assert.equal(classifySoilPh(7.0), 'Neutral');
  assert.equal(classifySoilPh(8.2), 'Alkaline');
  const soilOut = evaluateSoilIntelligence({
    soilType: 'Loamy',
    moisture: 30,
    soilPh: 5.5,
  });
  assert.ok(soilOut.phDiagnosticNote.toLowerCase().includes('never triggers irrigation'));
});

test('Crop benchmarks include explicit demonstration disclaimer and Table Grapes ranges', () => {
  const berry = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
  });
  assert.equal(berry.madMinPct, 35);
  assert.equal(berry.madMaxPct, 40);
  assert.equal(berry.kcMin, 0.7);
  assert.equal(berry.kcMax, 0.85);
  assert.equal(berry.benchmarkTag, BENCHMARK_TAG);

  const ripening = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Ripening',
  });
  assert.equal(ripening.madMinPct, 20);
  assert.equal(ripening.madMaxPct, 25);
  assert.equal(ripening.kcMin, 0.45);
  assert.equal(ripening.kcMax, 0.55);
});

test('Area conversion, KPI summary, and honest data source tagging', () => {
  assert.ok(Math.abs(convertAreaToHectares(1, 'Acres') - 0.404686) < 1e-6);
  const contrast = createContrastDemoFields();
  const evals = contrast.map((f) =>
    evaluateFieldRecord(f, WEATHER_PRESETS.dry, 'simulation')
  );
  const summary = calculateFarmSummary(contrast, evals);
  assert.equal(summary.fieldsMonitored, 2);
  assert.equal(summary.irrigateCount, 1);
  assert.equal(summary.waitCount, 1);
  assert.equal(summary.reviewCount, 0);
  assert.equal(getDataSourceTag('Live ESP32 Pin', 'simulation'), '[SIMULATED]');
  assert.equal(getDataSourceTag('Live ESP32 Pin', 'live'), '[LIVE SENSOR]');
});
