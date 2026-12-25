import { STORAGE_KEY } from '../data/simulationData';
import type { FarmProfile } from '../types/arvum';

export interface ReadOnlyStorage {
  getItem(key: string): string | null;
}

export interface FarmDetectionResult {
  hasActiveFarm: boolean;
  farm: FarmProfile | null;
  storageKey: typeof STORAGE_KEY | null;
}

function isPlainObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.trim().length > 0;
}

/** Validate the real FarmProfile schema stored inside arvum_v2_state. */
export function isValidFarmProfile(value: unknown): value is FarmProfile {
  if (!isPlainObject(value)) return false;
  if (!isNonEmptyString(value.name)) return false;
  if (!isNonEmptyString(value.country)) return false;
  if (!isNonEmptyString(value.state)) return false;
  if (!isNonEmptyString(value.district)) return false;
  if (!isNonEmptyString(value.village)) return false;
  // Coordinates are optional in FarmOnboarding ('GPS / Coordinates (optional)')
  // and FarmSettings, which both persist `coordinates.trim()` as '' when blank.
  // Require a string to match FarmProfile, but allow an empty string.
  if (typeof value.coordinates !== 'string') return false;
  if (
    typeof value.totalAreaValue !== 'number' ||
    !Number.isFinite(value.totalAreaValue) ||
    value.totalAreaValue <= 0
  ) {
    return false;
  }
  if (value.totalAreaUnit !== 'Hectares' && value.totalAreaUnit !== 'Acres') {
    return false;
  }
  if (!isNonEmptyString(value.updatedAt)) return false;
  return true;
}

/**
 * Strictly read-only active farm detection against the verified Stage 5A key
 * (`arvum_v2_state`). Performs no writes, no migrations, and validates the
 * stored schema rather than merely checking key presence.
 */
export function detectActiveFarm(
  storage?: ReadOnlyStorage | null
): FarmDetectionResult {
  const source: ReadOnlyStorage | null =
    storage !== undefined
      ? storage
      : typeof window !== 'undefined'
      ? (() => {
          try {
            return window.localStorage;
          } catch {
            return null;
          }
        })()
      : null;

  if (!source) {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  let raw: string | null = null;
  try {
    raw = source.getItem(STORAGE_KEY);
  } catch {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  if (!raw || !raw.trim()) {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  if (!isPlainObject(parsed)) {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  // Validate real ArvumStoreState shape (`fields` must be an array when present).
  if (!Array.isArray(parsed.fields)) {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  if (!isValidFarmProfile(parsed.farm)) {
    return { hasActiveFarm: false, farm: null, storageKey: null };
  }

  return {
    hasActiveFarm: true,
    farm: parsed.farm,
    storageKey: STORAGE_KEY,
  };
}
