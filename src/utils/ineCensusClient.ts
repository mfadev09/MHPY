import type {ParaguayDistrict} from '../data/paraguayDistricts';
import {apiUrl} from './apiBase';

export interface IneDistrictCensusStats {
  source: string;
  sourceUrl: string;
  censusYear: number;
  districtCode: string;
  districtNameIne: string;
  populationTotal: number;
  occupiedDwellings: number;
  totalDwellings: number;
  householdsTotal: number;
  declaredPersonsPerDwelling: number;
  personsPerOccupiedDwelling: number;
  personsPerTotalDwelling: number;
  occupancyRatePct: number;
  densityKm2: number | null;
  officialAreaKm2: number | null;
  nbiPct: number | null;
  overcrowdingPct: number | null;
}

export async function fetchIneDistrictStats(
  district: ParaguayDistrict
): Promise<IneDistrictCensusStats> {
  const params = new URLSearchParams({
    name: district.name,
    alt: district.gaulAdm2,
    department: district.department,
  });
  const resp = await fetch(apiUrl(`/api/ine/district-stats?${params.toString()}`));
  if (!resp.ok) {
    throw new Error(`INE API respondió HTTP ${resp.status}`);
  }
  return (await resp.json()) as IneDistrictCensusStats;
}

export interface CombinedDemographicExposure {
  calibratedFactor: number;
  occupiedFactor: number;
  estimatedPopAtRisk: number;
  estimatedPopCovered: number;
  dwellingStockCoveragePct: number | null;
  pctDistrictPopAtRisk: number | null;
  pctDistrictDwellingsAtRisk: number | null;
}

export function computeCombinedDemographicExposure(
  ineStats: IneDistrictCensusStats | null | undefined,
  buildingsTotalCount: number,
  buildingsTotalUnits: number,
  buildingsAtRiskUnits: number
): CombinedDemographicExposure {
  const occupiedFactor = ineStats?.personsPerOccupiedDwelling ?? 3.8;
  const calibratedFactor = ineStats?.personsPerTotalDwelling ?? 3.8;

  const estimatedPopAtRisk = Math.round(buildingsAtRiskUnits * calibratedFactor);
  const estimatedPopCovered = Math.round(buildingsTotalUnits * calibratedFactor);

  const dwellingStockCoveragePct =
    ineStats && ineStats.totalDwellings > 0 && buildingsTotalCount > 0
      ? Number(
          Math.min(
            100,
            (buildingsTotalCount / ineStats.totalDwellings) * 100
          ).toFixed(1)
        )
      : null;

  const pctDistrictPopAtRisk =
    ineStats && ineStats.populationTotal > 0
      ? Number(
          Math.min(
            100,
            (estimatedPopAtRisk / ineStats.populationTotal) * 100
          ).toFixed(2)
        )
      : null;

  const pctDistrictDwellingsAtRisk =
    ineStats && ineStats.totalDwellings > 0
      ? Number(
          Math.min(
            100,
            (buildingsAtRiskUnits / ineStats.totalDwellings) * 100
          ).toFixed(2)
        )
      : null;

  return {
    calibratedFactor,
    occupiedFactor,
    estimatedPopAtRisk,
    estimatedPopCovered,
    dwellingStockCoveragePct,
    pctDistrictPopAtRisk,
    pctDistrictDwellingsAtRisk,
  };
}
