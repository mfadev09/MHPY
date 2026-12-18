import {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  AlertTriangle,
  ArrowUpRight,
  Check,
  ChevronDown,
  Download,
  FileDown,
  FileText,
  Moon,
  RotateCcw,
  SlidersHorizontal,
  Sun,
  Waves,
} from 'lucide-react';
import {AsuncionTopoCanvas, LiveMapSummary} from './components/AsuncionTopoCanvas';
import {GeeCodeViewer} from './components/GeeCodeViewer';
import {HydrologyLivePanel, LiveHydroSummary} from './components/HydrologyLivePanel';
import {RainfallCrossingsPanel} from './components/RainfallCrossingsPanel';
import {RefugiosPanel} from './components/RefugiosPanel';
import {
  type ShelterBaselineMode,
  type ShelterRecord,
  buildSheltersFromMappedRows,
  evaluateShelterZone,
  fetchGoogleSheetWorkbook,
  parseWorkbookSheet,
} from './utils/shelterExcelParser';
import {
  LEGAL_DISCLAIMER_TEXT,
  type SatelliteTelemetrySnapshot,
  exportExecutiveReportPdf,
  exportExecutiveReportTxt,
  exportSatelliteMetadataCsv,
} from './utils/executiveReportExporter';
import type {
  S1SarMethod,
  S2OpticalIndex,
  SatelliteSensorMode,
} from './utils/sentinelWaterLayer';
import {
  fetchIneDistrictStats,
  type IneDistrictCensusStats,
} from './utils/ineCensusClient';
import {
  ELEVATION_ZONES,
  EXPOSED_HOUSING_SECTORS_2026,
  estimateDistrictBufferAreaKm2,
} from './data/asuncionTopography';
import {
  PARAGUAY_DEPARTMENTS,
  PARAGUAY_DISTRICTS,
  findDistrictById,
} from './data/paraguayDistricts';
import {
  ASUNCION_PRESETS,
  AoiMode,
  DEFAULT_GEE_CONFIG,
  GeeScriptConfig,
  generateGeeScript,
} from './utils/geeScriptGenerator';

type WorkspaceTab =
  | 'mapa'
  | 'hidrologia'
  | 'lluvia-cauces'
  | 'refugios'
  | 'viviendas'
  | 'gee';

const SHELTERS_STORAGE_KEY = 'monitor_hidrico_shelters_v2';
const THEME_STORAGE_KEY = 'monitor_hidrico_theme';

export default function App() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    try {
      const saved = localStorage.getItem(THEME_STORAGE_KEY);
      if (saved === 'dark' || saved === 'light') return saved;
      if (
        typeof window !== 'undefined' &&
        window.matchMedia?.('(prefers-color-scheme: dark)').matches
      ) {
        return 'dark';
      }
    } catch {
      // ignore storage errors
    }
    return 'light';
  });
  const [config, setConfig] = useState<GeeScriptConfig>(DEFAULT_GEE_CONFIG);
  const [deptFilter, setDeptFilter] = useState<string>('Todos');
  const [liveHydroSummary, setLiveHydroSummary] = useState<LiveHydroSummary>({});
  const [liveMapSummary, setLiveMapSummary] = useState<LiveMapSummary | undefined>(undefined);
  const [ineStats, setIneStats] = useState<IneDistrictCensusStats | null>(null);
  const [ineLoading, setIneLoading] = useState<boolean>(false);
  const [exportFeedback, setExportFeedback] = useState<'pdf' | 'txt' | 'csv' | null>(null);
  const [openExportMenu, setOpenExportMenu] = useState<boolean>(false);
  const [openSidebarSections, setOpenSidebarSections] = useState<{
    district: boolean;
    hydro: boolean;
    layers: boolean;
  }>({
    district: true,
    hydro: true,
    layers: false,
  });
  const [sensorMode, setSensorMode] = useState<SatelliteSensorMode>('fusion');
  const [satelliteTelemetry, setSatelliteTelemetry] =
    useState<SatelliteTelemetrySnapshot | null>(null);
  const [activeTab, setActiveTab] = useState<WorkspaceTab>('mapa');
  const [shelterBaselineMode, setShelterBaselineMode] =
    useState<ShelterBaselineMode>('nearest-district');
  const [shelters, setShelters] = useState<ShelterRecord[]>(() => {
    try {
      localStorage.removeItem('monitor_hidrico_shelters_v1');
      localStorage.removeItem('monitor_hidrico_sheet_url_v1');
      const saved = localStorage.getItem(SHELTERS_STORAGE_KEY);
      if (!saved) return [];
      const parsed = JSON.parse(saved);
      return Array.isArray(parsed) ? parsed : [];
    } catch {
      return [];
    }
  });
  const [autoSyncEnabled, setAutoSyncEnabled] = useState<boolean>(true);
  const [sheetSyncing, setSheetSyncing] = useState<boolean>(false);
  const [lastSyncedAt, setLastSyncedAt] = useState<string | null>(null);
  const [sheetSyncNotice, setSheetSyncNotice] = useState<string | null>(null);
  const [sheetSyncError, setSheetSyncError] = useState<string | null>(null);

  const exportMenuRef = useRef<HTMLDivElement | null>(null);
  const coordCacheRef = useRef<
    Map<string, {lat: number; lon: number; resolvedUrl: string}>
  >(new Map());
  const syncInFlightRef = useRef<boolean>(false);

  useEffect(() => {
    document.documentElement.classList.toggle('dark', theme === 'dark');
    try {
      localStorage.setItem(THEME_STORAGE_KEY, theme);
    } catch {
      // ignore storage errors
    }
  }, [theme]);

  useEffect(() => {
    if (!openExportMenu) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (exportMenuRef.current && !exportMenuRef.current.contains(e.target as Node)) {
        setOpenExportMenu(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpenExportMenu(false);
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [openExportMenu]);

  useEffect(() => {
    try {
      localStorage.setItem(SHELTERS_STORAGE_KEY, JSON.stringify(shelters));
    } catch {
      // ignore storage quota errors
    }
  }, [shelters]);

  const syncFromGoogleSheet = useCallback(async () => {
    if (syncInFlightRef.current) return;
    syncInFlightRef.current = true;
    setSheetSyncing(true);
    setSheetSyncError(null);

    try {
      const buffer = await fetchGoogleSheetWorkbook();
      const preview = parseWorkbookSheet(buffer);
      const {shelters: parsed, resolvedShortLinksCount, unresolvedShortLinksCount} =
        await buildSheltersFromMappedRows(
          preview,
          preview.suggestedMapping,
          coordCacheRef.current
        );

      if (parsed.length > 0) {
        setShelters(parsed);
        const located = parsed.filter((s) => s.lat !== null && s.lon !== null).length;
        const nowStr = new Date().toLocaleTimeString('es-PY', {
          hour: '2-digit',
          minute: '2-digit',
          second: '2-digit',
        });
        setLastSyncedAt(nowStr);
        const parts = [
          `Matriz oficial sincronizada (${parsed.length} refugios · ${located} georreferenciados`,
        ];
        if (resolvedShortLinksCount > 0) {
          parts.push(`${resolvedShortLinksCount} enlaces nuevos resueltos`);
        }
        if (unresolvedShortLinksCount > 0) {
          parts.push(`${unresolvedShortLinksCount} enlaces sin coordenadas`);
        }
        setSheetSyncNotice(`${parts.join(' · ')})`);
      } else {
        setSheetSyncError('La matriz oficial no devolvió filas de refugios.');
      }
    } catch (err) {
      setSheetSyncError(
        err instanceof Error
          ? err.message
          : 'No se pudo sincronizar la matriz oficial.'
      );
    } finally {
      syncInFlightRef.current = false;
      setSheetSyncing(false);
    }
  }, []);

  // Initial sync on load + real-time 60s polling when enabled
  useEffect(() => {
    void syncFromGoogleSheet();
  }, [syncFromGoogleSheet]);

  useEffect(() => {
    if (!autoSyncEnabled) return;
    const timer = setInterval(() => {
      void syncFromGoogleSheet();
    }, 60_000);
    return () => clearInterval(timer);
  }, [autoSyncEnabled, syncFromGoogleSheet]);

  const openWorkspaceTab = (tab: WorkspaceTab) => {
    setActiveTab(tab);
    const el = document.getElementById('workspace-tabs');
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'start'});
    }
  };

  const selectedDistrict = useMemo(
    () => findDistrictById(config.districtId),
    [config.districtId]
  );

  const evaluatedSheltersForMap = useMemo(
    () =>
      shelters.map((s) =>
        evaluateShelterZone(
          s,
          selectedDistrict,
          config.riverBaselineM,
          shelterBaselineMode
        )
      ),
    [shelters, selectedDistrict, config.riverBaselineM, shelterBaselineMode]
  );

  useEffect(() => {
    let active = true;
    setIneStats(null);
    setIneLoading(true);
    fetchIneDistrictStats(selectedDistrict)
      .then((data) => {
        if (!active) return;
        setIneStats(data);
      })
      .catch(() => {
        if (!active) return;
        setIneStats(null);
      })
      .finally(() => {
        if (active) setIneLoading(false);
      });
    return () => {
      active = false;
    };
  }, [selectedDistrict]);

  const filteredDistricts = useMemo(() => {
    if (deptFilter === 'Todos') return PARAGUAY_DISTRICTS;
    return PARAGUAY_DISTRICTS.filter((d) => d.department === deptFilter);
  }, [deptFilter]);

  const geeCode = useMemo(() => generateGeeScript(config), [config]);

  const isGaul = config.aoiMode === 'fao-gaul-buffer';

  const activeDistrictName = config.useCustomDistrictName
    ? `${config.customAdm2 || 'Distrito'} (${config.customAdm1 || 'Depto.'})`
    : `${selectedDistrict.name} (${selectedDistrict.department})`;

  const totalAreaKm2 = useMemo(() => {
    if (isGaul) {
      return estimateDistrictBufferAreaKm2(
        selectedDistrict,
        config.radiusKm,
        config.excludeChacoMargin
      );
    }
    return Math.PI * Math.max(1, config.radiusKm) * Math.max(1, config.radiusKm);
  }, [isGaul, selectedDistrict, config.radiusKm, config.excludeChacoMargin]);

  const totalExposedHouses2026 = useMemo(
    () =>
      EXPOSED_HOUSING_SECTORS_2026.reduce(
        (acc, item) => acc + item.estimatedHouses,
        0
      ),
    []
  );

  const handleExportPdf = () => {
    exportExecutiveReportPdf({
      config,
      district: selectedDistrict,
      activeDistrictName,
      totalAreaKm2,
      totalExposedHouses2026,
      liveHydro: liveHydroSummary,
      liveMap: liveMapSummary,
      ineStats,
    });
    setExportFeedback('pdf');
    setTimeout(() => setExportFeedback(null), 2200);
  };

  const handleExportTxt = () => {
    exportExecutiveReportTxt({
      config,
      district: selectedDistrict,
      activeDistrictName,
      totalAreaKm2,
      totalExposedHouses2026,
      liveHydro: liveHydroSummary,
      liveMap: liveMapSummary,
      ineStats,
      satelliteTelemetry,
    });
    setExportFeedback('txt');
    setTimeout(() => setExportFeedback(null), 2200);
  };

  const handleExportSatelliteCsv = () => {
    exportSatelliteMetadataCsv({
      district: selectedDistrict,
      activeDistrictName,
      liveHydro: liveHydroSummary,
      satelliteTelemetry,
      mndwiThreshold: config.mndwiThreshold,
      sarDbThreshold: config.sarDbThreshold,
    });
    setExportFeedback('csv');
    setTimeout(() => setExportFeedback(null), 2200);
  };

  const handleSelectDistrict = (districtId: string) => {
    const found = findDistrictById(districtId);
    setConfig((prev) => ({
      ...prev,
      districtId: found.id,
      useCustomDistrictName: false,
      centerName: `${found.name} (${found.department})`,
      lat: found.lat,
      lon: found.lon,
      riverBaselineM: found.riverBaselineM,
      liveRiverNote: undefined,
    }));
  };

  const handleDepartmentChange = (dept: string) => {
    setDeptFilter(dept);
    if (dept !== 'Todos') {
      const firstInDept = PARAGUAY_DISTRICTS.find((d) => d.department === dept);
      if (firstInDept) {
        handleSelectDistrict(firstInDept.id);
      }
    }
  };

  const handleAoiModeChange = (mode: AoiMode) => {
    if (mode === 'fao-gaul-buffer') {
      setConfig((prev) => ({
        ...prev,
        aoiMode: 'fao-gaul-buffer',
        centerName: `${selectedDistrict.name} (FAO GAUL)`,
        lat: selectedDistrict.lat,
        lon: selectedDistrict.lon,
        radiusKm: 0.0,
      }));
    } else {
      setConfig((prev) => ({
        ...prev,
        aoiMode: 'point-buffer',
        centerName: ASUNCION_PRESETS[0].label,
        lat: ASUNCION_PRESETS[0].lat,
        lon: ASUNCION_PRESETS[0].lon,
        radiusKm: 6.7,
      }));
    }
  };

  const handlePresetChange = (presetId: string) => {
    const found = ASUNCION_PRESETS.find((p) => p.id === presetId);
    if (!found) return;
    setConfig((prev) => ({
      ...prev,
      centerName: found.label,
      lat: found.lat,
      lon: found.lon,
    }));
  };

  const selectedPresetId =
    ASUNCION_PRESETS.find(
      (p) =>
        Math.abs(p.lat - config.lat) < 0.0005 &&
        Math.abs(p.lon - config.lon) < 0.0005
    )?.id ?? 'custom';

  const riverSliderMin = Math.max(
    30,
    Math.floor(selectedDistrict.minElevM - 5)
  );
  const riverSliderMax = Math.max(
    riverSliderMin + 15,
    Math.ceil(selectedDistrict.riverBaselineM + 12),
    Math.ceil(config.riverBaselineM + 2)
  );

  const activeTopographicLayerCount =
    Number(config.includeHousingPolygons2026) +
    Number(config.includeHillshade) +
    Number(config.includeContours) +
    Number(isGaul && config.radiusKm > 0 && config.excludeChacoMargin);

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100 transition-colors">
      {/* Top Bar Contract: 3 zones separated by gap-6 */}
      <header className="sticky top-0 z-30 bg-white/95 dark:bg-slate-950/90 backdrop-blur-xs border-b border-slate-200 dark:border-slate-800">
        <div className="max-w-[1440px] mx-auto px-4 sm:px-6 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-4 sm:gap-6">
          <a
            href="#workspace-tabs"
            onClick={(e) => {
              e.preventDefault();
              openWorkspaceTab('mapa');
            }}
            className="flex items-center gap-2.5 sm:gap-3 shrink-0 min-w-0 focus-visible:outline-none"
            title="Agencia Espacial del Paraguay · GEO Lab — Monitor Hídrico Paraguay"
          >
            <img
              src={`${import.meta.env.BASE_URL}assets/aistudio/Agencia_Espacial_d6f1945a.png`}
              alt="Agencia Espacial del Paraguay"
              className="h-8 sm:h-10 max-w-[165px] sm:max-w-none w-auto object-contain shrink-0 dark:bg-white dark:px-2 dark:py-0.5 dark:rounded-md"
            />
            <span className="h-7 w-px bg-slate-200 dark:bg-slate-800 shrink-0" aria-hidden="true" />
            <span className="inline-flex items-center bg-slate-900 px-2 py-1 rounded-md shrink-0">
              <img
                src={`${import.meta.env.BASE_URL}assets/aistudio/GEO_Lab_fondo_blanco_49b48acd.png`}
                alt="GEO Lab"
                className="h-6 sm:h-7 w-auto object-contain shrink-0"
              />
            </span>
            <span className="hidden xl:inline-block h-7 w-px bg-slate-200 dark:bg-slate-800 shrink-0" aria-hidden="true" />
            <span className="hidden xl:inline-block text-sm font-bold tracking-tight text-slate-900 dark:text-slate-100 whitespace-nowrap">
              Monitor Hídrico Paraguay
            </span>
          </a>

          <nav
            aria-label="Navegación principal"
            className="hidden lg:flex items-center gap-5 text-[13px] xl:text-sm font-medium text-slate-600 dark:text-slate-400"
          >
            {(
              [
                {id: 'mapa', label: 'Mapa y Riesgo'},
                {id: 'hidrologia', label: 'Hidrología en Vivo'},
                {id: 'lluvia-cauces', label: 'Cruces y Lluvia DMH'},
                {
                  id: 'refugios',
                  label:
                    shelters.length > 0
                      ? `Refugios (${shelters.length})`
                      : 'Refugios',
                },
                {id: 'viviendas', label: 'Viviendas y Relieve'},
                {id: 'gee', label: 'Código GEE'},
              ] as const
            ).map((item) => {
              const isCurrent = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => openWorkspaceTab(item.id)}
                  className={`py-1 whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    isCurrent
                      ? 'text-slate-900 dark:text-white font-semibold underline decoration-2 decoration-sky-700 dark:decoration-sky-400 underline-offset-8'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white hover:underline underline-offset-4'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setTheme((t) => (t === 'dark' ? 'light' : 'dark'))}
              aria-label={theme === 'dark' ? 'Cambiar a modo claro' : 'Cambiar a modo oscuro'}
              title={theme === 'dark' ? 'Modo claro' : 'Modo oscuro'}
              className="inline-flex items-center gap-1.5 px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
            >
              {theme === 'dark' ? (
                <>
                  <Sun className="w-3.5 h-3.5 text-amber-400" aria-hidden="true" />
                  <span className="hidden sm:inline">Claro</span>
                </>
              ) : (
                <>
                  <Moon className="w-3.5 h-3.5 text-slate-600" aria-hidden="true" />
                  <span className="hidden sm:inline">Oscuro</span>
                </>
              )}
            </button>
          </div>
        </div>
      </header>

      {/* Main Container */}
      <main className="flex-1 max-w-[1440px] w-full mx-auto px-4 sm:px-6 py-6 sm:py-7">
        {/* Title & Quantitative Telemetry Row */}
        <section className="pb-6 mb-6 border-b border-slate-200 dark:border-slate-800">
          <div className="flex flex-col lg:flex-row lg:items-start justify-between gap-4">
            <div className="flex flex-col gap-1.5 max-w-4xl">
              <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                <span>Paraguay · Vigilancia Distrital e Hídrica</span>
                <span aria-hidden="true">·</span>
                <span>Sistema {selectedDistrict.riverSystem}</span>
              </div>

              <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-slate-100 text-balance">
                {isGaul
                  ? `Análisis Distrital: ${activeDistrictName}${config.radiusKm > 0 ? ` + Buffer ${config.radiusKm.toFixed(1)} km` : ''}`
                  : `Radio de ${config.radiusKm.toFixed(1)} km · Altitud, Riesgo y Viviendas 2026`}
              </h1>

              <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed">
                {selectedDistrict.summary}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 shrink-0 pt-1">
              <button
                type="button"
                onClick={handleExportPdf}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 dark:bg-sky-700 hover:bg-slate-800 dark:hover:bg-sky-800 rounded-md transition-colors cursor-pointer whitespace-nowrap shadow-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
              >
                {exportFeedback === 'pdf' ? (
                  <>
                    <Check className="w-3.5 h-3.5" aria-hidden="true" />
                    PDF descargado
                  </>
                ) : (
                  <>
                    <FileDown className="w-3.5 h-3.5" aria-hidden="true" />
                    Resumen Ejecutivo (PDF)
                  </>
                )}
              </button>

              <div ref={exportMenuRef} className="relative">
                <button
                  type="button"
                  aria-expanded={openExportMenu}
                  onClick={() => setOpenExportMenu((v) => !v)}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-600"
                >
                  {exportFeedback === 'txt' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      TXT descargado
                    </>
                  ) : exportFeedback === 'csv' ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" aria-hidden="true" />
                      CSV descargado
                    </>
                  ) : (
                    <>
                      <span>Más formatos</span>
                      <ChevronDown
                        className={`w-3.5 h-3.5 transition-transform ${openExportMenu ? 'rotate-180' : ''}`}
                        aria-hidden="true"
                      />
                    </>
                  )}
                </button>

                {openExportMenu && (
                  <div className="absolute right-0 mt-1.5 w-52 z-40 rounded-lg border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 shadow-lg p-1.5 space-y-1 text-xs">
                    <button
                      type="button"
                      onClick={() => {
                        handleExportTxt();
                        setOpenExportMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <FileText className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">Informe Técnico (.TXT)</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Resumen legible y métricas
                        </div>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        handleExportSatelliteCsv();
                        setOpenExportMenu(false);
                      }}
                      className="w-full flex items-center gap-2 px-2.5 py-2 rounded-md text-left text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                    >
                      <Download className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400 shrink-0" aria-hidden="true" />
                      <div>
                        <div className="font-semibold">CSV Satelital (S1 / S2)</div>
                        <div className="text-[11px] text-slate-500 dark:text-slate-400">
                          Metadatos y umbrales agua
                        </div>
                      </div>
                    </button>
                  </div>
                )}
              </div>
            </div>
          </div>

          {/* 4-column metric strip */}
          <div className="grid grid-cols-2 lg:grid-cols-4 gap-3.5 mt-5">
            <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Distrito / Ámbito</div>
              <div className="text-lg font-mono font-bold text-slate-900 dark:text-slate-100 mt-1 truncate">
                {isGaul
                  ? config.useCustomDistrictName
                    ? config.customAdm2 || 'Personalizado'
                    : selectedDistrict.name
                  : `Radio ${config.radiusKm.toFixed(1)} km`}
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                {isGaul ? 'Superficie estimada AOI' : 'Superficie circular'}
              </div>
              <div className="text-xl font-mono font-bold text-slate-900 dark:text-slate-100 mt-1">
                ~{totalAreaKm2.toFixed(0)}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                  km² {isGaul && config.radiusKm === 0 ? '(exacto)' : `(+${config.radiusKm.toFixed(1)} km)`}
                </span>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">Rango altitudinal / cota ref.</div>
              <div className="text-xl font-mono font-bold text-slate-900 dark:text-slate-100 mt-1">
                {selectedDistrict.minElevM}–{selectedDistrict.maxElevM}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                  m (ref. {config.riverBaselineM.toFixed(2)} m)
                </span>
              </div>
            </div>

            <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
              <div className="text-xs text-slate-500 dark:text-slate-400">
                Población INE 2022 {ineStats ? `· ${ineStats.totalDwellings.toLocaleString('es-PY')} viv.` : ''}
              </div>
              <div className="text-xl font-mono font-bold text-slate-900 dark:text-slate-100 mt-1">
                {ineStats
                  ? ineStats.populationTotal.toLocaleString('es-PY')
                  : ineLoading
                    ? '...'
                    : selectedDistrict.id === 'asuncion'
                      ? `~${totalExposedHouses2026.toLocaleString('es-PY')}`
                      : 'OBv3 + S2'}
                <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-1.5">
                  {ineStats
                    ? liveMapSummary && liveMapSummary.estimatedPopAtRiskTotal > 0
                      ? `hab. (${liveMapSummary.estimatedPopAtRiskTotal.toLocaleString('es-PY')} en riesgo)`
                      : `hab. (${ineStats.personsPerTotalDwelling.toFixed(2)} h/v)`
                    : selectedDistrict.id === 'asuncion'
                      ? 'unidades'
                      : 'conteo en GEE'}
                </span>
              </div>
            </div>
          </div>
        </section>

        {/* Asymmetric Split Console */}
        <div className="flex flex-col lg:flex-row items-start gap-6 xl:gap-8">
          {/* Left Calibration & Parameter Rail (Collapsible Accordions) */}
          <aside className="w-full lg:w-[320px] shrink-0 border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4 space-y-3">
            <div className="flex items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
              <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                Parámetros del Análisis
              </h2>
              <button
                type="button"
                onClick={() => {
                  setDeptFilter('Todos');
                  setConfig(DEFAULT_GEE_CONFIG);
                }}
                className="inline-flex items-center gap-1 text-xs font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 cursor-pointer whitespace-nowrap"
              >
                <RotateCcw className="w-3 h-3" aria-hidden="true" />
                Restablecer
              </button>
            </div>

            {/* Accordion 1: Distrito y Ámbito */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <button
                type="button"
                aria-expanded={openSidebarSections.district}
                onClick={() =>
                  setOpenSidebarSections((prev) => ({...prev, district: !prev.district}))
                }
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    1. Distrito y ámbito (AOI)
                  </div>
                  {!openSidebarSections.district && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                      {isGaul ? activeDistrictName : `Punto · ${config.centerName}`}
                    </div>
                  )}
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform ${
                    openSidebarSections.district ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {openSidebarSections.district && (
                <div className="p-3 space-y-3 bg-white dark:bg-slate-900">
                  <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-md">
                    <button
                      type="button"
                      onClick={() => handleAoiModeChange('fao-gaul-buffer')}
                      className={`px-2 py-1.5 text-center text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                        isGaul
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Distrito (GAUL)
                    </button>
                    <button
                      type="button"
                      onClick={() => handleAoiModeChange('point-buffer')}
                      className={`px-2 py-1.5 text-center text-[11px] font-semibold rounded transition-colors cursor-pointer ${
                        !isGaul
                          ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                          : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                      }`}
                    >
                      Punto + Radio
                    </button>
                  </div>

                  {isGaul ? (
                    <div className="space-y-2.5">
                      <div>
                        <label
                          htmlFor="dept-select"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Departamento
                        </label>
                        <select
                          id="dept-select"
                          value={deptFilter}
                          onChange={(e) => handleDepartmentChange(e.target.value)}
                          disabled={config.useCustomDistrictName}
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:opacity-50"
                        >
                          <option value="Todos">Todos ({PARAGUAY_DISTRICTS.length} distritos)</option>
                          {PARAGUAY_DEPARTMENTS.map((dept) => (
                            <option key={dept} value={dept}>
                              {dept}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label
                          htmlFor="district-select"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Distrito específico
                        </label>
                        <select
                          id="district-select"
                          value={config.districtId}
                          onChange={(e) => handleSelectDistrict(e.target.value)}
                          disabled={config.useCustomDistrictName}
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600 disabled:opacity-50"
                        >
                          {filteredDistricts.map((dist) => (
                            <option key={dist.id} value={dist.id}>
                              {dist.name} — {dist.department}
                            </option>
                          ))}
                        </select>
                      </div>

                      <label className="flex items-start gap-2 cursor-pointer text-[11px] text-slate-600 dark:text-slate-400 pt-0.5">
                        <input
                          type="checkbox"
                          checked={config.useCustomDistrictName}
                          onChange={(e) =>
                            setConfig((prev) => ({
                              ...prev,
                              useCustomDistrictName: e.target.checked,
                            }))
                          }
                          className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                        />
                        <span>Distrito manual (ADM1 / ADM2)</span>
                      </label>

                      {config.useCustomDistrictName && (
                        <div className="grid grid-cols-2 gap-2 pt-0.5">
                          <div>
                            <label
                              htmlFor="custom-adm1"
                              className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                            >
                              Depto (ADM1)
                            </label>
                            <input
                              id="custom-adm1"
                              type="text"
                              value={config.customAdm1}
                              onChange={(e) =>
                                setConfig((prev) => ({
                                  ...prev,
                                  customAdm1: e.target.value,
                                }))
                              }
                              placeholder="ej. Central"
                              className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                            />
                          </div>
                          <div>
                            <label
                              htmlFor="custom-adm2"
                              className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                            >
                              Distrito (ADM2)
                            </label>
                            <input
                              id="custom-adm2"
                              type="text"
                              value={config.customAdm2}
                              onChange={(e) =>
                                setConfig((prev) => ({
                                  ...prev,
                                  customAdm2: e.target.value,
                                }))
                              }
                              placeholder="ej. Aregua"
                              className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  ) : (
                    <div className="space-y-2.5">
                      <div>
                        <label
                          htmlFor="preset-select"
                          className="block text-[11px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                        >
                          Punto de referencia
                        </label>
                        <select
                          id="preset-select"
                          value={selectedPresetId}
                          onChange={(e) => handlePresetChange(e.target.value)}
                          className="w-full px-2.5 py-1.5 text-xs bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-md text-slate-800 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-sky-600"
                        >
                          {ASUNCION_PRESETS.map((preset) => (
                            <option key={preset.id} value={preset.id}>
                              {preset.label}
                            </option>
                          ))}
                          {selectedPresetId === 'custom' && (
                            <option value="custom">Coordenadas personalizadas</option>
                          )}
                        </select>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label
                            htmlFor="lat-input"
                            className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                          >
                            Latitud
                          </label>
                          <input
                            id="lat-input"
                            type="number"
                            step="0.001"
                            value={config.lat}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              if (!Number.isNaN(val)) {
                                setConfig((prev) => ({
                                  ...prev,
                                  centerName: 'Coordenadas personalizadas',
                                  lat: val,
                                }));
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                        </div>
                        <div>
                          <label
                            htmlFor="lon-input"
                            className="block text-[11px] text-slate-500 dark:text-slate-400 mb-1"
                          >
                            Longitud
                          </label>
                          <input
                            id="lon-input"
                            type="number"
                            step="0.001"
                            value={config.lon}
                            onChange={(e) => {
                              const val = parseFloat(e.target.value);
                              if (!Number.isNaN(val)) {
                                setConfig((prev) => ({
                                  ...prev,
                                  centerName: 'Coordenadas personalizadas',
                                  lon: val,
                                }));
                              }
                            }}
                            className="w-full px-2 py-1 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>
              )}
            </div>

            {/* Accordion 2: Cota del Río y Buffer */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <button
                type="button"
                aria-expanded={openSidebarSections.hydro}
                onClick={() =>
                  setOpenSidebarSections((prev) => ({...prev, hydro: !prev.hydro}))
                }
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    2. Cota del río y buffer
                  </div>
                  {!openSidebarSections.hydro && (
                    <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                      Cota {config.riverBaselineM.toFixed(2)} m · {isGaul ? 'Buffer' : 'Radio'} {config.radiusKm.toFixed(1)} km
                    </div>
                  )}
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform ${
                    openSidebarSections.hydro ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {openSidebarSections.hydro && (
                <div className="p-3 space-y-4 bg-white dark:bg-slate-900">
                  {/* River / flood baseline level */}
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="river-slider"
                        className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        Cota hídrica de ref.
                      </label>
                      <span className="text-xs font-mono font-semibold text-slate-900 dark:text-slate-100">
                        {config.riverBaselineM.toFixed(2)} m
                      </span>
                    </div>
                    <input
                      id="river-slider"
                      type="range"
                      min={riverSliderMin}
                      max={riverSliderMax}
                      step="0.1"
                      value={config.riverBaselineM}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          riverBaselineM: parseFloat(e.target.value),
                        }))
                      }
                      className="w-full accent-sky-700 cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      <span>{riverSliderMin} m</span>
                      {liveHydroSummary.dmhEstimatedWaterMsnm != null ? (
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({
                              ...prev,
                              riverBaselineM: Number(
                                liveHydroSummary.dmhEstimatedWaterMsnm!.toFixed(2)
                              ),
                              liveRiverNote: `Estación DMH ${liveHydroSummary.dmhStation ?? ''} (${liveHydroSummary.dmhLevelM?.toFixed(2) ?? ''} m · ${liveHydroSummary.dmhEstimatedWaterMsnm!.toFixed(2)} m s.n.m.)`,
                            }))
                          }
                          className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
                        >
                          Sincronizar DMH ({liveHydroSummary.dmhEstimatedWaterMsnm.toFixed(2)} m)
                        </button>
                      ) : (
                        <span>Base: {selectedDistrict.riverBaselineM} m</span>
                      )}
                      <span>{riverSliderMax} m</span>
                    </div>
                  </div>

                  {/* Buffer / Radius control */}
                  <div className="space-y-1.5 pt-3 border-t border-slate-200 dark:border-slate-800">
                    <div className="flex items-center justify-between">
                      <label
                        htmlFor="radius-slider"
                        className="text-xs font-semibold text-slate-700 dark:text-slate-200"
                      >
                        {isGaul ? 'Buffer externo' : 'Radio de cobertura'}
                      </label>
                      <span className="text-xs font-mono font-semibold text-sky-700 dark:text-sky-400">
                        {isGaul && config.radiusKm === 0
                          ? '0.0 km (Exacto)'
                          : `${config.radiusKm.toFixed(1)} km`}
                      </span>
                    </div>
                    <input
                      id="radius-slider"
                      type="range"
                      min={isGaul ? '0.0' : '1.0'}
                      max="15.0"
                      step="0.5"
                      value={config.radiusKm}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          radiusKm: parseFloat(e.target.value),
                        }))
                      }
                      className="w-full accent-sky-700 cursor-pointer"
                    />
                    <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400">
                      {isGaul ? (
                        <>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({...prev, radiusKm: 0.0}))
                            }
                            className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
                          >
                            0 km (Solo distrito)
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({...prev, radiusKm: 5.0}))
                            }
                            className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
                          >
                            Buffer 5.0 km
                          </button>
                        </>
                      ) : (
                        <>
                          <span>1.0 km</span>
                          <button
                            type="button"
                            onClick={() =>
                              setConfig((prev) => ({...prev, radiusKm: 6.7}))
                            }
                            className="text-sky-700 dark:text-sky-400 hover:underline font-medium cursor-pointer"
                          >
                            Fijar 6.7 km
                          </button>
                          <span>15.0 km</span>
                        </>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>

            {/* Accordion 3: Capas topográficas y GEE (Collapsed by default to keep map clean) */}
            <div className="border border-slate-200 dark:border-slate-800 rounded-md overflow-hidden">
              <button
                type="button"
                aria-expanded={openSidebarSections.layers}
                onClick={() =>
                  setOpenSidebarSections((prev) => ({...prev, layers: !prev.layers}))
                }
                className="w-full px-3 py-2.5 bg-slate-50 dark:bg-slate-800/60 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-between gap-2 text-left cursor-pointer transition-colors"
              >
                <div className="min-w-0">
                  <div className="text-xs font-semibold text-slate-800 dark:text-slate-100">
                    3. Relieve y capas del visor
                  </div>
                  {!openSidebarSections.layers && (
                    <div className="text-[11px] text-slate-500 dark:text-slate-400 mt-0.5">
                      {activeTopographicLayerCount} capa{activeTopographicLayerCount === 1 ? '' : 's'} activa{activeTopographicLayerCount === 1 ? '' : 's'} · Módulos GEE
                    </div>
                  )}
                </div>
                <ChevronDown
                  className={`w-4 h-4 text-slate-500 dark:text-slate-400 shrink-0 transition-transform ${
                    openSidebarSections.layers ? 'rotate-180' : ''
                  }`}
                  aria-hidden="true"
                />
              </button>

              {openSidebarSections.layers && (
                <div className="p-3 space-y-2.5 bg-white dark:bg-slate-900">
                  <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={config.includeHousingPolygons2026}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          includeHousingPolygons2026: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                    />
                    <span>Polígonos viviendas (Base 2026)</span>
                  </label>

                  <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                    <input
                      type="checkbox"
                      checked={config.includeHillshade}
                      onChange={(e) =>
                        setConfig((prev) => ({
                          ...prev,
                          includeHillshade: e.target.checked,
                        }))
                      }
                      className="rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                    />
                    <span>Relieve sombreado (Hillshade)</span>
                  </label>

                  <div className="space-y-2">
                    <label className="flex items-center gap-2.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
                      <input
                        type="checkbox"
                        checked={config.includeContours}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeContours: e.target.checked,
                          }))
                        }
                        className="rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Curvas de nivel</span>
                    </label>

                    {config.includeContours && (
                      <div className="pl-6 flex items-center gap-2">
                        <span className="text-[11px] text-slate-500 dark:text-slate-400">Paso:</span>
                        <div className="flex items-center gap-1">
                          {[5, 10, 20].map((val) => (
                            <button
                              key={val}
                              type="button"
                              onClick={() =>
                                setConfig((prev) => ({
                                  ...prev,
                                  contourIntervalM: val,
                                }))
                              }
                              className={`px-2 py-0.5 text-[11px] font-mono rounded border cursor-pointer ${
                                config.contourIntervalM === val
                                  ? 'bg-sky-700 text-white border-sky-700'
                                  : 'bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700'
                              }`}
                            >
                              {val}m
                            </button>
                          ))}
                        </div>
                      </div>
                    )}
                  </div>

                  {isGaul && config.radiusKm > 0 && (
                    <label className="flex items-start gap-2.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300 pt-0.5">
                      <input
                        type="checkbox"
                        checked={config.excludeChacoMargin}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            excludeChacoMargin: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Excluir margen chaqueño (Pte. Hayes)</span>
                    </label>
                  )}

                  <div className="pt-2 border-t border-slate-200 dark:border-slate-800">
                    <button
                      type="button"
                      onClick={() => openWorkspaceTab('gee')}
                      className="w-full inline-flex items-center justify-between px-2.5 py-2 text-xs font-medium text-slate-700 dark:text-slate-200 bg-slate-50 dark:bg-slate-800/80 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors cursor-pointer"
                    >
                      <span className="inline-flex items-center gap-2">
                        <SlidersHorizontal className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400" aria-hidden="true" />
                        Módulos Earth Engine
                      </span>
                      <span className="text-sky-700 dark:text-sky-400 font-semibold">Abrir</span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          </aside>

          {/* Main Stage with Focused Workspace Tabs */}
          <div className="flex-1 min-w-0 space-y-5">
            {/* Workspace Tab Switcher */}
            <div
              id="workspace-tabs"
              role="tablist"
              aria-label="Secciones de análisis"
              className="scroll-mt-20 grid grid-cols-2 sm:flex sm:flex-wrap items-center gap-1 p-1 bg-slate-200/70 dark:bg-slate-900 rounded-lg border border-slate-200 dark:border-slate-800"
            >
              {(
                [
                  {id: 'mapa', label: '1. Mapa y Riesgo'},
                  {id: 'hidrologia', label: '2. Hidrología en Vivo'},
                  {id: 'lluvia-cauces', label: '3. Cruces y Lluvia DMH'},
                  {
                    id: 'refugios',
                    label:
                      shelters.length > 0
                        ? `4. Refugios (${shelters.length})`
                        : '4. Refugios y Albergues',
                  },
                  {id: 'viviendas', label: '5. Viviendas y Relieve'},
                  {id: 'gee', label: '6. Código Earth Engine'},
                ] as const
              ).map((tab) => {
                const isSelected = activeTab === tab.id;
                return (
                  <button
                    key={tab.id}
                    type="button"
                    role="tab"
                    aria-selected={isSelected}
                    onClick={() => setActiveTab(tab.id)}
                    className={`px-3.5 py-2 text-xs font-semibold rounded-md transition-colors cursor-pointer whitespace-nowrap ${
                      isSelected
                        ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-white shadow-xs'
                        : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 hover:bg-white/50 dark:hover:bg-slate-800/50'
                    }`}
                  >
                    {tab.label}
                  </button>
                );
              })}
            </div>

            {/* Compact Live Hydrology Telemetry Bar (Visible on Map Tab) */}
            {activeTab === 'mapa' && (
              <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
                <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
                    <Waves className="w-3.5 h-3.5 text-sky-700 dark:text-sky-400" aria-hidden="true" />
                    Hidrología:
                  </span>
                  <span className="text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                    {liveHydroSummary.dmhStation
                      ? `${liveHydroSummary.dmhStation}: ${
                          liveHydroSummary.dmhLevelM != null
                            ? `${liveHydroSummary.dmhLevelM.toFixed(2)} m`
                            : 'S/D'
                        } (${
                          liveHydroSummary.dmhVariationCm != null
                            ? `${liveHydroSummary.dmhVariationCm >= 0 ? '+' : ''}${liveHydroSummary.dmhVariationCm} cm`
                            : 's/d'
                        } · ${liveHydroSummary.dmhAlertStatus ?? 'Normal'})`
                      : 'DMH: sincronizando...'}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                    {liveHydroSummary.glofasDischargeM3s != null
                      ? `GloFAS: ${Math.round(liveHydroSummary.glofasDischargeM3s).toLocaleString('es-PY')} m³/s${
                          liveHydroSummary.glofasForecastPeakM3s != null
                            ? ` (Pico 14d: ${Math.round(liveHydroSummary.glofasForecastPeakM3s).toLocaleString('es-PY')} m³/s)`
                            : ''
                        }`
                      : 'GloFAS: sincronizando...'}
                  </span>
                  <span className="text-slate-300 dark:text-slate-700 hidden sm:inline" aria-hidden="true">
                    ·
                  </span>
                  <span className="text-slate-700 dark:text-slate-300 font-mono tabular-nums">
                    {liveHydroSummary.geoglowsRiverId != null
                      ? `Arroyos (GEOGLOWS): ${
                          liveHydroSummary.geoglowsForecastPeakAvgM3s != null
                            ? `Pico 15d ${liveHydroSummary.geoglowsForecastPeakAvgM3s.toLocaleString('es-PY', {
                                maximumFractionDigits: 1,
                              })} m³/s`
                            : 'sin dato'
                        }${
                          liveHydroSummary.geoglowsAlertLevel
                            ? ` · ${liveHydroSummary.geoglowsAlertLevel}`
                            : ''
                        }`
                      : 'Arroyos (GEOGLOWS): sincronizando...'}
                  </span>
                </div>

                <button
                  type="button"
                  onClick={() => setActiveTab('hidrologia')}
                  className="text-xs font-semibold text-sky-700 dark:text-sky-400 hover:text-sky-900 dark:hover:text-sky-300 hover:underline underline-offset-4 cursor-pointer whitespace-nowrap"
                >
                  Ver detalle →
                </button>
              </div>
            )}

            {/* Tab 2 (Mounted continuously so DMH + GloFAS stay synced across tabs & exports) */}
            <div className={activeTab === 'hidrologia' ? 'block' : 'hidden'}>
              <HydrologyLivePanel
                district={selectedDistrict}
                currentBaselineM={config.riverBaselineM}
                onApplyWaterBaseline={(newBaselineM, note) =>
                  setConfig((prev) => ({
                    ...prev,
                    riverBaselineM: newBaselineM,
                    liveRiverNote: note,
                  }))
                }
                onLiveSummaryChange={setLiveHydroSummary}
              />
            </div>

            {/* Tab 3: Crossing Seeds, Waterways & DMH Rainfall Time-to-Impact */}
            <div className={activeTab === 'lluvia-cauces' ? 'block' : 'hidden'}>
              <RainfallCrossingsPanel
                district={selectedDistrict}
                riverBaselineM={config.riverBaselineM}
                liveHydro={liveHydroSummary}
                isVisible={activeTab === 'lluvia-cauces'}
              />
            </div>

            {/* Tab 4: Refugios & Albergues (Static Real-Time Source + Excel Verification) */}
            <div className={activeTab === 'refugios' ? 'block' : 'hidden'}>
              <RefugiosPanel
                district={selectedDistrict}
                riverBaselineM={config.riverBaselineM}
                shelters={shelters}
                onSheltersChange={setShelters}
                baselineMode={shelterBaselineMode}
                onBaselineModeChange={setShelterBaselineMode}
                autoSyncEnabled={autoSyncEnabled}
                onAutoSyncEnabledChange={setAutoSyncEnabled}
                sheetSyncing={sheetSyncing}
                lastSyncedAt={lastSyncedAt}
                sheetSyncNotice={sheetSyncNotice}
                sheetSyncError={sheetSyncError}
                onSyncGoogleSheetNow={syncFromGoogleSheet}
                isVisible={activeTab === 'refugios'}
              />
            </div>

            {/* Tab 1: Interactive Satellite Map & Profile */}
            <section
              id="mapa-topografico"
              className={activeTab === 'mapa' ? 'block' : 'hidden'}
            >
              <AsuncionTopoCanvas
                aoiMode={config.aoiMode}
                district={selectedDistrict}
                centerLat={config.lat}
                centerLon={config.lon}
                radiusKm={config.radiusKm}
                riverBaselineM={config.riverBaselineM}
                contourIntervalM={config.contourIntervalM}
                showHillshade={config.includeHillshade}
                showContours={config.includeContours}
                showHousingPolygons={config.includeHousingPolygons2026}
                liveHydro={liveHydroSummary}
                ineStats={ineStats}
                onLiveMapSummaryChange={setLiveMapSummary}
                sensorMode={sensorMode}
                onSensorModeChange={setSensorMode}
                s2Index={(config.s2Index ?? 'mndwi') as S2OpticalIndex}
                onS2IndexChange={(val) =>
                  setConfig((prev) => ({...prev, s2Index: val}))
                }
                s1Method={(config.s1Method ?? 'vv-vh') as S1SarMethod}
                onS1MethodChange={(val) =>
                  setConfig((prev) => ({...prev, s1Method: val}))
                }
                mndwiThreshold={config.mndwiThreshold}
                onMndwiThresholdChange={(val) =>
                  setConfig((prev) => ({...prev, mndwiThreshold: val}))
                }
                sarDbThreshold={config.sarDbThreshold}
                onSarDbThresholdChange={(val) =>
                  setConfig((prev) => ({...prev, sarDbThreshold: val}))
                }
                sdwiThreshold={config.sdwiThreshold ?? 0.0}
                onSdwiThresholdChange={(val) =>
                  setConfig((prev) => ({...prev, sdwiThreshold: val}))
                }
                otsuBiasDb={config.otsuBiasDb ?? 0.0}
                onOtsuBiasDbChange={(val) =>
                  setConfig((prev) => ({...prev, otsuBiasDb: val}))
                }
                onSatelliteTelemetryChange={setSatelliteTelemetry}
                onExportSatelliteCsv={handleExportSatelliteCsv}
                shelters={evaluatedSheltersForMap}
                isVisible={activeTab === 'mapa'}
              />
            </section>

            {/* Tab 4: GEE Modules Configuration + Ready-to-run Script */}
            {activeTab === 'gee' && (
              <section id="codigo-gee" className="space-y-6">
                <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-4 space-y-4">
                  <div className="flex flex-wrap items-center justify-between gap-2 pb-3 border-b border-slate-200 dark:border-slate-800">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Módulos y Exportación del Script Earth Engine
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Personaliza las capas, paneles y sistema de referencia incluidos en el código generado
                      </p>
                    </div>
                    <div className="flex items-center gap-2">
                      <label htmlFor="gee-crs-select" className="text-xs text-slate-600 dark:text-slate-400">
                        CRS exportación:
                      </label>
                      <select
                        id="gee-crs-select"
                        value={config.exportCrs}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            exportCrs: e.target.value as 'EPSG:32721' | 'EPSG:4326',
                          }))
                        }
                        className="px-2.5 py-1 text-xs font-mono bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md"
                      >
                        <option value="EPSG:32721">EPSG:32721 (UTM 21S)</option>
                        <option value="EPSG:4326">EPSG:4326 (WGS 84)</option>
                      </select>
                    </div>
                  </div>

                  <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeClickInspector}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeClickInspector: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Panel Map.onClick (altitud, jurisdicción y conteo)</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeFloodRiskIndex}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeFloodRiskIndex: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Índice IRI (SRTM + Pendiente + JRC Water)</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeSentinel1Flood}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeSentinel1Flood: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Radar Sentinel-1 SAR (crecida sin nubes)</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeSlope}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeSlope: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Capa de pendiente en grados (Slope)</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeLegend}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeLegend: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Leyenda de riesgo y altitud en el mapa</span>
                    </label>

                    <label className="flex items-start gap-2 cursor-pointer text-slate-700 dark:text-slate-300 p-2 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50">
                      <input
                        type="checkbox"
                        checked={config.includeExport}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            includeExport: e.target.checked,
                          }))
                        }
                        className="mt-0.5 rounded border-slate-300 dark:border-slate-600 accent-sky-700"
                      />
                      <span>Exportar GeoTIFF + Polígonos GeoJSON</span>
                    </label>
                  </div>

                  {/* Synced MNDWI & SAR Threshold Controls */}
                  <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-3 border-t border-slate-200 dark:border-slate-800 text-xs">
                    <div className="p-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="gee-mndwi-slider"
                          className="font-semibold text-slate-800 dark:text-slate-200"
                        >
                          Umbral MNDWI Sentinel-2 (sincronizado con visor)
                        </label>
                        <span className="font-mono font-bold text-sky-800 dark:text-sky-400">
                          {config.mndwiThreshold >= 0 ? '+' : ''}
                          {config.mndwiThreshold.toFixed(2)}
                        </span>
                      </div>
                      <input
                        id="gee-mndwi-slider"
                        type="range"
                        min="-0.40"
                        max="0.30"
                        step="0.02"
                        value={config.mndwiThreshold}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            mndwiThreshold: parseFloat(e.target.value),
                          }))
                        }
                        className="w-full accent-sky-700 cursor-pointer"
                      />
                      <div className="flex justify-between gap-2 text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({...prev, mndwiThreshold: -0.06}))
                          }
                          className="hover:underline cursor-pointer"
                        >
                          Borde -0.06
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({...prev, mndwiThreshold: 0.0}))
                          }
                          className="text-sky-700 dark:text-sky-400 hover:underline cursor-pointer font-semibold"
                        >
                          Estándar 0.00
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({...prev, mndwiThreshold: 0.14}))
                          }
                          className="hover:underline cursor-pointer"
                        >
                          Estricto +0.14
                        </button>
                      </div>
                    </div>

                    <div className="p-3 rounded border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-800/50 space-y-1.5">
                      <div className="flex items-center justify-between">
                        <label
                          htmlFor="gee-sar-slider"
                          className="font-semibold text-slate-800 dark:text-slate-200"
                        >
                          Umbral Radar Sentinel-1 SAR VV (sincronizado)
                        </label>
                        <span className="font-mono font-bold text-sky-800 dark:text-sky-400">
                          {config.sarDbThreshold.toFixed(1)} dB
                        </span>
                      </div>
                      <input
                        id="gee-sar-slider"
                        type="range"
                        min="-20.0"
                        max="-12.0"
                        step="0.5"
                        value={config.sarDbThreshold}
                        onChange={(e) =>
                          setConfig((prev) => ({
                            ...prev,
                            sarDbThreshold: parseFloat(e.target.value),
                          }))
                        }
                        className="w-full accent-sky-700 cursor-pointer"
                      />
                      <div className="flex justify-between text-[11px] font-mono text-slate-500 dark:text-slate-400">
                        <span>-20.0 dB (estricto)</span>
                        <button
                          type="button"
                          onClick={() =>
                            setConfig((prev) => ({...prev, sarDbThreshold: -16.0}))
                          }
                          className="text-sky-700 dark:text-sky-400 hover:underline cursor-pointer"
                        >
                          Default -16.0 dB
                        </button>
                        <span>-12.0 dB (más área)</span>
                      </div>
                    </div>
                  </div>
                </div>

                <GeeCodeViewer code={geeCode} radiusKm={config.radiusKm} />
              </section>
            )}

            {/* Tab 3: Exposed Housing Sectors & Elevation Zones */}
            {activeTab === 'viviendas' && (
              <div className="space-y-6">
                {/* Combined INE Census 2022 + HDX Buildings 2026 Calibration Card */}
                <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-2">
                    <div>
                      <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                        Población Oficial (INE Censo 2022) × Edificios HDX (2026) · {selectedDistrict.name}
                      </h2>
                      <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                        Calibración demográfica directa desde el Portal Geoestadístico del INE (código {ineStats?.districtCode ?? 'distrital'}) aplicada a las edificaciones del visor
                      </p>
                    </div>
                    {ineStats && (
                      <a
                        href={ineStats.sourceUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="text-[11px] font-medium text-sky-700 dark:text-sky-400 hover:underline whitespace-nowrap"
                      >
                        Portal Geoestadístico INE ↗
                      </a>
                    )}
                  </div>

                  {ineStats ? (
                    <div className="p-4 space-y-4">
                      <div className="grid grid-cols-2 md:grid-cols-4 gap-3 text-xs">
                        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
                          <div className="text-slate-500 dark:text-slate-400">Población Total (INE 2022)</div>
                          <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {ineStats.populationTotal.toLocaleString('es-PY')}
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">hab.</span>
                          </div>
                          {ineStats.densityKm2 !== null && (
                            <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                              {ineStats.densityKm2.toLocaleString('es-PY')} hab./km²
                            </div>
                          )}
                        </div>

                        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
                          <div className="text-slate-500 dark:text-slate-400">Viviendas INE (Tot. / Ocup.)</div>
                          <div className="text-lg font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-0.5">
                            {ineStats.totalDwellings.toLocaleString('es-PY')}
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {ineStats.occupiedDwellings.toLocaleString('es-PY')} ocup. ({ineStats.occupancyRatePct}%)
                          </div>
                        </div>

                        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
                          <div className="text-slate-500 dark:text-slate-400">Factor Censal Aplicado</div>
                          <div className="text-lg font-mono tabular-nums font-bold text-sky-800 dark:text-sky-400 mt-0.5">
                            {ineStats.personsPerTotalDwelling.toFixed(2)}
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">hab./est.</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            {ineStats.personsPerOccupiedDwelling.toFixed(2)} hab./viv. ocupada
                          </div>
                        </div>

                        <div className="border border-slate-200 dark:border-slate-800 rounded-md p-3 bg-slate-50/70 dark:bg-slate-800/50">
                          <div className="text-slate-500 dark:text-slate-400">Vulnerabilidad Social (INE)</div>
                          <div className="text-lg font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-0.5">
                            {ineStats.nbiPct !== null ? `${ineStats.nbiPct}%` : 'S/D'}
                            <span className="text-[11px] font-normal text-slate-500 dark:text-slate-400 ml-1">NBI</span>
                          </div>
                          <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                            Hacinamiento: {ineStats.overcrowdingPct !== null ? `${ineStats.overcrowdingPct}%` : 'S/D'}
                          </div>
                        </div>
                      </div>

                      <div className="border border-sky-200 dark:border-sky-900/70 bg-sky-50/60 dark:bg-sky-950/35 rounded-md p-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs">
                        <div className="space-y-1">
                          <div className="font-semibold text-slate-900 dark:text-slate-100">
                            Cruce Activo en Visor ({liveMapSummary?.buildingsSourceLabel ?? 'Mapa Satelital'})
                          </div>
                          <div className="text-slate-600 dark:text-slate-400">
                            {liveMapSummary && liveMapSummary.buildingsTotalCount > 0
                              ? `${liveMapSummary.buildingsTotalCount.toLocaleString('es-PY')} huellas analizadas dentro de ${selectedDistrict.name}${
                                  liveMapSummary.dwellingStockCoveragePct !== null
                                    ? ` (${liveMapSummary.dwellingStockCoveragePct}% del stock total de viviendas INE)`
                                    : ''
                                }.`
                              : 'Las huellas de Buildings of Paraguay (HDX 2026-12-02) se cargan automáticamente en Mapa y Riesgo, o puedes importar tu archivo (.shp / .geojson) para cruzar con el Censo INE 2022.'}
                          </div>
                        </div>
                        {liveMapSummary && liveMapSummary.buildingsTotalCount > 0 && (
                          <div className="shrink-0 text-left sm:text-right font-mono tabular-nums">
                            <div className="text-sm font-bold text-red-700 dark:text-red-400">
                              ~{liveMapSummary.estimatedPopAtRiskTotal.toLocaleString('es-PY')} hab. en riesgo
                            </div>
                            <div className="text-[11px] text-slate-600 dark:text-slate-400">
                              {liveMapSummary.buildingsAtRiskCount.toLocaleString('es-PY')} edif. Crítico/Alto
                              {liveMapSummary.pctDistrictPopAtRisk !== null
                                ? ` · ${liveMapSummary.pctDistrictPopAtRisk}% del distrito`
                                : ''}
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  ) : (
                    <div className="p-4 text-xs text-slate-500 dark:text-slate-400">
                      {ineLoading
                        ? 'Consultando Portal Geoestadístico del INE (Censo 2022)...'
                        : 'Sin respuesta temporal del Portal Geoestadístico del INE.'}
                    </div>
                  )}
                </section>

                <section
                  id="viviendas-2026"
                  className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      {selectedDistrict.id === 'asuncion'
                        ? 'Sectores con Viviendas en Peligro · Polígonos Base 2026 (Asunción)'
                        : `Análisis Habitacional Base 2026 · ${selectedDistrict.name} (${selectedDistrict.department})`}
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      {selectedDistrict.id === 'asuncion'
                        ? 'Referencia de bañados y riberas en Asunción (conteo exacto en la consola de Google Earth Engine)'
                        : `En el visor se cruzan las huellas HDX (hotosm_pry_buildings · 2026-12-02) y en Earth Engine la máscara edificada Sentinel-2 2026 sobre ${selectedDistrict.name}.`}
                    </p>
                  </div>

                  {selectedDistrict.id === 'asuncion' ? (
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/40">
                            <th className="py-2.5 px-4 font-medium">Sector / Barrio</th>
                            <th className="py-2.5 px-4 font-medium">Cota SRTM</th>
                            <th className="py-2.5 px-4 font-medium">Nivel de Riesgo</th>
                            <th className="py-2.5 px-4 font-medium text-right">Viviendas est.</th>
                            <th className="py-2.5 px-4 font-medium text-right">Polígonos (ha)</th>
                            <th className="py-2.5 px-4 font-medium">Observación Base 2026</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                          {EXPOSED_HOUSING_SECTORS_2026.map((sec) => (
                            <tr key={sec.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2.5 px-4 font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {sec.sector}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                {sec.elevationRange}
                              </td>
                              <td
                                className="py-2.5 px-4 font-semibold whitespace-nowrap"
                                style={{color: sec.color}}
                              >
                                <span className="inline-flex items-center gap-1.5">
                                  <span
                                    className="w-2 h-2 rounded-xs inline-block shrink-0"
                                    style={{backgroundColor: sec.color}}
                                    aria-hidden="true"
                                  />
                                  Riesgo {sec.riskLevel}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 text-right whitespace-nowrap">
                                {sec.estimatedHouses.toLocaleString('es-PY')}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-700 dark:text-slate-300 text-right whitespace-nowrap">
                                {sec.polygonAreaHa.toFixed(1)} ha
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                                {sec.status2026}
                              </td>
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                  ) : (
                    <div className="p-4 grid grid-cols-1 md:grid-cols-3 gap-4 text-xs">
                      <div className="border border-slate-200 dark:border-slate-800 rounded p-3 bg-slate-50 dark:bg-slate-800/50">
                        <div className="text-slate-500 dark:text-slate-400">Sistema hídrico dominante</div>
                        <div className="font-semibold text-slate-900 dark:text-slate-100 mt-1">
                          {selectedDistrict.riverSystem}
                        </div>
                      </div>
                      <div className="border border-slate-200 dark:border-slate-800 rounded p-3 bg-slate-50 dark:bg-slate-800/50">
                        <div className="text-slate-500 dark:text-slate-400">Umbral Peligro Crítico</div>
                        <div className="font-mono tabular-nums font-semibold text-red-700 dark:text-red-400 mt-1">
                          &lt; {(config.riverBaselineM + 6).toFixed(1)} m s.n.m.
                        </div>
                      </div>
                      <div className="border border-slate-200 dark:border-slate-800 rounded p-3 bg-slate-50 dark:bg-slate-800/50">
                        <div className="text-slate-500 dark:text-slate-400">Umbral Riesgo Alto</div>
                        <div className="font-mono tabular-nums font-semibold text-orange-700 dark:text-orange-400 mt-1">
                          {(config.riverBaselineM + 6).toFixed(1)} –{' '}
                          {(config.riverBaselineM + 10.5).toFixed(1)} m s.n.m.
                        </div>
                      </div>
                    </div>
                  )}
                </section>

                <section
                  id="pisos-altitudinales"
                  className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden"
                >
                  <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60">
                    <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                      Pisos Altitudinales Relativos ({activeDistrictName})
                    </h2>
                    <p className="text-xs text-slate-500 dark:text-slate-400 mt-0.5">
                      Clasificación adaptada a la cota base local ({config.riverBaselineM.toFixed(1)} m s.n.m.) sobre una superficie estimada de ~{totalAreaKm2.toFixed(0)} km²
                    </p>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/50 dark:bg-slate-950/40">
                          <th className="py-2.5 px-4 font-medium">Clase</th>
                          <th className="py-2.5 px-4 font-medium">Rango absoluto (m s.n.m.)</th>
                          <th className="py-2.5 px-4 font-medium">Unidad geomorfológica</th>
                          <th className="py-2.5 px-4 font-medium">Descripción</th>
                          <th className="py-2.5 px-4 font-medium text-right">Est. área</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {ELEVATION_ZONES.map((zone) => {
                          const estKm2 = (totalAreaKm2 * zone.estimatedPct) / 100;
                          const b0 = Math.round(config.riverBaselineM + 11);
                          const b1 = Math.round(config.riverBaselineM + 31);
                          const b2 = Math.round(config.riverBaselineM + 51);
                          const b3 = Math.round(config.riverBaselineM + 71);
                          const absLabels = [
                            `< ${b0} m`,
                            `${b0} – ${b1} m`,
                            `${b1} – ${b2} m`,
                            `${b2} – ${b3} m`,
                            `> ${b3} m`,
                          ];
                          return (
                            <tr key={zone.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                              <td className="py-2.5 px-4 font-mono text-slate-700 dark:text-slate-300 whitespace-nowrap">
                                <span className="inline-flex items-center gap-2">
                                  <span
                                    className="w-2.5 h-2.5 rounded-xs inline-block shrink-0"
                                    style={{backgroundColor: zone.color}}
                                    aria-hidden="true"
                                  />
                                  Clase {zone.id}
                                </span>
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {absLabels[zone.id]}
                              </td>
                              <td className="py-2.5 px-4 font-medium text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                {zone.label}
                              </td>
                              <td className="py-2.5 px-4 text-slate-600 dark:text-slate-400">
                                {zone.neighborhoods}
                              </td>
                              <td className="py-2.5 px-4 font-mono tabular-nums text-slate-900 dark:text-slate-100 text-right whitespace-nowrap">
                                {estKm2.toFixed(1)} km² ({zone.estimatedPct.toFixed(1)}%)
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            )}
            {/* Legal Disclaimer Strip */}
            <div className="px-4 py-2.5 border border-amber-200 dark:border-amber-900/60 bg-amber-50/80 dark:bg-amber-950/40 rounded-lg text-[11px] text-amber-900 dark:text-amber-200 flex items-center gap-2">
              <AlertTriangle className="w-3.5 h-3.5 text-amber-700 dark:text-amber-400 shrink-0" aria-hidden="true" />
              <span>{LEGAL_DISCLAIMER_TEXT}</span>
            </div>
          </div>
        </div>
      </main>

      <footer
        id="fuentes-metodologia"
        className="bg-[#121316] text-slate-200 border-t border-slate-800 mt-14 pt-12 pb-6 overflow-hidden"
      >
        <div className="max-w-[1440px] mx-auto px-6">
          {/* Top Brand + Mission Tagline + Quick Action */}
          <div className="flex flex-col md:flex-row md:items-end justify-between gap-8 pb-10 border-b border-white/10">
            <div className="space-y-5 max-w-2xl">
              <div className="flex flex-wrap items-center gap-3">
                <span className="inline-flex items-center bg-white px-2.5 py-1 rounded-md">
                  <img
                    src={`${import.meta.env.BASE_URL}assets/aistudio/Agencia_Espacial_d6f1945a.png`}
                    alt="Agencia Espacial del Paraguay"
                    className="h-8 w-auto object-contain"
                  />
                </span>
                <img
                  src={`${import.meta.env.BASE_URL}assets/aistudio/GEO_Lab_fondo_blanco_49b48acd.png`}
                  alt="GEO Lab"
                  className="h-8 w-auto object-contain"
                />
              </div>

              <h2 className="text-xl sm:text-2xl font-bold tracking-tight text-white leading-snug">
                Vigilancia hidroespacial, riesgo altitudinal y teledetección
                operativa para el territorio paraguayo.
              </h2>

              <div className="flex flex-wrap items-center gap-3 pt-1">
                <button
                  type="button"
                  onClick={() => openWorkspaceTab('gee')}
                  className="inline-flex items-center gap-2 bg-white text-[#121316] hover:bg-slate-200 font-semibold text-sm px-5 py-2.5 rounded-full transition-colors cursor-pointer"
                >
                  Generar Script Earth Engine
                  <ArrowUpRight className="w-4 h-4" aria-hidden="true" />
                </button>
                <button
                  type="button"
                  onClick={() => openWorkspaceTab('mapa')}
                  className="inline-flex items-center gap-1.5 border border-white/20 text-slate-200 hover:bg-white/10 font-medium text-sm px-4 py-2.5 rounded-full transition-colors cursor-pointer"
                >
                  Volver al mapa
                </button>
              </div>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-8 gap-y-4 text-xs border-t md:border-t-0 pt-6 md:pt-0 border-white/10 shrink-0">
              <div>
                <div className="text-slate-400">Resolución DEM</div>
                <div className="text-base font-mono font-semibold text-white mt-0.5">
                  30 m / px
                </div>
              </div>
              <div>
                <div className="text-slate-400">Cadencia DMH / GloFAS</div>
                <div className="text-base font-mono font-semibold text-white mt-0.5">
                  10–15 min
                </div>
              </div>
              <div>
                <div className="text-slate-400">Factor Censal INE</div>
                <div className="text-base font-mono font-semibold text-white mt-0.5">
                  {ineStats
                    ? `${ineStats.personsPerTotalDwelling.toFixed(2)} hab/viv`
                    : 'Censo 2022'}
                </div>
              </div>
            </div>
          </div>

          {/* Multi-Column Sources, Technical Parameters & Sections */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-x-8 gap-y-8 py-10 border-b border-white/10 text-sm">
            <div className="space-y-3">
              <h3 className="text-xs font-medium text-slate-400 tracking-wide">
                Fuentes Satelitales e Hídricas
              </h3>
              <ul className="space-y-2.5 text-slate-200">
                <li>
                  NASA / USGS SRTM 30 m{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    USGS/SRTMGL1_003 · Relieve y pendiente
                  </span>
                </li>
                <li>
                  AWS Terrarium Elevation Tiles{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Decodificación RGB en navegador
                  </span>
                </li>
                <li>
                  DMH / DINAC Paraguay{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Hidrometría, EMAs, lluvia automática y avisos en vivo
                  </span>
                </li>
                <li>
                  Copernicus GloFAS v4{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Open-Meteo Flood API (histórico + 14 d)
                  </span>
                </li>
                <li>
                  GEOGLOWS v2 (ECMWF · TDX-Hydro){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    geoglows.ecmwf.int/api/v2 · Ensamble 51 miembros (15 d) y retorno ERA5
                  </span>
                </li>
                <li>
                  Sentinel-1 RTC · Sentinel-2 L2A · JRC 5a{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    MNDWI + QA SCL &amp; SAR VV dB (-12m vs Actual) · Planetary Computer
                  </span>
                </li>
                <li>
                  NASA POWER GPM{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Precipitación satelital diaria PRECTOTCORR (7d / 14d)
                  </span>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-slate-400 tracking-wide">
                Catastro, Límites y Base Visual
              </h3>
              <ul className="space-y-2.5 text-slate-200">
                <li>
                  Portal Geoestadístico INE (Censo 2022){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    portalgeoestad.ine.gov.py · Población, viviendas y NBI
                  </span>
                </li>
                <li>
                  INE / DGEEC Paraguay{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Límites distritales geoBoundaries ADM2
                  </span>
                </li>
                <li>
                  FAO GAUL Level 2{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    FAO/GAUL/2015/level2 en Earth Engine
                  </span>
                </li>
                <li>
                  HDX · Buildings of Paraguay (2026){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    hotosm_pry_buildings (2026-12-02 · PMTiles) + .SHP / GeoJSON
                  </span>
                </li>
                <li>
                  OpenStreetMap (Overpass API) · Red Hídrica{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Ríos, arroyos, canales, puentes viales y confluencias (cruces)
                  </span>
                </li>
                <li>
                  Semillas Hidráulicas de Ríos (BFS){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    DEM Terrarium/SRTM + reglas DMH y vaguada mínima distrital
                  </span>
                </li>
                <li>
                  Esri World Imagery &amp; Sentinel-2 Cloudless 2024 (EOX){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Imagen satelital HD y mosaico óptico sin nubosidad
                  </span>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-slate-400 tracking-wide">
                Parámetros y Metodología
              </h3>
              <ul className="space-y-2.5 text-slate-200">
                <li>
                  Fórmula Índice IRI (0–100){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    0.62·Cota + 0.23·Pendiente + 0.15·Crecida
                  </span>
                </li>
                <li>
                  Umbral de Riesgo Crítico{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    &lt; +6.0 m sobre cota local del río
                  </span>
                </li>
                <li>
                  Población Expuesta Estimada{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Edificios HDX (2026) × factor censal INE distrital
                  </span>
                </li>
                <li>
                  Sistemas de Referencia (CRS){' '}
                  <span className="block text-xs font-mono text-slate-400">
                    EPSG:4326 (WGS 84) · EPSG:32721 (UTM 21S)
                  </span>
                </li>
                <li>
                  Exclusión de Margen Chaqueño{' '}
                  <span className="block text-xs font-mono text-slate-400">
                    Filtro geométrico en distritos ribereños
                  </span>
                </li>
              </ul>
            </div>

            <div className="space-y-3">
              <h3 className="text-xs font-medium text-slate-400 tracking-wide">
                Secciones de la Plataforma
              </h3>
              <ul className="space-y-2.5 text-slate-200">
                <li>
                  <button
                    type="button"
                    onClick={() => openWorkspaceTab('hidrologia')}
                    className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                  >
                    Hidrología en Vivo (DMH + GloFAS)
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openWorkspaceTab('mapa')}
                    className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                  >
                    Mapa Satelital y Perfil Topográfico
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openWorkspaceTab('gee')}
                    className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                  >
                    Generador de Código Earth Engine
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openWorkspaceTab('lluvia-cauces')}
                    className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                  >
                    Cruces, Cauces y Lluvia DMH
                  </button>
                </li>
                <li>
                  <button
                    type="button"
                    onClick={() => openWorkspaceTab('viviendas')}
                    className="hover:text-white hover:underline underline-offset-4 transition-colors cursor-pointer text-left"
                  >
                    Viviendas Expuestas y Pisos Altitudinales
                  </button>
                </li>
              </ul>
            </div>
          </div>

          {/* Bottom Copyright & Legal Disclaimer */}
          <div className="pt-6 pb-4 flex flex-col lg:flex-row lg:items-center justify-between gap-3 text-xs text-slate-400">
            <div className="space-y-1">
              <span>
                © 2026 Agencia Espacial del Paraguay (AEP) · GEO Lab
              </span>
              <p className="text-[11px] text-amber-300/90">
                Herramienta técnica de monitoreo y referencia hidroespacial. No constituye alerta oficial (DMH / SEN).
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 font-mono">
              <span>Asunción, Paraguay</span>
              <span>Base cartográfica oficial &amp; satélite abierto</span>
            </div>
          </div>

          {/* Oversized Translucent Watermark Wordmark */}
          <div
            aria-hidden="true"
            className="select-none pointer-events-none pt-3 text-center font-extrabold tracking-tight text-white/[0.045] leading-[0.88] text-[clamp(2.5rem,9vw,7rem)] whitespace-nowrap"
          >
            monitor hídrico
          </div>
        </div>
      </footer>
    </div>
  );
}
