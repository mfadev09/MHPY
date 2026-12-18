import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowDownRight,
  ArrowUpRight,
  CheckCircle2,
  Droplets,
  RefreshCw,
  Waves,
  X,
} from 'lucide-react';
import {ParaguayDistrict} from '../data/paraguayDistricts';
import {apiUrl} from '../utils/apiBase';
import {
  fetchGeoglowsDirectFromApi,
  GeoglowsDailyPoint,
  GeoglowsResponse,
  parseJsonResponseSafe,
} from '../utils/geoglowsClient';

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
  estimatedWaterMsnm: number | null;
  alertStatus: 'Crítico' | 'Alerta' | 'Normal' | 'Bajo';
}

interface DmhResponse {
  source: string;
  sourceUrl: string;
  stations: DmhStationReading[];
  fetchedAt: string;
  cached: boolean;
  staleCache?: boolean;
}

interface GlofasPoint {
  date: string;
  dischargeM3s: number | null;
  meanM3s: number | null;
  maxM3s: number | null;
  isForecast: boolean;
}

interface GlofasResponse {
  source: string;
  gridLat: number;
  gridLon: number;
  gridElevationM: number | null;
  todayDate: string;
  currentDischargeM3s: number | null;
  prevDischargeM3s: number | null;
  forecastPeakM3s: number | null;
  series: GlofasPoint[];
  fetchedAt: string;
}

export interface LiveHydroSummary {
  dmhStation?: string;
  dmhRiver?: string;
  dmhDate?: string;
  dmhLevelM?: number | null;
  dmhVariationCm?: number | null;
  dmhAlertStatus?: string;
  dmhEstimatedWaterMsnm?: number | null;
  dmhStaleCache?: boolean;
  glofasDischargeM3s?: number | null;
  glofasForecastPeakM3s?: number | null;
  glofasTodayDate?: string;
  glofasGridCoords?: string;
  geoglowsRiverId?: number | null;
  geoglowsCurrentAvgM3s?: number | null;
  geoglowsForecastPeakAvgM3s?: number | null;
  geoglowsForecastPeakMaxM3s?: number | null;
  geoglowsReturnPeriodT2M3s?: number | null;
  geoglowsReturnPeriodT10M3s?: number | null;
  geoglowsAlertLevel?: string;
  geoglowsAlertLabel?: string;
}

interface HydrologyLivePanelProps {
  district: ParaguayDistrict;
  currentBaselineM: number;
  onApplyWaterBaseline: (newBaselineM: number, note: string) => void;
  onLiveSummaryChange?: (summary: LiveHydroSummary) => void;
}

function normalizeName(s: string): string {
  return s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .trim();
}

const DISTRICT_TO_STATION_PREF: Record<string, string[]> = {
  asuncion: ['asuncion'],
  lambare: ['ita enramada', 'asuncion'],
  'mariano-roque-alonso': ['asuncion'],
  limpio: ['asuncion'],
  'villa-hayes': ['asuncion'],
  luque: ['asuncion'],
  'san-lorenzo': ['asuncion'],
  'fernando-de-la-mora': ['asuncion'],
  capiata: ['asuncion'],
  nemby: ['ita enramada', 'villeta'],
  villeta: ['villeta', 'ita enramada'],
  pilar: ['pilar', 'humaita', 'alberdi'],
  concepcion: ['concepcion'],
  'fuerte-olimpo': ['fuerte olimpo', 'bahia negra'],
  'san-pedro-del-ycuamandyyu': ['puerto antequera', 'concepcion'],
  encarnacion: ['encarnacion'],
  ayolas: ['coratei', 'panchito lopez'],
};

export const HydrologyLivePanel: React.FC<HydrologyLivePanelProps> = ({
  district,
  currentBaselineM,
  onApplyWaterBaseline,
  onLiveSummaryChange,
}) => {
  const [dmhData, setDmhData] = useState<DmhResponse | null>(null);
  const [dmhLoading, setDmhLoading] = useState<boolean>(true);
  const [dmhError, setDmhError] = useState<string | null>(null);
  const [selectedStationCode, setSelectedStationCode] = useState<string>('');

  const [glofasData, setGlofasData] = useState<GlofasResponse | null>(null);
  const [glofasLoading, setGlofasLoading] = useState<boolean>(true);
  const [glofasError, setGlofasError] = useState<string | null>(null);
  const [selectedGlofasIdx, setSelectedGlofasIdx] = useState<number | null>(null);

  const [geoglowsData, setGeoglowsData] = useState<GeoglowsResponse | null>(null);
  const [geoglowsLoading, setGeoglowsLoading] = useState<boolean>(true);
  const [geoglowsRetroLoading, setGeoglowsRetroLoading] = useState<boolean>(false);
  const [geoglowsError, setGeoglowsError] = useState<string | null>(null);
  const [selectedGeoglowsIdx, setSelectedGeoglowsIdx] = useState<number | null>(null);

  const dmhGenRef = useRef<number>(0);
  const glofasGenRef = useRef<number>(0);
  const glofasAbortRef = useRef<AbortController | null>(null);
  const loadedCoordsKeyRef = useRef<string>('');

  const loadDmh = useCallback(async () => {
    const gen = ++dmhGenRef.current;
    setDmhLoading(true);
    setDmhError(null);
    try {
      const resp = await fetch(apiUrl('/api/hydrology/dmh'));
      const json = (await resp.json()) as DmhResponse & {error?: string};
      if (gen !== dmhGenRef.current) return;
      if (!resp.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${resp.status}`);
      }
      setDmhData(json);
    } catch (err) {
      if (gen !== dmhGenRef.current) return;
      setDmhError(
        err instanceof Error
          ? err.message
          : 'No se pudo conectar con estaciones DMH'
      );
    } finally {
      if (gen === dmhGenRef.current) {
        setDmhLoading(false);
      }
    }
  }, []);

  const loadGlofas = useCallback(async (lat: number, lon: number) => {
    glofasAbortRef.current?.abort();
    const controller = new AbortController();
    glofasAbortRef.current = controller;
    const gen = ++glofasGenRef.current;

    setGlofasLoading(true);
    setGlofasError(null);
    try {
      const resp = await fetch(
        apiUrl(
          `/api/hydrology/glofas?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
        ),
        {signal: controller.signal}
      );
      const json = (await resp.json()) as GlofasResponse & {error?: string};
      if (gen !== glofasGenRef.current || controller.signal.aborted) return;
      if (!resp.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${resp.status}`);
      }
      setGlofasData(json);
    } catch (err) {
      if (controller.signal.aborted || gen !== glofasGenRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setGlofasError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar caudal GloFAS'
      );
    } finally {
      if (gen === glofasGenRef.current) {
        setGlofasLoading(false);
      }
    }
  }, []);

  const loadGeoglows = useCallback(
    async (lat: number, lon: number, signal?: AbortSignal) => {
      setGeoglowsLoading(true);
      setGeoglowsRetroLoading(false);
      setGeoglowsError(null);
      let usedDirectApi = false;

      const fetchStage = async (
        includeHistory: boolean,
        riverId?: number
      ): Promise<GeoglowsResponse> => {
        if (!usedDirectApi) {
          try {
            const qs = new URLSearchParams({
              lat: String(lat),
              lon: String(lon),
            });
            if (riverId) qs.set('riverId', String(riverId));
            if (includeHistory) qs.set('includeHistory', '1');

            const resp = await fetch(
              apiUrl(`/api/hydrology/geoglows?${qs.toString()}`),
              {signal}
            );
            const json = await parseJsonResponseSafe<
              GeoglowsResponse & {error?: string}
            >(resp);
            if (!resp.ok || json.error) {
              if (resp.status === 404) {
                throw new Error('HTTP 404');
              }
              throw new Error(json.error ?? `HTTP ${resp.status}`);
            }
            return json;
          } catch (err) {
            if (signal?.aborted) throw err;
            usedDirectApi = true;
          }
        }
        return fetchGeoglowsDirectFromApi({
          lat,
          lon,
          riverId,
          includeHistory,
          signal,
        });
      };

      try {
        const json = await fetchStage(false);
        if (signal?.aborted) return;
        setGeoglowsData(json);
        setGeoglowsLoading(false);

        if (json.returnPeriodsPending && !json.returnPeriods) {
          setGeoglowsRetroLoading(true);
          try {
            const fullJson = await fetchStage(true, json.riverId);
            if (!signal?.aborted && fullJson.riverId === json.riverId) {
              setGeoglowsData(fullJson);
            }
          } catch {
            // Keep fast forecast visible even if retrospective ERA5 times out
          } finally {
            if (!signal?.aborted) setGeoglowsRetroLoading(false);
          }
        }
      } catch (err) {
        if (signal?.aborted) return;
        setGeoglowsError(
          err instanceof Error
            ? err.message
            : 'No se pudo consultar GEOGLOWS v2'
        );
        setGeoglowsLoading(false);
      }
    },
    []
  );

  useEffect(() => {
    loadDmh();
  }, [loadDmh]);

  useEffect(() => {
    const key = `${district.lat.toFixed(4)},${district.lon.toFixed(4)}`;
    if (loadedCoordsKeyRef.current !== key) {
      loadedCoordsKeyRef.current = key;
      setGlofasData(null);
      setGlofasError(null);
      setSelectedGlofasIdx(null);
      setGeoglowsData(null);
      setGeoglowsError(null);
      setSelectedGeoglowsIdx(null);
      setGlofasLoading(true);
      setGeoglowsLoading(true);
    }
    loadGlofas(district.lat, district.lon);
    const controller = new AbortController();
    void loadGeoglows(district.lat, district.lon, controller.signal);
    return () => {
      controller.abort();
      glofasGenRef.current += 1;
      glofasAbortRef.current?.abort();
    };
  }, [district.lat, district.lon, loadGlofas, loadGeoglows]);

  useEffect(() => {
    if (!dmhData?.stations.length) return;
    const prefs = DISTRICT_TO_STATION_PREF[district.id] ?? ['asuncion'];
    const match =
      prefs
        .map((pref) =>
          dmhData.stations.find((s) => normalizeName(s.station) === pref)
        )
        .find(Boolean) ??
      dmhData.stations.find((s) =>
        normalizeName(s.river).includes('paraguay')
      ) ??
      dmhData.stations[0];
    if (match) {
      setSelectedStationCode(match.code);
    }
  }, [district.id, dmhData]);

  const activeStation = useMemo(() => {
    if (!dmhData?.stations.length) return null;
    return (
      dmhData.stations.find((s) => s.code === selectedStationCode) ??
      dmhData.stations[0]
    );
  }, [dmhData, selectedStationCode]);

  const riverFilteredStations = useMemo(() => {
    if (!dmhData?.stations) return [];
    return dmhData.stations;
  }, [dmhData]);

  const appliedDeltaM =
    activeStation?.estimatedWaterMsnm !== null &&
    activeStation?.estimatedWaterMsnm !== undefined
      ? Math.abs(currentBaselineM - activeStation.estimatedWaterMsnm)
      : null;

  const isApplied = appliedDeltaM !== null && appliedDeltaM < 0.06;

  const chartGeometry = useMemo(() => {
    const pts = (glofasData?.series ?? []).filter(
      (p): p is GlofasPoint & {dischargeM3s: number} =>
        typeof p.dischargeM3s === 'number'
    );
    if (pts.length < 2) return null;

    const width = 520;
    const height = 128;
    const padLeft = 48;
    const padRight = 14;
    const padTop = 14;
    const padBottom = 22;

    const vals = pts.map((p) => p.dischargeM3s);
    const minVal = Math.min(...vals);
    const maxVal = Math.max(...vals);
    const span = Math.max(10, maxVal - minVal);
    const yMin = Math.max(0, minVal - span * 0.15);
    const yMax = maxVal + span * 0.15;

    const toX = (i: number) =>
      padLeft + (i / (pts.length - 1)) * (width - padLeft - padRight);
    const toY = (v: number) =>
      height -
      padBottom -
      ((v - yMin) / Math.max(1, yMax - yMin)) * (height - padTop - padBottom);

    const allCoords = pts.map((pt, idx) => ({
      x: toX(idx),
      y: toY(pt.dischargeM3s),
      pt,
      idx,
    }));

    const obsPts = allCoords.filter((c) => !c.pt.isForecast);
    const fcPtsRaw = allCoords.filter((c) => c.pt.isForecast);
    const fcPts =
      fcPtsRaw.length > 0 && obsPts.length > 0
        ? [obsPts[obsPts.length - 1], ...fcPtsRaw]
        : fcPtsRaw;

    const obsPath = obsPts
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');
    const fcPath = fcPts
      .map((c, idx) => `${idx === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.y.toFixed(1)}`)
      .join(' ');

    const todayCoord = obsPts[obsPts.length - 1] ?? null;

    return {
      width,
      height,
      padLeft,
      padRight,
      padBottom,
      yMin,
      yMax,
      allCoords,
      obsPath,
      fcPath,
      todayCoord,
      firstDate: pts[0].date.slice(5),
      lastDate: pts[pts.length - 1].date.slice(5),
    };
  }, [glofasData]);

  const geoglowsChart = useMemo(() => {
    const pts = (geoglowsData?.dailySeries ?? []).filter(
      (p): p is GeoglowsDailyPoint & {avgM3s: number} =>
        typeof p.avgM3s === 'number'
    );
    if (pts.length < 2) return null;

    const width = 680;
    const height = 148;
    const padLeft = 52;
    const padRight = 16;
    const padTop = 14;
    const padBottom = 24;

    const rp = geoglowsData?.returnPeriods ?? null;
    const upperVals = pts.flatMap((p) => [
      p.p75M3s ?? p.avgM3s,
      p.highResM3s ?? p.avgM3s,
      p.avgM3s,
    ]);
    if (rp) {
      upperVals.push(rp.t2M3s);
      if (rp.t10M3s <= Math.max(...upperVals) * 2.2) {
        upperVals.push(rp.t10M3s);
      }
    }
    const minVal = Math.min(...pts.map((p) => p.minM3s ?? p.avgM3s));
    const maxVal = Math.max(...upperVals);
    const span = Math.max(1, maxVal - minVal);
    const yMin = Math.max(0, minVal - span * 0.08);
    const yMax = maxVal + span * 0.14;

    const toX = (i: number) =>
      padLeft + (i / (pts.length - 1)) * (width - padLeft - padRight);
    const toY = (v: number) =>
      height -
      padBottom -
      ((v - yMin) / Math.max(0.1, yMax - yMin)) * (height - padTop - padBottom);

    const coords = pts.map((pt, idx) => {
      const avg = pt.avgM3s;
      const p25 = pt.p25M3s ?? avg;
      const p75 = pt.p75M3s ?? avg;
      const min = pt.minM3s ?? p25;
      const max = Math.min(yMax * 1.15, pt.maxM3s ?? p75);
      return {
        idx,
        pt,
        x: toX(idx),
        yAvg: toY(avg),
        yP25: toY(p25),
        yP75: toY(p75),
        yMin: toY(min),
        yMax: toY(Math.min(yMax, max)),
        yHighRes: pt.highResM3s != null ? toY(Math.min(yMax, pt.highResM3s)) : null,
      };
    });

    const avgPath = coords
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${c.yAvg.toFixed(1)}`)
      .join(' ');
    const highResPath = coords
      .filter((c) => c.yHighRes !== null)
      .map((c, i) => `${i === 0 ? 'M' : 'L'}${c.x.toFixed(1)},${(c.yHighRes ?? c.yAvg).toFixed(1)}`)
      .join(' ');

    const iqrPolygon = [
      ...coords.map((c) => `${c.x.toFixed(1)},${c.yP75.toFixed(1)}`),
      ...[...coords].reverse().map((c) => `${c.x.toFixed(1)},${c.yP25.toFixed(1)}`),
    ].join(' ');

    const outerPolygon = [
      ...coords.map((c) => `${c.x.toFixed(1)},${c.yMax.toFixed(1)}`),
      ...[...coords].reverse().map((c) => `${c.x.toFixed(1)},${c.yMin.toFixed(1)}`),
    ].join(' ');

    const t2Y =
      rp && rp.t2M3s >= yMin && rp.t2M3s <= yMax ? toY(rp.t2M3s) : null;
    const t10Y =
      rp && rp.t10M3s >= yMin && rp.t10M3s <= yMax ? toY(rp.t10M3s) : null;

    return {
      width,
      height,
      padLeft,
      padRight,
      padBottom,
      yMin,
      yMax,
      coords,
      avgPath,
      highResPath,
      iqrPolygon,
      outerPolygon,
      t2Y,
      t10Y,
      t2Val: rp?.t2M3s ?? null,
      t10Val: rp?.t10M3s ?? null,
      firstDate: pts[0].date.slice(5),
      lastDate: pts[pts.length - 1].date.slice(5),
    };
  }, [geoglowsData]);

  useEffect(() => {
    setSelectedGlofasIdx(null);
  }, [district.id, glofasData?.fetchedAt]);

  useEffect(() => {
    setSelectedGeoglowsIdx(null);
  }, [district.id, geoglowsData?.fetchedAt]);

  useEffect(() => {
    if (!onLiveSummaryChange) return;
    onLiveSummaryChange({
      dmhStation: activeStation?.station,
      dmhRiver: activeStation?.river,
      dmhDate: activeStation?.date,
      dmhLevelM: activeStation?.levelM ?? null,
      dmhVariationCm: activeStation?.variationCm ?? null,
      dmhAlertStatus: activeStation?.alertStatus,
      dmhEstimatedWaterMsnm: activeStation?.estimatedWaterMsnm ?? null,
      dmhStaleCache: Boolean(dmhData?.staleCache),
      glofasDischargeM3s: glofasData?.currentDischargeM3s ?? null,
      glofasForecastPeakM3s: glofasData?.forecastPeakM3s ?? null,
      glofasTodayDate: glofasData?.todayDate,
      glofasGridCoords: glofasData
        ? `${glofasData.gridLat.toFixed(3)}, ${glofasData.gridLon.toFixed(3)}`
        : undefined,
      geoglowsRiverId: geoglowsData?.riverId ?? null,
      geoglowsCurrentAvgM3s: geoglowsData?.currentAvgM3s ?? null,
      geoglowsForecastPeakAvgM3s: geoglowsData?.forecastPeakAvgM3s ?? null,
      geoglowsForecastPeakMaxM3s: geoglowsData?.forecastPeakMaxM3s ?? null,
      geoglowsReturnPeriodT2M3s: geoglowsData?.returnPeriods?.t2M3s ?? null,
      geoglowsReturnPeriodT10M3s: geoglowsData?.returnPeriods?.t10M3s ?? null,
      geoglowsAlertLevel: geoglowsData?.alert?.level,
      geoglowsAlertLabel: geoglowsData?.alert?.label,
    });
  }, [activeStation, dmhData?.staleCache, glofasData, geoglowsData, onLiveSummaryChange]);

  const dischargeDeltaPct = useMemo(() => {
    if (
      glofasData?.currentDischargeM3s == null ||
      glofasData?.prevDischargeM3s == null ||
      glofasData.prevDischargeM3s === 0
    ) {
      return null;
    }
    return (
      ((glofasData.currentDischargeM3s - glofasData.prevDischargeM3s) /
        glofasData.prevDischargeM3s) *
      100
    );
  }, [glofasData]);

  return (
    <section
      id="hidrologia-tiempo-real"
      className="scroll-mt-20 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden"
    >
      <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
        <div className="flex items-center gap-2.5">
          <Waves className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Hidrología en Tiempo Real · Cuenca y Subcuencas (DMH + GloFAS v4 + GEOGLOWS v2)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Lecturas oficiales DMH, pronóstico fluvial GloFAS a 14 d y ensamble GEOGLOWS TDX-Hydro (51 miembros) con períodos de retorno
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            loadDmh();
            loadGlofas(district.lat, district.lon);
            void loadGeoglows(district.lat, district.lon);
          }}
          disabled={dmhLoading || glofasLoading || geoglowsLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${dmhLoading || glofasLoading || geoglowsLoading ? 'animate-spin' : ''}`}
            aria-hidden="true"
          />
          Actualizar lecturas
        </button>
      </div>

      <div className="grid grid-cols-1 xl:grid-cols-12">
        {/* Left: Official DMH Station Reading */}
        <div className="xl:col-span-6 p-4 border-b xl:border-b-0 xl:border-r border-slate-200 dark:border-slate-800 flex flex-col justify-between gap-4">
          <div className="space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                1. Estación Hidrométrica DMH / DINAC
              </span>
              {dmhData && (
                <select
                  aria-label="Seleccionar estación DMH"
                  value={activeStation?.code ?? ''}
                  onChange={(e) => setSelectedStationCode(e.target.value)}
                  className="px-2.5 py-1 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
                >
                  {riverFilteredStations.map((st) => (
                    <option key={st.id} value={st.code}>
                      {st.station} · {st.river}
                    </option>
                  ))}
                </select>
              )}
            </div>

            {dmhData?.staleCache && (
              <div className="px-3 py-1.5 rounded border border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/50 text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-1.5">
                <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
                <span>
                  Portal DMH temporalmente inaccesible — mostrando caché de respaldo (
                  {dmhData.fetchedAt
                    ? new Date(dmhData.fetchedAt).toLocaleString('es-PY', {
                        dateStyle: 'short',
                        timeStyle: 'short',
                      })
                    : 'lectura previa'}
                  ).
                </span>
              </div>
            )}

            {dmhLoading && !dmhData ? (
              <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
                Consultando niveles oficiales en meteorologia.gov.py...
              </div>
            ) : dmhError && !dmhData ? (
              <div className="p-4 border border-red-200 dark:border-red-900/60 rounded-md bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-2">
                <span>No se pudo obtener la tabla DMH: {dmhError}</span>
                <button
                  type="button"
                  onClick={() => void loadDmh()}
                  className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-800 text-red-800 dark:text-red-300 border border-red-300 dark:border-red-800 rounded hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer"
                >
                  Reintentar
                </button>
              </div>
            ) : activeStation ? (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-800/50 p-3.5 space-y-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div>
                    <div className="text-sm font-bold text-slate-900 dark:text-slate-100">
                      Puerto / Estación {activeStation.station}
                    </div>
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                      {activeStation.river} · Fecha DMH: {activeStation.date}
                    </div>
                  </div>

                  <span
                    className={`inline-flex items-center gap-1.5 px-2.5 py-1 text-xs font-semibold rounded border whitespace-nowrap ${
                      activeStation.alertStatus === 'Crítico'
                        ? 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border-red-300 dark:border-red-800'
                        : activeStation.alertStatus === 'Alerta'
                          ? 'bg-orange-50 dark:bg-orange-950/50 text-orange-800 dark:text-orange-200 border-orange-300 dark:border-orange-800'
                          : activeStation.alertStatus === 'Bajo'
                            ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800'
                            : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800'
                    }`}
                  >
                    {activeStation.alertStatus === 'Crítico' ||
                    activeStation.alertStatus === 'Alerta' ? (
                      <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
                    ) : (
                      <CheckCircle2 className="w-3.5 h-3.5" aria-hidden="true" />
                    )}
                    Estado: {activeStation.alertStatus}
                  </span>
                </div>

                <div className="grid grid-cols-3 gap-3 py-2 border-y border-slate-200 dark:border-slate-700">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Nivel en regla</div>
                    <div className="text-xl font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                      {activeStation.levelM !== null
                        ? `${activeStation.levelM.toFixed(2)} m`
                        : 'S/D'}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Variación 24h</div>
                    <div
                      className={`text-xl font-mono font-bold tabular-nums mt-0.5 inline-flex items-center gap-1 ${
                        (activeStation.variationCm ?? 0) > 0
                          ? 'text-red-700 dark:text-red-400'
                          : (activeStation.variationCm ?? 0) < 0
                            ? 'text-emerald-700 dark:text-emerald-400'
                            : 'text-slate-700 dark:text-slate-300'
                      }`}
                    >
                      {activeStation.variationCm !== null ? (
                        <>
                          {activeStation.variationCm > 0 ? (
                            <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                          ) : activeStation.variationCm < 0 ? (
                            <ArrowDownRight className="w-4 h-4" aria-hidden="true" />
                          ) : null}
                          {activeStation.variationCm > 0 ? '+' : ''}
                          {activeStation.variationCm} cm
                        </>
                      ) : (
                        'S/D'
                      )}
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">Cota espejo agua</div>
                    <div className="text-xl font-mono font-bold tabular-nums text-sky-800 dark:text-sky-400 mt-0.5">
                      {activeStation.estimatedWaterMsnm !== null
                        ? `${activeStation.estimatedWaterMsnm.toFixed(2)} m`
                        : 'S/D'}
                    </div>
                  </div>
                </div>

                <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-600 dark:text-slate-400">
                  <div>Mín. hist.: {activeStation.minHistory}</div>
                  <div className="text-right">Máx. hist.: {activeStation.maxHistory}</div>
                </div>
              </div>
            ) : null}
          </div>

          {activeStation?.estimatedWaterMsnm != null && (
            <div className="flex flex-wrap items-center justify-between gap-3 pt-1">
              <span className="text-[11px] text-slate-500 dark:text-slate-400">
                Cero hidrométrico ref.:{' '}
                <strong className="font-mono text-slate-700 dark:text-slate-200">
                  {activeStation.gaugeZeroMsnm !== null
                    ? `${Math.abs(activeStation.gaugeZeroMsnm - 54.1073) < 0.0005 ? '54.1073' : activeStation.gaugeZeroMsnm.toFixed(2)} m s.n.m.`
                    : 'S/D'}
                </strong>
                {activeStation.gaugeZeroSource ? ` · ${activeStation.gaugeZeroSource}` : ''}
              </span>

              <button
                type="button"
                onClick={() => {
                  if (activeStation.estimatedWaterMsnm === null) return;
                  const rounded = Number(activeStation.estimatedWaterMsnm.toFixed(2));
                  const varTxt =
                    activeStation.variationCm !== null
                      ? ` (${activeStation.variationCm > 0 ? '+' : ''}${activeStation.variationCm} cm/24h)`
                      : '';
                  onApplyWaterBaseline(
                    rounded,
                    `DMH ${activeStation.station} ${activeStation.date}: ${activeStation.levelM?.toFixed(2)} m${varTxt} ≈ ${rounded.toFixed(2)} m s.n.m.`
                  );
                }}
                className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  isApplied
                    ? 'bg-emerald-700 text-white'
                    : 'bg-sky-700 hover:bg-sky-800 text-white'
                }`}
              >
                <Droplets className="w-3.5 h-3.5" aria-hidden="true" />
                {isApplied
                  ? `Cota DMH aplicada (${currentBaselineM.toFixed(2)} m)`
                  : `Calibrar análisis a ${activeStation.estimatedWaterMsnm.toFixed(2)} m s.n.m.`}
              </button>
            </div>
          )}
        </div>

        {/* Right: Copernicus GloFAS River Discharge + 14-day Forecast */}
        <div className="xl:col-span-6 p-4 flex flex-col justify-between gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              2. Caudal Fluvial y Pronóstico 14 días (Copernicus GloFAS v4)
            </span>
            {glofasData && (
              <span className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                Celda cauce: {glofasData.gridLat.toFixed(3)}, {glofasData.gridLon.toFixed(3)}
              </span>
            )}
          </div>

          {glofasLoading && !glofasData ? (
            <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-800/50 text-xs text-slate-500 dark:text-slate-400">
              Consultando hidrograma GloFAS para {district.name}...
            </div>
          ) : glofasError && !glofasData ? (
            <div className="p-4 border border-red-200 dark:border-red-900/60 rounded-md bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200">
              No se pudo consultar GloFAS: {glofasError}
            </div>
          ) : glofasData ? (
            <>
              <div className="grid grid-cols-3 gap-3 border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50 dark:bg-slate-800/50 px-3.5 py-2.5">
                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Caudal hoy</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                    {glofasData.currentDischargeM3s !== null
                      ? `${Math.round(glofasData.currentDischargeM3s).toLocaleString('es-PY')}`
                      : 'S/D'}
                    <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">m³/s</span>
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Tendencia 24h</div>
                  <div
                    className={`text-lg font-mono font-bold tabular-nums ${
                      (dischargeDeltaPct ?? 0) > 1
                        ? 'text-red-700 dark:text-red-400'
                        : (dischargeDeltaPct ?? 0) < -1
                          ? 'text-emerald-700 dark:text-emerald-400'
                          : 'text-slate-700 dark:text-slate-300'
                    }`}
                  >
                    {dischargeDeltaPct !== null
                      ? `${dischargeDeltaPct > 0 ? '+' : ''}${dischargeDeltaPct.toFixed(1)}%`
                      : 'S/D'}
                  </div>
                </div>

                <div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">Pico pronóstico 14d</div>
                  <div className="text-lg font-mono font-bold tabular-nums text-sky-800 dark:text-sky-400">
                    {glofasData.forecastPeakM3s !== null
                      ? `${Math.round(glofasData.forecastPeakM3s).toLocaleString('es-PY')}`
                      : 'S/D'}
                    <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">m³/s</span>
                  </div>
                </div>
              </div>

              {chartGeometry && (() => {
                const activePt =
                  selectedGlofasIdx !== null
                    ? chartGeometry.allCoords[selectedGlofasIdx] ?? null
                    : null;
                const activeLeftPct = activePt
                  ? (activePt.x / chartGeometry.width) * 100
                  : 50;
                const activeTopPct = activePt
                  ? (activePt.y / chartGeometry.height) * 100
                  : 50;

                return (
                  <div className="relative border border-slate-200 dark:border-slate-800 rounded-md p-2.5 bg-white dark:bg-slate-950/60">
                    <svg
                      viewBox={`0 0 ${chartGeometry.width} ${chartGeometry.height}`}
                      className="w-full h-28 block"
                      aria-label="Hidrograma de caudal GloFAS (clic para ver detalle)"
                    >
                      <line
                        x1={chartGeometry.padLeft}
                        y1={14}
                        x2={chartGeometry.width - chartGeometry.padRight}
                        y2={14}
                        className="stroke-slate-200 dark:stroke-slate-800"
                        strokeWidth="1"
                      />
                      <line
                        x1={chartGeometry.padLeft}
                        y1={chartGeometry.height - chartGeometry.padBottom}
                        x2={chartGeometry.width - chartGeometry.padRight}
                        y2={chartGeometry.height - chartGeometry.padBottom}
                        className="stroke-slate-300 dark:stroke-slate-700"
                        strokeWidth="1"
                      />
                      <text
                        x={chartGeometry.padLeft - 6}
                        y={18}
                        textAnchor="end"
                        className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                      >
                        {Math.round(chartGeometry.yMax)}
                      </text>
                      <text
                        x={chartGeometry.padLeft - 6}
                        y={chartGeometry.height - chartGeometry.padBottom}
                        textAnchor="end"
                        className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                      >
                        {Math.round(chartGeometry.yMin)}
                      </text>

                      {chartGeometry.obsPath && (
                        <path
                          d={chartGeometry.obsPath}
                          fill="none"
                          stroke="#0284c7"
                          strokeWidth="2.2"
                        />
                      )}
                      {chartGeometry.fcPath && (
                        <path
                          d={chartGeometry.fcPath}
                          fill="none"
                          stroke="#7c3aed"
                          strokeWidth="2"
                          strokeDasharray="4 3"
                        />
                      )}
                      {chartGeometry.todayCoord && (
                        <circle
                          cx={chartGeometry.todayCoord.x}
                          cy={chartGeometry.todayCoord.y}
                          r="3.5"
                          fill="#0284c7"
                          stroke="#ffffff"
                          strokeWidth="1.5"
                        />
                      )}

                      {chartGeometry.allCoords.map((c) => {
                        const isSel = selectedGlofasIdx === c.idx;
                        return (
                          <g
                            key={c.pt.date}
                            onClick={() =>
                              setSelectedGlofasIdx((prev) =>
                                prev === c.idx ? null : c.idx
                              )
                            }
                            className="cursor-pointer"
                          >
                            <circle
                              cx={c.x}
                              cy={c.y}
                              r="9"
                              fill="transparent"
                            />
                            <circle
                              cx={c.x}
                              cy={c.y}
                              r={isSel ? '4' : '2.2'}
                              fill={c.pt.isForecast ? '#7c3aed' : '#0284c7'}
                              stroke="#ffffff"
                              strokeWidth="1"
                              opacity={isSel ? 1 : 0.75}
                            />
                          </g>
                        );
                      })}

                      <text
                        x={chartGeometry.padLeft}
                        y={chartGeometry.height - 6}
                        className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                      >
                        {chartGeometry.firstDate} (-7d)
                      </text>
                      {chartGeometry.todayCoord && (
                        <text
                          x={chartGeometry.todayCoord.x}
                          y={chartGeometry.height - 6}
                          textAnchor="middle"
                          className="fill-sky-700 dark:fill-sky-400 text-[10px] font-mono font-semibold"
                        >
                          Hoy
                        </text>
                      )}
                      <text
                        x={chartGeometry.width - chartGeometry.padRight}
                        y={chartGeometry.height - 6}
                        textAnchor="end"
                        className="fill-violet-700 dark:fill-violet-400 text-[10px] font-mono"
                      >
                        {chartGeometry.lastDate} (+14d)
                      </text>
                    </svg>

                    {activePt && (
                      <div
                        style={{
                          left: `${Math.max(14, Math.min(86, activeLeftPct))}%`,
                          top: `${activeTopPct}%`,
                        }}
                        className={`absolute z-20 w-56 bg-white/98 dark:bg-slate-900/98 border border-slate-300 dark:border-slate-700 shadow-lg rounded-md p-2.5 text-[11px] -translate-x-1/2 ${
                          activeTopPct < 52
                            ? 'translate-y-3'
                            : '-translate-y-[calc(100%+10px)]'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-slate-200 dark:border-slate-800">
                          <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                            {activePt.pt.date}{' '}
                            {activePt.pt.isForecast ? '(Pronóstico)' : '(Observado)'}
                          </span>
                          <button
                            type="button"
                            onClick={() => setSelectedGlofasIdx(null)}
                            aria-label="Cerrar detalle de caudal"
                            className="text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 cursor-pointer"
                          >
                            <X className="w-3.5 h-3.5" aria-hidden="true" />
                          </button>
                        </div>
                        <div className="space-y-0.5 font-mono text-slate-800 dark:text-slate-200">
                          <div>
                            Caudal:{' '}
                            <strong>
                              {Math.round(activePt.pt.dischargeM3s).toLocaleString('es-PY')}{' '}
                              m³/s
                            </strong>
                          </div>
                          {activePt.pt.maxM3s !== null && (
                            <div className="text-slate-600 dark:text-slate-400">
                              Máx. diario:{' '}
                              {Math.round(activePt.pt.maxM3s).toLocaleString('es-PY')} m³/s
                            </div>
                          )}
                        </div>
                      </div>
                    )}
                  </div>
                );
              })()}
            </>
          ) : null}
        </div>
      </div>

      {/* Bottom: GEOGLOWS v2 Local Reach (Plain-language forecast + historical comparison) */}
      <div className="p-4 border-t border-slate-200 dark:border-slate-800 bg-slate-50/60 dark:bg-slate-950/40 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
              3. Pronóstico de Arroyos y Cauces Locales · GEOGLOWS
            </span>
            <p className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              Estimación de cuánta agua bajará por los arroyos de {district.name} en los próximos 15 días, comparada con crecidas desde 1940
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            {geoglowsData?.riverId && (
              <span className="text-[11px] font-mono px-2 py-0.5 rounded bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 text-slate-600 dark:text-slate-400">
                Tramo #{geoglowsData.riverId}
              </span>
            )}
            {geoglowsData?.alert && (
              <span
                className={`inline-flex items-center gap-1 px-2.5 py-0.5 text-[11px] font-semibold rounded border ${
                  geoglowsData.alert.severity === 't25' || geoglowsData.alert.severity === 't10'
                    ? 'bg-red-50 dark:bg-red-950/50 text-red-800 dark:text-red-200 border-red-300 dark:border-red-800'
                    : geoglowsData.alert.severity === 't5' || geoglowsData.alert.severity === 't2'
                      ? 'bg-amber-50 dark:bg-amber-950/50 text-amber-800 dark:text-amber-200 border-amber-300 dark:border-amber-800'
                      : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-200 border-emerald-300 dark:border-emerald-800'
                }`}
              >
                {geoglowsData.alert.level}: {geoglowsData.alert.label}
              </span>
            )}
          </div>
        </div>

        {geoglowsLoading && !geoglowsData ? (
          <div className="p-4 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900 text-xs text-slate-500 dark:text-slate-400">
            Consultando pronóstico de lluvia y escurrimiento para los arroyos de {district.name}...
          </div>
        ) : geoglowsError && !geoglowsData ? (
          <div className="p-4 border border-red-200 dark:border-red-900/60 rounded-md bg-red-50 dark:bg-red-950/40 text-xs text-red-800 dark:text-red-200 flex flex-wrap items-center justify-between gap-2">
            <span>No se pudo consultar el pronóstico local: {geoglowsError}</span>
            <button
              type="button"
              onClick={() => void loadGeoglows(district.lat, district.lon)}
              className="px-2.5 py-1 text-[11px] font-semibold bg-white dark:bg-slate-800 text-red-800 dark:text-red-300 border border-red-300 dark:border-red-800 rounded hover:bg-red-100 cursor-pointer"
            >
              Reintentar
            </button>
          </div>
        ) : geoglowsData ? (
          <>
            {(() => {
              const cur = geoglowsData.currentAvgM3s ?? 0;
              const peak = geoglowsData.forecastPeakAvgM3s ?? 0;
              const maxScen = geoglowsData.forecastPeakMaxM3s ?? 0;
              const peakDateTxt = geoglowsData.forecastPeakDate
                ? geoglowsData.forecastPeakDate.slice(5).split('-').reverse().join('/')
                : 'los próximos días';
              const rp = geoglowsData.returnPeriods;

              let plainSummary = `El caudal esperado para los próximos 15 días se mantiene estable y sin señales de crecida importante en ${district.name}.`;
              if (rp && peak >= rp.t10M3s) {
                plainSummary = `Se espera una crecida fuerte alrededor del ${peakDateTxt} (hasta ${peak.toLocaleString('es-PY', {maximumFractionDigits: 1})} m³/s), un volumen que solo suele verse cada 10 años o más.`;
              } else if (rp && peak >= rp.t2M3s) {
                plainSummary = `Hoy el cauce está bajo (${cur.toLocaleString('es-PY', {maximumFractionDigits: 1})} m³/s), pero se espera una subida importante alrededor del ${peakDateTxt} (hasta ${peak.toLocaleString('es-PY', {maximumFractionDigits: 1})} m³/s), similar a las crecidas que ocurren cada 2 a 5 años.`;
              } else if (rp && maxScen >= rp.t2M3s) {
                plainSummary = `El pronóstico principal es tranquilo (pico de ${peak.toLocaleString('es-PY', {maximumFractionDigits: 1})} m³/s), aunque si se dieran las lluvias más intensas previstas el caudal podría subir temporalmente alrededor del ${peakDateTxt}.`;
              }

              return (
                <div className="px-3.5 py-2.5 rounded-md border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs text-slate-700 dark:text-slate-300">
                  <strong className="text-slate-900 dark:text-slate-100">Lectura rápida:</strong>{' '}
                  {plainSummary}
                </div>
              );
            })()}

            <div className="grid grid-cols-1 xl:grid-cols-12 gap-3">
              <div className="xl:col-span-7 space-y-2.5">
                <div className="grid grid-cols-3 gap-2.5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900 px-3.5 py-2.5">
                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Caudal hoy
                    </div>
                    <div className="text-lg font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100">
                      {geoglowsData.currentAvgM3s != null
                        ? geoglowsData.currentAvgM3s.toLocaleString('es-PY', {
                            maximumFractionDigits: 1,
                          })
                        : 'S/D'}
                      <span className="text-[11px] font-normal text-slate-500 ml-1">m³/s</span>
                    </div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      Agua pasando ahora
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Pico esperado (15 días)
                    </div>
                    <div className="text-lg font-mono font-bold tabular-nums text-teal-700 dark:text-teal-400">
                      {geoglowsData.forecastPeakAvgM3s != null
                        ? geoglowsData.forecastPeakAvgM3s.toLocaleString('es-PY', {
                            maximumFractionDigits: 1,
                          })
                        : 'S/D'}
                      <span className="text-[11px] font-normal text-slate-500 ml-1">m³/s</span>
                    </div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      Pronóstico más probable
                    </div>
                  </div>

                  <div>
                    <div className="text-[11px] text-slate-500 dark:text-slate-400">
                      Escenario extremo
                    </div>
                    <div className="text-lg font-mono font-bold tabular-nums text-amber-700 dark:text-amber-400">
                      {geoglowsData.forecastPeakMaxM3s != null
                        ? geoglowsData.forecastPeakMaxM3s.toLocaleString('es-PY', {
                            maximumFractionDigits: 1,
                          })
                        : 'S/D'}
                      <span className="text-[11px] font-normal text-slate-500 ml-1">m³/s</span>
                    </div>
                    <div className="text-[10px] text-slate-400 dark:text-slate-500">
                      Si cae lluvia máxima
                    </div>
                  </div>
                </div>

                {geoglowsChart && (() => {
                  const activePt =
                    selectedGeoglowsIdx !== null
                      ? geoglowsChart.coords[selectedGeoglowsIdx] ?? null
                      : null;
                  const activeLeftPct = activePt
                    ? (activePt.x / geoglowsChart.width) * 100
                    : 50;
                  const activeTopPct = activePt
                    ? (activePt.yAvg / geoglowsChart.height) * 100
                    : 50;

                  return (
                    <div className="relative border border-slate-200 dark:border-slate-800 rounded-md p-2.5 bg-white dark:bg-slate-900">
                      <div className="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-[10px] text-slate-500 dark:text-slate-400">
                        <span className="font-medium text-slate-700 dark:text-slate-300">
                          Evolución próximos 15 días (toca un día para ver detalle)
                        </span>
                        <div className="flex items-center gap-3">
                          <span className="inline-flex items-center gap-1">
                            <span className="w-2.5 h-2 rounded-xs bg-teal-500/25 inline-block border border-teal-600/40" />
                            Rango probable
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-3 h-0.5 bg-teal-700 inline-block" />
                            Pronóstico
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <span className="w-3 h-0.5 border-t border-dashed border-sky-600 inline-block" />
                            Alta precisión
                          </span>
                        </div>
                      </div>

                      <svg
                        viewBox={`0 0 ${geoglowsChart.width} ${geoglowsChart.height}`}
                        className="w-full h-32 block"
                        aria-label="Pronóstico de caudal en los próximos 15 días"
                      >
                        <line
                          x1={geoglowsChart.padLeft}
                          y1={14}
                          x2={geoglowsChart.width - geoglowsChart.padRight}
                          y2={14}
                          className="stroke-slate-200 dark:stroke-slate-800"
                          strokeWidth="1"
                        />
                        <line
                          x1={geoglowsChart.padLeft}
                          y1={geoglowsChart.height - geoglowsChart.padBottom}
                          x2={geoglowsChart.width - geoglowsChart.padRight}
                          y2={geoglowsChart.height - geoglowsChart.padBottom}
                          className="stroke-slate-300 dark:stroke-slate-700"
                          strokeWidth="1"
                        />
                        <text
                          x={geoglowsChart.padLeft - 6}
                          y={18}
                          textAnchor="end"
                          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                        >
                          {geoglowsChart.yMax >= 10
                            ? Math.round(geoglowsChart.yMax)
                            : geoglowsChart.yMax.toFixed(1)}
                        </text>
                        <text
                          x={geoglowsChart.padLeft - 6}
                          y={geoglowsChart.height - geoglowsChart.padBottom}
                          textAnchor="end"
                          className="fill-slate-400 dark:fill-slate-500 text-[10px] font-mono"
                        >
                          {geoglowsChart.yMin >= 10
                            ? Math.round(geoglowsChart.yMin)
                            : geoglowsChart.yMin.toFixed(1)}
                        </text>

                        {geoglowsChart.outerPolygon && (
                          <polygon
                            points={geoglowsChart.outerPolygon}
                            fill="rgba(20, 184, 166, 0.11)"
                          />
                        )}
                        {geoglowsChart.iqrPolygon && (
                          <polygon
                            points={geoglowsChart.iqrPolygon}
                            fill="rgba(13, 148, 136, 0.24)"
                          />
                        )}

                        {geoglowsChart.t2Y !== null && (
                          <g>
                            <line
                              x1={geoglowsChart.padLeft}
                              y1={geoglowsChart.t2Y}
                              x2={geoglowsChart.width - geoglowsChart.padRight}
                              y2={geoglowsChart.t2Y}
                              stroke="#d97706"
                              strokeWidth="1"
                              strokeDasharray="4 3"
                            />
                            <text
                              x={geoglowsChart.width - geoglowsChart.padRight - 2}
                              y={geoglowsChart.t2Y - 3}
                              textAnchor="end"
                              className="fill-amber-700 dark:fill-amber-400 text-[9px] font-mono"
                            >
                              Crecida común ({geoglowsChart.t2Val?.toFixed(1)})
                            </text>
                          </g>
                        )}

                        {geoglowsChart.t10Y !== null && (
                          <g>
                            <line
                              x1={geoglowsChart.padLeft}
                              y1={geoglowsChart.t10Y}
                              x2={geoglowsChart.width - geoglowsChart.padRight}
                              y2={geoglowsChart.t10Y}
                              stroke="#dc2626"
                              strokeWidth="1"
                              strokeDasharray="3 3"
                            />
                            <text
                              x={geoglowsChart.width - geoglowsChart.padRight - 2}
                              y={geoglowsChart.t10Y - 3}
                              textAnchor="end"
                              className="fill-red-700 dark:fill-red-400 text-[9px] font-mono"
                            >
                              Crecida fuerte ({geoglowsChart.t10Val?.toFixed(1)})
                            </text>
                          </g>
                        )}

                        {geoglowsChart.highResPath && (
                          <path
                            d={geoglowsChart.highResPath}
                            fill="none"
                            stroke="#0284c7"
                            strokeWidth="1.5"
                            strokeDasharray="3 3"
                          />
                        )}
                        {geoglowsChart.avgPath && (
                          <path
                            d={geoglowsChart.avgPath}
                            fill="none"
                            stroke="#0f766e"
                            strokeWidth="2.2"
                          />
                        )}

                        {geoglowsChart.coords.map((c) => {
                          const isSel = selectedGeoglowsIdx === c.idx;
                          return (
                            <g
                              key={c.pt.date}
                              onClick={() =>
                                setSelectedGeoglowsIdx((prev) =>
                                  prev === c.idx ? null : c.idx
                                )
                              }
                              className="cursor-pointer"
                            >
                              <circle cx={c.x} cy={c.yAvg} r="9" fill="transparent" />
                              <circle
                                cx={c.x}
                                cy={c.yAvg}
                                r={isSel ? '4.2' : '2.3'}
                                fill="#0f766e"
                                stroke="#ffffff"
                                strokeWidth="1"
                              />
                            </g>
                          );
                        })}

                        <text
                          x={geoglowsChart.padLeft}
                          y={geoglowsChart.height - 6}
                          className="fill-slate-500 dark:fill-slate-400 text-[10px] font-mono"
                        >
                          {geoglowsChart.firstDate} (Hoy)
                        </text>
                        <text
                          x={geoglowsChart.width - geoglowsChart.padRight}
                          y={geoglowsChart.height - 6}
                          textAnchor="end"
                          className="fill-teal-700 dark:fill-teal-400 text-[10px] font-mono"
                        >
                          {geoglowsChart.lastDate} (+15 días)
                        </text>
                      </svg>

                      {activePt && (
                        <div
                          style={{
                            left: `${Math.max(16, Math.min(84, activeLeftPct))}%`,
                            top: `${activeTopPct}%`,
                          }}
                          className={`absolute z-20 w-64 bg-white/98 dark:bg-slate-900/98 border border-slate-300 dark:border-slate-700 shadow-lg rounded-md p-2.5 text-[11px] -translate-x-1/2 ${
                            activeTopPct < 52
                              ? 'translate-y-3'
                              : '-translate-y-[calc(100%+10px)]'
                          }`}
                        >
                          <div className="flex items-center justify-between gap-2 pb-1 mb-1 border-b border-slate-200 dark:border-slate-800">
                            <span className="font-mono font-semibold text-slate-900 dark:text-slate-100">
                              Fecha {activePt.pt.date.slice(5).split('-').reverse().join('/')}
                            </span>
                            <button
                              type="button"
                              onClick={() => setSelectedGeoglowsIdx(null)}
                              aria-label="Cerrar detalle del día"
                              className="text-slate-400 hover:text-slate-700 cursor-pointer"
                            >
                              <X className="w-3.5 h-3.5" aria-hidden="true" />
                            </button>
                          </div>
                          <div className="space-y-0.5 text-slate-700 dark:text-slate-300">
                            <div>
                              Pronóstico más probable:{' '}
                              <strong className="font-mono">
                                {activePt.pt.avgM3s?.toFixed(1)} m³/s
                              </strong>
                            </div>
                            <div>
                              Rango normal esperado:{' '}
                              <span className="font-mono">
                                {activePt.pt.p25M3s?.toFixed(1) ?? '–'} –{' '}
                                {activePt.pt.p75M3s?.toFixed(1) ?? '–'} m³/s
                              </span>
                            </div>
                            <div>
                              Máximo si llueve fuerte:{' '}
                              <span className="font-mono">
                                {activePt.pt.maxM3s?.toFixed(1) ?? '–'} m³/s
                              </span>
                            </div>
                            {activePt.pt.highResM3s !== null && (
                              <div>
                                Modelo de alta precisión:{' '}
                                <span className="font-mono">
                                  {activePt.pt.highResM3s.toFixed(1)} m³/s
                                </span>
                              </div>
                            )}
                          </div>
                        </div>
                      )}
                    </div>
                  );
                })()}
              </div>

              {/* Right: Plain-language Historical Comparison */}
              <div className="xl:col-span-5 border border-slate-200 dark:border-slate-800 rounded-md bg-white dark:bg-slate-900 p-3 flex flex-col justify-between gap-2.5">
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-semibold text-slate-800 dark:text-slate-200">
                      ¿Qué tan fuerte es frente al historial?
                    </span>
                    {geoglowsData.returnPeriods && (
                      <span className="text-[10px] font-mono text-slate-500 dark:text-slate-400">
                        {geoglowsData.returnPeriods.yearsAnalyzed} años revisados
                      </span>
                    )}
                  </div>

                  {geoglowsRetroLoading && !geoglowsData.returnPeriods ? (
                    <div className="mt-3 p-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 text-[11px] text-slate-500 dark:text-slate-400">
                      Comparando el pronóstico con 86 años de registros históricos (1940–actual)...
                    </div>
                  ) : geoglowsData.returnPeriods ? (
                    <div className="mt-2.5 space-y-2.5">
                      <div className="grid grid-cols-3 gap-2">
                        {[
                          {
                            label: 'Cada ~2 años',
                            sub: 'Crecida común',
                            val: geoglowsData.returnPeriods.t2M3s,
                          },
                          {
                            label: 'Cada ~5 años',
                            sub: 'Moderada',
                            val: geoglowsData.returnPeriods.t5M3s,
                          },
                          {
                            label: 'Cada ~10 años',
                            sub: 'Fuerte',
                            val: geoglowsData.returnPeriods.t10M3s,
                          },
                          {
                            label: 'Cada ~25 años',
                            sub: 'Muy fuerte',
                            val: geoglowsData.returnPeriods.t25M3s,
                          },
                          {
                            label: 'Cada ~50 años',
                            sub: 'Extraordinaria',
                            val: geoglowsData.returnPeriods.t50M3s,
                          },
                          {
                            label: 'Cada ~100 años',
                            sub: 'Histórica',
                            val: geoglowsData.returnPeriods.t100M3s,
                          },
                        ].map((item) => {
                          const avgExceeded =
                            (geoglowsData.forecastPeakAvgM3s ?? 0) >= item.val;
                          const maxExceeded =
                            (geoglowsData.forecastPeakMaxM3s ?? 0) >= item.val;
                          return (
                            <div
                              key={item.label}
                              className={`rounded border px-2.5 py-1.5 ${
                                avgExceeded
                                  ? 'border-red-300 dark:border-red-800 bg-red-50 dark:bg-red-950/40'
                                  : maxExceeded
                                    ? 'border-amber-300 dark:border-amber-800 bg-amber-50 dark:bg-amber-950/40'
                                    : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40'
                              }`}
                            >
                              <div className="text-[10px] font-medium text-slate-600 dark:text-slate-300">
                                {item.label}
                              </div>
                              <div className="text-xs font-mono font-bold tabular-nums text-slate-900 dark:text-slate-100 mt-0.5">
                                {item.val.toLocaleString('es-PY', {
                                  maximumFractionDigits: 1,
                                })}{' '}
                                m³/s
                              </div>
                              <div
                                className={`text-[9px] mt-0.5 font-medium ${
                                  avgExceeded
                                    ? 'text-red-700 dark:text-red-400'
                                    : maxExceeded
                                      ? 'text-amber-700 dark:text-amber-400'
                                      : 'text-slate-400 dark:text-slate-500'
                                }`}
                              >
                                {avgExceeded
                                  ? 'Superado por pronóstico'
                                  : maxExceeded
                                    ? 'Posible en lluvia máx.'
                                    : item.sub}
                              </div>
                            </div>
                          );
                        })}
                      </div>

                      <div className="grid grid-cols-3 gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[11px] text-slate-600 dark:text-slate-400">
                        <div>
                          Normal diario:{' '}
                          <strong className="font-mono text-slate-900 dark:text-slate-200">
                            {geoglowsData.returnPeriods.histMeanM3s.toLocaleString('es-PY', {
                              maximumFractionDigits: 1,
                            })}{' '}
                            m³/s
                          </strong>
                        </div>
                        <div>
                          Día lluvioso:{' '}
                          <strong className="font-mono text-slate-900 dark:text-slate-200">
                            {geoglowsData.returnPeriods.histP90M3s.toLocaleString('es-PY', {
                              maximumFractionDigits: 1,
                            })}{' '}
                            m³/s
                          </strong>
                        </div>
                        <div className="text-right">
                          Récord 1940+:{' '}
                          <strong className="font-mono text-slate-900 dark:text-slate-200">
                            {geoglowsData.returnPeriods.histMaxM3s.toLocaleString('es-PY', {
                              maximumFractionDigits: 1,
                            })}{' '}
                            m³/s
                          </strong>
                        </div>
                      </div>
                    </div>
                  ) : (
                    <div className="mt-3 text-[11px] text-slate-500 dark:text-slate-400">
                      Comparación histórica no disponible temporalmente para este tramo.
                    </div>
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-200 dark:border-slate-800 text-[10px] font-mono text-slate-500 dark:text-slate-400">
                  <span>
                    {geoglowsData.genDate
                      ? `Actualizado: ${geoglowsData.genDate.slice(0, 16).replace('T', ' ')} UTC`
                      : 'GEOGLOWS (ECMWF)'}
                  </span>
                  <span>Modelo global · geoglows.org</span>
                </div>
              </div>
            </div>
          </>
        ) : null}
      </div>
    </section>
  );
};
