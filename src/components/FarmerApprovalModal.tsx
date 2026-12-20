import React, { useEffect, useRef } from 'react';
import {
  PlotProfile,
  RainfallOption,
  RecommendationResult,
} from '../types/arvum';

interface FarmerApprovalModalProps {
  open: boolean;
  plot: PlotProfile | null;
  effectiveMoisture: number;
  threshold: number;
  rainfallForecast: RainfallOption;
  recommendation: RecommendationResult | null;
  onConfirm: () => void;
  onDismiss: () => void;
  onClose: () => void;
}

export const FarmerApprovalModal: React.FC<FarmerApprovalModalProps> = ({
  open,
  plot,
  effectiveMoisture,
  threshold,
  rainfallForecast,
  recommendation,
  onConfirm,
  onDismiss,
  onClose,
}) => {
  const dialogRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKey);
    dialogRef.current?.focus();
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open || !plot || !recommendation) return null;

  const isReviewBlocked = recommendation.status === 'REVIEW';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/50 p-4 backdrop-blur-[2px]"
      role="dialog"
      aria-modal="true"
      aria-labelledby="approval-modal-title"
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div
        ref={dialogRef}
        tabIndex={-1}
        className="w-full max-w-lg rounded-xl border border-[#e2e8f0] bg-white p-6 shadow-xl outline-none"
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-[#e2e8f0]">
          <div>
            <p className="text-xs font-medium text-[#064e3b]">
              Farmer Decision Review · {plot.code}
            </p>
            <h2
              id="approval-modal-title"
              className="mt-1 font-display text-xl font-bold text-[#0f172a]"
            >
              {plot.name} — Irrigation Authorisation
            </h2>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Close review modal"
            className="rounded-lg p-1.5 text-[#64748b] hover:bg-[#f1f5f9] hover:text-[#0f172a] transition-colors"
          >
            <svg viewBox="0 0 20 20" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round">
              <path d="M5 5l10 10M15 5L5 15" />
            </svg>
          </button>
        </div>

        {/* Summary data grid */}
        <dl className="mt-4 grid grid-cols-3 gap-3 rounded-lg bg-[#f8fafc] border border-[#e2e8f0] p-3.5">
          <div>
            <dt className="text-[11px] text-[#64748b]">Current Moisture</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {effectiveMoisture}%
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[#64748b]">Threshold</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {threshold}%
            </dd>
          </div>
          <div>
            <dt className="text-[11px] text-[#64748b]">24h Rain Forecast</dt>
            <dd className="mt-0.5 font-mono text-base font-bold text-[#0f172a] tabular-nums">
              {rainfallForecast} mm
            </dd>
          </div>
        </dl>

        {/* Recommendation Explanation */}
        <div className="mt-4">
          <p className="text-xs font-semibold text-[#0f172a]">
            Recommendation Explanation ({recommendation.status})
          </p>
          <p className="mt-1 text-sm text-[#64748b] leading-relaxed">
            {recommendation.explanation}
          </p>
        </div>

        {/* Explicit Farmer Authority Reminder */}
        <div className="mt-4 rounded-lg border border-emerald-200 bg-emerald-50/70 p-3.5">
          <p className="text-xs font-semibold text-[#064e3b]">
            Farmer Retains Final Authority
          </p>
          <p className="mt-1 text-xs text-[#064e3b]/90 leading-relaxed">
            ARVUM is strictly a decision-support tool and never autonomously initiates irrigation. Confirming here only records your decision in this prototype — no physical pump or irrigation valve is connected.
          </p>
        </div>

        {/* Actions */}
        <div className="mt-6 flex flex-col-reverse sm:flex-row sm:justify-end gap-2.5">
          <button
            type="button"
            onClick={onDismiss}
            className="rounded-lg border border-[#e2e8f0] bg-white px-4 py-2.5 text-sm font-semibold text-[#0f172a] hover:bg-[#f1f5f9] transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={onConfirm}
            disabled={isReviewBlocked}
            className="rounded-lg bg-[#064e3b] px-4 py-2.5 text-sm font-semibold text-white hover:bg-[#053f30] disabled:opacity-40 disabled:cursor-not-allowed transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#10b981]"
          >
            Confirm Irrigation
          </button>
        </div>
      </div>
    </div>
  );
};
