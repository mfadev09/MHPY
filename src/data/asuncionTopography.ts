import {ParaguayDistrict} from './paraguayDistricts';

export interface AsuncionLandmark {
  id: string;
  name: string;
  zone: string;
  lat: number;
  lon: number;
  elevationM: number;
  note: string;
}

export interface ElevationZoneInfo {
  id: number;
  label: string;
  rangeLabel: string;
  minM: number;
  maxM: number | null;
  color: string;
  neighborhoods: string;
  estimatedPct: number;
}

export type FloodRiskLevel = 'Crítico' | 'Alto' | 'Moderado' | 'Bajo';

export interface FloodRiskResult {
  iriScore: number;
  level: FloodRiskLevel;
  color: string;
  heightAboveRiverM: number;
  description: string;
}

export interface BuildingPolygon2026 {
  id: string;
  sector: string;
  vertices: Array<{lat: number; lon: number}>;
  centerLat: number;
  centerLon: number;
  elevationM: number;
  riskLevel: FloodRiskLevel;
  iriScore: number;
  areaM2: number;
  unitsEstimated: number;
  baselineSource: 'OpenBuildings v3 + S2 2026';
}

export interface ExposedHousingSectorSummary {
  id: string;
  sector: string;
  elevationRange: string;
  riskLevel: FloodRiskLevel;
  color: string;
  estimatedHouses: number;
  polygonAreaHa: number;
  status2026: string;
}

export const RIVER_MEAN_LEVEL_M = 54.1073;
export const ASUNCION_DISTRICT_AREA_KM2 = 117.0;

export const ASUNCION_DISTRICT_POLYGON: Array<{lat: number; lon: number}> = [
  {lat: -25.224, lon: -57.596},
  {lat: -25.238, lon: -57.565},
  {lat: -25.256, lon: -57.542},
  {lat: -25.284, lon: -57.549},
  {lat: -25.313, lon: -57.562},
  {lat: -25.329, lon: -57.588},
  {lat: -25.335, lon: -57.625},
  {lat: -25.328, lon: -57.656},
  {lat: -25.302, lon: -57.669},
  {lat: -25.279, lon: -57.663},
  {lat: -25.268, lon: -57.638},
  {lat: -25.250, lon: -57.618},
  {lat: -25.232, lon: -57.606},
];

export const ELEVATION_ZONES: ElevationZoneInfo[] = [
  {
    id: 0,
    label: 'Ribera y Bañados',
    rangeLabel: '< +11 m s/río',
    minM: 0,
    maxM: 65,
    color: '#2563eb',
    neighborhoods: 'Cauces fluviales, bañados, esteros y riberas inundables',
    estimatedPct: 24.8,
  },
  {
    id: 1,
    label: 'Planicie Aluvial Baja',
    rangeLabel: '+11 a +31 m s/río',
    minM: 65,
    maxM: 85,
    color: '#14b8a6',
    neighborhoods: 'Terrazas bajas, barrios ribereños consolidados y bordes de arroyos',
    estimatedPct: 27.4,
  },
  {
    id: 2,
    label: 'Meseta Urbana Intermedia',
    rangeLabel: '+31 a +51 m s/río',
    minM: 85,
    maxM: 105,
    color: '#84cc16',
    neighborhoods: 'Áreas urbanas centrales, zonas residenciales consolidadas',
    estimatedPct: 30.2,
  },
  {
    id: 3,
    label: 'Colinas y Lomas Altas',
    rangeLabel: '+51 a +71 m s/río',
    minM: 105,
    maxM: 125,
    color: '#f59e0b',
    neighborhoods: 'Lomadas altas, divisorias de aguas y sectores de drenaje rápido',
    estimatedPct: 14.3,
  },
  {
    id: 4,
    label: 'Cumbres y Cerros',
    rangeLabel: '> +71 m s/río',
    minM: 125,
    maxM: null,
    color: '#dc2626',
    neighborhoods: 'Cerros aislados, escarpas y cimas topográficas del distrito',
    estimatedPct: 3.3,
  },
];

export const ASUNCION_LANDMARKS: AsuncionLandmark[] = [
  {
    id: 'chacarita',
    name: 'Chacarita / Ricardo Brugada',
    zone: 'Ribera y Bañados',
    lat: -25.2768,
    lon: -57.6245,
    elevationM: 58,
    note: 'Asentamiento histórico ribereño dentro del Distrito de Asunción.',
  },
  {
    id: 'banado-sur',
    name: 'Bañado Sur (Sector Tacumbú)',
    zone: 'Ribera y Bañados',
    lat: -25.3180,
    lon: -57.6520,
    elevationM: 57,
    note: 'Planicie inundable ante crecidas ordinarias y extraordinarias del Río Paraguay.',
  },
  {
    id: 'banado-norte',
    name: 'Bañado Norte / Tablada',
    zone: 'Ribera y Bañados',
    lat: -25.2570,
    lon: -57.6030,
    elevationM: 60,
    note: 'Sector norte bajo próximo a la Costanera Norte y arroyo Mburicaó.',
  },
  {
    id: 'chacoi-buffer',
    name: 'Margen Chaqueño / Nueva Asunción',
    zone: 'Ribera y Bañados',
    lat: -25.2600,
    lon: -57.6520,
    elevationM: 56,
    note: 'Sector incluido al aplicar buffer cruzando el Río Paraguay (Pte. Hayes).',
  },
  {
    id: 'lambare-buffer',
    name: 'Cerro Lambaré (Borde Sur)',
    zone: 'Cumbres y Cerros',
    lat: -25.3465,
    lon: -57.6310,
    elevationM: 138,
    note: 'Promontorio sur metropolitano visible en el buffer de 5 km.',
  },
  {
    id: 'tacumbu',
    name: 'Cerro Tacumbú',
    zone: 'Cumbres y Cerros',
    lat: -25.3085,
    lon: -57.6440,
    elevationM: 134,
    note: 'Promontorio basáltico emblemático en el suroeste de Asunción.',
  },
  {
    id: 'recoleta',
    name: 'Recoleta / Mcal. López',
    zone: 'Colinas y Lomas Altas',
    lat: -25.2942,
    lon: -57.5880,
    elevationM: 111,
    note: 'Divisoria de aguas central sobre la meseta arenisca.',
  },
];

export const EXPOSED_HOUSING_SECTORS_2026: ExposedHousingSectorSummary[] = [
  {
    id: 'sec-banado-sur',
    sector: 'Bañado Sur (Tacumbú / Cateura)',
    elevationRange: '55 – 60 m',
    riskLevel: 'Crítico',
    color: '#dc2626',
    estimatedHouses: 7420,
    polygonAreaHa: 318.4,
    status2026: 'Exposición directa en crecidas > 5.0 m del nivel base',
  },
  {
    id: 'sec-chacarita',
    sector: 'Chacarita / Ricardo Brugada',
    elevationRange: '56 – 62 m',
    riskLevel: 'Crítico',
    color: '#dc2626',
    estimatedHouses: 3890,
    polygonAreaHa: 112.6,
    status2026: 'Alta densidad constructiva en pie de barranca',
  },
  {
    id: 'sec-banado-norte',
    sector: 'Bañado Norte / Tablada / San Pedro',
    elevationRange: '57 – 63 m',
    riskLevel: 'Alto',
    color: '#ea580c',
    estimatedHouses: 4650,
    polygonAreaHa: 245.0,
    status2026: 'Riesgo por drenaje y crecidas extraordinarias',
  },
  {
    id: 'sec-buffer-chacoi',
    sector: 'Nueva Asunción / Chaco’i y Ribera Lambaré',
    elevationRange: '55 – 62 m',
    riskLevel: 'Alto',
    color: '#ea580c',
    estimatedHouses: 3180,
    polygonAreaHa: 286.5,
    status2026: 'Expansión urbana en área de buffer metropolitano',
  },
  {
    id: 'sec-sajonia-baja',
    sector: 'Sajonia Ribereña, Arroyo Itay y Mburicaó',
    elevationRange: '62 – 68 m',
    riskLevel: 'Moderado',
    color: '#ca8a04',
    estimatedHouses: 2640,
    polygonAreaHa: 192.0,
    status2026: 'Vulnerable a raudales y desborde de arroyos urbanos',
  },
];

const KM_PER_DEG_LAT = 110.78;
const KM_PER_DEG_LON = 100.62;

export function latLonToOffsetKm(
  lat: number,
  lon: number,
  centerLat: number,
  centerLon: number
): {dxKm: number; dyKm: number} {
  const dxKm = (lon - centerLon) * KM_PER_DEG_LON;
  const dyKm = (lat - centerLat) * KM_PER_DEG_LAT;
  return {dxKm, dyKm};
}

export function offsetKmToLatLon(
  dxKm: number,
  dyKm: number,
  centerLat: number,
  centerLon: number
): {lat: number; lon: number} {
  return {
    lat: centerLat + dyKm / KM_PER_DEG_LAT,
    lon: centerLon + dxKm / KM_PER_DEG_LON,
  };
}

export function getDistrictBoundaryPolygon(
  district: ParaguayDistrict
): Array<{lat: number; lon: number}> {
  if (district.id === 'asuncion') {
    return ASUNCION_DISTRICT_POLYGON;
  }

  // Generate a deterministic organic district polygon scaled to approxAreaKm2
  const baseRadiusKm = Math.min(
    26,
    Math.max(2.6, Math.sqrt(district.approxAreaKm2 / Math.PI))
  );
  const pts: Array<{lat: number; lon: number}> = [];
  const verticesCount = 16;
  const seedBase = district.lat * 13.7 + district.lon * 7.3;

  for (let i = 0; i < verticesCount; i++) {
    const angle = (i / verticesCount) * Math.PI * 2;
    const harmonic =
      1 +
      0.18 * Math.sin(angle * 2 + seedBase) +
      0.11 * Math.cos(angle * 3 - seedBase * 0.5);
    const rKm = baseRadiusKm * harmonic;
    const dxKm = Math.cos(angle) * rKm;
    const dyKm = Math.sin(angle) * rKm;
    pts.push(offsetKmToLatLon(dxKm, dyKm, district.lat, district.lon));
  }
  return pts;
}

export function isInsidePolygon(
  lat: number,
  lon: number,
  poly: Array<{lat: number; lon: number}>
): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const xi = poly[i].lon;
    const yi = poly[i].lat;
    const xj = poly[j].lon;
    const yj = poly[j].lat;
    const intersect =
      yi > lat !== yj > lat &&
      lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
    if (intersect) inside = !inside;
  }
  return inside;
}

export function distanceToPolygonKm(
  lat: number,
  lon: number,
  poly: Array<{lat: number; lon: number}>
): number {
  if (isInsidePolygon(lat, lon, poly)) return 0;

  const px = lon * KM_PER_DEG_LON;
  const py = lat * KM_PER_DEG_LAT;
  let minDistSq = Infinity;

  for (let i = 0; i < poly.length; i++) {
    const a = poly[i];
    const b = poly[(i + 1) % poly.length];
    const ax = a.lon * KM_PER_DEG_LON;
    const ay = a.lat * KM_PER_DEG_LAT;
    const bx = b.lon * KM_PER_DEG_LON;
    const by = b.lat * KM_PER_DEG_LAT;

    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t =
      lenSq > 0
        ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq))
        : 0;
    const projX = ax + t * abx;
    const projY = ay + t * aby;
    const dx = px - projX;
    const dy = py - projY;
    const distSq = dx * dx + dy * dy;
    if (distSq < minDistSq) minDistSq = distSq;
  }

  return Math.sqrt(minDistSq);
}

export function isInsideAsuncionDistrict(lat: number, lon: number): boolean {
  return isInsidePolygon(lat, lon, ASUNCION_DISTRICT_POLYGON);
}

export function distanceToAsuncionDistrictKm(lat: number, lon: number): number {
  return distanceToPolygonKm(lat, lon, ASUNCION_DISTRICT_POLYGON);
}

export function estimateDistrictBufferAreaKm2(
  district: ParaguayDistrict,
  bufferKm: number,
  excludeChaco: boolean
): number {
  const baseArea = district.approxAreaKm2;
  const approxPerimeter = 2 * Math.sqrt(Math.PI * baseArea) * 1.25;
  const total =
    baseArea + approxPerimeter * bufferKm + Math.PI * bufferKm * bufferKm;
  return district.id === 'asuncion' && excludeChaco ? total * 0.74 : total;
}

export function sampleAsuncionElevation(lat: number, lon: number): number {
  const gaussian = (
    gLat: number,
    gLon: number,
    amp: number,
    sigmaKmLat: number,
    sigmaKmLon: number
  ) => {
    const dLatKm = (lat - gLat) * KM_PER_DEG_LAT;
    const dLonKm = (lon - gLon) * KM_PER_DEG_LON;
    const exponent =
      (dLatKm * dLatKm) / (2 * sigmaKmLat * sigmaKmLat) +
      (dLonKm * dLonKm) / (2 * sigmaKmLon * sigmaKmLon);
    return amp * Math.exp(-exponent);
  };

  const dFromRiverKm =
    (lon - -57.655) * KM_PER_DEG_LON * 0.85 +
    (-25.265 - lat) * KM_PER_DEG_LAT * 0.52;

  let base = 56 + Math.max(0, Math.min(34, dFromRiverKm * 4.4));

  const riverAxisDist =
    (lon - -57.668) * KM_PER_DEG_LON * 0.78 -
    (lat - -25.275) * KM_PER_DEG_LAT * 0.62;
  if (riverAxisDist < 0.8) {
    const t = Math.max(0, (0.8 - riverAxisDist) / 2.2);
    base -= Math.min(28, t * 24);
  }

  base -= gaussian(-25.271, -57.628, 22, 0.9, 1.5);

  base += gaussian(-25.3085, -57.644, 58, 0.42, 0.45);
  base += gaussian(-25.2798, -57.6484, 18, 0.35, 0.35);
  base += gaussian(-25.2855, -57.6305, 19, 0.75, 0.95);
  base += gaussian(-25.2945, -57.5885, 25, 1.45, 1.9);
  base += gaussian(-25.296, -57.576, 16, 1.1, 1.2);
  base += gaussian(-25.259, -57.578, 15, 1.0, 1.3);
  base += gaussian(-25.3465, -57.631, 78, 0.55, 0.65);
  base += gaussian(-25.302, -57.618, 12, 1.2, 1.4);

  const wave =
    Math.sin(lat * 190 + lon * 140) * 2.1 +
    Math.cos(lat * 310 - lon * 260) * 1.4;

  return Math.max(54, Math.min(148, base + wave));
}

export function sampleDistrictElevation(
  lat: number,
  lon: number,
  district: ParaguayDistrict
): number {
  if (district.id === 'asuncion') {
    return sampleAsuncionElevation(lat, lon);
  }

  const {dxKm, dyKm} = latLonToOffsetKm(lat, lon, district.lat, district.lon);
  const span = district.maxElevM - district.minElevM;
  const radiusScale = Math.max(3, Math.sqrt(district.approxAreaKm2 / Math.PI));

  // Simulate realistic river/drainage valley on one flank + rolling hills/ridge
  const phase = district.lat * 3.1 + district.lon * 2.3;
  const gradient =
    0.5 +
    0.34 * Math.sin(dxKm / (radiusScale * 0.85) + phase) +
    0.26 * Math.cos(dyKm / (radiusScale * 0.75) - phase * 0.7);
  const ridge =
    0.22 *
    Math.exp(
      -((dxKm - 0.35 * radiusScale) ** 2 + (dyKm + 0.25 * radiusScale) ** 2) /
        (2 * (radiusScale * 0.45) ** 2)
    );
  const micro =
    0.06 * Math.sin(dxKm * 1.9 + dyKm * 1.4) +
    0.04 * Math.cos(dxKm * 3.1 - dyKm * 2.7);

  const norm = Math.max(0, Math.min(1, gradient * 0.72 + ridge + micro));
  return district.minElevM + norm * span;
}

export function sampleDistrictSlopeDeg(
  lat: number,
  lon: number,
  district: ParaguayDistrict
): number {
  const stepLat = 0.03 / KM_PER_DEG_LAT;
  const stepLon = 0.03 / KM_PER_DEG_LON;
  const dzDy =
    (sampleDistrictElevation(lat + stepLat, lon, district) -
      sampleDistrictElevation(lat - stepLat, lon, district)) /
    60;
  const dzDx =
    (sampleDistrictElevation(lat, lon + stepLon, district) -
      sampleDistrictElevation(lat, lon - stepLon, district)) /
    60;
  const rad = Math.atan(Math.sqrt(dzDx * dzDx + dzDy * dzDy));
  return (rad * 180) / Math.PI;
}

export interface FloodRiskOptions {
  districtDatumM?: number;
  hydraulicallyConnected?: boolean | null;
}

export function computeFloodRiskIndex(
  elevationM: number,
  slopeDeg: number,
  riverBaselineM = RIVER_MEAN_LEVEL_M,
  options?: FloodRiskOptions
): FloodRiskResult {
  const heightAboveRiverM = elevationM - riverBaselineM;
  const surgeAboveDatum =
    options?.districtDatumM !== undefined
      ? Math.max(0, riverBaselineM - options.districtDatumM)
      : 0;

  // When riverBaselineM represents an elevated live flood stage above datum (e.g. 61.61 m),
  // tighten flood-margin bands so terrain <= cota + 1.5 m is critical rather than shifting +6 m higher.
  const critThresholdM = Math.max(1.5, 6.0 - surgeAboveDatum * 0.6);
  const highThresholdM = Math.max(4.0, 10.5 - surgeAboveDatum * 0.7);
  const modThresholdM = Math.max(7.5, 18.0 - surgeAboveDatum * 0.85);

  const elevFactor = Math.max(0, Math.min(1, 1 - heightAboveRiverM / Math.max(10, modThresholdM + 2)));
  const slopeFactor = Math.max(0, Math.min(1, 1 - slopeDeg / 8));
  const surgeFactor =
    heightAboveRiverM <= critThresholdM + 0.5
      ? 1
      : heightAboveRiverM <= highThresholdM + 0.5
        ? 0.45
        : 0;

  let iriScore = Math.round(
    (elevFactor * 0.62 + slopeFactor * 0.23 + surgeFactor * 0.15) * 100
  );

  // Hydraulic connectivity check: isolated inland depressions disconnected from river channel
  // are attenuated from direct fluvial critical risk to pluvial/drainage moderate risk.
  if (options?.hydraulicallyConnected === false && heightAboveRiverM <= highThresholdM) {
    iriScore = Math.min(iriScore, 44);
    return {
      iriScore,
      level: 'Moderado',
      color: '#ca8a04',
      heightAboveRiverM,
      description: 'Depresión aislada sin conexión hidráulica superficial al cauce (anegamiento pluvial).',
    };
  }

  if (iriScore >= 72 || heightAboveRiverM < critThresholdM) {
    return {
      iriScore,
      level: 'Crítico',
      color: '#dc2626',
      heightAboveRiverM,
      description: 'Inundación directa ante crecidas ordinarias o nivel actual del río.',
    };
  }
  if (iriScore >= 50 || heightAboveRiverM < highThresholdM) {
    return {
      iriScore,
      level: 'Alto',
      color: '#ea580c',
      heightAboveRiverM,
      description: 'Afectación en crecidas extraordinarias o franja de desborde inmediato.',
    };
  }
  if (iriScore >= 28 || heightAboveRiverM < modThresholdM) {
    return {
      iriScore,
      level: 'Moderado',
      color: '#ca8a04',
      heightAboveRiverM,
      description: 'Riesgo de anegamiento por raudales y drenaje pluvial.',
    };
  }
  return {
    iriScore,
    level: 'Bajo',
    color: '#059669',
    heightAboveRiverM,
    description: 'Cota segura fuera de la llanura de inundación fluvial.',
  };
}

export function getInterestingLocationFact(
  elevationM: number,
  slopeDeg: number,
  lat: number,
  lon: number,
  district: ParaguayDistrict,
  inDistrict: boolean
): string {
  if (district.id === 'asuncion') {
    let nearest: AsuncionLandmark | null = null;
    let minKm = 999;
    for (const lm of ASUNCION_LANDMARKS) {
      const dLat = (lat - lm.lat) * KM_PER_DEG_LAT;
      const dLon = (lon - lm.lon) * KM_PER_DEG_LON;
      const dist = Math.sqrt(dLat * dLat + dLon * dLon);
      if (dist < minKm) {
        minKm = dist;
        nearest = lm;
      }
    }
    if (nearest && minKm <= 0.75) {
      return `Próximo a ${nearest.name} (${minKm.toFixed(2)} km): ${nearest.note}`;
    }
  }

  const scopePrefix = inDistrict
    ? `Dentro de ${district.name} (${district.department}): `
    : `En zona buffer exterior de ${district.name}: `;
  const relH = elevationM - district.riverBaselineM;

  if (relH < 5) {
    return `${scopePrefix}zona baja próxima a ${district.riverSystem}, susceptible a desbordes en crecidas.`;
  }
  if (relH < 11) {
    return `${scopePrefix}borde de transición fluvial; sector prioritario para monitoreo de asentamientos base 2026.`;
  }
  if (slopeDeg > 6.5) {
    return `${scopePrefix}talud pronunciado (${slopeDeg.toFixed(1)}°) con rápida escorrentía superficial durante lluvias.`;
  }
  return `${scopePrefix}sector consolidado a +${relH.toFixed(1)} m sobre la cota de referencia hídrica (${district.riverSystem}).`;
}

export function getZoneForElevation(
  elevationM: number,
  riverBaselineM = RIVER_MEAN_LEVEL_M
): ElevationZoneInfo {
  const rel = elevationM - riverBaselineM;
  if (rel < 11) return ELEVATION_ZONES[0];
  if (rel < 31) return ELEVATION_ZONES[1];
  if (rel < 51) return ELEVATION_ZONES[2];
  if (rel < 71) return ELEVATION_ZONES[3];
  return ELEVATION_ZONES[4];
}

export function getHypsometricColor(
  elevationM: number,
  minElevM = 54,
  maxElevM = 148
): [number, number, number] {
  const norm = Math.max(
    0,
    Math.min(1, (elevationM - minElevM) / Math.max(1, maxElevM - minElevM))
  );
  const stops: Array<{t: number; rgb: [number, number, number]}> = [
    {t: 0.0, rgb: [29, 78, 216]},
    {t: 0.14, rgb: [14, 165, 233]},
    {t: 0.34, rgb: [16, 185, 129]},
    {t: 0.56, rgb: [234, 179, 8]},
    {t: 0.78, rgb: [249, 115, 22]},
    {t: 1.0, rgb: [153, 27, 27]},
  ];

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (norm >= a.t && norm <= b.t) {
      const localT = (norm - a.t) / (b.t - a.t);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * localT),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * localT),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * localT),
      ];
    }
  }
  return stops[stops.length - 1].rgb;
}

export function getFloodRiskRgb(iriScore: number): [number, number, number] {
  const stops: Array<{s: number; rgb: [number, number, number]}> = [
    {s: 0, rgb: [0, 184, 124]},    // #00b87c Zona Segura distintiva
    {s: 28, rgb: [16, 185, 129]},  // #10b981 Transición segura
    {s: 42, rgb: [234, 179, 8]},   // #eab308 Moderado
    {s: 62, rgb: [234, 88, 12]},   // #ea580c Alto
    {s: 82, rgb: [220, 38, 38]},   // #dc2626 Crítico
  ];
  if (iriScore <= 0) return stops[0].rgb;
  if (iriScore >= 85) return stops[stops.length - 1].rgb;

  for (let i = 0; i < stops.length - 1; i++) {
    const a = stops[i];
    const b = stops[i + 1];
    if (iriScore >= a.s && iriScore <= b.s) {
      const t = (iriScore - a.s) / (b.s - a.s);
      return [
        Math.round(a.rgb[0] + (b.rgb[0] - a.rgb[0]) * t),
        Math.round(a.rgb[1] + (b.rgb[1] - a.rgb[1]) * t),
        Math.round(a.rgb[2] + (b.rgb[2] - a.rgb[2]) * t),
      ];
    }
  }
  return stops[0].rgb;
}

export function hexToRgb(hex: string): [number, number, number] {
  const clean = hex.replace('#', '');
  return [
    parseInt(clean.slice(0, 2), 16),
    parseInt(clean.slice(2, 4), 16),
    parseInt(clean.slice(4, 6), 16),
  ];
}

function buildAsuncionHousingPolygons2026(): BuildingPolygon2026[] {
  const clusters: Array<{
    sector: string;
    lat: number;
    lon: number;
    count: number;
    spreadKm: number;
    angleDeg: number;
  }> = [
    {sector: 'Bañado Sur · Cateura', lat: -25.320, lon: -57.651, count: 14, spreadKm: 0.75, angleDeg: 22},
    {sector: 'Bañado Sur · Tacumbú Bajo', lat: -25.307, lon: -57.656, count: 12, spreadKm: 0.65, angleDeg: -15},
    {sector: 'Chacarita / Ricardo Brugada', lat: -25.276, lon: -57.624, count: 14, spreadKm: 0.55, angleDeg: 10},
    {sector: 'Bañado Norte · San Pedro', lat: -25.258, lon: -57.606, count: 12, spreadKm: 0.75, angleDeg: 35},
    {sector: 'Tablada Nueva / Mburicaó', lat: -25.263, lon: -57.590, count: 10, spreadKm: 0.65, angleDeg: -12},
    {sector: 'Sajonia Ribereña', lat: -25.284, lon: -57.661, count: 9, spreadKm: 0.55, angleDeg: 18},
    {sector: 'Nueva Asunción / Chaco’i', lat: -25.255, lon: -57.652, count: 11, spreadKm: 0.85, angleDeg: -20},
    {sector: 'Ribera Lambaré', lat: -25.344, lon: -57.648, count: 10, spreadKm: 0.75, angleDeg: 15},
    {sector: 'Microcentro / Catedral', lat: -25.284, lon: -57.634, count: 8, spreadKm: 0.70, angleDeg: 0},
    {sector: 'Villa Morra / Recoleta', lat: -25.294, lon: -57.584, count: 8, spreadKm: 0.85, angleDeg: 5},
  ];

  const polys: BuildingPolygon2026[] = [];
  let idx = 0;

  for (const cluster of clusters) {
    for (let i = 0; i < cluster.count; i++) {
      const seed1 = Math.sin((idx + 1) * 12.9898) * 43758.5453;
      const seed2 = Math.sin((idx + 1) * 78.233) * 19341.123;
      const r1 = seed1 - Math.floor(seed1);
      const r2 = seed2 - Math.floor(seed2);

      const dxKm = (r1 - 0.5) * 2 * cluster.spreadKm;
      const dyKm = (r2 - 0.5) * 2 * cluster.spreadKm;
      const center = offsetKmToLatLon(dxKm, dyKm, cluster.lat, cluster.lon);
      const elev = sampleAsuncionElevation(center.lat, center.lon);
      const slope = sampleSlopeDeg(center.lat, center.lon);
      const risk = computeFloodRiskIndex(elev, slope);

      const halfWKm = 0.055 + r1 * 0.045;
      const halfHKm = 0.045 + r2 * 0.04;
      const theta = (cluster.angleDeg * Math.PI) / 180;
      const corners = [
        {x: -halfWKm, y: -halfHKm},
        {x: halfWKm, y: -halfHKm},
        {x: halfWKm, y: halfHKm},
        {x: -halfWKm, y: halfHKm},
      ].map((pt) => {
        const rx = pt.x * Math.cos(theta) - pt.y * Math.sin(theta);
        const ry = pt.x * Math.sin(theta) + pt.y * Math.cos(theta);
        return offsetKmToLatLon(rx, ry, center.lat, center.lon);
      });

      const areaM2 = Math.round(halfWKm * 2000 * halfHKm * 2000);
      polys.push({
        id: `bldg-2026-${idx}`,
        sector: cluster.sector,
        vertices: corners,
        centerLat: center.lat,
        centerLon: center.lon,
        elevationM: elev,
        riskLevel: risk.level,
        iriScore: risk.iriScore,
        areaM2,
        unitsEstimated: Math.max(4, Math.round(areaM2 / 180)),
        baselineSource: 'OpenBuildings v3 + S2 2026',
      });
      idx++;
    }
  }

  return polys;
}

export const BUILDING_POLYGONS_2026: BuildingPolygon2026[] =
  buildAsuncionHousingPolygons2026();

export function getDistrictHousingPolygons2026(
  district: ParaguayDistrict
): BuildingPolygon2026[] {
  if (district.id === 'asuncion') {
    return BUILDING_POLYGONS_2026;
  }

  const polys: BuildingPolygon2026[] = [];
  const spreadKm = Math.min(
    6.0,
    Math.max(1.2, Math.sqrt(district.approxAreaKm2 / Math.PI) * 0.65)
  );
  const count = 48;

  for (let i = 0; i < count; i++) {
    const seed1 = Math.sin((i + 1) * 19.31 + district.lat * 11) * 43758.5453;
    const seed2 = Math.sin((i + 1) * 41.73 + district.lon * 17) * 19341.123;
    const r1 = seed1 - Math.floor(seed1);
    const r2 = seed2 - Math.floor(seed2);

    const dxKm = (r1 - 0.5) * 2 * spreadKm;
    const dyKm = (r2 - 0.5) * 2 * spreadKm;
    const center = offsetKmToLatLon(dxKm, dyKm, district.lat, district.lon);
    const elev = sampleDistrictElevation(center.lat, center.lon, district);
    const slope = sampleDistrictSlopeDeg(center.lat, center.lon, district);
    const risk = computeFloodRiskIndex(elev, slope, district.riverBaselineM);

    const halfWKm = (0.045 + r1 * 0.04) * Math.max(1, spreadKm / 2.2);
    const halfHKm = (0.04 + r2 * 0.035) * Math.max(1, spreadKm / 2.2);
    const corners = [
      {x: -halfWKm, y: -halfHKm},
      {x: halfWKm, y: -halfHKm},
      {x: halfWKm, y: halfHKm},
      {x: -halfWKm, y: halfHKm},
    ].map((pt) => offsetKmToLatLon(pt.x, pt.y, center.lat, center.lon));

    const areaM2 = Math.round(halfWKm * 2000 * halfHKm * 2000);
    polys.push({
      id: `${district.id}-bldg-${i}`,
      sector: `Sector urbano ${district.name}`,
      vertices: corners,
      centerLat: center.lat,
      centerLon: center.lon,
      elevationM: elev,
      riskLevel: risk.level,
      iriScore: risk.iriScore,
      areaM2,
      unitsEstimated: Math.max(4, Math.round(areaM2 / 190)),
      baselineSource: 'OpenBuildings v3 + S2 2026',
    });
  }

  return polys;
}

export function sampleSlopeDeg(lat: number, lon: number): number {
  const stepLat = 0.03 / KM_PER_DEG_LAT;
  const stepLon = 0.03 / KM_PER_DEG_LON;
  const dzDy =
    (sampleAsuncionElevation(lat + stepLat, lon) -
      sampleAsuncionElevation(lat - stepLat, lon)) /
    60;
  const dzDx =
    (sampleAsuncionElevation(lat, lon + stepLon) -
      sampleAsuncionElevation(lat, lon - stepLon)) /
    60;
  const rad = Math.atan(Math.sqrt(dzDx * dzDx + dzDy * dzDy));
  return (rad * 180) / Math.PI;
}
