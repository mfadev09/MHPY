import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import booleanPointInPolygon from '@turf/boolean-point-in-polygon';
import type {Feature, MultiPolygon, Polygon} from 'geojson';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  CloudRain,
  Droplets,
  GitMerge,
  Info,
  MapPin,
  RefreshCw,
  Waves,
  X,
} from 'lucide-react';
import {ParaguayDistrict} from '../data/paraguayDistricts';
import {apiUrl} from '../utils/apiBase';
import {
  ASUNCION_LANDMARKS,
  getDistrictBoundaryPolygon,
  isInsidePolygon,
  sampleDistrictElevation,
  sampleDistrictSlopeDeg,
} from '../data/asuncionTopography';
import {
  prefetchTerrariumBounds,
  sampleCachedTerrariumElevation,
} from '../utils/terrariumElevation';
import type {LiveHydroSummary} from './HydrologyLivePanel';

export type WaterwayCategory = 'rio' | 'arroyo' | 'riachuelo';

export interface WaterwayFeature {
  id: string;
  name: string;
  category: WaterwayCategory;
  rawType: string;
  lengthKm: number;
  midLat: number;
  midLon: number;
  vertices: Array<{lat: number; lon: number}>;
}

export interface CrossingSeed {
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

interface WaterwaysResponse {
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
  distanceKm: number;
  sameDepartment: boolean;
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

interface DmhHourlyPoint {
  timeIso: string;
  precipMmH: number;
  rainMmH: number;
  probPct: number;
  hoursFromNow: number;
}

interface DmhRainfallResponse {
  source: string;
  sourceUrl: string;
  updatedLocal: string;
  fetchedAt: string;
  advisory: {
    active: boolean;
    title: string;
    detail: string;
    sourceUrl: string;
    coversDistrict?: boolean | null;
  };
  nearestEmas: DmhEmaStation[];
  deptAccumStations: DmhAccumRainStation[];
  nationalAccumStations: DmhAccumRainStation[];
  rainSummary: {
    forecastAvailable?: boolean;
    isRainingNow: boolean;
    deptLiveRainMaxMm: number;
    nearestEmaRainMm: number;
    hoursUntilRainStart: number | null;
    nextRainWindowIso: string | null;
    hoursUntilPeak: number | null;
    peakHourIso: string | null;
    peakRateMmH: number;
    accum24hMm: number;
    accum48hMm: number;
    accum72hMm: number;
    maxProb48h: number;
  };
  nasaRain?: {
    source: string;
    available: boolean;
    accum7dMm: number;
    accum14dMm: number;
    maxDailyMm: number;
    latestValidDate: string | null;
    validDaysCount: number;
    dailySeries: Array<{date: string; precipMm: number}>;
  };
  hourlyForecast: DmhHourlyPoint[];
}

interface RealDistrictGeoResponse {
  source: string;
  shapeName: string;
  feature: Feature<Polygon | MultiPolygon>;
}

interface EnrichedImpactTarget {
  id: string;
  name: string;
  kindLabel: string;
  waterwayLabel: string;
  category: WaterwayCategory | 'sector';
  lat: number;
  lon: number;
  elevM: number;
  slopeDeg: number;
  heightAboveRiverM: number;
  rainOnsetHours: number | null;
  runoffDelayHours: number;
  totalImpactHours: number | null;
  impactLabel: string;
  severity: 'Inmediato' | 'Corto plazo' | 'Monitoreo' | 'Estable';
  methodology: {
    effectiveRateMmH: number;
    effectiveAntecedentMm: number;
    catMultiplier: number;
    rateFactor: number;
    marginFactor: number;
    slopeSpeedFactor: number;
    soilWetnessFactor: number;
    dmhAlertFactor: number;
    scenarioMode: RainScenario;
  };
}

interface RainfallCrossingsPanelProps {
  district: ParaguayDistrict;
  riverBaselineM: number;
  liveHydro?: LiveHydroSummary;
  isVisible: boolean;
}

type LayerFilter = 'todos' | 'cruces' | 'rio' | 'arroyo' | 'riachuelo';
type RainScenario = 'live' | 20 | 45 | 75;

function formatHoursMinutes(hours: number): string {
  if (hours <= 0.25) return '15 min';
  const totalMin = Math.round(hours * 60);
  const h = Math.floor(totalMin / 60);
  const m = totalMin % 60;
  if (h === 0) return `${m} min`;
  if (m === 0) return `${h} h`;
  return `${h} h ${m} min`;
}

function formatHourShort(iso: string): string {
  // Expected "2026-12-16T14:00"
  const parts = iso.split('T');
  if (parts.length < 2) return iso;
  return `${parts[0].slice(5)} ${parts[1].slice(0, 5)}`;
}

const CATEGORY_META: Record<
  WaterwayCategory,
  {label: string; color: string; weight: number; dash?: string}
> = {
  rio: {label: 'Río', color: '#1d4ed8', weight: 4},
  arroyo: {label: 'Arroyo', color: '#0284c7', weight: 2.5},
  riachuelo: {label: 'Riachuelo / Canal', color: '#38bdf8', weight: 2, dash: '5 4'},
};

export const RainfallCrossingsPanel: React.FC<RainfallCrossingsPanelProps> = ({
  district,
  riverBaselineM,
  liveHydro,
  isVisible,
}) => {
  const [waterwaysData, setWaterwaysData] = useState<WaterwaysResponse | null>(null);
  const [wwLoading, setWwLoading] = useState<boolean>(true);
  const [wwError, setWwError] = useState<string | null>(null);

  const [rainData, setRainData] = useState<DmhRainfallResponse | null>(null);
  const [rainLoading, setRainLoading] = useState<boolean>(true);
  const [rainError, setRainError] = useState<string | null>(null);

  const [districtFeature, setDistrictFeature] =
    useState<Feature<Polygon | MultiPolygon> | null>(null);
  const [terrariumVersion, setTerrariumVersion] = useState<number>(0);

  const [filterMode, setFilterMode] = useState<LayerFilter>('todos');
  const [basemap, setBasemap] = useState<'osm' | 'esri'>('osm');
  const [rainScenario, setRainScenario] = useState<RainScenario>('live');
  const [selectedCrossingId, setSelectedCrossingId] = useState<string | null>(null);
  const [crossingPopupOpen, setCrossingPopupOpen] = useState<boolean>(false);
  const [crossingPopupPixel, setCrossingPopupPixel] = useState<{
    x: number;
    y: number;
  } | null>(null);
  const [showMethodModal, setShowMethodModal] = useState<boolean>(false);
  const [focusScope, setFocusScope] = useState<'city' | 'district'>('city');
  const [isLargeDistrict, setIsLargeDistrict] = useState<boolean>(false);

  const mapWrapperRef = useRef<HTMLDivElement | null>(null);
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseTileRef = useRef<L.TileLayer | null>(null);
  const boundaryLayerRef = useRef<L.LayerGroup | null>(null);
  const waterwayLayerRef = useRef<L.LayerGroup | null>(null);
  const crossingLayerRef = useRef<L.LayerGroup | null>(null);
  const districtBoundsRef = useRef<L.LatLngBounds | null>(null);
  const lastDistrictIdRef = useRef<string>('');
  const loadedDataDistrictIdRef = useRef<string>('');
  const wwGenRef = useRef<number>(0);
  const wwAbortRef = useRef<AbortController | null>(null);
  const rainGenRef = useRef<number>(0);
  const rainAbortRef = useRef<AbortController | null>(null);

  const fallbackBoundary = useMemo(
    () => getDistrictBoundaryPolygon(district),
    [district]
  );

  const isInsideActiveDistrict = useCallback(
    (lat: number, lon: number): boolean => {
      if (districtFeature) {
        try {
          return booleanPointInPolygon([lon, lat], districtFeature);
        } catch {
          return isInsidePolygon(lat, lon, fallbackBoundary);
        }
      }
      return isInsidePolygon(lat, lon, fallbackBoundary);
    },
    [districtFeature, fallbackBoundary]
  );

  const loadDistrictAndWaterways = useCallback(async () => {
    wwAbortRef.current?.abort();
    const controller = new AbortController();
    wwAbortRef.current = controller;
    const gen = ++wwGenRef.current;

    setWwLoading(true);
    setWwError(null);
    let feature: Feature<Polygon | MultiPolygon> | null = null;
    try {
      const geoResp = await fetch(
        apiUrl(
          `/api/geo/district?name=${encodeURIComponent(district.name)}&alt=${encodeURIComponent(
            district.gaulAdm2
          )}&lat=${district.lat}&lon=${district.lon}`
        ),
        {signal: controller.signal}
      );
      if (gen !== wwGenRef.current || controller.signal.aborted) return;
      if (geoResp.ok) {
        const geoJson = (await geoResp.json()) as RealDistrictGeoResponse;
        if (gen !== wwGenRef.current || controller.signal.aborted) return;
        feature = geoJson.feature;
        setDistrictFeature(feature);
      } else {
        setDistrictFeature(null);
      }
    } catch (err) {
      if (controller.signal.aborted || gen !== wwGenRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setDistrictFeature(null);
    }

    // Compute district bounding box
    let south = 90;
    let north = -90;
    let west = 180;
    let east = -180;

    if (feature) {
      const coords =
        feature.geometry.type === 'Polygon'
          ? feature.geometry.coordinates.flat()
          : feature.geometry.coordinates.flat(2);
      for (const pt of coords) {
        const [lon, lat] = pt;
        if (lat < south) south = lat;
        if (lat > north) north = lat;
        if (lon < west) west = lon;
        if (lon > east) east = lon;
      }
    } else {
      for (const pt of fallbackBoundary) {
        if (pt.lat < south) south = pt.lat;
        if (pt.lat > north) north = pt.lat;
        if (pt.lon < west) west = pt.lon;
        if (pt.lon > east) east = pt.lon;
      }
    }

    // Small padding (0.008 deg) so border waterways/bridges are included
    const pad = 0.008;
    const qSouth = south - pad;
    const qNorth = north + pad;
    const qWest = west - pad;
    const qEast = east + pad;

    // Prefetch real Terrarium elevation tiles centered on the main city first so urban crossings get exact DEM
    prefetchTerrariumBounds(
      district.lat - 0.14,
      district.lat + 0.14,
      district.lon - 0.14,
      district.lon + 0.14,
      12
    )
      .then(() => {
        if (gen === wwGenRef.current && !controller.signal.aborted) {
          setTerrariumVersion((v) => v + 1);
        }
      })
      .catch(() => {});

    try {
      const wwResp = await fetch(
        apiUrl(
          `/api/geo/waterways?south=${qSouth.toFixed(4)}&west=${qWest.toFixed(
            4
          )}&north=${qNorth.toFixed(4)}&east=${qEast.toFixed(4)}&centerLat=${district.lat.toFixed(
            5
          )}&centerLon=${district.lon.toFixed(5)}`
        ),
        {signal: controller.signal}
      );
      const wwJson = (await wwResp.json()) as WaterwaysResponse & {error?: string};
      if (gen !== wwGenRef.current || controller.signal.aborted) return;
      if (!wwResp.ok || wwJson.error) {
        throw new Error(wwJson.error ?? `HTTP ${wwResp.status}`);
      }
      setWaterwaysData(wwJson);
      setSelectedCrossingId(wwJson.crossings[0]?.id ?? null);
    } catch (err) {
      if (controller.signal.aborted || gen !== wwGenRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setWwError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar la red de ríos y arroyos'
      );
      setWaterwaysData(null);
    } finally {
      if (gen === wwGenRef.current) {
        setWwLoading(false);
      }
    }
  }, [district, fallbackBoundary]);

  const loadDmhRainfall = useCallback(async () => {
    rainAbortRef.current?.abort();
    const controller = new AbortController();
    rainAbortRef.current = controller;
    const gen = ++rainGenRef.current;

    setRainLoading(true);
    setRainError(null);
    try {
      const resp = await fetch(
        apiUrl(
          `/api/hydrology/dmh-rainfall?lat=${encodeURIComponent(
            district.lat
          )}&lon=${encodeURIComponent(district.lon)}&department=${encodeURIComponent(
            district.department
          )}`
        ),
        {cache: 'no-store', signal: controller.signal}
      );
      const json = (await resp.json()) as DmhRainfallResponse & {error?: string};
      if (gen !== rainGenRef.current || controller.signal.aborted) return;
      if (!resp.ok || json.error) {
        throw new Error(json.error ?? `HTTP ${resp.status}`);
      }

      let nextData: DmhRainfallResponse = json;
      // Fallback directly to Open-Meteo (CORS *) if server returned empty hourly forecast
      if (
        nextData.rainSummary?.forecastAvailable === false ||
        !Array.isArray(nextData.hourlyForecast) ||
        nextData.hourlyForecast.length === 0
      ) {
        try {
          const omUrl = `https://api.open-meteo.com/v1/forecast?latitude=${district.lat.toFixed(
            4
          )}&longitude=${district.lon.toFixed(
            4
          )}&hourly=precipitation,precipitation_probability,rain&forecast_days=3&timezone=America%2FAsuncion`;
          const omResp = await fetch(omUrl, {
            cache: 'no-store',
            signal: controller.signal,
          });
          if (gen !== rainGenRef.current || controller.signal.aborted) return;
          if (omResp.ok) {
            const omJson = (await omResp.json()) as {
              hourly?: {
                time?: string[];
                precipitation?: Array<number | null>;
                rain?: Array<number | null>;
                precipitation_probability?: Array<number | null>;
              };
            };
            const times = omJson.hourly?.time ?? [];
            const precips = omJson.hourly?.precipitation ?? [];
            const rains = omJson.hourly?.rain ?? [];
            const probs = omJson.hourly?.precipitation_probability ?? [];
            const allHourly = times.map((t, idx) => ({
              timeIso: t,
              precipMmH: Number((precips[idx] ?? 0).toFixed(2)),
              rainMmH: Number((rains[idx] ?? precips[idx] ?? 0).toFixed(2)),
              probPct: Math.round(probs[idx] ?? 0),
            }));
            if (allHourly.length > 0) {
              const nowAsuncionHourIso = new Date(Date.now() - 3 * 3600 * 1000)
                .toISOString()
                .slice(0, 13);
              let startIdx = allHourly.findIndex(
                (h) => h.timeIso.slice(0, 13) >= nowAsuncionHourIso
              );
              if (startIdx < 0) startIdx = 0;
              const upcoming48h: DmhHourlyPoint[] = allHourly
                .slice(startIdx, startIdx + 48)
                .map((h, i) => ({...h, hoursFromNow: i}));
              const upcoming72h = allHourly
                .slice(startIdx, startIdx + 72)
                .map((h, i) => ({...h, hoursFromNow: i}));
              const currentForecastRate = upcoming72h[0]?.precipMmH ?? 0;
              const isRainingNow =
                currentForecastRate >= 0.2 ||
                (nextData.rainSummary?.nearestEmaRainMm ?? 0) >= 0.2 ||
                (nextData.rainSummary?.deptLiveRainMaxMm ?? 0) >= 0.5;
              const firstRainPt = upcoming72h.find(
                (h) => h.precipMmH >= 0.3 || (h.probPct >= 55 && h.precipMmH >= 0.1)
              );
              let peakPt = upcoming72h[0] ?? null;
              for (const pt of upcoming72h) {
                if (!peakPt || pt.precipMmH > peakPt.precipMmH) peakPt = pt;
              }
              nextData = {
                ...nextData,
                hourlyForecast: upcoming48h,
                rainSummary: {
                  ...nextData.rainSummary,
                  forecastAvailable: upcoming48h.length > 0,
                  isRainingNow,
                  hoursUntilRainStart: isRainingNow
                    ? 0
                    : firstRainPt
                      ? firstRainPt.hoursFromNow
                      : null,
                  nextRainWindowIso: firstRainPt?.timeIso ?? null,
                  hoursUntilPeak: peakPt ? peakPt.hoursFromNow : null,
                  peakHourIso: peakPt?.timeIso ?? null,
                  peakRateMmH: peakPt?.precipMmH ?? 0,
                  accum24hMm: Number(
                    upcoming72h
                      .slice(0, 24)
                      .reduce((a, h) => a + h.precipMmH, 0)
                      .toFixed(1)
                  ),
                  accum48hMm: Number(
                    upcoming48h.reduce((a, h) => a + h.precipMmH, 0).toFixed(1)
                  ),
                  accum72hMm: Number(
                    upcoming72h.reduce((a, h) => a + h.precipMmH, 0).toFixed(1)
                  ),
                  maxProb48h: upcoming48h.reduce(
                    (m, h) => Math.max(m, h.probPct),
                    0
                  ),
                },
              };
            }
          }
        } catch (err) {
          if (controller.signal.aborted || gen !== rainGenRef.current) return;
          if (err instanceof DOMException && err.name === 'AbortError') return;
          // Keep server payload; UI will show Pronóstico s/d when hourlyForecast is empty
        }
      }

      if (gen !== rainGenRef.current || controller.signal.aborted) return;
      setRainData(nextData);
    } catch (err) {
      if (controller.signal.aborted || gen !== rainGenRef.current) return;
      if (err instanceof DOMException && err.name === 'AbortError') return;
      setRainError(
        err instanceof Error
          ? err.message
          : 'No se pudo consultar lluvias DMH Paraguay'
      );
    } finally {
      if (gen === rainGenRef.current) {
        setRainLoading(false);
      }
    }
  }, [district.lat, district.lon, district.department]);

  useEffect(() => {
    if (loadedDataDistrictIdRef.current !== district.id) {
      loadedDataDistrictIdRef.current = district.id;
      setWaterwaysData(null);
      setDistrictFeature(null);
      setSelectedCrossingId(null);
      setCrossingPopupOpen(false);
      setWwError(null);
      setRainData(null);
      setRainError(null);
      setWwLoading(true);
      setRainLoading(true);
    }
    loadDistrictAndWaterways();
    loadDmhRainfall();
    return () => {
      wwGenRef.current += 1;
      rainGenRef.current += 1;
      wwAbortRef.current?.abort();
      rainAbortRef.current?.abort();
    };
  }, [district.id, loadDistrictAndWaterways, loadDmhRainfall]);

  // Filter waterways & crossings strictly to those inside or touching the selected district
  const districtWaterways = useMemo(() => {
    if (!waterwaysData) return [];
    return waterwaysData.waterways.filter(
      (ww) =>
        isInsideActiveDistrict(ww.midLat, ww.midLon) ||
        ww.vertices.some((v) => isInsideActiveDistrict(v.lat, v.lon))
    );
  }, [waterwaysData, isInsideActiveDistrict]);

  const districtCrossings = useMemo(() => {
    if (!waterwaysData) return [];
    return waterwaysData.crossings.filter((c) =>
      isInsideActiveDistrict(c.lat, c.lon)
    );
  }, [waterwaysData, isInsideActiveDistrict]);

  const filteredCounts = useMemo(() => {
    const rios = districtWaterways.filter((w) => w.category === 'rio').length;
    const arroyos = districtWaterways.filter((w) => w.category === 'arroyo').length;
    const riachuelos = districtWaterways.filter(
      (w) => w.category === 'riachuelo'
    ).length;
    const puentes = districtCrossings.filter((c) => c.kind === 'puente-vial').length;
    const confluencias = districtCrossings.filter(
      (c) => c.kind === 'confluencia'
    ).length;
    return {
      rios,
      arroyos,
      riachuelos,
      puentes,
      confluencias,
      totalCruces: districtCrossings.length,
      totalCauces: districtWaterways.length,
    };
  }, [districtWaterways, districtCrossings]);

  // Compute Time-to-Impact for crossings + key district sectors
  const impactTargets: EnrichedImpactTarget[] = useMemo(() => {
    const summary = rainData?.rainSummary;
    const livePeakRate = summary?.peakRateMmH ?? 0;
    const liveAccum24 = summary?.accum24hMm ?? 0;
    const antecedentRainMm =
      (summary?.deptLiveRainMaxMm ?? 0) + (summary?.nearestEmaRainMm ?? 0);

    const effectiveRateMmH =
      rainScenario === 'live'
        ? Math.max(livePeakRate, antecedentRainMm > 2 ? 6 : 0)
        : rainScenario;

    const effectiveOnsetHours =
      rainScenario === 'live'
        ? summary?.hoursUntilRainStart ?? null
        : 0; // simulation starts immediately

    // River surge modifier if DMH gauge is already in Alerta / Crítico
    const dmhAlertFactor =
      liveHydro?.dmhAlertStatus === 'Crítico'
        ? 0.55
        : liveHydro?.dmhAlertStatus === 'Alerta'
          ? 0.75
          : 1.0;

    // Antecedent moisture saturation (DMH live + NASA POWER GPM 7d) reduces runoff delay
    const nasa7dMm = rainData?.nasaRain?.available ? rainData.nasaRain.accum7dMm : 0;
    const effectiveAntecedentMm = antecedentRainMm + nasa7dMm * 0.35;
    const soilWetnessFactor = Math.max(
      0.55,
      1 - Math.min(0.45, effectiveAntecedentMm * 0.012)
    );

    const computeTiming = (
      elevM: number,
      slopeDeg: number,
      category: WaterwayCategory | 'sector'
    ) => {
      const heightAboveRiverM = elevM - riverBaselineM;

      // Hydrological concentration & drainage threshold (hours from rain start to local impact)
      const catMultiplier =
        category === 'riachuelo'
          ? 0.65
          : category === 'arroyo'
            ? 0.95
            : category === 'sector'
              ? 1.25
              : 2.8; // main river takes longer unless backwater/flash rain occurs

      const slopeSpeedFactor = Math.max(0.7, 1.15 - slopeDeg * 0.04);
      const rateFactor = Math.max(0.35, 18 / Math.max(4, effectiveRateMmH));
      const marginFactor = Math.max(0.35, (heightAboveRiverM + 2.5) / 8);

      const methodology = {
        effectiveRateMmH: Number(effectiveRateMmH.toFixed(1)),
        effectiveAntecedentMm: Number(effectiveAntecedentMm.toFixed(1)),
        catMultiplier,
        rateFactor: Number(rateFactor.toFixed(2)),
        marginFactor: Number(marginFactor.toFixed(2)),
        slopeSpeedFactor: Number(slopeSpeedFactor.toFixed(2)),
        soilWetnessFactor: Number(soilWetnessFactor.toFixed(2)),
        dmhAlertFactor,
        scenarioMode: rainScenario,
      };

      if (effectiveOnsetHours === null || effectiveRateMmH < 0.25) {
        return {
          heightAboveRiverM,
          rainOnsetHours: null,
          runoffDelayHours: 0,
          totalImpactHours: null,
          impactLabel:
            liveAccum24 > 0
              ? `Lluvia leve (${liveAccum24.toFixed(1)} mm/24h)`
              : 'Sin lluvia significativa (48h)',
          severity: 'Estable' as const,
          methodology,
        };
      }

      const runoffDelayHours = Number(
        Math.max(
          0.25,
          catMultiplier *
            rateFactor *
            marginFactor *
            slopeSpeedFactor *
            soilWetnessFactor *
            dmhAlertFactor
        ).toFixed(2)
      );

      const totalImpactHours = Number(
        (effectiveOnsetHours + runoffDelayHours).toFixed(2)
      );

      // High-elevation ridges (> +18 m above river) only suffer flash street runoff if intensity >= 25 mm/h
      if (heightAboveRiverM > 22 && effectiveRateMmH < 25) {
        return {
          heightAboveRiverM,
          rainOnsetHours: effectiveOnsetHours,
          runoffDelayHours,
          totalImpactHours: null,
          impactLabel: 'Cota alta (solo escorrentía pluvial)',
          severity: 'Estable' as const,
          methodology,
        };
      }

      let severity: EnrichedImpactTarget['severity'] = 'Monitoreo';
      if (totalImpactHours <= 2.5) severity = 'Inmediato';
      else if (totalImpactHours <= 8) severity = 'Corto plazo';

      return {
        heightAboveRiverM,
        rainOnsetHours: effectiveOnsetHours,
        runoffDelayHours,
        totalImpactHours,
        impactLabel: `En ${formatHoursMinutes(totalImpactHours)}`,
        severity,
        methodology,
      };
    };

    const items: EnrichedImpactTarget[] = [];

    for (const c of districtCrossings) {
      const terr = sampleCachedTerrariumElevation(c.lat, c.lon, 12);
      const elevM = terr ? terr.elevM : sampleDistrictElevation(c.lat, c.lon, district);
      const slopeDeg = terr
        ? terr.slopeDeg
        : sampleDistrictSlopeDeg(c.lat, c.lon, district);
      const timing = computeTiming(elevM, slopeDeg, c.waterwayCategory);

      items.push({
        id: c.id,
        name: c.title,
        kindLabel:
          c.kind === 'puente-vial' ? 'Cruce Vial / Puente' : 'Confluencia',
        waterwayLabel: `${CATEGORY_META[c.waterwayCategory].label}: ${c.waterwayName}`,
        category: c.waterwayCategory,
        lat: c.lat,
        lon: c.lon,
        elevM,
        slopeDeg,
        ...timing,
      });
    }

    // Add Asunción named sectors or synthetic cardinal district zones when Asunción or when crossings are sparse
    if (district.id === 'asuncion') {
      for (const lm of ASUNCION_LANDMARKS.filter((l) => l.id !== 'lambare-buffer')) {
        const terr = sampleCachedTerrariumElevation(lm.lat, lm.lon, 12);
        const elevM = terr ? terr.elevM : lm.elevationM;
        const slopeDeg = terr ? terr.slopeDeg : 1.5;
        const timing = computeTiming(elevM, slopeDeg, 'sector');
        items.push({
          id: `sector-${lm.id}`,
          name: lm.name,
          kindLabel: 'Región / Barrio',
          waterwayLabel: lm.zone,
          category: 'sector',
          lat: lm.lat,
          lon: lm.lon,
          elevM,
          slopeDeg,
          ...timing,
        });
      }
    } else if (items.length < 4) {
      // Sample 4 cardinal zones inside district
      const offsets = [
        {id: 'norte', label: `Sector Norte · ${district.name}`, dLat: 0.025, dLon: 0},
        {id: 'sur', label: `Sector Sur · ${district.name}`, dLat: -0.025, dLon: 0},
        {id: 'este', label: `Sector Este · ${district.name}`, dLat: 0, dLon: 0.025},
        {id: 'oeste', label: `Sector Oeste · ${district.name}`, dLat: 0, dLon: -0.025},
      ];
      for (const z of offsets) {
        const lat = district.lat + z.dLat;
        const lon = district.lon + z.dLon;
        const terr = sampleCachedTerrariumElevation(lat, lon, 12);
        const elevM = terr ? terr.elevM : sampleDistrictElevation(lat, lon, district);
        const slopeDeg = terr
          ? terr.slopeDeg
          : sampleDistrictSlopeDeg(lat, lon, district);
        const timing = computeTiming(elevM, slopeDeg, 'sector');
        items.push({
          id: `sector-${z.id}`,
          name: z.label,
          kindLabel: 'Sector Distrital',
          waterwayLabel: district.riverSystem,
          category: 'sector',
          lat,
          lon,
          elevM,
          slopeDeg,
          ...timing,
        });
      }
    }

    items.sort((a, b) => {
      if (a.totalImpactHours !== null && b.totalImpactHours !== null) {
        return a.totalImpactHours - b.totalImpactHours;
      }
      if (a.totalImpactHours !== null) return -1;
      if (b.totalImpactHours !== null) return 1;
      return a.heightAboveRiverM - b.heightAboveRiverM;
    });

    return items;
  }, [
    districtCrossings,
    district,
    rainData,
    rainData?.nasaRain?.accum7dMm,
    rainScenario,
    riverBaselineM,
    liveHydro?.dmhAlertStatus,
    terrariumVersion,
  ]);

  // Initialize Leaflet map once
  useEffect(() => {
    const container = mapContainerRef.current;
    if (!container || mapRef.current) return;

    const map = L.map(container, {
      center: [district.lat, district.lon],
      zoom: 12,
      zoomControl: true,
    });

    const baseLayer = L.tileLayer(
      'https://tile.openstreetmap.org/{z}/{x}/{y}.png',
      {
        maxZoom: 18,
        attribution: '© OpenStreetMap contributors',
      }
    ).addTo(map);

    const boundaryGroup = L.layerGroup().addTo(map);
    const waterwayGroup = L.layerGroup().addTo(map);
    const crossingGroup = L.layerGroup().addTo(map);

    mapRef.current = map;
    baseTileRef.current = baseLayer;
    boundaryLayerRef.current = boundaryGroup;
    waterwayLayerRef.current = waterwayGroup;
    crossingLayerRef.current = crossingGroup;

    return () => {
      map.remove();
      mapRef.current = null;
      baseTileRef.current = null;
      boundaryLayerRef.current = null;
      waterwayLayerRef.current = null;
      crossingLayerRef.current = null;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Revalidate Leaflet size when tab becomes visible
  useEffect(() => {
    if (!isVisible || !mapRef.current) return;
    const t = setTimeout(() => {
      mapRef.current?.invalidateSize();
    }, 60);
    return () => clearTimeout(t);
  }, [isVisible]);

  // Switch basemap
  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;
    if (baseTileRef.current) {
      map.removeLayer(baseTileRef.current);
    }
    const url =
      basemap === 'osm'
        ? 'https://tile.openstreetmap.org/{z}/{x}/{y}.png'
        : 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}';
    const attr =
      basemap === 'osm'
        ? '© OpenStreetMap contributors'
        : 'Imágenes: Esri World Imagery';
    baseTileRef.current = L.tileLayer(url, {maxZoom: 18, attribution: attr}).addTo(map);
    baseTileRef.current.bringToBack();
  }, [basemap]);

  // Draw district boundary & recenter when district changes
  useEffect(() => {
    const map = mapRef.current;
    const group = boundaryLayerRef.current;
    if (!map || !group) return;
    group.clearLayers();

    let bounds: L.LatLngBounds | null = null;
    if (districtFeature) {
      const geoLayer = L.geoJSON(districtFeature, {
        style: {
          color: '#0f172a',
          weight: 2,
          dashArray: '6 4',
          fillColor: '#0284c7',
          fillOpacity: 0.04,
        },
      }).addTo(group);
      bounds = geoLayer.getBounds();
    } else {
      const poly = L.polygon(
        fallbackBoundary.map((p) => [p.lat, p.lon] as [number, number]),
        {
          color: '#0f172a',
          weight: 2,
          dashArray: '6 4',
          fillColor: '#0284c7',
          fillOpacity: 0.04,
        }
      ).addTo(group);
      bounds = poly.getBounds();
    }

    districtBoundsRef.current = bounds;
    const large =
      bounds !== null &&
      bounds.isValid() &&
      (bounds.getNorth() - bounds.getSouth() > 0.35 ||
        bounds.getEast() - bounds.getWest() > 0.35);
    setIsLargeDistrict(large);

    if (lastDistrictIdRef.current !== district.id) {
      lastDistrictIdRef.current = district.id;
      setFocusScope('city');
      if (large) {
        map.fitBounds(
          [
            [district.lat - 0.085, district.lon - 0.095],
            [district.lat + 0.085, district.lon + 0.095],
          ],
          {padding: [18, 18], maxZoom: 13}
        );
      } else if (bounds && bounds.isValid()) {
        map.fitBounds(bounds, {padding: [18, 18], maxZoom: 13});
      } else {
        map.setView([district.lat, district.lon], 12);
      }
    }
  }, [district, districtFeature, fallbackBoundary]);

  // Render Waterways & Crossing Seeds on Map
  useEffect(() => {
    const wwGroup = waterwayLayerRef.current;
    const crGroup = crossingLayerRef.current;
    if (!wwGroup || !crGroup) return;

    wwGroup.clearLayers();
    crGroup.clearLayers();

    const showWaterways = filterMode !== 'cruces';
    if (showWaterways) {
      for (const ww of districtWaterways) {
        if (filterMode !== 'todos' && ww.category !== filterMode) continue;
        const meta = CATEGORY_META[ww.category];
        const latlngs = ww.vertices.map((v) => [v.lat, v.lon] as [number, number]);
        L.polyline(latlngs, {
          color: meta.color,
          weight: meta.weight,
          opacity: 0.88,
          dashArray: meta.dash,
        })
          .bindTooltip(`${meta.label}: ${ww.name} (${ww.lengthKm} km)`, {
            sticky: true,
          })
          .addTo(wwGroup);
      }
    }

    const showCrossings = filterMode === 'todos' || filterMode === 'cruces';
    if (showCrossings) {
      const impactById = new Map(impactTargets.map((t) => [t.id, t]));
      for (const cr of districtCrossings) {
        const target = impactById.get(cr.id);
        const isSelected = cr.id === selectedCrossingId;
        const color =
          cr.kind === 'confluencia'
            ? '#7c3aed'
            : target?.severity === 'Inmediato'
              ? '#dc2626'
              : target?.severity === 'Corto plazo'
                ? '#ea580c'
                : '#d97706';

        const marker = L.circleMarker([cr.lat, cr.lon], {
          radius: isSelected ? 8 : cr.kind === 'confluencia' ? 6 : 5.5,
          color: '#ffffff',
          weight: isSelected ? 2.5 : 1.5,
          fillColor: color,
          fillOpacity: 0.95,
        });

        const timingNote = target ? ` · ${target.impactLabel}` : '';
        marker.bindTooltip(
          `${cr.kind === 'puente-vial' ? 'Cruce vial' : 'Confluencia'}: ${cr.title}${timingNote}`,
          {direction: 'top'}
        );
        marker.on('click', () => {
          setSelectedCrossingId(cr.id);
          setCrossingPopupOpen(true);
          setShowMethodModal(false);
          const map = mapRef.current;
          if (map) {
            const pt = map.latLngToContainerPoint([cr.lat, cr.lon]);
            setCrossingPopupPixel({x: pt.x, y: pt.y});
          }
        });
        marker.addTo(crGroup);
      }
    }
  }, [
    districtWaterways,
    districtCrossings,
    filterMode,
    impactTargets,
    selectedCrossingId,
  ]);

  const selectedImpact = useMemo(
    () =>
      impactTargets.find((t) => t.id === selectedCrossingId) ??
      impactTargets[0] ??
      null,
    [impactTargets, selectedCrossingId]
  );

  // Close popup/modal cleanly on district switch
  useEffect(() => {
    setCrossingPopupOpen(false);
    setShowMethodModal(false);
  }, [district.id]);

  // Keep pinned crossing popup anchored over map coordinates during pan/zoom
  useEffect(() => {
    const map = mapRef.current;
    if (!map || !crossingPopupOpen || !selectedImpact) return;

    const syncPos = () => {
      const pt = map.latLngToContainerPoint([
        selectedImpact.lat,
        selectedImpact.lon,
      ]);
      setCrossingPopupPixel({x: pt.x, y: pt.y});
    };
    syncPos();

    map.on('move', syncPos);
    map.on('zoom', syncPos);
    return () => {
      map.off('move', syncPos);
      map.off('zoom', syncPos);
    };
  }, [crossingPopupOpen, selectedImpact]);

  const summary = rainData?.rainSummary;
  const nasaRain = rainData?.nasaRain;

  const floodThresholds = useMemo(() => {
    const val1h = Math.max(
      summary?.peakRateMmH ?? 0,
      rainScenario === 'live' ? 0 : rainScenario
    );
    const val24h = Math.max(
      summary?.accum24hMm ?? 0,
      summary?.deptLiveRainMaxMm ?? 0,
      summary?.nearestEmaRainMm ?? 0
    );
    const val72h = summary?.accum72hMm ?? 0;
    const valGpm7d = nasaRain?.available ? nasaRain.accum7dMm : 0;

    const makeItem = (
      id: string,
      label: string,
      sub: string,
      value: number,
      limit: number,
      unit: string,
      available = true
    ) => {
      const ratio = available ? value / limit : 0;
      const status = !available
        ? 'Sin dato'
        : value >= limit
          ? 'Superado'
          : ratio >= 0.7
            ? 'En vigilancia'
            : 'Normal';
      return {id, label, sub, value, limit, unit, available, status};
    };

    return [
      makeItem(
        '1h',
        'Tormenta 1 hora',
        'Umbral raudal urbano (>= 25 mm/h)',
        val1h,
        25,
        'mm/h'
      ),
      makeItem(
        '24h',
        'Acumulado 24 horas',
        'Crecida rápida arroyos (>= 60 mm)',
        val24h,
        60,
        'mm'
      ),
      makeItem(
        '72h',
        'Acumulado 72 horas',
        'Saturación subcuenca (>= 100 mm)',
        val72h,
        100,
        'mm'
      ),
      makeItem(
        'gpm7d',
        'NASA GPM 7 días',
        nasaRain?.latestValidDate
          ? `Base suelo hasta ${nasaRain.latestValidDate} (>= 120 mm)`
          : 'Lluvia antecedente satelital (>= 120 mm)',
        valGpm7d,
        120,
        'mm',
        Boolean(nasaRain?.available)
      ),
    ];
  }, [summary, nasaRain, rainScenario]);

  return (
    <div className="space-y-6">
      {/* Header & DMH Official Advisory Banner */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Semillas de Cruces, Cauces Hídricos y Análisis de Lluvia DMH ·{' '}
              {district.name} ({district.department})
            </h2>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Ríos, arroyos, riachuelos y puntos de cruce en el distrito vinculados con estaciones meteorológicas automáticas (EMAs) y avisos de la DMH Paraguay.
            </p>
          </div>

          <button
            type="button"
            onClick={() => {
              loadDistrictAndWaterways();
              loadDmhRainfall();
            }}
            disabled={wwLoading || rainLoading}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md cursor-pointer disabled:opacity-50 whitespace-nowrap"
          >
            <RefreshCw
              className={`w-3.5 h-3.5 ${wwLoading || rainLoading ? 'animate-spin' : ''}`}
              aria-hidden="true"
            />
            Actualizar DMH y Cauces
          </button>
        </div>

        {/* DMH Advisory Strip */}
        {rainData?.advisory && (
          <div
            className={`rounded-md border px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs ${
              !rainData.advisory.active
                ? 'bg-emerald-50/70 dark:bg-emerald-950/40 border-emerald-200 dark:border-emerald-900/70 text-emerald-900 dark:text-emerald-200'
                : rainData.advisory.coversDistrict === false
                  ? 'bg-amber-50 dark:bg-amber-950/35 border-amber-200 dark:border-amber-900/70 text-amber-950 dark:text-amber-200'
                  : 'bg-red-50 dark:bg-red-950/40 border-red-200 dark:border-red-900/70 text-red-900 dark:text-red-200'
            }`}
          >
            <div className="flex items-start gap-2.5">
              {rainData.advisory.active ? (
                <AlertTriangle
                  className={`w-4 h-4 shrink-0 mt-0.5 ${
                    rainData.advisory.coversDistrict === false
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-red-600 dark:text-red-400'
                  }`}
                  aria-hidden="true"
                />
              ) : (
                <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0 mt-0.5" aria-hidden="true" />
              )}
              <div>
                <div className="font-semibold flex flex-wrap items-center gap-2">
                  <span>{rainData.advisory.title}</span>
                  {rainData.advisory.active && rainData.advisory.coversDistrict === false && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-amber-200/80 dark:bg-amber-900/70 text-amber-950 dark:text-amber-100">
                      Aviso nacional · {district.name} fuera de lista afectada
                    </span>
                  )}
                  {rainData.advisory.active && rainData.advisory.coversDistrict === true && (
                    <span className="text-[10px] font-medium px-1.5 py-0.5 rounded bg-red-200/90 dark:bg-red-900/80 text-red-950 dark:text-red-100">
                      Afecta a {district.department}
                    </span>
                  )}
                </div>
                <div className="text-[11px] opacity-90 mt-0.5">
                  {rainData.advisory.detail}
                </div>
              </div>
            </div>
            <a
              href={rainData.advisory.sourceUrl}
              target="_blank"
              rel="noreferrer"
              className="text-[11px] font-semibold underline underline-offset-4 whitespace-nowrap"
            >
              Portal Avisos DMH ↗
            </a>
          </div>
        )}

        {/* 4 Summary Metrics */}
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <CloudRain className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Lluvia DMH Observada
            </div>
            <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-1">
              {rainLoading
                ? '...'
                : summary
                  ? `${Math.max(summary.deptLiveRainMaxMm, summary.nearestEmaRainMm).toFixed(1)} mm`
                  : 'S/D'}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5 truncate">
              {rainLoading
                ? 'Consultando estaciones...'
                : rainData?.nearestEmas[0]
                  ? `EMA ${rainData.nearestEmas[0].name} (${rainData.nearestEmas[0].distanceKm} km)`
                  : 'Sin estaciones cercanas'}
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Clock className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400" aria-hidden="true" />
              Tiempo hasta Lluvia / Pico
            </div>
            {(() => {
              const forecastMissing = Boolean(
                !rainLoading &&
                  summary &&
                  (summary.forecastAvailable === false ||
                    (rainData?.hourlyForecast?.length ?? 0) === 0)
              );
              return (
                <>
                  <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-1">
                    {rainLoading
                      ? '...'
                      : forecastMissing
                        ? 'Pronóstico s/d'
                        : summary?.isRainingNow
                          ? 'En curso (0 h)'
                          : summary?.hoursUntilRainStart != null
                            ? `En ${summary.hoursUntilRainStart} h`
                            : 'Sin lluvia 48h'}
                  </div>
                  <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                    {rainLoading
                      ? 'Consultando horizonte 48–72 h...'
                      : forecastMissing
                        ? 'Open-Meteo no respondió; reintenta con Actualizar'
                        : summary
                          ? `Acum. 24h: ${summary.accum24hMm} mm · Prob máx ${summary.maxProb48h}%${
                              summary.hoursUntilPeak != null && summary.peakRateMmH >= 0.5
                                ? ` · Pico +${summary.hoursUntilPeak}h (${summary.peakRateMmH} mm/h)`
                                : ''
                            }`
                          : 'Horizonte 48–72 h'}
                  </div>
                </>
              );
            })()}
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <GitMerge className="w-3.5 h-3.5 text-purple-700 dark:text-purple-400" aria-hidden="true" />
              Semillas de Cruces
            </div>
            <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-1">
              {wwLoading ? '...' : wwError ? 'S/D' : filteredCounts.totalCruces}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {wwLoading
                ? 'Buscando cruces...'
                : wwError
                  ? 'Overpass no respondió; reintenta con Actualizar'
                  : `${filteredCounts.puentes} puentes viales · ${filteredCounts.confluencias} confluencias`}
            </div>
          </div>

          <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
            <div className="text-slate-500 dark:text-slate-400 flex items-center gap-1.5">
              <Waves className="w-3.5 h-3.5 text-blue-700 dark:text-blue-400" aria-hidden="true" />
              Cauces en {district.name}
            </div>
            <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-1">
              {wwLoading ? '...' : wwError ? 'S/D' : filteredCounts.totalCauces}
            </div>
            <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
              {wwLoading
                ? 'Buscando cauces...'
                : wwError
                  ? 'Overpass no respondió; reintenta con Actualizar'
                  : `${filteredCounts.rios} ríos · ${filteredCounts.arroyos} arroyos · ${filteredCounts.riachuelos} riachuelos`}
            </div>
          </div>
        </div>

        {/* NASA GPM Satellite Rainfall (7d / 14d) + 4 Flood Threshold Crossings */}
        <div className="border border-slate-200 dark:border-slate-800 rounded-md bg-slate-50/60 dark:bg-slate-800/40 p-3.5 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <div>
              <span className="font-semibold text-slate-900 dark:text-slate-100">
                Cruce de Umbrales de Crecida (DMH + NASA POWER GPM Satelital)
              </span>
              <span className="block text-[11px] text-slate-500 dark:text-slate-400">
                El acumulado satelital de 7 días calibra la saturación previa del suelo en el tiempo hasta afectación.
              </span>
            </div>
            <div className="flex flex-wrap items-center gap-3 font-mono tabular-nums text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-slate-700 dark:text-slate-300">
              <span>
                NASA GPM 7d:{' '}
                <strong className="text-sky-800 dark:text-sky-400">
                  {nasaRain?.available ? `${nasaRain.accum7dMm.toFixed(1)} mm` : 'S/D'}
                </strong>
              </span>
              <span className="text-slate-300 dark:text-slate-700">|</span>
              <span>
                14d:{' '}
                <strong className="text-slate-900 dark:text-slate-100">
                  {nasaRain?.available ? `${nasaRain.accum14dMm.toFixed(1)} mm` : 'S/D'}
                </strong>
              </span>
              {nasaRain?.latestValidDate && (
                <>
                  <span className="text-slate-300 dark:text-slate-700">|</span>
                  <span className="text-slate-500 dark:text-slate-400">
                    Dato válido: {nasaRain.latestValidDate}
                  </span>
                </>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-2.5 text-xs">
            {floodThresholds.map((th) => {
              const badgeCls =
                th.status === 'Superado'
                  ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300 border-red-300 dark:border-red-800'
                  : th.status === 'En vigilancia'
                    ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300 border-amber-300 dark:border-amber-800'
                    : th.status === 'Sin dato'
                      ? 'bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-400 border-slate-300 dark:border-slate-700'
                      : 'bg-emerald-50 dark:bg-emerald-950/50 text-emerald-800 dark:text-emerald-300 border-emerald-200 dark:border-emerald-800';
              return (
                <div
                  key={th.id}
                  className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-md p-2.5 space-y-1"
                >
                  <div className="flex items-center justify-between gap-2">
                    <span className="font-semibold text-slate-900 dark:text-slate-100">{th.label}</span>
                    <span
                      className={`px-1.5 py-0.5 text-[10px] font-semibold rounded border whitespace-nowrap ${badgeCls}`}
                    >
                      {th.status}
                    </span>
                  </div>
                  <div className="text-base font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100">
                    {th.available ? `${th.value.toFixed(1)} ${th.unit}` : 'S/D'}
                    <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">
                      / {th.limit} {th.unit}
                    </span>
                  </div>
                  <div className="text-[11px] text-slate-500 dark:text-slate-400">{th.sub}</div>
                </div>
              );
            })}
          </div>
        </div>
      </section>

      {/* Section 1: Interactive Map of Crossing Seeds, Rivers, Streams & Creeks */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {(
              [
                {id: 'todos', label: 'Todos'},
                {id: 'cruces', label: `Semillas de Cruces (${filteredCounts.totalCruces})`},
                {id: 'rio', label: `Ríos (${filteredCounts.rios})`},
                {id: 'arroyo', label: `Arroyos (${filteredCounts.arroyos})`},
                {id: 'riachuelo', label: `Riachuelos (${filteredCounts.riachuelos})`},
              ] as const
            ).map((btn) => (
              <button
                key={btn.id}
                type="button"
                onClick={() => setFilterMode(btn.id)}
                className={`px-2.5 py-1 rounded-md font-medium border transition-colors cursor-pointer whitespace-nowrap ${
                  filterMode === btn.id
                    ? 'bg-sky-700 text-white border-sky-700'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {btn.label}
              </button>
            ))}
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            {isLargeDistrict && (
              <button
                type="button"
                onClick={() => {
                  const map = mapRef.current;
                  if (!map) return;
                  if (focusScope === 'city' && districtBoundsRef.current?.isValid()) {
                    setFocusScope('district');
                    map.fitBounds(districtBoundsRef.current, {padding: [18, 18], maxZoom: 13});
                  } else {
                    setFocusScope('city');
                    map.fitBounds(
                      [
                        [district.lat - 0.085, district.lon - 0.095],
                        [district.lat + 0.085, district.lon + 0.095],
                      ],
                      {padding: [18, 18], maxZoom: 13}
                    );
                  }
                }}
                className="px-2.5 py-1 rounded border border-sky-300 dark:border-sky-800 bg-sky-50 dark:bg-sky-950/60 text-sky-900 dark:text-sky-200 hover:bg-sky-100 dark:hover:bg-sky-900/60 font-medium cursor-pointer whitespace-nowrap"
              >
                {focusScope === 'city' ? 'Ver distrito completo' : 'Centrar ciudad principal'}
              </button>
            )}
            <button
              type="button"
              onClick={() => setBasemap('osm')}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                basemap === 'osm'
                  ? 'bg-slate-900 dark:bg-sky-700 text-white border-slate-900 dark:border-sky-700'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Vial (Calles y Puentes)
            </button>
            <button
              type="button"
              onClick={() => setBasemap('esri')}
              className={`px-2.5 py-1 rounded border cursor-pointer ${
                basemap === 'esri'
                  ? 'bg-slate-900 dark:bg-sky-700 text-white border-slate-900 dark:border-sky-700'
                  : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
              }`}
            >
              Satélite HD
            </button>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-3">
          <div
            ref={mapWrapperRef}
            className="lg:col-span-2 relative border-b lg:border-b-0 lg:border-r border-slate-200 dark:border-slate-800 overflow-hidden"
          >
            <div ref={mapContainerRef} className="w-full h-[430px] bg-slate-100 dark:bg-slate-950 z-10" />
            {wwLoading && (
              <div className="absolute top-3 left-14 z-20 bg-white/95 dark:bg-slate-900/95 border border-slate-200 dark:border-slate-700 rounded-md px-3 py-1.5 text-xs text-slate-700 dark:text-slate-200 shadow-xs">
                Extrayendo ríos, arroyos y cruces de OpenStreetMap...
              </div>
            )}
            {wwError && (
              <div className="absolute bottom-3 left-3 right-3 z-20 bg-red-50 dark:bg-red-950/90 border border-red-200 dark:border-red-800 rounded-md px-3 py-2 text-xs text-red-800 dark:text-red-200">
                {wwError}
              </div>
            )}

            {/* Floating Pop-up on Clicked Crossing Point with Clickable Info Icon */}
            {crossingPopupOpen && selectedImpact && crossingPopupPixel && (() => {
              const wrapW = mapWrapperRef.current?.clientWidth ?? 640;
              const wrapH = mapWrapperRef.current?.clientHeight ?? 430;
              const xPct = Math.max(
                14,
                Math.min(86, (crossingPopupPixel.x / Math.max(1, wrapW)) * 100)
              );
              const yPct = Math.max(
                10,
                Math.min(90, (crossingPopupPixel.y / Math.max(1, wrapH)) * 100)
              );
              const showBelow = yPct < 48;

              return (
                <div
                  role="dialog"
                  aria-label="Detalle del punto de cruce"
                  style={{left: `${xPct}%`, top: `${yPct}%`}}
                  className={`absolute z-[950] w-64 bg-white/98 dark:bg-slate-900/98 backdrop-blur-xs border border-slate-300 dark:border-slate-700 shadow-xl rounded-lg p-3 text-xs -translate-x-1/2 ${
                    showBelow
                      ? 'translate-y-3'
                      : '-translate-y-[calc(100%+12px)]'
                  }`}
                >
                  <div className="flex items-start justify-between gap-2 pb-1.5 mb-2 border-b border-slate-200 dark:border-slate-800">
                    <div className="min-w-0">
                      <div className="text-[10px] font-semibold uppercase tracking-wide text-sky-700 dark:text-sky-400">
                        {selectedImpact.kindLabel}
                      </div>
                      <div className="font-bold text-slate-900 dark:text-slate-100 truncate">
                        {selectedImpact.name}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => setShowMethodModal((prev) => !prev)}
                        title="Ver metodología del cálculo de minutos, fuente y explicación"
                        aria-label="Ver metodología del cálculo de minutos"
                        className="inline-flex items-center justify-center w-6 h-6 rounded-full bg-sky-100 hover:bg-sky-200 dark:bg-sky-900/60 dark:hover:bg-sky-800 text-sky-800 dark:text-sky-300 transition-colors cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setCrossingPopupOpen(false);
                          setShowMethodModal(false);
                        }}
                        aria-label="Cerrar pop-up de cruce"
                        className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 rounded cursor-pointer"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                  </div>

                  <div className="space-y-1.5 text-[11px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Cota SRTM:</span>
                      <strong className="font-mono text-slate-900 dark:text-slate-100">
                        {selectedImpact.elevM.toFixed(1)} m (
                        {selectedImpact.heightAboveRiverM >= 0 ? '+' : ''}
                        {selectedImpact.heightAboveRiverM.toFixed(1)} m)
                      </strong>
                    </div>
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-slate-500 dark:text-slate-400">Afectación:</span>
                      <strong className="font-mono text-sky-800 dark:text-sky-400">
                        {selectedImpact.impactLabel}
                      </strong>
                    </div>
                  </div>

                  <button
                    type="button"
                    onClick={() => setShowMethodModal(true)}
                    className="mt-2.5 w-full inline-flex items-center justify-center gap-1.5 px-2.5 py-1.5 rounded border border-sky-200 dark:border-sky-800 bg-sky-50 hover:bg-sky-100 dark:bg-sky-950/50 dark:hover:bg-sky-900/60 text-[11px] font-semibold text-sky-800 dark:text-sky-300 transition-colors cursor-pointer"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                    Cómo se calculan los minutos
                  </button>
                </div>
              );
            })()}

            {/* Methodology, Sources & Short Explanation Modal */}
            {showMethodModal && selectedImpact && (
              <div
                role="dialog"
                aria-modal="true"
                aria-label="Metodología del cálculo de minutos de afectación"
                className="fixed inset-0 z-[1200] flex items-center justify-center p-4 bg-slate-950/60 backdrop-blur-xs"
                onClick={() => setShowMethodModal(false)}
              >
                <div
                  className="w-full max-w-lg bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-xl shadow-2xl overflow-hidden text-xs"
                  onClick={(e) => e.stopPropagation()}
                >
                  <div className="flex items-start justify-between gap-3 px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <div className="flex items-center gap-2">
                      <span className="inline-flex items-center justify-center w-7 h-7 rounded-full bg-sky-100 dark:bg-sky-900/60 text-sky-800 dark:text-sky-300 shrink-0">
                        <Info className="w-4 h-4" aria-hidden="true" />
                      </span>
                      <div>
                        <h4 className="text-sm font-bold text-slate-900 dark:text-slate-100">
                          Metodología del Cálculo de Minutos
                        </h4>
                        <p className="text-[11px] text-slate-500 dark:text-slate-400">
                          {selectedImpact.name} · {selectedImpact.waterwayLabel}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowMethodModal(false)}
                      aria-label="Cerrar metodología"
                      className="p-1 text-slate-400 hover:text-slate-800 dark:hover:text-slate-200 rounded cursor-pointer"
                    >
                      <X className="w-4 h-4" aria-hidden="true" />
                    </button>
                  </div>

                  <div className="p-4 space-y-3.5 max-h-[75vh] overflow-y-auto">
                    <div className="rounded-lg border border-sky-200 dark:border-sky-800/70 bg-sky-50/70 dark:bg-sky-950/30 p-3 text-slate-700 dark:text-slate-300 leading-relaxed">
                      <div className="font-semibold text-sky-900 dark:text-sky-200 mb-1">
                        ¿Qué significa este tiempo?
                      </div>
                      Estima cuántos minutos u horas faltan para que la lluvia sature ese cruce o arroyo. Se calcula sumando el tiempo que tarda en empezar la lluvia más el tiempo que demora el agua en acumularse según el tamaño del cauce, la fuerza del aguacero, la altura sobre el río y si el suelo ya está mojado de días anteriores.
                    </div>

                    <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/40 p-3 space-y-2">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Cálculo aplicado en este punto ({selectedImpact.impactLabel})
                      </div>
                      <div className="font-mono text-[11px] bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded px-2.5 py-1.5 text-slate-800 dark:text-slate-200">
                        Tiempo total = Inicio de lluvia + (Tipo cauce × Lluvia × Margen × Pendiente × Suelo × Nivel DMH)
                      </div>
                      <div className="grid grid-cols-2 gap-2 text-[11px] font-mono text-slate-700 dark:text-slate-300">
                        <div>
                          Inicio lluvia:{' '}
                          <strong>
                            {selectedImpact.rainOnsetHours !== null
                              ? `${Math.round(selectedImpact.rainOnsetHours * 60)} min`
                              : 'Sin lluvia'}
                          </strong>
                        </div>
                        <div>
                          Demora escurrimiento:{' '}
                          <strong>
                            {selectedImpact.rainOnsetHours !== null
                              ? `${Math.round(selectedImpact.runoffDelayHours * 60)} min`
                              : '0 min'}
                          </strong>
                        </div>
                        <div>
                          Intensidad usada:{' '}
                          <strong>{selectedImpact.methodology.effectiveRateMmH} mm/h</strong>
                        </div>
                        <div>
                          Altura / Pendiente:{' '}
                          <strong>
                            +{selectedImpact.heightAboveRiverM.toFixed(1)} m ·{' '}
                            {selectedImpact.slopeDeg.toFixed(1)}°
                          </strong>
                        </div>
                        <div>
                          Lluvia previa (7d):{' '}
                          <strong>{selectedImpact.methodology.effectiveAntecedentMm} mm</strong>
                        </div>
                        <div>
                          Factor cauce / DMH:{' '}
                          <strong>
                            ×{selectedImpact.methodology.catMultiplier} / ×
                            {selectedImpact.methodology.dmhAlertFactor}
                          </strong>
                        </div>
                      </div>
                    </div>

                    <div className="space-y-1.5">
                      <div className="font-semibold text-slate-900 dark:text-slate-100">
                        Fuentes de datos utilizadas
                      </div>
                      <ul className="space-y-1 text-[11px] text-slate-600 dark:text-slate-300 list-disc pl-4">
                        <li>
                          <strong>DMH / DINAC Paraguay</strong> (EMAs y pluviómetros en vivo + nivel del río).
                        </li>
                        <li>
                          <strong>Pronóstico Horario de Precipitación</strong> (ventana de 48 h para inicio e intensidad en mm/h).
                        </li>
                        <li>
                          <strong>NASA POWER GPM</strong> (precipitación satelital de los últimos 7 días para saturación previa del suelo).
                        </li>
                        <li>
                          <strong>NASA / USGS SRTM 30 m (AWS Terrarium)</strong> (elevación del cruce y pendiente local).
                        </li>
                        <li>
                          <strong>OpenStreetMap (Overpass API)</strong> (ubicación de puentes, confluencias, arroyos y ríos).
                        </li>
                      </ul>
                    </div>
                  </div>
                </div>
              </div>
            )}
          </div>

          {/* Right Legend & Selected Crossing Seed Card */}
          <div className="p-4 flex flex-col justify-between gap-4 bg-white dark:bg-slate-900 text-xs">
            <div className="space-y-3">
              <div className="font-semibold text-slate-900 dark:text-slate-100">
                Simbología de Red Hídrica y Semillas
              </div>
              <div className="space-y-2 text-[11px] text-slate-700 dark:text-slate-300">
                <div className="flex items-center gap-2">
                  <span className="w-5 h-1 bg-[#1d4ed8] inline-block rounded-full" />
                  <span>Ríos principales (cauce permanente)</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-5 h-0.5 bg-[#0284c7] inline-block rounded-full" />
                  <span>Arroyos tributarios urbanos y rurales</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-5 border-t-2 border-dashed border-[#38bdf8] inline-block" />
                  <span>Riachuelos, brazos y canales de drenaje</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-red-600 border border-white shadow-xs inline-block shrink-0" />
                  <span>Semilla de cruce vial / puente sobre cauce</span>
                </div>
                <div className="flex items-center gap-2">
                  <span className="w-3 h-3 rounded-full bg-violet-600 border border-white shadow-xs inline-block shrink-0" />
                  <span>Semilla de confluencia (unión de cauces)</span>
                </div>
              </div>
            </div>

            {selectedImpact ? (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50 dark:bg-slate-800/50 space-y-2">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-[11px] font-semibold uppercase tracking-wide text-sky-800 dark:text-sky-400">
                    {selectedImpact.kindLabel}
                  </span>
                  <span
                    className={`px-2 py-0.5 rounded text-[11px] font-semibold ${
                      selectedImpact.severity === 'Inmediato'
                        ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                        : selectedImpact.severity === 'Corto plazo'
                          ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300'
                          : selectedImpact.severity === 'Monitoreo'
                            ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                            : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                    }`}
                  >
                    {selectedImpact.severity}
                  </span>
                </div>
                <div className="font-semibold text-slate-900 dark:text-slate-100">
                  {selectedImpact.name}
                </div>
                <div className="text-[11px] text-slate-600 dark:text-slate-400">
                  {selectedImpact.waterwayLabel}
                </div>
                <div className="grid grid-cols-2 gap-2 pt-1 font-mono tabular-nums text-[11px]">
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded p-2">
                    <div className="text-slate-500 dark:text-slate-400">Cota SRTM</div>
                    <div className="font-bold text-slate-900 dark:text-slate-100">
                      {selectedImpact.elevM.toFixed(1)} m (+
                      {selectedImpact.heightAboveRiverM.toFixed(1)} m)
                    </div>
                  </div>
                  <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded p-2">
                    <div className="flex items-center justify-between gap-1 text-slate-500 dark:text-slate-400">
                      <span>Afectación est.</span>
                      <button
                        type="button"
                        onClick={() => setShowMethodModal(true)}
                        title="Ver metodología del cálculo de minutos y fuente"
                        aria-label="Ver metodología del cálculo de minutos"
                        className="text-sky-700 hover:text-sky-900 dark:text-sky-400 dark:hover:text-sky-200 cursor-pointer"
                      >
                        <Info className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="font-bold text-sky-800 dark:text-sky-400">
                      {selectedImpact.impactLabel}
                    </div>
                  </div>
                </div>
                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400">
                  {selectedImpact.lat.toFixed(5)}, {selectedImpact.lon.toFixed(5)}
                </div>
              </div>
            ) : (
              <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50 dark:bg-slate-800/50 text-slate-500 dark:text-slate-400">
                Haz clic en una semilla de cruce del mapa para inspeccionar su cota y tiempo estimado de afectación.
              </div>
            )}
          </div>
        </div>
      </section>

      {/* Section 2: DMH Rainfall Analysis & Time-to-Impact per Region / Crossing */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Análisis de Lluvia (DMH Paraguay) y Tiempo de Afectación por Región / Cruce
            </h3>
            <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
              Estima en cuánto tiempo la lluvia observada o prevista saturará arroyos, riachuelos, puentes y barrios de {district.name} según su cota sobre el río ({riverBaselineM.toFixed(1)} m).
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-1.5 text-xs">
            <span className="text-[11px] text-slate-500 dark:text-slate-400 mr-1">Escenario:</span>
            {(
              [
                {id: 'live', label: 'DMH + Pronóstico Real'},
                {id: 20, label: 'Simular 20 mm/h'},
                {id: 45, label: 'Tormenta 45 mm/h'},
                {id: 75, label: 'Extrema 75 mm/h'},
              ] as const
            ).map((sc) => (
              <button
                key={String(sc.id)}
                type="button"
                onClick={() => setRainScenario(sc.id)}
                className={`px-2.5 py-1 rounded border font-medium cursor-pointer whitespace-nowrap ${
                  rainScenario === sc.id
                    ? 'bg-sky-700 text-white border-sky-700'
                    : 'bg-white dark:bg-slate-800 text-slate-700 dark:text-slate-200 border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-700'
                }`}
              >
                {sc.label}
              </button>
            ))}
          </div>
        </div>

        {/* 48-hour Rain Arrival Bar Timeline */}
        {rainData && rainData.hourlyForecast.length > 0 && (
          <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <span className="font-semibold text-slate-800 dark:text-slate-200">
                Ventana Horaria de Precipitación (Próximas 48 horas · {district.name})
              </span>
              <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400">
                {summary?.peakHourIso
                  ? `Pico previsto: ${formatHourShort(summary.peakHourIso)} (${summary.peakRateMmH} mm/h)`
                  : 'Sin picos convectivos significativos'}
              </span>
            </div>

            <div className="flex items-end gap-1 h-20 pt-2 pb-1 overflow-x-auto">
              {rainData.hourlyForecast.slice(0, 36).map((pt) => {
                const maxBar = Math.max(
                  5,
                  ...rainData.hourlyForecast.slice(0, 36).map((p) => p.precipMmH)
                );
                const pct =
                  pt.precipMmH > 0
                    ? Math.max(10, Math.round((pt.precipMmH / maxBar) * 100))
                    : Math.max(4, Math.round(pt.probPct * 0.25));
                return (
                  <div
                    key={pt.timeIso}
                    title={`${formatHourShort(pt.timeIso)}: ${pt.precipMmH} mm/h · Prob ${pt.probPct}%`}
                    className="flex-1 min-w-[10px] h-full flex flex-col justify-end group"
                  >
                    <div
                      className={`w-full rounded-t transition-all ${
                        pt.precipMmH >= 10
                          ? 'bg-red-500'
                          : pt.precipMmH >= 2
                            ? 'bg-sky-600'
                            : pt.precipMmH > 0
                              ? 'bg-sky-400'
                              : 'bg-slate-200 dark:bg-slate-700'
                      }`}
                      style={{height: `${pct}%`}}
                    />
                  </div>
                );
              })}
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono text-slate-400 dark:text-slate-500">
              <span>Ahora (0 h)</span>
              <span>+12 h</span>
              <span>+24 h</span>
              <span>+36 h</span>
            </div>
          </div>
        )}

        {/* Impact Timeline Table */}
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/70 dark:bg-slate-950/40">
                <th className="py-2.5 px-4 font-medium">Región / Semilla de Cruce</th>
                <th className="py-2.5 px-4 font-medium">Tipo</th>
                <th className="py-2.5 px-4 font-medium">Cauce / Sistema</th>
                <th className="py-2.5 px-4 font-medium text-right">Cota / Margen</th>
                <th className="py-2.5 px-4 font-medium text-right">
                  Tiempo de Afectación
                </th>
                <th className="py-2.5 px-4 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
              {impactTargets.slice(0, 24).map((row) => (
                <tr
                  key={row.id}
                  onClick={() => {
                    setSelectedCrossingId(row.id);
                    setCrossingPopupOpen(true);
                    setShowMethodModal(false);
                    if (mapRef.current) {
                      mapRef.current.setView([row.lat, row.lon], 14, {animate: true});
                    }
                  }}
                  className={`cursor-pointer transition-colors ${
                    selectedCrossingId === row.id
                      ? 'bg-sky-50/70 dark:bg-sky-950/40'
                      : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/40'
                  }`}
                >
                  <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100">
                    <span className="inline-flex items-center gap-1.5">
                      <MapPin className="w-3 h-3 text-slate-400 dark:text-slate-500 shrink-0" aria-hidden="true" />
                      {row.name}
                    </span>
                  </td>
                  <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400 whitespace-nowrap">
                    {row.kindLabel}
                  </td>
                  <td className="py-2.5 px-4 text-slate-700 dark:text-slate-300">{row.waterwayLabel}</td>
                  <td className="py-2.5 px-4 font-mono tabular-nums text-right whitespace-nowrap text-slate-700 dark:text-slate-300">
                    {row.elevM.toFixed(1)} m (
                    {row.heightAboveRiverM >= 0 ? '+' : ''}
                    {row.heightAboveRiverM.toFixed(1)} m)
                  </td>
                  <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-right whitespace-nowrap text-slate-900 dark:text-slate-100">
                    {row.impactLabel}
                  </td>
                  <td className="py-2.5 px-4 whitespace-nowrap">
                    <span
                      className={`inline-block px-2 py-0.5 rounded text-[11px] font-semibold ${
                        row.severity === 'Inmediato'
                          ? 'bg-red-100 dark:bg-red-950/60 text-red-800 dark:text-red-300'
                          : row.severity === 'Corto plazo'
                            ? 'bg-orange-100 dark:bg-orange-950/60 text-orange-800 dark:text-orange-300'
                            : row.severity === 'Monitoreo'
                              ? 'bg-amber-100 dark:bg-amber-950/60 text-amber-800 dark:text-amber-300'
                              : 'bg-emerald-100 dark:bg-emerald-950/60 text-emerald-800 dark:text-emerald-300'
                      }`}
                    >
                      {row.severity}
                    </span>
                  </td>
                </tr>
              ))}
              {impactTargets.length === 0 && (
                <tr>
                  <td colSpan={6} className="py-6 text-center text-slate-500 dark:text-slate-400">
                    {wwLoading
                      ? 'Calculando tiempos de concentración y afectación...'
                      : 'Sin cruces mapeados dentro de este polígono.'}
                  </td>
                </tr>
              )}
            </tbody>
          </table>
        </div>
      </section>

      {/* Section 3: DMH Paraguay EMAs & Automatic Rainfall Gauges */}
      <section className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                EMAs Cercanas (DMH Paraguay)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                Estaciones meteorológicas automáticas más próximas a {district.name}
              </p>
            </div>
            <Droplets className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
          </div>

          {rainError ? (
            <div className="p-4 text-xs text-red-700 dark:text-red-400">{rainError}</div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-xs">
                <thead>
                  <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/40">
                    <th className="py-2 px-3 font-medium">Estación / Depto.</th>
                    <th className="py-2 px-3 font-medium text-right">Dist.</th>
                    <th className="py-2 px-3 font-medium text-right">Temp / HR</th>
                    <th className="py-2 px-3 font-medium text-right">Lluvia</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                  {(rainData?.nearestEmas ?? []).map((st) => (
                    <tr key={`${st.code}-${st.name}`} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                      <td className="py-2 px-3">
                        <div className="font-medium text-slate-900 dark:text-slate-100">{st.name}</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          {st.department} · {st.txStatus}
                        </div>
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {st.distanceKm} km
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-700 dark:text-slate-300 whitespace-nowrap">
                        {st.tempC != null ? `${st.tempC.toFixed(1)} °C` : 'S/D'} ·{' '}
                        {st.humidityPct != null ? `${st.humidityPct}%` : 'S/D'}
                      </td>
                      <td className="py-2 px-3 font-mono tabular-nums font-semibold text-right text-sky-800 dark:text-sky-400 whitespace-nowrap">
                        {st.precipMm != null ? `${st.precipMm.toFixed(1)} mm` : '0.0 mm'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>

        <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
          <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex items-center justify-between gap-2">
            <div>
              <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Precipitación Automática DMH (Acumulado Hoy)
              </h3>
              <p className="text-xs text-slate-500 dark:text-slate-400">
                {rainData && rainData.deptAccumStations.length > 0
                  ? `Registros activos en ${district.department}`
                  : `Sin lluvias registradas en ${district.department} — Top nacional DMH`}
              </p>
            </div>
            <CloudRain className="w-4 h-4 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
          </div>

          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse text-xs">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/40">
                  <th className="py-2 px-3 font-medium">Estación</th>
                  <th className="py-2 px-3 font-medium">Departamento</th>
                  <th className="py-2 px-3 font-medium text-right">Acumulado</th>
                  <th className="py-2 px-3 font-medium text-right">Último dato</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                {(rainData && rainData.deptAccumStations.length > 0
                  ? rainData.deptAccumStations
                  : rainData?.nationalAccumStations ?? []
                ).map((st) => (
                  <tr key={st.stationId} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40">
                    <td className="py-2 px-3 font-medium text-slate-900 dark:text-slate-100">
                      {st.stationName}
                    </td>
                    <td className="py-2 px-3 text-slate-600 dark:text-slate-400">{st.department}</td>
                    <td className="py-2 px-3 font-mono tabular-nums font-semibold text-right text-sky-800 dark:text-sky-400 whitespace-nowrap">
                      {st.valueMm.toFixed(1)} mm
                    </td>
                    <td className="py-2 px-3 font-mono tabular-nums text-right text-slate-500 dark:text-slate-400 whitespace-nowrap">
                      {st.lastObserved.slice(11, 16) || st.txStatus}
                    </td>
                  </tr>
                ))}
                {rainData &&
                  rainData.deptAccumStations.length === 0 &&
                  rainData.nationalAccumStations.length === 0 && (
                    <tr>
                      <td colSpan={4} className="py-6 text-center text-slate-500 dark:text-slate-400">
                        Sin acumulados significativos reportados en las últimas horas por la red DMH.
                      </td>
                    </tr>
                  )}
              </tbody>
            </table>
          </div>
        </div>
      </section>

      <div className="px-4 py-2.5 border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/40 rounded-lg text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
        <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
        <span>
          <strong>Nota técnica:</strong> Los tiempos de concentración y umbrales combinados (DMH + NASA POWER GPM) son cálculos técnicos de monitoreo y referencia. <strong>No constituyen alerta oficial (DMH / SEN).</strong>
        </span>
      </div>
    </div>
  );
};
