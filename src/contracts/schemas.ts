/**
 * ARVUM Phase 1A — Four-Layer Strict Zod Validation Schemas
 *
 * Layer 1: Client Input Schemas (strict — reject unknown/forbidden server fields)
 * Layer 2: Server Command Schemas (combine client input + server-derived context & approved permission policy)
 * Layer 3: Persisted Domain Entity Schemas (full canonical shapes + cross-field invariants)
 * Layer 4: API Response Projection Schemas (omit sensitive internal fields)
 *
 * NOTE: Defining these validation contracts does NOT create a functioning
 * authentication or authorization backend. Server-side enforcement belongs
 * to future application services.
 *
 * NOTE: Does NOT hardcode unverified hardware ADC fault bounds (50/4050) or
 * lock unverified MAD clamps (10-80%) as scientific invariants.
 */

import { z } from 'zod';
import {
  AGE_TIMESTAMP_TOLERANCE_SECONDS,
  checkOriginCollectionValidationCompatibility,
  checkProvenanceInvariants,
  isNumericallyValidRawAdc,
} from './provenance';
import {
  type DecisionInputSnapshot,
  SUPPORTED_NORMALIZATION_POLICY_VERSIONS,
  SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS,
  computeSnapshotHash,
  isStrictUtcIsoTimestamp,
  parseStrictUtcMs,
} from './snapshot';

// --- Reusable Primitives ---

export const NonEmptyStringSchema = z.string().trim().min(1);
export const Sha256HexSchema = z
  .string()
  .regex(/^[0-9a-f]{64}$/, 'Must be a 64-character lowercase SHA-256 hex digest.');

export const UtcIsoTimestampSchema = z
  .string()
  .refine(
    isStrictUtcIsoTimestamp,
    'Timestamp must be strict UTC ISO-8601 (YYYY-MM-DDTHH:mm:ss.sssZ).'
  );

export const IanaTimezoneSchema = NonEmptyStringSchema.refine((value) => {
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: value });
    return true;
  } catch {
    return false;
  }
}, 'Must be a valid IANA timezone identifier (e.g. "Asia/Kolkata").');

export const ClockTimeHHMMSchema = z
  .string()
  .regex(
    /^(?:[01]\d|2[0-3]):[0-5]\d$/,
    'Time must be valid 24-hour HH:MM (00:00..23:59).'
  );

export const DataOriginSchema = z.enum(['REAL', 'SIMULATED', 'DEMO', 'UNKNOWN']);
export const CollectionMethodSchema = z.enum([
  'LIVE_SENSOR',
  'MANUAL_ENTRY_VISUAL',
  'MANUAL_ENTRY_HANDHELD_METER',
  'IMPORTED',
  'DERIVED',
  'UNKNOWN',
]);
export const ValidationStateSchema = z.enum([
  'VALIDATED',
  'UNVALIDATED',
  'PENDING_VALIDATION',
  'REJECTED',
]);
export const CalibrationOrientationSchema = z.enum([
  'DRY_GT_WET',
  'WET_GT_DRY',
  'UNKNOWN',
]);
export const CalibrationReferenceSourceSchema = z.enum([
  'FIELD_TWO_POINT',
  'LAB_BENCH',
  'DEFAULT_PLACEHOLDER',
  'NONE',
]);
export const ApplicableCalibrationStatusSchema = z.enum([
  'CALIBRATED',
  'CALIBRATION_IN_PROGRESS',
  'UNCALIBRATED',
  'UNKNOWN',
  'DEMO_REFERENCE',
]);
export const FreshnessStateSchema = z.enum(['FRESH', 'STALE', 'UNKNOWN']);
export const TimezoneCertaintySchema = z.enum([
  'UTC_EXACT',
  'LOCAL_OFFSET_KNOWN',
  'LOCAL_AMBIGUOUS',
  'MISSING',
]);
export const FaultCodeSchema = z.enum([
  'ADC_OUT_OF_RANGE',
  'DISCONNECTED_WIRE',
  'PROBE_SHORT',
  'HARDWARE_TIMEOUT',
  'CRC_OR_PARSE_ERROR',
  'IMPLAUSIBLE_MOISTURE',
  'NON_FINITE_VALUE',
  'LEGACY_UNVERIFIED',
]);
export const MeasurementAvailabilitySchema = z.enum([
  'PRESENT',
  'MISSING',
  'READ_FAILED',
  'OFFLINE',
]);
export const RecommendationStatusSchema = z.enum(['IRRIGATE', 'WAIT', 'REVIEW']);
export const OperatingModeSchema = z.enum([
  'ADVISORY',
  'FARMER_APPROVED',
  'AUTOMATIC',
]);
export const FarmRoleSchema = z.enum([
  'OWNER',
  'MANAGER',
  'AGRONOMIST',
  'VIEWER',
]);
export const MembershipStatusSchema = z.enum(['ACTIVE', 'INVITED', 'REVOKED']);
export const ActorKindSchema = z.enum(['HUMAN', 'AI_ADVISOR', 'SYSTEM']);
export const ApprovalPurposeSchema = z.enum([
  'ACTUAL_IRRIGATION',
  'SIMULATED_DEMO',
]);
export const DelegatablePermissionSchema = z.enum([
  'APPROVE_IRRIGATION',
  'OVERRIDE_WAIT',
  'DISMISS',
]);
export const AreaUnitSchema = z.enum(['Hectares', 'Acres']);
export const GrowthStageSchema = z.enum([
  'Initial',
  'Vegetative',
  'Flowering/Fruit Set',
  'Ripening',
]);
export const IrrigationMethodSchema = z.enum(['Drip', 'Sprinkler', 'Surface']);
export const VarietyMatchStatusSchema = z.enum([
  'EXACT',
  'GENERIC_FALLBACK',
  'CUSTOM_UNMATCHED',
]);
export const RainfallWindowKindSchema = z.enum([
  'OBSERVED_TRAILING_24H',
  'OBSERVED_TRAILING_72H',
  'FORECAST_NEXT_24H',
  'FORECAST_NEXT_48H',
  'HISTORICAL_DAILY',
]);
export const RainfallSourceMethodSchema = z.enum([
  'GAUGE',
  'GRIDDED_MODEL',
  'SIMULATED_PRESET',
  'MISSING',
]);
export const EtoMethodSchema = z.enum([
  'HARGREAVES_SAMANI',
  'FAO56_PENMAN_MONTEITH',
  'ARVUM_PROTOTYPE_HEURISTIC',
  'NONE',
]);
export const ApprovalDecisionTypeSchema = z.enum([
  'APPROVE_IRRIGATION',
  'DISMISS',
  'OVERRIDE_WAIT',
]);

// --- Six-Dimensional Provenance ---

export const SensorCalibrationStateSchema = z.discriminatedUnion(
  'applicability',
  [
    z.object({ applicability: z.literal('NOT_APPLICABLE') }).strict(),
    z
      .object({
        applicability: z.literal('APPLICABLE'),
        calibrationId: NonEmptyStringSchema.nullable(),
        status: ApplicableCalibrationStatusSchema,
        orientation: CalibrationOrientationSchema,
        referenceSource: CalibrationReferenceSourceSchema,
      })
      .strict(),
  ]
);

export const FreshnessInfoSchema = z
  .object({
    state: FreshnessStateSchema,
    observedAtUtc: UtcIsoTimestampSchema.nullable(),
    evaluatedAtUtc: UtcIsoTimestampSchema.nullable(),
    ageSeconds: z.number().finite().min(0).nullable(),
    maxAgeSeconds: z.number().finite().min(0).nullable(),
    timezoneCertainty: TimezoneCertaintySchema,
  })
  .strict();

export const DiagnosticConditionSchema = z
  .object({
    availability: MeasurementAvailabilitySchema,
    faults: z.array(FaultCodeSchema),
    detail: z.string().nullable(),
    hardwareFaultRuleId: NonEmptyStringSchema.nullable(),
  })
  .strict();

export const SourceInputRefSchema = z
  .object({
    entityType: z.enum([
      'SENSOR_READING',
      'WEATHER_SNAPSHOT',
      'SENSOR_CALIBRATION',
      'BENCHMARK',
    ]),
    entityId: NonEmptyStringSchema,
  })
  .strict();

export const MeasurementProvenanceSchema = z
  .object({
    origin: DataOriginSchema,
    collectionMethod: CollectionMethodSchema,
    validationState: ValidationStateSchema,
    sensorCalibration: SensorCalibrationStateSchema,
    freshness: FreshnessInfoSchema,
    diagnostics: DiagnosticConditionSchema,
    sourceInputs: z.array(SourceInputRefSchema),
  })
  .strict();

// --- Numeric Domain Primitives (Zero vs Missing vs Invalid) ---

/** Area must be strictly positive (zero-area land is meaningless). */
export const PositiveAreaSchema = z.number().finite().gt(0);

/** Moisture VWC %: 0 is numerically valid; missing is null. */
export const MoisturePctSchema = z.number().finite().min(0).max(100).nullable();

/** Generic raw ADC: 0 is valid non-negative integer; hardware faults separate. */
export const GenericRawAdcSchema = z.number().int().min(0).nullable();

/** Soil pH: chemically 0..14; strictly diagnostic. */
export const SoilPhSchema = z.number().finite().min(0).max(14).nullable();

/** Rainfall mm: 0 is physically meaningful dry period; missing is null. */
export const RainfallMmSchema = z.number().finite().min(0).nullable();

/** Humidity %: 0..100 mathematically valid; missing is null. */
export const HumidityPctSchema = z.number().finite().min(0).max(100).nullable();

/** Wind speed km/h: 0 is calm; missing is null. */
export const WindSpeedKmhSchema = z.number().finite().min(0).nullable();

/** Radiation MJ/m2/day: 0 is physically valid (e.g., zero flux); missing is null. */
export const RadiationMJm2DaySchema = z.number().finite().min(0).nullable();

/**
 * Provisional MAD % schema — intentionally avoids locking the unverified
 * 10-80% UI clamp as a scientific invariant.
 */
export const ProvisionalMadPctSchema = z.number().finite().gt(0).lte(100);

// --- Shared Calibration Orientation Helper ---

function validateCalibrationOrientationAndRange(
  cal: {
    orientation: 'DRY_GT_WET' | 'WET_GT_DRY' | 'UNKNOWN';
    adcResolutionBits: number | null;
    dryAdcRef: number | null;
    wetAdcRef: number | null;
  },
  ctx: z.RefinementCtx
): void {
  if (!isNumericallyValidRawAdc(cal.dryAdcRef, cal.adcResolutionBits)) {
    ctx.addIssue({
      code: 'custom',
      path: ['dryAdcRef'],
      message: 'dryAdcRef exceeds configured adcResolutionBits range.',
    });
  }
  if (!isNumericallyValidRawAdc(cal.wetAdcRef, cal.adcResolutionBits)) {
    ctx.addIssue({
      code: 'custom',
      path: ['wetAdcRef'],
      message: 'wetAdcRef exceeds configured adcResolutionBits range.',
    });
  }
  if (cal.dryAdcRef !== null && cal.wetAdcRef !== null) {
    if (cal.dryAdcRef === cal.wetAdcRef) {
      ctx.addIssue({
        code: 'custom',
        path: ['wetAdcRef'],
        message: 'dryAdcRef and wetAdcRef must be distinct values.',
      });
    } else if (cal.orientation === 'DRY_GT_WET' && cal.dryAdcRef <= cal.wetAdcRef) {
      ctx.addIssue({
        code: 'custom',
        path: ['orientation'],
        message: 'DRY_GT_WET orientation requires dryAdcRef > wetAdcRef.',
      });
    } else if (cal.orientation === 'WET_GT_DRY' && cal.wetAdcRef <= cal.dryAdcRef) {
      ctx.addIssue({
        code: 'custom',
        path: ['orientation'],
        message: 'WET_GT_DRY orientation requires wetAdcRef > dryAdcRef.',
      });
    }
  }
}

// --- Layer 1: Strict Client Input Schemas (REJECT forbidden server fields) ---

export const GeoCoordinatesSchema = z
  .object({
    lat: z.number().finite().min(-90).max(90),
    lon: z.number().finite().min(-180).max(180),
  })
  .strict();

export const ClientFarmCreateInputSchema = z
  .object({
    name: NonEmptyStringSchema,
    country: NonEmptyStringSchema,
    state: NonEmptyStringSchema,
    district: NonEmptyStringSchema,
    village: NonEmptyStringSchema,
    coordinates: GeoCoordinatesSchema.nullable(),
    timezone: IanaTimezoneSchema,
    totalAreaValue: PositiveAreaSchema,
    totalAreaUnit: AreaUnitSchema,
  })
  .strict();

export const ClientMadConfigInputSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('PROFILE_DEFAULT'),
      valuePct: z.null(),
      overrideReason: z.null(),
    })
    .strict(),
  z
    .object({
      mode: z.literal('FARMER_OVERRIDE'),
      valuePct: ProvisionalMadPctSchema,
      overrideReason: NonEmptyStringSchema,
    })
    .strict(),
]);

export const ClientFieldCreateInputSchema = z
  .object({
    name: NonEmptyStringSchema,
    areaValue: PositiveAreaSchema,
    areaUnit: AreaUnitSchema,
    cropProfileId: NonEmptyStringSchema,
    soilProfileId: NonEmptyStringSchema,
    benchmarkVersion: NonEmptyStringSchema,
    varietyInput: z.string().trim(),
    growthStage: GrowthStageSchema,
    irrigationMethod: IrrigationMethodSchema,
    madConfig: ClientMadConfigInputSchema,
    soilPh: SoilPhSchema,
    drainageNotes: z.string(),
    organicMatterNotes: z.string(),
    /** Display note only — never a device identity. */
    pinLabel: z.string().trim().min(1).nullable(),
  })
  .strict();

export const ClientManualReadingInputSchema = z
  .object({
    fieldId: NonEmptyStringSchema,
    collectionMethod: z.enum([
      'MANUAL_ENTRY_VISUAL',
      'MANUAL_ENTRY_HANDHELD_METER',
    ]),
    moisturePct: z.number().finite().min(0).max(100),
    observedAtUtc: UtcIsoTimestampSchema,
    methodNote: z.string().trim().nullable(),
  })
  .strict();

export const ClientCalibrationCreateInputSchema = z
  .object({
    fieldId: NonEmptyStringSchema,
    orientation: CalibrationOrientationSchema,
    adcResolutionBits: z.number().int().min(1).max(32).nullable(),
    dryAdcRef: GenericRawAdcSchema,
    wetAdcRef: GenericRawAdcSchema,
    method: z.enum(['TWO_POINT_AIR_WATER', 'FIELD_GRAVIMETRIC']),
    notes: z.string().nullable(),
  })
  .strict()
  .superRefine(validateCalibrationOrientationAndRange);

export const ClientApprovalInputSchema = z
  .object({
    recommendationId: NonEmptyStringSchema,
    expectedSnapshotHash: Sha256HexSchema,
    decisionType: ApprovalDecisionTypeSchema,
    approvalPurpose: ApprovalPurposeSchema,
    reason: z.string().trim().nullable(),
  })
  .strict()
  .superRefine((val, ctx) => {
    if (
      (val.decisionType === 'DISMISS' ||
        val.decisionType === 'OVERRIDE_WAIT') &&
      (!val.reason || val.reason.trim().length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `reason is mandatory for decisionType=${val.decisionType}.`,
      });
    }
  });

// --- Layer 3 early: ApprovalDelegationSchema (reused by Layer 2 command check) ---

export const ApprovalDelegationSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    granteeUserId: NonEmptyStringSchema,
    grantedByUserId: NonEmptyStringSchema,
    grantedByRole: z.enum(['OWNER', 'MANAGER']),
    fieldIds: z.array(NonEmptyStringSchema).min(1),
    permissions: z.array(DelegatablePermissionSchema).min(1),
    reason: NonEmptyStringSchema,
    grantedAtUtc: UtcIsoTimestampSchema,
    expiresAtUtc: UtcIsoTimestampSchema,
    revokedAtUtc: UtcIsoTimestampSchema.nullable(),
    revokedByUserId: NonEmptyStringSchema.nullable(),
    revokedReason: NonEmptyStringSchema.nullable(),
  })
  .strict()
  .superRefine((del, ctx) => {
    const grantedMs = parseStrictUtcMs(del.grantedAtUtc);
    const expiresMs = parseStrictUtcMs(del.expiresAtUtc);
    if (grantedMs === null || expiresMs === null || expiresMs <= grantedMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiresAtUtc'],
        message: 'expiresAtUtc must be strictly after grantedAtUtc.',
      });
    }
    const isRevoked = del.revokedAtUtc !== null;
    if (
      isRevoked !== (del.revokedByUserId !== null) ||
      isRevoked !== (del.revokedReason !== null)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['revokedByUserId'],
        message:
          'revokedAtUtc, revokedByUserId, and revokedReason must all be set or all be null.',
      });
    }
    if (del.revokedAtUtc !== null && grantedMs !== null) {
      const revokedMs = parseStrictUtcMs(del.revokedAtUtc);
      if (revokedMs === null || revokedMs < grantedMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['revokedAtUtc'],
          message: 'revokedAtUtc must be >= grantedAtUtc.',
        });
      }
    }
    if (del.granteeUserId === del.grantedByUserId) {
      ctx.addIssue({
        code: 'custom',
        path: ['granteeUserId'],
        message: 'Self-delegation is forbidden.',
      });
    }
    if (new Set(del.fieldIds).size !== del.fieldIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['fieldIds'],
        message: 'fieldIds must not contain duplicates.',
      });
    }
    if (new Set(del.permissions).size !== del.permissions.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: 'permissions must not contain duplicates.',
      });
    }
  });

// --- Layer 2: Server Command Schemas (Approved Permission Contract) ---

export const ServerActorContextSchema = z
  .object({
    actorUserId: NonEmptyStringSchema,
    actorKind: ActorKindSchema,
    farmId: NonEmptyStringSchema,
    membershipRole: FarmRoleSchema,
    membershipStatus: MembershipStatusSchema,
    serverReceivedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const GrantApprovalDelegationCommandSchema = z
  .object({
    actor: ServerActorContextSchema,
    granteeUserId: NonEmptyStringSchema,
    granteeRole: FarmRoleSchema,
    fieldIds: z.array(NonEmptyStringSchema).min(1),
    permissions: z.array(DelegatablePermissionSchema).min(1),
    reason: NonEmptyStringSchema,
    expiresAtUtc: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((cmd, ctx) => {
    if (cmd.actor.actorKind !== 'HUMAN') {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'actorKind'],
        message: `${cmd.actor.actorKind} actors cannot grant approval delegations.`,
      });
    }
    if (cmd.actor.membershipStatus !== 'ACTIVE') {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'membershipStatus'],
        message: `Membership status ${cmd.actor.membershipStatus} cannot grant approval delegations.`,
      });
    }
    if (
      cmd.actor.membershipRole !== 'OWNER' &&
      cmd.actor.membershipRole !== 'MANAGER'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'membershipRole'],
        message: `Role ${cmd.actor.membershipRole} lacks authority to delegate approvals.`,
      });
    }
    if (cmd.granteeRole !== 'AGRONOMIST') {
      ctx.addIssue({
        code: 'custom',
        path: ['granteeRole'],
        message: 'Approval delegations apply exclusively to AGRONOMIST memberships.',
      });
    }
    if (cmd.granteeUserId === cmd.actor.actorUserId) {
      ctx.addIssue({
        code: 'custom',
        path: ['granteeUserId'],
        message: 'Self-delegation is forbidden.',
      });
    }
    const nowMs = parseStrictUtcMs(cmd.actor.serverReceivedAtUtc);
    const expMs = parseStrictUtcMs(cmd.expiresAtUtc);
    if (nowMs === null || expMs === null || expMs <= nowMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['expiresAtUtc'],
        message: 'Delegation expiresAtUtc must be strictly in the future.',
      });
    }
    if (new Set(cmd.fieldIds).size !== cmd.fieldIds.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['fieldIds'],
        message: 'fieldIds must not contain duplicates.',
      });
    }
    if (new Set(cmd.permissions).size !== cmd.permissions.length) {
      ctx.addIssue({
        code: 'custom',
        path: ['permissions'],
        message: 'permissions must not contain duplicates.',
      });
    }
  });

export const RecordApprovalCommandSchema = z
  .object({
    actor: ServerActorContextSchema,
    fieldId: NonEmptyStringSchema,
    payload: ClientApprovalInputSchema,
    recommendationStatus: RecommendationStatusSchema,
    readingOrigin: DataOriginSchema,
    waitOverrideEnabled: z.boolean(),
    /** Required for AGRONOMIST on APPROVE_IRRIGATION, OVERRIDE_WAIT, and DISMISS; must be null for OWNER/MANAGER. */
    activeDelegation: ApprovalDelegationSchema.nullable(),
  })
  .strict()
  .superRefine((cmd, ctx) => {
    if (cmd.actor.actorKind !== 'HUMAN') {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'actorKind'],
        message: `${cmd.actor.actorKind} actors cannot submit human approvals or overrides.`,
      });
    }
    if (cmd.actor.membershipStatus !== 'ACTIVE') {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'membershipStatus'],
        message: `Membership status ${cmd.actor.membershipStatus} cannot submit decisions; ACTIVE membership required.`,
      });
    }
    if (cmd.actor.membershipRole === 'VIEWER') {
      ctx.addIssue({
        code: 'custom',
        path: ['actor', 'membershipRole'],
        message: 'VIEWER role is strictly view-only and cannot submit decisions.',
      });
    }
    if (
      cmd.payload.decisionType === 'APPROVE_IRRIGATION' &&
      cmd.recommendationStatus !== 'IRRIGATE'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'decisionType'],
        message: `APPROVE_IRRIGATION is strictly forbidden for status=${cmd.recommendationStatus}.`,
      });
    }
    if (
      cmd.payload.decisionType === 'OVERRIDE_WAIT' &&
      cmd.recommendationStatus !== 'WAIT'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'decisionType'],
        message: `OVERRIDE_WAIT applies only to WAIT recommendations, got ${cmd.recommendationStatus}.`,
      });
    }
    if (
      cmd.payload.decisionType === 'DISMISS' &&
      cmd.recommendationStatus === 'WAIT'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'decisionType'],
        message:
          'DISMISS cannot be applied to WAIT recommendations; dismissal must not act as an indirect WAIT override.',
      });
    }
    if (
      cmd.payload.decisionType === 'OVERRIDE_WAIT' &&
      !cmd.waitOverrideEnabled
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['waitOverrideEnabled'],
        message: 'OVERRIDE_WAIT is disabled until product policy approves it.',
      });
    }
    if (cmd.payload.approvalPurpose === 'ACTUAL_IRRIGATION') {
      if (cmd.readingOrigin === 'UNKNOWN') {
        ctx.addIssue({
          code: 'custom',
          path: ['readingOrigin'],
          message: 'UNKNOWN origin data cannot support ACTUAL_IRRIGATION approval.',
        });
      }
      if (cmd.readingOrigin === 'DEMO' || cmd.readingOrigin === 'SIMULATED') {
        ctx.addIssue({
          code: 'custom',
          path: ['payload', 'approvalPurpose'],
          message: `${cmd.readingOrigin} origin data may create SIMULATED_DEMO approval records only, never ACTUAL_IRRIGATION.`,
        });
      }
    }
    if (
      cmd.payload.approvalPurpose === 'SIMULATED_DEMO' &&
      cmd.readingOrigin === 'REAL'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['payload', 'approvalPurpose'],
        message: 'REAL origin readings cannot be recorded as SIMULATED_DEMO approval evidence.',
      });
    }

    // OWNER and MANAGER exercise direct authority and must not supply contradictory delegations
    if (
      (cmd.actor.membershipRole === 'OWNER' ||
        cmd.actor.membershipRole === 'MANAGER') &&
      cmd.activeDelegation !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['activeDelegation'],
        message: `${cmd.actor.membershipRole} acts under direct farm role authority and must supply activeDelegation: null.`,
      });
    }

    // AGRONOMIST delegation check for ALL decision types (APPROVE_IRRIGATION, OVERRIDE_WAIT, DISMISS)
    if (cmd.actor.membershipRole === 'AGRONOMIST') {
      const del = cmd.activeDelegation;
      const nowMs = parseStrictUtcMs(cmd.actor.serverReceivedAtUtc);
      if (del === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['activeDelegation'],
          message: `AGRONOMIST requires explicit scoped ApprovalDelegation for ${cmd.payload.decisionType}.`,
        });
      } else {
        if (del.farmId !== cmd.actor.farmId) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'farmId'],
            message: 'Delegation farmId does not match command farmId.',
          });
        }
        if (del.granteeUserId !== cmd.actor.actorUserId) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'granteeUserId'],
            message: 'Delegation granteeUserId does not match actorUserId.',
          });
        }
        if (!del.fieldIds.includes(cmd.fieldId)) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'fieldIds'],
            message: `Delegation does not cover fieldId=${cmd.fieldId}.`,
          });
        }
        if (!del.permissions.includes(cmd.payload.decisionType)) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'permissions'],
            message: `Delegation does not grant permission ${cmd.payload.decisionType}.`,
          });
        }
        if (del.revokedAtUtc !== null) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'revokedAtUtc'],
            message: 'Delegation has been revoked.',
          });
        }
        const grantedMs = parseStrictUtcMs(del.grantedAtUtc);
        const expiresMs = parseStrictUtcMs(del.expiresAtUtc);
        if (
          nowMs === null ||
          grantedMs === null ||
          expiresMs === null ||
          nowMs < grantedMs ||
          nowMs > expiresMs
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['activeDelegation', 'expiresAtUtc'],
            message: 'Delegation is expired or not yet active at serverReceivedAtUtc.',
          });
        }
      }
    }
  });

// --- Layer 3: Persisted Domain Entity Schemas ---

export const UserSchema = z
  .object({
    id: NonEmptyStringSchema,
    displayName: NonEmptyStringSchema,
    email: z.email().nullable(),
    phone: NonEmptyStringSchema.nullable(),
    createdAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const FarmSchema = z
  .object({
    id: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    country: NonEmptyStringSchema,
    state: NonEmptyStringSchema,
    district: NonEmptyStringSchema,
    village: NonEmptyStringSchema,
    coordinates: GeoCoordinatesSchema.nullable(),
    timezone: IanaTimezoneSchema,
    totalAreaValue: PositiveAreaSchema,
    totalAreaUnit: AreaUnitSchema,
    operatingMode: OperatingModeSchema,
    createdAtUtc: UtcIsoTimestampSchema,
    updatedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const FarmMembershipSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    userId: NonEmptyStringSchema,
    role: FarmRoleSchema,
    status: MembershipStatusSchema,
    createdAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const MadConfigSchema = z.discriminatedUnion('mode', [
  z
    .object({
      mode: z.literal('PROFILE_DEFAULT'),
      valuePct: z.null(),
      overrideReason: z.null(),
      updatedByUserId: NonEmptyStringSchema.nullable(),
      updatedAtUtc: UtcIsoTimestampSchema,
    })
    .strict(),
  z
    .object({
      mode: z.literal('FARMER_OVERRIDE'),
      valuePct: ProvisionalMadPctSchema,
      overrideReason: NonEmptyStringSchema,
      updatedByUserId: NonEmptyStringSchema.nullable(),
      updatedAtUtc: UtcIsoTimestampSchema,
    })
    .strict(),
]);

export const FieldSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    areaValue: PositiveAreaSchema,
    areaUnit: AreaUnitSchema,
    cropProfileId: NonEmptyStringSchema,
    soilProfileId: NonEmptyStringSchema,
    benchmarkVersion: NonEmptyStringSchema,
    varietyInput: z.string(),
    varietyMatchStatus: VarietyMatchStatusSchema,
    growthStage: GrowthStageSchema,
    irrigationMethod: IrrigationMethodSchema,
    madConfig: MadConfigSchema,
    soilPh: SoilPhSchema,
    drainageNotes: z.string(),
    organicMatterNotes: z.string(),
    pinLabel: NonEmptyStringSchema.nullable(),
    createdAtUtc: UtcIsoTimestampSchema,
    updatedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const SensorCalibrationSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    sensorRef: NonEmptyStringSchema.nullable(),
    origin: DataOriginSchema,
    orientation: CalibrationOrientationSchema,
    adcResolutionBits: z.number().int().min(1).max(32).nullable(),
    dryAdcRef: GenericRawAdcSchema,
    wetAdcRef: GenericRawAdcSchema,
    minSafeAdc: GenericRawAdcSchema,
    maxSafeAdc: GenericRawAdcSchema,
    method: z.enum([
      'TWO_POINT_AIR_WATER',
      'FIELD_GRAVIMETRIC',
      'DEMO_PLACEHOLDER',
      'LEGACY_UNVERIFIED',
    ]),
    verifiedByUserId: NonEmptyStringSchema.nullable(),
    effectiveFromUtc: UtcIsoTimestampSchema,
    supersededById: NonEmptyStringSchema.nullable(),
    notes: z.string().nullable(),
  })
  .strict()
  .superRefine((cal, ctx) => {
    validateCalibrationOrientationAndRange(cal, ctx);
    if (!isNumericallyValidRawAdc(cal.minSafeAdc, cal.adcResolutionBits)) {
      ctx.addIssue({
        code: 'custom',
        path: ['minSafeAdc'],
        message: 'minSafeAdc exceeds configured adcResolutionBits range.',
      });
    }
    if (!isNumericallyValidRawAdc(cal.maxSafeAdc, cal.adcResolutionBits)) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxSafeAdc'],
        message: 'maxSafeAdc exceeds configured adcResolutionBits range.',
      });
    }
    if (
      cal.minSafeAdc !== null &&
      cal.maxSafeAdc !== null &&
      cal.minSafeAdc >= cal.maxSafeAdc
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['maxSafeAdc'],
        message: 'maxSafeAdc must be strictly greater than minSafeAdc.',
      });
    }
    if (
      (cal.origin === 'DEMO' || cal.origin === 'SIMULATED') &&
      (cal.method === 'TWO_POINT_AIR_WATER' || cal.method === 'FIELD_GRAVIMETRIC')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['method'],
        message: `${cal.origin} calibration cannot claim real verified method ${cal.method}.`,
      });
    }
    if (cal.origin === 'REAL' && cal.method === 'DEMO_PLACEHOLDER') {
      ctx.addIssue({
        code: 'custom',
        path: ['method'],
        message: 'REAL calibration cannot use DEMO_PLACEHOLDER method.',
      });
    }
    if (
      cal.origin === 'REAL' &&
      (cal.method === 'TWO_POINT_AIR_WATER' || cal.method === 'FIELD_GRAVIMETRIC') &&
      cal.verifiedByUserId === null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['verifiedByUserId'],
        message: 'REAL verified calibration methods require a non-null verifiedByUserId.',
      });
    }
    if (
      cal.origin === 'UNKNOWN' &&
      (cal.method === 'TWO_POINT_AIR_WATER' || cal.method === 'FIELD_GRAVIMETRIC')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['origin'],
        message: 'UNKNOWN origin calibration cannot claim a verified physical calibration method.',
      });
    }
  });

export const SensorReadingSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    calibrationId: NonEmptyStringSchema.nullable(),
    recordedByUserId: NonEmptyStringSchema.nullable(),
    deviceRef: NonEmptyStringSchema.nullable(),
    sensorRef: NonEmptyStringSchema.nullable(),
    moisturePct: MoisturePctSchema,
    rawAdc: GenericRawAdcSchema,
    adcResolutionBits: z.number().int().min(1).max(32).nullable(),
    hardwareFaultRuleId: NonEmptyStringSchema.nullable(),
    provenance: MeasurementProvenanceSchema,
    observedAtUtc: UtcIsoTimestampSchema.nullable(),
    ingestedAtUtc: UtcIsoTimestampSchema,
    legacyTimestampRaw: z.string().nullable(),
    idempotencyKey: NonEmptyStringSchema.nullable(),
  })
  .strict()
  .superRefine((reading, ctx) => {
    if (!isNumericallyValidRawAdc(reading.rawAdc, reading.adcResolutionBits)) {
      ctx.addIssue({
        code: 'custom',
        path: ['rawAdc'],
        message: 'rawAdc exceeds configured adcResolutionBits range.',
      });
    }
    if (
      reading.provenance.collectionMethod === 'LIVE_SENSOR' &&
      reading.provenance.sensorCalibration.applicability !== 'APPLICABLE'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['provenance', 'sensorCalibration', 'applicability'],
        message: 'LIVE_SENSOR readings must have sensorCalibration.applicability=APPLICABLE.',
      });
    }
    if (
      reading.provenance.sensorCalibration.applicability === 'APPLICABLE' &&
      reading.calibrationId !== reading.provenance.sensorCalibration.calibrationId
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['calibrationId'],
        message: 'Top-level calibrationId must match provenance.sensorCalibration.calibrationId.',
      });
    }
    if (
      reading.provenance.sensorCalibration.applicability === 'NOT_APPLICABLE' &&
      reading.calibrationId !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['calibrationId'],
        message: 'calibrationId must be null when sensorCalibration.applicability is NOT_APPLICABLE.',
      });
    }
    if (
      reading.hardwareFaultRuleId !==
      reading.provenance.diagnostics.hardwareFaultRuleId
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['hardwareFaultRuleId'],
        message: 'Top-level hardwareFaultRuleId must match provenance.diagnostics.hardwareFaultRuleId.',
      });
    }
    if (
      reading.provenance.collectionMethod === 'MANUAL_ENTRY_VISUAL' &&
      reading.rawAdc !== null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['rawAdc'],
        message: 'MANUAL_ENTRY_VISUAL readings cannot carry physical rawAdc data.',
      });
    }
    if (reading.observedAtUtc !== reading.provenance.freshness.observedAtUtc) {
      ctx.addIssue({
        code: 'custom',
        path: ['observedAtUtc'],
        message: 'Top-level observedAtUtc must match provenance.freshness.observedAtUtc.',
      });
    }
    const violations = checkProvenanceInvariants({
      provenance: reading.provenance,
      moisturePct: reading.moisturePct,
      rawAdc: reading.rawAdc,
    });
    for (const v of violations) {
      ctx.addIssue({
        code: 'custom',
        path: v.field ? ['provenance', v.field] : ['provenance'],
        message: `${v.code}: ${v.message}`,
      });
    }
  });

export const RainfallWindowSchema = z
  .object({
    window: RainfallWindowKindSchema,
    fromUtc: UtcIsoTimestampSchema,
    toUtc: UtcIsoTimestampSchema,
    totalMm: RainfallMmSchema,
    sourceMethod: RainfallSourceMethodSchema,
  })
  .strict()
  .superRefine((w, ctx) => {
    const fromMs = parseStrictUtcMs(w.fromUtc);
    const toMs = parseStrictUtcMs(w.toUtc);
    if (fromMs === null || toMs === null || toMs < fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['toUtc'],
        message: 'Rainfall window toUtc must be >= fromUtc.',
      });
    }
  });

export const WeatherCacheMetadataSchema = z
  .object({
    fetchedAtUtc: UtcIsoTimestampSchema,
    expiresAtUtc: UtcIsoTimestampSchema.nullable(),
    fromCache: z.boolean(),
    providerRequestId: NonEmptyStringSchema.nullable(),
  })
  .strict();

const OBSERVED_WINDOW_KINDS = new Set([
  'OBSERVED_TRAILING_24H',
  'OBSERVED_TRAILING_72H',
  'HISTORICAL_DAILY',
]);
const FORECAST_WINDOW_KINDS = new Set([
  'FORECAST_NEXT_24H',
  'FORECAST_NEXT_48H',
]);

export const WeatherSnapshotSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    kind: z.enum(['OBSERVATION', 'FORECAST']),
    origin: DataOriginSchema,
    collectionMethod: CollectionMethodSchema,
    validationState: ValidationStateSchema,
    sensorCalibration: z
      .object({ applicability: z.literal('NOT_APPLICABLE') })
      .strict(),
    freshness: FreshnessInfoSchema,
    provider: NonEmptyStringSchema,
    stationOrGridRef: NonEmptyStringSchema.nullable(),
    issuedAtUtc: UtcIsoTimestampSchema.nullable(),
    validFromUtc: UtcIsoTimestampSchema,
    validToUtc: UtcIsoTimestampSchema,
    horizonHours: z.number().finite().min(0).nullable(),
    observedRainfall: z.array(RainfallWindowSchema),
    forecastRainfall: z.array(RainfallWindowSchema),
    tempMeanC: z.number().finite().nullable(),
    tempMinC: z.number().finite().nullable(),
    tempMaxC: z.number().finite().nullable(),
    humidityPct: HumidityPctSchema,
    windSpeedKmh: WindSpeedKmhSchema,
    raMJm2Day: RadiationMJm2DaySchema,
    rsMJm2Day: RadiationMJm2DaySchema,
    etoMethod: EtoMethodSchema,
    cacheMetadata: WeatherCacheMetadataSchema,
  })
  .strict()
  .superRefine((w, ctx) => {
    const fromMs = parseStrictUtcMs(w.validFromUtc);
    const toMs = parseStrictUtcMs(w.validToUtc);
    if (fromMs === null || toMs === null || toMs < fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['validToUtc'],
        message: 'validToUtc must be >= validFromUtc.',
      });
    }
    if (w.kind === 'OBSERVATION' && w.horizonHours !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['horizonHours'],
        message: 'OBSERVATION snapshots must have horizonHours === null.',
      });
    }
    if (w.kind === 'FORECAST' && w.horizonHours === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['horizonHours'],
        message: 'FORECAST snapshots require non-null horizonHours >= 0.',
      });
    }
    if (w.kind === 'OBSERVATION' && w.forecastRainfall.length > 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['forecastRainfall'],
        message: 'OBSERVATION weather snapshots cannot include forecastRainfall windows.',
      });
    }
    for (const compat of checkOriginCollectionValidationCompatibility({
      origin: w.origin,
      collectionMethod: w.collectionMethod,
      validationState: w.validationState,
    })) {
      ctx.addIssue({
        code: 'custom',
        path: [compat.field],
        message: `${compat.code}: ${compat.message}`,
      });
    }
    const obsMs =
      w.freshness.observedAtUtc !== null
        ? parseStrictUtcMs(w.freshness.observedAtUtc)
        : null;
    const evalMs =
      w.freshness.evaluatedAtUtc !== null
        ? parseStrictUtcMs(w.freshness.evaluatedAtUtc)
        : null;
    if (obsMs !== null && evalMs !== null) {
      if (obsMs > evalMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['freshness', 'observedAtUtc'],
          message: 'Weather freshness.observedAtUtc cannot be later than evaluatedAtUtc.',
        });
      } else if (w.freshness.ageSeconds !== null) {
        const expectedAgeSeconds = (evalMs - obsMs) / 1000;
        if (
          Math.abs(w.freshness.ageSeconds - expectedAgeSeconds) >
          AGE_TIMESTAMP_TOLERANCE_SECONDS
        ) {
          ctx.addIssue({
            code: 'custom',
            path: ['freshness', 'ageSeconds'],
            message: `Weather freshness.ageSeconds (${w.freshness.ageSeconds}) disagrees with evaluatedAtUtc - observedAtUtc (${expectedAgeSeconds}s) beyond tolerance (${AGE_TIMESTAMP_TOLERANCE_SECONDS}s).`,
          });
        }
      }
    }
    if (w.freshness.state === 'FRESH') {
      if (w.freshness.observedAtUtc === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['freshness', 'observedAtUtc'],
          message: 'FRESH weather snapshots require non-null freshness.observedAtUtc.',
        });
      }
      if (w.freshness.evaluatedAtUtc === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['freshness', 'evaluatedAtUtc'],
          message: 'FRESH weather snapshots require non-null freshness.evaluatedAtUtc.',
        });
      }
      if (w.freshness.ageSeconds === null) {
        ctx.addIssue({
          code: 'custom',
          path: ['freshness', 'ageSeconds'],
          message: 'FRESH weather snapshots require non-null freshness.ageSeconds.',
        });
      } else if (
        w.freshness.maxAgeSeconds !== null &&
        w.freshness.ageSeconds > w.freshness.maxAgeSeconds
      ) {
        ctx.addIssue({
          code: 'custom',
          path: ['freshness', 'ageSeconds'],
          message: 'FRESH weather snapshots cannot have ageSeconds strictly greater than maxAgeSeconds.',
        });
      }
    }
    w.observedRainfall.forEach((win, i) => {
      if (!OBSERVED_WINDOW_KINDS.has(win.window)) {
        ctx.addIssue({
          code: 'custom',
          path: ['observedRainfall', i, 'window'],
          message: `Window ${win.window} is not valid in observedRainfall.`,
        });
      }
    });
    w.forecastRainfall.forEach((win, i) => {
      if (!FORECAST_WINDOW_KINDS.has(win.window)) {
        ctx.addIssue({
          code: 'custom',
          path: ['forecastRainfall', i, 'window'],
          message: `Window ${win.window} is not valid in forecastRainfall.`,
        });
      }
    });
    if (w.tempMinC !== null && w.tempMaxC !== null && w.tempMinC > w.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMinC'],
        message: 'tempMinC must be <= tempMaxC.',
      });
    }
    if (w.tempMinC !== null && w.tempMeanC !== null && w.tempMeanC < w.tempMinC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be >= tempMinC.',
      });
    }
    if (w.tempMaxC !== null && w.tempMeanC !== null && w.tempMeanC > w.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be <= tempMaxC.',
      });
    }
  });

export const DecisionInputSnapshotSchema = z
  .object({
    snapshotSchemaVersion: NonEmptyStringSchema,
    normalizationPolicyVersion: NonEmptyStringSchema,
    engineVersion: NonEmptyStringSchema,
    benchmarkVersion: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    readingId: NonEmptyStringSchema.nullable(),
    readingObservedAtUtc: UtcIsoTimestampSchema.nullable(),
    moisturePct: MoisturePctSchema,
    availability: MeasurementAvailabilitySchema,
    faults: z.array(FaultCodeSchema),
    hardwareFaultRuleId: NonEmptyStringSchema.nullable(),
    origin: DataOriginSchema,
    collectionMethod: CollectionMethodSchema,
    validationState: ValidationStateSchema,
    sensorCalibrationStatus: z.union([
      ApplicableCalibrationStatusSchema,
      z.literal('NOT_APPLICABLE'),
    ]),
    calibrationId: NonEmptyStringSchema.nullable(),
    calibrationOrientation: z.union([
      CalibrationOrientationSchema,
      z.literal('NOT_APPLICABLE'),
    ]),
    readingFreshnessState: FreshnessStateSchema,
    cropProfileId: NonEmptyStringSchema,
    resolvedCropType: NonEmptyStringSchema,
    resolvedVariety: NonEmptyStringSchema,
    varietyMatchStatus: VarietyMatchStatusSchema,
    growthStage: GrowthStageSchema,
    soilProfileId: NonEmptyStringSchema,
    resolvedSoilType: NonEmptyStringSchema,
    madMode: z.enum(['PROFILE_DEFAULT', 'FARMER_OVERRIDE']),
    madValuePct: ProvisionalMadPctSchema,
    madHasOverrideReason: z.boolean(),
    weatherAvailable: z.boolean(),
    weatherKind: z.enum(['OBSERVATION', 'FORECAST']).nullable(),
    weatherFreshnessState: FreshnessStateSchema,
    activeRainfallWindow: RainfallWindowKindSchema.nullable(),
    rainfallMm: RainfallMmSchema,
    rainfallSourceMethod: RainfallSourceMethodSchema.nullable(),
    tempMeanC: z.number().finite().nullable(),
    tempMinC: z.number().finite().nullable(),
    tempMaxC: z.number().finite().nullable(),
    humidityPct: HumidityPctSchema,
    windSpeedKmh: WindSpeedKmhSchema,
    raMJm2Day: RadiationMJm2DaySchema,
    rsMJm2Day: RadiationMJm2DaySchema,
    etoMethod: EtoMethodSchema,
    missingInputs: z.array(z.string()),
    uncertaintyCodes: z.array(z.string()),
  })
  .strict()
  .superRefine((s, ctx) => {
    if (!SUPPORTED_SNAPSHOT_SCHEMA_VERSIONS.has(s.snapshotSchemaVersion)) {
      ctx.addIssue({
        code: 'custom',
        path: ['snapshotSchemaVersion'],
        message: `Unsupported snapshotSchemaVersion "${s.snapshotSchemaVersion}".`,
      });
    }
    if (!SUPPORTED_NORMALIZATION_POLICY_VERSIONS.has(s.normalizationPolicyVersion)) {
      ctx.addIssue({
        code: 'custom',
        path: ['normalizationPolicyVersion'],
        message: `Unsupported normalizationPolicyVersion "${s.normalizationPolicyVersion}".`,
      });
    }
    if (s.availability !== 'PRESENT' && s.moisturePct !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['moisturePct'],
        message: `availability=${s.availability} must have moisturePct === null.`,
      });
    }
    if (s.availability === 'PRESENT' && s.moisturePct === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['moisturePct'],
        message: 'availability=PRESENT requires a usable non-null moisturePct in DecisionInputSnapshot.',
      });
    }
    if (s.availability === 'READ_FAILED' && s.faults.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['faults'],
        message: 'availability=READ_FAILED requires at least one fault code.',
      });
    }
    if (s.readingFreshnessState === 'FRESH' && s.readingObservedAtUtc === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['readingObservedAtUtc'],
        message: 'readingFreshnessState=FRESH requires non-null readingObservedAtUtc.',
      });
    }
    if (s.hardwareFaultRuleId !== null && s.faults.length === 0) {
      ctx.addIssue({
        code: 'custom',
        path: ['hardwareFaultRuleId'],
        message: 'hardwareFaultRuleId requires corresponding fault evidence in faults[].',
      });
    }
    for (const compat of checkOriginCollectionValidationCompatibility({
      origin: s.origin,
      collectionMethod: s.collectionMethod,
      validationState: s.validationState,
    })) {
      ctx.addIssue({
        code: 'custom',
        path: [compat.field],
        message: `${compat.code}: ${compat.message}`,
      });
    }
    if (
      (s.origin === 'DEMO' || s.origin === 'SIMULATED') &&
      s.sensorCalibrationStatus === 'CALIBRATED'
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['sensorCalibrationStatus'],
        message: `${s.origin} snapshot cannot claim physical CALIBRATED status.`,
      });
    }
    if (s.origin === 'UNKNOWN' && s.sensorCalibrationStatus === 'CALIBRATED') {
      ctx.addIssue({
        code: 'custom',
        path: ['sensorCalibrationStatus'],
        message: 'UNKNOWN origin snapshot cannot claim physical CALIBRATED status.',
      });
    }
    if (s.origin === 'REAL' && s.sensorCalibrationStatus === 'DEMO_REFERENCE') {
      ctx.addIssue({
        code: 'custom',
        path: ['sensorCalibrationStatus'],
        message: 'REAL snapshot cannot reference DEMO_REFERENCE calibration.',
      });
    }
    if (s.sensorCalibrationStatus === 'CALIBRATED' && s.calibrationId === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['calibrationId'],
        message: 'CALIBRATED snapshot requires a non-null calibrationId.',
      });
    }
    if (
      s.sensorCalibrationStatus === 'NOT_APPLICABLE' &&
      (s.calibrationId !== null || s.calibrationOrientation !== 'NOT_APPLICABLE')
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['sensorCalibrationStatus'],
        message: 'NOT_APPLICABLE calibration requires calibrationId=null and calibrationOrientation=NOT_APPLICABLE.',
      });
    }
    if (s.madMode === 'PROFILE_DEFAULT' && s.madHasOverrideReason) {
      ctx.addIssue({
        code: 'custom',
        path: ['madHasOverrideReason'],
        message: 'PROFILE_DEFAULT MAD mode must have madHasOverrideReason=false.',
      });
    }
    if (s.madMode === 'FARMER_OVERRIDE' && !s.madHasOverrideReason) {
      ctx.addIssue({
        code: 'custom',
        path: ['madHasOverrideReason'],
        message: 'FARMER_OVERRIDE MAD mode requires madHasOverrideReason=true.',
      });
    }
    if (!s.weatherAvailable) {
      const hasWeatherData =
        s.weatherKind !== null ||
        s.activeRainfallWindow !== null ||
        s.rainfallMm !== null ||
        s.rainfallSourceMethod !== null ||
        s.tempMeanC !== null ||
        s.tempMinC !== null ||
        s.tempMaxC !== null ||
        s.humidityPct !== null ||
        s.windSpeedKmh !== null ||
        s.rsMJm2Day !== null ||
        s.weatherFreshnessState === 'FRESH' ||
        s.etoMethod !== 'NONE';
      if (hasWeatherData) {
        ctx.addIssue({
          code: 'custom',
          path: ['weatherAvailable'],
          message:
            'weatherAvailable=false requires weatherKind, active rainfall fields, meteorological observations to be null, weatherFreshnessState!=FRESH, and etoMethod=NONE.',
        });
      }
    } else if (s.weatherKind === null) {
      ctx.addIssue({
        code: 'custom',
        path: ['weatherKind'],
        message: 'weatherAvailable=true requires non-null weatherKind.',
      });
    }
    if (s.tempMinC !== null && s.tempMaxC !== null && s.tempMinC > s.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMinC'],
        message: 'tempMinC must be <= tempMaxC.',
      });
    }
    if (s.tempMinC !== null && s.tempMeanC !== null && s.tempMeanC < s.tempMinC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be >= tempMinC.',
      });
    }
    if (s.tempMaxC !== null && s.tempMeanC !== null && s.tempMeanC > s.tempMaxC) {
      ctx.addIssue({
        code: 'custom',
        path: ['tempMeanC'],
        message: 'tempMeanC must be <= tempMaxC.',
      });
    }
  });

export const RecommendationRecordSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    readingId: NonEmptyStringSchema.nullable(),
    weatherSnapshotId: NonEmptyStringSchema.nullable(),
    supersededById: NonEmptyStringSchema.nullable(),
    status: RecommendationStatusSchema,
    triggeredGate: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
    ]),
    reasonCodes: z.array(NonEmptyStringSchema),
    engineVersion: NonEmptyStringSchema,
    benchmarkVersion: NonEmptyStringSchema,
    inputSnapshot: DecisionInputSnapshotSchema,
    inputSnapshotHash: Sha256HexSchema,
    computedMetrics: z
      .object({
        fcPct: z.number().finite(),
        pwpPct: z.number().finite(),
        awcPct: z.number().finite(),
        depletionPctOfAWC: z.number().finite().min(0).max(100).nullable(),
        kcValue: z.number().finite().min(0),
        etoMmDay: z.number().finite().min(0).nullable(),
        etcMmDay: z.number().finite().min(0).nullable(),
        infiltrationFactor: z.number().finite().min(0).max(1),
        effectiveRainfallMm: z.number().finite().min(0).nullable(),
        preStressEscalated: z.boolean(),
      })
      .strict(),
    evaluatedAtUtc: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((rec, ctx) => {
    if (rec.fieldId !== rec.inputSnapshot.fieldId) {
      ctx.addIssue({
        code: 'custom',
        path: ['fieldId'],
        message: 'fieldId must match inputSnapshot.fieldId.',
      });
    }
    if (rec.readingId !== rec.inputSnapshot.readingId) {
      ctx.addIssue({
        code: 'custom',
        path: ['readingId'],
        message: 'readingId must match inputSnapshot.readingId.',
      });
    }
    if (rec.engineVersion !== rec.inputSnapshot.engineVersion) {
      ctx.addIssue({
        code: 'custom',
        path: ['engineVersion'],
        message: 'engineVersion must match inputSnapshot.engineVersion.',
      });
    }
    if (rec.benchmarkVersion !== rec.inputSnapshot.benchmarkVersion) {
      ctx.addIssue({
        code: 'custom',
        path: ['benchmarkVersion'],
        message: 'benchmarkVersion must match inputSnapshot.benchmarkVersion.',
      });
    }
    const { fcPct, pwpPct, awcPct } = rec.computedMetrics;
    if (fcPct <= pwpPct) {
      ctx.addIssue({
        code: 'custom',
        path: ['computedMetrics', 'fcPct'],
        message: 'fcPct must be strictly greater than pwpPct.',
      });
    } else if (Math.abs(awcPct - (fcPct - pwpPct)) > 1e-6) {
      ctx.addIssue({
        code: 'custom',
        path: ['computedMetrics', 'awcPct'],
        message: 'awcPct must equal fcPct - pwpPct.',
      });
    }
    try {
      const expectedHash = computeSnapshotHash(
        rec.inputSnapshot as DecisionInputSnapshot
      );
      if (rec.inputSnapshotHash !== expectedHash) {
        ctx.addIssue({
          code: 'custom',
          path: ['inputSnapshotHash'],
          message: 'inputSnapshotHash does not match canonical SHA-256 of inputSnapshot.',
        });
      }
    } catch (err) {
      ctx.addIssue({
        code: 'custom',
        path: ['inputSnapshotHash'],
        message: `Failed to compute canonical snapshot hash: ${err instanceof Error ? err.message : String(err)}`,
      });
    }
  });

export const FarmerAcknowledgementSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    recommendationId: NonEmptyStringSchema,
    actorUserId: NonEmptyStringSchema,
    inputSnapshotHash: Sha256HexSchema,
    acknowledgedAtUtc: UtcIsoTimestampSchema,
    note: z.string().nullable(),
  })
  .strict();

export const ApprovalRecordSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    recommendationId: NonEmptyStringSchema,
    actorUserId: NonEmptyStringSchema,
    decisionType: ApprovalDecisionTypeSchema,
    approvalPurpose: ApprovalPurposeSchema,
    delegationId: NonEmptyStringSchema.nullable(),
    inputSnapshotHash: Sha256HexSchema,
    reason: z.string().nullable(),
    validUntilUtc: UtcIsoTimestampSchema.nullable(),
    invalidationReason: z
      .enum([
        'INPUT_SNAPSHOT_CHANGED',
        'RECOMMENDATION_SUPERSEDED',
        'EXPIRED',
        'REVOKED_BY_FARMER',
      ])
      .nullable(),
    decidedAtUtc: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((apr, ctx) => {
    if (
      (apr.decisionType === 'DISMISS' || apr.decisionType === 'OVERRIDE_WAIT') &&
      (!apr.reason || apr.reason.trim().length === 0)
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['reason'],
        message: `reason is mandatory for decisionType=${apr.decisionType}.`,
      });
    }
    if (apr.validUntilUtc !== null) {
      const decidedMs = parseStrictUtcMs(apr.decidedAtUtc);
      const validUntilMs = parseStrictUtcMs(apr.validUntilUtc);
      if (decidedMs === null || validUntilMs === null || validUntilMs <= decidedMs) {
        ctx.addIssue({
          code: 'custom',
          path: ['validUntilUtc'],
          message: 'validUntilUtc must be strictly after decidedAtUtc.',
        });
      }
    }
  });

export const AuditEventSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    actorUserId: NonEmptyStringSchema.nullable(),
    eventType: NonEmptyStringSchema,
    entityRef: NonEmptyStringSchema,
    payloadDigest: Sha256HexSchema.nullable(),
    occurredAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const MigrationSummaryCountsSchema = z
  .object({
    sourceFields: z.number().int().min(0),
    classifiedDemo: z.number().int().min(0),
    classifiedSimulated: z.number().int().min(0),
    classifiedRealAttested: z.number().int().min(0),
    classifiedUnknown: z.number().int().min(0),
    quarantinedFields: z.number().int().min(0),
    duplicateIdConflicts: z.number().int().min(0),
    rootQuarantined: z.number().int().min(0),
    malformedRootSections: z.number().int().min(0),
    orphanAttestations: z.number().int().min(0),
    fieldsWithUnknownKeys: z.number().int().min(0),
    fieldsWithMalformedMetadata: z.number().int().min(0),
    syntheticDemoAdcStripped: z.number().int().min(0),
    legacyUnverifiedAdcStripped: z.number().int().min(0),
    unverifiedCalibrations: z.number().int().min(0),
    unrecognizedRootKeys: z.number().int().min(0),
  })
  .strict();

export const MigrationBatchSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema.nullable(),
    sourceKey: NonEmptyStringSchema,
    batchHash: Sha256HexSchema,
    classificationRunHash: Sha256HexSchema,
    status: z.enum(['DRY_RUN', 'COMMITTED', 'FAILED']),
    summaryCounts: MigrationSummaryCountsSchema,
    createdAtUtc: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((batch, ctx) => {
    if (batch.id === batch.batchHash) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message: 'MigrationBatch.id must be a surrogate ID distinct from batchHash.',
      });
    }
    if (batch.id === batch.classificationRunHash) {
      ctx.addIssue({
        code: 'custom',
        path: ['id'],
        message:
          'MigrationBatch.id must be a surrogate ID distinct from classificationRunHash.',
      });
    }
  });

export const QuarantineRecordSchema = z
  .object({
    id: NonEmptyStringSchema,
    batchId: NonEmptyStringSchema,
    rawRecordKey: NonEmptyStringSchema,
    rawPayload: z.unknown(),
    reasonCode: NonEmptyStringSchema,
    quarantinedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

// --- Conceptual Future Automation / Actuation Schemas (NO pump execution code) ---

export const AllowedLocalTimeWindowSchema = z
  .object({
    startHHMM: ClockTimeHHMMSchema,
    endHHMM: ClockTimeHHMMSchema,
  })
  .strict();

export const AutomationPolicyContractSchema = z
  .object({
    id: NonEmptyStringSchema,
    policyVersion: z.number().int().min(1),
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    enabled: z.boolean(),
    maxSingleRunMinutes: z.number().finite().gt(0),
    maxDailyWaterLiters: z.number().finite().gt(0),
    allowedTimeWindowsLocal: z.array(AllowedLocalTimeWindowSchema),
    emergencyStopEngaged: z.boolean(),
    updatedByUserId: NonEmptyStringSchema,
    updatedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const AutomationAuthorizationSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    recommendationId: NonEmptyStringSchema,
    recommendationStatus: z.literal('IRRIGATE'),
    inputSnapshotHash: Sha256HexSchema,
    policyId: NonEmptyStringSchema,
    policyVersion: z.number().int().min(1),
    authorizationBasis: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('FARMER_APPROVAL'),
          approvalId: NonEmptyStringSchema,
          approvalPurpose: z.literal('ACTUAL_IRRIGATION'),
        })
        .strict(),
      z
        .object({
          kind: z.literal('AUTOMATION_POLICY_OPT_IN'),
          policyId: NonEmptyStringSchema,
          policyVersion: z.number().int().min(1),
          optInEventId: NonEmptyStringSchema,
        })
        .strict(),
    ]),
    permittedOperation: z
      .object({
        action: z.literal('START_IRRIGATION'),
        maxRuntimeMinutes: z.number().finite().gt(0),
        maxWaterLiters: z.number().finite().gt(0),
        allowedTimeWindowsLocal: z.array(AllowedLocalTimeWindowSchema),
      })
      .strict(),
    validFromUtc: UtcIsoTimestampSchema,
    validUntilUtc: UtcIsoTimestampSchema,
    status: z.enum(['ACTIVE', 'CONSUMED', 'INVALIDATED', 'EXPIRED', 'REVOKED']),
    invalidationReason: z
      .enum([
        'FARM_MISMATCH',
        'FIELD_MISMATCH',
        'RECOMMENDATION_SUPERSEDED',
        'INPUT_SNAPSHOT_CHANGED',
        'POLICY_CHANGED',
        'EXPIRED',
        'NOT_YET_VALID',
        'INVALID_TIMESTAMP',
        'AUTOMATION_DISABLED',
        'FAULT_OR_EMERGENCY_STOP',
      ])
      .nullable(),
    authorizedAtUtc: UtcIsoTimestampSchema,
  })
  .strict()
  .superRefine((auth, ctx) => {
    const fromMs = parseStrictUtcMs(auth.validFromUtc);
    const untilMs = parseStrictUtcMs(auth.validUntilUtc);
    const authorizedMs = parseStrictUtcMs(auth.authorizedAtUtc);
    if (fromMs === null || untilMs === null || untilMs <= fromMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['validUntilUtc'],
        message: 'validUntilUtc must be strictly after validFromUtc.',
      });
    }
    if (authorizedMs === null || untilMs === null || authorizedMs > untilMs) {
      ctx.addIssue({
        code: 'custom',
        path: ['authorizedAtUtc'],
        message: 'authorizedAtUtc must be <= validUntilUtc.',
      });
    }
    if (auth.status === 'ACTIVE' && auth.invalidationReason !== null) {
      ctx.addIssue({
        code: 'custom',
        path: ['invalidationReason'],
        message: 'ACTIVE authorization must have invalidationReason === null.',
      });
    }
    if (
      (auth.status === 'INVALIDATED' ||
        auth.status === 'REVOKED' ||
        auth.status === 'EXPIRED') &&
      auth.invalidationReason === null
    ) {
      ctx.addIssue({
        code: 'custom',
        path: ['invalidationReason'],
        message: `status=${auth.status} requires a non-null invalidationReason.`,
      });
    }
    if (auth.authorizationBasis.kind === 'AUTOMATION_POLICY_OPT_IN') {
      if (auth.authorizationBasis.policyId !== auth.policyId) {
        ctx.addIssue({
          code: 'custom',
          path: ['authorizationBasis', 'policyId'],
          message: 'authorizationBasis.policyId must match top-level policyId.',
        });
      }
      if (auth.authorizationBasis.policyVersion !== auth.policyVersion) {
        ctx.addIssue({
          code: 'custom',
          path: ['authorizationBasis', 'policyVersion'],
          message: 'authorizationBasis.policyVersion must match top-level policyVersion.',
        });
      }
    }
  });

export const ActuationCommandContractSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    authorizationSource: z.discriminatedUnion('kind', [
      z
        .object({
          kind: z.literal('FARMER_APPROVAL'),
          approvalId: NonEmptyStringSchema,
        })
        .strict(),
      z
        .object({
          kind: z.literal('AUTOMATION'),
          automationAuthorizationId: NonEmptyStringSchema,
        })
        .strict(),
    ]),
    requestedDurationMinutes: z.number().finite().gt(0),
    requestedMaxLiters: z.number().finite().gt(0),
    commandState: z.enum([
      'QUEUED',
      'SENT',
      'ACKNOWLEDGED_BY_CONTROLLER',
      'ABORTED',
      'EXPIRED',
    ]),
    issuedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

export const ExecutionResultContractSchema = z
  .object({
    id: NonEmptyStringSchema,
    farmId: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    commandId: NonEmptyStringSchema,
    confirmedState: z.enum([
      'RUNNING_CONFIRMED',
      'COMPLETED_CONFIRMED',
      'PARTIAL_FAULT',
      'FAILED_NO_CONFIRMATION',
      'EMERGENCY_STOPPED',
    ]),
    confirmationSource: z.enum([
      'FLOW_METER',
      'CURRENT_SENSOR',
      'PRESSURE_SWITCH',
      'MANUAL_CONFIRMATION',
      'NONE',
    ]),
    measuredDurationMinutes: z.number().finite().min(0).nullable(),
    measuredVolumeLiters: z.number().finite().min(0).nullable(),
    faultCode: NonEmptyStringSchema.nullable(),
    reportedAtUtc: UtcIsoTimestampSchema,
  })
  .strict();

// --- Layer 4: API Response Projection Schemas ---

export const RecommendationSummaryResponseSchema = z
  .object({
    id: NonEmptyStringSchema,
    fieldId: NonEmptyStringSchema,
    status: RecommendationStatusSchema,
    triggeredGate: z.union([
      z.literal(1),
      z.literal(2),
      z.literal(3),
      z.literal(4),
    ]),
    inputSnapshotHash: Sha256HexSchema,
    origin: DataOriginSchema,
    evaluatedAtUtc: UtcIsoTimestampSchema,
    isSuperseded: z.boolean(),
  })
  .strict();

export const FarmOverviewResponseSchema = z
  .object({
    id: NonEmptyStringSchema,
    name: NonEmptyStringSchema,
    district: NonEmptyStringSchema,
    state: NonEmptyStringSchema,
    country: NonEmptyStringSchema,
    operatingMode: OperatingModeSchema,
    role: FarmRoleSchema,
    fieldCount: z.number().int().min(0),
  })
  .strict();
