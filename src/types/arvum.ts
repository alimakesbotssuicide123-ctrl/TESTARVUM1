export type RecommendationStatus = 'IRRIGATE' | 'WAIT' | 'REVIEW';

export type ApprovalAction = 'Approved' | 'Dismissed' | 'Pending';

export type SystemMode = 'simulation' | 'manual' | 'live';

export type DataSourceType = 'Live ESP32 Pin' | 'Manual Entry' | 'Simulated Probe';

export type DataSourceTag = '[LIVE SENSOR]' | '[MANUAL ENTRY]' | '[SIMULATED]';

export type DataConfidenceLabel =
  | '[Verified Local Sensor]'
  | '[Manual Entry]'
  | '[Simulated Mode]';

export type GrowthStage =
  | 'Initial'
  | 'Vegetative'
  | 'Flowering/Fruit Set'
  | 'Ripening';

export type IrrigationMethod = 'Drip' | 'Sprinkler' | 'Surface';

export type SoilType = 'Sandy' | 'Loamy' | 'Clay/Vertisol' | 'Silty' | 'Mixed';

export type AreaUnit = 'Hectares' | 'Acres';

export type WeatherPreset = 'dry' | 'drizzle' | 'heavy_rain' | 'incomplete';

export type SensorStatus = 'nominal' | 'fault' | 'offline';

export type NavTab =
  | 'overview'
  | 'fields'
  | 'hardware'
  | 'history'
  | 'settings';

export type PhClassification = 'Acidic' | 'Neutral' | 'Alkaline' | 'Not specified';

export type EngineTestPresetId =
  | 'sensor_disconnected'
  | 'severe_deficit_clay'
  | 'low_moisture_heavy_rain'
  | 'sandy_vs_clay_contrast'
  | 'incomplete_weather';

export interface FarmProfile {
  name: string;
  country: string;
  state: string;
  district: string;
  village: string;
  coordinates: string;
  totalAreaValue: number;
  totalAreaUnit: AreaUnit;
  updatedAt: string;
}

export interface HistoryPoint {
  day: string;
  moisture: number;
}

export interface FieldRecord {
  id: string;
  name: string;
  areaValue: number;
  areaUnit: AreaUnit;
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  irrigationMethod: IrrigationMethod;
  soilType: SoilType;
  soilPh: number | null;
  drainageNotes: string;
  organicMatterNotes: string;
  dataSource: DataSourceType;
  esp32Pin: string;
  baselineThreshold: number;
  moisture: number;
  adcValue: number | null;
  sensorCalibrated: boolean;
  sensorStatus: SensorStatus;
  lastUpdated: string;
  history: HistoryPoint[];
  approvalAction: ApprovalAction;
  approvalTimestamp: string | null;
  approvalSnapshotKey: string | null;
}

export interface SoilBenchmark {
  soilType: SoilType;
  label: string;
  fcPct: number;
  pwpPct: number;
  awcPct: number;
  runoffFactor: number;
  drainageClass: string;
  benchmarkTag: string;
  note: string;
}

export interface CropStageBenchmark {
  stage: GrowthStage;
  displayLabel: string;
  madMinPct: number;
  madMaxPct: number;
  madTargetPct: number;
  kcMin: number;
  kcMax: number;
  provisionalVwcThreshold: number;
  benchmarkTag: string;
}

export interface CropBenchmark {
  cropType: string;
  region: string;
  defaultVariety: string;
  frameworkReference: string;
  stages: Record<GrowthStage, CropStageBenchmark>;
}

export interface DataIntegrityOutput {
  valid: boolean;
  adcValid: boolean;
  adcValue: number | null;
  calibrated: boolean;
  effectiveSensorStatus: SensorStatus;
  dataConfidenceLabel: DataConfidenceLabel;
  issues: string[];
}

export interface SoilIntelligenceOutput {
  soilType: SoilType;
  soilLabel: string;
  fcPct: number;
  pwpPct: number;
  awcPct: number;
  currentMoisturePct: number;
  availableRemainingPct: number;
  depletionPctOfAWC: number;
  moistureZone: 'Saturated / Above FC' | 'Adequate' | 'Depleting' | 'Critical Deficit';
  drainageClass: string;
  phValue: number | null;
  phClassification: PhClassification;
  phDiagnosticNote: string;
  benchmarkTag: string;
}

export interface CropIntelligenceOutput {
  cropType: string;
  variety: string;
  growthStage: GrowthStage;
  stageDisplayLabel: string;
  madMinPct: number;
  madMaxPct: number;
  madTargetPct: number;
  kcMin: number;
  kcMax: number;
  frameworkReference: string;
  benchmarkTag: string;
}

export interface WeatherIntelligenceOutput {
  weatherAvailable: boolean;
  rainfallMm: number | null;
  effectiveRainfallMm: number | null;
  effectiveRainThresholdMm: number;
  rainHoldTriggered: boolean;
  temperatureC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  evaporativeDemand: 'Low' | 'Moderate' | 'High' | 'Unknown';
  conditions: string;
  impactSummary: string;
}

export interface EvaluationDiagnostics {
  dataIntegrity: DataIntegrityOutput;
  soilIntelligence: SoilIntelligenceOutput;
  cropIntelligence: CropIntelligenceOutput;
  weatherIntelligence: WeatherIntelligenceOutput;
  uncertainties: string[];
  pipelineStep: 'DataIntegrity' | 'WeatherOverride' | 'SoilCropDepletion' | 'AdequateMoisture';
}

export interface RecommendationResult {
  status: RecommendationStatus;
  explanation: string;
  nextStep: string;
  triggeredRule: 1 | 2 | 3 | 4;
  ruleLabel: string;
  diagnostics: EvaluationDiagnostics;
}

export interface WeatherState {
  preset: WeatherPreset;
  weatherAvailable: boolean;
  rainfallMm: number | null;
  temperatureC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  conditions: string;
  stationLabel: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  fieldId: string;
  fieldName: string;
  moisturePct: number | null;
  rainfallMm: number | null;
  recommendation: RecommendationStatus;
  farmerAction: ApprovalAction;
  dataSourceTag: DataSourceTag;
  note: string;
}

export interface ArvumStoreState {
  farm: FarmProfile | null;
  fields: FieldRecord[];
  systemMode: SystemMode;
  weatherPreset: WeatherPreset;
  historyLog: AuditLogEntry[];
}
