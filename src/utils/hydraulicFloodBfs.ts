import {sampleCachedTerrariumElevation} from './terrariumElevation';

export interface DemZoneMask {
  cols: number;
  rows: number;
  west: number;
  south: number;
  east: number;
  north: number;
  dLon: number;
  dLat: number;
  zoneArr: Uint8Array; // 0=outside, 1=district, 2=buffer5km
  cellAreaKm2Arr: Float32Array; // per-row area in km²
  totalZoneCells: number;
  districtAreaKm2: number;
  buffer5kmAreaKm2: number;
}

export interface DemSpatialGrid extends DemZoneMask {
  elevArr: Float32Array; // NaN when DEM tile not yet cached
  slopeArr: Float32Array;
  validDemZoneCells: number;
  minValidElevM: number;
}

export type HydraulicCellState = 0 | 1 | 2 | 3;
// 0 = dry / out of DEM, 1 = normal channel, 2 = connected flood, 3 = isolated depression

export interface HydraulicFloodBfsResult {
  grid: DemSpatialGrid;
  targetWaterLevelM: number;
  normalChannelLevelM: number;
  stateArr: Uint8Array;
  seedCount: number;
  connectedSurgeDistrictKm2: number;
  connectedSurgeBuffer5kmKm2: number;
  connectedSurgeTotalKm2: number;
  connectedInundatedDistrictKm2: number;
  connectedInundatedBuffer5kmKm2: number;
  connectedInundatedTotalKm2: number;
  isolatedDistrictKm2: number;
  isolatedBuffer5kmKm2: number;
  isolatedTotalKm2: number;
  realDemPct: number;
  realDemReady: boolean;
}

const DX8 = [-1, 0, 1, -1, 1, -1, 0, 1];
const DY8 = [-1, -1, -1, 0, 0, 1, 1, 1];

export function buildDemZoneMask(
  buffer5kmBbox: [number, number, number, number],
  classifyZone: (lat: number, lon: number) => 0 | 1 | 2,
  gridRes = 128
): DemZoneMask {
  const [bw, bs, be, bn] = buffer5kmBbox;
  const spanLonKm = Math.max(1, (be - bw) * 100.62);
  const spanLatKm = Math.max(1, (bn - bs) * 110.78);
  const aspect = spanLonKm / spanLatKm;

  let cols = gridRes;
  let rows = gridRes;
  if (aspect >= 1) {
    rows = Math.max(64, Math.min(gridRes, Math.round(gridRes / aspect)));
  } else {
    cols = Math.max(64, Math.min(gridRes, Math.round(gridRes * aspect)));
  }

  const total = cols * rows;
  const dLon = (be - bw) / cols;
  const dLat = (bn - bs) / rows;

  const zoneArr = new Uint8Array(total);
  const cellAreaKm2Arr = new Float32Array(rows);

  let totalZoneCells = 0;
  let districtAreaKm2 = 0;
  let buffer5kmAreaKm2 = 0;

  for (let gy = 0; gy < rows; gy++) {
    const lat = bs + (gy + 0.5) * dLat;
    const cellH = dLat * 110.574;
    const cellW = dLon * 111.32 * Math.cos((lat * Math.PI) / 180);
    const cellArea = Math.max(0, cellH * cellW);
    cellAreaKm2Arr[gy] = cellArea;
    const rowOff = gy * cols;

    for (let gx = 0; gx < cols; gx++) {
      const idx = rowOff + gx;
      const lon = bw + (gx + 0.5) * dLon;
      const zone = classifyZone(lat, lon);
      zoneArr[idx] = zone;
      if (zone === 1) {
        totalZoneCells++;
        districtAreaKm2 += cellArea;
      } else if (zone === 2) {
        totalZoneCells++;
        buffer5kmAreaKm2 += cellArea;
      }
    }
  }

  return {
    cols,
    rows,
    west: bw,
    south: bs,
    east: be,
    north: bn,
    dLon,
    dLat,
    zoneArr,
    cellAreaKm2Arr,
    totalZoneCells,
    districtAreaKm2,
    buffer5kmAreaKm2,
  };
}

export function hydrateDemSpatialGrid(
  mask: DemZoneMask,
  terrariumZoom = 12
): DemSpatialGrid {
  const {cols, rows, west, south, dLon, dLat, zoneArr} = mask;
  const total = cols * rows;
  const elevArr = new Float32Array(total);
  const slopeArr = new Float32Array(total);

  let validDemZoneCells = 0;
  let minValidElevM = Infinity;

  for (let gy = 0; gy < rows; gy++) {
    const lat = south + (gy + 0.5) * dLat;
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const idx = rowOff + gx;
      const lon = west + (gx + 0.5) * dLon;
      const cached = sampleCachedTerrariumElevation(lat, lon, terrariumZoom);
      if (!cached) {
        elevArr[idx] = Number.NaN;
        slopeArr[idx] = 0;
      } else {
        elevArr[idx] = cached.elevM;
        slopeArr[idx] = cached.slopeDeg;
        if (zoneArr[idx] !== 0) {
          validDemZoneCells++;
          if (cached.elevM < minValidElevM) {
            minValidElevM = cached.elevM;
          }
        }
      }
    }
  }

  return {
    ...mask,
    elevArr,
    slopeArr,
    validDemZoneCells,
    minValidElevM: Number.isFinite(minValidElevM) ? minValidElevM : 0,
  };
}

export function buildDemSpatialGrid(
  buffer5kmBbox: [number, number, number, number],
  classifyZone: (lat: number, lon: number) => 0 | 1 | 2,
  gridRes = 128,
  terrariumZoom = 12
): DemSpatialGrid {
  return hydrateDemSpatialGrid(
    buildDemZoneMask(buffer5kmBbox, classifyZone, gridRes),
    terrariumZoom
  );
}

export function runHydraulicFloodBfs(
  grid: DemSpatialGrid,
  targetWaterLevelM: number,
  normalChannelLevelM: number,
  extraSeedCoords: Array<{lat: number; lon: number}> = []
): HydraulicFloodBfsResult {
  const {cols, rows, west, south, dLon, dLat, zoneArr, elevArr, slopeArr, cellAreaKm2Arr} =
    grid;
  const total = cols * rows;
  const stateArr = new Uint8Array(total);
  const visited = new Uint8Array(total);
  const queue = new Int32Array(total);

  let head = 0;
  let tail = 0;
  let seedCount = 0;

  // 1. Seed continuous river channel cells across the entire bbox (bridges/canopy won't pinch reaches)
  for (let i = 0; i < total; i++) {
    const elev = elevArr[i];
    if (Number.isNaN(elev)) continue;
    if (elev <= normalChannelLevelM && elev <= targetWaterLevelM) {
      visited[i] = 1;
      stateArr[i] = 1;
      queue[tail++] = i;
      seedCount++;
    }
  }

  // 2. Seed local thalweg around explicit gauge/river points inside bbox
  for (const pt of extraSeedCoords) {
    const gx0 = Math.floor((pt.lon - west) / dLon);
    const gy0 = Math.floor((pt.lat - south) / dLat);
    if (gx0 < 0 || gx0 >= cols || gy0 < 0 || gy0 >= rows) continue;

    let bestIdx = -1;
    let bestElev = Infinity;
    for (let dy = -3; dy <= 3; dy++) {
      const ny = gy0 + dy;
      if (ny < 0 || ny >= rows) continue;
      for (let dx = -3; dx <= 3; dx++) {
        const nx = gx0 + dx;
        if (nx < 0 || nx >= cols) continue;
        const nIdx = ny * cols + nx;
        const e = elevArr[nIdx];
        if (!Number.isNaN(e) && e < bestElev) {
          bestElev = e;
          bestIdx = nIdx;
        }
      }
    }
    if (bestIdx !== -1 && bestElev <= targetWaterLevelM && visited[bestIdx] === 0) {
      visited[bestIdx] = 1;
      stateArr[bestIdx] = bestElev <= normalChannelLevelM ? 1 : 2;
      queue[tail++] = bestIdx;
      seedCount++;
    }
  }

  // 3. Safeguard for upland/arroyo districts where SRTM floor is slightly above datum
  if (seedCount < 3 && grid.validDemZoneCells > 0) {
    const fallbackCap = Math.min(targetWaterLevelM, grid.minValidElevM + 1.5);
    for (let i = 0; i < total; i++) {
      if (zoneArr[i] === 0) continue;
      const elev = elevArr[i];
      if (!Number.isNaN(elev) && elev <= fallbackCap && visited[i] === 0) {
        visited[i] = 1;
        stateArr[i] = elev <= normalChannelLevelM ? 1 : 2;
        queue[tail++] = i;
        seedCount++;
      }
    }
  }

  // 4. 8-connected BFS hydraulic flood propagation through cells <= targetWaterLevelM
  while (head < tail) {
    const idx = queue[head++];
    const gx = idx % cols;
    const gy = (idx - gx) / cols;

    for (let k = 0; k < 8; k++) {
      const nx = gx + DX8[k];
      const ny = gy + DY8[k];
      if (nx < 0 || nx >= cols || ny < 0 || ny >= rows) continue;
      const nIdx = ny * cols + nx;
      if (visited[nIdx] === 1) continue;

      const elev = elevArr[nIdx];
      if (Number.isNaN(elev) || elev > targetWaterLevelM) continue;

      visited[nIdx] = 1;
      stateArr[nIdx] = elev <= normalChannelLevelM ? 1 : 2;
      queue[tail++] = nIdx;
    }
  }

  // 5. Mark unreached low-lying gentle basins as isolated depressions (state=3) & tally km²
  let connectedSurgeDistrictKm2 = 0;
  let connectedSurgeBuffer5kmKm2 = 0;
  let connectedInundatedDistrictKm2 = 0;
  let connectedInundatedBuffer5kmKm2 = 0;
  let isolatedDistrictKm2 = 0;
  let isolatedBuffer5kmKm2 = 0;

  for (let gy = 0; gy < rows; gy++) {
    const cellArea = cellAreaKm2Arr[gy];
    const rowOff = gy * cols;
    for (let gx = 0; gx < cols; gx++) {
      const idx = rowOff + gx;
      const zone = zoneArr[idx];
      if (zone === 0) continue;

      const elev = elevArr[idx];
      if (Number.isNaN(elev) || elev > targetWaterLevelM) continue;

      const isGentle = slopeArr[idx] <= 10.0;
      const st = stateArr[idx];

      if (st === 1 || st === 2) {
        if (zone === 1) connectedInundatedDistrictKm2 += cellArea;
        else connectedInundatedBuffer5kmKm2 += cellArea;

        if (st === 2 && isGentle) {
          if (zone === 1) connectedSurgeDistrictKm2 += cellArea;
          else connectedSurgeBuffer5kmKm2 += cellArea;
        }
      } else if (elev > normalChannelLevelM && isGentle) {
        stateArr[idx] = 3;
        if (zone === 1) isolatedDistrictKm2 += cellArea;
        else isolatedBuffer5kmKm2 += cellArea;
      }
    }
  }

  return {
    grid,
    targetWaterLevelM,
    normalChannelLevelM,
    stateArr,
    seedCount,
    connectedSurgeDistrictKm2,
    connectedSurgeBuffer5kmKm2,
    connectedSurgeTotalKm2: connectedSurgeDistrictKm2 + connectedSurgeBuffer5kmKm2,
    connectedInundatedDistrictKm2,
    connectedInundatedBuffer5kmKm2,
    connectedInundatedTotalKm2:
      connectedInundatedDistrictKm2 + connectedInundatedBuffer5kmKm2,
    isolatedDistrictKm2,
    isolatedBuffer5kmKm2,
    isolatedTotalKm2: isolatedDistrictKm2 + isolatedBuffer5kmKm2,
    realDemPct:
      grid.totalZoneCells > 0
        ? Math.round((grid.validDemZoneCells / grid.totalZoneCells) * 100)
        : 0,
    realDemReady: grid.validDemZoneCells > 0,
  };
}

export function sampleHydraulicBfsAtLatLon(
  bfs: HydraulicFloodBfsResult | null | undefined,
  lat: number,
  lon: number
): {
  state: HydraulicCellState;
  elevM: number;
  depthM: number;
  connected: boolean;
  isIsolatedDepression: boolean;
} | null {
  if (!bfs || !bfs.realDemReady) return null;
  const {grid, stateArr, targetWaterLevelM} = bfs;
  const gx = Math.floor((lon - grid.west) / grid.dLon);
  const gy = Math.floor((lat - grid.south) / grid.dLat);
  if (gx < 0 || gx >= grid.cols || gy < 0 || gy >= grid.rows) return null;

  const idx = gy * grid.cols + gx;
  const elevM = grid.elevArr[idx];
  if (Number.isNaN(elevM)) return null;

  const state = stateArr[idx] as HydraulicCellState;
  const connected = state === 1 || state === 2;
  const isIsolatedDepression = state === 3;
  const depthM = connected ? Math.max(0, targetWaterLevelM - elevM) : 0;

  return {
    state,
    elevM,
    depthM,
    connected,
    isIsolatedDepression,
  };
}
