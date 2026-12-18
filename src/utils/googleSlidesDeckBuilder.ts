import type {ParaguayDistrict} from '../data/paraguayDistricts';
import type {LiveHydroSummary} from '../components/HydrologyLivePanel';
import type {LiveMapSummary} from '../components/AsuncionTopoCanvas';
import type {GeeScriptConfig} from './geeScriptGenerator';
import type {IneDistrictCensusStats} from './ineCensusClient';
import type {SatelliteTelemetrySnapshot} from './executiveReportExporter';
import type {EvaluatedShelter} from './shelterExcelParser';

export interface HybridDeckContext {
  title: string;
  includeLiveTelemetry: boolean;
  config: GeeScriptConfig;
  district: ParaguayDistrict;
  activeDistrictName: string;
  totalAreaKm2: number;
  liveHydro: LiveHydroSummary;
  liveMap?: LiveMapSummary;
  ineStats?: IneDistrictCensusStats | null;
  satelliteTelemetry?: SatelliteTelemetrySnapshot | null;
  shelters: EvaluatedShelter[];
}

export interface DriveSlideFile {
  id: string;
  name: string;
  modifiedTime?: string;
  webViewLink?: string;
}

export interface CreatedPresentationResult {
  presentationId: string;
  title: string;
  url: string;
  slideCount: number;
}

export class WorkspaceUnauthorizedError extends Error {
  constructor(message = 'La sesión de Google Workspace expiró o fue revocada.') {
    super(message);
    this.name = 'WorkspaceUnauthorizedError';
  }
}

interface RgbColor {
  red: number;
  green: number;
  blue: number;
}

const COLORS = {
  navy: {red: 15 / 255, green: 23 / 255, blue: 42 / 255}, // #0F172A
  slateDark: {red: 30 / 255, green: 41 / 255, blue: 59 / 255}, // #1E293B
  slateLight: {red: 248 / 255, green: 250 / 255, blue: 252 / 255}, // #F8FAFC
  cardBg: {red: 255 / 255, green: 255 / 255, blue: 255 / 255}, // #FFFFFF
  cardSoftBlue: {red: 240 / 255, green: 249 / 255, blue: 255 / 255}, // #F0F9FF
  cardSoftSlate: {red: 241 / 255, green: 245 / 255, blue: 249 / 255}, // #F1F5F9
  borderSlate: {red: 203 / 255, green: 213 / 255, blue: 225 / 255}, // #CBD5E1
  sky: {red: 2 / 255, green: 132 / 255, blue: 199 / 255}, // #0284C7
  skyBright: {red: 56 / 255, green: 189 / 255, blue: 248 / 255}, // #38BDF8
  emerald: {red: 5 / 255, green: 150 / 255, blue: 105 / 255}, // #059669
  amber: {red: 217 / 255, green: 119 / 255, blue: 6 / 255}, // #D97706
  textDark: {red: 15 / 255, green: 23 / 255, blue: 42 / 255},
  textMuted: {red: 71 / 255, green: 85 / 255, blue: 105 / 255},
  textLight: {red: 241 / 255, green: 245 / 255, blue: 249 / 255},
  textSoftLight: {red: 148 / 255, green: 163 / 255, blue: 184 / 255},
};

export interface HybridSlideBlueprint {
  number: number;
  tag: string;
  title: string;
  takeaway: string;
  layout: 'cover' | 'two-col' | 'three-col' | 'single';
  leftTitle?: string;
  leftBody: string;
  rightTitle?: string;
  rightBody?: string;
  thirdTitle?: string;
  thirdBody?: string;
  speakerNotes: string;
}

export function buildHybridSlidesContent(
  ctx: HybridDeckContext
): HybridSlideBlueprint[] {
  const {
    includeLiveTelemetry,
    config,
    district,
    activeDistrictName,
    totalAreaKm2,
    liveHydro,
    liveMap,
    ineStats,
    satelliteTelemetry,
    shelters,
  } = ctx;

  const dmhStationLabel = liveHydro.dmhStation ?? 'Asunción (DMH)';
  const dmhLevelText =
    liveHydro.dmhLevelM != null ? `${liveHydro.dmhLevelM.toFixed(2)} m` : 'Sin lectura';
  const dmhMsnmText =
    liveHydro.dmhEstimatedWaterMsnm != null
      ? `${liveHydro.dmhEstimatedWaterMsnm.toFixed(2)} m s.n.m.`
      : `${config.riverBaselineM.toFixed(2)} m s.n.m.`;

  const satNewTotal =
    liveMap?.satFloodedTotalKm2 != null
      ? `${liveMap.satFloodedTotalKm2.toFixed(2)} km²`
      : satelliteTelemetry?.newExpansionKm2 != null
        ? `${satelliteTelemetry.newExpansionKm2.toFixed(2)} km²`
        : 'En cálculo';

  const floodDist =
    liveMap != null ? `${liveMap.floodedDistrictKm2.toFixed(2)} km²` : 'N/D';
  const floodBuf =
    liveMap != null ? `${liveMap.floodedBuffer5kmKm2.toFixed(2)} km²` : 'N/D';
  const floodTot =
    liveMap != null ? `${liveMap.floodedTotalKm2.toFixed(2)} km²` : 'N/D';

  const safeShelters = shelters.filter((s) => s.zoneStatus === 'segura').length;
  const riskShelters = shelters.filter(
    (s) => s.zoneStatus === 'riesgosa' || s.zoneStatus === 'critica'
  ).length;

  const liveSnapshotBlock = includeLiveTelemetry
    ? `\n• Lectura viva (${activeDistrictName}): estación ${dmhStationLabel} en ${dmhLevelText} (${dmhMsnmText}).\n• Superficie inundada conectada: ${floodDist} en distrito + ${floodBuf} en buffer 5 km (Total ${floodTot}).\n• Expansión satelital nueva detectada: ${satNewTotal}.`
    : '';

  return [
    {
      number: 1,
      tag: 'PRESENTACIÓN HÍBRIDA · EJECUTIVA + TÉCNICA',
      title: 'Monitor Hídrico Paraguay',
      takeaway:
        'Inteligencia hidroespacial en tiempo real: de la altura del río al impacto real en hectáreas, viviendas, cruces viales y refugios.',
      layout: 'cover',
      leftBody: includeLiveTelemetry
        ? `Distrito activo: ${activeDistrictName} (${district.department})\nSistema hídrico: ${district.riverSystem}\nCota de referencia: ${config.riverBaselineM.toFixed(2)} m s.n.m. · Estación ${dmhStationLabel}: ${dmhLevelText}\nCobertura nacional: 30 distritos (17 departamentos + Capital) + cualquier punto del país.`
        : `Cobertura nacional: 30 distritos de Paraguay (Capital y 17 departamentos) + análisis puntual en todo el país.\nEnfoque híbrido: integra hidrometría nacional, modelado hidráulico BFS y teledetección multi-sensor.`,
      speakerNotes:
        'Presentación introductoria de Monitor Hídrico Paraguay. Explica cómo la plataforma transforma lecturas hidrométricas aisladas en mapas accionables de hectáreas, población, viviendas y refugios seguros.',
    },
    {
      number: 2,
      tag: 'VISIÓN Y PROPUESTA DE VALOR',
      title: 'Del dato aislado a la decisión territorial',
      takeaway:
        'Saber cuánto subió el río no alcanza: la respuesta ante emergencias exige ubicar barrios afectados, población y albergues seguros.',
      layout: 'two-col',
      leftTitle: 'Enfoque Ejecutivo (qué resuelve)',
      leftBody:
        '• Consolida en una sola consola 5 fuentes críticas: hidrometría, satélite, relieve, censo y refugios.\n• Separa el límite oficial del distrito frente a su entorno de 5 km, evitando inflar cifras municipales.\n• Permite sincronizar el nivel real del río con un clic y emitir reportes PDF/TXT al instante.',
      rightTitle: 'Enfoque Técnico (cómo lo logra)',
      rightBody:
        '• Servidor proxy con caché que consulta APIs oficiales y genera teselas raster al vuelo sin exponer claves.\n• Motor geoespacial en navegador que cruza DEM SRTM/Terrarium, Sentinel-1/2 y polígonos catastrales.\n• Cálculos zonales invariantes al zoom y desplazamiento del mapa.',
      speakerNotes:
        'Destacar que la arquitectura combina velocidad visual para autoridades con trazabilidad numérica auditable para equipos SIG e ingeniería.',
    },
    {
      number: 3,
      tag: 'ARQUITECTURA Y FUENTES OFICIALES',
      title: 'Ecosistema de datos verificados en tiempo real',
      takeaway:
        'Cada capa del monitor proviene de organismos técnicos nacionales e internacionales con actualización continua.',
      layout: 'three-col',
      leftTitle: 'Hidrología y Clima',
      leftBody:
        '• DMH / DINAC Paraguay: 31 estaciones hidrométricas en vivo, estaciones automáticas (EMA) y avisos vigentes.\n• Copernicus GloFAS (Open-Meteo): pronóstico de caudal fluvial (m³/s) a 14 días.\n• NASA POWER y Open-Meteo: lluvias acumuladas, horarias e historial.',
      rightTitle: 'Satélite y Relieve',
      rightBody:
        '• Copernicus Sentinel-2 L2A (óptico 10–20 m) y Sentinel-1 RTC (radar SAR) vía Planetary Computer STAC.\n• JRC Global Surface Water (1984–2021): máscara de agua permanente.\n• AWS Terrarium / NASA SRTM (~30 m/px) para elevación y pendiente.',
      thirdTitle: 'Territorio y Sociedad',
      thirdBody:
        '• INE / DGEEC Paraguay: límites distritales oficiales (ADM2 vía geoBoundaries) y datos censales.\n• Humanitarian Data Exchange (HOT OSM · hotosm_pry_buildings 2026-12-02): huellas edilicias vía PMTiles.\n• OpenStreetMap (Overpass) para cauces/cruces y Google Sheets/Excel para refugios.',
      speakerNotes:
        'Enfatizar que no se usan datos simulados de relleno: cada estación DMH, escena satelital y límite censal se obtiene de fuentes públicas verificables.',
    },
    {
      number: 4,
      tag: 'ALCANCE TERRITORIAL',
      title: 'Límites oficiales y métricas invariantes al zoom',
      takeaway:
        'Las cifras de área inundada se calculan sobre la jurisdicción fija del distrito y su buffer de 5 km, sin cambiar al mover el mapa.',
      layout: 'two-col',
      leftTitle: 'Jurisdicción y Control Espacial',
      leftBody:
        `• Dos modos de análisis: Distrito oficial (ADM2 + buffer 0 a 5 km) y Punto + Radio (1 a 10 km).\n• Desglose obligatorio en 3 indicadores: Dentro del distrito, Buffer externo (5 km) y Total analizado.\n• Evita mezclar bañados de jurisdicciones vecinas dentro de la cifra oficial del municipio.`,
      rightTitle: 'Referencia Geodésica Actual',
      rightBody:
        `• Ámbito seleccionado: ${activeDistrictName} (${district.department}).\n• Superficie estimada AOI: ~${totalAreaKm2.toFixed(0)} km² (rango altitudinal ${district.minElevM}–${district.maxElevM} m).${liveSnapshotBlock}`,
      speakerNotes:
        'Explicar por qué las métricas no varían cuando el operador hace zoom en un barrio específico: la grilla zonal se evalúa siempre sobre el polígono completo.',
    },
    {
      number: 5,
      tag: 'MODELO HIDRÁULICO TOPOGRÁFICO',
      title: 'Calibración vertical y propagación conectada (BFS)',
      takeaway:
        'Convierte lecturas de regla en cota real sobre el nivel del mar y distingue crecida fluvial conectada de baches aislados.',
      layout: 'two-col',
      leftTitle: 'Cero Hidrométrico y Elevación DEM',
      leftBody:
        '• Fórmula altimétrica: Cota agua = Cero hidrométrico + Nivel leído.\n• En Asunción utiliza el cero oficial verificado CEMIT/UNA (54,1073 m s.n.m.).\n• Decodificación de teselas AWS Terrarium/SRTM:\n  Elevación (m) = (R × 256 + G + B/256) − 32768.',
      rightTitle: 'BFS 8-Conectado e Índice IRI (0–100)',
      rightBody:
        '• Siembra el cauce normal (<= base + 1,5 m) y propaga el agua solo hacia celdas conectadas <= cota objetivo.\n• Separa inundación fluvial directa de depresiones pluviales aisladas.\n• IRI (0–100): altura relativa (62 %), pendiente (23 %) y cercanía crítica (15 %), más perfil transversal Oeste–Este.',
      speakerNotes:
        'Resaltar la importancia de la conectividad hidráulica BFS y del cero oficial CEMIT/UNA para que la lámina modelada respete barreras topográficas reales.',
    },
    {
      number: 6,
      tag: 'TELEDETECCIÓN MULTI-SENSOR',
      title: 'Fusión satelital: ver incluso bajo nubes',
      takeaway:
        'Combina alta resolución óptica de Sentinel-2 con penetración radar de Sentinel-1 para mantener vigilancia continua.',
      layout: 'two-col',
      leftTitle: 'Sentinel-2 L2A (Óptico, 10–20 m)',
      leftBody:
        '• Tres índices seleccionables: MNDWI (urbano/agua turbia), AWEIsh (corrige offset -1000 DN y reduce sombras) y NDWI.\n• Máscara de calidad QA SCL para excluir nubes, cirros y sombras.\n• Relleno automático con la escena despejada previa en sectores cubiertos.',
      rightTitle: 'Sentinel-1 RTC (Radar SAR) y Fusión',
      rightBody:
        '• Opera de día, de noche y a través de nubes densas.\n• Tres métodos SAR: VV/VH (dB), SDWI log [−(ln(10·VV·VH)+8)] y VV Otsu adaptativo (-19,5 a -13,5 dB).\n• El modo Fusión prioriza observación óptica limpia y respalda con radar donde hay nubosidad.',
      speakerNotes:
        'Explicar que en Paraguay muchas crecidas ocurren bajo temporales nubosos; el respaldo Sentinel-1 garantiza continuidad de monitoreo.',
    },
    {
      number: 7,
      tag: 'PRECISIÓN SATELITAL',
      title: 'Cómo se aísla la "crecida nueva" sin falsos positivos',
      takeaway:
        'Un algoritmo en 4 etapas filtra el cauce permanente y el ruido urbano para medir únicamente tierra seca recién inundada.',
      layout: 'two-col',
      leftTitle: 'Pipeline de Filtrado Secuencial',
      leftBody:
        '1. Diferencia temporal: compara la escena actual contra línea base pre-crecida (~30 días atrás).\n2. Máscara JRC GSW (1984–2021): resta agua histórica permanente (ocurrencia >= 80 %).\n3. Coherencia 3×3: exige >= 1 vecino con agua en óptico (>= 3 en radar) para limpiar píxeles aislados sin borrar calles inundadas.\n4. Filtro SRTM: descarta pendientes > 8° y cotas fuera de crecida.',
      rightTitle: 'Calibración y Lectura de Umbrales',
      rightBody:
        `• Corrección radiométrica Sentinel-2 PB04+ (-1000 DN) en MNDWI, NDWI y AWEIsh con umbral estándar 0,00 (-0,06 para borde/agua turbia).\n• Incluye modo "Agua Directa (sin JRC)" para validación en campo sin descontar línea base ni cauce histórico.\n• Cobertura comparable y alertas automáticas si las nubes superan el límite seguro.${
          satelliteTelemetry?.currentDate
            ? `\n• Última escena S2: ${satelliteTelemetry.currentDate} (${satelliteTelemetry.currentCloudPct ?? 'S/D'} % nubes).`
            : ''
        }`,
      speakerNotes:
        'Aclarar la diferencia entre agua total de una escena y agua nueva de crecida: descontar JRC y la línea base evita sobreestimar inundaciones con el cauce normal del río.',
    },
    {
      number: 8,
      tag: 'RIESGO PLUVIAL Y VIALIDAD',
      title: 'Lluvias DMH, raudales y cruces de cauces urbanos',
      takeaway:
        'Monitorea en paralelo la lluvia intensa y los puentes o confluencias vulnerables a desbordes rápidos.',
      layout: 'two-col',
      leftTitle: 'Vigilancia Meteorológica Integrada',
      leftBody:
        '• Estaciones automáticas EMA de la DMH con precipitación observada y estado de transmisión.\n• Avisos y alertas meteorológicas vigentes de meteorologia.gov.py.\n• Pronóstico horario a 48–72 h (Open-Meteo) e historial diario de lluvia (NASA POWER).',
      rightTitle: 'Red Hidrográfica y Puntos Críticos',
      rightBody:
        '• Extracción automática vía OpenStreetMap Overpass de ríos, arroyos y riachuelos del distrito.\n• Identificación de puentes viales, alcantarillas y confluencias de arroyos.\n• Evaluación topográfica de cada cruce (cota SRTM y pendiente local) para detectar riesgos de raudales.',
      speakerNotes:
        'Mostrar que además de crecidas lentas de grandes ríos, la app atiende inundaciones urbanas súbitas por lluvias intensas sobre arroyos.',
    },
    {
      number: 9,
      tag: 'IMPACTO SOCIAL Y OPERACIÓN',
      title: 'Viviendas expuestas, censo INE y refugios seguros',
      takeaway:
        'Traduce las capas físicas en estimación de población afectada y verificación de seguridad altitudinal de albergues.',
      layout: 'two-col',
      leftTitle: 'Viviendas y Demografía (INE 2022)',
      leftBody:
        `• Evalúa huellas edilicias HDX (hotosm_pry_buildings 2026-12-02 vía PMTiles) e importación local (.shp, .geojson, .csv).\n• Cruza edificios en riesgo Crítico/Alto con tasas del Censo INE/DGEEC para estimar población expuesta.${
          ineStats
            ? `\n• Censo ${activeDistrictName}: ${ineStats.populationTotal.toLocaleString('es-PY')} hab. (${ineStats.totalDwellings.toLocaleString('es-PY')} viviendas).`
            : ''
        }${
          liveMap
            ? `\n• Muestreo actual: ${liveMap.buildingsAtRiskCount.toLocaleString('es-PY')} edificios en riesgo (~${liveMap.estimatedPopAtRiskTotal.toLocaleString('es-PY')} personas).`
            : ''
        }`,
      rightTitle: 'Gestión Operativa de Refugios',
      rightBody:
        `• Sincronización directa con Google Sheets o carga de Excel (.xlsx), con geocodificación automática de ubicaciones.\n• Clasifica cada albergue frente a la cota del río: Zona Segura, Riesgosa o Crítica.\n• Refugios cargados actualmente: ${shelters.length} (${safeShelters} seguros · ${riskShelters} en riesgo/crítico).`,
      speakerNotes:
        'Este módulo es clave para municipalidades y equipos de respuesta: evita instalar o mantener albergues en cotas que quedarán aisladas o inundadas.',
    },
    {
      number: 10,
      tag: 'ENTREGABLES Y ALCANCE TÉCNICO',
      title: 'Exportación ejecutiva, reproducibilidad y límites',
      takeaway:
        'Lista para reportar a autoridades, auditar en Google Earth Engine y operar con transparencia metodológica.',
      layout: 'two-col',
      leftTitle: 'Salidas y Reproducibilidad',
      leftBody:
        '• Reportes ejecutivos instantáneos en PDF y TXT con telemetría completa, áreas y demografía.\n• Exportación de metadatos satelitales (CSV) y creación de presentaciones en Google Slides.\n• Generador dinámico de código Google Earth Engine (JavaScript) exportable en UTM 21S (EPSG:32721) o EPSG:4326.',
      rightTitle: 'Límites Técnicos y Uso Responsable',
      rightBody:
        '• El DEM SRTM (~30 m, año 2000) no incorpora muros de defensa o rellenos recientes ni batimetría.\n• En barrios densos, el satélite (10–30 m) puede subestimar agua somera bajo techos (se complementa con BFS).\n• Herramienta técnica de apoyo: no reemplaza alertas oficiales de DMH / DINAC o SEN.',
      speakerNotes:
        'Cerrar reforzando la transparencia científica: se declaran explícitamente las limitaciones del SRTM y la complementariedad entre satélite y modelo hidráulico.',
    },
  ];
}

function getSlidesApiHeaders(accessToken: string): HeadersInit {
  return {
    Authorization: `Bearer ${accessToken}`,
    'Content-Type': 'application/json',
  };
}

async function handleGoogleResponse<T>(resp: Response): Promise<T> {
  if (resp.status === 401) {
    throw new WorkspaceUnauthorizedError();
  }
  if (!resp.ok) {
    let detail = `HTTP ${resp.status}`;
    try {
      const errJson = (await resp.json()) as {error?: {message?: string}};
      if (errJson?.error?.message) {
        detail = errJson.error.message;
      }
    } catch {
      // keep HTTP code fallback
    }
    throw new Error(`Error de Google Workspace: ${detail}`);
  }
  return (await resp.json()) as T;
}

function pushTextBoxRequests(
  requests: Record<string, unknown>[],
  opts: {
    id: string;
    pageId: string;
    x: number;
    y: number;
    w: number;
    h: number;
    text: string;
    fontSize: number;
    color: RgbColor;
    bold?: boolean;
    bgColor?: RgbColor;
    borderColor?: RgbColor;
    lineSpacing?: number;
    fontFamily?: string;
    pad?: boolean;
  }
) {
  requests.push({
    createShape: {
      objectId: opts.id,
      shapeType: opts.bgColor ? 'ROUND_RECTANGLE' : 'TEXT_BOX',
      elementProperties: {
        pageObjectId: opts.pageId,
        size: {
          width: {magnitude: opts.w, unit: 'PT'},
          height: {magnitude: opts.h, unit: 'PT'},
        },
        transform: {
          scaleX: 1,
          scaleY: 1,
          translateX: opts.x,
          translateY: opts.y,
          unit: 'PT',
        },
      },
    },
  });

  if (opts.bgColor) {
    requests.push({
      updateShapeProperties: {
        objectId: opts.id,
        shapeProperties: {
          shapeBackgroundFill: {
            solidFill: {
              color: {rgbColor: opts.bgColor},
              alpha: 1,
            },
          },
          outline: opts.borderColor
            ? {
                outlineFill: {
                  solidFill: {
                    color: {rgbColor: opts.borderColor},
                    alpha: 1,
                  },
                },
                weight: {magnitude: 0.75, unit: 'PT'},
              }
            : {
                propertyState: 'NOT_RENDERED',
              },
        },
        fields: opts.borderColor
          ? 'shapeBackgroundFill.solidFill.color,outline.outlineFill.solidFill.color,outline.weight'
          : 'shapeBackgroundFill.solidFill.color,outline.propertyState',
      },
    });
  } else {
    requests.push({
      updateShapeProperties: {
        objectId: opts.id,
        shapeProperties: {
          shapeBackgroundFill: {
            propertyState: 'NOT_RENDERED',
          },
          outline: {
            propertyState: 'NOT_RENDERED',
          },
        },
        fields:
          'shapeBackgroundFill.propertyState,outline.propertyState',
      },
    });
  }

  requests.push({
    insertText: {
      objectId: opts.id,
      insertionIndex: 0,
      text: opts.text,
    },
  });

  requests.push({
    updateTextStyle: {
      objectId: opts.id,
      style: {
        foregroundColor: {
          opaqueColor: {rgbColor: opts.color},
        },
        fontSize: {magnitude: opts.fontSize, unit: 'PT'},
        bold: Boolean(opts.bold),
        fontFamily: opts.fontFamily ?? 'Roboto',
      },
      textRange: {type: 'ALL'},
      fields: 'foregroundColor,fontSize,bold,fontFamily',
    },
  });

  requests.push({
    updateParagraphStyle: {
      objectId: opts.id,
      style: {
        lineSpacing: opts.lineSpacing ?? 118,
        spaceBelow: {magnitude: 3, unit: 'PT'},
      },
      textRange: {type: 'ALL'},
      fields: 'lineSpacing,spaceBelow',
    },
  });
}

export async function createHybridGoogleSlidesDeck(
  accessToken: string,
  ctx: HybridDeckContext
): Promise<CreatedPresentationResult> {
  const slides = buildHybridSlidesContent(ctx);
  const deckTitle =
    ctx.title.trim() ||
    `Monitor Hídrico Paraguay — ${ctx.activeDistrictName} (Presentación Híbrida)`;

  const created = await handleGoogleResponse<{
    presentationId: string;
    slides?: Array<{objectId: string}>;
  }>(
    await fetch('https://slides.googleapis.com/v1/presentations', {
      method: 'POST',
      headers: getSlidesApiHeaders(accessToken),
      body: JSON.stringify({title: deckTitle}),
    })
  );

  const presentationId = created.presentationId;
  const initialBlankId = created.slides?.[0]?.objectId;

  const requests: Record<string, unknown>[] = [];
  const slideObjectIds: string[] = [];

  for (const s of slides) {
    const slideId = `mh_slide_${s.number}_${Date.now().toString(36)}`;
    slideObjectIds.push(slideId);

    requests.push({
      createSlide: {
        objectId: slideId,
        slideLayoutReference: {predefinedLayout: 'BLANK'},
      },
    });

    const isCover = s.layout === 'cover';
    requests.push({
      updatePageProperties: {
        objectId: slideId,
        pageProperties: {
          pageBackgroundFill: {
            solidFill: {
              color: {
                rgbColor: isCover ? COLORS.navy : COLORS.slateLight,
              },
            },
          },
        },
        fields: 'pageBackgroundFill.solidFill.color',
      },
    });

    // Top accent bar on every slide
    const barId = `${slideId}_bar`;
    requests.push({
      createShape: {
        objectId: barId,
        shapeType: 'RECTANGLE',
        elementProperties: {
          pageObjectId: slideId,
          size: {
            width: {magnitude: 720, unit: 'PT'},
            height: {magnitude: isCover ? 8 : 5, unit: 'PT'},
          },
          transform: {
            scaleX: 1,
            scaleY: 1,
            translateX: 0,
            translateY: 0,
            unit: 'PT',
          },
        },
      },
    });
    requests.push({
      updateShapeProperties: {
        objectId: barId,
        shapeProperties: {
          shapeBackgroundFill: {
            solidFill: {
              color: {rgbColor: COLORS.sky},
              alpha: 1,
            },
          },
          outline: {propertyState: 'NOT_RENDERED'},
        },
        fields: 'shapeBackgroundFill.solidFill.color,outline.propertyState',
      },
    });

    if (isCover) {
      pushTextBoxRequests(requests, {
        id: `${slideId}_tag`,
        pageId: slideId,
        x: 42,
        y: 44,
        w: 636,
        h: 22,
        text: s.tag,
        fontSize: 10,
        bold: true,
        color: COLORS.skyBright,
      });

      pushTextBoxRequests(requests, {
        id: `${slideId}_title`,
        pageId: slideId,
        x: 42,
        y: 72,
        w: 636,
        h: 58,
        text: s.title,
        fontSize: 34,
        bold: true,
        color: COLORS.textLight,
      });

      pushTextBoxRequests(requests, {
        id: `${slideId}_takeaway`,
        pageId: slideId,
        x: 42,
        y: 132,
        w: 636,
        h: 54,
        text: s.takeaway,
        fontSize: 14,
        color: COLORS.textSoftLight,
        lineSpacing: 125,
      });

      pushTextBoxRequests(requests, {
        id: `${slideId}_meta`,
        pageId: slideId,
        x: 42,
        y: 214,
        w: 636,
        h: 136,
        text: s.leftBody,
        fontSize: 12,
        color: COLORS.textLight,
        bgColor: COLORS.slateDark,
        borderColor: COLORS.sky,
        lineSpacing: 135,
      });

      pushTextBoxRequests(requests, {
        id: `${slideId}_footer`,
        pageId: slideId,
        x: 42,
        y: 368,
        w: 636,
        h: 22,
        text: `Monitor Hídrico Paraguay · Presentación Híbrida (Ejecutiva + Técnica) · ${new Date().toLocaleDateString('es-PY')}`,
        fontSize: 9.5,
        color: COLORS.textSoftLight,
      });
      continue;
    }

    // Header tag + slide number
    pushTextBoxRequests(requests, {
      id: `${slideId}_tag`,
      pageId: slideId,
      x: 34,
      y: 18,
      w: 540,
      h: 18,
      text: s.tag,
      fontSize: 9.5,
      bold: true,
      color: COLORS.sky,
    });

    pushTextBoxRequests(requests, {
      id: `${slideId}_num`,
      pageId: slideId,
      x: 616,
      y: 18,
      w: 70,
      h: 18,
      text: `${s.number} / ${slides.length}`,
      fontSize: 9.5,
      bold: true,
      color: COLORS.textMuted,
    });

    pushTextBoxRequests(requests, {
      id: `${slideId}_title`,
      pageId: slideId,
      x: 34,
      y: 36,
      w: 652,
      h: 34,
      text: s.title,
      fontSize: 21,
      bold: true,
      color: COLORS.textDark,
    });

    pushTextBoxRequests(requests, {
      id: `${slideId}_takeaway`,
      pageId: slideId,
      x: 34,
      y: 72,
      w: 652,
      h: 38,
      text: s.takeaway,
      fontSize: 10.5,
      bold: true,
      color: COLORS.navy,
      bgColor: COLORS.cardSoftBlue,
      borderColor: COLORS.sky,
      lineSpacing: 118,
    });

    if (s.layout === 'three-col') {
      const colW = 208;
      const gap = 14;
      const cols = [
        {title: s.leftTitle ?? '', body: s.leftBody},
        {title: s.rightTitle ?? '', body: s.rightBody ?? ''},
        {title: s.thirdTitle ?? '', body: s.thirdBody ?? ''},
      ];
      cols.forEach((col, idx) => {
        const xPos = 34 + idx * (colW + gap);
        pushTextBoxRequests(requests, {
          id: `${slideId}_col_${idx}`,
          pageId: slideId,
          x: xPos,
          y: 122,
          w: colW,
          h: 252,
          text: `${col.title}\n\n${col.body}`,
          fontSize: 9.8,
          color: COLORS.textDark,
          bgColor: COLORS.cardBg,
          borderColor: COLORS.borderSlate,
          lineSpacing: 122,
        });
      });
    } else {
      // two-col balanced layout
      const colW = 318;
      pushTextBoxRequests(requests, {
        id: `${slideId}_left`,
        pageId: slideId,
        x: 34,
        y: 122,
        w: colW,
        h: 252,
        text: `${s.leftTitle ?? ''}\n\n${s.leftBody}`,
        fontSize: 10.2,
        color: COLORS.textDark,
        bgColor: COLORS.cardBg,
        borderColor: COLORS.borderSlate,
        lineSpacing: 124,
      });

      pushTextBoxRequests(requests, {
        id: `${slideId}_right`,
        pageId: slideId,
        x: 368,
        y: 122,
        w: colW,
        h: 252,
        text: `${s.rightTitle ?? ''}\n\n${s.rightBody ?? ''}`,
        fontSize: 10.2,
        color: COLORS.textDark,
        bgColor: COLORS.cardSoftSlate,
        borderColor: COLORS.borderSlate,
        lineSpacing: 124,
      });
    }

    pushTextBoxRequests(requests, {
      id: `${slideId}_footer`,
      pageId: slideId,
      x: 34,
      y: 382,
      w: 652,
      h: 16,
      text: `Monitor Hídrico Paraguay · ${ctx.activeDistrictName} · Datos de referencia hidroespacial (no reemplaza avisos DMH/SEN)`,
      fontSize: 8,
      color: COLORS.textMuted,
    });
  }

  if (initialBlankId) {
    requests.push({
      deleteObject: {
        objectId: initialBlankId,
      },
    });
  }

  await handleGoogleResponse<unknown>(
    await fetch(
      `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(
        presentationId
      )}:batchUpdate`,
      {
        method: 'POST',
        headers: getSlidesApiHeaders(accessToken),
        body: JSON.stringify({requests}),
      }
    )
  );

  // Best-effort speaker notes insertion
  try {
    const meta = await handleGoogleResponse<{
      slides?: Array<{
        objectId: string;
        slideProperties?: {
          notesPage?: {
            notesProperties?: {
              speakerNotesObjectId?: string;
            };
          };
        };
      }>;
    }>(
      await fetch(
        `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(
          presentationId
        )}?fields=slides(objectId,slideProperties/notesPage/notesProperties/speakerNotesObjectId)`,
        {
          headers: {Authorization: `Bearer ${accessToken}`},
        }
      )
    );

    const notesRequests: Record<string, unknown>[] = [];
    for (const slideMeta of meta.slides ?? []) {
      const idx = slideObjectIds.indexOf(slideMeta.objectId);
      const speakerId =
        slideMeta.slideProperties?.notesPage?.notesProperties
          ?.speakerNotesObjectId;
      if (idx !== -1 && speakerId && slides[idx]?.speakerNotes) {
        notesRequests.push({
          insertText: {
            objectId: speakerId,
            insertionIndex: 0,
            text: slides[idx].speakerNotes,
          },
        });
      }
    }
    if (notesRequests.length > 0) {
      await fetch(
        `https://slides.googleapis.com/v1/presentations/${encodeURIComponent(
          presentationId
        )}:batchUpdate`,
        {
          method: 'POST',
          headers: getSlidesApiHeaders(accessToken),
          body: JSON.stringify({requests: notesRequests}),
        }
      );
    }
  } catch {
    // Speaker notes are optional; ignore non-critical errors
  }

  return {
    presentationId,
    title: deckTitle,
    url: `https://docs.google.com/presentation/d/${presentationId}/edit`,
    slideCount: slides.length,
  };
}

export async function listDrivePresentations(
  accessToken: string
): Promise<DriveSlideFile[]> {
  const q = encodeURIComponent(
    "mimeType='application/vnd.google-apps.presentation' and trashed=false"
  );
  const fields = encodeURIComponent('files(id,name,modifiedTime,webViewLink)');
  const data = await handleGoogleResponse<{files?: DriveSlideFile[]}>(
    await fetch(
      `https://www.googleapis.com/drive/v3/files?q=${q}&orderBy=modifiedTime desc&pageSize=8&fields=${fields}`,
      {
        headers: {Authorization: `Bearer ${accessToken}`},
      }
    )
  );
  return data.files ?? [];
}

export async function trashDriveFile(
  accessToken: string,
  fileId: string
): Promise<void> {
  await handleGoogleResponse<unknown>(
    await fetch(
      `https://www.googleapis.com/drive/v3/files/${encodeURIComponent(fileId)}`,
      {
        method: 'PATCH',
        headers: getSlidesApiHeaders(accessToken),
        body: JSON.stringify({trashed: true}),
      }
    )
  );
}

export async function exportSheltersToGoogleSheet(
  accessToken: string,
  districtName: string,
  riverBaselineM: number,
  shelters: EvaluatedShelter[]
): Promise<{spreadsheetId: string; url: string; title: string}> {
  const title = `Refugios Monitor Hídrico — ${districtName} (${new Date().toLocaleDateString('es-PY')})`;

  const created = await handleGoogleResponse<{
    spreadsheetId: string;
    spreadsheetUrl: string;
  }>(
    await fetch('https://sheets.googleapis.com/v4/spreadsheets', {
      method: 'POST',
      headers: getSlidesApiHeaders(accessToken),
      body: JSON.stringify({
        properties: {title},
        sheets: [{properties: {title: 'Refugios'}}],
      }),
    })
  );

  const rows = [
    [
      'Refugio',
      'Distrito',
      'Estado / Zona',
      'Elevación SRTM (m)',
      'Sobre río (m)',
      'Cota ref. (m)',
      'Capacidad (personas)',
      'Latitud',
      'Longitud',
    ],
    ...shelters.map((s) => [
      s.name,
      s.districtName || s.nearestDistrictName || districtName,
      s.zoneLabel,
      s.elevM !== null ? Number(s.elevM.toFixed(2)) : 'S/D',
      s.heightAboveRiverM !== null ? Number(s.heightAboveRiverM.toFixed(2)) : 'S/D',
      Number(riverBaselineM.toFixed(2)),
      s.capacityPeople ?? '',
      s.lat ?? '',
      s.lon ?? '',
    ]),
  ];

  await handleGoogleResponse<unknown>(
    await fetch(
      `https://sheets.googleapis.com/v4/spreadsheets/${encodeURIComponent(
        created.spreadsheetId
      )}/values/Refugios!A1:append?valueInputOption=USER_ENTERED`,
      {
        method: 'POST',
        headers: getSlidesApiHeaders(accessToken),
        body: JSON.stringify({values: rows}),
      }
    )
  );

  return {
    spreadsheetId: created.spreadsheetId,
    url: created.spreadsheetUrl,
    title,
  };
}
