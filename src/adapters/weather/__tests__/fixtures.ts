/**
 * ARVUM Phase 1B-2 Increment 1 — Offline Research Task 03 Fixtures
 *
 * Strictly mocked offline JSON payloads matching verified Open-Meteo API
 * response shapes from Research Task 03 for the provisional Nashik
 * city-reference coordinates (20.0063, 73.7897) — NOT farm coordinates.
 */

import {
  BENCHMARK_VERSION_ID,
  buildCropProfileId,
  buildSoilProfileId,
  type Farm,
  type Field,
  type SensorCalibration,
  type SensorReading,
} from '../../../contracts';

export const NASHIK_CITY_REF_COORDS = Object.freeze({
  lat: 20.0063,
  lon: 73.7897,
});

export const T_RUN_INIT_UNIX = 1798524000; // 2026-12-29T06:00:00.000Z
export const T_RUN_INIT_UTC = '2026-12-29T06:00:00.000Z';
export const T_ECMWF_IFS_AVAIL_UNIX = 1798546165; // 2026-12-29T12:09:25.000Z
export const T_ECMWF_IFS025_AVAIL_UNIX = 1798549671; // 2026-12-29T13:07:51.000Z
export const T_GFS_AVAIL_UNIX = 1798544738; // 2026-12-29T11:45:38.000Z
export const T_ICON_AVAIL_UNIX = 1798541696; // 2026-12-29T10:54:56.000Z
export const T_FETCH_UTC = '2026-12-29T13:30:00.000Z';
export const T_EVAL_UTC = '2026-12-29T14:00:00.000Z';
export const T_CREATED_UTC = '2026-12-29T13:30:05.000Z';

export function utf8Bytes(text: string): Uint8Array {
  return new TextEncoder().encode(text);
}

function makeHourlyTimes(startIsoUtcNoZ: string, count: number): string[] {
  const startMs = Date.parse(`${startIsoUtcNoZ}Z`);
  const times: string[] = [];
  for (let i = 0; i < count; i += 1) {
    const dt = new Date(startMs + i * 3_600_000).toISOString();
    times.push(dt.slice(0, 16)); // Open-Meteo format: "YYYY-MM-DDTHH:mm"
  }
  return times;
}

function makeSeries(count: number, fn: (i: number) => number | null): Array<number | null> {
  const out: Array<number | null> = [];
  for (let i = 0; i < count; i += 1) {
    out.push(fn(i));
  }
  return out;
}

export function buildMetaBytes(overrides: {
  last_run_initialisation_time?: number;
  last_run_availability_time?: number;
  temporal_resolution_seconds?: number;
  update_interval_seconds?: number;
  data_end_time?: number;
} = {}): Uint8Array {
  return utf8Bytes(
    JSON.stringify({
      last_run_initialisation_time:
        overrides.last_run_initialisation_time ?? T_RUN_INIT_UNIX,
      last_run_availability_time:
        overrides.last_run_availability_time ?? T_ECMWF_IFS_AVAIL_UNIX,
      temporal_resolution_seconds: overrides.temporal_resolution_seconds ?? 3600,
      update_interval_seconds: overrides.update_interval_seconds ?? 21600,
      data_end_time: overrides.data_end_time ?? T_RUN_INIT_UNIX + 365 * 3600,
    })
  );
}

export function buildEcmwfIfsPayload(options: {
  hours?: number;
  rainAtHour?: (i: number) => number | null;
  precipAtHour?: (i: number) => number | null;
  swAtHour?: (i: number) => number | null;
  includeAliasedIconSoil?: boolean;
  includeDaily?: boolean;
  explicitModelField?: string;
  trailingNullHours?: number;
  undefinedUnitSoilLayer?: boolean;
} = {}): Record<string, unknown> {
  const hours = options.hours ?? 48;
  const trailingNulls = options.trailingNullHours ?? 0;
  const validCount = Math.max(0, hours - trailingNulls);

  const times = makeHourlyTimes('2026-12-29T00:00:00', hours);
  const soil0_7 = makeSeries(hours, (i) =>
    i < validCount ? Number((0.24 + (i % 5) * 0.002).toFixed(3)) : null
  );
  const soil7_28 = makeSeries(hours, (i) =>
    i < validCount ? Number((0.28 + (i % 3) * 0.001).toFixed(3)) : null
  );
  const soil28_100 = makeSeries(hours, (i) => (i < validCount ? 0.31 : null));
  const soil100_255 = makeSeries(hours, (i) => (i < validCount ? 0.33 : null));

  const hourly: Record<string, unknown> = {
    time: times,
    temperature_2m: makeSeries(hours, (i) =>
      i < validCount ? Number((20 + 6 * Math.sin((i * Math.PI) / 12)).toFixed(1)) : null
    ),
    relative_humidity_2m: makeSeries(hours, (i) =>
      i < validCount ? 45 + (i % 10) : null
    ),
    precipitation: makeSeries(hours, (i) =>
      i < validCount ? (options.precipAtHour ? options.precipAtHour(i) : 0) : null
    ),
    rain: makeSeries(hours, (i) =>
      i < validCount ? (options.rainAtHour ? options.rainAtHour(i) : 0) : null
    ),
    precipitation_probability: makeSeries(hours, (i) => (i < validCount ? 0 : null)),
    wind_speed_10m: makeSeries(hours, (i) => (i < validCount ? 7.2 : null)),
    shortwave_radiation: makeSeries(hours, (i) =>
      i < validCount
        ? options.swAtHour
          ? options.swAtHour(i)
          : i % 24 >= 6 && i % 24 <= 18
          ? 400
          : 0
        : null
    ),
    et0_fao_evapotranspiration: makeSeries(hours, (i) =>
      i < validCount ? 0.15 : null
    ),
    soil_moisture_0_to_7cm: soil0_7,
    soil_moisture_7_to_28cm: soil7_28,
    soil_moisture_28_to_100cm: soil28_100,
    soil_moisture_100_to_255cm: soil100_255,
  };

  const hourlyUnits: Record<string, string> = {
    time: 'iso8601',
    temperature_2m: '°C',
    relative_humidity_2m: '%',
    precipitation: 'mm',
    rain: 'mm',
    precipitation_probability: '%',
    wind_speed_10m: 'km/h',
    shortwave_radiation: 'W/m²',
    et0_fao_evapotranspiration: 'mm',
    soil_moisture_0_to_7cm: 'm³/m³',
    soil_moisture_7_to_28cm: 'm³/m³',
    soil_moisture_28_to_100cm: 'm³/m³',
    soil_moisture_100_to_255cm: 'm³/m³',
  };

  if (options.includeAliasedIconSoil) {
    // Verified Research Task 03 silent ECMWF aliasing of ICON layer names:
    hourly.soil_moisture_0_to_1cm = [...soil0_7];
    hourly.soil_moisture_1_to_3cm = [...soil0_7];
    hourly.soil_moisture_3_to_9cm = [...soil0_7];
    hourly.soil_moisture_9_to_27cm = [...soil7_28];
    hourly.soil_moisture_27_to_81cm = [...soil28_100];
    hourlyUnits.soil_moisture_0_to_1cm = 'm³/m³';
    hourlyUnits.soil_moisture_1_to_3cm = 'm³/m³';
    hourlyUnits.soil_moisture_3_to_9cm = 'm³/m³';
    hourlyUnits.soil_moisture_9_to_27cm = 'm³/m³';
    hourlyUnits.soil_moisture_27_to_81cm = 'm³/m³';
  }

  if (options.undefinedUnitSoilLayer) {
    hourly.soil_moisture_0_to_10cm = makeSeries(hours, () => null);
    hourlyUnits.soil_moisture_0_to_10cm = 'undefined';
  }

  const payload: Record<string, unknown> = {
    latitude: 19.999998,
    longitude: 73.8,
    generationtime_ms: 0.42,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    timezone_abbreviation: 'GMT',
    elevation: 580,
    hourly_units: hourlyUnits,
    hourly,
  };

  if (options.explicitModelField) {
    payload.model = options.explicitModelField;
  }

  if (options.includeDaily !== false) {
    payload.daily_units = {
      time: 'iso8601',
      et0_fao_evapotranspiration: 'mm',
      shortwave_radiation_sum: 'MJ/m²',
    };
    payload.daily = {
      time: ['2026-12-29', '2026-12-30'],
      et0_fao_evapotranspiration: [3.68, 3.67],
      shortwave_radiation_sum: [16.24, 16.5],
    };
  }

  return payload;
}

export function buildEcmwfIfs025PopMismatchPayload(): Record<string, unknown> {
  // Core ends at 36h, precipitation_probability continues to 48h (+12h mismatch).
  const totalSlots = 48;
  const coreSlots = 36;
  const times = makeHourlyTimes('2026-12-29T00:00:00', totalSlots);
  return {
    latitude: 20,
    longitude: 73.75,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    elevation: 580,
    hourly_units: {
      time: 'iso8601',
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      precipitation: 'mm',
      rain: 'mm',
      precipitation_probability: '%',
      wind_speed_10m: 'km/h',
      shortwave_radiation: 'W/m²',
    },
    hourly: {
      time: times,
      temperature_2m: makeSeries(totalSlots, (i) => (i < coreSlots ? 24 : null)),
      relative_humidity_2m: makeSeries(totalSlots, (i) => (i < coreSlots ? 42 : null)),
      precipitation: makeSeries(totalSlots, (i) => (i < coreSlots ? 0 : null)),
      rain: makeSeries(totalSlots, (i) => (i < coreSlots ? 0 : null)),
      precipitation_probability: makeSeries(totalSlots, (i) => (i >= 36 ? 20 : 5)),
      wind_speed_10m: makeSeries(totalSlots, (i) => (i < coreSlots ? 8 : null)),
      shortwave_radiation: makeSeries(totalSlots, (i) => (i < coreSlots ? 250 : null)),
    },
    daily_units: {
      time: 'iso8601',
      et0_fao_evapotranspiration: 'mm',
      shortwave_radiation_sum: 'MJ/m²',
    },
    daily: {
      time: ['2026-12-29'],
      et0_fao_evapotranspiration: [3.7],
      shortwave_radiation_sum: [15.9],
    },
  };
}

export function buildGfsGlobalPayload(): Record<string, unknown> {
  const hours = 48;
  const times = makeHourlyTimes('2026-12-29T00:00:00', hours);
  return {
    latitude: 19.973969,
    longitude: 73.828125,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    elevation: 580,
    hourly_units: {
      time: 'iso8601',
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      precipitation: 'mm',
      rain: 'mm',
      precipitation_probability: '%',
      wind_speed_10m: 'km/h',
      shortwave_radiation: 'W/m²',
      et0_fao_evapotranspiration: 'mm',
      soil_moisture_0_to_10cm: 'm³/m³',
      soil_moisture_10_to_40cm: 'm³/m³',
      soil_moisture_40_to_100cm: 'm³/m³',
      soil_moisture_100_to_200cm: 'm³/m³',
    },
    hourly: {
      time: times,
      temperature_2m: makeSeries(hours, (i) => Number((19 + 7 * Math.sin((i * Math.PI) / 12)).toFixed(1))),
      relative_humidity_2m: makeSeries(hours, () => 38),
      precipitation: makeSeries(hours, () => 0),
      rain: makeSeries(hours, () => 0),
      precipitation_probability: makeSeries(hours, () => 0),
      wind_speed_10m: makeSeries(hours, () => 10.5),
      shortwave_radiation: makeSeries(hours, (i) => (i % 24 >= 6 && i % 24 <= 18 ? 420 : 0)),
      et0_fao_evapotranspiration: makeSeries(hours, (i) => (i === 0 ? 0.03 : 0.19)),
      soil_moisture_0_to_10cm: makeSeries(hours, () => 0.18),
      soil_moisture_10_to_40cm: makeSeries(hours, () => 0.22),
      soil_moisture_40_to_100cm: makeSeries(hours, () => 0.26),
      soil_moisture_100_to_200cm: makeSeries(hours, () => 0.29),
    },
    daily_units: {
      time: 'iso8601',
      et0_fao_evapotranspiration: 'mm',
      shortwave_radiation_sum: 'MJ/m²',
    },
    daily: {
      time: ['2026-12-29', '2026-12-30'],
      et0_fao_evapotranspiration: [4.45, 4.57],
      shortwave_radiation_sum: [17.1, 17.4],
    },
  };
}

export function buildIconGlobalPayload(): Record<string, unknown> {
  const totalSlots = 48;
  const coreSlots = 36;
  const times = makeHourlyTimes('2026-12-29T00:00:00', totalSlots);
  return {
    latitude: 20.087887,
    longitude: 73.78919,
    utc_offset_seconds: 0,
    timezone: 'GMT',
    elevation: 580,
    hourly_units: {
      time: 'iso8601',
      temperature_2m: '°C',
      relative_humidity_2m: '%',
      precipitation: 'mm',
      rain: 'mm',
      precipitation_probability: '%',
      wind_speed_10m: 'km/h',
      shortwave_radiation: 'W/m²',
      soil_moisture_0_to_1cm: 'm³/m³',
      soil_moisture_1_to_3cm: 'm³/m³',
      soil_moisture_3_to_9cm: 'm³/m³',
      soil_moisture_9_to_27cm: 'm³/m³',
      soil_moisture_27_to_81cm: 'm³/m³',
    },
    hourly: {
      time: times,
      temperature_2m: makeSeries(totalSlots, (i) => (i < coreSlots ? 22 : null)),
      relative_humidity_2m: makeSeries(totalSlots, (i) => (i < coreSlots ? 44 : null)),
      precipitation: makeSeries(totalSlots, (i) => (i < coreSlots ? 0 : null)),
      rain: makeSeries(totalSlots, (i) => (i < coreSlots ? 0 : null)),
      precipitation_probability: makeSeries(totalSlots, () => 10),
      wind_speed_10m: makeSeries(totalSlots, (i) => (i < coreSlots ? 9 : null)),
      shortwave_radiation: makeSeries(totalSlots, (i) => (i < coreSlots ? 300 : null)),
      soil_moisture_0_to_1cm: makeSeries(totalSlots, (i) => (i < coreSlots ? 0.14 : null)),
      soil_moisture_1_to_3cm: makeSeries(totalSlots, (i) => (i < coreSlots ? 0.16 : null)),
      soil_moisture_3_to_9cm: makeSeries(totalSlots, (i) => (i < coreSlots ? 0.19 : null)),
      soil_moisture_9_to_27cm: makeSeries(totalSlots, (i) => (i < coreSlots ? 0.23 : null)),
      soil_moisture_27_to_81cm: makeSeries(totalSlots, (i) => (i < coreSlots ? 0.27 : null)),
    },
  };
}

export function buildBestMatchPayload(): Record<string, unknown> {
  const base = buildEcmwfIfsPayload({ hours: 48 });
  const hourly = base.hourly as Record<string, unknown>;
  const hourlyUnits = base.hourly_units as Record<string, string>;
  // Mix GFS native layer into ECMWF-like payload (observed in best_match stitching)
  hourly.soil_moisture_0_to_10cm = makeSeries(48, () => 0.18);
  hourlyUnits.soil_moisture_0_to_10cm = 'm³/m³';
  return base;
}

export const HTTP_400_INVALID_MODEL_BYTES = utf8Bytes(
  '{"error":true,"reason":"Invalid value: Cannot initialize MultiDomains from invalid String value nonexistent_model"}'
);

export const MALFORMED_JSON_BYTES = utf8Bytes('{"latitude":20.0,"hourly":[');

export const INVALID_UTF8_RAW_BYTES = new Uint8Array([
  0x7b, 0xff, 0xfe, 0x80, 0x22, 0x62, 0x61, 0x64, 0x22, 0x7d,
]);

// --- Frozen Phase 1A Domain Fixtures for End-to-End Tests ---

export function makeTestFarm(overrides: Partial<Farm> = {}): Farm {
  return {
    id: 'farm-nashik-01',
    name: 'Provisional Test Vineyard',
    country: 'India',
    state: 'Maharashtra',
    district: 'Nashik',
    village: 'City Reference Test',
    coordinates: { ...NASHIK_CITY_REF_COORDS },
    timezone: 'Asia/Kolkata',
    totalAreaValue: 2.0,
    totalAreaUnit: 'Hectares',
    operatingMode: 'ADVISORY',
    createdAtUtc: T_FETCH_UTC,
    updatedAtUtc: T_FETCH_UTC,
    ...overrides,
  };
}

export function makeTestField(overrides: Partial<Field> = {}): Field {
  return {
    id: 'fld-grapes-01',
    farmId: 'farm-nashik-01',
    name: 'Block A',
    areaValue: 1.0,
    areaUnit: 'Hectares',
    cropProfileId: buildCropProfileId('Grapes', 'Thompson Seedless'),
    soilProfileId: buildSoilProfileId('Clay/Vertisol'),
    benchmarkVersion: BENCHMARK_VERSION_ID,
    varietyInput: 'Thompson Seedless',
    varietyMatchStatus: 'EXACT',
    growthStage: 'Vegetative',
    irrigationMethod: 'Drip',
    madConfig: {
      mode: 'PROFILE_DEFAULT',
      valuePct: null,
      overrideReason: null,
      updatedByUserId: 'usr-01',
      updatedAtUtc: T_FETCH_UTC,
    },
    soilPh: 7.2,
    drainageNotes: 'Test notes.',
    organicMatterNotes: 'Test compost.',
    pinLabel: 'GPIO 34',
    createdAtUtc: T_FETCH_UTC,
    updatedAtUtc: T_FETCH_UTC,
    ...overrides,
  };
}

export function makeRealCalibration(
  overrides: Partial<SensorCalibration> = {}
): SensorCalibration {
  return {
    id: 'cal-real-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-grapes-01',
    sensorRef: 'probe-01',
    origin: 'REAL',
    orientation: 'DRY_GT_WET',
    adcResolutionBits: 12,
    dryAdcRef: 3400,
    wetAdcRef: 900,
    minSafeAdc: 50,
    maxSafeAdc: 4050,
    method: 'TWO_POINT_AIR_WATER',
    verifiedByUserId: 'usr-01',
    effectiveFromUtc: '2026-12-20T00:00:00.000Z',
    supersededById: null,
    notes: 'Bench calibrated',
    ...overrides,
  };
}

export function makeRealReading(
  overrides: Partial<SensorReading> = {}
): SensorReading {
  return {
    id: 'rdg-real-01',
    farmId: 'farm-nashik-01',
    fieldId: 'fld-grapes-01',
    calibrationId: 'cal-real-01',
    recordedByUserId: null,
    deviceRef: 'esp32-01',
    sensorRef: 'probe-01',
    moisturePct: 24,
    rawAdc: 2800,
    adcResolutionBits: 12,
    hardwareFaultRuleId: null,
    provenance: {
      origin: 'REAL',
      collectionMethod: 'LIVE_SENSOR',
      validationState: 'VALIDATED',
      sensorCalibration: {
        applicability: 'APPLICABLE',
        status: 'CALIBRATED',
        calibrationId: 'cal-real-01',
        orientation: 'DRY_GT_WET',
        referenceSource: 'LAB_BENCH',
      },
      freshness: {
        state: 'UNKNOWN',
        observedAtUtc: '2026-12-29T13:55:00.000Z',
        evaluatedAtUtc: T_EVAL_UTC,
        ageSeconds: 300,
        maxAgeSeconds: null,
        timezoneCertainty: 'UTC_EXACT',
      },
      diagnostics: {
        availability: 'PRESENT',
        faults: [],
        detail: null,
        hardwareFaultRuleId: null,
      },
      sourceInputs: [],
    },
    observedAtUtc: '2026-12-29T13:55:00.000Z',
    ingestedAtUtc: '2026-12-29T13:55:10.000Z',
    legacyTimestampRaw: null,
    idempotencyKey: 'idem-01',
    ...overrides,
  };
}
