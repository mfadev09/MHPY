import express from 'express';
import path from 'path';
import {fileURLToPath} from 'url';
import {PMTiles} from 'pmtiles';
import {VectorTile} from '@mapbox/vector-tile';
import {PbfReader} from 'pbf';
import zlib from 'zlib';
import {createServer as createViteServer} from 'vite';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

export interface DmhStationReading {
  id: string;
  station: string;
  river: string;
  date: string;
  levelM: number | null;
  variationCm: number | null;
  minHistory: string;
  maxHistory: string;
  code: string;
  gaugeZeroMsnm: number | null;
  gaugeZeroSource?: string;
  datumVerified?: boolean;
  estimatedWaterMsnm: number | null;
  alertStatus: 'Crítico' | 'Alerta' | 'Normal' | 'Bajo';
}

interface StationMeta {
  gaugeZeroMsnm: number;
  gaugeZeroSource?: string;
  alertM: number;
  criticalM: number;
  lat: number;
  lon: number;
}

const KNOWN_STATION_META: Record<string, StationMeta> = {
  'bahía negra': {gaugeZeroMsnm: 73.0, alertM: 4.5, criticalM: 5.5, lat: -20.228, lon: -58.172},
  'bahia negra': {gaugeZeroMsnm: 73.0, alertM: 4.5, criticalM: 5.5, lat: -20.228, lon: -58.172},
  'fuerte olimpo': {gaugeZeroMsnm: 71.0, alertM: 5.0, criticalM: 6.0, lat: -21.038, lon: -57.874},
  'isla margarita': {gaugeZeroMsnm: 70.5, alertM: 5.0, criticalM: 6.0, lat: -21.69, lon: -57.9},
  'vallemi': {gaugeZeroMsnm: 65.5, alertM: 5.5, criticalM: 6.5, lat: -22.16, lon: -57.96},
  'concepción': {gaugeZeroMsnm: 57.5, alertM: 5.0, criticalM: 6.5, lat: -23.406, lon: -57.441},
  'concepcion': {gaugeZeroMsnm: 57.5, alertM: 5.0, criticalM: 6.5, lat: -23.406, lon: -57.441},
  'puerto antequera': {gaugeZeroMsnm: 55.5, alertM: 5.0, criticalM: 6.5, lat: -24.085, lon: -57.202},
  'rosario': {gaugeZeroMsnm: 54.5, alertM: 5.0, criticalM: 6.5, lat: -24.442, lon: -57.143},
  'asunción': {
    gaugeZeroMsnm: 54.1073,
    gaugeZeroSource: 'Cero oficial CEMIT/UNA (54.1073 m s.n.m.)',
    alertM: 4.5,
    criticalM: 5.5,
    lat: -25.276,
    lon: -57.641,
  },
  'asuncion': {
    gaugeZeroMsnm: 54.1073,
    gaugeZeroSource: 'Cero oficial CEMIT/UNA (54.1073 m s.n.m.)',
    alertM: 4.5,
    criticalM: 5.5,
    lat: -25.276,
    lon: -57.641,
  },
  'ita enramada': {gaugeZeroMsnm: 53.5, alertM: 4.5, criticalM: 5.5, lat: -25.351, lon: -57.641},
  'villeta': {gaugeZeroMsnm: 51.5, alertM: 4.5, criticalM: 5.5, lat: -25.509, lon: -57.568},
  'alberdi': {gaugeZeroMsnm: 44.5, alertM: 5.5, criticalM: 7.0, lat: -26.188, lon: -58.144},
  'pilar': {gaugeZeroMsnm: 40.5, alertM: 6.5, criticalM: 8.0, lat: -26.867, lon: -58.306},
  'humaitá': {gaugeZeroMsnm: 39.5, alertM: 5.5, criticalM: 6.5, lat: -27.053, lon: -58.554},
  'humaita': {gaugeZeroMsnm: 39.5, alertM: 5.5, criticalM: 6.5, lat: -27.053, lon: -58.554},
  'encarnación': {gaugeZeroMsnm: 73.0, alertM: 9.0, criticalM: 10.2, lat: -27.335, lon: -55.867},
  'encarnacion': {gaugeZeroMsnm: 73.0, alertM: 9.0, criticalM: 10.2, lat: -27.335, lon: -55.867},
  'coratei': {gaugeZeroMsnm: 53.5, alertM: 4.5, criticalM: 5.5, lat: -27.434, lon: -56.976},
  'panchito lópez': {gaugeZeroMsnm: 54.0, alertM: 4.5, criticalM: 5.5, lat: -27.367, lon: -56.667},
};

function stripTags(html: string): string {
  return html
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/--&gt;/g, '→')
    .replace(/-->/g, '→')
    .replace(/\s+/g, ' ')
    .trim();
}

function normalizeText(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

function parseDmhHtml(html: string): DmhStationReading[] {
  const stations: DmhStationReading[] = [];
  const sectionRegex = /<h3>\s*([^<]+?)\s*<\/h3>[\s\S]*?<tbody>([\s\S]*?)<\/tbody>/gi;
  let secMatch: RegExpExecArray | null;

  while ((secMatch = sectionRegex.exec(html)) !== null) {
    const rawRiver = stripTags(secMatch[1]);
    const tbody = secMatch[2];
    const rowRegex = /<tr[^>]*>([\s\S]*?)<\/tr>/gi;
    let rowMatch: RegExpExecArray | null;

    while ((rowMatch = rowRegex.exec(tbody)) !== null) {
      const rowHtml = rowMatch[1];
      const cellMatches = [...rowHtml.matchAll(/<td[^>]*>([\s\S]*?)<\/td>/gi)];
      if (cellMatches.length < 6) continue;

      const station = stripTags(cellMatches[0][1]);
      if (!station) continue;
      const date = stripTags(cellMatches[1][1]);
      const levelRaw = stripTags(cellMatches[2][1]);
      const varHtml = cellMatches[3][1];
      const varRaw = stripTags(varHtml);
      const minHistory = stripTags(cellMatches[4][1]);
      const maxHistory = stripTags(cellMatches[5][1]);

      const codeMatch = (cellMatches[6]?.[1] ?? rowHtml).match(/code=(\d+)/);
      const code = codeMatch ? codeMatch[1] : normalizeText(station).replace(/\s+/g, '-');

      const levelNumMatch = levelRaw.match(/-?\d+(?:[.,]\d+)?/);
      const levelM = levelNumMatch ? parseFloat(levelNumMatch[0].replace(',', '.')) : null;

      const varNumMatch = varRaw.match(/-?\d+/);
      let variationCm: number | null = varNumMatch ? parseInt(varNumMatch[0], 10) : null;
      if (variationCm !== null && /arrow-down/i.test(varHtml) && variationCm > 0) {
        variationCm = -variationCm;
      }

      const key = normalizeText(station);
      const meta = KNOWN_STATION_META[key];
      const gaugeZeroMsnm = meta ? meta.gaugeZeroMsnm : null;
      const gaugeZeroSource = meta
        ? (meta.gaugeZeroSource ?? 'Referencia DMH (provisoria)')
        : undefined;
      const datumVerified = Boolean(meta?.gaugeZeroSource?.includes('CEMIT/UNA'));
      const estimatedWaterMsnm =
        gaugeZeroMsnm !== null && levelM !== null
          ? Number((gaugeZeroMsnm + levelM).toFixed(2))
          : null;

      let alertStatus: DmhStationReading['alertStatus'] = 'Normal';
      if (levelM !== null) {
        const crit = meta?.criticalM ?? 5.5;
        const alert = meta?.alertM ?? 4.5;
        if (levelM >= crit) alertStatus = 'Crítico';
        else if (levelM >= alert) alertStatus = 'Alerta';
        else if (levelM < 1.0) alertStatus = 'Bajo';
      }

      stations.push({
        id: `${normalizeText(rawRiver).replace(/\s+/g, '-')}-${code}`,
        station,
        river: rawRiver,
        date,
        levelM,
        variationCm,
        minHistory,
        maxHistory,
        code,
        gaugeZeroMsnm,
        gaugeZeroSource,
        datumVerified,
        estimatedWaterMsnm,
        alertStatus,
      });
    }
  }

  return stations;
}

interface DmhCacheEntry {
  fetchedAt: number;
  stations: DmhStationReading[];
}

let dmhCache: DmhCacheEntry | null = null;
let dmhInFlight: Promise<{
  stations: DmhStationReading[];
  fetchedAt: string;
  cached: boolean;
}> | null = null;
const DMH_CACHE_TTL_MS = 10 * 60 * 1000;

interface GlofasCacheEntry {
  fetchedAt: number;
  payload: unknown;
}
const glofasCache = new Map<string, GlofasCacheEntry>();
const GLOFAS_CACHE_TTL_MS = 15 * 60 * 1000;

interface GeoglowsDailyPoint {
  date: string;
  minM3s: number | null;
  p25M3s: number | null;
  medM3s: number | null;
  avgM3s: number | null;
  p75M3s: number | null;
  maxM3s: number | null;
  highResM3s: number | null;
}

interface GeoglowsReturnPeriods {
  method: string;
  yearsAnalyzed: number;
  histMeanM3s: number;
  histP90M3s: number;
  histMaxM3s: number;
  t2M3s: number;
  t5M3s: number;
  t10M3s: number;
  t25M3s: number;
  t50M3s: number;
  t100M3s: number;
}

interface GeoglowsForecastParsed {
  riverId: number;
  genDate: string | null;
  currentAvgM3s: number | null;
  currentMaxM3s: number | null;
  currentHighResM3s: number | null;
  forecastPeakAvgM3s: number | null;
  forecastPeakMaxM3s: number | null;
  forecastPeakDate: string | null;
  dailySeries: GeoglowsDailyPoint[];
}

const geoglowsRiverIdCache = new Map<string, {fetchedAt: number; riverId: number}>();
const geoglowsForecastCache = new Map<number, {fetchedAt: number; data: GeoglowsForecastParsed}>();
const geoglowsRetroCache = new Map<number, {fetchedAt: number; data: GeoglowsReturnPeriods}>();
const geoglowsRetroInFlight = new Map<number, Promise<GeoglowsReturnPeriods | null>>();
const GEOGLOWS_FORECAST_TTL_MS = 15 * 60 * 1000;
const GEOGLOWS_STATIC_TTL_MS = 24 * 60 * 60 * 1000;

function computeGumbelReturnPeriods(dailyValues: number[]): GeoglowsReturnPeriods | null {
  const valid = dailyValues.filter((v) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  if (valid.length < 365 * 5) return null;

  const annualMax: number[] = [];
  const daysPerYear = 365;
  for (let i = 0; i + daysPerYear <= valid.length; i += daysPerYear) {
    let maxVal = 0;
    for (let j = i; j < i + daysPerYear; j++) {
      if (valid[j] > maxVal) maxVal = valid[j];
    }
    annualMax.push(maxVal);
  }
  if (annualMax.length < 5) return null;

  const n = annualMax.length;
  const meanMax = annualMax.reduce((a, b) => a + b, 0) / n;
  const variance =
    annualMax.reduce((acc, v) => acc + (v - meanMax) * (v - meanMax), 0) /
    Math.max(1, n - 1);
  const stdMax = Math.sqrt(variance);
  const alpha = Math.max(0.01, (stdMax * Math.sqrt(6)) / Math.PI);
  const u = meanMax - 0.5772156649 * alpha;

  const gumbelQ = (T: number) => {
    const q = u - alpha * Math.log(-Math.log(1 - 1 / T));
    return Number(Math.max(0, q).toFixed(2));
  };

  const sorted = [...valid].sort((a, b) => a - b);
  const histMeanM3s = Number(
    (valid.reduce((a, b) => a + b, 0) / valid.length).toFixed(2)
  );
  const histP90M3s = Number(
    (sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] ?? 0).toFixed(2)
  );
  const histMaxM3s = Number((sorted[sorted.length - 1] ?? 0).toFixed(2));

  return {
    method: 'Gumbel Tipo I (ERA5 1940–actual)',
    yearsAnalyzed: n,
    histMeanM3s,
    histP90M3s,
    histMaxM3s,
    t2M3s: gumbelQ(2),
    t5M3s: gumbelQ(5),
    t10M3s: gumbelQ(10),
    t25M3s: gumbelQ(25),
    t50M3s: gumbelQ(50),
    t100M3s: gumbelQ(100),
  };
}

async function resolveGeoglowsRiverId(lat: number, lon: number): Promise<number> {
  const key = `${lat.toFixed(4)},${lon.toFixed(4)}`;
  const now = Date.now();
  const cached = geoglowsRiverIdCache.get(key);
  if (cached && now - cached.fetchedAt < GEOGLOWS_STATIC_TTL_MS) {
    return cached.riverId;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 10000);
  try {
    const resp = await fetch(
      `https://geoglows.ecmwf.int/api/v2/getriverid?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`,
      {
        signal: controller.signal,
        headers: {'User-Agent': 'Monitor-Hidrico-Paraguay/1.0'},
      }
    );
    if (!resp.ok) {
      throw new Error(`GEOGLOWS getriverid respondió HTTP ${resp.status}`);
    }
    const rawText = await resp.text();
    if (rawText.trim().startsWith('<')) {
      throw new Error('GEOGLOWS getriverid devolvió HTML temporalmente');
    }
    const json = JSON.parse(rawText) as {river_id?: number};
    if (!json.river_id || !Number.isFinite(json.river_id)) {
      throw new Error('GEOGLOWS no devolvió un river_id válido');
    }
    geoglowsRiverIdCache.set(key, {fetchedAt: now, riverId: json.river_id});
    return json.river_id;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchGeoglowsForecast(riverId: number): Promise<GeoglowsForecastParsed> {
  const now = Date.now();
  const cached = geoglowsForecastCache.get(riverId);
  if (cached && now - cached.fetchedAt < GEOGLOWS_FORECAST_TTL_MS) {
    return cached.data;
  }

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(
      `https://geoglows.ecmwf.int/api/v2/forecaststats/${riverId}?format=json`,
      {
        signal: controller.signal,
        headers: {'User-Agent': 'Monitor-Hidrico-Paraguay/1.0'},
      }
    );
    if (!resp.ok) {
      throw new Error(`GEOGLOWS forecaststats respondió HTTP ${resp.status}`);
    }
    const rawText = await resp.text();
    if (rawText.trim().startsWith('<')) {
      throw new Error('GEOGLOWS forecaststats devolvió HTML temporalmente');
    }
    const raw = JSON.parse(rawText) as {
      datetime?: string[];
      flow_min?: Array<number | null>;
      flow_25p?: Array<number | null>;
      flow_med?: Array<number | null>;
      flow_avg?: Array<number | null>;
      flow_75p?: Array<number | null>;
      flow_max?: Array<number | null>;
      high_res?: Array<number | null>;
      metadata?: {gen_date?: string};
      error?: string;
    };
    if (raw.error) {
      throw new Error(raw.error);
    }
    const datetimes = raw.datetime ?? [];
    if (!datetimes.length) {
      throw new Error('GEOGLOWS sin serie de pronóstico');
    }

    const byDate = new Map<
      string,
      {
        min: number[];
        p25: number[];
        med: number[];
        avg: number[];
        p75: number[];
        max: number[];
        highRes: number[];
      }
    >();

    for (let i = 0; i < datetimes.length; i++) {
      const date = String(datetimes[i]).slice(0, 10);
      let bucket = byDate.get(date);
      if (!bucket) {
        bucket = {min: [], p25: [], med: [], avg: [], p75: [], max: [], highRes: []};
        byDate.set(date, bucket);
      }
      const pushNum = (arr: number[], v: number | null | undefined) => {
        if (typeof v === 'number' && Number.isFinite(v)) arr.push(v);
      };
      pushNum(bucket.min, raw.flow_min?.[i]);
      pushNum(bucket.p25, raw.flow_25p?.[i]);
      pushNum(bucket.med, raw.flow_med?.[i]);
      pushNum(bucket.avg, raw.flow_avg?.[i]);
      pushNum(bucket.p75, raw.flow_75p?.[i]);
      pushNum(bucket.max, raw.flow_max?.[i]);
      pushNum(bucket.highRes, raw.high_res?.[i]);
    }

    const meanOf = (arr: number[]) =>
      arr.length ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;
    const maxOf = (arr: number[]) =>
      arr.length ? Number(Math.max(...arr).toFixed(2)) : null;
    const minOf = (arr: number[]) =>
      arr.length ? Number(Math.min(...arr).toFixed(2)) : null;

    const dailySeries: GeoglowsDailyPoint[] = Array.from(byDate.entries()).map(
      ([date, b]) => ({
        date,
        minM3s: minOf(b.min),
        p25M3s: meanOf(b.p25),
        medM3s: meanOf(b.med),
        avgM3s: meanOf(b.avg),
        p75M3s: meanOf(b.p75),
        maxM3s: maxOf(b.max),
        highResM3s: maxOf(b.highRes),
      })
    );

    const avgArr = (raw.flow_avg ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );
    const maxArr = (raw.flow_max ?? []).filter(
      (v): v is number => typeof v === 'number' && Number.isFinite(v)
    );

    let forecastPeakAvgM3s: number | null = null;
    let forecastPeakDate: string | null = null;
    for (let i = 0; i < datetimes.length; i++) {
      const v = raw.flow_avg?.[i];
      if (typeof v === 'number' && Number.isFinite(v)) {
        if (forecastPeakAvgM3s === null || v > forecastPeakAvgM3s) {
          forecastPeakAvgM3s = Number(v.toFixed(2));
          forecastPeakDate = String(datetimes[i]).slice(0, 10);
        }
      }
    }

    const parsed: GeoglowsForecastParsed = {
      riverId,
      genDate: raw.metadata?.gen_date ?? null,
      currentAvgM3s:
        typeof raw.flow_avg?.[0] === 'number' ? Number(raw.flow_avg[0].toFixed(2)) : null,
      currentMaxM3s:
        typeof raw.flow_max?.[0] === 'number' ? Number(raw.flow_max[0].toFixed(2)) : null,
      currentHighResM3s:
        typeof raw.high_res?.[0] === 'number' ? Number(raw.high_res[0].toFixed(2)) : null,
      forecastPeakAvgM3s:
        forecastPeakAvgM3s ?? (avgArr.length ? Number(Math.max(...avgArr).toFixed(2)) : null),
      forecastPeakMaxM3s: maxArr.length ? Number(Math.max(...maxArr).toFixed(2)) : null,
      forecastPeakDate,
      dailySeries,
    };

    geoglowsForecastCache.set(riverId, {fetchedAt: now, data: parsed});
    return parsed;
  } finally {
    clearTimeout(timeout);
  }
}

async function ensureGeoglowsRetrospective(
  riverId: number
): Promise<GeoglowsReturnPeriods | null> {
  const now = Date.now();
  const cached = geoglowsRetroCache.get(riverId);
  if (cached && now - cached.fetchedAt < GEOGLOWS_STATIC_TTL_MS) {
    return cached.data;
  }
  const existing = geoglowsRetroInFlight.get(riverId);
  if (existing) return existing;

  const task = (async (): Promise<GeoglowsReturnPeriods | null> => {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 32000);
    try {
      const resp = await fetch(
        `https://geoglows.ecmwf.int/api/v2/retrospectivedaily/${riverId}?format=json`,
        {
          signal: controller.signal,
          headers: {'User-Agent': 'Monitor-Hidrico-Paraguay/1.0'},
        }
      );
      if (!resp.ok) return null;
      const rawText = await resp.text();
      if (rawText.trim().startsWith('<')) return null;
      const json = JSON.parse(rawText) as Record<string, unknown>;
      const series = json[String(riverId)];
      if (!Array.isArray(series)) return null;
      const periods = computeGumbelReturnPeriods(series as number[]);
      if (periods) {
        geoglowsRetroCache.set(riverId, {fetchedAt: Date.now(), data: periods});
      }
      return periods;
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
      geoglowsRetroInFlight.delete(riverId);
    }
  })();

  geoglowsRetroInFlight.set(riverId, task);
  return task;
}

function classifyGeoglowsAlert(
  peakAvgM3s: number | null,
  peakMaxM3s: number | null,
  rp: GeoglowsReturnPeriods | null
): {level: string; label: string; severity: 'normal' | 't2' | 't5' | 't10' | 't25'} {
  if (!rp || peakAvgM3s === null) {
    return {level: 'Normal', label: 'Dentro de lo habitual', severity: 'normal'};
  }
  if (peakAvgM3s >= rp.t25M3s) {
    return {
      level: 'Riesgo muy alto',
      label: 'Crecida extraordinaria (cada ~25+ años)',
      severity: 't25',
    };
  }
  if (peakAvgM3s >= rp.t10M3s) {
    return {
      level: 'Alerta alta',
      label: 'Crecida fuerte (se ve cada ~10 años)',
      severity: 't10',
    };
  }
  if (peakAvgM3s >= rp.t5M3s) {
    return {
      level: 'Alerta',
      label: 'Crecida moderada (se ve cada ~5 años)',
      severity: 't5',
    };
  }
  if (peakAvgM3s >= rp.t2M3s) {
    return {
      level: 'Atención',
      label: 'Crecida común (ocurre cada ~2 años)',
      severity: 't2',
    };
  }
  if (peakMaxM3s !== null && peakMaxM3s >= rp.t10M3s) {
    return {
      level: 'Posible crecida fuerte',
      label: 'Solo si llueve el máximo previsto (cada ~10 años)',
      severity: 't5',
    };
  }
  if (peakMaxM3s !== null && peakMaxM3s >= rp.t2M3s) {
    return {
      level: 'Posible crecida leve',
      label: 'Solo en escenario de lluvia intensa (cada ~2 años)',
      severity: 't2',
    };
  }
  return {
    level: 'Normal',
    label: 'Sin crecida fuera de lo común',
    severity: 'normal',
  };
}

async function fetchDmhHtmlOnce(timeoutMs: number): Promise<string> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const resp = await fetch(
      'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
      {
        signal: controller.signal,
        headers: {
          'User-Agent':
            'Mozilla/5.0 (compatible; MonitorHidricoParaguay/1.0; +https://aep.gov.py)',
          Accept: 'text/html,application/xhtml+xml',
        },
      }
    );
    if (!resp.ok) {
      throw new Error(`El portal DMH respondió HTTP ${resp.status}`);
    }
    return await resp.text();
  } catch (err) {
    if (err instanceof Error && err.name === 'AbortError') {
      throw new Error(
        'Tiempo de espera agotado al consultar meteorologia.gov.py'
      );
    }
    throw err;
  } finally {
    clearTimeout(timeout);
  }
}

async function fetchDmhStations(): Promise<{
  stations: DmhStationReading[];
  fetchedAt: string;
  cached: boolean;
}> {
  const now = Date.now();
  if (dmhCache && now - dmhCache.fetchedAt < DMH_CACHE_TTL_MS) {
    return {
      stations: dmhCache.stations,
      fetchedAt: new Date(dmhCache.fetchedAt).toISOString(),
      cached: true,
    };
  }

  if (dmhInFlight) {
    return dmhInFlight;
  }

  dmhInFlight = (async () => {
    let lastError: unknown;
    for (let attempt = 1; attempt <= 2; attempt++) {
      try {
        const html = await fetchDmhHtmlOnce(attempt === 1 ? 22000 : 28000);
        const stations = parseDmhHtml(html);
        if (stations.length === 0) {
          throw new Error(
            'No se encontraron filas hidrométricas en el portal DMH'
          );
        }
        const fetchedTs = Date.now();
        dmhCache = {fetchedAt: fetchedTs, stations};
        return {
          stations,
          fetchedAt: new Date(fetchedTs).toISOString(),
          cached: false,
        };
      } catch (err) {
        lastError = err;
        if (attempt < 2) {
          await new Promise((r) => setTimeout(r, 600));
        }
      }
    }
    throw lastError;
  })();

  try {
    return await dmhInFlight;
  } finally {
    dmhInFlight = null;
  }
}

// Official INE Portal Geoestadístico (datosestadisticos.ine.gov.py) — Censo Nacional 2022
interface IneDistrictRecord {
  code: string;
  deptCode: string;
  name: string;
  normName: string;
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

interface IneCatalogCache {
  fetchedAt: number;
  records: IneDistrictRecord[];
}

const INE_DEPT_CODE_BY_NAME: Record<string, string> = {
  capital: '00',
  asuncion: '00',
  concepcion: '01',
  'san pedro': '02',
  cordillera: '03',
  guaira: '04',
  caaguazu: '05',
  caazapa: '06',
  itapua: '07',
  misiones: '08',
  paraguari: '09',
  'alto parana': '10',
  central: '11',
  neembucu: '12',
  amambay: '13',
  canindeyu: '14',
  'presidente hayes': '15',
  boqueron: '16',
  'alto paraguay': '17',
};

const INE_DISTRICT_ALIASES: Record<string, string> = {
  'mariscal estigarribia': 'mariscal jose felix estigarribia',
  'san pedro': 'san pedro del ycuamandyyu',
};

let ineCatalogCache: IneCatalogCache | null = null;
let ineCatalogInFlight: Promise<IneCatalogCache> | null = null;
const INE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

interface IneIndicatorRow {
  value: number | null;
  code_3?: string;
  path_3?: string;
}

async function fetchIneIndicatorRows(
  indicatorId: number
): Promise<IneIndicatorRow[]> {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 16000);
  try {
    const resp = await fetch(
      `https://datosestadisticos.ine.gov.py/api/v1/indicator/${indicatorId}/data?format=json`,
      {
        signal: ctrl.signal,
        headers: {
          'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          Accept: 'application/json',
        },
      }
    );
    if (!resp.ok) {
      throw new Error(`INE API (ind ${indicatorId}) respondió HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as {body?: {data?: IneIndicatorRow[]}};
    return Array.isArray(json.body?.data) ? json.body.data : [];
  } finally {
    clearTimeout(timer);
  }
}

async function loadIneDistrictCatalog(): Promise<IneCatalogCache> {
  const now = Date.now();
  if (ineCatalogCache && now - ineCatalogCache.fetchedAt < INE_CACHE_TTL_MS) {
    return ineCatalogCache;
  }
  if (ineCatalogInFlight) {
    return ineCatalogInFlight;
  }

  ineCatalogInFlight = (async () => {
    const [
      popRows,
      occDwellRows,
      totDwellRows,
      householdsRows,
      avgPersRows,
      densityRows,
      areaRows,
      overcrowdRows,
      nbiRows,
    ] = await Promise.all([
      fetchIneIndicatorRows(25), // Población total por distrito
      fetchIneIndicatorRows(27), // Viviendas particulares ocupadas
      fetchIneIndicatorRows(1138), // Viviendas totales
      fetchIneIndicatorRows(1122), // Total de hogares particulares
      fetchIneIndicatorRows(39), // Promedio de personas por viviendas
      fetchIneIndicatorRows(79), // Densidad poblacional
      fetchIneIndicatorRows(86), // Superficie en Km2
      fetchIneIndicatorRows(1095), // Hogares con hacinamiento en porcentaje
      fetchIneIndicatorRows(570), // % hogares particulares con al menos una NBI
    ]);

    const toMap = (rows: IneIndicatorRow[]) => {
      const m = new Map<string, {name: string; value: number}>();
      for (const r of rows) {
        const code = String(r.code_3 ?? '').trim();
        if (!code || typeof r.value !== 'number') continue;
        m.set(code, {name: String(r.path_3 ?? '').trim(), value: r.value});
      }
      return m;
    };

    const mPop = toMap(popRows);
    const mOcc = toMap(occDwellRows);
    const mTot = toMap(totDwellRows);
    const mHh = toMap(householdsRows);
    const mAvg = toMap(avgPersRows);
    const mDen = toMap(densityRows);
    const mArea = toMap(areaRows);
    const mOver = toMap(overcrowdRows);
    const mNbi = toMap(nbiRows);

    const records: IneDistrictRecord[] = [];
    for (const [code, popEntry] of mPop.entries()) {
      const populationTotal = Math.round(popEntry.value);
      const occupiedDwellings = Math.round(mOcc.get(code)?.value ?? 0);
      const totalDwellings = Math.round(
        mTot.get(code)?.value ?? occupiedDwellings
      );
      const householdsTotal = Math.round(
        mHh.get(code)?.value ?? occupiedDwellings
      );
      const declaredPersonsPerDwelling = mAvg.get(code)?.value ?? 3.5;

      const personsPerOccupiedDwelling =
        occupiedDwellings > 0
          ? Number((populationTotal / occupiedDwellings).toFixed(2))
          : declaredPersonsPerDwelling;

      const personsPerTotalDwelling =
        totalDwellings > 0
          ? Number((populationTotal / totalDwellings).toFixed(2))
          : personsPerOccupiedDwelling;

      const occupancyRatePct =
        totalDwellings > 0
          ? Number(((occupiedDwellings / totalDwellings) * 100).toFixed(1))
          : 100;

      records.push({
        code,
        deptCode: code.slice(0, 2),
        name: popEntry.name,
        normName: normalizeText(popEntry.name).replace(/[^a-z0-9]+/g, ' ').trim(),
        populationTotal,
        occupiedDwellings,
        totalDwellings,
        householdsTotal,
        declaredPersonsPerDwelling,
        personsPerOccupiedDwelling,
        personsPerTotalDwelling,
        occupancyRatePct,
        densityKm2: mDen.get(code)?.value ?? null,
        officialAreaKm2: mArea.get(code)?.value ?? null,
        nbiPct: mNbi.get(code)?.value ?? null,
        overcrowdingPct: mOver.get(code)?.value ?? null,
      });
    }

    if (records.length === 0) {
      throw new Error('Catálogo INE Censo 2022 vacío');
    }

    const entry: IneCatalogCache = {fetchedAt: Date.now(), records};
    ineCatalogCache = entry;
    return entry;
  })();

  try {
    return await ineCatalogInFlight;
  } finally {
    ineCatalogInFlight = null;
  }
}

async function startServer() {
  const app = express();
  const port = Number(process.env.PORT) || 3000;
  app.set('trust proxy', 1);

  app.use('/api', (req, res, next) => {
    res.setHeader('Access-Control-Allow-Origin', '*');
    res.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.get('/api/health', (_req, res) => {
    res.json({ok: true});
  });

  const ALLOWED_MAPS_HOSTS = new Set([
    'maps.app.goo.gl',
    'goo.gl',
    'share.google',
    'maps.google.com',
    'www.google.com',
    'google.com',
    'maps.google.com.py',
    'www.google.com.py',
    'consent.google.com',
  ]);

  const resolvedMapsUrlCache = new Map<
    string,
    {
      url: string;
      resolvedUrl: string;
      lat: number | null;
      lon: number | null;
      error?: string;
    }
  >();

  const isAllowedMapsHost = (hostname: string): boolean => {
    const h = hostname.toLowerCase();
    return (
      ALLOWED_MAPS_HOSTS.has(h) ||
      h.endsWith('.google.com') ||
      h.endsWith('.google.com.py') ||
      h.endsWith('.goo.gl')
    );
  };

  const extractCoordsFromMapsText = (
    raw: string
  ): {lat: number; lon: number} | null => {
    if (!raw) return null;
    let text = raw;
    try {
      text = decodeURIComponent(raw);
    } catch {
      text = raw;
    }

    // 1. Exact pin marker !3dLAT!4dLON
    const pinMatch = text.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/);
    if (pinMatch) {
      const lat = parseFloat(pinMatch[1]);
      const lon = parseFloat(pinMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return {lat, lon};
    }

    // 2. Query parameters q=lat,lon / query=lat,lon / ll=lat,lon / center=lat,lon / destination=lat,lon
    const qMatch = text.match(
      /[?&](?:q|query|ll|sll|center|destination)=(-?\d{1,2}\.\d{2,})[,;\s+]+(-?\d{1,3}\.\d{2,})/i
    );
    if (qMatch) {
      const lat = parseFloat(qMatch[1]);
      const lon = parseFloat(qMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return {lat, lon};
    }

    // 3. Path @lat,lon or /place/lat,lon or /search/lat,lon (including ,+ encoded spaces)
    const pathMatch = text.match(
      /(?:@|\/place\/|\/search\/)(-?\d{1,2}\.\d{2,})[,;\s+]+(-?\d{1,3}\.\d{2,})/
    );
    if (pathMatch) {
      const lat = parseFloat(pathMatch[1]);
      const lon = parseFloat(pathMatch[2]);
      if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) return {lat, lon};
    }

    return null;
  };

  const resolveSingleMapsUrl = async (
    rawUrl: string
  ): Promise<{
    url: string;
    resolvedUrl: string;
    lat: number | null;
    lon: number | null;
    error?: string;
  }> => {
    const trimmed = rawUrl.trim();
    const cached = resolvedMapsUrlCache.get(trimmed);
    if (cached && cached.lat !== null && cached.lon !== null) {
      return cached;
    }

    try {
      let current = new URL(trimmed);
      if (current.protocol !== 'https:' && current.protocol !== 'http:') {
        return {url: rawUrl, resolvedUrl: rawUrl, lat: null, lon: null, error: 'Protocolo inválido'};
      }
      if (!isAllowedMapsHost(current.hostname)) {
        return {url: rawUrl, resolvedUrl: rawUrl, lat: null, lon: null, error: 'Dominio no permitido'};
      }

      const direct = extractCoordsFromMapsText(current.href);
      if (direct) {
        const resObj = {url: rawUrl, resolvedUrl: current.href, lat: direct.lat, lon: direct.lon};
        resolvedMapsUrlCache.set(trimmed, resObj);
        return resObj;
      }

      for (let hop = 0; hop < 6; hop++) {
        const controller = new AbortController();
        const timer = setTimeout(() => controller.abort(), 5000);
        let resp: Response;
        try {
          resp = await fetch(current.href, {
            method: 'GET',
            redirect: 'manual',
            signal: controller.signal,
            headers: {
              'User-Agent': 'Mozilla/5.0 (compatible; MonitorHidricoParaguay/1.0)',
              Accept: 'text/html,application/xhtml+xml',
            },
          });
        } finally {
          clearTimeout(timer);
        }

        if (resp.status >= 300 && resp.status < 400) {
          const loc = resp.headers.get('location');
          if (!loc) break;
          const nextUrl = new URL(loc, current.href);
          if (!isAllowedMapsHost(nextUrl.hostname)) {
            return {url: rawUrl, resolvedUrl: current.href, lat: null, lon: null, error: 'Redirección externa'};
          }
          current = nextUrl;
          const coords = extractCoordsFromMapsText(current.href);
          if (coords) {
            const resObj = {url: rawUrl, resolvedUrl: current.href, lat: coords.lat, lon: coords.lon};
            resolvedMapsUrlCache.set(trimmed, resObj);
            return resObj;
          }
          continue;
        }

        if (resp.ok) {
          const html = (await resp.text()).slice(0, 140000);
          const pinHtmlMatch =
            html.match(/!3d(-?\d{1,2}\.\d{3,})!4d(-?\d{1,3}\.\d{3,})/) ||
            html.match(/@(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})/) ||
            html.match(/\[null,null,(-?\d{1,2}\.\d{4,}),(-?\d{1,3}\.\d{4,})\]/);
          if (pinHtmlMatch) {
            const lat = parseFloat(pinHtmlMatch[1]);
            const lon = parseFloat(pinHtmlMatch[2]);
            if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
              const resObj = {url: rawUrl, resolvedUrl: current.href, lat, lon};
              resolvedMapsUrlCache.set(trimmed, resObj);
              return resObj;
            }
          }

          // Only accept static map center= fallback if within Paraguay/South America bounds
          // (avoids Cloud Run US server IP geolocation overriding coordinates)
          const centerMatch = html.match(
            /center=(-?\d{1,2}\.\d{3,})(?:%2C|,)(-?\d{1,3}\.\d{3,})/i
          );
          if (centerMatch) {
            const lat = parseFloat(centerMatch[1]);
            const lon = parseFloat(centerMatch[2]);
            if (lat >= -28.5 && lat <= -19.0 && lon >= -63.5 && lon <= -54.0) {
              const resObj = {url: rawUrl, resolvedUrl: current.href, lat, lon};
              resolvedMapsUrlCache.set(trimmed, resObj);
              return resObj;
            }
          }

          // Fallback for share.google links redirecting to google.com/search?q=Place+Name
          const placeQuery = current.searchParams.get('q');
          if (placeQuery && placeQuery.length > 3) {
            try {
              const nomUrl = `https://nominatim.openstreetmap.org/search?format=jsonv2&limit=1&countrycodes=py&q=${encodeURIComponent(
                placeQuery
              )}`;
              const nomResp = await fetch(nomUrl, {
                headers: {'User-Agent': 'MonitorHidricoParaguay/1.0'},
              });
              if (nomResp.ok) {
                const nomJson = (await nomResp.json()) as Array<{lat?: string; lon?: string}>;
                if (nomJson[0]?.lat && nomJson[0]?.lon) {
                  const lat = parseFloat(nomJson[0].lat);
                  const lon = parseFloat(nomJson[0].lon);
                  if (Math.abs(lat) <= 90 && Math.abs(lon) <= 180) {
                    const resObj = {
                      url: rawUrl,
                      resolvedUrl: `https://www.google.com/maps?q=${lat},${lon}`,
                      lat,
                      lon,
                    };
                    resolvedMapsUrlCache.set(trimmed, resObj);
                    return resObj;
                  }
                }
              }
            } catch {
              // ignore Nominatim fallback failure
            }
          }
        }
        break;
      }

      return {url: rawUrl, resolvedUrl: current.href, lat: null, lon: null};
    } catch (err) {
      return {
        url: rawUrl,
        resolvedUrl: rawUrl,
        lat: null,
        lon: null,
        error: err instanceof Error ? err.message : 'Error al resolver enlace',
      };
    }
  };

  app.post(
    '/api/geo/resolve-maps-urls',
    express.json({limit: '1mb'}),
    async (req, res) => {
      const urls = Array.isArray(req.body?.urls)
        ? req.body.urls
            .filter((u: unknown): u is string => typeof u === 'string' && u.trim().length > 0)
            .slice(0, 250)
        : [];
      if (urls.length === 0) {
        res.json({results: []});
        return;
      }

      const results: Array<{
        url: string;
        resolvedUrl: string;
        lat: number | null;
        lon: number | null;
        error?: string;
      }> = new Array(urls.length);

      let cursor = 0;
      const workerCount = Math.min(8, urls.length);
      await Promise.all(
        Array.from({length: workerCount}, async () => {
          while (cursor < urls.length) {
            const idx = cursor++;
            results[idx] = await resolveSingleMapsUrl(urls[idx]);
          }
        })
      );

      res.json({results});
    }
  );

  const STATIC_SHELTERS_SHEET_EXPORT_URL =
    'https://docs.google.com/spreadsheets/d/1oicyypwOD1kqZugp_GXUQwQ22Wp3SC7Q/export?format=xlsx&gid=1831764823';

  app.get('/api/geo/shelters-sheet', async (_req, res) => {
    try {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 15000);
      let resp: Response;
      try {
        resp = await fetch(STATIC_SHELTERS_SHEET_EXPORT_URL, {
          signal: controller.signal,
          headers: {
            'User-Agent': 'MonitorHidricoParaguay/1.0',
          },
        });
      } finally {
        clearTimeout(timer);
      }

      if (!resp.ok) {
        res.status(resp.status === 401 || resp.status === 403 ? 403 : 502).json({
          error: `No se pudo descargar la matriz oficial de refugios (HTTP ${resp.status}).`,
        });
        return;
      }

      const contentType = resp.headers.get('content-type') || '';
      if (contentType.includes('text/html')) {
        res.status(403).json({
          error:
            'La fuente oficial de refugios no devolvió un archivo de datos válido.',
        });
        return;
      }

      const arrayBuf = await resp.arrayBuffer();
      res.setHeader(
        'Content-Type',
        'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
      );
      res.setHeader('Cache-Control', 'no-store');
      res.send(Buffer.from(arrayBuf));
    } catch (err) {
      res.status(502).json({
        error:
          err instanceof Error
            ? err.message
            : 'Error al sincronizar la matriz oficial de refugios.',
      });
    }
  });

  app.get('/api/hydrology/dmh', async (_req, res) => {
    try {
      const data = await fetchDmhStations();
      res.json({
        source: 'DMH / DINAC Paraguay (Estaciones Convencionales)',
        sourceUrl: 'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
        staleCache: false,
        ...data,
      });
    } catch (err) {
      if (dmhCache) {
        res.json({
          source: 'DMH / DINAC Paraguay (Caché reciente)',
          sourceUrl: 'https://www.meteorologia.gov.py/nivel-rio/indexconvencional.php',
          stations: dmhCache.stations,
          fetchedAt: new Date(dmhCache.fetchedAt).toISOString(),
          cached: true,
          staleCache: true,
        });
        return;
      }
      const message =
        err instanceof Error ? err.message : 'Error al consultar el portal de la DMH';
      res.status(502).json({error: message});
    }
  });

  app.get('/api/ine/district-stats', async (req, res) => {
    const rawName = typeof req.query.name === 'string' ? req.query.name : '';
    const rawAlt = typeof req.query.alt === 'string' ? req.query.alt : '';
    const rawDept =
      typeof req.query.department === 'string' ? req.query.department : '';

    if (!rawName.trim() && !rawAlt.trim()) {
      res.status(400).json({error: 'Debe especificar el nombre del distrito'});
      return;
    }

    try {
      const catalog = await loadIneDistrictCatalog();
      const normName = normalizeText(rawName).replace(/[^a-z0-9]+/g, ' ').trim();
      const normAlt = normalizeText(rawAlt).replace(/[^a-z0-9]+/g, ' ').trim();
      const aliasName = INE_DISTRICT_ALIASES[normName] ?? '';
      const normDept = normalizeText(rawDept).replace(/[^a-z0-9]+/g, ' ').trim();
      const expectedDeptCode = INE_DEPT_CODE_BY_NAME[normDept];

      const pool = expectedDeptCode
        ? catalog.records.filter((r) => r.deptCode === expectedDeptCode)
        : catalog.records;
      const searchPool = pool.length > 0 ? pool : catalog.records;

      const candidates = [normName, aliasName, normAlt].filter(Boolean);
      let match = searchPool.find((r) => candidates.includes(r.normName));
      if (!match) {
        match = searchPool.find((r) =>
          candidates.some(
            (c) =>
              c.length >= 4 &&
              (r.normName.includes(c) || c.includes(r.normName))
          )
        );
      }

      if (!match) {
        res.status(404).json({error: 'Distrito no encontrado en el INE Censo 2022'});
        return;
      }

      res.json({
        source: 'INE Paraguay · Portal Geoestadístico (Censo 2022)',
        sourceUrl: 'https://portalgeoestad.ine.gov.py/',
        censusYear: 2022,
        districtCode: match.code,
        districtNameIne: match.name,
        populationTotal: match.populationTotal,
        occupiedDwellings: match.occupiedDwellings,
        totalDwellings: match.totalDwellings,
        householdsTotal: match.householdsTotal,
        declaredPersonsPerDwelling: match.declaredPersonsPerDwelling,
        personsPerOccupiedDwelling: match.personsPerOccupiedDwelling,
        personsPerTotalDwelling: match.personsPerTotalDwelling,
        occupancyRatePct: match.occupancyRatePct,
        densityKm2: match.densityKm2,
        officialAreaKm2: match.officialAreaKm2,
        nbiPct: match.nbiPct,
        overcrowdingPct: match.overcrowdingPct,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Error al consultar datos censales del INE';
      res.status(502).json({error: message});
    }
  });

  app.get('/api/hydrology/glofas', async (req, res) => {
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({
        error: 'Coordenadas fuera de los límites válidos para Paraguay',
      });
      return;
    }

    const lat = Number(latRaw.toFixed(3));
    const lon = Number(lonRaw.toFixed(3));
    const cacheKey = `${lat},${lon}`;
    const now = Date.now();
    const hit = glofasCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < GLOFAS_CACHE_TTL_MS) {
      res.json(hit.payload);
      return;
    }

    // Query a 5-point local cross (~5 km spacing) so urban coordinates snap to the main river channel cell
    const probeOffsets = [
      [0, 0],
      [0, -0.05],
      [0, 0.05],
      [-0.05, 0],
      [0.05, 0],
    ];
    const lats = probeOffsets.map(([dLat]) => (lat + dLat).toFixed(4)).join(',');
    const lons = probeOffsets.map(([, dLon]) => (lon + dLon).toFixed(4)).join(',');

    const url = new URL('https://flood-api.open-meteo.com/v1/flood');
    url.searchParams.set('latitude', lats);
    url.searchParams.set('longitude', lons);
    url.searchParams.set(
      'daily',
      'river_discharge,river_discharge_mean,river_discharge_max'
    );
    url.searchParams.set('past_days', '7');
    url.searchParams.set('forecast_days', '14');

    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 12000);
    try {
      const resp = await fetch(url.toString(), {
        signal: controller.signal,
        headers: {'User-Agent': 'GEO-Lab-Paraguay-Hydrology/1.0'},
      });
      if (!resp.ok) {
        throw new Error(`Open-Meteo Flood API respondió HTTP ${resp.status}`);
      }
      const rawJson = (await resp.json()) as unknown;
      const candidates = Array.isArray(rawJson) ? rawJson : [rawJson];

      let best = candidates[0] as {
        latitude: number;
        longitude: number;
        elevation?: number;
        daily: {
          time: string[];
          river_discharge: Array<number | null>;
          river_discharge_mean?: Array<number | null>;
          river_discharge_max?: Array<number | null>;
        };
      };
      let bestScore = -1;

      for (const item of candidates) {
        const cand = item as typeof best;
        const series = cand?.daily?.river_discharge ?? [];
        const maxFlow = series.reduce<number>(
          (acc, v) => (typeof v === 'number' && v > acc ? v : acc),
          0
        );
        if (maxFlow > bestScore) {
          bestScore = maxFlow;
          best = cand;
        }
      }

      if (!best?.daily?.time) {
        throw new Error('Respuesta sin serie diaria de caudal en GloFAS');
      }

      const times = best.daily.time;
      const discharges = best.daily.river_discharge ?? [];
      const means = best.daily.river_discharge_mean ?? [];
      const maxes = best.daily.river_discharge_max ?? [];

      const todayIso = new Date().toISOString().slice(0, 10);
      let todayIdx = times.indexOf(todayIso);
      if (todayIdx === -1) {
        todayIdx = Math.min(7, times.length - 1);
      }

      const series = times.map((date, idx) => ({
        date,
        dischargeM3s: discharges[idx] ?? null,
        meanM3s: means[idx] ?? null,
        maxM3s: maxes[idx] ?? null,
        isForecast: idx > todayIdx,
      }));

      const currentDischargeM3s = series[todayIdx]?.dischargeM3s ?? null;
      const prevDischargeM3s = todayIdx > 0 ? series[todayIdx - 1]?.dischargeM3s : null;
      const forecastPeakM3s = series
        .slice(todayIdx)
        .reduce<number | null>((acc, pt) => {
          if (pt.dischargeM3s === null) return acc;
          return acc === null || pt.dischargeM3s > acc ? pt.dischargeM3s : acc;
        }, null);

      const payload = {
        source: 'Copernicus GloFAS v4 · Open-Meteo Flood API',
        gridLat: best.latitude,
        gridLon: best.longitude,
        gridElevationM: best.elevation ?? null,
        todayDate: times[todayIdx] ?? todayIso,
        currentDischargeM3s,
        prevDischargeM3s,
        forecastPeakM3s,
        series,
        fetchedAt: new Date(now).toISOString(),
      };

      glofasCache.set(cacheKey, {fetchedAt: now, payload});
      res.json(payload);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error al consultar GloFAS Flood API';
      res.status(502).json({error: message});
    } finally {
      clearTimeout(timeout);
    }
  });

  // GEOGLOWS v2 (ECMWF TDX-Hydro 51-member ensemble + ERA5 historical return periods)
  app.get('/api/hydrology/geoglows', async (req, res) => {
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);
    const riverIdParam = Number(req.query.riverId);
    const includeHistory = req.query.includeHistory === '1' || req.query.includeHistory === 'true';

    const hasValidCoords =
      Number.isFinite(latRaw) &&
      Number.isFinite(lonRaw) &&
      latRaw >= -28.5 &&
      latRaw <= -18.5 &&
      lonRaw >= -63.5 &&
      lonRaw <= -53.5;

    if (!hasValidCoords && (!Number.isFinite(riverIdParam) || riverIdParam <= 0)) {
      res.status(400).json({
        error: 'Coordenadas o riverId inválidos para GEOGLOWS en Paraguay',
      });
      return;
    }

    try {
      const lat = hasValidCoords ? Number(latRaw.toFixed(4)) : null;
      const lon = hasValidCoords ? Number(lonRaw.toFixed(4)) : null;
      const riverId =
        Number.isFinite(riverIdParam) && riverIdParam > 0
          ? Math.round(riverIdParam)
          : await resolveGeoglowsRiverId(lat!, lon!);

      const forecast = await fetchGeoglowsForecast(riverId);

      const cachedRetro = geoglowsRetroCache.get(riverId);
      const hasFreshRetro =
        cachedRetro && Date.now() - cachedRetro.fetchedAt < GEOGLOWS_STATIC_TTL_MS;

      let returnPeriods: GeoglowsReturnPeriods | null = hasFreshRetro
        ? cachedRetro.data
        : null;
      let returnPeriodsPending = false;

      if (!returnPeriods) {
        if (includeHistory) {
          returnPeriods = await ensureGeoglowsRetrospective(riverId);
        } else {
          returnPeriodsPending = true;
          void ensureGeoglowsRetrospective(riverId);
        }
      }

      const alert = classifyGeoglowsAlert(
        forecast.forecastPeakAvgM3s,
        forecast.forecastPeakMaxM3s,
        returnPeriods
      );

      res.json({
        source: 'GEOGLOWS v2 (ECMWF · TDX-Hydro)',
        riverId,
        lat,
        lon,
        genDate: forecast.genDate,
        hydroviewerUrl: `https://hydroviewer.geoglows.org/`,
        currentAvgM3s: forecast.currentAvgM3s,
        currentMaxM3s: forecast.currentMaxM3s,
        currentHighResM3s: forecast.currentHighResM3s,
        forecastPeakAvgM3s: forecast.forecastPeakAvgM3s,
        forecastPeakMaxM3s: forecast.forecastPeakMaxM3s,
        forecastPeakDate: forecast.forecastPeakDate,
        dailySeries: forecast.dailySeries,
        returnPeriods,
        returnPeriodsPending,
        alert,
        fetchedAt: new Date().toISOString(),
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error al consultar GEOGLOWS v2 API';
      res.status(502).json({error: message});
    }
  });

  // Official Paraguay ADM2 District Boundaries (INE / DGEEC via geoBoundaries)
  interface GeoFeature {
    type: 'Feature';
    properties: {
      shapeName?: string;
      shapeID?: string;
      shapeGroup?: string;
      shapeType?: string;
      [key: string]: unknown;
    };
    geometry: {
      type: 'Polygon' | 'MultiPolygon';
      coordinates: unknown;
    };
  }

  interface GeoDistrictCache {
    fetchedAt: number;
    sourceUrl: string;
    features: Array<{
      feature: GeoFeature;
      normName: string;
      centerLat: number;
      centerLon: number;
      minLat: number;
      maxLat: number;
      minLon: number;
      maxLon: number;
    }>;
  }

  let geoDistrictCache: GeoDistrictCache | null = null;
  const GEO_CACHE_TTL_MS = 24 * 60 * 60 * 1000;
  const FALLBACK_PRY_ADM2_GJ =
    'https://www.geoboundaries.org/data/snapshots/1c423398df24ddf6e730b116567d2181c9782778d0459c3f3b76ca2f9f12b6bc/gbOpen/PRY/ADM2/geoBoundaries-PRY-ADM2_simplified.geojson';

  const extractPolygonRings = (geom: GeoFeature['geometry']): number[][][] => {
    if (geom.type === 'Polygon') {
      return geom.coordinates as number[][][];
    }
    const multi = geom.coordinates as number[][][][];
    return multi.flat();
  };

  const pointInRing = (lon: number, lat: number, ring: number[][]): boolean => {
    let inside = false;
    for (let i = 0, j = ring.length - 1; i < ring.length; j = i++) {
      const xi = ring[i][0];
      const yi = ring[i][1];
      const xj = ring[j][0];
      const yj = ring[j][1];
      const intersect =
        yi > lat !== yj > lat &&
        lon < ((xj - xi) * (lat - yi)) / (yj - yi + 1e-12) + xi;
      if (intersect) inside = !inside;
    }
    return inside;
  };

  const pointInGeoFeature = (
    lon: number,
    lat: number,
    geom: GeoFeature['geometry']
  ): boolean => {
    if (geom.type === 'Polygon') {
      const rings = geom.coordinates as number[][][];
      if (rings.length === 0 || !pointInRing(lon, lat, rings[0])) return false;
      for (let i = 1; i < rings.length; i++) {
        if (pointInRing(lon, lat, rings[i])) return false;
      }
      return true;
    }
    const polys = geom.coordinates as number[][][][];
    for (const rings of polys) {
      if (rings.length > 0 && pointInRing(lon, lat, rings[0])) {
        let inHole = false;
        for (let i = 1; i < rings.length; i++) {
          if (pointInRing(lon, lat, rings[i])) {
            inHole = true;
            break;
          }
        }
        if (!inHole) return true;
      }
    }
    return false;
  };

  async function loadParaguayDistrictsGeo(): Promise<GeoDistrictCache> {
    const now = Date.now();
    if (geoDistrictCache && now - geoDistrictCache.fetchedAt < GEO_CACHE_TTL_MS) {
      return geoDistrictCache;
    }

    let gjUrl = FALLBACK_PRY_ADM2_GJ;
    const metaCtrl = new AbortController();
    const metaTimer = setTimeout(() => metaCtrl.abort(), 8000);
    try {
      const metaResp = await fetch(
        'https://www.geoboundaries.org/api/current/gbOpen/PRY/ADM2/',
        {
          signal: metaCtrl.signal,
          headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
        }
      );
      if (metaResp.ok) {
        const metaJson = (await metaResp.json()) as {
          simplifiedGeometryGeoJSON?: string;
          gjDownloadURL?: string;
        };
        if (metaJson.simplifiedGeometryGeoJSON) {
          gjUrl = metaJson.simplifiedGeometryGeoJSON;
        }
      }
    } catch {
      // Fall back to snapshot URL
    } finally {
      clearTimeout(metaTimer);
    }

    const gjCtrl = new AbortController();
    const gjTimer = setTimeout(() => gjCtrl.abort(), 18000);
    try {
      const gjResp = await fetch(gjUrl, {
        signal: gjCtrl.signal,
        headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
      });
      if (!gjResp.ok) {
        throw new Error(`geoBoundaries respondió HTTP ${gjResp.status}`);
      }
      const fc = (await gjResp.json()) as {features?: GeoFeature[]};
      const rawFeatures = fc.features ?? [];
      if (rawFeatures.length === 0) {
        throw new Error('GeoJSON sin polígonos distritales');
      }

      const indexed = rawFeatures.map((feature) => {
        const rings = extractPolygonRings(feature.geometry);
        let minLat = 90;
        let maxLat = -90;
        let minLon = 180;
        let maxLon = -180;
        for (const ring of rings) {
          for (const [x, y] of ring) {
            if (x < minLon) minLon = x;
            if (x > maxLon) maxLon = x;
            if (y < minLat) minLat = y;
            if (y > maxLat) maxLat = y;
          }
        }
        const normName = normalizeText(String(feature.properties?.shapeName ?? '')).replace(
          /[^a-z0-9]+/g,
          ' '
        ).trim();
        return {
          feature,
          normName,
          centerLat: (minLat + maxLat) / 2,
          centerLon: (minLon + maxLon) / 2,
          minLat,
          maxLat,
          minLon,
          maxLon,
        };
      });

      geoDistrictCache = {
        fetchedAt: now,
        sourceUrl: gjUrl,
        features: indexed,
      };
      return geoDistrictCache;
    } finally {
      clearTimeout(gjTimer);
    }
  }

  app.get('/api/geo/district', async (req, res) => {
    const nameRaw = typeof req.query.name === 'string' ? req.query.name : '';
    const altRaw = typeof req.query.alt === 'string' ? req.query.alt : '';
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({error: 'Coordenadas fuera de Paraguay'});
      return;
    }

    try {
      const cache = await loadParaguayDistrictsGeo();
      const normQuery = normalizeText(nameRaw).replace(/[^a-z0-9]+/g, ' ').trim();
      const normAlt = normalizeText(altRaw).replace(/[^a-z0-9]+/g, ' ').trim();

      // 1. Exact normalized name match (disambiguated by proximity if multiple)
      const exactMatches = cache.features.filter(
        (item) =>
          (normQuery && item.normName === normQuery) ||
          (normAlt && item.normName === normAlt)
      );

      let chosen: (typeof cache.features)[number] | undefined = exactMatches[0];
      if (exactMatches.length > 1 && chosen) {
        chosen = exactMatches.reduce((best, cand) => {
          const dBest = Math.hypot(best.centerLat - latRaw, best.centerLon - lonRaw);
          const dCand = Math.hypot(cand.centerLat - latRaw, cand.centerLon - lonRaw);
          return dCand < dBest ? cand : best;
        });
      }

      // 2. Spatial point-in-polygon fallback (handles spelling variations like Salto del Guairá / San Pedro del Ycuamandiyú)
      if (!chosen) {
        chosen = cache.features.find(
          (item) =>
            latRaw >= item.minLat &&
            latRaw <= item.maxLat &&
            lonRaw >= item.minLon &&
            lonRaw <= item.maxLon &&
            pointInGeoFeature(lonRaw, latRaw, item.feature.geometry)
        );
      }

      // 3. Nearest centroid fallback inside Paraguay
      if (!chosen && cache.features.length > 0) {
        chosen = cache.features.reduce((best, cand) => {
          const dBest = Math.hypot(best.centerLat - latRaw, best.centerLon - lonRaw);
          const dCand = Math.hypot(cand.centerLat - latRaw, cand.centerLon - lonRaw);
          return dCand < dBest ? cand : best;
        });
      }

      if (!chosen) {
        res.status(404).json({error: 'Distrito no encontrado'});
        return;
      }

      res.json({
        source: 'INE / DGEEC Paraguay (geoBoundaries ADM2)',
        shapeName: chosen.feature.properties?.shapeName ?? nameRaw,
        feature: chosen.feature,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Error al cargar límite distrital';
      res.status(502).json({error: message});
    }
  });

  // CRC32 lookup table & minimal PNG encoder for Copernicus DEM GLO-30 -> Terrarium RGB tiles
  const CRC32_TABLE = new Uint32Array(256);
  for (let i = 0; i < 256; i++) {
    let c = i;
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
    CRC32_TABLE[i] = c >>> 0;
  }
  function crc32(buf: Buffer): number {
    let c = 0xffffffff;
    for (let i = 0; i < buf.length; i++) {
      c = CRC32_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
    }
    return (c ^ 0xffffffff) >>> 0;
  }
  function pngChunk(type: string, data: Buffer): Buffer {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length, 0);
    const typeBuf = Buffer.from(type, 'ascii');
    const crcBuf = Buffer.alloc(4);
    crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
    return Buffer.concat([len, typeBuf, data, crcBuf]);
  }
  function encodeRgbPng256(rgb: Buffer): Buffer {
    const ihdr = Buffer.alloc(13);
    ihdr.writeUInt32BE(256, 0);
    ihdr.writeUInt32BE(256, 4);
    ihdr[8] = 8; // bit depth
    ihdr[9] = 2; // truecolor RGB
    ihdr[10] = 0;
    ihdr[11] = 0;
    ihdr[12] = 0;
    const raw = Buffer.alloc(256 * (1 + 256 * 3));
    for (let y = 0; y < 256; y++) {
      const rowStart = y * (1 + 256 * 3);
      raw[rowStart] = 0; // filter None
      rgb.copy(raw, rowStart + 1, y * 256 * 3, (y + 1) * 256 * 3);
    }
    const idat = zlib.deflateSync(raw, {level: 6});
    const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
    return Buffer.concat([
      sig,
      pngChunk('IHDR', ihdr),
      pngChunk('IDAT', idat),
      pngChunk('IEND', Buffer.alloc(0)),
    ]);
  }
  function tileCenterToCopDemItem(z: number, x: number, y: number): string | null {
    const n = Math.pow(2, z);
    const lon = ((x + 0.5) / n) * 360 - 180;
    const lat =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 0.5)) / n))) * 180) / Math.PI;
    // Check that tile doesn't cross a 1-degree Copernicus DEM cell boundary
    const lonW = (x / n) * 360 - 180;
    const lonE = ((x + 1) / n) * 360 - 180;
    const latN =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * y) / n))) * 180) / Math.PI;
    const latS =
      (Math.atan(Math.sinh(Math.PI * (1 - (2 * (y + 1)) / n))) * 180) / Math.PI;
    if (
      Math.floor(lonW) !== Math.floor(lonE) ||
      Math.floor(latS) !== Math.floor(latN)
    ) {
      return null;
    }
    if (lat >= 0 || lon >= 0) return null;
    const sDeg = Math.abs(Math.floor(lat));
    const wDeg = Math.abs(Math.floor(lon));
    const sStr = String(sDeg).padStart(2, '0');
    const wStr = String(wDeg).padStart(3, '0');
    return `Copernicus_DSM_COG_10_S${sStr}_00_W${wStr}_00_DEM`;
  }
  function decodeCopDemTiffToTerrariumPng(tiff: Buffer): Buffer | null {
    if (tiff.length < 16 || tiff[0] !== 0x49 || tiff[1] !== 0x49) return null;
    const ifdOff = tiff.readUInt32LE(4);
    if (ifdOff + 2 > tiff.length) return null;
    const nEntries = tiff.readUInt16LE(ifdOff);
    let w = 0;
    let h = 0;
    let compression = 0;
    let spp = 0;
    let rowsPerStrip = 0;
    let stripOffsetsCount = 0;
    let stripOffsetsPos = 0;
    let sampleFormat = 0;
    for (let i = 0; i < nEntries; i++) {
      const base = ifdOff + 2 + i * 12;
      if (base + 12 > tiff.length) return null;
      const tag = tiff.readUInt16LE(base);
      const cnt = tiff.readUInt32LE(base + 4);
      const val = tiff.readUInt32LE(base + 8);
      if (tag === 256) w = val & 0xffff;
      else if (tag === 257) h = val & 0xffff;
      else if (tag === 259) compression = val & 0xffff;
      else if (tag === 273) {
        stripOffsetsCount = cnt;
        stripOffsetsPos = val;
      } else if (tag === 277) spp = val & 0xffff;
      else if (tag === 278) rowsPerStrip = val;
      else if (tag === 339) sampleFormat = val & 0xffff;
    }
    if (
      w !== 256 ||
      h !== 256 ||
      compression !== 1 ||
      spp !== 2 ||
      sampleFormat !== 3 ||
      stripOffsetsCount === 0 ||
      rowsPerStrip <= 0
    ) {
      return null;
    }
    const rgb = Buffer.alloc(256 * 256 * 3);
    let validPx = 0;
    let outIdx = 0;
    for (let s = 0; s < stripOffsetsCount; s++) {
      const stripOff =
        stripOffsetsCount === 1
          ? stripOffsetsPos
          : tiff.readUInt32LE(stripOffsetsPos + s * 4);
      const rowCount = Math.min(rowsPerStrip, 256 - s * rowsPerStrip);
      const pxCount = rowCount * 256;
      if (stripOff + pxCount * 8 > tiff.length) return null;
      for (let p = 0; p < pxCount; p++) {
        const elev = tiff.readFloatLE(stripOff + p * 8);
        const alpha = tiff.readFloatLE(stripOff + p * 8 + 4);
        if (!Number.isFinite(elev) || alpha <= 0) {
          // Return null if tile has missing coverage so caller falls back cleanly to AWS Terrarium
          return null;
        }
        validPx++;
        const shifted = Math.max(0, Math.min(65535.996, elev + 32768));
        const r = Math.floor(shifted / 256);
        const g = Math.floor(shifted) & 255;
        const b = Math.floor((shifted - Math.floor(shifted)) * 256) & 255;
        rgb[outIdx++] = r;
        rgb[outIdx++] = g;
        rgb[outIdx++] = b;
      }
    }
    return validPx === 65536 ? encodeRgbPng256(rgb) : null;
  }

  // Same-origin proxy for Copernicus DEM GLO-30 (encoded as Terrarium RGB PNG) with AWS Terrarium SRTM fallback
  const terrariumTileCache = new Map<
    string,
    {fetchedAt: number; buf: Buffer; source: string}
  >();
  const TERRARIUM_MAX_TILES = 300;

  app.get('/api/geo/terrarium/:z/:x/:y.png', async (req, res) => {
    const z = Number.parseInt(req.params.z, 10);
    const x = Number.parseInt(req.params.x, 10);
    const y = Number.parseInt(req.params.y, 10);
    const preferSrtm = req.query.source === 'srtm';

    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 5 ||
      z > 15 ||
      x < 0 ||
      y < 0 ||
      x >= 1 << z ||
      y >= 1 << z
    ) {
      res.status(400).send('Invalid tile coordinates');
      return;
    }

    const key = `${preferSrtm ? 'srtm' : 'cop30'}:${z}/${x}/${y}`;
    const hit = terrariumTileCache.get(key);
    if (hit) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-DEM-Source', hit.source);
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(hit.buf);
      return;
    }

    // 1. Try Copernicus DEM GLO-30 (newer, cleaner low-lying bañado & coastal elevation vs SRTM 2000)
    if (!preferSrtm) {
      const copItem = tileCenterToCopDemItem(z, x, y);
      if (copItem) {
        const copCtrl = new AbortController();
        const copTimer = setTimeout(() => copCtrl.abort(), 7000);
        try {
          const copUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.tif?collection=cop-dem-glo-30&item=${encodeURIComponent(
            copItem
          )}&assets=data`;
          const copResp = await fetch(copUrl, {signal: copCtrl.signal});
          if (copResp.ok) {
            const tiffBuf = Buffer.from(await copResp.arrayBuffer());
            const pngBuf = decodeCopDemTiffToTerrariumPng(tiffBuf);
            if (pngBuf) {
              if (terrariumTileCache.size >= TERRARIUM_MAX_TILES) {
                const oldestKey = terrariumTileCache.keys().next().value;
                if (oldestKey) terrariumTileCache.delete(oldestKey);
              }
              terrariumTileCache.set(key, {
                fetchedAt: Date.now(),
                buf: pngBuf,
                source: 'cop-dem-glo-30',
              });
              res.setHeader('Content-Type', 'image/png');
              res.setHeader('X-DEM-Source', 'cop-dem-glo-30');
              res.setHeader('Cache-Control', 'public, max-age=86400');
              res.send(pngBuf);
              return;
            }
          }
        } catch {
          // Fall through cleanly to AWS Terrarium fallback
        } finally {
          clearTimeout(copTimer);
        }
      }
    }

    // 2. Fallback: AWS Terrarium SRTM
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 10000);
    try {
      const upstream = await fetch(
        `https://s3.amazonaws.com/elevation-tiles-prod/terrarium/${z}/${x}/${y}.png`,
        {signal: ctrl.signal}
      );
      if (!upstream.ok) {
        res.status(upstream.status).send('Tile unavailable');
        return;
      }
      const arrayBuf = await upstream.arrayBuffer();
      const buf = Buffer.from(arrayBuf);
      if (terrariumTileCache.size >= TERRARIUM_MAX_TILES) {
        const oldestKey = terrariumTileCache.keys().next().value;
        if (oldestKey) terrariumTileCache.delete(oldestKey);
      }
      terrariumTileCache.set(key, {
        fetchedAt: Date.now(),
        buf,
        source: 'aws-terrarium-srtm',
      });
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('X-DEM-Source', 'aws-terrarium-srtm');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(buf);
    } catch {
      res.status(502).send('Upstream elevation tile error');
    } finally {
      clearTimeout(timer);
    }
  });

  // Sentinel-2 L2A & Sentinel-1 RTC STAC search + tile proxies (-12m baseline vs current)
  interface S2SceneItemServer {
    id: string;
    mgrsTile: string;
    datetime: string;
    cloud: number;
    bbox: [number, number, number, number];
  }

  interface S1SceneItemServer {
    id: string;
    orbitKey: string;
    orbitState: string;
    platform: string;
    datetime: string;
    bbox: [number, number, number, number];
  }

  interface JrcSceneItemServer {
    id: string;
    bbox: [number, number, number, number];
  }

  interface S2WaterScenesPayload {
    source: string;
    baselineMode: 'recent' | 'seasonal';
    baselineWindowLabel: string;
    baselineDate: string | null;
    baselineCloudPct: number | null;
    baselineItems: S2SceneItemServer[];
    novemberDate: string | null;
    novemberCloudPct: number | null;
    novemberItems: S2SceneItemServer[];
    currentDate: string | null;
    currentCloudPct: number | null;
    currentItems: S2SceneItemServer[];
    fallbackClearDate: string | null;
    fallbackClearCurItems: S2SceneItemServer[];
    s1BaselineDate: string | null;
    s1BaselineItems: S1SceneItemServer[];
    s1CurrentDate: string | null;
    s1CurrentItems: S1SceneItemServer[];
    jrcSource: string;
    jrcItems: JrcSceneItemServer[];
  }

  const s2ScenesCache = new Map<
    string,
    {fetchedAt: number; payload: S2WaterScenesPayload}
  >();
  const S2_SCENES_TTL_MS = 2 * 60 * 60 * 1000;

  const satTileCache = new Map<string, {fetchedAt: number; buf: Buffer}>();
  const SAT_MAX_TILES = 600;

  async function searchPcSentinel2Scenes(
    bbox: [number, number, number, number],
    datetimeRange: string,
    maxCloud: number,
    preferLatest: boolean
  ): Promise<S2SceneItemServer[]> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const resp = await fetch(
        'https://planetarycomputer.microsoft.com/api/stac/v1/search',
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: JSON.stringify({
            collections: ['sentinel-2-l2a'],
            bbox,
            datetime: datetimeRange,
            limit: 24,
            query: {'eo:cloud_cover': {lt: maxCloud}},
          }),
        }
      );
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        features?: Array<{
          id: string;
          bbox?: number[];
          properties?: {
            datetime?: string;
            'eo:cloud_cover'?: number;
            's2:mgrs_tile'?: string;
          };
        }>;
      };
      const items: S2SceneItemServer[] = (json.features ?? [])
        .filter((f) => Array.isArray(f.bbox) && f.bbox.length >= 4)
        .map((f) => {
          const mgrsMatch = f.id.match(/_T(\d{2}[A-Z]{3})_/);
          return {
            id: f.id,
            mgrsTile:
              f.properties?.['s2:mgrs_tile'] ?? mgrsMatch?.[1] ?? f.id.slice(0, 12),
            datetime: f.properties?.datetime ?? '',
            cloud: Number(f.properties?.['eo:cloud_cover'] ?? 100),
            bbox: [
              Number(f.bbox![0]),
              Number(f.bbox![1]),
              Number(f.bbox![2]),
              Number(f.bbox![3]),
            ],
          };
        });

      items.sort((a, b) => {
        if (preferLatest) {
          // Prioritize the newest satellite pass date first (e.g. Dec 16, 2026), then lowest cloud cover
          const aDate = a.datetime.slice(0, 10);
          const bDate = b.datetime.slice(0, 10);
          if (aDate !== bDate) return bDate.localeCompare(aDate);
          return a.cloud - b.cloud;
        }
        // Baseline: prefer clear scenes (<10%) and lowest cloud cover
        const aClear = a.cloud < 10 ? 0 : 1;
        const bClear = b.cloud < 10 ? 0 : 1;
        if (aClear !== bClear) return aClear - bClear;
        return a.cloud - b.cloud;
      });

      const byTile = new Map<string, S2SceneItemServer>();
      for (const item of items) {
        if (!byTile.has(item.mgrsTile)) {
          byTile.set(item.mgrsTile, item);
        }
        if (byTile.size >= 4) break;
      }
      return Array.from(byTile.values());
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchPcSentinel1RtcScenes(
    bbox: [number, number, number, number],
    datetimeRange: string,
    preferLatest: boolean
  ): Promise<S1SceneItemServer[]> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const resp = await fetch(
        'https://planetarycomputer.microsoft.com/api/stac/v1/search',
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: JSON.stringify({
            collections: ['sentinel-1-rtc'],
            bbox,
            datetime: datetimeRange,
            limit: 18,
          }),
        }
      );
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        features?: Array<{
          id: string;
          bbox?: number[];
          properties?: {
            datetime?: string;
            'sat:orbit_state'?: string;
            'sat:relative_orbit'?: number;
            platform?: string;
          };
        }>;
      };
      const items: S1SceneItemServer[] = (json.features ?? [])
        .filter((f) => Array.isArray(f.bbox) && f.bbox.length >= 4)
        .map((f) => ({
          id: f.id,
          orbitKey: `${f.properties?.['sat:orbit_state'] ?? 'unk'}-${f.properties?.['sat:relative_orbit'] ?? 0}`,
          orbitState: String(f.properties?.['sat:orbit_state'] ?? 'descending'),
          platform: String(f.properties?.platform ?? 'sentinel-1'),
          datetime: f.properties?.datetime ?? '',
          bbox: [
            Number(f.bbox![0]),
            Number(f.bbox![1]),
            Number(f.bbox![2]),
            Number(f.bbox![3]),
          ],
        }));

      items.sort((a, b) =>
        preferLatest
          ? b.datetime.localeCompare(a.datetime)
          : a.datetime.localeCompare(b.datetime)
      );

      const byOrbit = new Map<string, S1SceneItemServer>();
      for (const item of items) {
        if (!byOrbit.has(item.orbitKey)) {
          byOrbit.set(item.orbitKey, item);
        }
        if (byOrbit.size >= 4) break;
      }
      return Array.from(byOrbit.values());
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  async function searchPcJrcGswItems(
    bbox: [number, number, number, number]
  ): Promise<JrcSceneItemServer[]> {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 14000);
    try {
      const resp = await fetch(
        'https://planetarycomputer.microsoft.com/api/stac/v1/search',
        {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/json',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: JSON.stringify({
            collections: ['jrc-gsw'],
            bbox,
            limit: 4,
          }),
        }
      );
      if (!resp.ok) return [];
      const json = (await resp.json()) as {
        features?: Array<{
          id: string;
          bbox?: number[];
        }>;
      };
      return (json.features ?? [])
        .filter((f) => Array.isArray(f.bbox) && f.bbox.length >= 4)
        .map((f) => ({
          id: f.id,
          bbox: [
            Number(f.bbox![0]),
            Number(f.bbox![1]),
            Number(f.bbox![2]),
            Number(f.bbox![3]),
          ],
        }));
    } catch {
      return [];
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/geo/s2-scenes', async (req, res) => {
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({error: 'Coordenadas fuera de Paraguay'});
      return;
    }

    const lat = Number(latRaw.toFixed(2));
    const lon = Number(lonRaw.toFixed(2));
    const baselineMode: 'recent' | 'seasonal' =
      req.query.baseline === 'seasonal' ? 'seasonal' : 'recent';
    const cacheKey = `v7:${baselineMode}:${lat},${lon}`;
    const now = Date.now();
    const hit = s2ScenesCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < S2_SCENES_TTL_MS) {
      res.json(hit.payload);
      return;
    }

    const bbox: [number, number, number, number] = [
      lon - 0.12,
      lat - 0.12,
      lon + 0.12,
      lat + 0.12,
    ];

    const nowDate = new Date();
    const base12mStart = new Date(nowDate);
    base12mStart.setUTCMonth(base12mStart.getUTCMonth() - 12);
    const base14mStart = new Date(nowDate);
    base14mStart.setUTCMonth(base14mStart.getUTCMonth() - 14);
    const seasonalStart = new Date(nowDate);
    seasonalStart.setUTCMonth(seasonalStart.getUTCMonth() - 10);
    const seasonalEnd = new Date(nowDate);
    seasonalEnd.setUTCMonth(seasonalEnd.getUTCMonth() - 4);
    const minus50d = new Date(now - 50 * 24 * 60 * 60 * 1000);
    const minus12d = new Date(now - 12 * 24 * 60 * 60 * 1000);
    const minus35d = new Date(now - 35 * 24 * 60 * 60 * 1000);
    const minus4d = new Date(now - 4 * 24 * 60 * 60 * 1000);
    const minus45d = new Date(now - 45 * 24 * 60 * 60 * 1000);
    const curStart = new Date(now - 25 * 24 * 60 * 60 * 1000);

    const s2BasePreferredRange =
      baselineMode === 'seasonal'
        ? `${seasonalStart.toISOString()}/${seasonalEnd.toISOString()}`
        : `${minus50d.toISOString()}/${minus12d.toISOString()}`;
    const s2CurRange = `${curStart.toISOString()}/${nowDate.toISOString()}`;
    const s1PreEventRange =
      baselineMode === 'seasonal'
        ? `${seasonalStart.toISOString()}/${seasonalEnd.toISOString()}`
        : `${minus35d.toISOString()}/${minus4d.toISOString()}`;
    const s1CurRange = `${curStart.toISOString()}/${nowDate.toISOString()}`;

    let [baseItems, curItems, fallbackClearCurItems, s1CurItems, s1BaseItems, jrcItems] =
      await Promise.all([
        searchPcSentinel2Scenes(
          bbox,
          s2BasePreferredRange,
          baselineMode === 'seasonal' ? 15 : 22,
          false
        ),
        searchPcSentinel2Scenes(bbox, s2CurRange, 48, true),
        searchPcSentinel2Scenes(bbox, s2CurRange, 15, true),
        searchPcSentinel1RtcScenes(bbox, s1CurRange, true),
        searchPcSentinel1RtcScenes(bbox, s1PreEventRange, baselineMode !== 'seasonal'),
        searchPcJrcGswItems(bbox),
      ]);

    const s1CurDateStr = s1CurItems[0]?.datetime?.slice(0, 10) ?? '';
    s1BaseItems = s1BaseItems.filter(
      (item) => !s1CurDateStr || item.datetime.slice(0, 10) !== s1CurDateStr
    );

    // Fallbacks within the rolling baseline window and wider current window
    const fallbackFetches: Array<Promise<void>> = [];
    if (baseItems.length === 0) {
      const fallbackBaseRange =
        baselineMode === 'seasonal'
          ? `${base14mStart.toISOString()}/${minus50d.toISOString()}`
          : `${base12mStart.toISOString()}/${minus50d.toISOString()}`;
      fallbackFetches.push(
        searchPcSentinel2Scenes(bbox, fallbackBaseRange, 35, false).then((items) => {
          baseItems = items;
        })
      );
    }
    if (curItems.length === 0) {
      const widerCurRange = `${minus45d.toISOString()}/${nowDate.toISOString()}`;
      fallbackFetches.push(
        searchPcSentinel2Scenes(bbox, widerCurRange, 55, true).then((items) => {
          curItems = items;
        })
      );
    }
    if (s1CurItems.length === 0) {
      const widerCurS1Range = `${minus45d.toISOString()}/${nowDate.toISOString()}`;
      fallbackFetches.push(
        searchPcSentinel1RtcScenes(bbox, widerCurS1Range, true).then((items) => {
          s1CurItems = items;
        })
      );
    }
    if (s1BaseItems.length === 0) {
      const full12mS1Range = `${base14mStart.toISOString()}/${minus35d.toISOString()}`;
      fallbackFetches.push(
        searchPcSentinel1RtcScenes(bbox, full12mS1Range, baselineMode !== 'seasonal').then(
          (items) => {
            s1BaseItems = items.filter(
              (item) => !s1CurDateStr || item.datetime.slice(0, 10) !== s1CurDateStr
            );
          }
        )
      );
    }
    if (fallbackFetches.length > 0) {
      await Promise.all(fallbackFetches);
    }

    // Promote clear recent Sentinel-2 scene (<=15% cloud within 10 days) when the latest pass has >20% clouds
    // so cloud shadows (e.g. SCL=3 over Banco San Miguel N) do not cut off valid open floodwater.
    const promotedCurItems = curItems.map((cur) => {
      if (cur.cloud <= 20) return cur;
      const curMs = Date.parse(cur.datetime);
      const clearMatch = fallbackClearCurItems.find((fb) => {
        if (fb.mgrsTile !== cur.mgrsTile || fb.id === cur.id || fb.cloud > 15) {
          return false;
        }
        const diffDays = Math.abs(curMs - Date.parse(fb.datetime)) / 86400000;
        return Number.isFinite(diffDays) && diffDays <= 10;
      });
      return clearMatch ?? cur;
    });
    const demotedCloudyLatest = curItems.filter(
      (cur) => !promotedCurItems.some((p) => p.id === cur.id)
    );
    curItems = promotedCurItems;
    if (demotedCloudyLatest.length > 0) {
      const mergedFb = [...fallbackClearCurItems, ...demotedCloudyLatest];
      const seenFb = new Set<string>();
      fallbackClearCurItems = mergedFb.filter((it) => {
        if (seenFb.has(it.id) || curItems.some((c) => c.id === it.id)) return false;
        seenFb.add(it.id);
        return true;
      });
    }

    const baseDate = baseItems[0]?.datetime ? baseItems[0].datetime.slice(0, 10) : null;
    const baseCloud =
      baseItems[0] !== undefined ? Number(baseItems[0].cloud.toFixed(1)) : null;

    const latestCurDate = curItems[0]?.datetime ? curItems[0].datetime.slice(0, 10) : null;
    const distinctFallbackItem =
      fallbackClearCurItems.find(
        (i) => i.datetime.slice(0, 10) !== latestCurDate
      ) ?? fallbackClearCurItems[0];
    const fallbackClearDate = distinctFallbackItem?.datetime
      ? distinctFallbackItem.datetime.slice(0, 10)
      : null;

    const payload: S2WaterScenesPayload = {
      source:
        'Copernicus Sentinel-2 L2A (MNDWI/AWEIsh/NDWI + QA SCL), Sentinel-1 RTC (VV/VH · SDWI log) & JRC GSW (1984–2021)',
      baselineMode,
      baselineWindowLabel:
        baselineMode === 'seasonal'
          ? 'Estacional seca (-10 a -4 meses) + JRC permanente'
          : 'Pre-crecida reciente (~12–50 d) + JRC permanente',
      baselineDate: baseDate,
      baselineCloudPct: baseCloud,
      baselineItems: baseItems,
      novemberDate: baseDate,
      novemberCloudPct: baseCloud,
      novemberItems: baseItems,
      currentDate: latestCurDate,
      currentCloudPct:
        curItems[0] !== undefined ? Number(curItems[0].cloud.toFixed(1)) : null,
      currentItems: curItems,
      fallbackClearDate,
      fallbackClearCurItems,
      s1BaselineDate: s1BaseItems[0]?.datetime
        ? s1BaseItems[0].datetime.slice(0, 10)
        : null,
      s1BaselineItems: s1BaseItems,
      s1CurrentDate: s1CurItems[0]?.datetime
        ? s1CurItems[0].datetime.slice(0, 10)
        : null,
      s1CurrentItems: s1CurItems,
      jrcSource: 'JRC Global Surface Water (1984–2021)',
      jrcItems,
    };

    s2ScenesCache.set(cacheKey, {fetchedAt: now, payload});
    res.json(payload);
  });

  async function proxyPlanetaryTile(
    cachePrefix: string,
    upstreamUrl: string,
    res: express.Response
  ) {
    const hit = satTileCache.get(cachePrefix);
    if (hit) {
      res.setHeader('Content-Type', 'image/png');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.send(hit.buf);
      return;
    }

    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 14000);
      try {
        const upstream = await fetch(upstreamUrl, {
          signal: ctrl.signal,
          headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
        });
        if (!upstream.ok) {
          if (upstream.status >= 500 && attempt === 0) {
            await new Promise((r) => setTimeout(r, 350));
            continue;
          }
          res.status(upstream.status).send('Satellite tile unavailable');
          return;
        }
        const buf = Buffer.from(await upstream.arrayBuffer());
        if (satTileCache.size >= SAT_MAX_TILES) {
          const oldestKey = satTileCache.keys().next().value;
          if (oldestKey) satTileCache.delete(oldestKey);
        }
        satTileCache.set(cachePrefix, {fetchedAt: Date.now(), buf});
        res.setHeader('Content-Type', 'image/png');
        res.setHeader('Cache-Control', 'public, max-age=86400');
        res.send(buf);
        return;
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 350));
          continue;
        }
        res.status(502).send('Upstream satellite tile error');
        return;
      } finally {
        clearTimeout(timer);
      }
    }
  }

  function validateTileParams(
    req: express.Request
  ): {z: number; x: number; y: number; item: string} | null {
    const z = Number.parseInt(req.params.z, 10);
    const x = Number.parseInt(req.params.x, 10);
    const y = Number.parseInt(req.params.y, 10);
    const item = typeof req.query.item === 'string' ? req.query.item.trim() : '';
    if (
      !Number.isInteger(z) ||
      !Number.isInteger(x) ||
      !Number.isInteger(y) ||
      z < 6 ||
      z > 15 ||
      x < 0 ||
      y < 0 ||
      x >= 1 << z ||
      y >= 1 << z ||
      !/^[A-Za-z0-9_.-]{10,120}$/.test(item)
    ) {
      return null;
    }
    return {z, x, y, item};
  }

  app.get('/api/geo/s2-scl/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-2 SCL tile request');
      return;
    }
    const {z, x, y, item} = params;
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-2-l2a&item=${encodeURIComponent(
      item
    )}&assets=SCL&rescale=0,255`;
    await proxyPlanetaryTile(`scl:${item}:${z}/${x}/${y}`, upstreamUrl, res);
  });

  function isS2Pb04Plus(itemId: string): boolean {
    const m = itemId.match(/_(20\d{2})(\d{2})(\d{2})T/);
    if (!m) return true;
    return `${m[1]}${m[2]}${m[3]}` >= '20220125';
  }

  app.get('/api/geo/s2-mndwi/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-2 MNDWI tile request');
      return;
    }
    const {z, x, y, item} = params;
    const pb04 = isS2Pb04Plus(item);
    // Sentinel-2 L2A PB04+ (since 2022-01-25) adds +1000 DN radiometric offset (offset=-0.1, scale=0.0001).
    const expr = pb04
      ? '(maximum(B03-1000,0)-maximum(B11-1000,0))/maximum(maximum(B03-1000,0)+maximum(B11-1000,0),1)'
      : '(B03-B11)/(B03+B11)';
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-2-l2a&item=${encodeURIComponent(
      item
    )}&expression=${encodeURIComponent(expr)}&asset_as_band=true&rescale=-1,1`;
    await proxyPlanetaryTile(
      `${pb04 ? 'mndwi-pb04' : 'mndwi-pre04'}:${item}:${z}/${x}/${y}`,
      upstreamUrl,
      res
    );
  });

  app.get('/api/geo/s2-aweish/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-2 AWEIsh tile request');
      return;
    }
    const {z, x, y, item} = params;
    const pb04 = isS2Pb04Plus(item);
    // Feyisa et al. (2014) AWEIsh with conditional Sentinel-2 L2A PB04+ radiometric offset (-1000 DN)
    const expr = pb04
      ? '((B02-1000)+2.5*(B03-1000)-1.5*((B08-1000)+(B11-1000))-0.25*(B12-1000))/10000'
      : '(B02+2.5*B03-1.5*(B08+B11)-0.25*B12)/10000';
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-2-l2a&item=${encodeURIComponent(
      item
    )}&expression=${encodeURIComponent(expr)}&asset_as_band=true&rescale=-1.5,1.0`;
    await proxyPlanetaryTile(
      `${pb04 ? 'aweish-pb04' : 'aweish-pre04'}:${item}:${z}/${x}/${y}`,
      upstreamUrl,
      res
    );
  });

  app.get('/api/geo/s2-ndwi/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-2 NDWI tile request');
      return;
    }
    const {z, x, y, item} = params;
    const pb04 = isS2Pb04Plus(item);
    // Sentinel-2 L2A PB04+ radiometric offset (-1000 DN) for true surface reflectance NDWI
    const expr = pb04
      ? '(maximum(B03-1000,0)-maximum(B08-1000,0))/maximum(maximum(B03-1000,0)+maximum(B08-1000,0),1)'
      : '(B03-B08)/(B03+B08)';
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-2-l2a&item=${encodeURIComponent(
      item
    )}&expression=${encodeURIComponent(expr)}&asset_as_band=true&rescale=-1,1`;
    await proxyPlanetaryTile(
      `${pb04 ? 'ndwi-pb04' : 'ndwi-pre04'}:${item}:${z}/${x}/${y}`,
      upstreamUrl,
      res
    );
  });

  app.get('/api/geo/s2-visual/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-2 Visual tile request');
      return;
    }
    const {z, x, y, item} = params;
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-2-l2a&item=${encodeURIComponent(
      item
    )}&assets=visual`;
    await proxyPlanetaryTile(`s2vis:${item}:${z}/${x}/${y}`, upstreamUrl, res);
  });

  app.get('/api/geo/s1-vv/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-1 VV tile request');
      return;
    }
    const {z, x, y, item} = params;
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-1-rtc&item=${encodeURIComponent(
      item
    )}&assets=vv&rescale=0,0.08`;
    await proxyPlanetaryTile(`s1vv:${item}:${z}/${x}/${y}`, upstreamUrl, res);
  });

  app.get('/api/geo/s1-vh/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid Sentinel-1 VH tile request');
      return;
    }
    const {z, x, y, item} = params;
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=sentinel-1-rtc&item=${encodeURIComponent(
      item
    )}&assets=vh&rescale=0,0.03`;
    await proxyPlanetaryTile(`s1vh:${item}:${z}/${x}/${y}`, upstreamUrl, res);
  });

  app.get('/api/geo/jrc-occurrence/:z/:x/:y.png', async (req, res) => {
    const params = validateTileParams(req);
    if (!params) {
      res.status(400).send('Invalid JRC GSW occurrence tile request');
      return;
    }
    const {z, x, y, item} = params;
    const upstreamUrl = `https://planetarycomputer.microsoft.com/api/data/v1/item/tiles/WebMercatorQuad/${z}/${x}/${y}.png?collection=jrc-gsw&item=${encodeURIComponent(
      item
    )}&assets=occurrence&rescale=0,100`;
    await proxyPlanetaryTile(`jrcocc:${item}:${z}/${x}/${y}`, upstreamUrl, res);
  });

  // Real building footprints from Humanitarian Data Exchange (HOT OSM PRY 2026-12-02 PMTiles)
  // Source STAC Collection: hotosm_pry_buildings (Geofabrik PRY 2026-12-02)
  interface RealBuildingFootprint {
    id: string;
    centerLat: number;
    centerLon: number;
    areaM2: number;
    unitsEstimated: number;
    vertices: Array<{lat: number; lon: number}>;
  }

  interface BuildingsCacheEntry {
    fetchedAt: number;
    source: string;
    datasetDate: string;
    buildings: RealBuildingFootprint[];
  }

  const HDX_BUILDINGS_STAC_ITEM_URL =
    'https://production-raw-data-api.s3.amazonaws.com/ISO3/PRY/buildings/hotosm_pry_buildings_osm_item.json';
  const HDX_BUILDINGS_DEFAULT_PMTILES_URL =
    'https://production-raw-data-api.s3.amazonaws.com/ISO3/PRY/buildings/hotosm_pry_buildings_osm.pmtiles';
  const HDX_BUILDINGS_PAGE_URL =
    'https://data.humdata.org/dataset/hotosm_pry_buildings';

  const buildingsCache = new Map<string, BuildingsCacheEntry>();
  const hdxTileFeatureCache = new Map<
    string,
    {fetchedAt: number; buildings: RealBuildingFootprint[]}
  >();
  const BUILDINGS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
  const OVERPASS_ENDPOINTS = [
    'https://overpass.openstreetmap.fr/api/interpreter',
    'https://maps.mail.ru/osm/tools/overpass/api/interpreter',
    'https://overpass-api.de/api/interpreter',
  ];

  let cachedHdxPmtilesInfo: {
    fetchedAt: number;
    pmtilesUrl: string;
    datasetDate: string;
    pmtiles: PMTiles;
    maxZoom: number;
  } | null = null;

  async function getHdxBuildingsPmtiles() {
    const now = Date.now();
    if (
      cachedHdxPmtilesInfo &&
      now - cachedHdxPmtilesInfo.fetchedAt < 24 * 60 * 60 * 1000
    ) {
      return cachedHdxPmtilesInfo;
    }

    let pmtilesUrl = HDX_BUILDINGS_DEFAULT_PMTILES_URL;
    let datasetDate = '2026-12-02';

    try {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 5000);
      try {
        const stacResp = await fetch(HDX_BUILDINGS_STAC_ITEM_URL, {
          signal: ctrl.signal,
          headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
        });
        if (stacResp.ok) {
          const stacItem = (await stacResp.json()) as {
            properties?: {datetime?: string};
            assets?: {pmtiles?: {href?: string}};
          };
          if (stacItem.assets?.pmtiles?.href) {
            pmtilesUrl = stacItem.assets.pmtiles.href;
          }
          if (stacItem.properties?.datetime) {
            datasetDate = stacItem.properties.datetime.slice(0, 10);
          }
        }
      } finally {
        clearTimeout(timer);
      }
    } catch {
      // Fall back silently to canonical HDX S3 PMTiles URL
    }

    const pmtiles = new PMTiles(pmtilesUrl);
    const header = await pmtiles.getHeader();
    const maxZoom = Math.min(14, Math.max(12, header.maxZoom || 14));

    cachedHdxPmtilesInfo = {
      fetchedAt: now,
      pmtilesUrl,
      datasetDate,
      pmtiles,
      maxZoom,
    };
    return cachedHdxPmtilesInfo;
  }

  function lonToTileX(lon: number, zoom: number): number {
    return Math.floor(((lon + 180) / 360) * (1 << zoom));
  }

  function latToTileY(lat: number, zoom: number): number {
    const rad = (lat * Math.PI) / 180;
    return Math.floor(
      ((1 - Math.log(Math.tan(rad) + 1 / Math.cos(rad)) / Math.PI) / 2) *
        (1 << zoom)
    );
  }

  function computeFootprintMetrics(
    geom: Array<{lat: number; lon: number}>
  ): {centerLat: number; centerLon: number; areaM2: number} {
    const n = geom.length;
    if (n < 3) return {centerLat: 0, centerLon: 0, areaM2: 0};
    let sumLat = 0;
    let sumLon = 0;
    for (const pt of geom) {
      sumLat += pt.lat;
      sumLon += pt.lon;
    }
    const centerLat = sumLat / n;
    const centerLon = sumLon / n;

    let shoelace = 0;
    for (let i = 0; i < n; i++) {
      const a = geom[i];
      const b = geom[(i + 1) % n];
      const ax = (a.lon - centerLon) * 100620;
      const ay = (a.lat - centerLat) * 110780;
      const bx = (b.lon - centerLon) * 100620;
      const by = (b.lat - centerLat) * 110780;
      shoelace += ax * by - bx * ay;
    }
    const areaM2 = Math.round(Math.abs(shoelace) / 2);
    return {centerLat, centerLon, areaM2};
  }

  async function fetchHdxPmtilesBuildings(
    qSouth: number,
    qWest: number,
    qNorth: number,
    qEast: number,
    limit = 1500,
    minAreaM2 = 14
  ): Promise<{source: string; datasetDate: string; buildings: RealBuildingFootprint[]}> {
    const info = await getHdxBuildingsPmtiles();
    const z = info.maxZoom;
    const n = 1 << z;
    const minX = lonToTileX(qWest, z);
    const maxX = lonToTileX(qEast, z);
    const minY = latToTileY(qNorth, z);
    const maxY = latToTileY(qSouth, z);

    const midLat = (qSouth + qNorth) / 2;
    const midLon = (qWest + qEast) / 2;
    const centerTx = ((midLon + 180) / 360) * n;
    const centerRad = (midLat * Math.PI) / 180;
    const centerTy =
      ((1 -
        Math.log(Math.tan(centerRad) + 1 / Math.cos(centerRad)) / Math.PI) /
        2) *
      n;

    const tileCoords: Array<{x: number; y: number; dist: number}> = [];
    for (let x = minX; x <= maxX; x++) {
      for (let y = minY; y <= maxY; y++) {
        tileCoords.push({
          x,
          y,
          dist: Math.hypot(x + 0.5 - centerTx, y + 0.5 - centerTy),
        });
      }
    }
    tileCoords.sort((a, b) => a.dist - b.dist);

    // Precompute exact fractional tile bounds so out-of-viewport features are skipped before any trig math
    const fracWest = ((qWest + 180) / 360) * n;
    const fracEast = ((qEast + 180) / 360) * n;
    const northRad = (qNorth * Math.PI) / 180;
    const southRad = (qSouth * Math.PI) / 180;
    const fracNorth =
      ((1 -
        Math.log(Math.tan(northRad) + 1 / Math.cos(northRad)) / Math.PI) /
        2) *
      n;
    const fracSouth =
      ((1 -
        Math.log(Math.tan(southRad) + 1 / Math.cos(southRad)) / Math.PI) /
        2) *
      n;

    const now = Date.now();
    const tileLists = await Promise.all(
      tileCoords.slice(0, 4).map(async ({x, y}) => {
        const tileKey = `${info.datasetDate}:${z}/${x}/${y}`;
        let rawBuildings: RealBuildingFootprint[] | undefined =
          hdxTileFeatureCache.get(tileKey)?.buildings;

        if (
          !rawBuildings ||
          now - (hdxTileFeatureCache.get(tileKey)?.fetchedAt ?? 0) >=
            BUILDINGS_CACHE_TTL_MS
        ) {
          const tileRes = await info.pmtiles.getZxy(z, x, y);
          if (!tileRes?.data) {
            hdxTileFeatureCache.set(tileKey, {fetchedAt: now, buildings: []});
            return [];
          }

          let buf: Uint8Array = new Uint8Array(tileRes.data);
          if (buf.length >= 2 && buf[0] === 0x1f && buf[1] === 0x8b) {
            buf = zlib.gunzipSync(buf);
          }

          const vt = new VectorTile(
            new PbfReader(buf) as unknown as ConstructorParameters<
              typeof VectorTile
            >[0]
          );
          const layer = vt.layers.buildings ?? Object.values(vt.layers)[0];
          if (!layer) {
            hdxTileFeatureCache.set(tileKey, {fetchedAt: now, buildings: []});
            return [];
          }

          const extent = layer.extent || 4096;
          const tileBuildings: RealBuildingFootprint[] = [];

          for (let i = 0; i < layer.length; i++) {
            const feat = layer.feature(i);
            if (feat.type !== 3) continue; // Polygon only

            const rings = feat.loadGeometry();
            const outerRing = rings?.[0];
            if (!outerRing || outerRing.length < 3) continue;

            const openLen =
              outerRing.length > 3 &&
              outerRing[0].x === outerRing[outerRing.length - 1].x &&
              outerRing[0].y === outerRing[outerRing.length - 1].y
                ? outerRing.length - 1
                : outerRing.length;
            if (openLen < 3) continue;

            // Cap ring complexity to <= 8 vertices for fast Canvas rendering & small JSON
            const step = openLen > 8 ? Math.ceil(openLen / 8) : 1;
            const vertices: Array<{lat: number; lon: number}> = [];
            for (let k = 0; k < openLen; k += step) {
              const pt = outerRing[k];
              const lon = ((x + pt.x / extent) / n) * 360 - 180;
              const yNorm = 1 - 2 * ((y + pt.y / extent) / n);
              const lat =
                (Math.atan(Math.sinh(Math.PI * yNorm)) * 180) / Math.PI;
              vertices.push({
                lat: Number(lat.toFixed(5)),
                lon: Number(lon.toFixed(5)),
              });
            }
            if (vertices.length < 3) continue;

            const {centerLat, centerLon, areaM2} =
              computeFootprintMetrics(vertices);
            if (areaM2 < 10) continue;

            const props = feat.properties ?? {};
            const rawId =
              typeof props.id === 'string' && props.id.trim().length > 0
                ? props.id.trim()
                : `${z}-${x}-${y}-${i}`;
            const rawLevels = Number.parseInt(
              String(props.building_levels ?? '1'),
              10
            );
            const levels = Number.isFinite(rawLevels)
              ? Math.max(1, Math.min(8, rawLevels))
              : 1;

            tileBuildings.push({
              id: `hdx-${rawId}`,
              centerLat: Number(centerLat.toFixed(5)),
              centerLon: Number(centerLon.toFixed(5)),
              areaM2,
              unitsEstimated: Math.max(1, Math.round((areaM2 * levels) / 115)),
              vertices,
            });
          }

          if (hdxTileFeatureCache.size >= 120) {
            const oldest = hdxTileFeatureCache.keys().next().value;
            if (oldest) hdxTileFeatureCache.delete(oldest);
          }
          hdxTileFeatureCache.set(tileKey, {
            fetchedAt: now,
            buildings: tileBuildings,
          });
          rawBuildings = tileBuildings;
        }

        // Fast viewport filter on cached tile features
        const minPxX = (fracWest - x) * 4096;
        const maxPxX = (fracEast - x) * 4096;
        const minPxY = (fracNorth - y) * 4096;
        const maxPxY = (fracSouth - y) * 4096;
        void minPxX;
        void maxPxX;
        void minPxY;
        void maxPxY;

        return rawBuildings.filter(
          (b) =>
            b.areaM2 >= minAreaM2 &&
            b.centerLat >= qSouth &&
            b.centerLat <= qNorth &&
            b.centerLon >= qWest &&
            b.centerLon <= qEast
        );
      })
    );

    const dedup = new Map<string, RealBuildingFootprint>();
    for (const list of tileLists) {
      for (const b of list) {
        if (!dedup.has(b.id)) {
          dedup.set(b.id, b);
        }
      }
    }

    let buildings = Array.from(dedup.values());
    const safeLimit = Math.max(200, Math.min(3000, Math.round(limit)));
    if (buildings.length > safeLimit) {
      buildings = buildings
        .sort(
          (a, b) =>
            Math.hypot(a.centerLat - midLat, a.centerLon - midLon) -
            Math.hypot(b.centerLat - midLat, b.centerLon - midLon)
        )
        .slice(0, safeLimit);
    }

    return {
      source: `Humanitarian Data Exchange (HOT OSM · PRY ${info.datasetDate})`,
      datasetDate: info.datasetDate,
      buildings,
    };
  }

  app.get('/api/geo/buildings', async (req, res) => {
    const south = Number(req.query.south);
    const west = Number(req.query.west);
    const north = Number(req.query.north);
    const east = Number(req.query.east);
    const rawLimit = Number(req.query.limit);
    const limit = Number.isFinite(rawLimit)
      ? Math.max(200, Math.min(3000, Math.round(rawLimit)))
      : 1500;

    if (
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      south >= north ||
      west >= east ||
      south < -28.5 ||
      north > -18.5 ||
      west < -63.5 ||
      east > -53.5
    ) {
      res.status(400).json({error: 'Bounding box inválido para Paraguay'});
      return;
    }

    // Clamp query window around box center to max ~0.06° (~6.6 km) for crisp dynamic response
    const midLat = (south + north) / 2;
    const midLon = (west + east) / 2;
    const halfLat = Math.min(0.03, (north - south) / 2);
    const halfLon = Math.min(0.03, (east - west) / 2);
    const qSouth = Number((midLat - halfLat).toFixed(3));
    const qNorth = Number((midLat + halfLat).toFixed(3));
    const qWest = Number((midLon - halfLon).toFixed(3));
    const qEast = Number((midLon + halfLon).toFixed(3));
    const minAreaM2 = halfLat > 0.024 ? 18 : 10;

    const cacheKey = `hdx:${qSouth},${qWest},${qNorth},${qEast}:L${limit}`;
    const now = Date.now();
    const hit = buildingsCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < BUILDINGS_CACHE_TTL_MS) {
      res.json({
        source: hit.source,
        datasetId: 'hotosm_pry_buildings',
        datasetDate: hit.datasetDate,
        hdxUrl: HDX_BUILDINGS_PAGE_URL,
        bbox: [qWest, qSouth, qEast, qNorth],
        count: hit.buildings.length,
        buildings: hit.buildings,
        cached: true,
      });
      return;
    }

    // Primary: Humanitarian Data Exchange (hotosm_pry_buildings PMTiles 2026-12-02)
    try {
      const hdxResult = await fetchHdxPmtilesBuildings(
        qSouth,
        qWest,
        qNorth,
        qEast,
        limit,
        minAreaM2
      );
      if (buildingsCache.size >= 100) {
        const oldest = buildingsCache.keys().next().value;
        if (oldest) buildingsCache.delete(oldest);
      }
      buildingsCache.set(cacheKey, {
        fetchedAt: now,
        source: hdxResult.source,
        datasetDate: hdxResult.datasetDate,
        buildings: hdxResult.buildings,
      });

      res.json({
        source: hdxResult.source,
        datasetId: 'hotosm_pry_buildings',
        datasetDate: hdxResult.datasetDate,
        hdxUrl: HDX_BUILDINGS_PAGE_URL,
        bbox: [qWest, qSouth, qEast, qNorth],
        count: hdxResult.buildings.length,
        buildings: hdxResult.buildings,
        cached: false,
      });
      return;
    } catch (err) {
      console.warn(
        'HDX PMTiles buildings fallback to Overpass:',
        err instanceof Error ? err.message : err
      );
    }

    const query = `[out:json][timeout:14];way["building"](${qSouth},${qWest},${qNorth},${qEast});out 2000 geom;`;
    let parsedElements: Array<{
      id: number;
      geometry?: Array<{lat: number; lon: number}>;
    }> | null = null;
    let lastError = 'No se pudo consultar huellas edificadas';

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16000);
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: new URLSearchParams({data: query}).toString(),
        });
        if (!resp.ok) {
          lastError = `Overpass HTTP ${resp.status}`;
          continue;
        }
        const json = (await resp.json()) as {
          elements?: Array<{
            id: number;
            geometry?: Array<{lat: number; lon: number}>;
          }>;
        };
        if (Array.isArray(json.elements)) {
          parsedElements = json.elements;
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Timeout de red';
      } finally {
        clearTimeout(timer);
      }
    }

    if (!parsedElements) {
      res.status(502).json({error: lastError});
      return;
    }

    const buildings: RealBuildingFootprint[] = [];
    for (const el of parsedElements) {
      const rawGeom = el.geometry;
      if (!rawGeom || rawGeom.length < 3) continue;
      // Simplify slightly if a huge building has many vertices
      const vertices =
        rawGeom.length > 14
          ? rawGeom.filter((_, idx) => idx % 2 === 0 || idx === rawGeom.length - 1)
          : rawGeom;
      const {centerLat, centerLon, areaM2} = computeFootprintMetrics(vertices);
      if (areaM2 < 12) continue;
      buildings.push({
        id: `osm-bldg-${el.id}`,
        centerLat: Number(centerLat.toFixed(6)),
        centerLon: Number(centerLon.toFixed(6)),
        areaM2,
        unitsEstimated: Math.max(1, Math.round(areaM2 / 115)),
        vertices: vertices.map((v) => ({
          lat: Number(v.lat.toFixed(6)),
          lon: Number(v.lon.toFixed(6)),
        })),
      });
    }

    if (buildingsCache.size >= 80) {
      const oldest = buildingsCache.keys().next().value;
      if (oldest) buildingsCache.delete(oldest);
    }
    const fallbackSource = 'OpenStreetMap (Overpass) · Huellas Edificadas Reales';
    buildingsCache.set(cacheKey, {
      fetchedAt: now,
      source: fallbackSource,
      datasetDate: 'live',
      buildings,
    });

    res.json({
      source: fallbackSource,
      datasetId: 'osm-overpass',
      datasetDate: 'live',
      hdxUrl: HDX_BUILDINGS_PAGE_URL,
      bbox: [qWest, qSouth, qEast, qNorth],
      count: buildings.length,
      buildings,
      cached: false,
    });
  });

  // --- Geospatial Helpers for Waterways, Crossings & Rainfall ---
  function haversineKm(
    lat1: number,
    lon1: number,
    lat2: number,
    lon2: number
  ): number {
    const toRad = (deg: number) => (deg * Math.PI) / 180;
    const dLat = toRad(lat2 - lat1);
    const dLon = toRad(lon2 - lon1);
    const a =
      Math.sin(dLat / 2) ** 2 +
      Math.cos(toRad(lat1)) * Math.cos(toRad(lat2)) * Math.sin(dLon / 2) ** 2;
    return 6371 * 2 * Math.atan2(Math.sqrt(a), Math.sqrt(1 - a));
  }

  function pointToSegmentKm(
    pLat: number,
    pLon: number,
    aLat: number,
    aLon: number,
    bLat: number,
    bLon: number
  ): number {
    const kx = 100.62;
    const ky = 110.78;
    const px = pLon * kx;
    const py = pLat * ky;
    const ax = aLon * kx;
    const ay = aLat * ky;
    const bx = bLon * kx;
    const by = bLat * ky;
    const abx = bx - ax;
    const aby = by - ay;
    const lenSq = abx * abx + aby * aby;
    const t =
      lenSq > 0
        ? Math.max(0, Math.min(1, ((px - ax) * abx + (py - ay) * aby) / lenSq))
        : 0;
    const cx = ax + t * abx;
    const cy = ay + t * aby;
    return Math.hypot(px - cx, py - cy);
  }

  type WaterwayCategory = 'rio' | 'arroyo' | 'riachuelo';

  interface WaterwayFeature {
    id: string;
    name: string;
    category: WaterwayCategory;
    rawType: string;
    lengthKm: number;
    midLat: number;
    midLon: number;
    vertices: Array<{lat: number; lon: number}>;
  }

  interface CrossingSeed {
    id: string;
    kind: 'puente-vial' | 'confluencia';
    title: string;
    waterwayName: string;
    waterwayCategory: WaterwayCategory;
    roadName: string | null;
    highwayClass: string | null;
    lat: number;
    lon: number;
  }

  interface WaterwaysPayload {
    source: string;
    bbox: [number, number, number, number];
    counts: {
      rios: number;
      arroyos: number;
      riachuelos: number;
      crucesViales: number;
      confluencias: number;
      totalCauces: number;
      totalSemillas: number;
    };
    waterways: WaterwayFeature[];
    crossings: CrossingSeed[];
    cached: boolean;
  }

  const waterwaysCache = new Map<
    string,
    {fetchedAt: number; payload: WaterwaysPayload}
  >();
  const WATERWAYS_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

  function classifyWaterway(rawType: string, name: string): WaterwayCategory {
    if (rawType === 'river') return 'rio';
    if (
      rawType === 'canal' ||
      rawType === 'drain' ||
      /riachuelo|zanja|brazo|cuneta|desag[uü]e/i.test(name)
    ) {
      return 'riachuelo';
    }
    return 'arroyo';
  }

  app.get('/api/geo/waterways', async (req, res) => {
    const south = Number(req.query.south);
    const west = Number(req.query.west);
    const north = Number(req.query.north);
    const east = Number(req.query.east);
    const centerLatRaw = Number(req.query.centerLat);
    const centerLonRaw = Number(req.query.centerLon);

    if (
      !Number.isFinite(south) ||
      !Number.isFinite(west) ||
      !Number.isFinite(north) ||
      !Number.isFinite(east) ||
      south >= north ||
      west >= east ||
      south < -28.5 ||
      north > -18.5 ||
      west < -63.5 ||
      east > -53.5
    ) {
      res.status(400).json({error: 'Bounding box inválido para Paraguay'});
      return;
    }

    const hasFocusCenter =
      Number.isFinite(centerLatRaw) &&
      Number.isFinite(centerLonRaw) &&
      centerLatRaw >= -28.5 &&
      centerLatRaw <= -18.5 &&
      centerLonRaw >= -63.5 &&
      centerLonRaw <= -53.5;

    // Anchor high-detail query (all streams/canals + road bridges) on the main city when provided,
    // so large rural districts (e.g. Concepción, Villa Hayes) never miss their urban center.
    const focusLat = hasFocusCenter ? centerLatRaw : (south + north) / 2;
    const focusLon = hasFocusCenter ? centerLonRaw : (west + east) / 2;
    const halfLat = Math.min(0.145, Math.max(0.055, (north - south) / 2));
    const halfLon = Math.min(0.145, Math.max(0.055, (east - west) / 2));
    const qSouth = Number(Math.max(-28.45, focusLat - halfLat).toFixed(3));
    const qNorth = Number(Math.min(-18.55, focusLat + halfLat).toFixed(3));
    const qWest = Number(Math.max(-63.45, focusLon - halfLon).toFixed(3));
    const qEast = Number(Math.min(-53.55, focusLon + halfLon).toFixed(3));

    const isLargeDistrict = north - south > 0.3 || east - west > 0.3;
    const fSouth = Number(Math.max(-28.45, south).toFixed(3));
    const fNorth = Number(Math.min(-18.55, north).toFixed(3));
    const fWest = Number(Math.max(-63.45, west).toFixed(3));
    const fEast = Number(Math.min(-53.55, east).toFixed(3));

    const cacheKey = isLargeDistrict
      ? `${qSouth},${qWest},${qNorth},${qEast}|R:${fSouth},${fWest},${fNorth},${fEast}`
      : `${qSouth},${qWest},${qNorth},${qEast}`;
    const now = Date.now();
    const hit = waterwaysCache.get(cacheKey);
    if (hit && now - hit.fetchedAt < WATERWAYS_CACHE_TTL_MS) {
      res.json({...hit.payload, cached: true});
      return;
    }

    const districtRiversClause = isLargeDistrict
      ? `way["waterway"="river"](${fSouth},${fWest},${fNorth},${fEast});`
      : '';
    const query = `[out:json][timeout:14];(way["waterway"~"river|stream|canal|drain"](${qSouth},${qWest},${qNorth},${qEast});way["highway"~"motorway|trunk|primary|secondary|tertiary|residential"]["bridge"](${qSouth},${qWest},${qNorth},${qEast});${districtRiversClause});out 900 geom;`;

    type OverpassEl = {
      id: number;
      tags?: Record<string, string>;
      geometry?: Array<{lat: number; lon: number}>;
    };

    let elements: OverpassEl[] | null = null;
    let lastError = 'No se pudo consultar la red hidrográfica en Overpass';

    for (const endpoint of OVERPASS_ENDPOINTS) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), 16000);
      try {
        const resp = await fetch(endpoint, {
          method: 'POST',
          signal: ctrl.signal,
          headers: {
            'Content-Type': 'application/x-www-form-urlencoded;charset=UTF-8',
            'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0',
          },
          body: new URLSearchParams({data: query}).toString(),
        });
        if (!resp.ok) {
          lastError = `Overpass HTTP ${resp.status}`;
          continue;
        }
        const text = await resp.text();
        if (!text.trim().startsWith('{')) {
          lastError = 'Respuesta no JSON de espejo Overpass';
          continue;
        }
        const json = JSON.parse(text) as {elements?: OverpassEl[]};
        if (Array.isArray(json.elements)) {
          elements = json.elements;
          break;
        }
      } catch (err) {
        lastError = err instanceof Error ? err.message : 'Timeout Overpass';
      } finally {
        clearTimeout(timer);
      }
    }

    if (!elements) {
      res.status(502).json({error: lastError});
      return;
    }

    const waterways: WaterwayFeature[] = [];
    const bridges: Array<{
      id: number;
      roadName: string;
      highwayClass: string;
      pts: Array<{lat: number; lon: number}>;
      midLat: number;
      midLon: number;
    }> = [];

    for (const el of elements) {
      const geom = el.geometry;
      const tags = el.tags ?? {};
      if (!geom || geom.length < 2) continue;

      if (tags.waterway) {
        const rawType = tags.waterway;
        const defaultName =
          rawType === 'river'
            ? 'Río s/n'
            : rawType === 'canal' || rawType === 'drain'
              ? 'Riachuelo / Canal s/n'
              : 'Arroyo s/n';
        const name = (tags.name || tags.alt_name || defaultName).trim();
        const category = classifyWaterway(rawType, name);

        let lengthKm = 0;
        for (let i = 1; i < geom.length; i++) {
          lengthKm += haversineKm(
            geom[i - 1].lat,
            geom[i - 1].lon,
            geom[i].lat,
            geom[i].lon
          );
        }

        const step = geom.length > 36 ? Math.ceil(geom.length / 36) : 1;
        const vertices = geom
          .filter((_, idx) => idx % step === 0 || idx === geom.length - 1)
          .map((p) => ({
            lat: Number(p.lat.toFixed(5)),
            lon: Number(p.lon.toFixed(5)),
          }));
        const midPt = vertices[Math.floor(vertices.length / 2)];

        waterways.push({
          id: `osm-ww-${el.id}`,
          name,
          category,
          rawType,
          lengthKm: Number(lengthKm.toFixed(2)),
          midLat: midPt.lat,
          midLon: midPt.lon,
          vertices,
        });
      } else if (tags.highway && tags.bridge) {
        const midPt = geom[Math.floor(geom.length / 2)];
        const roadName = (
          tags.name ||
          tags.ref ||
          `Puente vial (${tags.highway})`
        ).trim();
        bridges.push({
          id: el.id,
          roadName,
          highwayClass: tags.highway,
          pts: geom,
          midLat: midPt.lat,
          midLon: midPt.lon,
        });
      }
    }

    // Derive Crossing Seeds (1. Road bridges over waterways, 2. Waterway confluences)
    const crossings: CrossingSeed[] = [];

    // 1. Road Bridges over Waterways
    for (const br of bridges) {
      let bestWw: WaterwayFeature | null = null;
      let bestDistKm = 0.095; // 95 m threshold

      for (const ww of waterways) {
        // Quick bbox check
        const dMid = haversineKm(br.midLat, br.midLon, ww.midLat, ww.midLon);
        if (dMid > ww.lengthKm + 0.5) continue;

        for (let i = 1; i < ww.vertices.length; i++) {
          const d = pointToSegmentKm(
            br.midLat,
            br.midLon,
            ww.vertices[i - 1].lat,
            ww.vertices[i - 1].lon,
            ww.vertices[i].lat,
            ww.vertices[i].lon
          );
          if (d < bestDistKm) {
            bestDistKm = d;
            bestWw = ww;
          }
        }
      }

      if (bestWw) {
        const duplicate = crossings.some(
          (c) =>
            c.kind === 'puente-vial' &&
            haversineKm(c.lat, c.lon, br.midLat, br.midLon) < 0.08
        );
        if (!duplicate) {
          crossings.push({
            id: `seed-bridge-${br.id}`,
            kind: 'puente-vial',
            title: `${br.roadName} × ${bestWw.name}`,
            waterwayName: bestWw.name,
            waterwayCategory: bestWw.category,
            roadName: br.roadName,
            highwayClass: br.highwayClass,
            lat: Number(br.midLat.toFixed(6)),
            lon: Number(br.midLon.toFixed(6)),
          });
        }
      }
    }

    // 2. Waterway Confluences (where two distinct waterways meet within 35 m)
    // Prioritize waterways near the main city focus center so large rural rivers never crowd out urban confluences
    const wwSample = [...waterways]
      .sort(
        (a, b) =>
          Math.hypot(a.midLat - focusLat, a.midLon - focusLon) -
          Math.hypot(b.midLat - focusLat, b.midLon - focusLon)
      )
      .slice(0, 320);
    for (let i = 0; i < wwSample.length; i++) {
      const a = wwSample[i];
      if (a.vertices.length < 2) continue;
      const aEnds = [a.vertices[0], a.vertices[a.vertices.length - 1]];

      for (let j = i + 1; j < wwSample.length; j++) {
        const b = wwSample[j];
        if (b.vertices.length < 2) continue;
        // Skip two segments that share the exact same real name unless they are different categories
        if (
          a.name === b.name &&
          !a.name.includes('s/n') &&
          a.category === b.category
        ) {
          continue;
        }
        if (haversineKm(a.midLat, a.midLon, b.midLat, b.midLon) > a.lengthKm + b.lengthKm + 0.4) {
          continue;
        }

        let confluencePt: {lat: number; lon: number} | null = null;
        for (const pt of aEnds) {
          for (let k = 1; k < b.vertices.length; k++) {
            const d = pointToSegmentKm(
              pt.lat,
              pt.lon,
              b.vertices[k - 1].lat,
              b.vertices[k - 1].lon,
              b.vertices[k].lat,
              b.vertices[k].lon
            );
            if (d <= 0.03) {
              confluencePt = pt;
              break;
            }
          }
          if (confluencePt) break;
        }

        if (confluencePt) {
          const dup = crossings.some(
            (c) =>
              haversineKm(c.lat, c.lon, confluencePt!.lat, confluencePt!.lon) <
              0.14
          );
          if (!dup) {
            const primary =
              a.category === 'rio' || b.category === 'rio'
                ? a.category === 'rio'
                  ? a
                  : b
                : a;
            crossings.push({
              id: `seed-conf-${a.id}-${b.id}`,
              kind: 'confluencia',
              title: `Confluencia ${a.name} + ${b.name}`,
              waterwayName: `${a.name} / ${b.name}`,
              waterwayCategory: primary.category,
              roadName: null,
              highwayClass: null,
              lat: Number(confluencePt.lat.toFixed(6)),
              lon: Number(confluencePt.lon.toFixed(6)),
            });
          }
        }
      }
      if (crossings.length >= 220) break;
    }

    crossings.sort(
      (a, b) =>
        Math.hypot(a.lat - focusLat, a.lon - focusLon) -
        Math.hypot(b.lat - focusLat, b.lon - focusLon)
    );

    const rios = waterways.filter((w) => w.category === 'rio').length;
    const arroyos = waterways.filter((w) => w.category === 'arroyo').length;
    const riachuelos = waterways.filter((w) => w.category === 'riachuelo').length;
    const crucesViales = crossings.filter((c) => c.kind === 'puente-vial').length;
    const confluencias = crossings.filter((c) => c.kind === 'confluencia').length;

    const payload: WaterwaysPayload = {
      source: 'OpenStreetMap (Overpass) · Red Hidrográfica y Semillas de Cruces',
      bbox: [qWest, qSouth, qEast, qNorth],
      counts: {
        rios,
        arroyos,
        riachuelos,
        crucesViales,
        confluencias,
        totalCauces: waterways.length,
        totalSemillas: crossings.length,
      },
      waterways,
      crossings,
      cached: false,
    };

    if (waterwaysCache.size >= 60) {
      const oldest = waterwaysCache.keys().next().value;
      if (oldest) waterwaysCache.delete(oldest);
    }
    waterwaysCache.set(cacheKey, {fetchedAt: now, payload});
    res.json(payload);
  });

  // --- DMH Paraguay Live Rainfall, Automatic Stations, Advisories & Hourly Impact Window ---
  interface DmhEmaStation {
    code: string;
    name: string;
    city: string;
    department: string;
    lat: number;
    lon: number;
    elevationM: number | null;
    network: string;
    txStatus: string;
    isRecent: boolean;
    observedLocal: string;
    precipMm: number | null;
    tempC: number | null;
    humidityPct: number | null;
    windMs: number | null;
  }

  interface DmhAccumRainStation {
    stationId: number;
    stationName: string;
    dmhCode: string;
    department: string;
    network: string;
    valueMm: number;
    firstOccurrence: string;
    lastOccurrence: string;
    lastObserved: string;
    txStatus: string;
  }

  interface DmhAdvisoryInfo {
    active: boolean;
    title: string;
    detail: string;
    sourceUrl: string;
  }

  interface DmhRainfallBundle {
    fetchedAt: number;
    updatedLocal: string;
    emas: DmhEmaStation[];
    accumStations: DmhAccumRainStation[];
    advisory: DmhAdvisoryInfo;
  }

  let dmhRainfallBundleCache: DmhRainfallBundle | null = null;
  let dmhRainfallInFlight: Promise<DmhRainfallBundle> | null = null;
  const DMH_RAIN_TTL_MS = 10 * 60 * 1000;

  const rainForecastCache = new Map<
    string,
    {
      fetchedAt: number;
      hourly: Array<{
        timeIso: string;
        precipMmH: number;
        rainMmH: number;
        probPct: number;
      }>;
    }
  >();

  async function fetchDmhRainfallBundle(): Promise<DmhRainfallBundle> {
    const now = Date.now();
    if (
      dmhRainfallBundleCache &&
      now - dmhRainfallBundleCache.fetchedAt < DMH_RAIN_TTL_MS
    ) {
      return dmhRainfallBundleCache;
    }
    if (dmhRainfallInFlight) {
      return dmhRainfallInFlight;
    }

    dmhRainfallInFlight = (async () => {
      const fetchWithTimeout = async (url: string, ms = 16000) => {
        const ctrl = new AbortController();
        const t = setTimeout(() => ctrl.abort(), ms);
        try {
          const resp = await fetch(url, {
            signal: ctrl.signal,
            headers: {
              'User-Agent':
                'Mozilla/5.0 (compatible; MonitorHidricoParaguay/1.0)',
            },
          });
          if (!resp.ok) throw new Error(`HTTP ${resp.status} (${url})`);
          return await resp.text();
        } finally {
          clearTimeout(t);
        }
      };

      const [emasRes, precipRes, avisosRes] = await Promise.allSettled([
        fetchWithTimeout('https://www.meteorologia.gov.py/emas/data.json', 18000),
        fetchWithTimeout(
          'https://www.meteorologia.gov.py/precipitacion-automatica/data.php',
          16000
        ),
        fetchWithTimeout('https://www.meteorologia.gov.py/avisos/', 16000),
      ]);

      let updatedLocal = '';
      const emas: DmhEmaStation[] = [];
      if (emasRes.status === 'fulfilled') {
        try {
          const json = JSON.parse(emasRes.value) as {
            actualizado?: {utc?: string; local?: string};
            estaciones?: Record<
              string,
              {
                tiene_datos?: string;
                metadatos?: {
                  codigo?: string;
                  nombre?: string;
                  ciudad?: string;
                  departamento?: string;
                  latitud?: number;
                  longitud?: number;
                  altura?: number;
                  red?: string;
                  estado_transmision?: {estado?: string | null};
                };
                ultima_observacion?: {
                  fecha?: {utc?: string; local?: string};
                  temperatura_aire?: {valor?: number | null};
                  humedad_relativa?: {valor?: number | null};
                  precipitacion?: {valor?: number | null};
                  velocidad_viento?: {valor?: number | null};
                };
              }
            >;
          };
          updatedLocal = json.actualizado?.local ?? '';
          const refMs = json.actualizado?.utc
            ? Date.parse(json.actualizado.utc)
            : Date.now();

          for (const st of Object.values(json.estaciones ?? {})) {
            const meta = st.metadatos;
            if (
              !meta ||
              typeof meta.latitud !== 'number' ||
              typeof meta.longitud !== 'number'
            ) {
              continue;
            }
            const obs = st.ultima_observacion;
            const obsMs = obs?.fecha?.utc ? Date.parse(obs.fecha.utc) : 0;
            const ageHours = obsMs > 0 ? (refMs - obsMs) / 3600000 : 999;
            const txState =
              meta.estado_transmision?.estado ??
              (ageHours <= 6 ? 'actualizado' : 'sin transmisión reciente');

            emas.push({
              code: String(meta.codigo ?? ''),
              name: String(meta.nombre ?? 'Estación DMH'),
              city: String(meta.ciudad ?? ''),
              department: String(meta.departamento ?? ''),
              lat: meta.latitud,
              lon: meta.longitud,
              elevationM:
                typeof meta.altura === 'number' ? meta.altura : null,
              network: String(meta.red ?? 'DMH'),
              txStatus: txState,
              isRecent: st.tiene_datos === 'si' && ageHours <= 24,
              observedLocal: String(obs?.fecha?.local ?? ''),
              precipMm:
                typeof obs?.precipitacion?.valor === 'number'
                  ? obs.precipitacion.valor
                  : null,
              tempC:
                typeof obs?.temperatura_aire?.valor === 'number'
                  ? obs.temperatura_aire.valor
                  : null,
              humidityPct:
                typeof obs?.humedad_relativa?.valor === 'number'
                  ? obs.humedad_relativa.valor
                  : null,
              windMs:
                typeof obs?.velocidad_viento?.valor === 'number'
                  ? obs.velocidad_viento.valor
                  : null,
            });
          }
        } catch {
          // Ignore parse error if upstream changed
        }
      }

      const accumStations: DmhAccumRainStation[] = [];
      if (precipRes.status === 'fulfilled') {
        try {
          const json = JSON.parse(precipRes.value) as {
            data?: Array<{
              station_id?: number;
              station_name?: string;
              dmh_code?: string;
              department_name?: string;
              network?: string;
              value?: number;
              first_occurrence?: string;
              last_occurrence?: string;
              last_observed?: string;
              tx_status?: string;
            }>;
          };
          for (const row of json.data ?? []) {
            if (!row.station_name) continue;
            accumStations.push({
              stationId: Number(row.station_id ?? 0),
              stationName: row.station_name,
              dmhCode: String(row.dmh_code ?? ''),
              department: String(row.department_name ?? ''),
              network: String(row.network ?? 'DMH'),
              valueMm: Number(row.value ?? 0),
              firstOccurrence: String(row.first_occurrence ?? ''),
              lastOccurrence: String(row.last_occurrence ?? ''),
              lastObserved: String(row.last_observed ?? ''),
              txStatus: String(row.tx_status ?? ''),
            });
          }
        } catch {
          // Ignore parse error
        }
      }

      let advisory: DmhAdvisoryInfo = {
        active: false,
        title: 'Aviso Meteorológico DMH',
        detail: 'No hay aviso meteorológico vigente.',
        sourceUrl: 'https://www.meteorologia.gov.py/avisos/',
      };
      if (avisosRes.status === 'fulfilled') {
        const body = avisosRes.value.split('<body')[1] ?? avisosRes.value;
        const clean = body
          .replace(/<script[\s\S]*?<\/script>/gi, ' ')
          .replace(/<style[\s\S]*?<\/style>/gi, ' ')
          .replace(/<[^>]+>/g, '\n')
          .replace(/-->/g, '\n')
          .replace(/\n\s*\n+/g, '\n');
        const marker = 'Detalle de Aviso Meteorologico';
        const idx = clean.indexOf(marker);
        if (idx !== -1) {
          const snippet = clean
            .slice(idx + marker.length, idx + marker.length + 750)
            .split('InicioAviso')[0]
            .split('Centro Meteorológico')[0]
            .replace(/\s+/g, ' ')
            .trim();
          if (snippet) {
            const noAlert = /no hay aviso meteorol[oó]gico vigente/i.test(snippet);
            advisory = {
              active: !noAlert,
              title: noAlert
                ? 'Sin aviso meteorológico especial vigente'
                : 'Aviso Meteorológico Oficial DMH Vigente',
              detail: snippet,
              sourceUrl: 'https://www.meteorologia.gov.py/avisos/',
            };
          }
        }
      }

      if (emas.length === 0 && accumStations.length === 0) {
        throw new Error('No se pudieron obtener datos meteorológicos de la DMH');
      }

      const bundle: DmhRainfallBundle = {
        fetchedAt: Date.now(),
        updatedLocal,
        emas,
        accumStations,
        advisory,
      };
      dmhRainfallBundleCache = bundle;
      return bundle;
    })();

    try {
      return await dmhRainfallInFlight;
    } finally {
      dmhRainfallInFlight = null;
    }
  }

  async function fetchHourlyRainForecast(lat: number, lon: number) {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const now = Date.now();
    const hit = rainForecastCache.get(key);
    if (hit && now - hit.fetchedAt < GLOFAS_CACHE_TTL_MS) {
      return hit.hourly;
    }

    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.searchParams.set('latitude', lat.toFixed(4));
    url.searchParams.set('longitude', lon.toFixed(4));
    url.searchParams.set(
      'hourly',
      'precipitation,precipitation_probability,rain'
    );
    url.searchParams.set('forecast_days', '3');
    url.searchParams.set('timezone', 'America/Asuncion');

    const ctrlTimeoutMs = 14000;
    for (let attempt = 0; attempt < 2; attempt++) {
      const ctrl = new AbortController();
      const timer = setTimeout(() => ctrl.abort(), ctrlTimeoutMs);
      try {
        const resp = await fetch(url.toString(), {
          signal: ctrl.signal,
          headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
        });
        if (!resp.ok) {
          if (attempt === 0 && (resp.status >= 500 || resp.status === 429)) {
            await new Promise((r) => setTimeout(r, 450));
            continue;
          }
          return hit ? hit.hourly : [];
        }
        const json = (await resp.json()) as {
          hourly?: {
            time?: string[];
            precipitation?: Array<number | null>;
            rain?: Array<number | null>;
            precipitation_probability?: Array<number | null>;
          };
        };
        const times = json.hourly?.time ?? [];
        const precips = json.hourly?.precipitation ?? [];
        const rains = json.hourly?.rain ?? [];
        const probs = json.hourly?.precipitation_probability ?? [];

        const hourly = times.map((t, idx) => ({
          timeIso: t,
          precipMmH: Number((precips[idx] ?? 0).toFixed(2)),
          rainMmH: Number((rains[idx] ?? precips[idx] ?? 0).toFixed(2)),
          probPct: Math.round(probs[idx] ?? 0),
        }));

        if (hourly.length > 0) {
          rainForecastCache.set(key, {fetchedAt: now, hourly});
          return hourly;
        }
      } catch {
        if (attempt === 0) {
          await new Promise((r) => setTimeout(r, 450));
          continue;
        }
      } finally {
        clearTimeout(timer);
      }
    }
    return hit ? hit.hourly : [];
  }

  interface NasaPowerRainSummary {
    source: string;
    available: boolean;
    accum7dMm: number;
    accum14dMm: number;
    maxDailyMm: number;
    latestValidDate: string | null;
    validDaysCount: number;
    dailySeries: Array<{date: string; mm: number}>;
  }

  const nasaRainCache = new Map<
    string,
    {fetchedAt: number; payload: NasaPowerRainSummary}
  >();
  const NASA_RAIN_TTL_MS = 60 * 60 * 1000;

  async function fetchNasaPowerRainfall(
    lat: number,
    lon: number
  ): Promise<NasaPowerRainSummary> {
    const key = `${lat.toFixed(2)},${lon.toFixed(2)}`;
    const now = Date.now();
    const hit = nasaRainCache.get(key);
    if (hit && now - hit.fetchedAt < NASA_RAIN_TTL_MS) {
      return hit.payload;
    }

    const end = new Date(now);
    const start = new Date(now - 21 * 86400000);
    const fmt = (d: Date) => d.toISOString().slice(0, 10).replace(/-/g, '');
    const url = `https://power.larc.nasa.gov/api/temporal/daily/point?parameters=PRECTOTCORR&community=AG&longitude=${lon.toFixed(
      4
    )}&latitude=${lat.toFixed(4)}&start=${fmt(start)}&end=${fmt(end)}&format=JSON`;

    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), 11000);
    try {
      const resp = await fetch(url, {
        signal: ctrl.signal,
        headers: {'User-Agent': 'GEO-Lab-Paraguay-Monitor/1.0'},
      });
      if (!resp.ok) {
        throw new Error(`NASA POWER HTTP ${resp.status}`);
      }
      const json = (await resp.json()) as {
        properties?: {
          parameter?: {
            PRECTOTCORR?: Record<string, number>;
          };
        };
      };
      const rawMap = json.properties?.parameter?.PRECTOTCORR ?? {};
      const validSeries = Object.entries(rawMap)
        .filter(([, val]) => typeof val === 'number' && Number.isFinite(val) && val !== -999 && val >= 0)
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([yyyymmdd, val]) => ({
          date: `${yyyymmdd.slice(0, 4)}-${yyyymmdd.slice(4, 6)}-${yyyymmdd.slice(6, 8)}`,
          mm: Number(val.toFixed(2)),
        }));

      const last14 = validSeries.slice(-14);
      const last7 = validSeries.slice(-7);
      const accum7dMm = Number(
        last7.reduce((acc, d) => acc + d.mm, 0).toFixed(1)
      );
      const accum14dMm = Number(
        last14.reduce((acc, d) => acc + d.mm, 0).toFixed(1)
      );
      const maxDailyMm = last14.reduce((m, d) => Math.max(m, d.mm), 0);

      const payload: NasaPowerRainSummary = {
        source: 'NASA POWER · GPM IMERG (PRECTOTCORR)',
        available: last14.length > 0,
        accum7dMm,
        accum14dMm,
        maxDailyMm: Number(maxDailyMm.toFixed(1)),
        latestValidDate: last14[last14.length - 1]?.date ?? null,
        validDaysCount: last14.length,
        dailySeries: last14,
      };
      nasaRainCache.set(key, {fetchedAt: now, payload});
      return payload;
    } catch {
      return {
        source: 'NASA POWER · GPM IMERG (PRECTOTCORR)',
        available: false,
        accum7dMm: 0,
        accum14dMm: 0,
        maxDailyMm: 0,
        latestValidDate: null,
        validDaysCount: 0,
        dailySeries: [],
      };
    } finally {
      clearTimeout(timer);
    }
  }

  app.get('/api/hydrology/dmh-rainfall', async (req, res) => {
    const latRaw = Number(req.query.lat);
    const lonRaw = Number(req.query.lon);
    const deptRaw =
      typeof req.query.department === 'string' ? req.query.department : '';

    if (
      !Number.isFinite(latRaw) ||
      !Number.isFinite(lonRaw) ||
      latRaw < -28.5 ||
      latRaw > -18.5 ||
      lonRaw < -63.5 ||
      lonRaw > -53.5
    ) {
      res.status(400).json({error: 'Coordenadas fuera de Paraguay'});
      return;
    }

    try {
      const [bundle, hourlyAll, nasaRain] = await Promise.all([
        fetchDmhRainfallBundle(),
        fetchHourlyRainForecast(latRaw, lonRaw),
        fetchNasaPowerRainfall(latRaw, lonRaw),
      ]);

      const normDept = normalizeText(deptRaw);
      const deptMatchAliases =
        normDept === 'capital' || normDept === 'asuncion'
          ? ['capital', 'asuncion', 'central']
          : [normDept];

      const nearestEmas = bundle.emas
        .map((st) => {
          const distKm = haversineKm(latRaw, lonRaw, st.lat, st.lon);
          const sameDepartment = deptMatchAliases.some((a) =>
            normalizeText(st.department).includes(a)
          );
          return {
            ...st,
            distanceKm: Number(distKm.toFixed(1)),
            sameDepartment,
          };
        })
        .sort((a, b) => {
          if (a.isRecent !== b.isRecent) return a.isRecent ? -1 : 1;
          return a.distanceKm - b.distanceKm;
        })
        .slice(0, 6);

      const deptAccumStations = bundle.accumStations.filter((st) =>
        deptMatchAliases.some((a) => normalizeText(st.department).includes(a))
      );
      const activeAccumStations = bundle.accumStations
        .slice()
        .sort((a, b) => b.valueMm - a.valueMm);

      // Compute current hour in America/Asuncion (UTC-3)
      const nowAsuncionMs = Date.now() - 3 * 3600 * 1000;
      const nowAsuncionHourIso = new Date(nowAsuncionMs)
        .toISOString()
        .slice(0, 13);
      let startIdx = hourlyAll.findIndex(
        (h) => h.timeIso.slice(0, 13) >= nowAsuncionHourIso
      );
      if (startIdx < 0) startIdx = 0;

      const upcoming48h = hourlyAll.slice(startIdx, startIdx + 48).map((h, i) => ({
        ...h,
        hoursFromNow: i,
      }));
      const upcoming72h = hourlyAll.slice(startIdx, startIdx + 72).map((h, i) => ({
        ...h,
        hoursFromNow: i,
      }));

      const deptLiveRainMaxMm = deptAccumStations.reduce(
        (max, s) => Math.max(max, s.valueMm),
        0
      );
      const nearestEmaRainMm = nearestEmas[0]?.precipMm ?? 0;
      const currentForecastRate = upcoming72h[0]?.precipMmH ?? 0;

      const isRainingNow =
        currentForecastRate >= 0.2 ||
        nearestEmaRainMm >= 0.2 ||
        deptLiveRainMaxMm >= 0.5;

      const firstRainPt = upcoming72h.find(
        (h) => h.precipMmH >= 0.3 || (h.probPct >= 55 && h.precipMmH >= 0.1)
      );
      const hoursUntilRainStart = isRainingNow
        ? 0
        : firstRainPt
          ? firstRainPt.hoursFromNow
          : null;

      let peakPt = upcoming72h[0] ?? null;
      for (const pt of upcoming72h) {
        if (!peakPt || pt.precipMmH > peakPt.precipMmH) {
          peakPt = pt;
        }
      }

      const accum24hMm = Number(
        upcoming72h
          .slice(0, 24)
          .reduce((acc, h) => acc + h.precipMmH, 0)
          .toFixed(1)
      );
      const accum48hMm = Number(
        upcoming48h.reduce((acc, h) => acc + h.precipMmH, 0).toFixed(1)
      );
      const accum72hMm = Number(
        upcoming72h.reduce((acc, h) => acc + h.precipMmH, 0).toFixed(1)
      );
      const maxProb48h = upcoming48h.reduce(
        (max, h) => Math.max(max, h.probPct),
        0
      );

      // Check whether the active DMH advisory explicitly lists this district's department
      let advisoryCoversDistrict: boolean | null = null;
      if (bundle.advisory?.active && bundle.advisory.detail) {
        const normDetail = normalizeText(bundle.advisory.detail);
        const deptsMatch = normDetail.match(
          /departamentos afectados:\s*([^\.]+)/
        );
        if (deptsMatch) {
          const affectedClause = deptsMatch[1];
          const checks =
            normDept === 'capital' || normDept === 'asuncion'
              ? ['capital', 'asuncion', 'central']
              : [normDept].filter(Boolean);
          advisoryCoversDistrict = checks.some((alias) =>
            affectedClause.includes(alias)
          );
        }
      }

      const forecastAvailable = upcoming48h.length > 0;

      res.json({
        source: 'DMH / DINAC Paraguay (EMAs + Precipitación Automática + Avisos), Pronóstico Horario & NASA POWER GPM',
        sourceUrl: 'https://www.meteorologia.gov.py/emas/',
        updatedLocal: bundle.updatedLocal,
        fetchedAt: new Date(bundle.fetchedAt).toISOString(),
        advisory: bundle.advisory
          ? {
              ...bundle.advisory,
              coversDistrict: advisoryCoversDistrict,
            }
          : null,
        nearestEmas,
        deptAccumStations,
        nationalAccumStations: activeAccumStations.slice(0, 12),
        nasaRain,
        rainSummary: {
          forecastAvailable,
          isRainingNow,
          deptLiveRainMaxMm: Number(deptLiveRainMaxMm.toFixed(1)),
          nearestEmaRainMm: Number(nearestEmaRainMm.toFixed(1)),
          hoursUntilRainStart,
          nextRainWindowIso: firstRainPt?.timeIso ?? null,
          hoursUntilPeak: peakPt ? peakPt.hoursFromNow : null,
          peakHourIso: peakPt?.timeIso ?? null,
          peakRateMmH: peakPt?.precipMmH ?? 0,
          accum24hMm,
          accum48hMm,
          accum72hMm,
          maxProb48h,
        },
        hourlyForecast: upcoming48h,
      });
    } catch (err) {
      const message =
        err instanceof Error
          ? err.message
          : 'Error al consultar lluvias y EMAs de DMH Paraguay';
      res.status(502).json({error: message});
    }
  });

  app.use('/api', (_req, res) => {
    res.status(404).json({error: 'Ruta API no encontrada'});
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: {middlewareMode: true},
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(port, '0.0.0.0', () => {
    console.log(`Server listening on http://0.0.0.0:${port}`);
    // Pre-warm DMH and INE Censo 2022 catalogs in background
    void fetchDmhStations().catch((err) => {
      console.warn(
        'Pre-warm DMH skipped:',
        err instanceof Error ? err.message : err
      );
    });
    void fetchDmhRainfallBundle().catch((err) => {
      console.warn(
        'Pre-warm DMH rainfall skipped:',
        err instanceof Error ? err.message : err
      );
    });
    void loadIneDistrictCatalog().catch((err) => {
      console.warn(
        'Pre-warm INE skipped:',
        err instanceof Error ? err.message : err
      );
    });
    void getHdxBuildingsPmtiles().catch((err) => {
      console.warn(
        'Pre-warm HDX PMTiles skipped:',
        err instanceof Error ? err.message : err
      );
    });
  });
}

startServer();
