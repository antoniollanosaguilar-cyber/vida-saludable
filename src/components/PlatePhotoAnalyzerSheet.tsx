import { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookmarkPlus,
  Camera,
  Check,
  ExternalLink,
  Eye,
  EyeOff,
  ImagePlus,
  KeyRound,
  Loader2,
  Plus,
  RotateCcw,
  Settings,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import type { ComboIngredient, FoodItem, MealSlot } from '../types/models';
import {
  analyzePlatePhotos,
  getStoredGeminiApiKey,
  getStoredGeminiModel,
  setStoredGeminiApiKey,
  type PlateAnalysisResult,
} from '../engine/plateVisionEngine';
import {
  compressPlateImage,
  PHOTO_ANGLE_META,
  type CompressedPlatePhoto,
  type PhotoAngle,
} from '../utils/imageCompression';
import { MacroSplitBar } from './MacroSplitBar';
import {
  formatKcal,
  formatMacroG,
  MEAL_SLOT_CTA,
  MEAL_SLOT_LABELS,
  MEAL_SLOTS_ORDER,
} from '../utils/formatters';

interface PlatePhotoAnalyzerSheetProps {
  open: boolean;
  initialSlot: MealSlot;
  existingFoods: FoodItem[];
  onClose: () => void;
  onOpenSettings: () => void;
  onConfirmMeal: (payload: {
    nombre: string;
    slot: MealSlot;
    cantidadTexto: string;
    kcal: number;
    proteinaG: number;
    carbohidratosG: number;
    grasasG: number;
    ingredientes: ComboIngredient[];
    saveAsCombo: boolean;
  }) => Promise<void>;
}

const QUICK_CONTEXT_CHIPS = [
  'Sin aceite extra',
  'Plato hondo',
  'Carne magra',
  'Hecho en casa',
];

const SCALE_PRESETS = [0.5, 0.75, 1, 1.25, 1.5];

interface EditableIngredientRow {
  id: string;
  base: ComboIngredient;
  qtyText: string;
}

function roundQty(val: number, unit: ComboIngredient['unidad']): number {
  if (unit === 'unidad') {
    return Number((Math.round(val * 2) / 2).toFixed(1));
  }
  return Math.max(0, Math.round(val));
}

export function PlatePhotoAnalyzerSheet({
  open,
  initialSlot,
  existingFoods,
  onClose,
  onOpenSettings,
  onConfirmMeal,
}: PlatePhotoAnalyzerSheetProps) {
  const [apiKey, setApiKey] = useState('');
  const [quickKeyDraft, setQuickKeyDraft] = useState('');
  const [showQuickKey, setShowQuickKey] = useState(false);

  const [photos, setPhotos] = useState<Partial<Record<PhotoAngle, CompressedPlatePhoto>>>({});
  const [contextNote, setContextNote] = useState('');
  const [processingAngle, setProcessingAngle] = useState<PhotoAngle | null>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  // Result / review state
  const [analysis, setAnalysis] = useState<PlateAnalysisResult | null>(null);
  const [dishName, setDishName] = useState('');
  const [slot, setSlot] = useState<MealSlot>(initialSlot);
  const [scale, setScale] = useState(1);
  const [customEdited, setCustomEdited] = useState(false);
  const [rows, setRows] = useState<EditableIngredientRow[]>([]);
  const [showExtraPicker, setShowExtraPicker] = useState(false);
  const [extraFoodId, setExtraFoodId] = useState('');
  const [extraQty, setExtraQty] = useState('100');
  const [submitting, setSubmitting] = useState(false);

  const cameraInputsRef = useRef<Partial<Record<PhotoAngle, HTMLInputElement | null>>>({});
  const galleryInputsRef = useRef<Partial<Record<PhotoAngle, HTMLInputElement | null>>>({});

  useEffect(() => {
    if (!open) return;
    const stored = getStoredGeminiApiKey();
    setApiKey(stored);
    setQuickKeyDraft('');
    setShowQuickKey(false);
    setPhotos({});
    setContextNote('');
    setProcessingAngle(null);
    setAnalyzing(false);
    setErrorMsg(null);
    setAnalysis(null);
    setDishName('');
    setSlot(initialSlot);
    setScale(1);
    setCustomEdited(false);
    setRows([]);
    setShowExtraPicker(false);
    if (existingFoods.length > 0 && existingFoods[0].id !== undefined) {
      setExtraFoodId(String(existingFoods[0].id));
      setExtraQty(existingFoods[0].unidadBase === 'unidad' ? '1' : '100');
    }
  }, [open, initialSlot, existingFoods]);

  const orderedPhotos = useMemo(() => {
    const list: CompressedPlatePhoto[] = [];
    if (photos.top) list.push(photos.top);
    if (photos.side) list.push(photos.side);
    if (photos.detail) list.push(photos.detail);
    return list;
  }, [photos]);

  const computedRows = useMemo(() => {
    return rows.map((row) => {
      const parsed = Number(row.qtyText.replace(',', '.'));
      const qty = Number.isFinite(parsed) && parsed >= 0 ? parsed : 0;
      const ratio = row.base.cantidad > 0 ? qty / row.base.cantidad : 0;
      return {
        ...row,
        qty,
        kcal: Math.round(row.base.kcal * ratio),
        proteinaG: Number((row.base.proteinaG * ratio).toFixed(1)),
        carbohidratosG: Number((row.base.carbohidratosG * ratio).toFixed(1)),
        grasasG: Number((row.base.grasasG * ratio).toFixed(1)),
      };
    });
  }, [rows]);

  const totals = useMemo(() => {
    return computedRows.reduce(
      (acc, r) => ({
        kcal: acc.kcal + r.kcal,
        prot: Number((acc.prot + r.proteinaG).toFixed(1)),
        carbs: Number((acc.carbs + r.carbohidratosG).toFixed(1)),
        fats: Number((acc.fats + r.grasasG).toFixed(1)),
      }),
      { kcal: 0, prot: 0, carbs: 0, fats: 0 },
    );
  }, [computedRows]);

  const selectedExtraFood = useMemo(
    () => existingFoods.find((f) => String(f.id) === extraFoodId) ?? existingFoods[0],
    [existingFoods, extraFoodId],
  );

  if (!open) return null;

  async function handleSelectPhotoFile(angle: PhotoAngle, file: File | undefined) {
    if (!file) return;
    setErrorMsg(null);
    setProcessingAngle(angle);
    try {
      const compressed = await compressPlateImage(file, angle);
      setPhotos((prev) => ({ ...prev, [angle]: compressed }));
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'No se pudo procesar la foto.');
    } finally {
      setProcessingAngle(null);
    }
  }

  function handleRemovePhoto(angle: PhotoAngle) {
    setPhotos((prev) => {
      const next = { ...prev };
      delete next[angle];
      return next;
    });
  }

  function toggleContextChip(chip: string) {
    const trimmed = contextNote.trim();
    const parts = trimmed
      ? trimmed
          .split(',')
          .map((p) => p.trim())
          .filter(Boolean)
      : [];
    const exists = parts.some((p) => p.toLowerCase() === chip.toLowerCase());
    const nextParts = exists
      ? parts.filter((p) => p.toLowerCase() !== chip.toLowerCase())
      : [...parts, chip];
    setContextNote(nextParts.join(', '));
  }

  function handleSaveQuickKey(e: React.FormEvent) {
    e.preventDefault();
    const trimmed = quickKeyDraft.trim();
    if (trimmed.length < 10) {
      setErrorMsg('Pega una API key válida de Google AI Studio.');
      return;
    }
    setStoredGeminiApiKey(trimmed);
    setApiKey(trimmed);
    setQuickKeyDraft('');
    setErrorMsg(null);
  }

  async function handleAnalyze() {
    if (orderedPhotos.length === 0) {
      setErrorMsg('Toma o elige al menos la foto desde arriba del plato.');
      return;
    }
    setErrorMsg(null);
    setAnalyzing(true);
    try {
      const result = await analyzePlatePhotos({
        apiKey,
        model: getStoredGeminiModel(),
        photos: orderedPhotos,
        contextNote,
        fallbackSlot: initialSlot,
      });

      if (!result.isFood || result.ingredients.length === 0) {
        setErrorMsg(
          'No se detectó comida clara en las fotos. Intenta con mejor luz y enfocando el plato completo.',
        );
        return;
      }

      setAnalysis(result);
      setDishName(result.dishName);
      setSlot(initialSlot);
      setScale(1);
      setCustomEdited(false);
      setRows(
        result.ingredients.map((ing, idx) => ({
          id: `${idx}-${Date.now()}`,
          base: ing,
          qtyText: String(roundQty(ing.cantidad, ing.unidad)),
        })),
      );
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Error inesperado al analizar las fotos.',
      );
    } finally {
      setAnalyzing(false);
    }
  }

  function applyScale(nextScale: number) {
    if (!analysis) return;
    setScale(nextScale);
    setCustomEdited(false);
    setRows((prev) =>
      prev.map((row) => ({
        ...row,
        qtyText: String(roundQty(row.base.cantidad * nextScale, row.base.unidad)),
      })),
    );
  }

  function handleRowQtyChange(id: string, nextVal: string) {
    setCustomEdited(true);
    setRows((prev) => prev.map((r) => (r.id === id ? { ...r, qtyText: nextVal } : r)));
  }

  function handleRemoveRow(id: string) {
    setCustomEdited(true);
    setRows((prev) => prev.filter((r) => r.id !== id));
  }

  function handleAddExtraCatalogIngredient() {
    if (!selectedExtraFood) return;
    const parsed = Number(extraQty.replace(',', '.'));
    if (!Number.isFinite(parsed) || parsed <= 0) return;

    const factor = parsed / selectedExtraFood.porcionReferencia;
    const newIng: ComboIngredient = {
      foodId: selectedExtraFood.id,
      nombre: selectedExtraFood.nombre,
      cantidad: parsed,
      unidad: selectedExtraFood.unidadBase,
      kcal: Math.round(selectedExtraFood.kcal * factor),
      proteinaG: Number((selectedExtraFood.proteinaG * factor).toFixed(1)),
      carbohidratosG: Number((selectedExtraFood.carbohidratosG * factor).toFixed(1)),
      grasasG: Number((selectedExtraFood.grasasG * factor).toFixed(1)),
    };

    setCustomEdited(true);
    setRows((prev) => [
      ...prev,
      {
        id: `extra-${Date.now()}-${Math.random().toString(36).slice(2, 5)}`,
        base: newIng,
        qtyText: String(roundQty(parsed, newIng.unidad)),
      },
    ]);
    setShowExtraPicker(false);
  }

  async function handleSave(saveAsCombo: boolean) {
    const activeRows = computedRows.filter((r) => r.qty > 0);
    if (activeRows.length === 0 || totals.kcal <= 0) {
      setErrorMsg('Deja al menos un ingrediente con cantidad mayor a 0.');
      return;
    }

    const finalIngredients: ComboIngredient[] = activeRows.map((r) => ({
      foodId: r.base.foodId,
      nombre: r.base.nombre,
      cantidad: r.qty,
      unidad: r.base.unidad,
      kcal: r.kcal,
      proteinaG: r.proteinaG,
      carbohidratosG: r.carbohidratosG,
      grasasG: r.grasasG,
    }));

    const cleanName = dishName.trim() || analysis?.dishName || 'Plato analizado';
    const photoLabel =
      (analysis?.photosCount ?? orderedPhotos.length) >= 2
        ? `${analysis?.photosCount ?? orderedPhotos.length} ángulos`
        : '1 foto';
    const cantidadTexto = customEdited
      ? `Foto IA · ${photoLabel} (${finalIngredients.length} ing., ajustado)`
      : scale !== 1
        ? `Foto IA ${scale}× · ${photoLabel} (${finalIngredients.length} ing.)`
        : `Foto IA · ${photoLabel} (${finalIngredients.length} ing.)`;

    setSubmitting(true);
    try {
      await onConfirmMeal({
        nombre: cleanName,
        slot,
        cantidadTexto,
        kcal: Math.round(totals.kcal),
        proteinaG: totals.prot,
        carbohidratosG: totals.carbs,
        grasasG: totals.fats,
        ingredientes: finalIngredients,
        saveAsCombo,
      });
      onClose();
    } finally {
      setSubmitting(false);
    }
  }

  const anglesToRender: PhotoAngle[] =
    photos.top || photos.side || photos.detail ? ['top', 'side', 'detail'] : ['top', 'side'];

  const confidenceBadge =
    analysis?.confidence === 'alta'
      ? {
          label: 'Confianza alta',
          cls: 'bg-primary-container border-primary/60 text-on-primary-container',
        }
      : analysis?.confidence === 'baja'
        ? {
            label: 'Confianza baja · revisa',
            cls: 'bg-warning-container border-warning/60 text-warning',
          }
        : {
            label: 'Confianza media',
            cls: 'bg-secondary-container border-secondary/60 text-on-secondary-container',
          };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center">
      <div
        aria-hidden="true"
        onClick={analyzing ? undefined : onClose}
        className="fixed inset-0 bg-surface/75 animate-fade-in"
      />

      <section
        role="dialog"
        aria-modal="true"
        aria-labelledby="plate-analyzer-title"
        className="relative z-10 w-full max-w-[480px] max-h-[90dvh] overflow-y-auto bg-surface-container border-t border-x border-outline rounded-t-xl px-page-margin pt-gutter-md pb-[max(20px,env(safe-area-inset-bottom))] flex flex-col gap-gutter-lg animate-sheet-enter"
      >
        <div className="w-10 h-1 rounded-full bg-outline mx-auto shrink-0" aria-hidden="true" />

        {/* Encabezado */}
        <header className="flex items-start justify-between gap-gutter-sm">
          <div className="flex items-center gap-gutter-sm min-w-0">
            <span className="inline-flex items-center justify-center w-9 h-9 rounded-md bg-primary-container text-primary shrink-0">
              <Sparkles className="w-5 h-5" aria-hidden="true" />
            </span>
            <div className="min-w-0">
              <h2
                id="plate-analyzer-title"
                className="font-headline text-headline-md text-on-surface"
              >
                {analysis ? 'Revisar plato estimado' : 'Analizar plato con foto'}
              </h2>
              <p className="font-body text-body-sm text-on-surface-variant">
                {analysis
                  ? `Editable antes de guardar · ${analysis.photosCount} ${
                      analysis.photosCount === 1 ? 'foto' : 'ángulos'
                    }`
                  : '1 foto rápida o 2 ángulos (arriba + lateral) para profundidad'}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={analyzing}
            onClick={onClose}
            aria-label="Cerrar analizador de platos"
            className="inline-flex items-center justify-center w-10 h-10 rounded-full text-on-surface-variant hover:bg-surface-container-high hover:text-on-surface transition-colors disabled:opacity-40"
          >
            <X className="w-5 h-5" aria-hidden="true" />
          </button>
        </header>

        {/* ================= ESTADO 0: SIN API KEY ================= */}
        {!apiKey && (
          <div className="flex flex-col gap-gutter-md">
            <div className="bg-surface-container-high border border-outline rounded-lg p-gutter-lg flex flex-col gap-gutter-md">
              <div className="flex items-start gap-gutter-sm">
                <KeyRound className="w-5 h-5 text-secondary shrink-0 mt-0.5" aria-hidden="true" />
                <div className="flex flex-col gap-1">
                  <h3 className="font-title text-title-md text-on-surface">
                    Activa tu clave gratuita de Gemini
                  </h3>
                  <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                    Para calcular calorías desde fotos se usa tu propia API key gratuita de{' '}
                    <strong className="text-on-surface font-medium">Google AI Studio</strong>. Se
                    guarda solo en tu celular y nunca se sube a internet ni a tus respaldos JSON.
                  </p>
                </div>
              </div>

              <a
                href="https://aistudio.google.com/apikey"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center justify-center gap-2 min-h-[42px] px-gutter-md rounded-md bg-secondary-container border border-secondary/60 text-on-secondary-container font-label text-label-md hover:border-secondary transition-colors"
              >
                <span>Obtener clave gratuita en Google AI Studio</span>
                <ExternalLink className="w-4 h-4" aria-hidden="true" />
              </a>

              <form onSubmit={handleSaveQuickKey} className="flex flex-col gap-gutter-sm">
                <label
                  htmlFor="quick-gemini-key"
                  className="font-label text-label-sm text-on-surface-variant"
                >
                  Pega tu API key aquí para empezar al instante
                </label>
                <div className="relative flex items-center">
                  <input
                    id="quick-gemini-key"
                    type={showQuickKey ? 'text' : 'password'}
                    autoComplete="off"
                    spellCheck={false}
                    value={quickKeyDraft}
                    onChange={(e) => {
                      setQuickKeyDraft(e.target.value);
                      setErrorMsg(null);
                    }}
                    placeholder="AIzaSy..."
                    className="w-full min-h-[44px] pl-gutter-md pr-11 rounded-md bg-surface-container border border-outline font-mono text-body-sm text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary"
                  />
                  <button
                    type="button"
                    onClick={() => setShowQuickKey((v) => !v)}
                    aria-label={showQuickKey ? 'Ocultar clave' : 'Mostrar clave'}
                    className="absolute right-1 inline-flex items-center justify-center w-9 h-9 rounded-md text-on-surface-variant hover:text-on-surface"
                  >
                    {showQuickKey ? (
                      <EyeOff className="w-4 h-4" aria-hidden="true" />
                    ) : (
                      <Eye className="w-4 h-4" aria-hidden="true" />
                    )}
                  </button>
                </div>

                {errorMsg && (
                  <p className="font-body text-body-sm text-error">{errorMsg}</p>
                )}

                <div className="grid grid-cols-2 gap-gutter-sm pt-1">
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenSettings();
                    }}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-gutter-md rounded-md bg-surface-container border border-outline text-on-surface-variant font-label text-label-md hover:border-primary hover:text-on-surface transition-colors"
                  >
                    <Settings className="w-4 h-4" aria-hidden="true" />
                    <span>Ir a Ajustes</span>
                  </button>
                  <button
                    type="submit"
                    disabled={quickKeyDraft.trim().length < 10}
                    className="inline-flex items-center justify-center gap-1.5 min-h-[44px] px-gutter-md rounded-md bg-primary text-on-primary font-label text-label-md hover:bg-on-primary-container transition-colors disabled:opacity-40"
                  >
                    <Check className="w-4 h-4" aria-hidden="true" />
                    <span>Guardar clave</span>
                  </button>
                </div>
              </form>
            </div>
          </div>
        )}

        {/* ================= ESTADO 1: CAPTURA MULTI-ÁNGULO ================= */}
        {apiKey && !analysis && (
          <div className="flex flex-col gap-gutter-md">
            {/* Indicador de precisión según número de ángulos */}
            <div
              className={`flex items-center justify-between gap-gutter-sm px-gutter-md py-gutter-sm rounded-md border ${
                orderedPhotos.length >= 2
                  ? 'bg-primary-container/50 border-primary/50 text-on-primary-container'
                  : 'bg-surface-container-high border-outline text-on-surface-variant'
              }`}
            >
              <span className="font-label text-label-sm">
                {orderedPhotos.length === 0
                  ? 'Saca 1 foto arriba o suma un ángulo lateral para mayor precisión'
                  : orderedPhotos.length === 1
                    ? '1 foto lista · Agrega ángulo lateral para estimar profundidad'
                    : `Multi-ángulo activo (${orderedPhotos.length} fotos) · Mejor cálculo de volumen`}
              </span>
              <span className="font-mono text-[11px] shrink-0 tabular-nums">
                {orderedPhotos.length}/3
              </span>
            </div>

            {/* Tarjetas de captura por ángulo */}
            <div className="flex flex-col gap-gutter-sm">
              {anglesToRender.map((angle) => {
                const photo = photos[angle];
                const meta = PHOTO_ANGLE_META[angle];
                const isProcessing = processingAngle === angle;
                const isRecommendedSide = angle === 'side';

                return (
                  <div
                    key={angle}
                    className={`rounded-lg border p-gutter-md transition-colors ${
                      photo
                        ? 'bg-surface-container-high border-primary/50'
                        : 'bg-surface-container-high/60 border-outline'
                    }`}
                  >
                    {/* Inputs ocultos separados para cámara trasera nativa Android y galería */}
                    <input
                      ref={(el) => {
                        cameraInputsRef.current[angle] = el;
                      }}
                      type="file"
                      accept="image/*"
                      capture="environment"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleSelectPhotoFile(angle, file);
                      }}
                      className="hidden"
                    />
                    <input
                      ref={(el) => {
                        galleryInputsRef.current[angle] = el;
                      }}
                      type="file"
                      accept="image/*"
                      onChange={(e) => {
                        const file = e.target.files?.[0];
                        e.target.value = '';
                        void handleSelectPhotoFile(angle, file);
                      }}
                      className="hidden"
                    />

                    <div className="flex items-start gap-gutter-md">
                      {photo ? (
                        <div className="relative w-20 h-20 rounded-md overflow-hidden border border-outline shrink-0 bg-surface">
                          <img
                            src={photo.dataUrl}
                            alt={meta.label}
                            className="w-full h-full object-cover"
                          />
                          <span className="absolute bottom-1 right-1 px-1.5 py-0.5 rounded bg-surface/85 font-mono text-[10px] text-on-surface tabular-nums">
                            {photo.sizeKb} KB
                          </span>
                        </div>
                      ) : (
                        <div className="w-12 h-12 rounded-md bg-surface-container border border-outline flex items-center justify-center text-on-surface-variant shrink-0">
                          {isProcessing ? (
                            <Loader2 className="w-5 h-5 animate-spin text-primary" aria-hidden="true" />
                          ) : (
                            <Camera className="w-5 h-5" aria-hidden="true" />
                          )}
                        </div>
                      )}

                      <div className="flex-1 min-w-0 flex flex-col gap-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex items-center gap-1.5 flex-wrap">
                            <span className="font-title text-title-sm text-on-surface">
                              {meta.label}
                            </span>
                            {isRecommendedSide && !photo && (
                              <span className="px-2 py-0.5 rounded-full bg-secondary-container border border-secondary/50 font-label text-[10px] text-on-secondary-container">
                                + Profundidad
                              </span>
                            )}
                          </div>

                          {photo && (
                            <button
                              type="button"
                              disabled={analyzing}
                              onClick={() => handleRemovePhoto(angle)}
                              aria-label={`Quitar ${meta.label}`}
                              className="inline-flex items-center justify-center w-8 h-8 rounded-md text-on-surface-variant hover:text-error hover:bg-surface-container transition-colors"
                            >
                              <Trash2 className="w-4 h-4" aria-hidden="true" />
                            </button>
                          )}
                        </div>

                        <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                          {meta.hint}
                        </p>

                        <div className="flex items-center gap-gutter-xs pt-0.5">
                          <button
                            type="button"
                            disabled={analyzing || isProcessing}
                            onClick={() => cameraInputsRef.current[angle]?.click()}
                            className={`flex-1 inline-flex items-center justify-center gap-1.5 min-h-[38px] px-gutter-sm rounded-md font-label text-label-sm transition-colors active:scale-95 disabled:opacity-50 ${
                              photo
                                ? 'bg-surface-container border border-outline text-on-surface hover:border-primary'
                                : angle === 'top'
                                  ? 'bg-primary-container border border-primary text-on-primary-container'
                                  : 'bg-surface-container border border-outline text-on-surface hover:border-primary'
                            }`}
                          >
                            <Camera className="w-4 h-4" aria-hidden="true" />
                            <span>{photo ? 'Repetir foto' : 'Tomar foto'}</span>
                          </button>

                          <button
                            type="button"
                            disabled={analyzing || isProcessing}
                            onClick={() => galleryInputsRef.current[angle]?.click()}
                            className="inline-flex items-center justify-center gap-1.5 min-h-[38px] px-gutter-md rounded-md bg-surface-container border border-outline text-on-surface-variant font-label text-label-sm hover:border-primary hover:text-on-surface transition-colors active:scale-95 disabled:opacity-50"
                          >
                            <ImagePlus className="w-4 h-4" aria-hidden="true" />
                            <span>Galería</span>
                          </button>
                        </div>
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Nota de contexto opcional para atacar calorías ocultas */}
            <div className="flex flex-col gap-gutter-xs">
              <label
                htmlFor="plate-context-note"
                className="font-label text-label-sm text-on-surface-variant"
              >
                Pista opcional (mejora mucho la precisión)
              </label>
              <input
                id="plate-context-note"
                type="text"
                disabled={analyzing}
                value={contextNote}
                onChange={(e) => setContextNote(e.target.value)}
                placeholder="Ej. Cazuela de posta, sin aceite extra, 1/2 marraqueta..."
                className="w-full min-h-[42px] px-gutter-md rounded-md bg-surface-container-high border border-outline font-body text-body-md text-on-surface placeholder:text-on-surface-variant focus:outline-none focus:border-primary"
              />
              <div className="flex items-center gap-1.5 flex-wrap pt-0.5">
                {QUICK_CONTEXT_CHIPS.map((chip) => {
                  const active = contextNote.toLowerCase().includes(chip.toLowerCase());
                  return (
                    <button
                      key={chip}
                      type="button"
                      disabled={analyzing}
                      onClick={() => toggleContextChip(chip)}
                      className={`min-h-[30px] px-2.5 rounded-full border font-label text-label-sm transition-colors ${
                        active
                          ? 'bg-primary-container border-primary text-on-primary-container'
                          : 'bg-surface-container-high border-outline text-on-surface-variant hover:text-on-surface'
                      }`}
                    >
                      {active ? '✓ ' : '+ '}
                      {chip}
                    </button>
                  );
                })}
              </div>
            </div>

            {errorMsg && (
              <div className="rounded-md bg-error/10 border border-error/40 px-gutter-md py-gutter-sm flex items-start gap-gutter-xs">
                <AlertTriangle className="w-4 h-4 text-error shrink-0 mt-0.5" aria-hidden="true" />
                <p className="font-body text-body-sm text-error">{errorMsg}</p>
              </div>
            )}

            {/* Botón principal de análisis */}
            <button
              type="button"
              disabled={analyzing || orderedPhotos.length === 0}
              onClick={() => void handleAnalyze()}
              className="w-full inline-flex items-center justify-center gap-2 min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg hover:bg-on-primary-container transition-colors disabled:opacity-40 active:scale-[0.99]"
            >
              {analyzing ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin" aria-hidden="true" />
                  <span>
                    Analizando {orderedPhotos.length === 1 ? 'foto' : `${orderedPhotos.length} ángulos`}...
                  </span>
                </>
              ) : (
                <>
                  <Sparkles className="w-5 h-5" aria-hidden="true" />
                  <span>
                    {orderedPhotos.length <= 1
                      ? 'Analizar plato'
                      : `Analizar plato (${orderedPhotos.length} ángulos)`}
                  </span>
                </>
              )}
            </button>
          </div>
        )}

        {/* ================= ESTADO 2: REVISIÓN Y EDICIÓN ================= */}
        {apiKey && analysis && (
          <div className="flex flex-col gap-gutter-md">
            {/* Miniaturas + volver a fotos */}
            <div className="flex items-center justify-between gap-gutter-sm">
              <div className="flex items-center gap-2">
                {orderedPhotos.map((p) => (
                  <img
                    key={p.id}
                    src={p.dataUrl}
                    alt={PHOTO_ANGLE_META[p.angle].shortLabel}
                    className="w-12 h-12 rounded-md object-cover border border-outline"
                  />
                ))}
              </div>
              <button
                type="button"
                onClick={() => {
                  setAnalysis(null);
                  setErrorMsg(null);
                }}
                className="inline-flex items-center gap-1.5 min-h-[36px] px-gutter-sm rounded-md bg-surface-container-high border border-outline font-label text-label-sm text-on-surface-variant hover:border-primary hover:text-on-surface transition-colors"
              >
                <ArrowLeft className="w-3.5 h-3.5" aria-hidden="true" />
                <span>Cambiar fotos</span>
              </button>
            </div>

            {/* Nombre del plato + confianza + explicación */}
            <div className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between gap-2 flex-wrap">
                <span className={`px-2.5 py-0.5 rounded-full border font-label text-[11px] ${confidenceBadge.cls}`}>
                  {confidenceBadge.label}
                </span>
                <span className="font-mono text-[10px] text-on-surface-variant">
                  {analysis.modelUsed}
                </span>
              </div>

              <input
                type="text"
                aria-label="Nombre del plato"
                value={dishName}
                onChange={(e) => setDishName(e.target.value)}
                className="w-full min-h-[42px] px-gutter-md rounded-md bg-surface-container-high border border-outline font-title text-title-md text-on-surface focus:outline-none focus:border-primary"
              />

              <p className="font-body text-body-sm text-on-surface-variant text-pretty">
                {analysis.portionBasis}
                {analysis.notes ? ` ${analysis.notes}` : ''}
              </p>
            </div>

            {/* Selector de horario */}
            <div
              role="group"
              aria-label="Horario de comida"
              className="flex items-center gap-gutter-sm overflow-x-auto no-scrollbar"
            >
              {MEAL_SLOTS_ORDER.map((itemSlot) => {
                const selected = slot === itemSlot;
                return (
                  <button
                    key={itemSlot}
                    type="button"
                    aria-pressed={selected}
                    onClick={() => setSlot(itemSlot)}
                    className={`shrink-0 min-h-[36px] px-gutter-md rounded-full font-label text-label-md transition-colors ${
                      selected
                        ? 'bg-primary-container border border-primary text-on-primary-container'
                        : 'bg-surface-container-high border border-outline text-on-surface-variant hover:text-on-surface'
                    }`}
                  >
                    {MEAL_SLOT_LABELS[itemSlot]}
                  </button>
                );
              })}
            </div>

            {/* Escalador global 0.5x – 1.5x */}
            <div className="flex flex-col gap-gutter-xs">
              <div className="flex items-center justify-between">
                <span className="font-label text-label-sm text-on-surface-variant">
                  Ajuste rápido de porción global
                </span>
                {(customEdited || scale !== 1) && (
                  <button
                    type="button"
                    onClick={() => applyScale(1)}
                    className="inline-flex items-center gap-1 font-label text-label-sm text-primary hover:underline"
                  >
                    <RotateCcw className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Restablecer 1×</span>
                  </button>
                )}
              </div>

              <div role="group" aria-label="Escala global" className="grid grid-cols-5 gap-gutter-xs">
                {SCALE_PRESETS.map((preset) => {
                  const active = !customEdited && scale === preset;
                  return (
                    <button
                      key={preset}
                      type="button"
                      aria-pressed={active}
                      onClick={() => applyScale(preset)}
                      className={`min-h-[38px] rounded-md font-label text-label-md tabular-nums transition-colors ${
                        active
                          ? 'bg-primary border border-primary text-on-primary'
                          : 'bg-surface-container-high border border-outline text-on-surface hover:border-primary'
                      }`}
                    >
                      {preset}×
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Ingredientes detectados editables */}
            <div className="bg-surface-container-high border border-outline rounded-md divide-y divide-outline-variant overflow-hidden">
              {computedRows.map((row) => (
                <div
                  key={row.id}
                  className="flex items-center justify-between gap-gutter-xs px-gutter-md py-gutter-sm"
                >
                  <div className="min-w-0 flex-1">
                    <p className="font-body text-body-md text-on-surface truncate">
                      {row.base.nombre}
                    </p>
                    <p className="font-body text-body-sm text-on-surface-variant tabular-nums">
                      {formatKcal(row.kcal)} kcal ·{' '}
                      <span className="text-primary">{formatMacroG(row.proteinaG)}g P</span> ·{' '}
                      {formatMacroG(row.carbohidratosG)}g C · {formatMacroG(row.grasasG)}g G
                    </p>
                  </div>

                  <div className="flex items-center gap-1 shrink-0 bg-surface-container border border-outline rounded-md px-2 focus-within:border-primary">
                    <input
                      type="number"
                      inputMode="decimal"
                      step={row.base.unidad === 'unidad' ? '0.5' : '5'}
                      min="0"
                      aria-label={`Cantidad de ${row.base.nombre}`}
                      value={row.qtyText}
                      onChange={(e) => handleRowQtyChange(row.id, e.target.value)}
                      className="w-14 min-h-[36px] bg-transparent border-0 text-right font-title text-body-md text-on-surface tabular-nums focus:outline-none p-0"
                    />
                    <span className="font-label text-label-sm text-on-surface-variant">
                      {row.base.unidad === 'unidad' ? 'u' : row.base.unidad}
                    </span>
                  </div>

                  <button
                    type="button"
                    onClick={() => handleRemoveRow(row.id)}
                    aria-label={`Quitar ${row.base.nombre}`}
                    className="inline-flex items-center justify-center w-8 h-8 rounded-md text-on-surface-variant hover:text-error transition-colors shrink-0"
                  >
                    <Trash2 className="w-4 h-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>

            {/* Agregar ingrediente oculto / faltante desde catálogo */}
            {existingFoods.length > 0 && (
              <div className="flex flex-col gap-gutter-xs">
                {!showExtraPicker ? (
                  <button
                    type="button"
                    onClick={() => setShowExtraPicker(true)}
                    className="self-start inline-flex items-center gap-1.5 font-label text-label-sm text-primary hover:underline"
                  >
                    <Plus className="w-3.5 h-3.5" aria-hidden="true" />
                    <span>Agregar ingrediente faltante del catálogo</span>
                  </button>
                ) : (
                  <div className="bg-surface-container-high border border-outline rounded-md p-gutter-sm flex flex-col gap-gutter-xs">
                    <div className="flex items-center justify-between">
                      <span className="font-label text-label-sm text-on-surface-variant">
                        Añadir del catálogo
                      </span>
                      <button
                        type="button"
                        onClick={() => setShowExtraPicker(false)}
                        className="text-on-surface-variant hover:text-on-surface p-1"
                        aria-label="Cancelar agregar ingrediente"
                      >
                        <X className="w-3.5 h-3.5" aria-hidden="true" />
                      </button>
                    </div>
                    <div className="flex items-center gap-gutter-xs">
                      <select
                        value={extraFoodId}
                        onChange={(e) => {
                          setExtraFoodId(e.target.value);
                          const f = existingFoods.find((item) => String(item.id) === e.target.value);
                          if (f) setExtraQty(f.unidadBase === 'unidad' ? '1' : '100');
                        }}
                        aria-label="Alimento del catálogo"
                        className="flex-1 min-w-0 min-h-[38px] px-2 rounded-md bg-surface-container border border-outline font-body text-body-sm text-on-surface focus:outline-none focus:border-primary"
                      >
                        {existingFoods.map((f) => (
                          <option key={f.id} value={f.id}>
                            {f.nombre}
                          </option>
                        ))}
                      </select>
                      <input
                        type="number"
                        inputMode="decimal"
                        min="1"
                        step={selectedExtraFood?.unidadBase === 'unidad' ? '0.5' : '5'}
                        value={extraQty}
                        onChange={(e) => setExtraQty(e.target.value)}
                        aria-label="Cantidad a agregar"
                        className="w-16 min-h-[38px] px-2 rounded-md bg-surface-container border border-outline text-right font-title text-body-sm text-on-surface tabular-nums focus:outline-none focus:border-primary"
                      />
                      <button
                        type="button"
                        onClick={handleAddExtraCatalogIngredient}
                        className="shrink-0 min-h-[38px] px-3 rounded-md bg-primary text-on-primary font-label text-label-sm"
                      >
                        Sumar
                      </button>
                    </div>
                  </div>
                )}
              </div>
            )}

            {/* Totales en vivo */}
            <div className="bg-surface-container-high border border-outline rounded-md p-gutter-md flex flex-col gap-gutter-sm">
              <p className="font-label text-label-lg text-on-surface tabular-nums text-center flex flex-wrap items-center justify-center gap-x-2 gap-y-1">
                <span className="text-secondary">{formatKcal(totals.kcal)} kcal</span>
                <span className="text-on-surface-variant" aria-hidden="true">|</span>
                <span className="text-primary">{formatMacroG(totals.prot)}g Prot</span>
                <span className="text-on-surface-variant" aria-hidden="true">|</span>
                <span className="text-on-surface">{formatMacroG(totals.carbs)}g Carb</span>
                <span className="text-on-surface-variant" aria-hidden="true">|</span>
                <span className="text-on-surface">{formatMacroG(totals.fats)}g Grasa</span>
              </p>
              <MacroSplitBar
                proteinaG={totals.prot}
                carbohidratosG={totals.carbs}
                grasasG={totals.fats}
                showLabels
              />
            </div>

            {errorMsg && (
              <p className="font-body text-body-sm text-error text-center">{errorMsg}</p>
            )}

            {/* CTAs finales */}
            <div className="flex flex-col gap-gutter-sm">
              <button
                type="button"
                disabled={submitting || totals.kcal <= 0}
                onClick={() => void handleSave(false)}
                className="w-full min-h-[48px] px-gutter-lg rounded-md bg-primary text-on-primary font-label text-label-lg transition-colors hover:bg-on-primary-container disabled:opacity-40"
              >
                {submitting ? 'Registrando...' : MEAL_SLOT_CTA[slot]}
              </button>

              <button
                type="button"
                disabled={submitting || totals.kcal <= 0}
                onClick={() => void handleSave(true)}
                className="w-full inline-flex items-center justify-center gap-2 min-h-[44px] px-gutter-lg rounded-md bg-surface-container-high border border-outline text-on-surface font-label text-label-md hover:border-primary hover:text-primary transition-colors disabled:opacity-40"
              >
                <BookmarkPlus className="w-4 h-4" aria-hidden="true" />
                <span>Registrar y guardar en Mis menús</span>
              </button>
            </div>
          </div>
        )}
      </section>
    </div>
  );
}
