/**
 * ARVUM Phase 1B-2 Increment 1 — Pure Byte-Level Open-Meteo Parser
 *
 * Offline-only pure parser transforming exact received Open-Meteo HTTP response
 * bytes (plus optional companion meta.json bytes) into a schema-validated,
 * hash-bound WeatherIngestionEnvelope.
 *
 * GUARANTEES:
 * - Zero network I/O, zero fetch/http/https/net, zero node:* imports.
 * - Hashes EXACT raw Uint8Array bytes BEFORE UTF-8 decoding or JSON parsing.
 * - Enforces explicit model attribution catalog grounded in Research Task 03.
 * - Detects silent ECMWF soil-layer aliasing of ICON layer names element-wise.
 * - Tags horizon-mismatched precipitation_probability (e.g. +12h) as
 *   AUXILIARY_UNATTRIBUTED_SOURCE.
 * - Handles Open-Meteo "undefined" unit sentinel as unavailable (null array).
 * - Never coerces missing/null/incomplete rainfall windows to 0.
 * - Forces best_match, icon_global, and icon_seamless to RESEARCH_ONLY.
 * - Never performs automatic fallback to GFS or any other model.
 */

import {
  WeatherIngestionEnvelopeSchema,
  computeEnvelopeHash,
  sha256Bytes,
} from './hashing';
import type {
  CoreMeteorologicalSummary,
  EnvelopePurpose,
  FallbackLineage,
  LicenceAndAttribution,
  MetaAvailabilityState,
  ModelAttributionBasis,
  ModelledSoilMoistureLayer,
  PrecipitationProbabilityAttribution,
  PrecipitationProbabilitySummary,
  PrecipitationSeriesSummary,
  ProviderEtoSummary,
  SoilLayerSchemeOwner,
  VariableAvailabilityEntry,
  WeatherIngestionEnvelope,
} from './contracts';
import { ENVELOPE_SCHEMA_VERSION } from './contracts';

export const OPEN_METEO_PROVIDER_ID = 'open-meteo' as const;
export const OPEN_METEO_FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast' as const;

export const OPEN_METEO_FREE_TIER_LICENCE: LicenceAndAttribution = Object.freeze({
  licenceId: 'CC-BY-4.0',
  commercialUsePermitted: false,
  attributionText: 'Weather data by Open-Meteo.com',
  termsUrl: 'https://open-meteo.com/en/terms',
});

export interface OpenMeteoModelSpec {
  readonly requestedModelId: string;
  readonly metaDomain: string | null;
  readonly metaEndpoint: string | null;
  readonly isBlended: boolean;
  readonly researchOnly: boolean;
  readonly maxVerifiedCoreHours: number | null;
  readonly soilSchemeOwner: SoilLayerSchemeOwner;
  readonly nativeSoilLayers: readonly string[];
}

const ECMWF_NATIVE_SOIL_LAYERS = [
  'soil_moisture_0_to_7cm',
  'soil_moisture_7_to_28cm',
  'soil_moisture_28_to_100cm',
  'soil_moisture_100_to_255cm',
] as const;

const GFS_NATIVE_SOIL_LAYERS = [
  'soil_moisture_0_to_10cm',
  'soil_moisture_10_to_40cm',
  'soil_moisture_40_to_100cm',
  'soil_moisture_100_to_200cm',
] as const;

const ICON_NATIVE_SOIL_LAYERS = [
  'soil_moisture_0_to_1cm',
  'soil_moisture_1_to_3cm',
  'soil_moisture_3_to_9cm',
  'soil_moisture_9_to_27cm',
  'soil_moisture_27_to_81cm',
] as const;

const SOIL_LAYER_METADATA: Readonly<
  Record<
    string,
    { depthTopCm: number; depthBottomCm: number; schemeOwner: SoilLayerSchemeOwner }
  >
> = Object.freeze({
  soil_moisture_0_to_1cm: { depthTopCm: 0, depthBottomCm: 1, schemeOwner: 'ICON' },
  soil_moisture_1_to_3cm: { depthTopCm: 1, depthBottomCm: 3, schemeOwner: 'ICON' },
  soil_moisture_3_to_9cm: { depthTopCm: 3, depthBottomCm: 9, schemeOwner: 'ICON' },
  soil_moisture_9_to_27cm: { depthTopCm: 9, depthBottomCm: 27, schemeOwner: 'ICON' },
  soil_moisture_27_to_81cm: { depthTopCm: 27, depthBottomCm: 81, schemeOwner: 'ICON' },
  soil_moisture_0_to_7cm: { depthTopCm: 0, depthBottomCm: 7, schemeOwner: 'ECMWF' },
  soil_moisture_7_to_28cm: { depthTopCm: 7, depthBottomCm: 28, schemeOwner: 'ECMWF' },
  soil_moisture_28_to_100cm: { depthTopCm: 28, depthBottomCm: 100, schemeOwner: 'ECMWF' },
  soil_moisture_100_to_255cm: { depthTopCm: 100, depthBottomCm: 255, schemeOwner: 'ECMWF' },
  soil_moisture_0_to_10cm: { depthTopCm: 0, depthBottomCm: 10, schemeOwner: 'GFS' },
  soil_moisture_10_to_40cm: { depthTopCm: 10, depthBottomCm: 40, schemeOwner: 'GFS' },
  soil_moisture_40_to_100cm: { depthTopCm: 40, depthBottomCm: 100, schemeOwner: 'GFS' },
  soil_moisture_100_to_200cm: { depthTopCm: 100, depthBottomCm: 200, schemeOwner: 'GFS' },
});

export const OPEN_METEO_MODEL_CATALOG: Readonly<Record<string, OpenMeteoModelSpec>> =
  Object.freeze({
    ecmwf_ifs: Object.freeze({
      requestedModelId: 'ecmwf_ifs',
      metaDomain: 'ecmwf_ifs',
      metaEndpoint: 'https://api.open-meteo.com/data/ecmwf_ifs/static/meta.json',
      isBlended: false,
      researchOnly: false,
      maxVerifiedCoreHours: 366,
      soilSchemeOwner: 'ECMWF',
      nativeSoilLayers: ECMWF_NATIVE_SOIL_LAYERS,
    }),
    ecmwf_ifs025: Object.freeze({
      requestedModelId: 'ecmwf_ifs025',
      metaDomain: 'ecmwf_ifs025',
      metaEndpoint: 'https://api.open-meteo.com/data/ecmwf_ifs025/static/meta.json',
      isBlended: false,
      researchOnly: false,
      maxVerifiedCoreHours: 354,
      soilSchemeOwner: 'ECMWF',
      nativeSoilLayers: ECMWF_NATIVE_SOIL_LAYERS,
    }),
    gfs_global: Object.freeze({
      requestedModelId: 'gfs_global',
      metaDomain: 'ncep_gfs025',
      metaEndpoint: 'https://api.open-meteo.com/data/ncep_gfs025/static/meta.json',
      isBlended: false,
      researchOnly: false,
      maxVerifiedCoreHours: 384,
      soilSchemeOwner: 'GFS',
      nativeSoilLayers: GFS_NATIVE_SOIL_LAYERS,
    }),
    gfs_seamless: Object.freeze({
      requestedModelId: 'gfs_seamless',
      metaDomain: 'ncep_gfs025',
      metaEndpoint: 'https://api.open-meteo.com/data/ncep_gfs025/static/meta.json',
      isBlended: false,
      researchOnly: false,
      maxVerifiedCoreHours: 384,
      soilSchemeOwner: 'GFS',
      nativeSoilLayers: GFS_NATIVE_SOIL_LAYERS,
    }),
    icon_global: Object.freeze({
      requestedModelId: 'icon_global',
      metaDomain: 'dwd_icon',
      metaEndpoint: 'https://api.open-meteo.com/data/dwd_icon/static/meta.json',
      isBlended: false,
      researchOnly: true,
      maxVerifiedCoreHours: 186,
      soilSchemeOwner: 'ICON',
      nativeSoilLayers: ICON_NATIVE_SOIL_LAYERS,
    }),
    icon_seamless: Object.freeze({
      requestedModelId: 'icon_seamless',
      metaDomain: 'dwd_icon',
      metaEndpoint: 'https://api.open-meteo.com/data/dwd_icon/static/meta.json',
      isBlended: false,
      researchOnly: true,
      maxVerifiedCoreHours: 186,
      soilSchemeOwner: 'ICON',
      nativeSoilLayers: ICON_NATIVE_SOIL_LAYERS,
    }),
    best_match: Object.freeze({
      requestedModelId: 'best_match',
      metaDomain: null,
      metaEndpoint: null,
      isBlended: true,
      researchOnly: true,
      maxVerifiedCoreHours: null,
      soilSchemeOwner: 'UNKNOWN',
      nativeSoilLayers: [],
    }),
  });

const CORE_METEOROLOGICAL_VARS = [
  'temperature_2m',
  'relative_humidity_2m',
  'precipitation',
  'rain',
  'wind_speed_10m',
  'shortwave_radiation',
] as const;

export function isModelAdvisoryEligible(modelId: string): boolean {
  const spec = OPEN_METEO_MODEL_CATALOG[modelId];
  if (!spec) return false;
  return !spec.isBlended && !spec.researchOnly;
}

function roundNumber(value: number, decimals: number): number {
  const factor = 10 ** decimals;
  return Math.round(value * factor) / factor;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function decodeUtf8Bytes(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: false }).decode(bytes);
}

function haversineMeters(
  a: { lat: number; lon: number },
  b: { lat: number; lon: number }
): number {
  const R = 6371000;
  const toRad = (deg: number) => (deg * Math.PI) / 180;
  const dLat = toRad(b.lat - a.lat);
  const dLon = toRad(b.lon - a.lon);
  const lat1 = toRad(a.lat);
  const lat2 = toRad(b.lat);
  const sinLat = Math.sin(dLat / 2);
  const sinLon = Math.sin(dLon / 2);
  const h = sinLat * sinLat + Math.cos(lat1) * Math.cos(lat2) * sinLon * sinLon;
  return roundNumber(2 * R * Math.atan2(Math.sqrt(h), Math.sqrt(Math.max(0, 1 - h))), 2);
}

function unixSecondsToUtcIso(unixSeconds: number): string {
  return new Date(unixSeconds * 1000).toISOString();
}

function parseOpenMeteoTimeToUtcIso(rawTime: string, utcOffsetSeconds: number): string | null {
  // Date-only "YYYY-MM-DD"
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawTime);
  if (dateOnlyMatch) {
    const [, y, m, d] = dateOnlyMatch;
    const ms = Date.UTC(Number(y), Number(m) - 1, Number(d), 0, 0, 0, 0) - utcOffsetSeconds * 1000;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  // Datetime without explicit zone: "YYYY-MM-DDTHH:mm" or "YYYY-MM-DDTHH:mm:ss"
  const dtMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2}))?$/.exec(rawTime);
  if (dtMatch) {
    const [, y, m, d, hh, mm, ss] = dtMatch;
    const ms =
      Date.UTC(Number(y), Number(m) - 1, Number(d), Number(hh), Number(mm), Number(ss ?? '0'), 0) -
      utcOffsetSeconds * 1000;
    return Number.isFinite(ms) ? new Date(ms).toISOString() : null;
  }

  // Already has Z or offset
  const parsed = Date.parse(rawTime);
  if (Number.isFinite(parsed)) {
    return new Date(parsed).toISOString();
  }
  return null;
}

function parseFiniteNumericArray(raw: unknown): Array<number | null> | null {
  if (!Array.isArray(raw)) return null;
  return raw.map((item) => (isFiniteNumber(item) ? item : null));
}

function arraysElementWiseEqual(
  a: ReadonlyArray<number | null>,
  b: ReadonlyArray<number | null>
): boolean {
  if (a.length !== b.length || a.length === 0) return false;
  for (let i = 0; i < a.length; i += 1) {
    if (a[i] !== b[i]) return false;
  }
  return true;
}

// --- Open-Meteo meta.json Parser ---

export interface ParsedOpenMeteoMeta {
  ok: true;
  rawMetaResponseHash: string;
  rawMetaResponseByteLength: number;
  lastRunInitializationTimeUtc: string;
  lastRunAvailabilityTimeUtc: string;
  updateIntervalSeconds: number | null;
  temporalResolutionSeconds: number | null;
  dataEndTimeUtc: string | null;
}

export interface InvalidOpenMeteoMeta {
  ok: false;
  rawMetaResponseHash: string;
  rawMetaResponseByteLength: number;
  reason: string;
}

export type OpenMeteoMetaParseResult = ParsedOpenMeteoMeta | InvalidOpenMeteoMeta;

/**
 * Parses exact raw meta.json bytes after hashing them untouched.
 */
export function parseOpenMeteoMetaBytes(rawMetaBytes: Uint8Array): OpenMeteoMetaParseResult {
  const rawMetaResponseHash = sha256Bytes(rawMetaBytes);
  const rawMetaResponseByteLength = rawMetaBytes.byteLength;

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodeUtf8Bytes(rawMetaBytes));
  } catch (err) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: `Malformed meta.json JSON: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  if (!isPlainObject(parsed)) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: 'meta.json root must be a JSON object.',
    };
  }

  const init = parsed.last_run_initialisation_time;
  const avail = parsed.last_run_availability_time;
  if (!isFiniteNumber(init) || !Number.isInteger(init) || init <= 0) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: 'meta.json missing valid integer last_run_initialisation_time.',
    };
  }
  if (!isFiniteNumber(avail) || !Number.isInteger(avail) || avail <= 0) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: 'meta.json missing valid integer last_run_availability_time.',
    };
  }

  const updateRaw = parsed.update_interval_seconds;
  const temporalRaw = parsed.temporal_resolution_seconds;
  const dataEndRaw = parsed.data_end_time;

  const updateIntervalSeconds =
    isFiniteNumber(updateRaw) && Number.isInteger(updateRaw) && updateRaw > 0
      ? updateRaw
      : null;
  const temporalResolutionSeconds =
    isFiniteNumber(temporalRaw) && Number.isInteger(temporalRaw) && temporalRaw > 0
      ? temporalRaw
      : null;
  const dataEndTimeUtc =
    isFiniteNumber(dataEndRaw) && Number.isInteger(dataEndRaw) && dataEndRaw > 0
      ? unixSecondsToUtcIso(dataEndRaw)
      : null;

  return {
    ok: true,
    rawMetaResponseHash,
    rawMetaResponseByteLength,
    lastRunInitializationTimeUtc: unixSecondsToUtcIso(init),
    lastRunAvailabilityTimeUtc: unixSecondsToUtcIso(avail),
    updateIntervalSeconds,
    temporalResolutionSeconds,
    dataEndTimeUtc,
  };
}

// --- Open-Meteo Forecast Response Parser ---

export interface ParseOpenMeteoInput {
  id: string;
  farmId: string;
  requestedPurpose: EnvelopePurpose;
  origin: 'REAL' | 'SIMULATED' | 'DEMO' | 'UNKNOWN';
  requestedModelId: string;
  requestedCoordinates: { lat: number; lon: number };
  timezone: string;
  requestedHorizonHours: number;
  targetWindowHours?: number;
  retrievalTimeUtc: string;
  createdAtUtc: string;
  httpStatus: number;
  rawResponseBytes: Uint8Array;
  rawResponseContentType?: string | null;
  providerEndpoint?: string;
  providerRequestId?: string | null;
  metaEndpoint?: string | null;
  metaRetrievalTimeUtc?: string | null;
  rawMetaBytes?: Uint8Array | null;
  metaFetchFailed?: boolean;
  fallbackLineage?: FallbackLineage;
  licenceAndAttribution?: LicenceAndAttribution;
}

export interface ParseOpenMeteoResult {
  envelope: WeatherIngestionEnvelope;
  projectionEligible: boolean;
  blockedReasons: string[];
  contradictions: string[];
  aliasedSoilLayers: Array<{ layerName: string; aliasedTo: string }>;
}

const NO_FALLBACK_LINEAGE: FallbackLineage = Object.freeze({
  isFallback: false,
  primaryRequestedModelId: null,
  primaryEnvelopeId: null,
  primaryEnvelopeHash: null,
  reasonCode: null,
  detail: null,
});

function finalizeEnvelope(
  draft: Omit<WeatherIngestionEnvelope, 'envelopeHash'>
): WeatherIngestionEnvelope {
  const envelopeHash = computeEnvelopeHash(draft);
  const full: WeatherIngestionEnvelope = { ...draft, envelopeHash };
  const check = WeatherIngestionEnvelopeSchema.safeParse(full);
  if (!check.success) {
    throw new Error(
      `Open-Meteo parser produced invalid WeatherIngestionEnvelope: ${check.error.issues
        .map((i) => `${i.path.join('.')}: ${i.message}`)
        .join('; ')}`
    );
  }
  return check.data;
}

function summarizePrecipitationWindow(params: {
  values: ReadonlyArray<number | null> | null;
  timesUtc: ReadonlyArray<string | null>;
  unit: string;
  targetSlots: number;
}): PrecipitationSeriesSummary | null {
  if (params.values === null || params.timesUtc.length === 0) return null;
  const sliceLen = Math.min(params.targetSlots, params.values.length, params.timesUtc.length);
  if (sliceLen <= 0) return null;

  let nonNullCount = 0;
  let sum = 0;
  for (let i = 0; i < sliceLen; i += 1) {
    const v = params.values[i];
    if (v !== null && v >= 0) {
      nonNullCount += 1;
      sum += v;
    }
  }

  // Strictly preserve null when window is incomplete; never coerce missing to 0.
  const isComplete = sliceLen === params.targetSlots && nonNullCount === params.targetSlots;
  const windowFromUtc = params.timesUtc[0] ?? null;
  const windowToUtc = params.timesUtc[sliceLen - 1] ?? null;

  return {
    unit: params.unit,
    totalMmOrNull: isComplete ? roundNumber(sum, 3) : null,
    windowFromUtc,
    windowToUtc,
    slotCount: sliceLen,
    nonNullCount,
  };
}

function buildCoreSummary(params: {
  hourly: Record<string, unknown>;
  daily: Record<string, unknown> | null;
  hourlyTimesUtc: ReadonlyArray<string | null>;
  targetSlots: number;
}): CoreMeteorologicalSummary | null {
  const tempArr = parseFiniteNumericArray(params.hourly.temperature_2m);
  const rhArr = parseFiniteNumericArray(params.hourly.relative_humidity_2m);
  const windArr = parseFiniteNumericArray(params.hourly.wind_speed_10m);
  const swArr = parseFiniteNumericArray(params.hourly.shortwave_radiation);

  const sliceEnd = Math.min(params.targetSlots, params.hourlyTimesUtc.length);
  if (sliceEnd <= 0) return null;

  let tempMinC: number | null = null;
  let tempMaxC: number | null = null;
  let tempMeanC: number | null = null;
  if (tempArr) {
    const validTemps: number[] = [];
    for (let i = 0; i < Math.min(sliceEnd, tempArr.length); i += 1) {
      const v = tempArr[i];
      if (v !== null) validTemps.push(v);
    }
    if (validTemps.length === params.targetSlots && validTemps.length > 0) {
      tempMinC = roundNumber(Math.min(...validTemps), 2);
      tempMaxC = roundNumber(Math.max(...validTemps), 2);
      tempMeanC = roundNumber(
        validTemps.reduce((acc, v) => acc + v, 0) / validTemps.length,
        2
      );
      // Guarantee ordering after rounding
      if (tempMeanC < tempMinC) tempMeanC = tempMinC;
      if (tempMeanC > tempMaxC) tempMeanC = tempMaxC;
    }
  }

  let humidityPct: number | null = null;
  if (rhArr) {
    const validRh: number[] = [];
    for (let i = 0; i < Math.min(sliceEnd, rhArr.length); i += 1) {
      const v = rhArr[i];
      if (v !== null && v >= 0 && v <= 100) validRh.push(v);
    }
    if (validRh.length === params.targetSlots && validRh.length > 0) {
      humidityPct = roundNumber(
        validRh.reduce((acc, v) => acc + v, 0) / validRh.length,
        2
      );
    }
  }

  let windSpeedKmh: number | null = null;
  if (windArr) {
    const validWind: number[] = [];
    for (let i = 0; i < Math.min(sliceEnd, windArr.length); i += 1) {
      const v = windArr[i];
      if (v !== null && v >= 0) validWind.push(v);
    }
    if (validWind.length === params.targetSlots && validWind.length > 0) {
      windSpeedKmh = roundNumber(
        validWind.reduce((acc, v) => acc + v, 0) / validWind.length,
        2
      );
    }
  }

  // Incoming shortwave radiation (Rs) in MJ/m2/day — strictly NOT Ra.
  let shortwaveRadiationSumMJm2: number | null = null;
  if (params.daily) {
    const dailySw = parseFiniteNumericArray(params.daily.shortwave_radiation_sum);
    if (dailySw && dailySw.length > 0 && dailySw[0] !== null && dailySw[0] >= 0) {
      shortwaveRadiationSumMJm2 = roundNumber(dailySw[0], 3);
    }
  }
  if (shortwaveRadiationSumMJm2 === null && swArr) {
    const validSw: number[] = [];
    for (let i = 0; i < Math.min(sliceEnd, swArr.length); i += 1) {
      const v = swArr[i];
      if (v !== null && v >= 0) validSw.push(v);
    }
    if (validSw.length === params.targetSlots && validSw.length > 0) {
      // W/m2 hourly average -> MJ/m2 over slice: sum(W/m2) * 3600 / 1e6
      shortwaveRadiationSumMJm2 = roundNumber(
        (validSw.reduce((acc, v) => acc + v, 0) * 3600) / 1_000_000,
        3
      );
    }
  }

  return {
    tempMeanC,
    tempMinC,
    tempMaxC,
    humidityPct,
    windSpeedKmh,
    shortwaveRadiationSumMJm2,
    windowFromUtc: params.hourlyTimesUtc[0] ?? null,
    windowToUtc: params.hourlyTimesUtc[sliceEnd - 1] ?? null,
  };
}

function buildProviderEtoSummary(params: {
  hourly: Record<string, unknown>;
  hourlyUnits: Record<string, string>;
  daily: Record<string, unknown> | null;
  dailyUnits: Record<string, string>;
  hourlyTimesUtc: ReadonlyArray<string | null>;
  dailyTimesUtc: ReadonlyArray<string | null>;
  targetSlots: number;
}): ProviderEtoSummary | null {
  if (params.daily) {
    const dailyEto = parseFiniteNumericArray(params.daily.et0_fao_evapotranspiration);
    if (dailyEto && dailyEto.length > 0) {
      const firstVal = dailyEto[0];
      const nonNullCount = dailyEto.filter((v) => v !== null && v >= 0).length;
      return {
        valueMmDay: firstVal !== null && firstVal >= 0 ? roundNumber(firstVal, 3) : null,
        methodLabel: 'FAO-56 Penman-Monteith (provider-computed audit only)',
        unit: params.dailyUnits.et0_fao_evapotranspiration ?? 'mm',
        sourceWindowFromUtc: params.dailyTimesUtc[0] ?? null,
        sourceWindowToUtc: params.dailyTimesUtc[0] ?? null,
        nonNullCount,
        slotCount: dailyEto.length,
      };
    }
  }

  const hourlyEto = parseFiniteNumericArray(params.hourly.et0_fao_evapotranspiration);
  if (hourlyEto && hourlyEto.length > 0) {
    const sliceEnd = Math.min(params.targetSlots, hourlyEto.length);
    let nonNullCount = 0;
    let sum = 0;
    for (let i = 0; i < sliceEnd; i += 1) {
      const v = hourlyEto[i];
      if (v !== null && v >= 0) {
        nonNullCount += 1;
        sum += v;
      }
    }
    const isComplete = sliceEnd === params.targetSlots && nonNullCount === params.targetSlots;
    return {
      valueMmDay: isComplete ? roundNumber(sum, 3) : null,
      methodLabel: 'FAO-56 Penman-Monteith (provider-computed audit only)',
      unit: params.hourlyUnits.et0_fao_evapotranspiration ?? 'mm',
      sourceWindowFromUtc: params.hourlyTimesUtc[0] ?? null,
      sourceWindowToUtc: params.hourlyTimesUtc[sliceEnd - 1] ?? null,
      nonNullCount,
      slotCount: sliceEnd,
    };
  }

  return null;
}

/**
 * Pure byte-level parser for Open-Meteo Forecast API responses.
 */
export function parseOpenMeteoForecastToEnvelope(
  input: ParseOpenMeteoInput
): ParseOpenMeteoResult {
  // Step 1: Hash EXACT raw response bytes BEFORE UTF-8 decoding or JSON parsing.
  const rawResponseHash = sha256Bytes(input.rawResponseBytes);
  const rawResponseByteLength = input.rawResponseBytes.byteLength;

  const providerEndpoint = input.providerEndpoint ?? OPEN_METEO_FORECAST_ENDPOINT;
  const spec = OPEN_METEO_MODEL_CATALOG[input.requestedModelId] ?? null;
  const licenceAndAttribution =
    input.licenceAndAttribution ?? OPEN_METEO_FREE_TIER_LICENCE;
  const fallbackLineage = input.fallbackLineage ?? NO_FALLBACK_LINEAGE;
  const targetWindowHours = input.targetWindowHours ?? 24;

  // Optional raw meta.json parsing (also hashes raw bytes before decoding).
  let parsedMeta: ParsedOpenMeteoMeta | null = null;
  let metaAvailabilityState: MetaAvailabilityState = 'NOT_FETCHED';
  let rawMetaResponseHash: string | null = null;
  let rawMetaResponseByteLength: number | null = null;
  let metaEndpoint: string | null = input.metaEndpoint ?? spec?.metaEndpoint ?? null;
  const contradictions: string[] = [];

  if (input.metaFetchFailed) {
    metaAvailabilityState = 'FETCH_FAILED';
  } else if (input.rawMetaBytes instanceof Uint8Array) {
    const metaResult = parseOpenMeteoMetaBytes(input.rawMetaBytes);
    rawMetaResponseHash = metaResult.rawMetaResponseHash;
    rawMetaResponseByteLength = metaResult.rawMetaResponseByteLength;
    if (!metaResult.ok) {
      metaAvailabilityState = 'SCHEMA_INVALID';
    } else {
      parsedMeta = metaResult;
      metaAvailabilityState = 'FETCHED_AND_MATCHED';
    }
  }

  const buildFailedEnvelope = (params: {
    failureReasonCode: string;
    metaState?: MetaAvailabilityState;
    modelAttributionBasis?: ModelAttributionBasis;
  }): ParseOpenMeteoResult => {
    const env = finalizeEnvelope({
      id: input.id,
      envelopeSchemaVersion: ENVELOPE_SCHEMA_VERSION,
      farmId: input.farmId,
      envelopePurpose: 'FAILED_ATTEMPT',
      weatherSnapshotId: null,
      origin: input.origin,
      provider: OPEN_METEO_PROVIDER_ID,
      providerEndpoint,
      metaEndpoint,
      requestedModelId: input.requestedModelId,
      actualModelId: null,
      modelAttributionBasis: params.modelAttributionBasis ?? 'UNAVAILABLE',
      isMultiModelBlended: spec ? spec.isBlended : null,
      modelInitializationTimeUtc: parsedMeta?.lastRunInitializationTimeUtc ?? null,
      modelAvailabilityTimeUtc: parsedMeta?.lastRunAvailabilityTimeUtc ?? null,
      modelUpdateIntervalSeconds: parsedMeta?.updateIntervalSeconds ?? null,
      modelTemporalResolutionSeconds: parsedMeta?.temporalResolutionSeconds ?? null,
      metaAvailabilityState: params.metaState ?? metaAvailabilityState,
      retrievalTimeUtc: input.retrievalTimeUtc,
      metaRetrievalTimeUtc: input.metaRetrievalTimeUtc ?? null,
      providerRequestId: input.providerRequestId ?? null,
      httpStatus: input.httpStatus,
      rawResponseHash,
      rawResponseByteLength,
      rawResponseContentType: input.rawResponseContentType ?? null,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      requestedCoordinates: input.requestedCoordinates,
      returnedGridCoordinates: null,
      gridOffsetMeters: null,
      elevationM: null,
      timezone: input.timezone,
      validFromUtc: null,
      validToUtc: null,
      requestedHorizonHours: input.requestedHorizonHours,
      coreCoverageStartUtc: null,
      coreCoverageEndUtc: null,
      variableAvailability: [],
      originalUnits: {},
      coreSummary: null,
      precipitationSummary: null,
      rainSummary: null,
      precipitationProbability: null,
      providerEtoMmDay: null,
      modelledSoilMoistureLayers: [],
      fallbackLineage,
      failureReasonCode: params.failureReasonCode,
      licenceAndAttribution,
      createdAtUtc: input.createdAtUtc,
    });
    return {
      envelope: env,
      projectionEligible: false,
      blockedReasons: [params.failureReasonCode],
      contradictions,
      aliasedSoilLayers: [],
    };
  };

  // HTTP error responses become FAILED_ATTEMPT envelopes preserving raw error bytes digest.
  if (input.httpStatus < 200 || input.httpStatus >= 300) {
    return buildFailedEnvelope({
      failureReasonCode: `HTTP_ERROR_${input.httpStatus}`,
    });
  }

  // Decode & parse JSON strictly after raw byte hashing.
  let root: unknown;
  try {
    root = JSON.parse(decodeUtf8Bytes(input.rawResponseBytes));
  } catch {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_JSON' });
  }

  if (!isPlainObject(root)) {
    return buildFailedEnvelope({ failureReasonCode: 'RESPONSE_NOT_OBJECT' });
  }

  // Open-Meteo sometimes signals errors via { error: true, reason: "..." }
  if (root.error === true) {
    return buildFailedEnvelope({ failureReasonCode: 'PROVIDER_ERROR_PAYLOAD' });
  }

  if (!isPlainObject(root.hourly) || !Array.isArray(root.hourly.time)) {
    return buildFailedEnvelope({ failureReasonCode: 'MISSING_HOURLY_SERIES' });
  }

  const hourly = root.hourly;
  const daily = isPlainObject(root.daily) ? root.daily : null;
  const utcOffsetSeconds = isFiniteNumber(root.utc_offset_seconds)
    ? root.utc_offset_seconds
    : 0;

  const returnedGridCoordinates =
    isFiniteNumber(root.latitude) && isFiniteNumber(root.longitude)
      ? { lat: root.latitude, lon: root.longitude }
      : null;
  const gridOffsetMeters =
    returnedGridCoordinates !== null
      ? haversineMeters(input.requestedCoordinates, returnedGridCoordinates)
      : null;
  const elevationM = isFiniteNumber(root.elevation) ? root.elevation : null;

  const hourlyRawTimes = hourly.time as unknown[];
  const hourlyTimesUtc = hourlyRawTimes.map((t) =>
    typeof t === 'string' ? parseOpenMeteoTimeToUtcIso(t, utcOffsetSeconds) : null
  );
  const dailyRawTimes = daily && Array.isArray(daily.time) ? (daily.time as unknown[]) : [];
  const dailyTimesUtc = dailyRawTimes.map((t) =>
    typeof t === 'string' ? parseOpenMeteoTimeToUtcIso(t, utcOffsetSeconds) : null
  );

  // Extract units map (preserving Open-Meteo "undefined" sentinel verbatim).
  const originalUnits: Record<string, string> = {};
  const hourlyUnits: Record<string, string> = {};
  if (isPlainObject(root.hourly_units)) {
    for (const [k, v] of Object.entries(root.hourly_units)) {
      if (typeof v === 'string') {
        hourlyUnits[k] = v;
        originalUnits[`hourly.${k}`] = v;
      }
    }
  }
  const dailyUnits: Record<string, string> = {};
  if (isPlainObject(root.daily_units)) {
    for (const [k, v] of Object.entries(root.daily_units)) {
      if (typeof v === 'string') {
        dailyUnits[k] = v;
        originalUnits[`daily.${k}`] = v;
      }
    }
  }

  // Parse all hourly numeric series for availability & soil aliasing checks.
  const hourlySeriesMap = new Map<string, Array<number | null>>();
  for (const [key, val] of Object.entries(hourly)) {
    if (key === 'time') continue;
    const arr = parseFiniteNumericArray(val);
    if (arr !== null) {
      hourlySeriesMap.set(key, arr);
    }
  }

  // Detect silent ECMWF soil-layer aliasing against native layers element-wise.
  const aliasedSoilLayers: Array<{ layerName: string; aliasedTo: string }> = [];
  const aliasMap = new Map<string, string>();
  if (spec && !spec.isBlended && spec.nativeSoilLayers.length > 0) {
    const nativeSet = new Set<string>(spec.nativeSoilLayers);
    for (const [varName, arr] of hourlySeriesMap.entries()) {
      if (!(varName in SOIL_LAYER_METADATA)) continue;
      if (nativeSet.has(varName)) continue;
      const hasAnyValue = arr.some((v) => v !== null);
      if (!hasAnyValue) continue;

      let matchedNative: string | null = null;
      for (const nativeName of spec.nativeSoilLayers) {
        const nativeArr = hourlySeriesMap.get(nativeName);
        if (nativeArr && arraysElementWiseEqual(arr, nativeArr)) {
          matchedNative = nativeName;
          break;
        }
      }
      if (matchedNative !== null) {
        aliasMap.set(varName, matchedNative);
        aliasedSoilLayers.push({ layerName: varName, aliasedTo: matchedNative });
      } else {
        // Non-native soil layer carries distinct non-null values — contradicts single-model claim.
        const meta = SOIL_LAYER_METADATA[varName];
        if (meta && meta.schemeOwner !== spec.soilSchemeOwner) {
          contradictions.push(
            `NON_NATIVE_SOIL_SCHEME_PRESENT:${varName}(owner=${meta.schemeOwner},expected=${spec.soilSchemeOwner})`
          );
        }
      }
    }
  }

  // Build variableAvailability entries.
  const variableAvailability: VariableAvailabilityEntry[] = [];
  let coreStartMs: number | null = null;
  let coreEndMs: number | null = null;
  let coreCoverageStartUtc: string | null = null;
  let coreCoverageEndUtc: string | null = null;

  for (const [varName, arr] of hourlySeriesMap.entries()) {
    const totalCount = arr.length;
    let presentCount = 0;
    let firstIdx = -1;
    let lastIdx = -1;
    for (let i = 0; i < totalCount; i += 1) {
      if (arr[i] !== null) {
        presentCount += 1;
        if (firstIdx === -1) firstIdx = i;
        lastIdx = i;
      }
    }
    const firstValidUtc = firstIdx >= 0 ? (hourlyTimesUtc[firstIdx] ?? null) : null;
    const lastValidUtc = lastIdx >= 0 ? (hourlyTimesUtc[lastIdx] ?? null) : null;
    const isTruncated = lastIdx >= 0 && lastIdx < totalCount - 1;
    const isSoil = varName in SOIL_LAYER_METADATA;
    const isNativeToModel = spec
      ? isSoil
        ? spec.nativeSoilLayers.includes(varName)
        : !spec.isBlended
      : false;
    const isAliasedToLayer = aliasMap.get(varName) ?? null;

    variableAvailability.push({
      variableName: varName,
      presentCount,
      totalCount,
      firstValidUtc,
      lastValidUtc,
      isTruncated,
      isNativeToModel,
      isAliasedToLayer,
    });

    if ((CORE_METEOROLOGICAL_VARS as readonly string[]).includes(varName)) {
      if (firstValidUtc !== null) {
        const ms = Date.parse(firstValidUtc);
        if (Number.isFinite(ms) && (coreStartMs === null || ms < coreStartMs)) {
          coreStartMs = ms;
          coreCoverageStartUtc = firstValidUtc;
        }
      }
      if (lastValidUtc !== null) {
        const ms = Date.parse(lastValidUtc);
        // Track tightest (earliest) core end across present core vars for safe coverage.
        if (Number.isFinite(ms) && (coreEndMs === null || ms < coreEndMs)) {
          coreEndMs = ms;
          coreCoverageEndUtc = lastValidUtc;
        }
      }
    }
  }

  // Contradiction check: verify meta endpoint matches expected model domain when provided.
  if (parsedMeta && spec && spec.metaEndpoint && input.metaEndpoint) {
    if (input.metaEndpoint !== spec.metaEndpoint) {
      contradictions.push(
        `META_ENDPOINT_MISMATCH:got=${input.metaEndpoint},expected=${spec.metaEndpoint}`
      );
      metaAvailabilityState = 'CONTRADICTORY';
    }
  }

  // Contradiction check: core horizon exceeding single-model verified ceiling.
  if (spec && spec.maxVerifiedCoreHours !== null) {
    const tempEntry = variableAvailability.find((v) => v.variableName === 'temperature_2m');
    if (tempEntry && tempEntry.presentCount > spec.maxVerifiedCoreHours) {
      contradictions.push(
        `CORE_HORIZON_EXCEEDS_MODEL_CEILING:temperature_2m=${tempEntry.presentCount},max=${spec.maxVerifiedCoreHours}`
      );
    }
  }

  // Determine model attribution basis & actualModelId (strictly conservative).
  const explicitResponseModel =
    typeof root.model === 'string' && root.model.trim().length > 0
      ? root.model.trim()
      : null;

  let modelAttributionBasis: ModelAttributionBasis;
  let actualModelId: string | null;
  let isMultiModelBlended: boolean | null;

  if (spec?.isBlended) {
    modelAttributionBasis = 'BLENDED_UNATTRIBUTED';
    actualModelId = null;
    isMultiModelBlended = true;
  } else if (contradictions.length > 0) {
    modelAttributionBasis = 'CONTRADICTORY';
    actualModelId = null;
    isMultiModelBlended = spec ? spec.isBlended : null;
  } else if (explicitResponseModel !== null) {
    if (spec && explicitResponseModel !== spec.requestedModelId) {
      contradictions.push(
        `RESPONSE_MODEL_MISMATCH:got=${explicitResponseModel},requested=${spec.requestedModelId}`
      );
      modelAttributionBasis = 'CONTRADICTORY';
      actualModelId = null;
      isMultiModelBlended = null;
    } else {
      modelAttributionBasis = 'EXPLICIT_RESPONSE_FIELD';
      actualModelId = explicitResponseModel;
      isMultiModelBlended = false;
    }
  } else if (spec && parsedMeta && metaAvailabilityState === 'FETCHED_AND_MATCHED') {
    modelAttributionBasis = 'REQUEST_PLUS_META_CORROBORATED';
    actualModelId = spec.requestedModelId;
    isMultiModelBlended = false;
  } else if (spec) {
    modelAttributionBasis = 'REQUEST_ONLY_UNCORROBORATED';
    actualModelId = null;
    isMultiModelBlended = false;
  } else {
    modelAttributionBasis = 'UNAVAILABLE';
    actualModelId = null;
    isMultiModelBlended = null;
  }

  // Enforce strict RESEARCH_ONLY ceiling on best_match, icon_global, icon_seamless.
  const blockedReasons: string[] = [];
  let effectivePurpose: EnvelopePurpose = input.requestedPurpose;
  if (spec?.isBlended) {
    effectivePurpose = 'RESEARCH_ONLY';
    if (input.requestedPurpose === 'ADVISORY_CANDIDATE') {
      blockedReasons.push('BLENDED_MODEL_NOT_ADVISORY_ELIGIBLE');
    }
  } else if (spec?.researchOnly) {
    effectivePurpose = 'RESEARCH_ONLY';
    if (input.requestedPurpose === 'ADVISORY_CANDIDATE') {
      blockedReasons.push('MODEL_RESTRICTED_TO_RESEARCH_ONLY');
    }
  } else if (contradictions.length > 0 && input.requestedPurpose === 'ADVISORY_CANDIDATE') {
    blockedReasons.push('MODEL_ATTRIBUTION_CONTRADICTORY');
  } else if (
    modelAttributionBasis === 'REQUEST_ONLY_UNCORROBORATED' &&
    input.requestedPurpose === 'ADVISORY_CANDIDATE'
  ) {
    blockedReasons.push('MODEL_ATTRIBUTION_UNCORROBORATED');
  } else if (
    modelAttributionBasis === 'UNAVAILABLE' &&
    input.requestedPurpose === 'ADVISORY_CANDIDATE'
  ) {
    blockedReasons.push('MODEL_ATTRIBUTION_UNAVAILABLE');
  }

  // Determine slot step & target window slots from temporal resolution (default 3600s hourly).
  const validStepSeconds =
    hourlyTimesUtc.length >= 2 && hourlyTimesUtc[0] && hourlyTimesUtc[1]
      ? Math.max(
          1,
          Math.round((Date.parse(hourlyTimesUtc[1]) - Date.parse(hourlyTimesUtc[0])) / 1000)
        )
      : parsedMeta?.temporalResolutionSeconds ?? 3600;
  const targetSlots = Math.max(1, Math.round((targetWindowHours * 3600) / validStepSeconds));

  // Build core, precipitation, rain, probability, provider ET0, and modelled soil layers.
  const coreSummary = buildCoreSummary({
    hourly,
    daily,
    hourlyTimesUtc,
    targetSlots,
  });

  const precipitationSummary = summarizePrecipitationWindow({
    values: hourlySeriesMap.get('precipitation') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.precipitation ?? 'mm',
    targetSlots,
  });

  const rainSummary = summarizePrecipitationWindow({
    values: hourlySeriesMap.get('rain') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.rain ?? 'mm',
    targetSlots,
  });

  let precipitationProbability: PrecipitationProbabilitySummary | null = null;
  const popArr = hourlySeriesMap.get('precipitation_probability');
  if (popArr) {
    let presentCount = 0;
    let nonZeroCount = 0;
    let maxPct: number | null = null;
    let lastValidIdx = -1;
    let firstWindowMax: number | null = null;
    for (let i = 0; i < popArr.length; i += 1) {
      const v = popArr[i];
      if (v !== null && v >= 0 && v <= 100) {
        presentCount += 1;
        if (v > 0) nonZeroCount += 1;
        if (maxPct === null || v > maxPct) maxPct = v;
        if (i < targetSlots && (firstWindowMax === null || v > firstWindowMax)) {
          firstWindowMax = v;
        }
        lastValidIdx = i;
      }
    }
    const lastValidUtc = lastValidIdx >= 0 ? (hourlyTimesUtc[lastValidIdx] ?? null) : null;
    let horizonMismatchHours: number | null = null;
    if (lastValidUtc !== null && coreCoverageEndUtc !== null) {
      horizonMismatchHours = roundNumber(
        (Date.parse(lastValidUtc) - Date.parse(coreCoverageEndUtc)) / 3_600_000,
        2
      );
    }

    let attributionStatus: PrecipitationProbabilityAttribution = 'UNKNOWN';
    if (spec?.isBlended) {
      attributionStatus = 'UNKNOWN';
    } else if (horizonMismatchHours !== null && horizonMismatchHours !== 0) {
      attributionStatus = 'AUXILIARY_UNATTRIBUTED_SOURCE';
    } else if (spec && !spec.isBlended) {
      attributionStatus = 'MODEL_NATIVE';
    }

    precipitationProbability = {
      unit: hourlyUnits.precipitation_probability ?? '%',
      maxPct,
      firstWindowPct: firstWindowMax,
      nonZeroCount,
      presentCount,
      totalCount: popArr.length,
      lastValidUtc,
      horizonMismatchHours,
      attributionStatus,
    };
  }

  const providerEtoMmDay = buildProviderEtoSummary({
    hourly,
    hourlyUnits,
    daily,
    dailyUnits,
    hourlyTimesUtc,
    dailyTimesUtc,
    targetSlots,
  });

  // Modelled soil moisture layers — strictly tagged MODELLED_NWP_ONLY.
  const modelledSoilMoistureLayers: ModelledSoilMoistureLayer[] = [];
  for (const [varName, arr] of hourlySeriesMap.entries()) {
    const meta = SOIL_LAYER_METADATA[varName];
    if (!meta) continue;
    const validVals = arr.filter((v): v is number => v !== null && v >= 0 && v <= 1);
    const presentCount = validVals.length;
    const firstValueM3M3 =
      arr[0] !== null && arr[0] >= 0 && arr[0] <= 1 ? roundNumber(arr[0], 4) : null;
    const minValueM3M3 =
      presentCount > 0 ? roundNumber(Math.min(...validVals), 4) : null;
    const maxValueM3M3 =
      presentCount > 0 ? roundNumber(Math.max(...validVals), 4) : null;
    const meanValueM3M3 =
      presentCount > 0
        ? roundNumber(validVals.reduce((acc, v) => acc + v, 0) / presentCount, 4)
        : null;

    modelledSoilMoistureLayers.push({
      classification: 'MODELLED_NWP_ONLY',
      layerName: varName,
      depthTopCm: meta.depthTopCm,
      depthBottomCm: meta.depthBottomCm,
      unit: hourlyUnits[varName] ?? 'undefined',
      schemeOwner: meta.schemeOwner,
      isNativeToModel: spec ? spec.nativeSoilLayers.includes(varName) : false,
      isAliasedToLayer: aliasMap.get(varName) ?? null,
      presentCount,
      totalCount: arr.length,
      valuesSummary: {
        firstValueM3M3,
        minValueM3M3,
        maxValueM3M3,
        meanValueM3M3,
      },
    });
  }

  const validFromUtc = hourlyTimesUtc.find((t): t is string => t !== null) ?? null;
  const validToUtc =
    [...hourlyTimesUtc].reverse().find((t): t is string => t !== null) ?? null;

  const envelope = finalizeEnvelope({
    id: input.id,
    envelopeSchemaVersion: ENVELOPE_SCHEMA_VERSION,
    farmId: input.farmId,
    envelopePurpose: effectivePurpose,
    weatherSnapshotId: null,
    origin: input.origin,
    provider: OPEN_METEO_PROVIDER_ID,
    providerEndpoint,
    metaEndpoint,
    requestedModelId: input.requestedModelId,
    actualModelId,
    modelAttributionBasis,
    isMultiModelBlended,
    modelInitializationTimeUtc: parsedMeta?.lastRunInitializationTimeUtc ?? null,
    modelAvailabilityTimeUtc: parsedMeta?.lastRunAvailabilityTimeUtc ?? null,
    modelUpdateIntervalSeconds: parsedMeta?.updateIntervalSeconds ?? null,
    modelTemporalResolutionSeconds: parsedMeta?.temporalResolutionSeconds ?? null,
    metaAvailabilityState,
    retrievalTimeUtc: input.retrievalTimeUtc,
    metaRetrievalTimeUtc: input.metaRetrievalTimeUtc ?? null,
    providerRequestId: input.providerRequestId ?? null,
    httpStatus: input.httpStatus,
    rawResponseHash,
    rawResponseByteLength,
    rawResponseContentType: input.rawResponseContentType ?? null,
    rawMetaResponseHash,
    rawMetaResponseByteLength,
    requestedCoordinates: input.requestedCoordinates,
    returnedGridCoordinates,
    gridOffsetMeters,
    elevationM,
    timezone: input.timezone,
    validFromUtc,
    validToUtc,
    requestedHorizonHours: input.requestedHorizonHours,
    coreCoverageStartUtc,
    coreCoverageEndUtc,
    variableAvailability,
    originalUnits,
    coreSummary,
    precipitationSummary,
    rainSummary,
    precipitationProbability,
    providerEtoMmDay,
    modelledSoilMoistureLayers,
    fallbackLineage,
    failureReasonCode: null,
    licenceAndAttribution,
    createdAtUtc: input.createdAtUtc,
  });

  const projectionEligible =
    effectivePurpose === 'ADVISORY_CANDIDATE' &&
    blockedReasons.length === 0 &&
    actualModelId !== null &&
    isMultiModelBlended === false &&
    (modelAttributionBasis === 'EXPLICIT_RESPONSE_FIELD' ||
      modelAttributionBasis === 'REQUEST_PLUS_META_CORROBORATED');

  return {
    envelope,
    projectionEligible,
    blockedReasons,
    contradictions,
    aliasedSoilLayers,
  };
}
