export type PhotoAngle = 'top' | 'side' | 'detail';

export interface CompressedPlatePhoto {
  id: string;
  angle: PhotoAngle;
  dataUrl: string;
  base64: string;
  mimeType: 'image/jpeg';
  width: number;
  height: number;
  sizeKb: number;
}

export const PHOTO_ANGLE_META: Record<
  PhotoAngle,
  { label: string; shortLabel: string; hint: string }
> = {
  top: {
    label: 'Foto 1 · Desde arriba',
    shortLabel: 'Arriba',
    hint: 'Muestra el área del plato y todos los alimentos (ideal con un cubierto al lado).',
  },
  side: {
    label: 'Foto 2 · Ángulo lateral (~45°)',
    shortLabel: 'Lateral 45°',
    hint: 'Muestra la profundidad del plato y altura/grosor de las porciones.',
  },
  detail: {
    label: 'Foto 3 · Extra / detalle',
    shortLabel: 'Extra',
    hint: 'Opcional: bebida, pan, ensalada aparte u otro costado.',
  },
};

const MAX_DIMENSION_PX = 1024;
const JPEG_QUALITY = 0.82;

function loadImageElement(file: File): Promise<HTMLImageElement> {
  return new Promise((resolve, reject) => {
    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      URL.revokeObjectURL(objectUrl);
      resolve(img);
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('No se pudo leer la imagen seleccionada.'));
    };
    img.src = objectUrl;
  });
}

export async function compressPlateImage(
  file: File,
  angle: PhotoAngle,
): Promise<CompressedPlatePhoto> {
  if (!file.type.startsWith('image/') && !/\.(jpe?g|png|webp|heic|heif)$/i.test(file.name)) {
    throw new Error('Selecciona un archivo de imagen válido.');
  }

  let sourceWidth = 0;
  let sourceHeight = 0;
  let bitmap: ImageBitmap | null = null;
  let imgEl: HTMLImageElement | null = null;

  try {
    if (typeof createImageBitmap === 'function') {
      try {
        bitmap = await createImageBitmap(file, { imageOrientation: 'from-image' });
        sourceWidth = bitmap.width;
        sourceHeight = bitmap.height;
      } catch {
        bitmap = null;
      }
    }

    if (!bitmap) {
      imgEl = await loadImageElement(file);
      sourceWidth = imgEl.naturalWidth || imgEl.width;
      sourceHeight = imgEl.naturalHeight || imgEl.height;
    }

    if (sourceWidth <= 0 || sourceHeight <= 0) {
      throw new Error('La imagen está vacía o dañada.');
    }

    const scale = Math.min(1, MAX_DIMENSION_PX / Math.max(sourceWidth, sourceHeight));
    const targetWidth = Math.max(1, Math.round(sourceWidth * scale));
    const targetHeight = Math.max(1, Math.round(sourceHeight * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetWidth;
    canvas.height = targetHeight;

    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('No se pudo procesar la imagen en este dispositivo.');
    }

    ctx.fillStyle = '#0B0E11';
    ctx.fillRect(0, 0, targetWidth, targetHeight);

    if (bitmap) {
      ctx.drawImage(bitmap, 0, 0, targetWidth, targetHeight);
    } else if (imgEl) {
      ctx.drawImage(imgEl, 0, 0, targetWidth, targetHeight);
    }

    const dataUrl = canvas.toDataURL('image/jpeg', JPEG_QUALITY);
    const commaIdx = dataUrl.indexOf(',');
    if (commaIdx === -1) {
      throw new Error('Error al codificar la imagen.');
    }
    const base64 = dataUrl.slice(commaIdx + 1);
    const sizeKb = Math.max(1, Math.round((base64.length * 3) / 4 / 1024));

    return {
      id: `${angle}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      angle,
      dataUrl,
      base64,
      mimeType: 'image/jpeg',
      width: targetWidth,
      height: targetHeight,
      sizeKb,
    };
  } finally {
    if (bitmap) {
      bitmap.close();
    }
  }
}
