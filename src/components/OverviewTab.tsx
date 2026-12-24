import React, { useState } from 'react';
import {
  FieldRecord,
  RecommendationResult,
  SystemMode,
  WeatherState,
} from '../types/arvum';
import {
  classifySoilPh,
  getEffectiveSensorStatus,
  getStatusStyles,
} from '../utils/recommendation';
import { EvaluationRationalePanel } from './EvaluationRationalePanel';

interface OverviewTabProps {
  fields: FieldRecord[];
  evaluations: Record<string, RecommendationResult>;
  summary: {
    totalAreaHectares: number;
    fieldsMonitored: number;
    irrigateCount: number;
    waitCount: number;
    reviewCount: number;
  };
  weather: WeatherState;
  systemMode: SystemMode;
  onSelectField: (fieldId: string) => void;
  onOpenApproval: (fieldId: string) => void;
  onOpenAddField: () => void;
}

export const OverviewTab: React.FC<OverviewTabProps> = ({
  fields,
  evaluations,
  summary,
  weather,
  systemMode,
  onSelectField,
  onOpenApproval,
  onOpenAddField,
}) => {
  const [expandedIds, setExpandedIds] = useState<Record<string, boolean>>({});

  const toggleRationale = (fieldId: string) => {
    setExpandedIds((prev) => ({ ...prev, [fieldId]: !prev[fieldId] }));
  };

  return (
    <div className="space-y-5">
      {/* 5 Summary KPI Cards */}
      <section aria-label="Farm overview KPIs" className="grid grid-cols-2 lg:grid-cols-5 gap-3.5">
        <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
          <p className="text-xs font-medium text-[#64748b]">Total Area</p>
          <p
            className="mt-1.5 font-display text-2xl font-bold text-[#0f172a] tabular-nums"
            data-testid="kpi-total-area"
          >
            {summary.totalAreaHectares.toFixed(1)} ha
          </p>
          <p className="mt-1 text-[11px] text-[#64748b]">Registered fields sum</p>
        </div>

        <div className="rounded-xl border border-[#e2e8f0] bg-white p-4">
          <p className="text-xs font-medium text-[#64748b]">Fields Monitored</p>
          <p
            className="mt-1.5 font-display text-2xl font-bold text-[#0f172a] tabular-nums"
            data-testid="kpi-fields-monitored"
          >
            {summary.fieldsMonitored}
          </p>
          <p className="mt-1 text-[11px] text-[#64748b]">
            Rain (24h): {weather.weatherAvailable ? `${weather.rainfallMm} mm` : 'Unavailable'}
          </p>
        </div>

        <div className="rounded-xl border border-emerald-200 bg-emerald-50/45 p-4">
          <p className="text-xs font-medium text-[#064e3b]">IRRIGATE</p>
          <p
            className="mt-1.5 font-display text-2xl font-bold text-[#064e3b] tabular-nums"
            data-testid="kpi-irrigate"
          >
            {summary.irrigateCount}
          </p>
          <p className="mt-1 text-[11px] text-[#064e3b]/80">Requires farmer review</p>
        </div>

        <div className="rounded-xl border border-blue-200 bg-blue-50/45 p-4">
          <p className="text-xs font-medium text-blue-900">WAIT</p>
          <p
            className="mt-1.5 font-display text-2xl font-bold text-blue-900 tabular-nums"
            data-testid="kpi-wait"
          >
            {summary.waitCount}
          </p>
          <p className="mt-1 text-[11px] text-blue-900/80">Adequate / rain hold</p>
        </div>

        <div className="col-span-2 lg:col-span-1 rounded-xl border border-amber-200 bg-amber-50/45 p-4">
          <p className="text-xs font-medium text-amber-900">REVIEW</p>
          <p
            className="mt-1.5 font-display text-2xl font-bold text-amber-900 tabular-nums"
            data-testid="kpi-review"
          >
            {summary.reviewCount}
          </p>
          <p className="mt-1 text-[11px] text-amber-900/80">Sensor / ADC / calibration</p>
        </div>
      </section>

      {/* Weather Strip */}
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[#e2e8f0] bg-white px-4 py-3 text-xs">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
          <span className="font-semibold text-[#064e3b]">{weather.stationLabel}</span>
          {weather.weatherAvailable ? (
            <>
              <span className="text-[#0f172a] font-mono tabular-nums">
                {weather.temperatureC}°C · {weather.humidityPct}% RH · {weather.windSpeedKmh} km/h
              </span>
              <span
                className={`font-mono font-semibold tabular-nums ${
                  (weather.rainfallMm ?? 0) >= 5 ? 'text-blue-700' : 'text-[#0f172a]'
                }`}
              >
                24h Rain: {weather.rainfallMm} mm ({weather.conditions})
              </span>
            </>
          ) : (
            <span className="font-semibold text-amber-800">
              Incomplete Weather Data — ETo unavailable; Static Soil Depletion Threshold active
            </span>
          )}
        </div>
        <span className="text-[11px] text-[#64748b] font-mono">
          [FAO-56 Literature Derived] · [Demonstration Benchmark] · [Provisional]
        </span>
      </div>

      {/* Dynamic Field Cards Grid */}
      {fields.length === 0 ? (
        <div className="rounded-xl border border-[#e2e8f0] bg-white p-10 text-center">
          <h2 className="font-display text-lg font-bold text-[#0f172a]">
            No fields registered yet
          </h2>
          <p className="mt-1 text-sm text-[#64748b]">
            Register your first plot to generate deterministic irrigation advisories.
          </p>
          <button
            type="button"
            onClick={onOpenAddField}
            className="mt-4 rounded-lg bg-[#064e3b] px-4 py-2 text-sm font-semibold text-white hover:bg-[#053f30]"
          >
            Open Field Manager
          </button>
        </div>
      ) : (
        <section
          aria-label="Registered fields"
          className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-5 items-start"
        >
          {fields.map((field) => {
            const evalRes = evaluations[field.id];
            const styles = getStatusStyles(evalRes.status);
            const effSensorStatus = getEffectiveSensorStatus(field, systemMode);
            const isOffline = effSensorStatus === 'offline';
            const phClass = classifySoilPh(field.soilPh);
            const { soilIntelligence, cropIntelligence, dataIntegrity, weatherIntelligence } = evalRes.diagnostics;
            const barWidth = isOffline ? 0 : Math.max(0, Math.min(100, field.moisture));
            const isExpanded = Boolean(expandedIds[field.id]);

            return (
              <article
                key={field.id}
                className="flex flex-col rounded-xl border border-[#e2e8f0] bg-white p-5 transition-colors hover:border-[#064e3b]/40"
              >
                {/* Header */}
                <div className="flex items-start justify-between gap-3">
                  <button
                    type="button"
                    onClick={() => onSelectField(field.id)}
                    className="text-left group min-w-0 focus-visible:outline-2 focus-visible:outline-[#10b981] rounded"
                  >
                    <h2 className="font-display text-base font-bold text-[#0f172a] group-hover:text-[#064e3b] transition-colors">
                      {field.name}
                    </h2>
                    <p className="mt-0.5 text-xs text-[#64748b]">
                      {field.cropType} · {field.variety}
                    </p>
                  </button>

                  <span
                    className={`rounded-md border px-2 py-0.5 font-display text-[11px] font-bold tracking-wide whitespace-nowrap shrink-0 ${styles.badgeBg}`}
                    data-testid={`field-status-${field.id}`}
                  >
                    {styles.label}
                  </span>
                </div>

                {/* Metadata row */}
                <div className="mt-3 min-h-[34px] flex flex-wrap content-start items-center gap-x-2 gap-y-0.5 text-[11px] text-[#64748b]">
                  <span>{cropIntelligence.stageDisplayLabel}</span>
                  <span aria-hidden="true">·</span>
                  <span>{field.soilType}</span>
                  {field.soilPh !== null && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="font-mono tabular-nums" title="Diagnostic only — never triggers irrigation">
                        pH {field.soilPh} ({phClass})
                      </span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums">
                    {field.areaValue}{' '}
                    {field.areaValue === 1
                      ? field.areaUnit.replace(/s$/, '')
                      : field.areaUnit}
                  </span>
                </div>

                {/* Horizontal Moisture Instrument Bar */}
                <div className="mt-4 pt-3.5 border-t border-[#e2e8f0]">
                  <div className="flex items-baseline justify-between gap-2 mb-1.5">
                    <span className="text-xs font-medium text-[#0f172a]">
                      Moisture VWC{' '}
                      <span className="font-mono text-[10px] font-semibold text-[#64748b]">
                        {dataIntegrity.dataConfidenceLabel}
                      </span>
                    </span>
                    <span className="font-display text-xl font-bold text-[#0f172a] tabular-nums">
                      {isOffline ? 'Offline' : `${field.moisture}%`}
                    </span>
                  </div>

                  <div className="relative h-2.5 w-full rounded-full bg-[#e2e8f0] overflow-visible">
                    <div
                      className="h-full rounded-full transition-all duration-200"
                      style={{
                        width: `${barWidth}%`,
                        backgroundColor: styles.accentHex,
                      }}
                    />
                    <div
                      className="absolute -top-1 bottom-[-4px] w-0.5 bg-[#0f172a]"
                      style={{ left: `${soilIntelligence.fcPct}%` }}
                      title={`Provisional Field Capacity (FC): ${soilIntelligence.fcPct}%`}
                    />
                  </div>
                  <div className="mt-1.5 flex items-center justify-between text-[11px] text-[#64748b]">
                    <span className="font-mono tabular-nums">
                      Depl. {isOffline ? '—' : `${soilIntelligence.depletionPctOfAWC}%`} ·{' '}
                      {weatherIntelligence.etAvailable
                        ? `ETc ${weatherIntelligence.etcMmDay} mm/d`
                        : 'ETc N/A'}
                    </span>
                    <span className="font-mono tabular-nums">{dataIntegrity.calibrationStatus === 'CALIBRATED' ? field.lastUpdated : dataIntegrity.calibrationStatus}</span>
                  </div>
                </div>

                {/* Core Rationale Box */}
                <div className={`mt-3.5 rounded-lg border p-3 text-xs leading-relaxed ${styles.bg} ${styles.border} ${styles.text}`}>
                  <p className="font-medium text-[#0f172a]">{evalRes.explanation}</p>
                  {!cropIntelligence.isVarietySpecific && (
                    <p className="mt-1 text-[10px] font-medium text-amber-900">
                      {cropIntelligence.varietyProfileLabel}
                    </p>
                  )}
                  {field.approvalAction === 'Approved' && evalRes.status === 'IRRIGATE' && (
                    <p className="mt-1.5 font-semibold text-[#064e3b]">
                      Farmer Approved · Signal Ready (Demo only — no pump connected)
                    </p>
                  )}
                  {field.approvalAction === 'Dismissed' && evalRes.status === 'IRRIGATE' && (
                    <p className="mt-1.5 font-semibold text-[#0f172a]">
                      Recommendation Dismissed by Farmer
                    </p>
                  )}
                </div>

                {/* Expandable Diagnostic Calculation Trace */}
                <div className="mt-3">
                  <button
                    type="button"
                    onClick={() => toggleRationale(field.id)}
                    aria-expanded={isExpanded}
                    className="flex w-full items-center justify-between rounded-md border border-[#e2e8f0] bg-[#f8fafc] px-2.5 py-1.5 text-[11px] font-semibold text-[#064e3b] hover:bg-[#f1f5f9] transition-colors"
                  >
                    <span>Diagnostic Calculation Trace</span>
                    <span aria-hidden="true" className="font-mono">
                      {isExpanded ? '−' : '+'}
                    </span>
                  </button>
                  {isExpanded && (
                    <div className="mt-2">
                      <EvaluationRationalePanel recommendation={evalRes} compact />
                    </div>
                  )}
                </div>

                {/* Footer Actions */}
                <div className="mt-auto pt-4 flex items-center gap-2">
                  {evalRes.status === 'IRRIGATE' ? (
                    <button
                      type="button"
                      onClick={() => onOpenApproval(field.id)}
                      className="flex-1 rounded-lg bg-[#064e3b] px-3 py-2 text-xs font-semibold text-white hover:bg-[#053f30] transition-colors whitespace-nowrap"
                    >
                      Review & Authorise
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={() => onSelectField(field.id)}
                      className="flex-1 rounded-lg border border-[#e2e8f0] bg-[#f8fafc] px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap"
                    >
                      View Field Details
                    </button>
                  )}
                  {evalRes.status === 'IRRIGATE' && (
                    <button
                      type="button"
                      onClick={() => onSelectField(field.id)}
                      className="rounded-lg border border-[#e2e8f0] bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors whitespace-nowrap"
                    >
                      Details
                    </button>
                  )}
                </div>
              </article>
            );
          })}
        </section>
      )}
    </div>
  );
};
