import React, { useMemo, useRef, useState } from 'react';
import * as XLSX from 'xlsx';
import {
  AlertCircle,
  ArrowLeft,
  Check,
  ClipboardPaste,
  Download,
  FileSpreadsheet,
  Layers,
  Plus,
  Trash2,
  Upload,
} from 'lucide-react';
import {
  ExpiredItemInput,
  FIELD_LIMITS,
  TIPO_PLANILHA_LABELS,
  TIPO_PLANILHA_ORDER,
  TipoPlanilha,
  getMissingItemFields,
  sanitizeItemInput,
} from '../types/inventory';
import {
  ColumnMapping,
  MappedPreviewRow,
  ParsedWorkbookData,
  buildPreviewRows,
  detectTipoPlanilhaFromName,
  downloadTemplateWorkbook,
  parseAllSheetsFromFile,
  parsePastedTabularText,
  switchWorkbookSheet,
} from '../utils/spreadsheet';

interface SpreadsheetImporterProps {
  activePlanilha: TipoPlanilha;
  onSelectPlanilha: (planilha: TipoPlanilha) => void;
  existingBatchesCount?: number;
  batchesByPlanilha?: Record<TipoPlanilha, number>;
  onImportItems: (
    fileName: string,
    items: ExpiredItemInput[],
    targetPlanilha?: TipoPlanilha,
  ) => Promise<number>;
  onReplaceAllImports?: (targetPlanilha?: TipoPlanilha) => Promise<{
    deletedItems: number;
    deletedBatches: number;
    deletedExits: number;
  }>;
  onCompleteNavigate: () => void;
  onGoHistory?: () => void;
}

interface MultiImportQueueItem {
  id: string;
  fileName: string;
  sheetName: string;
  sheetCount: number;
  workbook: XLSX.WorkBook;
  parsed: ParsedWorkbookData;
  mapping: ColumnMapping;
  rows: MappedPreviewRow[];
  targetPlanilha: TipoPlanilha;
  selected: boolean;
  status: 'pendente' | 'importado' | 'erro';
  importedCount?: number;
  error?: string;
}

function createQueueId(): string {
  if (typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function') {
    return crypto.randomUUID();
  }
  return `q_${Date.now()}_${Math.random().toString(36).slice(2, 9)}`;
}

export function SpreadsheetImporter({
  activePlanilha,
  onSelectPlanilha,
  existingBatchesCount = 0,
  batchesByPlanilha,
  onImportItems,
  onReplaceAllImports,
  onCompleteNavigate,
  onGoHistory,
}: SpreadsheetImporterProps) {
  const planilhaLabel = TIPO_PLANILHA_LABELS[activePlanilha];
  const fileInputRef = useRef<HTMLInputElement>(null);
  const addMoreFilesInputRef = useRef<HTMLInputElement>(null);

  // Single-file / queue-item-editor state
  const [workbookRef, setWorkbookRef] = useState<XLSX.WorkBook | null>(null);
  const [parsed, setParsed] = useState<ParsedWorkbookData | null>(null);
  const [mapping, setMapping] = useState<ColumnMapping | null>(null);
  const [editedRows, setEditedRows] = useState<MappedPreviewRow[]>([]);

  // Multi-spreadsheet queue state
  const [queueItems, setQueueItems] = useState<MultiImportQueueItem[]>([]);
  const [editingQueueItemId, setEditingQueueItemId] = useState<string | null>(null);
  const [editingTargetPlanilha, setEditingTargetPlanilha] =
    useState<TipoPlanilha>(activePlanilha);
  const [batchProgress, setBatchProgress] = useState<{
    current: number;
    total: number;
    label: string;
  } | null>(null);

  const [isDragging, setIsDragging] = useState(false);
  const [showPasteBox, setShowPasteBox] = useState(false);
  const [pasteText, setPasteText] = useState('');
  const [parseError, setParseError] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);
  const [importSuccess, setImportSuccess] = useState<string | null>(null);
  const [lastImportedPlanilha, setLastImportedPlanilha] = useState<TipoPlanilha | null>(null);
  const [replacePrevious, setReplacePrevious] = useState(true);

  function loadParsedData(nextParsed: ParsedWorkbookData) {
    setParsed(nextParsed);
    setMapping(nextParsed.mapping);
    setEditedRows(buildPreviewRows(nextParsed.rawRows, nextParsed.mapping));
    setParseError(null);
    setImportSuccess(null);
  }

  function countValidSheetsInWorkbook(wb: XLSX.WorkBook, fileName: string): number {
    let valid = 0;
    for (const sheetName of wb.SheetNames) {
      const sheetParsed = switchWorkbookSheet(wb, fileName, sheetName);
      if (sheetParsed.headers.length > 0 && sheetParsed.rawRows.length > 0) {
        valid += 1;
      }
    }
    return valid;
  }

  const singleValidSheetCount = useMemo(() => {
    if (!workbookRef || !parsed) return 0;
    return countValidSheetsInWorkbook(workbookRef, parsed.fileName);
  }, [workbookRef, parsed]);

  async function handleFilesSelect(fileList: FileList | File[], forceAppendToQueue = false) {
    const files = Array.from(fileList);
    if (files.length === 0) return;

    setParseError(null);
    setImportSuccess(null);

    const collectedQueueItems: MultiImportQueueItem[] = [];
    const failedFiles: string[] = [];

    for (const file of files) {
      try {
        const { workbook, entries } = await parseAllSheetsFromFile(file, activePlanilha);
        if (entries.length === 0) {
          failedFiles.push(`${file.name} (planilha vazia)`);
          continue;
        }
        for (const entry of entries) {
          collectedQueueItems.push({
            id: createQueueId(),
            fileName: file.name,
            sheetName: entry.sheetName,
            sheetCount: entries.length,
            workbook,
            parsed: entry.parsed,
            mapping: entry.parsed.mapping,
            rows: buildPreviewRows(entry.parsed.rawRows, entry.parsed.mapping),
            targetPlanilha: entry.suggestedPlanilha,
            selected: true,
            status: 'pendente',
          });
        }
      } catch {
        failedFiles.push(`${file.name} (formato inválido)`);
      }
    }

    if (fileInputRef.current) fileInputRef.current.value = '';
    if (addMoreFilesInputRef.current) addMoreFilesInputRef.current.value = '';

    if (collectedQueueItems.length === 0) {
      setParseError(
        failedFiles.length > 0
          ? `Não foi possível ler os arquivos: ${failedFiles.join(', ')}. Utilize .xlsx, .xls, .csv ou .ods.`
          : 'A planilha está vazia ou não possui linhas de dados válidas.',
      );
      return;
    }

    if (failedFiles.length > 0) {
      setParseError(`Alguns arquivos foram ignorados: ${failedFiles.join(', ')}.`);
    }

    const currentlyHasSingle = Boolean(parsed && mapping && !editingQueueItemId);
    const shouldEnterQueue =
      forceAppendToQueue ||
      queueItems.length > 0 ||
      files.length > 1 ||
      collectedQueueItems.length > 1;

    if (!shouldEnterQueue && collectedQueueItems.length === 1 && !currentlyHasSingle) {
      const onlyItem = collectedQueueItems[0];
      setWorkbookRef(onlyItem.workbook);
      loadParsedData(onlyItem.parsed);
      setShowPasteBox(false);
      return;
    }

    // If a single spreadsheet is already open in preview and the user adds more files,
    // promote that open spreadsheet into the queue as well so nothing is lost.
    const promotedCurrent: MultiImportQueueItem[] = [];
    if (currentlyHasSingle && parsed && mapping && workbookRef) {
      promotedCurrent.push({
        id: createQueueId(),
        fileName: parsed.fileName,
        sheetName: parsed.activeSheet,
        sheetCount: parsed.sheetNames.length,
        workbook: workbookRef,
        parsed,
        mapping,
        rows: editedRows,
        targetPlanilha: activePlanilha,
        selected: true,
        status: 'pendente',
      });
    } else if (currentlyHasSingle && parsed && mapping && !workbookRef) {
      // Pasted tabular data
      const dummyWb = XLSX.utils.book_new();
      promotedCurrent.push({
        id: createQueueId(),
        fileName: parsed.fileName,
        sheetName: parsed.activeSheet,
        sheetCount: 1,
        workbook: dummyWb,
        parsed,
        mapping,
        rows: editedRows,
        targetPlanilha: activePlanilha,
        selected: true,
        status: 'pendente',
      });
    }

    setWorkbookRef(null);
    setParsed(null);
    setMapping(null);
    setEditedRows([]);
    setEditingQueueItemId(null);
    setShowPasteBox(false);
    setQueueItems((prev) => [...prev, ...promotedCurrent, ...collectedQueueItems]);
  }

  function handleExpandCurrentWorkbookToQueue() {
    if (!workbookRef || !parsed) return;
    const baseFallback = detectTipoPlanilhaFromName(parsed.fileName, activePlanilha);
    const expanded: MultiImportQueueItem[] = [];

    for (const sheetName of workbookRef.SheetNames) {
      const isCurrent = sheetName === parsed.activeSheet;
      const sheetParsed = isCurrent
        ? parsed
        : switchWorkbookSheet(workbookRef, parsed.fileName, sheetName);
      if (sheetParsed.headers.length === 0 || sheetParsed.rawRows.length === 0) continue;

      const sheetMapping = isCurrent && mapping ? mapping : sheetParsed.mapping;
      const sheetRows = isCurrent
        ? editedRows
        : buildPreviewRows(sheetParsed.rawRows, sheetMapping);

      expanded.push({
        id: createQueueId(),
        fileName: parsed.fileName,
        sheetName,
        sheetCount: workbookRef.SheetNames.length,
        workbook: workbookRef,
        parsed: sheetParsed,
        mapping: sheetMapping,
        rows: sheetRows,
        targetPlanilha: detectTipoPlanilhaFromName(sheetName, baseFallback),
        selected: true,
        status: 'pendente',
      });
    }

    if (expanded.length === 0) return;

    setWorkbookRef(null);
    setParsed(null);
    setMapping(null);
    setEditedRows([]);
    setEditingQueueItemId(null);
    setQueueItems(expanded);
  }

  function handleSheetChange(sheetName: string) {
    if (!workbookRef || !parsed) return;
    const nextParsed = switchWorkbookSheet(workbookRef, parsed.fileName, sheetName);
    loadParsedData(nextParsed);
  }

  function handleMappingChange(field: keyof ColumnMapping, columnHeader: string) {
    if (!parsed || !mapping) return;
    const nextMapping = { ...mapping, [field]: columnHeader };
    setMapping(nextMapping);
    setEditedRows(buildPreviewRows(parsed.rawRows, nextMapping));
  }

  function handlePasteSubmit() {
    const result = parsePastedTabularText(pasteText);
    if (!result) {
      setParseError('Cole os dados com cabeçalho e ao menos uma linha de produto.');
      return;
    }
    setWorkbookRef(null);
    loadParsedData(result);
    setShowPasteBox(false);
    setPasteText('');
  }

  function handleRowToggle(rowIndex: number) {
    setEditedRows((prev) =>
      prev.map((row) =>
        row.rowIndex === rowIndex ? { ...row, selected: !row.selected } : row,
      ),
    );
  }

  function handleToggleAllRows() {
    const allSelected = editedRows.length > 0 && editedRows.every((r) => r.selected);
    setEditedRows((prev) => prev.map((row) => ({ ...row, selected: !allSelected })));
  }

  function handleCellEdit(
    rowIndex: number,
    field: keyof ExpiredItemInput,
    rawValue: string,
  ) {
    setEditedRows((prev) =>
      prev.map((row) => {
        if (row.rowIndex !== rowIndex) return row;
        const parsedSaldo =
          field === 'saldoAtual'
            ? rawValue.trim() === ''
              ? Number.NaN
              : Number(rawValue.replace(',', '.'))
            : row.data.saldoAtual;
        const nextData = sanitizeItemInput({
          ...row.data,
          [field]:
            field === 'saldoAtual'
              ? Number.isFinite(parsedSaldo)
                ? parsedSaldo
                : 0
              : rawValue,
        });
        const missingFields = getMissingItemFields(
          nextData,
          field === 'saldoAtual' ? !Number.isFinite(parsedSaldo) : false,
        );
        return {
          ...row,
          data: nextData,
          missingFields,
          hasBlankFields: missingFields.length > 0,
        };
      }),
    );
  }

  function handleClearSingle() {
    setWorkbookRef(null);
    setParsed(null);
    setMapping(null);
    setEditedRows([]);
    setEditingQueueItemId(null);
    setParseError(null);
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  }

  function handleClearQueue() {
    setQueueItems([]);
    setEditingQueueItemId(null);
    setBatchProgress(null);
    setParseError(null);
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (addMoreFilesInputRef.current) addMoreFilesInputRef.current.value = '';
  }

  function handleEditQueueItem(item: MultiImportQueueItem) {
    setEditingQueueItemId(item.id);
    setEditingTargetPlanilha(item.targetPlanilha);
    setWorkbookRef(item.workbook);
    setParsed(item.parsed);
    setMapping(item.mapping);
    setEditedRows(item.rows);
    setParseError(null);
    setImportSuccess(null);
  }

  function handleSaveQueueItemAndReturn() {
    if (!editingQueueItemId || !parsed || !mapping) return;
    setQueueItems((prev) =>
      prev.map((item) =>
        item.id === editingQueueItemId
          ? {
              ...item,
              parsed,
              mapping,
              rows: editedRows,
              targetPlanilha: editingTargetPlanilha,
              status: item.status === 'erro' ? 'pendente' : item.status,
              error: undefined,
            }
          : item,
      ),
    );
    handleClearSingle();
  }

  function handleUpdateQueueItemPlanilha(id: string, targetPlanilha: TipoPlanilha) {
    setQueueItems((prev) =>
      prev.map((item) => (item.id === id ? { ...item, targetPlanilha } : item)),
    );
  }

  function handleToggleQueueItem(id: string) {
    setQueueItems((prev) =>
      prev.map((item) =>
        item.id === id && item.status !== 'importado'
          ? { ...item, selected: !item.selected }
          : item,
      ),
    );
  }

  function handleToggleAllQueueItems() {
    const selectable = queueItems.filter((q) => q.status !== 'importado');
    if (selectable.length === 0) return;
    const allSelected = selectable.every((q) => q.selected);
    setQueueItems((prev) =>
      prev.map((item) =>
        item.status === 'importado' ? item : { ...item, selected: !allSelected },
      ),
    );
  }

  function handleRemoveQueueItem(id: string) {
    setQueueItems((prev) => prev.filter((item) => item.id !== id));
  }

  const stats = useMemo(() => {
    const total = editedRows.length;
    const incomplete = editedRows.filter((r) => r.hasBlankFields).length;
    const complete = total - incomplete;
    const selected = editedRows.filter((r) => r.selected).length;
    return { total, complete, incomplete, selected };
  }, [editedRows]);

  const queueStats = useMemo(() => {
    const pendingItems = queueItems.filter((q) => q.status !== 'importado');
    const selectedPending = pendingItems.filter(
      (q) => q.selected && q.rows.some((r) => r.selected),
    );
    const totalSelectedRows = selectedPending.reduce(
      (sum, q) => sum + q.rows.filter((r) => r.selected).length,
      0,
    );
    const totalBlankRows = selectedPending.reduce(
      (sum, q) => sum + q.rows.filter((r) => r.selected && r.hasBlankFields).length,
      0,
    );
    const importedCount = queueItems.filter((q) => q.status === 'importado').length;
    const targetFrentes = Array.from(new Set(selectedPending.map((q) => q.targetPlanilha)));
    const frentesWithExistingData = targetFrentes.filter(
      (f) => (batchesByPlanilha?.[f] ?? 0) > 0,
    );
    return {
      totalSheets: queueItems.length,
      pendingCount: pendingItems.length,
      selectedSheetsCount: selectedPending.length,
      totalSelectedRows,
      totalBlankRows,
      importedCount,
      targetFrentes,
      frentesWithExistingData,
    };
  }, [queueItems, batchesByPlanilha]);

  async function handleConfirmImport() {
    if (!parsed) return;
    const itemsToImport = editedRows.filter((r) => r.selected).map((r) => r.data);

    if (itemsToImport.length === 0) return;

    setImporting(true);
    setParseError(null);
    try {
      let replacedMsg = '';
      if (existingBatchesCount > 0 && replacePrevious && onReplaceAllImports) {
        const replaced = await onReplaceAllImports(activePlanilha);
        replacedMsg = ` (planilha anterior e ${replaced.deletedExits} ${
          replaced.deletedExits === 1 ? 'registro de saída' : 'registros de saída'
        } removidos)`;
      }
      const displayName =
        parsed.sheetNames.length > 1
          ? `${parsed.fileName} (${parsed.activeSheet})`
          : parsed.fileName;
      const count = await onImportItems(displayName, itemsToImport, activePlanilha);
      setLastImportedPlanilha(activePlanilha);
      setImportSuccess(
        `${count} ${count === 1 ? 'item importado' : 'itens importados'} com sucesso para ${planilhaLabel}${replacedMsg}.`,
      );
      handleClearSingle();
    } catch (err) {
      setParseError(
        err instanceof Error ? err.message : 'Falha ao gravar lote de itens no banco.',
      );
    } finally {
      setImporting(false);
    }
  }

  async function handleConfirmQueueImport() {
    const selectedPending = queueItems.filter(
      (q) => q.status !== 'importado' && q.selected && q.rows.some((r) => r.selected),
    );
    if (selectedPending.length === 0) return;

    setImporting(true);
    setParseError(null);
    setImportSuccess(null);

    const replacedFrentes = new Set<TipoPlanilha>();
    let totalImportedItems = 0;
    let totalImportedSheets = 0;
    let totalDeletedExits = 0;
    const touchedFrentes = new Set<TipoPlanilha>();
    const failedMessages: string[] = [];

    try {
      for (let idx = 0; idx < selectedPending.length; idx++) {
        const qItem = selectedPending[idx];
        const rowsToImport = qItem.rows.filter((r) => r.selected).map((r) => r.data);
        const displayName =
          qItem.sheetCount > 1 || qItem.parsed.sheetNames.length > 1
            ? `${qItem.fileName} (${qItem.sheetName})`
            : qItem.fileName;

        setBatchProgress({
          current: idx + 1,
          total: selectedPending.length,
          label: `${displayName} → ${TIPO_PLANILHA_LABELS[qItem.targetPlanilha]}`,
        });

        try {
          // Only replace previous imports once per distinct destination frente in the batch
          if (
            replacePrevious &&
            onReplaceAllImports &&
            !replacedFrentes.has(qItem.targetPlanilha)
          ) {
            replacedFrentes.add(qItem.targetPlanilha);
            const existingInFrente = batchesByPlanilha?.[qItem.targetPlanilha] ?? 0;
            if (existingInFrente > 0) {
              const replaced = await onReplaceAllImports(qItem.targetPlanilha);
              totalDeletedExits += replaced.deletedExits;
            }
          }

          const imported = await onImportItems(
            displayName,
            rowsToImport,
            qItem.targetPlanilha,
          );
          totalImportedItems += imported;
          totalImportedSheets += 1;
          touchedFrentes.add(qItem.targetPlanilha);

          setQueueItems((prev) =>
            prev.map((it) =>
              it.id === qItem.id
                ? {
                    ...it,
                    status: 'importado',
                    selected: false,
                    importedCount: imported,
                    error: undefined,
                  }
                : it,
            ),
          );
        } catch (err) {
          const msg =
            err instanceof Error ? err.message : 'Erro ao gravar esta planilha.';
          failedMessages.push(`${displayName}: ${msg}`);
          setQueueItems((prev) =>
            prev.map((it) =>
              it.id === qItem.id ? { ...it, status: 'erro', error: msg } : it,
            ),
          );
        }
      }

      if (totalImportedSheets > 0) {
        const frentesArray = Array.from(touchedFrentes);
        if (frentesArray.length === 1) {
          onSelectPlanilha(frentesArray[0]);
          setLastImportedPlanilha(frentesArray[0]);
        } else {
          setLastImportedPlanilha(null);
        }
        const frentesText = frentesArray
          .map((f) => TIPO_PLANILHA_LABELS[f])
          .join(', ');
        const replacedText =
          totalDeletedExits > 0
            ? ` (${totalDeletedExits} ${
                totalDeletedExits === 1
                  ? 'saída vinculada removida'
                  : 'saídas vinculadas removidas'
              } na substituição)`
            : '';

        setImportSuccess(
          `${totalImportedSheets} ${
            totalImportedSheets === 1 ? 'planilha importada' : 'planilhas importadas'
          } (${totalImportedItems} ${
            totalImportedItems === 1 ? 'item' : 'itens'
          }) em ${frentesText}${replacedText}.`,
        );
      }

      if (failedMessages.length > 0) {
        setParseError(`Algumas planilhas falharam: ${failedMessages.join(' | ')}`);
      }
    } finally {
      setBatchProgress(null);
      setImporting(false);
    }
  }

  const mappingFields: { key: keyof ColumnMapping; label: string }[] = [
    { key: 'descricao', label: 'Descrição do Produto' },
    { key: 'marca', label: 'Marca' },
    { key: 'fornecedor', label: 'Fornecedor' },
    { key: 'unidade', label: 'Unidade' },
    { key: 'lote', label: 'Lote' },
    { key: 'dataValidade', label: 'Data de Validade' },
    { key: 'saldoAtual', label: 'Saldo Atual' },
    { key: 'ruaPalete', label: 'Rua / Palete' },
    { key: 'paleteOpcional', label: 'Palete (se separado)' },
    { key: 'observacoes', label: 'Observações' },
  ];

  const showingSinglePreview = Boolean(parsed && mapping);
  const showingQueue = queueItems.length > 0 && !showingSinglePreview;

  return (
    <div className="space-y-6">
      {importSuccess && (
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 bg-emerald-50 border border-emerald-200 rounded-xl px-5 py-4">
          <div className="flex items-center gap-2.5 text-sm font-medium text-emerald-900">
            <Check className="w-4 h-4 text-emerald-700 shrink-0" />
            <span>{importSuccess}</span>
          </div>
          <button
            type="button"
            onClick={onCompleteNavigate}
            className="px-3.5 py-1.5 text-xs font-semibold text-emerald-900 bg-white border border-emerald-300 rounded-lg hover:bg-emerald-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            Ver itens de{' '}
            {TIPO_PLANILHA_LABELS[lastImportedPlanilha || activePlanilha]}
          </button>
        </div>
      )}

      {parseError && (
        <div
          role="alert"
          className="flex items-center gap-2.5 text-xs font-medium text-red-700 bg-red-50 border border-red-200 rounded-xl px-4 py-3"
        >
          <AlertCircle className="w-4 h-4 shrink-0" />
          <span>{parseError}</span>
        </div>
      )}

      {/* Initial upload state */}
      {!showingSinglePreview && !showingQueue && (
        <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6">
          <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 pb-4 border-b border-slate-100">
            <div>
              <h2 className="font-display text-lg font-semibold text-slate-900">
                Extrair Planilha — {planilhaLabel}
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Envie uma ou múltiplas planilhas (.xlsx, .xls, .csv, .ods) de uma só vez, ou cole
                linhas do Excel.
                {activePlanilha === 'avariados' &&
                  ' Após importar em Avariados, você pode anexar fotos em cada item pela lista.'}
              </p>
            </div>
            <div className="flex items-center gap-2.5 shrink-0">
              <button
                type="button"
                onClick={() => downloadTemplateWorkbook(activePlanilha)}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
              >
                <Download className="w-3.5 h-3.5" />
                <span>Baixar Modelo ({planilhaLabel})</span>
              </button>
              <button
                type="button"
                onClick={() => setShowPasteBox((v) => !v)}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-medium rounded-lg border transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  showPasteBox
                    ? 'bg-slate-900 text-white border-slate-900'
                    : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                }`}
              >
                <ClipboardPaste className="w-3.5 h-3.5" />
                <span>Colar do Excel</span>
              </button>
            </div>
          </div>

          <div className="space-y-2">
            <p className="text-xs font-semibold text-slate-700">
              1. Escolha a planilha padrão de destino (ao importar múltiplos arquivos ou abas, você
              poderá definir a frente de cada um):
            </p>
            <div
              role="group"
              aria-label="Planilha de destino para importação"
              className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-2"
            >
              {TIPO_PLANILHA_ORDER.map((planKey) => {
                const selected = planKey === activePlanilha;
                return (
                  <button
                    key={planKey}
                    type="button"
                    onClick={() => {
                      onSelectPlanilha(planKey);
                      setImportSuccess(null);
                      setParseError(null);
                    }}
                    aria-pressed={selected}
                    className={`px-3.5 py-2.5 text-left rounded-lg border text-xs font-medium transition-colors cursor-pointer flex items-center justify-between gap-2 ${
                      selected
                        ? 'bg-slate-900 text-white border-slate-900'
                        : 'bg-slate-50 text-slate-700 border-slate-200 hover:bg-slate-100 hover:text-slate-900'
                    }`}
                  >
                    <span className="truncate">{TIPO_PLANILHA_LABELS[planKey]}</span>
                    {selected && <Check className="w-3.5 h-3.5 text-emerald-400 shrink-0" />}
                  </button>
                );
              })}
            </div>
          </div>

          {showPasteBox ? (
            <div className="space-y-3">
              <label htmlFor="paste-area" className="block text-xs font-semibold text-slate-700">
                Cole aqui as células copiadas do Excel ou Google Sheets (incluindo a linha de
                cabeçalho)
              </label>
              <textarea
                id="paste-area"
                rows={7}
                value={pasteText}
                onChange={(e) => setPasteText(e.target.value)}
                placeholder={
                  'Descrição do Produto\tMarca\tFornecedor\tUnidade\tLote\tData de Validade\tSaldo Atual\tRua / Palete\nLeite Condensado 395g\tNestlé\tDistribuidora Brasil\tUN\tL2604-88A\t15/10/2026\t48\tRua 04 · Palete B12'
                }
                className="w-full px-3.5 py-2.5 font-mono text-xs text-slate-900 bg-slate-50 border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => setShowPasteBox(false)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-600 hover:text-slate-900 cursor-pointer"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  onClick={handlePasteSubmit}
                  className="px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  Processar Dados Colados
                </button>
              </div>
            </div>
          ) : (
            <div
              onDragOver={(e) => {
                e.preventDefault();
                setIsDragging(true);
              }}
              onDragLeave={() => setIsDragging(false)}
              onDrop={(e) => {
                e.preventDefault();
                setIsDragging(false);
                if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                  handleFilesSelect(e.dataTransfer.files);
                }
              }}
              className={`border-2 border-dashed rounded-xl p-10 text-center transition-colors ${
                isDragging
                  ? 'border-blue-600 bg-blue-50/50'
                  : 'border-slate-300 bg-slate-50/60 hover:border-slate-400'
              }`}
            >
              <input
                ref={fileInputRef}
                type="file"
                multiple
                accept=".xlsx,.xls,.csv,.ods"
                onChange={(e) => {
                  if (e.target.files && e.target.files.length > 0) {
                    handleFilesSelect(e.target.files);
                  }
                }}
                className="hidden"
              />
              <div className="max-w-lg mx-auto space-y-4">
                <div className="w-11 h-11 mx-auto rounded-lg bg-white border border-slate-200 flex items-center justify-center text-blue-700">
                  <FileSpreadsheet className="w-5 h-5" />
                </div>
                <div className="space-y-1">
                  <p className="text-sm font-semibold text-slate-900">
                    Arraste uma ou várias planilhas aqui ou selecione do computador
                  </p>
                  <p className="text-xs text-slate-500">
                    Suporta múltiplos arquivos (.xlsx, .xls, .csv, .ods) e arquivos com várias
                    abas · Direcionamento automático pelo nome do arquivo ou aba
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors cursor-pointer"
                >
                  <Upload className="w-4 h-4" />
                  <span>Selecionar Planilha(s)</span>
                </button>
              </div>
            </div>
          )}

          {existingBatchesCount > 0 && onGoHistory && (
            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-2 pt-3 border-t border-slate-100 text-xs text-slate-600">
              <span>
                Você possui{' '}
                <strong className="font-semibold text-slate-900">
                  {existingBatchesCount}{' '}
                  {existingBatchesCount === 1 ? 'importação anterior' : 'importações anteriores'}
                </strong>{' '}
                em {planilhaLabel}. Ao substituir ou excluir, apenas os dados desta planilha são
                afetados.
              </span>
              <button
                type="button"
                onClick={onGoHistory}
                className="text-blue-700 font-semibold hover:underline text-left sm:text-right cursor-pointer whitespace-nowrap shrink-0"
              >
                Excluir ou gerenciar importações anteriores
              </button>
            </div>
          )}
        </div>
      )}

      {/* Multi-spreadsheet batch queue view */}
      {showingQueue && (
        <div className="space-y-5">
          <div
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={(e) => {
              e.preventDefault();
              setIsDragging(false);
              if (e.dataTransfer.files && e.dataTransfer.files.length > 0) {
                handleFilesSelect(e.dataTransfer.files, true);
              }
            }}
            className={`bg-white border rounded-xl p-6 space-y-5 transition-colors ${
              isDragging ? 'border-blue-600 bg-blue-50/30' : 'border-slate-200'
            }`}
          >
            <input
              ref={addMoreFilesInputRef}
              type="file"
              multiple
              accept=".xlsx,.xls,.csv,.ods"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleFilesSelect(e.target.files, true);
                }
              }}
              className="hidden"
            />

            <div className="flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-base font-display font-semibold text-slate-900">
                  <Layers className="w-4 h-4 text-blue-700 shrink-0" />
                  <span>Importação em Lote — Múltiplas Planilhas</span>
                </div>
                <p className="text-xs text-slate-500">
                  <span className="font-mono tabular-nums font-medium text-slate-700">
                    {queueStats.totalSheets}
                  </span>{' '}
                  {queueStats.totalSheets === 1 ? 'planilha na fila' : 'planilhas na fila'} ·{' '}
                  <span className="font-mono tabular-nums font-medium text-slate-700">
                    {queueStats.totalSelectedRows}
                  </span>{' '}
                  {queueStats.totalSelectedRows === 1
                    ? 'item selecionado'
                    : 'itens selecionados'}
                  {queueStats.totalBlankRows > 0 && (
                    <>
                      {' '}
                      ·{' '}
                      <span className="text-amber-700 font-medium tabular-nums">
                        {queueStats.totalBlankRows} com campos em branco
                      </span>
                    </>
                  )}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                <button
                  type="button"
                  disabled={importing}
                  onClick={() => addMoreFilesInputRef.current?.click()}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Adicionar mais planilhas</span>
                </button>
                <button
                  type="button"
                  disabled={importing}
                  onClick={handleClearQueue}
                  className="inline-flex items-center gap-1.5 px-3 py-2 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  <span>Limpar Fila</span>
                </button>
                <button
                  type="button"
                  onClick={handleConfirmQueueImport}
                  disabled={
                    importing ||
                    queueStats.selectedSheetsCount === 0 ||
                    queueStats.totalSelectedRows === 0
                  }
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Check className="w-4 h-4" />
                  <span>
                    {importing
                      ? batchProgress
                        ? `Importando ${batchProgress.current}/${batchProgress.total}...`
                        : 'Importando...'
                      : `Importar ${queueStats.selectedSheetsCount} ${
                          queueStats.selectedSheetsCount === 1 ? 'planilha' : 'planilhas'
                        } (${queueStats.totalSelectedRows} ${
                          queueStats.totalSelectedRows === 1 ? 'item' : 'itens'
                        })`}
                  </span>
                </button>
              </div>
            </div>

            {batchProgress && (
              <div className="bg-blue-50 border border-blue-200 rounded-lg px-4 py-3 flex items-center justify-between gap-3 text-xs text-blue-900">
                <span className="font-medium truncate">
                  Processando: {batchProgress.label}
                </span>
                <span className="font-mono tabular-nums font-semibold shrink-0">
                  {batchProgress.current} de {batchProgress.total}
                </span>
              </div>
            )}

            {queueStats.frentesWithExistingData.length > 0 && onReplaceAllImports && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pb-2 border-b border-slate-100">
                <label className="inline-flex items-start sm:items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={replacePrevious}
                    disabled={importing}
                    onChange={(e) => setReplacePrevious(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600 mt-0.5 sm:mt-0"
                  />
                  <span>
                    Substituir importações anteriores de cada frente selecionada (
                    {queueStats.frentesWithExistingData
                      .map((f) => TIPO_PLANILHA_LABELS[f])
                      .join(', ')}
                    ). Várias planilhas para a mesma frente são somadas após uma única limpeza.
                  </span>
                </label>
              </div>
            )}

            <div className="overflow-x-auto border border-slate-200 rounded-xl">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200">
                  <tr className="text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todas as planilhas pendentes"
                        checked={
                          queueStats.pendingCount > 0 &&
                          queueStats.selectedSheetsCount === queueStats.pendingCount
                        }
                        disabled={importing || queueStats.pendingCount === 0}
                        onChange={handleToggleAllQueueItems}
                        className="rounded border-slate-300 text-blue-700"
                      />
                    </th>
                    <th className="py-2.5 px-3 min-w-[230px]">Arquivo / Aba</th>
                    <th className="py-2.5 px-3 min-w-[220px]">Frente de Destino</th>
                    <th className="py-2.5 px-3 text-right min-w-[100px]">Itens</th>
                    <th className="py-2.5 px-3 min-w-[155px]">Situação</th>
                    <th className="py-2.5 px-3 text-right min-w-[180px]">Ações</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {queueItems.map((qItem) => {
                    const selectedRowCount = qItem.rows.filter((r) => r.selected).length;
                    const blankRowCount = qItem.rows.filter(
                      (r) => r.selected && r.hasBlankFields,
                    ).length;
                    const existingBatchesInTarget =
                      batchesByPlanilha?.[qItem.targetPlanilha] ?? 0;

                    return (
                      <tr
                        key={qItem.id}
                        className={
                          qItem.status === 'importado'
                            ? 'bg-emerald-50/40'
                            : !qItem.selected
                              ? 'opacity-55'
                              : 'hover:bg-slate-50/80'
                        }
                      >
                        <td className="py-3 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={qItem.selected}
                            disabled={importing || qItem.status === 'importado'}
                            onChange={() => handleToggleQueueItem(qItem.id)}
                            className="rounded border-slate-300 text-blue-700"
                          />
                        </td>
                        <td className="py-3 px-3">
                          <div className="flex items-start gap-2">
                            <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0 mt-0.5" />
                            <div className="min-w-0">
                              <p className="font-semibold text-slate-900 truncate max-w-[260px]">
                                {qItem.fileName}
                              </p>
                              {(qItem.sheetCount > 1 || qItem.parsed.sheetNames.length > 1) && (
                                <p className="text-[11px] text-slate-500 truncate">
                                  Aba: {qItem.sheetName}
                                </p>
                              )}
                            </div>
                          </div>
                        </td>
                        <td className="py-3 px-3">
                          <div className="space-y-1">
                            <select
                              aria-label={`Frente de destino para ${qItem.fileName}`}
                              value={qItem.targetPlanilha}
                              disabled={importing || qItem.status === 'importado'}
                              onChange={(e) =>
                                handleUpdateQueueItemPlanilha(
                                  qItem.id,
                                  e.target.value as TipoPlanilha,
                                )
                              }
                              className="w-full px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700 disabled:bg-slate-100"
                            >
                              {TIPO_PLANILHA_ORDER.map((planKey) => (
                                <option key={planKey} value={planKey}>
                                  {TIPO_PLANILHA_LABELS[planKey]}
                                </option>
                              ))}
                            </select>
                            {qItem.status !== 'importado' &&
                              replacePrevious &&
                              existingBatchesInTarget > 0 && (
                                <p className="text-[11px] text-slate-500">
                                  Substituirá {existingBatchesInTarget}{' '}
                                  {existingBatchesInTarget === 1
                                    ? 'lote anterior'
                                    : 'lotes anteriores'}
                                </p>
                              )}
                          </div>
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums">
                          <span className="font-semibold text-slate-900">
                            {selectedRowCount}
                          </span>
                          <span className="text-slate-400">/{qItem.rows.length}</span>
                        </td>
                        <td className="py-3 px-3">
                          {qItem.status === 'importado' ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-semibold">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Importado ({qItem.importedCount ?? selectedRowCount})
                              </span>
                            </span>
                          ) : qItem.status === 'erro' ? (
                            <span
                              className="inline-flex items-center gap-1 text-red-700 font-medium"
                              title={qItem.error}
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[140px]">
                                {qItem.error || 'Erro ao importar'}
                              </span>
                            </span>
                          ) : blankRowCount > 0 ? (
                            <span className="inline-flex items-center gap-1 text-amber-700 font-medium tabular-nums">
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span>{blankRowCount} com campos em branco</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 text-slate-600 font-medium">
                              Pronto para importar
                            </span>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            {qItem.status !== 'importado' && (
                              <button
                                type="button"
                                disabled={importing}
                                onClick={() => handleEditQueueItem(qItem)}
                                className="px-2.5 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                              >
                                Revisar / Editar
                              </button>
                            )}
                            <button
                              type="button"
                              disabled={importing}
                              aria-label={`Remover ${qItem.fileName} da fila`}
                              onClick={() => handleRemoveQueueItem(qItem.id)}
                              className="p-1.5 text-slate-500 hover:text-red-700 hover:bg-red-50 rounded-lg disabled:opacity-50 transition-colors cursor-pointer"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>

            <p className="text-[11px] text-slate-500">
              Dica: você pode arrastar mais planilhas diretamente sobre esta tabela para adicioná-las
              à fila ou clicar em &ldquo;Revisar / Editar&rdquo; para ajustar colunas e células de
              uma planilha específica antes de importar.
            </p>
          </div>
        </div>
      )}

      {/* Single-file preview or Queue-item editor */}
      {showingSinglePreview && parsed && mapping && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
            <input
              ref={addMoreFilesInputRef}
              type="file"
              multiple
              accept=".xlsx,.xls,.csv,.ods"
              onChange={(e) => {
                if (e.target.files && e.target.files.length > 0) {
                  handleFilesSelect(e.target.files, true);
                }
              }}
              className="hidden"
            />

            <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4 pb-4 border-b border-slate-100">
              <div className="space-y-1">
                <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                  <FileSpreadsheet className="w-4 h-4 text-blue-700 shrink-0" />
                  <span className="truncate">
                    {parsed.fileName}
                    {parsed.sheetNames.length > 1 ? ` · Aba: ${parsed.activeSheet}` : ''}
                  </span>
                </div>
                <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500">
                  <span className="tabular-nums">{stats.total} linhas extraídas</span>
                  <span aria-hidden="true">·</span>
                  <span className="text-emerald-700 font-medium tabular-nums">
                    {stats.complete} completas
                  </span>
                  {stats.incomplete > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span className="text-amber-700 font-medium tabular-nums">
                        {stats.incomplete} com campos em branco (serão importadas normalmente)
                      </span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2.5 shrink-0">
                {parsed.sheetNames.length > 1 && !editingQueueItemId && (
                  <div className="flex items-center gap-2">
                    <label htmlFor="sheet-select" className="text-xs font-medium text-slate-600">
                      Aba:
                    </label>
                    <select
                      id="sheet-select"
                      value={parsed.activeSheet}
                      onChange={(e) => handleSheetChange(e.target.value)}
                      className="px-2.5 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg"
                    >
                      {parsed.sheetNames.map((name) => (
                        <option key={name} value={name}>
                          {name}
                        </option>
                      ))}
                    </select>
                  </div>
                )}

                {!editingQueueItemId && singleValidSheetCount > 1 && (
                  <button
                    type="button"
                    onClick={handleExpandCurrentWorkbookToQueue}
                    className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-blue-700 bg-blue-50 border border-blue-200 rounded-lg hover:bg-blue-100 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    <Layers className="w-3.5 h-3.5" />
                    <span>Importar todas as {singleValidSheetCount} abas em lote</span>
                  </button>
                )}

                {!editingQueueItemId && (
                  <>
                    <button
                      type="button"
                      onClick={() => addMoreFilesInputRef.current?.click()}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Plus className="w-3.5 h-3.5" />
                      <span>Adicionar mais planilhas</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleClearSingle}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Trocar Planilha</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleConfirmImport}
                      disabled={importing || stats.selected === 0}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Check className="w-4 h-4" />
                      <span>
                        {importing
                          ? 'Importando...'
                          : `Importar ${stats.selected} ${
                              stats.selected === 1 ? 'item' : 'itens'
                            } em ${planilhaLabel}`}
                      </span>
                    </button>
                  </>
                )}

                {editingQueueItemId && (
                  <>
                    <button
                      type="button"
                      onClick={handleClearSingle}
                      className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Cancelar Edição</span>
                    </button>
                    <button
                      type="button"
                      onClick={handleSaveQueueItemAndReturn}
                      className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <ArrowLeft className="w-4 h-4" />
                      <span>Salvar e voltar à fila ({queueItems.length})</span>
                    </button>
                  </>
                )}
              </div>
            </div>

            <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-1 pb-2 border-b border-slate-100">
              <div className="flex flex-wrap items-center gap-2">
                <label
                  htmlFor="import-target-planilha"
                  className="text-xs font-semibold text-slate-700"
                >
                  Planilha de destino:
                </label>
                <select
                  id="import-target-planilha"
                  value={editingQueueItemId ? editingTargetPlanilha : activePlanilha}
                  onChange={(e) => {
                    const nextVal = e.target.value as TipoPlanilha;
                    if (editingQueueItemId) {
                      setEditingTargetPlanilha(nextVal);
                    } else {
                      onSelectPlanilha(nextVal);
                    }
                  }}
                  className="px-2.5 py-1.5 text-xs font-medium text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                >
                  {TIPO_PLANILHA_ORDER.map((planKey) => (
                    <option key={planKey} value={planKey}>
                      {TIPO_PLANILHA_LABELS[planKey]}
                    </option>
                  ))}
                </select>
              </div>

              {!editingQueueItemId && existingBatchesCount > 0 && onReplaceAllImports && (
                <label className="inline-flex items-center gap-2 text-xs font-medium text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={replacePrevious}
                    onChange={(e) => setReplacePrevious(e.target.checked)}
                    className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
                  />
                  <span>
                    Substituir planilha anterior de {planilhaLabel} (excluir itens importados e
                    saídas vinculadas apenas desta planilha)
                  </span>
                </label>
              )}
            </div>

            <div className="space-y-3">
              <p className="text-xs font-semibold text-slate-700">
                Correspondência das colunas da planilha
              </p>
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3.5">
                {mappingFields.map((mf) => (
                  <div key={mf.key} className="space-y-1">
                    <label
                      htmlFor={`map-${mf.key}`}
                      className="block text-xs font-medium text-slate-600"
                    >
                      {mf.label}
                    </label>
                    <select
                      id={`map-${mf.key}`}
                      value={mapping[mf.key]}
                      onChange={(e) => handleMappingChange(mf.key, e.target.value)}
                      className="w-full px-2.5 py-1.5 text-xs bg-white border border-slate-300 text-slate-900 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-600/20 focus:border-blue-700"
                    >
                      <option value="">— Não mapeado —</option>
                      {parsed.headers.map((header) => (
                        <option key={header} value={header}>
                          {header}
                        </option>
                      ))}
                    </select>
                  </div>
                ))}
              </div>
            </div>
          </div>

          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 flex items-center justify-between gap-4">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">
                  Pré-visualização e Correção Rápida
                </h3>
                <p className="text-xs text-slate-500">
                  Você pode editar qualquer célula diretamente abaixo antes de confirmar a
                  importação.
                </p>
              </div>
              <span className="font-mono text-xs text-slate-500 tabular-nums shrink-0">
                {stats.selected} selecionados
              </span>
            </div>

            <div className="overflow-x-auto max-h-[480px]">
              <table className="w-full text-left border-collapse">
                <thead className="bg-slate-50 border-b border-slate-200 sticky top-0 z-10">
                  <tr className="text-xs font-semibold text-slate-600">
                    <th className="py-2.5 px-3 w-10 text-center">
                      <input
                        type="checkbox"
                        aria-label="Selecionar todos os itens da planilha"
                        checked={editedRows.length > 0 && stats.selected === editedRows.length}
                        onChange={handleToggleAllRows}
                        className="rounded border-slate-300 text-blue-700"
                      />
                    </th>
                    <th className="py-2.5 px-3 w-12 font-mono">#</th>
                    <th className="py-2.5 px-3 min-w-[220px]">Descrição do Produto</th>
                    <th className="py-2.5 px-3 min-w-[140px]">Marca</th>
                    <th className="py-2.5 px-3 min-w-[160px]">Fornecedor</th>
                    <th className="py-2.5 px-3 min-w-[110px]">Unidade</th>
                    <th className="py-2.5 px-3 min-w-[120px]">Lote</th>
                    <th className="py-2.5 px-3 min-w-[145px]">Data Validade</th>
                    <th className="py-2.5 px-3 min-w-[100px] text-right">Saldo Atual</th>
                    <th className="py-2.5 px-3 min-w-[160px]">Rua / Palete</th>
                    <th className="py-2.5 px-3 min-w-[155px]">Situação</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {editedRows.map((row) => {
                    return (
                      <tr
                        key={row.rowIndex}
                        className={
                          !row.selected
                            ? 'opacity-50'
                            : row.hasBlankFields
                              ? 'bg-amber-50/30 hover:bg-amber-50/50'
                              : 'hover:bg-slate-50/80'
                        }
                      >
                        <td className="py-2 px-3 text-center">
                          <input
                            type="checkbox"
                            checked={row.selected}
                            onChange={() => handleRowToggle(row.rowIndex)}
                            className="rounded border-slate-300 text-blue-700"
                          />
                        </td>
                        <td className="py-2 px-3 font-mono text-slate-400 tabular-nums">
                          {row.rowIndex}
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.data.descricao}
                            placeholder="Em branco"
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'descricao', e.target.value)
                            }
                            className={`w-full px-2 py-1 text-xs bg-white border rounded ${
                              !row.data.descricao ? 'border-amber-300' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.marcaMax}
                            value={row.data.marca || ''}
                            placeholder="Opcional"
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'marca', e.target.value)
                            }
                            className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            maxLength={FIELD_LIMITS.fornecedorMax}
                            value={row.data.fornecedor || ''}
                            placeholder="Opcional"
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'fornecedor', e.target.value)
                            }
                            className="w-full px-2 py-1 text-xs bg-white border border-slate-200 rounded"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.data.unidade}
                            placeholder="Em branco"
                            onChange={(e) =>
                              handleCellEdit(
                                row.rowIndex,
                                'unidade',
                                e.target.value.toUpperCase(),
                              )
                            }
                            className={`w-full px-2 py-1 font-mono text-xs uppercase bg-white border rounded ${
                              !row.data.unidade ? 'border-amber-300' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.data.lote}
                            placeholder="Em branco"
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'lote', e.target.value)
                            }
                            className={`w-full px-2 py-1 font-mono text-xs bg-white border rounded ${
                              !row.data.lote ? 'border-amber-300' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="date"
                            value={row.data.dataValidade}
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'dataValidade', e.target.value)
                            }
                            className={`w-full px-2 py-1 font-mono text-xs bg-white border rounded ${
                              !row.data.dataValidade ? 'border-amber-300' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            inputMode="decimal"
                            value={String(row.data.saldoAtual)}
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'saldoAtual', e.target.value)
                            }
                            className="w-full px-2 py-1 font-mono text-xs text-right tabular-nums bg-white border border-slate-200 rounded"
                          />
                        </td>
                        <td className="py-1.5 px-2">
                          <input
                            type="text"
                            value={row.data.ruaPalete}
                            placeholder="Em branco"
                            onChange={(e) =>
                              handleCellEdit(row.rowIndex, 'ruaPalete', e.target.value)
                            }
                            className={`w-full px-2 py-1 text-xs bg-white border rounded ${
                              !row.data.ruaPalete ? 'border-amber-300' : 'border-slate-200'
                            }`}
                          />
                        </td>
                        <td className="py-2 px-3">
                          {!row.hasBlankFields ? (
                            <span className="inline-flex items-center gap-1 text-emerald-700 font-medium">
                              <Check className="w-3.5 h-3.5 shrink-0" />
                              <span>Completo</span>
                            </span>
                          ) : (
                            <span
                              className="inline-flex items-center gap-1 text-amber-700 font-medium"
                              title={`Campos em branco: ${row.missingFields.join(', ')}. O item será importado normalmente.`}
                            >
                              <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                              <span className="truncate max-w-[155px]">
                                Sem: {row.missingFields.join(', ')}
                              </span>
                            </span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
