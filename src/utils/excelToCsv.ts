import { BarcodeCountItem, ImportProductRecord } from '../types';

export interface ExcelCsvConversionResult {
  csvText: string;
  sheetName: string;
  sheetCount: number;
  rowCount: number;
}

const escapeCsvCell = (val: string): string => {
  const s = (val ?? '').replace(/\r?\n/g, ' ');
  if (s.includes(',') || s.includes('"') || s.includes('\n') || s.includes('\r')) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
};

const colLettersToIndex = (letters: string): number => {
  let idx = 0;
  for (let i = 0; i < letters.length; i++) {
    idx = idx * 26 + (letters.charCodeAt(i) - 64);
  }
  return Math.max(0, idx - 1);
};

const formatCellLossless = (cell: any, XLSX: any): string => {
  if (!cell || cell.t === 'z' || cell.t === 'e') return '';

  if (cell.t === 'b') {
    return cell.v ? 'TRUE' : 'FALSE';
  }

  if (cell.t === 'd' && cell.v instanceof Date && !isNaN(cell.v.getTime())) {
    const dd = String(cell.v.getUTCDate()).padStart(2, '0');
    const mm = String(cell.v.getUTCMonth() + 1).padStart(2, '0');
    const yyyy = cell.v.getUTCFullYear();
    return `${dd}/${mm}/${yyyy}`;
  }

  if (cell.t === 'n' && typeof cell.v === 'number') {
    // Check Excel date format codes (skipping generic numeric/currency strings)
    const fmt = cell.z ? String(cell.z) : '';
    if (
      fmt &&
      fmt !== 'General' &&
      !fmt.includes('#') &&
      typeof XLSX?.SSF?.is_date === 'function' &&
      typeof XLSX?.SSF?.parse_date_code === 'function' &&
      XLSX.SSF.is_date(fmt)
    ) {
      const parsed = XLSX.SSF.parse_date_code(cell.v);
      if (parsed && parsed.y >= 1900 && parsed.m >= 1 && parsed.d >= 1) {
        return `${String(parsed.d).padStart(2, '0')}/${String(parsed.m).padStart(2, '0')}/${parsed.y}`;
      }
    }

    if (!isFinite(cell.v)) return '';

    // Preserve explicit zero-padded barcode/SKU number formats (e.g. "000000000000" -> "089686010015")
    const fmtClean = fmt.replace(/["'\\@_\s]/g, '').trim();
    if (Number.isInteger(cell.v) && cell.v >= 0 && /^0{5,20}$/.test(fmtClean)) {
      return String(cell.v).padStart(fmtClean.length, '0');
    }

    // Preserve formatted leading zeros from cell.w only if it represents the exact same integer
    if (typeof cell.w === 'string') {
      const wTrim = cell.w.trim();
      if (/^0+[0-9]+$/.test(wTrim) && Number(wTrim) === cell.v) {
        return wTrim;
      }
    }

    // Preserve full 13-digit EAN/barcode digits & exact prices/stocks instead of Excel narrow E+12 display text
    if (Math.abs(cell.v) < 1e20) {
      return Number.isInteger(cell.v) ? String(cell.v) : String(Number(cell.v.toPrecision(15)));
    }
    return String(cell.w ?? cell.v);
  }

  const text = cell.v !== undefined && cell.v !== null ? String(cell.v) : String(cell.w ?? '');
  return text.replace(/\r?\n/g, ' ').trim();
};

const HEADER_SCORE_TOKENS = [
  'item code',
  'item no',
  'sku',
  'plu',
  'barcode',
  'description',
  'item name',
  'nama barang',
  'inv on hand',
  'inventory',
  'stock',
  'stok',
  'qty',
  'harga jual',
  'unit price',
  'price',
  'harga',
  'category',
  'kategori',
  'department',
  'vendor',
  'blocked',
  'satuan',
];

const scoreSheetRows = (rows: string[][]): number => {
  if (rows.length === 0) return -1;
  let bestHeaderScore = 0;
  const checkRows = rows.slice(0, Math.min(20, rows.length));

  for (const row of checkRows) {
    let rowScore = 0;
    const joined = row.map((c) => c.toLowerCase().trim()).join(' | ');
    for (const token of HEADER_SCORE_TOKENS) {
      if (joined.includes(token)) rowScore += 10;
    }
    if (rowScore > bestHeaderScore) bestHeaderScore = rowScore;
  }

  return bestHeaderScore * 1000 + rows.length;
};

const extractSparseSheetRows = (ws: any, XLSX: any): string[][] => {
  if (!ws || typeof ws !== 'object') return [];

  const rowMap = new Map<number, Map<number, string>>();
  let maxColInSheet = 0;

  for (const key of Object.keys(ws)) {
    if (key.startsWith('!')) continue;
    const match = /^([A-Z]+)(\d+)$/.exec(key);
    if (!match) continue;

    const colIdx = colLettersToIndex(match[1]);
    const rowNum = parseInt(match[2], 10);
    const val = formatCellLossless(ws[key], XLSX);
    if (val === '') continue;

    let colMap = rowMap.get(rowNum);
    if (!colMap) {
      colMap = new Map<number, string>();
      rowMap.set(rowNum, colMap);
    }
    colMap.set(colIdx, val);
    if (colIdx > maxColInSheet) maxColInSheet = colIdx;
  }

  if (rowMap.size === 0) return [];

  const sortedRowNums = Array.from(rowMap.keys()).sort((a, b) => a - b);
  const clampedMaxCol = Math.min(maxColInSheet, 120);
  const matrix: string[][] = [];

  for (const rNum of sortedRowNums) {
    const colMap = rowMap.get(rNum)!;
    let lastNonEmptyCol = 0;
    colMap.forEach((_, cIdx) => {
      if (cIdx <= clampedMaxCol && cIdx > lastNonEmptyCol) {
        lastNonEmptyCol = cIdx;
      }
    });

    const rowArr = new Array<string>(lastNonEmptyCol + 1).fill('');
    colMap.forEach((v, cIdx) => {
      if (cIdx <= lastNonEmptyCol) rowArr[cIdx] = v;
    });
    if (rowArr.some((v) => v.length > 0)) {
      matrix.push(rowArr);
    }
  }

  return matrix;
};

// Automatically convert any Excel workbook (.xlsx, .xlsm, .xls BIFF/XML, .xlsb, .ods) to clean RFC-4180 CSV text
export const convertExcelBufferToCsv = async (
  buffer: ArrayBuffer
): Promise<ExcelCsvConversionResult | null> => {
  try {
    const mod: any = await import('xlsx');
    const XLSX = mod?.read ? mod : mod?.default;
    if (!XLSX?.read) return null;

    const workbook = XLSX.read(new Uint8Array(buffer), {
      type: 'array',
      cellNF: true,
      cellText: true,
      cellDates: false,
    });

    if (!workbook || !Array.isArray(workbook.SheetNames) || workbook.SheetNames.length === 0) {
      return null;
    }

    let bestSheetName = '';
    let bestRows: string[][] = [];
    let bestScore = -1;

    for (const sheetName of workbook.SheetNames) {
      const ws = workbook.Sheets[sheetName];
      const rows = extractSparseSheetRows(ws, XLSX);
      const score = scoreSheetRows(rows);
      if (score > bestScore) {
        bestScore = score;
        bestSheetName = sheetName;
        bestRows = rows;
      }
    }

    if (bestRows.length === 0) return null;

    const csvText = bestRows.map((row) => row.map(escapeCsvCell).join(',')).join('\n');
    return {
      csvText,
      sheetName: bestSheetName,
      sheetCount: workbook.SheetNames.length,
      rowCount: bestRows.length,
    };
  } catch {
    return null;
  }
};

// Convert parsed catalog records into standard Amanmart CSV format (SKU,Item Name,Barcode,Price,Category,Stock)
export const toStandardAmanmartCsv = (records: ImportProductRecord[]): string => {
  const header = 'SKU,Item Name,Barcode,Price,Category,Stock';
  const lines = records.map((r) =>
    [
      escapeCsvCell(r.sku || ''),
      escapeCsvCell(r.name || ''),
      escapeCsvCell(r.barcode || ''),
      String(Math.max(0, Math.round(r.price || 0))),
      escapeCsvCell(r.category || 'Grocery'),
      String(Math.max(0, Math.round(r.stock ?? 0))),
    ].join(',')
  );
  return '\uFEFF' + [header, ...lines].join('\r\n');
};

export const formatTodayDdMmYyyy = (date: Date = new Date()): string => {
  const dd = String(date.getDate()).padStart(2, '0');
  const mm = String(date.getMonth() + 1).padStart(2, '0');
  const yyyy = date.getFullYear();
  return `${dd}/${mm}/${yyyy}`;
};

const sanitizeExcelFileName = (raw: string): string => {
  const clean = (raw || 'BARANG_UNTUK_TBAT_KE_SIBS_GARUT')
    .replace(/[\\/:*?"<>|]+/g, ' ')
    .trim()
    .replace(/\s+/g, '_');
  return (clean || 'PERHITUNGAN_BARCODE').slice(0, 80);
};

// Build genuine .xlsx Excel workbook matching the 3-column template:
// Row 1: [DD/MM/YYYY] | [Report Title merged B1:C1]
// Row 2: NO BARCODE | NAMA BARANG | QTY/PC
// Row 3+: Exact string barcodes (@ format, preserving leading zeros), item names, integer QTY/PC
export const buildScanCountExcelWorkbookBuffer = async (
  items: BarcodeCountItem[],
  options?: {
    reportDate?: string;
    reportTitle?: string;
  }
): Promise<{ buffer: ArrayBuffer; fileName: string }> => {
  const mod: any = await import('xlsx');
  const XLSX = mod?.utils && mod?.write ? mod : mod?.default;
  if (!XLSX?.utils || !XLSX?.write) {
    throw new Error('Library Excel (XLSX) gagal dimuat.');
  }

  const reportDate = (options?.reportDate || '').trim() || formatTodayDdMmYyyy();
  const reportTitle =
    (options?.reportTitle || '').trim() || 'BARANG UNTUK TBAT KE SIBS GARUT';

  const aoa: any[][] = [
    [reportDate, reportTitle, ''],
    ['NO BARCODE', 'NAMA BARANG', 'QTY/PC'],
    ...items.map((item) => [
      String(item.barcode || item.sku || ''),
      String(item.name || ''),
      Math.max(0, Math.round(Number(item.countedQty) || 0)),
    ]),
  ];

  const ws = XLSX.utils.aoa_to_sheet(aoa);

  // Force Row 1 A1 & all NO BARCODE cells to explicit Text (@) so Excel never strips leading zeros or uses E+11
  ws['A1'] = { t: 's', v: reportDate, z: '@' };
  ws['B1'] = { t: 's', v: reportTitle };
  ws['C1'] = { t: 's', v: '' };

  for (let i = 0; i < items.length; i++) {
    const excelRow = i + 3; // Row 1 = title/date, Row 2 = column headers
    const bcRef = `A${excelRow}`;
    const nameRef = `B${excelRow}`;
    const qtyRef = `C${excelRow}`;
    const rawBc = String(items[i].barcode || items[i].sku || '');
    const rawName = String(items[i].name || '');
    const safeQty = Math.max(0, Math.round(Number(items[i].countedQty) || 0));

    ws[bcRef] = { t: 's', v: rawBc, z: '@' };
    ws[nameRef] = { t: 's', v: rawName };
    ws[qtyRef] = { t: 'n', v: safeQty, z: '0' };
  }

  ws['!merges'] = [{ s: { r: 0, c: 1 }, e: { r: 0, c: 2 } }];
  ws['!cols'] = [{ wch: 22 }, { wch: 52 }, { wch: 14 }];
  ws['!rows'] = [{ hpt: 24 }, { hpt: 22 }];
  ws['!views'] = [{ showGridLines: true }];

  const wb = XLSX.utils.book_new();
  XLSX.utils.book_append_sheet(wb, ws, 'TBAT SIBS');

  const written = XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  const arrayBuffer: ArrayBuffer =
    written instanceof ArrayBuffer
      ? written
      : written.buffer.slice(written.byteOffset, written.byteOffset + written.byteLength);

  const dateSlug = reportDate.replace(/\//g, '-');
  const fileName = `${sanitizeExcelFileName(reportTitle)}_${dateSlug}.xlsx`;

  return { buffer: arrayBuffer, fileName };
};
