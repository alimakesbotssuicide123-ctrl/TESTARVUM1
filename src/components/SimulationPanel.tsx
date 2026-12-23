import React from 'react';
import { WEATHER_PRESETS } from '../data/simulationData';
import { FieldRecord, SystemMode, WeatherPreset } from '../types/arvum';
import { getDataSourceTag, getEffectiveSensorStatus } from '../utils/recommendation';

interface SimulationPanelProps {
  fields: FieldRecord[];
  systemMode: SystemMode;
  weatherPreset: WeatherPreset;
  compact?: boolean;
  onModeChange: (mode: SystemMode) => void;
  onWeatherChange: (preset: WeatherPreset) => void;
  onMoistureChange: (fieldId: string, moisture: number) => void;
  onToggleFault: (fieldId: string) => void;
  onResetReadings: () => void;
}

const MODES: Array<{ id: SystemMode; label: string; desc: string }> = [
  { id: 'simulation', label: 'Simulation Mode', desc: 'Interactive sliders · [SIMULATED]' },
  { id: 'manual', label: 'Manual Data Entry', desc: 'Typed field probe inputs · [MANUAL ENTRY]' },
  { id: 'live', label: 'Live ESP32 Mode', desc: 'Hardware check · Offline if unpaired' },
];

const WEATHER_BUTTONS: Array<{ id: WeatherPreset; label: string; detail: string }> = [
  { id: 'dry', label: 'Dry', detail: '0 mm · 32°C' },
  { id: 'drizzle', label: 'Drizzle', detail: '2.5 mm · 29°C' },
  { id: 'heavy_rain', label: 'Heavy Rain', detail: '12 mm · 25°C' },
];

export const SimulationPanel: React.FC<SimulationPanelProps> = ({
  fields,
  systemMode,
  weatherPreset,
  compact = false,
  onModeChange,
  onWeatherChange,
  onMoistureChange,
  onToggleFault,
  onResetReadings,
}) => {
  const weather = WEATHER_PRESETS[weatherPreset];

  return (
    <section
      aria-label="Hardware and simulation controls"
      className={`rounded-xl border border-[#e2e8f0] bg-white ${compact ? 'p-4 sm:p-5' : 'p-5 sm:p-6'}`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3 pb-4 border-b border-[#e2e8f0]">
        <div>
          <h2 className="font-display text-base sm:text-lg font-bold text-[#0f172a]">
            Hardware & Simulation Control Panel
          </h2>
          <p className="mt-0.5 text-xs text-[#64748b]">
            Switch operating mode, adjust field moisture readings, or simulate weather conditions. Simulated readings are never labelled as real sensors.
          </p>
        </div>

        <button
          type="button"
          onClick={onResetReadings}
          className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap"
        >
          Reset Readings & Weather
        </button>
      </div>

      {/* Mode Switch + Hardware Status + Weather Simulator */}
      <div className="mt-4 grid grid-cols-1 lg:grid-cols-3 gap-5">
        {/* Operating Mode */}
        <div className="space-y-2.5">
          <h3 className="text-xs font-semibold text-[#0f172a]">Operating Mode</h3>
          <div className="grid grid-cols-1 gap-2">
            {MODES.map((m) => {
              const selected = systemMode === m.id;
              return (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => onModeChange(m.id)}
                  aria-pressed={selected}
                  className={`rounded-lg border px-3 py-2 text-left transition-colors ${
                    selected
                      ? 'border-[#064e3b] bg-[#064e3b] text-white'
                      : 'border-[#e2e8f0] bg-[#f8fafc] text-[#0f172a] hover:bg-[#f1f5f9]'
                  }`}
                >
                  <p className="text-xs font-semibold">{m.label}</p>
                  <p className={`text-[11px] ${selected ? 'text-emerald-100' : 'text-[#64748b]'}`}>
                    {m.desc}
                  </p>
                </button>
              );
            })}
          </div>
        </div>

        {/* Weather Simulator */}
        <div className="space-y-2.5 lg:border-l lg:border-[#e2e8f0] lg:pl-5">
          <h3 className="text-xs font-semibold text-[#0f172a]">Weather Simulator</h3>
          <div className="grid grid-cols-3 gap-2">
            {WEATHER_BUTTONS.map((wb) => {
              const selected = weatherPreset === wb.id;
              return (
                <button
                  key={wb.id}
                  type="button"
                  onClick={() => onWeatherChange(wb.id)}
                  aria-pressed={selected}
                  className={`rounded-lg border px-2 py-2.5 text-center transition-colors ${
                    selected
                      ? 'border-[#064e3b] bg-[#064e3b] text-white'
                      : 'border-[#e2e8f0] bg-white text-[#0f172a] hover:bg-[#f1f5f9]'
                  }`}
                >
                  <p className="text-xs font-semibold">{wb.label}</p>
                  <p className={`text-[10px] font-mono tabular-nums mt-0.5 ${selected ? 'text-emerald-100' : 'text-[#64748b]'}`}>
                    {wb.detail}
                  </p>
                </button>
              );
            })}
          </div>
          <p className="text-[11px] text-[#64748b] leading-relaxed">
            Simulated station: <strong className="font-semibold text-[#0f172a]">{weather.conditions}</strong> · {weather.rainfallMm} mm expected in 24h · {weather.humidityPct}% RH. Rain ≥ 5.0 mm triggers Rule 2 (<span className="font-semibold text-blue-800">WAIT</span>).
          </p>
        </div>

        {/* Honest Hardware Connection Status */}
        <div className="space-y-2.5 lg:border-l lg:border-[#e2e8f0] lg:pl-5">
          <h3 className="text-xs font-semibold text-[#0f172a]">ESP32 Hardware Status</h3>
          <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3.5 space-y-2 text-xs">
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b]">ESP32 Wi-Fi Link</span>
              <span className="font-semibold text-amber-800">Offline (No Device)</span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b]">Telemetry Channel</span>
              <span className="font-semibold text-[#064e3b]">
                {systemMode === 'simulation'
                  ? 'Simulated'
                  : systemMode === 'manual'
                  ? 'Manual Entry'
                  : 'Offline / Standby'}
              </span>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span className="text-[#64748b]">Pump Relay Control</span>
              <span className="font-semibold text-[#64748b]">Not connected</span>
            </div>
            <p className="pt-2 border-t border-[#e2e8f0] text-[11px] text-[#64748b] leading-snug">
              Prototype safeguard: Live ESP32 Mode never fabricates sensor readings. Fields set to Live ESP32 Pin report <span className="font-semibold text-amber-800">REVIEW (Offline)</span> until hardware is paired.
            </p>
          </div>
        </div>
      </div>

      {/* Per-Field Real-Time Moisture Controls */}
      <div className="mt-5 pt-4 border-t border-[#e2e8f0]">
        <h3 className="text-xs font-semibold text-[#0f172a] mb-3">
          Per-Field Soil Moisture Controls ({fields.length} {fields.length === 1 ? 'Field' : 'Fields'})
        </h3>

        {fields.length === 0 ? (
          <p className="text-xs text-[#64748b]">No fields registered. Add fields in Field Manager.</p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
            {fields.map((field) => {
              const effStatus = getEffectiveSensorStatus(field, systemMode);
              const isOffline = effStatus === 'offline';
              const tag = getDataSourceTag(field.dataSource, systemMode);

              return (
                <div
                  key={field.id}
                  className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-3.5 space-y-2.5"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-xs font-semibold text-[#0f172a] truncate">{field.name}</p>
                      <p className="text-[10px] font-mono text-[#64748b]">
                        {tag} · Threshold {field.baselineThreshold}%
                      </p>
                    </div>
                    <span className="font-mono text-sm font-bold text-[#064e3b] tabular-nums shrink-0">
                      {isOffline ? 'Offline' : `${field.moisture}%`}
                    </span>
                  </div>

                  {systemMode === 'manual' ? (
                    <div className="flex items-center gap-2">
                      <label htmlFor={`manual-${field.id}`} className="text-[11px] text-[#64748b] whitespace-nowrap">
                        Enter %:
                      </label>
                      <input
                        id={`manual-${field.id}`}
                        type="number"
                        min={0}
                        max={100}
                        value={field.moisture}
                        onChange={(e) => {
                          const v = Math.max(0, Math.min(100, Number(e.target.value) || 0));
                          onMoistureChange(field.id, v);
                        }}
                        className="w-20 rounded border border-[#e2e8f0] bg-white px-2 py-1 font-mono text-xs tabular-nums text-[#0f172a]"
                      />
                    </div>
                  ) : (
                    <input
                      type="range"
                      min={0}
                      max={100}
                      value={field.moisture}
                      disabled={isOffline}
                      onChange={(e) => onMoistureChange(field.id, Number(e.target.value))}
                      className="arvum-slider"
                      aria-label={`Adjust moisture for ${field.name}`}
                    />
                  )}

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[10px] text-[#64748b]">
                      {isOffline
                        ? 'ESP32 offline · switch mode or source'
                        : field.sensorStatus === 'fault'
                        ? 'Simulated fault active'
                        : 'Nominal probe reading'}
                    </span>
                    <button
                      type="button"
                      disabled={isOffline}
                      onClick={() => onToggleFault(field.id)}
                      className={`rounded border px-2 py-0.5 text-[10px] font-semibold transition-colors disabled:opacity-40 whitespace-nowrap ${
                        field.sensorStatus === 'fault'
                          ? 'border-amber-400 bg-amber-100 text-amber-900'
                          : 'border-[#e2e8f0] bg-white text-[#64748b] hover:text-amber-800 hover:border-amber-300'
                      }`}
                    >
                      {field.sensorStatus === 'fault' ? 'Clear Fault' : 'Inject Fault'}
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </section>
  );
};
