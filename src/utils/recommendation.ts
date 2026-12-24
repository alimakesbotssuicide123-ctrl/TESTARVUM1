import {
  BENCHMARK_TAG,
  EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
  getCropBenchmark,
  getSoilBenchmark,
  moistureToDemoAdc,
} from '../data/simulationData';
import {
  AreaUnit,
  AuditLogEntry,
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
  WeatherIntelligenceOutput,
  WeatherState,
} from '../types/arvum';

export interface EvaluatePipelineInput {
  moisture: number;
  adcValue?: number | null;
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
  field: Pick<FieldRecord, 'sensorStatus' | 'dataSource'>,
  systemMode: SystemMode
): SensorStatus {
  if (field.sensorStatus === 'fault') return 'fault';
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
  calibrated: boolean
): DataConfidenceLabel {
  if (systemMode === 'manual' || fieldSource === 'Manual Entry') {
    return '[Manual Entry]';
  }
  if (
    systemMode === 'live' &&
    fieldSource === 'Live ESP32 Pin' &&
    effectiveSensorStatus === 'nominal' &&
    calibrated
  ) {
    return '[Verified Local Sensor]';
  }
  return '[Simulated Mode]';
}

/**
 * Module 1: DataIntegrityModule
 * Validates ADC range (0-4095), calibration state, sensor link status, and moisture sanity bounds.
 */
export function evaluateDataIntegrity(params: {
  moisture: number;
  adcValue?: number | null;
  sensorCalibrated?: boolean;
  sensorStatus: SensorStatus;
  dataSource: DataSourceType;
  systemMode: SystemMode;
}): DataIntegrityOutput {
  const calibrated = params.sensorCalibrated !== false;
  const resolvedAdc =
    params.adcValue !== undefined
      ? params.adcValue
      : params.sensorStatus === 'offline'
      ? null
      : moistureToDemoAdc(params.moisture);

  const issues: string[] = [];
  let adcValid = true;

  if (params.sensorStatus === 'offline') {
    issues.push(
      'Sensor offline or not paired with an ESP32 hardware device.'
    );
    adcValid = false;
  }

  if (params.sensorStatus === 'fault') {
    issues.push(
      'Sensor fault / disconnected wire flagged; inspect probe and cabling.'
    );
  }

  if (
    resolvedAdc !== null &&
    (Number.isNaN(resolvedAdc) || resolvedAdc < 0 || resolvedAdc > 4095)
  ) {
    adcValid = false;
    issues.push(
      `ADC reading (${resolvedAdc}) is outside 12-bit ESP32 bounds (0–4095).`
    );
  } else if (
    resolvedAdc === 0 &&
    params.sensorStatus !== 'offline' &&
    params.dataSource !== 'Manual Entry'
  ) {
    adcValid = false;
    issues.push('ADC reading is 0 (possible open-circuit or disconnected wire).');
  } else if (resolvedAdc === 4095 && params.dataSource !== 'Manual Entry') {
    adcValid = false;
    issues.push('ADC reading saturated at 4095 (possible short or dry-air probe).');
  }

  if (!calibrated) {
    issues.push(
      'Sensor calibration missing; complete wet/dry calibration before relying on moisture %.'
    );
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

  const dataConfidenceLabel = getDataConfidenceLabel(
    params.dataSource,
    params.systemMode,
    params.sensorStatus,
    calibrated
  );

  return {
    valid: issues.length === 0,
    adcValid,
    adcValue: resolvedAdc,
    calibrated,
    effectiveSensorStatus: params.sensorStatus,
    dataConfidenceLabel,
    issues,
  };
}

/**
 * Module 2: SoilIntelligenceModule
 * Maps soil texture to FC / PWP / AWC and calculates moisture depletion % of AWC.
 * Soil pH is evaluated strictly as a diagnostic soil-health indicator — NEVER an irrigation trigger.
 */
export function evaluateSoilIntelligence(params: {
  soilType: SoilType;
  moisture: number;
  soilPh?: number | null;
}): SoilIntelligenceOutput {
  const benchmark = getSoilBenchmark(params.soilType);
  const moisture = Number.isFinite(params.moisture) ? params.moisture : 0;

  const awc = Math.max(1, benchmark.fcPct - benchmark.pwpPct);
  const rawRemaining = ((moisture - benchmark.pwpPct) / awc) * 100;
  const availableRemainingPct = Math.round(Math.max(0, Math.min(100, rawRemaining)));
  const rawDepletion = ((benchmark.fcPct - moisture) / awc) * 100;
  const depletionPctOfAWC = Math.round(Math.max(0, Math.min(100, rawDepletion)));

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
      : phClassification === 'Acidic'
      ? `pH ${phValue} (Acidic) — soil health diagnostic only; never triggers irrigation.`
      : phClassification === 'Alkaline'
      ? `pH ${phValue} (Alkaline) — soil health diagnostic only; never triggers irrigation.`
      : `pH ${phValue} (Neutral) — soil health diagnostic only; never triggers irrigation.`;

  return {
    soilType: benchmark.soilType,
    soilLabel: benchmark.label,
    fcPct: benchmark.fcPct,
    pwpPct: benchmark.pwpPct,
    awcPct: benchmark.awcPct,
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
 * Module 3: CropIntelligenceModule
 * Retrieves demonstration Kc and MAD (%) thresholds for crop, variety, and growth stage.
 */
export function evaluateCropIntelligence(params: {
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  madOverridePct?: number;
}): CropIntelligenceOutput {
  const cropBench = getCropBenchmark(params.cropType);
  const stageBench = cropBench.stages[params.growthStage];
  const madTargetPct =
    params.madOverridePct !== undefined && Number.isFinite(params.madOverridePct)
      ? Math.max(10, Math.min(80, Math.round(params.madOverridePct)))
      : stageBench.madTargetPct;

  return {
    cropType: cropBench.cropType,
    variety: params.variety || cropBench.defaultVariety,
    growthStage: params.growthStage,
    stageDisplayLabel: stageBench.displayLabel,
    madMinPct: stageBench.madMinPct,
    madMaxPct: stageBench.madMaxPct,
    madTargetPct,
    kcMin: stageBench.kcMin,
    kcMax: stageBench.kcMax,
    frameworkReference: cropBench.frameworkReference,
    benchmarkTag: stageBench.benchmarkTag,
  };
}

/**
 * Module 4: WeatherIntelligenceModule
 * Computes runoff- and evaporation-adjusted effective rainfall instead of a rigid raw-rain cutoff.
 * Gracefully degrades when weather forecast data is missing or incomplete.
 */
export function evaluateWeatherIntelligence(params: {
  weather: WeatherState;
  soilType: SoilType;
}): WeatherIntelligenceOutput {
  const { weather, soilType } = params;

  if (
    !weather.weatherAvailable ||
    weather.rainfallMm === null ||
    Number.isNaN(weather.rainfallMm)
  ) {
    return {
      weatherAvailable: false,
      rainfallMm: null,
      effectiveRainfallMm: null,
      effectiveRainThresholdMm: EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
      rainHoldTriggered: false,
      temperatureC: weather.temperatureC,
      humidityPct: weather.humidityPct,
      windSpeedKmh: weather.windSpeedKmh,
      evaporativeDemand: 'Unknown',
      conditions: weather.conditions || 'Forecast Unavailable',
      impactSummary:
        'Forecast weather data is unavailable. Falling back to conservative soil-only evaluation.',
    };
  }

  const soilBench = getSoilBenchmark(soilType);
  const temp = weather.temperatureC ?? 28;
  const rh = weather.humidityPct ?? 60;
  const wind = weather.windSpeedKmh ?? 12;

  let evaporativeDemand: WeatherIntelligenceOutput['evaporativeDemand'] = 'Moderate';
  if (temp >= 31 && rh <= 55) evaporativeDemand = 'High';
  else if (temp <= 26 && rh >= 75) evaporativeDemand = 'Low';

  const infiltrationFactor = 1 - soilBench.runoffFactor;
  const evapRetentionFactor = evaporativeDemand === 'High' ? 0.85 : 0.95;
  const rawEffective =
    weather.rainfallMm > 0
      ? weather.rainfallMm * infiltrationFactor * evapRetentionFactor
      : 0;
  const effectiveRainfallMm = Math.round(rawEffective * 10) / 10;

  const rainHoldTriggered = effectiveRainfallMm >= EFFECTIVE_RAIN_HOLD_THRESHOLD_MM;

  const impactSummary = rainHoldTriggered
    ? `${weather.rainfallMm} mm forecast rain yields ~${effectiveRainfallMm} mm effective rainfall (${soilType} infiltration); triggers water-conservation hold (≥${EFFECTIVE_RAIN_HOLD_THRESHOLD_MM} mm).`
    : weather.rainfallMm > 0
    ? `${weather.rainfallMm} mm light rain yields ~${effectiveRainfallMm} mm effective rainfall; insufficient to override soil deficit.`
    : `No forecast rain (0 mm) with ${evaporativeDemand.toLowerCase()} evaporative demand (${temp}°C, ${rh}% RH, ${wind} km/h).`;

  return {
    weatherAvailable: true,
    rainfallMm: weather.rainfallMm,
    effectiveRainfallMm,
    effectiveRainThresholdMm: EFFECTIVE_RAIN_HOLD_THRESHOLD_MM,
    rainHoldTriggered,
    temperatureC: temp,
    humidityPct: rh,
    windSpeedKmh: wind,
    evaporativeDemand,
    conditions: weather.conditions,
    impactSummary,
  };
}

/**
 * Module 5: Synthesizer / Decision Gate
 * Executes all modules in strict priority order and strictly outputs IRRIGATE | WAIT | REVIEW.
 */
export function synthesizeFieldDecision(
  input: EvaluatePipelineInput
): RecommendationResult {
  const dataIntegrity = evaluateDataIntegrity({
    moisture: input.moisture,
    adcValue: input.adcValue,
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
  });

  const uncertainties: string[] = [
    `${BENCHMARK_TAG} — Soil FC/PWP and crop Kc/MAD values are provisional demonstration ranges referencing FAO-56 concepts, not site-calibrated lab trials.`,
  ];

  if (!weatherIntelligence.weatherAvailable) {
    uncertainties.push(
      'Weather forecast data is incomplete/missing; rainfall conservation override could not be verified.'
    );
  }
  if (!dataIntegrity.calibrated) {
    uncertainties.push('Sensor calibration flag is missing or unverified.');
  }
  if (dataIntegrity.dataConfidenceLabel === '[Simulated Mode]') {
    uncertainties.push(
      'Operating on simulated prototype readings — no live ESP32 hardware telemetry connected.'
    );
  }

  // Gate 1: Data Integrity (strictly highest priority)
  if (!dataIntegrity.valid) {
    return {
      status: 'REVIEW',
      explanation: dataIntegrity.issues[0],
      nextStep:
        'Inspect probe wiring, verify ADC range (0–4095), confirm sensor calibration, or switch to Manual Entry before authorising irrigation.',
      triggeredRule: 1,
      ruleLabel: 'Gate 1 · Data Integrity Check',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        uncertainties,
        pipelineStep: 'DataIntegrity',
      },
    };
  }

  // Gate 2: Effective Rainfall Conservation Hold
  if (weatherIntelligence.rainHoldTriggered) {
    return {
      status: 'WAIT',
      explanation: `Imminent rain (${weatherIntelligence.rainfallMm} mm raw / ~${weatherIntelligence.effectiveRainfallMm} mm effective) — postpone irrigation to conserve water.`,
      nextStep:
        'Hold irrigation and re-evaluate soil moisture depletion after the forecast rainfall event passes.',
      triggeredRule: 2,
      ruleLabel: 'Gate 2 · Effective Rainfall Override',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        uncertainties,
        pipelineStep: 'WeatherOverride',
      },
    };
  }

  // Gate 3: Soil-Texture-Adjusted Moisture Depletion vs Crop Stage MAD
  if (soilIntelligence.depletionPctOfAWC >= cropIntelligence.madTargetPct) {
    return {
      status: 'IRRIGATE',
      explanation: weatherIntelligence.weatherAvailable
        ? `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) meets/exceeds ${cropIntelligence.stageDisplayLabel} MAD (${cropIntelligence.madTargetPct}%).`
        : `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) exceeds MAD (${cropIntelligence.madTargetPct}%) [soil-only fallback — weather unavailable].`,
      nextStep:
        'Farmer should inspect field conditions and click Review & Authorise to record approval or dismissal.',
      triggeredRule: 3,
      ruleLabel: 'Gate 3 · AWC Depletion vs Crop MAD',
      diagnostics: {
        dataIntegrity,
        soilIntelligence,
        cropIntelligence,
        weatherIntelligence,
        uncertainties,
        pipelineStep: 'SoilCropDepletion',
      },
    };
  }

  // Gate 4: Root-zone moisture adequate for soil texture & stage
  return {
    status: 'WAIT',
    explanation:
      soilIntelligence.currentMoisturePct >= soilIntelligence.fcPct
        ? `${soilIntelligence.soilType} reading (${soilIntelligence.currentMoisturePct}%) is at/above provisional Field Capacity (${soilIntelligence.fcPct}%) — no irrigation needed.`
        : `${soilIntelligence.soilType} depletion (${soilIntelligence.depletionPctOfAWC}% of AWC) remains below ${cropIntelligence.stageDisplayLabel} MAD (${cropIntelligence.madTargetPct}%).`,
    nextStep: weatherIntelligence.weatherAvailable
      ? 'Continue routine monitoring; no irrigation recommended at this reading.'
      : 'Continue monitoring and verify local sky/weather conditions manually since forecast data is incomplete.',
    triggeredRule: 4,
    ruleLabel: 'Gate 4 · Adequate Available Water',
    diagnostics: {
      dataIntegrity,
      soilIntelligence,
      cropIntelligence,
      weatherIntelligence,
      uncertainties,
      pipelineStep: 'AdequateMoisture',
    },
  };
}

/**
 * Convenience wrapper for evaluating a FieldRecord directly.
 */
export function evaluateFieldRecord(
  field: FieldRecord,
  weather: WeatherState,
  systemMode: SystemMode
): RecommendationResult {
  const effectiveSensorStatus = getEffectiveSensorStatus(field, systemMode);
  return synthesizeFieldDecision({
    moisture: field.moisture,
    adcValue: field.adcValue,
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

export function buildSnapshotKey(
  moisture: number,
  madPct: number,
  rainfallMm: number | null,
  sensorStatus: SensorStatus,
  soilType: SoilType,
  sensorCalibrated: boolean
): string {
  return `${moisture}|${madPct}|${rainfallMm ?? 'NA'}|${sensorStatus}|${soilType}|${sensorCalibrated}`;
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
