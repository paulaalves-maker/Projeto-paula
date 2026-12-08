import * as pdfjsLib from 'pdfjs-dist';
import pdfWorkerUrl from 'pdfjs-dist/build/pdf.worker.min.mjs?url';
import { FIELD_LIMITS } from '../types/inventory';
import { parseDateToISO, parsePtBrNumber } from './spreadsheet';

pdfjsLib.GlobalWorkerOptions.workerSrc = pdfWorkerUrl;

export interface ExtractedNfProduct {
  id: string;
  codigo?: string;
  descricao: string;
  unidade: string;
  lote: string;
  dataValidade: string;
  saldoAtual: number | null;
  confidence: 'alta' | 'parcial';
}

export interface NfPdfExtractionResult {
  fileName: string;
  nfNumero?: string;
  emitente?: string;
  totalPages: number;
  hasTextLayer: boolean;
  products: ExtractedNfProduct[];
}

interface PositionedToken {
  text: string;
  x: number;
  y: number;
  width: number;
}

interface VisualLine {
  y: number;
  page: number;
  tokens: PositionedToken[];
  text: string;
}

interface ColumnRanges {
  codigoMaxX?: number;
  descricaoMinX: number;
  descricaoMaxX: number;
  ncmMinX?: number;
  cfopMinX?: number;
  unidadeCenterX?: number;
  quantMinX?: number;
  quantMaxX?: number;
  loteCenterX?: number;
  validadeCenterX?: number;
}

function normalizeLabel(value: string): string {
  return value
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/\s+/g, ' ')
    .trim();
}

function cleanProductDescription(raw: string): string {
  let text = raw.replace(/\s+/g, ' ').trim();
  // Strip trailing inline metadata fragments commonly appended by ERPs
  text = text.replace(
    /\s*[-–|]?\s*(?:lote|lt\.?|lot\.?|fab\.?|fabricacao|validade|val\.?|venc\.?|fci|rastro)\s*[:=\-].*$/i,
    '',
  );
  return text.trim().slice(0, FIELD_LIMITS.descricaoMax);
}

export function extractLoteFromText(text: string): string {
  const patterns = [
    /(?:n[º°o.]?\s*do\s*lote|num\.?\s*lote|lote|lt\.?|lot\.?)\s*[:=\-#]?\s*([A-Za-z0-9][A-Za-z0-9._\-\/]{1,40})/i,
    /\bL\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9._\-\/]{1,40})/i,
  ];

  for (const regex of patterns) {
    const match = text.match(regex);
    if (match && match[1]) {
      const candidate = match[1].replace(/[.,;)\]]+$/, '').trim();
      const upper = candidate.toUpperCase();
      if (
        candidate.length >= 2 &&
        !['VAL', 'VALIDADE', 'FAB', 'FABRICACAO', 'VENC', 'QTD', 'QTDE', 'UN', 'NAO', 'INF'].includes(
          upper,
        )
      ) {
        return candidate.slice(0, FIELD_LIMITS.loteMax);
      }
    }
  }
  return '';
}

export function extractValidadeFromText(text: string): string {
  const patterns = [
    /(?:data\s*(?:de\s*)?validade|dt\.?\s*val\.?|validade|vencimento|venc\.?|val\.?)\s*[:=\-]?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{4})/i,
    /\bV\s*[:=]\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{4})/i,
  ];

  for (const regex of patterns) {
    const match = text.match(regex);
    if (match && match[1]) {
      const iso = parseDateToISO(match[1]);
      if (iso) return iso;
    }
  }
  return '';
}

function extractNfNumber(lines: VisualLine[]): string | undefined {
  const topText = lines
    .slice(0, 35)
    .map((l) => l.text)
    .join('\n');

  const match =
    topText.match(/N[º°o.]\s*[:.]?\s*0*(\d{1,3}(?:\.\d{3})*|\d{3,10})/i) ||
    topText.match(/NF-?e?\s*(?:N[º°o.]?)?\s*[:.]?\s*0*(\d{3,10})/i);
  if (match && match[1]) {
    return match[1].replace(/\./g, '');
  }
  return undefined;
}

function extractEmitente(lines: VisualLine[]): string | undefined {
  for (let i = 0; i < Math.min(lines.length, 20); i += 1) {
    const norm = normalizeLabel(lines[i].text);
    if (norm.includes('IDENTIFICACAO DO EMITENTE') || norm.includes('RECEBEMOS DE')) {
      const matchRec = lines[i].text.match(/RECEBEMOS DE\s+(.+?)\s+OS PRODUTOS/i);
      if (matchRec && matchRec[1]) {
        return matchRec[1].trim().slice(0, 80);
      }
      if (lines[i + 1] && lines[i + 1].text.trim().length > 3) {
        return lines[i + 1].text.trim().slice(0, 80);
      }
    }
  }
  return undefined;
}

function groupPageTokensIntoLines(
  tokens: PositionedToken[],
  page: number,
): VisualLine[] {
  const sorted = [...tokens].sort((a, b) => {
    if (Math.abs(b.y - a.y) > 3.2) return b.y - a.y;
    return a.x - b.x;
  });

  const lines: VisualLine[] = [];
  for (const tok of sorted) {
    const last = lines[lines.length - 1];
    if (last && Math.abs(last.y - tok.y) <= 3.5) {
      last.tokens.push(tok);
    } else {
      lines.push({
        y: tok.y,
        page,
        tokens: [tok],
        text: '',
      });
    }
  }

  for (const line of lines) {
    line.tokens.sort((a, b) => a.x - b.x);
    let assembled = '';
    let prevEndX = -Infinity;
    for (const t of line.tokens) {
      const piece = t.text.trim();
      if (!piece) continue;
      if (assembled) {
        const gap = t.x - prevEndX;
        assembled += gap > 8 ? '  ' : ' ';
      }
      assembled += piece;
      prevEndX = t.x + Math.max(t.width, piece.length * 3);
    }
    line.text = assembled.trim();
  }

  return lines.filter((l) => l.text.length > 0);
}

function detectTableHeader(line: VisualLine): ColumnRanges | null {
  const norm = normalizeLabel(line.text);
  const hasDesc =
    norm.includes('DESCRICAO') ||
    norm.includes('PRODUTO / SERVICO') ||
    norm.includes('PRODUTOS');
  const hasUnitOrQty =
    norm.includes('UN') ||
    norm.includes('QUANT') ||
    norm.includes('QTD') ||
    norm.includes('CFOP') ||
    norm.includes('NCM');

  if (!hasDesc || !hasUnitOrQty) return null;
  if (norm.includes('DADOS DOS PRODUTOS')) return null;

  let codigoMaxX: number | undefined;
  let descricaoMinX = 40;
  let descricaoMaxX = 280;
  let ncmMinX: number | undefined;
  let cfopMinX: number | undefined;
  let unidadeCenterX: number | undefined;
  let quantMinX: number | undefined;
  let quantMaxX: number | undefined;
  let loteCenterX: number | undefined;
  let validadeCenterX: number | undefined;

  for (const tok of line.tokens) {
    const tNorm = normalizeLabel(tok.text);
    const center = tok.x + tok.width / 2;

    if (/^(COD|CODIGO)/.test(tNorm) && codigoMaxX === undefined) {
      codigoMaxX = tok.x + tok.width + 18;
    } else if (tNorm.includes('DESCRIC') || tNorm === 'PRODUTO') {
      descricaoMinX = Math.max(0, tok.x - 10);
    } else if (tNorm.startsWith('NCM')) {
      ncmMinX = tok.x - 6;
      descricaoMaxX = Math.min(descricaoMaxX, tok.x - 4);
    } else if (tNorm.includes('CFOP')) {
      cfopMinX = tok.x - 6;
    } else if (/^(UN|UNID|UND|U\.M\.?)$/.test(tNorm)) {
      unidadeCenterX = center;
    } else if (/^(QUANT|QTD|QTDE|Q\.?COM)/.test(tNorm)) {
      quantMinX = tok.x - 12;
      quantMaxX = tok.x + tok.width + 24;
    } else if (/^(LOTE|LT)$/.test(tNorm)) {
      loteCenterX = center;
    } else if (/^(VAL|VALID|VALIDADE|VENC)/.test(tNorm)) {
      validadeCenterX = center;
    }
  }

  if (ncmMinX && ncmMinX > descricaoMinX) {
    descricaoMaxX = ncmMinX - 2;
  } else if (cfopMinX && cfopMinX > descricaoMinX) {
    descricaoMaxX = cfopMinX - 2;
  } else if (unidadeCenterX && unidadeCenterX > descricaoMinX) {
    descricaoMaxX = unidadeCenterX - 10;
  }

  return {
    codigoMaxX,
    descricaoMinX,
    descricaoMaxX,
    ncmMinX,
    cfopMinX,
    unidadeCenterX,
    quantMinX,
    quantMaxX,
    loteCenterX,
    validadeCenterX,
  };
}

function isTableStopLine(text: string): boolean {
  const norm = normalizeLabel(text);
  return (
    norm.startsWith('CALCULO DO ISSQN') ||
    norm.startsWith('DADOS ADICIONAIS') ||
    norm.startsWith('INFORMACOES COMPLEMENTARES') ||
    norm.startsWith('RESERVADO AO FISCO') ||
    norm.startsWith('VALOR TOTAL DOS SERVICOS') ||
    norm.startsWith('CONTINUACAO DOS DADOS')
  );
}

const KNOWN_UNITS_PATTERN =
  /^(UN|UND|UNID|CX|CAIXA|KG|G|GR|L|LT|ML|PCT|PC|PÇ|FD|FARDO|SC|SACO|SAC|PT|BD|DZ|FR|GL|TB|RL|MT|M|M2|M3|PAR|KIT|CJ|BL|EMB|TON|T)$/;

const NUM_TOKEN_PATTERN = '(?:\\d{1,3}(?:\\.\\d{3})+(?:,\\d+)?|\\d+(?:[.,]\\d+)?)';

interface ParsedMainLine {
  codigo?: string;
  descricao: string;
  unidade: string;
  saldoAtual: number | null;
  lote: string;
  dataValidade: string;
}

function tryParseDanfeMainLine(
  line: VisualLine,
  cols: ColumnRanges,
): ParsedMainLine | null {
  const text = line.text;
  if (!text || isTableStopLine(text)) return null;

  // Strategy 1: Standard DANFE structural pattern around CFOP + UN + QUANT
  // Supports NCM with/without dots (19019090 or 1901.90.90), CFOP (5102 or 5.102),
  // accented/alphanumeric units (UN, CX, PÇ, M2) and pt-BR quantities (1.200,0000).
  const cfopRegex = new RegExp(
    `^(.*?)\\s+(?:\\d{4}\\.?\\d{2}\\.?\\d{2}\\s+)?(?:\\d{3,4}\\s+)?([123567]\\.?\\d{3})\\s+([A-Za-zÀ-ÿ0-9]{1,6})\\.?\\s+(${NUM_TOKEN_PATTERN})\\s+${NUM_TOKEN_PATTERN}(?:\\s+${NUM_TOKEN_PATTERN})?`,
  );
  const cfopMatch = text.match(cfopRegex);

  if (cfopMatch) {
    const leftChunk = cfopMatch[1].trim();
    const rawUnit = cfopMatch[3].trim().toUpperCase();
    const rawQty = parsePtBrNumber(cfopMatch[4]);

    let codigo: string | undefined;
    let desc = leftChunk;
    const codeMatch = leftChunk.match(/^([A-Za-z0-9._\-\/]{2,24})\s+(.{3,})$/);
    if (codeMatch && /\d/.test(codeMatch[1])) {
      codigo = codeMatch[1];
      desc = codeMatch[2];
    }

    const lote = extractLoteFromText(text);
    const dataValidade = extractValidadeFromText(text);

    return {
      codigo,
      descricao: cleanProductDescription(desc),
      unidade: rawUnit.slice(0, FIELD_LIMITS.unidadeMax),
      saldoAtual: Number.isFinite(rawQty) && rawQty > 0 ? rawQty : null,
      lote,
      dataValidade,
    };
  }

  // Strategy 2: Positional column extraction using X-coordinates from table header
  if (cols.unidadeCenterX !== undefined && cols.quantMinX !== undefined) {
    let unitCandidate = '';
    let qtyCandidate: number | null = null;
    const descParts: string[] = [];
    const codeParts: string[] = [];
    let loteCandidate = '';
    let valCandidate = '';

    for (const tok of line.tokens) {
      const piece = tok.text.trim();
      if (!piece) continue;
      const center = tok.x + tok.width / 2;

      if (cols.codigoMaxX !== undefined && tok.x < cols.codigoMaxX) {
        codeParts.push(piece);
      } else if (tok.x >= cols.descricaoMinX && tok.x <= cols.descricaoMaxX) {
        descParts.push(piece);
      } else if (
        Math.abs(center - cols.unidadeCenterX) <= 22 &&
        KNOWN_UNITS_PATTERN.test(piece.toUpperCase())
      ) {
        unitCandidate = piece.toUpperCase();
      } else if (
        cols.quantMaxX !== undefined &&
        center >= cols.quantMinX &&
        center <= cols.quantMaxX
      ) {
        const parsed = parsePtBrNumber(piece);
        if (Number.isFinite(parsed) && parsed > 0) {
          qtyCandidate = parsed;
        }
      } else if (cols.loteCenterX !== undefined && Math.abs(center - cols.loteCenterX) <= 35) {
        loteCandidate = piece;
      } else if (
        cols.validadeCenterX !== undefined &&
        Math.abs(center - cols.validadeCenterX) <= 35
      ) {
        const iso = parseDateToISO(piece);
        if (iso) valCandidate = iso;
      }
    }

    const joinedDesc = cleanProductDescription(descParts.join(' '));
    if (joinedDesc && (unitCandidate || qtyCandidate !== null)) {
      return {
        codigo: codeParts.join(' ').trim() || undefined,
        descricao: joinedDesc,
        unidade: (unitCandidate || 'UN').slice(0, FIELD_LIMITS.unidadeMax),
        saldoAtual: qtyCandidate,
        lote: loteCandidate || extractLoteFromText(text),
        dataValidade: valCandidate || extractValidadeFromText(text),
      };
    }
  }

  return null;
}

function isContinuationDescriptionLine(line: VisualLine, cols: ColumnRanges): boolean {
  const norm = normalizeLabel(line.text);
  if (!norm || isTableStopLine(line.text)) return false;
  if (norm.startsWith('DADOS DOS PRODUTOS') || detectTableHeader(line)) return false;
  if (/^(?:lote|lt\.?|val|validade|venc|fab|fci|rastro|inf\.?\s*adic)/i.test(line.text)) {
    return false;
  }

  // Mostly positioned within the description column and contains letters
  const firstTok = line.tokens[0];
  if (!firstTok) return false;
  return (
    firstTok.x >= cols.descricaoMinX - 8 &&
    firstTok.x <= cols.descricaoMaxX &&
    /[A-Za-zÀ-ÿ]{3,}/.test(line.text) &&
    line.tokens.every((t) => t.x <= cols.descricaoMaxX + 25)
  );
}

export async function extractProductsFromNfPdf(
  file: File,
): Promise<NfPdfExtractionResult> {
  const arrayBuffer = await file.arrayBuffer();
  const loadingTask = pdfjsLib.getDocument({ data: arrayBuffer });
  const pdf = await loadingTask.promise;

  const allLines: VisualLine[] = [];
  for (let pageNum = 1; pageNum <= pdf.numPages; pageNum += 1) {
    const page = await pdf.getPage(pageNum);
    const textContent = await page.getTextContent();
    const tokens: PositionedToken[] = [];

    for (const item of textContent.items) {
      if ('str' in item && item.str.trim()) {
        tokens.push({
          text: item.str,
          x: Number(item.transform?.[4] ?? 0),
          y: Number(item.transform?.[5] ?? 0),
          width: Number(item.width ?? 0),
        });
      }
    }

    const pageLines = groupPageTokensIntoLines(tokens, pageNum);
    allLines.push(...pageLines);
  }

  if (allLines.length === 0) {
    return {
      fileName: file.name,
      totalPages: pdf.numPages,
      hasTextLayer: false,
      products: [],
    };
  }

  const nfNumero = extractNfNumber(allLines);
  const emitente = extractEmitente(allLines);
  const products: ExtractedNfProduct[] = [];

  let activeCols: ColumnRanges | null = null;
  let lastCols: ColumnRanges | null = null;
  let currentProduct: ExtractedNfProduct | null = null;

  function flushCurrentProduct() {
    if (!currentProduct) return;
    if (currentProduct.descricao) {
      const hasCore =
        Boolean(currentProduct.descricao) &&
        Boolean(currentProduct.unidade) &&
        currentProduct.saldoAtual !== null;
      currentProduct.confidence =
        hasCore && Boolean(currentProduct.lote) && Boolean(currentProduct.dataValidade)
          ? 'alta'
          : 'parcial';
      products.push(currentProduct);
    }
    currentProduct = null;
  }

  for (let i = 0; i < allLines.length; i += 1) {
    const line = allLines[i];
    const headerCols = detectTableHeader(line);
    if (headerCols) {
      flushCurrentProduct();
      activeCols = headerCols;
      lastCols = headerCols;
      continue;
    }

    if (isTableStopLine(line.text)) {
      flushCurrentProduct();
      activeCols = null;
      continue;
    }

    if (!activeCols && lastCols) {
      const norm = normalizeLabel(line.text);
      if (norm.includes('CONTINUACAO DOS DADOS') || norm.includes('DADOS DOS PRODUTOS')) {
        activeCols = lastCols;
        continue;
      }
      const resumedMain = tryParseDanfeMainLine(line, lastCols);
      if (resumedMain) {
        activeCols = lastCols;
        flushCurrentProduct();
        currentProduct = {
          id: `nf_item_${products.length + 1}`,
          codigo: resumedMain.codigo,
          descricao: resumedMain.descricao,
          unidade: resumedMain.unidade,
          lote: resumedMain.lote,
          dataValidade: resumedMain.dataValidade,
          saldoAtual: resumedMain.saldoAtual,
          confidence: 'parcial',
        };
        continue;
      }
    }

    if (!activeCols) continue;

    const parsedMain = tryParseDanfeMainLine(line, activeCols);
    if (parsedMain) {
      flushCurrentProduct();
      currentProduct = {
        id: `nf_item_${products.length + 1}`,
        codigo: parsedMain.codigo,
        descricao: parsedMain.descricao,
        unidade: parsedMain.unidade,
        lote: parsedMain.lote,
        dataValidade: parsedMain.dataValidade,
        saldoAtual: parsedMain.saldoAtual,
        confidence: 'parcial',
      };
      continue;
    }

    if (currentProduct) {
      if (!currentProduct.lote) {
        const lote = extractLoteFromText(line.text);
        if (lote) currentProduct.lote = lote;
      }
      if (!currentProduct.dataValidade) {
        const val = extractValidadeFromText(line.text);
        if (val) currentProduct.dataValidade = val;
      }
      if (isContinuationDescriptionLine(line, activeCols)) {
        const extra = cleanProductDescription(line.text);
        if (extra && currentProduct.descricao.length + extra.length + 1 <= FIELD_LIMITS.descricaoMax) {
          currentProduct.descricao = `${currentProduct.descricao} ${extra}`.trim();
        }
      }
    }
  }

  flushCurrentProduct();

  // If the NF has exactly 1 product and lote/validade appeared only in Dados Adicionais
  if (products.length === 1) {
    const fullText = allLines.map((l) => l.text).join('\n');
    if (!products[0].lote) {
      products[0].lote = extractLoteFromText(fullText);
    }
    if (!products[0].dataValidade) {
      products[0].dataValidade = extractValidadeFromText(fullText);
    }
    if (products[0].lote && products[0].dataValidade && products[0].saldoAtual !== null) {
      products[0].confidence = 'alta';
    }
  }

  // Fallback scan if DANFE table headers couldn't be matched (custom / simplified NF layout)
  if (products.length === 0) {
    for (const line of allLines) {
      if (isTableStopLine(line.text)) break;
      const fallbackMatch = line.text.match(
        /^(.{4,90}?)\s+(UN|UND|CX|KG|G|L|LT|ML|PCT|PC|FD|SC|FR|GL|BD|PT)\s+(\d+(?:[.,]\d+)?)\b/i,
      );
      if (fallbackMatch) {
        const desc = cleanProductDescription(fallbackMatch[1]);
        const unit = fallbackMatch[2].toUpperCase();
        const qty = parsePtBrNumber(fallbackMatch[3]);
        if (desc.length >= 3 && Number.isFinite(qty) && qty > 0) {
          const lote = extractLoteFromText(line.text);
          const dataValidade = extractValidadeFromText(line.text);
          products.push({
            id: `nf_item_${products.length + 1}`,
            descricao: desc,
            unidade: unit,
            lote,
            dataValidade,
            saldoAtual: qty,
            confidence: lote && dataValidade ? 'alta' : 'parcial',
          });
        }
      }
    }
  }

  return {
    fileName: file.name,
    nfNumero,
    emitente,
    totalPages: pdf.numPages,
    hasTextLayer: true,
    products,
  };
}
