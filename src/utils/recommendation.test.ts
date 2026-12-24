import assert from 'node:assert/strict';
import test from 'node:test';
import {
  createContrastDemoFields,
  DEFAULT_DRY_ADC,
  DEFAULT_WET_ADC,
  GENERAL_GRAPE_FALLBACK_LABEL,
  moistureToDemoAdc,
  WEATHER_PRESETS,
} from '../data/simulationData';
import {
  calculateFarmSummary,
  calculateReferenceETo,
  ET_FALLBACK_MESSAGE,
  evaluateCropIntelligence,
  evaluateFieldRecord,
  runValidationTestSuite,
  synthesizeFieldDecision,
  UNCALIBRATED_WARNING,
} from './recommendation';

test('All 8 in-browser ARVUM 2.2 validation assertions pass', () => {
  const results = runValidationTestSuite();
  assert.equal(results.length, 8);
  for (const r of results) {
    assert.equal(r.passed, true, `Failed: ${r.title} (${r.actual})`);
  }
});

test('Variety-aware Grapes: Thompson Seedless vs Cabernet Sauvignon vs Unknown fallback', () => {
  const thompson = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
  });
  const wine = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Cabernet Sauvignon',
    growthStage: 'Flowering/Fruit Set',
  });
  const unknown = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Mystery Grape',
    growthStage: 'Flowering/Fruit Set',
  });

  assert.equal(thompson.kcValue, 0.9);
  assert.equal(wine.kcValue, 0.7);
  assert.equal(unknown.isVarietySpecific, false);
  assert.equal(unknown.varietyProfileLabel, GENERAL_GRAPE_FALLBACK_LABEL);
});

test('Real ETo/ETc calculation and graceful missing-weather fallback', () => {
  const etoHot = calculateReferenceETo(WEATHER_PRESETS.heatwave);
  assert.ok(etoHot !== null && etoHot > 6.5);

  const etoMissing = calculateReferenceETo(WEATHER_PRESETS.incomplete);
  assert.equal(etoMissing, null);

  const res = synthesizeFieldDecision({
    moisture: 24,
    adcValue: moistureToDemoAdc(24),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.incomplete,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(res.diagnostics.weatherIntelligence.etcMmDay, null);
  assert.equal(res.diagnostics.weatherIntelligence.etFallbackNote, ET_FALLBACK_MESSAGE);
});

test('4-state Sensor Calibration Matrix forces REVIEW for UNCALIBRATED, CALIBRATION_IN_PROGRESS, SENSOR_FAULT', () => {
  const base = {
    moisture: 24,
    adcValue: moistureToDemoAdc(24),
    sensorStatus: 'nominal' as const,
    soilType: 'Clay/Vertisol' as const,
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative' as const,
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe' as const,
    systemMode: 'simulation' as const,
  };

  const uncal = synthesizeFieldDecision({
    ...base,
    dryAdcRef: null,
    wetAdcRef: null,
    calibrationStatus: 'UNCALIBRATED',
  });
  assert.equal(uncal.status, 'REVIEW');
  assert.equal(uncal.explanation, UNCALIBRATED_WARNING);

  const inProg = synthesizeFieldDecision({
    ...base,
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: null,
    calibrationStatus: 'CALIBRATION_IN_PROGRESS',
  });
  assert.equal(inProg.status, 'REVIEW');
  assert.ok(inProg.explanation.includes('CALIBRATION_IN_PROGRESS'));

  const faultHigh = synthesizeFieldDecision({
    ...base,
    adcValue: 4080,
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
  });
  assert.equal(faultHigh.status, 'REVIEW');
  assert.equal(faultHigh.diagnostics.dataIntegrity.calibrationStatus, 'SENSOR_FAULT');
});

test('Effective Rainfall uses exact soil texture infiltration factors (Clay 0.65, Sandy 0.85)', () => {
  const clayRain = synthesizeFieldDecision({
    moisture: 24,
    adcValue: moistureToDemoAdc(24),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.heavy_rain,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(clayRain.diagnostics.weatherIntelligence.effectiveRainfallMm, 7.8);
  assert.equal(clayRain.status, 'WAIT');

  const sandyRain = synthesizeFieldDecision({
    moisture: 12,
    adcValue: moistureToDemoAdc(12),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Sandy',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.heavy_rain,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  assert.equal(sandyRain.diagnostics.weatherIntelligence.effectiveRainfallMm, 10.2);
  assert.equal(sandyRain.status, 'WAIT');
});

test('Sandy vs Clay contrast at 25% VWC remains exact', () => {
  const [clay, sandy] = createContrastDemoFields();
  const cEval = evaluateFieldRecord(clay, WEATHER_PRESETS.dry, 'simulation');
  const sEval = evaluateFieldRecord(sandy, WEATHER_PRESETS.dry, 'simulation');
  assert.equal(cEval.status, 'IRRIGATE');
  assert.equal(sEval.status, 'WAIT');
  const summary = calculateFarmSummary([clay, sandy], [cEval, sEval]);
  assert.equal(summary.irrigateCount, 1);
  assert.equal(summary.waitCount, 1);
});

test('Soil pH NEVER changes irrigation outcome', () => {
  const out = [4.5, 6.8, 7.0, 9.0, null].map((ph) =>
    synthesizeFieldDecision({
      moisture: 36,
      adcValue: moistureToDemoAdc(36),
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
  assert.deepEqual(out, ['WAIT', 'WAIT', 'WAIT', 'WAIT', 'WAIT']);
});
