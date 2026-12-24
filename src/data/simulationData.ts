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
  VarietyProfile,
  WeatherPreset,
  WeatherState,
} from '../types/arvum';

export const STORAGE_KEY = 'arvum_v2_state';

export const BENCHMARK_DEMO_TAG = '[Demonstration Benchmark]' as const;
export const BENCHMARK_FAO_TAG = '[FAO-56 Literature Derived]' as const;
export const BENCHMARK_PROVISIONAL_TAG = '[Provisional]' as const;
export const GENERAL_GRAPE_FALLBACK_LABEL =
  '[General Grape Benchmark - Variety Specific Calibration Pending]';

export const EFFECTIVE_RAIN_HOLD_THRESHOLD_MM = 5.0;
export const LIGHT_RAIN_IGNORE_THRESHOLD_MM = 2.0;
export const HIGH_ETC_THRESHOLD_MM_DAY = 6.0;
export const PRE_STRESS_MARGIN_PCT = 3;
export const SENSOR_FAULT_LOW_ADC = 50;
export const SENSOR_FAULT_HIGH_ADC = 4050;
export const DEFAULT_DRY_ADC = 3400;
export const DEFAULT_WET_ADC = 900;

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
 * Soil Texture Water Retention & Infiltration Benchmarks
 * Effective Rain = Total Rain × Infiltration Factor
 */
export const SOIL_BENCHMARKS: Record<SoilType, SoilBenchmark> = {
  'Clay/Vertisol': {
    soilType: 'Clay/Vertisol',
    label: 'Black Clay / Vertisol (Nashik Standard)',
    fcPct: 42,
    pwpPct: 22,
    awcPct: 20,
    infiltrationFactor: 0.65,
    drainageClass: 'Slow to Moderate',
    benchmarkTag: BENCHMARK_DEMO_TAG,
    note: 'High water-holding capacity; lower infiltration (0.65) due to runoff on heavier clay.',
  },
  Loamy: {
    soilType: 'Loamy',
    label: 'Loam (Balanced Vineyard Soil)',
    fcPct: 32,
    pwpPct: 14,
    awcPct: 18,
    infiltrationFactor: 0.78,
    drainageClass: 'Well-drained',
    benchmarkTag: BENCHMARK_DEMO_TAG,
    note: 'Balanced retention and aeration suitable for drip-irrigated vineyards and orchards.',
  },
  Silty: {
    soilType: 'Silty',
    label: 'Silty Loam',
    fcPct: 34,
    pwpPct: 15,
    awcPct: 19,
    infiltrationFactor: 0.72,
    drainageClass: 'Moderate',
    benchmarkTag: BENCHMARK_DEMO_TAG,
    note: 'Good available water capacity; monitor infiltration under heavy rainfall.',
  },
  Sandy: {
    soilType: 'Sandy',
    label: 'Sandy / Shallow Red Soil',
    fcPct: 18,
    pwpPct: 7,
    awcPct: 11,
    infiltrationFactor: 0.85,
    drainageClass: 'Rapid / Fast',
    benchmarkTag: BENCHMARK_DEMO_TAG,
    note: 'Low retention and rapid infiltration (0.85); 25% VWC exceeds field capacity.',
  },
  Mixed: {
    soilType: 'Mixed',
    label: 'Mixed / Unclassified Texture',
    fcPct: 30,
    pwpPct: 14,
    awcPct: 16,
    infiltrationFactor: 0.75,
    drainageClass: 'Moderate',
    benchmarkTag: BENCHMARK_PROVISIONAL_TAG,
    note: 'Provisional composite benchmark until a laboratory soil texture test is recorded.',
  },
};

/**
 * Variety-Aware Crop Benchmark Database
 * Explicitly differentiates Nashik Table Grapes ("Thompson Seedless")
 * from generic/wine grapes, and labels every range honestly.
 */
const THOMPSON_SEEDLESS_PROFILE: VarietyProfile = {
  varietyName: 'Thompson Seedless',
  profileLabel: 'Nashik Table Grape Profile [FAO-56 Literature Derived]',
  canopyNote:
    'Larger overhead/Y-trellis canopy and berry-bulking water demand compared with generic wine grapes.',
  isVarietySpecific: true,
  frameworkReference: 'FAO-56 Table Grape Adaptation · Nashik Region',
  stages: {
    Initial: {
      stage: 'Initial',
      displayLabel: 'Shoot Growth',
      madMinPct: 30,
      madMaxPct: 35,
      madTargetPct: 35,
      kcValue: 0.45,
      kcMin: 0.4,
      kcMax: 0.5,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    Vegetative: {
      stage: 'Vegetative',
      displayLabel: 'Vegetative Stage',
      madMinPct: 30,
      madMaxPct: 35,
      madTargetPct: 35,
      kcValue: 0.7,
      kcMin: 0.6,
      kcMax: 0.8,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    'Flowering/Fruit Set': {
      stage: 'Flowering/Fruit Set',
      displayLabel: 'Berry Bulking / Development',
      madMinPct: 30,
      madMaxPct: 40,
      madTargetPct: 35,
      kcValue: 0.9,
      kcMin: 0.85,
      kcMax: 0.95,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    Ripening: {
      stage: 'Ripening',
      displayLabel: 'Ripening / Harvest',
      madMinPct: 20,
      madMaxPct: 25,
      madTargetPct: 25,
      kcValue: 0.55,
      kcMin: 0.45,
      kcMax: 0.65,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
  },
};

const WINE_GRAPE_PROFILE: VarietyProfile = {
  varietyName: 'Cabernet Sauvignon',
  profileLabel: 'Generic Wine Grape Profile [FAO-56 Literature Derived]',
  canopyNote:
    'Smaller vertical-shoot-positioned canopy; lower Kc values reflecting regulated deficit tolerance.',
  isVarietySpecific: true,
  frameworkReference: 'FAO-56 Wine Grape Baseline',
  stages: {
    Initial: {
      stage: 'Initial',
      displayLabel: 'Shoot Growth',
      madMinPct: 35,
      madMaxPct: 45,
      madTargetPct: 40,
      kcValue: 0.3,
      kcMin: 0.25,
      kcMax: 0.35,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    Vegetative: {
      stage: 'Vegetative',
      displayLabel: 'Vegetative Stage',
      madMinPct: 35,
      madMaxPct: 45,
      madTargetPct: 40,
      kcValue: 0.5,
      kcMin: 0.45,
      kcMax: 0.55,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    'Flowering/Fruit Set': {
      stage: 'Flowering/Fruit Set',
      displayLabel: 'Berry Development',
      madMinPct: 40,
      madMaxPct: 50,
      madTargetPct: 45,
      kcValue: 0.7,
      kcMin: 0.65,
      kcMax: 0.75,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
    Ripening: {
      stage: 'Ripening',
      displayLabel: 'Veraison / Ripening',
      madMinPct: 40,
      madMaxPct: 50,
      madTargetPct: 45,
      kcValue: 0.45,
      kcMin: 0.4,
      kcMax: 0.5,
      benchmarkTag: BENCHMARK_FAO_TAG,
    },
  },
};

const GENERIC_GRAPE_FALLBACK_PROFILE: VarietyProfile = {
  varietyName: 'Generic Grape',
  profileLabel: GENERAL_GRAPE_FALLBACK_LABEL,
  canopyNote:
    'Fallback general grape benchmark; record Thompson Seedless or perform local calibration for variety-specific Kc.',
  isVarietySpecific: false,
  frameworkReference: 'General Grape Fallback [Provisional]',
  stages: {
    Initial: {
      stage: 'Initial',
      displayLabel: 'Shoot Growth',
      madMinPct: 30,
      madMaxPct: 40,
      madTargetPct: 35,
      kcValue: 0.35,
      kcMin: 0.3,
      kcMax: 0.4,
      benchmarkTag: BENCHMARK_PROVISIONAL_TAG,
    },
    Vegetative: {
      stage: 'Vegetative',
      displayLabel: 'Vegetative Stage',
      madMinPct: 35,
      madMaxPct: 45,
      madTargetPct: 40,
      kcValue: 0.55,
      kcMin: 0.45,
      kcMax: 0.65,
      benchmarkTag: BENCHMARK_PROVISIONAL_TAG,
    },
    'Flowering/Fruit Set': {
      stage: 'Flowering/Fruit Set',
      displayLabel: 'Berry Development',
      madMinPct: 35,
      madMaxPct: 45,
      madTargetPct: 40,
      kcValue: 0.72,
      kcMin: 0.65,
      kcMax: 0.8,
      benchmarkTag: BENCHMARK_PROVISIONAL_TAG,
    },
    Ripening: {
      stage: 'Ripening',
      displayLabel: 'Ripening / Harvest',
      madMinPct: 30,
      madMaxPct: 40,
      madTargetPct: 35,
      kcValue: 0.48,
      kcMin: 0.4,
      kcMax: 0.55,
      benchmarkTag: BENCHMARK_PROVISIONAL_TAG,
    },
  },
};

export const CROP_BENCHMARKS: Record<string, CropBenchmark> = {
  Grapes: {
    cropType: 'Grapes',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Thompson Seedless',
    generalFallbackLabel: GENERAL_GRAPE_FALLBACK_LABEL,
    varieties: {
      'Thompson Seedless': THOMPSON_SEEDLESS_PROFILE,
      'Cabernet Sauvignon': WINE_GRAPE_PROFILE,
    },
    genericProfile: GENERIC_GRAPE_FALLBACK_PROFILE,
  },
  Pomegranate: {
    cropType: 'Pomegranate',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Bhagwa',
    generalFallbackLabel: '[Demonstration Benchmark - Pomegranate Generic]',
    varieties: {
      Bhagwa: {
        varietyName: 'Bhagwa',
        profileLabel: 'Bhagwa Orchard Profile [Demonstration Benchmark]',
        canopyNote: 'Moderate evergreen shrub canopy managed with drip emitters.',
        isVarietySpecific: true,
        frameworkReference: 'Demonstration Adaptation · FAO-56 Structure',
        stages: {
          Initial: { stage: 'Initial', displayLabel: 'New Flush / Initial', madMinPct: 35, madMaxPct: 40, madTargetPct: 40, kcValue: 0.45, kcMin: 0.4, kcMax: 0.5, benchmarkTag: BENCHMARK_DEMO_TAG },
          Vegetative: { stage: 'Vegetative', displayLabel: 'Vegetative Growth', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.62, kcMin: 0.55, kcMax: 0.7, benchmarkTag: BENCHMARK_DEMO_TAG },
          'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Flowering / Fruit Set', madMinPct: 30, madMaxPct: 35, madTargetPct: 35, kcValue: 0.82, kcMin: 0.75, kcMax: 0.9, benchmarkTag: BENCHMARK_DEMO_TAG },
          Ripening: { stage: 'Ripening', displayLabel: 'Fruit Maturity / Ripening', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.58, kcMin: 0.5, kcMax: 0.65, benchmarkTag: BENCHMARK_DEMO_TAG },
        },
      },
    },
    genericProfile: {
      varietyName: 'Generic Pomegranate',
      profileLabel: '[Demonstration Benchmark - Variety Calibration Pending]',
      canopyNote: 'Provisional orchard baseline pending variety-specific calibration.',
      isVarietySpecific: false,
      frameworkReference: 'Demonstration Benchmark',
      stages: {
        Initial: { stage: 'Initial', displayLabel: 'Initial', madMinPct: 35, madMaxPct: 40, madTargetPct: 40, kcValue: 0.45, kcMin: 0.4, kcMax: 0.5, benchmarkTag: BENCHMARK_DEMO_TAG },
        Vegetative: { stage: 'Vegetative', displayLabel: 'Vegetative', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.62, kcMin: 0.55, kcMax: 0.7, benchmarkTag: BENCHMARK_DEMO_TAG },
        'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Flowering / Fruit Set', madMinPct: 30, madMaxPct: 35, madTargetPct: 35, kcValue: 0.82, kcMin: 0.75, kcMax: 0.9, benchmarkTag: BENCHMARK_DEMO_TAG },
        Ripening: { stage: 'Ripening', displayLabel: 'Ripening', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.58, kcMin: 0.5, kcMax: 0.65, benchmarkTag: BENCHMARK_DEMO_TAG },
      },
    },
  },
  Onion: {
    cropType: 'Onion',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Nashik Red (N-53)',
    generalFallbackLabel: '[Demonstration Benchmark - Onion Generic]',
    varieties: {
      'Nashik Red (N-53)': {
        varietyName: 'Nashik Red (N-53)',
        profileLabel: 'Nashik Red Onion Profile [FAO-56 Literature Derived]',
        canopyNote: 'Shallow fibrous root system requiring frequent lighter irrigation.',
        isVarietySpecific: true,
        frameworkReference: 'FAO-56 Vegetable Adaptation',
        stages: {
          Initial: { stage: 'Initial', displayLabel: 'Transplant Establishment', madMinPct: 25, madMaxPct: 30, madTargetPct: 30, kcValue: 0.52, kcMin: 0.45, kcMax: 0.6, benchmarkTag: BENCHMARK_FAO_TAG },
          Vegetative: { stage: 'Vegetative', displayLabel: 'Leaf Development', madMinPct: 25, madMaxPct: 30, madTargetPct: 28, kcValue: 0.8, kcMin: 0.7, kcMax: 0.9, benchmarkTag: BENCHMARK_FAO_TAG },
          'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Bulb Formation', madMinPct: 25, madMaxPct: 30, madTargetPct: 25, kcValue: 1.0, kcMin: 0.95, kcMax: 1.05, benchmarkTag: BENCHMARK_FAO_TAG },
          Ripening: { stage: 'Ripening', displayLabel: 'Maturity / Curing', madMinPct: 40, madMaxPct: 50, madTargetPct: 45, kcValue: 0.7, kcMin: 0.65, kcMax: 0.75, benchmarkTag: BENCHMARK_FAO_TAG },
        },
      },
    },
    genericProfile: {
      varietyName: 'Generic Onion',
      profileLabel: '[Provisional - Onion Variety Calibration Pending]',
      canopyNote: 'Provisional shallow-root onion profile.',
      isVarietySpecific: false,
      frameworkReference: 'FAO-56 Generic Onion',
      stages: {
        Initial: { stage: 'Initial', displayLabel: 'Initial', madMinPct: 25, madMaxPct: 30, madTargetPct: 30, kcValue: 0.52, kcMin: 0.45, kcMax: 0.6, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        Vegetative: { stage: 'Vegetative', displayLabel: 'Vegetative', madMinPct: 25, madMaxPct: 30, madTargetPct: 28, kcValue: 0.8, kcMin: 0.7, kcMax: 0.9, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Bulb Formation', madMinPct: 25, madMaxPct: 30, madTargetPct: 25, kcValue: 1.0, kcMin: 0.95, kcMax: 1.05, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        Ripening: { stage: 'Ripening', displayLabel: 'Ripening', madMinPct: 40, madMaxPct: 50, madTargetPct: 45, kcValue: 0.7, kcMin: 0.65, kcMax: 0.75, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
      },
    },
  },
  Tomato: {
    cropType: 'Tomato',
    region: 'Nashik Region (Maharashtra)',
    defaultVariety: 'Abhinav Hybrid',
    generalFallbackLabel: '[Demonstration Benchmark - Tomato Generic]',
    varieties: {},
    genericProfile: {
      varietyName: 'Generic Tomato',
      profileLabel: '[Demonstration Benchmark - Variety Calibration Pending]',
      canopyNote: 'Provisional staked tomato profile.',
      isVarietySpecific: false,
      frameworkReference: 'FAO-56 Structure [Demonstration Benchmark]',
      stages: {
        Initial: { stage: 'Initial', displayLabel: 'Establishment', madMinPct: 30, madMaxPct: 35, madTargetPct: 35, kcValue: 0.55, kcMin: 0.5, kcMax: 0.6, benchmarkTag: BENCHMARK_DEMO_TAG },
        Vegetative: { stage: 'Vegetative', displayLabel: 'Canopy Growth', madMinPct: 35, madMaxPct: 40, madTargetPct: 38, kcValue: 0.78, kcMin: 0.7, kcMax: 0.85, benchmarkTag: BENCHMARK_DEMO_TAG },
        'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Flowering & Fruit Set', madMinPct: 30, madMaxPct: 35, madTargetPct: 32, kcValue: 1.08, kcMin: 1.0, kcMax: 1.15, benchmarkTag: BENCHMARK_DEMO_TAG },
        Ripening: { stage: 'Ripening', displayLabel: 'Ripening / Harvest', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.82, kcMin: 0.75, kcMax: 0.9, benchmarkTag: BENCHMARK_DEMO_TAG },
      },
    },
  },
  Other: {
    cropType: 'Other',
    region: 'General Provisional Baseline',
    defaultVariety: 'Custom Variety',
    generalFallbackLabel: '[Provisional - Custom Crop Calibration Pending]',
    varieties: {},
    genericProfile: {
      varietyName: 'Custom Crop',
      profileLabel: '[Provisional - Custom Crop Calibration Pending]',
      canopyNote: 'Generic fallback profile until local crop coefficients are entered.',
      isVarietySpecific: false,
      frameworkReference: 'Provisional Baseline',
      stages: {
        Initial: { stage: 'Initial', displayLabel: 'Initial Stage', madMinPct: 30, madMaxPct: 35, madTargetPct: 35, kcValue: 0.45, kcMin: 0.4, kcMax: 0.5, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        Vegetative: { stage: 'Vegetative', displayLabel: 'Vegetative Stage', madMinPct: 35, madMaxPct: 40, madTargetPct: 38, kcValue: 0.7, kcMin: 0.6, kcMax: 0.8, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        'Flowering/Fruit Set': { stage: 'Flowering/Fruit Set', displayLabel: 'Flowering / Fruit Set', madMinPct: 30, madMaxPct: 35, madTargetPct: 35, kcValue: 0.9, kcMin: 0.8, kcMax: 1.0, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
        Ripening: { stage: 'Ripening', displayLabel: 'Ripening / Harvest', madMinPct: 35, madMaxPct: 45, madTargetPct: 40, kcValue: 0.62, kcMin: 0.55, kcMax: 0.7, benchmarkTag: BENCHMARK_PROVISIONAL_TAG },
      },
    },
  },
};

export const VARIETY_SUGGESTIONS: Record<string, string[]> = {
  Grapes: ['Thompson Seedless', 'Cabernet Sauvignon', 'Sonaka', 'Flame Seedless'],
  Pomegranate: ['Bhagwa', 'Ganesh'],
  Onion: ['Nashik Red (N-53)', 'Bhima Kiran'],
  Tomato: ['Abhinav Hybrid'],
  Other: ['Custom Variety'],
};

export const CROP_PRESETS: Array<{
  cropType: string;
  defaultVariety: string;
  stageThresholds: Record<GrowthStage, number>;
}> = Object.values(CROP_BENCHMARKS).map((b) => {
  const def = b.varieties[b.defaultVariety] ?? b.genericProfile;
  return {
    cropType: b.cropType,
    defaultVariety: b.defaultVariety,
    stageThresholds: {
      Initial: def.stages.Initial.madTargetPct,
      Vegetative: def.stages.Vegetative.madTargetPct,
      'Flowering/Fruit Set': def.stages['Flowering/Fruit Set'].madTargetPct,
      Ripening: def.stages.Ripening.madTargetPct,
    },
  };
});

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherState> = {
  dry: {
    preset: 'dry',
    weatherAvailable: true,
    rainfallMm: 0,
    temperatureC: 32,
    tempMinC: 24,
    tempMaxC: 39,
    humidityPct: 46,
    windSpeedKmh: 15,
    solarRadiationMJm2: 33,
    conditions: 'Dry / Partly Cloudy',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  heatwave: {
    preset: 'heatwave',
    weatherAvailable: true,
    rainfallMm: 0,
    temperatureC: 37,
    tempMinC: 26,
    tempMaxC: 44,
    humidityPct: 26,
    windSpeedKmh: 22,
    solarRadiationMJm2: 36,
    conditions: 'Hot & Windy (High ETc)',
    stationLabel: 'Simulated Nashik Station · High Demand',
  },
  drizzle: {
    preset: 'drizzle',
    weatherAvailable: true,
    rainfallMm: 1.5,
    temperatureC: 29,
    tempMinC: 24,
    tempMaxC: 33,
    humidityPct: 68,
    windSpeedKmh: 14,
    solarRadiationMJm2: 28,
    conditions: 'Light Drizzle (< 2 mm)',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  heavy_rain: {
    preset: 'heavy_rain',
    weatherAvailable: true,
    rainfallMm: 12,
    temperatureC: 25,
    tempMinC: 22,
    tempMaxC: 28,
    humidityPct: 86,
    windSpeedKmh: 24,
    solarRadiationMJm2: 22,
    conditions: 'Heavy Rain Forecast',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  incomplete: {
    preset: 'incomplete',
    weatherAvailable: false,
    rainfallMm: null,
    temperatureC: null,
    tempMinC: null,
    tempMaxC: null,
    humidityPct: null,
    windSpeedKmh: null,
    solarRadiationMJm2: null,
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
    id: 'sensor_uncalibrated',
    title: 'Uncalibrated Sensor',
    expectedOutcome: 'REVIEW',
    summary: 'Sets Block A to UNCALIBRATED; forces REVIEW warning.',
  },
  {
    id: 'sensor_fault_adc',
    title: 'Sensor Fault (ADC < 50)',
    expectedOutcome: 'REVIEW',
    summary: 'ADC drops to 18 (wire fault); forces REVIEW.',
  },
  {
    id: 'high_etc_pre_stress',
    title: 'High ETc Pre-Stress (>6 mm/d)',
    expectedOutcome: 'IRRIGATE',
    summary: 'Hot dry weather + Berry Bulking Thompson Seedless escalates near-MAD plot.',
  },
  {
    id: 'low_moisture_heavy_rain',
    title: 'Heavy Rain (12 mm → 7.8 mm Eff.)',
    expectedOutcome: 'WAIT',
    summary: 'Clay infiltration 0.65 yields 7.8 mm ≥ 5 mm; triggers WAIT.',
  },
  {
    id: 'sandy_vs_clay_contrast',
    title: 'Sandy vs Clay Contrast (25%)',
    expectedOutcome: 'CONTRAST',
    summary: '25% VWC yields IRRIGATE in Black Clay and WAIT in Sandy Soil.',
  },
  {
    id: 'incomplete_weather',
    title: 'Incomplete Weather Fallback',
    expectedOutcome: 'IRRIGATE',
    summary: 'No ETc fabricated; falls back to Static Soil Depletion Threshold.',
  },
];

export function moistureToDemoAdc(
  moisture: number,
  dryAdc: number = DEFAULT_DRY_ADC,
  wetAdc: number = DEFAULT_WET_ADC
): number {
  const clamped = Math.max(0, Math.min(100, moisture));
  return Math.round(dryAdc - (clamped / 100) * (dryAdc - wetAdc));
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

export function resolveVarietyProfile(
  cropType: string,
  variety: string
): VarietyProfile {
  const crop = getCropBenchmark(cropType);
  const vKey = Object.keys(crop.varieties).find(
    (k) => k.toLowerCase() === variety.trim().toLowerCase()
  );
  if (vKey) return crop.varieties[vKey];
  return crop.genericProfile;
}

export function getSuggestedThreshold(
  cropType: string,
  stage: GrowthStage,
  variety?: string
): number {
  const profile = variety
    ? resolveVarietyProfile(cropType, variety)
    : resolveVarietyProfile(cropType, getCropBenchmark(cropType).defaultVariety);
  return profile.stages[stage].madTargetPct;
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
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
      baselineThreshold: 35,
      moisture: 36,
      adcValue: moistureToDemoAdc(36),
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
      drainageNotes: 'Nashik Black Vertisol (FC 42%, PWP 22%, AWC 20%, Infiltration 0.65).',
      organicMatterNotes: 'Same 25% VWC reading as Plot B for texture contrast.',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 34',
      baselineThreshold: 35,
      moisture: 25,
      adcValue: moistureToDemoAdc(25),
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
      drainageNotes: 'Fast-draining sandy profile (FC 18%, PWP 7%, AWC 11%, Infiltration 0.85).',
      organicMatterNotes: 'Same 25% VWC reading as Plot A for texture contrast.',
      dataSource: 'Simulated Probe',
      esp32Pin: 'GPIO 35',
      baselineThreshold: 35,
      moisture: 25,
      adcValue: moistureToDemoAdc(25),
      dryAdcRef: DEFAULT_DRY_ADC,
      wetAdcRef: DEFAULT_WET_ADC,
      calibrationStatus: 'CALIBRATED',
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
      note: 'Demo seed log · Thompson Seedless berry bulking moisture above provisional FC.',
    },
  ];
}
