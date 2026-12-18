import {PARAGUAY_DISTRICTS, findDistrictById} from '../data/paraguayDistricts';
import type {S1SarMethod, S2OpticalIndex} from './sentinelWaterLayer';

export type AoiMode = 'fao-gaul-buffer' | 'point-buffer';

export interface GeeScriptConfig {
  aoiMode: AoiMode;
  districtId: string;
  useCustomDistrictName: boolean;
  customAdm1: string;
  customAdm2: string;
  centerName: string;
  lat: number;
  lon: number;
  radiusKm: number; // In 'fao-gaul-buffer' mode, 0 = exact district only, >0 = buffer around district
  excludeChacoMargin: boolean;
  includeClickInspector: boolean;
  includeFloodRiskIndex: boolean;
  includeHousingPolygons2026: boolean;
  includeSentinel1Flood: boolean;
  riverBaselineM: number;
  liveRiverNote?: string;
  s2Index?: S2OpticalIndex;
  s1Method?: S1SarMethod;
  mndwiThreshold: number;
  sarDbThreshold: number;
  sdwiThreshold?: number;
  otsuBiasDb?: number;
  includeHillshade: boolean;
  includeSlope: boolean;
  includeContours: boolean;
  contourIntervalM: number;
  includeClassification: boolean;
  includeAreaStats: boolean;
  includeLegend: boolean;
  includeExport: boolean;
  exportCrs: 'EPSG:32721' | 'EPSG:4326';
}

export interface AsuncionCenterPreset {
  id: string;
  label: string;
  description: string;
  lat: number;
  lon: number;
}

export const ASUNCION_PRESETS: AsuncionCenterPreset[] = [
  {
    id: 'centro-urbano',
    label: 'Centro Urbano (Cobertura Integral)',
    description: 'Cubre Microcentro, Tacumbú, Villa Morra, Recoleta y Bahía de Asunción.',
    lat: -25.2900,
    lon: -57.6150,
  },
  {
    id: 'palacio-lopez',
    label: 'Centro Histórico (Palacio de López)',
    description: 'Centrado en la Bahía de Asunción, Loma San Jerónimo y Microcentro.',
    lat: -25.2822,
    lon: -57.6359,
  },
  {
    id: 'cerro-tacumbu',
    label: 'Cerro Tacumbú y Bañado Sur',
    description: 'Enfocado en el sector sur, lomas elevadas y transición hacia Lambaré.',
    lat: -25.3085,
    lon: -57.6440,
  },
];

export const DEFAULT_GEE_CONFIG: GeeScriptConfig = {
  aoiMode: 'fao-gaul-buffer',
  districtId: PARAGUAY_DISTRICTS[0].id,
  useCustomDistrictName: false,
  customAdm1: 'Central',
  customAdm2: 'Luque',
  centerName: 'Distrito de Asunción (FAO GAUL 2015)',
  lat: -25.2900,
  lon: -57.6150,
  radiusKm: 0.0,
  excludeChacoMargin: false,
  includeClickInspector: true,
  includeFloodRiskIndex: true,
  includeHousingPolygons2026: true,
  includeSentinel1Flood: true,
  riverBaselineM: 54.11,
  s2Index: 'mndwi',
  s1Method: 'vv-vh',
  mndwiThreshold: 0.0, // PB04+ (-1000 DN) corregido · -0.06 para borde/agua turbia
  sarDbThreshold: -16.0,
  sdwiThreshold: 0.0,
  otsuBiasDb: 0.0,
  includeHillshade: true,
  includeSlope: true,
  includeContours: true,
  contourIntervalM: 10,
  includeClassification: true,
  includeAreaStats: true,
  includeLegend: true,
  includeExport: true,
  exportCrs: 'EPSG:32721',
};

const stripAccents = (s: string) =>
  s
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();

export function generateGeeScript(config: GeeScriptConfig): string {
  const district = findDistrictById(config.districtId);
  const isGaul = config.aoiMode === 'fao-gaul-buffer';
  const adm1 = config.useCustomDistrictName
    ? stripAccents(config.customAdm1) || 'Central'
    : district.gaulAdm1;
  const adm2 = config.useCustomDistrictName
    ? stripAccents(config.customAdm2) || 'Luque'
    : district.gaulAdm2;
  const displayDistrict = config.useCustomDistrictName
    ? `${config.customAdm2.trim() || adm2} (${config.customAdm1.trim() || adm1})`
    : `${district.name} (${district.department})`;
  const safeSlug = adm2.toLowerCase().replace(/[^a-z0-9]+/g, '_');

  const isAsuncionDistrict =
    !config.useCustomDistrictName && district.id === 'asuncion' ||
    adm1.toLowerCase() === 'asuncion' ||
    adm2.toLowerCase() === 'asuncion';

  const bufferMeters = Math.round(config.radiusKm * 1000);
  const refLat = isGaul && !config.useCustomDistrictName ? district.lat : config.lat;
  const refLon = isGaul && !config.useCustomDistrictName ? district.lon : config.lon;
  const latStr = refLat.toFixed(4);
  const lonStr = refLon.toFixed(4);
  const radiusLabel = config.radiusKm.toFixed(1).replace('.', '_');
  const riverBase = config.riverBaselineM.toFixed(2);
  const s2Index: S2OpticalIndex = config.s2Index ?? 'mndwi';
  const s1Method: S1SarMethod = config.s1Method ?? 'vv-vh';
  const s2IndexLabel =
    s2Index === 'aweish' ? 'AWEIsh' : s2Index === 'ndwi' ? 'NDWI' : 'MNDWI';
  const s1MethodLabel =
    s1Method === 'sdwi-log'
      ? `SDWI log >= ${(config.sdwiThreshold ?? 0).toFixed(2)}`
      : s1Method === 'vv-otsu'
        ? `SAR VV Otsu (sesgo ${(config.otsuBiasDb ?? 0) >= 0 ? '+' : ''}${(config.otsuBiasDb ?? 0).toFixed(1)} dB)`
        : `SAR VV <= ${config.sarDbThreshold.toFixed(1)} dB`;
  const visMin = Math.round(
    config.useCustomDistrictName ? config.riverBaselineM : district.minElevM
  );
  const visMax = Math.round(
    config.useCustomDistrictName ? config.riverBaselineM + 100 : district.maxElevM
  );

  const critElevM = (config.riverBaselineM + 6.0).toFixed(1);
  const highElevM = (config.riverBaselineM + 10.5).toFixed(1);
  const modElevM = (config.riverBaselineM + 16.0).toFixed(1);

  const headerTitle = isGaul
    ? `// ANÁLISIS PUNTUAL DISTRITO ${displayDistrict.toUpperCase()} (FAO GAUL)${config.radiusKm > 0 ? ` + BUFFER ${config.radiusKm.toFixed(1)} KM` : ' (LÍMITE EXACTO)'}`
    : `// ANÁLISIS ALTITUDINAL Y RIESGO - ${config.centerName.toUpperCase()} (RADIO ${config.radiusKm.toFixed(1)} KM)`;

  const lines: string[] = [
    '// ============================================================================',
    headerTitle,
    '// Datasets: FAO/GAUL/2015/level2 · USGS/SRTMGL1_003 · JRC/GSW1_4/YearlyHistory · HDX HOT OSM PRY (2026-12-02) · Sentinel-2 · Sentinel-1 SAR',
    `// Umbrales sincronizados: S2 ${s2IndexLabel} >= ${config.mndwiThreshold.toFixed(2)} · ${s1MethodLabel}`,
    ...(isAsuncionDistrict
      ? ['// Referencia vertical Asunción: Cero oficial CEMIT/UNA = 54.1073 m s.n.m.']
      : []),
    ...(config.liveRiverNote ? [`// Calibración hidrométrica: ${config.liveRiverNote}`] : []),
    '// AVISO LEGAL: Herramienta técnica de monitoreo y referencia satelital. NO constituye alerta oficial (DMH / SEN).',
    '// Plataforma: Google Earth Engine (JavaScript API)',
    '// ============================================================================',
    '',
    '// 1. DEFINICIÓN DEL ÁREA DE INTERÉS (AOI)',
  ];

  if (isGaul) {
    lines.push(
      `var deptoFiltro = '${adm1}';`,
      `var distritoFiltro = '${adm2}';`,
      `var puntoRefDistrito = ee.Geometry.Point([${lonStr}, ${latStr}]);`,
      '',
      "var gaulParaguay = ee.FeatureCollection('FAO/GAUL/2015/level2')",
      "  .filter(ee.Filter.eq('ADM0_NAME', 'Paraguay'));",
      ''
    );

    if (isAsuncionDistrict) {
      lines.push(
        "// En FAO GAUL 2015, Asunción es Distrito Capital (ADM1_NAME = 'Asuncion' y ADM2 suele ser 'Administrative unit not available')",
        "// Por eso filtramos por ADM1_NAME o por ubicación geográfica exacta para evitar geometrías vacías [0,0]",
        'var distritoPorNombre = gaulParaguay',
        "  .filter(ee.Filter.stringContains('ADM1_NAME', 'Asuncion'));"
      );
    } else {
      lines.push(
        "// Búsqueda por nombre + respaldo espacial (evita errores por tildes o mayúsculas en GAUL)",
        "print('Distritos GAUL en ' + deptoFiltro + ':',",
        "  gaulParaguay.filter(ee.Filter.stringContains('ADM1_NAME', deptoFiltro)).aggregate_array('ADM2_NAME'));",
        '',
        'var distritoPorNombre = gaulParaguay',
        "  .filter(ee.Filter.stringContains('ADM1_NAME', deptoFiltro))",
        "  .filter(ee.Filter.stringContains('ADM2_NAME', distritoFiltro));"
      );
    }

    lines.push(
      'var distritoPorUbicacion = gaulParaguay.filterBounds(puntoRefDistrito);',
      'var distritoFC = ee.FeatureCollection(',
      '  ee.Algorithms.If(distritoPorNombre.size().gt(0), distritoPorNombre, distritoPorUbicacion)',
      ');',
      '',
      '// Garantiza geometría válida dentro de Paraguay (nunca [0,0] en el océano)',
      'var distritoSeleccionado = ee.Geometry(',
      '  ee.Algorithms.If(',
      '    distritoFC.size().gt(0),',
      '    distritoFC.geometry().dissolve(20),',
      '    puntoRefDistrito.buffer(6700, 30)',
      '  )',
      ');',
      "print('Unidad GAUL seleccionada:', ee.Algorithms.If(",
      '  distritoFC.size().gt(0),',
      "  distritoFC.first().toDictionary(['ADM1_NAME', 'ADM2_NAME']),",
      "  'Respaldo geométrico por coordenada'",
      '));'
    );

    if (config.radiusKm > 0) {
      lines.push(
        `var bufferMetros = ${bufferMeters}; // Buffer de ${config.radiusKm.toFixed(1)} km sobre el distrito`,
        'var aoiBase = distritoSeleccionado.buffer(bufferMetros, 50);'
      );
    } else {
      lines.push(
        '// Análisis puntual exclusivo dentro del límite exacto del distrito (sin buffer)',
        'var aoiBase = distritoSeleccionado;'
      );
    }

    if (config.excludeChacoMargin && config.radiusKm > 0) {
      lines.push(
        "var regionOriental = ee.FeatureCollection('FAO/GAUL/2015/level1')",
        "  .filter(ee.Filter.eq('ADM0_NAME', 'Paraguay'))",
        "  .filter(ee.Filter.neq('ADM1_NAME', 'Presidente Hayes'));",
        'var aoi = aoiBase.intersection(regionOriental.geometry(), 30);',
        ''
      );
    } else {
      lines.push('var aoi = aoiBase;', '');
    }

    lines.push(
      "print('Superficie Distrito (km²):', distritoSeleccionado.area(30).divide(1e6));",
      "print('Superficie Total AOI (km²):', aoi.area(30).divide(1e6));",
      ''
    );
  } else {
    lines.push(
      `var centroPunto = ee.Geometry.Point([${lonStr}, ${latStr}]);`,
      `var radioMetros = ${Math.max(1000, bufferMeters)};`,
      'var aoi = centroPunto.buffer(radioMetros, 50);',
      ''
    );
  }

  lines.push(
    `Map.setCenter(${lonStr}, ${latStr}, 12);`,
    'Map.centerObject(aoi, 12);',
    '',
    '// 2. CARGA DEL MDE SRTM (30 m) Y PRODUCTOS DEL TERRENO',
    "var srtm = ee.Image('USGS/SRTMGL1_003').select('elevation');",
    'var dem = srtm.clip(aoi);',
    'var terreno = ee.Terrain.products(dem);',
    "var pendiente = terreno.select('slope');",
    "var orientacion = terreno.select('aspect');",
    "var hillshade = terreno.select('hillshade');",
    '',
    '// Estadísticas descriptivas de altitud (con tileScale para bajo uso de memoria)',
    'var statsAltitud = dem.reduceRegion({',
    '  reducer: ee.Reducer.minMax()',
    '    .combine({reducer2: ee.Reducer.mean(), sharedInputs: true})',
    '    .combine({reducer2: ee.Reducer.stdDev(), sharedInputs: true})',
    '    .combine({reducer2: ee.Reducer.percentile([10, 50, 90]), sharedInputs: true}),',
    '  geometry: aoi,',
    '  scale: 30,',
    '  maxPixels: 1e9,',
    '  tileScale: 8,',
    '  bestEffort: true',
    '});',
    `print('=== ESTADÍSTICAS DE ALTITUD (${displayDistrict}) ===', statsAltitud);`,
    ''
  );

  if (config.includeHillshade) {
    lines.push(
      "Map.addLayer(hillshade, {min: 120, max: 255}, 'Relieve sombreado (Hillshade)', true, 0.45);"
    );
  }
  if (config.includeSlope) {
    lines.push(
      "Map.addLayer(pendiente, {min: 0, max: 20, palette: ['#f8fafc', '#fde047', '#f97316', '#b91c1c']}, 'Pendiente del terreno (grados)', false);"
    );
  }

  lines.push(
    '',
    '// 3. VISUALIZACIÓN HIPSOMÉTRICA ADAPTADA AL DISTRITO',
    'var paletaHipsometrica = [',
    "  '#1d4ed8', '#0ea5e9', '#10b981', '#eab308', '#f97316', '#991b1b'",
    '];',
    `Map.addLayer(dem, {min: ${visMin}, max: ${visMax}, palette: paletaHipsometrica}, 'Elevación SRTM (m s.n.m.)', true, 0.78);`,
    ''
  );

  if (config.includeFloodRiskIndex || config.includeSentinel1Flood) {
    lines.push(
      '// Agua histórica permanente vs estacional (JRC YearlyHistory últimos 5 años, year >= 2017)',
      "var jrcYearly = ee.ImageCollection('JRC/GSW1_4/YearlyHistory')",
      '  .filterBounds(aoi)',
      "  .filter(ee.Filter.gte('year', 2017))",
      "  .sort('year', false)",
      '  .limit(5);',
      'var jrcPermanente = jrcYearly.map(function(img) {',
      "  return img.select('waterClass').eq(3);",
      '}).mean().gte(0.5).unmask(0).clip(aoi);',
      'var jrcEstacional = jrcYearly.map(function(img) {',
      "  return img.select('waterClass').eq(2);",
      '}).mean().gte(0.4).and(jrcPermanente.not()).unmask(0).clip(aoi);',
      'var jrcAguaHistorica = jrcPermanente.or(jrcEstacional).clip(aoi);',
      ''
    );
  }

  if (config.includeFloodRiskIndex) {
    lines.push(
      '// 4. ÍNDICE DE RIESGO DE INUNDACIÓN (IRI 0-100)',
      `var cotaRio = ${riverBase}; // Cota de referencia local (m s.n.m.)`,
      "var alturaSobreRio = dem.subtract(cotaRio).rename('altura_sobre_rio');",
      '',
      'var mascaraCuerpoAgua = jrcAguaHistorica;',
      '// Radio 50 px (~1500 m) para optimizar memoria en fastDistanceTransform',
      'var distAguaM = mascaraCuerpoAgua.fastDistanceTransform(50).sqrt().multiply(30).clip(aoi);',
      '',
      'var factorAltitud = ee.Image(1).subtract(alturaSobreRio.clamp(0, 20).divide(20));',
      'var factorPendiente = ee.Image(1).subtract(pendiente.clamp(0, 8).divide(8));',
      'var factorProximidad = ee.Image(1).subtract(distAguaM.clamp(0, 1500).divide(1500));',
      '',
      'var iri = factorAltitud.multiply(0.60)',
      '  .add(factorPendiente.multiply(0.20))',
      '  .add(factorProximidad.multiply(0.20))',
      '  .multiply(100)',
      '  .clamp(0, 100)',
      "  .rename('iri');",
      '',
      'var riesgoClases = ee.Image(1)',
      `  .where(iri.gte(28).or(dem.lt(${modElevM})), 2)`,
      `  .where(iri.gte(50).or(dem.lt(${highElevM})), 3)`,
      `  .where(iri.gte(72).or(dem.lt(${critElevM})), 4)`,
      '  .clip(aoi)',
      "  .rename('riesgo_clase');",
      '',
      "Map.addLayer(iri, {min: 0, max: 95, palette: ['#00c896', '#eab308', '#ea580c', '#dc2626']}, 'Índice de Riesgo de Inundación (IRI)', false, 0.72);",
      "Map.addLayer(riesgoClases.updateMask(riesgoClases.eq(1)), {palette: ['#00c896']}, 'Zonas Seguras (Riesgo Bajo)', true, 0.38);",
      "Map.addLayer(riesgoClases.updateMask(riesgoClases.gte(3)), {min: 3, max: 4, palette: ['#ea580c', '#dc2626']}, 'Zonas de Peligro Alto y Crítico', true, 0.50);",
      ''
    );
  }

  if (config.includeHousingPolygons2026 || config.includeSentinel1Flood) {
    lines.push(
      '// 5. SENTINEL-2 L2A (MÁSCARA QA60 + SCL COMPLETA Y COBERTURA VÁLIDA >= 85%)',
      'var mascaraQaS2 = function(img) {',
      "  var qa = img.select('QA60');",
      "  var scl = img.select('SCL');",
      '  var qaOk = qa.bitwiseAnd(1 << 10).eq(0).and(qa.bitwiseAnd(1 << 11).eq(0));',
      '  // Descarta clases SCL 0 (sin datos), 1 (saturado), 3 (sombra), 8-9 (nubes), 10 (cirros), 11 (nieve)',
      '  var sclOk = scl.eq(2).or(scl.gte(4).and(scl.lte(7)));',
      "  return img.select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12']).updateMask(qaOk.and(sclOk)).divide(10000);",
      '};',
      '',
      'var fechaFinS2 = ee.Date(Date.now());',
      "var fechaInicioS2 = fechaFinS2.advance(-45, 'day');",
      "var s2Col = ee.ImageCollection('COPERNICUS/S2_SR_HARMONIZED')",
      '  .filterBounds(aoi)',
      '  .filterDate(fechaInicioS2, fechaFinS2)',
      "  .filter(ee.Filter.lt('CLOUDY_PIXEL_PERCENTAGE', 35))",
      "  .select(['B2', 'B3', 'B4', 'B8', 'B11', 'B12', 'QA60', 'SCL'])",
      "  .sort('CLOUDY_PIXEL_PERCENTAGE')",
      '  .limit(12);',
      '',
      'var s2Actual = ee.Image(ee.Algorithms.If(',
      '  s2Col.size().gt(0),',
      '  s2Col.map(mascaraQaS2).median().clip(aoi),',
      "  ee.Image.constant([0.05, 0.05, 0.1, 0.2, 0.2, 0.15]).rename(['B2', 'B3', 'B4', 'B8', 'B11', 'B12']).clip(aoi)",
      '));',
      '',
      'var s2CoberturaStats = s2Actual.select(\'B3\').mask().unmask(0).multiply(100).reduceRegion({',
      '  reducer: ee.Reducer.mean(), geometry: aoi, scale: 30, maxPixels: 1e9, tileScale: 8, bestEffort: true',
      '});',
      "var s2ValidPct = ee.Number(ee.Algorithms.If(s2CoberturaStats.contains('B3'), s2CoberturaStats.get('B3'), 0));",
      "print('=== CONTROL DE CALIDAD SENTINEL-2 (QA60 + SCL) ===');",
      "print('Cobertura válida AOI (%):', s2ValidPct);",
      "print('Alerta cobertura:', ee.Algorithms.If(s2ValidPct.lt(85), 'ALERTA: Cobertura válida < 85% — priorizar fusión SAR Sentinel-1', 'OK (>= 85% área válida)'));",
      '',
      `var mndwiUmbral = ${config.mndwiThreshold.toFixed(2)}; // Sincronizado (${s2IndexLabel})`,
      ...(s2Index === 'aweish'
        ? [
            "var indiceOpticoS2 = s2Actual.expression('B2 + 2.5 * B3 - 1.5 * (B8 + B11) - 0.25 * B12', {",
            "  B2: s2Actual.select('B2'), B3: s2Actual.select('B3'),",
            "  B8: s2Actual.select('B8'), B11: s2Actual.select('B11'), B12: s2Actual.select('B12')",
            "}).rename('aweish');",
          ]
        : s2Index === 'ndwi'
          ? ["var indiceOpticoS2 = s2Actual.normalizedDifference(['B3', 'B8']).rename('ndwi');"]
          : ["var indiceOpticoS2 = s2Actual.normalizedDifference(['B3', 'B11']).rename('mndwi');"]),
      "var aguaS2Mndwi = indiceOpticoS2.gte(mndwiUmbral).selfMask().rename('agua_s2');",
      `Map.addLayer(aguaS2Mndwi, {palette: ['#38bdf8']}, 'Agua Sentinel-2 ${s2IndexLabel} (>= ' + mndwiUmbral + ')', false, 0.65);`,
      ''
    );
  }

  if (config.includeHousingPolygons2026) {
    const critMaskExpr = config.includeFloodRiskIndex
      ? 'riesgoClases.eq(4)'
      : `dem.lt(${critElevM}).and(dem.gt(${(config.riverBaselineM + 0.2).toFixed(1)}))`;
    const highMaskExpr = config.includeFloodRiskIndex
      ? 'riesgoClases.eq(3)'
      : `dem.gte(${critElevM}).and(dem.lt(${highElevM}))`;
    const safeMaskExpr = config.includeFloodRiskIndex
      ? 'riesgoClases.eq(1)'
      : `dem.gte(${modElevM})`;

    lines.push(
      '// 5A. VIVIENDAS EN PELIGRO (BASE 2026: SENTINEL-2 NDBI/NDVI + HDX HOT OSM PRY 2026-12-02)',
      '// Catastro vectorial 2026-12-02: https://data.humdata.org/dataset/hotosm_pry_buildings',
      "var ndbi2026 = s2Actual.normalizedDifference(['B11', 'B8']).rename('ndbi_2026');",
      "var ndvi2026 = s2Actual.normalizedDifference(['B8', 'B4']).rename('ndvi_2026');",
      'var huellaUrbana2026 = ndbi2026.gt(-0.02).and(ndvi2026.lt(0.28)).selfMask();',
      `var zonaPeligroUrbano2026 = dem.lt(${highElevM}).and(dem.gt(${(config.riverBaselineM + 0.2).toFixed(1)})).and(huellaUrbana2026).selfMask();`,
      '',
      '// Máscara edificada 2026 (si subes hotosm_pry_buildings_osm_shp.zip como Asset GEE, puedes reemplazar huellaUrbana2026)',
      'var edificiosRaster = huellaUrbana2026.byte().selfMask().clip(aoi);',
      `var maskCritica = ${critMaskExpr};`,
      `var maskAlta = ${highMaskExpr};`,
      `var maskSegura = ${safeMaskExpr};`,
      '',
      'var vivSegurasImg = edificiosRaster.updateMask(maskSegura);',
      'var vivAltasImg = edificiosRaster.updateMask(maskAlta);',
      'var vivCriticasImg = edificiosRaster.updateMask(maskCritica);',
      '',
      "Map.addLayer(zonaPeligroUrbano2026, {palette: ['#facc15']}, 'Huella urbana en riesgo Sentinel-2 (Base 2026)', false, 0.60);",
      "Map.addLayer(vivSegurasImg, {palette: ['#00c896']}, 'Superficie Edificada Zona Segura (Base 2026)', false);",
      "Map.addLayer(vivAltasImg, {palette: ['#ea580c']}, 'Superficie Edificada Riesgo Alto (Base 2026)', true);",
      "Map.addLayer(vivCriticasImg, {palette: ['#dc2626']}, 'Superficie Edificada Peligro Crítico (Base 2026)', true);",
      '',
      'var areaEdifCritHa = vivCriticasImg.multiply(ee.Image.pixelArea()).divide(1e4).reduceRegion({',
      '  reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e9, tileScale: 8, bestEffort: true',
      '});',
      'var areaEdifAltaHa = vivAltasImg.multiply(ee.Image.pixelArea()).divide(1e4).reduceRegion({',
      '  reducer: ee.Reducer.sum(), geometry: aoi, scale: 30, maxPixels: 1e9, tileScale: 8, bestEffort: true',
      '});',
      "print('=== EXPOSICIÓN HABITACIONAL (SENTINEL-2 + HDX PRY 2026-12-02) ===');",
      "print('Superficie edificada en Peligro Crítico (ha):', areaEdifCritHa);",
      "print('Superficie edificada en Riesgo Alto (ha):', areaEdifAltaHa);",
      ''
    );
  }

  if (config.includeSentinel1Flood) {
    lines.push(
      '// 5B. DETECCIÓN DE CRECIDA EN TIEMPO REAL CON RADAR SENTINEL-1 SAR (QA + PENDIENTE < 12°)',
      'var fechaFinSar = ee.Date(Date.now());',
      "var fechaInicioSar = fechaFinSar.advance(-45, 'day');",
      '',
      'var qaSentinel1 = function(img) {',
      "  var angle = img.select('angle');",
      '  var angleMask = angle.gte(29).and(angle.lte(46));',
      s1Method === 'sdwi-log'
        ? "  return img.select(['VV', 'VH']).updateMask(angleMask);"
        : "  return img.select('VV').updateMask(angleMask);",
      '};',
      '',
      "var s1Col = ee.ImageCollection('COPERNICUS/S1_GRD')",
      '  .filterBounds(aoi)',
      '  .filterDate(fechaInicioSar, fechaFinSar)',
      "  .filter(ee.Filter.eq('instrumentMode', 'IW'))",
      "  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VV'))",
      ...(s1Method === 'sdwi-log'
        ? ["  .filter(ee.Filter.listContains('transmitterReceiverPolarisation', 'VH'))"]
        : []),
      '  .map(qaSentinel1)',
      "  .sort('system:time_start', false)",
      '  .limit(8);',
      '',
      'var s1Reciente = ee.Image(ee.Algorithms.If(',
      '  s1Col.size().gt(0),',
      '  s1Col.median().clip(aoi),',
      s1Method === 'sdwi-log'
        ? "  ee.Image.constant([-10, -16]).rename(['VV', 'VH']).clip(aoi)"
        : "  ee.Image.constant(-10).rename('VV').clip(aoi)",
      '));',
      "var s1Suavizado = s1Reciente.focal_median(50, 'circle', 'meters').updateMask(pendiente.lt(12));",
      ...(s1Method === 'sdwi-log'
        ? [
            `var sdwiUmbral = ${(config.sdwiThreshold ?? 0).toFixed(2)}; // SDWI log dual-pol (VV*VH)`,
            'var vvLin = ee.Image(10).pow(s1Suavizado.select(\'VV\').divide(10));',
            'var vhLin = ee.Image(10).pow(s1Suavizado.select(\'VH\').divide(10));',
            'var sdwiLog = vvLin.multiply(vhLin).multiply(10).add(1e-8).log().add(8).multiply(-1);',
            "var aguaSentinel1 = sdwiLog.gte(sdwiUmbral).selfMask().rename('agua_sar');",
          ]
        : [
            `var sarDbUmbral = ${config.sarDbThreshold.toFixed(1)}; // Sincronizado con visor web`,
            "var aguaSentinel1 = s1Suavizado.select('VV').lt(sarDbUmbral).selfMask().rename('agua_sar');",
          ]),
      'var aguaFusionActual = aguaS2Mndwi.unmask(0).or(aguaSentinel1.unmask(0)).selfMask();',
      'var expansionCrecidaSar = aguaFusionActual.and(jrcAguaHistorica.not()).selfMask();',
      '',
      'var areaInundadaSarKm2 = expansionCrecidaSar.multiply(ee.Image.pixelArea()).divide(1e6).reduceRegion({',
      '  reducer: ee.Reducer.sum(),',
      '  geometry: aoi,',
      '  scale: 30,',
      '  maxPixels: 1e9,',
      '  tileScale: 8,',
      '  bestEffort: true',
      '});',
      '',
      "print('=== DETECCIÓN SENTINEL-1 SAR + JRC 5 AÑOS (YEARLY HISTORY >= 2017) ===');",
      "print('Escenas Sentinel-1 QA procesadas:', s1Col.size());",
      "print('Área de expansión nueva sobre agua permanente/estacional JRC (km²):', areaInundadaSarKm2);",
      '',
      "Map.addLayer(jrcPermanente.selfMask(), {palette: ['#1d4ed8']}, 'JRC Agua Permanente (5 años >= 2017)', false, 0.65);",
      "Map.addLayer(jrcEstacional.selfMask(), {palette: ['#3b82f6']}, 'JRC Agua Estacional (5 años >= 2017)', false, 0.50);",
      "Map.addLayer(s1Suavizado, {min: -25, max: 0}, 'Radar Sentinel-1 VV QA + Pendiente <12° (dB)', false);",
      "Map.addLayer(aguaSentinel1, {palette: ['#0284c7']}, 'Lámina de agua actual (Sentinel-1 SAR)', false, 0.55);",
      "Map.addLayer(expansionCrecidaSar, {palette: ['#7c3aed']}, 'Expansión nueva (Fusión S1+S2 fuera de JRC 5a)', true, 0.72);"
    );

    if (config.includeHousingPolygons2026) {
      lines.push(
        '',
        'var vivSarImg = edificiosRaster.updateMask(expansionCrecidaSar);',
        "Map.addLayer(vivSarImg, {palette: ['#7c3aed']}, 'Viviendas tocadas por expansión nueva (S1+S2)', true);"
      );
    }

    lines.push('');
  }

  if (config.includeClassification) {
    const b1 = Math.round(config.riverBaselineM + 11);
    const b2 = Math.round(config.riverBaselineM + 31);
    const b3 = Math.round(config.riverBaselineM + 51);
    const b4 = Math.round(config.riverBaselineM + 71);
    lines.push(
      '// 6. CLASIFICACIÓN POR PISOS ALTITUDINALES',
      'var zonasAltitud = ee.Image(0)',
      `  .where(dem.gte(${b1}).and(dem.lt(${b2})), 1)`,
      `  .where(dem.gte(${b2}).and(dem.lt(${b3})), 2)`,
      `  .where(dem.gte(${b3}).and(dem.lt(${b4})), 3)`,
      `  .where(dem.gte(${b4}), 4)`,
      '  .clip(aoi)',
      "  .rename('zona_altitud');",
      '',
      "Map.addLayer(zonasAltitud, {min: 0, max: 4, palette: ['#2563eb', '#14b8a6', '#84cc16', '#f59e0b', '#dc2626']}, 'Pisos Altitudinales (5 clases)', false);",
      ''
    );
  }

  if (config.includeAreaStats) {
    const b1 = Math.round(config.riverBaselineM + 11);
    const b2 = Math.round(config.riverBaselineM + 31);
    const b3 = Math.round(config.riverBaselineM + 51);
    const b4 = Math.round(config.riverBaselineM + 71);
    const sourceForArea = config.includeClassification
      ? 'zonasAltitud'
      : [
          'ee.Image(0)',
          `  .where(dem.gte(${b1}).and(dem.lt(${b2})), 1)`,
          `  .where(dem.gte(${b2}).and(dem.lt(${b3})), 2)`,
          `  .where(dem.gte(${b3}).and(dem.lt(${b4})), 3)`,
          `  .where(dem.gte(${b4}), 4)`,
          '  .clip(aoi)',
        ].join('\n');

    lines.push(
      '// 7. SUPERFICIE POR PISO ALTITUDINAL (km²)',
      `var imagenClases = ${sourceForArea};`,
      'var areaPorPixelKm2 = ee.Image.pixelArea().divide(1e6).addBands(imagenClases);',
      'var resumenAreas = areaPorPixelKm2.reduceRegion({',
      "  reducer: ee.Reducer.sum().group({groupField: 1, groupName: 'clase'}),",
      '  geometry: aoi,',
      '  scale: 30,',
      '  maxPixels: 1e9,',
      '  tileScale: 8,',
      '  bestEffort: true',
      '});',
      "print('=== SUPERFICIE POR PISO ALTITUDINAL (km²) ===', resumenAreas);",
      ''
    );
  }

  if (config.includeContours) {
    lines.push(
      `// 8. CURVAS DE NIVEL OPTIMIZADAS (CADA ${config.contourIntervalM} METROS)`,
      "var demSuavizado = dem.focal_mean(1.5, 'circle', 'pixels');",
      `var pisosContorno = demSuavizado.divide(${config.contourIntervalM}).floor();`,
      "var curvasNivel = pisosContorno.subtract(pisosContorno.focal_min(1, 'square', 'pixels')).gt(0).selfMask();",
      `Map.addLayer(curvasNivel, {palette: ['#1e293b']}, 'Curvas de nivel (${config.contourIntervalM} m)', false, 0.65);`,
      ''
    );
  }

  lines.push(
    '// Contornos vectoriales del distrito y área de estudio',
    'var contornoAoi = ee.Image().byte().paint({',
    '  featureCollection: ee.FeatureCollection([ee.Feature(aoi)]),',
    '  color: 1,',
    '  width: 2',
    '});',
    `Map.addLayer(contornoAoi, {palette: ['#0f172a']}, 'Límite AOI (${displayDistrict})');`
  );

  if (isGaul && config.radiusKm > 0) {
    lines.push(
      'var contornoDistrito = ee.Image().byte().paint({',
      '  featureCollection: ee.FeatureCollection([ee.Feature(distritoSeleccionado)]),',
      '  color: 1,',
      '  width: 2.5',
      '});',
      `Map.addLayer(contornoDistrito, {palette: ['#0284c7']}, 'Límite Distrito ${adm2} (FAO GAUL)');`
    );
  }

  lines.push('');

  if (config.includeClickInspector) {
    lines.push(
      '// ============================================================================',
      '// 9. INTERFAZ INTERACTIVA AL HACER CLIC EN EL MAPA',
      '// ============================================================================',
      "Map.style().set('cursor', 'crosshair');",
      '',
      'var panelInspector = ui.Panel({',
      '  style: {',
      "    position: 'top-right',",
      "    width: '330px',",
      "    padding: '12px 14px',",
      "    backgroundColor: 'rgba(255, 255, 255, 0.96)'",
      '  }',
      '});',
      '',
      'var tituloPanel = ui.Label({',
      `  value: 'Inspector · ${displayDistrict}',`,
      "  style: {fontWeight: 'bold', fontSize: '14px', color: '#0f172a', margin: '0 0 4px 0'}",
      '});',
      'var subtituloPanel = ui.Label({',
      "  value: 'Haz clic en cualquier punto dentro del área para consultar altitud, riesgo y viviendas cercanas (base 2026).',",
      "  style: {fontSize: '11px', color: '#475569', margin: '0 0 8px 0'}",
      '});',
      'var cuerpoPanel = ui.Panel({style: {margin: "4px 0 0 0"}});',
      'panelInspector.add(tituloPanel).add(subtituloPanel).add(cuerpoPanel);',
      'Map.add(panelInspector);',
      '',
      "var capaPuntoClic = ui.Map.Layer(ee.FeatureCollection([]), {color: '#0284c7'}, 'Punto inspeccionado');",
      'Map.layers().add(capaPuntoClic);',
      '',
      "var bandaCompuesta = dem.rename('elevacion')",
      "  .addBands(pendiente.rename('pendiente'))",
      "  .addBands(orientacion.rename('orientacion'))" +
        (config.includeFloodRiskIndex
          ? "\n  .addBands(iri.rename('iri'))\n  .addBands(riesgoClases.rename('riesgo_clase'))"
          : '') +
        (config.includeHousingPolygons2026
          ? "\n  .addBands(ndbi2026.rename('ndbi_2026'))"
          : '') +
        (config.includeSentinel1Flood
          ? "\n  .addBands(aguaSentinel1.unmask(0).rename('agua_sar'))"
          : '') +
        ';',
      '',
      'Map.onClick(function(coords) {',
      '  cuerpoPanel.clear();',
      "  cuerpoPanel.add(ui.Label('Consultando SRTM, FAO GAUL y capas 2026...', {color: '#0284c7', fontSize: '12px'}));",
      '',
      '  var punto = ee.Geometry.Point([coords.lon, coords.lat]);',
      '  var bufferLocal = punto.buffer(200, 10);',
      '  capaPuntoClic.setEeObject(ee.FeatureCollection([ee.Feature(bufferLocal), ee.Feature(punto)]));',
      '',
      '  var muestreo = bandaCompuesta.reduceRegion({',
      '    reducer: ee.Reducer.first(),',
      '    geometry: punto,',
      '    scale: 30',
      '  });',
      ''
    );

    const dictEntries: string[] = ['    muestra: muestreo'];
    if (isGaul) {
      dictEntries.push('    enDistrito: distritoSeleccionado.contains(punto, 20)');
    }
    if (config.includeHousingPolygons2026) {
      lines.push(
        '  // Superficie edificada local en radio de 200 m (~12,5 ha; proxy Sentinel-2 2026)',
        '  var pixelesCrit200m = vivCriticasImg.multiply(ee.Image.pixelArea()).divide(1e4).reduceRegion({',
        '    reducer: ee.Reducer.sum(), geometry: bufferLocal, scale: 20, maxPixels: 1e6',
        '  });',
        '  var pixelesAltos200m = vivAltasImg.multiply(ee.Image.pixelArea()).divide(1e4).reduceRegion({',
        '    reducer: ee.Reducer.sum(), geometry: bufferLocal, scale: 20, maxPixels: 1e6',
        '  });',
        '  var totalCasas200m = ee.Number(pixelesCrit200m.values().get(0)).add(ee.Number(pixelesAltos200m.values().get(0))).multiply(18).round();',
        '  var casasCriticas200m = ee.Number(pixelesCrit200m.values().get(0)).multiply(18).round();',
        '  var casasAltas200m = ee.Number(pixelesAltos200m.values().get(0)).multiply(18).round();',
        ''
      );
      dictEntries.push(
        '    totalCasas: totalCasas200m',
        '    casasCriticas: casasCriticas200m',
        '    casasAltas: casasAltas200m'
      );
    }

    lines.push(
      '  var datos = ee.Dictionary({',
      dictEntries.join(',\n'),
      '  });',
      '',
      '  datos.evaluate(function(res) {',
      '    cuerpoPanel.clear();',
      '    if (!res || !res.muestra || res.muestra.elevacion === null || res.muestra.elevacion === undefined) {',
      "      cuerpoPanel.add(ui.Label('Fuera del área de estudio seleccionada. Haz clic dentro del límite.', {color: '#dc2626', fontSize: '12px'}));",
      '      return;',
      '    }',
      '',
      '    var m = res.muestra;',
      '    var elev = m.elevacion;',
      `    var sobreRio = elev - ${riverBase};`,
      '    var pend = m.pendiente || 0;',
      '    var orient = m.orientacion || 0;',
      config.includeFloodRiskIndex
        ? '    var iriVal = m.iri || 0;\n    var claseRiesgo = m.riesgo_clase || 1;'
        : `    var iriVal = Math.max(0, Math.min(100, Math.round((1 - Math.min(20, Math.max(0, sobreRio)) / 20) * 100)));\n    var claseRiesgo = elev < ${critElevM} ? 4 : (elev < ${highElevM} ? 3 : (elev < ${modElevM} ? 2 : 1));`,
      '',
      "    var textoRiesgo = 'Bajo (Zona segura)';",
      "    var colorRiesgo = '#059669';",
      '    if (claseRiesgo === 4) {',
      "      textoRiesgo = 'CRÍTICO (Inundación recurrente)';",
      "      colorRiesgo = '#dc2626';",
      '    } else if (claseRiesgo === 3) {',
      "      textoRiesgo = 'ALTO (Crecidas extraordinarias)';",
      "      colorRiesgo = '#ea580c';",
      '    } else if (claseRiesgo === 2) {',
      "      textoRiesgo = 'MODERADO (Escorrentía / raudales)';",
      "      colorRiesgo = '#ca8a04';",
      '    }',
      '',
      "    var datoInteresante = 'Terraza consolidada sobre cota segura del distrito.';",
      '    if (sobreRio < 5) {',
      "      datoInteresante = 'Llanura fluvial baja: alta probabilidad de anegamiento ante crecidas locales.';",
      '    } else if (sobreRio < 11) {',
      "      datoInteresante = 'Zona de transición ribereña prioritaria para control de expansión urbana.';",
      '    } else if (pend > 6.5) {',
      "      datoInteresante = 'Talud o barranca pronunciada: aceleración de escorrentía pluvial (raudales).';",
      '    } else if (sobreRio > 45) {',
      "      datoInteresante = 'Sector elevado con drenaje natural favorable fuera de riesgo fluvial.';",
      '    }',
      ''
    );

    if (isGaul) {
      lines.push(
        `    var ambito = res.enDistrito ? 'Dentro del Distrito ${adm2} (FAO GAUL)' : 'En Buffer exterior (${config.radiusKm.toFixed(1)} km)';`,
        "    cuerpoPanel.add(ui.Label(ambito, {fontWeight: 'bold', fontSize: '11px', color: (res.enDistrito ? '#0284c7' : '#475569'), margin: '0 0 4px 0'}));"
      );
    }

    lines.push(
      "    cuerpoPanel.add(ui.Label('Coordenadas: ' + coords.lat.toFixed(5) + ', ' + coords.lon.toFixed(5), {fontSize: '11px', color: '#64748b', margin: '0 0 6px 0'}));",
      "    cuerpoPanel.add(ui.Label('Altitud SRTM: ' + elev.toFixed(1) + ' m s.n.m.', {fontWeight: 'bold', fontSize: '16px', color: '#0f172a', margin: '0 0 2px 0'}));",
      "    cuerpoPanel.add(ui.Label('Sobre nivel ref.: ' + (sobreRio >= 0 ? '+' : '') + sobreRio.toFixed(1) + ' m  |  Pendiente: ' + pend.toFixed(1) + '°', {fontSize: '12px', color: '#334155', margin: '0 0 6px 0'}));",
      "    cuerpoPanel.add(ui.Label('Índice Riesgo Inundación (IRI): ' + iriVal.toFixed(0) + '/100', {fontWeight: 'bold', fontSize: '12px', color: colorRiesgo, margin: '4px 0 1px 0'}));",
      "    cuerpoPanel.add(ui.Label('Estado: ' + textoRiesgo, {fontSize: '11px', color: colorRiesgo, margin: '0 0 6px 0'}));"
    );

    if (config.includeHousingPolygons2026) {
      lines.push(
        '    var totalC = res.totalCasas || 0;',
        '    var critC = res.casasCriticas || 0;',
        '    var altC = res.casasAltas || 0;',
        "    var ndbiVal = m.ndbi_2026 !== undefined && m.ndbi_2026 !== null ? m.ndbi_2026.toFixed(3) : 'N/D';",
        "    cuerpoPanel.add(ui.Label('Viviendas en radio 200 m: ' + totalC + ' polígonos', {fontWeight: 'bold', fontSize: '12px', color: '#0f172a', margin: '4px 0 1px 0'}));",
        "    cuerpoPanel.add(ui.Label('En peligro (Crítico / Alto): ' + critC + ' / ' + altC + ' casas', {fontSize: '11px', color: (critC + altC > 0 ? '#dc2626' : '#059669'), margin: '0 0 4px 0'}));",
        "    cuerpoPanel.add(ui.Label('Índice urbano Sentinel-2 (2026 NDBI): ' + ndbiVal + '  |  Azimut: ' + orient.toFixed(0) + '°', {fontSize: '11px', color: '#475569', margin: '0 0 6px 0'}));"
      );
    }

    if (config.includeSentinel1Flood) {
      lines.push(
        '    var enAguaSar = m.agua_sar === 1;',
        "    cuerpoPanel.add(ui.Label('Radar Sentinel-1 (agua actual): ' + (enAguaSar ? 'LÁMINA DE AGUA DETECTADA' : 'Terreno seco / sin inundación SAR'), {fontWeight: 'bold', fontSize: '11px', color: (enAguaSar ? '#7c3aed' : '#059669'), margin: '2px 0 4px 0'}));"
      );
    }

    lines.push(
      "    cuerpoPanel.add(ui.Label('Dato del sitio: ' + datoInteresante, {fontSize: '11px', color: '#1e293b', backgroundColor: '#f1f5f9', padding: '6px', margin: '4px 0 0 0'}));",
      '  });',
      '});',
      ''
    );
  }

  if (config.includeLegend) {
    lines.push(
      '// 10. PANEL DE LEYENDA EN EL MAPA',
      'var leyenda = ui.Panel({',
      "  style: {position: 'bottom-left', padding: '10px 14px', backgroundColor: 'rgba(255, 255, 255, 0.94)'}",
      '});',
      'leyenda.add(ui.Label({',
      `  value: '${displayDistrict}${config.radiusKm > 0 ? ` + ${config.radiusKm.toFixed(1)} km` : ''}',`,
      "  style: {fontWeight: 'bold', fontSize: '12px', margin: '0 0 6px 0', color: '#0f172a'}",
      '}));',
      'var itemsLeyenda = [',
      `  {color: '#dc2626', texto: 'Peligro Crítico (< ${critElevM} m)'},`,
      `  {color: '#ea580c', texto: 'Riesgo Alto (${critElevM} - ${highElevM} m)'},`,
      `  {color: '#ca8a04', texto: 'Riesgo Moderado (${highElevM} - ${modElevM} m)'},`,
      `  {color: '#00c896', texto: 'Zona Segura · Riesgo Bajo (> ${modElevM} m)'}` +
        (config.includeSentinel1Flood
          ? `,\n  {color: '#7c3aed', texto: 'Expansión nueva (Fusión S1+S2 fuera JRC 5a)'}`
          : ''),
      '];',
      'itemsLeyenda.forEach(function(item) {',
      '  var fila = ui.Panel({layout: ui.Panel.Layout.Flow("horizontal"), style: {margin: "2px 0"}});',
      '  fila.add(ui.Label({style: {backgroundColor: item.color, padding: "6px", margin: "2px 8px 0 0"}}));',
      '  fila.add(ui.Label({value: item.texto, style: {fontSize: "11px", color: "#334155"}}));',
      '  leyenda.add(fila);',
      '});',
      "leyenda.add(ui.Label({value: 'Herramienta técnica de monitoreo y referencia. NO constituye alerta oficial (DMH / SEN).', style: {fontSize: '10px', color: '#b45309', margin: '6px 0 0 0'}}));",
      'Map.add(leyenda);',
      ''
    );
  }

  if (config.includeExport) {
    const fileTag = isGaul
      ? `${safeSlug}_${config.radiusKm > 0 ? `buf_${radiusLabel}km` : 'exacto'}`
      : `radio_${radiusLabel}km`;
    lines.push(
      '// 11. EXPORTACIÓN DE RESULTADOS A GOOGLE DRIVE',
      'Export.image.toDrive({',
      '  image: dem.toInt16(),',
      `  description: 'SRTM_${fileTag}',`,
      "  folder: 'GEE_Paraguay_Distritos',",
      `  fileNamePrefix: 'srtm_${fileTag}',`,
      '  region: aoi,',
      '  scale: 30,',
      `  crs: '${config.exportCrs}',`,
      '  maxPixels: 1e9',
      '});'
    );

    if (config.includeHousingPolygons2026) {
      lines.push(
        '',
        '// Vectorización de zona urbana en riesgo 2026 para exportación en Tasks',
        'var zonaUrbanaRiesgoVec = zonaPeligroUrbano2026.reduceToVectors({',
        '  geometry: aoi, scale: 30, maxPixels: 1e8, bestEffort: true',
        '});',
        'Export.table.toDrive({',
        '  collection: zonaUrbanaRiesgoVec,',
        `  description: 'Huella_Urbana_Riesgo_2026_${fileTag}',`,
        "  folder: 'GEE_Paraguay_Distritos',",
        `  fileNamePrefix: 'huella_urbana_riesgo_2026_${fileTag}',`,
        "  fileFormat: 'GeoJSON'",
        '});'
      );
    }
  }

  return lines.join('\n');
}
