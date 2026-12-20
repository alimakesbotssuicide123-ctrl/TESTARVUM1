import { PlotProfile, RainfallOption, WeatherTelemetry } from '../types/arvum';

export const REGION_LABEL = 'Nashik, Maharashtra, India';
export const PROTOTYPE_LABEL = 'Prototype Demonstration';
export const SYSTEM_STATUS_LABEL = 'System Active · Demo Telemetry Mode';
export const WEATHER_BANNER_LABEL = 'Demonstration Weather Data · Nashik Station Simulated';

export const RAINFALL_OPTIONS: RainfallOption[] = [0, 2, 10];

export const FAULT_PRESETS = {
  LOW_ANOMALY: {
    label: 'Unrealistic Low (2%)',
    value: 2,
    description: 'Simulates a disconnected or dry-air probe reading.',
  },
  HIGH_ANOMALY: {
    label: 'Unrealistic High (98%)',
    value: 98,
    description: 'Simulates a shorted cable or flooded sensor housing.',
  },
} as const;

export const INITIAL_PLOTS: PlotProfile[] = [
  {
    id: 'plot-a',
    code: 'Plot A',
    name: 'North Plot',
    crop: 'Table Grapes',
    growthStage: 'Vegetative Stage',
    defaultThreshold: 30,
    defaultMoisture: 26,
    areaLabel: 'Simulated vineyard block · Zone N1',
    sensorNodeId: 'SIM-NODE-N1',
    history: [
      { day: 'Mon', moisture: 38 },
      { day: 'Tue', moisture: 35 },
      { day: 'Wed', moisture: 33 },
      { day: 'Thu', moisture: 31 },
      { day: 'Fri', moisture: 29 },
      { day: 'Sat', moisture: 27 },
      { day: 'Sun', moisture: 26 },
    ],
  },
  {
    id: 'plot-b',
    code: 'Plot B',
    name: 'South Plot',
    crop: 'Table Grapes',
    growthStage: 'Shoot Growth Stage',
    defaultThreshold: 35,
    defaultMoisture: 42,
    areaLabel: 'Simulated vineyard block · Zone S1',
    sensorNodeId: 'SIM-NODE-S1',
    history: [
      { day: 'Mon', moisture: 49 },
      { day: 'Tue', moisture: 47 },
      { day: 'Wed', moisture: 45 },
      { day: 'Thu', moisture: 44 },
      { day: 'Fri', moisture: 43 },
      { day: 'Sat', moisture: 42 },
      { day: 'Sun', moisture: 42 },
    ],
  },
];

export const BASE_WEATHER_BY_RAINFALL: Record<RainfallOption, Omit<WeatherTelemetry, 'rainfallForecastMm'>> = {
  0: {
    stationName: 'Nashik Station Simulated',
    location: 'Nashik',
    temperatureC: 32,
    humidityPct: 48,
    windSpeedKmh: 14,
    conditions: 'Partly Cloudy',
    sourceLabel: WEATHER_BANNER_LABEL,
  },
  2: {
    stationName: 'Nashik Station Simulated',
    location: 'Nashik',
    temperatureC: 30,
    humidityPct: 62,
    windSpeedKmh: 17,
    conditions: 'Scattered Cloud',
    sourceLabel: WEATHER_BANNER_LABEL,
  },
  10: {
    stationName: 'Nashik Station Simulated',
    location: 'Nashik',
    temperatureC: 27,
    humidityPct: 81,
    windSpeedKmh: 22,
    conditions: 'Rain Forecast',
    sourceLabel: WEATHER_BANNER_LABEL,
  },
};

export function getSimulatedWeather(rainfallForecastMm: RainfallOption): WeatherTelemetry {
  return {
    ...BASE_WEATHER_BY_RAINFALL[rainfallForecastMm],
    rainfallForecastMm,
  };
}
