import React, {useCallback, useEffect, useMemo, useState} from 'react';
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

  const loadDmh = useCallback(async () => {
    setDmhLoading(true);
    setDmhError(null);
    try {
      const resp = await fetch(apiUrl('/api/hydrology/dmh'));
      const json = (await resp.json()) as DmhResponse & {error?: string};
      if (!resp.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${resp.status}`);
      }
      setDmhData(json);
    } catch (err) {
      setDmhError(
        err instanceof Error
          ? err.message
          : 'No se pudo conectar con estaciones DMH'
      );
    } finally {
      setDmhLoading(false);
    }
  }, []);

  const loadGlofas = useCallback(async (lat: number, lon: number) => {
    setGlofasLoading(true);
    setGlofasError(null);
    try {
      const resp = await fetch(
        apiUrl(
          `/api/hydrology/glofas?lat=${encodeURIComponent(lat)}&lon=${encodeURIComponent(lon)}`
        )
      );
      const json = (await resp.json()) as GlofasResponse & {error?: string};
      if (!resp.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${resp.status}`);
      }
      setGlofasData(json);
    } catch (err) {
      setGlofasError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar caudal GloFAS'
      );
    } finally {
      setGlofasLoading(false);
    }
  }, []);

  useEffect(() => {
    loadDmh();
  }, [loadDmh]);

  useEffect(() => {
    loadGlofas(district.lat, district.lon);
  }, [district.lat, district.lon, loadGlofas]);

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

  useEffect(() => {
    setSelectedGlofasIdx(null);
  }, [district.id, glofasData?.fetchedAt]);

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
    });
  }, [activeStation, dmhData?.staleCache, glofasData, onLiveSummaryChange]);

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
              Hidrología en Tiempo Real · Río Paraguay y Cuenca (DMH + Copernicus GloFAS)
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Lecturas oficiales de estaciones hidrométricas de Paraguay y pronóstico diario de caudal a 14 días
            </p>
          </div>
        </div>

        <button
          type="button"
          onClick={() => {
            loadDmh();
            loadGlofas(district.lat, district.lon);
          }}
          disabled={dmhLoading || glofasLoading}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50"
        >
          <RefreshCw
            className={`w-3.5 h-3.5 ${dmhLoading || glofasLoading ? 'animate-spin' : ''}`}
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
    </section>
  );
};
