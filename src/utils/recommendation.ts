import {
  BENCHMARK_FAO_TAG,
  DEFAULT_DRY_ADC,
  DEFAULT_WET_ADC,
  EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
  getSoilBenchmark,
  HIGH_ETC_THRESHOLD_MM_DAY,
  LIGHT_RAIN_IGNORE_THRESHOLD_MM,
  moistureToDemoAdc,
  PRE_STRESS_MARGIN_PCT,
  resolveVarietyProfile,
  SENSOR_FAULT_HIGH_ADC,
  SENSOR_FAULT_LOW_ADC,
} from '../data/simulationData';
import {
  AreaUnit,
  AuditLogEntry,
  CalibrationStatus,
  CropIntelligenceOutput,
  DataConfidenceLabel,
  DataIntegrityOutput,
  DataSourceTag,
  DataSourceType,
  FieldRecord,
  GrowthStage,
  PhClassification,
  RecommendationResult,
  RecommendationStatus,
  SensorStatus,
  SoilIntelligenceOutput,
  SoilType,
  SystemMode,
  ValidationAssertionResult,
  WeatherIntelligenceOutput,
  WeatherState,
} from '../types/arvum';
import { WEATHER_PRESETS } from '../data/simulationData';

export const ET_FALLBACK_MESSAGE =
  'ETo data unavailable. Falling back safely to Static Soil Depletion Threshold.';
export const UNCALIBRATED_WARNING =
  'Uncalibrated sensor; raw ADC cannot reliably determine moisture percentage';
export const RAIN_HOLD_MESSAGE =
  'Expected effective precipitation will replenish root zone';

export interface EvaluatePipelineInput {
  moisture: number;
  adcValue?: number | null;
  dryAdcRef?: number | null;
  wetAdcRef?: number | null;
  calibrationStatus?: CalibrationStatus;
  sensorCalibrated?: boolean;
  sensorStatus: SensorStatus;
  soilType: SoilType;
  soilPh?: number | null;
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  madOverridePct?: number;
  weather: WeatherState;
  dataSource: DataSourceType;
  systemMode: SystemMode;
}

export function classifySoilPh(ph: number | null | undefined): PhClassification {
  if (ph === null || ph === undefined || Number.isNaN(ph)) {
    return 'Not specified';
  }
  if (ph < 6.5) return 'Acidic';
  if (ph <= 7.5) return 'Neutral';
  return 'Alkaline';
}

export function convertAreaToHectares(value: number, unit: AreaUnit): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return unit === 'Acres' ? value * 0.404686 : value;
}

export function getEffectiveSensorStatus(
  field: Pick<FieldRecord, 'sensorStatus' | 'dataSource' | 'calibrationStatus'>,
  systemMode: SystemMode
): SensorStatus {
  if (field.sensorStatus === 'fault' || field.calibrationStatus === 'SENSOR_FAULT') {
    return 'fault';
  }
  if (systemMode === 'live' && field.dataSource === 'Live ESP32 Pin') {
    return 'offline';
  }
  return 'nominal';
}

export function getDataSourceTag(
  fieldSource: DataSourceType,
  systemMode: SystemMode
): DataSourceTag {
  if (systemMode === 'manual') return '[MANUAL ENTRY]';
  if (systemMode === 'simulation') return '[SIMULATED]';
  if (fieldSource === 'Live ESP32 Pin') return '[LIVE SENSOR]';
  if (fieldSource === 'Manual Entry') return '[MANUAL ENTRY]';
  return '[SIMULATED]';
}

export function getDataConfidenceLabel(
  fieldSource: DataSourceType,
  systemMode: SystemMode,
  effectiveSensorStatus: SensorStatus,
  calibrationStatus: CalibrationStatus
): DataConfidenceLabel {
  if (systemMode === 'manual' || fieldSource === 'Manual Entry') {
    return '[Manual Entry]';
  }
  if (
    systemMode === 'live' &&
    fieldSource === 'Live ESP32 Pin' &&
    effectiveSensorStatus === 'nominal' &&
    calibrationStatus === 'CALIBRATED'
  ) {
    return '[Verified Local Sensor]';
  }
  return '[Simulated Mode]';
}

export function deriveCalibrationStatus(params: {
  calibrationStatus?: CalibrationStatus;
  sensorCalibrated?: boolean;
  sensorStatus: SensorStatus;
  adcValue?: number | null;
  dryAdcRef?: number | null;
  wetAdcRef?: number | null;
  dataSource: DataSourceType;
}): CalibrationStatus {
  if (params.sensorStatus === 'fault') return 'SENSOR_FAULT';
  if (
    params.dataSource !== 'Manual Entry' &&
    params.adcValue !== null &&
    params.adcValue !== undefined &&
    (params.adcValue < SENSOR_FAULT_LOW_ADC || params.adcValue > SENSOR_FAULT_HIGH_ADC)
  ) {
    return 'SENSOR_FAULT';
  }
  if (params.calibrationStatus) return params.calibrationStatus;
  if (params.sensorCalibrated === false) return 'UNCALIBRATED';

  const hasDry = params.dryAdcRef !== null && params.dryAdcRef !== undefined;
  const hasWet = params.wetAdcRef !== null && params.wetAdcRef !== undefined;
  if ((hasDry && !hasWet) || (!hasDry && hasWet)) return 'CALIBRATION_IN_PROGRESS';
  return 'CALIBRATED';
}

/**
 * FAO-56 Hargreaves–Samani radiation-temperature approximation for ETo (mm/day),
 * with transparent humidity & wind adjustment.
 * Returns null if required inputs are missing (NEVER fabricates ETo).
 */
export function calculateReferenceETo(weather: WeatherState): number | null {
  if (
    !weather.weatherAvailable ||
    weather.temperatureC === null ||
    weather.humidityPct === null ||
    weather.windSpeedKmh === null
  ) {
    return null;
  }
  const tMean = weather.temperatureC;
  const tMax = weather.tempMaxC ?? tMean + 5.5;
  const tMin = weather.tempMinC ?? tMean - 5.5;
  const dT = Math.max(1, tMax - tMin);
  // Ra proxy for Nashik (~20°N) in MJ/m²/day
  const ra = weather.solarRadiationMJm2 ?? 32;
  const etoRad = 0.0023 * (tMean + 17.8) * Math.sqrt(dT) * (ra / 2.45);
  // Mild humidity/wind aerodynamic adjustment clamped to [0.75, 1.35]
  const vpdWindFactor =
    1 + ((50 - weather.humidityPct) / 100) * 0.35 + ((weather.windSpeedKmh - 10) / 30) * 0.12;
  const clampedFactor = Math.max(0.75, Math.min(1.35, vpdWindFactor));
  return Math.round(etoRad * clampedFactor * 100) / 100;
}

/**
 * Module 1: DataIntegrityModule (4-State Sensor Calibration Matrix)
 */
export function evaluateDataIntegrity(params: {
  moisture: number;
  adcValue?: number | null;
  dryAdcRef?: number | null;
  wetAdcRef?: number | null;
  calibrationStatus?: CalibrationStatus;
  sensorCalibrated?: boolean;
  sensorStatus: SensorStatus;
  dataSource: DataSourceType;
  systemMode: SystemMode;
}): DataIntegrityOutput {
  const dryAdcRef =
    params.dryAdcRef !== undefined ? params.dryAdcRef : DEFAULT_DRY_ADC;
  const wetAdcRef =
    params.wetAdcRef !== undefined ? params.wetAdcRef : DEFAULT_WET_ADC;
  const resolvedAdc =
    params.adcValue !== undefined
      ? params.adcValue
      : params.sensorStatus === 'offline'
      ? null
      : moistureToDemoAdc(
          params.moisture,
          dryAdcRef ?? DEFAULT_DRY_ADC,
          wetAdcRef ?? DEFAULT_WET_ADC
        );

  const calibrationStatus = deriveCalibrationStatus({
    calibrationStatus: params.calibrationStatus,
    sensorCalibrated: params.sensorCalibrated,
    sensorStatus: params.sensorStatus,
    adcValue: resolvedAdc,
    dryAdcRef,
    wetAdcRef,
    dataSource: params.dataSource,
  });

  const issues: string[] = [];
  let adcValid = true;

  if (params.sensorStatus === 'offline') {
    issues.push('Sensor offline or not paired with an ESP32 hardware device.');
    adcValid = false;
  }

  if (calibrationStatus === 'SENSOR_FAULT') {
    adcValid = false;
    if (
      resolvedAdc !== null &&
      (resolvedAdc < SENSOR_FAULT_LOW_ADC || resolvedAdc > SENSOR_FAULT_HIGH_ADC)
    ) {
      issues.push(
        `SENSOR_FAULT: Raw ADC (${resolvedAdc}) out of safe operating range (${SENSOR_FAULT_LOW_ADC}–${SENSOR_FAULT_HIGH_ADC}); wire shorted or disconnected.`
      );
    } else {
      issues.push('SENSOR_FAULT: Hardware fault / disconnected wire flagged; inspect probe.');
    }
  } else if (calibrationStatus === 'UNCALIBRATED') {
    issues.push(UNCALIBRATED_WARNING);
  } else if (calibrationStatus === 'CALIBRATION_IN_PROGRESS') {
    const missingRef =
      dryAdcRef === null
        ? 'Dry air (0%)'
        : wetAdcRef === null
        ? 'Wet saturated (100%)'
        : 'second';
    issues.push(
      `CALIBRATION_IN_PROGRESS: One reference point set; awaiting ${missingRef} ADC calibration point.`
    );
  }

  if (
    resolvedAdc !== null &&
    (Number.isNaN(resolvedAdc) || resolvedAdc < 0 || resolvedAdc > 4095)
  ) {
    adcValid = false;
    issues.push(`ADC reading (${resolvedAdc}) exceeds 12-bit hardware limits (0–4095).`);
  }

  if (
    Number.isNaN(params.moisture) ||
    params.moisture <= 5 ||
    params.moisture >= 95
  ) {
    issues.push(
      `Moisture reading (${Number.isNaN(params.moisture) ? 'invalid' : `${params.moisture}%`}) falls outside plausible field bounds (>5% and <95%).`
    );
  }

  const calibrated = calibrationStatus === 'CALIBRATED';

  return {
    valid: issues.length === 0,
    adcValid,
    adcValue: resolvedAdc,
    dryAdcRef,
    wetAdcRef,
    calibrationStatus,
    calibrated,
    effectiveSensorStatus: params.sensorStatus,
    dataConfidenceLabel: getDataConfidenceLabel(
      params.dataSource,
      params.systemMode,
      params.sensorStatus,
      calibrationStatus
    ),
    issues,
  };
}

/**
 * Module 2: SoilIntelligenceModule
 * Soil pH is strictly diagnostic — NEVER triggers irrigation.
 */
export function evaluateSoilIntelligence(params: {
  soilType: SoilType;
  moisture: number;
  soilPh?: number | null;
}): SoilIntelligenceOutput {
  const benchmark = getSoilBenchmark(params.soilType);
  const moisture = Number.isFinite(params.moisture) ? params.moisture : 0;

  const awc = Math.max(1, benchmark.fcPct - benchmark.pwpPct);
  const availableRemainingPct = Math.round(
    Math.max(0, Math.min(100, ((moisture - benchmark.pwpPct) / awc) * 100))
  );
  const depletionPctOfAWC = Math.round(
    Math.max(0, Math.min(100, ((benchmark.fcPct - moisture) / awc) * 100))
  );

  let moistureZone: SoilIntelligenceOutput['moistureZone'] = 'Adequate';
  if (moisture >= benchmark.fcPct) {
    moistureZone = 'Saturated / Above FC';
  } else if (depletionPctOfAWC >= 60) {
    moistureZone = 'Critical Deficit';
  } else if (depletionPctOfAWC >= 30) {
    moistureZone = 'Depleting';
  }

  const phValue =
    params.soilPh === undefined || params.soilPh === null || Number.isNaN(params.soilPh)
      ? null
      : params.soilPh;
  const phClassification = classifySoilPh(phValue);
  const phDiagnosticNote =
    phValue === null
      ? 'Not recorded. Soil pH is diagnostic only and never triggers irrigation.'
      : `pH ${phValue} (${phClassification}) — soil health diagnostic only; never triggers irrigation.`;

  return {
    soilType: benchmark.soilType,
    soilLabel: benchmark.label,
    fcPct: benchmark.fcPct,
    pwpPct: benchmark.pwpPct,
    awcPct: benchmark.awcPct,
    infiltrationFactor: benchmark.infiltrationFactor,
    currentMoisturePct: moisture,
    availableRemainingPct,
    depletionPctOfAWC,
    moistureZone,
    drainageClass: benchmark.drainageClass,
    phValue,
    phClassification,
    phDiagnosticNote,
    benchmarkTag: benchmark.benchmarkTag,
  };
}

/**
 * Module 3: CropIntelligenceModule (Variety-Aware)
 */
export function evaluateCropIntelligence(params: {
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  madOverridePct?: number;
}): CropIntelligenceOutput {
  const varietyProfile = resolveVarietyProfile(params.cropType, params.variety);
  const stageBench = varietyProfile.stages[params.growthStage];
  const madTargetPct =
    params.madOverridePct !== undefined && Number.isFinite(params.madOverridePct)
      ? Math.max(10, Math.min(80, Math.round(params.madOverridePct)))
      : stageBench.madTargetPct;

  return {
    cropType: params.cropType,
    variety: params.variety || varietyProfile.varietyName,
    varietyProfileLabel: varietyProfile.profileLabel,
    isVarietySpecific: varietyProfile.isVarietySpecific,
    canopyNote: varietyProfile.canopyNote,
    growthStage: params.growthStage,
    stageDisplayLabel: stageBench.displayLabel,
    madMinPct: stageBench.madMinPct,
    madMaxPct: stageBench.madMaxPct,
    madTargetPct,
    kcValue: stageBench.kcValue,
    kcMin: stageBench.kcMin,
    kcMax: stageBench.kcMax,
    frameworkReference: varietyProfile.frameworkReference,
    benchmarkTag: stageBench.benchmarkTag,
  };
}

/**
 * Module 4: WeatherIntelligenceModule
 * Computes real ETo -> ETc = Kc × ETo and Effective Rain = Total Rain × Infiltration Factor.
 * Never fabricates ETo/ETc when weather inputs are missing.
 */
export function evaluateWeatherIntelligence(params: {
  weather: WeatherState;
  soilType: SoilType;
  kcValue: number;
}): WeatherIntelligenceOutput {
  const { weather, soilType, kcValue } = params;
  const soilBench = getSoilBenchmark(soilType);
  const infiltrationFactor = soilBench.infiltrationFactor;
  const etoMmDay = calculateReferenceETo(weather);

  if (
    !weather.weatherAvailable ||
    weather.rainfallMm === null ||
    Number.isNaN(weather.rainfallMm) ||
    etoMmDay === null
  ) {
    return {
      weatherAvailable: false,
      etAvailable: false,
      etoMmDay: null,
      etcMmDay: null,
      highEtcEscalationEligible: false,
      etFallbackNote: ET_FALLBACK_MESSAGE,
      rainfallMm: null,
      infiltrationFactor,
      effectiveRainfallMm: null,
      effectiveRainThresholdMm: EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
      rainHoldTriggered: false,
      lightRainIgnored: false,
      temperatureC: weather.temperatureC,
      tempMinC: weather.tempMinC,
      tempMaxC: weather.tempMaxC,
      humidityPct: weather.humidityPct,
      windSpeedKmh: weather.windSpeedKmh,
      solarRadiationMJm2: weather.solarRadiationMJm2,
      conditions: weather.conditions || 'Forecast Unavailable',
      impactSummary: ET_FALLBACK_MESSAGE,
    };
  }

  const etcMmDay = Math.round(kcValue * etoMmDay * 100) / 100;
  const highEtcEscalationEligible = etcMmDay > HIGH_ETC_THRESHOLD_MM_DAY;
  const effectiveRainfallMm =
    Math.round(weather.rainfallMm * infiltrationFactor * 100) / 100;
  const rainHoldTriggered = effectiveRainfallMm >= EFFECTIVE_RAIN_HOLD_THRESHOLD_MM;
  const lightRainIgnored =
    weather.rainfallMm > 0 && weather.rainfallMm < LIGHT_RAIN_IGNORE_THRESHOLD_MM;

  const impactSummary = rainHoldTriggered
    ? `${weather.rainfallMm} mm × ${infiltrationFactor} (${soilType}) = ${effectiveRainfallMm} mm effective rain (≥${EFFECTIVE_RAIN_HOLD_THRESHOLD_MM} mm). ${RAIN_HOLD_MESSAGE}.`
    : lightRainIgnored
    ? `Light rain (${weather.rainfallMm} mm < ${LIGHT_RAIN_IGNORE_THRESHOLD_MM} mm) yields ${effectiveRainfallMm} mm effective; does not override urgent irrigation.`
    : weather.rainfallMm > 0
    ? `${weather.rainfallMm} mm × ${infiltrationFactor} = ${effectiveRainfallMm} mm effective rain (below ${EFFECTIVE_RAIN_HOLD_THRESHOLD_MM} mm hold threshold). ETc = ${etcMmDay} mm/day.`
    : `ETo ${etoMmDay} mm/day × Kc ${kcValue.toFixed(2)} = ETc ${etcMmDay} mm/day${highEtcEscalationEligible ? ' (High demand > 6 mm/day)' : ''}.`;

  return {
    weatherAvailable: true,
    etAvailable: true,
    etoMmDay,
    etcMmDay,
    highEtcEscalationEligible,
    etFallbackNote: null,
    rainfallMm: weather.rainfallMm,
    infiltrationFactor,
    effectiveRainfallMm,
    effectiveRainThresholdMm: EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
    rainHoldTriggered,
    lightRainIgnored,
    temperatureC: weather.temperatureC,
    tempMinC: weather.tempMinC,
    tempMaxC: weather.tempMaxC,
    humidityPct: weather.humidityPct,
    windSpeedKmh: weather.windSpeedKmh,
    solarRadiationMJm2: weather.solarRadiationMJm2,
    conditions: weather.conditions,
    impactSummary,
  };
}

/**
 * Module 5: Synthesizer / Decision Gate (ARVUM 2.2)
 */
export function synthesizeFieldDecision(
  input: EvaluatePipelineInput
): RecommendationResult {
  const dataIntegrity = evaluateDataIntegrity({
    moisture: input.moisture,
    adcValue: input.adcValue,
    dryAdcRef: input.dryAdcRef,
    wetAdcRef: input.wetAdcRef,
    calibrationStatus: input.calibrationStatus,
    sensorCalibrated: input.sensorCalibrated,
    sensorStatus: input.sensorStatus,
    dataSource: input.dataSource,
    systemMode: input.systemMode,
  });

  const soilIntelligence = evaluateSoilIntelligence({
    soilType: input.soilType,
    moisture: input.moisture,
    soilPh: input.soilPh,
  });

  const cropIntelligence = evaluateCropIntelligence({
    cropType: input.cropType,
    variety: input.variety,
    growthStage: input.growthStage,
    madOverridePct: input.madOverridePct,
  });

  const weatherIntelligence = evaluateWeatherIntelligence({
    weather: input.weather,
    soilType: input.soilType,
    kcValue: cropIntelligence.kcValue,
  });

  const missingVariables: string[] = [];
  if (!weatherIntelligence.weatherAvailable) {
    missingVariables.push('Weather forecast / temperature / humidity / wind (ETo unavailable)');
  }
  if (!dataIntegrity.calibrated) {
    missingVariables.push(`Sensor calibration (${dataIntegrity.calibrationStatus})`);
  }
  if (soilIntelligence.phValue === null) {
    missingVariables.push('Soil pH (optional diagnostic only)');
  }

  const uncertainties: string[] = [
    `${cropIntelligence.benchmarkTag} & ${soilIntelligence.benchmarkTag} — Values derive from public FAO-56 literature structure or demonstration defaults; local field calibration is still pending.`,
  ];
  if (!cropIntelligence.isVarietySpecific) {
    uncertainties.push(cropIntelligence.varietyProfileLabel);
  }
  if (weatherIntelligence.etFallbackNote) {
    uncertainties.push(weatherIntelligence.etFallbackNote);
  }
  if (dataIntegrity.dataConfidenceLabel === '[Simulated Mode]') {
    uncertainties.push('Simulated prototype readings — no live ESP32 hardware connected.');
  }

  // Gate 1: Data Integrity & 4-State Sensor Calibration Matrix
  if (!dataIntegrity.valid) {
    return {
      status: 'REVIEW',
      explanation: dataIntegrity.issues[0],
      nextStep:
        dataIntegrity.calibrationStatus === 'UNCALIBRATED'
          ? 'Record dry (air) and wet (saturated) ADC reference points in Hardware & Simulation or Field Manager before trusting moisture %.'
          : dataIntegrity.calibrationStatus === 'CALIBRATION_IN_PROGRESS'
          ? 'Complete the second ADC calibration point to switch status to CALIBRATED.'
          : 'Inspect probe wiring, check ADC bounds (50–4050), or switch to Manual Entry before authorising irrigation.',
      triggeredRule: 1,
      ruleLabel: 'Gate 1 · Sensor Calibration & Integrity',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        missingVariables,
        uncertainties,
        preStressEscalated: false,
        pipelineStep: 'DataIntegrity',
      },
    };
  }

  // Gate 2: Effective Rainfall Conservation Hold (Effective Rain >= 5 mm)
  if (weatherIntelligence.rainHoldTriggered) {
    return {
      status: 'WAIT',
      explanation: `${RAIN_HOLD_MESSAGE} (${weatherIntelligence.rainfallMm} mm × ${weatherIntelligence.infiltrationFactor} = ${weatherIntelligence.effectiveRainfallMm} mm effective rain ≥ ${EFFECTIVE_RAIN_HOLD_THRESHOLD_MM} mm).`,
      nextStep:
        'Hold irrigation and re-evaluate soil moisture depletion after the forecast rainfall event passes.',
      triggeredRule: 2,
      ruleLabel: 'Gate 2 · Effective Rainfall Override',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        missingVariables,
        uncertainties,
        preStressEscalated: false,
        pipelineStep: 'WeatherOverride',
      },
    };
  }

  // Gate 3A: Direct Soil AWC Depletion >= MAD
  if (soilIntelligence.depletionPctOfAWC >= cropIntelligence.madTargetPct) {
    return {
      status: 'IRRIGATE',
      explanation: weatherIntelligence.etAvailable
        ? `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) meets/exceeds ${cropIntelligence.stageDisplayLabel} MAD (${cropIntelligence.madTargetPct}%). Daily ETc: ${weatherIntelligence.etcMmDay} mm/day.`
        : `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) exceeds Static MAD (${cropIntelligence.madTargetPct}%). ${ET_FALLBACK_MESSAGE}`,
      nextStep:
        'Farmer should inspect field conditions and click Review & Authorise to record approval or dismissal.',
      triggeredRule: 3,
      ruleLabel: 'Gate 3 · AWC Depletion vs Crop MAD',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        missingVariables,
        uncertainties,
        preStressEscalated: false,
        pipelineStep: 'SoilCropDepletion',
      },
    };
  }

  // Gate 3B: High Daily ETc (> 6 mm/day) Pre-Stress Escalation (within 3% of MAD)
  if (
    weatherIntelligence.highEtcEscalationEligible &&
    soilIntelligence.depletionPctOfAWC >= cropIntelligence.madTargetPct - PRE_STRESS_MARGIN_PCT
  ) {
    return {
      status: 'IRRIGATE',
      explanation: `Pre-stress escalation: High daily ETc (${weatherIntelligence.etcMmDay} mm/day > ${HIGH_ETC_THRESHOLD_MM_DAY} mm/day) with depletion (${soilIntelligence.depletionPctOfAWC}%) within ${PRE_STRESS_MARGIN_PCT}% of MAD (${cropIntelligence.madTargetPct}%).`,
      nextStep:
        'Review proactively before rapid evapotranspiration pushes the root zone below MAD.',
      triggeredRule: 3,
      ruleLabel: 'Gate 3B · High-ETc Pre-Stress Escalation',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        missingVariables,
        uncertainties,
        preStressEscalated: true,
        pipelineStep: 'HighETcPreStress',
      },
    };
  }

  // Gate 4: Adequate Available Water
  return {
    status: 'WAIT',
    explanation:
      soilIntelligence.currentMoisturePct >= soilIntelligence.fcPct
        ? `${soilIntelligence.soilType} reading (${soilIntelligence.currentMoisturePct}%) is at/above Field Capacity (${soilIntelligence.fcPct}%) — no irrigation needed.`
        : `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) remains below ${cropIntelligence.stageDisplayLabel} MAD (${cropIntelligence.madTargetPct}%)${weatherIntelligence.etAvailable ? ` (ETc ${weatherIntelligence.etcMmDay} mm/day)` : ''}.`,
    nextStep: weatherIntelligence.etAvailable
      ? 'Continue routine monitoring; no irrigation recommended at this reading.'
      : 'Continue monitoring and verify local weather conditions manually (ETo unavailable).',
    triggeredRule: 4,
    ruleLabel: 'Gate 4 · Adequate Available Water',
    diagnostics: {
      dataIntegrity,
      soilIntelligence,
      cropIntelligence,
      weatherIntelligence,
      missingVariables,
      uncertainties,
      preStressEscalated: false,
      pipelineStep: 'AdequateMoisture',
    },
  };
}

export function evaluateFieldRecord(
  field: FieldRecord,
  weather: WeatherState,
  systemMode: SystemMode
): RecommendationResult {
  const effectiveSensorStatus = getEffectiveSensorStatus(field, systemMode);
  return synthesizeFieldDecision({
    moisture: field.moisture,
    adcValue: field.adcValue,
    dryAdcRef: field.dryAdcRef,
    wetAdcRef: field.wetAdcRef,
    calibrationStatus: field.calibrationStatus,
    sensorCalibrated: field.sensorCalibrated,
    sensorStatus: effectiveSensorStatus,
    soilType: field.soilType,
    soilPh: field.soilPh,
    cropType: field.cropType,
    variety: field.variety,
    growthStage: field.growthStage,
    madOverridePct: field.baselineThreshold,
    weather,
    dataSource: field.dataSource,
    systemMode,
  });
}

/**
 * In-Browser Automated Audit & Validation Test Suite (ARVUM 2.2)
 */
export function runValidationTestSuite(): ValidationAssertionResult[] {
  // Test 1: Thompson Seedless vs Generic Grape Kc
  const thompson = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
  });
  const genericGrape = evaluateCropIntelligence({
    cropType: 'Grapes',
    variety: 'Unknown Variety',
    growthStage: 'Flowering/Fruit Set',
  });
  const t1Pass =
    thompson.isVarietySpecific &&
    !genericGrape.isVarietySpecific &&
    thompson.kcValue > genericGrape.kcValue &&
    genericGrape.varietyProfileLabel.includes('General Grape Benchmark');

  // Test 2: ETc calculation with valid weather + graceful soil-only fallback when missing
  const withWeather = synthesizeFieldDecision({
    moisture: 28,
    adcValue: moistureToDemoAdc(28),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
    weather: WEATHER_PRESETS.heatwave,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const noWeather = synthesizeFieldDecision({
    moisture: 28,
    adcValue: moistureToDemoAdc(28),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
    weather: WEATHER_PRESETS.incomplete,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const t2Pass =
    withWeather.diagnostics.weatherIntelligence.etAvailable &&
    (withWeather.diagnostics.weatherIntelligence.etcMmDay ?? 0) > 0 &&
    !noWeather.diagnostics.weatherIntelligence.etAvailable &&
    noWeather.diagnostics.weatherIntelligence.etcMmDay === null &&
    noWeather.diagnostics.weatherIntelligence.etFallbackNote === ET_FALLBACK_MESSAGE;

  // Test 3: UNCALIBRATED immediately forces REVIEW with exact warning
  const uncal = synthesizeFieldDecision({
    moisture: 24,
    adcValue: moistureToDemoAdc(24),
    dryAdcRef: null,
    wetAdcRef: null,
    calibrationStatus: 'UNCALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Clay/Vertisol',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const t3Pass =
    uncal.status === 'REVIEW' && uncal.explanation === UNCALIBRATED_WARNING;

  // Test 4: Heavy rain (12mm) on dry Clay computes Effective Rain = 7.8 mm -> WAIT
  const heavyRain = synthesizeFieldDecision({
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
  const t4Pass =
    heavyRain.status === 'WAIT' &&
    heavyRain.diagnostics.weatherIntelligence.effectiveRainfallMm === 7.8;

  // Test 5: All three states (IRRIGATE, WAIT, REVIEW) produced
  const irrCase = synthesizeFieldDecision({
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
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const allStates = new Set([irrCase.status, heavyRain.status, uncal.status]);
  const t5Pass =
    allStates.has('IRRIGATE') && allStates.has('WAIT') && allStates.has('REVIEW');

  // Test 6: Light rain (< 2 mm) does NOT override urgent IRRIGATE on heavy clay
  const lightRain = synthesizeFieldDecision({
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
    weather: WEATHER_PRESETS.drizzle,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const t6Pass =
    lightRain.status === 'IRRIGATE' &&
    lightRain.diagnostics.weatherIntelligence.lightRainIgnored;

  // Test 7: High ETc (> 6 mm/day) pre-stress escalation within 3% of MAD
  // Loamy FC=32, PWP=14, AWC=18 -> moisture 26% gives depletion = (32-26)/18 = 33.3% -> rounds to 33%, within 3% of MAD 35%
  const preStress = synthesizeFieldDecision({
    moisture: 26,
    adcValue: moistureToDemoAdc(26),
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Loamy',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Flowering/Fruit Set',
    weather: WEATHER_PRESETS.heatwave,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const t7Pass =
    preStress.status === 'IRRIGATE' && preStress.diagnostics.preStressEscalated;

  // Test 8: SENSOR_FAULT for ADC < 50 or > 4050
  const lowAdc = synthesizeFieldDecision({
    moisture: 35,
    adcValue: 18,
    dryAdcRef: DEFAULT_DRY_ADC,
    wetAdcRef: DEFAULT_WET_ADC,
    calibrationStatus: 'CALIBRATED',
    sensorStatus: 'nominal',
    soilType: 'Loamy',
    cropType: 'Grapes',
    variety: 'Thompson Seedless',
    growthStage: 'Vegetative',
    weather: WEATHER_PRESETS.dry,
    dataSource: 'Simulated Probe',
    systemMode: 'simulation',
  });
  const t8Pass =
    lowAdc.status === 'REVIEW' &&
    lowAdc.diagnostics.dataIntegrity.calibrationStatus === 'SENSOR_FAULT';

  return [
    {
      id: 'test-1-variety-kc',
      title: 'Test 1 · Variety-Aware Kc (Thompson Seedless vs Generic Grape)',
      passed: t1Pass,
      expected: 'Thompson Seedless Kc > Generic Kc + fallback label shown',
      actual: `Thompson Kc=${thompson.kcValue.toFixed(2)} vs Generic Kc=${genericGrape.kcValue.toFixed(2)}`,
      detail: genericGrape.varietyProfileLabel,
    },
    {
      id: 'test-2-etc-fallback',
      title: 'Test 2 · ETc = Kc × ETo & Graceful Missing-Weather Fallback',
      passed: t2Pass,
      expected: 'Valid weather yields ETc > 0; missing weather returns null ETc + fallback log',
      actual: `ETc=${withWeather.diagnostics.weatherIntelligence.etcMmDay} mm/d · Fallback ETc=${String(noWeather.diagnostics.weatherIntelligence.etcMmDay)}`,
      detail: noWeather.diagnostics.weatherIntelligence.etFallbackNote || '—',
    },
    {
      id: 'test-3-uncalibrated',
      title: 'Test 3 · UNCALIBRATED Sensor Forces REVIEW',
      passed: t3Pass,
      expected: 'Status REVIEW with uncalibrated ADC warning',
      actual: `Status=${uncal.status}`,
      detail: uncal.explanation,
    },
    {
      id: 'test-4-effective-rain',
      title: 'Test 4 · Heavy Rain Effective Precipitation (12 mm × 0.65 Clay)',
      passed: t4Pass,
      expected: 'Effective Rain = 7.8 mm ≥ 5 mm → WAIT',
      actual: `Eff=${heavyRain.diagnostics.weatherIntelligence.effectiveRainfallMm} mm → ${heavyRain.status}`,
      detail: heavyRain.explanation,
    },
    {
      id: 'test-5-three-states',
      title: 'Test 5 · All Three Advisory States Produced',
      passed: t5Pass,
      expected: 'IRRIGATE, WAIT, and REVIEW all reachable',
      actual: `Produced: ${Array.from(allStates).join(', ')}`,
      detail: 'Strict 3-state contract preserved across all evaluation paths.',
    },
    {
      id: 'test-6-light-rain',
      title: 'Audit 6 · Light Drizzle (< 2 mm) Does Not Suppress Clay IRRIGATE',
      passed: t6Pass,
      expected: '1.5 mm drizzle on dry Clay remains IRRIGATE',
      actual: `Status=${lightRain.status} (eff=${lightRain.diagnostics.weatherIntelligence.effectiveRainfallMm} mm)`,
      detail: lightRain.diagnostics.weatherIntelligence.impactSummary,
    },
    {
      id: 'test-7-high-etc-escalation',
      title: 'Audit 7 · High ETc (> 6 mm/day) Pre-Stress Escalation',
      passed: t7Pass,
      expected: '33% depletion (within 3% of 35% MAD) + ETc > 6 → IRRIGATE',
      actual: `ETc=${preStress.diagnostics.weatherIntelligence.etcMmDay} mm/d → ${preStress.status} (escalated=${preStress.diagnostics.preStressEscalated})`,
      detail: preStress.explanation,
    },
    {
      id: 'test-8-sensor-fault-adc',
      title: 'Audit 8 · ADC < 50 / > 4050 Forces SENSOR_FAULT → REVIEW',
      passed: t8Pass,
      expected: 'ADC=18 → SENSOR_FAULT & REVIEW',
      actual: `CalStatus=${lowAdc.diagnostics.dataIntegrity.calibrationStatus} → ${lowAdc.status}`,
      detail: lowAdc.explanation,
    },
  ];
}

export function buildSnapshotKey(
  moisture: number,
  madPct: number,
  rainfallMm: number | null,
  sensorStatus: SensorStatus,
  soilType: SoilType,
  calibrationStatus: CalibrationStatus
): string {
  return `${moisture}|${madPct}|${rainfallMm ?? 'NA'}|${sensorStatus}|${soilType}|${calibrationStatus}`;
}

export function calculateFarmSummary(
  fields: FieldRecord[],
  evaluations: RecommendationResult[]
): {
  totalAreaHectares: number;
  fieldsMonitored: number;
  irrigateCount: number;
  waitCount: number;
  reviewCount: number;
} {
  const totalAreaHectares =
    Math.round(
      fields.reduce(
        (sum, f) => sum + convertAreaToHectares(f.areaValue, f.areaUnit),
        0
      ) * 100
    ) / 100;

  let irrigateCount = 0;
  let waitCount = 0;
  let reviewCount = 0;
  for (const ev of evaluations) {
    if (ev.status === 'IRRIGATE') irrigateCount += 1;
    else if (ev.status === 'WAIT') waitCount += 1;
    else reviewCount += 1;
  }

  return {
    totalAreaHectares,
    fieldsMonitored: fields.length,
    irrigateCount,
    waitCount,
    reviewCount,
  };
}

export function createAuditEntry(params: {
  field: FieldRecord;
  rainfallMm: number | null;
  recommendation: RecommendationStatus;
  farmerAction: 'Approved' | 'Dismissed' | 'Pending';
  dataSourceTag: DataSourceTag;
  effectiveMoisture: number | null;
  note: string;
}): AuditLogEntry {
  return {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleString('en-IN'),
    fieldId: params.field.id,
    fieldName: params.field.name,
    moisturePct: params.effectiveMoisture,
    rainfallMm: params.rainfallMm,
    recommendation: params.recommendation,
    farmerAction: params.farmerAction,
    dataSourceTag: params.dataSourceTag,
    note: params.note,
  };
}

export function getStatusStyles(status: RecommendationStatus): {
  label: RecommendationStatus;
  text: string;
  bg: string;
  border: string;
  dot: string;
  accentHex: string;
  badgeBg: string;
} {
  switch (status) {
    case 'IRRIGATE':
      return {
        label: 'IRRIGATE',
        text: 'text-[#064e3b]',
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
        dot: 'bg-[#10b981]',
        accentHex: '#10b981',
        badgeBg: 'bg-emerald-100 text-[#064e3b] border-emerald-200',
      };
    case 'WAIT':
      return {
        label: 'WAIT',
        text: 'text-blue-900',
        bg: 'bg-blue-50',
        border: 'border-blue-200',
        dot: 'bg-blue-600',
        accentHex: '#2563eb',
        badgeBg: 'bg-blue-100 text-blue-900 border-blue-200',
      };
    case 'REVIEW':
      return {
        label: 'REVIEW',
        text: 'text-amber-900',
        bg: 'bg-amber-50',
        border: 'border-amber-200',
        dot: 'bg-amber-500',
        accentHex: '#d97706',
        badgeBg: 'bg-amber-100 text-amber-900 border-amber-200',
      };
  }
}

export function formatDynamicDateTime(date: Date): string {
  const datePart = date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return `${datePart} · ${timePart}`;
}

export function formatReadingTime(date: Date): string {
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

// Re-exported for convenience where callers import tag labels
export { BENCHMARK_FAO_TAG };
