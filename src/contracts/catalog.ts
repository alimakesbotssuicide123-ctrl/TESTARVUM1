/**
 * ARVUM Phase 1A — Versioned Agronomic Catalogue Contracts
 *
 * Read-only, deep-frozen wrapper around Stage 5A static benchmarks.
 * Does NOT modify any formulas, thresholds, Kc values, or soil parameters
 * in src/data/simulationData.ts.
 *
 * NOTE: Every entry in benchmark version '2026.1-provisional' is PROVISIONAL
 * (literature-derived or demonstration benchmark) — NOT field-validated
 * production agronomic data.
 */

import {
  CROP_BENCHMARKS,
  SOIL_BENCHMARKS,
  getCropBenchmark,
  getSoilBenchmark,
  resolveVarietyProfile,
} from '../data/simulationData';
import type { ParameterSourceTag, SoilType } from '../types/arvum';
import type { GrowthStage, VarietyMatchStatus } from './entities';

export const BENCHMARK_VERSION_ID = '2026.1-provisional' as const;

export interface BenchmarkVersion {
  readonly versionId: string;
  readonly status: 'PROVISIONAL' | 'VALIDATED' | 'SUPERSEDED';
  /**
   * Freeze timestamp of this provisional catalogue snapshot in ARVUM;
   * NOT an external agronomic literature publication date.
   */
  readonly publishedAtUtc: string;
}

export interface CropStageProfile {
  readonly stage: GrowthStage;
  readonly displayLabel: string;
  readonly madMinPct: number;
  readonly madMaxPct: number;
  readonly madTargetPct: number;
  readonly kcValue: number;
  readonly kcMin: number;
  readonly kcMax: number;
  readonly benchmarkTag: ParameterSourceTag;
}

export interface CropProfile {
  readonly cropProfileId: string;
  readonly benchmarkVersion: string;
  readonly cropType: string;
  readonly varietyName: string;
  readonly isVarietySpecific: boolean;
  /** True when any stage uses '[Demonstration Benchmark]' or '[Provisional]'. */
  readonly isDemonstrationOrProvisional: boolean;
  readonly profileLabel: string;
  readonly region: string;
  readonly stages: Readonly<Record<GrowthStage, CropStageProfile>>;
}

export interface SoilProfile {
  readonly soilProfileId: string;
  readonly benchmarkVersion: string;
  readonly soilType: SoilType;
  readonly label: string;
  readonly fcPct: number;
  readonly pwpPct: number;
  readonly awcPct: number;
  readonly infiltrationFactor: number;
  readonly drainageClass: string;
  readonly benchmarkTag: ParameterSourceTag;
  readonly isDemonstrationOrProvisional: boolean;
}

function deepCloneStages(
  stages: Record<GrowthStage, CropStageProfile>
): Readonly<Record<GrowthStage, CropStageProfile>> {
  const cloned: Record<GrowthStage, CropStageProfile> = {
    Initial: Object.freeze({ ...stages.Initial }),
    Vegetative: Object.freeze({ ...stages.Vegetative }),
    'Flowering/Fruit Set': Object.freeze({ ...stages['Flowering/Fruit Set'] }),
    Ripening: Object.freeze({ ...stages.Ripening }),
  };
  return Object.freeze(cloned);
}

function hasDemoOrProvisionalStage(
  stages: Readonly<Record<GrowthStage, CropStageProfile>>
): boolean {
  return Object.values(stages).some(
    (st) =>
      st.benchmarkTag === '[Demonstration Benchmark]' ||
      st.benchmarkTag === '[Provisional]'
  );
}

function slugify(value: string): string {
  return value
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

export function buildCropProfileId(
  cropType: string,
  varietyOrGeneric: string
): string {
  return `crop:${slugify(cropType)}:${slugify(varietyOrGeneric)}`;
}

export function buildSoilProfileId(soilType: SoilType): string {
  return `soil:${slugify(soilType)}`;
}

export const CURRENT_BENCHMARK_VERSION: BenchmarkVersion = Object.freeze({
  versionId: BENCHMARK_VERSION_ID,
  status: 'PROVISIONAL',
  publishedAtUtc: '2026-12-26T00:00:00.000Z',
});

export const SOIL_CATALOG: Readonly<Record<string, SoilProfile>> = Object.freeze(
  Object.fromEntries(
    Object.values(SOIL_BENCHMARKS).map((s) => {
      const id = buildSoilProfileId(s.soilType);
      return [
        id,
        Object.freeze({
          soilProfileId: id,
          benchmarkVersion: BENCHMARK_VERSION_ID,
          soilType: s.soilType,
          label: s.label,
          fcPct: s.fcPct,
          pwpPct: s.pwpPct,
          awcPct: s.awcPct,
          infiltrationFactor: s.infiltrationFactor,
          drainageClass: s.drainageClass,
          benchmarkTag: s.benchmarkTag,
          isDemonstrationOrProvisional:
            s.benchmarkTag === '[Demonstration Benchmark]' ||
            s.benchmarkTag === '[Provisional]',
        } satisfies SoilProfile),
      ];
    })
  )
);

export const CROP_CATALOG: Readonly<Record<string, CropProfile>> = Object.freeze(
  (() => {
    const entries: Array<[string, CropProfile]> = [];

    for (const crop of Object.values(CROP_BENCHMARKS)) {
      for (const variety of Object.values(crop.varieties)) {
        const id = buildCropProfileId(crop.cropType, variety.varietyName);
        const stages = deepCloneStages(variety.stages);
        entries.push([
          id,
          Object.freeze({
            cropProfileId: id,
            benchmarkVersion: BENCHMARK_VERSION_ID,
            cropType: crop.cropType,
            varietyName: variety.varietyName,
            isVarietySpecific: variety.isVarietySpecific,
            isDemonstrationOrProvisional: hasDemoOrProvisionalStage(stages),
            profileLabel: variety.profileLabel,
            region: crop.region,
            stages,
          } satisfies CropProfile),
        ]);
      }

      const genericId = buildCropProfileId(crop.cropType, 'generic');
      const genericStages = deepCloneStages(crop.genericProfile.stages);
      entries.push([
        genericId,
        Object.freeze({
          cropProfileId: genericId,
          benchmarkVersion: BENCHMARK_VERSION_ID,
          cropType: crop.cropType,
          varietyName: crop.genericProfile.varietyName,
          isVarietySpecific: false,
          isDemonstrationOrProvisional: hasDemoOrProvisionalStage(genericStages),
          profileLabel: crop.genericProfile.profileLabel,
          region: crop.region,
          stages: genericStages,
        } satisfies CropProfile),
      ]);
    }

    return Object.fromEntries(entries);
  })()
);

export interface ResolvedCatalogRefs {
  readonly benchmarkVersion: string;
  readonly cropProfile: CropProfile;
  readonly soilProfile: SoilProfile;
  /**
   * 'EXACT' indicates an exact lookup match in the catalogue at benchmarkVersion,
   * NOT field-validated agronomic truth. Inspect isDemonstrationOrProvisional and
   * stage benchmarkTag to determine evidentiary status.
   */
  readonly varietyMatchStatus: VarietyMatchStatus;
}

/**
 * Resolves canonical versioned catalogue IDs and explicit fallback status
 * from legacy/user cropType, variety, and soilType labels without mutating
 * any benchmark values.
 */
export function resolveCatalogRefs(params: {
  cropType: string;
  variety: string;
  soilType: SoilType;
}): ResolvedCatalogRefs {
  const normalizedCropType = params.cropType.trim();
  const cropBench = getCropBenchmark(normalizedCropType);
  const cropMatchedExactly =
    cropBench.cropType.toLowerCase() === normalizedCropType.toLowerCase();
  const profile = resolveVarietyProfile(normalizedCropType, params.variety);

  const cropProfileId = profile.isVarietySpecific
    ? buildCropProfileId(cropBench.cropType, profile.varietyName)
    : buildCropProfileId(cropBench.cropType, 'generic');

  const varietyMatchStatus: VarietyMatchStatus =
    cropMatchedExactly && profile.isVarietySpecific
      ? 'EXACT'
      : cropMatchedExactly && cropBench.cropType !== 'Other'
      ? 'GENERIC_FALLBACK'
      : 'CUSTOM_UNMATCHED';

  const soilBench = getSoilBenchmark(params.soilType);
  const soilProfileId = buildSoilProfileId(soilBench.soilType);

  return Object.freeze({
    benchmarkVersion: BENCHMARK_VERSION_ID,
    cropProfile: CROP_CATALOG[cropProfileId],
    soilProfile: SOIL_CATALOG[soilProfileId],
    varietyMatchStatus,
  });
}
