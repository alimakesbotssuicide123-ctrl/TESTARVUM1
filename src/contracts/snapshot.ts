/**
 * ARVUM Phase 1A — Canonical Recommendation Snapshot & SHA-256 Hashing
 *
 * STRICT SEPARATION:
 * 1. ARVUM Measurement Normalisation (NORMALIZATION_POLICY_VERSION):
 *    Decimal-string exact fixed-point rounding using round-half-away-from-zero
 *    with explicitly defined per-field precision. Bound into every snapshot so
 *    future rounding changes cannot silently reinterpret historical decisions.
 * 2. RFC 8785 (JCS) Canonical JSON Serialization:
 *    Deterministic serializer operating strictly on plain JSON values with
 *    verbatim ECMAScript number serialization, UTF-16 code-unit key sorting,
 *    and strict rejection of sparse arrays, lone surrogates, non-plain objects,
 *    undefined, NaN, and Infinity.
 * 3. FIPS 180-4 SHA-256 (pure TS, zero Node built-ins for browser/Node parity).
 *
 * Approved Hash Inclusion Rules (Prompts 03A–04B):
 * - weatherSnapshotId is EXCLUDED (retained as audit FK outside hash).
 * - readingId, readingObservedAtUtc, and hardwareFaultRuleId are INCLUDED.
 * - rawAdc, field notes, pinLabel, weatherCacheMetadata, validFrom/validTo,
 *   madOverrideReason prose, and evaluatedAtUtc are EXCLUDED.
 */

import type {
  ApprovalRecord,
  EtoMethod,
  GrowthStage,
  MadConfig,
  RainfallSourceMethod,
  RainfallWindowKind,
  VarietyMatchStatus,
} from './entities';
import type {
  ApplicableCalibrationStatus,
  CalibrationOrientation,
  CollectionMethod,
  DataOrigin,
  FaultCode,
  FreshnessState,
  MeasurementAvailability,
  ValidationState,
} from './provenance';

export const SNAPSHOT_SCHEMA_VERSION = '1.1.0' as const;
export const NORMALIZATION_POLICY_VERSION = '1.0.0-half-away-from-zero' as const;

export const SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS: ReadonlySet<string> = new Set([
  SNAPSHOT_SCHEMA_VERSION,
]);
export const SUPPORTED_NORMALIZATION_POLICY_VERSIONS: ReadonlySet<string> = new Set([
  NORMALIZATION_POLICY_VERSION,
]);

/**
 * Explicit ARVUM per-field decimal precision table for snapshot normalization.
 * Bound to NORMALIZATION_POLICY_VERSION.
 */
export const MEASUREMENT_PRECISION_DECIMALS = Object.freeze({
  moisturePct: 1,
  madValuePct: 0,
  rainfallMm: 1,
  tempMeanC: 1,
  tempMinC: 1,
  tempMaxC: 1,
  humidityPct: 0,
  windSpeedKmh: 1,
  raMJm2Day: 2,
  rsMJm2Day: 2,
} as const);

export interface DecisionInputSnapshot {
  snapshotSchemaVersion: string;
  normalizationPolicyVersion: string;
  engineVersion: string;
  benchmarkVersion: string;
  fieldId: string;
  readingId: string | null;
  readingObservedAtUtc: string | null;
  moisturePct: number | null;
  availability: MeasurementAvailability;
  faults: FaultCode[];
  /** Nullable rule identifier affecting fault classification; rawAdc remains excluded. */
  hardwareFaultRuleId: string | null;
  origin: DataOrigin;
  collectionMethod: CollectionMethod;
  validationState: ValidationState;
  sensorCalibrationStatus: ApplicableCalibrationStatus | 'NOT_APPLICABLE';
  calibrationId: string | null;
  calibrationOrientation: CalibrationOrientation | 'NOT_APPLICABLE';
  readingFreshnessState: FreshnessState;
  cropProfileId: string;
  resolvedCropType: string;
  resolvedVariety: string;
  varietyMatchStatus: VarietyMatchStatus;
  growthStage: GrowthStage;
  soilProfileId: string;
  resolvedSoilType: string;
  madMode: MadConfig['mode'];
  madValuePct: number;
  madHasOverrideReason: boolean;
  weatherAvailable: boolean;
  weatherKind: 'OBSERVATION' | 'FORECAST' | null;
  weatherFreshnessState: FreshnessState;
  activeRainfallWindow: RainfallWindowKind | null;
  rainfallMm: number | null;
  rainfallSourceMethod: RainfallSourceMethod | null;
  tempMeanC: number | null;
  tempMinC: number | null;
  tempMaxC: number | null;
  humidityPct: number | null;
  windSpeedKmh: number | null;
  raMJm2Day: number | null;
  rsMJm2Day: number | null;
  etoMethod: EtoMethod;
  missingInputs: string[];
  uncertaintyCodes: string[];
}

/**
 * Exact decimal-string rounding using deterministic round-half-away-from-zero.
 * Eliminates IEEE-754 binary float multiplication drift (e.g., 1.005 -> 1.01,
 * 35.855 -> 35.86, -0.05 -> -0.1, -0.04 -> 0).
 */
export function roundDecimalHalfAwayFromZero(
  value: number,
  decimals: number
): number {
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Cannot round non-finite number: ${String(value)}`);
  }
  if (!Number.isInteger(decimals) || decimals < 0 || decimals > 15) {
    throw new Error(`decimals must be an integer between 0 and 15, got ${decimals}`);
  }
  if (value === 0) return 0;

  const negative = value < 0;
  const raw = Math.abs(value).toString();
  const match = raw.match(/^(\d+)(?:\.(\d+))?(?:[eE]([+-]?\d+))?$/);
  if (!match) {
    throw new Error(`Unsupported numeric representation: ${raw}`);
  }

  const intPart = match[1];
  const fracPart = match[2] ?? '';
  const exp = match[3] ? Number.parseInt(match[3], 10) : 0;

  // Represent value as digits * 10^scale
  const digits = `${intPart}${fracPart}`.replace(/^0+/, '') || '0';
  const scale = exp - fracPart.length;
  const targetScale = -decimals;

  if (scale >= targetScale) {
    // Already exact at or coarser than target precision
    const normalized = Number(raw);
    if (normalized === 0) return 0;
    return negative ? -normalized : normalized;
  }

  const dropCount = targetScale - scale;
  let roundedInt: bigint;

  if (dropCount > digits.length) {
    roundedInt = 0n;
  } else if (dropCount === digits.length) {
    roundedInt = digits.charCodeAt(0) >= 53 /* '5' */ ? 1n : 0n;
  } else {
    const keepLen = digits.length - dropCount;
    const kept = BigInt(digits.slice(0, keepLen));
    const roundDigit = digits.charCodeAt(keepLen);
    roundedInt = roundDigit >= 53 /* '5' */ ? kept + 1n : kept;
  }

  if (roundedInt === 0n) {
    return 0;
  }

  const roundedStr = roundedInt.toString();
  let formatted: string;
  if (decimals === 0) {
    formatted = roundedStr;
  } else if (roundedStr.length <= decimals) {
    formatted = `0.${roundedStr.padStart(decimals, '0')}`;
  } else {
    const splitAt = roundedStr.length - decimals;
    formatted = `${roundedStr.slice(0, splitAt)}.${roundedStr.slice(splitAt)}`;
  }

  const out = Number(negative ? `-${formatted}` : formatted);
  return Object.is(out, -0) ? 0 : out;
}

function normalizeNumber(
  value: number | null,
  decimals: number,
  fieldName: string
): number | null {
  if (value === null) return null;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Snapshot field "${fieldName}" must be a finite number or null.`);
  }
  return roundDecimalHalfAwayFromZero(value, decimals);
}

function normalizeRequiredNumber(
  value: number,
  decimals: number,
  fieldName: string
): number {
  const out = normalizeNumber(value, decimals, fieldName);
  if (out === null) {
    throw new Error(`Snapshot field "${fieldName}" cannot be null.`);
  }
  return out;
}

const STRICT_UTC_ISO_REGEX = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/;

/** Strict UTC ISO-8601 check: YYYY-MM-DDTHH:mm:ss.sssZ with calendar round-trip. */
export function isStrictUtcIsoTimestamp(value: string): boolean {
  if (typeof value !== 'string' || !STRICT_UTC_ISO_REGEX.test(value)) {
    return false;
  }
  const ms = Date.parse(value);
  if (!Number.isFinite(ms)) return false;
  return new Date(ms).toISOString() === value;
}

/** Parses strict UTC ISO-8601 into epoch ms, or returns null (fail-closed helper). */
export function parseStrictUtcMs(value: string): number | null {
  if (!isStrictUtcIsoTimestamp(value)) return null;
  return Date.parse(value);
}

function normalizeSortedUnique<T extends string>(items: readonly T[]): T[] {
  return Array.from(new Set(items)).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0));
}

function assertValidUnicodeScalarString(value: string): void {
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i);
    if (code >= 0xd800 && code <= 0xdbff) {
      // High surrogate must be followed by a valid low surrogate
      if (i + 1 >= value.length) {
        throw new Error('Canonical JSON forbids lone UTF-16 high surrogate.');
      }
      const next = value.charCodeAt(i + 1);
      if (next < 0xdc00 || next > 0xdfff) {
        throw new Error('Canonical JSON forbids unpaired UTF-16 high surrogate.');
      }
      i += 1; // skip paired low surrogate
    } else if (code >= 0xdc00 && code <= 0xdfff) {
      throw new Error('Canonical JSON forbids lone UTF-16 low surrogate.');
    }
  }
}

/**
 * Returns a canonically normalized copy of DecisionInputSnapshot with explicit
 * nulls, ARVUM decimal-string round-half-away-from-zero precision, sorted
 * unique code arrays, normalizationPolicyVersion, hardwareFaultRuleId, and
 * verified strict UTC ISO-8601 timestamps.
 *
 * Pre-condition / boundary: callers should pass schema-validated snapshots;
 * this helper additionally enforces supported version tags and core semantic
 * numeric bounds before hashing so out-of-domain values can never be silently
 * normalized into a valid digest.
 *
 * Rebuilds the object strictly from approved hash-included keys so extra
 * properties (weatherSnapshotId, rawAdc, notes, etc.) can NEVER leak into hash.
 */
function assertOptionalBound(
  value: number | null,
  fieldName: string,
  min: number,
  max?: number
): void {
  if (value === null) return;
  if (typeof value !== 'number' || !Number.isFinite(value)) {
    throw new Error(`Snapshot field "${fieldName}" must be a finite number or null.`);
  }
  if (value < min) {
    throw new Error(`Snapshot field "${fieldName}" must be >= ${min}, got ${value}.`);
  }
  if (max !== undefined && value > max) {
    throw new Error(`Snapshot field "${fieldName}" must be <= ${max}, got ${value}.`);
  }
}

export function normalizeDecisionInputSnapshot(
  input: DecisionInputSnapshot
): DecisionInputSnapshot {
  if (!SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS.has(input.snapshotSchemaVersion)) {
    throw new Error(
      `Unsupported snapshotSchemaVersion: "${input.snapshotSchemaVersion}".`
    );
  }
  if (!SUPPORTED_NORMALIZATION_POLICY_VERSIONS.has(input.normalizationPolicyVersion)) {
    throw new Error(
      `Unsupported normalizationPolicyVersion: "${input.normalizationPolicyVersion}".`
    );
  }
  if (
    input.readingObservedAtUtc !== null &&
    !isStrictUtcIsoTimestamp(input.readingObservedAtUtc)
  ) {
    throw new Error(
      `readingObservedAtUtc must be strict UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ), got "${input.readingObservedAtUtc}".`
    );
  }

  assertOptionalBound(input.moisturePct, 'moisturePct', 0, 100);
  if (
    typeof input.madValuePct !== 'number' ||
    !Number.isFinite(input.madValuePct) ||
    input.madValuePct <= 0 ||
    input.madValuePct > 100
  ) {
    throw new Error(
      `Snapshot field "madValuePct" must be in (0, 100], got ${String(input.madValuePct)}.`
    );
  }
  assertOptionalBound(input.rainfallMm, 'rainfallMm', 0);
  assertOptionalBound(input.humidityPct, 'humidityPct', 0, 100);
  assertOptionalBound(input.windSpeedKmh, 'windSpeedKmh', 0);
  assertOptionalBound(input.raMJm2Day, 'raMJm2Day', 0);
  assertOptionalBound(input.rsMJm2Day, 'rsMJm2Day', 0);
  if (
    input.tempMinC !== null &&
    input.tempMaxC !== null &&
    input.tempMinC > input.tempMaxC
  ) {
    throw new Error('Snapshot field "tempMinC" must be <= "tempMaxC".');
  }
  if (
    input.tempMinC !== null &&
    input.tempMeanC !== null &&
    input.tempMeanC < input.tempMinC
  ) {
    throw new Error('Snapshot field "tempMeanC" must be >= "tempMinC".');
  }
  if (
    input.tempMaxC !== null &&
    input.tempMeanC !== null &&
    input.tempMeanC > input.tempMaxC
  ) {
    throw new Error('Snapshot field "tempMeanC" must be <= "tempMaxC".');
  }

  return {
    snapshotSchemaVersion: input.snapshotSchemaVersion,
    normalizationPolicyVersion: input.normalizationPolicyVersion,
    engineVersion: input.engineVersion,
    benchmarkVersion: input.benchmarkVersion,
    fieldId: input.fieldId,
    readingId: input.readingId,
    readingObservedAtUtc: input.readingObservedAtUtc,
    moisturePct: normalizeNumber(
      input.moisturePct,
      MEASUREMENT_PRECISION_DECIMALS.moisturePct,
      'moisturePct'
    ),
    availability: input.availability,
    faults: normalizeSortedUnique(input.faults),
    hardwareFaultRuleId: input.hardwareFaultRuleId,
    origin: input.origin,
    collectionMethod: input.collectionMethod,
    validationState: input.validationState,
    sensorCalibrationStatus: input.sensorCalibrationStatus,
    calibrationId: input.calibrationId,
    calibrationOrientation: input.calibrationOrientation,
    readingFreshnessState: input.readingFreshnessState,
    cropProfileId: input.cropProfileId,
    resolvedCropType: input.resolvedCropType,
    resolvedVariety: input.resolvedVariety,
    varietyMatchStatus: input.varietyMatchStatus,
    growthStage: input.growthStage,
    soilProfileId: input.soilProfileId,
    resolvedSoilType: input.resolvedSoilType,
    madMode: input.madMode,
    madValuePct: normalizeRequiredNumber(
      input.madValuePct,
      MEASUREMENT_PRECISION_DECIMALS.madValuePct,
      'madValuePct'
    ),
    madHasOverrideReason: Boolean(input.madHasOverrideReason),
    weatherAvailable: Boolean(input.weatherAvailable),
    weatherKind: input.weatherKind,
    weatherFreshnessState: input.weatherFreshnessState,
    activeRainfallWindow: input.activeRainfallWindow,
    rainfallMm: normalizeNumber(
      input.rainfallMm,
      MEASUREMENT_PRECISION_DECIMALS.rainfallMm,
      'rainfallMm'
    ),
    rainfallSourceMethod: input.rainfallSourceMethod,
    tempMeanC: normalizeNumber(
      input.tempMeanC,
      MEASUREMENT_PRECISION_DECIMALS.tempMeanC,
      'tempMeanC'
    ),
    tempMinC: normalizeNumber(
      input.tempMinC,
      MEASUREMENT_PRECISION_DECIMALS.tempMinC,
      'tempMinC'
    ),
    tempMaxC: normalizeNumber(
      input.tempMaxC,
      MEASUREMENT_PRECISION_DECIMALS.tempMaxC,
      'tempMaxC'
    ),
    humidityPct: normalizeNumber(
      input.humidityPct,
      MEASUREMENT_PRECISION_DECIMALS.humidityPct,
      'humidityPct'
    ),
    windSpeedKmh: normalizeNumber(
      input.windSpeedKmh,
      MEASUREMENT_PRECISION_DECIMALS.windSpeedKmh,
      'windSpeedKmh'
    ),
    raMJm2Day: normalizeNumber(
      input.raMJm2Day,
      MEASUREMENT_PRECISION_DECIMALS.raMJm2Day,
      'raMJm2Day'
    ),
    rsMJm2Day: normalizeNumber(
      input.rsMJm2Day,
      MEASUREMENT_PRECISION_DECIMALS.rsMJm2Day,
      'rsMJm2Day'
    ),
    etoMethod: input.etoMethod,
    missingInputs: normalizeSortedUnique(input.missingInputs),
    uncertaintyCodes: normalizeSortedUnique(input.uncertaintyCodes),
  };
}

/**
 * RFC 8785 (JSON Canonicalization Scheme / JCS) deterministic serializer.
 * - Rejects undefined, NaN, Infinity, functions, symbols, and bigint.
 * - Rejects circular references with a deterministic error.
 * - Rejects sparse arrays (holes) and subclassed Array instances.
 * - Rejects lone UTF-16 surrogates (enforcing RFC 7493 I-JSON scalar values).
 * - Rejects non-plain objects (Date, boxed primitives, Map, Set, RegExp, classes).
 * - Normalizes -0 to 0 and serializes IEEE-754 numbers per ECMAScript rules.
 * - Sorts object keys by UTF-16 code units.
 * - Preserves explicit null values and dense array order.
 */
function canonicalizeValue(value: unknown, activeAncestors: WeakSet<object>): string {
  if (value === null) {
    return 'null';
  }
  if (typeof value === 'boolean') {
    return value ? 'true' : 'false';
  }
  if (typeof value === 'number') {
    if (!Number.isFinite(value)) {
      throw new Error(`Cannot canonicalize non-finite number: ${String(value)}`);
    }
    return Object.is(value, -0) ? '0' : JSON.stringify(value);
  }
  if (typeof value === 'string') {
    assertValidUnicodeScalarString(value);
    return JSON.stringify(value);
  }
  if (Array.isArray(value)) {
    if (Object.getPrototypeOf(value) !== Array.prototype) {
      throw new Error(
        `Canonical JSON forbids subclassed array (${Object.getPrototypeOf(value)?.constructor?.name ?? 'unknown'}).`
      );
    }
    if (activeAncestors.has(value)) {
      throw new Error('Canonical JSON forbids circular references.');
    }
    activeAncestors.add(value);
    try {
      const items: string[] = [];
      for (let i = 0; i < value.length; i += 1) {
        if (!Object.prototype.hasOwnProperty.call(value, i)) {
          throw new Error(`Canonical JSON forbids sparse array hole at index ${i}.`);
        }
        items.push(canonicalizeValue(value[i], activeAncestors));
      }
      return `[${items.join(',')}]`;
    } finally {
      activeAncestors.delete(value);
    }
  }
  if (typeof value === 'object') {
    const proto = Object.getPrototypeOf(value);
    if (proto !== Object.prototype && proto !== null) {
      throw new Error(
        `Canonical JSON forbids non-plain object (${proto.constructor?.name ?? 'unknown'}).`
      );
    }
    if (activeAncestors.has(value)) {
      throw new Error('Canonical JSON forbids circular references.');
    }
    activeAncestors.add(value);
    try {
      const record = value as Record<string, unknown>;
      const keys = Object.keys(record).sort((a, b) =>
        a < b ? -1 : a > b ? 1 : 0
      );
      const parts: string[] = [];
      for (const key of keys) {
        assertValidUnicodeScalarString(key);
        const prop = record[key];
        if (prop === undefined) {
          throw new Error(
            `Canonical JSON forbids undefined property "${key}". Use explicit null.`
          );
        }
        parts.push(`${JSON.stringify(key)}:${canonicalizeValue(prop, activeAncestors)}`);
      }
      return `{${parts.join(',')}}`;
    } finally {
      activeAncestors.delete(value);
    }
  }
  throw new Error(`Unsupported canonical JSON value type: ${typeof value}`);
}

export function canonicalizeJson(value: unknown): string {
  return canonicalizeValue(value, new WeakSet<object>());
}

// --- Pure-TS FIPS 180-4 SHA-256 (UTF-8 input -> 64-char lowercase hex) ---

const SHA256_K = new Uint32Array([
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1,
  0x923f82a4, 0xab1c5ed5, 0xd807aa98, 0x12835b01, 0x243185be, 0x550c7dc3,
  0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da,
  0x983e5152, 0xa831c66d, 0xb00327c8, 0xbf597fc7, 0xc6e00bf3, 0xd5a79147,
  0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b,
  0xc24b8b70, 0xc76c51a3, 0xd192e819, 0xd6990624, 0xf40e3585, 0x106aa070,
  0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208,
  0x90befffa, 0xa4506ceb, 0xbef9a3f7, 0xc67178f2,
]);

function rotr(value: number, bits: number): number {
  return (value >>> bits) | (value << (32 - bits));
}

export function sha256Hex(utf8Text: string): string {
  const bytes = new TextEncoder().encode(utf8Text);
  const bitLen = bytes.length * 8;
  const paddedLen = Math.ceil((bytes.length + 9) / 64) * 64;
  const padded = new Uint8Array(paddedLen);
  padded.set(bytes);
  padded[bytes.length] = 0x80;

  const view = new DataView(padded.buffer);
  const highBits = Math.floor(bitLen / 0x100000000);
  const lowBits = bitLen >>> 0;
  view.setUint32(paddedLen - 8, highBits, false);
  view.setUint32(paddedLen - 4, lowBits, false);

  let h0 = 0x6a09e667;
  let h1 = 0xbb67ae85;
  let h2 = 0x3c6ef372;
  let h3 = 0xa54ff53a;
  let h4 = 0x510e527f;
  let h5 = 0x9b05688c;
  let h6 = 0x1f83d9ab;
  let h7 = 0x5be0cd19;

  const w = new Uint32Array(64);

  for (let offset = 0; offset < paddedLen; offset += 64) {
    for (let i = 0; i < 16; i += 1) {
      w[i] = view.getUint32(offset + i * 4, false);
    }
    for (let i = 16; i < 64; i += 1) {
      const s0 = rotr(w[i - 15], 7) ^ rotr(w[i - 15], 18) ^ (w[i - 15] >>> 3);
      const s1 = rotr(w[i - 2], 17) ^ rotr(w[i - 2], 19) ^ (w[i - 2] >>> 10);
      w[i] = (w[i - 16] + s0 + w[i - 7] + s1) >>> 0;
    }

    let a = h0;
    let b = h1;
    let c = h2;
    let d = h3;
    let e = h4;
    let f = h5;
    let g = h6;
    let h = h7;

    for (let i = 0; i < 64; i += 1) {
      const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
      const ch = (e & f) ^ (~e & g);
      const temp1 = (h + s1 + ch + SHA256_K[i] + w[i]) >>> 0;
      const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
      const maj = (a & b) ^ (a & c) ^ (b & c);
      const temp2 = (s0 + maj) >>> 0;

      h = g;
      g = f;
      f = e;
      e = (d + temp1) >>> 0;
      d = c;
      c = b;
      b = a;
      a = (temp1 + temp2) >>> 0;
    }

    h0 = (h0 + a) >>> 0;
    h1 = (h1 + b) >>> 0;
    h2 = (h2 + c) >>> 0;
    h3 = (h3 + d) >>> 0;
    h4 = (h4 + e) >>> 0;
    h5 = (h5 + f) >>> 0;
    h6 = (h6 + g) >>> 0;
    h7 = (h7 + h) >>> 0;
  }

  return [h0, h1, h2, h3, h4, h5, h6, h7]
    .map((word) => word.toString(16).padStart(8, '0'))
    .join('');
}

/** Computes the canonical SHA-256 hash of a DecisionInputSnapshot. */
export function computeSnapshotHash(snapshot: DecisionInputSnapshot): string {
  const normalized = normalizeDecisionInputSnapshot(snapshot);
  const canonical = canonicalizeJson(normalized);
  return sha256Hex(canonical);
}

const SHA256_HEX_REGEX = /^[0-9a-f]{64}$/;
const KNOWN_INVALIDATION_REASONS = new Set<string>([
  'INPUT_SNAPSHOT_CHANGED',
  'RECOMMENDATION_SUPERSEDED',
  'EXPIRED',
  'REVOKED_BY_FARMER',
]);

export type ApprovalSnapshotValidationReason =
  | ApprovalRecord['invalidationReason']
  | 'INVALID_APPROVAL_RECORD'
  | 'NOT_AN_IRRIGATION_APPROVAL'
  | 'FARM_MISMATCH'
  | 'FIELD_MISMATCH'
  | 'INVALID_SNAPSHOT_HASH'
  | 'INVALID_TIMESTAMP'
  | 'FUTURE_DECISION_TIMESTAMP'
  | 'SIMULATED_APPROVAL_ONLY';

/**
 * Checks whether an ApprovalRecord represents a valid IRRIGATION APPROVAL
 * (`decisionType === 'APPROVE_IRRIGATION'`) against the current recommendation
 * snapshot hash and timestamp.
 *
 * Security / boundary hardening:
 * - Fails closed on malformed, incomplete, or non-object approval inputs
 *   without relying on callers having previously run Zod validation.
 * - Strictly rejects `DISMISS`, `OVERRIDE_WAIT`, and any unknown decisionType;
 *   those decision types are never valid irrigation approvals.
 * - Validates `farmId` and `fieldId` when `currentFarmId` / `currentFieldId`
 *   are supplied. When omitted, enforcing tenant/field scope is the
 *   responsibility of the future service layer.
 * - Allows `validUntilUtc === null` explicitly as a non-expiring record; any
 *   other non-string value fails closed as `INVALID_TIMESTAMP`.
 */
export function isApprovalValidForSnapshot(params: {
  approval: ApprovalRecord;
  currentRecommendationId: string;
  currentSnapshotHash: string;
  nowUtc: string;
  currentFarmId?: string;
  currentFieldId?: string;
  requireActualIrrigationPurpose?: boolean;
}): {
  valid: boolean;
  reason: ApprovalSnapshotValidationReason;
} {
  const { approval } = params;
  if (
    approval === null ||
    typeof approval !== 'object' ||
    Array.isArray(approval)
  ) {
    return { valid: false, reason: 'INVALID_APPROVAL_RECORD' };
  }

  if (
    typeof approval.id !== 'string' ||
    approval.id.trim().length === 0 ||
    typeof approval.farmId !== 'string' ||
    approval.farmId.trim().length === 0 ||
    typeof approval.fieldId !== 'string' ||
    approval.fieldId.trim().length === 0 ||
    typeof approval.recommendationId !== 'string' ||
    approval.recommendationId.trim().length === 0 ||
    typeof approval.actorUserId !== 'string' ||
    approval.actorUserId.trim().length === 0 ||
    typeof approval.inputSnapshotHash !== 'string' ||
    typeof approval.decidedAtUtc !== 'string' ||
    (approval.approvalPurpose !== 'ACTUAL_IRRIGATION' &&
      approval.approvalPurpose !== 'SIMULATED_DEMO')
  ) {
    return { valid: false, reason: 'INVALID_APPROVAL_RECORD' };
  }

  if (
    approval.invalidationReason !== null &&
    (typeof approval.invalidationReason !== 'string' ||
      !KNOWN_INVALIDATION_REASONS.has(approval.invalidationReason))
  ) {
    return { valid: false, reason: 'INVALID_APPROVAL_RECORD' };
  }

  if (approval.decisionType !== 'APPROVE_IRRIGATION') {
    return { valid: false, reason: 'NOT_AN_IRRIGATION_APPROVAL' };
  }

  if (approval.invalidationReason !== null) {
    return { valid: false, reason: approval.invalidationReason };
  }

  if (
    (params.requireActualIrrigationPurpose ?? true) &&
    approval.approvalPurpose !== 'ACTUAL_IRRIGATION'
  ) {
    return { valid: false, reason: 'SIMULATED_APPROVAL_ONLY' };
  }

  if (
    params.currentFarmId !== undefined &&
    approval.farmId !== params.currentFarmId
  ) {
    return { valid: false, reason: 'FARM_MISMATCH' };
  }

  if (
    params.currentFieldId !== undefined &&
    approval.fieldId !== params.currentFieldId
  ) {
    return { valid: false, reason: 'FIELD_MISMATCH' };
  }

  if (approval.recommendationId !== params.currentRecommendationId) {
    return { valid: false, reason: 'RECOMMENDATION_SUPERSEDED' };
  }

  if (
    !SHA256_HEX_REGEX.test(approval.inputSnapshotHash) ||
    typeof params.currentSnapshotHash !== 'string' ||
    !SHA256_HEX_REGEX.test(params.currentSnapshotHash)
  ) {
    return { valid: false, reason: 'INVALID_SNAPSHOT_HASH' };
  }

  if (approval.inputSnapshotHash !== params.currentSnapshotHash) {
    return { valid: false, reason: 'INPUT_SNAPSHOT_CHANGED' };
  }

  const nowMs = parseStrictUtcMs(params.nowUtc);
  const decidedMs = parseStrictUtcMs(approval.decidedAtUtc);
  if (nowMs === null || decidedMs === null) {
    return { valid: false, reason: 'INVALID_TIMESTAMP' };
  }
  if (decidedMs > nowMs) {
    return { valid: false, reason: 'FUTURE_DECISION_TIMESTAMP' };
  }
  if (approval.validUntilUtc !== null) {
    if (typeof approval.validUntilUtc !== 'string') {
      return { valid: false, reason: 'INVALID_TIMESTAMP' };
    }
    const validUntilMs = parseStrictUtcMs(approval.validUntilUtc);
    if (validUntilMs === null || validUntilMs <= decidedMs) {
      return { valid: false, reason: 'INVALID_TIMESTAMP' };
    }
    if (nowMs > validUntilMs) {
      return { valid: false, reason: 'EXPIRED' };
    }
  }
  return { valid: true, reason: null };
}

/**
 * Returns the list of top-level keys whose normalized canonical values differ
 * between two DecisionInputSnapshot objects.
 */
export function diffDecisionInputSnapshots(
  a: DecisionInputSnapshot,
  b: DecisionInputSnapshot
): Array<keyof DecisionInputSnapshot> {
  const normA = normalizeDecisionInputSnapshot(a);
  const normB = normalizeDecisionInputSnapshot(b);
  const changed: Array<keyof DecisionInputSnapshot> = [];
  for (const key of Object.keys(normA) as Array<keyof DecisionInputSnapshot>) {
    if (canonicalizeJson(normA[key]) !== canonicalizeJson(normB[key])) {
      changed.push(key);
    }
  }
  return changed;
}
