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
  // without harming legitimate words like "BALDE 20 LT", "LOTUS" or "VALERIANA".
  text = text
    .replace(
      /\s*[\(\[]?\s*[-–|\/]?\s*\b(?:n[º°o.]?\s*(?:do\s*)?lote|num(?:ero)?\.?\s*(?:do\s*)?lote|cod\.?\s*lote|lote|validade|fabricacao|vencimento|fci|rastro|cprodanvisa|gtin|ean)\b\s*(?:[:=\-#\/]|\s+(?=[A-Za-z0-9])).*/i,
      '',
    )
    .replace(
      /\s*[\(\[]?\s*[-–|\/]?\s*\b(?:lt|lot|fab|val|venc)\s*(?:[:=\-#]|\.\s*[:=\-#]?\s*(?=\d|[A-Za-z0-9]{2})|\s+(?=\d)).*/i,
      '',
    )
    .replace(/\s*[\(\[]?\s*[-–|\/]?\s*\b[LFV]\s*[:=]\s*[A-Za-z0-9].*/i, '')
    .replace(/[\s\-–|\/(\[]+$/, '');

  return text.trim().slice(0, FIELD_LIMITS.descricaoMax);
}

const LOTE_BLACKLIST = new Set([
  'VAL',
  'VALID',
  'VALIDADE',
  'FAB',
  'FABRIC',
  'FABRICACAO',
  'VENC',
  'VENCIMENTO',
  'QTD',
  'QTDE',
  'QUANT',
  'QUANTIDADE',
  'UN',
  'UND',
  'UNID',
  'UNIDADE',
  'NAO',
  'INF',
  'INFO',
  'INFORMADO',
  'INFORMADA',
  'SEM',
  'ZERO',
  'NENHUM',
  'DT',
  'DATA',
  'NR',
  'NUM',
  'NUMERO',
  'NO',
  'DO',
  'DA',
  'DE',
  'FCI',
  'R',
  'RS',
  'KG',
  'LT',
  'CX',
  'PC',
  'NA',
  'NI',
  'OK',
  'RASTRO',
  'PARTIDA',
  'LOTE',
  'LOT',
  'SERIE',
  'OBS',
  'ITEM',
  'PROD',
]);

function validateLoteCandidate(
  rawCandidate: string,
  text: string,
  matchStart: number,
  matchEnd: number,
): string | null {
  const nextChar = text[matchEnd] || '';
  // Guard against matching integer part of a pt-BR decimal quantity/price (e.g. "LT 10,0000")
  if (nextChar === ',' && /^\d+$/.test(rawCandidate)) {
    return null;
  }

  const prefix = text.slice(Math.max(0, matchStart - 22), matchStart);
  if (/(?:qtd|qtde|quant(?:idade)?|saldo|peso|vol(?:ume)?)\s*\.?\s*(?:do\s*)?$/i.test(prefix)) {
    return null;
  }

  const candidate = rawCandidate.replace(/[.,;)\]]+$/, '').trim();
  const upper = candidate.toUpperCase();

  if (candidate.length < 2) return null;
  if (LOTE_BLACKLIST.has(upper)) return null;
  if (/^\d{1,2}[\/\-]\d{1,2}[\/\-]\d{2,4}$/.test(candidate)) return null;
  if (/^\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}$/.test(candidate)) return null;

  return candidate.slice(0, FIELD_LIMITS.loteMax);
}

export function extractLoteFromText(text: string): string {
  const patterns = [
    // Require explicit separator after "lt" (e.g. "Lt:", "Lt.", "Lt-") so unit "LT" + quantity is never matched
    /\b(?:n[º°o.]?\s*(?:do\s*)?lote|num(?:ero)?\.?\s*(?:do\s*)?lote|cod\.?\s*lote|lote(?:\s*\/\s*(?:partida|serie|fab\.?))?(?:\s+(?:n[º°o.]?|nr\.?|num\.?))?|lot\.?\s*[:=\-#]|partida|lt\s*[:=.\-#])\s*[:=\-#]?\s*([A-Za-z0-9][A-Za-z0-9._\-\/]{0,40})/gi,
    /\bL\s*[:=]\s*([A-Za-z0-9][A-Za-z0-9._\-\/]{1,40})/gi,
  ];

  for (const regex of patterns) {
    for (const match of text.matchAll(regex)) {
      if (!match[1] || match.index === undefined) continue;
      const valid = validateLoteCandidate(
        match[1],
        text,
        match.index,
        match.index + match[0].length,
      );
      if (valid) return valid;
    }
  }
  return '';
}

export function extractValidadeFromText(text: string): string {
  const patterns = [
    /\b(?:data\s*(?:de\s*)?validade|dt\.?\s*val(?:idade)?\.?|validade|vencimento|venc\.?|val\.?)\s*[:=\-]?\s*(\d{1,2}[\/\-.]\d{1,2}[\/\-.]\d{2,4}|\d{4}[\/\-]\d{1,2}[\/\-]\d{1,2}|\d{1,2}[\/\-]\d{4})/i,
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

function assembleTokensText(tokens: PositionedToken[]): string {
  const sortedTokens = [...tokens].sort((a, b) => a.x - b.x);
  let assembled = '';
  let prevRaw = '';
  let prevEndX = -Infinity;

  for (const t of sortedTokens) {
    const piece = t.text.trim();
    if (!piece) continue;
    if (assembled) {
      const gap = t.x - prevEndX;
      const splitInsideWord =
        !prevRaw.endsWith(' ') &&
        !t.text.startsWith(' ') &&
        gap >= -2 &&
        gap <= 0.65;
      if (!splitInsideWord) {
        assembled += gap > 6 ? '  ' : ' ';
      }
    }
    assembled += piece;
    prevRaw = t.text;
    const estWidth = t.width > 0 ? t.width : piece.length * 3.5;
    prevEndX = t.x + estWidth;
  }

  return assembled.trim();
}

function groupPageTokensIntoLines(
  tokens: PositionedToken[],
  page: number,
): VisualLine[] {
  // Sort strictly by Y descending so line clustering is deterministic and transitive
  const sorted = [...tokens].sort((a, b) => b.y - a.y || a.x - b.x);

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
    line.text = assembleTokensText(line.tokens);
  }

  return lines.filter((l) => l.text.length > 0);
}

function detectTableHeaderFromTokens(
  tokens: PositionedToken[],
  joinedText: string,
): ColumnRanges | null {
  const norm = normalizeLabel(joinedText);
  const hasDesc =
    norm.includes('DESCRICAO') ||
    norm.includes('PRODUTO / SERVICO') ||
    norm.includes('PRODUTO/SERVICO') ||
    norm.includes('PRODUTOS') ||
    norm.includes('DISCRIMINACAO');
  const hasUnitOrQty =
    /\b(UN|UNID|UND|QUANT|QTD|QTDE|Q\.COM|CFOP|NCM)\b/.test(norm);

  if (!hasDesc || !hasUnitOrQty) return null;
  if (norm.includes('DADOS DOS PRODUTOS') && !norm.includes('CFOP') && !norm.includes('QUANT')) {
    return null;
  }

  let codigoTok: PositionedToken | undefined;
  let descTok: PositionedToken | undefined;
  let ncmMinX: number | undefined;
  let cstMinX: number | undefined;
  let cfopMinX: number | undefined;
  let unidadeCenterX: number | undefined;
  let quantMinX: number | undefined;
  let quantMaxX: number | undefined;
  let vUnitMinX: number | undefined;
  let loteCenterX: number | undefined;
  let validadeCenterX: number | undefined;

  const sortedTokens = [...tokens].sort((a, b) => a.x - b.x);

  for (const tok of sortedTokens) {
    const tNorm = normalizeLabel(tok.text);
    const center = tok.x + tok.width / 2;

    if (/^(COD|CODIGO|C\.?PROD|REF)/.test(tNorm) && !codigoTok && !descTok) {
      codigoTok = tok;
    } else if (
      (tNorm.includes('DESCRIC') ||
        tNorm.includes('DISCRIMINAC') ||
        tNorm.includes('PRODUTO / SERVIC') ||
        tNorm.includes('PRODUTO/SERVIC')) &&
      !descTok
    ) {
      descTok = tok;
    } else if (/^(NCM|CLASS\.?\s*FISC)/.test(tNorm) && ncmMinX === undefined) {
      ncmMinX = tok.x - 4;
    } else if (/^(O\/CST|CST|CSOSN|ORIG)/.test(tNorm) && cstMinX === undefined) {
      cstMinX = tok.x - 4;
    } else if (tNorm.includes('CFOP') && cfopMinX === undefined) {
      cfopMinX = tok.x - 4;
    } else if (/^(UN|UNID|UND|U\.M\.?|UN\.?COM)$/.test(tNorm) && unidadeCenterX === undefined) {
      unidadeCenterX = center;
    } else if (
      /^(QUANT|QTD|QTDE|Q\.?COM|QUANTIDADE)/.test(tNorm) &&
      quantMinX === undefined
    ) {
      quantMinX = tok.x - 14;
      quantMaxX = tok.x + tok.width + 28;
    } else if (
      /^(V\.?\s*UNIT|VL\.?\s*UNIT|VALOR\s*UNIT)/.test(tNorm) &&
      vUnitMinX === undefined
    ) {
      vUnitMinX = tok.x - 8;
    } else if (
      /^(LOTE|LT|N\.?\s*LOTE|NUM\.?\s*LOTE|LOTE\/)/.test(tNorm) &&
      loteCenterX === undefined
    ) {
      loteCenterX = center;
    } else if (/^(VAL|VALID|VALIDADE|DT\.?\s*VAL|VENC)/.test(tNorm) && validadeCenterX === undefined) {
      validadeCenterX = center;
    }
  }

  if (!descTok) {
    descTok = sortedTokens.find((tok) => {
      const tNorm = normalizeLabel(tok.text);
      return (
        (tNorm === 'PRODUTO' || tNorm === 'PRODUTOS') &&
        (!codigoTok || tok.x > codigoTok.x + 25)
      );
    });
  }

  let codigoMaxX: number | undefined;
  let descricaoMinX = 20;

  if (codigoTok) {
    const codeEnd = codigoTok.x + Math.max(codigoTok.width, 18);
    codigoMaxX = descTok
      ? Math.min(descTok.x - 2, codeEnd + 18)
      : codeEnd + 18;
    // Zero dead-zone between Código and Descrição even when header text is centered
    descricaoMinX = codigoMaxX;
  } else if (descTok) {
    // Without a left Code header, centered "DESCRIÇÃO" headers sit far right of left-aligned rows
    descricaoMinX = Math.max(0, Math.min(descTok.x - 10, 45));
  }

  if (quantMaxX !== undefined && vUnitMinX !== undefined && vUnitMinX > (quantMinX ?? 0)) {
    quantMaxX = Math.max(quantMaxX, vUnitMinX - 2);
  }

  const rightBoundaries = [
    ncmMinX,
    cstMinX,
    cfopMinX,
    unidadeCenterX !== undefined ? unidadeCenterX - 10 : undefined,
    quantMinX,
    loteCenterX !== undefined ? loteCenterX - 20 : undefined,
    validadeCenterX !== undefined ? validadeCenterX - 20 : undefined,
  ].filter((x): x is number => x !== undefined && x > descricaoMinX + 20);

  const descricaoMaxX =
    rightBoundaries.length > 0 ? Math.min(...rightBoundaries) - 2 : 280;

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

function detectTableHeader(line: VisualLine): ColumnRanges | null {
  return detectTableHeaderFromTokens(line.tokens, line.text);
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

function splitCodeAndDescription(
  leftChunk: string,
  line: VisualLine,
  cols: ColumnRanges,
): { codigo?: string; desc: string } {
  // Clean any residual trailing NCM (8 digits) + CEST (7 digits) + CST (2-4 digits or 0/00)
  // that preceded CFOP when the optional groups were skipped.
  let cleanLeft = leftChunk
    .replace(/\s+\d{4}\.?\d{2}\.?\d{2}(?:\s+\d{2}\.?\d{3}\.?\d{2})?(?:\s+(?:\d[\/\-])?\d{2,4})?$/, '')
    .replace(/\s{2,}(?:\d[\/\-])?\d{2,4}$/, '')
    .trim();

  // 1) Prefer exact X-coordinate boundary when table header defined a Code column
  if (cols.codigoMaxX !== undefined) {
    const preTaxLimit =
      Math.min(
        cols.ncmMinX ?? Infinity,
        cols.cfopMinX ?? Infinity,
        cols.descricaoMaxX,
      ) + 6;

    const codeTokens: PositionedToken[] = [];
    const descTokens: PositionedToken[] = [];

    for (const tok of line.tokens) {
      if (tok.x >= preTaxLimit) break;
      const piece = tok.text.trim();
      if (!piece) continue;
      if (tok.x < cols.codigoMaxX) {
        codeTokens.push(tok);
      } else {
        descTokens.push(tok);
      }
    }

    const tokenDesc = assembleTokensText(descTokens)
      .replace(/\s+\d{4}\.?\d{2}\.?\d{2}(?:\s+\d{2}\.?\d{3}\.?\d{2})?(?:\s+(?:\d[\/\-])?\d{2,4})?$/, '')
      .replace(/\s{2,}(?:\d[\/\-])?\d{2,4}$/, '')
      .trim();
    const tokenCode = assembleTokensText(codeTokens).trim();

    if (tokenDesc.length >= 2 && (!tokenCode || tokenCode.length <= 28)) {
      return {
        codigo: tokenCode || undefined,
        desc: tokenDesc,
      };
    }
  }

  // 2) Fallback: column-gap or strict code-token heuristics on cleanLeft
  const colGapMatch = cleanLeft.match(/^([A-Za-z0-9._\-\/]{1,24})\s{2,}(.{3,})$/);
  if (colGapMatch) {
    return {
      codigo: colGapMatch[1],
      desc: colGapMatch[2],
    };
  }

  const singleSpaceMatch = cleanLeft.match(/^([A-Za-z0-9._\-\/]{2,24})\s+(.{3,})$/);
  if (singleSpaceMatch) {
    const candidate = singleSpaceMatch[1];
    const isLikelyMeasure =
      /^\d+(?:[.,]\d+)?(?:ML|L|LT|G|KG|MG|UN|M|CM|MM|PCT|CX|SC)$/i.test(candidate);
    const isNpkFormula = /^\d{1,2}-\d{1,2}-\d{1,2}$/.test(candidate);
    const startsInDescColumn =
      cols.codigoMaxX !== undefined &&
      line.tokens[0] !== undefined &&
      line.tokens[0].x >= cols.codigoMaxX;

    if (/\d/.test(candidate) && !isLikelyMeasure && !isNpkFormula && !startsInDescColumn) {
      return {
        codigo: candidate,
        desc: singleSpaceMatch[2],
      };
    }
  }

  return { codigo: undefined, desc: cleanLeft };
}

function extractColumnTokens(line: VisualLine, cols: ColumnRanges): {
  loteCol: string;
  valCol: string;
} {
  let loteCol = '';
  let valCol = '';
  for (const tok of line.tokens) {
    const piece = tok.text.trim();
    if (!piece) continue;
    const center = tok.x + tok.width / 2;
    if (cols.loteCenterX !== undefined && Math.abs(center - cols.loteCenterX) <= 35) {
      const upper = piece.toUpperCase();
      if (!LOTE_BLACKLIST.has(upper) && piece.length >= 2) {
        loteCol = piece.slice(0, FIELD_LIMITS.loteMax);
      }
    } else if (
      cols.validadeCenterX !== undefined &&
      Math.abs(center - cols.validadeCenterX) <= 35
    ) {
      const iso = parseDateToISO(piece);
      if (iso) valCol = iso;
    }
  }
  return { loteCol, valCol };
}

function tryParseDanfeMainLine(
  line: VisualLine,
  cols: ColumnRanges,
): ParsedMainLine | null {
  const text = line.text;
  if (!text || isTableStopLine(text)) return null;

  // Strategy 1: Standard DANFE structural pattern around CFOP + UN + QUANT
  // Valid Brazilian CFOPs start with 1,2,3,5,6,7 and never have 0 as 2nd digit (prevents matching years like 2025 or 1000).
  // Supports optional NCM (8 digits), CEST (7 digits), and CST/CSOSN (2-4 digits or 0/00).
  const cfopRegex = new RegExp(
    `^(.*?)\\s+(?:\\d{4}\\.?\\d{2}\\.?\\d{2}\\s+)?(?:\\d{2}\\.?\\d{3}\\.?\\d{2}\\s+)?(?:(?:\\d[\\/\\-])?\\d{2,4}\\s+)?([123567]\\.?[1-9]\\d{2})\\s+([A-Za-zÀ-ÿ0-9]{1,6})\\.?\\s+(${NUM_TOKEN_PATTERN})\\s+${NUM_TOKEN_PATTERN}(?:\\s+${NUM_TOKEN_PATTERN})?(.*)$`,
  );
  const cfopMatch = text.match(cfopRegex);

  if (cfopMatch) {
    const leftChunk = cfopMatch[1].trim();
    const rawUnit = cfopMatch[3].trim().toUpperCase();
    const rawQty = parsePtBrNumber(cfopMatch[4]);
    const rightTail = (cfopMatch[5] || '').trim();

    const { codigo, desc } = splitCodeAndDescription(leftChunk, line, cols);
    const { loteCol, valCol } = extractColumnTokens(line, cols);

    // Search Lote & Validade only in description + rightTail (never inside CFOP + UN + QTD)
    const searchableForBatch = `${desc} ${rightTail}`.trim();
    const lote = loteCol || extractLoteFromText(searchableForBatch);
    const dataValidade = valCol || extractValidadeFromText(searchableForBatch);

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
        const upper = piece.toUpperCase();
        if (!LOTE_BLACKLIST.has(upper) && piece.length >= 2) {
          loteCandidate = piece.slice(0, FIELD_LIMITS.loteMax);
        }
      } else if (
        cols.validadeCenterX !== undefined &&
        Math.abs(center - cols.validadeCenterX) <= 35
      ) {
        const iso = parseDateToISO(piece);
        if (iso) valCandidate = iso;
      }
    }

    const rawDesc = descParts.join(' ');
    const joinedDesc = cleanProductDescription(rawDesc);
    if (joinedDesc && (unitCandidate || qtyCandidate !== null)) {
      return {
        codigo: codeParts.join(' ').trim() || undefined,
        descricao: joinedDesc,
        unidade: (unitCandidate || 'UN').slice(0, FIELD_LIMITS.unidadeMax),
        saldoAtual: qtyCandidate,
        lote: loteCandidate || extractLoteFromText(rawDesc),
        dataValidade: valCandidate || extractValidadeFromText(rawDesc),
      };
    }
  }

  return null;
}

const METADATA_ONLY_LINE_REGEX =
  /^(?:n[º°o.]?\s*(?:do\s*)?lote|num(?:ero)?\.?\s*(?:do\s*)?lote|cod\.?\s*lote|lote|lt[:=.\-]|lot\.|val\b|validade|venc|fab\b|fabricac|dt\.?\s*(?:fab|val)|data\s*(?:de\s*)?(?:fab|val)|fci\b|rastro\b|inf\.?\s*adic|dados\s*adic|obs\.?:|observac|cprodanvisa|anvisa|reg\.?\s*(?:ms|mapa|anvisa)|ean\b|gtin\b|cest\b|ncm\b|pedido\b|o\.?c\.?\b|ordem\s*de\s*compra|qtd\.?\s*lote|qtde\.?\s*lote|[LFV]\s*[:=])/i;

function isContinuationDescriptionLine(line: VisualLine, cols: ColumnRanges): boolean {
  const norm = normalizeLabel(line.text);
  if (!norm || isTableStopLine(line.text)) return false;
  if (norm.startsWith('DADOS DOS PRODUTOS') || detectTableHeader(line)) return false;
  if (METADATA_ONLY_LINE_REGEX.test(line.text.trim())) {
    return false;
  }

  const firstTok = line.tokens[0];
  if (!firstTok) return false;
  return (
    firstTok.x >= cols.descricaoMinX - 8 &&
    firstTok.x <= cols.descricaoMaxX &&
    /[A-Za-zÀ-ÿ]{3,}/.test(line.text) &&
    line.tokens.every((t) => t.x <= cols.descricaoMaxX + 25)
  );
}

function isPreLineDescriptionPrefix(
  line: VisualLine,
  nextLine: VisualLine | undefined,
  cols: ColumnRanges,
): boolean {
  if (!nextLine || line.page !== nextLine.page) return false;
  const norm = normalizeLabel(line.text);
  if (!norm || isTableStopLine(line.text)) return false;
  if (METADATA_ONLY_LINE_REGEX.test(line.text.trim())) return false;
  if (!/[A-Za-zÀ-ÿ]{3,}/.test(line.text)) return false;

  const firstTok = line.tokens[0];
  if (!firstTok) return false;
  const hasCodeColToken = cols.codigoMaxX !== undefined && firstTok.x < cols.codigoMaxX;
  if (!hasCodeColToken) return false;

  // Must stay strictly left of tax/qty columns, and nextLine must parse as a main line without its own code
  if (!line.tokens.every((t) => t.x <= cols.descricaoMaxX + 20)) return false;
  const nextParsed = tryParseDanfeMainLine(nextLine, cols);
  return Boolean(nextParsed && !nextParsed.codigo);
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
    let headerCols = detectTableHeader(line);
    let consumedExtraHeaderLine = false;

    // Handle 2-line wrapped DANFE headers (e.g. "DESCRIÇÃO" on line i, "CFOP UN QUANT" on line i+1)
    if (!headerCols && i + 1 < allLines.length) {
      const nextLine = allLines[i + 1];
      if (
        nextLine.page === line.page &&
        line.y - nextLine.y > 0 &&
        line.y - nextLine.y <= 18
      ) {
        const combinedTokens = [...line.tokens, ...nextLine.tokens];
        const combinedText = `${line.text} ${nextLine.text}`;
        const twoLineCols = detectTableHeaderFromTokens(combinedTokens, combinedText);
        if (twoLineCols && !tryParseDanfeMainLine(nextLine, twoLineCols)) {
          headerCols = twoLineCols;
          consumedExtraHeaderLine = true;
        }
      }
    }

    if (headerCols) {
      flushCurrentProduct();
      activeCols = headerCols;
      lastCols = headerCols;
      if (consumedExtraHeaderLine) i += 1;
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

    // Handle 2-line product row where Line i has Código + Desc (part 1) and Line i+1 has Desc (part 2) + CFOP/UN/QTD
    if (
      !tryParseDanfeMainLine(line, activeCols) &&
      isPreLineDescriptionPrefix(line, allLines[i + 1], activeCols)
    ) {
      const nextLine = allLines[i + 1];
      const nextParsed = tryParseDanfeMainLine(nextLine, activeCols);
      if (nextParsed) {
        const prefixSplit = splitCodeAndDescription(line.text, line, activeCols);
        const mergedDesc = cleanProductDescription(
          `${prefixSplit.desc} ${nextParsed.descricao}`.trim(),
        );
        const prefixLote = extractLoteFromText(line.text);
        const prefixVal = extractValidadeFromText(line.text);
        flushCurrentProduct();
        currentProduct = {
          id: `nf_item_${products.length + 1}`,
          codigo: prefixSplit.codigo || nextParsed.codigo,
          descricao: mergedDesc || nextParsed.descricao,
          unidade: nextParsed.unidade,
          lote: nextParsed.lote || prefixLote,
          dataValidade: nextParsed.dataValidade || prefixVal,
          saldoAtual: nextParsed.saldoAtual,
          confidence: 'parcial',
        };
        i += 1;
        continue;
      }
    }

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
        if (
          extra &&
          currentProduct.descricao.length + extra.length + 1 <= FIELD_LIMITS.descricaoMax
        ) {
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
        /^(.{4,90}?)\s+(UN|UND|CX|KG|G|L|LT|ML|PCT|PC|FD|SC|FR|GL|BD|PT)\s+(\d+(?:[.,]\d+)?)\b(.*)$/i,
      );
      if (fallbackMatch) {
        const rawLeft = fallbackMatch[1]
          .replace(/\s+\d{4}\.?\d{2}\.?\d{2}(?:\s+\d{2}\.?\d{3}\.?\d{2})?(?:\s+(?:\d[\/\-])?\d{2,4})?(?:\s+[123567]\.?[1-9]\d{2})?$/, '')
          .trim();
        const desc = cleanProductDescription(rawLeft);
        const unit = fallbackMatch[2].toUpperCase();
        const qty = parsePtBrNumber(fallbackMatch[3]);
        const rightTail = (fallbackMatch[4] || '').trim();
        if (desc.length >= 3 && Number.isFinite(qty) && qty > 0) {
          const searchable = `${rawLeft} ${rightTail}`.trim();
          const lote = extractLoteFromText(searchable);
          const dataValidade = extractValidadeFromText(searchable);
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
