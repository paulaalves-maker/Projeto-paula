import React, { useEffect, useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  ClipboardList,
  Download,
  MapPin,
  Printer,
  X,
} from 'lucide-react';
import {
  EXIT_FIELD_LIMITS,
  ItemExit,
  MOTIVO_SAIDA_LABELS,
  TIPO_PLANILHA_LABELS,
  TipoPlanilha,
  formatIsoToBrDate,
  formatNumberPtBr,
  normalizeTipoPlanilha,
} from '../types/inventory';
import {
  exportPickingReportToExcel,
  groupPickingByAddress,
  sortExitsForPicking,
} from '../utils/spreadsheet';

interface PickingReportModalProps {
  activePlanilha: TipoPlanilha;
  initialScope: 'atual' | 'todas';
  scopedPendingExits: ItemExit[];
  allPendingExits: ItemExit[];
  defaultCollectorName: string;
  onConfirmCollection: (
    exitId: string,
    recolhidoPor: string,
    observacaoRecolhimento?: string,
  ) => Promise<void>;
  onClose: () => void;
}

export function PickingReportModal({
  activePlanilha,
  initialScope,
  scopedPendingExits,
  allPendingExits,
  defaultCollectorName,
  onConfirmCollection,
  onClose,
}: PickingReportModalProps) {
  const [reportScope, setReportScope] = useState<'atual' | 'todas'>(initialScope);
  const [layoutMode, setLayoutMode] = useState<'agrupado' | 'sequencial'>('agrupado');
  const [sortBy, setSortBy] = useState<'endereco' | 'data' | 'produto'>('endereco');
  const [checkedIds, setCheckedIds] = useState<Set<string>>(new Set());
  const [collectorName, setCollectorName] = useState(defaultCollectorName);
  const [collectorObs, setCollectorObs] = useState('');
  const [confirmingBatch, setConfirmingBatch] = useState(false);
  const [batchError, setBatchError] = useState<string | null>(null);

  useEffect(() => {
    document.body.classList.add('has-report-modal');
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => {
      document.body.classList.remove('has-report-modal');
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [onClose]);

  const activeExits = useMemo(
    () => (reportScope === 'todas' ? allPendingExits : scopedPendingExits),
    [reportScope, allPendingExits, scopedPendingExits],
  );

  const orderedExits = useMemo(
    () => sortExitsForPicking(activeExits, layoutMode === 'agrupado' ? 'endereco' : sortBy),
    [activeExits, layoutMode, sortBy],
  );

  const addressGroups = useMemo(
    () => groupPickingByAddress(activeExits),
    [activeExits],
  );

  const totalQuantidade = useMemo(
    () => orderedExits.reduce((sum, ex) => sum + ex.quantidadeSaida, 0),
    [orderedExits],
  );

  const checkedInScopeCount = useMemo(
    () => orderedExits.filter((ex) => checkedIds.has(ex.id)).length,
    [orderedExits, checkedIds],
  );

  const emittedAt = useMemo(
    () =>
      new Date().toLocaleString('pt-BR', {
        day: '2-digit',
        month: '2-digit',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      }),
    [],
  );

  const scopeLabel =
    reportScope === 'todas'
      ? 'Todas as planilhas (Depósito 14)'
      : TIPO_PLANILHA_LABELS[activePlanilha];

  function toggleChecked(id: string) {
    setCheckedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  function toggleCheckAll() {
    if (checkedInScopeCount === orderedExits.length && orderedExits.length > 0) {
      setCheckedIds(new Set());
    } else {
      setCheckedIds(new Set(orderedExits.map((ex) => ex.id)));
    }
  }

  async function handleConfirmCheckedPicking(e: React.FormEvent) {
    e.preventDefault();
    const idsToConfirm = orderedExits.filter((ex) => checkedIds.has(ex.id)).map((ex) => ex.id);
    if (idsToConfirm.length === 0) return;

    const cleanCollector = collectorName.trim();
    if (!cleanCollector) {
      setBatchError('Informe o nome de quem realizou o picking / recolhimento.');
      return;
    }

    setConfirmingBatch(true);
    setBatchError(null);
    try {
      for (const exitId of idsToConfirm) {
        await onConfirmCollection(exitId, cleanCollector, collectorObs.trim() || undefined);
      }
      setCheckedIds((prev) => {
        const next = new Set(prev);
        for (const id of idsToConfirm) next.delete(id);
        return next;
      });
      setCollectorObs('');
    } catch (err) {
      setBatchError(
        err instanceof Error
          ? err.message
          : 'Não foi possível confirmar todos os recolhimentos marcados.',
      );
    } finally {
      setConfirmingBatch(false);
    }
  }

  const showPlanilhaTag = reportScope === 'todas';

  return createPortal(
    <div
      id="report-print-portal"
      className="fixed inset-0 z-50 bg-slate-900/50 flex items-start justify-center p-4 sm:p-6 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-label="Relatório de Picking — Itens a Recolher"
    >
      <div className="w-full max-w-6xl bg-white border border-slate-200 rounded-xl overflow-hidden my-4 print:border-none print:rounded-none print:my-0 print:max-w-none">
        <div className="px-5 py-3.5 bg-slate-50 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
            <ClipboardList className="w-4 h-4 text-blue-700" />
            <span>Relatório de Picking — Itens a Recolher ({orderedExits.length})</span>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={orderedExits.length === 0}
              onClick={() =>
                exportPickingReportToExcel(orderedExits, {
                  scopeLabel,
                  generatedBy: defaultCollectorName,
                  sortBy: layoutMode === 'agrupado' ? 'endereco' : sortBy,
                })
              }
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              disabled={orderedExits.length === 0}
              onClick={() => window.print()}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir / Salvar PDF</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Fechar relatório de picking"
              className="p-2 text-slate-500 hover:text-slate-900 hover:bg-slate-200/60 rounded-lg transition-colors cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="px-5 py-3 bg-white border-b border-slate-200 flex flex-wrap items-center justify-between gap-3 print:hidden">
          <div className="flex flex-wrap items-center gap-2.5">
            <div
              role="group"
              aria-label="Escopo do picking"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setReportScope('atual')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  reportScope === 'atual'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {TIPO_PLANILHA_LABELS[activePlanilha]} ({scopedPendingExits.length})
              </button>
              <button
                type="button"
                onClick={() => setReportScope('todas')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  reportScope === 'todas'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Todo Depósito 14 ({allPendingExits.length})
              </button>
            </div>

            <div
              role="group"
              aria-label="Organização da rota"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg"
            >
              <button
                type="button"
                onClick={() => setLayoutMode('agrupado')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  layoutMode === 'agrupado'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Agrupado por Rua / Palete
              </button>
              <button
                type="button"
                onClick={() => setLayoutMode('sequencial')}
                className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  layoutMode === 'sequencial'
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Lista sequencial
              </button>
            </div>
          </div>

          {layoutMode === 'sequencial' && (
            <label className="inline-flex items-center gap-2 text-xs text-slate-600">
              <span>Ordenar por</span>
              <select
                value={sortBy}
                onChange={(e) => setSortBy(e.target.value as 'endereco' | 'data' | 'produto')}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700"
              >
                <option value="endereco">Rota (Rua / Palete)</option>
                <option value="data">Data da Solicitação</option>
                <option value="produto">Produto (A–Z)</option>
              </select>
            </label>
          )}
        </div>

        <div className="p-6 space-y-5 print:p-0">
          <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200">
            <div className="space-y-1">
              <p className="text-xs font-medium text-slate-500">
                Depósito 14 · {scopeLabel}
              </p>
              <h2 className="font-display text-xl font-bold text-slate-900 tracking-tight">
                Romaneio de Picking — Itens a Recolher
              </h2>
            </div>
            <div className="text-xs text-slate-600 sm:text-right space-y-0.5">
              <div>
                Emitido em: <strong className="font-mono text-slate-900">{emittedAt}</strong>
              </div>
              <div>
                Rota: <strong className="text-slate-900">Ordenada por Rua / Palete</strong>
              </div>
            </div>
          </header>

          <section
            aria-label="Totais do picking"
            className="grid grid-cols-2 sm:grid-cols-4 border border-slate-200 rounded-lg divide-y sm:divide-y-0 sm:divide-x divide-slate-200"
          >
            <div className="p-3.5">
              <p className="text-xs text-slate-500">Itens a Recolher</p>
              <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {orderedExits.length}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-xs text-slate-500">Endereços (Paradas)</p>
              <p className="mt-1 font-mono text-xl font-semibold text-blue-700 tabular-nums">
                {addressGroups.length}
              </p>
            </div>
            <div className="p-3.5">
              <p className="text-xs text-slate-500">Quantidade Total</p>
              <p className="mt-1 font-mono text-xl font-semibold text-slate-900 tabular-nums">
                {formatNumberPtBr(totalQuantidade)}
              </p>
            </div>
            <div className="p-3.5 print:hidden">
              <p className="text-xs text-slate-500">Marcados na Separação</p>
              <p className="mt-1 font-mono text-xl font-semibold text-emerald-700 tabular-nums">
                {checkedInScopeCount} / {orderedExits.length}
              </p>
            </div>
            <div className="hidden p-3.5 print:block">
              <p className="text-xs text-slate-500">Conferente Separação</p>
              <p className="mt-2 text-xs text-slate-400 border-b border-slate-300 pb-1">
                &nbsp;
              </p>
            </div>
          </section>

          {checkedInScopeCount > 0 && (
            <form
              onSubmit={handleConfirmCheckedPicking}
              className="bg-emerald-50/70 border border-emerald-200 rounded-lg p-3.5 space-y-2.5 print:hidden"
            >
              <div className="flex flex-col lg:flex-row lg:items-end gap-3">
                <div className="flex-1 min-w-[200px] space-y-1">
                  <label
                    htmlFor="picking-collector-name"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Conferido por (equipe de separação) *
                  </label>
                  <input
                    id="picking-collector-name"
                    type="text"
                    maxLength={EXIT_FIELD_LIMITS.recolhidoPorMax}
                    value={collectorName}
                    onChange={(e) => {
                      setCollectorName(e.target.value);
                      if (batchError) setBatchError(null);
                    }}
                    placeholder="Nome de quem recolheu os itens"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <div className="flex-1 min-w-[220px] space-y-1">
                  <label
                    htmlFor="picking-collector-obs"
                    className="block text-[11px] font-semibold text-slate-700"
                  >
                    Observação da separação (opcional)
                  </label>
                  <input
                    id="picking-collector-obs"
                    type="text"
                    maxLength={EXIT_FIELD_LIMITS.observacaoRecolhimentoMax}
                    value={collectorObs}
                    onChange={(e) => setCollectorObs(e.target.value)}
                    placeholder="Ex.: Recolhido conforme romaneio de picking"
                    className="w-full px-3 py-1.5 text-xs text-slate-900 bg-white border border-slate-300 rounded-lg focus:outline-none focus:border-blue-700"
                  />
                </div>

                <button
                  type="submit"
                  disabled={confirmingBatch}
                  className="inline-flex items-center justify-center gap-1.5 px-4 py-2 text-xs font-semibold text-white bg-emerald-700 rounded-lg hover:bg-emerald-800 disabled:opacity-60 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>
                    {confirmingBatch
                      ? 'Confirmando...'
                      : `Confirmar recolhimento (${checkedInScopeCount})`}
                  </span>
                </button>
              </div>
              {batchError && <p className="text-xs font-medium text-red-700">{batchError}</p>}
            </form>
          )}

          {orderedExits.length === 0 ? (
            <div className="border border-slate-200 rounded-lg p-8 text-center text-sm text-slate-500">
              Nenhum item aguardando recolhimento neste escopo.
            </div>
          ) : (
            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr className="font-semibold text-slate-700">
                      <th className="py-2.5 px-2.5 w-10 text-center print:hidden">
                        <input
                          type="checkbox"
                          aria-label="Marcar todos os itens do picking"
                          checked={
                            orderedExits.length > 0 &&
                            checkedInScopeCount === orderedExits.length
                          }
                          onChange={toggleCheckAll}
                          className="rounded border-slate-300 text-blue-700"
                        />
                      </th>
                      <th className="py-2.5 px-2.5 w-12 text-center">#</th>
                      <th className="py-2.5 px-3 min-w-[140px]">Rua / Palete</th>
                      <th className="py-2.5 px-3 min-w-[215px]">Produto / Descrição</th>
                      <th className="py-2.5 px-3 min-w-[110px]">Lote</th>
                      <th className="py-2.5 px-3 min-w-[95px]">Validade</th>
                      <th className="py-2.5 px-3 text-right min-w-[105px]">Qtd. Recolher</th>
                      <th className="py-2.5 px-3 min-w-[155px]">Solicitante / Motivo</th>
                      <th className="py-2.5 px-3 w-16 text-center hidden print:table-cell">
                        OK
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {layoutMode === 'agrupado'
                      ? (() => {
                          let runningIndex = 0;
                          return addressGroups.map((group, groupIdx) => (
                            <React.Fragment key={group.ruaPalete}>
                              <tr className="bg-slate-100/80 border-t border-slate-200">
                                <td
                                  colSpan={8}
                                  className="py-2 px-3 print:hidden"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <div className="inline-flex items-center gap-2 font-semibold text-slate-900">
                                      <MapPin className="w-3.5 h-3.5 text-blue-700 shrink-0" />
                                      <span className="font-mono text-xs">
                                        Parada {String(groupIdx + 1).padStart(2, '0')} ·{' '}
                                        {group.ruaPalete}
                                      </span>
                                    </div>
                                    <div className="font-mono text-[11px] text-slate-600 tabular-nums">
                                      {group.items.length}{' '}
                                      {group.items.length === 1 ? 'item' : 'itens'} · Total{' '}
                                      <strong className="text-slate-900">
                                        {formatNumberPtBr(group.totalQuantidade)}
                                      </strong>
                                    </div>
                                  </div>
                                </td>
                                <td
                                  colSpan={8}
                                  className="py-2 px-3 hidden print:table-cell"
                                >
                                  <div className="flex items-center justify-between gap-3">
                                    <span className="font-mono font-bold text-slate-900">
                                      Parada {String(groupIdx + 1).padStart(2, '0')} ·{' '}
                                      {group.ruaPalete}
                                    </span>
                                    <span className="font-mono text-[11px] text-slate-700 tabular-nums">
                                      {group.items.length}{' '}
                                      {group.items.length === 1 ? 'item' : 'itens'} · Total{' '}
                                      {formatNumberPtBr(group.totalQuantidade)}
                                    </span>
                                  </div>
                                </td>
                              </tr>
                              {group.items.map((ex) => {
                                runningIndex += 1;
                                const isChecked = checkedIds.has(ex.id);
                                return (
                                  <tr
                                    key={ex.id}
                                    onClick={() => toggleChecked(ex.id)}
                                    className={`cursor-pointer transition-colors ${
                                      isChecked
                                        ? 'bg-emerald-50/60'
                                        : 'hover:bg-slate-50/80'
                                    }`}
                                  >
                                    <td
                                      className="py-2 px-2.5 text-center print:hidden"
                                      onClick={(e) => e.stopPropagation()}
                                    >
                                      <input
                                        type="checkbox"
                                        checked={isChecked}
                                        onChange={() => toggleChecked(ex.id)}
                                        aria-label={`Marcar ${ex.descricao}`}
                                        className="rounded border-slate-300 text-emerald-700"
                                      />
                                    </td>
                                    <td className="py-2 px-2.5 text-center font-mono text-slate-500 tabular-nums">
                                      {String(runningIndex).padStart(2, '0')}
                                    </td>
                                    <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                      {ex.ruaPalete || 'Sem endereço'}
                                    </td>
                                    <td className="py-2 px-3">
                                      <div className="font-medium text-slate-900 leading-snug">
                                        {ex.descricao || 'Sem descrição'}
                                      </div>
                                      <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                        {showPlanilhaTag && (
                                          <>
                                            <span className="font-medium text-blue-700">
                                              {
                                                TIPO_PLANILHA_LABELS[
                                                  normalizeTipoPlanilha(ex.tipoPlanilha)
                                                ]
                                              }
                                            </span>
                                            <span aria-hidden="true">·</span>
                                          </>
                                        )}
                                        {ex.marca && (
                                          <>
                                            <span className="font-medium text-slate-700">
                                              {ex.marca}
                                            </span>
                                            <span aria-hidden="true">·</span>
                                          </>
                                        )}
                                        {ex.fornecedor && (
                                          <>
                                            <span className="text-slate-700">
                                              {ex.fornecedor}
                                            </span>
                                            <span aria-hidden="true">·</span>
                                          </>
                                        )}
                                        <span className="font-mono">
                                          Solic. {formatIsoToBrDate(ex.dataSaida)}
                                        </span>
                                        {ex.documentoRef && (
                                          <>
                                            <span aria-hidden="true">·</span>
                                            <span className="font-mono">{ex.documentoRef}</span>
                                          </>
                                        )}
                                      </div>
                                      {ex.observacoes && (
                                        <div className="text-[11px] text-slate-500 mt-0.5">
                                          {ex.observacoes}
                                        </div>
                                      )}
                                    </td>
                                    <td className="py-2 px-3 font-mono text-slate-800 tabular-nums">
                                      {ex.lote || '—'}
                                    </td>
                                    <td className="py-2 px-3 font-mono text-slate-700 tabular-nums">
                                      {ex.dataValidade
                                        ? formatIsoToBrDate(ex.dataValidade)
                                        : '—'}
                                    </td>
                                    <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                      {formatNumberPtBr(ex.quantidadeSaida)}{' '}
                                      <span className="text-[11px] font-normal text-slate-600">
                                        {ex.unidade || 'UN'}
                                      </span>
                                    </td>
                                    <td className="py-2 px-3 text-slate-700">
                                      <div>{ex.responsavel || '—'}</div>
                                      <div className="text-[11px] text-slate-500">
                                        {MOTIVO_SAIDA_LABELS[ex.motivoSaida]}
                                      </div>
                                    </td>
                                    <td className="py-2 px-3 text-center hidden print:table-cell font-mono">
                                      {isChecked ? '[X]' : '[  ]'}
                                    </td>
                                  </tr>
                                );
                              })}
                            </React.Fragment>
                          ));
                        })()
                      : orderedExits.map((ex, idx) => {
                          const isChecked = checkedIds.has(ex.id);
                          return (
                            <tr
                              key={ex.id}
                              onClick={() => toggleChecked(ex.id)}
                              className={`cursor-pointer transition-colors ${
                                isChecked ? 'bg-emerald-50/60' : 'hover:bg-slate-50/80'
                              }`}
                            >
                              <td
                                className="py-2 px-2.5 text-center print:hidden"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <input
                                  type="checkbox"
                                  checked={isChecked}
                                  onChange={() => toggleChecked(ex.id)}
                                  aria-label={`Marcar ${ex.descricao}`}
                                  className="rounded border-slate-300 text-emerald-700"
                                />
                              </td>
                              <td className="py-2 px-2.5 text-center font-mono text-slate-500 tabular-nums">
                                {String(idx + 1).padStart(2, '0')}
                              </td>
                              <td className="py-2 px-3 font-mono font-semibold text-slate-900">
                                {ex.ruaPalete || 'Sem endereço'}
                              </td>
                              <td className="py-2 px-3">
                                <div className="font-medium text-slate-900 leading-snug">
                                  {ex.descricao || 'Sem descrição'}
                                </div>
                                <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                                  {showPlanilhaTag && (
                                    <>
                                      <span className="font-medium text-blue-700">
                                        {
                                          TIPO_PLANILHA_LABELS[
                                            normalizeTipoPlanilha(ex.tipoPlanilha)
                                          ]
                                        }
                                      </span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  {ex.marca && (
                                    <>
                                      <span className="font-medium text-slate-700">{ex.marca}</span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  {ex.fornecedor && (
                                    <>
                                      <span className="text-slate-700">{ex.fornecedor}</span>
                                      <span aria-hidden="true">·</span>
                                    </>
                                  )}
                                  <span className="font-mono">
                                    Solic. {formatIsoToBrDate(ex.dataSaida)}
                                  </span>
                                  {ex.documentoRef && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="font-mono">{ex.documentoRef}</span>
                                    </>
                                  )}
                                </div>
                                {ex.observacoes && (
                                  <div className="text-[11px] text-slate-500 mt-0.5">
                                    {ex.observacoes}
                                  </div>
                                )}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-800 tabular-nums">
                                {ex.lote || '—'}
                              </td>
                              <td className="py-2 px-3 font-mono text-slate-700 tabular-nums">
                                {ex.dataValidade ? formatIsoToBrDate(ex.dataValidade) : '—'}
                              </td>
                              <td className="py-2 px-3 text-right font-mono font-bold text-slate-900 tabular-nums whitespace-nowrap">
                                {formatNumberPtBr(ex.quantidadeSaida)}{' '}
                                <span className="text-[11px] font-normal text-slate-600">
                                  {ex.unidade || 'UN'}
                                </span>
                              </td>
                              <td className="py-2 px-3 text-slate-700">
                                <div>{ex.responsavel || '—'}</div>
                                <div className="text-[11px] text-slate-500">
                                  {MOTIVO_SAIDA_LABELS[ex.motivoSaida]}
                                </div>
                              </td>
                              <td className="py-2 px-3 text-center hidden print:table-cell font-mono">
                                {isChecked ? '[X]' : '[  ]'}
                              </td>
                            </tr>
                          );
                        })}
                  </tbody>
                  <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                    <tr>
                      <td className="py-2.5 px-2.5 print:hidden" />
                      <td colSpan={5} className="py-2.5 px-3 text-right">
                        Total a recolher ({orderedExits.length}{' '}
                        {orderedExits.length === 1 ? 'item' : 'itens'} em {addressGroups.length}{' '}
                        {addressGroups.length === 1 ? 'endereço' : 'endereços'}):
                      </td>
                      <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                        {formatNumberPtBr(totalQuantidade)}
                      </td>
                      <td className="py-2.5 px-3" />
                      <td className="py-2.5 px-3 hidden print:table-cell" />
                    </tr>
                  </tfoot>
                </table>
              </div>
            </div>
          )}

          <div className="hidden print:grid grid-cols-3 gap-6 pt-6 text-xs text-slate-700">
            <div className="border-t border-slate-400 pt-1.5">
              Separador / Conferente
            </div>
            <div className="border-t border-slate-400 pt-1.5">
              Data e Hora do Recolhimento
            </div>
            <div className="border-t border-slate-400 pt-1.5">
              Observações de Separação
            </div>
          </div>
        </div>
      </div>
    </div>,
    document.body,
  );
}
