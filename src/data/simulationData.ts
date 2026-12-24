import {
  AreaUnit,
  AuditLogEntry,
  CropBenchmark,
  DataSourceType,
  EngineTestPresetId,
  FarmProfile,
  FieldRecord,
  GrowthStage,
  IrrigationMethod,
  SoilBenchmark,
  SoilType,
  WeatherPreset,
  WeatherState,
} from '../types/arvum';

export const STORAGE_KEY = 'arvum_v2_state';

export const BENCHMARK_TAG =
  '[Demonstration Benchmark - Pending Field Calibration]';

export const EFFECTIVE_RAIN_HOLD_THRESHOLD_MM = 4.0;

export const GROWTH_STAGES: GrowthStage[] = [
  'Initial',
  'Vegetative',
  'Flowering/Fruit Set',
  'Ripening',
];

export const IRRIGATION_METHODS: IrrigationMethod[] = [
  'Drip',
  'Sprinkler',
  'Surface',
];

export const SOIL_TYPES: SoilType[] = [
  'Clay/Vertisol',
  'Loamy',
  'Silty',
  'Sandy',
  'Mixed',
];

export const DATA_SOURCES: DataSourceType[] = [
  'Simulated Probe',
  'Manual Entry',
  'Live ESP32 Pin',
];

export const AREA_UNITS: AreaUnit[] = ['Hectares', 'Acres'];

/**
 * Structured Soil Texture Water Retention Benchmarks (VWC %)
 * Framework context: FAO-56 conceptual FC / PWP / AWC model.
 * Every value is a provisional demonstration benchmark pending field calibration.
 */
export const SOIL_BENCHMARKS: Record<SoilType, SoilBenchmark> = {
  'Clay/Vertisol': {
    soilType: 'Clay/Vertisol',
    label: 'Black Clay / Vertisol (Nashik Standard)',
    fcPct: 42,
    pwpPct: 22,
    awcPct: 20,
    runoffFactor: 0.35,
    drainageClass: 'Slow to Moderate',
    benchmarkTag: BENCHMARK_TAG,
    note: 'High water-holding capacity. 25% VWC retains only ~15% of AWC (severe deficit near wilting point).',
  },
  Loamy: {
    soilType: 'Loamy',
    label: 'Loam (Balanced Vineyard Soil)',
    fcPct: 32,
    pwpPct: 14,
    awcPct: 18,
    runoffFactor: 0.22,
    drainageClass: 'Well-drained',
    benchmarkTag: BENCHMARK_TAG,
    note: 'Balanced retention and aeration suitable for drip-irrigated vineyards and orchards.',
  },
  Silty: {
    soilType: 'Silty',
    label: 'Silty Loam',
    fcPct: 34,
    pwpPct: 15,
    awcPct: 19,
    runoffFactor: 0.28,
    drainageClass: 'Moderate',
    benchmarkTag: BENCHMARK_TAG,
    note: 'Good available water capacity; monitor infiltration under heavy rainfall.',
  },
  Sandy: {
    soilType: 'Sandy',
    label: 'Sandy / Shallow Red Soil',
    fcPct: 18,
    pwpPct: 7,
    awcPct: 11,
    runoffFactor: 0.12,
    drainageClass: 'Rapid / Fast',
    benchmarkTag: BENCHMARK_TAG,
    note: 'Low retention and fast drainage. 25% VWC exceeds field capacity (adequate/wet).',
  },
  Mixed: {
    soilType: 'Mixed',
    label: 'Mixed / Unclassified Texture',
    fcPct: 30,
    pwpPct: 14,
    awcPct: 16,
    runoffFactor: 0.24,
    drainageClass: 'Moderate',
    benchmarkTag: BENCHMARK_TAG,
    note: 'Provisional composite benchmark until a laboratory soil texture test is recorded.',
  },
};

/**
 * Structured Agronomic Parameter Benchmark Database
 * Embedded, transparent provisional ranges referencing FAO-56 concepts.
 */
export const CROP_BENCHMARKS: Record<string, CropBenchmark> = {
  Grapes: {
    cropType: 'Grapes',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Thompson Seedless',
    frameworkReference: 'FAO-56 Conceptual Structure · Provisional Demonstration Ranges',
    stages: {
      Initial: {
        stage: 'Initial',
        displayLabel: 'Shoot Growth',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.3,
        kcMax: 0.45,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      Vegetative: {
        stage: 'Vegetative',
        displayLabel: 'Vegetative Stage',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.4,
        kcMax: 0.6,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      'Flowering/Fruit Set': {
        stage: 'Flowering/Fruit Set',
        displayLabel: 'Berry Development Stage',
        madMinPct: 35,
        madMaxPct: 40,
        madTargetPct: 40,
        kcMin: 0.7,
        kcMax: 0.85,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
      Ripening: {
        stage: 'Ripening',
        displayLabel: 'Ripening / Harvest Stage',
        madMinPct: 20,
        madMaxPct: 25,
        madTargetPct: 25,
        kcMin: 0.45,
        kcMax: 0.55,
        provisionalVwcThreshold: 37,
        benchmarkTag: BENCHMARK_TAG,
      },
    },
  },
  Pomegranate: {
    cropType: 'Pomegranate',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Bhagwa',
    frameworkReference: 'FAO-56 Conceptual Structure · Provisional Demonstration Ranges',
    stages: {
      Initial: {
        stage: 'Initial',
        displayLabel: 'New Flush / Initial',
        madMinPct: 35,
        madMaxPct: 40,
        madTargetPct: 40,
        kcMin: 0.4,
        kcMax: 0.5,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
      Vegetative: {
        stage: 'Vegetative',
        displayLabel: 'Vegetative Growth',
        madMinPct: 35,
        madMaxPct: 45,
        madTargetPct: 40,
        kcMin: 0.55,
        kcMax: 0.7,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
      'Flowering/Fruit Set': {
        stage: 'Flowering/Fruit Set',
        displayLabel: 'Flowering / Fruit Set',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.75,
        kcMax: 0.9,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      Ripening: {
        stage: 'Ripening',
        displayLabel: 'Fruit Maturity / Ripening',
        madMinPct: 35,
        madMaxPct: 45,
        madTargetPct: 40,
        kcMin: 0.5,
        kcMax: 0.65,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
    },
  },
  Onion: {
    cropType: 'Onion',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Nashik Red (N-53)',
    frameworkReference: 'FAO-56 Conceptual Structure · Provisional Demonstration Ranges',
    stages: {
      Initial: {
        stage: 'Initial',
        displayLabel: 'Transplant Establishment',
        madMinPct: 25,
        madMaxPct: 30,
        madTargetPct: 30,
        kcMin: 0.45,
        kcMax: 0.6,
        provisionalVwcThreshold: 36,
        benchmarkTag: BENCHMARK_TAG,
      },
      Vegetative: {
        stage: 'Vegetative',
        displayLabel: 'Leaf Development',
        madMinPct: 25,
        madMaxPct: 30,
        madTargetPct: 28,
        kcMin: 0.7,
        kcMax: 0.9,
        provisionalVwcThreshold: 36,
        benchmarkTag: BENCHMARK_TAG,
      },
      'Flowering/Fruit Set': {
        stage: 'Flowering/Fruit Set',
        displayLabel: 'Bulb Formation',
        madMinPct: 25,
        madMaxPct: 30,
        madTargetPct: 25,
        kcMin: 0.95,
        kcMax: 1.05,
        provisionalVwcThreshold: 37,
        benchmarkTag: BENCHMARK_TAG,
      },
      Ripening: {
        stage: 'Ripening',
        displayLabel: 'Maturity / Curing',
        madMinPct: 40,
        madMaxPct: 50,
        madTargetPct: 45,
        kcMin: 0.65,
        kcMax: 0.75,
        provisionalVwcThreshold: 33,
        benchmarkTag: BENCHMARK_TAG,
      },
    },
  },
  Tomato: {
    cropType: 'Tomato',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Abhinav Hybrid',
    frameworkReference: 'FAO-56 Conceptual Structure · Provisional Demonstration Ranges',
    stages: {
      Initial: {
        stage: 'Initial',
        displayLabel: 'Establishment',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.5,
        kcMax: 0.6,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      Vegetative: {
        stage: 'Vegetative',
        displayLabel: 'Canopy Growth',
        madMinPct: 35,
        madMaxPct: 40,
        madTargetPct: 38,
        kcMin: 0.7,
        kcMax: 0.85,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
      'Flowering/Fruit Set': {
        stage: 'Flowering/Fruit Set',
        displayLabel: 'Flowering & Fruit Set',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 32,
        kcMin: 1.0,
        kcMax: 1.15,
        provisionalVwcThreshold: 36,
        benchmarkTag: BENCHMARK_TAG,
      },
      Ripening: {
        stage: 'Ripening',
        displayLabel: 'Ripening / Harvest',
        madMinPct: 35,
        madMaxPct: 45,
        madTargetPct: 40,
        kcMin: 0.75,
        kcMax: 0.9,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
    },
  },
  Other: {
    cropType: 'Other',
    region: 'General Provisional Baseline',
    defaultVariety: 'Custom Variety',
    frameworkReference: 'FAO-56 Conceptual Structure · Provisional Demonstration Ranges',
    stages: {
      Initial: {
        stage: 'Initial',
        displayLabel: 'Initial Stage',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.4,
        kcMax: 0.5,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      Vegetative: {
        stage: 'Vegetative',
        displayLabel: 'Vegetative Stage',
        madMinPct: 35,
        madMaxPct: 40,
        madTargetPct: 38,
        kcMin: 0.6,
        kcMax: 0.8,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
      'Flowering/Fruit Set': {
        stage: 'Flowering/Fruit Set',
        displayLabel: 'Flowering / Fruit Set',
        madMinPct: 30,
        madMaxPct: 35,
        madTargetPct: 35,
        kcMin: 0.8,
        kcMax: 1.0,
        provisionalVwcThreshold: 35,
        benchmarkTag: BENCHMARK_TAG,
      },
      Ripening: {
        stage: 'Ripening',
        displayLabel: 'Ripening / Harvest',
        madMinPct: 35,
        madMaxPct: 45,
        madTargetPct: 40,
        kcMin: 0.55,
        kcMax: 0.7,
        provisionalVwcThreshold: 34,
        benchmarkTag: BENCHMARK_TAG,
      },
    },
  },
};

export const CROP_PRESETS: Array<{
  cropType: string;
  defaultVariety: string;
  stageThresholds: Record<GrowthStage, number>;
}> = Object.values(CROP_BENCHMARKS).map((b) => ({
  cropType: b.cropType,
  defaultVariety: b.defaultVariety,
  stageThresholds: {
    Initial: b.stages.Initial.madTargetPct,
    Vegetative: b.stages.Vegetative.madTargetPct,
    'Flowering/Fruit Set': b.stages['Flowering/Fruit Set'].madTargetPct,
    Ripening: b.stages.Ripening.madTargetPct,
  },
}));

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherState> = {
  dry: {
    preset: 'dry',
    weatherAvailable: true,
    rainfallMm: 0,
    temperatureC: 32,
    humidityPct: 48,
    windSpeedKmh: 14,
    conditions: 'Dry / Partly Cloudy',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  drizzle: {
    preset: 'drizzle',
    weatherAvailable: true,
    rainfallMm: 2.5,
    temperatureC: 29,
    humidityPct: 68,
    windSpeedKmh: 18,
    conditions: 'Light Drizzle',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  heavy_rain: {
    preset: 'heavy_rain',
    weatherAvailable: true,
    rainfallMm: 12,
    temperatureC: 25,
    humidityPct: 86,
    windSpeedKmh: 24,
    conditions: 'Heavy Rain Forecast',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  incomplete: {
    preset: 'incomplete',
    weatherAvailable: false,
    rainfallMm: null,
    temperatureC: null,
    humidityPct: null,
    windSpeedKmh: null,
    conditions: 'Forecast Unavailable',
    stationLabel: 'Simulated Weather Feed · Data Incomplete',
  },
};

export const ENGINE_TEST_PRESETS: Array<{
  id: EngineTestPresetId;
  title: string;
  expectedOutcome: 'REVIEW' | 'IRRIGATE' | 'WAIT' | 'CONTRAST';
  summary: string;
}> = [
  {
    id: 'sensor_disconnected',
    title: 'Sensor Wire Disconnected',
    expectedOutcome: 'REVIEW',
    summary: 'ADC drops to 0 / wire fault on Block A; DataIntegrityModule blocks irrigation.',
  },
  {
    id: 'severe_deficit_clay',
    title: 'Severe Moisture Deficit (Vegetative Grapes in Black Clay)',
    expectedOutcome: 'IRRIGATE',
    summary: '24% VWC in Clay/Vertisol (FC 42%, PWP 22%) exceeds 35% MAD trigger under dry weather.',
  },
  {
    id: 'low_moisture_heavy_rain',
    title: 'Low Moisture but Imminent Heavy Rain (12mm)',
    expectedOutcome: 'WAIT',
    summary: '24% VWC with 12 mm forecast rain; effective rainfall triggers water-conservation hold.',
  },
  {
    id: 'sandy_vs_clay_contrast',
    title: 'Sandy Soil vs Clay Soil Contrast',
    expectedOutcome: 'CONTRAST',
    summary: 'Identical 25% moisture yields IRRIGATE in Black Clay and WAIT in Sandy Soil.',
  },
  {
    id: 'incomplete_weather',
    title: 'Incomplete Weather Data',
    expectedOutcome: 'IRRIGATE',
    summary: 'Missing forecast data falls back safely to soil-only evaluation with explicit uncertainty.',
  },
];

export function moistureToDemoAdc(moisture: number): number {
  const clamped = Math.max(0, Math.min(100, moisture));
  // Capacitive probe demonstration mapping: dry air ~ 3400, saturated water ~ 900
  return Math.round(3400 - (clamped / 100) * 2500);
}

export function getSoilBenchmark(soilType: SoilType): SoilBenchmark {
  return SOIL_BENCHMARKS[soilType] ?? SOIL_BENCHMARKS.Mixed;
}

export function getCropBenchmark(cropType: string): CropBenchmark {
  const key = Object.keys(CROP_BENCHMARKS).find(
    (k) => k.toLowerCase() === cropType.toLowerCase()
  );
  return key ? CROP_BENCHMARKS[key] : CROP_BENCHMARKS.Other;
}

export function getSuggestedThreshold(cropType: string, stage: GrowthStage): number {
  return getCropBenchmark(cropType).stages[stage].madTargetPct;
}

export function createSampleFarm(): FarmProfile {
  return {
    name: 'Patil Heritage Vineyards',
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'Niphad',
    coordinates: '20.0757° N, 74.1112° E',
    totalAreaValue: 4.5,
    totalAreaUnit: 'Hectares',
    updatedAt: new Date().toLocaleString('en-IN'),
  };
}

export function createInitialDemoFields(): FieldRecord[] {
  const nowStr = new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return [
    {
      id: 'fld-north-grapes',
      name: 'Block A - North Grapes',
      areaValue: 1.8,
      areaUnit: 'Hectares',
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Vegetative',
      irrigationMethod: 'Drip',
      soilType: 'Clay/Vertisol',
      soilPh: 7.1,
      drainageNotes: 'Moderate drainage; raised bed rows reduce waterlogging.',
      organicMatterNotes: 'FYM compost applied pre-pruning (demo note).',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 34',
      baselineThreshold: 35,
      moisture: 24,
      adcValue: moistureToDemoAdc(24),
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 38 },
        { day: 'Tue', moisture: 35 },
        { day: 'Wed', moisture: 33 },
        { day: 'Thu', moisture: 31 },
        { day: 'Fri', moisture: 28 },
        { day: 'Sat', moisture: 26 },
        { day: 'Sun', moisture: 24 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
    {
      id: 'fld-south-seedless',
      name: 'Block B - South Seedless',
      areaValue: 1.5,
      areaUnit: 'Hectares',
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Flowering/Fruit Set',
      irrigationMethod: 'Drip',
      soilType: 'Loamy',
      soilPh: 6.8,
      drainageNotes: 'Well-drained gravelly loam along gentle slope.',
      organicMatterNotes: 'Mulched vine row strips (demo note).',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 35',
      baselineThreshold: 40,
      moisture: 36,
      adcValue: moistureToDemoAdc(36),
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 42 },
        { day: 'Tue', moisture: 41 },
        { day: 'Wed', moisture: 40 },
        { day: 'Thu', moisture: 39 },
        { day: 'Fri', moisture: 38 },
        { day: 'Sat', moisture: 37 },
        { day: 'Sun', moisture: 36 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
    {
      id: 'fld-east-pomegranate',
      name: 'Block C - East Orchard',
      areaValue: 1.2,
      areaUnit: 'Hectares',
      cropType: 'Pomegranate',
      variety: 'Bhagwa',
      growthStage: 'Ripening',
      irrigationMethod: 'Drip',
      soilType: 'Sandy',
      soilPh: 7.7,
      drainageNotes: 'Fast draining shallow red soil; monitor dry spikes.',
      organicMatterNotes: 'Low organic carbon noted; cover crop trial planned.',
      dataSource: 'Manual Entry',
      esp32Pin: 'GPIO 32',
      baselineThreshold: 40,
      moisture: 25,
      adcValue: moistureToDemoAdc(25),
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 31 },
        { day: 'Tue', moisture: 30 },
        { day: 'Wed', moisture: 29 },
        { day: 'Thu', moisture: 28 },
        { day: 'Fri', moisture: 27 },
        { day: 'Sat', moisture: 26 },
        { day: 'Sun', moisture: 25 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
  ];
}

export function createContrastDemoFields(): FieldRecord[] {
  const nowStr = new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });

  return [
    {
      id: 'fld-contrast-clay',
      name: 'Contrast Plot A - Black Clay',
      areaValue: 1.5,
      areaUnit: 'Hectares',
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Vegetative',
      irrigationMethod: 'Drip',
      soilType: 'Clay/Vertisol',
      soilPh: 7.2,
      drainageNotes: 'Nashik Black Vertisol (FC 42%, PWP 22%, AWC 20%).',
      organicMatterNotes: 'Same 25% VWC reading as Plot B for texture contrast.',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 34',
      baselineThreshold: 35,
      moisture: 25,
      adcValue: moistureToDemoAdc(25),
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 37 },
        { day: 'Tue', moisture: 35 },
        { day: 'Wed', moisture: 33 },
        { day: 'Thu', moisture: 31 },
        { day: 'Fri', moisture: 29 },
        { day: 'Sat', moisture: 27 },
        { day: 'Sun', moisture: 25 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
    {
      id: 'fld-contrast-sandy',
      name: 'Contrast Plot B - Sandy Soil',
      areaValue: 1.5,
      areaUnit: 'Hectares',
      cropType: 'Grapes',
      variety: 'Thompson Seedless',
      growthStage: 'Vegetative',
      irrigationMethod: 'Drip',
      soilType: 'Sandy',
      soilPh: 6.9,
      drainageNotes: 'Fast-draining sandy profile (FC 18%, PWP 7%, AWC 11%).',
      organicMatterNotes: 'Same 25% VWC reading as Plot A for texture contrast.',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 35',
      baselineThreshold: 35,
      moisture: 25,
      adcValue: moistureToDemoAdc(25),
      sensorCalibrated: true,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 29 },
        { day: 'Tue', moisture: 28 },
        { day: 'Wed', moisture: 27 },
        { day: 'Thu', moisture: 26 },
        { day: 'Fri', moisture: 26 },
        { day: 'Sat', moisture: 25 },
        { day: 'Sun', moisture: 25 },
      ],
      approvalAction: 'Pending',
      approvalTimestamp: null,
      approvalSnapshotKey: null,
    },
  ];
}

export function createInitialSeedLog(): AuditLogEntry[] {
  return [
    {
      id: 'log-seed-1',
      timestamp: new Date(Date.now() - 1000 * 60 * 60 * 4).toLocaleString('en-IN'),
      fieldId: 'fld-south-seedless',
      fieldName: 'Block B - South Seedless',
      moisturePct: 36,
      rainfallMm: 0,
      recommendation: 'WAIT',
      farmerAction: 'Pending',
      dataSourceTag: '[SIMULATED]',
      note: 'Demo seed log · Loam moisture above FC benchmark during berry development.',
    },
  ];
}
