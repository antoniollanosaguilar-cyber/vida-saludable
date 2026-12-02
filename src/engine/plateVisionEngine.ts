import type { BaseUnit, ComboIngredient, MealSlot } from '../types/models';
import {
  PHOTO_ANGLE_META,
  type CompressedPlatePhoto,
} from '../utils/imageCompression';

export type GeminiVisionModel =
  | 'gemini-4-hydrogen'
  | 'gemini-3.8-flash'
  | 'gemini-3.5-flash-lite';

export interface GeminiModelOption {
  id: GeminiVisionModel;
  label: string;
  description: string;
}

export const GEMINI_VISION_MODELS: GeminiModelOption[] = [
  {
    id: 'gemini-4-hydrogen',
    label: 'Gemini 4 Hydrogen (Recomendado)',
    description: 'Mayor precisión visual para volumen multi-ángulo y platos chilenos',
  },
  {
    id: 'gemini-3.8-flash',
    label: 'Gemini 3.8 Flash',
    description: 'Rápido y equilibrado para uso diario',
  },
  {
    id: 'gemini-3.5-flash-lite',
    label: 'Gemini 3.5 Flash-Lite',
    description: 'Ultra rápido y menor consumo de cuota gratuita',
  },
];

export const DEFAULT_GEMINI_MODEL: GeminiVisionModel = 'gemini-4-hydrogen';

const STORAGE_KEY_API = 'samsara_gemini_api_key_v1';
const STORAGE_KEY_MODEL = 'samsara_gemini_model_v1';

export function getStoredGeminiApiKey(): string {
  try {
    return (localStorage.getItem(STORAGE_KEY_API) ?? '').trim();
  } catch {
    return '';
  }
}

export function setStoredGeminiApiKey(key: string): void {
  try {
    const trimmed = key.trim();
    if (!trimmed) {
      localStorage.removeItem(STORAGE_KEY_API);
    } else {
      localStorage.setItem(STORAGE_KEY_API, trimmed);
    }
  } catch {
    // Ignore storage quota / private mode failures
  }
}

export function getStoredGeminiModel(): GeminiVisionModel {
  try {
    const saved = localStorage.getItem(STORAGE_KEY_MODEL);
    if (
      saved === 'gemini-4-hydrogen' ||
      saved === 'gemini-3.8-flash' ||
      saved === 'gemini-3.5-flash-lite'
    ) {
      return saved;
    }
  } catch {
    // Fallback to default
  }
  return DEFAULT_GEMINI_MODEL;
}

export function setStoredGeminiModel(model: GeminiVisionModel): void {
  try {
    localStorage.setItem(STORAGE_KEY_MODEL, model);
  } catch {
    // Ignore
  }
}

export type EstimationConfidence = 'alta' | 'media' | 'baja';

export interface PlateAnalysisResult {
  isFood: boolean;
  dishName: string;
  confidence: EstimationConfidence;
  portionBasis: string;
  notes: string;
  suggestedSlot: MealSlot;
  ingredients: ComboIngredient[];
  totalKcal: number;
  totalProteinaG: number;
  totalCarbsG: number;
  totalGrasasG: number;
  modelUsed: string;
  photosCount: number;
}

interface RawGeminiIngredient {
  nombre?: unknown;
  cantidad?: unknown;
  unidad?: unknown;
  kcal?: unknown;
  proteinaG?: unknown;
  carbohidratosG?: unknown;
  grasasG?: unknown;
}

interface RawGeminiPlateResponse {
  isFood?: unknown;
  dishName?: unknown;
  confidence?: unknown;
  portionBasis?: unknown;
  notes?: unknown;
  suggestedSlot?: unknown;
  ingredients?: unknown;
}

const PLATE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    isFood: {
      type: 'boolean',
      description: 'true si las fotos muestran comida o bebida comestible; false si no hay comida.',
    },
    dishName: {
      type: 'string',
      description: 'Nombre claro y conciso del plato en español de Chile (ej. "Cazuela de vacuno" o "Pollo al horno con arroz y ensalada").',
    },
    confidence: {
      type: 'string',
      enum: ['alta', 'media', 'baja'],
      description: 'Confianza global de la estimación de porciones y macros.',
    },
    portionBasis: {
      type: 'string',
      description: 'Explicación breve (1 frase) de las referencias visuales usadas (ej. ángulo superior + lateral, cubiertos, profundidad del plato).',
    },
    notes: {
      type: 'string',
      description: 'Advertencia breve (1 frase) sobre calorías ocultas asumidas (ej. aceite de cocción, corte de carne o aderezo).',
    },
    suggestedSlot: {
      type: 'string',
      enum: ['desayuno', 'almuerzo', 'once_cena', 'snack'],
      description: 'Horario sugerido en Chile para esta comida.',
    },
    ingredients: {
      type: 'array',
      description: 'Desglose de ingredientes visibles y grasas de cocción razonables.',
      items: {
        type: 'object',
        properties: {
          nombre: { type: 'string' },
          cantidad: { type: 'number' },
          unidad: { type: 'string', enum: ['g', 'ml', 'unidad'] },
          kcal: { type: 'number' },
          proteinaG: { type: 'number' },
          carbohidratosG: { type: 'number' },
          grasasG: { type: 'number' },
        },
        required: [
          'nombre',
          'cantidad',
          'unidad',
          'kcal',
          'proteinaG',
          'carbohidratosG',
          'grasasG',
        ],
      },
    },
  },
  required: [
    'isFood',
    'dishName',
    'confidence',
    'portionBasis',
    'notes',
    'suggestedSlot',
    'ingredients',
  ],
};

const SYSTEM_INSTRUCTION = `Eres un nutricionista clínico experto en estimación visual de porciones y composición nutricional, con amplio conocimiento de cocina chilena y latinoamericana (ej. marraqueta, palta, posta rosada, cazuela, charquicán, pastel de choclo, porotos con riendas/granados, jurel, reineta, quesillo, humitas, empanada de pino, once chilena).

Reglas estrictas para analizar las fotografías del plato:
1. Combina TODOS los ángulos entregados:
   - Usa la vista superior (cenital) para identificar cada alimento, su área en el plato y referencias de escala (borde del plato, tenedor, cuchara, vaso, mano).
   - Usa la vista lateral (~45°) o fotos adicionales para evaluar la profundidad real del plato (hondo vs extendido), altura de montañas de arroz/puré y grosor de carnes o panes.
2. Respeta cualquier aclaración escrita por el usuario (por ejemplo "sin aceite", "carne magra", "plato grande", gramos conocidos) por sobre suposiciones visuales.
3. Desglosa cada componente principal en gramos ("g"), mililitros ("ml") o unidades ("unidad"). Si es probable que el plato lleve aceite/mantequilla de cocción y el usuario no indicó "sin aceite", inclúyelo como un ingrediente separado (ej. "Aceite de cocción", 5-10 ml) para que el usuario pueda borrarlo o ajustarlo fácilmente.
4. Asegura coherencia matemática entre kcal y macros: kcal ≈ proteinaG*4 + carbohidratosG*4 + grasasG*9 (tolerancia ±10%).
5. Usa pesos realistas en estado cocido/listo para comer tal como se ven en el plato. No exageres ni subestimes sistemáticamente.
6. Si la foto no muestra comida ni bebida comestible, devuelve isFood: false y ingredients: [].
7. Responde únicamente con el JSON válido del esquema solicitado, todo en español claro y conciso.`;

function buildFallbackChain(preferred: GeminiVisionModel): GeminiVisionModel[] {
  const all: GeminiVisionModel[] = [
    'gemini-4-hydrogen',
    'gemini-3.8-flash',
    'gemini-3.5-flash-lite',
  ];
  return [preferred, ...all.filter((m) => m !== preferred)];
}

function getErrorStatus(err: unknown): number | undefined {
  if (!err || typeof err !== 'object') return undefined;
  const obj = err as Record<string, unknown>;
  if (typeof obj.status === 'number') return obj.status;
  if (typeof obj.statusCode === 'number') return obj.statusCode;
  if (obj.error && typeof obj.error === 'object') {
    const nested = obj.error as Record<string, unknown>;
    if (typeof nested.code === 'number') return nested.code;
  }
  const msg = typeof obj.message === 'string' ? obj.message : '';
  const match = msg.match(/\b(400|401|403|404|429|500|503)\b/);
  return match ? Number(match[1]) : undefined;
}

function getErrorMessage(err: unknown): string {
  if (err instanceof Error) return err.message;
  if (typeof err === 'string') return err;
  return 'Error desconocido al conectar con Gemini.';
}

function isRetryableModelError(err: unknown): boolean {
  const status = getErrorStatus(err);
  if (status === 404 || status === 429 || status === 503) return true;
  const msg = getErrorMessage(err).toLowerCase();
  return (
    msg.includes('not found') ||
    msg.includes('quota') ||
    msg.includes('rate limit') ||
    msg.includes('resource_exhausted') ||
    msg.includes('overloaded')
  );
}

function formatFriendlyGeminiError(err: unknown): string {
  if (err instanceof DOMException && err.name === 'AbortError') {
    return 'El análisis tardó demasiado. Intenta nuevamente con buena señal o menos fotos.';
  }
  const status = getErrorStatus(err);
  const raw = getErrorMessage(err);
  const lower = raw.toLowerCase();

  if (status === 401 || status === 403 || lower.includes('api key') || lower.includes('api_key')) {
    return 'Tu API key de Gemini no es válida o no tiene permisos. Revísala en Ajustes.';
  }
  if (status === 429 || lower.includes('quota') || lower.includes('rate limit') || lower.includes('resource_exhausted')) {
    return 'Se alcanzó temporalmente la cuota gratuita de Gemini. Espera un minuto o cambia a Gemini 3.5 Flash-Lite en Ajustes.';
  }
  if (lower.includes('failed to fetch') || lower.includes('network') || lower.includes('load failed')) {
    return 'Sin conexión o bloqueo de red al contactar a Google Gemini. Verifica tu internet.';
  }
  return `No se pudo completar el análisis: ${raw}`;
}

function sanitizeUnit(raw: unknown): BaseUnit {
  if (raw === 'ml' || raw === 'unidad' || raw === 'g') return raw;
  return 'g';
}

function sanitizeSlot(raw: unknown, fallback: MealSlot): MealSlot {
  if (
    raw === 'desayuno' ||
    raw === 'almuerzo' ||
    raw === 'once_cena' ||
    raw === 'snack'
  ) {
    return raw;
  }
  return fallback;
}

function sanitizeConfidence(raw: unknown): EstimationConfidence {
  if (raw === 'alta' || raw === 'media' || raw === 'baja') return raw;
  return 'media';
}

function parseJsonFromOutputText(rawText: string): RawGeminiPlateResponse {
  const trimmed = rawText.trim();
  const fencedMatch = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = fencedMatch ? fencedMatch[1].trim() : trimmed;
  return JSON.parse(candidate) as RawGeminiPlateResponse;
}

function toSafeNum(value: unknown, decimals = 1): number {
  const n = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(n) || n < 0) return 0;
  return decimals === 0 ? Math.round(n) : Number(n.toFixed(decimals));
}

export async function testGeminiConnection(
  apiKey: string,
  preferredModel: GeminiVisionModel = DEFAULT_GEMINI_MODEL,
): Promise<{ ok: boolean; modelUsed?: string; error?: string }> {
  const cleanKey = apiKey.trim();
  if (!cleanKey) {
    return { ok: false, error: 'Ingresa tu API key primero.' };
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    return { ok: false, error: 'Necesitas conexión a internet para probar la API key.' };
  }

  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey: cleanKey, apiVersion: 'v1beta' });
  const chain = buildFallbackChain(preferredModel);

  let lastError: unknown = null;
  for (const model of chain) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 15000);
    try {
      const interaction = await client.interactions.create(
        {
          api_version: 'v1beta',
          model,
          store: false,
          input: 'Responde únicamente: OK',
          generation_config: {
            thinking_level: 'low',
            max_output_tokens: 16,
          },
        },
        { signal: controller.signal },
      );
      window.clearTimeout(timeoutId);
      if (interaction.output_text || interaction.id) {
        return { ok: true, modelUsed: model };
      }
      return { ok: true, modelUsed: model };
    } catch (err) {
      window.clearTimeout(timeoutId);
      lastError = err;
      if (!isRetryableModelError(err)) {
        break;
      }
    }
  }

  return { ok: false, error: formatFriendlyGeminiError(lastError) };
}

export async function analyzePlatePhotos(params: {
  apiKey: string;
  model: GeminiVisionModel;
  photos: CompressedPlatePhoto[];
  contextNote?: string;
  fallbackSlot: MealSlot;
}): Promise<PlateAnalysisResult> {
  const cleanKey = params.apiKey.trim();
  if (!cleanKey) {
    throw new Error('Configura tu API key gratuita de Gemini en Ajustes para analizar platos.');
  }
  if (params.photos.length === 0) {
    throw new Error('Agrega al menos una foto del plato.');
  }
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error('Necesitas conexión a internet para analizar fotos con IA.');
  }

  const { GoogleGenAI } = await import('@google/genai');
  const client = new GoogleGenAI({ apiKey: cleanKey, apiVersion: 'v1beta' });

  const anglesSummary = params.photos
    .map((p, idx) => `Imagen ${idx + 1}: ${PHOTO_ANGLE_META[p.angle].label} (${PHOTO_ANGLE_META[p.angle].hint})`)
    .join('\n');

  const userNote = params.contextNote?.trim();
  const promptText = [
    `Analiza ${params.photos.length === 1 ? 'esta fotografía' : `estas ${params.photos.length} fotografías desde distintos ángulos`} del mismo plato de comida y estima sus ingredientes y valores nutricionales.`,
    '',
    'Ángulos adjuntos en orden:',
    anglesSummary,
    userNote ? `\nNota del usuario (prioriza estos datos): "${userNote}"` : '',
    params.photos.length >= 2
      ? '\nAprovecha la combinación de vista superior + ángulo lateral para estimar el volumen, profundidad del plato y grosor de las porciones con mayor precisión.'
      : '\nUsa referencias visuales del plato o cubiertos para estimar las porciones de forma realista.',
  ]
    .filter(Boolean)
    .join('\n');

  const inputBlocks: (
    | { type: 'text'; text: string }
    | {
        type: 'image';
        data: string;
        mime_type: 'image/jpeg';
        resolution: 'high';
      }
  )[] = [
    { type: 'text', text: promptText },
    ...params.photos.map((photo) => ({
      type: 'image' as const,
      data: photo.base64,
      mime_type: photo.mimeType,
      resolution: 'high' as const,
    })),
  ];

  const chain = buildFallbackChain(params.model);
  let lastError: unknown = null;

  for (const model of chain) {
    const controller = new AbortController();
    const timeoutId = window.setTimeout(() => controller.abort(), 45000);
    try {
      const interaction = await client.interactions.create(
        {
          api_version: 'v1beta',
          model,
          store: false,
          system_instruction: SYSTEM_INSTRUCTION,
          input: [
            {
              type: 'user_input',
              content: inputBlocks,
            },
          ],
          response_format: {
            type: 'text',
            mime_type: 'application/json',
            schema: PLATE_RESPONSE_SCHEMA,
          },
          generation_config: {
            thinking_level: 'low',
          },
        },
        { signal: controller.signal },
      );
      window.clearTimeout(timeoutId);

      const rawText = interaction.output_text;
      if (!rawText) {
        throw new Error('Gemini no devolvió datos para esta imagen.');
      }

      const parsed = parseJsonFromOutputText(rawText);
      const isFood = parsed.isFood !== false;

      const rawIngredients = Array.isArray(parsed.ingredients)
        ? (parsed.ingredients as RawGeminiIngredient[])
        : [];

      const ingredients: ComboIngredient[] = rawIngredients
        .map((item) => {
          const nombre =
            typeof item.nombre === 'string' && item.nombre.trim().length > 0
              ? item.nombre.trim()
              : '';
          if (!nombre) return null;
          const unidad = sanitizeUnit(item.unidad);
          const cantidad = toSafeNum(item.cantidad, unidad === 'unidad' ? 1 : 0);
          const proteinaG = toSafeNum(item.proteinaG, 1);
          const carbohidratosG = toSafeNum(item.carbohidratosG, 1);
          const grasasG = toSafeNum(item.grasasG, 1);
          let kcal = toSafeNum(item.kcal, 0);
          if (kcal === 0 && (proteinaG > 0 || carbohidratosG > 0 || grasasG > 0)) {
            kcal = Math.round(proteinaG * 4 + carbohidratosG * 4 + grasasG * 9);
          }
          if (cantidad <= 0 && kcal <= 0) return null;

          return {
            nombre,
            cantidad: cantidad > 0 ? cantidad : unidad === 'unidad' ? 1 : 50,
            unidad,
            kcal,
            proteinaG,
            carbohidratosG,
            grasasG,
          };
        })
        .filter((i): i is ComboIngredient => i !== null);

      const totalKcal = Math.round(ingredients.reduce((s, i) => s + i.kcal, 0));
      const totalProteinaG = Number(
        ingredients.reduce((s, i) => s + i.proteinaG, 0).toFixed(1),
      );
      const totalCarbsG = Number(
        ingredients.reduce((s, i) => s + i.carbohidratosG, 0).toFixed(1),
      );
      const totalGrasasG = Number(
        ingredients.reduce((s, i) => s + i.grasasG, 0).toFixed(1),
      );

      return {
        isFood: isFood && ingredients.length > 0,
        dishName:
          typeof parsed.dishName === 'string' && parsed.dishName.trim().length > 0
            ? parsed.dishName.trim()
            : 'Plato analizado',
        confidence: sanitizeConfidence(parsed.confidence),
        portionBasis:
          typeof parsed.portionBasis === 'string' && parsed.portionBasis.trim().length > 0
            ? parsed.portionBasis.trim()
            : params.photos.length >= 2
              ? 'Estimado combinando vista superior y ángulo lateral.'
              : 'Estimado a partir de referencias visuales del plato.',
        notes:
          typeof parsed.notes === 'string' ? parsed.notes.trim() : '',
        suggestedSlot: sanitizeSlot(parsed.suggestedSlot, params.fallbackSlot),
        ingredients,
        totalKcal,
        totalProteinaG,
        totalCarbsG,
        totalGrasasG,
        modelUsed: model,
        photosCount: params.photos.length,
      };
    } catch (err) {
      window.clearTimeout(timeoutId);
      lastError = err;
      if (!isRetryableModelError(err)) {
        break;
      }
    }
  }

  throw new Error(formatFriendlyGeminiError(lastError));
}
