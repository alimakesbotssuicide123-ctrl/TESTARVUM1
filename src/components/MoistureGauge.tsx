import React from 'react';
import { RecommendationStatus } from '../types/arvum';
import { getStatusPalette } from '../utils/recommendation';

interface MoistureGaugeProps {
  moisture: number;
  threshold: number;
  status: RecommendationStatus;
  plotName: string;
}

/**
 * Semi-circular SVG soil moisture gauge with explicit demonstration threshold marker
 * and sensor-integrity fault zone indicators (<=5% and >=95%).
 */
export const MoistureGauge: React.FC<MoistureGaugeProps> = ({
  moisture,
  threshold,
  status,
  plotName,
}) => {
  const clampedMoisture = Math.max(0, Math.min(100, moisture));
  const clampedThreshold = Math.max(0, Math.min(100, threshold));

  const cx = 120;
  const cy = 112;
  const r = 84;
  const strokeWidth = 14;

  // Map percentage (0..100) to angle (PI..0 radians, left to right across top arc)
  const pctToPoint = (pct: number, radius: number) => {
    const angle = Math.PI - (pct / 100) * Math.PI;
    return {
      x: cx + radius * Math.cos(angle),
      y: cy - radius * Math.sin(angle),
    };
  };

  const arcLength = Math.PI * r;
  const dashOffset = arcLength * (1 - clampedMoisture / 100);

  const thresholdInner = pctToPoint(clampedThreshold, r - strokeWidth / 2 - 4);
  const thresholdOuter = pctToPoint(clampedThreshold, r + strokeWidth / 2 + 6);
  const thresholdLabelPt = pctToPoint(clampedThreshold, r + strokeWidth / 2 + 18);

  const palette = getStatusPalette(status);

  // Subtle fault boundary ticks at 5% and 95%
  const lowFaultA = pctToPoint(5, r - strokeWidth / 2);
  const lowFaultB = pctToPoint(5, r + strokeWidth / 2);
  const highFaultA = pctToPoint(95, r - strokeWidth / 2);
  const highFaultB = pctToPoint(95, r + strokeWidth / 2);

  return (
    <div className="flex flex-col items-center">
      <svg
        viewBox="0 0 240 138"
        className="w-full max-w-[248px] overflow-visible"
        role="img"
        aria-label={`${plotName} soil moisture gauge at ${clampedMoisture} percent, baseline threshold ${clampedThreshold} percent`}
      >
        {/* Background track */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke="#e2e8f0"
          strokeWidth={strokeWidth}
          strokeLinecap="round"
        />

        {/* Subtle sensor anomaly boundary ticks (5% and 95%) */}
        <line
          x1={lowFaultA.x}
          y1={lowFaultA.y}
          x2={lowFaultB.x}
          y2={lowFaultB.y}
          stroke="#d97706"
          strokeWidth="1.5"
          strokeOpacity="0.6"
        />
        <line
          x1={highFaultA.x}
          y1={highFaultA.y}
          x2={highFaultB.x}
          y2={highFaultB.y}
          stroke="#d97706"
          strokeWidth="1.5"
          strokeOpacity="0.6"
        />

        {/* Active moisture arc */}
        <path
          d={`M ${cx - r} ${cy} A ${r} ${r} 0 0 1 ${cx + r} ${cy}`}
          fill="none"
          stroke={palette.accentHex}
          strokeWidth={strokeWidth}
          strokeLinecap="round"
          strokeDasharray={arcLength}
          strokeDashoffset={dashOffset}
          style={{
            transition: 'stroke-dashoffset 180ms cubic-bezier(0.16, 1, 0.3, 1), stroke 180ms ease',
          }}
        />

        {/* Management threshold marker */}
        <line
          x1={thresholdInner.x}
          y1={thresholdInner.y}
          x2={thresholdOuter.x}
          y2={thresholdOuter.y}
          stroke="#0f172a"
          strokeWidth="2.5"
          strokeLinecap="round"
        />
        <text
          x={thresholdLabelPt.x}
          y={thresholdLabelPt.y}
          textAnchor={
            clampedThreshold < 25 ? 'end' : clampedThreshold > 75 ? 'start' : 'middle'
          }
          dominantBaseline="central"
          fill="#0f172a"
          fontSize="10.5"
          fontWeight="600"
          fontFamily="IBM Plex Mono, monospace"
        >
          {clampedThreshold}%
        </text>

        {/* Central percentage readout */}
        <text
          x={cx}
          y={cy - 18}
          textAnchor="middle"
          fill="#0f172a"
          fontSize="36"
          fontWeight="700"
          fontFamily="Plus Jakarta Sans, sans-serif"
          style={{ fontVariantNumeric: 'tabular-nums' }}
        >
          {clampedMoisture}%
        </text>
        <text
          x={cx}
          y={cy + 3}
          textAnchor="middle"
          fill="#64748b"
          fontSize="11"
          fontWeight="500"
          fontFamily="DM Sans, sans-serif"
        >
          Soil moisture
        </text>

        {/* Scale anchors */}
        <text
          x={cx - r}
          y={cy + 20}
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          0%
        </text>
        <text
          x={cx + r}
          y={cy + 20}
          textAnchor="middle"
          fill="#94a3b8"
          fontSize="10"
          fontFamily="IBM Plex Mono, monospace"
        >
          100%
        </text>
      </svg>
      <div className="mt-1 flex items-center gap-4 text-[11px] text-[#64748b]">
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-0.5 bg-[#0f172a]" aria-hidden="true" />
          Baseline threshold ({clampedThreshold}%)
        </span>
        <span className="inline-flex items-center gap-1.5">
          <span className="inline-block h-2.5 w-0.5 bg-amber-600/80" aria-hidden="true" />
          Fault limits (≤5% / ≥95%)
        </span>
      </div>
    </div>
  );
};
