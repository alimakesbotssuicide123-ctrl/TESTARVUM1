import {
  AreaUnit,
  AuditLogEntry,
  DataSourceTag,
  DataSourceType,
  FieldRecord,
  PhClassification,
  RecommendationResult,
  RecommendationStatus,
  SensorStatus,
  SystemMode,
} from '../types/arvum';

export interface EvaluateFieldInput {
  moisture: number;
  threshold: number;
  rainfallMm: number;
  sensorStatus: SensorStatus;
}

/**
 * Deterministic 3-state ARVUM 2.0 recommendation engine.
 * Output status is strictly one of: IRRIGATE | WAIT | REVIEW.
 */
export function evaluateFieldRecommendation(
  input: EvaluateFieldInput
): RecommendationResult {
  const { moisture, threshold, rainfallMm, sensorStatus } = input;

  // Rule 1: Sensor integrity / offline check
  if (
    sensorStatus === 'fault' ||
    sensorStatus === 'offline' ||
    Number.isNaN(moisture) ||
    moisture <= 5 ||
    moisture >= 95
  ) {
    return {
      status: 'REVIEW',
      explanation:
        sensorStatus === 'offline'
          ? 'Sensor offline or not paired; inspect ESP32 hardware or switch to Manual / Simulation Mode.'
          : 'Sensor anomaly detected; inspect hardware or soil contact',
      nextStep:
        sensorStatus === 'offline'
          ? 'Pair an ESP32 pin or switch this field to Manual Entry / Simulated Probe in Field Manager.'
          : 'Inspect probe burial depth, cable continuity, and soil contact before irrigating.',
      triggeredRule: 1,
      ruleLabel: 'Rule 1 · Sensor Check',
    };
  }

  // Rule 2: Rain forecast override
  if (rainfallMm >= 5.0) {
    return {
      status: 'WAIT',
      explanation: 'Imminent rainfall expected within 24h; postpone irrigation',
      nextStep:
        'Hold irrigation and re-evaluate soil moisture after forecast rainfall passes.',
      triggeredRule: 2,
      ruleLabel: 'Rule 2 · Rain Forecast',
    };
  }

  // Rule 3: Moisture deficit
  if (moisture <= threshold) {
    return {
      status: 'IRRIGATE',
      explanation: 'Moisture below management threshold for current growth stage',
      nextStep:
        'Farmer should review field conditions and click Review & Authorise to record approval or dismissal.',
      triggeredRule: 3,
      ruleLabel: 'Rule 3 · Moisture Deficit',
    };
  }

  // Rule 4: Adequate moisture
  return {
    status: 'WAIT',
    explanation: 'Root zone moisture currently adequate',
    nextStep: 'Continue routine monitoring; no irrigation needed at this reading.',
    triggeredRule: 4,
    ruleLabel: 'Rule 4 · Moisture Adequate',
  };
}

export function classifySoilPh(ph: number | null | undefined): PhClassification {
  if (ph === null || ph === undefined || Number.isNaN(ph)) {
    return 'Not specified';
  }
  if (ph < 6.5) return 'Acidic';
  if (ph <= 7.5) return 'Neutral';
  return 'Alkaline';
}

export function convertAreaToHectares(value: number, unit: AreaUnit): number {
  if (!Number.isFinite(value) || value < 0) return 0;
  return unit === 'Acres' ? value * 0.404686 : value;
}

export function getEffectiveSensorStatus(
  field: FieldRecord,
  systemMode: SystemMode
): SensorStatus {
  if (field.sensorStatus === 'fault') return 'fault';
  if (systemMode === 'live' && field.dataSource === 'Live ESP32 Pin') {
    return 'offline';
  }
  return 'nominal';
}

export function getDataSourceTag(
  fieldSource: DataSourceType,
  systemMode: SystemMode
): DataSourceTag {
  if (systemMode === 'manual') return '[MANUAL ENTRY]';
  if (systemMode === 'simulation') return '[SIMULATED]';
  // Live ESP32 mode honors each field's assigned data source truthfully
  if (fieldSource === 'Live ESP32 Pin') return '[LIVE SENSOR]';
  if (fieldSource === 'Manual Entry') return '[MANUAL ENTRY]';
  return '[SIMULATED]';
}

export function buildSnapshotKey(
  moisture: number,
  threshold: number,
  rainfallMm: number,
  sensorStatus: SensorStatus
): string {
  return `${moisture}|${threshold}|${rainfallMm}|${sensorStatus}`;
}

export function calculateFarmSummary(
  fields: FieldRecord[],
  evaluations: RecommendationResult[]
): {
  totalAreaHectares: number;
  fieldsMonitored: number;
  irrigateCount: number;
  waitCount: number;
  reviewCount: number;
} {
  const totalAreaHectares =
    Math.round(
      fields.reduce(
        (sum, f) => sum + convertAreaToHectares(f.areaValue, f.areaUnit),
        0
      ) * 100
    ) / 100;

  let irrigateCount = 0;
  let waitCount = 0;
  let reviewCount = 0;
  for (const ev of evaluations) {
    if (ev.status === 'IRRIGATE') irrigateCount += 1;
    else if (ev.status === 'WAIT') waitCount += 1;
    else reviewCount += 1;
  }

  return {
    totalAreaHectares,
    fieldsMonitored: fields.length,
    irrigateCount,
    waitCount,
    reviewCount,
  };
}

export function createAuditEntry(params: {
  field: FieldRecord;
  rainfallMm: number;
  recommendation: RecommendationStatus;
  farmerAction: 'Approved' | 'Dismissed' | 'Pending';
  dataSourceTag: DataSourceTag;
  effectiveMoisture: number | null;
  note: string;
}): AuditLogEntry {
  return {
    id: `log-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
    timestamp: new Date().toLocaleString('en-IN'),
    fieldId: params.field.id,
    fieldName: params.field.name,
    moisturePct: params.effectiveMoisture,
    rainfallMm: params.rainfallMm,
    recommendation: params.recommendation,
    farmerAction: params.farmerAction,
    dataSourceTag: params.dataSourceTag,
    note: params.note,
  };
}

export function getStatusStyles(status: RecommendationStatus): {
  label: RecommendationStatus;
  text: string;
  bg: string;
  border: string;
  dot: string;
  accentHex: string;
  badgeBg: string;
} {
  switch (status) {
    case 'IRRIGATE':
      return {
        label: 'IRRIGATE',
        text: 'text-[#064e3b]',
        bg: 'bg-emerald-50',
        border: 'border-emerald-200',
        dot: 'bg-[#10b981]',
        accentHex: '#10b981',
        badgeBg: 'bg-emerald-100 text-[#064e3b] border-emerald-200',
      };
    case 'WAIT':
      return {
        label: 'WAIT',
        text: 'text-blue-900',
        bg: 'bg-blue-50',
        border: 'border-blue-200',
        dot: 'bg-blue-600',
        accentHex: '#2563eb',
        badgeBg: 'bg-blue-100 text-blue-900 border-blue-200',
      };
    case 'REVIEW':
      return {
        label: 'REVIEW',
        text: 'text-amber-900',
        bg: 'bg-amber-50',
        border: 'border-amber-200',
        dot: 'bg-amber-500',
        accentHex: '#d97706',
        badgeBg: 'bg-amber-100 text-amber-900 border-amber-200',
      };
  }
}

export function formatDynamicDateTime(date: Date): string {
  const datePart = date.toLocaleDateString('en-IN', {
    weekday: 'short',
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
  const timePart = date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
  return `${datePart} · ${timePart}`;
}

export function formatReadingTime(date: Date): string {
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}
