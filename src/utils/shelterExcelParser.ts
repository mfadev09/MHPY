import * as XLSX from 'xlsx';
import {apiUrl} from './apiBase';
import {
  FloodRiskLevel,
  computeFloodRiskIndex,
  sampleDistrictElevation,
  sampleDistrictSlopeDeg,
} from '../data/asuncionTopography';
import {PARAGUAY_DISTRICTS, ParaguayDistrict} from '../data/paraguayDistricts';
import {
  sampleCachedTerrariumElevation,
  sampleRealTerrariumElevation,
} from './terrariumElevation';

export type ShelterZoneStatus =
  | 'segura'
  | 'riesgosa'
  | 'critica'
  | 'sin-coordenadas';

export type ShelterBaselineMode = 'nearest-district' | 'active-viewer';

export interface ShelterRecord {
  id: string;
  externalId?: string;
  name: string;
  type: string;
  groupName?: string;
  geoStatus?: string;
  department: string;
  districtName: string;
  neighborhood: string;
  address: string;
  capacityPeople: number | null;
  capacityFamilies: number | null;
  contactName: string;
  contactPhone: string;
  notes: string;
  googleMapsUrl: string;
  lat: number | null;
  lon: number | null;
  coordSource:
    | 'excel-latlon'
    | 'maps-url'
    | 'maps-short-resolved'
    | 'manual'
    | 'missing';
}

export interface EvaluatedShelter extends ShelterRecord {
  nearestDistrictId: string;
  nearestDistrictName: string;
  nearestDepartment: string;
  distanceToDistrictKm: number;
  elevM: number | null;
  slopeDeg: number | null;
  elevationSource: 'SRTM Terrarium' | 'Modelo local' | 'Sin datos';
  appliedRiverBaselineM: number;
  heightAboveRiverM: number | null;
  iriScore: number | null;
  floodRiskLevel: FloodRiskLevel | null;
  zoneStatus: ShelterZoneStatus;
  zoneLabel: 'Zona Segura' | 'Zona Riesgosa' | 'Zona Crítica' | 'Sin coordenadas';
  zoneReason: string;
}

export interface ShelterColumnMapping {
  idCol: string;
  nameCol: string;
  mapsCol: string;
  latCol: string;
  lonCol: string;
  typeCol: string;
  groupCol: string;
  geoStatusCol: string;
  departmentCol: string;
  districtCol: string;
  neighborhoodCol: string;
  addressCol: string;
  capacityPeopleCol: string;
  capacityFamiliesCol: string;
  contactNameCol: string;
  contactPhoneCol: string;
  notesCol: string;
}

export interface ParsedSheetPreview {
  sheetName: string;
  sheetNames: string[];
  headers: string[];
  rows: Array<Record<string, {text: string; hyperlink?: string}>>;
  suggestedMapping: ShelterColumnMapping;
}

function normalizeHeader(h: string): string {
  return h
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseLocalizedNumber(raw: string): number | null {
  if (!raw) return null;
  let s = raw.trim().replace(/\s+/g, '');
  if (!s) return null;
  if (/^-?\d+,\d+$/.test(s)) {
    s = s.replace(',', '.');
  } else if (/^-?\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  } else if (/^-?\d+,\d{3}$/.test(s)) {
    s = s.replace(',', '');
  }
  const n = Number(s);
  return Number.isFinite(n) ? n : null;
}

function dmsToDecimal(
  deg: number,
  min: number,
  sec: number,
  hemi: string
): number {
  const abs = Math.abs(deg) + min / 60 + sec / 3600;
  const upper = hemi.toUpperCase();
  return upper === 'S' || upper === 'W' || upper === 'O' ? -abs : abs;
}

export function extractCoordinatesFromText(rawText: string): {
  lat: number | null;
  lon: number | null;
  isMapsUrl: boolean;
  isShortMapsUrl: boolean;
  detectedUrl: string;
} {
  const raw = (rawText || '').trim();
  if (!raw) {
    return {
      lat: null,
      lon: null,
      isMapsUrl: false,
      isShortMapsUrl: false,
      detectedUrl: '',
    };
  }

  const urlMatch = raw.match(/https?:\/\/[^\s"'<>]+/i);
  const detectedUrl = urlMatch ? urlMatch[0] : '';
  const isShortMapsUrl =
    /https?:\/\/(?:maps\.app\.goo\.gl|goo\.gl\/maps|share\.google)/i.test(raw);
  const isMapsUrl =
    isShortMapsUrl ||
    /google\.com(?:\.py)?\/maps|maps\.google\.com/i.test(raw);

  let decoded = raw;
  try {
    decoded = decodeURIComponent(raw);
  } catch {
    decoded = raw;
  }

  // 1. Exact pin marker !3dLAT!4dLON
  const pinMatch = decoded.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/);
  if (pinMatch) {
    const lat = parseFloat(pinMatch[1]);
    const lon = parseFloat(pinMatch[2]);
    if (isValidLatLon(lat, lon)) {
      return {lat, lon, isMapsUrl, isShortMapsUrl, detectedUrl};
    }
  }

  // 2. Query parameters q= / query= / ll= / center= / destination=
  const qMatch = decoded.match(
    /[?&](?:q|query|ll|sll|center|destination)=(-?\d{1,2}[.,]\d{2,})[,;\s+]+(-?\d{1,3}[.,]\d{2,})/i
  );
  if (qMatch) {
    const lat = parseLocalizedNumber(qMatch[1]);
    const lon = parseLocalizedNumber(qMatch[2]);
    if (lat !== null && lon !== null && isValidLatLon(lat, lon)) {
      return {lat, lon, isMapsUrl, isShortMapsUrl, detectedUrl};
    }
  }

  // 3. @lat,lon or /place/lat,lon or /search/lat,lon (including ,+ encoded spaces)
  const pathMatch = decoded.match(
    /(?:@|\/place\/|\/search\/)(-?\d{1,2}\.\d{2,})[,;\s+]+(-?\d{1,3}\.\d{2,})/
  );
  if (pathMatch) {
    const lat = parseFloat(pathMatch[1]);
    const lon = parseFloat(pathMatch[2]);
    if (isValidLatLon(lat, lon)) {
      return {lat, lon, isMapsUrl, isShortMapsUrl, detectedUrl};
    }
  }

  // 4. DMS format (e.g. 25°17'02.4"S 57°38'06.0"W)
  const dmsRegex =
    /(\d{1,3})\s*[°º]\s*(\d{1,2})\s*['’′]\s*(\d{1,2}(?:[.,]\d+)?)\s*["”″]?\s*([NSWOnswo])/g;
  const dmsHits = Array.from(decoded.matchAll(dmsRegex));
  if (dmsHits.length >= 2) {
    const v1 = dmsToDecimal(
      parseFloat(dmsHits[0][1]),
      parseFloat(dmsHits[0][2]),
      parseFloat(dmsHits[0][3].replace(',', '.')),
      dmsHits[0][4]
    );
    const v2 = dmsToDecimal(
      parseFloat(dmsHits[1][1]),
      parseFloat(dmsHits[1][2]),
      parseFloat(dmsHits[1][3].replace(',', '.')),
      dmsHits[1][4]
    );
    if (isValidLatLon(v1, v2)) {
      return {lat: v1, lon: v2, isMapsUrl, isShortMapsUrl, detectedUrl};
    }
  }

  // 5. Plain decimal pair "-25.2845, -57.6352" or "-25,2845; -57,6352"
  const pairMatch = decoded.match(
    /(-?\d{1,2}[.,]\d{3,})\s*[,;\s/|]+\s*(-?\d{1,3}[.,]\d{3,})/
  );
  if (pairMatch) {
    const lat = parseLocalizedNumber(pairMatch[1]);
    const lon = parseLocalizedNumber(pairMatch[2]);
    if (lat !== null && lon !== null && isValidLatLon(lat, lon)) {
      return {lat, lon, isMapsUrl, isShortMapsUrl, detectedUrl};
    }
  }

  return {
    lat: null,
    lon: null,
    isMapsUrl,
    isShortMapsUrl,
    detectedUrl,
  };
}

export function isValidLatLon(lat: number, lon: number): boolean {
  return (
    Number.isFinite(lat) &&
    Number.isFinite(lon) &&
    lat >= -90 &&
    lat <= 90 &&
    lon >= -180 &&
    lon <= 180 &&
    !(Math.abs(lat) < 0.0001 && Math.abs(lon) < 0.0001)
  );
}

function findBestHeader(headers: string[], patterns: RegExp[]): string {
  for (const pat of patterns) {
    const match = headers.find((h) => pat.test(normalizeHeader(h)));
    if (match) return match;
  }
  return '';
}

export function suggestColumnMapping(headers: string[]): ShelterColumnMapping {
  return {
    idCol: findBestHeader(headers, [/^(id|codigo|cod|ref)$/]),
    nameCol: findBestHeader(headers, [
      /^(nombre|nombre del refugio|refugio|albergue|centro|institucion|lugar|local|sede)$/,
      /(nombre.*refugio|nombre|refugio|albergue|centro|local|escuela|polideportivo)/,
    ]),
    mapsCol: findBestHeader(headers, [
      /(link google maps|google maps|maps|enlace|link|url|ubicacion|geolocalizacion|gps|coordenadas)/,
    ]),
    latCol: findBestHeader(headers, [/^(lat|latitud|latitude|coord y|y)$/]),
    lonCol: findBestHeader(headers, [
      /^(lon|lng|long|longitud|longitude|coord x|x)$/,
    ]),
    typeCol: findBestHeader(headers, [
      /(tipo|categoria|clase|infraestructura|propietario)/,
    ]),
    groupCol: findBestHeader(headers, [/^(grupo|sector macro|bloque)$/]),
    geoStatusCol: findBestHeader(headers, [/(estado georref|georref|verificacion)/]),
    departmentCol: findBestHeader(headers, [/(departamento|depto|region)/]),
    districtCol: findBestHeader(headers, [/(distrito|ciudad|municipio|localidad)/]),
    neighborhoodCol: findBestHeader(headers, [
      /^(zona|barrio|sector|compania)$/,
      /(barrio|sector|compania|zona)/,
    ]),
    addressCol: findBestHeader(headers, [/(direccion|calle|domicilio|referencia)/]),
    capacityPeopleCol: findBestHeader(headers, [
      /(capacidad.*pers|personas|plazas|aforo)/,
    ]),
    capacityFamiliesCol: findBestHeader(headers, [
      /(cantidad de familias|familias|familia|carpa|albergados)/,
    ]),
    contactNameCol: findBestHeader(headers, [
      /(responsable|encargado|coordinador|contacto sen)/,
    ]),
    contactPhoneCol: findBestHeader(headers, [
      /(contacto mun|telefono|celular|tel|whatsapp|contacto)/,
    ]),
    notesCol: findBestHeader(headers, [/(observacion|nota|comentario|detalle)/]),
  };
}

export function parseWorkbookSheet(
  buffer: ArrayBuffer,
  preferredSheetName?: string
): ParsedSheetPreview {
  const workbook = XLSX.read(buffer, {type: 'array'});
  const sheetNames = workbook.SheetNames;
  if (sheetNames.length === 0) {
    throw new Error('El archivo Excel no contiene hojas.');
  }

  const sheetName =
    preferredSheetName && sheetNames.includes(preferredSheetName)
      ? preferredSheetName
      : sheetNames[0];

  const sheet = workbook.Sheets[sheetName];
  const ref = sheet['!ref'];
  if (!ref) {
    throw new Error(`La hoja "${sheetName}" está vacía.`);
  }

  const range = XLSX.utils.decode_range(ref);
  const headerKeywords =
    /(nombre|refugio|albergue|maps|ubicacion|coordenada|lat|lon|distrito|departamento|capacidad|familias|barrio|zona|direccion|telefono|contacto|propietario)/;

  // Detect the best header row within the top 10 rows
  let headerRowIdx = range.s.r;
  let bestScore = -1;
  const maxScanRow = Math.min(range.e.r, range.s.r + 9);
  for (let r = range.s.r; r <= maxScanRow; r++) {
    let keywordHits = 0;
    let nonEmpty = 0;
    for (let c = range.s.c; c <= range.e.c; c++) {
      const addr = XLSX.utils.encode_cell({r, c});
      const cell = sheet[addr];
      const text = cell?.v != null ? String(cell.v).trim() : '';
      if (text) {
        nonEmpty++;
        if (headerKeywords.test(normalizeHeader(text))) {
          keywordHits += 3;
        }
      }
    }
    const score = keywordHits + (nonEmpty >= 2 ? 1 : 0);
    if (score > bestScore) {
      bestScore = score;
      headerRowIdx = r;
    }
  }

  // Build unique headers
  const headers: string[] = [];
  const colIndices: number[] = [];
  const usedNames = new Map<string, number>();

  for (let c = range.s.c; c <= range.e.c; c++) {
    const addr = XLSX.utils.encode_cell({r: headerRowIdx, c});
    const cell = sheet[addr];
    const rawName = cell?.v != null ? String(cell.v).trim() : '';
    let hasDataBelow = false;
    if (!rawName) {
      for (let r = headerRowIdx + 1; r <= Math.min(range.e.r, headerRowIdx + 20); r++) {
        const below = sheet[XLSX.utils.encode_cell({r, c})];
        if (below?.v != null && String(below.v).trim() !== '') {
          hasDataBelow = true;
          break;
        }
      }
    }
    if (!rawName && !hasDataBelow) continue;

    const baseName = rawName || `Columna ${c + 1}`;
    const prevCount = usedNames.get(baseName) ?? 0;
    usedNames.set(baseName, prevCount + 1);
    const finalHeader = prevCount > 0 ? `${baseName} (${prevCount + 1})` : baseName;
    headers.push(finalHeader);
    colIndices.push(c);
  }

  const rows: Array<Record<string, {text: string; hyperlink?: string}>> = [];
  for (let r = headerRowIdx + 1; r <= range.e.r; r++) {
    const rowObj: Record<string, {text: string; hyperlink?: string}> = {};
    let rowHasValue = false;

    for (let i = 0; i < headers.length; i++) {
      const c = colIndices[i];
      const addr = XLSX.utils.encode_cell({r, c});
      const cell = sheet[addr];
      const text =
        cell?.w != null
          ? String(cell.w).trim()
          : cell?.v != null
            ? String(cell.v).trim()
            : '';
      const hyperlink =
        typeof cell?.l?.Target === 'string' ? cell.l.Target.trim() : undefined;
      if (text || hyperlink) rowHasValue = true;
      rowObj[headers[i]] = {text, hyperlink};
    }

    if (rowHasValue) {
      rows.push(rowObj);
    }
  }

  return {
    sheetName,
    sheetNames,
    headers,
    rows,
    suggestedMapping: suggestColumnMapping(headers),
  };
}

export async function buildSheltersFromMappedRows(
  preview: ParsedSheetPreview,
  mapping: ShelterColumnMapping,
  existingCoordCache?: Map<string, {lat: number; lon: number; resolvedUrl: string}>
): Promise<{
  shelters: ShelterRecord[];
  resolvedShortLinksCount: number;
  unresolvedShortLinksCount: number;
}> {
  const pendingShortUrls: Array<{index: number; url: string}> = [];
  const shelters: ShelterRecord[] = [];

  for (let idx = 0; idx < preview.rows.length; idx++) {
    const row = preview.rows[idx];
    const getText = (col: string) => (col && row[col]?.text ? row[col].text : '');
    const getLink = (col: string) =>
      col && row[col]?.hyperlink ? row[col].hyperlink! : '';

    const rawName = getText(mapping.nameCol);
    const externalId = getText(mapping.idCol);

    // Check explicit lat/lon columns first
    let lat: number | null = mapping.latCol
      ? parseLocalizedNumber(getText(mapping.latCol))
      : null;
    let lon: number | null = mapping.lonCol
      ? parseLocalizedNumber(getText(mapping.lonCol))
      : null;
    let coordSource: ShelterRecord['coordSource'] = 'missing';
    let googleMapsUrl = '';

    if (lat !== null && lon !== null && isValidLatLon(lat, lon)) {
      coordSource = 'excel-latlon';
    } else {
      lat = null;
      lon = null;
    }

    const mapsCellText = getText(mapping.mapsCol);
    const mapsCellLink = getLink(mapping.mapsCol);
    const candidateStrings: string[] = [];
    if (mapsCellLink) candidateStrings.push(mapsCellLink);
    if (mapsCellText) candidateStrings.push(mapsCellText);

    for (const h of preview.headers) {
      const cell = row[h];
      if (cell?.hyperlink) candidateStrings.push(cell.hyperlink);
      if (
        cell?.text &&
        /https?:\/\/|google\.com\/maps|goo\.gl|share\.google|-2\d[.,]\d{3,}/i.test(
          cell.text
        )
      ) {
        candidateStrings.push(cell.text);
      }
    }

    let shortUrlFound = '';
    for (const candidate of candidateStrings) {
      const parsed = extractCoordinatesFromText(candidate);
      if (parsed.detectedUrl && !googleMapsUrl) {
        googleMapsUrl = parsed.detectedUrl;
      }
      if (parsed.lat !== null && parsed.lon !== null && lat === null) {
        lat = parsed.lat;
        lon = parsed.lon;
        coordSource = 'maps-url';
        if (parsed.detectedUrl) googleMapsUrl = parsed.detectedUrl;
        break;
      }
      if (parsed.isShortMapsUrl && parsed.detectedUrl && !shortUrlFound) {
        shortUrlFound = parsed.detectedUrl;
        if (!googleMapsUrl) googleMapsUrl = parsed.detectedUrl;
      }
    }

    // Skip empty template rows (no name AND no coordinates/maps link)
    if (mapping.nameCol && !rawName && lat === null && !shortUrlFound && !externalId) {
      continue;
    }
    if (!rawName && !getText(mapping.neighborhoodCol) && !getText(mapping.addressCol) && lat === null && !shortUrlFound) {
      continue;
    }

    const shelterIndex = shelters.length;

    if (lat === null && shortUrlFound) {
      const cached = existingCoordCache?.get(shortUrlFound);
      if (cached) {
        lat = cached.lat;
        lon = cached.lon;
        coordSource = 'maps-short-resolved';
        if (cached.resolvedUrl) googleMapsUrl = cached.resolvedUrl;
      } else {
        pendingShortUrls.push({index: shelterIndex, url: shortUrlFound});
      }
    }

    if (!googleMapsUrl && lat !== null && lon !== null) {
      googleMapsUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
    }

    const capPeople = mapping.capacityPeopleCol
      ? parseLocalizedNumber(getText(mapping.capacityPeopleCol))
      : null;
    const capFamilies = mapping.capacityFamiliesCol
      ? parseLocalizedNumber(getText(mapping.capacityFamiliesCol))
      : null;

    const contactPrimary = getText(mapping.contactPhoneCol);
    const contactSecondary = getText(mapping.contactNameCol);
    const combinedContactName =
      contactSecondary && contactSecondary !== contactPrimary
        ? contactSecondary
        : '';

    const fallbackName =
      rawName ||
      getText(mapping.neighborhoodCol) ||
      getText(mapping.addressCol) ||
      `Refugio #${shelterIndex + 1}`;

    shelters.push({
      id: externalId ? `${externalId}-${shelterIndex}` : `shelter-${Date.now()}-${shelterIndex}`,
      externalId: externalId || undefined,
      name: fallbackName,
      type: getText(mapping.typeCol) || 'Refugio',
      groupName: getText(mapping.groupCol) || undefined,
      geoStatus: getText(mapping.geoStatusCol) || undefined,
      department: getText(mapping.departmentCol),
      districtName: getText(mapping.districtCol),
      neighborhood: getText(mapping.neighborhoodCol),
      address: getText(mapping.addressCol),
      capacityPeople:
        capPeople !== null && capPeople >= 0 ? Math.round(capPeople) : null,
      capacityFamilies:
        capFamilies !== null && capFamilies >= 0 ? Math.round(capFamilies) : null,
      contactName: combinedContactName,
      contactPhone: contactPrimary,
      notes: getText(mapping.notesCol),
      googleMapsUrl,
      lat,
      lon,
      coordSource,
    });
  }

  let resolvedShortLinksCount = 0;
  let unresolvedShortLinksCount = 0;

  if (pendingShortUrls.length > 0) {
    // Deduplicate short URLs before sending to backend
    const uniqueUrls = Array.from(new Set(pendingShortUrls.map((p) => p.url)));
    const resolvedByUrl = new Map<
      string,
      {resolvedUrl: string; lat: number | null; lon: number | null}
    >();

    // Process in chunks of up to 200
    for (let i = 0; i < uniqueUrls.length; i += 200) {
      const chunk = uniqueUrls.slice(i, i + 200);
      try {
        const resp = await fetch(apiUrl('/api/geo/resolve-maps-urls'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({urls: chunk}),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            results: Array<{
              url: string;
              resolvedUrl: string;
              lat: number | null;
              lon: number | null;
            }>;
          };
          data.results.forEach((res) => {
            resolvedByUrl.set(res.url, res);
          });
        }
      } catch {
        // handled below
      }
    }

    for (const target of pendingShortUrls) {
      const s = shelters[target.index];
      const res = resolvedByUrl.get(target.url);
      if (
        s &&
        res &&
        res.lat !== null &&
        res.lon !== null &&
        isValidLatLon(res.lat, res.lon)
      ) {
        s.lat = res.lat;
        s.lon = res.lon;
        s.coordSource = 'maps-short-resolved';
        if (res.resolvedUrl) s.googleMapsUrl = res.resolvedUrl;
        existingCoordCache?.set(target.url, {
          lat: res.lat,
          lon: res.lon,
          resolvedUrl: res.resolvedUrl || target.url,
        });
        resolvedShortLinksCount++;
      } else {
        unresolvedShortLinksCount++;
      }
    }
  }

  return {
    shelters,
    resolvedShortLinksCount,
    unresolvedShortLinksCount,
  };
}

export async function fetchGoogleSheetWorkbook(): Promise<ArrayBuffer> {
  const resp = await fetch(apiUrl('/api/geo/shelters-sheet'));
  if (!resp.ok) {
    let msg = `Error HTTP ${resp.status} al sincronizar la matriz de refugios`;
    try {
      const errJson = (await resp.json()) as {error?: string};
      if (errJson.error) msg = errJson.error;
    } catch {
      // ignore json parse failure
    }
    throw new Error(msg);
  }
  return resp.arrayBuffer();
}

function haversineKm(
  lat1: number,
  lon1: number,
  lat2: number,
  lon2: number
): number {
  const R = 6371;
  const dLat = ((lat2 - lat1) * Math.PI) / 180;
  const dLon = ((lon2 - lon1) * Math.PI) / 180;
  const a =
    Math.sin(dLat / 2) * Math.sin(dLat / 2) +
    Math.cos((lat1 * Math.PI) / 180) *
      Math.cos((lat2 * Math.PI) / 180) *
      Math.sin(dLon / 2) *
      Math.sin(dLon / 2);
  return 2 * R * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
}

export function findNearestDistrict(
  lat: number,
  lon: number
): {district: ParaguayDistrict; distanceKm: number} {
  let best = PARAGUAY_DISTRICTS[0];
  let minKm = Infinity;
  for (const d of PARAGUAY_DISTRICTS) {
    const dist = haversineKm(lat, lon, d.lat, d.lon);
    if (dist < minKm) {
      minKm = dist;
      best = d;
    }
  }
  return {district: best, distanceKm: minKm};
}

export async function prefetchSheltersElevation(
  shelters: ShelterRecord[]
): Promise<void> {
  const valid = shelters.filter(
    (s): s is ShelterRecord & {lat: number; lon: number} =>
      s.lat !== null && s.lon !== null
  );
  for (let i = 0; i < valid.length; i += 10) {
    await Promise.all(
      valid.slice(i, i + 10).map((s) => sampleRealTerrariumElevation(s.lat, s.lon, 12))
    );
  }
}

export function evaluateShelterZone(
  shelter: ShelterRecord,
  activeDistrict: ParaguayDistrict,
  activeRiverBaselineM: number,
  baselineMode: ShelterBaselineMode
): EvaluatedShelter {
  if (shelter.lat === null || shelter.lon === null) {
    return {
      ...shelter,
      nearestDistrictId: activeDistrict.id,
      nearestDistrictName: shelter.districtName || activeDistrict.name,
      nearestDepartment: shelter.department || activeDistrict.department,
      distanceToDistrictKm: 0,
      elevM: null,
      slopeDeg: null,
      elevationSource: 'Sin datos',
      appliedRiverBaselineM: activeRiverBaselineM,
      heightAboveRiverM: null,
      iriScore: null,
      floodRiskLevel: null,
      zoneStatus: 'sin-coordenadas',
      zoneLabel: 'Sin coordenadas',
      zoneReason:
        'Sin enlace válido de Google Maps ni coordenadas registradas en esta fila.',
    };
  }

  const nearest = findNearestDistrict(shelter.lat, shelter.lon);
  const useActive =
    baselineMode === 'active-viewer' ||
    nearest.district.id === activeDistrict.id;
  const appliedBaseline = useActive
    ? activeRiverBaselineM
    : nearest.district.riverBaselineM;

  const realSrtm = sampleCachedTerrariumElevation(shelter.lat, shelter.lon, 12);
  const elevM = realSrtm
    ? realSrtm.elevM
    : sampleDistrictElevation(shelter.lat, shelter.lon, nearest.district);
  const slopeDeg = realSrtm
    ? realSrtm.slopeDeg
    : sampleDistrictSlopeDeg(shelter.lat, shelter.lon, nearest.district);
  const elevationSource = realSrtm ? 'SRTM Terrarium' : 'Modelo local';

  const risk = computeFloodRiskIndex(elevM, slopeDeg, appliedBaseline);

  let zoneStatus: ShelterZoneStatus;
  let zoneLabel: EvaluatedShelter['zoneLabel'];
  let zoneReason: string;

  if (risk.level === 'Crítico') {
    zoneStatus = 'critica';
    zoneLabel = 'Zona Crítica';
    zoneReason = `Cota muy baja (+${risk.heightAboveRiverM.toFixed(1)} m sobre nivel base ${appliedBaseline.toFixed(1)} m; IRI ${risk.iriScore}/100). Riesgo directo de inundación en crecidas ordinarias.`;
  } else if (risk.level === 'Alto' || risk.level === 'Moderado') {
    zoneStatus = 'riesgosa';
    zoneLabel = 'Zona Riesgosa';
    zoneReason =
      risk.level === 'Alto'
        ? `Riesgo Alto (+${risk.heightAboveRiverM.toFixed(1)} m sobre nivel base; IRI ${risk.iriScore}/100). Vulnerable a crecidas extraordinarias o desborde de cauces.`
        : `Riesgo Moderado (+${risk.heightAboveRiverM.toFixed(1)} m sobre nivel base; IRI ${risk.iriScore}/100). Susceptible a raudales o drenaje pluvial lento.`;
  } else {
    zoneStatus = 'segura';
    zoneLabel = 'Zona Segura';
    zoneReason = `Cota elevada (+${risk.heightAboveRiverM.toFixed(1)} m sobre nivel base ${appliedBaseline.toFixed(1)} m; IRI ${risk.iriScore}/100). Fuera de la llanura de inundación fluvial.`;
  }

  return {
    ...shelter,
    nearestDistrictId: nearest.district.id,
    nearestDistrictName: shelter.districtName || nearest.district.name,
    nearestDepartment: shelter.department || nearest.district.department,
    distanceToDistrictKm: nearest.distanceKm,
    elevM,
    slopeDeg,
    elevationSource,
    appliedRiverBaselineM: appliedBaseline,
    heightAboveRiverM: risk.heightAboveRiverM,
    iriScore: risk.iriScore,
    floodRiskLevel: risk.level,
    zoneStatus,
    zoneLabel,
    zoneReason,
  };
}

export function downloadShelterTemplateXlsx(): void {
  const rows = [
    {
      ID: 'REF-001',
      'Nombre del refugio': 'Polideportivo Municipal San Pablo',
      Propietario: 'Municipalidad de Asunción',
      GRUPO: 'SUR',
      Zona: 'SUR - San Pablo',
      'Cantidad de Familias': 55,
      'Capacidad (Personas)': 220,
      'CONTACTO MUN ASU': 'Coordinación Municipal: 021-500-100',
      'Link Google Maps': 'https://www.google.com/maps?q=-25.3175,-57.5812',
      Observaciones: 'Ejemplo con enlace Google Maps',
    },
  ];
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Refugios');
  XLSX.writeFile(wb, 'plantilla_refugios_google_maps.xlsx');
}

export function exportVerifiedSheltersXlsx(shelters: EvaluatedShelter[]): void {
  const rows = shelters.map((s, idx) => ({
    '#': idx + 1,
    ID: s.externalId ?? '',
    'Nombre del Refugio': s.name,
    'Estado de Zona': s.zoneLabel,
    'Nivel IRI (0-100)': s.iriScore ?? '',
    'Cota SRTM (m s.n.m.)': s.elevM !== null ? Number(s.elevM.toFixed(1)) : '',
    'Cota Base Río (m)': Number(s.appliedRiverBaselineM.toFixed(1)),
    'Altura s/ Río (m)':
      s.heightAboveRiverM !== null ? Number(s.heightAboveRiverM.toFixed(1)) : '',
    Grupo: s.groupName ?? '',
    'Zona / Barrio': s.neighborhood,
    Propietario: s.type,
    Distrito: s.nearestDistrictName,
    Departamento: s.nearestDepartment,
    'Cantidad de Familias': s.capacityFamilies ?? '',
    'Capacidad (Personas)': s.capacityPeople ?? '',
    Contactos: [s.contactPhone, s.contactName].filter(Boolean).join(' · '),
    'Estado Georref.': s.geoStatus ?? '',
    Latitud: s.lat !== null ? Number(s.lat.toFixed(6)) : '',
    Longitud: s.lon !== null ? Number(s.lon.toFixed(6)) : '',
    'Link Google Maps': s.googleMapsUrl,
    Diagnóstico: s.zoneReason,
    Observaciones: s.notes,
  }));
  const ws = XLSX.utils.json_to_sheet(rows);
  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'Refugios Verificados');
  XLSX.writeFile(
    wb,
    `refugios_verificados_${new Date().toISOString().slice(0, 10)}.xlsx`
  );
}

export const DEMO_ASUNCION_SHELTERS: ShelterRecord[] = [];
