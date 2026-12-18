import React, { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Check,
  CheckCircle2,
  FileText,
  Plus,
  RotateCcw,
  Save,
  Upload,
  X,
} from 'lucide-react';
import { addItemPhotos, deleteItemPhoto, subscribeItemPhotos } from '../services/inventoryService';
import {
  ETAPA_KANBAN_LABELS,
  ETAPA_KANBAN_ORDER,
  EtapaKanban,
  ExpiredItem,
  ExpiredItemInput,
  FIELD_LIMITS,
  ItemPhoto,
  ItemPhotoInput,
  STANDARD_UNITS,
  STATUS_LABELS,
  StatusTratativa,
  TIPO_PLANILHA_LABELS,
  TipoPlanilha,
  formatExpirationStatus,
  formatIsoToBrDate,
  formatNumberPtBr,
  normalizeObservacaoStatus,
  normalizeTipoPlanilha,
  validateExpiredItemInput,
} from '../types/inventory';
import {
  ExtractedNfProduct,
  NfPdfExtractionResult,
  extractProductsFromNfPdf,
} from '../utils/nfPdfExtractor';
import { ItemPhotosSection } from './ItemPhotosSection';

interface ManualEntryFormProps {
  activePlanilha: TipoPlanilha;
  editingItem?: ExpiredItem | null;
  knownLocations: string[];
  knownSuppliers?: string[];
  canManageStatus?: boolean;
  currentUid?: string;
  currentUserLabel?: string;
  isAdmin?: boolean;
  onNotify?: (msg: string) => void;
  onSubmit: (data: ExpiredItemInput, stagedPhotos?: ItemPhotoInput[]) => Promise<void>;
  onSubmitBatch?: (items: ExpiredItemInput[]) => Promise<void>;
  onCancel?: () => void;
}

interface NfBatchRow {
  id: string;
  selected: boolean;
  descricao: string;
  marca: string;
  fornecedor: string;
  unidade: string;
  lote: string;
  dataValidade: string;
  saldoText: string;
  ruaPalete: string;
  observacoes: string;
  errors: Partial<Record<keyof ExpiredItemInput, string>>;
}

const EMPTY_FORM: ExpiredItemInput = {
  descricao: '',
  marca: '',
  fornecedor: '',
  unidade: '',
  lote: '',
  dataValidade: '',
  saldoAtual: 0,
  ruaPalete: '',
  statusTratativa: 'nenhuma',
  etapaKanban: 'lote_ajustado',
  observacoes: '',
};

export function ManualEntryForm({
  activePlanilha,
  editingItem,
  knownLocations,
  knownSuppliers = [],
  canManageStatus = true,
  currentUid = '',
  currentUserLabel = 'Operador',
  isAdmin = false,
  onNotify,
  onSubmit,
  onSubmitBatch,
  onCancel,
}: ManualEntryFormProps) {
  const effectivePlanilha = editingItem
    ? normalizeTipoPlanilha(editingItem.tipoPlanilha)
    : activePlanilha;
  const planilhaLabel = TIPO_PLANILHA_LABELS[effectivePlanilha];
  const validadeRequired =
    effectivePlanilha === 'vencidos' || effectivePlanilha === 'vencidos_kasinq';
  const isAvariados = effectivePlanilha === 'avariados';
  const [form, setForm] = useState<ExpiredItemInput>(EMPTY_FORM);
  const [saldoText, setSaldoText] = useState<string>('');
  const [errors, setErrors] = useState<Partial<Record<keyof ExpiredItemInput, string>>>({});
  const [submitting, setSubmitting] = useState(false);
  const [keepAdding, setKeepAdding] = useState(true);
  const [savedBanner, setSavedBanner] = useState<string | null>(null);
  const [submitError, setSubmitError] = useState<string | null>(null);
  const [stagedPhotos, setStagedPhotos] = useState<ItemPhotoInput[]>([]);
  const [savedPhotos, setSavedPhotos] = useState<ItemPhoto[]>([]);
  const [loadingSavedPhotos, setLoadingSavedPhotos] = useState(false);

  const nfFileInputRef = useRef<HTMLInputElement>(null);
  const [parsingPdf, setParsingPdf] = useState(false);
  const [pdfError, setPdfError] = useState<string | null>(null);
  const [nfResult, setNfResult] = useState<NfPdfExtractionResult | null>(null);
  const [nfMode, setNfMode] = useState<'single' | 'batch'>('single');
  const [nfBatchRows, setNfBatchRows] = useState<NfBatchRow[]>([]);
  const [batchLocationAll, setBatchLocationAll] = useState('');
  const [selectedNfProductId, setSelectedNfProductId] = useState<string | null>(null);
  const [registeredNfIds, setRegisteredNfIds] = useState<Set<string>>(new Set());
  const [draggingPdf, setDraggingPdf] = useState(false);

  useEffect(() => {
    if (editingItem) {
      setForm({
        descricao: editingItem.descricao,
        marca: editingItem.marca || '',
        fornecedor: editingItem.fornecedor || '',
        unidade: editingItem.unidade,
        lote: editingItem.lote,
        dataValidade: editingItem.dataValidade,
        saldoAtual: editingItem.saldoAtual,
        ruaPalete: editingItem.ruaPalete,
        statusTratativa: normalizeObservacaoStatus(editingItem.statusTratativa),
        etapaKanban: editingItem.etapaKanban || 'lote_ajustado',
        observacoes: editingItem.observacoes || '',
      });
      setSaldoText(String(editingItem.saldoAtual));
      setErrors({});
      setSavedBanner(null);
      setStagedPhotos([]);
    } else {
      setForm(EMPTY_FORM);
      setSaldoText('');
      setErrors({});
    }
  }, [editingItem]);

  useEffect(() => {
    if (!isAvariados) {
      setStagedPhotos([]);
    }
  }, [isAvariados]);

  useEffect(() => {
    if (!editingItem || !isAvariados) {
      setSavedPhotos([]);
      setLoadingSavedPhotos(false);
      return;
    }
    setLoadingSavedPhotos(true);
    const unsub = subscribeItemPhotos(
      editingItem.id,
      (next) => {
        setSavedPhotos(next);
        setLoadingSavedPhotos(false);
      },
      () => setLoadingSavedPhotos(false),
    );
    return () => unsub();
  }, [editingItem, isAvariados]);

  function handleFieldChange<K extends keyof ExpiredItemInput>(field: K, value: ExpiredItemInput[K]) {
    setForm((prev) => ({ ...prev, [field]: value }));
    if (errors[field]) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next[field];
        return next;
      });
    }
  }

  function handleSaldoChange(raw: string) {
    setSaldoText(raw);
    const normalized = raw.replace(',', '.');
    const num = normalized.trim() === '' ? Number.NaN : Number(normalized);
    setForm((prev) => ({ ...prev, saldoAtual: num }));
    if (errors.saldoAtual) {
      setErrors((prev) => {
        const next = { ...prev };
        delete next.saldoAtual;
        return next;
      });
    }
  }

  function applyNfProduct(product: ExtractedNfProduct, nfNumero?: string, emitente?: string) {
    setSelectedNfProductId(product.id);
    setForm((prev) => ({
      ...prev,
      descricao: product.descricao,
      fornecedor: emitente ? emitente.slice(0, FIELD_LIMITS.fornecedorMax) : prev.fornecedor,
      unidade: product.unidade,
      lote: product.lote,
      dataValidade: product.dataValidade,
      saldoAtual: product.saldoAtual ?? 0,
      observacoes:
        !prev.observacoes || prev.observacoes.startsWith('NF ')
          ? nfNumero
            ? `NF ${nfNumero}`
            : ''
          : prev.observacoes,
    }));
    setSaldoText(product.saldoAtual !== null ? String(product.saldoAtual) : '');
    setErrors({});
    setSavedBanner(null);
  }

  function buildBatchRows(result: NfPdfExtractionResult): NfBatchRow[] {
    const defaultObs = result.nfNumero ? `NF ${result.nfNumero}` : '';
    const defaultFornecedor = (result.emitente || '').slice(0, FIELD_LIMITS.fornecedorMax);
    return result.products.map((p) => ({
      id: p.id,
      selected: true,
      descricao: p.descricao,
      marca: '',
      fornecedor: defaultFornecedor,
      unidade: p.unidade,
      lote: p.lote,
      dataValidade: p.dataValidade,
      saldoText: p.saldoAtual !== null ? String(p.saldoAtual) : '',
      ruaPalete: form.ruaPalete || '',
      observacoes: defaultObs,
      errors: {},
    }));
  }

  function clearNfExtraction() {
    setNfResult(null);
    setNfMode('single');
    setNfBatchRows([]);
    setBatchLocationAll('');
    setSelectedNfProductId(null);
    setRegisteredNfIds(new Set());
    setPdfError(null);
    setSubmitError(null);
    if (nfFileInputRef.current) {
      nfFileInputRef.current.value = '';
    }
  }

  function updateBatchRow(
    rowId: string,
    patch: Partial<Omit<NfBatchRow, 'id' | 'errors'>>,
  ) {
    setNfBatchRows((prev) =>
      prev.map((row) => {
        if (row.id !== rowId) return row;
        const nextErrors = { ...row.errors };
        for (const key of Object.keys(patch)) {
          if (key === 'saldoText') {
            delete nextErrors.saldoAtual;
          } else {
            delete nextErrors[key as keyof ExpiredItemInput];
          }
        }
        return { ...row, ...patch, errors: nextErrors };
      }),
    );
  }

  function applyLocationToAllPendingRows() {
    const trimmed = batchLocationAll.trim();
    if (!trimmed) return;
    setNfBatchRows((prev) =>
      prev.map((row) => {
        if (registeredNfIds.has(row.id) || !row.selected) return row;
        const nextErrors = { ...row.errors };
        delete nextErrors.ruaPalete;
        return { ...row, ruaPalete: trimmed, errors: nextErrors };
      }),
    );
  }

  async function handleBatchSubmit() {
    if (!onSubmitBatch) return;
    setSavedBanner(null);
    setSubmitError(null);

    const pendingSelected = nfBatchRows.filter(
      (r) => r.selected && !registeredNfIds.has(r.id),
    );
    if (pendingSelected.length === 0) {
      setSubmitError('Selecione ao menos um item pendente da NF para cadastrar.');
      return;
    }

    let hasInvalid = false;
    const validCandidates: Array<{ id: string; input: ExpiredItemInput }> = [];

    const validatedRows = nfBatchRows.map((row) => {
      if (!row.selected || registeredNfIds.has(row.id)) {
        return { ...row, errors: {} };
      }
      const parsedSaldo =
        row.saldoText.trim() === '' ? Number.NaN : Number(row.saldoText.replace(',', '.'));
      const candidate: ExpiredItemInput = {
        descricao: row.descricao,
        marca: row.marca,
        fornecedor: row.fornecedor,
        unidade: row.unidade,
        lote: row.lote,
        dataValidade: row.dataValidade,
        saldoAtual: parsedSaldo,
        ruaPalete: row.ruaPalete,
        statusTratativa: 'nenhuma',
        etapaKanban: 'lote_ajustado',
        observacoes: row.observacoes,
      };
      const validation = validateExpiredItemInput(candidate, {
        allowBlankValidade: !validadeRequired,
      });
      if (!validation.valid) {
        hasInvalid = true;
        return { ...row, errors: validation.errors };
      }
      validCandidates.push({ id: row.id, input: candidate });
      return { ...row, errors: {} };
    });

    setNfBatchRows(validatedRows);
    if (hasInvalid) {
      setSubmitError(
        'Preencha os campos obrigatórios destacados em vermelho (ex.: Lote, Saldo Atual, Rua / Palete) antes de cadastrar em lote.',
      );
      return;
    }

    setSubmitting(true);
    try {
      await onSubmitBatch(validCandidates.map((c) => c.input));
      const nextRegistered = new Set(registeredNfIds);
      for (const item of validCandidates) {
        nextRegistered.add(item.id);
      }
      setRegisteredNfIds(nextRegistered);
      setNfBatchRows((prev) =>
        prev.map((row) =>
          nextRegistered.has(row.id) ? { ...row, selected: false, errors: {} } : row,
        ),
      );
      setSavedBanner(
        `${validCandidates.length} ${validCandidates.length === 1 ? 'item da NF cadastrado' : 'itens da NF cadastrados'} em ${planilhaLabel}.`,
      );
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Erro ao cadastrar os itens da NF em lote.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  async function handleNfPdfFile(file: File | undefined) {
    if (!file) return;
    if (!file.name.toLowerCase().endsWith('.pdf') && file.type !== 'application/pdf') {
      setPdfError('Selecione um arquivo PDF válido da Nota Fiscal (DANFE).');
      return;
    }

    setParsingPdf(true);
    setPdfError(null);
    setSavedBanner(null);
    setSubmitError(null);
    try {
      const result = await extractProductsFromNfPdf(file);
      if (!result.hasTextLayer) {
        setNfResult(null);
        setNfBatchRows([]);
        setPdfError(
          'Este PDF parece ser uma imagem escaneada sem texto selecionável. Use o PDF digital da NF-e/DANFE ou preencha os campos manualmente.',
        );
        return;
      }
      if (result.products.length === 0) {
        setNfResult(null);
        setNfBatchRows([]);
        setPdfError(
          'Não foi possível localizar itens na tabela deste PDF. Verifique se o arquivo é uma NF-e/DANFE válida ou preencha os campos manualmente.',
        );
        return;
      }

      setNfResult(result);
      setRegisteredNfIds(new Set());
      setNfBatchRows(buildBatchRows(result));
      applyNfProduct(result.products[0], result.nfNumero, result.emitente);
      if (result.products.length > 1 && onSubmitBatch) {
        setNfMode('batch');
      } else {
        setNfMode('single');
      }
      onNotify?.(
        result.products.length === 1
          ? 'Dados extraídos do PDF da NF.'
          : `${result.products.length} itens extraídos do PDF da NF.`,
      );
    } catch (err) {
      setNfResult(null);
      setNfBatchRows([]);
      setPdfError(
        err instanceof Error
          ? `Falha ao ler o PDF: ${err.message}`
          : 'Não foi possível ler o PDF da Nota Fiscal.',
      );
    } finally {
      setParsingPdf(false);
      if (nfFileInputRef.current) {
        nfFileInputRef.current.value = '';
      }
    }
  }

  async function handleFormSubmit(e: React.FormEvent) {
    e.preventDefault();
    setSavedBanner(null);
    setSubmitError(null);

    const parsedSaldo = saldoText.trim() === '' ? Number.NaN : Number(saldoText.replace(',', '.'));
    const candidate: ExpiredItemInput = {
      ...form,
      saldoAtual: parsedSaldo,
    };

    const validation = validateExpiredItemInput(candidate, {
      allowBlankFields: Boolean(editingItem && editingItem.origemCadastro === 'planilha'),
      allowBlankValidade: !validadeRequired,
    });
    if (!validation.valid) {
      setErrors(validation.errors);
      return;
    }

    setSubmitting(true);
    try {
      await onSubmit(candidate, !editingItem && isAvariados ? stagedPhotos : undefined);
      if (!editingItem && keepAdding) {
        const nextRegistered = new Set(registeredNfIds);
        if (selectedNfProductId) {
          nextRegistered.add(selectedNfProductId);
          setRegisteredNfIds(nextRegistered);
        }

        const nextNfProduct = nfResult?.products.find((p) => !nextRegistered.has(p.id));
        if (nextNfProduct && nfResult) {
          setForm({
            ...EMPTY_FORM,
            ruaPalete: form.ruaPalete,
            observacoes: nfResult.nfNumero ? `NF ${nfResult.nfNumero}` : '',
          });
          applyNfProduct(nextNfProduct, nfResult.nfNumero);
          setStagedPhotos([]);
          setSavedBanner(
            `"${candidate.descricao}" cadastrado. Próximo item da NF carregado automaticamente.`,
          );
        } else {
          setForm({
            ...EMPTY_FORM,
            ruaPalete: form.ruaPalete,
          });
          setSaldoText('');
          setErrors({});
          setStagedPhotos([]);
          setSelectedNfProductId(null);
          setSavedBanner(`"${candidate.descricao}" cadastrado em ${planilhaLabel}.`);
        }
      } else if (!editingItem) {
        setForm(EMPTY_FORM);
        setSaldoText('');
        setStagedPhotos([]);
        clearNfExtraction();
        setSavedBanner(`"${candidate.descricao}" cadastrado com sucesso.`);
      }
    } catch (err) {
      setSubmitError(
        err instanceof Error ? err.message : 'Erro ao salvar o item. Verifique sua conexão.',
      );
    } finally {
      setSubmitting(false);
    }
  }

  const expirationInfo = form.dataValidade ? formatExpirationStatus(form.dataValidade) : null;
  const activeNfProduct = nfResult?.products.find((p) => p.id === selectedNfProductId) || null;
  const missingNfFields: string[] = [];
  if (activeNfProduct) {
    if (!activeNfProduct.lote) missingNfFields.push('Lote');
    if (!activeNfProduct.dataValidade) missingNfFields.push('Data de Validade');
    if (activeNfProduct.saldoAtual === null) missingNfFields.push('Saldo Atual');
  }
  const isMultiItemBatchMode =
    !editingItem &&
    Boolean(onSubmitBatch) &&
    Boolean(nfResult && nfResult.products.length > 1) &&
    nfMode === 'batch';
  const pendingBatchRows = nfBatchRows.filter((r) => !registeredNfIds.has(r.id));
  const selectedPendingBatchRows = pendingBatchRows.filter((r) => r.selected);
  const allPendingSelected =
    pendingBatchRows.length > 0 && selectedPendingBatchRows.length === pendingBatchRows.length;

  return (
    <form onSubmit={handleFormSubmit} className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2 pb-4 border-b border-slate-100">
        <div>
          <h2 className="font-display text-lg font-semibold text-slate-900">
            {editingItem ? `Editar Item — ${planilhaLabel}` : `Cadastro Manual — ${planilhaLabel}`}
          </h2>
          <p className="text-xs text-slate-500 mt-0.5">
            Preencha os campos do produto para registro imediato na planilha {planilhaLabel}.
          </p>
        </div>
        <span className="font-mono text-xs text-slate-500 shrink-0">
          Depósito 14 · {planilhaLabel}
        </span>
      </div>

      {savedBanner && (
        <div className="flex items-center gap-2 text-xs font-medium text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg px-3.5 py-2.5">
          <Check className="w-4 h-4 shrink-0 text-emerald-700" />
          <span>{savedBanner}</span>
        </div>
      )}

      {submitError && (
        <div
          role="alert"
          className="text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-lg px-3.5 py-2.5"
        >
          {submitError}
        </div>
      )}

      {!editingItem && (
        <div
          onDragOver={(e) => {
            e.preventDefault();
            setDraggingPdf(true);
          }}
          onDragLeave={() => setDraggingPdf(false)}
          onDrop={(e) => {
            e.preventDefault();
            setDraggingPdf(false);
            handleNfPdfFile(e.dataTransfer.files?.[0]);
          }}
          className={`border rounded-lg p-4 space-y-3 transition-colors ${
            draggingPdf
              ? 'border-blue-600 bg-blue-50/50'
              : 'border-slate-200 bg-slate-50/70'
          }`}
        >
          <input
            ref={nfFileInputRef}
            type="file"
            accept="application/pdf,.pdf"
            onChange={(e) => handleNfPdfFile(e.target.files?.[0])}
            className="hidden"
          />

          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-start gap-2.5 min-w-0">
              <FileText className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
              <div className="min-w-0">
                <p className="text-xs font-semibold text-slate-900">
                  Extrair dados do PDF da Nota Fiscal (NF-e / DANFE)
                </p>
                <p className="text-[11px] text-slate-500 mt-0.5">
                  Preenche automaticamente Descrição, Unidade, Lote, Validade e Saldo Atual a partir do PDF.
                </p>
              </div>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              {nfResult && (
                <button
                  type="button"
                  onClick={clearNfExtraction}
                  className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors whitespace-nowrap cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                  <span>Limpar NF</span>
                </button>
              )}
              <button
                type="button"
                disabled={parsingPdf}
                onClick={() => nfFileInputRef.current?.click()}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-semibold text-blue-700 bg-white border border-blue-200 rounded-lg hover:bg-blue-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Upload className="w-3.5 h-3.5" />
                <span>
                  {parsingPdf
                    ? 'Lendo PDF...'
                    : nfResult
                      ? 'Trocar PDF da NF'
                      : 'Importar PDF da NF'}
                </span>
              </button>
            </div>
          </div>

          {pdfError && (
            <div
              role="alert"
              className="flex items-start gap-2 text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2"
            >
              <AlertCircle className="w-3.5 h-3.5 shrink-0 mt-0.5" />
              <span>{pdfError}</span>
            </div>
          )}

          {nfResult && (
            <div className="space-y-3 pt-2 border-t border-slate-200">
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 text-xs text-slate-600">
                <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                  {nfResult.nfNumero && (
                    <>
                      <strong className="font-mono text-slate-900">NF {nfResult.nfNumero}</strong>
                      <span aria-hidden="true">·</span>
                    </>
                  )}
                  <span className="truncate max-w-[260px]" title={nfResult.fileName}>
                    {nfResult.fileName}
                  </span>
                  <span aria-hidden="true">·</span>
                  <span className="font-mono tabular-nums text-slate-800">
                    {nfResult.products.length}{' '}
                    {nfResult.products.length === 1 ? 'produto extraído' : 'produtos extraídos'}
                  </span>
                </div>

                {nfResult.products.length > 1 && onSubmitBatch ? (
                  <div className="inline-flex items-center bg-slate-100 border border-slate-200 rounded-lg p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        setNfMode('batch');
                        setSubmitError(null);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        nfMode === 'batch'
                          ? 'bg-white text-blue-700 border border-slate-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Cadastrar todos em lote ({pendingBatchRows.length})
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setNfMode('single');
                        setSubmitError(null);
                      }}
                      className={`px-2.5 py-1 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
                        nfMode === 'single'
                          ? 'bg-white text-blue-700 border border-slate-200'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Um por vez no formulário
                    </button>
                  </div>
                ) : (
                  missingNfFields.length > 0 && (
                    <span className="text-[11px] font-medium text-amber-800">
                      Não constam no PDF: {missingNfFields.join(', ')}
                    </span>
                  )
                )}
              </div>

              {nfResult.products.length > 1 && nfMode === 'single' && (
                <>
                  {missingNfFields.length > 0 && (
                    <p className="text-[11px] font-medium text-amber-800">
                      Item selecionado — não constam no PDF: {missingNfFields.join(', ')}.
                    </p>
                  )}
                  <div className="border border-slate-200 rounded-lg bg-white divide-y divide-slate-100 max-h-52 overflow-y-auto">
                    {nfResult.products.map((prod) => {
                      const isSelected = prod.id === selectedNfProductId;
                      const isDone = registeredNfIds.has(prod.id);
                      return (
                        <button
                          key={prod.id}
                          type="button"
                          onClick={() => applyNfProduct(prod, nfResult.nfNumero, nfResult.emitente)}
                          className={`w-full px-3 py-2 text-left text-xs flex items-center justify-between gap-3 transition-colors cursor-pointer ${
                            isSelected ? 'bg-blue-50/70' : 'hover:bg-slate-50'
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-medium text-slate-900 truncate">
                              {prod.descricao}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono flex flex-wrap items-center gap-1.5 mt-0.5">
                              <span>{prod.unidade}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                Saldo {prod.saldoAtual !== null ? formatNumberPtBr(prod.saldoAtual) : '—'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span>Lote {prod.lote || '—'}</span>
                              <span aria-hidden="true">·</span>
                              <span>
                                Val. {prod.dataValidade ? formatIsoToBrDate(prod.dataValidade) : '—'}
                              </span>
                            </div>
                          </div>
                          <span className="shrink-0 text-[11px] font-medium whitespace-nowrap">
                            {isDone ? (
                              <span className="inline-flex items-center gap-1 text-emerald-700">
                                <CheckCircle2 className="w-3.5 h-3.5" />
                                <span>Cadastrado</span>
                              </span>
                            ) : isSelected ? (
                              <span className="text-blue-700 font-semibold">Selecionado</span>
                            ) : (
                              <span className="text-slate-500">Carregar</span>
                            )}
                          </span>
                        </button>
                      );
                    })}
                  </div>
                </>
              )}

              {isMultiItemBatchMode && (
                <div className="space-y-3">
                  <div className="flex flex-col md:flex-row md:items-end justify-between gap-3 bg-white border border-slate-200 rounded-lg p-3">
                    <div className="flex flex-col sm:flex-row sm:items-end gap-2 flex-1 min-w-0">
                      <div className="flex-1 min-w-0 space-y-1">
                        <label
                          htmlFor="nf-batch-location-all"
                          className="block text-[11px] font-semibold text-slate-700"
                        >
                          Aplicar mesma Rua / Palete para os itens selecionados
                        </label>
                        <input
                          id="nf-batch-location-all"
                          type="text"
                          list="ruas-paletes-conhecidos"
                          maxLength={FIELD_LIMITS.ruaPaleteMax}
                          value={batchLocationAll}
                          onChange={(e) => setBatchLocationAll(e.target.value)}
                          placeholder="Ex.: Rua 04 · Palete B12"
                          className="w-full px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={applyLocationToAllPendingRows}
                        disabled={!batchLocationAll.trim() || selectedPendingBatchRows.length === 0}
                        className="px-3 py-1.5 text-xs font-semibold text-slate-700 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                      >
                        Aplicar a todos
                      </button>
                    </div>

                    <div className="text-[11px] font-mono tabular-nums text-slate-600 shrink-0">
                      {selectedPendingBatchRows.length} de {pendingBatchRows.length} pendentes selecionados
                    </div>
                  </div>

                  {isAvariados && (
                    <p className="text-[11px] text-slate-600">
                      Para anexar fotos de avaria a um item específico, clique em <strong>No form</strong> na linha correspondente.
                    </p>
                  )}

                  <div className="border border-slate-200 rounded-lg bg-white overflow-x-auto">
                    <table className="w-full text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 bg-slate-50 text-[11px] font-semibold text-slate-600">
                          <th className="py-2 px-2.5 w-8">
                            <input
                              type="checkbox"
                              checked={allPendingSelected}
                              disabled={pendingBatchRows.length === 0}
                              onChange={(e) => {
                                const checked = e.target.checked;
                                setNfBatchRows((prev) =>
                                  prev.map((row) =>
                                    registeredNfIds.has(row.id)
                                      ? row
                                      : { ...row, selected: checked },
                                  ),
                                );
                              }}
                              aria-label="Selecionar todos os itens da NF"
                              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                            />
                          </th>
                          <th className="py-2 px-2 min-w-[200px]">Descrição do Produto *</th>
                          <th className="py-2 px-2 w-28">Marca</th>
                          <th className="py-2 px-2 w-36">Fornecedor</th>
                          <th className="py-2 px-2 w-20">Unid. *</th>
                          <th className="py-2 px-2 w-32">Lote *</th>
                          <th className="py-2 px-2 w-36">
                            Validade {validadeRequired ? '*' : '(opc.)'}
                          </th>
                          <th className="py-2 px-2 w-24 text-right">Saldo *</th>
                          <th className="py-2 px-2 w-40">Rua / Palete *</th>
                          <th className="py-2 px-2.5 w-24 text-right">Ação</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {nfBatchRows.map((row) => {
                          const isDone = registeredNfIds.has(row.id);
                          return (
                            <tr
                              key={row.id}
                              className={
                                isDone
                                  ? 'bg-emerald-50/40 text-slate-500'
                                  : row.selected
                                    ? 'bg-white'
                                    : 'bg-slate-50/60 opacity-75'
                              }
                            >
                              <td className="py-2 px-2.5 align-middle">
                                <input
                                  type="checkbox"
                                  checked={row.selected && !isDone}
                                  disabled={isDone}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { selected: e.target.checked })
                                  }
                                  aria-label={`Selecionar ${row.descricao}`}
                                  className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  maxLength={FIELD_LIMITS.descricaoMax}
                                  value={row.descricao}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { descricao: e.target.value })
                                  }
                                  className={`w-full px-2 py-1 text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.descricao ? 'border-red-500' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  maxLength={FIELD_LIMITS.marcaMax}
                                  value={row.marca}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { marca: e.target.value })
                                  }
                                  placeholder="Opcional"
                                  className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  list="fornecedores-conhecidos"
                                  maxLength={FIELD_LIMITS.fornecedorMax}
                                  value={row.fornecedor}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { fornecedor: e.target.value })
                                  }
                                  placeholder="Opcional"
                                  className="w-full px-2 py-1 text-xs text-slate-900 bg-white border border-slate-300 rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent"
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  list="unidades-padrao"
                                  maxLength={FIELD_LIMITS.unidadeMax}
                                  value={row.unidade}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, {
                                      unidade: e.target.value.toUpperCase(),
                                    })
                                  }
                                  className={`w-full px-2 py-1 font-mono text-xs uppercase text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.unidade ? 'border-red-500' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  maxLength={FIELD_LIMITS.loteMax}
                                  value={row.lote}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { lote: e.target.value })
                                  }
                                  placeholder="Informe o lote"
                                  className={`w-full px-2 py-1 font-mono text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.lote ? 'border-red-500' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="date"
                                  disabled={isDone}
                                  value={row.dataValidade}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { dataValidade: e.target.value })
                                  }
                                  className={`w-full px-2 py-1 font-mono text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.dataValidade
                                      ? 'border-red-500'
                                      : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  inputMode="decimal"
                                  value={row.saldoText}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { saldoText: e.target.value })
                                  }
                                  className={`w-full px-2 py-1 font-mono text-xs tabular-nums text-right text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.saldoAtual ? 'border-red-500' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2 align-middle">
                                <input
                                  type="text"
                                  disabled={isDone}
                                  list="ruas-paletes-conhecidos"
                                  maxLength={FIELD_LIMITS.ruaPaleteMax}
                                  value={row.ruaPalete}
                                  onChange={(e) =>
                                    updateBatchRow(row.id, { ruaPalete: e.target.value })
                                  }
                                  placeholder="Rua / Palete"
                                  className={`w-full px-2 py-1 text-xs text-slate-900 bg-white border rounded focus:outline-none focus:ring-1 focus:ring-blue-600 disabled:bg-transparent disabled:border-transparent ${
                                    row.errors.ruaPalete ? 'border-red-500' : 'border-slate-300'
                                  }`}
                                />
                              </td>
                              <td className="py-2 px-2.5 align-middle text-right whitespace-nowrap">
                                {isDone ? (
                                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-emerald-700">
                                    <CheckCircle2 className="w-3.5 h-3.5" />
                                    <span>Cadastrado</span>
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => {
                                      const parsedSaldo =
                                        row.saldoText.trim() === ''
                                          ? null
                                          : Number(row.saldoText.replace(',', '.'));
                                      applyNfProduct(
                                        {
                                          id: row.id,
                                          descricao: row.descricao,
                                          unidade: row.unidade,
                                          lote: row.lote,
                                          dataValidade: row.dataValidade,
                                          saldoAtual:
                                            parsedSaldo !== null && Number.isFinite(parsedSaldo)
                                              ? parsedSaldo
                                              : null,
                                          confidence: 'alta',
                                        },
                                        nfResult.nfNumero,
                                        nfResult.emitente,
                                      );
                                      if (row.marca || row.fornecedor || row.ruaPalete) {
                                        setForm((prev) => ({
                                          ...prev,
                                          marca: row.marca,
                                          fornecedor: row.fornecedor || prev.fornecedor,
                                          ruaPalete: row.ruaPalete || prev.ruaPalete,
                                        }));
                                      }
                                      setNfMode('single');
                                    }}
                                    className="text-[11px] font-semibold text-blue-700 hover:underline cursor-pointer"
                                  >
                                    No form
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>

                  <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1">
                    <span className="text-xs text-slate-500">
                      {pendingBatchRows.length === 0
                        ? 'Todos os itens desta NF já foram cadastrados.'
                        : 'Revise os campos e clique para salvar todos os itens marcados de uma vez.'}
                    </span>
                    <button
                      type="button"
                      disabled={submitting || selectedPendingBatchRows.length === 0}
                      onClick={handleBatchSubmit}
                      className="inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-4 h-4" />
                      <span>
                        {submitting
                          ? 'Cadastrando...'
                          : `Cadastrar ${selectedPendingBatchRows.length} ${
                              selectedPendingBatchRows.length === 1 ? 'item' : 'itens'
                            } da NF`}
                      </span>
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {!isMultiItemBatchMode && (
        <>
          <div className="grid grid-cols-1 md:grid-cols-12 gap-5">
        <div className="md:col-span-6 space-y-1.5">
          <label htmlFor="campo-descricao" className="block text-xs font-semibold text-slate-700">
            Descrição do Produto <span className="text-red-600">*</span>
          </label>
          <input
            id="campo-descricao"
            type="text"
            maxLength={FIELD_LIMITS.descricaoMax}
            value={form.descricao}
            onChange={(e) => handleFieldChange('descricao', e.target.value)}
            placeholder="Ex.: Leite Condensado Integral 395g"
            className={`w-full px-3.5 py-2 text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.descricao ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.descricao && <p className="text-xs text-red-600">{errors.descricao}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="campo-marca" className="block text-xs font-semibold text-slate-700">
            Marca <span className="font-normal text-slate-400">(opcional)</span>
          </label>
          <input
            id="campo-marca"
            type="text"
            maxLength={FIELD_LIMITS.marcaMax}
            value={form.marca || ''}
            onChange={(e) => handleFieldChange('marca', e.target.value)}
            placeholder="Ex.: Nestlé"
            className={`w-full px-3.5 py-2 text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.marca ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.marca && <p className="text-xs text-red-600">{errors.marca}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="campo-fornecedor" className="block text-xs font-semibold text-slate-700">
            Fornecedor <span className="font-normal text-slate-400">(opcional)</span>
          </label>
          <input
            id="campo-fornecedor"
            type="text"
            list="fornecedores-conhecidos"
            maxLength={FIELD_LIMITS.fornecedorMax}
            value={form.fornecedor || ''}
            onChange={(e) => handleFieldChange('fornecedor', e.target.value)}
            placeholder="Ex.: Distribuidora Brasil"
            className={`w-full px-3.5 py-2 text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.fornecedor ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.fornecedor && <p className="text-xs text-red-600">{errors.fornecedor}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="campo-unidade" className="block text-xs font-semibold text-slate-700">
            Unidade <span className="text-red-600">*</span>
          </label>
          <input
            id="campo-unidade"
            type="text"
            list="unidades-padrao"
            maxLength={FIELD_LIMITS.unidadeMax}
            value={form.unidade}
            onChange={(e) => handleFieldChange('unidade', e.target.value.toUpperCase())}
            placeholder="Ex.: UN, CX, KG"
            className={`w-full px-3.5 py-2 font-mono text-sm uppercase text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.unidade ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.unidade && <p className="text-xs text-red-600">{errors.unidade}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="campo-lote" className="block text-xs font-semibold text-slate-700">
            Lote <span className="text-red-600">*</span>
          </label>
          <input
            id="campo-lote"
            type="text"
            maxLength={FIELD_LIMITS.loteMax}
            value={form.lote}
            onChange={(e) => handleFieldChange('lote', e.target.value)}
            placeholder="Ex.: L2408-99B"
            className={`w-full px-3.5 py-2 font-mono text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.lote ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.lote && <p className="text-xs text-red-600">{errors.lote}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <div className="flex items-center justify-between gap-2">
            <label htmlFor="campo-validade" className="block text-xs font-semibold text-slate-700">
              Data de Validade{' '}
              {validadeRequired ? (
                <span className="text-red-600">*</span>
              ) : (
                <span className="font-normal text-slate-400">(opcional)</span>
              )}
            </label>
            {expirationInfo && (
              <span
                className={`text-xs font-medium ${
                  expirationInfo.severity === 'critical'
                    ? 'text-red-700'
                    : expirationInfo.severity === 'warning'
                      ? 'text-amber-700'
                      : 'text-slate-600'
                }`}
              >
                {expirationInfo.label}
              </span>
            )}
          </div>
          <input
            id="campo-validade"
            type="date"
            value={form.dataValidade}
            onChange={(e) => handleFieldChange('dataValidade', e.target.value)}
            className={`w-full px-3.5 py-2 font-mono text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.dataValidade ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.dataValidade && <p className="text-xs text-red-600">{errors.dataValidade}</p>}
        </div>

        <div className="md:col-span-3 space-y-1.5">
          <label htmlFor="campo-saldo" className="block text-xs font-semibold text-slate-700">
            Saldo Atual <span className="text-red-600">*</span>
          </label>
          <input
            id="campo-saldo"
            type="text"
            inputMode="decimal"
            value={saldoText}
            onChange={(e) => handleSaldoChange(e.target.value)}
            placeholder="Ex.: 48"
            className={`w-full px-3.5 py-2 font-mono text-sm tabular-nums text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.saldoAtual ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.saldoAtual && <p className="text-xs text-red-600">{errors.saldoAtual}</p>}
        </div>

        <div className={`${canManageStatus ? 'md:col-span-4' : 'md:col-span-12'} space-y-1.5`}>
          <label htmlFor="campo-rua-palete" className="block text-xs font-semibold text-slate-700">
            Rua / Palete <span className="text-red-600">*</span>
          </label>
          <input
            id="campo-rua-palete"
            type="text"
            list="ruas-paletes-conhecidos"
            maxLength={FIELD_LIMITS.ruaPaleteMax}
            value={form.ruaPalete}
            onChange={(e) => handleFieldChange('ruaPalete', e.target.value)}
            placeholder="Ex.: Rua 04 · Palete B12"
            className={`w-full px-3.5 py-2 text-sm text-slate-900 bg-white border rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 ${
              errors.ruaPalete ? 'border-red-500' : 'border-slate-300'
            }`}
          />
          {errors.ruaPalete && <p className="text-xs text-red-600">{errors.ruaPalete}</p>}
        </div>

        {canManageStatus && (
          <>
            <div className="md:col-span-4 space-y-1.5">
              <label htmlFor="campo-status" className="block text-xs font-semibold text-slate-700">
                Observação
              </label>
              <select
                id="campo-status"
                value={form.statusTratativa}
                onChange={(e) =>
                  handleFieldChange('statusTratativa', e.target.value as StatusTratativa)
                }
                className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              >
                {(Object.keys(STATUS_LABELS) as StatusTratativa[]).map((statusKey) => (
                  <option key={statusKey} value={statusKey}>
                    {STATUS_LABELS[statusKey]}
                  </option>
                ))}
              </select>
            </div>

            <div className="md:col-span-4 space-y-1.5">
              <label htmlFor="campo-kanban" className="block text-xs font-semibold text-slate-700">
                Etapa Kanban
              </label>
              <select
                id="campo-kanban"
                value={form.etapaKanban || 'lote_ajustado'}
                onChange={(e) =>
                  handleFieldChange('etapaKanban', e.target.value as EtapaKanban)
                }
                className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              >
                {ETAPA_KANBAN_ORDER.map((stageKey) => (
                  <option key={stageKey} value={stageKey}>
                    {ETAPA_KANBAN_LABELS[stageKey]}
                  </option>
                ))}
              </select>
            </div>
          </>
        )}

        <div className="md:col-span-12 space-y-1.5">
          <label htmlFor="campo-obs" className="block text-xs font-semibold text-slate-700">
            Notas Adicionais (opcional)
          </label>
          <textarea
            id="campo-obs"
            rows={2}
            maxLength={FIELD_LIMITS.observacoesMax}
            value={form.observacoes || ''}
            onChange={(e) => handleFieldChange('observacoes', e.target.value)}
            placeholder="Motivo da retenção, número da NF de devolução ou estado das embalagens..."
            className="w-full px-3.5 py-2 text-sm text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 resize-none"
          />
        </div>

        {isAvariados && (
          <div className="md:col-span-12 pt-2 border-t border-slate-100">
            {editingItem && currentUid ? (
              <ItemPhotosSection
                mode="saved"
                photos={savedPhotos}
                loading={loadingSavedPhotos}
                currentUid={currentUid}
                isAdmin={isAdmin}
                onUploadPhotos={async (newPhotos) => {
                  await addItemPhotos(
                    editingItem.id,
                    currentUid,
                    currentUserLabel,
                    savedPhotos.length,
                    newPhotos,
                  );
                  onNotify?.('Fotos anexadas ao item avariado.');
                }}
                onDeletePhoto={async (photo) => {
                  await deleteItemPhoto(
                    editingItem.id,
                    photo.id,
                    Math.max(0, savedPhotos.length - 1),
                  );
                  onNotify?.('Foto removida.');
                }}
              />
            ) : (
              <ItemPhotosSection
                mode="staged"
                photos={stagedPhotos}
                onAddPhotos={(newPhotos) =>
                  setStagedPhotos((prev) => [...prev, ...newPhotos].slice(0, 6))
                }
                onRemovePhoto={(idx) =>
                  setStagedPhotos((prev) => prev.filter((_, i) => i !== idx))
                }
                onUpdateCaption={(idx, legenda) =>
                  setStagedPhotos((prev) =>
                    prev.map((p, i) => (i === idx ? { ...p, legenda } : p)),
                  )
                }
              />
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pt-4 border-t border-slate-100">
        {!editingItem ? (
          <label className="inline-flex items-center gap-2 text-xs text-slate-600 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={keepAdding}
              onChange={(e) => setKeepAdding(e.target.checked)}
              className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
            />
            <span>Manter Rua / Palete e limpar formulário para o próximo item</span>
          </label>
        ) : (
          <span className="text-xs text-slate-500">
            Editando registro existente no Depósito 14
          </span>
        )}

        <div className="flex items-center gap-3 shrink-0">
          {onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Cancelar
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setForm(EMPTY_FORM);
                setSaldoText('');
                setErrors({});
                setStagedPhotos([]);
                setSavedBanner(null);
                clearNfExtraction();
              }}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-600 hover:text-slate-900 rounded-lg hover:bg-slate-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <RotateCcw className="w-4 h-4" />
              <span>Limpar</span>
            </button>
          )}

          <button
            type="submit"
            disabled={submitting}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            {editingItem ? <Save className="w-4 h-4" /> : <Plus className="w-4 h-4" />}
            <span>
              {submitting
                ? 'Salvando...'
                : editingItem
                  ? 'Salvar Alterações'
                  : 'Cadastrar Item'}
            </span>
          </button>
        </div>
      </div>
        </>
      )}

      <datalist id="unidades-padrao">
        {STANDARD_UNITS.map((unit) => (
          <option key={unit} value={unit} />
        ))}
      </datalist>
      <datalist id="ruas-paletes-conhecidos">
        {knownLocations.map((loc) => (
          <option key={loc} value={loc} />
        ))}
      </datalist>
      <datalist id="fornecedores-conhecidos">
        {knownSuppliers.map((sup) => (
          <option key={sup} value={sup} />
        ))}
      </datalist>
    </form>
  );
}
