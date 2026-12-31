/**
 * ARVUM Phase 1B-1 — Pure FAO-56 Equation 21 Extraterrestrial Radiation (Ra) Helper
 *
 * Computes daily extraterrestrial radiation Ra (MJ m^-2 day^-1) strictly as an
 * astronomical function of latitude and local Day-of-Year (DOY) derived from an
 * explicit strict UTC timestamp and farm IANA timezone.
 *
 * SAFETY INVARIANTS:
 * - Strictly separate from measured/estimated incoming solar radiation (Rs).
 * - Never accepts Rs as an input and never falls back to a hardcoded proxy (e.g. 32).
 * - Returns explicit failure / null when inputs are missing or invalid.
 * - Pure TypeScript, zero network I/O, zero external dependencies.
 */

import { parseStrictUtcMs } from '../contracts';

/** Solar constant Gsc (MJ m^-2 min^-1) — FAO-56 Equation 21. */
export const FAO56_SOLAR_CONSTANT_MJ_M2_MIN = 0.082 as const;

export interface ExtraterrestrialRadiationInput {
  /** Latitude in decimal degrees, strictly within [-90, 90]. */
  latitudeDeg: number;
  /** Explicit strict UTC ISO-8601 timestamp (YYYY-MM-DDTHH:mm:ss.sssZ). */
  utcTimestamp: string;
  /** Valid IANA timezone identifier (e.g. 'Asia/Kolkata', 'Asia/Karachi'). */
  timezone: string;
}

export interface LocalCalendarDateInfo {
  year: number;
  month: number;
  day: number;
  dayOfYear: number;
  isLeapYear: boolean;
  localDateIso: string;
}

export type ExtraterrestrialRadiationResult =
  | {
      ok: true;
      raMJm2Day: number;
      localDate: LocalCalendarDateInfo;
      formula: 'FAO56_EQ21';
    }
  | {
      ok: false;
      reasonCode:
        | 'INVALID_LATITUDE'
        | 'INVALID_TIMESTAMP'
        | 'INVALID_TIMEZONE'
        | 'DATE_RESOLUTION_FAILED'
        | 'NON_FINITE_RESULT';
      message: string;
    };

function isGregorianLeapYear(year: number): boolean {
  return (year % 4 === 0 && year % 100 !== 0) || year % 400 === 0;
}

/**
 * Resolves the farm's local Gregorian calendar date and Day-of-Year (1..366)
 * from an explicit strict UTC ISO-8601 instant and IANA timezone.
 */
export function resolveLocalDayOfYear(
  utcTimestamp: string,
  timezone: string
):
  | { ok: true; localDate: LocalCalendarDateInfo }
  | {
      ok: false;
      reasonCode: 'INVALID_TIMESTAMP' | 'INVALID_TIMEZONE' | 'DATE_RESOLUTION_FAILED';
      message: string;
    } {
  const epochMs = parseStrictUtcMs(utcTimestamp);
  if (epochMs === null) {
    return {
      ok: false,
      reasonCode: 'INVALID_TIMESTAMP',
      message: `utcTimestamp must be strict UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ), got "${String(utcTimestamp)}".`,
    };
  }

  if (typeof timezone !== 'string' || timezone.trim().length === 0) {
    return {
      ok: false,
      reasonCode: 'INVALID_TIMEZONE',
      message: 'timezone must be a non-empty IANA timezone identifier.',
    };
  }

  let formatter: Intl.DateTimeFormat;
  try {
    formatter = new Intl.DateTimeFormat('en-CA', {
      timeZone: timezone,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      calendar: 'gregory',
    });
  } catch {
    return {
      ok: false,
      reasonCode: 'INVALID_TIMEZONE',
      message: `Invalid IANA timezone identifier: "${timezone}".`,
    };
  }

  const parts = formatter.formatToParts(new Date(epochMs));
  const yearStr = parts.find((p) => p.type === 'year')?.value;
  const monthStr = parts.find((p) => p.type === 'month')?.value;
  const dayStr = parts.find((p) => p.type === 'day')?.value;

  const year = yearStr ? Number.parseInt(yearStr, 10) : Number.NaN;
  const month = monthStr ? Number.parseInt(monthStr, 10) : Number.NaN;
  const day = dayStr ? Number.parseInt(dayStr, 10) : Number.NaN;

  if (
    !Number.isInteger(year) ||
    !Number.isInteger(month) ||
    month < 1 ||
    month > 12 ||
    !Number.isInteger(day) ||
    day < 1 ||
    day > 31
  ) {
    return {
      ok: false,
      reasonCode: 'DATE_RESOLUTION_FAILED',
      message: `Could not resolve local Gregorian calendar date for "${utcTimestamp}" in "${timezone}".`,
    };
  }

  const utcLocalMidnight = Date.UTC(year, month - 1, day);
  const utcYearStart = Date.UTC(year, 0, 1);
  const dayOfYear = Math.floor((utcLocalMidnight - utcYearStart) / 86_400_000) + 1;
  const isLeapYear = isGregorianLeapYear(year);
  const maxDoy = isLeapYear ? 366 : 365;

  if (!Number.isInteger(dayOfYear) || dayOfYear < 1 || dayOfYear > maxDoy) {
    return {
      ok: false,
      reasonCode: 'DATE_RESOLUTION_FAILED',
      message: `Resolved dayOfYear (${dayOfYear}) out of valid range 1..${maxDoy} for year ${year}.`,
    };
  }

  const localDateIso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;

  return {
    ok: true,
    localDate: {
      year,
      month,
      day,
      dayOfYear,
      isLeapYear,
      localDateIso,
    },
  };
}

/**
 * Computes daily FAO-56 Equation 21 extraterrestrial radiation (Ra, MJ m^-2 day^-1)
 * with detailed result diagnostics.
 *
 * Equations implemented (Allen et al., 1998, FAO-56 Chapter 3):
 * - Eq. 22: phi = (pi / 180) * latitudeDeg
 * - Eq. 23: dr = 1 + 0.033 * cos((2 * pi / 365) * J)
 * - Eq. 24: delta = 0.409 * sin((2 * pi / 365) * J - 1.39)
 * - Eq. 25: omegaS = arccos(-tan(phi) * tan(delta)) with polar clamping to [0, pi]
 * - Eq. 21: Ra = (24 * 60 / pi) * Gsc * dr * (omegaS * sin(phi) * sin(delta) + cos(phi) * cos(delta) * sin(omegaS))
 */
export function computeExtraterrestrialRadiationResult(
  input: ExtraterrestrialRadiationInput
): ExtraterrestrialRadiationResult {
  if (
    typeof input.latitudeDeg !== 'number' ||
    !Number.isFinite(input.latitudeDeg) ||
    input.latitudeDeg < -90 ||
    input.latitudeDeg > 90
  ) {
    return {
      ok: false,
      reasonCode: 'INVALID_LATITUDE',
      message: `latitudeDeg must be a finite number in [-90, 90], got ${String(input.latitudeDeg)}.`,
    };
  }

  const dateResult = resolveLocalDayOfYear(input.utcTimestamp, input.timezone);
  if (!dateResult.ok) {
    return dateResult;
  }

  const { localDate } = dateResult;
  const j = localDate.dayOfYear;

  const phi = (Math.PI / 180) * input.latitudeDeg;
  const dr = 1 + 0.033 * Math.cos(((2 * Math.PI) / 365) * j);
  const delta = 0.409 * Math.sin(((2 * Math.PI) / 365) * j - 1.39);

  // Explicit polar guard to avoid Infinity * 0 = NaN at +/-90 degrees.
  let omegaS: number;
  if (Math.abs(input.latitudeDeg) === 90) {
    const hemisphereSign = input.latitudeDeg > 0 ? 1 : -1;
    const product = hemisphereSign * delta;
    omegaS = product > 0 ? Math.PI : product < 0 ? 0 : Math.PI / 2;
  } else {
    const cosOmegaS = -Math.tan(phi) * Math.tan(delta);
    if (cosOmegaS <= -1) {
      omegaS = Math.PI;
    } else if (cosOmegaS >= 1) {
      omegaS = 0;
    } else {
      omegaS = Math.acos(cosOmegaS);
    }
  }

  const sinTerm = omegaS * Math.sin(phi) * Math.sin(delta);
  const cosTerm = Math.cos(phi) * Math.cos(delta) * Math.sin(omegaS);
  const rawRa =
    ((24 * 60) / Math.PI) *
    FAO56_SOLAR_CONSTANT_MJ_M2_MIN *
    dr *
    (sinTerm + cosTerm);

  if (!Number.isFinite(rawRa)) {
    return {
      ok: false,
      reasonCode: 'NON_FINITE_RESULT',
      message: 'Computed extraterrestrial radiation Ra is not finite.',
    };
  }

  // Guard tiny negative floating-point artifacts during polar night.
  const raMJm2Day = rawRa < 0 && rawRa > -1e-9 ? 0 : Math.max(0, rawRa);

  return {
    ok: true,
    raMJm2Day,
    localDate,
    formula: 'FAO56_EQ21',
  };
}

/**
 * Convenience helper returning Ra in MJ m^-2 day^-1, or null when any input
 * is invalid (fail-closed — never returns a hardcoded fallback).
 */
export function computeExtraterrestrialRadiationMJm2Day(
  input: ExtraterrestrialRadiationInput
): number | null {
  const result = computeExtraterrestrialRadiationResult(input);
  return result.ok ? result.raMJm2Day : null;
}
