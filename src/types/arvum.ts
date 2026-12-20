export type RecommendationStatus = 'IRRIGATE' | 'WAIT' | 'REVIEW';

export type ApprovalState = 'NONE' | 'AUTHORISED' | 'DISMISSED';

export type SensorSource = 'simulated' | 'esp32';

export type FaultType = 'NONE' | 'LOW_ANOMALY' | 'HIGH_ANOMALY';

export type IntegrityStatus =
  | 'Simulated'
  | 'Connected'
  | 'Fault'
  | 'Not connected'
  | 'Configured'
  | 'Active';

export type RainfallOption = 0 | 2 | 10;

export interface MoistureReading {
  value: number;
  timestamp: string;
  source: SensorSource;
  unit: '%';
}

export interface HistoryPoint {
  day: string;
  moisture: number;
}

export interface PlotProfile {
  id: 'plot-a' | 'plot-b';
  code: 'Plot A' | 'Plot B';
  name: string;
  crop: string;
  growthStage: string;
  defaultThreshold: number;
  defaultMoisture: number;
  history: HistoryPoint[];
  areaLabel: string;
  sensorNodeId: string;
}

export interface RecommendationResult {
  status: RecommendationStatus;
  explanation: string;
  triggeredRule: 1 | 2 | 3 | 4;
  ruleLabel: string;
}

export interface PlotFaultState {
  active: boolean;
  type: FaultType;
  simulatedValue: number | null;
}

export interface PlotApprovalRecord {
  status: ApprovalState;
  updatedAt: string | null;
}

export interface WeatherTelemetry {
  stationName: string;
  location: string;
  temperatureC: number;
  humidityPct: number;
  windSpeedKmh: number;
  rainfallForecastMm: RainfallOption;
  conditions: string;
  sourceLabel: string;
}

export interface SystemIntegrityItem {
  id: string;
  component: string;
  status: IntegrityStatus;
  detail: string;
}
