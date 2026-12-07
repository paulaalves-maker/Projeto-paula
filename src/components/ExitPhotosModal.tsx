import { useEffect, useState } from 'react';
import { CheckCircle2, Clock, PackageMinus, X } from 'lucide-react';
import {
  addExitPhotos,
  deleteExitPhoto,
  subscribeExitPhotos,
} from '../services/inventoryService';
import {
  ItemExit,
  ItemPhoto,
  ItemPhotoInput,
  MOTIVO_SAIDA_LABELS,
  PHOTO_LIMITS,
  TIPO_PLANILHA_LABELS,
  formatIsoToBrDate,
  formatNumberPtBr,
  normalizeStatusRecolhimento,
  normalizeTipoPlanilha,
} from '../types/inventory';
import { ItemPhotosSection } from './ItemPhotosSection';

interface ExitPhotosModalProps {
  exit: ItemExit | null;
  currentUid: string;
  authorName: string;
  isAdmin: boolean;
  onClose: () => void;
  onNotify?: (msg: string) => void;
}

export function ExitPhotosModal({
  exit,
  currentUid,
  authorName,
  isAdmin,
  onClose,
  onNotify,
}: ExitPhotosModalProps) {
  const [photos, setPhotos] = useState<ItemPhoto[]>([]);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    if (!exit) {
      setPhotos([]);
      setLoading(false);
      return;
    }

    setLoading(true);
    const unsub = subscribeExitPhotos(
      exit.id,
      (nextPhotos) => {
        setPhotos(nextPhotos);
        setLoading(false);
      },
      () => {
        setLoading(false);
      },
    );
    return () => unsub();
  }, [exit]);

  useEffect(() => {
    if (!exit) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [exit, onClose]);

  if (!exit) return null;

  const isRecolhido = normalizeStatusRecolhimento(exit.statusRecolhimento) === 'recolhido';

  async function handleUploadPhotos(newPhotos: ItemPhotoInput[]) {
    if (!exit) return;
    await addExitPhotos(
      exit.id,
      currentUid,
      authorName || 'Operador',
      photos.length,
      newPhotos,
    );
    onNotify?.(
      newPhotos.length === 1
        ? 'Foto anexada à saída do item.'
        : `${newPhotos.length} fotos anexadas à saída do item.`,
    );
  }

  async function handleDeletePhoto(photo: ItemPhoto) {
    if (!exit) return;
    await deleteExitPhoto(exit.id, photo.id, Math.max(0, photos.length - 1));
    onNotify?.('Foto da saída removida.');
  }

  return (
    <div
      className="fixed inset-0 z-50 bg-slate-900/40 flex items-center justify-center p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label={`Fotos da saída de ${exit.descricao || 'item'}`}
      onClick={onClose}
    >
      <div
        className="relative w-full max-w-2xl bg-white border border-slate-200 rounded-xl p-6 my-8 space-y-5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-4 pb-4 border-b border-slate-100">
          <div className="flex items-start gap-2.5 min-w-0">
            <PackageMinus className="w-5 h-5 text-blue-700 shrink-0 mt-0.5" />
            <div className="min-w-0">
              <div className="text-xs text-slate-500 flex flex-wrap items-center gap-1.5">
                <span>{TIPO_PLANILHA_LABELS[normalizeTipoPlanilha(exit.tipoPlanilha)]}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono">{formatIsoToBrDate(exit.dataSaida)}</span>
                <span aria-hidden="true">·</span>
                <span className="font-mono font-semibold text-red-700 tabular-nums">
                  -{formatNumberPtBr(exit.quantidadeSaida)} {exit.unidade || ''}
                </span>
              </div>
              <h2 className="font-display text-base font-semibold text-slate-900 truncate mt-0.5">
                {exit.descricao || 'Sem descrição'}
              </h2>
            </div>
          </div>

          <button
            type="button"
            onClick={onClose}
            aria-label="Fechar fotos da saída"
            className="p-1.5 text-slate-400 hover:text-slate-900 rounded-md shrink-0 cursor-pointer"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <div className="bg-slate-50 border border-slate-200 rounded-lg px-3.5 py-2.5 text-xs flex flex-wrap items-center justify-between gap-2">
          <div className="text-slate-600 flex flex-wrap items-center gap-x-2 gap-y-1">
            <span className="font-mono">Lote {exit.lote || '—'}</span>
            <span aria-hidden="true">·</span>
            <span>{MOTIVO_SAIDA_LABELS[exit.motivoSaida]}</span>
            <span aria-hidden="true">·</span>
            <span>Solic.: {exit.responsavel}</span>
          </div>
          {isRecolhido ? (
            <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
              <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
              <span>Recolhido por {exit.recolhidoPor}</span>
            </span>
          ) : (
            <span className="inline-flex items-center gap-1 font-medium text-amber-700">
              <Clock className="w-3.5 h-3.5 shrink-0" />
              <span>Aguardando recolhimento</span>
            </span>
          )}
        </div>

        <ItemPhotosSection
          mode="saved"
          title="Fotos da Saída"
          emptyTitle="Nenhuma foto anexada a esta saída"
          emptyHint={`Clique para selecionar imagens ou fotografar a retirada, palete ou carregamento (até ${PHOTO_LIMITS.maxPerItem} fotos)`}
          limitExceededMessage={`Limite máximo de ${PHOTO_LIMITS.maxPerItem} fotos por saída atingido.`}
          photos={photos}
          loading={loading}
          currentUid={currentUid}
          isAdmin={isAdmin}
          onUploadPhotos={handleUploadPhotos}
          onDeletePhoto={handleDeletePhoto}
        />

        <div className="flex justify-end pt-3 border-t border-slate-100">
          <button
            type="button"
            onClick={onClose}
            className="px-4 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors cursor-pointer"
          >
            Fechar
          </button>
        </div>
      </div>
    </div>
  );
}
