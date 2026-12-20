import React from 'react';
import { WeatherTelemetry } from '../types/arvum';

interface WeatherPanelProps {
  weather: WeatherTelemetry;
}

export const WeatherPanel: React.FC<WeatherPanelProps> = ({ weather }) => {
  return (
    <section
      aria-labelledby="weather-panel-title"
      className="rounded-xl border border-[#e2e8f0] bg-white p-5 sm:p-6"
    >
      <div className="flex flex-wrap items-start justify-between gap-2 pb-4 border-b border-[#e2e8f0]">
        <div>
          <h2
            id="weather-panel-title"
            className="font-display text-lg font-bold text-[#0f172a]"
          >
            Local Weather Conditions
          </h2>
          <p className="mt-1 text-xs font-medium text-[#064e3b]">
            {weather.sourceLabel}
          </p>
        </div>

        {/* Minimal inline weather glyph */}
        <div
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-lg bg-[#f1f5f9] text-[#064e3b]"
          aria-hidden="true"
        >
          {weather.rainfallForecastMm >= 5 ? (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <path d="M16 13a4 4 0 0 0-7.7-1.4A3 3 0 0 0 6 17h10a3 3 0 0 0 0-6z" />
              <path d="M8 20l1-2M12 20l1-2M16 20l1-2" stroke="#2563eb" />
            </svg>
          ) : (
            <svg viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round">
              <circle cx="10" cy="10" r="3.5" />
              <path d="M10 3v1.5M10 15.5V17M3 10h1.5M15.5 10H17M5 5l1.1 1.1M13.9 13.9L15 15" />
              <path d="M13 18h6a2.5 2.5 0 0 0 .4-4.96 3.5 3.5 0 0 0-6.64 1.16A2 2 0 0 0 13 18z" fill="#f1f5f9" />
            </svg>
          )}
        </div>
      </div>

      <dl className="mt-4 grid grid-cols-2 sm:grid-cols-4 gap-x-4 gap-y-4">
        <div className="flex flex-col justify-between">
          <dt className="text-xs text-[#64748b] whitespace-nowrap">Temperature</dt>
          <dd className="mt-1 font-mono text-xl font-semibold text-[#0f172a] tabular-nums">
            {weather.temperatureC}°C
          </dd>
        </div>

        <div className="flex flex-col justify-between">
          <dt className="text-xs text-[#64748b] whitespace-nowrap">Relative Humidity</dt>
          <dd className="mt-1 font-mono text-xl font-semibold text-[#0f172a] tabular-nums">
            {weather.humidityPct}%
          </dd>
        </div>

        <div className="flex flex-col justify-between">
          <dt className="text-xs text-[#64748b] whitespace-nowrap">Rain (24h)</dt>
          <dd
            className={`mt-1 font-mono text-xl font-semibold tabular-nums whitespace-nowrap ${
              weather.rainfallForecastMm >= 5 ? 'text-blue-700' : 'text-[#0f172a]'
            }`}
            data-testid="weather-rainfall"
          >
            {weather.rainfallForecastMm} mm
          </dd>
        </div>

        <div className="flex flex-col justify-between">
          <dt className="text-xs text-[#64748b] whitespace-nowrap">Wind Speed</dt>
          <dd className="mt-1 font-mono text-xl font-semibold text-[#0f172a] tabular-nums whitespace-nowrap">
            {weather.windSpeedKmh} km/h
          </dd>
        </div>
      </dl>

      <div className="mt-4 pt-3.5 border-t border-[#e2e8f0] flex flex-wrap items-center justify-between gap-2 text-xs">
        <span className="text-[#0f172a]">
          Conditions: <strong className="font-semibold">{weather.conditions}</strong>
        </span>
        <span className="text-[#64748b]">
          No live weather API connected · Synced with Demo Controls
        </span>
      </div>
    </section>
  );
};
