import * as XLSX from 'xlsx';
import {
  ETAPA_KANBAN_LABELS,
  ETAPA_KANBAN_ORDER,
  EtapaKanban,
  ExpiredItem,
  ExpiredItemInput,
  ItemExit,
  MOTIVO_SAIDA_LABELS,
  STATUS_LABELS,
  STATUS_RECOLHIMENTO_LABELS,
  StatusTratativa,
  TIPO_PLANILHA_FILE_SLUGS,
  TIPO_PLANILHA_LABELS,
  TIPO_PLANILHA_ORDER,
  TipoPlanilha,
  VALID_DATE_REGEX,
  formatIsoToBrDate,
  getMissingItemFields,
  normalizeObservacaoStatus,
  normalizeStatusRecolhimento,
  normalizeTipoPlanilha,
  sanitizeItemInput,
} from '../types/inventory';
import {
  DemandForecastReport,
  ForecastCriticality,
} from './demandForecast';

export interface ColumnMapping {
  descricao: string;
  marca: string;
  fornecedor: string;
  unidade: string;
  lote: string;
  dataValidade: string;
  saldoAtual: string;
  ruaPalete: string;
  paleteOpcional: string;
  observacoes: string;
}

export interface ParsedWorkbookData {
  fileName: string;
  sheetNames: string[];
  activeSheet: string;
  headers: string[];
  rawRows: Record<string, unknown>[];
  mapping: ColumnMapping;
}

export interface MappedPreviewRow {
  rowIndex: number;
  selected: boolean;
  data: ExpiredItemInput;
  missingFields: string[];
  hasBlankFields: boolean;
}

function normalizeHeader(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

export function parsePtBrNumber(value: unknown): number {
  if (typeof value === 'number') {
    return Number.isFinite(value) ? value : Number.NaN;
  }
  if (typeof value !== 'string') {
    return Number.NaN;
  }
  const cleaned = value.trim().replace(/\s+/g, '');
  if (!cleaned) return Number.NaN;

  // Handle PT-BR format "1.250,50" or "48,5" vs US format "1250.50"
  const hasComma = cleaned.includes(',');
  const hasDot = cleaned.includes('.');

  let normalized = cleaned;
  if (hasComma && hasDot) {
    if (cleaned.lastIndexOf(',') > cleaned.lastIndexOf('.')) {
      normalized = cleaned.replace(/\./g, '').replace(',', '.');
    } else {
      normalized = cleaned.replace(/,/g, '');
    }
  } else if (hasComma) {
    normalized = cleaned.replace(',', '.');
  }

  // Remove any unit suffixes like "un", "cx", "kg"
  const numericOnly = normalized.replace(/[^0-9.-]/g, '');
  if (!numericOnly) return Number.NaN;
  const parsed = Number(numericOnly);
  return Number.isFinite(parsed) ? parsed : Number.NaN;
}

export function parseDateToISO(value: unknown): string {
  if (value === null || value === undefined || value === '') return '';

  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    const y = value.getFullYear();
    const m = String(value.getMonth() + 1).padStart(2, '0');
    const d = String(value.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  if (typeof value === 'number' && Number.isFinite(value) && value > 1000 && value < 100000) {
    const parsed = XLSX.SSF.parse_date_code(value);
    if (parsed && parsed.y && parsed.m && parsed.d) {
      const y = String(parsed.y).padStart(4, '0');
      const m = String(parsed.m).padStart(2, '0');
      const d = String(parsed.d).padStart(2, '0');
      return `${y}-${m}-${d}`;
    }
  }

  const str = String(value).trim();
  if (!str) return '';

  if (VALID_DATE_REGEX.test(str)) {
    return str;
  }

  // YYYY/MM/DD
  const isoSlash = str.match(/^(\d{4})[\/.](\d{1,2})[\/.](\d{1,2})$/);
  if (isoSlash) {
    return `${isoSlash[1]}-${isoSlash[2].padStart(2, '0')}-${isoSlash[3].padStart(2, '0')}`;
  }

  // DD/MM/YYYY or DD-MM-YYYY or DD.MM.YYYY (also supports 2-digit year)
  const brMatch = str.match(/^(\d{1,2})[\/\-.](\d{1,2})[\/\-.](\d{2,4})(?:\s.*)?$/);
  if (brMatch) {
    const day = brMatch[1].padStart(2, '0');
    const month = brMatch[2].padStart(2, '0');
    let year = brMatch[3];
    if (year.length === 2) {
      year = Number(year) >= 70 ? `19${year}` : `20${year}`;
    }
    const iso = `${year}-${month}-${day}`;
    const testDate = new Date(`${iso}T00:00:00`);
    if (!Number.isNaN(testDate.getTime()) && Number(month) >= 1 && Number(month) <= 12 && Number(day) >= 1 && Number(day) <= 31) {
      return iso;
    }
  }

  // MM/YYYY or MM-YYYY -> YYYY-MM-01
  const monthYearMatch = str.match(/^(\d{1,2})[\/\-.](\d{4})$/);
  if (monthYearMatch) {
    const monthNum = Number(monthYearMatch[1]);
    if (monthNum >= 1 && monthNum <= 12) {
      return `${monthYearMatch[2]}-${String(monthNum).padStart(2, '0')}-01`;
    }
  }

  return '';
}

function findBestHeader(
  headers: string[],
  candidates: string[],
  exactOnlyCandidates: string[] = [],
): string {
  const normalizedHeaders = headers.map((h) => ({ original: h, norm: normalizeHeader(h) }));

  for (const candidate of candidates) {
    const exact = normalizedHeaders.find((h) => h.norm === candidate);
    if (exact) return exact.original;
  }

  for (const candidate of candidates) {
    const partial = normalizedHeaders.find((h) => h.norm.includes(candidate));
    if (partial) return partial.original;
  }

  for (const candidate of exactOnlyCandidates) {
    const exact = normalizedHeaders.find((h) => h.norm === candidate);
    if (exact) return exact.original;
  }

  return '';
}

export function autoDetectMapping(headers: string[]): ColumnMapping {
  const ruaPaleteCombined = findBestHeader(headers, [
    'rua palete',
    'rua e palete',
    'ruapalete',
    'endereco',
    'localizacao',
    'posicao',
    'loc',
  ]);

  const ruaOnly = ruaPaleteCombined ? '' : findBestHeader(headers, ['rua', 'corredor', 'ala', 'doca']);
  const paleteOnly = findBestHeader(headers, ['palete', 'pallet', 'posicao palete', 'box']);

  return {
    descricao: findBestHeader(headers, [
      'descricao do produto',
      'descricao produto',
      'descricao',
      'produto',
      'nome do produto',
      'material',
      'item',
      'mercadoria',
      'desc',
    ]),
    marca: findBestHeader(headers, [
      'marca',
      'fabricante',
      'brand',
      'industria',
      'fornecedor marca',
    ]),
    fornecedor: findBestHeader(headers, [
      'fornecedor',
      'supplier',
      'distribuidor',
      'emitente',
      'razao social',
      'nome fornecedor',
      'parceiro',
    ]),
    unidade: findBestHeader(headers, [
      'unidade',
      'unid',
      'und',
      'un',
      'um',
      'u m',
      'medida',
      'embalagem',
      'unit',
    ]),
    lote: findBestHeader(headers, ['lote', 'num lote', 'codigo lote', 'batch', 'lot']),
    dataValidade: findBestHeader(
      headers,
      [
        'data de validade',
        'dt validade',
        'validade',
        'vencimento',
        'data vencimento',
        'dt vencimento',
        'expiracao',
      ],
      ['data'],
    ),
    saldoAtual: findBestHeader(headers, [
      'saldo atual',
      'saldo',
      'quantidade recebida',
      'qtd recebida',
      'quantidade avariada',
      'qtd avariada',
      'quantidade',
      'qtd',
      'qtde',
      'estoque',
      'saldo vencido',
      'volume',
    ]),
    ruaPalete: ruaPaleteCombined || ruaOnly,
    paleteOpcional: !ruaPaleteCombined && paleteOnly && paleteOnly !== ruaOnly ? paleteOnly : '',
    observacoes: findBestHeader(headers, [
      'observacoes',
      'observacao',
      'obs',
      'notas',
      'motivo',
      'ocorrencia',
    ]),
  };
}

function extractSheetRows(workbook: XLSX.WorkBook, sheetName: string): {
  headers: string[];
  rawRows: Record<string, unknown>[];
} {
  const sheet = workbook.Sheets[sheetName];
  if (!sheet) return { headers: [], rawRows: [] };

  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, {
    header: 1,
    defval: '',
    blankrows: false,
  });

  if (matrix.length === 0) return { headers: [], rawRows: [] };

  // Find the first row with at least 2 non-empty cells as header row
  let headerRowIdx = 0;
  for (let i = 0; i < Math.min(matrix.length, 10); i++) {
    const nonEmptyCount = (matrix[i] || []).filter((cell) => String(cell ?? '').trim() !== '').length;
    if (nonEmptyCount >= 2) {
      headerRowIdx = i;
      break;
    }
  }

  const rawHeaderRow = matrix[headerRowIdx] || [];
  const usedHeaders = new Set<string>();
  const headers: string[] = rawHeaderRow.map((cell, idx) => {
    let base = String(cell ?? '').trim() || `Coluna ${idx + 1}`;
    let finalName = base;
    let counter = 2;
    while (usedHeaders.has(finalName)) {
      finalName = `${base} (${counter})`;
      counter += 1;
    }
    usedHeaders.add(finalName);
    return finalName;
  });

  const rawRows: Record<string, unknown>[] = [];
  for (let r = headerRowIdx + 1; r < matrix.length; r++) {
    const rowArr = matrix[r] || [];
    const hasAnyValue = rowArr.some((cell) => String(cell ?? '').trim() !== '');
    if (!hasAnyValue) continue;

    const record: Record<string, unknown> = {};
    headers.forEach((h, cIdx) => {
      record[h] = rowArr[cIdx] ?? '';
    });
    rawRows.push(record);
  }

  return { headers, rawRows };
}

export async function parseSpreadsheetFile(file: File, preferredSheet?: string): Promise<{
  workbook: XLSX.WorkBook;
  parsed: ParsedWorkbookData;
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const sheetNames = workbook.SheetNames;
  const activeSheet = preferredSheet && sheetNames.includes(preferredSheet) ? preferredSheet : sheetNames[0] || '';
  const { headers, rawRows } = extractSheetRows(workbook, activeSheet);

  return {
    workbook,
    parsed: {
      fileName: file.name,
      sheetNames,
      activeSheet,
      headers,
      rawRows,
      mapping: autoDetectMapping(headers),
    },
  };
}

export function switchWorkbookSheet(
  workbook: XLSX.WorkBook,
  fileName: string,
  sheetName: string,
): ParsedWorkbookData {
  const { headers, rawRows } = extractSheetRows(workbook, sheetName);
  return {
    fileName,
    sheetNames: workbook.SheetNames,
    activeSheet: sheetName,
    headers,
    rawRows,
    mapping: autoDetectMapping(headers),
  };
}

export function detectTipoPlanilhaFromName(
  name: string,
  fallback: TipoPlanilha = 'vencidos',
): TipoPlanilha {
  const norm = normalizeHeader(name);
  if (!norm) return fallback;
  if (norm.includes('kasinq')) return 'vencidos_kasinq';
  if (norm.includes('vencid') && (norm.includes('agroexpress') || norm.includes('agro express'))) {
    return 'recebimentos_rio_real';
  }
  if (norm.includes('agroexpress') || norm.includes('agro express')) {
    return 'recebimentos_agroexpress';
  }
  if (norm.includes('matriz')) return 'recebimentos_matriz';
  if (norm.includes('avariad')) return 'avariados';
  if (norm.includes('vencid')) return 'vencidos';
  return fallback;
}

export interface ParsedSheetEntry {
  sheetName: string;
  parsed: ParsedWorkbookData;
  suggestedPlanilha: TipoPlanilha;
}

export async function parseAllSheetsFromFile(
  file: File,
  fallbackPlanilha: TipoPlanilha = 'vencidos',
): Promise<{
  workbook: XLSX.WorkBook;
  entries: ParsedSheetEntry[];
}> {
  const buffer = await file.arrayBuffer();
  const workbook = XLSX.read(buffer, { type: 'array', cellDates: false });
  const entries: ParsedSheetEntry[] = [];
  const fileFallback = detectTipoPlanilhaFromName(file.name, fallbackPlanilha);

  for (const sheetName of workbook.SheetNames) {
    const { headers, rawRows } = extractSheetRows(workbook, sheetName);
    if (headers.length === 0 || rawRows.length === 0) continue;

    const suggestedPlanilha =
      workbook.SheetNames.length > 1
        ? detectTipoPlanilhaFromName(sheetName, fileFallback)
        : fileFallback;

    entries.push({
      sheetName,
      parsed: {
        fileName: file.name,
        sheetNames: workbook.SheetNames,
        activeSheet: sheetName,
        headers,
        rawRows,
        mapping: autoDetectMapping(headers),
      },
      suggestedPlanilha,
    });
  }

  return { workbook, entries };
}

export function parsePastedTabularText(text: string): ParsedWorkbookData | null {
  const trimmed = text.trim();
  if (!trimmed) return null;

  const workbook = XLSX.read(trimmed, { type: 'string', raw: false });
  const activeSheet = workbook.SheetNames[0] || 'Dados Colados';
  const { headers, rawRows } = extractSheetRows(workbook, activeSheet);

  if (headers.length === 0 || rawRows.length === 0) {
    return null;
  }

  return {
    fileName: 'Dados colados da área de transferência',
    sheetNames: [activeSheet],
    activeSheet,
    headers,
    rawRows,
    mapping: autoDetectMapping(headers),
  };
}

export function buildPreviewRows(
  rawRows: Record<string, unknown>[],
  mapping: ColumnMapping,
): MappedPreviewRow[] {
  return rawRows.map((row, idx) => {
    const rawDescricao = mapping.descricao ? String(row[mapping.descricao] ?? '').trim() : '';
    const rawMarca = mapping.marca ? String(row[mapping.marca] ?? '').trim() : '';
    const rawFornecedor = mapping.fornecedor ? String(row[mapping.fornecedor] ?? '').trim() : '';
    const rawUnidade = mapping.unidade ? String(row[mapping.unidade] ?? '').trim() : '';
    const rawLote = mapping.lote ? String(row[mapping.lote] ?? '').trim() : '';
    const rawDate = mapping.dataValidade ? parseDateToISO(row[mapping.dataValidade]) : '';
    const rawSaldo = mapping.saldoAtual ? parsePtBrNumber(row[mapping.saldoAtual]) : Number.NaN;

    const ruaPart = mapping.ruaPalete ? String(row[mapping.ruaPalete] ?? '').trim() : '';
    const paletePart = mapping.paleteOpcional ? String(row[mapping.paleteOpcional] ?? '').trim() : '';
    const combinedRuaPalete =
      ruaPart && paletePart
        ? `${ruaPart} · ${paletePart}`
        : ruaPart || paletePart;

    const rawObs = mapping.observacoes ? String(row[mapping.observacoes] ?? '').trim() : '';

    const rawInput: ExpiredItemInput = {
      descricao: rawDescricao,
      marca: rawMarca,
      fornecedor: rawFornecedor,
      unidade: rawUnidade,
      lote: rawLote,
      dataValidade: rawDate,
      saldoAtual: Number.isFinite(rawSaldo) ? rawSaldo : 0,
      ruaPalete: combinedRuaPalete,
      statusTratativa: 'nenhuma',
      observacoes: rawObs,
    };

    const sanitized = sanitizeItemInput(rawInput);
    const missingFields = getMissingItemFields(sanitized, !Number.isFinite(rawSaldo));

    return {
      rowIndex: idx + 1,
      selected: true,
      data: sanitized,
      missingFields,
      hasBlankFields: missingFields.length > 0,
    };
  });
}

export function downloadTemplateWorkbook(tipoPlanilha: TipoPlanilha = 'vencidos'): void {
  const label = TIPO_PLANILHA_LABELS[tipoPlanilha];
  const sampleNote =
    tipoPlanilha === 'avariados'
      ? 'Embalagem amassada na doca'
      : tipoPlanilha === 'recebimentos_matriz'
        ? 'Recebimento transferência Matriz'
        : tipoPlanilha === 'recebimentos_agroexpress'
          ? 'Recebimento Agroexpress'
          : tipoPlanilha === 'recebimentos_rio_real'
            ? 'Item vencido Agroexpress aguardando descarte'
            : tipoPlanilha === 'vencidos_kasinq'
              ? 'Item vencido Kasinq aguardando descarte'
              : 'Caixa lacrada aguardando descarte';

  const sampleData = [
    {
      'Descrição do Produto': 'Leite Condensado Integral 395g',
      Marca: 'Nestlé',
      Fornecedor: 'Distribuidora Brasil Ltda',
      Unidade: 'UN',
      Lote: 'L2604-88A',
      'Data de Validade': '15/10/2026',
      'Saldo Atual': 48,
      'Rua / Palete': 'Rua 04 · Palete B12',
      Observações: sampleNote,
    },
    {
      'Descrição do Produto': 'Farinha de Trigo Tipo 1 5kg',
      Marca: 'Dona Benta',
      Fornecedor: 'Moinho Sul Atacado',
      Unidade: 'PCT',
      Lote: 'FB-99412',
      'Data de Validade': '02/11/2026',
      'Saldo Atual': 15,
      'Rua / Palete': 'Rua 02 · Palete A05',
      Observações: '',
    },
  ];

  const worksheet = XLSX.utils.json_to_sheet(sampleData);
  worksheet['!cols'] = [
    { wch: 36 },
    { wch: 20 },
    { wch: 26 },
    { wch: 12 },
    { wch: 16 },
    { wch: 18 },
    { wch: 14 },
    { wch: 24 },
    { wch: 32 },
  ];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, worksheet, label.slice(0, 31));
  XLSX.writeFile(workbook, `modelo_deposito_14_${TIPO_PLANILHA_FILE_SLUGS[tipoPlanilha]}.xlsx`);
}

function mapItemsToExportRows(items: ExpiredItem[]) {
  return items.map((item) => ({
    Depósito: item.deposito,
    Planilha: TIPO_PLANILHA_LABELS[normalizeTipoPlanilha(item.tipoPlanilha)],
    'Descrição do Produto': item.descricao,
    Marca: item.marca || '',
    Fornecedor: item.fornecedor || '',
    Unidade: item.unidade,
    Lote: item.lote,
    'Data de Validade': item.dataValidade ? formatIsoToBrDate(item.dataValidade) : '',
    'Saldo Atual': item.saldoAtual,
    'Rua / Palete': item.ruaPalete,
    'Etapa Kanban': ETAPA_KANBAN_LABELS[item.etapaKanban || 'lote_ajustado'],
    Observação: STATUS_LABELS[normalizeObservacaoStatus(item.statusTratativa)],
    Origem: item.origemCadastro === 'planilha' ? 'Planilha' : 'Digitação Manual',
    Detalhes: item.observacoes || '',
  }));
}

const ITEM_SHEET_COLS = [
  { wch: 14 },
  { wch: 24 },
  { wch: 36 },
  { wch: 20 },
  { wch: 26 },
  { wch: 12 },
  { wch: 16 },
  { wch: 16 },
  { wch: 14 },
  { wch: 24 },
  { wch: 22 },
  { wch: 16 },
  { wch: 18 },
  { wch: 32 },
];

export function exportItemsToExcel(
  items: ExpiredItem[],
  tipoPlanilha: TipoPlanilha = 'vencidos',
): void {
  const rows = mapItemsToExportRows(items);
  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = ITEM_SHEET_COLS;

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(
    workbook,
    worksheet,
    TIPO_PLANILHA_LABELS[tipoPlanilha].slice(0, 31),
  );
  const todayStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(
    workbook,
    `deposito_14_${TIPO_PLANILHA_FILE_SLUGS[tipoPlanilha]}_${todayStr}.xlsx`,
  );
}

export function exportAllPlanilhasToExcel(items: ExpiredItem[]): void {
  const workbook = XLSX.utils.book_new();

  for (const tp of TIPO_PLANILHA_ORDER) {
    const groupItems = items.filter((it) => normalizeTipoPlanilha(it.tipoPlanilha) === tp);
    const rows =
      groupItems.length > 0
        ? mapItemsToExportRows(groupItems)
        : [
            {
              Depósito: 'Depósito 14',
              Planilha: TIPO_PLANILHA_LABELS[tp],
              'Descrição do Produto': 'Nenhum item cadastrado nesta planilha',
              Marca: '',
              Fornecedor: '',
              Unidade: '',
              Lote: '',
              'Data de Validade': '',
              'Saldo Atual': 0,
              'Rua / Palete': '',
              'Etapa Kanban': '',
              Observação: '',
              Origem: '',
              Detalhes: '',
            },
          ];

    const worksheet = XLSX.utils.json_to_sheet(rows);
    worksheet['!cols'] = ITEM_SHEET_COLS;
    XLSX.utils.book_append_sheet(workbook, worksheet, TIPO_PLANILHA_LABELS[tp].slice(0, 31));
  }

  const todayStr = new Date().toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `deposito_14_todas_planilhas_${todayStr}.xlsx`);
}

export function exportSelectedReportToExcel(
  items: ExpiredItem[],
  generatedBy?: string,
  tipoPlanilha: TipoPlanilha = 'vencidos',
): void {
  if (items.length === 0) return;

  const planilhaLabel = TIPO_PLANILHA_LABELS[tipoPlanilha];
  const totalSaldo = items.reduce((sum, item) => sum + item.saldoAtual, 0);
  const now = new Date();
  const emittedAt = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const itemRows: Record<string, string | number>[] = items.map((item, idx) => ({
    '#': idx + 1,
    Planilha: TIPO_PLANILHA_LABELS[normalizeTipoPlanilha(item.tipoPlanilha)],
    'Descrição do Produto': item.descricao || 'Sem descrição',
    Marca: item.marca || '',
    Fornecedor: item.fornecedor || '',
    Unidade: item.unidade || '',
    Lote: item.lote || '',
    'Data de Validade': item.dataValidade ? formatIsoToBrDate(item.dataValidade) : '',
    'Saldo Atual': item.saldoAtual,
    'Rua / Palete': item.ruaPalete || '',
    'Etapa Kanban': ETAPA_KANBAN_LABELS[item.etapaKanban || 'lote_ajustado'],
    Observação: STATUS_LABELS[normalizeObservacaoStatus(item.statusTratativa)],
    Origem: item.origemCadastro === 'planilha' ? 'Planilha' : 'Manual',
    Detalhes: item.observacoes || '',
  }));

  itemRows.push({
    '#': '',
    Planilha: '',
    'Descrição do Produto': 'TOTAL GERAL',
    Marca: '',
    Fornecedor: '',
    Unidade: '',
    Lote: `${items.length} ${items.length === 1 ? 'item' : 'itens'}`,
    'Data de Validade': '',
    'Saldo Atual': Number(totalSaldo.toFixed(4)),
    'Rua / Palete': '',
    'Etapa Kanban': '',
    Observação: '',
    Origem: '',
    Detalhes: '',
  });

  const itemsSheet = XLSX.utils.json_to_sheet(itemRows);
  itemsSheet['!cols'] = [
    { wch: 6 },
    { wch: 24 },
    { wch: 38 },
    { wch: 20 },
    { wch: 26 },
    { wch: 12 },
    { wch: 16 },
    { wch: 16 },
    { wch: 14 },
    { wch: 24 },
    { wch: 22 },
    { wch: 16 },
    { wch: 12 },
    { wch: 32 },
  ];

  const obsCounts: Record<StatusTratativa, { count: number; saldo: number }> = {
    nenhuma: { count: 0, saldo: 0 },
    falta: { count: 0, saldo: 0 },
    sobra: { count: 0, saldo: 0 },
    avaria: { count: 0, saldo: 0 },
  };
  const stageCounts: Record<EtapaKanban, { count: number; saldo: number }> = {
    lote_ajustado: { count: 0, saldo: 0 },
    retirado_da_reserva: { count: 0, saldo: 0 },
    remessa_realizada: { count: 0, saldo: 0 },
  };

  for (const item of items) {
    const obs = normalizeObservacaoStatus(item.statusTratativa);
    obsCounts[obs].count += 1;
    obsCounts[obs].saldo += item.saldoAtual;

    const stage = ETAPA_KANBAN_ORDER.includes(item.etapaKanban)
      ? item.etapaKanban
      : 'lote_ajustado';
    stageCounts[stage].count += 1;
    stageCounts[stage].saldo += item.saldoAtual;
  }

  const summaryRows: (string | number)[][] = [
    [`Relatório de Itens Selecionados — ${planilhaLabel} (Depósito 14)`, '', ''],
    ['Emitido em', emittedAt, ''],
    ['Emitido por', generatedBy || 'Equipe Depósito 14', ''],
    ['Total de itens selecionados', items.length, ''],
    ['Saldo total selecionado', Number(totalSaldo.toFixed(4)), ''],
    ['', '', ''],
    ['Resumo por Etapa Kanban', 'Quantidade de Itens', 'Saldo Total'],
    ...ETAPA_KANBAN_ORDER.map((stage) => [
      ETAPA_KANBAN_LABELS[stage],
      stageCounts[stage].count,
      Number(stageCounts[stage].saldo.toFixed(4)),
    ]),
    ['', '', ''],
    ['Resumo por Observação', 'Quantidade de Itens', 'Saldo Total'],
    ...(Object.keys(STATUS_LABELS) as StatusTratativa[]).map((obs) => [
      STATUS_LABELS[obs],
      obsCounts[obs].count,
      Number(obsCounts[obs].saldo.toFixed(4)),
    ]),
  ];

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 36 }, { wch: 22 }, { wch: 18 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, itemsSheet, 'Itens Selecionados');
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Resumo');
  const todayStr = now.toISOString().slice(0, 10);
  XLSX.writeFile(
    workbook,
    `deposito_14_${TIPO_PLANILHA_FILE_SLUGS[tipoPlanilha]}_relatorio_${todayStr}.xlsx`,
  );
}

export function exportExitsToExcel(exits: ItemExit[], tipoPlanilha?: TipoPlanilha): void {
  const rows = exits.map((ex) => {
    const statusRec = normalizeStatusRecolhimento(ex.statusRecolhimento);
    const recolhidoEmText =
      ex.recolhidoEm && typeof ex.recolhidoEm.toDate === 'function'
        ? ex.recolhidoEm.toDate().toLocaleString('pt-BR', {
            day: '2-digit',
            month: '2-digit',
            year: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          })
        : '';

    return {
      Depósito: ex.deposito,
      Planilha: TIPO_PLANILHA_LABELS[normalizeTipoPlanilha(ex.tipoPlanilha)],
      'Data da Saída': formatIsoToBrDate(ex.dataSaida),
      'Descrição do Produto': ex.descricao,
      Marca: ex.marca || '',
      Fornecedor: ex.fornecedor || '',
      Unidade: ex.unidade,
      Lote: ex.lote,
      'Data de Validade': ex.dataValidade ? formatIsoToBrDate(ex.dataValidade) : '',
      'Rua / Palete': ex.ruaPalete,
      'Quantidade Saída': ex.quantidadeSaida,
      'Saldo Anterior': ex.saldoAnterior,
      'Saldo Posterior': ex.saldoPosterior,
      Motivo: MOTIVO_SAIDA_LABELS[ex.motivoSaida],
      'Solicitante / Responsável': ex.responsavel,
      Documento: ex.documentoRef || '',
      Observações: ex.observacoes || '',
      'Status Recolhimento': STATUS_RECOLHIMENTO_LABELS[statusRec],
      'Recolhido Por': ex.recolhidoPor || '',
      'Data/Hora Recolhimento': recolhidoEmText,
      'Obs. Recolhimento': ex.observacaoRecolhimento || '',
    };
  });

  const worksheet = XLSX.utils.json_to_sheet(rows);
  worksheet['!cols'] = [
    { wch: 14 },
    { wch: 24 },
    { wch: 14 },
    { wch: 36 },
    { wch: 20 },
    { wch: 26 },
    { wch: 12 },
    { wch: 16 },
    { wch: 16 },
    { wch: 24 },
    { wch: 16 },
    { wch: 14 },
    { wch: 14 },
    { wch: 24 },
    { wch: 24 },
    { wch: 18 },
    { wch: 28 },
    { wch: 24 },
    { wch: 24 },
    { wch: 20 },
    { wch: 28 },
  ];

  const workbook = XLSX.utils.book_new();
  const sheetTitle = tipoPlanilha ? `Saídas ${TIPO_PLANILHA_LABELS[tipoPlanilha]}` : 'Saídas D14';
  XLSX.utils.book_append_sheet(workbook, worksheet, sheetTitle.slice(0, 31));
  const todayStr = new Date().toISOString().slice(0, 10);
  const slug = tipoPlanilha ? TIPO_PLANILHA_FILE_SLUGS[tipoPlanilha] : 'todas_planilhas';
  XLSX.writeFile(workbook, `deposito_14_saidas_${slug}_${todayStr}.xlsx`);
}

const CRITICALITY_LABELS: Record<ForecastCriticality, string> = {
  critico: 'Crítico (Ruptura)',
  atencao: 'Repor em breve',
  adequado: 'Suficiente',
  sem_giro: 'Sem saída na semana',
};

export function exportDemandForecastToExcel(
  report: DemandForecastReport,
  generatedBy?: string,
): void {
  const now = new Date();
  const emittedAt = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const forecastRows: Record<string, string | number>[] = report.rows.map((row, idx) => ({
    '#': idx + 1,
    'Descrição do Produto': row.descricao,
    Fornecedor: row.fornecedorResumo || '',
    Unidade: row.unidade,
    'Lotes em Estoque': row.lotesCount,
    'Endereços (Rua/Palete)': row.ruasResumo,
    'Saldo Atual': row.saldoAtual,
    [`Saída (${report.periodDays}d)`]: row.saidaSemana,
    'Movimentações': row.qtdMovimentacoes,
    'Média Diária': row.mediaDiaria,
    [`Previsão Base (${report.horizonDays}d)`]: row.demandaBase,
    [`Margem Seg. (+${report.safetyPercent}%)`]: row.estoqueSeguranca,
    [`Demanda Prevista (${report.horizonDays}d)`]: row.demandaComSeguranca,
    'Cobertura Atual (dias)': row.coberturaDias === null ? 'Sem giro' : row.coberturaDias,
    'Reposição Sugerida': row.necessidadeReposicao,
    Situação: CRITICALITY_LABELS[row.criticidade],
  }));

  forecastRows.push({
    '#': '',
    'Descrição do Produto': 'TOTAL GERAL',
    Fornecedor: '',
    Unidade: '',
    'Lotes em Estoque': '',
    'Endereços (Rua/Palete)': `${report.rows.length} produtos`,
    'Saldo Atual': report.totals.totalSaldoAtual,
    [`Saída (${report.periodDays}d)`]: report.totals.totalSaidaSemana,
    'Movimentações': report.totals.totalExitsCount,
    'Média Diária': report.totals.mediaDiariaGeral,
    [`Previsão Base (${report.horizonDays}d)`]: report.totals.totalDemandaBase,
    [`Margem Seg. (+${report.safetyPercent}%)`]: Number(
      (report.totals.totalDemandaComSeguranca - report.totals.totalDemandaBase).toFixed(3),
    ),
    [`Demanda Prevista (${report.horizonDays}d)`]: report.totals.totalDemandaComSeguranca,
    'Cobertura Atual (dias)': '',
    'Reposição Sugerida': report.totals.totalNecessidadeReposicao,
    Situação: '',
  });

  const forecastSheet = XLSX.utils.json_to_sheet(forecastRows);
  forecastSheet['!cols'] = [
    { wch: 6 },
    { wch: 38 },
    { wch: 26 },
    { wch: 10 },
    { wch: 16 },
    { wch: 24 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 14 },
    { wch: 18 },
    { wch: 18 },
    { wch: 20 },
    { wch: 20 },
    { wch: 18 },
    { wch: 20 },
  ];

  const summaryRows: (string | number)[][] = [
    ['Relatório de Previsão de Demanda — Recebimentos Matriz (Depósito 14)', '', ''],
    ['Período analisado', `${formatIsoToBrDate(report.startIso)} a ${formatIsoToBrDate(report.endIso)} (${report.periodDays} dias)`, ''],
    ['Horizonte da previsão', `${report.horizonDays} dias`, ''],
    ['Margem de segurança', `${report.safetyPercent}%`, ''],
    ['Emitido em', emittedAt, ''],
    ['Emitido por', generatedBy || 'Equipe Depósito 14', ''],
    ['', '', ''],
    ['Indicador', 'Valor', ''],
    ['Produtos com saída na semana', report.totals.totalSkusComSaida, ''],
    ['Total de movimentações de saída', report.totals.totalExitsCount, ''],
    ['Volume total de saídas na semana', report.totals.totalSaidaSemana, ''],
    ['Média diária geral', report.totals.mediaDiariaGeral, ''],
    ['Demanda prevista (com segurança)', report.totals.totalDemandaComSeguranca, ''],
    ['Saldo atual em Recebimentos Matriz', report.totals.totalSaldoAtual, ''],
    ['Reposição sugerida à Matriz', report.totals.totalNecessidadeReposicao, ''],
    ['Produtos críticos (abaixo da previsão base)', report.totals.criticosCount, ''],
    ['Produtos em atenção (abaixo da margem)', report.totals.atencaoCount, ''],
    ['', '', ''],
    ['Distribuição Diária na Semana', 'Qtd. Saída', 'Movimentações'],
    ...report.dailySeries.map((d) => [
      `${d.weekdayLabel} ${d.shortLabel}`,
      d.totalSaida,
      d.exitCount,
    ]),
    ['', '', ''],
    ['Saídas por Motivo', 'Qtd. Saída', 'Participação (%)'],
    ...report.motivoSummary.map((m) => [m.label, m.quantidade, `${m.sharePercent}%`]),
  ];

  const summarySheet = XLSX.utils.aoa_to_sheet(summaryRows);
  summarySheet['!cols'] = [{ wch: 42 }, { wch: 26 }, { wch: 18 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, forecastSheet, 'Previsão de Demanda');
  XLSX.utils.book_append_sheet(workbook, summarySheet, 'Resumo e Parâmetros');

  const todayStr = now.toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `deposito_14_previsao_demanda_matriz_${todayStr}.xlsx`);
}

export interface PickingAddressGroup {
  ruaPalete: string;
  items: ItemExit[];
  totalQuantidade: number;
}

export function sortExitsForPicking(
  exits: ItemExit[],
  sortBy: 'endereco' | 'data' | 'produto' = 'endereco',
): ItemExit[] {
  const copy = [...exits];
  copy.sort((a, b) => {
    const locA = (a.ruaPalete || 'ZZZ Sem endereço').trim();
    const locB = (b.ruaPalete || 'ZZZ Sem endereço').trim();
    const descA = (a.descricao || '').trim();
    const descB = (b.descricao || '').trim();
    const dateA = (a.dataSaida || '').trim();
    const dateB = (b.dataSaida || '').trim();

    if (sortBy === 'data') {
      const cmpDate = dateA.localeCompare(dateB);
      if (cmpDate !== 0) return cmpDate;
      const cmpLoc = locA.localeCompare(locB, 'pt-BR', { numeric: true, sensitivity: 'base' });
      if (cmpLoc !== 0) return cmpLoc;
      return descA.localeCompare(descB, 'pt-BR', { numeric: true, sensitivity: 'base' });
    }

    if (sortBy === 'produto') {
      const cmpDesc = descA.localeCompare(descB, 'pt-BR', { numeric: true, sensitivity: 'base' });
      if (cmpDesc !== 0) return cmpDesc;
      return locA.localeCompare(locB, 'pt-BR', { numeric: true, sensitivity: 'base' });
    }

    // Default: natural alphanumeric route order by Rua / Palete -> Produto -> Lote
    const cmpLoc = locA.localeCompare(locB, 'pt-BR', { numeric: true, sensitivity: 'base' });
    if (cmpLoc !== 0) return cmpLoc;
    const cmpDesc = descA.localeCompare(descB, 'pt-BR', { numeric: true, sensitivity: 'base' });
    if (cmpDesc !== 0) return cmpDesc;
    return (a.lote || '').localeCompare(b.lote || '', 'pt-BR', {
      numeric: true,
      sensitivity: 'base',
    });
  });
  return copy;
}

export function groupPickingByAddress(exits: ItemExit[]): PickingAddressGroup[] {
  const ordered = sortExitsForPicking(exits, 'endereco');
  const map = new Map<string, PickingAddressGroup>();

  for (const ex of ordered) {
    const key = ex.ruaPalete?.trim() || 'Sem endereço';
    const existing = map.get(key);
    if (existing) {
      existing.items.push(ex);
      existing.totalQuantidade = Number((existing.totalQuantidade + ex.quantidadeSaida).toFixed(4));
    } else {
      map.set(key, {
        ruaPalete: key,
        items: [ex],
        totalQuantidade: Number(ex.quantidadeSaida.toFixed(4)),
      });
    }
  }

  return Array.from(map.values());
}

export function exportPickingReportToExcel(
  exits: ItemExit[],
  options?: {
    scopeLabel?: string;
    generatedBy?: string;
    sortBy?: 'endereco' | 'data' | 'produto';
  },
): void {
  const ordered = sortExitsForPicking(exits, options?.sortBy || 'endereco');
  const groups = groupPickingByAddress(ordered);
  const now = new Date();
  const emittedAt = now.toLocaleString('pt-BR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  });

  const totalQtd = ordered.reduce((sum, ex) => sum + ex.quantidadeSaida, 0);

  const routeRows: Record<string, string | number>[] = ordered.map((ex, idx) => ({
    Ordem: idx + 1,
    'Rua / Palete': ex.ruaPalete || 'Sem endereço',
    'Descrição do Produto': ex.descricao,
    Marca: ex.marca || '',
    Fornecedor: ex.fornecedor || '',
    Unidade: ex.unidade || 'UN',
    Lote: ex.lote || '',
    Validade: ex.dataValidade ? formatIsoToBrDate(ex.dataValidade) : '',
    'Qtd. a Recolher': ex.quantidadeSaida,
    Planilha: TIPO_PLANILHA_LABELS[normalizeTipoPlanilha(ex.tipoPlanilha)],
    Motivo: MOTIVO_SAIDA_LABELS[ex.motivoSaida],
    Solicitante: ex.responsavel,
    'Documento / NF': ex.documentoRef || '',
    'Data Solicitação': formatIsoToBrDate(ex.dataSaida),
    Observações: ex.observacoes || '',
    'Conferência (OK)': '[   ]',
  }));

  routeRows.push({
    Ordem: '',
    'Rua / Palete': `${groups.length} endereços`,
    'Descrição do Produto': 'TOTAL A RECOLHER',
    Marca: '',
    Fornecedor: '',
    Unidade: '',
    Lote: '',
    Validade: '',
    'Qtd. a Recolher': Number(totalQtd.toFixed(4)),
    Planilha: '',
    Motivo: '',
    Solicitante: '',
    'Documento / NF': '',
    'Data Solicitação': '',
    Observações: `${ordered.length} ${ordered.length === 1 ? 'item' : 'itens'}`,
    'Conferência (OK)': '',
  });

  const routeSheet = XLSX.utils.json_to_sheet(routeRows);
  routeSheet['!cols'] = [
    { wch: 7 },
    { wch: 24 },
    { wch: 38 },
    { wch: 20 },
    { wch: 26 },
    { wch: 10 },
    { wch: 16 },
    { wch: 14 },
    { wch: 16 },
    { wch: 22 },
    { wch: 20 },
    { wch: 22 },
    { wch: 18 },
    { wch: 15 },
    { wch: 28 },
    { wch: 16 },
  ];

  const addressSummaryRows: (string | number)[][] = [
    ['Romaneio de Picking — Itens a Recolher (Depósito 14)', '', ''],
    ['Escopo', options?.scopeLabel || 'Depósito 14', ''],
    ['Emitido em', emittedAt, ''],
    ['Emitido por', options?.generatedBy || 'Equipe Depósito 14', ''],
    ['Total de itens a recolher', ordered.length, ''],
    ['Total de endereços (paradas)', groups.length, ''],
    ['Quantidade total a recolher', Number(totalQtd.toFixed(4)), ''],
    ['', '', ''],
    ['Parada', 'Rua / Palete', 'Itens', 'Qtd. Total'],
    ...groups.map((g, idx) => [
      idx + 1,
      g.ruaPalete,
      g.items.length,
      g.totalQuantidade,
    ]),
  ];

  const addressSheet = XLSX.utils.aoa_to_sheet(addressSummaryRows);
  addressSheet['!cols'] = [{ wch: 14 }, { wch: 30 }, { wch: 14 }, { wch: 16 }];

  const workbook = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(workbook, routeSheet, 'Rota de Picking');
  XLSX.utils.book_append_sheet(workbook, addressSheet, 'Paradas por Endereço');

  const todayStr = now.toISOString().slice(0, 10);
  XLSX.writeFile(workbook, `deposito_14_picking_recolhimento_${todayStr}.xlsx`);
}


