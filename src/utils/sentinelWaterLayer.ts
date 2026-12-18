import L from 'leaflet';
import {apiUrl} from './apiBase';

export interface S2SceneItem {
  id: string;
  mgrsTile: string;
  datetime: string;
  cloud: number;
  bbox: [number, number, number, number]; // [west, south, east, north]
}

export interface S1SceneItem {
  id: string;
  orbitKey: string;
  orbitState: string;
  platform: string;
  datetime: string;
  bbox: [number, number, number, number]; // [west, south, east, north]
}

export interface JrcSceneItem {
  id: string;
  bbox: [number, number, number, number];
}

export interface S2WaterScenesResponse {
  source: string;
  baselineMode?: 'recent' | 'seasonal';
  baselineWindowLabel?: string;
  baselineDate?: string | null;
  baselineCloudPct?: number | null;
  baselineItems?: S2SceneItem[];
  novemberDate: string | null;
  novemberCloudPct: number | null;
  novemberItems: S2SceneItem[];
  currentDate: string | null;
  currentCloudPct: number | null;
  currentItems: S2SceneItem[];
  fallbackClearDate?: string | null;
  fallbackClearCurItems?: S2SceneItem[];
  s1BaselineDate?: string | null;
  s1BaselineItems?: S1SceneItem[];
  s1CurrentDate?: string | null;
  s1CurrentItems?: S1SceneItem[];
  jrcSource?: string;
  jrcItems?: JrcSceneItem[];
}

export type SatelliteSensorMode = 's2-mndwi' | 's1-sar' | 'fusion';
export type SatelliteWaterViewMode =
  | 'both'
  | 'new-only'
  | 'november'
  | 'current'
  | 'raw-direct';
export type S2OpticalIndex = 'mndwi' | 'aweish' | 'ndwi';
export type S1SarMethod = 'vv-vh' | 'sdwi-log' | 'vv-otsu';

export interface SentinelSpatialMask {
  key: string;
  boundaryKey?: string;
  buffer5kmBbox: [number, number, number, number]; // [west, south, east, north]
  classifyPoint: (lat: number, lon: number) => 0 | 1 | 2; // 0=outside, 1=district, 2=buffer5km
  isGentleSlope?: (lat: number, lon: number) => boolean;
  sampleSrtm?: (lat: number, lon: number) => {elevM: number; slopeDeg: number} | null;
  isBfsFlooded?: (lat: number, lon: number) => boolean;
  maxRiverSurgeElevM?: number;
}

export interface SatelliteWaterMetrics {
  baseValidPct: number | null;
  curValidPct: number | null;
  comparablePct: number | null;
  lowCoverageWarning: boolean;
  baseWaterKm2: number | null;
  curWaterKm2: number | null;
  newExpansionKm2: number | null;
  deltaAreaKm2: number | null;
  deltaAreaPct: number | null;
  districtWaterKm2: number | null;
  buffer5kmWaterKm2: number | null;
  totalZoneWaterKm2: number | null;
  bfsOverlapDistrictKm2?: number | null;
  bfsOverlapBuffer5kmKm2?: number | null;
  tilesSampled: number;
  jrcMaskActive?: boolean;
  otsuThresholdDb?: number | null;
  s2Index?: S2OpticalIndex;
  s1Method?: S1SarMethod;
}

export interface SentinelWaterConfig {
  enabled: boolean;
  viewMode: SatelliteWaterViewMode;
  sensorMode: SatelliteSensorMode;
  s2Index?: S2OpticalIndex;
  s1Method?: S1SarMethod;
  mndwiThreshold: number;
  sarDbThreshold: number;
  sdwiThreshold?: number;
  otsuBiasDb?: number;
  computedOtsuDb?: number | null;
  novItems: S2SceneItem[];
  curItems: S2SceneItem[];
  fallbackCurItems?: S2SceneItem[];
  s1BaseItems: S1SceneItem[];
  s1CurItems: S1SceneItem[];
  jrcItems?: JrcSceneItem[];
  showSarBackdrop?: boolean;
  spatialMask?: SentinelSpatialMask;
}

function tileCenterLonLat(z: number, x: number, y: number): {lat: number; lon: number} {
  const n = Math.pow(2, z);
  const lon = ((x + 0.5) / n) * 360 - 180;
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n)));
  const lat = (latRad * 180) / Math.PI;
  return {lat, lon};
}

function tileBbox(z: number, x: number, y: number): [number, number, number, number] {
  const n = Math.pow(2, z);
  const west = (x / n) * 360 - 180;
  const east = ((x + 1) / n) * 360 - 180;
  const north =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
  const south =
    (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
  return [west, south, east, north];
}

function bboxesOverlap(
  a: [number, number, number, number],
  b: [number, number, number, number]
): boolean {
  return a[0] <= b[2] && a[2] >= b[0] && a[1] <= b[3] && a[3] >= b[1];
}

function lonToTileX(lon: number, z: number): number {
  const n = Math.pow(2, z);
  return Math.max(0, Math.min(n - 1, Math.floor(((lon + 180) / 360) * n)));
}

function latToTileY(lat: number, z: number): number {
  const n = Math.pow(2, z);
  const latRad = (lat * Math.PI) / 180;
  const y =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
  return Math.max(0, Math.min(n - 1, Math.floor(y)));
}

function pickSceneForTile<T extends {bbox: [number, number, number, number]}>(
  items: T[],
  z: number,
  x: number,
  y: number
): T | null {
  if (!items || items.length === 0) return null;
  const {lat, lon} = tileCenterLonLat(z, x, y);
  const containing = items.filter((item) => {
    const [w, s, e, n] = item.bbox;
    return lon >= w && lon <= e && lat >= s && lat <= n;
  });
  if (containing.length > 0) {
    return containing[0];
  }
  let best = items[0];
  let bestDist = Infinity;
  for (const item of items) {
    const [w, s, e, n] = item.bbox;
    const cx = (w + e) / 2;
    const cy = (s + n) / 2;
    const d = Math.hypot(lon - cx, lat - cy);
    if (d < bestDist) {
      bestDist = d;
      best = item;
    }
  }
  return best;
}

const satPixelsCache = new Map<string, Promise<Uint8ClampedArray | null>>();

function fetchTilePixels(
  cacheKey: string,
  url: string
): Promise<Uint8ClampedArray | null> {
  const cached = satPixelsCache.get(cacheKey);
  if (cached) return cached;

  const promise = new Promise<Uint8ClampedArray | null>((resolve) => {
    const img = new Image();
    img.crossOrigin = 'anonymous';
    img.onload = () => {
      try {
        const c = document.createElement('canvas');
        c.width = 256;
        c.height = 256;
        const ctx = c.getContext('2d');
        if (!ctx) {
          resolve(null);
          return;
        }
        ctx.drawImage(img, 0, 0, 256, 256);
        resolve(ctx.getImageData(0, 0, 256, 256).data);
      } catch {
        resolve(null);
      }
    };
    img.onerror = () => resolve(null);
    img.src = url;
  });

  if (satPixelsCache.size > 750) {
    const first = satPixelsCache.keys().next().value;
    if (first) satPixelsCache.delete(first);
  }
  satPixelsCache.set(cacheKey, promise);
  return promise;
}

function fetchSclTilePixels(z: number, x: number, y: number, itemId: string) {
  return fetchTilePixels(
    `scl:${itemId}:${z}/${x}/${y}`,
    apiUrl(`/api/geo/s2-scl/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}`)
  );
}

function fetchS2OpticalTilePixels(
  z: number,
  x: number,
  y: number,
  itemId: string,
  index: S2OpticalIndex
) {
  const endpoint =
    index === 'aweish'
      ? 's2-aweish'
      : index === 'ndwi'
        ? 's2-ndwi'
        : 's2-mndwi';
  return fetchTilePixels(
    `${index}-pb04:${itemId}:${z}/${x}/${y}`,
    apiUrl(
      `/api/geo/${endpoint}/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}&v=pb04`
    )
  );
}

function fetchS1VvTilePixels(z: number, x: number, y: number, itemId: string) {
  return fetchTilePixels(
    `s1vv:${itemId}:${z}/${x}/${y}`,
    apiUrl(`/api/geo/s1-vv/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}`)
  );
}

function fetchS1VhTilePixels(z: number, x: number, y: number, itemId: string) {
  return fetchTilePixels(
    `s1vh:${itemId}:${z}/${x}/${y}`,
    apiUrl(`/api/geo/s1-vh/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}`)
  );
}

function fetchJrcOccurrencePixels(z: number, x: number, y: number, itemId: string) {
  return fetchTilePixels(
    `jrcocc:${itemId}:${z}/${x}/${y}`,
    apiUrl(
      `/api/geo/jrc-occurrence/${z}/${x}/${y}.png?item=${encodeURIComponent(itemId)}`
    )
  );
}

/**
 * ESA Sen2Cor SCL QA filter:
 * Discard classes 0 (No Data), 1 (Saturated/Defective), 3 (Cloud Shadows),
 * 8 (Cloud Medium Prob), 9 (Cloud High Prob), 10 (Thin Cirrus), 11 (Snow/Ice).
 * Keep classes 2 (Dark Area Pixels - handled strictly in water threshold), 4 (Vegetation),
 * 5 (Not Vegetated), 6 (Water), 7 (Unclassified).
 */
function isSclQaValid(sclClass: number): boolean {
  return sclClass === 2 || (sclClass >= 4 && sclClass <= 7);
}

function evalS2Pixel(
  sclPixels: Uint8ClampedArray | null,
  indexPixels: Uint8ClampedArray | null,
  p: number,
  thresh: number,
  s2Index: S2OpticalIndex
): {valid: boolean; water: boolean} {
  if (sclPixels === null || sclPixels[p + 3] <= 128) {
    return {valid: false, water: false};
  }
  const scl = sclPixels[p];
  if (!isSclQaValid(scl)) {
    return {valid: false, water: false};
  }
  if (indexPixels !== null && indexPixels[p + 3] > 128) {
    if (s2Index === 'aweish') {
      // AWEIsh rescaled from [-1.5, 1.0]
      const aweish = (indexPixels[p] / 255) * 2.5 - 1.5;
      const water =
        scl === 2
          ? aweish >= Math.max(0.04, thresh + 0.04)
          : aweish >= thresh;
      return {valid: true, water};
    }
    const val = (indexPixels[p] / 255) * 2 - 1;
    // With PB04+ (-1000 DN) reflectance fixed, land drops sharply (~-0.42), so dark/shadowed
    // urban pixels only need a gentle guard to retain shallow water under shadow.
    const darkMin = s2Index === 'ndwi' ? 0.05 : 0.06;
    const darkBump = s2Index === 'ndwi' ? 0.06 : 0.08;
    const water =
      scl === 2 ? val >= Math.max(darkMin, thresh + darkBump) : val >= thresh;
    return {valid: true, water};
  }
  return {valid: true, water: scl === 6};
}

const OTSU_BINS = 64;
const OTSU_MIN_DB = -26.0;
const OTSU_MAX_DB = -4.0;

function computeOtsuThresholdDb(hist: Uint32Array): number | null {
  let total = 0;
  let sumAll = 0;
  const binWidth = (OTSU_MAX_DB - OTSU_MIN_DB) / OTSU_BINS;

  for (let b = 0; b < OTSU_BINS; b++) {
    const count = hist[b];
    if (count === 0) continue;
    total += count;
    const binVal = OTSU_MIN_DB + (b + 0.5) * binWidth;
    sumAll += count * binVal;
  }

  if (total < 200) return null;

  let wB = 0;
  let sumB = 0;
  let maxVar = -1;
  let bestDb = -16.0;

  for (let b = 0; b < OTSU_BINS; b++) {
    const count = hist[b];
    if (count === 0) continue;
    wB += count;
    const wF = total - wB;
    if (wF === 0) break;

    const binVal = OTSU_MIN_DB + (b + 0.5) * binWidth;
    sumB += count * binVal;

    const mB = sumB / wB;
    const mF = (sumAll - sumB) / wF;
    const betweenVar = wB * wF * (mB - mF) * (mB - mF);
    if (betweenVar > maxVar) {
      maxVar = betweenVar;
      bestDb = binVal;
    }
  }

  // Clamp to hydrologically valid Sentinel-1 water range so unimodal dry districts don't drift
  const clamped = Math.max(-19.5, Math.min(-13.5, bestDb));
  return Number(clamped.toFixed(1));
}

function evalS1Pixel(
  vvLin: number,
  vvDb: number,
  hasVh: boolean,
  vhLin: number,
  vhDb: number,
  method: S1SarMethod,
  sarThreshDb: number,
  sdwiThresh: number,
  effectiveOtsuDb: number
): boolean {
  if (method === 'sdwi-log') {
    if (!hasVh) {
      return vvDb <= sarThreshDb;
    }
    // Jia et al. dual-pol SDWI log adapted to linear Sentinel-1 RTC backscatter:
    // -(ln(10 * VV * VH) + 8) >= threshold => smooth low-backscatter open water
    const sdwiLog = -(Math.log(10 * vvLin * vhLin + 1e-8) + 8);
    return sdwiLog >= sdwiThresh;
  }

  if (method === 'vv-otsu') {
    return vvDb <= effectiveOtsuDb && (!hasVh || vhDb <= effectiveOtsuDb - 2.5);
  }

  return vvDb <= sarThreshDb && (!hasVh || vhDb <= sarThreshDb - 2.5);
}

const MAX_SPATIAL_ZONE_GRID_CACHE = 300;
const spatialZoneGridCache = new Map<
  string,
  {grid: Uint8Array; zoneCount: number} | null
>();

function buildSpatialZoneGrid(
  mask: SentinelSpatialMask,
  z: number,
  x: number,
  y: number
): {grid: Uint8Array; zoneCount: number} | null {
  const cacheKey = `${mask.boundaryKey ?? mask.key}:${z}/${x}/${y}`;
  if (spatialZoneGridCache.has(cacheKey)) {
    return spatialZoneGridCache.get(cacheKey) ?? null;
  }

  const tb = tileBbox(z, x, y);
  if (!bboxesOverlap(tb, mask.buffer5kmBbox)) {
    if (spatialZoneGridCache.size >= MAX_SPATIAL_ZONE_GRID_CACHE) {
      const oldest = spatialZoneGridCache.keys().next().value;
      if (oldest) spatialZoneGridCache.delete(oldest);
    }
    spatialZoneGridCache.set(cacheKey, null);
    return null;
  }

  const STEP = 4;
  const gw = 256 / STEP; // 64
  const gh = 256 / STEP; // 64
  const grid = new Uint8Array(gw * gh);
  const n = Math.pow(2, z);
  let zoneCount = 0;

  for (let gy = 0; gy < gh; gy++) {
    const py = gy * STEP + STEP / 2;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + py / 256)) / n))) * 180) /
      Math.PI;
    for (let gx = 0; gx < gw; gx++) {
      const px = gx * STEP + STEP / 2;
      const lon = ((x + px / 256) / n) * 360 - 180;
      const cls = mask.classifyPoint(lat, lon);
      grid[gy * gw + gx] = cls;
      if (cls !== 0) zoneCount++;
    }
  }

  const result = zoneCount > 0 ? {grid, zoneCount} : null;
  if (spatialZoneGridCache.size >= MAX_SPATIAL_ZONE_GRID_CACHE) {
    const oldest = spatialZoneGridCache.keys().next().value;
    if (oldest) spatialZoneGridCache.delete(oldest);
  }
  spatialZoneGridCache.set(cacheKey, result);
  return result;
}

interface EvaluatedTileMasks {
  w: number;
  h: number;
  spatialGrid: Uint8Array | null;
  baseWaterArr: Uint8Array;
  jrcPermanentArr: Uint8Array;
  curWaterArr: Uint8Array;
  newFloodArr: Uint8Array;
  sarGrayArr: Uint8Array;
  hasJrcData: boolean;
  zoneTotalPx: number;
  baseValidPx: number;
  curValidPx: number;
  comparablePx: number;
  baseWaterKm2: number;
  curWaterKm2: number;
  newExpansionKm2: number;
  districtWaterKm2: number;
  buffer5kmWaterKm2: number;
  bfsOverlapDistrictKm2: number;
  bfsOverlapBuffer5kmKm2: number;
  otsuHist?: Uint32Array;
}

async function evaluateTileInAoi(
  z: number,
  x: number,
  y: number,
  cfgSnap: SentinelWaterConfig,
  spatialGrid: Uint8Array | null,
  collectOtsuHist = false
): Promise<EvaluatedTileMasks | null> {
  const s2BaseScene = pickSceneForTile(cfgSnap.novItems, z, x, y);
  const s2CurScene = pickSceneForTile(cfgSnap.curItems, z, x, y);
  const s2FallbackCand = pickSceneForTile(cfgSnap.fallbackCurItems ?? [], z, x, y);
  const s2FallbackCurScene =
    s2FallbackCand && s2FallbackCand.id !== s2CurScene?.id ? s2FallbackCand : null;
  const s1BaseScene = pickSceneForTile(cfgSnap.s1BaseItems, z, x, y);
  const s1CurScene = pickSceneForTile(cfgSnap.s1CurItems, z, x, y);
  const jrcScene = pickSceneForTile(cfgSnap.jrcItems ?? [], z, x, y);

  const usesS2 =
    cfgSnap.sensorMode === 's2-mndwi' || cfgSnap.sensorMode === 'fusion';
  const usesS1 =
    cfgSnap.sensorMode === 's1-sar' || cfgSnap.sensorMode === 'fusion';

  const hasAnySource =
    (usesS2 && (s2BaseScene || s2CurScene || s2FallbackCurScene)) ||
    (usesS1 && (s1BaseScene || s1CurScene));

  if (!hasAnySource) return null;

  const s2Index: S2OpticalIndex = cfgSnap.s2Index ?? 'mndwi';
  const s1Method: S1SarMethod = cfgSnap.s1Method ?? 'vv-vh';

  const [
    s2BaseScl,
    s2BaseIdx,
    s2CurScl,
    s2CurIdx,
    s2FbScl,
    s2FbIdx,
    s1BaseVv,
    s1BaseVh,
    s1CurVv,
    s1CurVh,
    jrcOcc,
  ] = await Promise.all([
    usesS2 && s2BaseScene
      ? fetchSclTilePixels(z, x, y, s2BaseScene.id)
      : Promise.resolve(null),
    usesS2 && s2BaseScene
      ? fetchS2OpticalTilePixels(z, x, y, s2BaseScene.id, s2Index)
      : Promise.resolve(null),
    usesS2 && s2CurScene
      ? fetchSclTilePixels(z, x, y, s2CurScene.id)
      : Promise.resolve(null),
    usesS2 && s2CurScene
      ? fetchS2OpticalTilePixels(z, x, y, s2CurScene.id, s2Index)
      : Promise.resolve(null),
    usesS2 && s2FallbackCurScene
      ? fetchSclTilePixels(z, x, y, s2FallbackCurScene.id)
      : Promise.resolve(null),
    usesS2 && s2FallbackCurScene
      ? fetchS2OpticalTilePixels(z, x, y, s2FallbackCurScene.id, s2Index)
      : Promise.resolve(null),
    usesS1 && s1BaseScene
      ? fetchS1VvTilePixels(z, x, y, s1BaseScene.id)
      : Promise.resolve(null),
    usesS1 && s1BaseScene
      ? fetchS1VhTilePixels(z, x, y, s1BaseScene.id)
      : Promise.resolve(null),
    usesS1 && s1CurScene
      ? fetchS1VvTilePixels(z, x, y, s1CurScene.id)
      : Promise.resolve(null),
    usesS1 && s1CurScene
      ? fetchS1VhTilePixels(z, x, y, s1CurScene.id)
      : Promise.resolve(null),
    jrcScene ? fetchJrcOccurrencePixels(z, x, y, jrcScene.id) : Promise.resolve(null),
  ]);

  const w = 256;
  const h = 256;
  const totalPx = w * h;

  const n = Math.pow(2, z);
  const latRad = Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n)));
  const metersPerPixel = (156543.03392 * Math.cos(latRad)) / Math.pow(2, z);
  const pixelAreaKm2 = (metersPerPixel * metersPerPixel) / 1e6;

  const mndwiThresh = cfgSnap.mndwiThreshold;
  const sarThresh = cfgSnap.sarDbThreshold;
  const sdwiThresh = cfgSnap.sdwiThreshold ?? 0.0;
  const effectiveOtsuDb =
    (cfgSnap.computedOtsuDb ?? sarThresh) + (cfgSnap.otsuBiasDb ?? 0.0);

  const zoneArr = new Uint8Array(totalPx);
  const baseValidArr = new Uint8Array(totalPx);
  const curValidArr = new Uint8Array(totalPx);
  const baseWaterArr = new Uint8Array(totalPx);
  const jrcPermanentArr = new Uint8Array(totalPx);
  const curWaterArr = new Uint8Array(totalPx);
  const newFloodArr = new Uint8Array(totalPx);
  const sarGrayArr = new Uint8Array(totalPx);
  const otsuHist = collectOtsuHist ? new Uint32Array(OTSU_BINS) : undefined;

  let hasJrcData = false;
  let zoneTotalPx = 0;
  let baseValidPx = 0;
  let curValidPx = 0;
  let comparablePx = 0;
  let baseWaterComparablePx = 0;
  let curWaterComparablePx = 0;
  let newExpansionPx = 0;
  let districtWaterPx = 0;
  let buffer5kmWaterPx = 0;
  let bfsOverlapDistrictPx = 0;
  let bfsOverlapBuffer5kmPx = 0;

  // Pass 1: Clip strictly to District + 5 km Buffer & classify optical/radar/JRC pixels
  for (let i = 0; i < totalPx; i++) {
    const px = i % w;
    const py = (i - px) / w;
    let zoneCls = 1;
    if (spatialGrid) {
      const gx = px >> 2;
      const gy = py >> 2;
      zoneCls = spatialGrid[gy * 64 + gx];
    }
    zoneArr[i] = zoneCls;
    if (zoneCls === 0) continue;
    zoneTotalPx++;

    const p = i * 4;

    // JRC Global Surface Water (1984-2021) permanent water mask (occurrence >= 80%)
    let isJrcPermanent = false;
    if (jrcOcc !== null && jrcOcc[p + 3] > 128) {
      hasJrcData = true;
      const occPct = (jrcOcc[p] / 255) * 100;
      if (occPct >= 80) {
        isJrcPermanent = true;
        jrcPermanentArr[i] = 1;
      }
    }

    // Store Sentinel-1 SAR backscatter grayscale (0..255) inside AOI for radar backdrop
    if (usesS1 && s1CurVv !== null && s1CurVv[p + 3] > 128) {
      const vvLin = Math.max(0.0001, (s1CurVv[p] / 255) * 0.08);
      const vvDb = 10 * Math.log10(vvLin);
      const norm = Math.max(0, Math.min(1, (vvDb + 25) / 20));
      sarGrayArr[i] = Math.round(norm * 255);

      if (otsuHist) {
        const normBin = Math.floor(
          ((vvDb - OTSU_MIN_DB) / (OTSU_MAX_DB - OTSU_MIN_DB)) * OTSU_BINS
        );
        const clampedBin = Math.max(0, Math.min(OTSU_BINS - 1, normBin));
        otsuHist[clampedBin]++;
      }
    }

    // Sentinel-2 Optical evaluation: newest pass reinforced by clear recent pass where cloudy
    const s2BaseEval = usesS2
      ? evalS2Pixel(s2BaseScl, s2BaseIdx, p, mndwiThresh, s2Index)
      : {valid: false, water: false};
    const s2BaseValid = s2BaseEval.valid;
    const s2BaseWater = s2BaseEval.water;

    let s2CurEval = usesS2
      ? evalS2Pixel(s2CurScl, s2CurIdx, p, mndwiThresh, s2Index)
      : {valid: false, water: false};
    if (usesS2 && !s2CurEval.valid && s2FbScl !== null) {
      s2CurEval = evalS2Pixel(s2FbScl, s2FbIdx, p, mndwiThresh, s2Index);
    }
    const s2CurValid = s2CurEval.valid;
    const s2CurWater = s2CurEval.water;

    // Dual-polarization Sentinel-1 RTC SAR (VV+VH, SDWI log, or AOI-adaptive Otsu)
    let s1BaseValid = false;
    let s1BaseWater = false;
    if (usesS1 && s1BaseVv !== null && s1BaseVv[p + 3] > 128) {
      s1BaseValid = true;
      const vvLin = Math.max(0.0001, (s1BaseVv[p] / 255) * 0.08);
      const vvDb = 10 * Math.log10(vvLin);
      const hasVh = s1BaseVh !== null && s1BaseVh[p + 3] > 128;
      const vhLin = hasVh
        ? Math.max(0.0001, (s1BaseVh![p] / 255) * 0.03)
        : 0.0001;
      const vhDb = hasVh ? 10 * Math.log10(vhLin) : -99;
      s1BaseWater = evalS1Pixel(
        vvLin,
        vvDb,
        hasVh,
        vhLin,
        vhDb,
        s1Method,
        sarThresh,
        sdwiThresh,
        effectiveOtsuDb
      );
    }

    let s1CurValid = false;
    let s1CurWater = false;
    if (usesS1 && s1CurVv !== null && s1CurVv[p + 3] > 128) {
      s1CurValid = true;
      const vvLin = Math.max(0.0001, (s1CurVv[p] / 255) * 0.08);
      const vvDb = 10 * Math.log10(vvLin);
      const hasVh = s1CurVh !== null && s1CurVh[p + 3] > 128;
      const vhLin = hasVh
        ? Math.max(0.0001, (s1CurVh![p] / 255) * 0.03)
        : 0.0001;
      const vhDb = hasVh ? 10 * Math.log10(vhLin) : -99;
      s1CurWater = evalS1Pixel(
        vvLin,
        vvDb,
        hasVh,
        vhLin,
        vhDb,
        s1Method,
        sarThresh,
        sdwiThresh,
        effectiveOtsuDb
      );
    }

    let baseValid = false;
    let baseWater = false;
    let curValid = false;
    let curWater = false;

    if (cfgSnap.sensorMode === 's2-mndwi') {
      baseValid = s2BaseValid;
      baseWater = s2BaseWater;
      curValid = s2CurValid;
      curWater = s2CurWater;
    } else if (cfgSnap.sensorMode === 's1-sar') {
      baseValid = s1BaseValid;
      baseWater = s1BaseWater;
      curValid = s1CurValid;
      curWater = s1CurWater;
    } else {
      baseValid = s2BaseValid || s1BaseValid;
      baseWater = s2BaseValid
        ? s2BaseWater
        : s1BaseValid
          ? s1BaseWater
          : false;
      curValid = s2CurValid || s1CurValid;
      curWater = s2CurValid
        ? s2CurWater
        : s1CurValid
          ? s1CurWater
          : false;
    }

    const effectiveBaseWater = baseWater || isJrcPermanent;

    if (baseValid || isJrcPermanent) {
      baseValidArr[i] = 1;
      baseValidPx++;
      if (effectiveBaseWater) {
        baseWaterArr[i] = 1;
      }
    }
    if (curValid) {
      curValidArr[i] = 1;
      curValidPx++;
      if (curWater) {
        curWaterArr[i] = 1;
      }
    }
    if ((baseValid || isJrcPermanent) && curValid) {
      comparablePx++;
      if (effectiveBaseWater) baseWaterComparablePx++;
      if (curWater) curWaterComparablePx++;
    }
  }

  // Pass 2: 3x3 spatial coherence despeckling + NASA SRTM slope & river-surge filtering
  const maxSurgeElevM = cfgSnap.spatialMask?.maxRiverSurgeElevM;
  // Remove only isolated specks on optical S2 (keeps narrow flooded streets/arroyos); keep stronger filter on radar
  const minCoherenceNeighbors = cfgSnap.sensorMode === 's1-sar' ? 3 : 1;

  for (let i = 0; i < totalPx; i++) {
    const zoneCls = zoneArr[i];
    if (zoneCls === 0) continue;

    if (
      baseValidArr[i] !== 1 ||
      curValidArr[i] !== 1 ||
      jrcPermanentArr[i] === 1 ||
      baseWaterArr[i] !== 0 ||
      curWaterArr[i] !== 1
    ) {
      continue;
    }

    const px = i % w;
    const py = (i - px) / w;

    let curNeighbors = 0;
    let baseNeighbors = 0;
    const yMin = Math.max(0, py - 1);
    const yMax = Math.min(h - 1, py + 1);
    const xMin = Math.max(0, px - 1);
    const xMax = Math.min(w - 1, px + 1);
    for (let ny = yMin; ny <= yMax; ny++) {
      const rowOff = ny * w;
      for (let nx = xMin; nx <= xMax; nx++) {
        if (nx === px && ny === py) continue;
        const nIdx = rowOff + nx;
        if (curWaterArr[nIdx] === 1) curNeighbors++;
        if (baseWaterArr[nIdx] === 1 || jrcPermanentArr[nIdx] === 1) {
          baseNeighbors++;
        }
      }
    }
    if (curNeighbors < minCoherenceNeighbors && baseNeighbors === 0) {
      continue;
    }

    const fracX = (px + 0.5) / w;
    const fracY = (py + 0.5) / h;
    const pixLon = ((x + fracX) / n) * 360 - 180;
    const pixLat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + fracY)) / n))) * 180) /
      Math.PI;

    if (cfgSnap.spatialMask?.sampleSrtm) {
      const srtm = cfgSnap.spatialMask.sampleSrtm(pixLat, pixLon);
      if (srtm) {
        if (srtm.slopeDeg > 8.0) continue;
        if (maxSurgeElevM !== undefined && srtm.elevM > maxSurgeElevM) continue;
      }
    } else if (cfgSnap.spatialMask?.isGentleSlope) {
      if (!cfgSnap.spatialMask.isGentleSlope(pixLat, pixLon)) {
        continue;
      }
    }

    newFloodArr[i] = 1;
    newExpansionPx++;
    const overlapsBfs = Boolean(cfgSnap.spatialMask?.isBfsFlooded?.(pixLat, pixLon));
    if (zoneCls === 1) {
      districtWaterPx++;
      if (overlapsBfs) bfsOverlapDistrictPx++;
    } else if (zoneCls === 2) {
      buffer5kmWaterPx++;
      if (overlapsBfs) bfsOverlapBuffer5kmPx++;
    }
  }

  return {
    w,
    h,
    spatialGrid,
    baseWaterArr,
    jrcPermanentArr,
    curWaterArr,
    newFloodArr,
    sarGrayArr,
    hasJrcData,
    zoneTotalPx,
    baseValidPx,
    curValidPx,
    comparablePx,
    baseWaterKm2: baseWaterComparablePx * pixelAreaKm2,
    curWaterKm2: curWaterComparablePx * pixelAreaKm2,
    newExpansionKm2: newExpansionPx * pixelAreaKm2,
    districtWaterKm2: districtWaterPx * pixelAreaKm2,
    buffer5kmWaterKm2: buffer5kmWaterPx * pixelAreaKm2,
    bfsOverlapDistrictKm2: bfsOverlapDistrictPx * pixelAreaKm2,
    bfsOverlapBuffer5kmKm2: bfsOverlapBuffer5kmPx * pixelAreaKm2,
    otsuHist,
  };
}

const EMPTY_METRICS: SatelliteWaterMetrics = {
  baseValidPct: null,
  curValidPct: null,
  comparablePct: null,
  lowCoverageWarning: false,
  baseWaterKm2: null,
  curWaterKm2: null,
  newExpansionKm2: null,
  deltaAreaKm2: null,
  deltaAreaPct: null,
  districtWaterKm2: null,
  buffer5kmWaterKm2: null,
  totalZoneWaterKm2: null,
  bfsOverlapDistrictKm2: null,
  bfsOverlapBuffer5kmKm2: null,
  tilesSampled: 0,
  jrcMaskActive: false,
  otsuThresholdDb: null,
};

export class SentinelWaterOverlayLayer extends L.GridLayer {
  private cfg: SentinelWaterConfig;
  private onMetricsChange?: (metrics: SatelliteWaterMetrics) => void;
  private zonalGen = 0;
  private waterTileCache = new Map<
    string,
    {w: number; h: number; curWater: Uint8Array; isNew: Uint8Array}
  >();

  constructor(
    cfg: SentinelWaterConfig,
    options?: L.GridLayerOptions,
    onMetricsChange?: (metrics: SatelliteWaterMetrics) => void
  ) {
    super({
      tileSize: 256,
      maxNativeZoom: 13,
      maxZoom: 18,
      minZoom: 6,
      ...options,
    });
    this.cfg = cfg;
    this.onMetricsChange = onMetricsChange;
    this.recomputeZonalMetrics();
  }

  public updateConfig(next: SentinelWaterConfig): void {
    const sameEnabled = this.cfg.enabled === next.enabled;
    const sameView = this.cfg.viewMode === next.viewMode;
    const sameSensor = this.cfg.sensorMode === next.sensorMode;
    const sameS2Index = (this.cfg.s2Index ?? 'mndwi') === (next.s2Index ?? 'mndwi');
    const sameS1Method = (this.cfg.s1Method ?? 'vv-vh') === (next.s1Method ?? 'vv-vh');
    const sameBackdrop =
      Boolean(this.cfg.showSarBackdrop) === Boolean(next.showSarBackdrop);
    const sameMndwi = Math.abs(this.cfg.mndwiThreshold - next.mndwiThreshold) < 1e-6;
    const sameSar = Math.abs(this.cfg.sarDbThreshold - next.sarDbThreshold) < 1e-6;
    const sameSdwi =
      Math.abs((this.cfg.sdwiThreshold ?? 0) - (next.sdwiThreshold ?? 0)) < 1e-6;
    const sameOtsuBias =
      Math.abs((this.cfg.otsuBiasDb ?? 0) - (next.otsuBiasDb ?? 0)) < 1e-6;
    const sameNov =
      this.cfg.novItems.map((i) => i.id).join(',') ===
      next.novItems.map((i) => i.id).join(',');
    const sameCur =
      this.cfg.curItems.map((i) => i.id).join(',') ===
      next.curItems.map((i) => i.id).join(',');
    const sameFallbackCur =
      (this.cfg.fallbackCurItems ?? []).map((i) => i.id).join(',') ===
      (next.fallbackCurItems ?? []).map((i) => i.id).join(',');
    const sameS1Base =
      this.cfg.s1BaseItems.map((i) => i.id).join(',') ===
      next.s1BaseItems.map((i) => i.id).join(',');
    const sameS1Cur =
      this.cfg.s1CurItems.map((i) => i.id).join(',') ===
      next.s1CurItems.map((i) => i.id).join(',');
    const sameJrc =
      (this.cfg.jrcItems ?? []).map((i) => i.id).join(',') ===
      (next.jrcItems ?? []).map((i) => i.id).join(',');

    const sameSpatial =
      (this.cfg.spatialMask?.key ?? '') === (next.spatialMask?.key ?? '');

    const sceneOrMaskChanged =
      !sameS1Cur || !sameSpatial || !sameSensor || !sameS1Method;

    const analysisChanged =
      !sameEnabled ||
      !sameSensor ||
      !sameS2Index ||
      !sameS1Method ||
      !sameMndwi ||
      !sameSar ||
      !sameSdwi ||
      !sameOtsuBias ||
      !sameNov ||
      !sameCur ||
      !sameFallbackCur ||
      !sameS1Base ||
      !sameS1Cur ||
      !sameJrc ||
      !sameSpatial;

    const preservedOtsu = sceneOrMaskChanged ? null : (this.cfg.computedOtsuDb ?? null);
    this.cfg = {...next, computedOtsuDb: preservedOtsu};

    if (analysisChanged) {
      this.waterTileCache.clear();
      this.recomputeZonalMetrics();
    }
    if (analysisChanged || !sameView || !sameBackdrop) {
      this.redraw();
    }
  }

  public sampleWaterAtLatLon(
    lat: number,
    lon: number
  ): {detected: boolean; isNew: boolean} | null {
    // Check highest cached zoom first (13 down to 10) for sharpest field validation
    for (let z = 13; z >= 10; z--) {
      const n = 1 << z;
      const xFloat = ((lon + 180) / 360) * n;
      const latRad = (lat * Math.PI) / 180;
      const yFloat =
        ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;
      const tx = Math.floor(xFloat);
      const ty = Math.floor(yFloat);
      const cached = this.waterTileCache.get(`${z}/${tx}/${ty}`);
      if (!cached) continue;
      const px = Math.min(cached.w - 1, Math.max(0, Math.floor((xFloat - tx) * cached.w)));
      const py = Math.min(cached.h - 1, Math.max(0, Math.floor((yFloat - ty) * cached.h)));
      const idx = py * cached.w + px;
      const isNew = cached.isNew[idx] === 1;
      const detected = isNew || cached.curWater[idx] === 1;
      return {detected, isNew};
    }
    return null;
  }

  /**
   * Computes zonal metrics once over a fixed canonical tile grid covering ONLY
   * the selected district + 5 km buffer, so panning or zooming never alters metrics.
   */
  private recomputeZonalMetrics(isOtsuRefinementPass = false): void {
    this.zonalGen += 1;
    const genSnap = this.zonalGen;
    const cfgSnap = this.cfg;

    if (!cfgSnap.enabled || !cfgSnap.spatialMask) {
      this.onMetricsChange?.(EMPTY_METRICS);
      return;
    }

    const usesS2 =
      cfgSnap.sensorMode === 's2-mndwi' || cfgSnap.sensorMode === 'fusion';
    const usesS1 =
      cfgSnap.sensorMode === 's1-sar' || cfgSnap.sensorMode === 'fusion';
    const hasAnySource =
      (usesS2 && (cfgSnap.novItems.length > 0 || cfgSnap.curItems.length > 0)) ||
      (usesS1 && (cfgSnap.s1BaseItems.length > 0 || cfgSnap.s1CurItems.length > 0));

    if (!hasAnySource) {
      this.onMetricsChange?.(EMPTY_METRICS);
      return;
    }

    if (!isOtsuRefinementPass) {
      this.onMetricsChange?.(EMPTY_METRICS);
    }

    const [bw, bs, be, bn] = cfgSnap.spatialMask.buffer5kmBbox;
    let z = 8;
    let xMin = 0;
    let xMax = 0;
    let yMin = 0;
    let yMax = 0;

    for (const candZ of [12, 11, 10, 9, 8]) {
      const tx0 = lonToTileX(bw, candZ);
      const tx1 = lonToTileX(be, candZ);
      const ty0 = latToTileY(bn, candZ);
      const ty1 = latToTileY(bs, candZ);
      const count = (tx1 - tx0 + 1) * (ty1 - ty0 + 1);
      z = candZ;
      xMin = tx0;
      xMax = tx1;
      yMin = ty0;
      yMax = ty1;
      if (count <= 25) break;
    }

    const wantOtsuHist =
      usesS1 &&
      (cfgSnap.s1Method ?? 'vv-vh') === 'vv-otsu' &&
      !isOtsuRefinementPass &&
      cfgSnap.computedOtsuDb == null;

    const tileTasks: Array<Promise<EvaluatedTileMasks | null>> = [];
    for (let ty = yMin; ty <= yMax; ty++) {
      for (let tx = xMin; tx <= xMax; tx++) {
        const built = buildSpatialZoneGrid(cfgSnap.spatialMask, z, tx, ty);
        if (!built) continue;
        tileTasks.push(evaluateTileInAoi(z, tx, ty, cfgSnap, built.grid, wantOtsuHist));
      }
    }

    if (tileTasks.length === 0) {
      this.onMetricsChange?.(EMPTY_METRICS);
      return;
    }

    Promise.all(tileTasks)
      .then((results) => {
        if (this.zonalGen !== genSnap || !this.onMetricsChange) return;

        // If AOI-wide Otsu threshold was just computed, refine metrics & tile rendering instantaneously from cache
        if (wantOtsuHist) {
          const globalHist = new Uint32Array(OTSU_BINS);
          for (const r of results) {
            if (!r?.otsuHist) continue;
            for (let b = 0; b < OTSU_BINS; b++) {
              globalHist[b] += r.otsuHist[b];
            }
          }
          const otsuDb = computeOtsuThresholdDb(globalHist);
          if (otsuDb !== null) {
            this.cfg = {...this.cfg, computedOtsuDb: otsuDb};
            this.recomputeZonalMetrics(true);
            this.redraw();
            return;
          }
        }

        let zoneTotalPx = 0;
        let baseValidPx = 0;
        let curValidPx = 0;
        let comparablePx = 0;
        let baseWaterKm2 = 0;
        let curWaterKm2 = 0;
        let newExpansionKm2 = 0;
        let districtWaterKm2 = 0;
        let buffer5kmWaterKm2 = 0;
        let bfsOverlapDistrictKm2 = 0;
        let bfsOverlapBuffer5kmKm2 = 0;
        let tilesSampled = 0;
        let jrcMaskActive = false;

        for (const r of results) {
          if (!r || r.zoneTotalPx === 0) continue;
          tilesSampled++;
          if (r.hasJrcData) jrcMaskActive = true;
          zoneTotalPx += r.zoneTotalPx;
          baseValidPx += r.baseValidPx;
          curValidPx += r.curValidPx;
          comparablePx += r.comparablePx;
          baseWaterKm2 += r.baseWaterKm2;
          curWaterKm2 += r.curWaterKm2;
          newExpansionKm2 += r.newExpansionKm2;
          districtWaterKm2 += r.districtWaterKm2;
          buffer5kmWaterKm2 += r.buffer5kmWaterKm2;
          bfsOverlapDistrictKm2 += r.bfsOverlapDistrictKm2;
          bfsOverlapBuffer5kmKm2 += r.bfsOverlapBuffer5kmKm2;
        }

        if (zoneTotalPx === 0 || tilesSampled === 0) {
          this.onMetricsChange(EMPTY_METRICS);
          return;
        }

        const baseValidPct = Number(((baseValidPx / zoneTotalPx) * 100).toFixed(1));
        const curValidPct = Number(((curValidPx / zoneTotalPx) * 100).toFixed(1));
        const comparablePct = Number(((comparablePx / zoneTotalPx) * 100).toFixed(1));
        const lowCoverageWarning =
          baseValidPct < 85 || curValidPct < 85 || comparablePct < 85;

        const baseKm2 = Number(baseWaterKm2.toFixed(2));
        const curKm2 = Number(curWaterKm2.toFixed(2));
        const distKm2 = Number(districtWaterKm2.toFixed(2));
        const bufKm2 = Number(buffer5kmWaterKm2.toFixed(2));
        const totalNewKm2 = Number((distKm2 + bufKm2).toFixed(2));
        const expKm2 = Number(Math.max(newExpansionKm2, totalNewKm2).toFixed(2));
        const deltaKm2 = Number((curKm2 - baseKm2).toFixed(2));
        const deltaPct =
          baseKm2 > 0.01 ? Number(((deltaKm2 / baseKm2) * 100).toFixed(1)) : null;

        const effectiveOtsuDb =
          cfgSnap.computedOtsuDb != null
            ? Number((cfgSnap.computedOtsuDb + (cfgSnap.otsuBiasDb ?? 0)).toFixed(1))
            : null;

        this.onMetricsChange({
          baseValidPct,
          curValidPct,
          comparablePct,
          lowCoverageWarning,
          baseWaterKm2: baseKm2,
          curWaterKm2: curKm2,
          newExpansionKm2: expKm2,
          deltaAreaKm2: deltaKm2,
          deltaAreaPct: deltaPct,
          districtWaterKm2: distKm2,
          buffer5kmWaterKm2: bufKm2,
          totalZoneWaterKm2: totalNewKm2,
          bfsOverlapDistrictKm2: Number(bfsOverlapDistrictKm2.toFixed(2)),
          bfsOverlapBuffer5kmKm2: Number(bfsOverlapBuffer5kmKm2.toFixed(2)),
          tilesSampled,
          jrcMaskActive,
          otsuThresholdDb: effectiveOtsuDb,
          s2Index: cfgSnap.s2Index ?? 'mndwi',
          s1Method: cfgSnap.s1Method ?? 'vv-vh',
        });
      })
      .catch(() => {
        if (this.zonalGen === genSnap) {
          this.onMetricsChange?.(EMPTY_METRICS);
        }
      });
  }

  public createTile(coords: L.Coords, done: L.DoneCallback): HTMLElement {
    const tile = document.createElement('canvas');
    const size = this.getTileSize();
    tile.width = size.x;
    tile.height = size.y;

    const cfgSnap = this.cfg;
    if (!cfgSnap.enabled || !cfgSnap.spatialMask) {
      setTimeout(() => done(undefined, tile), 0);
      return tile;
    }

    const built = buildSpatialZoneGrid(
      cfgSnap.spatialMask,
      coords.z,
      coords.x,
      coords.y
    );
    if (!built) {
      setTimeout(() => done(undefined, tile), 0);
      return tile;
    }

    evaluateTileInAoi(coords.z, coords.x, coords.y, cfgSnap, built.grid)
      .then((res) => {
        if (!res) {
          done(undefined, tile);
          return;
        }
        const ctx = tile.getContext('2d');
        if (!ctx) {
          done(undefined, tile);
          return;
        }

        const {
          w,
          h,
          spatialGrid,
          baseWaterArr,
          jrcPermanentArr,
          curWaterArr,
          newFloodArr,
          sarGrayArr,
        } = res;
        const totalPx = w * h;
        if (this.waterTileCache.size >= 140) {
          const oldest = this.waterTileCache.keys().next().value;
          if (oldest) this.waterTileCache.delete(oldest);
        }
        this.waterTileCache.set(`${coords.z}/${coords.x}/${coords.y}`, {
          w,
          h,
          curWater: curWaterArr,
          isNew: newFloodArr,
        });
        const out = ctx.createImageData(w, h);
        const outData = out.data;

        const showSarBg =
          Boolean(cfgSnap.showSarBackdrop) && cfgSnap.sensorMode !== 's2-mndwi';

        for (let i = 0; i < totalPx; i++) {
          if (spatialGrid) {
            const px = i % w;
            const py = (i - px) / w;
            const gx = px >> 2;
            const gy = py >> 2;
            if (spatialGrid[gy * 64 + gx] === 0) continue;
          }

          const p = i * 4;
          const isNew = newFloodArr[i] === 1;
          const isPermanent =
            jrcPermanentArr[i] === 1 || baseWaterArr[i] === 1;
          const isCur = curWaterArr[i] === 1;

          // Render optional Sentinel-1 SAR grayscale backdrop inside District + 5 km Buffer
          if (showSarBg && sarGrayArr[i] > 0) {
            const g = sarGrayArr[i];
            outData[p] = g;
            outData[p + 1] = g;
            outData[p + 2] = g;
            outData[p + 3] = 165;
          }

          if (cfgSnap.viewMode === 'november') {
            if (isPermanent) {
              outData[p] = 23;
              outData[p + 1] = 100;
              outData[p + 2] = 173;
              outData[p + 3] = 195;
            }
          } else if (cfgSnap.viewMode === 'new-only') {
            if (isNew) {
              outData[p] = 0;
              outData[p + 1] = 229;
              outData[p + 2] = 255;
              outData[p + 3] = 240;
            }
          } else if (cfgSnap.viewMode === 'raw-direct') {
            // Direct current-scene water (no JRC, no 30-day baseline, no SRTM slope mask) — removes only 0-neighbor specks
            if (isCur) {
              const px = i % w;
              const py = (i - px) / w;
              let hasNeighbor = false;
              const yMin = Math.max(0, py - 1);
              const yMax = Math.min(h - 1, py + 1);
              const xMin = Math.max(0, px - 1);
              const xMax = Math.min(w - 1, px + 1);
              for (let ny = yMin; ny <= yMax && !hasNeighbor; ny++) {
                const rowOff = ny * w;
                for (let nx = xMin; nx <= xMax; nx++) {
                  if (nx === px && ny === py) continue;
                  if (curWaterArr[rowOff + nx] === 1) {
                    hasNeighbor = true;
                    break;
                  }
                }
              }
              if (hasNeighbor) {
                outData[p] = 165;
                outData[p + 1] = 91;
                outData[p + 2] = 255;
                outData[p + 3] = 215;
              }
            }
          } else if (cfgSnap.viewMode === 'current') {
            if (isNew) {
              outData[p] = 0;
              outData[p + 1] = 229;
              outData[p + 2] = 255;
              outData[p + 3] = 240;
            } else if (isCur) {
              outData[p] = 23;
              outData[p + 1] = 100;
              outData[p + 2] = 173;
              outData[p + 3] = 185;
            }
          } else {
            // 'both': New floodwater in vivid cyan (#00E5FF) + permanent/baseline channel in deep blue (#1764AD)
            if (isNew) {
              outData[p] = 0;
              outData[p + 1] = 229;
              outData[p + 2] = 255;
              outData[p + 3] = 240;
            } else if (isPermanent) {
              outData[p] = 23;
              outData[p + 1] = 100;
              outData[p + 2] = 173;
              outData[p + 3] = 185;
            }
          }
        }

        ctx.putImageData(out, 0, 0);
        done(undefined, tile);
      })
      .catch(() => {
        done(undefined, tile);
      });

    return tile;
  }
}
