import React from 'react';
import {
  PlotApprovalRecord,
  PlotFaultState,
  PlotProfile,
  RecommendationResult,
} from '../types/arvum';
import { MoistureGauge } from './MoistureGauge';
import { MoistureHistoryChart } from './MoistureHistoryChart';
import { RecommendationExplanation } from './RecommendationExplanation';

interface PlotCardProps {
  plot: PlotProfile;
  effectiveMoisture: number;
  threshold: number;
  lastUpdated: string;
  recommendation: RecommendationResult;
  faultState: PlotFaultState;
  approval: PlotApprovalRecord;
  onThresholdChange: (nextThreshold: number) => void;
  onOpenReview: () => void;
  onClearFault: () => void;
}

export const PlotCard: React.FC<PlotCardProps> = ({
  plot,
  effectiveMoisture,
  threshold,
  lastUpdated,
  recommendation,
  faultState,
  approval,
  onThresholdChange,
  onOpenReview,
  onClearFault,
}) => {
  const isSensorAnomaly = recommendation.status === 'REVIEW';
  const canAuthorise = recommendation.status === 'IRRIGATE';

  const sensorIntegrityLabel = faultState.active
    ? 'Fault (Simulated Anomaly)'
    : isSensorAnomaly
    ? 'Fault (Out-of-range Reading)'
    : 'Simulated · Nominal';

  return (
    <article
      className="flex flex-col rounded-xl border border-[#e2e8f0] bg-white p-5"
      aria-labelledby={`plot-title-${plot.id}`}
    >
      {/* Card header */}
      <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#e2e8f0]">
        <div>
          <p className="text-xs font-medium text-[#64748b]">
            {plot.code}{' '}
            <span className="text-slate-300" aria-hidden="true">·</span>{' '}
            {plot.areaLabel}
          </p>
          <h2
            id={`plot-title-${plot.id}`}
            className="mt-0.5 font-display text-xl font-bold text-[#0f172a]"
          >
            {plot.name}
          </h2>
          <p className="mt-0.5 text-sm text-[#64748b]">
            {plot.crop}{' '}
            <span className="text-slate-300" aria-hidden="true">·</span>{' '}
            {plot.growthStage}
          </p>
        </div>

        <div className="text-left sm:text-right">
          <p className="text-[11px] text-[#64748b]">Last reading</p>
          <p className="font-mono text-xs font-medium text-[#0f172a] tabular-nums">
            {lastUpdated}
          </p>
          <p
            className={`mt-1 text-[11px] font-medium ${
              faultState.active || isSensorAnomaly ? 'text-amber-700' : 'text-[#064e3b]'
            }`}
          >
            {sensorIntegrityLabel}
          </p>
        </div>
      </div>

      {/* Explicit Sensor Integrity Warning Banner when faulted */}
      {(faultState.active || isSensorAnomaly) && (
        <div
          role="alert"
          className="mt-3.5 flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-300 bg-amber-50 px-3.5 py-2.5"
        >
          <div className="min-w-0">
            <p className="text-xs font-semibold text-amber-900">
              Sensor Integrity Warning
            </p>
            <p className="text-xs text-amber-800 mt-0.5">
              {faultState.active
                ? `Fault injection active (${effectiveMoisture}% reading). Irrigation approval is locked until reset.`
                : `Reading (${effectiveMoisture}%) falls inside sensor fault limits (≤5% or ≥95%). Approval is locked.`}
            </p>
          </div>
          {faultState.active && (
            <button
              type="button"
              onClick={onClearFault}
              className="rounded-md border border-amber-400 bg-white px-2.5 py-1 text-xs font-semibold text-amber-900 hover:bg-amber-100 transition-colors whitespace-nowrap shrink-0 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-600"
            >
              Reset Fault
            </button>
          )}
        </div>
      )}

      {/* Moisture Gauge */}
      <div className="py-3">
        <MoistureGauge
          moisture={effectiveMoisture}
          threshold={threshold}
          status={recommendation.status}
          plotName={plot.name}
        />
      </div>

      {/* Configurable Demonstration Baseline Threshold */}
      <div className="border-t border-[#e2e8f0] pt-3.5 pb-3.5">
        <div className="flex items-center justify-between gap-3 mb-2">
          <label
            htmlFor={`threshold-${plot.id}`}
            className="text-xs font-medium text-[#0f172a]"
          >
            Demonstration Baseline Threshold
          </label>
          <span className="font-mono text-xs font-semibold text-[#064e3b] tabular-nums">
            {threshold}%
          </span>
        </div>
        <input
          id={`threshold-${plot.id}`}
          type="range"
          min={15}
          max={60}
          step={1}
          value={threshold}
          onChange={(e) => onThresholdChange(Number(e.target.value))}
          className="arvum-slider"
          aria-label={`${plot.name} demonstration baseline threshold percentage`}
        />
        <p className="mt-1.5 text-[11px] text-[#64748b]">
          Configurable baseline only — not a scientifically validated universal crop requirement.
        </p>
      </div>

      {/* Recommendation Explanation */}
      <div className="mb-4">
        <RecommendationExplanation
          recommendation={recommendation}
          approval={approval}
          plotName={plot.name}
        />
      </div>

      {/* Farmer action bar */}
      <div className="mb-5">
        {canAuthorise ? (
          <button
            type="button"
            onClick={onOpenReview}
            className="w-full rounded-lg bg-[#064e3b] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#053f30] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
          >
            {approval.status === 'AUTHORISED'
              ? 'Update Farmer Decision'
              : approval.status === 'DISMISSED'
              ? 'Review & Authorise Again'
              : 'Review & Authorise'}
          </button>
        ) : (
          <div className="flex items-center justify-between rounded-lg bg-[#f1f5f9] px-3.5 py-2.5 text-xs text-[#64748b]">
            <span>
              {recommendation.status === 'REVIEW'
                ? 'Irrigation authorisation disabled during REVIEW status'
                : 'No irrigation action requested while status is WAIT'}
            </span>
          </div>
        )}
      </div>

      {/* 7-Day History Chart */}
      <div className="mt-auto border-t border-[#e2e8f0] pt-4">
        <MoistureHistoryChart
          history={plot.history}
          currentMoisture={effectiveMoisture}
          threshold={threshold}
          plotName={plot.name}
        />
      </div>
    </article>
  );
};
