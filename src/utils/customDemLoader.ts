/**
 * Lightweight client-side GeoTIFF DEM loader (no external dependencies).
 * Supports single-band EPSG:4326 elevation GeoTIFFs (Float32 / Int16 / UInt16),
 * uncompressed (compression=1) or Deflate (compression=8, via DecompressionStream),
 * both strip-based and tiled layouts (e.g., FABDEM 1.2 / LIDAR MOPC exports).
 */

export interface CustomDemRaster {
  fileName: string;
  width: number;
  height: number;
  west: number;
  south: number;
  east: number;
  north: number;
  pixelSizeLon: number;
  pixelSizeLat: number;
  minElevM: number;
  maxElevM: number;
  data: Float32Array; // row-major, row 0 = north
}

function readTagValues(
  view: DataView,
  little: boolean,
  type: number,
  count: number,
  valOffsetField: number
): number[] {
  const typeSize =
    type === 1 || type === 2 || type === 6 || type === 7
      ? 1
      : type === 3 || type === 8
        ? 2
        : type === 4 || type === 9 || type === 11
          ? 4
          : type === 12
            ? 8
            : 1;
  const byteLen = typeSize * count;
  const start = byteLen <= 4 ? valOffsetField : view.getUint32(valOffsetField, little);
  if (start < 0 || start + byteLen > view.byteLength) return [];

  const out: number[] = [];
  for (let i = 0; i < count; i++) {
    const pos = start + i * typeSize;
    switch (type) {
      case 1:
        out.push(view.getUint8(pos));
        break;
      case 3:
        out.push(view.getUint16(pos, little));
        break;
      case 4:
        out.push(view.getUint32(pos, little));
        break;
      case 8:
        out.push(view.getInt16(pos, little));
        break;
      case 9:
        out.push(view.getInt32(pos, little));
        break;
      case 11:
        out.push(view.getFloat32(pos, little));
        break;
      case 12:
        out.push(view.getFloat64(pos, little));
        break;
      default:
        out.push(view.getUint8(pos));
    }
  }
  return out;
}

function readAsciiTag(
  bytes: Uint8Array,
  view: DataView,
  little: boolean,
  count: number,
  valOffsetField: number
): string {
  const start = count <= 4 ? valOffsetField : view.getUint32(valOffsetField, little);
  if (start < 0 || start + count > bytes.byteLength) return '';
  let str = '';
  for (let i = 0; i < count; i++) {
    const c = bytes[start + i];
    if (c === 0) break;
    str += String.fromCharCode(c);
  }
  return str.trim();
}

async function inflateChunk(chunk: Uint8Array): Promise<Uint8Array> {
  if (typeof DecompressionStream === 'undefined') {
    throw new Error('Tu navegador no soporta descompresión Deflate nativa.');
  }
  const copy = new Uint8Array(chunk.byteLength);
  copy.set(chunk);
  const ds = new DecompressionStream('deflate');
  const writer = ds.writable.getWriter();
  const writePromise = writer.write(copy).then(() => writer.close());
  const reader = ds.readable.getReader();
  const parts: Uint8Array[] = [];
  let total = 0;
  while (true) {
    const {done, value} = await reader.read();
    if (done) break;
    if (value) {
      parts.push(value);
      total += value.byteLength;
    }
  }
  await writePromise;
  const out = new Uint8Array(total);
  let off = 0;
  for (const p of parts) {
    out.set(p, off);
    off += p.byteLength;
  }
  return out;
}

function unpredictHorizontal(
  buf: Uint8Array,
  rowWidth: number,
  rowCount: number,
  bytesPerSample: number,
  sampleFormat: number
): void {
  if (sampleFormat === 3) {
    // TIFF floating-point predictor (tag 317 = 3)
    const rowBytes = rowWidth * bytesPerSample;
    const temp = new Uint8Array(rowBytes);
    for (let r = 0; r < rowCount; r++) {
      const base = r * rowBytes;
      for (let i = 1; i < rowBytes; i++) {
        buf[base + i] = (buf[base + i] + buf[base + i - 1]) & 0xff;
      }
      // Byte-shuffle undo
      for (let p = 0; p < rowWidth; p++) {
        for (let b = 0; b < bytesPerSample; b++) {
          temp[p * bytesPerSample + b] =
            buf[base + (bytesPerSample - 1 - b) * rowWidth + p];
        }
      }
      buf.set(temp, base);
    }
  } else {
    // Standard horizontal differencing (tag 317 = 2)
    const rowBytes = rowWidth * bytesPerSample;
    for (let r = 0; r < rowCount; r++) {
      const base = r * rowBytes;
      for (let i = bytesPerSample; i < rowBytes; i++) {
        buf[base + i] = (buf[base + i] + buf[base + i - bytesPerSample]) & 0xff;
      }
    }
  }
}

function decodeSampleValue(
  view: DataView,
  byteOff: number,
  little: boolean,
  bitsPerSample: number,
  sampleFormat: number
): number {
  if (bitsPerSample === 32 && sampleFormat === 3) {
    return view.getFloat32(byteOff, little);
  }
  if (bitsPerSample === 64 && sampleFormat === 3) {
    return view.getFloat64(byteOff, little);
  }
  if (bitsPerSample === 16 && sampleFormat === 2) {
    return view.getInt16(byteOff, little);
  }
  if (bitsPerSample === 16) {
    return view.getUint16(byteOff, little);
  }
  if (bitsPerSample === 32 && sampleFormat === 2) {
    return view.getInt32(byteOff, little);
  }
  return view.getUint8(byteOff);
}

export async function parseCustomGeoTiffDem(file: File): Promise<CustomDemRaster> {
  if (file.size > 160 * 1024 * 1024) {
    throw new Error(
      'El GeoTIFF supera 160 MB. Recórtalo al distrito en QGIS (EPSG:4326) antes de cargarlo.'
    );
  }
  const ab = await file.arrayBuffer();
  const bytes = new Uint8Array(ab);
  const view = new DataView(ab);

  if (ab.byteLength < 16) {
    throw new Error('Archivo demasiado pequeño para ser un GeoTIFF válido.');
  }
  const b0 = bytes[0];
  const b1 = bytes[1];
  const little = b0 === 0x49 && b1 === 0x49;
  const big = b0 === 0x4d && b1 === 0x4d;
  if (!little && !big) {
    throw new Error('Encabezado TIFF no reconocido.');
  }
  const magic = view.getUint16(2, little);
  if (magic !== 42) {
    throw new Error(
      'Formato BigTIFF no soportado. Exporta el recorte como GeoTIFF estándar (EPSG:4326).'
    );
  }

  const ifdOff = view.getUint32(4, little);
  const numEntries = view.getUint16(ifdOff, little);

  let width = 0;
  let height = 0;
  let bitsPerSample = 32;
  let sampleFormat = 1; // 1=uint, 2=int, 3=float
  let compression = 1;
  let predictor = 1;
  let samplesPerPixel = 1;
  let rowsPerStrip = 0;
  let stripOffsets: number[] = [];
  let stripByteCounts: number[] = [];
  let tileWidth = 0;
  let tileHeight = 0;
  let tileOffsets: number[] = [];
  let tileByteCounts: number[] = [];
  let modelPixelScale: number[] = [];
  let modelTiepoint: number[] = [];
  let noDataValue: number | null = null;

  for (let i = 0; i < numEntries; i++) {
    const base = ifdOff + 2 + i * 12;
    if (base + 12 > ab.byteLength) break;
    const tag = view.getUint16(base, little);
    const type = view.getUint16(base + 2, little);
    const count = view.getUint32(base + 4, little);
    const valOff = base + 8;

    switch (tag) {
      case 256:
        width = readTagValues(view, little, type, 1, valOff)[0] ?? 0;
        break;
      case 257:
        height = readTagValues(view, little, type, 1, valOff)[0] ?? 0;
        break;
      case 258:
        bitsPerSample = readTagValues(view, little, type, 1, valOff)[0] ?? 32;
        break;
      case 259:
        compression = readTagValues(view, little, type, 1, valOff)[0] ?? 1;
        break;
      case 273:
        stripOffsets = readTagValues(view, little, type, count, valOff);
        break;
      case 277:
        samplesPerPixel = readTagValues(view, little, type, 1, valOff)[0] ?? 1;
        break;
      case 278:
        rowsPerStrip = readTagValues(view, little, type, 1, valOff)[0] ?? 0;
        break;
      case 279:
        stripByteCounts = readTagValues(view, little, type, count, valOff);
        break;
      case 317:
        predictor = readTagValues(view, little, type, 1, valOff)[0] ?? 1;
        break;
      case 322:
        tileWidth = readTagValues(view, little, type, 1, valOff)[0] ?? 0;
        break;
      case 323:
        tileHeight = readTagValues(view, little, type, 1, valOff)[0] ?? 0;
        break;
      case 324:
        tileOffsets = readTagValues(view, little, type, count, valOff);
        break;
      case 325:
        tileByteCounts = readTagValues(view, little, type, count, valOff);
        break;
      case 339:
        sampleFormat = readTagValues(view, little, type, 1, valOff)[0] ?? 1;
        break;
      case 33550:
        modelPixelScale = readTagValues(view, little, type, count, valOff);
        break;
      case 33922:
        modelTiepoint = readTagValues(view, little, type, count, valOff);
        break;
      case 42113: {
        const str = readAsciiTag(bytes, view, little, count, valOff);
        const parsed = parseFloat(str);
        if (Number.isFinite(parsed)) noDataValue = parsed;
        break;
      }
    }
  }

  if (width <= 0 || height <= 0) {
    throw new Error('Dimensiones inválidas en el GeoTIFF.');
  }
  if (width * height > 25_000_000) {
    throw new Error(
      `El GeoTIFF es muy grande (${width}×${height} px). Recórtalo a máx. ~5000×5000 px.`
    );
  }
  if (compression !== 1 && compression !== 8 && compression !== 32946) {
    throw new Error(
      `Compresión TIFF ${compression} no soportada. Re-exporta como sin comprimir o Deflate en QGIS.`
    );
  }
  if (modelPixelScale.length < 2 || modelTiepoint.length < 6) {
    throw new Error(
      'Faltan etiquetas geográficas (ModelPixelScale / ModelTiepoint). Asegúrate de exportar en EPSG:4326.'
    );
  }

  const pixelSizeLon = modelPixelScale[0];
  const pixelSizeLat = modelPixelScale[1];
  const originLon = modelTiepoint[3] - modelTiepoint[0] * pixelSizeLon;
  const originLat = modelTiepoint[4] + modelTiepoint[1] * pixelSizeLat;
  const west = originLon;
  const north = originLat;
  const east = west + width * pixelSizeLon;
  const south = north - height * pixelSizeLat;

  if (
    west < -65 ||
    east > -52 ||
    south < -29 ||
    north > -18
  ) {
    throw new Error(
      `Las coordenadas del archivo (${west.toFixed(2)}, ${south.toFixed(2)}) no parecen estar en EPSG:4326 dentro de Paraguay. Reproyecta a EPSG:4326 en QGIS.`
    );
  }

  const bytesPerSample = Math.max(1, bitsPerSample / 8);
  const pixelStride = bytesPerSample * samplesPerPixel;
  const data = new Float32Array(width * height);
  data.fill(Number.NaN);

  const isValidElev = (v: number) =>
    Number.isFinite(v) &&
    v > -50 &&
    v < 1500 &&
    (noDataValue === null || Math.abs(v - noDataValue) > 0.01);

  if (tileWidth > 0 && tileHeight > 0 && tileOffsets.length > 0) {
    const tilesAcross = Math.ceil(width / tileWidth);
    const tilesDown = Math.ceil(height / tileHeight);
    for (let ty = 0; ty < tilesDown; ty++) {
      for (let tx = 0; tx < tilesAcross; tx++) {
        const tIdx = ty * tilesAcross + tx;
        const off = tileOffsets[tIdx];
        const cnt = tileByteCounts[tIdx];
        if (!off || !cnt || off + cnt > bytes.byteLength) continue;
        let raw: Uint8Array = bytes.subarray(off, off + cnt);
        if (compression === 8 || compression === 32946) {
          raw = await inflateChunk(raw);
        } else {
          raw = new Uint8Array(raw);
        }
        if (predictor === 2 || predictor === 3) {
          unpredictHorizontal(raw, tileWidth * samplesPerPixel, tileHeight, bytesPerSample, predictor === 3 ? 3 : 1);
        }
        const tv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
        const dstX0 = tx * tileWidth;
        const dstY0 = ty * tileHeight;
        for (let py = 0; py < tileHeight; py++) {
          const gy = dstY0 + py;
          if (gy >= height) break;
          for (let px = 0; px < tileWidth; px++) {
            const gx = dstX0 + px;
            if (gx >= width) break;
            const byteOff = (py * tileWidth + px) * pixelStride;
            if (byteOff + bytesPerSample > tv.byteLength) continue;
            const v = decodeSampleValue(tv, byteOff, little, bitsPerSample, sampleFormat);
            if (isValidElev(v)) {
              data[gy * width + gx] = v;
            }
          }
        }
      }
    }
  } else {
    const effRowsPerStrip = rowsPerStrip > 0 ? rowsPerStrip : height;
    for (let s = 0; s < stripOffsets.length; s++) {
      const off = stripOffsets[s];
      const cnt = stripByteCounts[s] ?? width * effRowsPerStrip * pixelStride;
      if (off + cnt > bytes.byteLength) continue;
      const startRow = s * effRowsPerStrip;
      const rowCount = Math.min(effRowsPerStrip, height - startRow);
      if (rowCount <= 0) break;

      let raw: Uint8Array = bytes.subarray(off, off + cnt);
      if (compression === 8 || compression === 32946) {
        raw = await inflateChunk(raw);
      } else {
        raw = new Uint8Array(raw);
      }
      if (predictor === 2 || predictor === 3) {
        unpredictHorizontal(raw, width * samplesPerPixel, rowCount, bytesPerSample, predictor === 3 ? 3 : 1);
      }
      const sv = new DataView(raw.buffer, raw.byteOffset, raw.byteLength);
      for (let py = 0; py < rowCount; py++) {
        const gy = startRow + py;
        for (let px = 0; px < width; px++) {
          const byteOff = (py * width + px) * pixelStride;
          if (byteOff + bytesPerSample > sv.byteLength) continue;
          const v = decodeSampleValue(sv, byteOff, little, bitsPerSample, sampleFormat);
          if (isValidElev(v)) {
            data[gy * width + px] = v;
          }
        }
      }
    }
  }

  let minElevM = Infinity;
  let maxElevM = -Infinity;
  let validCount = 0;
  for (let i = 0; i < data.length; i++) {
    const v = data[i];
    if (!Number.isNaN(v)) {
      validCount++;
      if (v < minElevM) minElevM = v;
      if (v > maxElevM) maxElevM = v;
    }
  }
  if (validCount === 0) {
    throw new Error('No se encontraron píxeles de elevación válidos en el GeoTIFF.');
  }

  return {
    fileName: file.name,
    width,
    height,
    west,
    south,
    east,
    north,
    pixelSizeLon,
    pixelSizeLat,
    minElevM: Number(minElevM.toFixed(2)),
    maxElevM: Number(maxElevM.toFixed(2)),
    data,
  };
}
