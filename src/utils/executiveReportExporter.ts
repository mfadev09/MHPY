import {jsPDF} from 'jspdf';
import {
  ELEVATION_ZONES,
  EXPOSED_HOUSING_SECTORS_2026,
} from '../data/asuncionTopography';
import type {ParaguayDistrict} from '../data/paraguayDistricts';
import type {LiveHydroSummary} from '../components/HydrologyLivePanel';
import type {LiveMapSummary} from '../components/AsuncionTopoCanvas';
import type {GeeScriptConfig} from './geeScriptGenerator';
import type {IneDistrictCensusStats} from './ineCensusClient';
import type {
  S1SarMethod,
  S2OpticalIndex,
  SatelliteSensorMode,
} from './sentinelWaterLayer';

export const LEGAL_DISCLAIMER_TEXT =
  'AVISO LEGAL: Herramienta técnica de monitoreo y referencia hidroespacial. No constituye alerta oficial ni reemplaza los avisos emitidos por la DMH / DINAC o la Secretaría de Emergencia Nacional (SEN).';

export interface SatelliteTelemetrySnapshot {
  sensorMode: SatelliteSensorMode;
  s2Index?: S2OpticalIndex;
  s1Method?: S1SarMethod;
  otsuThresholdDb?: number | null;
  sensorLabel: string;
  sourceLabel: string;
  baselineWindowLabel: string;
  baselineSceneIds: string[];
  baselineDate: string | null;
  baselineCloudPct: number | null;
  currentSceneIds: string[];
  currentDate: string | null;
  currentCloudPct: number | null;
  s1BaselineSceneIds: string[];
  s1BaselineDate: string | null;
  s1CurrentSceneIds: string[];
  s1CurrentDate: string | null;
  mndwiThreshold: number;
  sarDbThreshold: number;
  baseValidPct: number | null;
  curValidPct: number | null;
  comparablePct: number | null;
  lowCoverageWarning: boolean;
  baseWaterKm2: number | null;
  curWaterKm2: number | null;
  newExpansionKm2: number | null;
  deltaAreaKm2: number | null;
  deltaAreaPct: number | null;
}

export interface ExecutiveReportInput {
  config: GeeScriptConfig;
  district: ParaguayDistrict;
  activeDistrictName: string;
  totalAreaKm2: number;
  totalExposedHouses2026: number;
  liveHydro: LiveHydroSummary;
  liveMap?: LiveMapSummary;
  ineStats?: IneDistrictCensusStats | null;
  satelliteTelemetry?: SatelliteTelemetrySnapshot | null;
}

function slugifyFilename(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
}

function sanitizePdfText(text: string): string {
  return text
    .replace(/→/g, '->')
    .replace(/←/g, '<-')
    .replace(/≥/g, '>=')
    .replace(/≤/g, '<=')
    .replace(/—/g, '-')
    .replace(/•/g, '-')
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, '"');
}

function formatTimestampPy(date = new Date()): string {
  return new Intl.DateTimeFormat('es-PY', {
    dateStyle: 'long',
    timeStyle: 'short',
  }).format(date);
}

function formatFileDateStamp(date = new Date()): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function triggerBlobDownload(blob: Blob, filename: string): void {
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function computeZoneBands(riverBaselineM: number, totalAreaKm2: number) {
  const b0 = Math.round(riverBaselineM + 11);
  const b1 = Math.round(riverBaselineM + 31);
  const b2 = Math.round(riverBaselineM + 51);
  const b3 = Math.round(riverBaselineM + 71);
  const absLabels = [
    `< ${b0} m`,
    `${b0} - ${b1} m`,
    `${b1} - ${b2} m`,
    `${b2} - ${b3} m`,
    `> ${b3} m`,
  ];

  return ELEVATION_ZONES.map((zone) => ({
    id: zone.id,
    label: zone.label,
    absRange: absLabels[zone.id],
    relRange: zone.rangeLabel,
    description: zone.neighborhoods,
    estKm2: (totalAreaKm2 * zone.estimatedPct) / 100,
    pct: zone.estimatedPct,
  }));
}

export function buildExecutiveReportText(input: ExecutiveReportInput): string {
  const {
    config,
    district,
    activeDistrictName,
    totalAreaKm2,
    totalExposedHouses2026,
    liveHydro,
    liveMap,
    ineStats,
  } = input;

  const isGaul = config.aoiMode === 'fao-gaul-buffer';
  const generatedAt = formatTimestampPy();
  const zoneBands = computeZoneBands(config.riverBaselineM, totalAreaKm2);

  const lines: string[] = [];
  lines.push('================================================================================');
  lines.push('AGENCIA ESPACIAL DEL PARAGUAY (AEP) · GEO LAB');
  lines.push('MONITOR HÍDRICO PARAGUAY — RESUMEN EJECUTIVO DISTRITAL');
  lines.push('================================================================================');
  lines.push(`Fecha y hora de emisión : ${generatedAt}`);
  lines.push(`Distrito / Ámbito       : ${activeDistrictName}`);
  lines.push(
    `Modo de delimitación    : ${
      isGaul
        ? `Límite oficial distrital (FAO GAUL / INE)${
            config.radiusKm > 0
              ? ` + Buffer ${config.radiusKm.toFixed(1)} km`
              : ' (Límite puntual exacto)'
          }`
        : `Punto central + Radio circular (${config.radiusKm.toFixed(1)} km)`
    }`
  );
  lines.push(`Coordenadas centro      : ${config.lat.toFixed(4)}, ${config.lon.toFixed(4)}`);
  lines.push(`Proyección de trabajo   : ${config.exportCrs}`);
  lines.push('');

  lines.push('1. INDICADORES CLAVE DEL DISTRITO');
  lines.push('--------------------------------------------------------------------------------');
  lines.push(`- Superficie estimada AOI : ~${totalAreaKm2.toFixed(1)} km²`);
  lines.push(
    `- Rango altitudinal DEM   : ${district.minElevM} m – ${district.maxElevM} m s.n.m.`
  );
  lines.push(
    `- Cota hídrica referencia : ${config.riverBaselineM.toFixed(1)} m s.n.m.${
      config.liveRiverNote ? ` (${config.liveRiverNote})` : ''
    }`
  );
  lines.push(
    `- Umbral peligro crítico  : < ${(config.riverBaselineM + 6).toFixed(1)} m s.n.m. (< +6,0 m s/cota)`
  );
  lines.push(
    `- Umbral riesgo alto      : ${(config.riverBaselineM + 6).toFixed(1)} – ${(config.riverBaselineM + 10.5).toFixed(1)} m s.n.m.`
  );
  lines.push(`- Sistema hídrico         : ${district.riverSystem}`);
  lines.push(`- Exclusión margen Chaco  : ${config.excludeChacoMargin ? 'Activada' : 'Desactivada'}`);
  lines.push(`- Síntesis territorial    : ${district.summary}`);
  lines.push('');

  lines.push('2. HIDROMETRÍA EN TIEMPO REAL (DMH / DINAC & COPERNICUS GLOFAS v4)');
  lines.push('--------------------------------------------------------------------------------');
  if (liveHydro.dmhStation) {
    lines.push(`- Estación DMH asignada   : ${liveHydro.dmhStation} (${liveHydro.dmhRiver ?? 'Red fluvial'})`);
    lines.push(
      `- Nivel observado DMH     : ${
        liveHydro.dmhLevelM != null ? `${liveHydro.dmhLevelM.toFixed(2)} m` : 'Sin lectura'
      } (${
        liveHydro.dmhVariationCm != null
          ? `${liveHydro.dmhVariationCm >= 0 ? '+' : ''}${liveHydro.dmhVariationCm} cm`
          : 's/d'
      } · Estado: ${liveHydro.dmhAlertStatus ?? 'Normal'})`
    );
    if (liveHydro.dmhEstimatedWaterMsnm != null) {
      lines.push(
        `- Cota lámina estimada    : ${liveHydro.dmhEstimatedWaterMsnm.toFixed(2)} m s.n.m. (Fecha DMH: ${liveHydro.dmhDate ?? 'reciente'})`
      );
    }
  } else {
    lines.push('- Estación DMH asignada   : Pendiente de sincronización o sin lectura activa');
  }

  lines.push(
    `- Caudal actual GloFAS v4 : ${
      liveHydro.glofasDischargeM3s != null
        ? `${Math.round(liveHydro.glofasDischargeM3s).toLocaleString('es-PY')} m³/s`
        : 'Pendiente de sincronización'
    }`
  );
  lines.push(
    `- Pico proyectado 14 días : ${
      liveHydro.glofasForecastPeakM3s != null
        ? `${Math.round(liveHydro.glofasForecastPeakM3s).toLocaleString('es-PY')} m³/s`
        : 'Sin proyección disponible'
    }`
  );
  if (liveHydro.glofasGridCoords) {
    lines.push(`- Celda GloFAS consultada : ${liveHydro.glofasGridCoords}`);
  }
  if (liveHydro.geoglowsRiverId != null) {
    lines.push(
      `- GEOGLOWS v2 Reach ID    : ${liveHydro.geoglowsRiverId} (TDX-Hydro)`
    );
    lines.push(
      `- Caudal GEOGLOWS (15d)   : ${
        liveHydro.geoglowsCurrentAvgM3s != null
          ? `${liveHydro.geoglowsCurrentAvgM3s.toFixed(1)} m³/s hoy`
          : 'N/D'
      } · Pico medio: ${
        liveHydro.geoglowsForecastPeakAvgM3s != null
          ? `${liveHydro.geoglowsForecastPeakAvgM3s.toFixed(1)} m³/s`
          : 'N/D'
      }${
        liveHydro.geoglowsAlertLevel
          ? ` (${liveHydro.geoglowsAlertLevel}: ${liveHydro.geoglowsAlertLabel ?? ''})`
          : ''
      }`
    );
  }
  lines.push('');

  lines.push('3. DEMOGRAFÍA OFICIAL INE (CENSO 2022) Y CRUCE CON OPEN BUILDINGS');
  lines.push('--------------------------------------------------------------------------------');
  if (ineStats) {
    lines.push(
      `- Población total (Censo 2022) : ${ineStats.populationTotal.toLocaleString('es-PY')} habitantes (Código INE ${ineStats.districtCode})`
    );
    lines.push(
      `- Viviendas INE (Tot. / Ocup.) : ${ineStats.totalDwellings.toLocaleString('es-PY')} totales / ${ineStats.occupiedDwellings.toLocaleString('es-PY')} ocupadas (${ineStats.occupancyRatePct}% ocupación)`
    );
    lines.push(
      `- Hogares particulares INE     : ${ineStats.householdsTotal.toLocaleString('es-PY')} hogares`
    );
    lines.push(
      `- Factor censal calibrado      : ${ineStats.personsPerTotalDwelling.toFixed(2)} hab./estructura (${ineStats.personsPerOccupiedDwelling.toFixed(2)} hab./viv. ocupada)`
    );
    if (ineStats.densityKm2 !== null || ineStats.nbiPct !== null) {
      lines.push(
        `- Densidad y vulnerabilidad    : ${
          ineStats.densityKm2 !== null
            ? `${ineStats.densityKm2.toLocaleString('es-PY')} hab./km²`
            : 's/d'
        } · NBI: ${ineStats.nbiPct !== null ? `${ineStats.nbiPct}%` : 's/d'} · Hacinamiento: ${
          ineStats.overcrowdingPct !== null ? `${ineStats.overcrowdingPct}%` : 's/d'
        }`
      );
    }
  } else {
    lines.push('- Censo Nacional 2022 (INE)    : Datos censales pendientes de sincronización');
  }
  if (liveMap) {
    lines.push(`- Punto inspeccionado          : ${liveMap.activePointLabel} (${liveMap.activeLat.toFixed(5)}, ${liveMap.activeLon.toFixed(5)})`);
    lines.push(
      `- Altitud y pendiente          : ${liveMap.activeElevM.toFixed(1)} m s.n.m. · ${liveMap.activeSlopeDeg.toFixed(1)}°`
    );
    lines.push(
      `- Altura sobre cota río        : ${liveMap.activeHeightAboveRiverM >= 0 ? '+' : ''}${liveMap.activeHeightAboveRiverM.toFixed(1)} m`
    );
    lines.push(
      `- Índice IRI / Nivel           : ${liveMap.activeIriScore}/100 (Riesgo ${liveMap.activeRiskLevel})`
    );
    lines.push(`- Piso altitudinal             : ${liveMap.activeZoneLabel}`);
    lines.push(
      `- Huellas cargadas (visor)     : ${liveMap.buildingsTotalCount.toLocaleString('es-PY')} huellas${
        liveMap.dwellingStockCoveragePct !== null
          ? ` (${liveMap.dwellingStockCoveragePct}% del stock censal INE)`
          : ''
      }`
    );
    lines.push(
      `- En riesgo Crítico/Alto       : ${liveMap.buildingsAtRiskCount.toLocaleString('es-PY')} edificaciones · ~${liveMap.estimatedPopAtRiskTotal.toLocaleString('es-PY')} hab.${
        liveMap.pctDistrictPopAtRisk !== null
          ? ` (${liveMap.pctDistrictPopAtRisk}% de la población distrital)`
          : ''
      }`
    );
    lines.push(`- Fuente de huellas            : ${liveMap.buildingsSourceLabel}`);
  } else {
    lines.push('- Inspección interactiva       : Sin lectura activa del visor');
  }
  lines.push('');

  lines.push('4. PISOS ALTITUDINALES RELATIVOS DEL DISTRITO');
  lines.push('--------------------------------------------------------------------------------');
  for (const band of zoneBands) {
    lines.push(
      `Clase ${band.id} | ${band.absRange.padEnd(13)} | ${band.label.padEnd(26)} | ${band.estKm2.toFixed(1).padStart(6)} km² (${band.pct.toFixed(1)}%)`
    );
    lines.push(`          ${band.description}`);
  }
  lines.push('');

  lines.push('5. SECTORES CON VIVIENDAS EN PELIGRO (BASE 2026)');
  lines.push('--------------------------------------------------------------------------------');
  if (district.id === 'asuncion') {
    lines.push(
      `Total referencial Asunción: ~${totalExposedHouses2026.toLocaleString('es-PY')} viviendas en sectores críticos/altos`
    );
    for (const sec of EXPOSED_HOUSING_SECTORS_2026) {
      lines.push(
        `- ${sec.sector} (${sec.elevationRange}) · Riesgo ${sec.riskLevel} · ~${sec.estimatedHouses.toLocaleString('es-PY')} viv. · ${sec.polygonAreaHa.toFixed(1)} ha`
      );
      lines.push(`  Observación: ${sec.status2026}`);
    }
  } else {
    lines.push(
      `Distrito ${district.name} (${district.department}): el análisis cruza las huellas edificadas de Humanitarian Data Exchange (hotosm_pry_buildings · 2026-12-02) y Sentinel-2 2026 dentro del polígono oficial bajo la cota crítica < ${(config.riverBaselineM + 6).toFixed(1)} m s.n.m.`
    );
  }
  lines.push('');

  lines.push('6. PARÁMETROS METODOLÓGICOS Y FUENTES OFICIALES');
  lines.push('--------------------------------------------------------------------------------');
  lines.push('- Índice IRI (0-100): 0,62·Cota + 0,23·Pendiente + 0,15·Crecida');
  lines.push('- Factor demográfico: Calibrado por distrito según Censo 2022 INE (Población / Viviendas totales)');
  lines.push(
    '- Fuentes: NASA/USGS SRTM 30 m (SRTMGL1_003), AWS Terrarium, DMH/DINAC Paraguay, Copernicus GloFAS v4, NASA POWER GPM, Sentinel-1 RTC, Sentinel-2 L2A, JRC/GSW1_4/YearlyHistory, Portal Geoestadístico INE Paraguay (Censo 2022), INE/DGEEC (geoBoundaries ADM2), FAO GAUL 2015 y Humanitarian Data Exchange (HOT OSM PRY Buildings 2026-12-02).'
  );
  lines.push('');
  lines.push(LEGAL_DISCLAIMER_TEXT);
  lines.push('================================================================================');

  return lines.join('\n');
}

export function exportExecutiveReportTxt(input: ExecutiveReportInput): void {
  const content = buildExecutiveReportText(input);
  const slug = slugifyFilename(input.district.name || input.activeDistrictName);
  const dateStamp = formatFileDateStamp();
  const blob = new Blob([content], {type: 'text/plain;charset=utf-8'});
  triggerBlobDownload(blob, `resumen-ejecutivo-${slug}-${dateStamp}.txt`);
}

export function exportExecutiveReportPdf(input: ExecutiveReportInput): void {
  const {
    config,
    district,
    activeDistrictName,
    totalAreaKm2,
    totalExposedHouses2026,
    liveHydro,
    liveMap,
    ineStats,
  } = input;

  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'mm',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();
  const marginX = 14;
  const contentWidth = pageWidth - marginX * 2;
  const bottomLimit = pageHeight - 18;
  let y = 14;

  const isGaul = config.aoiMode === 'fao-gaul-buffer';
  const generatedAt = formatTimestampPy();
  const zoneBands = computeZoneBands(config.riverBaselineM, totalAreaKm2);

  const ensureSpace = (neededMm: number) => {
    if (y + neededMm > bottomLimit) {
      doc.addPage();
      y = 16;
    }
  };

  const drawSectionHeading = (title: string) => {
    ensureSpace(14);
    doc.setFillColor(241, 245, 249);
    doc.rect(marginX, y, contentWidth, 7, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, y + 7, marginX + contentWidth, y + 7);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(9.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(title), marginX + 2.5, y + 4.8);
    y += 10.5;
  };

  const drawKeyValueRow = (label: string, value: string) => {
    const cleanLabel = sanitizePdfText(label);
    const cleanValue = sanitizePdfText(value);
    const wrapped = doc.splitTextToSize(cleanValue, contentWidth - 52);
    const rowHeight = Math.max(5, wrapped.length * 4.2);
    ensureSpace(rowHeight + 1.5);

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(8.5);
    doc.setTextColor(71, 85, 105);
    doc.text(cleanLabel, marginX + 1, y);

    doc.setFont('helvetica', 'normal');
    doc.setTextColor(15, 23, 42);
    doc.text(wrapped, marginX + 50, y);
    y += rowHeight + 1;
  };

  // Header Banner
  doc.setFillColor(18, 19, 22);
  doc.rect(0, 0, pageWidth, 34, 'F');
  doc.setFillColor(3, 105, 161);
  doc.rect(0, 34, pageWidth, 1.5, 'F');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(8);
  doc.setTextColor(148, 163, 184);
  doc.text(
    sanitizePdfText('AGENCIA ESPACIAL DEL PARAGUAY (AEP)  |  GEO LAB'),
    marginX,
    10
  );

  doc.setFontSize(15);
  doc.setTextColor(255, 255, 255);
  doc.text(
    sanitizePdfText(`Resumen Ejecutivo: ${activeDistrictName}`),
    marginX,
    18.5
  );

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(203, 213, 225);
  doc.text(
    sanitizePdfText(
      `Monitor Hídrico Paraguay  |  Emitido: ${generatedAt}  |  CRS: ${config.exportCrs}`
    ),
    marginX,
    26.5
  );

  y = 42;

  // 4-Box KPI Strip
  const kpiW = (contentWidth - 6) / 4;
  const kpis = [
    {
      label: 'DISTRITO / AOI',
      value: isGaul ? district.name : `Radio ${config.radiusKm.toFixed(1)} km`,
      sub: district.department,
    },
    {
      label: 'SUPERFICIE AOI',
      value: `~${totalAreaKm2.toFixed(0)} km²`,
      sub:
        isGaul && config.radiusKm === 0
          ? 'Límite exacto INE/GAUL'
          : `Buffer +${config.radiusKm.toFixed(1)} km`,
    },
    {
      label: 'RELIEVE Y COTA',
      value: `${district.minElevM}-${district.maxElevM} m`,
      sub: `Ref. río: ${config.riverBaselineM.toFixed(1)} m`,
    },
    {
      label: 'POBLACIÓN (INE 2022)',
      value: ineStats
        ? `${ineStats.populationTotal.toLocaleString('es-PY')} hab.`
        : liveMap && liveMap.buildingsAtRiskCount > 0
          ? `${liveMap.buildingsAtRiskCount.toLocaleString('es-PY')} edif.`
          : 'OBv3 + INE',
      sub:
        liveMap && liveMap.estimatedPopAtRiskTotal > 0
          ? `En riesgo: ~${liveMap.estimatedPopAtRiskTotal.toLocaleString('es-PY')} hab.${
              liveMap.pctDistrictPopAtRisk !== null
                ? ` (${liveMap.pctDistrictPopAtRisk}%)`
                : ''
            }`
          : ineStats
            ? `${ineStats.totalDwellings.toLocaleString('es-PY')} viv. · ${ineStats.personsPerTotalDwelling.toFixed(2)} h/v`
            : district.id === 'asuncion'
              ? `~${totalExposedHouses2026.toLocaleString('es-PY')} viv. ref.`
              : 'Riesgo Crítico/Alto',
    },
  ];

  kpis.forEach((kpi, idx) => {
    const x = marginX + idx * (kpiW + 2);
    doc.setFillColor(248, 250, 252);
    doc.setDrawColor(226, 232, 240);
    doc.roundedRect(x, y, kpiW, 19, 1.5, 1.5, 'FD');

    doc.setFont('helvetica', 'bold');
    doc.setFontSize(6.8);
    doc.setTextColor(100, 116, 139);
    doc.text(sanitizePdfText(kpi.label), x + 2.5, y + 4.8);

    doc.setFontSize(10.5);
    doc.setTextColor(15, 23, 42);
    doc.text(sanitizePdfText(kpi.value), x + 2.5, y + 11.2, {
      maxWidth: kpiW - 5,
    });

    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(71, 85, 105);
    doc.text(sanitizePdfText(kpi.sub), x + 2.5, y + 16.2, {
      maxWidth: kpiW - 5,
    });
  });

  y += 24;

  // Section 1: Territorial & Risk Parameters
  drawSectionHeading('1. CARACTERIZACIÓN TERRITORIAL Y UMBRALES HÍDRICOS');
  drawKeyValueRow(
    'Modo de análisis:',
    isGaul
      ? `Límite distrital oficial (FAO GAUL / INE)${
          config.radiusKm > 0
            ? ` con buffer de ${config.radiusKm.toFixed(1)} km`
            : ' exacto'
        }`
      : `Buffer circular de ${config.radiusKm.toFixed(1)} km`
  );
  drawKeyValueRow(
    'Centro geográfico:',
    `${config.lat.toFixed(4)}, ${config.lon.toFixed(4)} (${config.exportCrs})`
  );
  drawKeyValueRow('Sistema hídrico:', district.riverSystem);
  drawKeyValueRow(
    'Umbrales de crecida:',
    `Peligro Crítico < ${(config.riverBaselineM + 6).toFixed(1)} m s.n.m.  |  Riesgo Alto ${(config.riverBaselineM + 6).toFixed(1)} - ${(config.riverBaselineM + 10.5).toFixed(1)} m s.n.m.`
  );
  drawKeyValueRow('Síntesis distrital:', district.summary);
  y += 2.5;

  // Section 2: Real-Time Hydrology
  drawSectionHeading('2. HIDROMETRÍA EN VIVO (DMH / DINAC & COPERNICUS GLOFAS v4)');
  if (liveHydro.dmhStation) {
    drawKeyValueRow(
      'Estación DMH:',
      `${liveHydro.dmhStation} (${liveHydro.dmhRiver ?? 'Red fluvial'}) - Lectura: ${liveHydro.dmhDate ?? 'reciente'}`
    );
    drawKeyValueRow(
      'Nivel y variación:',
      `${
        liveHydro.dmhLevelM != null ? `${liveHydro.dmhLevelM.toFixed(2)} m` : 'Sin lectura'
      } (${
        liveHydro.dmhVariationCm != null
          ? `${liveHydro.dmhVariationCm >= 0 ? '+' : ''}${liveHydro.dmhVariationCm} cm`
          : 's/d'
      })  |  Estado: ${liveHydro.dmhAlertStatus ?? 'Normal'}${
        liveHydro.dmhEstimatedWaterMsnm != null
          ? `  |  Lámina: ${liveHydro.dmhEstimatedWaterMsnm.toFixed(2)} m s.n.m.`
          : ''
      }`
    );
  } else {
    drawKeyValueRow(
      'Estación DMH:',
      'Sin estación sincronizada en este instante'
    );
  }
  drawKeyValueRow(
    'Caudal GloFAS v4:',
    `${
      liveHydro.glofasDischargeM3s != null
        ? `${Math.round(liveHydro.glofasDischargeM3s).toLocaleString('es-PY')} m³/s actual`
        : 'Sincronizando'
    }  |  Pico proyectado 14 días: ${
      liveHydro.glofasForecastPeakM3s != null
        ? `${Math.round(liveHydro.glofasForecastPeakM3s).toLocaleString('es-PY')} m³/s`
        : 'N/D'
    }`
  );
  if (liveHydro.geoglowsRiverId != null) {
    drawKeyValueRow(
      'GEOGLOWS v2 (TDX-Hydro):',
      `Reach ${liveHydro.geoglowsRiverId}  |  Hoy: ${
        liveHydro.geoglowsCurrentAvgM3s != null
          ? `${liveHydro.geoglowsCurrentAvgM3s.toFixed(1)} m³/s`
          : 'N/D'
      }  |  Pico 15d: ${
        liveHydro.geoglowsForecastPeakAvgM3s != null
          ? `${liveHydro.geoglowsForecastPeakAvgM3s.toFixed(1)} m³/s`
          : 'N/D'
      }${
        liveHydro.geoglowsAlertLevel
          ? `  |  Retorno: ${liveHydro.geoglowsAlertLevel}`
          : ''
      }`
    );
  }
  y += 2.5;

  // Section 3: INE Census 2022 + Local Map Snapshot
  drawSectionHeading('3. CENSO INE 2022, VISOR TOPOGRÁFICO Y OPEN BUILDINGS');
  if (ineStats) {
    drawKeyValueRow(
      'Censo INE 2022:',
      `${ineStats.populationTotal.toLocaleString('es-PY')} hab.  |  ${ineStats.totalDwellings.toLocaleString('es-PY')} viviendas (${ineStats.occupiedDwellings.toLocaleString('es-PY')} ocupadas, ${ineStats.occupancyRatePct}%)  |  ${ineStats.householdsTotal.toLocaleString('es-PY')} hogares`
    );
    drawKeyValueRow(
      'Densidad y social:',
      `${
        ineStats.densityKm2 !== null
          ? `${ineStats.densityKm2.toLocaleString('es-PY')} hab./km²`
          : 'N/D'
      }  |  Factor: ${ineStats.personsPerTotalDwelling.toFixed(2)} hab./estructura (${ineStats.personsPerOccupiedDwelling.toFixed(2)} ocup.)  |  NBI: ${
        ineStats.nbiPct !== null ? `${ineStats.nbiPct}%` : 'N/D'
      }  |  Hacinamiento: ${
        ineStats.overcrowdingPct !== null ? `${ineStats.overcrowdingPct}%` : 'N/D'
      }`
    );
  }
  if (liveMap) {
    drawKeyValueRow(
      'Sitio seleccionado:',
      `${liveMap.activePointLabel} (${liveMap.activeLat.toFixed(4)}, ${liveMap.activeLon.toFixed(4)})`
    );
    drawKeyValueRow(
      'Métricas locales:',
      `Altitud ${liveMap.activeElevM.toFixed(1)} m  |  Pendiente ${liveMap.activeSlopeDeg.toFixed(1)}°  |  Sobre cota ${liveMap.activeHeightAboveRiverM >= 0 ? '+' : ''}${liveMap.activeHeightAboveRiverM.toFixed(1)} m  |  IRI ${liveMap.activeIriScore}/100 (${liveMap.activeRiskLevel})`
    );
    drawKeyValueRow('Piso altitudinal:', liveMap.activeZoneLabel);
    drawKeyValueRow(
      'Cruce edilicio:',
      `${liveMap.buildingsTotalCount.toLocaleString('es-PY')} huellas${
        liveMap.dwellingStockCoveragePct !== null
          ? ` (${liveMap.dwellingStockCoveragePct}% stock INE)`
          : ''
      }  |  ${liveMap.buildingsAtRiskCount.toLocaleString('es-PY')} en riesgo Crítico/Alto (~${liveMap.estimatedPopAtRiskTotal.toLocaleString('es-PY')} hab.${
        liveMap.pctDistrictPopAtRisk !== null
          ? ` · ${liveMap.pctDistrictPopAtRisk}% del distrito`
          : ''
      })`
    );
    drawKeyValueRow('Capa edilicia activa:', liveMap.buildingsSourceLabel);
  } else {
    drawKeyValueRow('Visor activo:', 'Sin lectura puntual disponible');
  }
  y += 2.5;

  // Section 4: Elevation Bands Table
  drawSectionHeading('4. PISOS ALTITUDINALES RELATIVOS DEL DISTRITO');
  const colWidths = [17, 29, 44, 62, 30];
  const headers = ['Clase', 'Cota (m s.n.m.)', 'Unidad geomorfológica', 'Descripción', 'Est. área'];

  const drawTableHeader = () => {
    ensureSpace(10);
    doc.setFillColor(248, 250, 252);
    doc.rect(marginX, y, contentWidth, 6.5, 'F');
    doc.setDrawColor(203, 213, 225);
    doc.line(marginX, y + 6.5, marginX + contentWidth, y + 6.5);
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.6);
    doc.setTextColor(71, 85, 105);
    let cx = marginX + 1.5;
    headers.forEach((h, i) => {
      doc.text(sanitizePdfText(h), cx, y + 4.4);
      cx += colWidths[i];
    });
    y += 8.2;
  };

  drawTableHeader();
  zoneBands.forEach((band) => {
    const descLines = doc.splitTextToSize(
      sanitizePdfText(band.description),
      colWidths[3] - 3
    );
    const rowH = Math.max(5.5, descLines.length * 3.8 + 1.5);
    if (y + rowH > bottomLimit) {
      doc.addPage();
      y = 16;
      drawTableHeader();
    }

    let cx = marginX + 1.5;
    doc.setFont('helvetica', 'bold');
    doc.setFontSize(7.8);
    doc.setTextColor(15, 23, 42);
    doc.text(`Clase ${band.id}`, cx, y + 2.5);
    cx += colWidths[0];

    doc.text(sanitizePdfText(band.absRange), cx, y + 2.5);
    cx += colWidths[1];

    doc.setFont('helvetica', 'normal');
    doc.text(sanitizePdfText(band.label), cx, y + 2.5, {
      maxWidth: colWidths[2] - 2.5,
    });
    cx += colWidths[2];

    doc.setTextColor(71, 85, 105);
    doc.text(descLines, cx, y + 2.5);
    cx += colWidths[3];

    doc.setFont('helvetica', 'bold');
    doc.setTextColor(15, 23, 42);
    doc.text(`${band.estKm2.toFixed(1)} km² (${band.pct.toFixed(1)}%)`, cx, y + 2.5);

    y += rowH;
    doc.setDrawColor(241, 245, 249);
    doc.line(marginX, y - 0.5, marginX + contentWidth, y - 0.5);
  });

  y += 3;

  // Section 5: Exposed Housing 2026
  drawSectionHeading('5. SECTORES CON VIVIENDAS EN PELIGRO (BASE 2026)');
  if (district.id === 'asuncion') {
    ensureSpace(8);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.2);
    doc.setTextColor(51, 65, 85);
    doc.text(
      sanitizePdfText(
        `Referencia metropolitana Asunción: ~${totalExposedHouses2026.toLocaleString('es-PY')} viviendas estimadas en franja crítica/alta.`
      ),
      marginX + 1,
      y
    );
    y += 5;

    EXPOSED_HOUSING_SECTORS_2026.forEach((sec) => {
      const obsLines = doc.splitTextToSize(
        sanitizePdfText(sec.status2026),
        contentWidth - 8
      );
      const blockH = 5 + obsLines.length * 3.8 + 2;
      ensureSpace(blockH);

      doc.setFont('helvetica', 'bold');
      doc.setFontSize(8.2);
      doc.setTextColor(15, 23, 42);
      doc.text(
        sanitizePdfText(
          `${sec.sector} (${sec.elevationRange}) - Riesgo ${sec.riskLevel} - ~${sec.estimatedHouses.toLocaleString('es-PY')} viv. (${sec.polygonAreaHa.toFixed(1)} ha)`
        ),
        marginX + 1.5,
        y
      );
      y += 4;
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(7.6);
      doc.setTextColor(71, 85, 105);
      doc.text(obsLines, marginX + 4, y);
      y += obsLines.length * 3.8 + 2;
    });
  } else {
    const infoLines = doc.splitTextToSize(
      sanitizePdfText(
        `Para ${district.name} (${district.department}), el análisis cruza las huellas de Humanitarian Data Exchange (hotosm_pry_buildings 2026-12-02) y Sentinel-2 2026 dentro del límite oficial distrital bajo la cota crítica (< ${(config.riverBaselineM + 6).toFixed(1)} m s.n.m.) sobre el sistema ${district.riverSystem}.`
      ),
      contentWidth - 2
    );
    ensureSpace(infoLines.length * 4.2 + 4);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(8.3);
    doc.setTextColor(51, 65, 85);
    doc.text(infoLines, marginX + 1, y);
    y += infoLines.length * 4.2 + 3;
  }

  // Section 6: Methodology & Official Sources
  drawSectionHeading('6. METODOLOGÍA Y FUENTES OFICIALES');
  const methText = sanitizePdfText(
    `Índice IRI (0-100) = 0,62·Cota + 0,23·Pendiente + 0,15·Crecida | Factor poblacional calibrado INE Censo 2022: ${
      ineStats
        ? `${ineStats.personsPerTotalDwelling.toFixed(2)} hab./estructura (${ineStats.personsPerOccupiedDwelling.toFixed(2)} hab./viv. ocupada)`
        : '~3,8 hab./vivienda'
    } | Fuentes: NASA/USGS SRTM 30 m (SRTMGL1_003), AWS Terrarium, DMH/DINAC Paraguay, Copernicus GloFAS v4, NASA POWER GPM, Sentinel-1 RTC, Sentinel-2 L2A, JRC/GSW1_4/YearlyHistory, Portal Geoestadístico INE Paraguay (Censo 2022), INE/DGEEC (geoBoundaries ADM2), FAO GAUL 2015 y Humanitarian Data Exchange (HOT OSM PRY Buildings 2026-12-02).`
  );
  const methLines = doc.splitTextToSize(methText, contentWidth - 2);
  ensureSpace(methLines.length * 4 + 16);
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(7.8);
  doc.setTextColor(71, 85, 105);
  doc.text(methLines, marginX + 1, y);
  y += methLines.length * 4 + 4;

  // Legal Disclaimer Box
  const discLines = doc.splitTextToSize(
    sanitizePdfText(LEGAL_DISCLAIMER_TEXT),
    contentWidth - 6
  );
  const discBoxH = discLines.length * 3.8 + 5;
  ensureSpace(discBoxH + 2);
  doc.setFillColor(255, 251, 235);
  doc.setDrawColor(252, 211, 77);
  doc.roundedRect(marginX, y, contentWidth, discBoxH, 1.2, 1.2, 'FD');
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(7.5);
  doc.setTextColor(146, 64, 14);
  doc.text(discLines, marginX + 3, y + 4.2);

  // Page Footers on every page
  const totalPages = doc.getNumberOfPages();
  for (let p = 1; p <= totalPages; p++) {
    doc.setPage(p);
    doc.setDrawColor(226, 232, 240);
    doc.line(marginX, pageHeight - 12, pageWidth - marginX, pageHeight - 12);
    doc.setFont('helvetica', 'normal');
    doc.setFontSize(7.2);
    doc.setTextColor(100, 116, 139);
    doc.text(
      sanitizePdfText(
        `Monitor Hídrico Paraguay · AEP GEO Lab · Ref. técnica (no constituye alerta oficial DMH/SEN)`
      ),
      marginX,
      pageHeight - 7.5
    );
    doc.text(
      `Página ${p} de ${totalPages}`,
      pageWidth - marginX,
      pageHeight - 7.5,
      {align: 'right'}
    );
  }

  const slug = slugifyFilename(district.name || activeDistrictName);
  const dateStamp = formatFileDateStamp();
  doc.save(`resumen-ejecutivo-${slug}-${dateStamp}.pdf`);
}

function escapeCsvCell(
  val: string | number | boolean | null | undefined
): string {
  const raw = val === null || val === undefined ? '' : String(val);
  if (/[",\r\n]/.test(raw)) {
    return `"${raw.replace(/"/g, '""')}"`;
  }
  return raw;
}

export interface SatelliteMetadataCsvInput {
  district: ParaguayDistrict;
  activeDistrictName: string;
  liveHydro: LiveHydroSummary;
  satelliteTelemetry?: SatelliteTelemetrySnapshot | null;
  mndwiThreshold: number;
  sarDbThreshold: number;
}

export function exportSatelliteMetadataCsv(
  input: SatelliteMetadataCsvInput
): void {
  const {
    district,
    activeDistrictName,
    liveHydro,
    satelliteTelemetry: sat,
    mndwiThreshold,
    sarDbThreshold,
  } = input;

  const headers = [
    'distrito',
    'departamento',
    'modo_sensor',
    'indice_optico_s2',
    'metodo_sar',
    'umbral_otsu_db',
    'fuente',
    'ventana_base',
    'escena_base_ids',
    'fecha_base',
    'escena_actual_ids',
    'fecha_actual',
    's1_escena_base_ids',
    's1_fecha_base',
    's1_escena_actual_ids',
    's1_fecha_actual',
    'umbral_mndwi',
    'umbral_sar_db',
    'nubes_base_pct',
    'nubes_actual_pct',
    'cobertura_valida_base_pct',
    'cobertura_valida_actual_pct',
    'cobertura_comparable_pct',
    'alerta_cobertura_menor_85',
    'agua_base_km2',
    'agua_actual_km2',
    'expansion_nueva_km2',
    'delta_area_inundada_km2',
    'delta_area_inundada_pct',
    'estacion_dmh',
    'lectura_dmh_m',
    'variacion_dmh_24h_cm',
    'estado_dmh',
    'fecha_exportacion_iso',
    'aviso_legal',
  ];

  const row = [
    activeDistrictName,
    district.department,
    sat?.sensorLabel ?? 'Sentinel-2 MNDWI',
    sat?.s2Index?.toUpperCase() ?? 'MNDWI',
    sat?.s1Method ?? 'vv-vh',
    sat?.otsuThresholdDb ?? '',
    sat?.sourceLabel ??
      'Copernicus Sentinel-2 L2A (MNDWI/AWEIsh/NDWI + QA SCL) & Sentinel-1 RTC (VV/VH/SDWI)',
    sat?.baselineWindowLabel ?? 'Últimos 12 meses (-12m)',
    sat?.baselineSceneIds.join(' | ') ?? '',
    sat?.baselineDate ?? '',
    sat?.currentSceneIds.join(' | ') ?? '',
    sat?.currentDate ?? '',
    sat?.s1BaselineSceneIds.join(' | ') ?? '',
    sat?.s1BaselineDate ?? '',
    sat?.s1CurrentSceneIds.join(' | ') ?? '',
    sat?.s1CurrentDate ?? '',
    (sat?.mndwiThreshold ?? mndwiThreshold).toFixed(2),
    (sat?.sarDbThreshold ?? sarDbThreshold).toFixed(1),
    sat?.baselineCloudPct ?? '',
    sat?.currentCloudPct ?? '',
    sat?.baseValidPct ?? '',
    sat?.curValidPct ?? '',
    sat?.comparablePct ?? '',
    sat ? (sat.lowCoverageWarning ? 'SI (<85%)' : 'NO (>=85%)') : '',
    sat?.baseWaterKm2 ?? '',
    sat?.curWaterKm2 ?? '',
    sat?.newExpansionKm2 ?? '',
    sat?.deltaAreaKm2 ?? '',
    sat?.deltaAreaPct ?? '',
    liveHydro.dmhStation ?? '',
    liveHydro.dmhLevelM ?? '',
    liveHydro.dmhVariationCm ?? '',
    liveHydro.dmhAlertStatus ?? '',
    new Date().toISOString(),
    LEGAL_DISCLAIMER_TEXT,
  ];

  const csvBody =
    headers.map(escapeCsvCell).join(',') +
    '\r\n' +
    row.map(escapeCsvCell).join(',') +
    '\r\n';

  const slug = slugifyFilename(district.name || activeDistrictName);
  const dateStamp = formatFileDateStamp();
  const blob = new Blob(['\uFEFF' + csvBody], {
    type: 'text/csv;charset=utf-8',
  });
  triggerBlobDownload(blob, `metadatos-satelitales-${slug}-${dateStamp}.csv`);
}
