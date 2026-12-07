import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  ChevronLeft,
  ChevronRight,
  Download,
  ImagePlus,
  Trash2,
  X,
} from 'lucide-react';
import { ItemPhoto, ItemPhotoInput, PHOTO_LIMITS } from '../types/inventory';
import { compressImageFile } from '../utils/imageCompression';

interface CommonPhotosProps {
  title?: string;
  emptyTitle?: string;
  emptyHint?: string;
  captionPlaceholder?: string;
  limitExceededMessage?: string;
}

interface SavedPhotosProps extends CommonPhotosProps {
  mode: 'saved';
  photos: ItemPhoto[];
  loading?: boolean;
  currentUid: string;
  isAdmin: boolean;
  onUploadPhotos: (newPhotos: ItemPhotoInput[]) => Promise<void>;
  onDeletePhoto: (photo: ItemPhoto) => Promise<void>;
}

interface StagedPhotosProps extends CommonPhotosProps {
  mode: 'staged';
  photos: ItemPhotoInput[];
  onAddPhotos: (newPhotos: ItemPhotoInput[]) => void;
  onRemovePhoto: (index: number) => void;
  onUpdateCaption: (index: number, legenda: string) => void;
}

type ItemPhotosSectionProps = SavedPhotosProps | StagedPhotosProps;

export function ItemPhotosSection(props: ItemPhotosSectionProps) {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [processing, setProcessing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [lightboxIndex, setLightboxIndex] = useState<number | null>(null);

  const count = props.photos.length;
  const remaining = Math.max(0, PHOTO_LIMITS.maxPerItem - count);

  useEffect(() => {
    if (lightboxIndex === null) return;
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setLightboxIndex(null);
      } else if (e.key === 'ArrowRight' && count > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev + 1) % count));
      } else if (e.key === 'ArrowLeft' && count > 1) {
        setLightboxIndex((prev) => (prev === null ? null : (prev - 1 + count) % count));
      }
    }
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [lightboxIndex, count]);

  useEffect(() => {
    if (lightboxIndex !== null && lightboxIndex >= count) {
      setLightboxIndex(count > 0 ? count - 1 : null);
    }
  }, [lightboxIndex, count]);

  async function handleFilesSelected(fileList: FileList | null) {
    if (!fileList || fileList.length === 0) return;
    setErrorMsg(null);

    if (remaining <= 0) {
      setErrorMsg(
        props.limitExceededMessage ||
          `Limite máximo de ${PHOTO_LIMITS.maxPerItem} fotos por registro atingido.`,
      );
      return;
    }

    const files = Array.from(fileList).slice(0, remaining);
    setProcessing(true);
    try {
      const compressed: ItemPhotoInput[] = [];
      for (const file of files) {
        const item = await compressImageFile(file);
        compressed.push(item);
      }

      if (props.mode === 'saved') {
        await props.onUploadPhotos(compressed);
      } else {
        props.onAddPhotos(compressed);
      }
    } catch (err) {
      setErrorMsg(
        err instanceof Error ? err.message : 'Não foi possível processar a imagem selecionada.',
      );
    } finally {
      setProcessing(false);
      if (fileInputRef.current) {
        fileInputRef.current.value = '';
      }
    }
  }

  function renderLightbox() {
    if (lightboxIndex === null || lightboxIndex < 0 || lightboxIndex >= count) return null;
    const active = props.photos[lightboxIndex];
    const isSaved = props.mode === 'saved';
    const savedPhoto = isSaved ? (active as ItemPhoto) : null;

    return (
      <div
        role="dialog"
        aria-modal="true"
        aria-label={`Visualização da foto ${lightboxIndex + 1} de ${count}`}
        className="fixed inset-0 z-50 bg-slate-950/90 flex flex-col justify-between p-4 sm:p-6"
        onClick={() => setLightboxIndex(null)}
      >
        <div
          className="flex items-center justify-between gap-4 text-white"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="min-w-0">
            <p className="text-sm font-semibold truncate">{active.nomeArquivo}</p>
            <p className="text-xs text-slate-300 font-mono tabular-nums">
              {lightboxIndex + 1} / {count}
              {savedPhoto?.autorNome ? ` · ${savedPhoto.autorNome}` : ''}
            </p>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <a
              href={active.dataUrl}
              download={active.nomeArquivo || 'avaria.jpg'}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-white/10 hover:bg-white/20 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar</span>
            </a>
            <button
              type="button"
              onClick={() => setLightboxIndex(null)}
              aria-label="Fechar visualização da foto"
              className="p-2 text-slate-300 hover:text-white hover:bg-white/10 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-5 h-5" />
            </button>
          </div>
        </div>

        <div
          className="flex-1 min-h-0 flex items-center justify-center relative py-4"
          onClick={(e) => e.stopPropagation()}
        >
          {count > 1 && (
            <button
              type="button"
              onClick={() => setLightboxIndex((lightboxIndex - 1 + count) % count)}
              aria-label="Foto anterior"
              className="absolute left-1 sm:left-3 p-2.5 text-white bg-slate-900/70 hover:bg-slate-900 border border-white/15 rounded-lg transition-colors cursor-pointer"
            >
              <ChevronLeft className="w-5 h-5" />
            </button>
          )}

          <img
            src={active.dataUrl}
            alt={active.legenda || active.nomeArquivo || 'Foto do item avariado'}
            className="max-h-full max-w-full object-contain rounded-lg border border-white/10 bg-slate-900"
          />

          {count > 1 && (
            <button
              type="button"
              onClick={() => setLightboxIndex((lightboxIndex + 1) % count)}
              aria-label="Próxima foto"
              className="absolute right-1 sm:right-3 p-2.5 text-white bg-slate-900/70 hover:bg-slate-900 border border-white/15 rounded-lg transition-colors cursor-pointer"
            >
              <ChevronRight className="w-5 h-5" />
            </button>
          )}
        </div>

        {active.legenda && (
          <div
            className="max-w-xl mx-auto text-center text-xs text-slate-200 bg-slate-900/80 border border-white/10 rounded-lg px-3.5 py-2"
            onClick={(e) => e.stopPropagation()}
          >
            {active.legenda}
          </div>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-2.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <Camera className="w-3.5 h-3.5 text-slate-500 shrink-0" />
          <h3 className="text-xs font-semibold text-slate-900">
            {props.title || 'Fotos da Avaria'}{' '}
            <span className="font-mono font-normal text-slate-500 tabular-nums">
              ({count}/{PHOTO_LIMITS.maxPerItem})
            </span>
          </h3>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept="image/jpeg,image/png,image/webp,image/*"
          multiple
          onChange={(e) => handleFilesSelected(e.target.files)}
          className="hidden"
        />

        <button
          type="button"
          disabled={processing || remaining <= 0}
          onClick={() => fileInputRef.current?.click()}
          className="inline-flex items-center gap-1.5 px-2.5 py-1.5 text-xs font-semibold text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          <ImagePlus className="w-3.5 h-3.5" />
          <span>{processing ? 'Processando...' : 'Adicionar fotos'}</span>
        </button>
      </div>

      {errorMsg && (
        <div
          role="alert"
          className="flex items-center gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
        >
          <AlertCircle className="w-3.5 h-3.5 shrink-0" />
          <span>{errorMsg}</span>
        </div>
      )}

      {props.mode === 'saved' && props.loading ? (
        <div className="grid grid-cols-3 gap-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="aspect-square rounded-lg bg-slate-100 animate-pulse" />
          ))}
        </div>
      ) : count === 0 ? (
        <button
          type="button"
          disabled={processing}
          onClick={() => fileInputRef.current?.click()}
          className="w-full py-5 px-4 border border-dashed border-slate-300 rounded-lg bg-slate-50/60 hover:bg-slate-50 hover:border-slate-400 transition-colors text-center space-y-1 cursor-pointer"
        >
          <p className="text-xs font-medium text-slate-700">
            {props.emptyTitle || 'Nenhuma foto anexada a este item avariado'}
          </p>
          <p className="text-[11px] text-slate-500">
            {props.emptyHint ||
              `Clique para selecionar imagens ou fotografar pelo celular (até ${PHOTO_LIMITS.maxPerItem} fotos)`}
          </p>
        </button>
      ) : props.mode === 'staged' ? (
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {props.photos.map((photo, idx) => (
            <div
              key={`${photo.nomeArquivo}_${idx}`}
              className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
            >
              <div className="relative aspect-[4/3] bg-slate-100 overflow-hidden group">
                <button
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="w-full h-full block cursor-zoom-in"
                >
                  <img
                    src={photo.dataUrl}
                    alt={photo.legenda || photo.nomeArquivo}
                    className="w-full h-full object-cover"
                  />
                </button>
                <button
                  type="button"
                  onClick={() => props.onRemovePhoto(idx)}
                  aria-label={`Remover foto ${photo.nomeArquivo}`}
                  className="absolute top-1.5 right-1.5 p-1 bg-slate-900/75 hover:bg-red-600 text-white rounded-md transition-colors cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </div>
              <div className="p-2 border-t border-slate-100">
                <input
                  type="text"
                  maxLength={PHOTO_LIMITS.maxCaption}
                  value={photo.legenda || ''}
                  onChange={(e) => props.onUpdateCaption(idx, e.target.value)}
                  placeholder={props.captionPlaceholder || 'Legenda opcional da avaria...'}
                  className="w-full px-2 py-1 text-xs text-slate-800 bg-slate-50 border border-slate-200 rounded focus:outline-none focus:bg-white focus:border-blue-700"
                />
              </div>
            </div>
          ))}
        </div>
      ) : (
        <div className="grid grid-cols-2 sm:grid-cols-3 gap-2.5">
          {props.photos.map((photo, idx) => {
            const canDelete = props.isAdmin || photo.ownerId === props.currentUid;
            const isConfirming = confirmDeleteId === photo.id;
            const isDeleting = deletingId === photo.id;

            return (
              <div
                key={photo.id}
                className="border border-slate-200 rounded-lg overflow-hidden bg-white flex flex-col"
              >
                <button
                  type="button"
                  onClick={() => setLightboxIndex(idx)}
                  className="relative aspect-square bg-slate-100 overflow-hidden block w-full cursor-zoom-in group"
                >
                  <img
                    src={photo.dataUrl}
                    alt={photo.legenda || photo.nomeArquivo}
                    className="w-full h-full object-cover group-hover:scale-[1.02] transition-transform duration-150"
                  />
                </button>
                <div className="px-2 py-1.5 border-t border-slate-100 flex items-center justify-between gap-1 text-[11px]">
                  <span className="text-slate-600 truncate" title={photo.autorNome}>
                    {photo.autorNome}
                  </span>
                  {canDelete && (
                    isConfirming ? (
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          disabled={isDeleting}
                          onClick={async () => {
                            setDeletingId(photo.id);
                            try {
                              await props.onDeletePhoto(photo);
                              setConfirmDeleteId(null);
                            } finally {
                              setDeletingId(null);
                            }
                          }}
                          className="text-red-700 font-semibold hover:underline cursor-pointer"
                        >
                          {isDeleting ? '...' : 'Confirmar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteId(null)}
                          className="text-slate-400 hover:text-slate-700 cursor-pointer"
                        >
                          Não
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteId(photo.id)}
                        aria-label={`Excluir foto ${photo.nomeArquivo}`}
                        className="p-0.5 text-slate-400 hover:text-red-700 rounded cursor-pointer shrink-0"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    )
                  )}
                </div>
              </div>
            );
          })}
        </div>
      )}

      {renderLightbox()}
    </div>
  );
}
