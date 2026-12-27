/**
 * ARVUM Phase 1A — Future Automation & Actuation Contracts (Mode 2 / Mode 3)
 *
 * Conceptual architecture contracts ONLY.
 * Zero pump-control implementation, firmware, or relay dispatch exists here.
 *
 * Strict 6-step separation:
 * 1. Recommendation (RecommendationRecord)
 * 2. Farmer Approval (ApprovalRecord)
 * 3. Automation Eligibility (AutomationEligibilityResult)
 * 4. Automation Authorization (AutomationAuthorizationContract)
 * 5. Actuation Command (ActuationCommandContract)
 * 6. Independently Confirmed Execution (ExecutionResultContract)
 */

import type {
  ActorKind,
  ApprovalPurpose,
  OperatingMode,
  RecommendationStatus,
} from './entities';
import type {
  ApplicableCalibrationStatus,
  DataOrigin,
  FreshnessState,
  MeasurementAvailability,
  ValidationState,
} from './provenance';
import { parseStrictUtcMs } from './snapshot';

export interface AllowedLocalTimeWindow {
  /** 24-hour format HH:MM (00:00..23:59) in farm timezone. */
  startHHMM: string;
  endHHMM: string;
}

export interface AutomationPolicyContract {
  id: string;
  /** Monotonically incremented on every edit; authorizations pin exact version. */
  policyVersion: number;
  farmId: string;
  fieldId: string;
  /** Must default to false; farmer-controlled kill switch. */
  enabled: boolean;
  maxSingleRunMinutes: number;
  maxDailyWaterLiters: number;
  allowedTimeWindowsLocal: AllowedLocalTimeWindow[];
  emergencyStopEngaged: boolean;
  updatedByUserId: string;
  updatedAtUtc: string;
}

export type AutomationEligibilityBlockCode =
  | 'RECOMMENDATION_NOT_IRRIGATE'
  | 'OPERATING_MODE_NOT_AUTOMATIC'
  | 'POLICY_DISABLED'
  | 'EMERGENCY_STOP_ENGAGED'
  | 'ACTOR_NOT_HUMAN'
  | 'APPROVAL_NOT_FOR_ACTUAL_IRRIGATION'
  | 'ORIGIN_NOT_REAL'
  | 'READING_NOT_VALIDATED'
  | 'SENSOR_NOT_CALIBRATED'
  | 'READING_NOT_FRESH'
  | 'READING_NOT_PRESENT';

export interface AutomationEligibilityInput {
  recommendationStatus: RecommendationStatus;
  operatingMode: OperatingMode;
  policyEnabled: boolean;
  emergencyStopEngaged: boolean;
  /** Must be 'HUMAN'; AI_ADVISOR and SYSTEM can never authorize automation. */
  actorKind: ActorKind;
  /** Must be 'ACTUAL_IRRIGATION' when backed by an approval record; null for policy opt-in only. */
  approvalPurpose: ApprovalPurpose | null;
  origin: DataOrigin;
  validationState: ValidationState;
  calibrationStatus: ApplicableCalibrationStatus | 'NOT_APPLICABLE';
  freshnessState: FreshnessState;
  availability: MeasurementAvailability;
}

export interface AutomationEligibilityResult {
  eligible: boolean;
  blockedReasons: AutomationEligibilityBlockCode[];
}

export type AutomationAuthorizationStatus =
  | 'ACTIVE'
  | 'CONSUMED'
  | 'INVALIDATED'
  | 'EXPIRED'
  | 'REVOKED';

export type AutomationInvalidationReason =
  | 'FARM_MISMATCH'
  | 'FIELD_MISMATCH'
  | 'RECOMMENDATION_SUPERSEDED'
  | 'INPUT_SNAPSHOT_CHANGED'
  | 'POLICY_CHANGED'
  | 'EXPIRED'
  | 'NOT_YET_VALID'
  | 'INVALID_TIMESTAMP'
  | 'AUTOMATION_DISABLED'
  | 'FAULT_OR_EMERGENCY_STOP';

export type AutomationAuthorizationBasis =
  | {
      kind: 'FARMER_APPROVAL';
      approvalId: string;
      /** Demo/simulated approvals can NEVER authorize actual automation. */
      approvalPurpose: 'ACTUAL_IRRIGATION';
    }
  | {
      kind: 'AUTOMATION_POLICY_OPT_IN';
      policyId: string;
      policyVersion: number;
      optInEventId: string;
    };

export interface PermittedIrrigationOperation {
  action: 'START_IRRIGATION';
  maxRuntimeMinutes: number;
  maxWaterLiters: number;
  allowedTimeWindowsLocal: AllowedLocalTimeWindow[];
}

export interface AutomationAuthorizationContract {
  id: string;
  farmId: string;
  fieldId: string;
  recommendationId: string;
  /** Type-level enforcement: WAIT and REVIEW can NEVER be authorized. */
  recommendationStatus: 'IRRIGATE';
  inputSnapshotHash: string;
  policyId: string;
  /** Immutable pinned version — never silently inherits later policy edits. */
  policyVersion: number;
  authorizationBasis: AutomationAuthorizationBasis;
  permittedOperation: PermittedIrrigationOperation;
  validFromUtc: string;
  validUntilUtc: string;
  status: AutomationAuthorizationStatus;
  invalidationReason: AutomationInvalidationReason | null;
  authorizedAtUtc: string;
}

export type ActuationCommandState =
  | 'QUEUED'
  | 'SENT'
  | 'ACKNOWLEDGED_BY_CONTROLLER'
  | 'ABORTED'
  | 'EXPIRED';

export interface ActuationCommandContract {
  id: string;
  farmId: string;
  fieldId: string;
  authorizationSource:
    | { kind: 'FARMER_APPROVAL'; approvalId: string }
    | { kind: 'AUTOMATION'; automationAuthorizationId: string };
  requestedDurationMinutes: number;
  requestedMaxLiters: number;
  /** NOTE: 'SENT' never proves the pump physically operated. */
  commandState: ActuationCommandState;
  issuedAtUtc: string;
}

export type ConfirmedExecutionState =
  | 'RUNNING_CONFIRMED'
  | 'COMPLETED_CONFIRMED'
  | 'PARTIAL_FAULT'
  | 'FAILED_NO_CONFIRMATION'
  | 'EMERGENCY_STOPPED';

export type ExecutionConfirmationSource =
  | 'FLOW_METER'
  | 'CURRENT_SENSOR'
  | 'PRESSURE_SWITCH'
  | 'MANUAL_CONFIRMATION'
  | 'NONE';

export interface ExecutionResultContract {
  id: string;
  farmId: string;
  fieldId: string;
  commandId: string;
  confirmedState: ConfirmedExecutionState;
  confirmationSource: ExecutionConfirmationSource;
  measuredDurationMinutes: number | null;
  measuredVolumeLiters: number | null;
  faultCode: string | null;
  reportedAtUtc: string;
}

/**
 * Pure safety eligibility gate for future Mode 3 automation.
 * Deterministic engine remains sole authority; WAIT, REVIEW, non-human actors,
 * and simulated approvals are always blocked.
 */
export function evaluateAutomationEligibility(
  input: AutomationEligibilityInput
): AutomationEligibilityResult {
  const blockedReasons: AutomationEligibilityBlockCode[] = [];

  if (input.recommendationStatus !== 'IRRIGATE') {
    blockedReasons.push('RECOMMENDATION_NOT_IRRIGATE');
  }
  if (input.operatingMode !== 'AUTOMATIC') {
    blockedReasons.push('OPERATING_MODE_NOT_AUTOMATIC');
  }
  if (!input.policyEnabled) {
    blockedReasons.push('POLICY_DISABLED');
  }
  if (input.emergencyStopEngaged) {
    blockedReasons.push('EMERGENCY_STOP_ENGAGED');
  }
  if (input.actorKind !== 'HUMAN') {
    blockedReasons.push('ACTOR_NOT_HUMAN');
  }
  if (
    input.approvalPurpose !== null &&
    input.approvalPurpose !== 'ACTUAL_IRRIGATION'
  ) {
    blockedReasons.push('APPROVAL_NOT_FOR_ACTUAL_IRRIGATION');
  }
  if (input.origin !== 'REAL') {
    blockedReasons.push('ORIGIN_NOT_REAL');
  }
  if (input.validationState !== 'VALIDATED') {
    blockedReasons.push('READING_NOT_VALIDATED');
  }
  if (input.calibrationStatus !== 'CALIBRATED') {
    blockedReasons.push('SENSOR_NOT_CALIBRATED');
  }
  if (input.freshnessState !== 'FRESH') {
    blockedReasons.push('READING_NOT_FRESH');
  }
  if (input.availability !== 'PRESENT') {
    blockedReasons.push('READING_NOT_PRESENT');
  }

  return {
    eligible: blockedReasons.length === 0,
    blockedReasons,
  };
}

/**
 * Pure lifecycle evaluation checking whether an existing automation
 * authorization remains active against current runtime context.
 *
 * Relationship between authorizedAtUtc, validFromUtc, and validUntilUtc:
 * - authorizedAtUtc records when the authorization was issued; it MUST be <= validUntilUtc.
 * - validFromUtc defines when the execution window opens (typically >= authorizedAtUtc;
 *   if earlier, execution still cannot precede issuance).
 * - Fails closed on invalid/unparseable timestamps and enforces
 *   max(authorizedAtUtc, validFromUtc) <= nowUtc <= validUntilUtc.
 */
export function evaluateAuthorizationValidity(params: {
  authorization: AutomationAuthorizationContract;
  currentFarmId: string;
  currentFieldId: string;
  currentPolicyId: string;
  currentPolicyVersion: number;
  currentRecommendationId: string;
  currentSnapshotHash: string;
  policyEnabled: boolean;
  emergencyStopOrFault: boolean;
  nowUtc: string;
}): {
  status: AutomationAuthorizationStatus;
  invalidationReason: AutomationInvalidationReason | null;
} {
  const { authorization } = params;
  if (authorization.status !== 'ACTIVE') {
    return {
      status: authorization.status,
      invalidationReason: authorization.invalidationReason,
    };
  }
  if (params.emergencyStopOrFault) {
    return {
      status: 'REVOKED',
      invalidationReason: 'FAULT_OR_EMERGENCY_STOP',
    };
  }
  if (!params.policyEnabled) {
    return {
      status: 'REVOKED',
      invalidationReason: 'AUTOMATION_DISABLED',
    };
  }
  if (params.currentFarmId !== authorization.farmId) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'FARM_MISMATCH',
    };
  }
  if (params.currentFieldId !== authorization.fieldId) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'FIELD_MISMATCH',
    };
  }
  if (
    params.currentPolicyId !== authorization.policyId ||
    params.currentPolicyVersion !== authorization.policyVersion
  ) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'POLICY_CHANGED',
    };
  }
  if (params.currentRecommendationId !== authorization.recommendationId) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'RECOMMENDATION_SUPERSEDED',
    };
  }
  if (params.currentSnapshotHash !== authorization.inputSnapshotHash) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'INPUT_SNAPSHOT_CHANGED',
    };
  }

  const nowMs = parseStrictUtcMs(params.nowUtc);
  const authorizedMs = parseStrictUtcMs(authorization.authorizedAtUtc);
  const validFromMs = parseStrictUtcMs(authorization.validFromUtc);
  const validUntilMs = parseStrictUtcMs(authorization.validUntilUtc);
  if (
    nowMs === null ||
    authorizedMs === null ||
    validFromMs === null ||
    validUntilMs === null ||
    validUntilMs <= validFromMs ||
    authorizedMs > validUntilMs
  ) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'INVALID_TIMESTAMP',
    };
  }
  const effectiveStartMs = Math.max(validFromMs, authorizedMs);
  if (nowMs < effectiveStartMs) {
    return {
      status: 'INVALIDATED',
      invalidationReason: 'NOT_YET_VALID',
    };
  }
  if (nowMs > validUntilMs) {
    return {
      status: 'EXPIRED',
      invalidationReason: 'EXPIRED',
    };
  }

  return { status: 'ACTIVE', invalidationReason: null };
}
