import React, { useEffect, useRef } from 'react';
import {
  FieldRecord,
  RecommendationResult,
  SystemMode,
  WeatherState,
} from '../types/arvum';
import {
  classifySoilPh,
  getDataSourceTag,
  getEffectiveSensorStatus,
  getStatusStyles,
} from '../utils/recommendation';
import { EvaluationRationalePanel } from './EvaluationRationalePanel';
import { MoistureGauge } from './MoistureGauge';
import { MoistureHistoryChart } from './MoistureHistoryChart';

interface FieldDetailModalProps {
  field: FieldRecord | null;
  recommendation: RecommendationResult | null;
  weather: WeatherState;
  systemMode: SystemMode;
  onClose: () => void;
  onOpenApproval: (fieldId: string) => void;
}

export const FieldDetailModal: React.FC<FieldDetailModalProps> = ({
  field,
  recommendation,
  weather,
  systemMode,
  onClose,
  onOpenApproval,
}) => {
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!field) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    ref.current?.focus();
    return () => window.removeEventListener('keydown', onKey);
  }, [field, onClose]);

  if (!field || !recommendation) return null;

  const styles = getStatusStyles(recommendation.status);
  const phClass = classifySoilPh(field.soilPh);
  const tag = getDataSourceTag(field.dataSource, systemMode);
  const effSensorStatus = getEffectiveSensorStatus(field, systemMode);
  const isOffline = effSensorStatus === 'offline';
  const { soilIntelligence, dataIntegrity } = recommendation.diagnostics;

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 p-4 backdrop-blur-[2px] overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="field-detail-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={ref}
        tabIndex={-1}
        className="w-full max-w-2xl max-h-[90vh] overflow-y-auto rounded-xl border border-[#e2e8f0] bg-white p-6 shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#e2e8f0]">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className={`rounded-md border px-2 py-0.5 font-display text-[11px] font-bold tracking-wide ${styles.badgeBg}`}>
                {styles.label}
              </span>
              <span className="font-mono text-[11px] font-semibold text-[#64748b]">
                {dataIntegrity.dataConfidenceLabel} · {tag}
              </span>
            </div>
            <h2 id="field-detail-title" className="mt-1.5 font-display text-xl font-bold text-[#0f172a]">
              {field.name}
            </h2>
            <p className="text-xs text-[#64748b] mt-0.5">
              {field.cropType} ({field.variety}) · {recommendation.diagnostics.cropIntelligence.stageDisplayLabel} · {field.irrigationMethod} Irrigation · {field.areaValue} {field.areaValue === 1 ? field.areaUnit.replace(/s$/, '') : field.areaUnit}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close field details"
            className="rounded-lg p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a]"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {/* Gauge + Next Step */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-5 items-center">
          <div className="flex justify-center">
            <MoistureGauge
              moisture={isOffline ? 0 : field.moisture}
              threshold={soilIntelligence.fcPct}
              status={recommendation.status}
              plotName={field.name}
            />
          </div>

          <div className={`rounded-lg border p-4 ${styles.bg} ${styles.border}`}>
            <p className="text-[11px] font-semibold text-[#64748b]">
              {recommendation.ruleLabel}
            </p>
            <p className="mt-1 text-sm font-semibold text-[#0f172a]">
              {recommendation.explanation}
            </p>
            <p className="mt-2.5 text-xs text-[#0f172a]/85 leading-relaxed">
              <strong className="font-semibold">Next step:</strong> {recommendation.nextStep}
            </p>
            <p className="mt-2 text-[11px] text-[#64748b]">
              Gauge tick indicates provisional Field Capacity ({soilIntelligence.fcPct}% VWC) for {field.soilType}.
            </p>
          </div>
        </div>

        {/* Full Diagnostic Calculation Trace */}
        <div className="mt-5">
          <h3 className="text-xs font-bold text-[#0f172a] mb-2">
            Diagnostic Calculation Trace & Audit Diagnostics
          </h3>
          <EvaluationRationalePanel recommendation={recommendation} />
        </div>

        {/* Soil & Weather Notes */}
        <div className="mt-5 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4">
            <h3 className="text-xs font-bold text-[#0f172a] mb-2">Soil Profile Notes</h3>
            <dl className="space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">Soil pH (diagnostic only)</dt>
                <dd className="font-mono font-medium text-[#0f172a] tabular-nums">
                  {field.soilPh !== null ? `${field.soilPh} (${phClass})` : 'Not specified'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">Drainage</dt>
                <dd className="font-medium text-[#0f172a] text-right">
                  {field.drainageNotes || soilIntelligence.drainageClass}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">Organic Matter</dt>
                <dd className="font-medium text-[#0f172a] text-right">
                  {field.organicMatterNotes || '—'}
                </dd>
              </div>
            </dl>
          </div>

          <div className="rounded-lg border border-[#e2e8f0] bg-[#f8fafc] p-4">
            <h3 className="text-xs font-bold text-[#0f172a] mb-2">Sensor & Source Metadata</h3>
            <dl className="space-y-1.5 text-xs">
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">Assigned Source</dt>
                <dd className="font-medium text-[#0f172a]">
                  {field.dataSource} ({field.esp32Pin})
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">ADC Value</dt>
                <dd className="font-mono font-medium text-[#0f172a] tabular-nums">
                  {dataIntegrity.adcValue === null ? 'Offline / Null' : `${dataIntegrity.adcValue} / 4095`}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-[#64748b]">Weather Feed</dt>
                <dd className="font-medium text-[#0f172a]">
                  {weather.weatherAvailable ? `${weather.conditions} (${weather.rainfallMm} mm)` : 'Incomplete / Unavailable'}
                </dd>
              </div>
            </dl>
          </div>
        </div>

        {/* 7-Day History Chart */}
        <div className="mt-5 pt-4 border-t border-[#e2e8f0]">
          <MoistureHistoryChart
            history={field.history}
            currentMoisture={isOffline ? 0 : field.moisture}
            threshold={soilIntelligence.fcPct}
            plotName={field.name}
          />
        </div>

        {/* Actions */}
        <div className="mt-5 pt-4 border-t border-[#e2e8f0] flex flex-wrap items-center justify-end gap-2.5">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2 text-xs font-semibold text-[#0f172a] hover:bg-[#f1f5f9]"
          >
            Close
          </button>
          {recommendation.status === 'IRRIGATE' && (
            <button
              type="button"
              onClick={() => {
                onClose();
                onOpenApproval(field.id);
              }}
              className="rounded-lg bg-[#064e3b] px-4 py-2 text-xs font-semibold text-white hover:bg-[#053f30]"
            >
              Review & Authorise
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
