export type RecommendationStatus = 'IRRIGATE' | 'WAIT' | 'REVIEW';

export type ApprovalAction = 'Approved' | 'Dismissed' | 'Pending';

export type SystemMode = 'simulation' | 'manual' | 'live';

export type DataSourceType = 'Live ESP32 Pin' | 'Manual Entry' | 'Simulated Probe';

export type DataSourceTag = '[LIVE SENSOR]' | '[MANUAL ENTRY]' | '[SIMULATED]';

export type GrowthStage =
  | 'Initial'
  | 'Vegetative'
  | 'Flowering/Fruit Set'
  | 'Ripening';

export type IrrigationMethod = 'Drip' | 'Sprinkler' | 'Surface';

export type SoilType = 'Sandy' | 'Loamy' | 'Clay/Vertisol' | 'Silty' | 'Mixed';

export type AreaUnit = 'Hectares' | 'Acres';

export type WeatherPreset = 'dry' | 'drizzle' | 'heavy_rain';

export type SensorStatus = 'nominal' | 'fault' | 'offline';

export type NavTab =
  | 'overview'
  | 'fields'
  | 'hardware'
  | 'history'
  | 'settings';

export type PhClassification = 'Acidic' | 'Neutral' | 'Alkaline' | 'Not specified';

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
  sensorStatus: SensorStatus;
  lastUpdated: string;
  history: HistoryPoint[];
  approvalAction: ApprovalAction;
  approvalTimestamp: string | null;
  approvalSnapshotKey: string | null;
}

export interface RecommendationResult {
  status: RecommendationStatus;
  explanation: string;
  nextStep: string;
  triggeredRule: 1 | 2 | 3 | 4;
  ruleLabel: string;
}

export interface WeatherState {
  preset: WeatherPreset;
  rainfallMm: number;
  temperatureC: number;
  humidityPct: number;
  windSpeedKmh: number;
  conditions: string;
  stationLabel: string;
}

export interface AuditLogEntry {
  id: string;
  timestamp: string;
  fieldId: string;
  fieldName: string;
  moisturePct: number | null;
  rainfallMm: number;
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
