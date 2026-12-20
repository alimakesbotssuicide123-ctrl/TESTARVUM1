import {
  PlotFaultState,
  RecommendationResult,
  RecommendationStatus,
  SystemIntegrityItem,
} from '../types/arvum';

/**
 * Deterministic rule-based irrigation advisory engine.
 * Evaluates rules strictly in priority order:
 * 1. Sensor integrity (moisture <= 5 or moisture >= 95) -> REVIEW
 * 2. Rainfall forecast (rainfallForecast >= 5) -> WAIT
 * 3. Soil moisture at or below threshold (moisture <= cropThreshold) -> IRRIGATE
 * 4. Adequate moisture -> WAIT
 */
export function evaluatePlotRecommendation(
  moisture: number,
  cropThreshold: number,
  rainfallForecast: number
): RecommendationResult {
  if (moisture <= 5 || moisture >= 95) {
    return {
      status: 'REVIEW',
      explanation:
        'Sensor integrity anomaly. Verify the reading before making an irrigation decision.',
      triggeredRule: 1,
      ruleLabel: 'Rule 1 · Sensor integrity',
    };
  }

  if (rainfallForecast >= 5) {
    return {
      status: 'WAIT',
      explanation:
        'Rainfall is forecast. Consider delaying irrigation to avoid unnecessary water application.',
      triggeredRule: 2,
      ruleLabel: 'Rule 2 · Rainfall forecast',
    };
  }

  if (moisture <= cropThreshold) {
    return {
      status: 'IRRIGATE',
      explanation:
        'Soil moisture is at or below the demonstration management threshold. Review the field conditions and consider irrigation.',
      triggeredRule: 3,
      ruleLabel: 'Rule 3 · Below threshold',
    };
  }

  return {
    status: 'WAIT',
    explanation: 'Soil moisture is above the demonstration management threshold.',
    triggeredRule: 4,
    ruleLabel: 'Rule 4 · Adequate moisture',
  };
}

export function getEffectiveMoisture(
  sliderMoisture: number,
  faultState: PlotFaultState
): number {
  if (faultState.active && faultState.simulatedValue !== null) {
    return faultState.simulatedValue;
  }
  return sliderMoisture;
}

export function calculateOverviewMetrics(
  moistures: number[],
  statuses: RecommendationStatus[]
): {
  monitoredPlots: number;
  averageMoisture: number;
  attentionCount: number;
} {
  const monitoredPlots = moistures.length;
  const averageMoisture =
    monitoredPlots === 0
      ? 0
      : Math.round((moistures.reduce((sum, val) => sum + val, 0) / monitoredPlots) * 10) / 10;

  const attentionCount = statuses.filter(
    (status) => status === 'IRRIGATE' || status === 'REVIEW'
  ).length;

  return {
    monitoredPlots,
    averageMoisture,
    attentionCount,
  };
}

export function buildSystemIntegrityItems(
  plotAFault: boolean,
  plotBFault: boolean
): SystemIntegrityItem[] {
  return [
    {
      id: 'moisture-a',
      component: 'Soil moisture — Plot A',
      status: plotAFault ? 'Fault' : 'Simulated',
      detail: plotAFault
        ? 'Simulated abnormal reading active'
        : 'Interactive demo telemetry',
    },
    {
      id: 'moisture-b',
      component: 'Soil moisture — Plot B',
      status: plotBFault ? 'Fault' : 'Simulated',
      detail: plotBFault
        ? 'Simulated abnormal reading active'
        : 'Interactive demo telemetry',
    },
    {
      id: 'weather',
      component: 'Weather data',
      status: 'Simulated',
      detail: 'Nashik Station Simulated',
    },
    {
      id: 'crop-profile',
      component: 'Crop profile',
      status: 'Configured',
      detail: 'Table Grapes baseline profiles',
    },
    {
      id: 'engine',
      component: 'Recommendation engine',
      status: 'Active',
      detail: 'Deterministic 4-rule evaluation',
    },
    {
      id: 'esp32',
      component: 'ESP32 hardware',
      status: 'Not connected',
      detail: 'No physical field nodes paired',
    },
    {
      id: 'pump',
      component: 'Pump control',
      status: 'Not connected',
      detail: 'Farmer retains manual authority',
    },
  ];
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

export function formatReadingTimestamp(date: Date): string {
  return date.toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: true,
  });
}

export function getStatusPalette(status: RecommendationStatus): {
  label: string;
  text: string;
  bg: string;
  border: string;
  dot: string;
  accentHex: string;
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
      };
    case 'WAIT':
      return {
        label: 'WAIT',
        text: 'text-blue-900',
        bg: 'bg-blue-50',
        border: 'border-blue-200',
        dot: 'bg-blue-600',
        accentHex: '#2563eb',
      };
    case 'REVIEW':
      return {
        label: 'REVIEW',
        text: 'text-amber-900',
        bg: 'bg-amber-50',
        border: 'border-amber-200',
        dot: 'bg-amber-500',
        accentHex: '#d97706',
      };
  }
}
