import {
  ExpiredItem,
  ItemExit,
  MOTIVO_SAIDA_LABELS,
  MotivoSaida,
  formatIsoToBrDate,
  normalizeTipoPlanilha,
} from '../types/inventory';

export type WeekRangeMode =
  | 'ultimos_7_dias'
  | 'semana_atual'
  | 'semana_anterior'
  | 'personalizado';

export type ForecastHorizonDays = 7 | 14 | 30;
export type ForecastMotivoFilter = 'todos' | 'operacional' | MotivoSaida;
export type ForecastCriticality = 'critico' | 'atencao' | 'adequado' | 'sem_giro';

export interface DemandForecastRow {
  key: string;
  descricao: string;
  fornecedorResumo: string;
  unidade: string;
  lotesCount: number;
  ruasCount: number;
  ruasResumo: string;
  saldoAtual: number;
  saidaSemana: number;
  qtdMovimentacoes: number;
  diasComSaida: number;
  mediaDiaria: number;
  demandaBase: number;
  estoqueSeguranca: number;
  demandaComSeguranca: number;
  coberturaDias: number | null;
  necessidadeReposicao: number;
  criticidade: ForecastCriticality;
  ultimaSaidaIso: string;
}

export interface DailyExitPoint {
  dateIso: string;
  shortLabel: string;
  weekdayLabel: string;
  totalSaida: number;
  exitCount: number;
}

export interface MotivoExitSummary {
  motivo: MotivoSaida;
  label: string;
  quantidade: number;
  movimentacoes: number;
  sharePercent: number;
}

export interface DemandForecastReport {
  startIso: string;
  endIso: string;
  periodDays: number;
  horizonDays: ForecastHorizonDays;
  safetyPercent: number;
  rows: DemandForecastRow[];
  dailySeries: DailyExitPoint[];
  motivoSummary: MotivoExitSummary[];
  availableSuppliers: {
    list: string[];
    hasWithout: boolean;
  };
  totals: {
    totalSkusMatriz: number;
    totalSkusComSaida: number;
    totalExitsCount: number;
    totalSaidaSemana: number;
    mediaDiariaGeral: number;
    totalDemandaBase: number;
    totalDemandaComSeguranca: number;
    totalSaldoAtual: number;
    totalNecessidadeReposicao: number;
    criticosCount: number;
    atencaoCount: number;
    adequadoCount: number;
    semGiroCount: number;
  };
}

function roundQty(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export function toLocalIso(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalIso(iso: string): Date | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(iso)) return null;
  const [y, m, d] = iso.split('-').map(Number);
  const dt = new Date(y, m - 1, d);
  if (Number.isNaN(dt.getTime())) return null;
  return dt;
}

function addDays(base: Date, days: number): Date {
  return new Date(base.getFullYear(), base.getMonth(), base.getDate() + days);
}

export function getWeekDateRange(
  mode: WeekRangeMode,
  customStart?: string,
  customEnd?: string,
): { startIso: string; endIso: string; periodDays: number; label: string } {
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());

  if (mode === 'semana_atual') {
    // Monday to Sunday (or today if mid-week? Monday..Sunday gives full week context, or Monday..today)
    const dayOfWeek = today.getDay(); // 0=Sun, 1=Mon...
    const diffToMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const monday = addDays(today, diffToMonday);
    const sunday = addDays(monday, 6);
    const effectiveEnd = today < sunday ? today : sunday;
    const startIso = toLocalIso(monday);
    const endIso = toLocalIso(effectiveEnd);
    const periodDays = Math.max(
      1,
      Math.round((effectiveEnd.getTime() - monday.getTime()) / (1000 * 60 * 60 * 24)) + 1,
    );
    return {
      startIso,
      endIso,
      periodDays,
      label: `Semana atual (${formatIsoToBrDate(startIso)} a ${formatIsoToBrDate(endIso)})`,
    };
  }

  if (mode === 'semana_anterior') {
    const dayOfWeek = today.getDay();
    const diffToThisMonday = dayOfWeek === 0 ? -6 : 1 - dayOfWeek;
    const thisMonday = addDays(today, diffToThisMonday);
    const prevMonday = addDays(thisMonday, -7);
    const prevSunday = addDays(thisMonday, -1);
    const startIso = toLocalIso(prevMonday);
    const endIso = toLocalIso(prevSunday);
    return {
      startIso,
      endIso,
      periodDays: 7,
      label: `Semana anterior (${formatIsoToBrDate(startIso)} a ${formatIsoToBrDate(endIso)})`,
    };
  }

  if (mode === 'personalizado') {
    const parsedStart = customStart ? parseLocalIso(customStart) : null;
    const parsedEnd = customEnd ? parseLocalIso(customEnd) : null;
    const start = parsedStart || addDays(today, -6);
    const end = parsedEnd && parsedEnd >= start ? parsedEnd : start > today ? start : today;
    const startIso = toLocalIso(start);
    const endIso = toLocalIso(end);
    const periodDays = Math.max(
      1,
      Math.round((end.getTime() - start.getTime()) / (1000 * 60 * 60 * 24)) + 1,
    );
    return {
      startIso,
      endIso,
      periodDays,
      label: `${formatIsoToBrDate(startIso)} a ${formatIsoToBrDate(endIso)}`,
    };
  }

  // Default: ultimos_7_dias (today inclusive - 6 days)
  const start = addDays(today, -6);
  const startIso = toLocalIso(start);
  const endIso = toLocalIso(today);
  return {
    startIso,
    endIso,
    periodDays: 7,
    label: `Últimos 7 dias (${formatIsoToBrDate(startIso)} a ${formatIsoToBrDate(endIso)})`,
  };
}

function normalizeProductKey(descricao: string, unidade: string): string {
  const desc = (descricao || '').trim().toLowerCase().replace(/\s+/g, ' ');
  const un = (unidade || '').trim().toUpperCase();
  return `${desc}__${un}`;
}

function matchesMotivoFilter(motivo: MotivoSaida, filter: ForecastMotivoFilter): boolean {
  if (filter === 'todos') return true;
  if (filter === 'operacional') {
    return (
      motivo === 'expedicao' ||
      motivo === 'transferencia' ||
      motivo === 'consumo_interno'
    );
  }
  return motivo === filter;
}

const WEEKDAY_SHORT = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];

export function buildDemandForecastReport(params: {
  items: ExpiredItem[];
  exits: ItemExit[];
  startIso: string;
  endIso: string;
  periodDays: number;
  horizonDays: ForecastHorizonDays;
  safetyPercent: number;
  motivoFilter: ForecastMotivoFilter;
  fornecedorFilter?: string;
  includeZeroExitItems: boolean;
}): DemandForecastReport {
  const {
    items,
    exits,
    startIso,
    endIso,
    periodDays,
    horizonDays,
    safetyPercent,
    motivoFilter,
    fornecedorFilter = 'todos',
    includeZeroExitItems,
  } = params;

  const allMatrizItems = items.filter(
    (it) => normalizeTipoPlanilha(it.tipoPlanilha) === 'recebimentos_matriz',
  );
  const allMatrizExits = exits.filter(
    (ex) => normalizeTipoPlanilha(ex.tipoPlanilha) === 'recebimentos_matriz',
  );

  const itemSupplierMap = new Map<string, string>();
  const suppliersSet = new Set<string>();
  let hasWithoutSupplier = false;

  for (const it of allMatrizItems) {
    const sup = (it.fornecedor || '').trim();
    if (sup) {
      itemSupplierMap.set(it.id, sup);
      suppliersSet.add(sup);
    } else {
      hasWithoutSupplier = true;
    }
  }
  for (const ex of allMatrizExits) {
    const sup = (ex.fornecedor || itemSupplierMap.get(ex.itemId) || '').trim();
    if (sup) {
      suppliersSet.add(sup);
    } else {
      hasWithoutSupplier = true;
    }
  }

  const availableSuppliers = {
    list: Array.from(suppliersSet).sort((a, b) => a.localeCompare(b, 'pt-BR')),
    hasWithout: hasWithoutSupplier,
  };

  function matchesSupplierFilter(supValue: string): boolean {
    if (!fornecedorFilter || fornecedorFilter === 'todos') return true;
    const clean = supValue.trim();
    if (fornecedorFilter === '__sem_fornecedor__') return !clean;
    return clean === fornecedorFilter;
  }

  const matrizItems = allMatrizItems.filter((it) => matchesSupplierFilter(it.fornecedor || ''));
  const matrizExits = allMatrizExits.filter((ex) =>
    matchesSupplierFilter(ex.fornecedor || itemSupplierMap.get(ex.itemId) || ''),
  );

  interface ProductBucket {
    key: string;
    descricao: string;
    fornecedores: Set<string>;
    unidade: string;
    lotes: Set<string>;
    ruas: Set<string>;
    saldoAtual: number;
    saidaSemana: number;
    qtdMovimentacoes: number;
    exitDates: Set<string>;
    ultimaSaidaIso: string;
  }

  const buckets = new Map<string, ProductBucket>();

  function getOrCreateBucket(descricao: string, unidade: string): ProductBucket {
    const cleanDesc = (descricao || '').trim() || 'Sem descrição';
    const cleanUn = (unidade || '').trim().toUpperCase() || 'UN';
    const key = normalizeProductKey(cleanDesc, cleanUn);
    let bucket = buckets.get(key);
    if (!bucket) {
      bucket = {
        key,
        descricao: cleanDesc,
        fornecedores: new Set<string>(),
        unidade: cleanUn,
        lotes: new Set<string>(),
        ruas: new Set<string>(),
        saldoAtual: 0,
        saidaSemana: 0,
        qtdMovimentacoes: 0,
        exitDates: new Set<string>(),
        ultimaSaidaIso: '',
      };
      buckets.set(key, bucket);
    }
    return bucket;
  }

  for (const item of matrizItems) {
    const bucket = getOrCreateBucket(item.descricao, item.unidade);
    bucket.saldoAtual = roundQty(bucket.saldoAtual + Number(item.saldoAtual ?? 0));
    if (item.fornecedor && item.fornecedor.trim()) bucket.fornecedores.add(item.fornecedor.trim());
    if (item.lote && item.lote.trim()) bucket.lotes.add(item.lote.trim());
    if (item.ruaPalete && item.ruaPalete.trim()) bucket.ruas.add(item.ruaPalete.trim());
  }

  // Daily series initialization (cap at 31 days for clean chart readability)
  const dailyMap = new Map<string, { totalSaida: number; exitCount: number }>();
  const startDt = parseLocalIso(startIso);
  const endDt = parseLocalIso(endIso);
  if (startDt && endDt && startDt <= endDt) {
    const span = Math.min(31, Math.round((endDt.getTime() - startDt.getTime()) / 86400000) + 1);
    for (let i = 0; i < span; i += 1) {
      const iso = toLocalIso(addDays(startDt, i));
      dailyMap.set(iso, { totalSaida: 0, exitCount: 0 });
    }
  }

  const motivoMap = new Map<MotivoSaida, { quantidade: number; movimentacoes: number }>();
  let totalExitsCount = 0;
  let totalSaidaSemana = 0;

  for (const ex of matrizExits) {
    const exitDate = (ex.dataSaida || '').trim().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(exitDate)) continue;
    if (exitDate < startIso || exitDate > endIso) continue;
    if (!matchesMotivoFilter(ex.motivoSaida, motivoFilter)) continue;

    const qty = roundQty(Number(ex.quantidadeSaida ?? 0));
    if (qty <= 0) continue;

    totalExitsCount += 1;
    totalSaidaSemana = roundQty(totalSaidaSemana + qty);

    const bucket = getOrCreateBucket(ex.descricao, ex.unidade);
    const resolvedSupplier = (ex.fornecedor || itemSupplierMap.get(ex.itemId) || '').trim();
    if (resolvedSupplier) bucket.fornecedores.add(resolvedSupplier);
    bucket.saidaSemana = roundQty(bucket.saidaSemana + qty);
    bucket.qtdMovimentacoes += 1;
    bucket.exitDates.add(exitDate);
    if (!bucket.ultimaSaidaIso || exitDate > bucket.ultimaSaidaIso) {
      bucket.ultimaSaidaIso = exitDate;
    }

    const dayEntry = dailyMap.get(exitDate);
    if (dayEntry) {
      dayEntry.totalSaida = roundQty(dayEntry.totalSaida + qty);
      dayEntry.exitCount += 1;
    }

    const mEntry = motivoMap.get(ex.motivoSaida) || { quantidade: 0, movimentacoes: 0 };
    mEntry.quantidade = roundQty(mEntry.quantidade + qty);
    mEntry.movimentacoes += 1;
    motivoMap.set(ex.motivoSaida, mEntry);
  }

  const totalSkusMatriz = buckets.size;
  const rows: DemandForecastRow[] = [];

  let totalSkusComSaida = 0;
  let totalDemandaBase = 0;
  let totalDemandaComSeguranca = 0;
  let totalSaldoAtual = 0;
  let totalNecessidadeReposicao = 0;
  let criticosCount = 0;
  let atencaoCount = 0;
  let adequadoCount = 0;
  let semGiroCount = 0;

  const safePeriodDays = Math.max(1, periodDays);

  for (const bucket of buckets.values()) {
    const hasExit = bucket.saidaSemana > 0;
    if (hasExit) {
      totalSkusComSaida += 1;
    } else {
      semGiroCount += 1;
      if (!includeZeroExitItems) {
        continue;
      }
    }

    const mediaDiaria = roundQty(bucket.saidaSemana / safePeriodDays);
    const demandaBase = roundQty(mediaDiaria * horizonDays);
    const estoqueSeguranca = roundQty(demandaBase * (safetyPercent / 100));
    const demandaComSeguranca = roundQty(demandaBase + estoqueSeguranca);
    const coberturaDias =
      mediaDiaria > 0 ? Math.round((bucket.saldoAtual / mediaDiaria) * 10) / 10 : null;
    const necessidadeReposicao = hasExit
      ? roundQty(Math.max(0, demandaComSeguranca - bucket.saldoAtual))
      : 0;

    let criticidade: ForecastCriticality = 'sem_giro';
    if (hasExit) {
      if (bucket.saldoAtual < demandaBase) {
        criticidade = 'critico';
        criticosCount += 1;
      } else if (bucket.saldoAtual < demandaComSeguranca) {
        criticidade = 'atencao';
        atencaoCount += 1;
      } else {
        criticidade = 'adequado';
        adequadoCount += 1;
      }
    }

    totalDemandaBase = roundQty(totalDemandaBase + demandaBase);
    totalDemandaComSeguranca = roundQty(totalDemandaComSeguranca + demandaComSeguranca);
    totalSaldoAtual = roundQty(totalSaldoAtual + bucket.saldoAtual);
    totalNecessidadeReposicao = roundQty(totalNecessidadeReposicao + necessidadeReposicao);

    const fornecedoresArr = Array.from(bucket.fornecedores);
    const fornecedorResumo =
      fornecedoresArr.length === 0
        ? ''
        : fornecedoresArr.length <= 2
          ? fornecedoresArr.join(', ')
          : `${fornecedoresArr.slice(0, 2).join(', ')} +${fornecedoresArr.length - 2}`;

    const ruasArr = Array.from(bucket.ruas);
    const ruasResumo =
      ruasArr.length === 0
        ? 'Sem endereço'
        : ruasArr.length <= 2
          ? ruasArr.join(', ')
          : `${ruasArr.slice(0, 2).join(', ')} +${ruasArr.length - 2}`;

    rows.push({
      key: bucket.key,
      descricao: bucket.descricao,
      fornecedorResumo,
      unidade: bucket.unidade,
      lotesCount: bucket.lotes.size,
      ruasCount: ruasArr.length,
      ruasResumo,
      saldoAtual: bucket.saldoAtual,
      saidaSemana: bucket.saidaSemana,
      qtdMovimentacoes: bucket.qtdMovimentacoes,
      diasComSaida: bucket.exitDates.size,
      mediaDiaria,
      demandaBase,
      estoqueSeguranca,
      demandaComSeguranca,
      coberturaDias,
      necessidadeReposicao,
      criticidade,
      ultimaSaidaIso: bucket.ultimaSaidaIso,
    });
  }

  rows.sort((a, b) => {
    if (b.necessidadeReposicao !== a.necessidadeReposicao) {
      return b.necessidadeReposicao - a.necessidadeReposicao;
    }
    if (b.saidaSemana !== a.saidaSemana) {
      return b.saidaSemana - a.saidaSemana;
    }
    return a.descricao.localeCompare(b.descricao, 'pt-BR');
  });

  const dailySeries: DailyExitPoint[] = Array.from(dailyMap.entries()).map(([dateIso, val]) => {
    const dt = parseLocalIso(dateIso);
    const weekdayLabel = dt ? WEEKDAY_SHORT[dt.getDay()] : '';
    const [, m, d] = dateIso.split('-');
    return {
      dateIso,
      shortLabel: `${d}/${m}`,
      weekdayLabel,
      totalSaida: val.totalSaida,
      exitCount: val.exitCount,
    };
  });

  const motivoSummary: MotivoExitSummary[] = Array.from(motivoMap.entries())
    .map(([motivo, val]) => ({
      motivo,
      label: MOTIVO_SAIDA_LABELS[motivo],
      quantidade: val.quantidade,
      movimentacoes: val.movimentacoes,
      sharePercent:
        totalSaidaSemana > 0
          ? Math.round((val.quantidade / totalSaidaSemana) * 1000) / 10
          : 0,
    }))
    .sort((a, b) => b.quantidade - a.quantidade);

  return {
    startIso,
    endIso,
    periodDays: safePeriodDays,
    horizonDays,
    safetyPercent,
    rows,
    dailySeries,
    motivoSummary,
    availableSuppliers,
    totals: {
      totalSkusMatriz,
      totalSkusComSaida,
      totalExitsCount,
      totalSaidaSemana,
      mediaDiariaGeral: roundQty(totalSaidaSemana / safePeriodDays),
      totalDemandaBase,
      totalDemandaComSeguranca,
      totalSaldoAtual,
      totalNecessidadeReposicao,
      criticosCount,
      atencaoCount,
      adequadoCount,
      semGiroCount,
    },
  };
}
