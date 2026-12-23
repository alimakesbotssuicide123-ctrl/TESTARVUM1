import {
  AreaUnit,
  AuditLogEntry,
  DataSourceType,
  FarmProfile,
  FieldRecord,
  GrowthStage,
  IrrigationMethod,
  SoilType,
  WeatherPreset,
  WeatherState,
} from '../types/arvum';

export const STORAGE_KEY = 'arvum_v2_state';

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
  'Sandy',
  'Loamy',
  'Clay/Vertisol',
  'Silty',
  'Mixed',
];

export const DATA_SOURCES: DataSourceType[] = [
  'Simulated Probe',
  'Manual Entry',
  'Live ESP32 Pin',
];

export const AREA_UNITS: AreaUnit[] = ['Hectares', 'Acres'];

export const CROP_PRESETS: Array<{
  cropType: string;
  defaultVariety: string;
  stageThresholds: Record<GrowthStage, number>;
}> = [
  {
    cropType: 'Grapes',
    defaultVariety: 'Thompson Seedless',
    stageThresholds: {
      Initial: 32,
      Vegetative: 30,
      'Flowering/Fruit Set': 38,
      Ripening: 26,
    },
  },
  {
    cropType: 'Pomegranate',
    defaultVariety: 'Bhagwa',
    stageThresholds: {
      Initial: 30,
      Vegetative: 32,
      'Flowering/Fruit Set': 40,
      Ripening: 28,
    },
  },
  {
    cropType: 'Onion',
    defaultVariety: 'Nashik Red (N-53)',
    stageThresholds: {
      Initial: 35,
      Vegetative: 42,
      'Flowering/Fruit Set': 45,
      Ripening: 25,
    },
  },
  {
    cropType: 'Tomato',
    defaultVariety: 'Abhinav Hybrid',
    stageThresholds: {
      Initial: 34,
      Vegetative: 38,
      'Flowering/Fruit Set': 44,
      Ripening: 32,
    },
  },
  {
    cropType: 'Other',
    defaultVariety: 'Custom Variety',
    stageThresholds: {
      Initial: 30,
      Vegetative: 32,
      'Flowering/Fruit Set': 38,
      Ripening: 28,
    },
  },
];

export const WEATHER_PRESETS: Record<WeatherPreset, WeatherState> = {
  dry: {
    preset: 'dry',
    rainfallMm: 0,
    temperatureC: 32,
    humidityPct: 48,
    windSpeedKmh: 14,
    conditions: 'Dry / Partly Cloudy',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  drizzle: {
    preset: 'drizzle',
    rainfallMm: 2.5,
    temperatureC: 29,
    humidityPct: 68,
    windSpeedKmh: 18,
    conditions: 'Light Drizzle',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
  heavy_rain: {
    preset: 'heavy_rain',
    rainfallMm: 12,
    temperatureC: 25,
    humidityPct: 86,
    windSpeedKmh: 24,
    conditions: 'Heavy Rain Forecast',
    stationLabel: 'Simulated Nashik Station · Prototype Weather',
  },
};

export function getSuggestedThreshold(cropType: string, stage: GrowthStage): number {
  const match = CROP_PRESETS.find(
    (c) => c.cropType.toLowerCase() === cropType.toLowerCase()
  );
  return match ? match.stageThresholds[stage] : 32;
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
      baselineThreshold: 30,
      moisture: 24,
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
      baselineThreshold: 38,
      moisture: 44,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 51 },
        { day: 'Tue', moisture: 49 },
        { day: 'Wed', moisture: 48 },
        { day: 'Thu', moisture: 46 },
        { day: 'Fri', moisture: 45 },
        { day: 'Sat', moisture: 44 },
        { day: 'Sun', moisture: 44 },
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
      baselineThreshold: 28,
      moisture: 31,
      sensorStatus: 'nominal',
      lastUpdated: nowStr,
      history: [
        { day: 'Mon', moisture: 37 },
        { day: 'Tue', moisture: 36 },
        { day: 'Wed', moisture: 35 },
        { day: 'Thu', moisture: 33 },
        { day: 'Fri', moisture: 32 },
        { day: 'Sat', moisture: 31 },
        { day: 'Sun', moisture: 31 },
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
      moisturePct: 45,
      rainfallMm: 0,
      recommendation: 'WAIT',
      farmerAction: 'Pending',
      dataSourceTag: '[SIMULATED]',
      note: 'Demo seed log · Root zone moisture adequate during flowering stage.',
    },
  ];
}
