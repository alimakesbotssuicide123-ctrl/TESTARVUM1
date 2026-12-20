import React, { useState } from 'react';
import {
  FAULT_PRESETS,
  RAINFALL_OPTIONS,
} from '../data/simulationData';
import {
  FaultType,
  PlotFaultState,
  RainfallOption,
} from '../types/arvum';

interface DemoControlsProps {
  expanded: boolean;
  onToggleExpanded: () => void;
  plotAMoisture: number;
  plotBMoisture: number;
  rainfallForecast: RainfallOption;
  plotAFault: PlotFaultState;
  plotBFault: PlotFaultState;
  onPlotAMoistureChange: (val: number) => void;
  onPlotBMoistureChange: (val: number) => void;
  onRainfallChange: (val: RainfallOption) => void;
  onSimulateFault: (plotId: 'plot-a' | 'plot-b', type: Exclude<FaultType, 'NONE'>) => void;
  onClearFault: (plotId: 'plot-a' | 'plot-b') => void;
  onResetAll: () => void;
}

export const DemoControls: React.FC<DemoControlsProps> = ({
  expanded,
  onToggleExpanded,
  plotAMoisture,
  plotBMoisture,
  rainfallForecast,
  plotAFault,
  plotBFault,
  onPlotAMoistureChange,
  onPlotBMoistureChange,
  onRainfallChange,
  onSimulateFault,
  onClearFault,
  onResetAll,
}) => {
  const [faultTargetPlot, setFaultTargetPlot] = useState<'plot-a' | 'plot-b'>('plot-a');
  const [faultAnomalyType, setFaultAnomalyType] = useState<Exclude<FaultType, 'NONE'>>('LOW_ANOMALY');

  const activeTargetFault = faultTargetPlot === 'plot-a' ? plotAFault : plotBFault;
  const anyFaultActive = plotAFault.active || plotBFault.active;

  return (
    <section
      aria-labelledby="demo-controls-heading"
      className="rounded-xl border border-[#e2e8f0] bg-white"
    >
      {/* Expandable Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 px-5 py-3.5 sm:px-6">
        <div>
          <h2
            id="demo-controls-heading"
            className="font-display text-base font-bold text-[#0f172a]"
          >
            Interactive Demo Controls
          </h2>
          <p className="mt-0.5 text-xs text-[#64748b]">
            Adjust simulated soil moisture, rainfall forecast, or inject sensor faults to inspect rule evaluation.
          </p>
        </div>

        <div className="flex items-center gap-2.5 shrink-0">
          <button
            type="button"
            onClick={onResetAll}
            className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3 py-1.5 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
          >
            Reset Demonstration
          </button>

          <button
            type="button"
            onClick={onToggleExpanded}
            aria-expanded={expanded}
            aria-controls="demo-controls-body"
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#064e3b] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#053f30] transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
          >
            <span>{expanded ? 'Hide Controls' : 'Expand Controls'}</span>
            <svg
              viewBox="0 0 20 20"
              className={`h-3.5 w-3.5 transition-transform duration-150 ${expanded ? 'rotate-180' : ''}`}
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
            >
              <path d="M5 7.5L10 12.5L15 7.5" />
            </svg>
          </button>
        </div>
      </div>

      {/* Body */}
      {expanded && (
        <div
          id="demo-controls-body"
          className="border-t border-[#e2e8f0] px-5 py-5 sm:px-6 bg-[#f8fafc]/60 rounded-b-xl"
        >
          <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
            {/* Column 1: Soil Moisture Sliders */}
            <div className="space-y-5">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a]">
                  Simulated Soil Moisture Sliders
                </h3>
                <p className="text-[11px] text-[#64748b] mt-0.5">
                  Adjusts normal sensor readings independently of fault injection.
                </p>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="slider-plot-a" className="text-xs font-medium text-[#0f172a]">
                    Plot A · North Plot
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#064e3b] tabular-nums">
                    {plotAMoisture}%
                    {plotAFault.active ? ' (overridden)' : ''}
                  </span>
                </div>
                <input
                  id="slider-plot-a"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={plotAMoisture}
                  disabled={plotAFault.active}
                  onChange={(e) => onPlotAMoistureChange(Number(e.target.value))}
                  className="arvum-slider"
                />
                <div className="mt-1 flex justify-between text-[10px] font-mono text-[#64748b]">
                  <span>0%</span>
                  <span>50%</span>
                  <span>100%</span>
                </div>
              </div>

              <div>
                <div className="flex items-center justify-between mb-1.5">
                  <label htmlFor="slider-plot-b" className="text-xs font-medium text-[#0f172a]">
                    Plot B · South Plot
                  </label>
                  <span className="font-mono text-xs font-semibold text-[#064e3b] tabular-nums">
                    {plotBMoisture}%
                    {plotBFault.active ? ' (overridden)' : ''}
                  </span>
                </div>
                <input
                  id="slider-plot-b"
                  type="range"
                  min={0}
                  max={100}
                  step={1}
                  value={plotBMoisture}
                  disabled={plotBFault.active}
                  onChange={(e) => onPlotBMoistureChange(Number(e.target.value))}
                  className="arvum-slider"
                />
                <div className="mt-1 flex justify-between text-[10px] font-mono text-[#64748b]">
                  <span>0%</span>
                  <span>50%</span>
                  <span>100%</span>
                </div>
              </div>
            </div>

            {/* Column 2: Rainfall Forecast Selector */}
            <div className="lg:border-l lg:border-[#e2e8f0] lg:pl-6 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a]">
                  Rainfall Forecast (Next 24 Hours)
                </h3>
                <p className="text-[11px] text-[#64748b] mt-0.5">
                  Synchronises with the Weather Panel and Rule 2 (≥ 5 mm triggers WAIT on both plots).
                </p>
              </div>

              <div
                className="grid grid-cols-3 gap-2"
                role="group"
                aria-label="Rainfall forecast selector"
              >
                {RAINFALL_OPTIONS.map((option) => {
                  const selected = rainfallForecast === option;
                  return (
                    <button
                      key={option}
                      type="button"
                      onClick={() => onRainfallChange(option)}
                      aria-pressed={selected}
                      className={`rounded-lg border px-3 py-2.5 text-center font-mono text-xs font-semibold tabular-nums transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981] ${
                        selected
                          ? 'border-[#064e3b] bg-[#064e3b] text-white'
                          : 'border-[#e2e8f0] bg-white text-[#0f172a] hover:bg-[#f1f5f9]'
                      }`}
                    >
                      {option} mm
                    </button>
                  );
                })}
              </div>

              <p className="text-[11px] text-[#64748b] leading-relaxed">
                At <strong className="font-semibold text-[#0f172a]">0 mm</strong> and <strong className="font-semibold text-[#0f172a]">2 mm</strong>, recommendations depend on soil moisture against each plot’s baseline threshold. At <strong className="font-semibold text-[#0f172a]">10 mm</strong>, Rule 2 advises WAIT unless a sensor fault is active.
              </p>
            </div>

            {/* Column 3: Separate Sensor Fault Simulation */}
            <div className="lg:border-l lg:border-[#e2e8f0] lg:pl-6 space-y-4">
              <div>
                <h3 className="text-xs font-semibold text-[#0f172a]">
                  Sensor Fault Simulation
                </h3>
                <p className="text-[11px] text-[#64748b] mt-0.5">
                  Kept separate from slider inputs. Forces affected plot into REVIEW status.
                </p>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label htmlFor="fault-plot-select" className="block text-[11px] font-medium text-[#64748b] mb-1">
                    Target plot
                  </label>
                  <select
                    id="fault-plot-select"
                    value={faultTargetPlot}
                    onChange={(e) => setFaultTargetPlot(e.target.value as 'plot-a' | 'plot-b')}
                    className="w-full rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-2 text-xs font-medium text-[#0f172a] focus-visible:outline-2 focus-visible:outline-[#10b981]"
                  >
                    <option value="plot-a">Plot A · North Plot</option>
                    <option value="plot-b">Plot B · South Plot</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="fault-type-select" className="block text-[11px] font-medium text-[#64748b] mb-1">
                    Anomaly reading
                  </label>
                  <select
                    id="fault-type-select"
                    value={faultAnomalyType}
                    onChange={(e) =>
                      setFaultAnomalyType(e.target.value as Exclude<FaultType, 'NONE'>)
                    }
                    className="w-full rounded-lg border border-[#e2e8f0] bg-white px-2.5 py-2 text-xs font-medium text-[#0f172a] focus-visible:outline-2 focus-visible:outline-[#10b981]"
                  >
                    <option value="LOW_ANOMALY">{FAULT_PRESETS.LOW_ANOMALY.label}</option>
                    <option value="HIGH_ANOMALY">{FAULT_PRESETS.HIGH_ANOMALY.label}</option>
                  </select>
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() => onSimulateFault(faultTargetPlot, faultAnomalyType)}
                  className="flex-1 rounded-lg border border-amber-300 bg-amber-50 px-3 py-2 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
                >
                  Simulate Sensor Fault
                </button>
                {activeTargetFault.active && (
                  <button
                    type="button"
                    onClick={() => onClearFault(faultTargetPlot)}
                    className="rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap"
                  >
                    Reset Fault
                  </button>
                )}
              </div>

              {anyFaultActive && (
                <p className="text-[11px] font-medium text-amber-800">
                  Active fault:{' '}
                  {[
                    plotAFault.active ? `Plot A (${plotAFault.simulatedValue}%)` : null,
                    plotBFault.active ? `Plot B (${plotBFault.simulatedValue}%)` : null,
                  ]
                    .filter(Boolean)
                    .join(', ')}
                </p>
              )}
            </div>
          </div>
        </div>
      )}
    </section>
  );
};
