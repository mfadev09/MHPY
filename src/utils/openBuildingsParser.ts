export interface ParsedBuildingFootprint {
  id: string;
  centerLat: number;
  centerLon: number;
  areaM2: number;
  unitsEstimated: number;
  vertices: Array<{lat: number; lon: number}>;
}

export type LonLatBbox = [number, number, number, number]; // [west, south, east, north]

function isInsideBbox(
  lat: number,
  lon: number,
  bbox?: LonLatBbox
): boolean {
  if (!bbox) return true;
  const [west, south, east, north] = bbox;
  return lon >= west && lon <= east && lat >= south && lat <= north;
}

function computePolygonMetrics(
  vertices: Array<{lat: number; lon: number}>
): {centerLat: number; centerLon: number; areaM2: number} {
  const n = vertices.length;
  if (n < 3) return {centerLat: 0, centerLon: 0, areaM2: 0};
  let sumLat = 0;
  let sumLon = 0;
  for (const v of vertices) {
    sumLat += v.lat;
    sumLon += v.lon;
  }
  const centerLat = sumLat / n;
  const centerLon = sumLon / n;

  let shoelace = 0;
  for (let i = 0; i < n; i++) {
    const a = vertices[i];
    const b = vertices[(i + 1) % n];
    const ax = (a.lon - centerLon) * 100620;
    const ay = (a.lat - centerLat) * 110780;
    const bx = (b.lon - centerLon) * 100620;
    const by = (b.lat - centerLat) * 110780;
    shoelace += ax * by - bx * ay;
  }
  return {
    centerLat: Number(centerLat.toFixed(6)),
    centerLon: Number(centerLon.toFixed(6)),
    areaM2: Math.round(Math.abs(shoelace) / 2),
  };
}

function parseRingCoords(
  ring: unknown
): Array<{lat: number; lon: number}> | null {
  if (!Array.isArray(ring) || ring.length < 3) return null;
  const pts: Array<{lat: number; lon: number}> = [];
  const step = ring.length > 16 ? 2 : 1;
  for (let i = 0; i < ring.length; i += step) {
    const coord = ring[i];
    if (!Array.isArray(coord) || coord.length < 2) continue;
    const lon = Number(coord[0]);
    const lat = Number(coord[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      pts.push({lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6))});
    }
  }
  return pts.length >= 3 ? pts : null;
}

function parseGeoJsonBuildings(
  rawText: string,
  maxCount: number,
  bboxFilter?: LonLatBbox,
  polygonContains?: (lat: number, lon: number) => boolean
): ParsedBuildingFootprint[] {
  const parsed = JSON.parse(rawText) as {
    type?: string;
    features?: Array<{
      id?: string | number;
      properties?: Record<string, unknown>;
      geometry?: {type?: string; coordinates?: unknown} | null;
    }>;
  };
  const features = Array.isArray(parsed.features) ? parsed.features : [];
  const results: ParsedBuildingFootprint[] = [];

  for (let i = 0; i < features.length && results.length < maxCount; i++) {
    const feat = features[i];
    const geom = feat?.geometry;
    if (!geom) continue;

    const conf = Number(feat.properties?.confidence ?? 1);
    if (Number.isFinite(conf) && conf < 0.6) continue;

    let outerRing: unknown = null;
    if (geom.type === 'Polygon' && Array.isArray(geom.coordinates)) {
      outerRing = geom.coordinates[0];
    } else if (geom.type === 'MultiPolygon' && Array.isArray(geom.coordinates)) {
      const firstPoly = geom.coordinates[0];
      if (Array.isArray(firstPoly)) outerRing = firstPoly[0];
    }

    const vertices = parseRingCoords(outerRing);
    if (!vertices) continue;

    const metrics = computePolygonMetrics(vertices);
    if (metrics.areaM2 < 8) continue;
    if (!isInsideBbox(metrics.centerLat, metrics.centerLon, bboxFilter)) continue;
    if (polygonContains && !polygonContains(metrics.centerLat, metrics.centerLon)) {
      continue;
    }

    const propArea = Number(feat.properties?.area_in_meters);
    const areaM2 =
      Number.isFinite(propArea) && propArea > 0
        ? Math.round(propArea)
        : metrics.areaM2;

    results.push({
      id: `ob-gj-${feat.id ?? i}`,
      centerLat: metrics.centerLat,
      centerLon: metrics.centerLon,
      areaM2,
      unitsEstimated: Math.max(1, Math.round(areaM2 / 110)),
      vertices,
    });
  }

  return results;
}

function splitCsvLine(line: string): string[] {
  const cols: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const ch = line[i];
    if (ch === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (ch === ',' && !inQuotes) {
      cols.push(current);
      current = '';
    } else {
      current += ch;
    }
  }
  cols.push(current);
  return cols;
}

function parseWktPolygon(
  wkt: string
): Array<{lat: number; lon: number}> | null {
  const match = wkt.match(/POLYGON\s*\(\(([^()]+)\)/i);
  if (!match) return null;
  const pairs = match[1].split(',');
  const vertices: Array<{lat: number; lon: number}> = [];
  for (const pair of pairs) {
    const parts = pair.trim().split(/\s+/);
    if (parts.length < 2) continue;
    const lon = Number(parts[0]);
    const lat = Number(parts[1]);
    if (Number.isFinite(lat) && Number.isFinite(lon)) {
      vertices.push({lat: Number(lat.toFixed(6)), lon: Number(lon.toFixed(6))});
    }
  }
  return vertices.length >= 3 ? vertices : null;
}

function parseOpenBuildingsCsv(
  rawText: string,
  maxCount: number,
  bboxFilter?: LonLatBbox,
  polygonContains?: (lat: number, lon: number) => boolean
): ParsedBuildingFootprint[] {
  const lines = rawText.split(/\r?\n/);
  if (lines.length < 2) return [];

  const header = splitCsvLine(lines[0]).map((h) => h.trim().toLowerCase());
  const latIdx = header.indexOf('latitude');
  const lonIdx = header.indexOf('longitude');
  const areaIdx = header.indexOf('area_in_meters');
  const confIdx = header.indexOf('confidence');
  const geomIdx =
    header.indexOf('geometry') !== -1
      ? header.indexOf('geometry')
      : header.indexOf('.geo');

  const results: ParsedBuildingFootprint[] = [];

  for (let i = 1; i < lines.length && results.length < maxCount; i++) {
    const line = lines[i].trim();
    if (!line) continue;
    const cols = splitCsvLine(line);

    if (confIdx !== -1) {
      const conf = Number(cols[confIdx]);
      if (Number.isFinite(conf) && conf < 0.6) continue;
    }

    let vertices: Array<{lat: number; lon: number}> | null = null;
    if (geomIdx !== -1 && cols[geomIdx]) {
      const rawGeom = cols[geomIdx].trim();
      if (rawGeom.startsWith('{')) {
        try {
          const g = JSON.parse(rawGeom) as {
            type?: string;
            coordinates?: unknown;
          };
          if (g.type === 'Polygon' && Array.isArray(g.coordinates)) {
            vertices = parseRingCoords(g.coordinates[0]);
          }
        } catch {
          // Ignore malformed inline GeoJSON
        }
      } else {
        vertices = parseWktPolygon(rawGeom);
      }
    }

    if (!vertices && latIdx !== -1 && lonIdx !== -1) {
      const lat = Number(cols[latIdx]);
      const lon = Number(cols[lonIdx]);
      if (Number.isFinite(lat) && Number.isFinite(lon)) {
        const dLat = 0.000045;
        const dLon = 0.00005;
        vertices = [
          {lat: lat - dLat, lon: lon - dLon},
          {lat: lat - dLat, lon: lon + dLon},
          {lat: lat + dLat, lon: lon + dLon},
          {lat: lat + dLat, lon: lon - dLon},
        ];
      }
    }

    if (!vertices) continue;
    const metrics = computePolygonMetrics(vertices);
    if (!isInsideBbox(metrics.centerLat, metrics.centerLon, bboxFilter)) continue;
    if (polygonContains && !polygonContains(metrics.centerLat, metrics.centerLon)) {
      continue;
    }

    const csvArea = areaIdx !== -1 ? Number(cols[areaIdx]) : NaN;
    const areaM2 =
      Number.isFinite(csvArea) && csvArea > 0
        ? Math.round(csvArea)
        : metrics.areaM2;
    if (areaM2 < 8) continue;

    results.push({
      id: `ob-csv-${i}`,
      centerLat: metrics.centerLat,
      centerLon: metrics.centerLon,
      areaM2,
      unitsEstimated: Math.max(1, Math.round(areaM2 / 110)),
      vertices,
    });
  }

  return results;
}

// WGS84 UTM South -> Lat/Lon conversion (accurate to < 1 mm)
function utmSouthToLatLon(
  easting: number,
  northing: number,
  centralMeridianDeg = -57
): {lat: number; lon: number} {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;
  const x = easting - 500000.0;
  const y = northing - 10000000.0;

  const M = y / k0;
  const mu =
    M /
    (a *
      (1 -
        e2 / 4 -
        (3 * e2 * e2) / 64 -
        (5 * e2 * e2 * e2) / 256));

  const e1 = (1 - Math.sqrt(1 - e2)) / (1 + Math.sqrt(1 - e2));
  const phi1 =
    mu +
    ((3 * e1) / 2 - (27 * Math.pow(e1, 3)) / 32) * Math.sin(2 * mu) +
    ((21 * e1 * e1) / 16 - (55 * Math.pow(e1, 4)) / 32) * Math.sin(4 * mu) +
    ((151 * Math.pow(e1, 3)) / 96) * Math.sin(6 * mu) +
    ((1097 * Math.pow(e1, 4)) / 512) * Math.sin(8 * mu);

  const sinPhi1 = Math.sin(phi1);
  const cosPhi1 = Math.cos(phi1);
  const tanPhi1 = Math.tan(phi1);

  const N1 = a / Math.sqrt(1 - e2 * sinPhi1 * sinPhi1);
  const T1 = tanPhi1 * tanPhi1;
  const C1 = ep2 * cosPhi1 * cosPhi1;
  const R1 = (a * (1 - e2)) / Math.pow(1 - e2 * sinPhi1 * sinPhi1, 1.5);
  const D = x / (N1 * k0);

  const latRad =
    phi1 -
    ((N1 * tanPhi1) / R1) *
      (D * D / 2 -
        ((5 + 3 * T1 + 10 * C1 - 4 * C1 * C1 - 9 * ep2) * Math.pow(D, 4)) /
          24 +
        ((61 +
          90 * T1 +
          298 * C1 +
          45 * T1 * T1 -
          252 * ep2 -
          3 * C1 * C1) *
          Math.pow(D, 6)) /
          720);

  const lonRad =
    (centralMeridianDeg * Math.PI) / 180 +
    (D -
      ((1 + 2 * T1 + C1) * Math.pow(D, 3)) / 6 +
      ((5 -
        2 * C1 +
        28 * T1 -
        3 * C1 * C1 +
        8 * ep2 +
        24 * T1 * T1) *
        Math.pow(D, 5)) /
        120) /
      cosPhi1;

  return {
    lat: Number(((latRad * 180) / Math.PI).toFixed(6)),
    lon: Number(((lonRad * 180) / Math.PI).toFixed(6)),
  };
}

function latLonToUtmSouth(
  latDeg: number,
  lonDeg: number,
  centralMeridianDeg = -57
): {easting: number; northing: number} {
  const a = 6378137.0;
  const f = 1 / 298.257223563;
  const e2 = 2 * f - f * f;
  const ep2 = e2 / (1 - e2);
  const k0 = 0.9996;

  const lat = (latDeg * Math.PI) / 180;
  const lon = (lonDeg * Math.PI) / 180;
  const lon0 = (centralMeridianDeg * Math.PI) / 180;

  const sinLat = Math.sin(lat);
  const cosLat = Math.cos(lat);
  const tanLat = Math.tan(lat);

  const N = a / Math.sqrt(1 - e2 * sinLat * sinLat);
  const T = tanLat * tanLat;
  const C = ep2 * cosLat * cosLat;
  const A = cosLat * (lon - lon0);

  const M =
    a *
    ((1 - e2 / 4 - (3 * e2 * e2) / 64 - (5 * e2 * e2 * e2) / 256) * lat -
      ((3 * e2) / 8 + (3 * e2 * e2) / 32 + (45 * e2 * e2 * e2) / 1024) *
        Math.sin(2 * lat) +
      ((15 * e2 * e2) / 256 + (45 * e2 * e2 * e2) / 1024) *
        Math.sin(4 * lat) -
      ((35 * e2 * e2 * e2) / 3072) * Math.sin(6 * lat));

  const easting =
    500000 +
    k0 *
      N *
      (A +
        ((1 - T + C) * Math.pow(A, 3)) / 6 +
        ((5 - 18 * T + T * T + 72 * C - 58 * ep2) * Math.pow(A, 5)) / 120);

  const northing =
    10000000 +
    k0 *
      (M +
        N *
          tanLat *
          ((A * A) / 2 +
            ((5 - T + 9 * C + 4 * C * C) * Math.pow(A, 4)) / 24 +
            ((61 - 58 * T + T * T + 600 * C - 330 * ep2) * Math.pow(A, 6)) /
              720));

  return {easting, northing};
}

function detectCentralMeridianFromPrj(prjText?: string): number {
  if (!prjText) return -57; // UTM Zone 21S default for Paraguay
  const cmMatch = prjText.match(
    /PARAMETER\["central_meridian",\s*(-?\d+(?:\.\d+)?)\]/i
  );
  if (cmMatch) {
    const val = Number(cmMatch[1]);
    if (Number.isFinite(val)) return val;
  }
  if (/zone_?20/i.test(prjText)) return -63;
  if (/zone_?22/i.test(prjText)) return -51;
  return -57;
}

/**
 * Streams an ESRI Shapefile (.shp) directly in 4 MB chunks without needing .dbf.
 * Filters records by bounding box on the fly so even 200+ MB files load cleanly in ~1-3s.
 */
export async function parseShapefileBuildings(
  shpFile: File,
  options: {
    bboxFilter?: LonLatBbox;
    polygonContains?: (lat: number, lon: number) => boolean;
    prjText?: string;
    maxCount?: number;
    onProgress?: (pct: number) => void;
  } = {}
): Promise<ParsedBuildingFootprint[]> {
  const {
    bboxFilter,
    polygonContains,
    prjText,
    maxCount = 40000,
    onProgress,
  } = options;
  if (shpFile.size < 100) {
    throw new Error('Archivo .shp vacío o inválido.');
  }

  const headerBuf = await shpFile.slice(0, 100).arrayBuffer();
  const headerView = new DataView(headerBuf);
  const fileCode = headerView.getInt32(0, false);
  if (fileCode !== 9994) {
    throw new Error('El archivo seleccionado no tiene cabecera ESRI Shapefile (.shp) válida.');
  }

  const hdrXmin = headerView.getFloat64(36, true);
  const hdrYmin = headerView.getFloat64(44, true);
  const hdrXmax = headerView.getFloat64(52, true);
  const hdrYmax = headerView.getFloat64(60, true);

  const isLatLon =
    Math.abs(hdrXmin) <= 180 &&
    Math.abs(hdrXmax) <= 180 &&
    Math.abs(hdrYmin) <= 90 &&
    Math.abs(hdrYmax) <= 90;

  const centralMeridian = detectCentralMeridianFromPrj(prjText);

  let filterBounds: [number, number, number, number] | null = null;
  if (bboxFilter) {
    const [west, south, east, north] = bboxFilter;
    if (isLatLon) {
      filterBounds = [west, south, east, north];
    } else {
      const sw = latLonToUtmSouth(south, west, centralMeridian);
      const ne = latLonToUtmSouth(north, east, centralMeridian);
      filterBounds = [
        Math.min(sw.easting, ne.easting) - 200,
        Math.min(sw.northing, ne.northing) - 200,
        Math.max(sw.easting, ne.easting) + 200,
        Math.max(sw.northing, ne.northing) + 200,
      ];
    }
  }

  const CHUNK_BYTES = 4 * 1024 * 1024;
  let fileOffset = 100;
  let leftover = new Uint8Array(0);
  const results: ParsedBuildingFootprint[] = [];
  let recordIdx = 0;

  while (fileOffset < shpFile.size && results.length < maxCount) {
    const sliceEnd = Math.min(shpFile.size, fileOffset + CHUNK_BYTES);
    const chunkBytes = new Uint8Array(
      await shpFile.slice(fileOffset, sliceEnd).arrayBuffer()
    );
    fileOffset = sliceEnd;

    let combined: Uint8Array;
    if (leftover.byteLength > 0) {
      combined = new Uint8Array(leftover.byteLength + chunkBytes.byteLength);
      combined.set(leftover, 0);
      combined.set(chunkBytes, leftover.byteLength);
    } else {
      combined = chunkBytes;
    }

    const view = new DataView(
      combined.buffer,
      combined.byteOffset,
      combined.byteLength
    );
    let cursor = 0;

    while (cursor + 8 <= combined.byteLength && results.length < maxCount) {
      const contentLengthWords = view.getInt32(cursor + 4, false);
      const payloadBytes = contentLengthWords * 2;
      if (payloadBytes < 4 || payloadBytes > 32 * 1024 * 1024) {
        cursor = combined.byteLength;
        break;
      }

      const totalRecBytes = 8 + payloadBytes;
      if (cursor + totalRecBytes > combined.byteLength) {
        break;
      }

      const recStart = cursor + 8;
      const shapeType = view.getInt32(recStart, true);

      // Polygon (5), PolygonZ (15), PolygonM (25)
      if (
        (shapeType === 5 || shapeType === 15 || shapeType === 25) &&
        payloadBytes >= 44
      ) {
        const rxMin = view.getFloat64(recStart + 4, true);
        const ryMin = view.getFloat64(recStart + 12, true);
        const rxMax = view.getFloat64(recStart + 20, true);
        const ryMax = view.getFloat64(recStart + 28, true);

        const passesFilter =
          !filterBounds ||
          !(
            rxMax < filterBounds[0] ||
            rxMin > filterBounds[2] ||
            ryMax < filterBounds[1] ||
            ryMin > filterBounds[3]
          );

        if (passesFilter) {
          const numParts = view.getInt32(recStart + 36, true);
          const numPoints = view.getInt32(recStart + 40, true);
          const partsOffset = recStart + 44;
          const pointsOffset = partsOffset + numParts * 4;

          if (
            numParts >= 1 &&
            numPoints >= 3 &&
            pointsOffset + numPoints * 16 <= recStart + payloadBytes
          ) {
            const firstPartStart = view.getInt32(partsOffset, true);
            const firstPartEnd =
              numParts > 1 ? view.getInt32(partsOffset + 4, true) : numPoints;
            const ringLen = Math.max(0, firstPartEnd - firstPartStart);
            const step = ringLen > 16 ? 2 : 1;
            const vertices: Array<{lat: number; lon: number}> = [];

            for (let p = firstPartStart; p < firstPartEnd; p += step) {
              const pOff = pointsOffset + p * 16;
              const x = view.getFloat64(pOff, true);
              const y = view.getFloat64(pOff + 8, true);
              if (!Number.isFinite(x) || !Number.isFinite(y)) continue;

              if (isLatLon) {
                vertices.push({
                  lat: Number(y.toFixed(6)),
                  lon: Number(x.toFixed(6)),
                });
              } else {
                vertices.push(utmSouthToLatLon(x, y, centralMeridian));
              }
            }

            if (vertices.length >= 3) {
              const metrics = computePolygonMetrics(vertices);
              if (
                metrics.areaM2 >= 8 &&
                isInsideBbox(metrics.centerLat, metrics.centerLon, bboxFilter) &&
                (!polygonContains ||
                  polygonContains(metrics.centerLat, metrics.centerLon))
              ) {
                results.push({
                  id: `ob-shp-${recordIdx}`,
                  centerLat: metrics.centerLat,
                  centerLon: metrics.centerLon,
                  areaM2: metrics.areaM2,
                  unitsEstimated: Math.max(1, Math.round(metrics.areaM2 / 110)),
                  vertices,
                });
              }
            }
          }
        }
      }

      recordIdx++;
      cursor += totalRecBytes;
    }

    leftover =
      cursor < combined.byteLength
        ? combined.slice(cursor)
        : new Uint8Array(0);

    onProgress?.(Math.round((fileOffset / shpFile.size) * 100));
    await new Promise((resolve) => setTimeout(resolve, 0));
  }

  return results;
}

export function parseOpenBuildingsFile(
  fileName: string,
  text: string,
  maxCount = 40000,
  bboxFilter?: LonLatBbox,
  polygonContains?: (lat: number, lon: number) => boolean
): ParsedBuildingFootprint[] {
  const trimmed = text.trim();
  if (
    fileName.toLowerCase().endsWith('.json') ||
    fileName.toLowerCase().endsWith('.geojson') ||
    trimmed.startsWith('{')
  ) {
    return parseGeoJsonBuildings(trimmed, maxCount, bboxFilter, polygonContains);
  }
  return parseOpenBuildingsCsv(trimmed, maxCount, bboxFilter, polygonContains);
}
