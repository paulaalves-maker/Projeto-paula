import { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Calendar,
  CheckCircle2,
  Clock,
  Download,
  PackageMinus,
  Printer,
  Search,
  TrendingUp,
  X,
} from 'lucide-react';
import {
  ExpiredItem,
  ItemExit,
  MOTIVO_SAIDA_LABELS,
  MotivoSaida,
  formatIsoToBrDate,
  formatNumberPtBr,
} from '../types/inventory';
import {
  ForecastCriticality,
  ForecastHorizonDays,
  ForecastMotivoFilter,
  WeekRangeMode,
  buildDemandForecastReport,
  getWeekDateRange,
} from '../utils/demandForecast';
import { exportDemandForecastToExcel } from '../utils/spreadsheet';

interface DemandForecastViewProps {
  items: ExpiredItem[];
  exits: ItemExit[];
  loading: boolean;
  generatedBy?: string;
  hasAvailableItems: boolean;
  onOpenNewExit: () => void;
}

const WEEK_MODE_OPTIONS: { id: WeekRangeMode; label: string }[] = [
  { id: 'ultimos_7_dias', label: 'Últimos 7 dias' },
  { id: 'semana_atual', label: 'Semana atual' },
  { id: 'semana_anterior', label: 'Semana anterior' },
  { id: 'personalizado', label: 'Personalizado' },
];

const HORIZON_OPTIONS: { days: ForecastHorizonDays; label: string }[] = [
  { days: 7, label: '7 dias (Próx. semana)' },
  { days: 14, label: '14 dias (2 semanas)' },
  { days: 30, label: '30 dias (Mensal)' },
];

const SAFETY_OPTIONS = [0, 10, 20, 30] as const;

export function DemandForecastView({
  items,
  exits,
  loading,
  generatedBy,
  hasAvailableItems,
  onOpenNewExit,
}: DemandForecastViewProps) {
  const [weekMode, setWeekMode] = useState<WeekRangeMode>('ultimos_7_dias');
  const [customFrom, setCustomFrom] = useState('');
  const [customTo, setCustomTo] = useState('');
  const [horizonDays, setHorizonDays] = useState<ForecastHorizonDays>(7);
  const [safetyPercent, setSafetyPercent] = useState<number>(20);
  const [motivoFilter, setMotivoFilter] = useState<ForecastMotivoFilter>('todos');
  const [fornecedorFilter, setFornecedorFilter] = useState<string>('todos');
  const [includeZeroExitItems, setIncludeZeroExitItems] = useState(false);
  const [hideZeroBalance, setHideZeroBalance] = useState(false);
  const [criticalityFilter, setCriticalityFilter] = useState<'todos' | ForecastCriticality>('todos');
  const [searchTerm, setSearchTerm] = useState('');

  const dateRange = useMemo(
    () => getWeekDateRange(weekMode, customFrom, customTo),
    [weekMode, customFrom, customTo],
  );

  const report = useMemo(
    () =>
      buildDemandForecastReport({
        items,
        exits,
        startIso: dateRange.startIso,
        endIso: dateRange.endIso,
        periodDays: dateRange.periodDays,
        horizonDays,
        safetyPercent,
        motivoFilter,
        fornecedorFilter,
        includeZeroExitItems,
      }),
    [
      items,
      exits,
      dateRange,
      horizonDays,
      safetyPercent,
      motivoFilter,
      fornecedorFilter,
      includeZeroExitItems,
    ],
  );

  const zeroBalanceCount = useMemo(
    () => report.rows.filter((row) => row.saldoAtual <= 0).length,
    [report.rows],
  );

  const filteredRows = useMemo(() => {
    const q = searchTerm.trim().toLowerCase();
    return report.rows.filter((row) => {
      if (hideZeroBalance && row.saldoAtual <= 0) {
        return false;
      }
      if (criticalityFilter !== 'todos' && row.criticidade !== criticalityFilter) {
        return false;
      }
      if (!q) return true;
      return (
        row.descricao.toLowerCase().includes(q) ||
        row.fornecedorResumo.toLowerCase().includes(q) ||
        row.unidade.toLowerCase().includes(q) ||
        row.ruasResumo.toLowerCase().includes(q)
      );
    });
  }, [report.rows, hideZeroBalance, criticalityFilter, searchTerm]);

  const maxDailyVolume = useMemo(
    () => Math.max(1, ...report.dailySeries.map((d) => d.totalSaida)),
    [report.dailySeries],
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

  if (loading) {
    return (
      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-3">
        {[0, 1, 2, 3, 4].map((idx) => (
          <div key={idx} className="h-10 bg-slate-100 rounded-md animate-pulse" />
        ))}
      </div>
    );
  }

  return (
    <div id="demand-forecast-report" className="space-y-4">
      <div className="bg-white border border-slate-200 rounded-xl p-4 space-y-3 print:hidden">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-2">
            <div
              role="group"
              aria-label="Janela semanal de análise"
              className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto"
            >
              {WEEK_MODE_OPTIONS.map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    setWeekMode(opt.id);
                    if (opt.id === 'personalizado' && !customFrom) {
                      setCustomFrom(dateRange.startIso);
                      setCustomTo(dateRange.endIso);
                    }
                  }}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    weekMode === opt.id
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>

            {weekMode === 'personalizado' && (
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <label className="inline-flex items-center gap-1.5 text-slate-600">
                  <span>De</span>
                  <input
                    type="date"
                    aria-label="Data inicial da previsão"
                    value={customFrom || dateRange.startIso}
                    max={customTo || undefined}
                    onChange={(e) => setCustomFrom(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-700"
                  />
                </label>
                <label className="inline-flex items-center gap-1.5 text-slate-600">
                  <span>Até</span>
                  <input
                    type="date"
                    aria-label="Data final da previsão"
                    value={customTo || dateRange.endIso}
                    min={customFrom || undefined}
                    onChange={(e) => setCustomTo(e.target.value)}
                    className="px-2.5 py-1.5 text-xs font-mono text-slate-800 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-700"
                  />
                </label>
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => exportDemandForecastToExcel(report, generatedBy)}
              disabled={report.rows.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              <span>Baixar Excel (.xlsx)</span>
            </button>
            <button
              type="button"
              onClick={() => window.print()}
              disabled={report.rows.length === 0}
              className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Imprimir / Salvar PDF</span>
            </button>
          </div>
        </div>

        <div className="pt-3 border-t border-slate-100 flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap items-center gap-3 text-xs">
            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="font-medium">Horizonte:</span>
              <select
                aria-label="Horizonte de previsão"
                value={horizonDays}
                onChange={(e) => setHorizonDays(Number(e.target.value) as ForecastHorizonDays)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 cursor-pointer"
              >
                {HORIZON_OPTIONS.map((opt) => (
                  <option key={opt.days} value={opt.days}>
                    {opt.label}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="font-medium">Segurança:</span>
              <select
                aria-label="Margem de segurança"
                value={safetyPercent}
                onChange={(e) => setSafetyPercent(Number(e.target.value))}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 cursor-pointer"
              >
                {SAFETY_OPTIONS.map((pct) => (
                  <option key={pct} value={pct}>
                    +{pct}%
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="font-medium">Motivo:</span>
              <select
                aria-label="Filtrar motivo de saída na previsão"
                value={motivoFilter}
                onChange={(e) => setMotivoFilter(e.target.value as ForecastMotivoFilter)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 cursor-pointer"
              >
                <option value="todos">Todos os motivos</option>
                <option value="operacional">Expedição + Transferência + Consumo</option>
                {(Object.keys(MOTIVO_SAIDA_LABELS) as MotivoSaida[]).map((m) => (
                  <option key={m} value={m}>
                    {MOTIVO_SAIDA_LABELS[m]}
                  </option>
                ))}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-600">
              <span className="font-medium">Fornecedor:</span>
              <select
                aria-label="Filtrar por fornecedor na previsão"
                value={fornecedorFilter}
                onChange={(e) => setFornecedorFilter(e.target.value)}
                className="px-2.5 py-1.5 text-xs font-medium text-slate-800 bg-white border border-slate-200 rounded-lg focus:outline-none focus:border-blue-700 max-w-[200px] cursor-pointer"
              >
                <option value="todos">Todos os fornecedores</option>
                {report.availableSuppliers.list.map((sup) => (
                  <option key={sup} value={sup}>
                    {sup}
                  </option>
                ))}
                {report.availableSuppliers.hasWithout &&
                  report.availableSuppliers.list.length > 0 && (
                    <option value="__sem_fornecedor__">Sem fornecedor</option>
                  )}
              </select>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={includeZeroExitItems}
                onChange={(e) => setIncludeZeroExitItems(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>Incluir itens sem saída na semana ({report.totals.semGiroCount})</span>
            </label>

            <label className="inline-flex items-center gap-1.5 text-slate-700 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={hideZeroBalance}
                onChange={(e) => setHideZeroBalance(e.target.checked)}
                className="rounded border-slate-300 text-blue-700"
              />
              <span>
                Ocultar zerados{zeroBalanceCount > 0 ? ` (${zeroBalanceCount})` : ''}
              </span>
            </label>
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              placeholder="Buscar produto, fornecedor ou endereço..."
              className="w-full pl-8 pr-7 py-1.5 text-xs text-slate-900 bg-slate-50 border border-slate-200 rounded-lg focus:outline-none focus:bg-white focus:border-blue-700"
            />
            {searchTerm && (
              <button
                type="button"
                onClick={() => setSearchTerm('')}
                aria-label="Limpar busca"
                className="absolute right-2 top-1/2 -translate-y-1/2 text-slate-400 hover:text-slate-700 cursor-pointer"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            )}
          </div>
        </div>
      </div>

      <div className="bg-white border border-slate-200 rounded-xl p-6 space-y-6 print:border-none print:rounded-none print:p-0">
        <header className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 pb-4 border-b border-slate-200">
          <div className="space-y-1">
            <p className="text-xs font-medium text-slate-500">
              Depósito 14 · Recebimentos Matriz · Baseado nas saídas semanais
            </p>
            <h2 className="font-display text-xl font-bold text-slate-900 tracking-tight">
              Relatório de Previsão de Demanda
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-600">
              <span className="inline-flex items-center gap-1 font-mono text-slate-800">
                <Calendar className="w-3.5 h-3.5 text-slate-400" />
                {formatIsoToBrDate(report.startIso)} → {formatIsoToBrDate(report.endIso)} (
                {report.periodDays} {report.periodDays === 1 ? 'dia' : 'dias'})
              </span>
              <span aria-hidden="true">·</span>
              <span>Horizonte: {report.horizonDays} dias</span>
              <span aria-hidden="true">·</span>
              <span>Margem de segurança: +{report.safetyPercent}%</span>
            </div>
          </div>

          <div className="text-xs text-slate-600 sm:text-right space-y-0.5">
            <div>
              Emitido em: <strong className="font-mono text-slate-900">{emittedAt}</strong>
            </div>
            {generatedBy && (
              <div>
                Responsável: <strong className="text-slate-900">{generatedBy}</strong>
              </div>
            )}
          </div>
        </header>

        <section
          aria-label="Indicadores de previsão de demanda"
          className="grid grid-cols-2 lg:grid-cols-4 border border-slate-200 rounded-lg divide-y lg:divide-y-0 lg:divide-x divide-slate-200"
        >
          <div className="p-4">
            <p className="text-xs text-slate-500">Saída na Semana</p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {formatNumberPtBr(report.totals.totalSaidaSemana)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              {report.totals.totalExitsCount}{' '}
              {report.totals.totalExitsCount === 1 ? 'saída' : 'saídas'} ·{' '}
              {report.totals.totalSkusComSaida}{' '}
              {report.totals.totalSkusComSaida === 1 ? 'produto' : 'produtos'}
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">
              Demanda Prevista ({report.horizonDays}d)
            </p>
            <p className="mt-1 font-mono text-2xl font-semibold text-slate-900 tabular-nums">
              {formatNumberPtBr(report.totals.totalDemandaComSeguranca)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              Base {formatNumberPtBr(report.totals.totalDemandaBase)} + {report.safetyPercent}% seg.
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">Reposição Sugerida à Matriz</p>
            <p
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                report.totals.totalNecessidadeReposicao > 0 ? 'text-blue-700' : 'text-emerald-700'
              }`}
            >
              {formatNumberPtBr(report.totals.totalNecessidadeReposicao)}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 font-mono tabular-nums">
              Saldo atual: {formatNumberPtBr(report.totals.totalSaldoAtual)}
            </p>
          </div>

          <div className="p-4">
            <p className="text-xs text-slate-500">Alertas de Ruptura</p>
            <p
              className={`mt-1 font-mono text-2xl font-semibold tabular-nums ${
                report.totals.criticosCount > 0
                  ? 'text-red-700'
                  : report.totals.atencaoCount > 0
                    ? 'text-amber-700'
                    : 'text-emerald-700'
              }`}
            >
              {report.totals.criticosCount}
            </p>
            <p className="text-[11px] text-slate-500 mt-0.5 tabular-nums">
              {report.totals.criticosCount} críticos · {report.totals.atencaoCount} em atenção
            </p>
          </div>
        </section>

        {report.totals.totalExitsCount === 0 && report.rows.length === 0 ? (
          <div className="border border-slate-200 rounded-lg p-10 text-center space-y-4">
            <TrendingUp className="w-8 h-8 text-slate-300 mx-auto" />
            <div className="max-w-md mx-auto space-y-1.5">
              <h3 className="font-display text-base font-semibold text-slate-900">
                Nenhuma saída registrada em Recebimentos Matriz neste período
              </h3>
              <p className="text-sm text-slate-500">
                Ajuste a janela para a semana anterior ou registre saídas em Recebimentos Matriz
                para calcular a média diária e a sugestão de reposição.
              </p>
            </div>
            <div className="flex flex-wrap items-center justify-center gap-2.5 print:hidden">
              {weekMode !== 'semana_anterior' && (
                <button
                  type="button"
                  onClick={() => setWeekMode('semana_anterior')}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  Analisar semana anterior
                </button>
              )}
              {report.totals.semGiroCount > 0 && !includeZeroExitItems && (
                <button
                  type="button"
                  onClick={() => setIncludeZeroExitItems(true)}
                  className="px-3.5 py-2 text-xs font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  Exibir itens em estoque ({report.totals.semGiroCount})
                </button>
              )}
              <button
                type="button"
                disabled={!hasAvailableItems}
                onClick={onOpenNewExit}
                className="inline-flex items-center gap-1.5 px-3.5 py-2 text-xs font-semibold text-white bg-blue-700 rounded-lg hover:bg-blue-800 disabled:opacity-50 cursor-pointer whitespace-nowrap"
              >
                <PackageMinus className="w-3.5 h-3.5" />
                <span>Registrar Saída</span>
              </button>
            </div>
          </div>
        ) : (
          <>
            <div className="grid grid-cols-1 lg:grid-cols-12 gap-4">
              <div className="lg:col-span-7 border border-slate-200 rounded-lg p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-xs font-semibold text-slate-900">
                    Distribuição Diária das Saídas
                  </h3>
                  <span className="text-[11px] font-mono text-slate-500 tabular-nums">
                    Média geral: {formatNumberPtBr(report.totals.mediaDiariaGeral)}/dia
                  </span>
                </div>
                <div className="space-y-2">
                  {report.dailySeries.map((day) => {
                    const widthPct =
                      day.totalSaida > 0
                        ? Math.max(4, Math.round((day.totalSaida / maxDailyVolume) * 100))
                        : 0;
                    return (
                      <div key={day.dateIso} className="grid grid-cols-12 items-center gap-2 text-xs">
                        <div className="col-span-3 sm:col-span-2 font-mono text-slate-600 tabular-nums">
                          <span className="text-slate-900 font-medium">{day.weekdayLabel}</span>{' '}
                          {day.shortLabel}
                        </div>
                        <div className="col-span-6 sm:col-span-7 h-2.5 bg-slate-100 rounded-sm overflow-hidden">
                          {widthPct > 0 && (
                            <div
                              className="h-full bg-blue-700 rounded-sm"
                              style={{ width: `${widthPct}%` }}
                            />
                          )}
                        </div>
                        <div className="col-span-3 text-right font-mono tabular-nums text-slate-800">
                          {day.totalSaida > 0 ? (
                            <>
                              <strong>{formatNumberPtBr(day.totalSaida)}</strong>
                              <span className="text-[11px] text-slate-400 ml-1">
                                ({day.exitCount})
                              </span>
                            </>
                          ) : (
                            <span className="text-slate-400">0</span>
                          )}
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="lg:col-span-5 border border-slate-200 rounded-lg p-4 space-y-3">
                <h3 className="text-xs font-semibold text-slate-900">
                  Composição por Motivo de Saída
                </h3>
                {report.motivoSummary.length === 0 ? (
                  <p className="text-xs text-slate-500">
                    Nenhuma movimentação no período selecionado.
                  </p>
                ) : (
                  <div className="divide-y divide-slate-100 text-xs">
                    {report.motivoSummary.map((m) => (
                      <div key={m.motivo} className="py-2 flex items-center justify-between gap-3">
                        <div className="min-w-0">
                          <p className="font-medium text-slate-800 truncate">{m.label}</p>
                          <p className="text-[11px] text-slate-500 font-mono tabular-nums">
                            {m.movimentacoes}{' '}
                            {m.movimentacoes === 1 ? 'movimentação' : 'movimentações'}
                          </p>
                        </div>
                        <div className="text-right font-mono tabular-nums shrink-0">
                          <span className="font-semibold text-slate-900">
                            {formatNumberPtBr(m.quantidade)}
                          </span>
                          <span className="text-[11px] text-slate-500 ml-1.5">
                            ({m.sharePercent}%)
                          </span>
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div
                role="group"
                aria-label="Filtrar por situação de estoque"
                className="inline-flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto"
              >
                <button
                  type="button"
                  onClick={() => setCriticalityFilter('todos')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    criticalityFilter === 'todos'
                      ? 'bg-white text-slate-900 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Todos ({report.rows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setCriticalityFilter('critico')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    criticalityFilter === 'critico'
                      ? 'bg-white text-red-700 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Críticos ({report.totals.criticosCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCriticalityFilter('atencao')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    criticalityFilter === 'atencao'
                      ? 'bg-white text-amber-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Repor em breve ({report.totals.atencaoCount})
                </button>
                <button
                  type="button"
                  onClick={() => setCriticalityFilter('adequado')}
                  className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                    criticalityFilter === 'adequado'
                      ? 'bg-white text-emerald-800 shadow-xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  Suficientes ({report.totals.adequadoCount})
                </button>
              </div>

              <span className="text-xs text-slate-500 font-mono tabular-nums">
                {filteredRows.length}{' '}
                {filteredRows.length === 1 ? 'produto exibido' : 'produtos exibidos'}
              </span>
            </div>

            <div className="border border-slate-200 rounded-lg overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-left border-collapse text-xs">
                  <thead className="bg-slate-50 border-b border-slate-200">
                    <tr className="font-semibold text-slate-700">
                      <th className="py-2.5 px-3 min-w-[220px]">Produto / Endereços</th>
                      <th className="py-2.5 px-3">Unid.</th>
                      <th className="py-2.5 px-3 text-right">Saldo Atual</th>
                      <th className="py-2.5 px-3 text-right">Saída ({report.periodDays}d)</th>
                      <th className="py-2.5 px-3 text-right">Média/Dia</th>
                      <th className="py-2.5 px-3 text-right">
                        Prev. ({report.horizonDays}d + {report.safetyPercent}%)
                      </th>
                      <th className="py-2.5 px-3 text-right">Cobertura</th>
                      <th className="py-2.5 px-3 text-right">Reposição Sugerida</th>
                      <th className="py-2.5 px-3 min-w-[140px]">Situação</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {filteredRows.length === 0 ? (
                      <tr>
                        <td colSpan={9} className="py-8 px-4 text-center text-slate-500">
                          Nenhum produto encontrado com os filtros atuais.
                        </td>
                      </tr>
                    ) : (
                      filteredRows.map((row) => (
                        <tr key={row.key} className="hover:bg-slate-50/70">
                          <td className="py-2.5 px-3">
                            <div className="font-medium text-slate-900 leading-snug">
                              {row.descricao}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                              {row.fornecedorResumo && (
                                <>
                                  <span className="font-medium text-slate-700">
                                    {row.fornecedorResumo}
                                  </span>
                                  <span aria-hidden="true">·</span>
                                </>
                              )}
                              <span>
                                {row.lotesCount} {row.lotesCount === 1 ? 'lote' : 'lotes'}
                              </span>
                              <span aria-hidden="true">·</span>
                              <span className="font-mono">{row.ruasResumo}</span>
                            </div>
                          </td>
                          <td className="py-2.5 px-3 font-mono text-slate-700">{row.unidade}</td>
                          <td className="py-2.5 px-3 text-right font-mono font-medium text-slate-900 tabular-nums">
                            {formatNumberPtBr(row.saldoAtual)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-800">
                            <div>{formatNumberPtBr(row.saidaSemana)}</div>
                            {row.qtdMovimentacoes > 0 && (
                              <div className="text-[11px] text-slate-400">
                                {row.qtdMovimentacoes}{' '}
                                {row.qtdMovimentacoes === 1 ? 'mov.' : 'movs.'}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono text-slate-600 tabular-nums">
                            {formatNumberPtBr(row.mediaDiaria)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                            <div className="font-semibold text-slate-900">
                              {formatNumberPtBr(row.demandaComSeguranca)}
                            </div>
                            <div className="text-[11px] text-slate-400">
                              Base {formatNumberPtBr(row.demandaBase)}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums text-slate-700">
                            {row.coberturaDias === null
                              ? '—'
                              : `${row.coberturaDias.toLocaleString('pt-BR')} d`}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono font-semibold tabular-nums ${
                              row.necessidadeReposicao > 0 ? 'text-blue-700' : 'text-slate-400'
                            }`}
                          >
                            {row.necessidadeReposicao > 0
                              ? formatNumberPtBr(row.necessidadeReposicao)
                              : '0'}
                          </td>
                          <td className="py-2.5 px-3">
                            {row.criticidade === 'critico' ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-red-700 whitespace-nowrap">
                                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                                <span>Crítico</span>
                              </span>
                            ) : row.criticidade === 'atencao' ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-amber-700 whitespace-nowrap">
                                <Clock className="w-3.5 h-3.5 shrink-0" />
                                <span>Repor em breve</span>
                              </span>
                            ) : row.criticidade === 'adequado' ? (
                              <span className="inline-flex items-center gap-1.5 font-medium text-emerald-700 whitespace-nowrap">
                                <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                                <span>Suficiente</span>
                              </span>
                            ) : (
                              <span className="text-slate-400 whitespace-nowrap">Sem saída</span>
                            )}
                          </td>
                        </tr>
                      ))
                    )}
                  </tbody>
                  {filteredRows.length > 0 && (
                    <tfoot className="bg-slate-50 border-t border-slate-200 font-semibold text-slate-900">
                      <tr>
                        <td colSpan={2} className="py-2.5 px-3 text-right">
                          Totais ({filteredRows.length}):
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumberPtBr(
                            filteredRows.reduce((s, r) => s + r.saldoAtual, 0),
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumberPtBr(
                            filteredRows.reduce((s, r) => s + r.saidaSemana, 0),
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumberPtBr(
                            filteredRows.reduce((s, r) => s + r.mediaDiaria, 0),
                          )}
                        </td>
                        <td className="py-2.5 px-3 text-right font-mono tabular-nums">
                          {formatNumberPtBr(
                            filteredRows.reduce((s, r) => s + r.demandaComSeguranca, 0),
                          )}
                        </td>
                        <td className="py-2.5 px-3" />
                        <td className="py-2.5 px-3 text-right font-mono text-blue-700 tabular-nums">
                          {formatNumberPtBr(
                            filteredRows.reduce((s, r) => s + r.necessidadeReposicao, 0),
                          )}
                        </td>
                        <td className="py-2.5 px-3" />
                      </tr>
                    </tfoot>
                  )}
                </table>
              </div>
            </div>
          </>
        )}
      </div>
    </div>
  );
}
