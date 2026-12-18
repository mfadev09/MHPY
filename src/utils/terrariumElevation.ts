// Client-side AWS Terrarium SRTM PNG elevation decoder & cache
// Formula: elevation (meters) = (R * 256 + G + B / 256) - 32768
import {apiUrl} from './apiBase';
import type {CustomDemRaster} from './customDemLoader';

const TILE_SIZE = 256;
const MAX_CACHE_TILES = 140;

const tilePixelsCache = new Map<string, Uint8ClampedArray>();
const inflightTileFetches = new Map<string, Promise<Uint8ClampedArray | null>>();
let activeCustomDem: CustomDemRaster | null = null;

export function setCustomDemOverride(dem: CustomDemRaster | null): void {
  activeCustomDem = dem;
}

export function clearCustomDemOverride(): void {
  activeCustomDem = null;
}

export function getCustomDemOverride(): CustomDemRaster | null {
  return activeCustomDem;
}

export function sampleCustomDemElevation(
  lat: number,
  lon: number
): {elevM: number; slopeDeg: number} | null {
  const dem = activeCustomDem;
  if (!dem) return null;
  if (lon < dem.west || lon > dem.east || lat < dem.south || lat > dem.north) {
    return null;
  }
  const fx = (lon - dem.west) / dem.pixelSizeLon - 0.5;
  const fy = (dem.north - lat) / dem.pixelSizeLat - 0.5;
  const x0 = Math.max(0, Math.min(dem.width - 1, Math.floor(fx)));
  const y0 = Math.max(0, Math.min(dem.height - 1, Math.floor(fy)));
  const elevM = dem.data[y0 * dem.width + x0];
  if (Number.isNaN(elevM)) return null;

  const left = dem.data[y0 * dem.width + Math.max(0, x0 - 1)];
  const right = dem.data[y0 * dem.width + Math.min(dem.width - 1, x0 + 1)];
  const up = dem.data[Math.max(0, y0 - 1) * dem.width + x0];
  const down = dem.data[Math.min(dem.height - 1, y0 + 1) * dem.width + x0];

  const mLon = dem.pixelSizeLon * 111320 * Math.cos((lat * Math.PI) / 180);
  const mLat = dem.pixelSizeLat * 110574;
  const dzDx =
    !Number.isNaN(left) && !Number.isNaN(right)
      ? (right - left) / Math.max(1, 2 * mLon)
      : 0;
  const dzDy =
    !Number.isNaN(up) && !Number.isNaN(down)
      ? (up - down) / Math.max(1, 2 * mLat)
      : 0;
  const slopeDeg = (Math.atan(Math.sqrt(dzDx * dzDx + dzDy * dzDy)) * 180) / Math.PI;
  return {elevM, slopeDeg};
}

export function latLonToTilePixel(
  lat: number,
  lon: number,
  zoom: number
): {tx: number; ty: number; px: number; py: number} {
  const clampedLat = Math.max(-85.0511, Math.min(85.0511, lat));
  const n = Math.pow(2, zoom);
  const xFloat = ((lon + 180) / 360) * n;
  const latRad = (clampedLat * Math.PI) / 180;
  const yFloat =
    ((1 - Math.log(Math.tan(latRad) + 1 / Math.cos(latRad)) / Math.PI) / 2) * n;

  const tx = Math.max(0, Math.min(n - 1, Math.floor(xFloat)));
  const ty = Math.max(0, Math.min(n - 1, Math.floor(yFloat)));
  const px = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor((xFloat - tx) * TILE_SIZE)));
  const py = Math.max(0, Math.min(TILE_SIZE - 1, Math.floor((yFloat - ty) * TILE_SIZE)));

  return {tx, ty, px, py};
}

export function decodeTerrariumRgb(r: number, g: number, b: number): number {
  return r * 256 + g + b / 256 - 32768;
}

export async function fetchTerrariumTilePixels(
  z: number,
  x: number,
  y: number
): Promise<Uint8ClampedArray | null> {
  const key = `${z}/${x}/${y}`;
  const cached = tilePixelsCache.get(key);
  if (cached) return cached;

  const existing = inflightTileFetches.get(key);
  if (existing) return existing;

  const task = (async () => {
    try {
      const resp = await fetch(
        apiUrl(`/api/geo/terrarium/${z}/${x}/${y}.png?v=cop30`)
      );
      if (!resp.ok) return null;
      const blob = await resp.blob();
      const bitmap = await createImageBitmap(blob);
      const canvas = document.createElement('canvas');
      canvas.width = TILE_SIZE;
      canvas.height = TILE_SIZE;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return null;
      }
      ctx.drawImage(bitmap, 0, 0, TILE_SIZE, TILE_SIZE);
      bitmap.close();
      const imgData = ctx.getImageData(0, 0, TILE_SIZE, TILE_SIZE);
      if (tilePixelsCache.size >= MAX_CACHE_TILES) {
        const oldest = tilePixelsCache.keys().next().value;
        if (oldest) tilePixelsCache.delete(oldest);
      }
      tilePixelsCache.set(key, imgData.data);
      return imgData.data;
    } catch {
      return null;
    } finally {
      inflightTileFetches.delete(key);
    }
  })();

  inflightTileFetches.set(key, task);
  return task;
}

export function getCachedTerrariumTile(
  z: number,
  x: number,
  y: number
): Uint8ClampedArray | null {
  return tilePixelsCache.get(`${z}/${x}/${y}`) ?? null;
}

export function readElevFromPixels(
  data: Uint8ClampedArray,
  px: number,
  py: number
): number {
  const cx = Math.max(0, Math.min(TILE_SIZE - 1, px));
  const cy = Math.max(0, Math.min(TILE_SIZE - 1, py));
  const idx = (cy * TILE_SIZE + cx) * 4;
  return decodeTerrariumRgb(data[idx], data[idx + 1], data[idx + 2]);
}

export function sampleCachedTerrariumElevation(
  lat: number,
  lon: number,
  zoom = 12
): {elevM: number; slopeDeg: number} | null {
  const custom = sampleCustomDemElevation(lat, lon);
  if (custom) return custom;

  const {tx, ty, px, py} = latLonToTilePixel(lat, lon, zoom);
  const data = tilePixelsCache.get(`${zoom}/${tx}/${ty}`);
  if (!data) return null;

  const elevM = readElevFromPixels(data, px, py);
  const left = readElevFromPixels(data, Math.max(0, px - 1), py);
  const right = readElevFromPixels(data, Math.min(TILE_SIZE - 1, px + 1), py);
  const up = readElevFromPixels(data, px, Math.max(0, py - 1));
  const down = readElevFromPixels(data, px, Math.min(TILE_SIZE - 1, py + 1));

  // Ground pixel spacing at zoom 12 around Paraguay (~25 deg S) is ~34.5 m
  const metersPerPixel =
    (156543.03392 * Math.cos((lat * Math.PI) / 180)) / Math.pow(2, zoom);
  const dxStep = (px > 0 && px < TILE_SIZE - 1 ? 2 : 1) * metersPerPixel;
  const dyStep = (py > 0 && py < TILE_SIZE - 1 ? 2 : 1) * metersPerPixel;

  const dzDx = (right - left) / Math.max(1, dxStep);
  const dzDy = (up - down) / Math.max(1, dyStep);
  const slopeDeg = (Math.atan(Math.sqrt(dzDx * dzDx + dzDy * dzDy)) * 180) / Math.PI;

  return {elevM, slopeDeg};
}

export async function sampleRealTerrariumElevation(
  lat: number,
  lon: number,
  zoom = 12
): Promise<{elevM: number; slopeDeg: number} | null> {
  const {tx, ty} = latLonToTilePixel(lat, lon, zoom);
  await fetchTerrariumTilePixels(zoom, tx, ty);
  return sampleCachedTerrariumElevation(lat, lon, zoom);
}

export async function prefetchTerrariumBounds(
  south: number,
  north: number,
  west: number,
  east: number,
  zoom = 12
): Promise<number> {
  const nw = latLonToTilePixel(north, west, zoom);
  const se = latLonToTilePixel(south, east, zoom);
  const fetches: Array<Promise<boolean>> = [];
  for (let tx = nw.tx; tx <= se.tx; tx++) {
    for (let ty = nw.ty; ty <= se.ty; ty++) {
      if (fetches.length < 24) {
        const key = `${zoom}/${tx}/${ty}`;
        if (tilePixelsCache.has(key)) continue;
        fetches.push(
          fetchTerrariumTilePixels(zoom, tx, ty).then((res) => res !== null)
        );
      }
    }
  }
  if (fetches.length === 0) return 0;
  const results = await Promise.all(fetches);
  let loaded = 0;
  for (const ok of results) {
    if (ok) loaded++;
  }
  return loaded;
}
