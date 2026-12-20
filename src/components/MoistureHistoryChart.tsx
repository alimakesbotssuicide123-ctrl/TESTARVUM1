import React, { useState } from 'react';
import { HistoryPoint } from '../types/arvum';

interface MoistureHistoryChartProps {
  history: HistoryPoint[];
  currentMoisture: number;
  threshold: number;
  plotName: string;
}

export const MoistureHistoryChart: React.FC<MoistureHistoryChartProps> = ({
  history,
  currentMoisture,
  threshold,
  plotName,
}) => {
  const [hoveredIndex, setHoveredIndex] = useState<number | null>(null);

  // Sync the final day ("Sun" / Today) with the current effective reading for immediate feedback
  const series = history.map((point, idx) =>
    idx === history.length - 1 ? { ...point, day: 'Today', moisture: currentMoisture } : point
  );

  const width = 420;
  const height = 136;
  const padLeft = 34;
  const padRight = 14;
  const padTop = 14;
  const padBottom = 26;
  const plotW = width - padLeft - padRight;
  const plotH = height - padTop - padBottom;

  const minVal = 0;
  const maxVal = 100;

  const getX = (idx: number) =>
    padLeft + (series.length <= 1 ? 0 : (idx / (series.length - 1)) * plotW);
  const getY = (val: number) => {
    const clamped = Math.max(minVal, Math.min(maxVal, val));
    return padTop + plotH - ((clamped - minVal) / (maxVal - minVal)) * plotH;
  };

  const linePoints = series.map((pt, i) => `${getX(i).toFixed(1)},${getY(pt.moisture).toFixed(1)}`);
  const linePath = `M ${linePoints.join(' L ')}`;
  const areaPath = `${linePath} L ${getX(series.length - 1).toFixed(1)},${(padTop + plotH).toFixed(1)} L ${getX(0).toFixed(1)},${(padTop + plotH).toFixed(1)} Z`;

  const thresholdY = getY(threshold);
  const gridLevels = [0, 25, 50, 75, 100];

  const activePoint = hoveredIndex !== null ? series[hoveredIndex] : null;

  return (
    <div className="w-full">
      <div className="flex items-center justify-between gap-2 mb-2">
        <span className="text-xs font-medium text-[#0f172a]">
          7-Day Moisture History
        </span>
        <span className="text-[11px] text-[#64748b]">
          {activePoint ? (
            <span className="font-mono font-medium text-[#064e3b] tabular-nums">
              {activePoint.day}: {activePoint.moisture}% (simulated)
            </span>
          ) : (
            'Simulated historical series'
          )}
        </span>
      </div>

      <svg
        viewBox={`0 0 ${width} ${height}`}
        className="w-full h-auto block"
        role="img"
        aria-label={`${plotName} seven-day simulated soil moisture history chart`}
        onMouseLeave={() => setHoveredIndex(null)}
      >
        {/* Horizontal gridlines */}
        {gridLevels.map((level) => {
          const y = getY(level);
          return (
            <g key={level}>
              <line
                x1={padLeft}
                y1={y}
                x2={width - padRight}
                y2={y}
                stroke="#e2e8f0"
                strokeWidth="1"
              />
              <text
                x={padLeft - 6}
                y={y}
                textAnchor="end"
                dominantBaseline="central"
                fill="#94a3b8"
                fontSize="9.5"
                fontFamily="IBM Plex Mono, monospace"
              >
                {level}%
              </text>
            </g>
          );
        })}

        {/* Threshold dashed line */}
        <line
          x1={padLeft}
          y1={thresholdY}
          x2={width - padRight}
          y2={thresholdY}
          stroke="#064e3b"
          strokeWidth="1.25"
          strokeDasharray="4 3"
          strokeOpacity="0.7"
        />

        {/* Area fill */}
        <path d={areaPath} fill="#10b981" fillOpacity="0.1" />

        {/* Trend line */}
        <path
          d={linePath}
          fill="none"
          stroke="#064e3b"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
        />

        {/* Data points and hover targets */}
        {series.map((pt, i) => {
          const x = getX(i);
          const y = getY(pt.moisture);
          const isToday = i === series.length - 1;
          const isHovered = hoveredIndex === i;
          return (
            <g key={pt.day}>
              <circle
                cx={x}
                cy={y}
                r={isHovered ? 4.5 : isToday ? 3.8 : 2.8}
                fill={isToday ? '#10b981' : '#ffffff'}
                stroke="#064e3b"
                strokeWidth="1.75"
              />
              <text
                x={x}
                y={height - 8}
                textAnchor="middle"
                fill={isToday || isHovered ? '#0f172a' : '#64748b'}
                fontSize="9.5"
                fontWeight={isToday ? '600' : '400'}
                fontFamily="DM Sans, sans-serif"
              >
                {pt.day}
              </text>
              <rect
                x={x - plotW / (series.length * 2)}
                y={padTop}
                width={plotW / series.length}
                height={plotH + 22}
                fill="transparent"
                onMouseEnter={() => setHoveredIndex(i)}
                className="cursor-crosshair"
              />
            </g>
          );
        })}
      </svg>
    </div>
  );
};
