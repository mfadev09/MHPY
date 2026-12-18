import type {ParaguayDistrict} from './paraguayDistricts';
import type {S1SarMethod, S2OpticalIndex, SatelliteSensorMode} from '../utils/sentinelWaterLayer';
import {OSM_COASTAL_DEFENSE_SEGMENTS} from './coastalDefensesOsm';

export type HydroBiomeRegion =
  | 'river-plains'
  | 'wetland-chaco'
  | 'parana-ravine'
  | 'urban-pluvial';

export type SatelliteBaselineMode = 'recent' | 'seasonal';

export interface DistrictHydroProfile {
  region: HydroBiomeRegion;
  regionLabel: string;
  recommendedSensorMode: SatelliteSensorMode;
  recommendedS2Index: S2OpticalIndex;
  recommendedS1Method: S1SarMethod;
  recommendedMndwiThreshold: number;
  recommendedBaselineMode: SatelliteBaselineMode;
  riverSlopeMPerKm: number; // positive = drops toward south (downslope)
  slopeDirection: 'south' | 'flat';
  isPluvialFocus: boolean;
  datumVerified: boolean;
  datumNote: string;
  presetRationale: string;
}

export interface RiverSlopeAnchor {
  id: string;
  name: string;
  river: 'paraguay' | 'parana';
  lat: number;
  lon: number;
  gaugeZeroMsnm: number;
  verified: boolean;
}

export const RIVER_SLOPE_ANCHORS: RiverSlopeAnchor[] = [
  {id: 'bahia-negra', name: 'Bahía Negra', river: 'paraguay', lat: -20.228, lon: -58.172, gaugeZeroMsnm: 73.0, verified: false},
  {id: 'fuerte-olimpo', name: 'Fuerte Olimpo', river: 'paraguay', lat: -21.038, lon: -57.874, gaugeZeroMsnm: 71.0, verified: false},
  {id: 'isla-margarita', name: 'Isla Margarita', river: 'paraguay', lat: -21.69, lon: -57.9, gaugeZeroMsnm: 70.5, verified: false},
  {id: 'vallemi', name: 'Vallemí', river: 'paraguay', lat: -22.16, lon: -57.96, gaugeZeroMsnm: 65.5, verified: false},
  {id: 'concepcion', name: 'Concepción', river: 'paraguay', lat: -23.406, lon: -57.441, gaugeZeroMsnm: 57.5, verified: false},
  {id: 'puerto-antequera', name: 'Puerto Antequera', river: 'paraguay', lat: -24.085, lon: -57.202, gaugeZeroMsnm: 55.5, verified: false},
  {id: 'rosario', name: 'Rosario', river: 'paraguay', lat: -24.442, lon: -57.143, gaugeZeroMsnm: 54.5, verified: false},
  {id: 'asuncion', name: 'Asunción', river: 'paraguay', lat: -25.276, lon: -57.641, gaugeZeroMsnm: 54.1073, verified: true},
  {id: 'ita-enramada', name: 'Itá Enramada', river: 'paraguay', lat: -25.351, lon: -57.641, gaugeZeroMsnm: 53.5, verified: false},
  {id: 'villeta', name: 'Villeta', river: 'paraguay', lat: -25.509, lon: -57.568, gaugeZeroMsnm: 51.5, verified: false},
  {id: 'alberdi', name: 'Alberdi', river: 'paraguay', lat: -26.188, lon: -58.144, gaugeZeroMsnm: 44.5, verified: false},
  {id: 'pilar', name: 'Pilar', river: 'paraguay', lat: -26.867, lon: -58.306, gaugeZeroMsnm: 40.5, verified: false},
  {id: 'humaita', name: 'Humaitá', river: 'paraguay', lat: -27.053, lon: -58.554, gaugeZeroMsnm: 39.5, verified: false},
  {id: 'encarnacion', name: 'Encarnación', river: 'parana', lat: -27.335, lon: -55.867, gaugeZeroMsnm: 73.0, verified: false},
  {id: 'panchito-lopez', name: 'Panchito López', river: 'parana', lat: -27.367, lon: -56.667, gaugeZeroMsnm: 54.0, verified: false},
  {id: 'coratei', name: 'Coratei', river: 'parana', lat: -27.434, lon: -56.976, gaugeZeroMsnm: 53.5, verified: false},
];

const WETLAND_CHACO_IDS = new Set([
  'pilar',
  'fuerte-olimpo',
  'mariscal-estigarribia',
  'villa-hayes',
  'limpio',
  'san-pedro-del-ycuamandyyu',
  'ayolas',
]);

const PARANA_RAVINE_IDS = new Set([
  'ciudad-del-este',
  'hernandarias',
  'presidente-franco',
  'encarnacion',
  'salto-del-guaira',
]);

const URBAN_PLUVIAL_IDS = new Set([
  'luque',
  'san-lorenzo',
  'fernando-de-la-mora',
  'capiata',
  'nemby',
  'caacupe',
  'villarrica',
  'coronel-oviedo',
  'caaguazu',
  'pedro-juan-caballero',
  'paraguari',
]);

/**
 * Estimates local river hydraulic slope (m/km, positive = higher upstream to the north)
 * using bracketing DMH river gauge zero elevations on the Río Paraguay reach.
 */
function estimateParaguaySlopeMPerKm(lat: number): number {
  const pyAnchors = RIVER_SLOPE_ANCHORS.filter((a) => a.river === 'paraguay').sort(
    (a, b) => b.lat - a.lat
  );
  for (let i = 0; i < pyAnchors.length - 1; i++) {
    const north = pyAnchors[i];
    const south = pyAnchors[i + 1];
    if (lat <= north.lat && lat >= south.lat) {
      const distKm = Math.max(5, Math.abs(north.lat - south.lat) * 110.574);
      const dropM = Math.max(0.1, north.gaugeZeroMsnm - south.gaugeZeroMsnm);
      // Cap local hydraulic gradient to realistic floodplain range (0.01 - 0.10 m/km)
      return Number(Math.max(0.01, Math.min(0.1, dropM / distKm)).toFixed(3));
    }
  }
  return 0.028;
}

export function getDistrictHydroProfile(
  district: ParaguayDistrict
): DistrictHydroProfile {
  const id = district.id;
  const isVerifiedDatum = id === 'asuncion';
  const datumNote = isVerifiedDatum
    ? 'Cero oficial CEMIT/UNA (54.1073 m s.n.m.)'
    : 'Cota referencial DMH/GLO-30 (ajustable con offset vertical)';

  if (WETLAND_CHACO_IDS.has(id)) {
    const isParaguay = district.riverSystem.toLowerCase().includes('paraguay');
    return {
      region: 'wetland-chaco',
      regionLabel: 'Humedales / Chaco',
      recommendedSensorMode: 'fusion',
      recommendedS2Index: 'mndwi',
      recommendedS1Method: 'sdwi-log',
      recommendedMndwiThreshold: -0.06,
      recommendedBaselineMode: 'seasonal',
      riverSlopeMPerKm: isParaguay ? estimateParaguaySlopeMPerKm(district.lat) : 0.015,
      slopeDirection: isParaguay ? 'south' : 'flat',
      isPluvialFocus: false,
      datumVerified: isVerifiedDatum,
      datumNote,
      presetRationale:
        'Línea base estacional seca + MNDWI -0.06 + SDWI log para esteros y vegetación inundada.',
    };
  }

  if (PARANA_RAVINE_IDS.has(id)) {
    const isRegulatedReservoir = id === 'encarnacion' || id === 'salto-del-guaira';
    return {
      region: 'parana-ravine',
      regionLabel: 'Barranca del Paraná',
      recommendedSensorMode: 'fusion',
      recommendedS2Index: 'aweish',
      recommendedS1Method: 'vv-otsu',
      recommendedMndwiThreshold: 0.0,
      recommendedBaselineMode: 'recent',
      riverSlopeMPerKm: isRegulatedReservoir ? 0.008 : 0.04,
      slopeDirection: isRegulatedReservoir ? 'flat' : 'south',
      isPluvialFocus: id === 'ciudad-del-este' || id === 'encarnacion',
      datumVerified: isVerifiedDatum,
      datumNote,
      presetRationale:
        'AWEIsh + VV Otsu para reducir falsos positivos por sombras de barrancas y edificios.',
    };
  }

  if (URBAN_PLUVIAL_IDS.has(id)) {
    return {
      region: 'urban-pluvial',
      regionLabel: 'Urbano / Pluvial',
      recommendedSensorMode: 'fusion',
      recommendedS2Index: 'mndwi',
      recommendedS1Method: 'vv-vh',
      recommendedMndwiThreshold: 0.0,
      recommendedBaselineMode: 'recent',
      riverSlopeMPerKm: 0.02,
      slopeDirection: 'flat',
      isPluvialFocus: true,
      datumVerified: isVerifiedDatum,
      datumNote,
      presetRationale:
        'MNDWI 0.00 (PB04+) + foco en índice HAND para identificar bajadas de arroyos urbanos.',
    };
  }

  return {
    region: 'river-plains',
    regionLabel: 'Llanura Fluvial',
    recommendedSensorMode: 'fusion',
    recommendedS2Index: 'mndwi',
    recommendedS1Method: 'vv-vh',
    recommendedMndwiThreshold: 0.0,
    recommendedBaselineMode: 'recent',
    riverSlopeMPerKm:
      id === 'san-bernardino' ? 0.0 : estimateParaguaySlopeMPerKm(district.lat),
    slopeDirection: id === 'san-bernardino' ? 'flat' : 'south',
    isPluvialFocus: false,
    datumVerified: isVerifiedDatum,
    datumNote,
    presetRationale:
      'MNDWI 0.00 (PB04+) + Fusión S1/S2 + BFS con pendiente fluvial interpolada.',
  };
}

/**
 * Returns interpolated water surface elevation target at any (lat, lon) inside the district bbox.
 * Clamped to ±1.5 m from baseTargetM to avoid distorting tributary/local basins.
 */
export function buildRiverSlopeTargetFn(
  district: ParaguayDistrict,
  baseTargetM: number,
  enabled: boolean
): ((lat: number, lon: number) => number) | undefined {
  if (!enabled) return undefined;
  const profile = getDistrictHydroProfile(district);
  if (profile.slopeDirection === 'flat' || profile.riverSlopeMPerKm <= 0.001) {
    return undefined;
  }
  const refLat = district.lat;
  const slope = profile.riverSlopeMPerKm;
  return (lat: number, _lon: number) => {
    const northDistKm = (lat - refLat) * 110.574;
    const rawOffset = northDistKm * slope;
    const clampedOffset = Math.max(-1.5, Math.min(1.5, rawOffset));
    return baseTargetM + clampedOffset;
  };
}

/**
 * Explicit channel seed points across Paraguay's main river & lake districts.
 * All 30 districts additionally receive automatic low-DEM / JRC-permanent seeds inside BFS.
 */
const DISTRICT_CHANNEL_SEEDS: Record<string, Array<{lat: number; lon: number}>> = {
  asuncion: [
    {lat: -25.276, lon: -57.648},
    {lat: -25.318, lon: -57.658},
    {lat: -25.252, lon: -57.612},
    {lat: -25.268, lon: -57.625},
  ],
  lambare: [
    {lat: -25.351, lon: -57.643},
    {lat: -25.365, lon: -57.624},
  ],
  'mariano-roque-alonso': [
    {lat: -25.202, lon: -57.568},
    {lat: -25.225, lon: -57.584},
  ],
  limpio: [
    {lat: -25.134, lon: -57.488},
    {lat: -25.161, lon: -57.523},
  ],
  villeta: [
    {lat: -25.509, lon: -57.569},
    {lat: -25.545, lon: -57.575},
  ],
  'villa-hayes': [
    {lat: -25.098, lon: -57.515},
    {lat: -25.145, lon: -57.535},
  ],
  concepcion: [
    {lat: -23.409, lon: -57.454},
    {lat: -23.435, lon: -57.448},
  ],
  'san-pedro-del-ycuamandyyu': [
    {lat: -24.085, lon: -57.202},
    {lat: -24.065, lon: -57.095},
  ],
  pilar: [
    {lat: -26.867, lon: -58.313},
    {lat: -26.841, lon: -58.299},
    {lat: -26.885, lon: -58.321},
  ],
  'fuerte-olimpo': [
    {lat: -21.038, lon: -57.868},
    {lat: -21.062, lon: -57.863},
  ],
  encarnacion: [
    {lat: -27.345, lon: -55.862},
    {lat: -27.326, lon: -55.888},
  ],
  ayolas: [
    {lat: -27.412, lon: -56.835},
    {lat: -27.428, lon: -56.882},
  ],
  'ciudad-del-este': [
    {lat: -25.509, lon: -54.597},
    {lat: -25.515, lon: -54.618},
  ],
  hernandarias: [
    {lat: -25.405, lon: -54.585},
    {lat: -25.435, lon: -54.645},
  ],
  'presidente-franco': [
    {lat: -25.573, lon: -54.596},
    {lat: -25.588, lon: -54.621},
  ],
  'salto-del-guaira': [
    {lat: -24.065, lon: -54.285},
    {lat: -24.095, lon: -54.302},
  ],
  'san-bernardino': [
    {lat: -25.318, lon: -57.311},
    {lat: -25.335, lon: -57.325},
  ],
};

export function getDistrictAutoRiverSeeds(
  district: ParaguayDistrict
): Array<{lat: number; lon: number}> {
  const custom = DISTRICT_CHANNEL_SEEDS[district.id] ?? [];
  return [{lat: district.lat, lon: district.lon}, ...custom];
}

export interface CoastalDefenseAxis {
  id: string;
  name: string;
  districtIds: string[];
  /** Approximate crest height above district datum / local zero (meters) */
  approxCrestAboveDatumM: number;
  /** Width buffer in meters on either side of axis when rasterized into BFS */
  barrierWidthM: number;
  /** True when horizontal geometry itself is approximate (false = real OSM trace) */
  approximate: boolean;
  geometrySource: 'osm' | 'referencial';
  statusLabel: string;
  sourceNote: string;
  /** Multi-part polyline segments ([lat, lon]) so disconnected axes never bridge rivers/bays */
  segments: Array<Array<[number, number]>>;
}

/**
 * Major coastal defenses, embankments & costaneras in Paraguay.
 * Horizontal geometry is real OpenStreetMap (ODbL) simplified via RDP (18–35 m).
 * Crest elevations remain referential (not official MOPC/EBY LIDAR profiles).
 */
export const COASTAL_DEFENSES: CoastalDefenseAxis[] = [
  {
    id: 'costanera-norte-asu',
    name: 'Costanera Norte (Asunción)',
    districtIds: ['asuncion'],
    approxCrestAboveDatumM: 9.8, // ~63.9 m s.n.m. ref.
    barrierWidthM: 65,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Polilínea real OpenStreetMap (Costanera José A. Flores / D. Serafina Dávalos). Cresta referencial; requiere perfil LIDAR MOPC.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['costanera-norte-asu'] ?? [],
  },
  {
    id: 'costanera-sur-asu',
    name: 'Costanera Sur (Asunción)',
    districtIds: ['asuncion', 'lambare'],
    approxCrestAboveDatumM: 10.0, // ~64.1 m s.n.m. ref.
    barrierWidthM: 65,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Polilínea real OpenStreetMap (Costanera Gral. Patricio Escobar / Hermann Guggiari / Av. Costanera Sur). Cresta referencial.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['costanera-sur-asu'] ?? [],
  },
  {
    id: 'nuevo-tacumbu-ref',
    name: 'Talud / Terraplén Tacumbú',
    districtIds: ['asuncion'],
    approxCrestAboveDatumM: 9.2,
    barrierWidthM: 55,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Terraplén OSM · cresta ref.',
    sourceNote: 'Terraplén real registrado en OpenStreetMap (man_made=embankment) en sector Bañado Tacumbú. Cota exacta requiere plano MOPC.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['nuevo-tacumbu-ref'] ?? [],
  },
  {
    id: 'defensa-alberdi',
    name: 'Defensa Costera Alberdi',
    districtIds: ['pilar'],
    approxCrestAboveDatumM: 9.5,
    barrierWidthM: 65,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Polilínea real OpenStreetMap (“Defensa contra inundaciones” + Av. Costanera Alberdi). Cresta aproximada referencial.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['defensa-alberdi'] ?? [],
  },
  {
    id: 'defensa-pilar',
    name: 'Muro y Circunvalación Pilar',
    districtIds: ['pilar'],
    approxCrestAboveDatumM: 9.6,
    barrierWidthM: 70,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Muro de contención (retaining_wall) y Av. Circunvalación de Pilar en OpenStreetMap. Cresta referencial.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['defensa-pilar'] ?? [],
  },
  {
    id: 'costanera-encarnacion',
    name: 'Costanera Encarnación',
    districtIds: ['encarnacion'],
    approxCrestAboveDatumM: 4.5,
    barrierWidthM: 60,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Avenidas Costanera República del Paraguay, Padre Bolik, Mbòi Ka\'e, Pacu Cuá y San Pedro (OpenStreetMap). Cresta referencial.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['costanera-encarnacion'] ?? [],
  },
  {
    id: 'carmen-del-parana',
    name: 'Circunvalación Carmen del Paraná',
    districtIds: ['encarnacion'],
    approxCrestAboveDatumM: 4.2,
    barrierWidthM: 55,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Av. de Circunvalación costera (OpenStreetMap, Carmen del Paraná). Cresta referencial.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['carmen-del-parana'] ?? [],
  },
  {
    id: 'costanera-ayolas',
    name: 'Costanera Arary (Ayolas)',
    districtIds: ['ayolas'],
    approxCrestAboveDatumM: 4.8,
    barrierWidthM: 55,
    approximate: false,
    geometrySource: 'osm',
    statusLabel: 'Traza real OSM · cresta ref.',
    sourceNote: 'Av. Costanera Arary (OpenStreetMap, Ayolas). Cresta referencial sobre cota base local.',
    segments: OSM_COASTAL_DEFENSE_SEGMENTS['costanera-ayolas'] ?? [],
  },
];

export function rasterizeCoastalDefensesToGrid(
  grid: {
    cols: number;
    rows: number;
    west: number;
    south: number;
    east: number;
    north: number;
    dLon: number;
    dLat: number;
  },
  defenses: CoastalDefenseAxis[],
  districtDatumM: number
): Float32Array {
  const {cols, rows, west, south, east, north, dLon, dLat} = grid;
  const barrierArr = new Float32Array(cols * rows);
  barrierArr.fill(Number.NaN);

  const cellMetersLat = Math.max(10, dLat * 110574);
  const midLat = (south + north) * 0.5;
  const cellMetersLon = Math.max(10, dLon * 111320 * Math.cos((midLat * Math.PI) / 180));

  for (const def of defenses) {
    const crestM = districtDatumM + def.approxCrestAboveDatumM;
    const radiusX = Math.max(1, Math.round(def.barrierWidthM / cellMetersLon));
    const radiusY = Math.max(1, Math.round(def.barrierWidthM / cellMetersLat));

    for (const coords of def.segments) {
      for (let i = 0; i < coords.length - 1; i++) {
        const [lat1, lon1] = coords[i];
        const [lat2, lon2] = coords[i + 1];

        // Quick bbox rejection
        if (
          Math.max(lon1, lon2) < west - 0.01 ||
          Math.min(lon1, lon2) > east + 0.01 ||
          Math.max(lat1, lat2) < south - 0.01 ||
          Math.min(lat1, lat2) > north + 0.01
        ) {
          continue;
        }

        const steps = Math.max(
          2,
          Math.ceil(
            Math.max(Math.abs(lon2 - lon1) / dLon, Math.abs(lat2 - lat1) / dLat) * 1.5
          )
        );
        for (let s = 0; s <= steps; s++) {
          const t = s / steps;
          const lat = lat1 + (lat2 - lat1) * t;
          const lon = lon1 + (lon2 - lon1) * t;
          const gx0 = Math.floor((lon - west) / dLon);
          const gy0 = Math.floor((lat - south) / dLat);
          for (let dy = -radiusY; dy <= radiusY; dy++) {
            const gy = gy0 + dy;
            if (gy < 0 || gy >= rows) continue;
            const rowOff = gy * cols;
            for (let dx = -radiusX; dx <= radiusX; dx++) {
              const gx = gx0 + dx;
              if (gx < 0 || gx >= cols) continue;
              const idx = rowOff + gx;
              if (Number.isNaN(barrierArr[idx]) || crestM > barrierArr[idx]) {
                barrierArr[idx] = crestM;
              }
            }
          }
        }
      }
    }
  }

  return barrierArr;
}

export interface FieldValidationPoint {
  id: string;
  lat: number;
  lon: number;
  status: 'inundado' | 'seco';
  label: string;
  createdAt: string;
}

const VALIDATION_STORAGE_PREFIX = 'mhpy_field_val_v1:';

export function loadFieldValidationPoints(
  districtId: string
): FieldValidationPoint[] {
  try {
    const raw = window.localStorage.getItem(
      `${VALIDATION_STORAGE_PREFIX}${districtId}`
    );
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p): p is FieldValidationPoint =>
        p &&
        typeof p.id === 'string' &&
        typeof p.lat === 'number' &&
        typeof p.lon === 'number' &&
        (p.status === 'inundado' || p.status === 'seco') &&
        typeof p.label === 'string' &&
        typeof p.createdAt === 'string'
    );
  } catch {
    return [];
  }
}

export function saveFieldValidationPoints(
  districtId: string,
  points: FieldValidationPoint[]
): void {
  try {
    window.localStorage.setItem(
      `${VALIDATION_STORAGE_PREFIX}${districtId}`,
      JSON.stringify(points.slice(0, 200))
    );
  } catch {
    // ignore quota errors
  }
}

export interface FieldValidationStats {
  total: number;
  tp: number;
  tn: number;
  fp: number;
  fn: number;
  accuracyPct: number;
  iouPct: number | null;
  f1Pct: number | null;
}

export function computeFieldValidationStats(
  points: FieldValidationPoint[],
  predictFlooded: (lat: number, lon: number) => boolean
): FieldValidationStats {
  let tp = 0;
  let tn = 0;
  let fp = 0;
  let fn = 0;
  for (const pt of points) {
    const pred = predictFlooded(pt.lat, pt.lon);
    if (pt.status === 'inundado' && pred) tp++;
    else if (pt.status === 'seco' && !pred) tn++;
    else if (pt.status === 'seco' && pred) fp++;
    else if (pt.status === 'inundado' && !pred) fn++;
  }
  const total = points.length;
  const accuracyPct = total > 0 ? Math.round(((tp + tn) / total) * 100) : 0;
  const union = tp + fp + fn;
  const iouPct = union > 0 ? Math.round((tp / union) * 100) : null;
  const f1Denom = 2 * tp + fp + fn;
  const f1Pct = f1Denom > 0 ? Math.round(((2 * tp) / f1Denom) * 100) : null;
  return {total, tp, tn, fp, fn, accuracyPct, iouPct, f1Pct};
}
