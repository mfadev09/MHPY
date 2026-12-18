export interface GeoglowsDailyPoint {
  date: string;
  minM3s: number | null;
  p25M3s: number | null;
  medM3s: number | null;
  avgM3s: number | null;
  p75M3s: number | null;
  maxM3s: number | null;
  highResM3s: number | null;
}

export interface GeoglowsReturnPeriods {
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

export interface GeoglowsResponse {
  source: string;
  riverId: number;
  lat: number | null;
  lon: number | null;
  genDate: string | null;
  hydroviewerUrl: string;
  currentAvgM3s: number | null;
  currentMaxM3s: number | null;
  currentHighResM3s: number | null;
  forecastPeakAvgM3s: number | null;
  forecastPeakMaxM3s: number | null;
  forecastPeakDate: string | null;
  dailySeries: GeoglowsDailyPoint[];
  returnPeriods: GeoglowsReturnPeriods | null;
  returnPeriodsPending?: boolean;
  alert?: {
    level: string;
    label: string;
    severity: 'normal' | 't2' | 't5' | 't10' | 't25';
  };
  fetchedAt: string;
}

export async function parseJsonResponseSafe<T>(resp: Response): Promise<T> {
  const text = await resp.text();
  const trimmed = text.trim();
  if (!trimmed || trimmed.startsWith('<')) {
    throw new Error(
      `El endpoint respondió HTML en lugar de JSON (HTTP ${resp.status})`
    );
  }
  try {
    return JSON.parse(trimmed) as T;
  } catch {
    throw new Error(`Respuesta no válida del servidor (HTTP ${resp.status})`);
  }
}

export function computeGumbelReturnPeriodsClient(
  dailyValues: number[]
): GeoglowsReturnPeriods | null {
  const valid = dailyValues.filter(
    (v) => typeof v === 'number' && Number.isFinite(v) && v >= 0
  );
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

function classifyAlertClient(
  peakAvgM3s: number | null,
  peakMaxM3s: number | null,
  rp: GeoglowsReturnPeriods | null
): NonNullable<GeoglowsResponse['alert']> {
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

const directRetroCache = new Map<number, GeoglowsReturnPeriods>();

export async function fetchGeoglowsDirectFromApi(params: {
  lat: number;
  lon: number;
  riverId?: number;
  includeHistory?: boolean;
  signal?: AbortSignal;
}): Promise<GeoglowsResponse> {
  const {lat, lon, includeHistory = false, signal} = params;
  let riverId = params.riverId;

  if (!riverId) {
    const idResp = await fetch(
      `https://geoglows.ecmwf.int/api/v2/getriverid?lat=${encodeURIComponent(lat.toFixed(4))}&lon=${encodeURIComponent(lon.toFixed(4))}`,
      {signal}
    );
    if (!idResp.ok) {
      throw new Error(`GEOGLOWS getriverid HTTP ${idResp.status}`);
    }
    const idJson = await parseJsonResponseSafe<{river_id?: number}>(idResp);
    if (!idJson.river_id) {
      throw new Error('GEOGLOWS no devolvió river_id válido');
    }
    riverId = idJson.river_id;
  }

  const fcResp = await fetch(
    `https://geoglows.ecmwf.int/api/v2/forecaststats/${riverId}?format=json`,
    {signal}
  );
  if (!fcResp.ok) {
    throw new Error(`GEOGLOWS forecaststats HTTP ${fcResp.status}`);
  }
  const raw = await parseJsonResponseSafe<{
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
  }>(fcResp);

  if (raw.error) throw new Error(raw.error);
  const datetimes = raw.datetime ?? [];
  if (!datetimes.length) throw new Error('GEOGLOWS sin serie de pronóstico');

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
  const maxArr = (raw.flow_max ?? []).filter(
    (v): v is number => typeof v === 'number' && Number.isFinite(v)
  );
  const forecastPeakMaxM3s = maxArr.length
    ? Number(Math.max(...maxArr).toFixed(2))
    : null;

  let returnPeriods: GeoglowsReturnPeriods | null =
    directRetroCache.get(riverId) ?? null;
  let returnPeriodsPending = false;

  if (!returnPeriods) {
    if (includeHistory) {
      try {
        const retroResp = await fetch(
          `https://geoglows.ecmwf.int/api/v2/retrospectivedaily/${riverId}?format=json`,
          {signal}
        );
        if (retroResp.ok) {
          const retroJson = await parseJsonResponseSafe<Record<string, unknown>>(retroResp);
          const arr = retroJson[String(riverId)];
          if (Array.isArray(arr)) {
            const computed = computeGumbelReturnPeriodsClient(arr as number[]);
            if (computed) {
              directRetroCache.set(riverId, computed);
              returnPeriods = computed;
            }
          }
        }
      } catch {
        // Optional history fallback
      }
    } else {
      returnPeriodsPending = true;
    }
  }

  return {
    source: 'GEOGLOWS v2 (ECMWF · TDX-Hydro directo)',
    riverId,
    lat: Number(lat.toFixed(4)),
    lon: Number(lon.toFixed(4)),
    genDate: raw.metadata?.gen_date ?? null,
    hydroviewerUrl: 'https://hydroviewer.geoglows.org/',
    currentAvgM3s:
      typeof raw.flow_avg?.[0] === 'number' ? Number(raw.flow_avg[0].toFixed(2)) : null,
    currentMaxM3s:
      typeof raw.flow_max?.[0] === 'number' ? Number(raw.flow_max[0].toFixed(2)) : null,
    currentHighResM3s:
      typeof raw.high_res?.[0] === 'number' ? Number(raw.high_res[0].toFixed(2)) : null,
    forecastPeakAvgM3s,
    forecastPeakMaxM3s,
    forecastPeakDate,
    dailySeries,
    returnPeriods,
    returnPeriodsPending,
    alert: classifyAlertClient(forecastPeakAvgM3s, forecastPeakMaxM3s, returnPeriods),
    fetchedAt: new Date().toISOString(),
  };
}
