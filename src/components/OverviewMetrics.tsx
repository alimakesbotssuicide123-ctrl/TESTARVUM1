import React from 'react';
import { WeatherTelemetry } from '../types/arvum';

interface OverviewMetricsProps {
  monitoredPlots: number;
  averageMoisture: number;
  weather: WeatherTelemetry;
  attentionCount: number;
  irrigateCount: number;
  reviewCount: number;
}

export const OverviewMetrics: React.FC<OverviewMetricsProps> = ({
  monitoredPlots,
  averageMoisture,
  weather,
  attentionCount,
  irrigateCount,
  reviewCount,
}) => {
  const attentionBreakdown =
    attentionCount === 0
      ? 'All plots on WAIT status'
      : [
          irrigateCount > 0 ? `${irrigateCount} irrigate` : null,
          reviewCount > 0 ? `${reviewCount} review` : null,
        ]
          .filter(Boolean)
          .join(' · ');

  return (
    <section aria-label="Overview metrics" className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
      {/* Metric 1 — Monitored Plots */}
      <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
        <p className="text-xs font-medium text-[#64748b]">Monitored Plots</p>
        <p
          className="mt-1.5 font-display text-2xl sm:text-[28px] font-bold text-[#0f172a] tabular-nums leading-tight"
          data-testid="metric-monitored-plots"
        >
          {monitoredPlots} Plots
        </p>
        <p className="mt-1 text-xs text-[#64748b]">
          North Plot · South Plot (Table Grapes)
        </p>
      </div>

      {/* Metric 2 — Average Soil Moisture */}
      <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
        <p className="text-xs font-medium text-[#64748b]">Average Soil Moisture</p>
        <p
          className="mt-1.5 font-display text-2xl sm:text-[28px] font-bold text-[#0f172a] tabular-nums leading-tight"
          data-testid="metric-average-moisture"
        >
          {averageMoisture.toFixed(1).replace(/\.0$/, '')}%
        </p>
        <p className="mt-1 text-xs text-[#64748b]">
          Computed from simulated readings
        </p>
      </div>

      {/* Metric 3 — Local Weather */}
      <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
        <p className="text-xs font-medium text-[#64748b]">Local Weather · {weather.location}</p>
        <p
          className="mt-1.5 font-display text-2xl sm:text-[28px] font-bold text-[#0f172a] tabular-nums leading-tight"
          data-testid="metric-weather-temp"
        >
          {weather.temperatureC}°C
        </p>
        <p className="mt-1 text-xs text-[#64748b]">
          {weather.conditions} · Simulated
        </p>
      </div>

      {/* Metric 4 — Plots Requiring Attention */}
      <div
        className={`rounded-xl border p-4 transition-colors ${
          attentionCount > 0
            ? reviewCount > 0
              ? 'border-amber-200 bg-amber-50/40'
              : 'border-emerald-200 bg-emerald-50/40'
            : 'border-[#e2e8f0] bg-white'
        }`}
      >
        <p className="text-xs font-medium text-[#64748b]">Plots Requiring Attention</p>
        <p
          className={`mt-1.5 font-display text-2xl sm:text-[28px] font-bold tabular-nums leading-tight ${
            attentionCount > 0
              ? reviewCount > 0
                ? 'text-amber-900'
                : 'text-[#064e3b]'
              : 'text-[#0f172a]'
          }`}
          data-testid="metric-attention-count"
        >
          {attentionCount} {attentionCount === 1 ? 'Plot' : 'Plots'}
        </p>
        <p className="mt-1.5 text-xs text-[#64748b]">
          {attentionBreakdown}
        </p>
      </div>
    </section>
  );
};
