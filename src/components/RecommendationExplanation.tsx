import React from 'react';
import { PlotApprovalRecord, RecommendationResult } from '../types/arvum';
import { getStatusPalette } from '../utils/recommendation';

interface RecommendationExplanationProps {
  recommendation: RecommendationResult;
  approval: PlotApprovalRecord;
  plotName: string;
}

export const RecommendationExplanation: React.FC<RecommendationExplanationProps> = ({
  recommendation,
  approval,
  plotName,
}) => {
  const palette = getStatusPalette(recommendation.status);

  return (
    <div className={`rounded-lg border p-3.5 ${palette.bg} ${palette.border}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span
            className={`inline-block h-2 w-2 rounded-full ${palette.dot}`}
            aria-hidden="true"
          />
          <span
            className={`font-display text-xs font-bold tracking-wide ${palette.text}`}
            data-testid={`recommendation-status-${plotName}`}
          >
            {palette.label}
          </span>
        </div>
        <span className="text-[11px] font-medium text-[#64748b]">
          {recommendation.ruleLabel}
        </span>
      </div>

      <p className="mt-2 text-sm text-[#0f172a] leading-relaxed">
        {recommendation.explanation}
      </p>

      {approval.status === 'AUTHORISED' && recommendation.status === 'IRRIGATE' && (
        <div className="mt-3 border-t border-emerald-200/80 pt-2.5">
          <p className="text-xs font-semibold text-[#064e3b]">
            Farmer Authorised · Signal Ready
          </p>
          <p className="mt-0.5 text-[11px] text-[#064e3b]/80">
            Demonstration only — no physical irrigation hardware is connected.
            {approval.updatedAt ? ` Recorded at ${approval.updatedAt}.` : ''}
          </p>
        </div>
      )}

      {approval.status === 'DISMISSED' && recommendation.status === 'IRRIGATE' && (
        <div className="mt-3 border-t border-slate-200 pt-2.5">
          <p className="text-xs font-semibold text-[#0f172a]">
            Recommendation Dismissed
          </p>
          <p className="mt-0.5 text-[11px] text-[#64748b]">
            Farmer opted not to authorise irrigation under current conditions.
            {approval.updatedAt ? ` Recorded at ${approval.updatedAt}.` : ''}
          </p>
        </div>
      )}
    </div>
  );
};
