import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import L from 'leaflet';
import {apiUrl} from '../utils/apiBase';
import {
  AlertOctagon,
  AlertTriangle,
  CheckCircle2,
  Crosshair,
  ExternalLink,
  HelpCircle,
  MapPin,
  Plus,
  RefreshCw,
  Search,
  ShieldAlert,
  ShieldCheck,
  Trash2,
  Users,
} from 'lucide-react';
import {ParaguayDistrict} from '../data/paraguayDistricts';
import {
  EvaluatedShelter,
  ShelterBaselineMode,
  ShelterRecord,
  ShelterZoneStatus,
  evaluateShelterZone,
  extractCoordinatesFromText,
  prefetchSheltersElevation,
} from '../utils/shelterExcelParser';

interface RefugiosPanelProps {
  district: ParaguayDistrict;
  riverBaselineM: number;
  shelters: ShelterRecord[];
  onSheltersChange: React.Dispatch<React.SetStateAction<ShelterRecord[]>>;
  baselineMode: ShelterBaselineMode;
  onBaselineModeChange: (mode: ShelterBaselineMode) => void;
  autoSyncEnabled: boolean;
  onAutoSyncEnabledChange: (enabled: boolean) => void;
  sheetSyncing: boolean;
  lastSyncedAt: string | null;
  sheetSyncNotice: string | null;
  sheetSyncError: string | null;
  onSyncGoogleSheetNow: () => void;
  isVisible: boolean;
}

type ZoneFilter = 'all' | ShelterZoneStatus;
type GroupMode = 'zone' | 'macrogroup' | 'district' | 'flat';
type SortMode = 'risk-desc' | 'risk-asc' | 'capacity-desc' | 'name-asc';
type MapLayerStyle = 'satellite' | 'osm';

function getZoneStyles(status: ShelterZoneStatus): {
  color: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
  label: string;
} {
  switch (status) {
    case 'segura':
      return {
        color: '#059669',
        textClass: 'text-emerald-800 dark:text-emerald-300',
        bgClass: 'bg-emerald-50 dark:bg-emerald-950/50',
        borderClass: 'border-emerald-200 dark:border-emerald-900/70',
        label: 'Zona Segura',
      };
    case 'riesgosa':
      return {
        color: '#d97706',
        textClass: 'text-amber-800 dark:text-amber-300',
        bgClass: 'bg-amber-50 dark:bg-amber-950/50',
        borderClass: 'border-amber-200 dark:border-amber-900/70',
        label: 'Zona Riesgosa',
      };
    case 'critica':
      return {
        color: '#dc2626',
        textClass: 'text-red-800 dark:text-red-300',
        bgClass: 'bg-red-50 dark:bg-red-950/50',
        borderClass: 'border-red-200 dark:border-red-900/70',
        label: 'Zona Crítica',
      };
    default:
      return {
        color: '#64748b',
        textClass: 'text-slate-700 dark:text-slate-300',
        bgClass: 'bg-slate-100 dark:bg-slate-800',
        borderClass: 'border-slate-300 dark:border-slate-700',
        label: 'Sin coordenadas',
      };
  }
}

function ZoneIcon({
  status,
  className = 'w-3.5 h-3.5',
}: {
  status: ShelterZoneStatus;
  className?: string;
}) {
  if (status === 'segura') {
    return <ShieldCheck className={`${className} text-emerald-700 dark:text-emerald-400`} aria-hidden="true" />;
  }
  if (status === 'riesgosa') {
    return <AlertTriangle className={`${className} text-amber-700 dark:text-amber-400`} aria-hidden="true" />;
  }
  if (status === 'critica') {
    return <AlertOctagon className={`${className} text-red-700 dark:text-red-400`} aria-hidden="true" />;
  }
  return <HelpCircle className={`${className} text-slate-500 dark:text-slate-400`} aria-hidden="true" />;
}

export const RefugiosPanel: React.FC<RefugiosPanelProps> = ({
  district,
  riverBaselineM,
  shelters,
  onSheltersChange,
  baselineMode,
  onBaselineModeChange,
  autoSyncEnabled,
  onAutoSyncEnabledChange,
  sheetSyncing,
  lastSyncedAt,
  sheetSyncNotice,
  sheetSyncError,
  onSyncGoogleSheetNow,
  isVisible,
}) => {
  const mapContainerRef = useRef<HTMLDivElement | null>(null);
  const mapRef = useRef<L.Map | null>(null);
  const baseLayerRef = useRef<L.TileLayer | null>(null);
  const markersLayerRef = useRef<L.LayerGroup | null>(null);
  const markersByIdRef = useRef<Map<string, L.CircleMarker>>(new Map());

  const [manualError, setManualError] = useState<string | null>(null);

  const [elevationTick, setElevationTick] = useState(0);
  const [srtmLoading, setSrtmLoading] = useState(false);

  const [zoneFilter, setZoneFilter] = useState<ZoneFilter>('all');
  const [groupFilter, setGroupFilter] = useState<string>('Todos');
  const [searchQuery, setSearchQuery] = useState('');
  const [groupMode, setGroupMode] = useState<GroupMode>('zone');
  const [sortMode, setSortMode] = useState<SortMode>('risk-desc');
  const [mapStyle, setMapStyle] = useState<MapLayerStyle>('osm');
  const [selectedShelterId, setSelectedShelterId] = useState<string | null>(null);

  const [showManualForm, setShowManualForm] = useState(false);
  const [manualName, setManualName] = useState('');
  const [manualType, setManualType] = useState('Albergue Temporal');
  const [manualDistrict, setManualDistrict] = useState('');
  const [manualNeighborhood, setManualNeighborhood] = useState('');
  const [manualCapacity, setManualCapacity] = useState('');
  const [manualContact, setManualContact] = useState('');
  const [manualLocationInput, setManualLocationInput] = useState('');
  const [manualSaving, setManualSaving] = useState(false);

  // Prefetch real Terrarium SRTM elevation tiles whenever shelters list changes
  useEffect(() => {
    let active = true;
    const withCoords = shelters.filter((s) => s.lat !== null && s.lon !== null);
    if (withCoords.length === 0) return;

    setSrtmLoading(true);
    prefetchSheltersElevation(withCoords)
      .then(() => {
        if (active) setElevationTick((t) => t + 1);
      })
      .finally(() => {
        if (active) setSrtmLoading(false);
      });

    return () => {
      active = false;
    };
  }, [shelters]);

  // Evaluate every shelter against SRTM + river baseline
  const evaluatedShelters = useMemo<EvaluatedShelter[]>(() => {
    void elevationTick;
    return shelters.map((s) =>
      evaluateShelterZone(s, district, riverBaselineM, baselineMode)
    );
  }, [shelters, district, riverBaselineM, baselineMode, elevationTick]);

  // Aggregate counts, families & people
  const stats = useMemo(() => {
    let segura = 0;
    let riesgosa = 0;
    let critica = 0;
    let sinCoords = 0;
    let totalFamilies = 0;
    let safeFamilies = 0;
    let riskyFamilies = 0;
    let criticalFamilies = 0;
    let totalPeople = 0;
    let safePeople = 0;
    let riskyPeople = 0;
    let criticalPeople = 0;

    for (const s of evaluatedShelters) {
      const fam = s.capacityFamilies ?? 0;
      const ppl = s.capacityPeople ?? 0;
      totalFamilies += fam;
      totalPeople += ppl;
      if (s.zoneStatus === 'segura') {
        segura++;
        safeFamilies += fam;
        safePeople += ppl;
      } else if (s.zoneStatus === 'riesgosa') {
        riesgosa++;
        riskyFamilies += fam;
        riskyPeople += ppl;
      } else if (s.zoneStatus === 'critica') {
        critica++;
        criticalFamilies += fam;
        criticalPeople += ppl;
      } else {
        sinCoords++;
      }
    }

    return {
      total: evaluatedShelters.length,
      segura,
      riesgosa,
      critica,
      sinCoords,
      totalFamilies,
      safeFamilies,
      riskyFamilies,
      criticalFamilies,
      totalPeople,
      safePeople,
      riskyPeople,
      criticalPeople,
    };
  }, [evaluatedShelters]);

  const availableGroups = useMemo(() => {
    const set = new Set<string>();
    for (const s of evaluatedShelters) {
      if (s.groupName) set.add(s.groupName);
    }
    return Array.from(set).sort((a, b) => a.localeCompare(b, 'es'));
  }, [evaluatedShelters]);

  const filteredShelters = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const list = evaluatedShelters.filter((s) => {
      if (zoneFilter !== 'all' && s.zoneStatus !== zoneFilter) return false;
      if (groupFilter !== 'Todos' && (s.groupName || 'Sin grupo') !== groupFilter) {
        return false;
      }
      if (q) {
        const hay = `${s.externalId ?? ''} ${s.name} ${s.type} ${s.groupName ?? ''} ${s.nearestDistrictName} ${s.nearestDepartment} ${s.neighborhood} ${s.address} ${s.contactPhone} ${s.contactName} ${s.notes}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });

    const sorted = [...list];
    sorted.sort((a, b) => {
      if (sortMode === 'risk-desc') {
        const iriA = a.iriScore ?? -1;
        const iriB = b.iriScore ?? -1;
        if (iriB !== iriA) return iriB - iriA;
        return a.name.localeCompare(b.name, 'es');
      }
      if (sortMode === 'risk-asc') {
        const iriA = a.iriScore ?? 999;
        const iriB = b.iriScore ?? 999;
        if (iriA !== iriB) return iriA - iriB;
        return a.name.localeCompare(b.name, 'es');
      }
      if (sortMode === 'capacity-desc') {
        const capA = a.capacityFamilies ?? a.capacityPeople ?? -1;
        const capB = b.capacityFamilies ?? b.capacityPeople ?? -1;
        return capB - capA;
      }
      return a.name.localeCompare(b.name, 'es');
    });

    return sorted;
  }, [evaluatedShelters, zoneFilter, groupFilter, searchQuery, sortMode]);

  const groupedSections = useMemo(() => {
    if (groupMode === 'flat') {
      return [
        {
          key: 'all',
          title: `Listado completo (${filteredShelters.length})`,
          status: null as ShelterZoneStatus | null,
          items: filteredShelters,
        },
      ];
    }

    if (groupMode === 'macrogroup') {
      const byGrp = new Map<string, EvaluatedShelter[]>();
      for (const s of filteredShelters) {
        const key = s.groupName || 'Sin grupo asignado';
        const arr = byGrp.get(key) ?? [];
        arr.push(s);
        byGrp.set(key, arr);
      }
      return Array.from(byGrp.entries())
        .sort((a, b) => a[0].localeCompare(b[0], 'es'))
        .map(([title, items]) => ({
          key: title,
          title: `Sector ${title} · ${items.length} refugio${items.length === 1 ? '' : 's'}`,
          status: null as ShelterZoneStatus | null,
          items,
        }));
    }

    if (groupMode === 'district') {
      const byDist = new Map<string, EvaluatedShelter[]>();
      for (const s of filteredShelters) {
        const key = `${s.nearestDistrictName} (${s.nearestDepartment})`;
        const arr = byDist.get(key) ?? [];
        arr.push(s);
        byDist.set(key, arr);
      }
      return Array.from(byDist.entries())
        .sort((a, b) => a[0].localeCompare(b[0], 'es'))
        .map(([title, items]) => ({
          key: title,
          title: `${title} · ${items.length} refugio${items.length === 1 ? '' : 's'}`,
          status: null as ShelterZoneStatus | null,
          items,
        }));
    }

    const order: Array<{status: ShelterZoneStatus; title: string}> = [
      {status: 'critica', title: 'Zona Crítica — No aptos / Atención prioritaria'},
      {status: 'riesgosa', title: 'Zona Riesgosa — Vulnerabilidad por crecida o raudales'},
      {status: 'segura', title: 'Zona Segura — Cota elevada apta para albergue'},
      {status: 'sin-coordenadas', title: 'Sin coordenadas geográficas en planilla'},
    ];

    return order
      .map((grp) => {
        const items = filteredShelters.filter((s) => s.zoneStatus === grp.status);
        return {
          key: grp.status,
          title: `${grp.title} (${items.length})`,
          status: grp.status,
          items,
        };
      })
      .filter((g) => g.items.length > 0);
  }, [filteredShelters, groupMode]);

  useEffect(() => {
    if (!mapContainerRef.current || mapRef.current) return;

    const map = L.map(mapContainerRef.current, {
      center: [district.lat, district.lon],
      zoom: 12,
      zoomControl: true,
    });

    const markersLayer = L.layerGroup().addTo(map);
    mapRef.current = map;
    markersLayerRef.current = markersLayer;

    return () => {
      map.remove();
      mapRef.current = null;
      baseLayerRef.current = null;
      markersLayerRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (isVisible && mapRef.current) {
      const timer = setTimeout(() => {
        mapRef.current?.invalidateSize();
      }, 60);
      return () => clearTimeout(timer);
    }
  }, [isVisible]);

  useEffect(() => {
    const map = mapRef.current;
    if (!map) return;

    if (baseLayerRef.current) {
      map.removeLayer(baseLayerRef.current);
    }

    const url =
      mapStyle === 'satellite'
        ? 'https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'
        : 'https://{s}.tile.openstreetmap.org/{z}/{x}/{y}.png';

    const attribution =
      mapStyle === 'satellite' ? 'Esri World Imagery' : '&copy; OpenStreetMap';

    const layer = L.tileLayer(url, {maxZoom: 19, attribution}).addTo(map);
    layer.bringToBack();
    baseLayerRef.current = layer;
  }, [mapStyle]);

  const fitMapToShelters = useCallback(
    (list: EvaluatedShelter[]) => {
      const map = mapRef.current;
      if (!map) return;
      const coords = list
        .filter((s) => s.lat !== null && s.lon !== null)
        .map((s) => [s.lat!, s.lon!] as [number, number]);
      if (coords.length === 0) {
        map.setView([district.lat, district.lon], 12);
      } else if (coords.length === 1) {
        map.setView(coords[0], 15);
      } else {
        map.fitBounds(L.latLngBounds(coords), {padding: [36, 36], maxZoom: 15});
      }
    },
    [district.lat, district.lon]
  );

  useEffect(() => {
    const map = mapRef.current;
    const layer = markersLayerRef.current;
    if (!map || !layer) return;

    layer.clearLayers();
    markersByIdRef.current.clear();

    for (const s of filteredShelters) {
      if (s.lat === null || s.lon === null) continue;
      const style = getZoneStyles(s.zoneStatus);
      const isSelected = s.id === selectedShelterId;

      const marker = L.circleMarker([s.lat, s.lon], {
        radius: isSelected ? 11 : 8,
        color: '#ffffff',
        weight: isSelected ? 3 : 2,
        fillColor: style.color,
        fillOpacity: 0.92,
      });

      const elevText =
        s.elevM !== null ? `${s.elevM.toFixed(1)} m s.n.m.` : 'S/D';
      const heightText =
        s.heightAboveRiverM !== null
          ? `${s.heightAboveRiverM >= 0 ? '+' : ''}${s.heightAboveRiverM.toFixed(1)} m s/río`
          : 'S/D';

      const capDisplay =
        s.capacityFamilies !== null
          ? `${s.capacityFamilies.toLocaleString('es-PY')} familias`
          : s.capacityPeople !== null
            ? `${s.capacityPeople.toLocaleString('es-PY')} personas`
            : '';

      const popupHtml = `
        <div class="map-popup-root" style="min-width: 230px;">
          <div class="map-popup-title" style="font-size: 13px; margin-bottom: 4px;">
            ${s.externalId ? `<span class="map-popup-id">${s.externalId}</span> ` : ''}${s.name.replace(/</g, '&lt;')}
          </div>
          <div style="display:inline-block; padding: 2px 7px; border-radius: 4px; font-weight: 600; font-size: 11px; color: #fff; background:${style.color}; margin-bottom: 6px;">
            ${s.zoneLabel}${s.iriScore !== null ? ` · IRI ${s.iriScore}/100` : ''}
          </div>
          <div class="map-popup-meta">
            <div><strong>Zona / Sector:</strong> ${(s.neighborhood || s.groupName || s.nearestDistrictName).replace(/</g, '&lt;')}</div>
            <div><strong>Cota SRTM:</strong> ${elevText} (${heightText})</div>
            ${capDisplay ? `<div><strong>Capacidad:</strong> ${capDisplay}</div>` : ''}
            ${s.type ? `<div><strong>Propietario / Tipo:</strong> ${s.type.replace(/</g, '&lt;')}</div>` : ''}
            ${s.contactPhone ? `<div><strong>Contacto:</strong> ${s.contactPhone.replace(/</g, '&lt;')}</div>` : ''}
          </div>
          ${
            s.googleMapsUrl
              ? `<div class="map-popup-divider">
                  <a href="${s.googleMapsUrl.replace(/"/g, '&quot;')}" target="_blank" rel="noreferrer" class="map-popup-link">
                    Abrir en Google Maps ↗
                  </a>
                </div>`
              : ''
          }
        </div>
      `;

      marker.bindPopup(popupHtml);
      marker.on('click', () => {
        setSelectedShelterId(s.id);
      });
      marker.addTo(layer);
      markersByIdRef.current.set(s.id, marker);
    }
  }, [filteredShelters, selectedShelterId]);

  const didAutoFitRef = useRef(false);
  useEffect(() => {
    if (evaluatedShelters.length > 0 && !didAutoFitRef.current) {
      const hasCoords = evaluatedShelters.some((s) => s.lat !== null && s.lon !== null);
      if (hasCoords) {
        fitMapToShelters(evaluatedShelters);
        didAutoFitRef.current = true;
      }
    } else if (evaluatedShelters.length === 0) {
      didAutoFitRef.current = false;
    }
  }, [evaluatedShelters, fitMapToShelters]);

  const focusShelterOnMap = (shelter: EvaluatedShelter) => {
    setSelectedShelterId(shelter.id);
    if (shelter.lat === null || shelter.lon === null || !mapRef.current) return;
    mapRef.current.flyTo([shelter.lat, shelter.lon], 15, {duration: 0.5});
    const marker = markersByIdRef.current.get(shelter.id);
    if (marker) {
      setTimeout(() => marker.openPopup(), 250);
    }
    mapContainerRef.current?.scrollIntoView({behavior: 'smooth', block: 'nearest'});
  };

  const handleAddManualShelter = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualName.trim()) return;
    setManualSaving(true);
    setManualError(null);

    try {
      const parsed = extractCoordinatesFromText(manualLocationInput);
      let lat = parsed.lat;
      let lon = parsed.lon;
      let resolvedUrl = parsed.detectedUrl || '';
      let coordSource: ShelterRecord['coordSource'] =
        lat !== null && lon !== null ? 'manual' : 'missing';

      if (lat === null && parsed.isShortMapsUrl && parsed.detectedUrl) {
        const resp = await fetch(apiUrl('/api/geo/resolve-maps-urls'), {
          method: 'POST',
          headers: {'Content-Type': 'application/json'},
          body: JSON.stringify({urls: [parsed.detectedUrl]}),
        });
        if (resp.ok) {
          const data = (await resp.json()) as {
            results: Array<{
              resolvedUrl: string;
              lat: number | null;
              lon: number | null;
            }>;
          };
          const first = data.results[0];
          if (first && first.lat !== null && first.lon !== null) {
            lat = first.lat;
            lon = first.lon;
            resolvedUrl = first.resolvedUrl || resolvedUrl;
            coordSource = 'maps-short-resolved';
          }
        }
      }

      if (!resolvedUrl && lat !== null && lon !== null) {
        resolvedUrl = `https://www.google.com/maps?q=${lat.toFixed(6)},${lon.toFixed(6)}`;
      }

      const capNum = manualCapacity.trim()
        ? Math.max(0, Math.round(Number(manualCapacity)))
        : null;

      const record: ShelterRecord = {
        id: `manual-${Date.now()}`,
        name: manualName.trim(),
        type: manualType.trim() || 'Refugio',
        department: '',
        districtName: manualDistrict.trim(),
        neighborhood: manualNeighborhood.trim(),
        address: '',
        capacityPeople: null,
        capacityFamilies: capNum !== null && Number.isFinite(capNum) ? capNum : null,
        contactName: '',
        contactPhone: manualContact.trim(),
        notes: 'Agregado manualmente',
        googleMapsUrl: resolvedUrl,
        lat,
        lon,
        coordSource,
      };

      onSheltersChange((prev) => [record, ...prev]);
      setManualName('');
      setManualDistrict('');
      setManualNeighborhood('');
      setManualCapacity('');
      setManualContact('');
      setManualLocationInput('');
      setShowManualForm(false);
    } catch (err) {
      setManualError(
        err instanceof Error ? err.message : 'Error al agregar el punto.'
      );
    } finally {
      setManualSaving(false);
    }
  };

  const activeNotice = sheetSyncNotice;
  const activeError = manualError || sheetSyncError;

  return (
    <div className="space-y-5">
      {/* Header + Live Sync */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-4">
          <div>
            <h2 className="text-base font-bold text-slate-900 dark:text-slate-100">
              Red de Refugios y Albergues · Verificación de Zonas de Riesgo
            </h2>
            <p className="text-xs text-slate-600 dark:text-slate-400 mt-1 max-w-3xl">
              Conectado en tiempo real a la matriz oficial de refugios. Cada ubicación de Google Maps se cruza con elevación SRTM y la cota del río para clasificarla en Zona Segura, Zona Riesgosa o Zona Crítica.
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={() => setShowManualForm((v) => !v)}
              className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-md transition-colors cursor-pointer whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" aria-hidden="true" />
              Agregar punto
            </button>
          </div>
        </div>

        {/* Static Real-Time Sync Bar (Source hidden server-side) */}
        <div className="border border-sky-200 dark:border-sky-900/70 bg-sky-50/60 dark:bg-sky-950/35 rounded-md px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-3 text-xs">
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="inline-flex items-center gap-1.5 font-semibold text-slate-900 dark:text-slate-100">
              <ShieldCheck className="w-4 h-4 text-sky-700 dark:text-sky-400" aria-hidden="true" />
              Fuente oficial conectada en tiempo real
            </span>
            {lastSyncedAt && (
              <span className="font-mono text-[11px] text-slate-600 dark:text-slate-400 tabular-nums">
                · Última act.: {lastSyncedAt}
              </span>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-1.5 cursor-pointer text-xs text-slate-700 dark:text-slate-300">
              <input
                type="checkbox"
                checked={autoSyncEnabled}
                onChange={(e) => onAutoSyncEnabledChange(e.target.checked)}
                className="rounded border-slate-300 dark:border-slate-600 accent-sky-700"
              />
              <span>Auto-actualizar cada 60 s</span>
            </label>
            <button
              type="button"
              onClick={() => onSyncGoogleSheetNow()}
              disabled={sheetSyncing}
              className="inline-flex items-center justify-center gap-2 px-3.5 py-1.5 text-xs font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded-md transition-colors cursor-pointer whitespace-nowrap disabled:opacity-60"
            >
              <RefreshCw
                className={`w-3.5 h-3.5 ${sheetSyncing ? 'animate-spin' : ''}`}
                aria-hidden="true"
              />
              {sheetSyncing ? 'Sincronizando...' : 'Sincronizar ahora'}
            </button>
          </div>
        </div>

        {activeError && (
          <div className="border border-red-200 dark:border-red-900/70 bg-red-50 dark:bg-red-950/40 text-red-800 dark:text-red-200 rounded-md px-3.5 py-2.5 text-xs flex items-center gap-2">
            <AlertOctagon className="w-4 h-4 shrink-0" aria-hidden="true" />
            <span>{activeError}</span>
          </div>
        )}
        {activeNotice && (
          <div className="border border-emerald-200 dark:border-emerald-900/70 bg-emerald-50 dark:bg-emerald-950/40 text-emerald-900 dark:text-emerald-200 rounded-md px-3.5 py-2.5 text-xs flex items-center justify-between gap-2">
            <span className="inline-flex items-center gap-2">
              <CheckCircle2 className="w-4 h-4 text-emerald-700 dark:text-emerald-400 shrink-0" aria-hidden="true" />
              {activeNotice}
            </span>
            {srtmLoading && (
              <span className="font-mono text-[11px] text-emerald-700 dark:text-emerald-400">
                Calculando cotas SRTM...
              </span>
            )}
          </div>
        )}

        {/* Manual Shelter Add Form */}
        {showManualForm && (
          <form
            onSubmit={handleAddManualShelter}
            className="border border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/50 rounded-md p-4 space-y-3 text-xs"
          >
            <div className="font-semibold text-slate-900 dark:text-slate-100">
              Agregar punto de refugio manualmente
            </div>
            <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Nombre del refugio *
                </label>
                <input
                  type="text"
                  required
                  value={manualName}
                  onChange={(e) => setManualName(e.target.value)}
                  placeholder="Ej. Escuela Básica N° 12"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Enlace de Google Maps o Coordenadas (lat, lon) *
                </label>
                <input
                  type="text"
                  required
                  value={manualLocationInput}
                  onChange={(e) => setManualLocationInput(e.target.value)}
                  placeholder="https://maps.app.goo.gl/... o -25.284, -57.635"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Propietario / Tipo
                </label>
                <input
                  type="text"
                  value={manualType}
                  onChange={(e) => setManualType(e.target.value)}
                  placeholder="Municipalidad / Polideportivo"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                />
              </div>
              <div>
                <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                  Zona / Barrio
                </label>
                <input
                  type="text"
                  value={manualNeighborhood}
                  onChange={(e) => setManualNeighborhood(e.target.value)}
                  placeholder="Ej. NORTE - Tablada"
                  className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Familias
                  </label>
                  <input
                    type="number"
                    min="0"
                    value={manualCapacity}
                    onChange={(e) => setManualCapacity(e.target.value)}
                    placeholder="50"
                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] text-slate-600 dark:text-slate-400 mb-1">
                    Contacto / Tel.
                  </label>
                  <input
                    type="text"
                    value={manualContact}
                    onChange={(e) => setManualContact(e.target.value)}
                    placeholder="0981..."
                    className="w-full px-2.5 py-1.5 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded"
                  />
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => setShowManualForm(false)}
                className="px-3 py-1.5 text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 cursor-pointer"
              >
                Cancelar
              </button>
              <button
                type="submit"
                disabled={manualSaving}
                className="px-3.5 py-1.5 font-semibold text-white bg-sky-700 hover:bg-sky-800 rounded cursor-pointer"
              >
                {manualSaving ? 'Verificando...' : 'Guardar y verificar zona'}
              </button>
            </div>
          </form>
        )}
      </section>

      {/* 4-Column Summary Strip */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
          <div className="text-xs text-slate-500 dark:text-slate-400">Total Refugios</div>
          <div className="text-xl font-mono tabular-nums font-bold text-slate-900 dark:text-slate-100 mt-1">
            {stats.total}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
              {stats.totalFamilies > 0
                ? `${stats.totalFamilies.toLocaleString('es-PY')} fam.`
                : stats.totalPeople > 0
                  ? `${stats.totalPeople.toLocaleString('es-PY')} pers.`
                  : 'registrados'}
            </span>
          </div>
        </div>

        <div className="border border-emerald-200 dark:border-emerald-900/70 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
          <div className="text-xs font-medium text-emerald-800 dark:text-emerald-400 inline-flex items-center gap-1.5">
            <ShieldCheck className="w-3.5 h-3.5" aria-hidden="true" />
            Zona Segura
          </div>
          <div className="text-xl font-mono tabular-nums font-bold text-emerald-700 dark:text-emerald-400 mt-1">
            {stats.segura}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
              {stats.safeFamilies > 0
                ? `${stats.safeFamilies.toLocaleString('es-PY')} fam.`
                : stats.safePeople > 0
                  ? `${stats.safePeople.toLocaleString('es-PY')} pers.`
                  : 'aptos'}
            </span>
          </div>
        </div>

        <div className="border border-amber-200 dark:border-amber-900/70 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
          <div className="text-xs font-medium text-amber-800 dark:text-amber-400 inline-flex items-center gap-1.5">
            <AlertTriangle className="w-3.5 h-3.5" aria-hidden="true" />
            Zona Riesgosa
          </div>
          <div className="text-xl font-mono tabular-nums font-bold text-amber-700 dark:text-amber-400 mt-1">
            {stats.riesgosa}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
              {stats.riskyFamilies > 0
                ? `${stats.riskyFamilies.toLocaleString('es-PY')} fam.`
                : stats.riskyPeople > 0
                  ? `${stats.riskyPeople.toLocaleString('es-PY')} pers.`
                  : 'precaución'}
            </span>
          </div>
        </div>

        <div className="border border-red-200 dark:border-red-900/70 bg-white dark:bg-slate-900 rounded-lg px-4 py-3">
          <div className="text-xs font-medium text-red-800 dark:text-red-400 inline-flex items-center gap-1.5">
            <AlertOctagon className="w-3.5 h-3.5" aria-hidden="true" />
            Zona Crítica
          </div>
          <div className="text-xl font-mono tabular-nums font-bold text-red-700 dark:text-red-400 mt-1">
            {stats.critica}
            <span className="text-xs font-normal text-slate-500 dark:text-slate-400 ml-2">
              {stats.criticalFamilies > 0
                ? `${stats.criticalFamilies.toLocaleString('es-PY')} fam.`
                : stats.criticalPeople > 0
                  ? `${stats.criticalPeople.toLocaleString('es-PY')} pers.`
                  : 'peligro directo'}
            </span>
          </div>
        </div>
      </div>

      {/* Interactive Map */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="px-4 py-3 border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950/60 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2 text-xs">
            <span className="font-semibold text-slate-800 dark:text-slate-200">
              Criterio de evaluación hídrica:
            </span>
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-md">
              <button
                type="button"
                onClick={() => onBaselineModeChange('nearest-district')}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  baselineMode === 'nearest-district'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Cota local de cada distrito
              </button>
              <button
                type="button"
                onClick={() => onBaselineModeChange('active-viewer')}
                className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                  baselineMode === 'active-viewer'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                }`}
              >
                Simular cota visor ({riverBaselineM.toFixed(1)} m)
              </button>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 text-xs">
            <div className="inline-flex items-center gap-1 p-0.5 bg-slate-200/80 dark:bg-slate-800 rounded-md">
              {(
                [
                  {id: 'satellite', label: 'Satélite'},
                  {id: 'osm', label: 'Calles'},
                ] as const
              ).map((layer) => (
                <button
                  key={layer.id}
                  type="button"
                  onClick={() => setMapStyle(layer.id)}
                  className={`px-2.5 py-1 rounded text-xs font-medium cursor-pointer transition-colors ${
                    mapStyle === layer.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {layer.label}
                </button>
              ))}
            </div>

            <button
              type="button"
              onClick={() => fitMapToShelters(filteredShelters)}
              className="inline-flex items-center gap-1 px-2.5 py-1 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded cursor-pointer"
            >
              <Crosshair className="w-3.5 h-3.5" aria-hidden="true" />
              Centrar puntos
            </button>
          </div>
        </div>

        <div className="relative">
          <div ref={mapContainerRef} className="w-full h-[400px] bg-slate-100 dark:bg-slate-950 z-0" />
          <div className="px-4 py-2 border-t border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 flex flex-wrap items-center justify-between gap-3 text-[11px] text-slate-600 dark:text-slate-400">
            <div className="flex flex-wrap items-center gap-4">
              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-800 dark:text-emerald-400">
                <span className="w-2.5 h-2.5 rounded-full bg-emerald-600 inline-block" />
                Zona Segura (&ge; +18 m s/río, IRI &lt; 28)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-amber-800 dark:text-amber-400">
                <span className="w-2.5 h-2.5 rounded-full bg-amber-600 inline-block" />
                Zona Riesgosa (+6 a +18 m s/río, IRI 28–71)
              </span>
              <span className="inline-flex items-center gap-1.5 font-medium text-red-800 dark:text-red-400">
                <span className="w-2.5 h-2.5 rounded-full bg-red-600 inline-block" />
                Zona Crítica (&lt; +6 m s/río o IRI &ge; 72)
              </span>
            </div>
            <span className="font-mono text-slate-500 dark:text-slate-400">
              Elevación real: AWS Terrarium SRTM · {stats.sinCoords > 0 ? `${stats.sinCoords} refugios sin enlace Maps` : 'Todos georreferenciados'}
            </span>
          </div>
        </div>
      </section>

      {/* Organized Shelter Directory */}
      <section className="border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 rounded-lg overflow-hidden">
        <div className="p-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-md">
              {(
                [
                  {id: 'all', label: `Todos (${stats.total})`},
                  {id: 'segura', label: `Segura (${stats.segura})`},
                  {id: 'riesgosa', label: `Riesgosa (${stats.riesgosa})`},
                  {id: 'critica', label: `Crítica (${stats.critica})`},
                  ...(stats.sinCoords > 0
                    ? [
                        {
                          id: 'sin-coordenadas' as const,
                          label: `Sin enlace (${stats.sinCoords})`,
                        },
                      ]
                    : []),
                ] as const
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => setZoneFilter(tab.id)}
                  className={`px-3 py-1.5 text-xs font-semibold rounded transition-colors cursor-pointer whitespace-nowrap ${
                    zoneFilter === tab.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-white shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2 text-xs">
              <div className="relative flex-1 min-w-[200px]">
                <Search
                  className="w-3.5 h-3.5 text-slate-400 dark:text-slate-500 absolute left-2.5 top-1/2 -translate-y-1/2"
                  aria-hidden="true"
                />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Buscar ID, refugio, zona, contacto..."
                  className="w-full pl-8 pr-3 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs focus:outline-none focus:ring-2 focus:ring-sky-600"
                />
              </div>

              {availableGroups.length > 0 && (
                <select
                  aria-label="Filtrar por grupo"
                  value={groupFilter}
                  onChange={(e) => setGroupFilter(e.target.value)}
                  className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
                >
                  <option value="Todos">Todos los sectores</option>
                  {availableGroups.map((g) => (
                    <option key={g} value={g}>
                      Grupo {g}
                    </option>
                  ))}
                </select>
              )}

              <select
                aria-label="Agrupar lista"
                value={groupMode}
                onChange={(e) => setGroupMode(e.target.value as GroupMode)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
              >
                <option value="zone">Agrupar por Zona (Crítica / Riesgosa / Segura)</option>
                {availableGroups.length > 0 && (
                  <option value="macrogroup">Agrupar por Sector (NORTE / CHACARITA / SUR)</option>
                )}
                <option value="district">Agrupar por Distrito</option>
                <option value="flat">Lista continua</option>
              </select>

              <select
                aria-label="Ordenar refugios"
                value={sortMode}
                onChange={(e) => setSortMode(e.target.value as SortMode)}
                className="px-2.5 py-1.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 text-slate-900 dark:text-slate-100 rounded-md text-xs"
              >
                <option value="risk-desc">Mayor riesgo primero</option>
                <option value="risk-asc">Más seguros primero</option>
                <option value="capacity-desc">Mayor capacidad</option>
                <option value="name-asc">Nombre (A–Z)</option>
              </select>
            </div>
          </div>
        </div>

        {filteredShelters.length === 0 ? (
          <div className="p-10 text-center space-y-2">
            <ShieldAlert className="w-7 h-7 text-slate-400 dark:text-slate-500 mx-auto" aria-hidden="true" />
            <div className="text-sm font-semibold text-slate-800 dark:text-slate-200">
              {sheetSyncing
                ? 'Descargando y georreferenciando refugios desde Google Sheets...'
                : evaluatedShelters.length === 0
                  ? 'Aún no hay refugios cargados'
                  : 'No hay refugios que coincidan con el filtro actual'}
            </div>
            <p className="text-xs text-slate-500 dark:text-slate-400 max-w-md mx-auto">
              {sheetSyncing
                ? 'Estamos resolviendo los enlaces de Google Maps y calculando las cotas SRTM de cada punto.'
                : 'Haz clic en "Sincronizar ahora" o ajusta los filtros de búsqueda.'}
            </p>
          </div>
        ) : (
          <div className="divide-y divide-slate-200 dark:divide-slate-800">
            {groupedSections.map((group) => {
              const headerStyles = group.status
                ? getZoneStyles(group.status)
                : null;
              const groupFam = group.items.reduce(
                (acc, item) => acc + (item.capacityFamilies ?? 0),
                0
              );
              const groupPeople = group.items.reduce(
                (acc, item) => acc + (item.capacityPeople ?? 0),
                0
              );

              return (
                <div key={group.key}>
                  <div
                    className={`px-4 py-2.5 text-xs font-semibold flex items-center justify-between border-b border-slate-200 dark:border-slate-800 ${
                      headerStyles
                        ? `${headerStyles.bgClass} ${headerStyles.textClass}`
                        : 'bg-slate-50 dark:bg-slate-800/60 text-slate-800 dark:text-slate-200'
                    }`}
                  >
                    <span className="inline-flex items-center gap-2">
                      {group.status && <ZoneIcon status={group.status} />}
                      {group.title}
                    </span>
                    <span className="font-mono tabular-nums text-[11px] opacity-85">
                      {groupFam > 0
                        ? `${groupFam.toLocaleString('es-PY')} familias`
                        : groupPeople > 0
                          ? `${groupPeople.toLocaleString('es-PY')} personas`
                          : ''}
                    </span>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 text-slate-500 dark:text-slate-400 bg-slate-50/60 dark:bg-slate-950/40">
                          <th className="py-2.5 px-4 font-medium">Refugio / ID</th>
                          <th className="py-2.5 px-3 font-medium">Sector / Zona</th>
                          <th className="py-2.5 px-3 font-medium text-right">Cota SRTM</th>
                          <th className="py-2.5 px-3 font-medium text-right">Alt. s/ río</th>
                          <th className="py-2.5 px-3 font-medium">Estado de Zona</th>
                          <th className="py-2.5 px-3 font-medium text-right">Capacidad</th>
                          <th className="py-2.5 px-4 font-medium text-right">Acciones</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-200 dark:divide-slate-800">
                        {group.items.map((s) => {
                          const st = getZoneStyles(s.zoneStatus);
                          const isSelected = s.id === selectedShelterId;
                          return (
                            <tr
                              key={s.id}
                              onClick={() => focusShelterOnMap(s)}
                              className={`cursor-pointer transition-colors ${
                                isSelected
                                  ? 'bg-sky-50/70 dark:bg-sky-950/40'
                                  : 'hover:bg-slate-50/80 dark:hover:bg-slate-800/40'
                              }`}
                            >
                              <td className="py-2.5 px-4 max-w-[290px]">
                                <div className="font-semibold text-slate-900 dark:text-slate-100 truncate">
                                  {s.externalId && (
                                    <span className="font-mono text-[11px] text-slate-500 dark:text-slate-400 mr-1.5">
                                      {s.externalId}
                                    </span>
                                  )}
                                  {s.name}
                                </div>
                                <div className="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                                  {[s.type, s.geoStatus].filter(Boolean).join(' · ')}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 max-w-[230px]">
                                <div className="font-medium text-slate-800 dark:text-slate-200 truncate">
                                  {s.neighborhood || s.nearestDistrictName}
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5 truncate">
                                  {s.lat !== null && s.lon !== null
                                    ? `${s.lat.toFixed(4)}, ${s.lon.toFixed(4)}`
                                    : 'Sin enlace Maps'}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                {s.elevM !== null ? `${s.elevM.toFixed(1)} m` : 'S/D'}
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  {s.elevationSource}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                                {s.heightAboveRiverM !== null ? (
                                  <span className={`font-semibold ${st.textClass}`}>
                                    {s.heightAboveRiverM >= 0 ? '+' : ''}
                                    {s.heightAboveRiverM.toFixed(1)} m
                                  </span>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500">S/D</span>
                                )}
                                <div className="text-[10px] text-slate-400 dark:text-slate-500">
                                  base {s.appliedRiverBaselineM.toFixed(1)} m
                                </div>
                              </td>

                              <td className="py-2.5 px-3 whitespace-nowrap">
                                <div
                                  className={`inline-flex items-center gap-1.5 font-semibold ${st.textClass}`}
                                >
                                  <ZoneIcon status={s.zoneStatus} />
                                  <span>{s.zoneLabel}</span>
                                </div>
                                <div className="text-[11px] font-mono text-slate-500 dark:text-slate-400 mt-0.5">
                                  {s.iriScore !== null
                                    ? `IRI ${s.iriScore}/100 (${s.floodRiskLevel})`
                                    : 'Requiere enlace Maps'}
                                </div>
                              </td>

                              <td className="py-2.5 px-3 text-right font-mono tabular-nums max-w-[170px]">
                                {s.capacityFamilies !== null ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                    <Users className="w-3 h-3 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                                    {s.capacityFamilies.toLocaleString('es-PY')} fam.
                                  </span>
                                ) : s.capacityPeople !== null ? (
                                  <span className="inline-flex items-center gap-1 font-semibold text-slate-800 dark:text-slate-200 whitespace-nowrap">
                                    <Users className="w-3 h-3 text-slate-400 dark:text-slate-500" aria-hidden="true" />
                                    {s.capacityPeople.toLocaleString('es-PY')} pers.
                                  </span>
                                ) : (
                                  <span className="text-slate-400 dark:text-slate-500">—</span>
                                )}
                                {s.contactPhone && (
                                  <div
                                    className="text-[10px] text-slate-500 dark:text-slate-400 font-sans truncate"
                                    title={s.contactPhone}
                                  >
                                    {s.contactPhone}
                                  </div>
                                )}
                              </td>

                              <td
                                className="py-2.5 px-4 text-right whitespace-nowrap"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <div className="inline-flex items-center gap-1.5">
                                  {s.lat !== null && s.lon !== null && (
                                    <button
                                      type="button"
                                      onClick={() => focusShelterOnMap(s)}
                                      title="Centrar en el mapa"
                                      className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/60 rounded cursor-pointer"
                                    >
                                      <MapPin className="w-3.5 h-3.5" aria-hidden="true" />
                                    </button>
                                  )}
                                  {s.googleMapsUrl && (
                                    <a
                                      href={s.googleMapsUrl}
                                      target="_blank"
                                      rel="noreferrer"
                                      title="Abrir en Google Maps"
                                      className="p-1.5 text-slate-600 dark:text-slate-400 hover:text-sky-700 dark:hover:text-sky-400 hover:bg-sky-50 dark:hover:bg-sky-950/60 rounded"
                                    >
                                      <ExternalLink className="w-3.5 h-3.5" aria-hidden="true" />
                                    </a>
                                  )}
                                  <button
                                    type="button"
                                    onClick={() =>
                                      onSheltersChange((prev) =>
                                        prev.filter((item) => item.id !== s.id)
                                      )
                                    }
                                    title="Eliminar refugio"
                                    className="p-1.5 text-slate-500 dark:text-slate-400 hover:text-red-700 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/60 rounded cursor-pointer"
                                  >
                                    <Trash2 className="w-3.5 h-3.5" aria-hidden="true" />
                                  </button>
                                </div>
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>
    </div>
  );
};
