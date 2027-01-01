/**
 * ARVUM Phase 1B-2 Increment 1 — Pure Byte-Level Open-Meteo Parser
 *
 * Offline-only pure parser transforming exact received Open-Meteo HTTP response
 * bytes (plus optional companion meta.json bytes) into a schema-validated,
 * hash-bound WeatherIngestionEnvelope.
 *
 * GUARANTEES:
 * - Zero network I/O, zero fetch/http/https/net, zero node:* imports.
 * - Hashes EXACT raw Uint8Array bytes BEFORE strict UTF-8 decoding or JSON parsing.
 * - Fatal UTF-8 decoding rejects invalid byte sequences with INVALID_UTF8.
 * - Strict ISO-8601 calendar round-trip validation with zero loose Date.parse fallback.
 * - Rejects non-UTC / DST-unsafe response timezone metadata cleanly.
 * - Enforces catalog-validated explicit response model attribution (prevents spoofing).
 * - Checks rainfall window slot contiguity, duplicate timestamps, irregular steps,
 *   unit validity, malformed non-numeric entries, and negative precipitation.
 * - Computes hash-bound precipitation48hSummary and rain48hSummary deterministically.
 * - Aligns daily.time explicitly to target UTC date and verifies expected daily units.
 * - Detects silent ECMWF soil-layer aliasing of ICON layer names element-wise.
 * - Checks all core meteorological variables & actual span against verified model ceiling.
 * - Never coerces missing/null/incomplete/invalid rainfall windows to 0.
 * - Forces best_match, icon_global, and icon_seamless to RESEARCH_ONLY.
 * - Never performs automatic fallback to GFS or any other model.
 */

import { parseStrictUtcMs } from '../../contracts';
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
import {
  BLENDED_MODEL_IDS,
  ENVELOPE_SCHEMA_VERSION,
  RESEARCH_ONLY_MODEL_IDS,
} from './contracts';

export const OPEN_METEO_PROVIDER_ID = 'open-meteo' as const;
export const OPEN_METEO_FORECAST_ENDPOINT = 'https://api.open-meteo.com/v1/forecast' as const;

export const OPEN_METEO_FREE_TIER_LICENCE: LicenceAndAttribution = Object.freeze({
  licenceId: 'CC-BY-4.0',
  commercialUsePermitted: false,
  attributionText: 'Weather data by Open-Meteo.com',
  termsUrl: 'https://open-meteo.com/en/terms',
});

const ACCEPTED_UTC_TIMEZONES: ReadonlySet<string> = new Set([
  'GMT',
  'UTC',
  'Etc/UTC',
  'Etc/GMT',
]);

const SHORTWAVE_DAILY_UNITS: ReadonlySet<string> = new Set(['MJ/m²', 'MJ/m2']);
const SHORTWAVE_HOURLY_UNITS: ReadonlySet<string> = new Set(['W/m²', 'W/m2']);
const SOIL_MOISTURE_UNITS: ReadonlySet<string> = new Set(['m³/m³', 'm3/m3']);
const TEMPERATURE_UNITS: ReadonlySet<string> = new Set(['°C']);
const HUMIDITY_UNITS: ReadonlySet<string> = new Set(['%']);
const WIND_SPEED_UNITS: ReadonlySet<string> = new Set(['km/h']);
const DEFAULT_HOURLY_STEP_SECONDS = 3600;

/**
 * Extracts a raw provider unit token verbatim without trimming (D-03).
 * Whitespace-only/missing values become null (-> 'missing'); whitespace-padded
 * strings like " mm " are preserved verbatim and rejected by exact unit checks.
 */
function resolveRawUnit(rawUnit: unknown): string | null {
  return typeof rawUnit === 'string' && rawUnit.trim().length > 0 ? rawUnit : null;
}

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
  if (BLENDED_MODEL_IDS.has(modelId) || RESEARCH_ONLY_MODEL_IDS.has(modelId)) {
    return false;
  }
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

/** Fatal UTF-8 decoder: rejects invalid byte sequences instead of inserting replacement characters. */
function decodeUtf8BytesStrict(bytes: Uint8Array): string {
  return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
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

/**
 * Strict UTC calendar validator with full round-trip verification so dates like
 * 2026-02-31, 2026-13-01, or 2026-01-01T25:00 are rejected instead of rolling over.
 */
function buildValidatedUtcMs(
  y: number,
  m: number,
  d: number,
  hh = 0,
  mm = 0,
  ss = 0,
  ms = 0
): number | null {
  if (
    !Number.isInteger(y) ||
    !Number.isInteger(m) ||
    !Number.isInteger(d) ||
    !Number.isInteger(hh) ||
    !Number.isInteger(mm) ||
    !Number.isInteger(ss) ||
    !Number.isInteger(ms)
  ) {
    return null;
  }
  if (
    m < 1 ||
    m > 12 ||
    d < 1 ||
    d > 31 ||
    hh < 0 ||
    hh > 23 ||
    mm < 0 ||
    mm > 59 ||
    ss < 0 ||
    ss > 59 ||
    ms < 0 ||
    ms > 999
  ) {
    return null;
  }
  const epoch = Date.UTC(y, m - 1, d, hh, mm, ss, ms);
  if (!Number.isFinite(epoch)) return null;
  const dt = new Date(epoch);
  if (
    dt.getUTCFullYear() !== y ||
    dt.getUTCMonth() !== m - 1 ||
    dt.getUTCDate() !== d ||
    dt.getUTCHours() !== hh ||
    dt.getUTCMinutes() !== mm ||
    dt.getUTCSeconds() !== ss ||
    dt.getUTCMilliseconds() !== ms
  ) {
    return null;
  }
  return epoch;
}

/**
 * Strict ISO-8601 parser for Open-Meteo timestamps.
 * - Rejects calendar rollover (e.g. 2026-02-31).
 * - Removes unsafe loose Date.parse fallback.
 * - Accepts naive strings ONLY when caller has verified utc_offset_seconds === 0.
 * - Supports explicit Z or ±HH:MM offsets with validated offset bounds.
 */
function parseOpenMeteoTimeToUtcIso(rawTime: string, allowNaiveUtc: boolean): string | null {
  // Date-only "YYYY-MM-DD"
  const dateOnlyMatch = /^(\d{4})-(\d{2})-(\d{2})$/.exec(rawTime);
  if (dateOnlyMatch) {
    if (!allowNaiveUtc) return null;
    const ms = buildValidatedUtcMs(
      Number(dateOnlyMatch[1]),
      Number(dateOnlyMatch[2]),
      Number(dateOnlyMatch[3])
    );
    return ms !== null ? new Date(ms).toISOString() : null;
  }

  // Naive datetime without explicit zone: "YYYY-MM-DDTHH:mm[:ss[.sss]]"
  const naiveDtMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?$/.exec(
    rawTime
  );
  if (naiveDtMatch) {
    if (!allowNaiveUtc) return null;
    const msPart = naiveDtMatch[7] ? Number(naiveDtMatch[7].padEnd(3, '0')) : 0;
    const ms = buildValidatedUtcMs(
      Number(naiveDtMatch[1]),
      Number(naiveDtMatch[2]),
      Number(naiveDtMatch[3]),
      Number(naiveDtMatch[4]),
      Number(naiveDtMatch[5]),
      Number(naiveDtMatch[6] ?? '0'),
      msPart
    );
    return ms !== null ? new Date(ms).toISOString() : null;
  }

  // Explicit UTC datetime: "YYYY-MM-DDTHH:mm[:ss[.sss]]Z"
  const utcDtMatch = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?Z$/.exec(
    rawTime
  );
  if (utcDtMatch) {
    const msPart = utcDtMatch[7] ? Number(utcDtMatch[7].padEnd(3, '0')) : 0;
    const ms = buildValidatedUtcMs(
      Number(utcDtMatch[1]),
      Number(utcDtMatch[2]),
      Number(utcDtMatch[3]),
      Number(utcDtMatch[4]),
      Number(utcDtMatch[5]),
      Number(utcDtMatch[6] ?? '0'),
      msPart
    );
    return ms !== null ? new Date(ms).toISOString() : null;
  }

  // Explicit offset datetime: "YYYY-MM-DDTHH:mm[:ss[.sss]][+-]HH:MM"
  const offsetDtMatch =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.(\d{1,3}))?)?([+-])(\d{2}):(\d{2})$/.exec(
      rawTime
    );
  if (offsetDtMatch) {
    const offsetHours = Number(offsetDtMatch[9]);
    const offsetMinutes = Number(offsetDtMatch[10]);
    if (offsetHours > 23 || offsetMinutes > 59) return null;
    const msPart = offsetDtMatch[7] ? Number(offsetDtMatch[7].padEnd(3, '0')) : 0;
    const localMs = buildValidatedUtcMs(
      Number(offsetDtMatch[1]),
      Number(offsetDtMatch[2]),
      Number(offsetDtMatch[3]),
      Number(offsetDtMatch[4]),
      Number(offsetDtMatch[5]),
      Number(offsetDtMatch[6] ?? '0'),
      msPart
    );
    if (localMs === null) return null;
    const offsetMs = (offsetHours * 60 + offsetMinutes) * 60_000;
    const sign = offsetDtMatch[8] === '+' ? 1 : -1;
    const utcMs = localMs - sign * offsetMs;
    return Number.isFinite(utcMs) ? new Date(utcMs).toISOString() : null;
  }

  // Zero loose Date.parse fallback.
  return null;
}

interface ParsedNumericSeries {
  values: Array<number | null>;
  malformedIndices: Set<number>;
}

/**
 * Parses an array into finite numbers or explicit nulls, while recording
 * exact indices of malformed non-numeric, non-null provider values (F-17).
 */
function parseFiniteNumericArrayWithStats(raw: unknown): ParsedNumericSeries | null {
  if (!Array.isArray(raw)) return null;
  const values: Array<number | null> = [];
  const malformedIndices = new Set<number>();
  for (let i = 0; i < raw.length; i += 1) {
    const item = raw[i];
    if (item === null) {
      values.push(null);
    } else if (isFiniteNumber(item)) {
      values.push(item);
    } else {
      values.push(null);
      malformedIndices.add(i);
    }
  }
  return { values, malformedIndices };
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

function hasWindowContiguity(
  timesUtc: ReadonlyArray<string | null>,
  slotCount: number,
  expectedStepMs: number
): boolean {
  if (slotCount <= 0 || timesUtc.length < slotCount) return false;
  let prevMs: number | null = null;
  for (let i = 0; i < slotCount; i += 1) {
    const t = timesUtc[i];
    if (t === null) return false;
    const ms = parseStrictUtcMs(t);
    if (ms === null) return false;
    if (prevMs !== null && ms - prevMs !== expectedStepMs) {
      return false;
    }
    prevMs = ms;
  }
  return true;
}

function hasAnyTimelineDiscontinuity(
  timesUtc: ReadonlyArray<string | null>,
  expectedStepMs: number
): { hasDiscontinuity: boolean; reason: string | null } {
  if (timesUtc.length === 0) {
    return { hasDiscontinuity: false, reason: null };
  }
  let prevMs: number | null = null;
  const seen = new Set<number>();
  for (let i = 0; i < timesUtc.length; i += 1) {
    const t = timesUtc[i];
    if (t === null) {
      return { hasDiscontinuity: true, reason: `INVALID_TIMESTAMP_AT_INDEX_${i}` };
    }
    const ms = parseStrictUtcMs(t);
    if (ms === null) {
      return { hasDiscontinuity: true, reason: `INVALID_TIMESTAMP_AT_INDEX_${i}` };
    }
    if (seen.has(ms)) {
      return { hasDiscontinuity: true, reason: `DUPLICATE_TIMESTAMP_AT_INDEX_${i}` };
    }
    seen.add(ms);
    if (prevMs !== null) {
      const diff = ms - prevMs;
      if (diff <= 0) {
        return { hasDiscontinuity: true, reason: `NON_MONOTONIC_TIMESTAMP_AT_INDEX_${i}` };
      }
      if (diff !== expectedStepMs) {
        return {
          hasDiscontinuity: true,
          reason: `IRREGULAR_INTERVAL_AT_INDEX_${i}:gotMs=${diff},expectedMs=${expectedStepMs}`,
        };
      }
    }
    prevMs = ms;
  }
  return { hasDiscontinuity: false, reason: null };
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

  let decodedText: string;
  try {
    decodedText = decodeUtf8BytesStrict(rawMetaBytes);
  } catch (err) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: `meta.json contains invalid UTF-8 bytes: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(decodedText);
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
  if (avail < init) {
    return {
      ok: false,
      rawMetaResponseHash,
      rawMetaResponseByteLength,
      reason: 'meta.json last_run_availability_time precedes last_run_initialisation_time.',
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
  /** Expected step between consecutive hourly array timestamps in seconds (default 3600). */
  expectedHourlyStepSeconds?: number;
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
  series: ParsedNumericSeries | null;
  timesUtc: ReadonlyArray<string | null>;
  unit: string | undefined;
  targetSlots: number;
  expectedStepMs: number;
  fieldLabel?: 'PRECIP' | 'RAIN';
}): {
  summary: PrecipitationSeriesSummary | null;
  invalidReason: string | null;
  invalidReasons: string[];
  hasNegativeValue: boolean;
  hasMalformedInWindow: boolean;
} {
  if (params.series === null || params.timesUtc.length === 0) {
    return {
      summary: null,
      invalidReason: null,
      invalidReasons: [],
      hasNegativeValue: false,
      hasMalformedInWindow: false,
    };
  }
  const { values, malformedIndices } = params.series;
  const sliceLen = Math.min(params.targetSlots, values.length, params.timesUtc.length);
  if (sliceLen <= 0) {
    return {
      summary: null,
      invalidReason: null,
      invalidReasons: [],
      hasNegativeValue: false,
      hasMalformedInWindow: false,
    };
  }

  const label = params.fieldLabel ?? 'PRECIP';
  const resolvedUnit = resolveRawUnit(params.unit);
  const unitMissing = resolvedUnit === null;
  // F-21 & D-03: Require exact literal 'mm' unit evidence; never default or trim units.
  const unitValid = resolvedUnit === 'mm';
  // D-06: Distinguish insufficient data length (short forecast) from an actual timeline discontinuity.
  // - `contiguous`: full target window exists and is contiguous (required for non-null totalMmOrNull).
  // - `availableContiguous`: the actually present slots [0..sliceLen-1] are contiguous (required to avoid *_WINDOW_DISCONTINUOUS).
  const contiguous = hasWindowContiguity(params.timesUtc, params.targetSlots, params.expectedStepMs);
  const availableContiguous = hasWindowContiguity(params.timesUtc, sliceLen, params.expectedStepMs);
  let nonNullCount = 0;
  let sum = 0;
  let hasNegativeValue = false;
  let hasMalformedInWindow = false;

  for (let i = 0; i < sliceLen; i += 1) {
    if (malformedIndices.has(i)) {
      hasMalformedInWindow = true;
      continue;
    }
    const v = values[i];
    if (v === null) continue;
    if (v < 0) {
      hasNegativeValue = true;
      continue;
    }
    nonNullCount += 1;
    sum += v;
  }

  // Strictly preserve null when window is incomplete, non-contiguous, missing/wrong unit, negative, or malformed.
  const isComplete =
    sliceLen === params.targetSlots &&
    values.length >= params.targetSlots &&
    nonNullCount === params.targetSlots;
  const validTotal =
    isComplete && contiguous && unitValid && !hasNegativeValue && !hasMalformedInWindow;

  // D-08: Use field-specific diagnostics so rain-only errors never imply precipitation is invalid.
  const negCode = label === 'RAIN' ? 'NEGATIVE_RAIN_VALUE' : 'NEGATIVE_PRECIPITATION_VALUE';
  const malCode = label === 'RAIN' ? 'MALFORMED_RAIN_VALUE' : 'MALFORMED_PRECIPITATION_VALUE';
  const discCode = label === 'RAIN' ? 'RAIN_WINDOW_DISCONTINUOUS' : 'PRECIPITATION_WINDOW_DISCONTINUOUS';

  const invalidReasons: string[] = [];
  if (unitMissing) {
    invalidReasons.push(`MISSING_${label}_UNIT`);
  } else if (!unitValid) {
    invalidReasons.push(`INVALID_${label}_UNIT:${resolvedUnit}`);
  }
  if (hasNegativeValue) {
    invalidReasons.push(negCode);
  }
  if (hasMalformedInWindow) {
    invalidReasons.push(malCode);
  }
  if (!availableContiguous) {
    invalidReasons.push(discCode);
  }

  const windowFromUtc = params.timesUtc[0] ?? null;
  const windowToUtc = params.timesUtc[sliceLen - 1] ?? null;

  return {
    summary: {
      unit: resolvedUnit ?? 'missing',
      totalMmOrNull: validTotal ? roundNumber(sum, 3) : null,
      windowFromUtc,
      windowToUtc,
      slotCount: sliceLen,
      nonNullCount,
    },
    invalidReason: invalidReasons[0] ?? null,
    invalidReasons,
    hasNegativeValue,
    hasMalformedInWindow,
  };
}

function findMatchingDailyIndex(
  hourlyFirstUtc: string | null,
  dailyTimesUtc: ReadonlyArray<string | null>
): number {
  if (hourlyFirstUtc === null) return -1;
  const targetDatePrefix = `${hourlyFirstUtc.slice(0, 10)}T00:00:00.000Z`;
  return dailyTimesUtc.findIndex((t) => t === targetDatePrefix);
}

function buildCoreSummary(params: {
  hourlySeriesMap: Map<string, ParsedNumericSeries>;
  hourlyUnits: Record<string, string>;
  daily: Record<string, unknown> | null;
  dailyUnits: Record<string, string>;
  hourlyTimesUtc: ReadonlyArray<string | null>;
  dailyTimesUtc: ReadonlyArray<string | null>;
  targetSlots: number;
  expectedStepMs: number;
  dailyMalformedCounter: { count: number };
  invalidUnitReasons: string[];
}): CoreMeteorologicalSummary | null {
  const tempSeries = params.hourlySeriesMap.get('temperature_2m') ?? null;
  const rhSeries = params.hourlySeriesMap.get('relative_humidity_2m') ?? null;
  const windSeries = params.hourlySeriesMap.get('wind_speed_10m') ?? null;
  const swSeries = params.hourlySeriesMap.get('shortwave_radiation') ?? null;

  const sliceEnd = Math.min(params.targetSlots, params.hourlyTimesUtc.length);
  if (sliceEnd <= 0) return null;

  const windowContiguous = hasWindowContiguity(
    params.hourlyTimesUtc,
    params.targetSlots,
    params.expectedStepMs
  );

  // NEW-01: Require explicit, exact SI/contract units for core meteorological series.
  // Never interpret Fahrenheit/Kelvin as °C, fraction as %, or mph/m/s/knots as km/h.
  let tempMinC: number | null = null;
  let tempMaxC: number | null = null;
  let tempMeanC: number | null = null;
  if (tempSeries) {
    const resolvedTempUnit = resolveRawUnit(params.hourlyUnits.temperature_2m);
    const tempUnitOk =
      resolvedTempUnit !== null && TEMPERATURE_UNITS.has(resolvedTempUnit);
    if (resolvedTempUnit === null) {
      params.invalidUnitReasons.push('MISSING_TEMPERATURE_2M_UNIT');
    } else if (!tempUnitOk) {
      params.invalidUnitReasons.push(`INVALID_TEMPERATURE_2M_UNIT:${resolvedTempUnit}`);
    } else if (windowContiguous) {
      const validTemps: number[] = [];
      let malformedInWindow = false;
      for (let i = 0; i < Math.min(sliceEnd, tempSeries.values.length); i += 1) {
        if (tempSeries.malformedIndices.has(i)) {
          malformedInWindow = true;
          break;
        }
        const v = tempSeries.values[i];
        if (v !== null) validTemps.push(v);
      }
      if (!malformedInWindow && validTemps.length === params.targetSlots && validTemps.length > 0) {
        tempMinC = roundNumber(Math.min(...validTemps), 2);
        tempMaxC = roundNumber(Math.max(...validTemps), 2);
        tempMeanC = roundNumber(
          validTemps.reduce((acc, v) => acc + v, 0) / validTemps.length,
          2
        );
        if (tempMeanC < tempMinC) tempMeanC = tempMinC;
        if (tempMeanC > tempMaxC) tempMeanC = tempMaxC;
      }
    }
  }

  let humidityPct: number | null = null;
  if (rhSeries) {
    const resolvedRhUnit = resolveRawUnit(params.hourlyUnits.relative_humidity_2m);
    const rhUnitOk = resolvedRhUnit !== null && HUMIDITY_UNITS.has(resolvedRhUnit);
    if (resolvedRhUnit === null) {
      params.invalidUnitReasons.push('MISSING_RELATIVE_HUMIDITY_2M_UNIT');
    } else if (!rhUnitOk) {
      params.invalidUnitReasons.push(`INVALID_RELATIVE_HUMIDITY_2M_UNIT:${resolvedRhUnit}`);
    } else if (windowContiguous) {
      const validRh: number[] = [];
      let badInWindow = false;
      for (let i = 0; i < Math.min(sliceEnd, rhSeries.values.length); i += 1) {
        if (rhSeries.malformedIndices.has(i)) {
          badInWindow = true;
          break;
        }
        const v = rhSeries.values[i];
        if (v !== null && (v < 0 || v > 100)) {
          badInWindow = true;
          break;
        }
        if (v !== null) validRh.push(v);
      }
      if (!badInWindow && validRh.length === params.targetSlots && validRh.length > 0) {
        humidityPct = roundNumber(
          validRh.reduce((acc, v) => acc + v, 0) / validRh.length,
          2
        );
      }
    }
  }

  let windSpeedKmh: number | null = null;
  if (windSeries) {
    const resolvedWindUnit = resolveRawUnit(params.hourlyUnits.wind_speed_10m);
    const windUnitOk =
      resolvedWindUnit !== null && WIND_SPEED_UNITS.has(resolvedWindUnit);
    if (resolvedWindUnit === null) {
      params.invalidUnitReasons.push('MISSING_WIND_SPEED_10M_UNIT');
    } else if (!windUnitOk) {
      params.invalidUnitReasons.push(`INVALID_WIND_SPEED_10M_UNIT:${resolvedWindUnit}`);
    } else if (windowContiguous) {
      const validWind: number[] = [];
      let badInWindow = false;
      for (let i = 0; i < Math.min(sliceEnd, windSeries.values.length); i += 1) {
        if (windSeries.malformedIndices.has(i)) {
          badInWindow = true;
          break;
        }
        const v = windSeries.values[i];
        if (v !== null && v < 0) {
          badInWindow = true;
          break;
        }
        if (v !== null) validWind.push(v);
      }
      if (!badInWindow && validWind.length === params.targetSlots && validWind.length > 0) {
        windSpeedKmh = roundNumber(
          validWind.reduce((acc, v) => acc + v, 0) / validWind.length,
          2
        );
      }
    }
  }

  // Incoming shortwave radiation (Rs) in MJ/m2/day — strictly NOT Ra (F-18).
  let shortwaveRadiationSumMJm2: number | null = null;
  const matchingDailyIdx = findMatchingDailyIndex(
    params.hourlyTimesUtc[0] ?? null,
    params.dailyTimesUtc
  );
  if (params.daily) {
    const dailySw = parseFiniteNumericArrayWithStats(params.daily.shortwave_radiation_sum);
    if (dailySw) {
      params.dailyMalformedCounter.count += dailySw.malformedIndices.size;
      const resolvedDailySwUnit = resolveRawUnit(params.dailyUnits.shortwave_radiation_sum);
      const unitOk =
        resolvedDailySwUnit !== null && SHORTWAVE_DAILY_UNITS.has(resolvedDailySwUnit);
      if (
        unitOk &&
        matchingDailyIdx >= 0 &&
        matchingDailyIdx < dailySw.values.length &&
        !dailySw.malformedIndices.has(matchingDailyIdx)
      ) {
        const val = dailySw.values[matchingDailyIdx];
        if (val !== null && val >= 0) {
          shortwaveRadiationSumMJm2 = roundNumber(val, 3);
        }
      }
    }
  }
  if (shortwaveRadiationSumMJm2 === null && swSeries && windowContiguous) {
    const resolvedHourlyUnit = resolveRawUnit(params.hourlyUnits.shortwave_radiation);
    // N-02 & D-03: Require exact shortwave radiation unit evidence; never trim or assume W/m².
    const hourlyUnitOk =
      resolvedHourlyUnit !== null && SHORTWAVE_HOURLY_UNITS.has(resolvedHourlyUnit);
    if (hourlyUnitOk) {
      const validSw: number[] = [];
      let badInWindow = false;
      for (let i = 0; i < Math.min(sliceEnd, swSeries.values.length); i += 1) {
        if (swSeries.malformedIndices.has(i)) {
          badInWindow = true;
          break;
        }
        const v = swSeries.values[i];
        if (v !== null && v < 0) {
          badInWindow = true;
          break;
        }
        if (v !== null) validSw.push(v);
      }
      if (!badInWindow && validSw.length === params.targetSlots && validSw.length > 0) {
        // W/m2 hourly average -> MJ/m2 over slice: sum(W/m2) * stepSeconds / 1e6
        const stepSeconds = params.expectedStepMs / 1000;
        shortwaveRadiationSumMJm2 = roundNumber(
          (validSw.reduce((acc, v) => acc + v, 0) * stepSeconds) / 1_000_000,
          3
        );
      }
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
  hourlySeriesMap: Map<string, ParsedNumericSeries>;
  hourlyUnits: Record<string, string>;
  daily: Record<string, unknown> | null;
  dailyUnits: Record<string, string>;
  hourlyTimesUtc: ReadonlyArray<string | null>;
  dailyTimesUtc: ReadonlyArray<string | null>;
  targetSlots: number;
  expectedStepMs: number;
  dailyMalformedCounter: { count: number };
}): ProviderEtoSummary | null {
  const matchingDailyIdx = findMatchingDailyIndex(
    params.hourlyTimesUtc[0] ?? null,
    params.dailyTimesUtc
  );

  if (params.daily) {
    const dailyEto = parseFiniteNumericArrayWithStats(params.daily.et0_fao_evapotranspiration);
    if (dailyEto && dailyEto.values.length > 0) {
      params.dailyMalformedCounter.count += dailyEto.malformedIndices.size;
      const resolvedDailyUnit = resolveRawUnit(params.dailyUnits.et0_fao_evapotranspiration);
      const unitOk = resolvedDailyUnit === 'mm';
      const aligned = matchingDailyIdx >= 0 && matchingDailyIdx < dailyEto.values.length;
      const alignedVal =
        aligned && !dailyEto.malformedIndices.has(matchingDailyIdx)
          ? dailyEto.values[matchingDailyIdx]
          : null;
      const nonNullCount = dailyEto.values.filter((v, idx) =>
        !dailyEto.malformedIndices.has(idx) && v !== null && v >= 0
      ).length;
      return {
        valueMmDay:
          unitOk && alignedVal !== null && alignedVal >= 0
            ? roundNumber(alignedVal, 3)
            : null,
        methodLabel: 'FAO-56 Penman-Monteith (provider-computed audit only)',
        unit: resolvedDailyUnit ?? 'missing',
        sourceWindowFromUtc: aligned ? (params.dailyTimesUtc[matchingDailyIdx] ?? null) : null,
        sourceWindowToUtc: aligned ? (params.dailyTimesUtc[matchingDailyIdx] ?? null) : null,
        nonNullCount,
        slotCount: dailyEto.values.length,
      };
    }
  }

  const hourlyEto = params.hourlySeriesMap.get('et0_fao_evapotranspiration') ?? null;
  if (hourlyEto && hourlyEto.values.length > 0) {
    const sliceEnd = Math.min(params.targetSlots, hourlyEto.values.length);
    const resolvedUnit = resolveRawUnit(params.hourlyUnits.et0_fao_evapotranspiration);
    // F-21 & D-03: Require exact literal 'mm' unit evidence; never trim or assume hourly ET0 unit.
    const unitOk = resolvedUnit === 'mm';
    const contiguous = hasWindowContiguity(
      params.hourlyTimesUtc,
      params.targetSlots,
      params.expectedStepMs
    );
    let nonNullCount = 0;
    let sum = 0;
    let hasBad = false;
    for (let i = 0; i < sliceEnd; i += 1) {
      if (hourlyEto.malformedIndices.has(i)) {
        hasBad = true;
        continue;
      }
      const v = hourlyEto.values[i];
      if (v === null) continue;
      if (v < 0) {
        hasBad = true;
        continue;
      }
      nonNullCount += 1;
      sum += v;
    }
    const isComplete =
      sliceEnd === params.targetSlots &&
      nonNullCount === params.targetSlots &&
      contiguous &&
      unitOk &&
      !hasBad;
    return {
      valueMmDay: isComplete ? roundNumber(sum, 3) : null,
      methodLabel: 'FAO-56 Penman-Monteith (provider-computed audit only)',
      unit: resolvedUnit ?? 'missing',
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

  // NEW-04: Validate window configuration strictly BEFORE any arithmetic, slicing, or canonicalization.
  const rawTargetWindowHours: unknown = input.targetWindowHours;
  const targetWindowInvalid =
    rawTargetWindowHours !== undefined &&
    (typeof rawTargetWindowHours !== 'number' ||
      !Number.isFinite(rawTargetWindowHours) ||
      !Number.isInteger(rawTargetWindowHours) ||
      rawTargetWindowHours <= 0);
  const rawExpectedStepSeconds: unknown = input.expectedHourlyStepSeconds;
  const expectedStepInvalid =
    rawExpectedStepSeconds !== undefined &&
    (typeof rawExpectedStepSeconds !== 'number' ||
      !Number.isFinite(rawExpectedStepSeconds) ||
      !Number.isInteger(rawExpectedStepSeconds) ||
      rawExpectedStepSeconds <= 0);
  const rawRequestedHorizonHours: unknown = input.requestedHorizonHours;
  const requestedHorizonInvalid =
    typeof rawRequestedHorizonHours !== 'number' ||
    !Number.isFinite(rawRequestedHorizonHours) ||
    rawRequestedHorizonHours < 0;

  const safeRequestedHorizonHours = requestedHorizonInvalid ? 0 : input.requestedHorizonHours;
  const targetWindowHours =
    rawTargetWindowHours === undefined ? 24 : targetWindowInvalid ? 24 : input.targetWindowHours!;
  const expectedStepSeconds =
    rawExpectedStepSeconds === undefined
      ? DEFAULT_HOURLY_STEP_SECONDS
      : expectedStepInvalid
      ? DEFAULT_HOURLY_STEP_SECONDS
      : input.expectedHourlyStepSeconds!;
  const expectedStepMs = expectedStepSeconds * 1000;

  // Optional raw meta.json parsing (hashes raw bytes untouched; NEVER fabricates metaEndpoint — F-10).
  let parsedMeta: ParsedOpenMeteoMeta | null = null;
  let metaAvailabilityState: MetaAvailabilityState = 'NOT_FETCHED';
  let rawMetaResponseHash: string | null = null;
  let rawMetaResponseByteLength: number | null = null;
  const normalizedMetaEndpoint =
    typeof input.metaEndpoint === 'string' && input.metaEndpoint.trim().length > 0
      ? input.metaEndpoint.trim()
      : null;
  const contradictions: string[] = [];

  if (input.metaFetchFailed) {
    metaAvailabilityState = 'FETCH_FAILED';
  } else if (input.rawMetaBytes instanceof Uint8Array) {
    const metaResult = parseOpenMeteoMetaBytes(input.rawMetaBytes);
    rawMetaResponseHash = metaResult.rawMetaResponseHash;
    rawMetaResponseByteLength = metaResult.rawMetaResponseByteLength;
    if (!metaResult.ok) {
      metaAvailabilityState = 'SCHEMA_INVALID';
    } else if (normalizedMetaEndpoint === null) {
      // F-10: Do NOT default missing metaEndpoint to catalog endpoint and claim corroboration.
      metaAvailabilityState = 'CONTRADICTORY';
      contradictions.push('META_ENDPOINT_MISSING_FOR_RAW_META');
      parsedMeta = metaResult;
    } else if (spec && spec.metaEndpoint === null) {
      metaAvailabilityState = 'CONTRADICTORY';
      contradictions.push(`META_UNEXPECTED_FOR_MODEL:${spec.requestedModelId}`);
      parsedMeta = metaResult;
    } else if (spec && spec.metaEndpoint && normalizedMetaEndpoint !== spec.metaEndpoint) {
      metaAvailabilityState = 'CONTRADICTORY';
      contradictions.push(
        `META_ENDPOINT_MISMATCH:got=${normalizedMetaEndpoint},expected=${spec.metaEndpoint}`
      );
      parsedMeta = metaResult;
    } else {
      const initMs = parseStrictUtcMs(metaResult.lastRunInitializationTimeUtc);
      const fetchMs = parseStrictUtcMs(input.retrievalTimeUtc);
      if (initMs !== null && fetchMs !== null && fetchMs < initMs) {
        metaAvailabilityState = 'CONTRADICTORY';
        contradictions.push('META_INIT_TIME_AFTER_RETRIEVAL');
      } else {
        parsedMeta = metaResult;
        metaAvailabilityState = 'FETCHED_AND_MATCHED';
      }
    }
  }

  // Ensure schema-level timestamp ordering safety when meta was marked contradictory on future init.
  const safeMetaInitUtc = (() => {
    if (!parsedMeta) return null;
    const initMs = parseStrictUtcMs(parsedMeta.lastRunInitializationTimeUtc);
    const fetchMs = parseStrictUtcMs(input.retrievalTimeUtc);
    if (initMs !== null && fetchMs !== null && fetchMs < initMs) return null;
    return parsedMeta.lastRunInitializationTimeUtc;
  })();
  const safeMetaAvailUtc = safeMetaInitUtc !== null ? parsedMeta?.lastRunAvailabilityTimeUtc ?? null : null;

  const buildFailedEnvelope = (params: {
    failureReasonCode: string;
    metaState?: MetaAvailabilityState;
    modelAttributionBasis?: ModelAttributionBasis;
  }): ParseOpenMeteoResult => {
    const requestedIsBlended = BLENDED_MODEL_IDS.has(input.requestedModelId);
    const env = finalizeEnvelope({
      id: input.id,
      envelopeSchemaVersion: ENVELOPE_SCHEMA_VERSION,
      farmId: input.farmId,
      envelopePurpose: 'FAILED_ATTEMPT',
      weatherSnapshotId: null,
      origin: input.origin,
      provider: OPEN_METEO_PROVIDER_ID,
      providerEndpoint,
      metaEndpoint: normalizedMetaEndpoint,
      requestedModelId: input.requestedModelId,
      actualModelId: null,
      modelAttributionBasis: params.modelAttributionBasis ?? 'UNAVAILABLE',
      isMultiModelBlended: requestedIsBlended ? true : spec ? spec.isBlended : null,
      modelInitializationTimeUtc: safeMetaInitUtc,
      modelAvailabilityTimeUtc: safeMetaAvailUtc,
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
      requestedHorizonHours: safeRequestedHorizonHours,
      coreCoverageStartUtc: null,
      coreCoverageEndUtc: null,
      variableAvailability: [],
      originalUnits: {},
      coreSummary: null,
      precipitationSummary: null,
      rainSummary: null,
      precipitation48hSummary: null,
      rain48hSummary: null,
      malformedValueCount: 0,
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

  // NEW-04: Reject invalid window configuration deterministically before decoding/parsing/canonicalizing.
  if (targetWindowInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_TARGET_WINDOW_HOURS' });
  }
  if (expectedStepInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_EXPECTED_HOURLY_STEP_SECONDS' });
  }
  if (requestedHorizonInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_REQUESTED_HORIZON_HOURS' });
  }

  // NEW-04: Reject invalid window configuration deterministically before decoding/parsing/canonicalizing.
  if (targetWindowInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_TARGET_WINDOW_HOURS' });
  }
  if (expectedStepInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_EXPECTED_HOURLY_STEP_SECONDS' });
  }
  if (requestedHorizonInvalid) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_REQUESTED_HORIZON_HOURS' });
  }

  // HTTP error responses become FAILED_ATTEMPT envelopes preserving raw error bytes digest.
  if (input.httpStatus < 200 || input.httpStatus >= 300) {
    return buildFailedEnvelope({
      failureReasonCode: `HTTP_ERROR_${input.httpStatus}`,
    });
  }

  // F-16: Strict fatal UTF-8 decoding AFTER raw-byte hashing.
  let decodedResponse: string;
  try {
    decodedResponse = decodeUtf8BytesStrict(input.rawResponseBytes);
  } catch {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_UTF8' });
  }

  let root: unknown;
  try {
    root = JSON.parse(decodedResponse);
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

  // F-02: Strict UTC/GMT response timezone enforcement (prevents scalar-offset DST corruption).
  let allowNaiveUtc = false;
  if (root.utc_offset_seconds !== undefined) {
    if (!isFiniteNumber(root.utc_offset_seconds) || !Number.isInteger(root.utc_offset_seconds)) {
      return buildFailedEnvelope({ failureReasonCode: 'INVALID_TIMEZONE_METADATA' });
    }
    if (root.utc_offset_seconds !== 0) {
      return buildFailedEnvelope({ failureReasonCode: 'UNSUPPORTED_NON_UTC_TIMEZONE' });
    }
    allowNaiveUtc = true;
  }
  if (root.timezone !== undefined) {
    if (typeof root.timezone !== 'string' || root.timezone.trim().length === 0) {
      return buildFailedEnvelope({ failureReasonCode: 'INVALID_TIMEZONE_METADATA' });
    }
    if (!ACCEPTED_UTC_TIMEZONES.has(root.timezone.trim())) {
      return buildFailedEnvelope({ failureReasonCode: 'UNSUPPORTED_NON_UTC_TIMEZONE' });
    }
  }

  if (!isPlainObject(root.hourly) || !Array.isArray(root.hourly.time)) {
    return buildFailedEnvelope({ failureReasonCode: 'MISSING_HOURLY_SERIES' });
  }

  const hourly = root.hourly;
  const daily = isPlainObject(root.daily) ? root.daily : null;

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
    typeof t === 'string' ? parseOpenMeteoTimeToUtcIso(t, allowNaiveUtc) : null
  );
  // Fail closed if any hourly timestamp fails strict ISO-8601 calendar/zone validation (F-02).
  if (hourlyTimesUtc.some((t) => t === null)) {
    return buildFailedEnvelope({ failureReasonCode: 'INVALID_HOURLY_TIMESTAMP' });
  }

  const dailyRawTimes = daily && Array.isArray(daily.time) ? (daily.time as unknown[]) : [];
  const dailyTimesUtc = dailyRawTimes.map((t) =>
    typeof t === 'string' ? parseOpenMeteoTimeToUtcIso(t, allowNaiveUtc) : null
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

  // Parse all hourly numeric series while tracking malformed non-numeric entries (F-17).
  const hourlySeriesMap = new Map<string, ParsedNumericSeries>();
  let malformedValueCount = 0;
  for (const [key, val] of Object.entries(hourly)) {
    if (key === 'time') continue;
    const series = parseFiniteNumericArrayWithStats(val);
    if (series !== null) {
      hourlySeriesMap.set(key, series);
      malformedValueCount += series.malformedIndices.size;
    }
  }

  // Detect silent ECMWF soil-layer aliasing against native layers element-wise.
  const aliasedSoilLayers: Array<{ layerName: string; aliasedTo: string }> = [];
  const aliasMap = new Map<string, string>();
  if (spec && !spec.isBlended && spec.nativeSoilLayers.length > 0) {
    const nativeSet = new Set<string>(spec.nativeSoilLayers);
    for (const [varName, series] of hourlySeriesMap.entries()) {
      if (!(varName in SOIL_LAYER_METADATA)) continue;
      if (nativeSet.has(varName)) continue;
      const hasAnyValue = series.values.some((v) => v !== null);
      if (!hasAnyValue) continue;

      let matchedNative: string | null = null;
      for (const nativeName of spec.nativeSoilLayers) {
        const nativeSeries = hourlySeriesMap.get(nativeName);
        if (nativeSeries && arraysElementWiseEqual(series.values, nativeSeries.values)) {
          matchedNative = nativeName;
          break;
        }
      }
      if (matchedNative !== null) {
        aliasMap.set(varName, matchedNative);
        aliasedSoilLayers.push({ layerName: varName, aliasedTo: matchedNative });
      } else {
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

  for (const [varName, series] of hourlySeriesMap.entries()) {
    const arr = series.values;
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
        const ms = parseStrictUtcMs(firstValidUtc);
        if (ms !== null && (coreStartMs === null || ms < coreStartMs)) {
          coreStartMs = ms;
          coreCoverageStartUtc = firstValidUtc;
        }
      }
      if (lastValidUtc !== null) {
        const ms = parseStrictUtcMs(lastValidUtc);
        if (ms !== null && (coreEndMs === null || ms < coreEndMs)) {
          coreEndMs = ms;
          coreCoverageEndUtc = lastValidUtc;
        }
      }
    }
  }

  // F-12: Check ALL core meteorological variables AND actual valid-time span against model ceiling.
  if (spec && spec.maxVerifiedCoreHours !== null) {
    for (const coreVarName of CORE_METEOROLOGICAL_VARS) {
      const entry = variableAvailability.find((v) => v.variableName === coreVarName);
      if (!entry) continue;
      let spanHours = 0;
      if (entry.firstValidUtc !== null && entry.lastValidUtc !== null) {
        const firstMs = parseStrictUtcMs(entry.firstValidUtc);
        const lastMs = parseStrictUtcMs(entry.lastValidUtc);
        if (firstMs !== null && lastMs !== null) {
          spanHours = (lastMs - firstMs) / 3_600_000;
        }
      }
      if (
        entry.presentCount > spec.maxVerifiedCoreHours ||
        spanHours >= spec.maxVerifiedCoreHours
      ) {
        contradictions.push(
          `CORE_HORIZON_EXCEEDS_MODEL_CEILING:${coreVarName}(present=${entry.presentCount},spanHours=${roundNumber(spanHours, 2)},max=${spec.maxVerifiedCoreHours})`
        );
      }
    }
  }

  // F-01: Catalog-validated explicit response model attribution (prevents spoofing).
  const explicitResponseModel =
    typeof root.model === 'string' && root.model.trim().length > 0
      ? root.model.trim()
      : null;
  const explicitSpec =
    explicitResponseModel !== null
      ? (OPEN_METEO_MODEL_CATALOG[explicitResponseModel] ?? null)
      : null;

  let modelAttributionBasis: ModelAttributionBasis;
  let actualModelId: string | null;
  let isMultiModelBlended: boolean | null;

  const isBlendedResponseOrRequest =
    Boolean(spec?.isBlended) || Boolean(explicitSpec?.isBlended);
  const isResearchOnlyResponseOrRequest =
    Boolean(spec?.researchOnly) || Boolean(explicitSpec?.researchOnly);

  if (explicitResponseModel !== null && explicitSpec === null) {
    contradictions.push(`UNKNOWN_RESPONSE_MODEL:${explicitResponseModel}`);
  } else if (explicitResponseModel !== null && !spec) {
    contradictions.push(`UNKNOWN_REQUESTED_MODEL:${input.requestedModelId}`);
  } else if (
    explicitResponseModel !== null &&
    spec &&
    explicitResponseModel !== spec.requestedModelId
  ) {
    contradictions.push(
      `RESPONSE_MODEL_MISMATCH:got=${explicitResponseModel},requested=${spec.requestedModelId}`
    );
  }

  if (isBlendedResponseOrRequest) {
    modelAttributionBasis = 'BLENDED_UNATTRIBUTED';
    actualModelId = null;
    isMultiModelBlended = true;
  } else if (contradictions.length > 0) {
    modelAttributionBasis = 'CONTRADICTORY';
    actualModelId = null;
    isMultiModelBlended = spec ? spec.isBlended : null;
  } else if (explicitResponseModel !== null && explicitSpec !== null && spec !== null) {
    modelAttributionBasis = 'EXPLICIT_RESPONSE_FIELD';
    actualModelId = explicitSpec.requestedModelId;
    isMultiModelBlended = false;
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
  if (isBlendedResponseOrRequest) {
    effectivePurpose = 'RESEARCH_ONLY';
    if (input.requestedPurpose === 'ADVISORY_CANDIDATE') {
      blockedReasons.push('BLENDED_MODEL_NOT_ADVISORY_ELIGIBLE');
    }
  } else if (isResearchOnlyResponseOrRequest) {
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

  // F-03: Check full timeline contiguity against explicit expectedHourlyStepSeconds (NOT t[1]-t[0]).
  const timelineCheck = hasAnyTimelineDiscontinuity(hourlyTimesUtc, expectedStepMs);
  if (timelineCheck.hasDiscontinuity) {
    blockedReasons.push(
      `HOURLY_TIMESTAMP_DISCONTINUITY:${timelineCheck.reason ?? 'UNKNOWN'}`
    );
  }

  const targetSlots = Math.round((targetWindowHours * 3600) / expectedStepSeconds);
  const slots48h = Math.round((48 * 3600) / expectedStepSeconds);
  const dailyMalformedCounter = { count: 0 };
  const invalidCoreUnitReasons: string[] = [];

  const coreSummary = buildCoreSummary({
    hourlySeriesMap,
    hourlyUnits,
    daily,
    dailyUnits,
    hourlyTimesUtc,
    dailyTimesUtc,
    targetSlots,
    expectedStepMs,
    dailyMalformedCounter,
    invalidUnitReasons: invalidCoreUnitReasons,
  });

  const pushBlockedReason = (reason: string): void => {
    if (!blockedReasons.includes(reason)) {
      blockedReasons.push(reason);
    }
  };
  for (const reason of invalidCoreUnitReasons) {
    pushBlockedReason(reason);
  }

  const precipRes = summarizePrecipitationWindow({
    series: hourlySeriesMap.get('precipitation') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.precipitation,
    targetSlots,
    expectedStepMs,
    fieldLabel: 'PRECIP',
  });
  const precipitationSummary = precipRes.summary;
  for (const reason of precipRes.invalidReasons) {
    pushBlockedReason(reason);
  }

  const rainRes = summarizePrecipitationWindow({
    series: hourlySeriesMap.get('rain') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.rain,
    targetSlots,
    expectedStepMs,
    fieldLabel: 'RAIN',
  });
  const rainSummary = rainRes.summary;
  // N-01: Block when optional rain has populated, negative, or malformed entries in the window.
  // Absent or all-null optional rain remains non-blocking.
  if (
    rainSummary !== null &&
    (rainSummary.nonNullCount > 0 || rainRes.hasNegativeValue || rainRes.hasMalformedInWindow)
  ) {
    for (const reason of rainRes.invalidReasons) {
      pushBlockedReason(reason);
    }
  }

  // F-13, N-01, D-06: Deterministic hash-bound 48h precipitation & rain summaries.
  // Short windows (< slots48h) omit 48h summaries and do not emit discontinuity errors,
  // while still blocking on missing/invalid units, negative values, or malformed values.
  const hasFull48hWindow = hourlyTimesUtc.length >= slots48h;
  const precip48hRes = summarizePrecipitationWindow({
    series: hourlySeriesMap.get('precipitation') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.precipitation,
    targetSlots: slots48h,
    expectedStepMs,
    fieldLabel: 'PRECIP',
  });
  const precipitation48hSummary = hasFull48hWindow ? precip48hRes.summary : null;
  for (const reason of precip48hRes.invalidReasons) {
    pushBlockedReason(reason);
  }

  const rain48hRes = summarizePrecipitationWindow({
    series: hourlySeriesMap.get('rain') ?? null,
    timesUtc: hourlyTimesUtc,
    unit: hourlyUnits.rain,
    targetSlots: slots48h,
    expectedStepMs,
    fieldLabel: 'RAIN',
  });
  const rain48hSummary = hasFull48hWindow ? rain48hRes.summary : null;
  if (
    rain48hRes.summary !== null &&
    (rain48hRes.summary.nonNullCount > 0 ||
      rain48hRes.hasNegativeValue ||
      rain48hRes.hasMalformedInWindow)
  ) {
    for (const reason of rain48hRes.invalidReasons) {
      pushBlockedReason(reason);
    }
  }

  let precipitationProbability: PrecipitationProbabilitySummary | null = null;
  const popSeries = hourlySeriesMap.get('precipitation_probability');
  if (popSeries) {
    const popArr = popSeries.values;
    const resolvedPopUnit = resolveRawUnit(hourlyUnits.precipitation_probability);
    // N-02 & D-03: Require exact literal '%' unit evidence; never default or trim units.
    const popUnitValid = resolvedPopUnit === '%';
    let presentCount = 0;
    let nonZeroCount = 0;
    let maxPct: number | null = null;
    let lastValidIdx = -1;
    let firstWindowMax: number | null = null;
    if (popUnitValid) {
      for (let i = 0; i < popArr.length; i += 1) {
        if (popSeries.malformedIndices.has(i)) continue;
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
    }
    const lastValidUtc =
      popUnitValid && lastValidIdx >= 0 ? (hourlyTimesUtc[lastValidIdx] ?? null) : null;
    let horizonMismatchHours: number | null = null;
    if (popUnitValid && lastValidUtc !== null && coreCoverageEndUtc !== null) {
      const lastMs = parseStrictUtcMs(lastValidUtc);
      const coreMs = parseStrictUtcMs(coreCoverageEndUtc);
      if (lastMs !== null && coreMs !== null) {
        horizonMismatchHours = roundNumber((lastMs - coreMs) / 3_600_000, 2);
      }
    }

    let attributionStatus: PrecipitationProbabilityAttribution = 'UNKNOWN';
    if (!popUnitValid || isBlendedResponseOrRequest) {
      attributionStatus = 'UNKNOWN';
    } else if (horizonMismatchHours !== null && horizonMismatchHours !== 0) {
      attributionStatus = 'AUXILIARY_UNATTRIBUTED_SOURCE';
    } else if (spec && !spec.isBlended) {
      attributionStatus = 'MODEL_NATIVE';
    }

    precipitationProbability = {
      unit: resolvedPopUnit ?? 'missing',
      maxPct: popUnitValid ? maxPct : null,
      firstWindowPct: popUnitValid ? firstWindowMax : null,
      nonZeroCount: popUnitValid ? nonZeroCount : 0,
      presentCount: popUnitValid ? presentCount : 0,
      totalCount: popArr.length,
      lastValidUtc,
      horizonMismatchHours,
      attributionStatus,
    };
  }

  const providerEtoMmDay = buildProviderEtoSummary({
    hourlySeriesMap,
    hourlyUnits,
    daily,
    dailyUnits,
    hourlyTimesUtc,
    dailyTimesUtc,
    targetSlots,
    expectedStepMs,
    dailyMalformedCounter,
  });

  malformedValueCount += dailyMalformedCounter.count;

  // Modelled soil moisture layers — strictly tagged MODELLED_NWP_ONLY.
  const modelledSoilMoistureLayers: ModelledSoilMoistureLayer[] = [];
  for (const [varName, series] of hourlySeriesMap.entries()) {
    const meta = SOIL_LAYER_METADATA[varName];
    if (!meta) continue;
    const arr = series.values;
    const resolvedSoilUnit = resolveRawUnit(hourlyUnits[varName]);
    // N-02 & D-03: Require exact volumetric soil-moisture unit evidence (m³/m³ or m3/m3).
    const soilUnitValid =
      resolvedSoilUnit !== null && SOIL_MOISTURE_UNITS.has(resolvedSoilUnit);
    const validVals = soilUnitValid
      ? arr.filter(
          (v, idx): v is number =>
            !series.malformedIndices.has(idx) && v !== null && v >= 0 && v <= 1
        )
      : [];
    const presentCount = validVals.length;
    const firstValueM3M3 =
      soilUnitValid &&
      !series.malformedIndices.has(0) &&
      arr[0] !== null &&
      arr[0] >= 0 &&
      arr[0] <= 1
        ? roundNumber(arr[0], 4)
        : null;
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
      unit: resolvedSoilUnit ?? 'missing',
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
    metaEndpoint: normalizedMetaEndpoint,
    requestedModelId: input.requestedModelId,
    actualModelId,
    modelAttributionBasis,
    isMultiModelBlended,
    modelInitializationTimeUtc: safeMetaInitUtc,
    modelAvailabilityTimeUtc: safeMetaAvailUtc,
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
    precipitation48hSummary,
    rain48hSummary,
    malformedValueCount,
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
    isModelAdvisoryEligible(actualModelId) &&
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
