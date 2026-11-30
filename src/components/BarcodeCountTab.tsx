import React, { useState, useEffect, useRef, useMemo, useCallback } from 'react';
import { BrowserMultiFormatReader } from '@zxing/library';
import {
  Barcode as BarcodeIcon,
  Camera,
  CheckCircle2,
  AlertCircle,
  ClipboardPaste,
  Download,
  Keyboard,
  Minus,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Trash2,
  Upload,
  Check,
  Database,
  PackageCheck,
} from 'lucide-react';
import { BarcodeCountItem, Product, StoreLocation, UserRole } from '../types';
import { audioService } from '../services/audioService';
import { storageService } from '../services/storageService';
import {
  buildScanCountExcelWorkbookBuffer,
  formatTodayDdMmYyyy,
} from '../utils/excelToCsv';

const SCAN_REPORT_TITLE_KEY = 'aman_label_scan_report_title_v1';

const escapeHtml = (val: string): string =>
  (val || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');

const sanitizeScanCode = (raw: string): string =>
  raw.replace(/[\u0000-\u001F\u007F\u200B-\u200D\uFEFF]/g, '').trim();

interface BarcodeCountTabProps {
  products: Product[];
  activeStore: StoreLocation;
  scanCounts: BarcodeCountItem[];
  userRole: UserRole;
  onIncrementBarcodeCount: (product: Product, scannedBarcode: string) => number;
  onSetItemQty: (id: string, qty: number) => void;
  onRemoveItem: (id: string) => void;
  onClearCounts: () => void;
  onOpenImport?: () => void;
  onAddToPrintBatch?: (product: Product, qty: number) => void;
  onApplyCountsToStock?: (items: BarcodeCountItem[]) => void;
}

export const BarcodeCountTab: React.FC<BarcodeCountTabProps> = ({
  products,
  activeStore,
  scanCounts,
  userRole,
  onIncrementBarcodeCount,
  onSetItemQty,
  onRemoveItem,
  onClearCounts,
  onOpenImport,
  onAddToPrintBatch,
  onApplyCountsToStock,
}) => {
  const [scannerMode, setScannerMode] = useState<'pda' | 'camera' | 'manual'>('pda');
  const [subView, setSubView] = useState<'counted' | 'master'>('counted');
  const [allowVirtualKeyboard, setAllowVirtualKeyboard] = useState<boolean>(false);
  const [autoSubmitNoEnter, setAutoSubmitNoEnter] = useState<boolean>(true);
  const [manualInput, setManualInput] = useState<string>('');
  const [tableSearch, setTableSearch] = useState<string>('');
  const [currentPage, setCurrentPage] = useState<number>(1);
  const PAGE_SIZE = 50;

  // Excel / A4 Form Template Header (Date + Editable Document Title matching user's TBAT sheet)
  const [reportDate, setReportDate] = useState<string>(() => formatTodayDdMmYyyy());
  const [reportTitle, setReportTitle] = useState<string>(() => {
    if (typeof window === 'undefined') return 'BARANG UNTUK TBAT KE SIBS GARUT';
    try {
      return (
        localStorage.getItem(SCAN_REPORT_TITLE_KEY) || 'BARANG UNTUK TBAT KE SIBS GARUT'
      );
    } catch {
      return 'BARANG UNTUK TBAT KE SIBS GARUT';
    }
  });
  const [isExportingExcel, setIsExportingExcel] = useState<boolean>(false);

  const [lastSignalInfo, setLastSignalInfo] = useState<string>('Siap menerima scan barcode...');
  const [clipboardError, setClipboardError] = useState<string | null>(null);
  const [scanFeedback, setScanFeedback] = useState<{
    type: 'success' | 'error' | 'info';
    barcode: string;
    name?: string;
    newQty?: number;
    time: string;
    message?: string;
  } | null>(null);

  // Camera state
  const [cameraError, setCameraError] = useState<string | null>(null);
  const [continuousCamera, setContinuousCamera] = useState<boolean>(true);

  const pdaInputRef = useRef<HTMLInputElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const codeReaderRef = useRef<BrowserMultiFormatReader | null>(null);
  const scanActiveRef = useRef<boolean>(false);
  const autoSubmitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const globalBurstTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const lastScanRef = useRef<{ code: string; time: number; source: string }>({
    code: '',
    time: 0,
    source: '',
  });
  const handleBarcodeScannedRef = useRef<(raw: string, source: string) => void>(() => {});
  const submitPdaBufferRef = useRef<(raw: string, source: string) => void>(() => {});

  // Build O(1) barcode/SKU lookup index over the entire imported master catalog (10,133+ items)
  const productLookupIndex = useMemo(() => {
    const byBarcode = new Map<string, Product>();
    const bySku = new Map<string, Product>();
    const byStrippedBc = new Map<string, Product>();
    const byStrippedSku = new Map<string, Product>();

    for (const p of products) {
      if (!p) continue;
      if (p.barcode) {
        const bc = p.barcode.trim().toLowerCase();
        if (bc) {
          if (!byBarcode.has(bc)) byBarcode.set(bc, p);
          if (/^\d{6,}$/.test(bc)) {
            const stripped = bc.replace(/^0+/, '');
            if (stripped.length >= 6 && !byStrippedBc.has(stripped)) {
              byStrippedBc.set(stripped, p);
            }
          }
        }
      }
      if (p.sku) {
        const sk = p.sku.trim().toLowerCase();
        if (sk) {
          if (!bySku.has(sk)) bySku.set(sk, p);
          if (/^\d{6,}$/.test(sk)) {
            const stripped = sk.replace(/^0+/, '');
            if (stripped.length >= 6 && !byStrippedSku.has(stripped)) {
              byStrippedSku.set(stripped, p);
            }
          }
        }
      }
    }

    return { byBarcode, bySku, byStrippedBc, byStrippedSku };
  }, [products]);

  const identifyProductByCode = useCallback(
    (rawCode: string): Product | undefined => {
      const clean = sanitizeScanCode(rawCode).toLowerCase();
      if (!clean) return undefined;

      const candidates = new Set<string>([clean]);
      const gs1Match = clean.match(/(?:\(01\)|^01)(\d{14})/);
      if (gs1Match) {
        const gtin14 = gs1Match[1];
        candidates.add(gtin14);
        candidates.add(gtin14.replace(/^0+/, ''));
        if (gtin14.startsWith('0')) {
          candidates.add(gtin14.slice(1));
        }
      }

      for (const c of candidates) {
        const hit = productLookupIndex.byBarcode.get(c);
        if (hit) return hit;
      }
      for (const c of candidates) {
        const hit = productLookupIndex.bySku.get(c);
        if (hit) return hit;
      }
      for (const c of candidates) {
        if (/^\d{6,}$/.test(c)) {
          const stripped = c.replace(/^0+/, '');
          if (stripped.length >= 6) {
            const bcHit = productLookupIndex.byStrippedBc.get(stripped);
            if (bcHit) return bcHit;
            const skuHit = productLookupIndex.byStrippedSku.get(stripped);
            if (skuHit) return skuHit;
          }
        }
      }

      return storageService.findProductByBarcode(rawCode);
    },
    [productLookupIndex]
  );

  const countByProductId = useMemo(() => {
    const map = new Map<string, BarcodeCountItem>();
    for (const item of scanCounts) {
      if (item.productId) map.set(item.productId, item);
    }
    return map;
  }, [scanCounts]);

  const totalCountedQty = useMemo(
    () => scanCounts.reduce((sum, item) => sum + (item.countedQty || 0), 0),
    [scanCounts]
  );

  const focusPdaInput = useCallback(() => {
    if (scannerMode !== 'pda') return;
    requestAnimationFrame(() => {
      const el = pdaInputRef.current;
      if (el && document.activeElement !== el) {
        el.focus({ preventScroll: true });
      }
    });
  }, [scannerMode]);

  const handleBarcodeScanned = useCallback(
    (rawCode: string, source: string = 'PDA Scan') => {
      const code = sanitizeScanCode(rawCode);
      if (!code) return;

      const now = Date.now();
      const isCamera = source === 'Camera';
      const debounceWindowMs = isCamera ? 1200 : 80;
      if (
        code === lastScanRef.current.code &&
        now - lastScanRef.current.time < debounceWindowMs &&
        (isCamera || source === lastScanRef.current.source)
      ) {
        return;
      }
      lastScanRef.current = { code, time: now, source };

      const timeStr = new Date().toLocaleTimeString();
      const matched = identifyProductByCode(code);

      if (matched) {
        const nextQty = onIncrementBarcodeCount(matched, code);
        audioService.playScanBeep();
        setLastSignalInfo(`✅ ${matched.name} → Qty: ${nextQty} (${timeStr})`);
        setScanFeedback({
          type: 'success',
          barcode: matched.barcode || code,
          name: matched.name,
          newQty: nextQty,
          time: timeStr,
        });
      } else {
        audioService.playErrorTone();
        setLastSignalInfo(`⚠️ Barcode "${code}" tidak ditemukan di master import (${timeStr})`);
        setScanFeedback({
          type: 'error',
          barcode: code,
          time: timeStr,
          message:
            products.length === 0
              ? 'Katalog master masih kosong. Silakan Import file Excel terlebih dahulu.'
              : `Barcode "${code}" tidak ditemukan di ${products.length.toLocaleString('id-ID')} item master Excel.`,
        });
      }
    },
    [identifyProductByCode, onIncrementBarcodeCount, products.length]
  );

  handleBarcodeScannedRef.current = handleBarcodeScanned;

  const submitPdaBuffer = useCallback(
    (rawValue: string, source: string) => {
      if (autoSubmitTimerRef.current) {
        clearTimeout(autoSubmitTimerRef.current);
        autoSubmitTimerRef.current = null;
      }
      const clean = sanitizeScanCode(rawValue);
      if (pdaInputRef.current) {
        pdaInputRef.current.value = '';
      }
      if (clean.length >= 2) {
        handleBarcodeScannedRef.current(clean, source);
      }
      focusPdaInput();
    },
    [focusPdaInput]
  );

  submitPdaBufferRef.current = submitPdaBuffer;

  const handlePdaInputChange = (rawValue: string) => {
    setClipboardError(null);
    if (/[\r\n\t]/.test(rawValue)) {
      submitPdaBuffer(rawValue, 'PDA Scan (Terminator)');
      return;
    }

    const clean = sanitizeScanCode(rawValue);
    if (clean.length > 0) {
      setLastSignalInfo(`Membaca scan(${clean.length}): "${clean}"`);
    }

    if (autoSubmitTimerRef.current) {
      clearTimeout(autoSubmitTimerRef.current);
      autoSubmitTimerRef.current = null;
    }

    if (autoSubmitNoEnter && clean.length >= 4) {
      autoSubmitTimerRef.current = setTimeout(() => {
        const liveVal = pdaInputRef.current?.value || clean;
        submitPdaBuffer(liveVal, 'PDA Auto-Capture');
      }, 160);
    }
  };

  // Capture Android WebKit/Chromium 'textInput' events for OEM ScanWedge IME commits
  useEffect(() => {
    const inputEl = pdaInputRef.current;
    if (scannerMode !== 'pda' || !inputEl) return;

    const handleNativeTextInput = (ev: Event) => {
      const data = (ev as unknown as { data?: string }).data;
      if (!data) return;
      if (/[\r\n\t]/.test(data)) {
        setTimeout(() => {
          const val = pdaInputRef.current?.value || data;
          submitPdaBufferRef.current(val, 'PDA TextInput+Enter');
        }, 0);
      } else {
        setLastSignalInfo(`TextInput(${data.length}): "${sanitizeScanCode(data)}"`);
      }
    };

    inputEl.addEventListener('textInput', handleNativeTextInput);
    return () => {
      inputEl.removeEventListener('textInput', handleNativeTextInput);
    };
  }, [scannerMode]);

  // Global USB / PDA key-burst capture listener while PDA mode is active (ignores other inputs cleanly)
  useEffect(() => {
    if (scannerMode !== 'pda') return;

    let buffer = '';
    let lastKeyTime = Date.now();

    const mapFallbackKeyChar = (e: KeyboardEvent): string => {
      if (e.key && e.key.length === 1) return e.key;
      const kc = e.keyCode || e.which;
      if (kc >= 48 && kc <= 57) return String.fromCharCode(kc);
      if (kc >= 96 && kc <= 105) return String.fromCharCode(kc - 48);
      if (kc >= 65 && kc <= 90) return String.fromCharCode(kc);
      if (kc === 189 || kc === 109) return '-';
      return '';
    };

    const flushGlobal = (source: string) => {
      if (globalBurstTimerRef.current) {
        clearTimeout(globalBurstTimerRef.current);
        globalBurstTimerRef.current = null;
      }
      const code = sanitizeScanCode(buffer);
      buffer = '';
      if (code.length >= 3) {
        handleBarcodeScannedRef.current(code, source);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target === pdaInputRef.current ||
          target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT')
      ) {
        return;
      }

      const now = Date.now();
      const diff = now - lastKeyTime;
      lastKeyTime = now;
      const kc = e.keyCode || e.which;

      if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'NumpadEnter' || kc === 13 || kc === 66) {
        if (buffer.length >= 3) {
          e.preventDefault();
          e.stopPropagation();
          flushGlobal(`Global Key (${e.key || kc})`);
        } else {
          buffer = '';
        }
        return;
      }

      const ch = mapFallbackKeyChar(e);
      if (!ch) {
        if ((e.key === 'Unidentified' || kc === 229) && pdaInputRef.current) {
          pdaInputRef.current.focus({ preventScroll: true });
        }
        return;
      }

      if (diff > 200 && buffer.length > 0) {
        buffer = '';
      }
      buffer += ch;
      if (globalBurstTimerRef.current) {
        clearTimeout(globalBurstTimerRef.current);
      }
      globalBurstTimerRef.current = setTimeout(() => {
        if (buffer.length >= 4) {
          flushGlobal('Global Auto-Capture');
        }
      }, 180);
    };

    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('keydown', handleKeyDown, true);
      if (globalBurstTimerRef.current) {
        clearTimeout(globalBurstTimerRef.current);
        globalBurstTimerRef.current = null;
      }
    };
  }, [scannerMode]);

  // Camera ZXing support inside Count tab
  const stopCamera = useCallback(() => {
    if (codeReaderRef.current) {
      try {
        codeReaderRef.current.reset();
      } catch {}
      codeReaderRef.current = null;
    }
    scanActiveRef.current = false;
  }, []);

  const startCamera = useCallback(async () => {
    setCameraError(null);
    scanActiveRef.current = true;
    try {
      const codeReader = new BrowserMultiFormatReader();
      codeReaderRef.current = codeReader;
      const devices = await codeReader.listVideoInputDevices();
      if (devices.length === 0) {
        setCameraError('Tidak ada kamera terdeteksi di perangkat ini.');
        scanActiveRef.current = false;
        return;
      }
      const backCamera =
        devices.find((d) => /back|rear|environment/i.test(d.label)) || devices[0];

      if (videoRef.current && scanActiveRef.current) {
        codeReader.decodeFromVideoDevice(backCamera.deviceId, videoRef.current, (result) => {
          if (result && scanActiveRef.current) {
            handleBarcodeScannedRef.current(result.getText(), 'Camera');
            if (!continuousCamera) {
              stopCamera();
              setScannerMode('pda');
            }
          }
        });
      }
    } catch (err: any) {
      setCameraError(err?.message || 'Akses kamera tidak tersedia.');
      scanActiveRef.current = false;
    }
  }, [continuousCamera, stopCamera]);

  useEffect(() => {
    if (scannerMode !== 'camera') {
      stopCamera();
      return;
    }
    startCamera();
    return () => {
      stopCamera();
    };
  }, [scannerMode, startCamera, stopCamera]);

  useEffect(() => {
    return () => {
      if (autoSubmitTimerRef.current) clearTimeout(autoSubmitTimerRef.current);
      if (globalBurstTimerRef.current) clearTimeout(globalBurstTimerRef.current);
      stopCamera();
    };
  }, [stopCamera]);

  const handlePasteClipboard = async () => {
    setClipboardError(null);
    try {
      if (!navigator.clipboard?.readText) {
        setClipboardError('Browser tidak mendukung baca clipboard langsung. Tempel manual di kotak scan.');
        return;
      }
      const text = await navigator.clipboard.readText();
      const clean = sanitizeScanCode(text || '');
      if (!clean) {
        setClipboardError('Clipboard kosong.');
        return;
      }
      submitPdaBuffer(clean, 'Clipboard');
    } catch {
      setClipboardError('Izin akses clipboard ditolak browser.');
    }
  };

  // Filtered counted items vs master imported items
  const filteredCounts = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return scanCounts;
    const strippedQ = /^\d{6,}$/.test(q) ? q.replace(/^0+/, '') : '';
    return scanCounts.filter(
      (item) =>
        item.name.toLowerCase().includes(q) ||
        item.barcode.toLowerCase().includes(q) ||
        item.sku.toLowerCase().includes(q) ||
        (strippedQ.length >= 6 && item.barcode.replace(/^0+/, '').toLowerCase() === strippedQ)
    );
  }, [scanCounts, tableSearch]);

  const filteredMaster = useMemo(() => {
    const q = tableSearch.trim().toLowerCase();
    if (!q) return products;
    const strippedQ = /^\d{6,}$/.test(q) ? q.replace(/^0+/, '') : '';
    return products.filter(
      (p) =>
        p.name.toLowerCase().includes(q) ||
        p.barcode.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        (strippedQ.length >= 6 && p.barcode.replace(/^0+/, '').toLowerCase() === strippedQ)
    );
  }, [products, tableSearch]);

  const activeListLength = subView === 'counted' ? filteredCounts.length : filteredMaster.length;
  const totalPages = Math.max(1, Math.ceil(activeListLength / PAGE_SIZE));
  const safePage = Math.min(currentPage, totalPages);

  const paginatedCounts = useMemo(
    () => filteredCounts.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredCounts, safePage]
  );

  const paginatedMaster = useMemo(
    () => filteredMaster.slice((safePage - 1) * PAGE_SIZE, safePage * PAGE_SIZE),
    [filteredMaster, safePage]
  );

  // Export scan count results to genuine Excel (.xlsx) matching exact 3-column TBAT template:
  // Row 1: Date | Report Title (B1:C1 merged)
  // Row 2: NO BARCODE | NAMA BARANG | QTY/PC
  const handleExportExcel = async () => {
    if (scanCounts.length === 0 || isExportingExcel) return;
    setIsExportingExcel(true);
    try {
      const { buffer, fileName } = await buildScanCountExcelWorkbookBuffer(scanCounts, {
        reportDate,
        reportTitle,
      });
      const blob = new Blob([buffer], {
        type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = fileName;
      document.body.appendChild(link);
      link.click();
      document.body.removeChild(link);
      setTimeout(() => URL.revokeObjectURL(url), 1500);
      audioService.playPrintCompleteChime();
    } catch (err: any) {
      setScanFeedback({
        type: 'error',
        barcode: '-',
        time: new Date().toLocaleTimeString(),
        message: `Gagal membuat file Excel (.xlsx): ${err?.message || 'Coba muat ulang halaman.'}`,
      });
      audioService.playErrorTone();
    } finally {
      setIsExportingExcel(false);
    }
  };

  // Print clean A4 bordered sheet matching the physical form layout
  const handlePrintSheetForm = () => {
    if (scanCounts.length === 0) return;
    try {
      const existingFrame = document.getElementById('scan-count-print-frame');
      if (existingFrame) existingFrame.remove();

      const iframe = document.createElement('iframe');
      iframe.id = 'scan-count-print-frame';
      iframe.style.position = 'fixed';
      iframe.style.top = '-10000px';
      iframe.style.left = '-10000px';
      iframe.style.width = '0px';
      iframe.style.height = '0px';
      iframe.style.border = 'none';
      document.body.appendChild(iframe);

      const doc = iframe.contentWindow?.document;
      if (!doc) {
        window.print();
        return;
      }

      const safeDate = escapeHtml(reportDate.trim() || formatTodayDdMmYyyy());
      const safeTitle = escapeHtml(
        reportTitle.trim() || 'BARANG UNTUK TBAT KE SIBS GARUT'
      );

      const dataRowsHtml = scanCounts
        .map(
          (item) => `
          <tr>
            <td class="col-barcode">${escapeHtml(item.barcode || item.sku)}</td>
            <td class="col-name">${escapeHtml(item.name)}</td>
            <td class="col-qty">${Math.max(0, Math.round(item.countedQty || 0))}</td>
          </tr>`
        )
        .join('');

      const minBlankRows = Math.max(0, 26 - scanCounts.length);
      const blankRowsHtml = Array.from({ length: minBlankRows })
        .map(
          () => `
          <tr>
            <td class="col-barcode">&nbsp;</td>
            <td class="col-name">&nbsp;</td>
            <td class="col-qty">&nbsp;</td>
          </tr>`
        )
        .join('');

      doc.open();
      doc.write(`
        <!DOCTYPE html>
        <html>
          <head>
            <meta charset="utf-8" />
            <title>${safeTitle}</title>
            <style>
              @page { size: A4 portrait; margin: 10mm; }
              body { font-family: Arial, Calibri, sans-serif; color: #111827; margin: 0; padding: 0; }
              .sheet-top {
                display: flex;
                align-items: center;
                justify-content: space-between;
                font-size: 13px;
                margin-bottom: 6px;
                padding: 2px 2px;
              }
              .sheet-date { font-weight: 600; min-width: 110px; }
              .sheet-title {
                flex: 1;
                text-align: center;
                font-size: 15px;
                font-weight: 700;
                letter-spacing: 0.3px;
              }
              .sheet-spacer { min-width: 90px; }
              table {
                width: 100%;
                border-collapse: collapse;
                table-layout: fixed;
              }
              th, td {
                border: 1px solid #374151;
                padding: 4px 8px;
                font-size: 12px;
                line-height: 1.35;
              }
              th {
                background-color: #f3f4f6;
                text-align: center;
                font-weight: 700;
                font-size: 12px;
                padding: 6px 8px;
              }
              .col-barcode { width: 25%; font-family: Consolas, monospace; word-break: break-all; }
              .col-name { width: 59%; }
              .col-qty { width: 16%; text-align: center; font-weight: 700; }
            </style>
          </head>
          <body>
            <div class="sheet-top">
              <div class="sheet-date">${safeDate}</div>
              <div class="sheet-title">${safeTitle}</div>
              <div class="sheet-spacer"></div>
            </div>
            <table>
              <thead>
                <tr>
                  <th class="col-barcode">NO BARCODE</th>
                  <th class="col-name">NAMA BARANG</th>
                  <th class="col-qty">QTY/PC</th>
                </tr>
              </thead>
              <tbody>
                ${dataRowsHtml}
                ${blankRowsHtml}
              </tbody>
            </table>
          </body>
        </html>
      `);
      doc.close();

      setTimeout(() => {
        iframe.contentWindow?.focus();
        iframe.contentWindow?.print();
      }, 250);
    } catch {
      window.print();
    }
  };

  const handleConfirmApplyToStock = () => {
    if (!onApplyCountsToStock || scanCounts.length === 0) return;
    if (
      window.confirm(
        `Terapkan Qty hasil scan dari ${scanCounts.length} item (Total ${totalCountedQty} Qty) menjadi stok aktif cabang ${activeStore.name} (${activeStore.code})?`
      )
    ) {
      onApplyCountsToStock(scanCounts);
      audioService.playPrintCompleteChime();
      setScanFeedback({
        type: 'info',
        barcode: '-',
        time: new Date().toLocaleTimeString(),
        message: `Berhasil memperbarui stok ${scanCounts.length} item ke cabang ${activeStore.code}!`,
      });
    }
  };

  const handleConfirmReset = () => {
    if (scanCounts.length === 0) return;
    if (
      window.confirm(
        `Hapus seluruh data perhitungan scan (${scanCounts.length} item • ${totalCountedQty} Qty)?`
      )
    ) {
      onClearCounts();
      setScanFeedback(null);
      setCurrentPage(1);
    }
  };

  return (
    <div className="space-y-4">
      {/* Top Stats & Integration Banner */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Item Unik Terscan
            </div>
            <div className="text-2xl font-black text-slate-900 mt-0.5">
              {scanCounts.length.toLocaleString('id-ID')}{' '}
              <span className="text-xs font-semibold text-slate-500">Item</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-100 text-emerald-700 flex items-center justify-center">
            <BarcodeIcon className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-emerald-200 p-4 shadow-xs flex items-center justify-between">
          <div>
            <div className="text-[11px] font-bold uppercase tracking-wider text-emerald-700">
              Total Akumulasi Qty
            </div>
            <div className="text-2xl font-black text-emerald-700 mt-0.5">
              {totalCountedQty.toLocaleString('id-ID')}{' '}
              <span className="text-xs font-semibold text-emerald-600">Qty</span>
            </div>
          </div>
          <div className="w-10 h-10 rounded-xl bg-emerald-600 text-white flex items-center justify-center shadow-xs">
            <PackageCheck className="w-5 h-5" />
          </div>
        </div>

        <div className="bg-white rounded-2xl border border-slate-200 p-4 shadow-xs flex items-center justify-between gap-2">
          <div className="min-w-0">
            <div className="text-[11px] font-bold uppercase tracking-wider text-slate-400">
              Master Excel Terintegrasi
            </div>
            <div className="text-lg font-black text-slate-900 mt-0.5 truncate">
              {products.length.toLocaleString('id-ID')}{' '}
              <span className="text-xs font-semibold text-slate-500">Item Aktif</span>
            </div>
          </div>
          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              className="px-3 py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-300 rounded-xl text-xs font-bold flex items-center gap-1.5 shrink-0 transition"
              title="Import / Update Master Item Excel"
            >
              <Upload className="w-3.5 h-3.5 text-emerald-600" />
              <span>Import Excel</span>
            </button>
          )}
        </div>
      </div>

      {/* Empty Master Warning */}
      {products.length === 0 && (
        <div className="p-4 rounded-2xl bg-amber-50 border border-amber-300 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-start gap-2.5 text-xs text-amber-900">
            <AlertCircle className="w-5 h-5 text-amber-600 shrink-0 mt-0.5" />
            <div>
              <span className="font-bold block">Belum Ada Master Item List dari Import Excel</span>
              <span>
                Import file Excel master terlebih dahulu agar setiap barcode yang discan otomatis teridentifikasi Nama Item dan Qty-nya.
              </span>
            </div>
          </div>
          {onOpenImport && (
            <button
              type="button"
              onClick={onOpenImport}
              className="px-3.5 py-2 bg-amber-600 hover:bg-amber-700 text-white rounded-xl text-xs font-bold shrink-0"
            >
              Import Item Excel Sekarang
            </button>
          )}
        </div>
      )}

      {/* Scanner Input Card (PDA DT338b + USB + Camera + Manual) */}
      <div className="bg-white rounded-2xl border-2 border-emerald-500/80 shadow-xs overflow-hidden">
        <div className="px-4 py-2.5 bg-emerald-950 text-white flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-bold">
            <span className="w-2 h-2 rounded-full bg-[#62cb32] animate-ping shrink-0" />
            <span>Scan Barcode untuk Tambah Qty Otomatis (+1 per Scan)</span>
          </div>

          <div className="flex items-center gap-1 bg-emerald-900/80 p-1 rounded-xl text-[11px] font-bold">
            <button
              type="button"
              onClick={() => setScannerMode('pda')}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                scannerMode === 'pda'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-emerald-200 hover:text-white'
              }`}
            >
              <Keyboard className="w-3.5 h-3.5" />
              <span>PDA / USB</span>
            </button>
            <button
              type="button"
              onClick={() => setScannerMode('camera')}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                scannerMode === 'camera'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-emerald-200 hover:text-white'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span>Kamera</span>
            </button>
            <button
              type="button"
              onClick={() => setScannerMode('manual')}
              className={`px-2.5 py-1 rounded-lg flex items-center gap-1 transition ${
                scannerMode === 'manual'
                  ? 'bg-emerald-500 text-slate-950'
                  : 'text-emerald-200 hover:text-white'
              }`}
            >
              <BarcodeIcon className="w-3.5 h-3.5" />
              <span>Manual</span>
            </button>
          </div>
        </div>

        <div className="p-3.5 sm:p-4 space-y-3">
          {scannerMode === 'pda' && (
            <div onClick={focusPdaInput} className="space-y-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-[11px] font-bold text-emerald-700 uppercase tracking-wider">
                  Kotak Tangkap Laser PDA DT338b / USB Scanner
                </span>
                <button
                  type="button"
                  onMouseDown={(e) => e.preventDefault()}
                  onClick={(e) => {
                    e.stopPropagation();
                    setAllowVirtualKeyboard((prev) => !prev);
                    focusPdaInput();
                  }}
                  className="text-[11px] font-semibold text-blue-600 hover:text-blue-800 underline"
                >
                  {allowVirtualKeyboard
                    ? 'Mode Keyboard: Teks/IME (Sembunyikan)'
                    : 'Mode PDA: None (Aktifkan Teks/IME)'}
                </button>
              </div>

              <form
                onSubmit={(e) => {
                  e.preventDefault();
                  submitPdaBuffer(pdaInputRef.current?.value || '', 'PDA Submit');
                }}
                className="flex flex-col sm:flex-row gap-2"
              >
                <input
                  ref={pdaInputRef}
                  type="text"
                  defaultValue=""
                  inputMode={allowVirtualKeyboard ? 'text' : 'none'}
                  enterKeyHint="search"
                  autoComplete="off"
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  placeholder="Arahkan laser PDA / scan barcode di sini (Qty otomatis +1)..."
                  onInput={(e) => handlePdaInputChange((e.target as HTMLInputElement).value)}
                  onCompositionEnd={(e) => {
                    const val = (e.currentTarget as HTMLInputElement).value;
                    if (val) handlePdaInputChange(val);
                  }}
                  onPaste={(e) => {
                    const pasted = e.clipboardData?.getData('text') || '';
                    if (pasted) {
                      e.preventDefault();
                      submitPdaBuffer(pasted, 'PDA Paste');
                    }
                  }}
                  onKeyDown={(e) => {
                    const kc = e.keyCode || e.which;
                    if (e.key === 'Enter' || e.key === 'Tab' || e.key === 'NumpadEnter' || kc === 13 || kc === 66) {
                      e.preventDefault();
                      submitPdaBuffer(e.currentTarget.value, `PDA Key (${e.key || kc})`);
                    }
                  }}
                  onBlur={() => {
                    setTimeout(() => {
                      if (scannerMode !== 'pda') return;
                      const active = document.activeElement as HTMLElement | null;
                      if (!active || active === document.body) {
                        focusPdaInput();
                      }
                    }, 80);
                  }}
                  className="flex-1 px-3 py-2.5 bg-emerald-50/50 border border-emerald-300 rounded-xl text-sm font-mono text-slate-900 focus:ring-2 focus:ring-emerald-500 focus:bg-white focus:outline-none"
                />
                <div className="flex gap-2">
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      focusPdaInput();
                    }}
                    className="flex-1 sm:flex-initial flex items-center justify-center gap-1 px-3 py-2 bg-slate-100 hover:bg-slate-200 border border-slate-300 text-slate-700 text-xs font-semibold rounded-xl transition"
                  >
                    <RotateCcw className="w-3.5 h-3.5" />
                    <span>Fokus</span>
                  </button>
                  <button
                    type="button"
                    onMouseDown={(e) => e.preventDefault()}
                    onClick={(e) => {
                      e.stopPropagation();
                      handlePasteClipboard();
                    }}
                    className="flex-1 sm:flex-initial flex items-center justify-center gap-1 px-3 py-2 bg-blue-50 hover:bg-blue-100 border border-blue-200 text-blue-700 text-xs font-semibold rounded-xl transition"
                  >
                    <ClipboardPaste className="w-3.5 h-3.5" />
                    <span>Tempel</span>
                  </button>
                </div>
              </form>

              <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-slate-500">
                <label className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={autoSubmitNoEnter}
                    onChange={(e) => setAutoSubmitNoEnter(e.target.checked)}
                    className="w-3.5 h-3.5 rounded text-emerald-600 focus:ring-emerald-500"
                  />
                  <span>Auto-scan tanpa tombol Enter</span>
                </label>
                <span className="font-mono text-[10px] truncate max-w-full">{lastSignalInfo}</span>
              </div>

              {clipboardError && (
                <p className="text-xs text-amber-800 bg-amber-50 border border-amber-200 rounded-lg px-2.5 py-1.5">
                  {clipboardError}
                </p>
              )}
            </div>
          )}

          {scannerMode === 'camera' && (
            <div className="space-y-2.5">
              <div className="relative rounded-xl overflow-hidden bg-black aspect-video max-h-56 flex items-center justify-center border border-slate-700">
                <video ref={videoRef} className="w-full h-full object-cover" playsInline autoPlay muted />
                <div className="absolute inset-0 flex items-center justify-center pointer-events-none">
                  <div className="w-56 h-28 border-2 border-dashed border-red-500 rounded-lg relative">
                    <div className="absolute top-1/2 left-0 right-0 h-0.5 bg-red-500/80 animate-pulse" />
                  </div>
                </div>
                {cameraError && (
                  <div className="absolute inset-0 bg-slate-900/90 flex flex-col items-center justify-center p-4 text-center text-white text-xs space-y-2">
                    <AlertCircle className="w-6 h-6 text-amber-400" />
                    <p>{cameraError}</p>
                    <button
                      type="button"
                      onClick={() => startCamera()}
                      className="px-3 py-1.5 bg-emerald-600 rounded-lg font-bold"
                    >
                      Coba Kamera Lagi
                    </button>
                  </div>
                )}
              </div>
              <label className="inline-flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer">
                <input
                  type="checkbox"
                  checked={continuousCamera}
                  onChange={(e) => setContinuousCamera(e.target.checked)}
                  className="w-3.5 h-3.5 rounded text-emerald-600"
                />
                <span>Scan Berulang (Jeda 1,2 detik per frame kamera agar tidak dobel)</span>
              </label>
            </div>
          )}

          {scannerMode === 'manual' && (
            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (manualInput.trim()) {
                  handleBarcodeScanned(manualInput, 'Manual Input');
                  setManualInput('');
                }
              }}
              className="flex flex-col sm:flex-row gap-2"
            >
              <input
                type="text"
                value={manualInput}
                onChange={(e) => setManualInput(e.target.value)}
                placeholder="Ketik / paste Barcode atau SKU lalu tekan Enter (+1 Qty)..."
                className="flex-1 px-3 py-2.5 bg-slate-50 border border-slate-300 rounded-xl text-sm font-mono focus:ring-2 focus:ring-emerald-500 focus:bg-white focus:outline-none"
              />
              <button
                type="submit"
                className="px-4 py-2.5 bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-bold rounded-xl transition flex items-center justify-center gap-1.5 shrink-0"
              >
                <Plus className="w-4 h-4" />
                <span>Tambah Hitung (+1)</span>
              </button>
            </form>
          )}

          {/* Live Feedback Pill */}
          {scanFeedback && (
            <div
              className={`rounded-xl px-3.5 py-2.5 border flex flex-wrap items-center justify-between gap-2 text-xs ${
                scanFeedback.type === 'success'
                  ? 'bg-emerald-50 border-emerald-200 text-emerald-950'
                  : scanFeedback.type === 'info'
                    ? 'bg-blue-50 border-blue-200 text-blue-950'
                    : 'bg-red-50 border-red-200 text-red-900'
              }`}
            >
              <div className="flex items-center gap-2 min-w-0">
                {scanFeedback.type === 'success' ? (
                  <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
                ) : scanFeedback.type === 'info' ? (
                  <Check className="w-4 h-4 text-blue-600 shrink-0" />
                ) : (
                  <AlertCircle className="w-4 h-4 text-red-600 shrink-0" />
                )}
                <div className="min-w-0">
                  {scanFeedback.type === 'success' ? (
                    <div className="flex flex-wrap items-center gap-1.5">
                      <span className="font-bold truncate">{scanFeedback.name}</span>
                      <span className="font-mono text-[11px] bg-white px-1.5 py-0.5 rounded border border-emerald-200">
                        {scanFeedback.barcode}
                      </span>
                    </div>
                  ) : (
                    <span className="font-semibold">{scanFeedback.message}</span>
                  )}
                </div>
              </div>
              {scanFeedback.type === 'success' && scanFeedback.newQty !== undefined && (
                <span className="px-2.5 py-0.5 rounded-full bg-emerald-600 text-white font-black text-xs shrink-0">
                  Qty: {scanFeedback.newQty}
                </span>
              )}
            </div>
          )}
        </div>
      </div>

      {/* Controls Bar: Sub-view Switcher + Search + Export / Sync / Reset */}
      <div className="bg-white p-3.5 sm:p-4 rounded-2xl border border-slate-200 shadow-xs flex flex-col lg:flex-row gap-3 items-stretch lg:items-center justify-between">
        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 bg-slate-100 p-1 rounded-xl text-xs font-bold">
            <button
              type="button"
              onClick={() => {
                setSubView('counted');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg transition ${
                subView === 'counted'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              Hasil Hitung Scan ({scanCounts.length})
            </button>
            <button
              type="button"
              onClick={() => {
                setSubView('master');
                setCurrentPage(1);
              }}
              className={`px-3 py-1.5 rounded-lg flex items-center gap-1 transition ${
                subView === 'master'
                  ? 'bg-white text-emerald-800 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Database className="w-3.5 h-3.5" />
              <span>Semua Master Excel ({products.length.toLocaleString('id-ID')})</span>
            </button>
          </div>

          <div className="relative flex-1 min-w-[200px] sm:w-64">
            <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={tableSearch}
              onChange={(e) => {
                setTableSearch(e.target.value);
                setCurrentPage(1);
              }}
              placeholder="Cari Barcode, Nama Item, SKU..."
              className="w-full pl-9 pr-3 py-2 bg-slate-50 border border-slate-200 rounded-xl text-xs font-medium focus:ring-2 focus:ring-emerald-500 focus:outline-none"
            />
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 justify-end">
          <button
            type="button"
            disabled={scanCounts.length === 0 || isExportingExcel}
            onClick={handleExportExcel}
            className="flex items-center gap-1.5 px-3.5 py-2 bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-xs"
            title="Download file Excel (.xlsx) sesuai template NO BARCODE | NAMA BARANG | QTY/PC"
          >
            <Download className="w-3.5 h-3.5" />
            <span>{isExportingExcel ? 'Membuat Excel...' : 'Export Excel (.xlsx)'}</span>
          </button>

          <button
            type="button"
            disabled={scanCounts.length === 0}
            onClick={handlePrintSheetForm}
            className="flex items-center gap-1.5 px-3 py-2 bg-slate-800 hover:bg-slate-900 disabled:opacity-50 text-white rounded-xl text-xs font-bold transition shadow-xs"
            title="Cetak Form Kertas A4 (NO BARCODE | NAMA BARANG | QTY/PC)"
          >
            <Printer className="w-3.5 h-3.5" />
            <span>Cetak Form</span>
          </button>

          {(userRole === 'ADMIN' || userRole === 'MANAGER') && onApplyCountsToStock && (
            <button
              type="button"
              disabled={scanCounts.length === 0}
              onClick={handleConfirmApplyToStock}
              className="flex items-center gap-1.5 px-3 py-2 bg-emerald-50 hover:bg-emerald-100 disabled:opacity-50 border border-emerald-300 text-emerald-800 rounded-xl text-xs font-bold transition"
              title={`Simpan Qty hasil scan ke stok cabang ${activeStore.name}`}
            >
              <CheckCircle2 className="w-3.5 h-3.5" />
              <span>Terapkan Stok {activeStore.code}</span>
            </button>
          )}

          <button
            type="button"
            disabled={scanCounts.length === 0}
            onClick={handleConfirmReset}
            className="flex items-center gap-1.5 px-3 py-2 bg-red-50 hover:bg-red-100 disabled:opacity-50 border border-red-200 text-red-700 rounded-xl text-xs font-bold transition"
          >
            <Trash2 className="w-3.5 h-3.5" />
            <span>Reset Hitungan</span>
          </button>
        </div>
      </div>

      {/* Excel Template Document Header Bar (Date + Editable Sheet Title matching user's form) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs p-3.5 sm:px-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 sm:gap-4">
        <div className="flex items-center gap-2 shrink-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500">
            Tanggal:
          </span>
          <input
            type="text"
            value={reportDate}
            onChange={(e) => setReportDate(e.target.value)}
            placeholder="DD/MM/YYYY"
            className="w-28 px-2.5 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs font-mono font-bold text-slate-800 focus:ring-2 focus:ring-emerald-500 focus:bg-white focus:outline-none"
          />
        </div>

        <div className="flex items-center gap-2 flex-1 min-w-0">
          <span className="text-[11px] font-bold uppercase tracking-wider text-slate-500 shrink-0">
            Judul Excel:
          </span>
          <input
            type="text"
            value={reportTitle}
            onChange={(e) => {
              const nextVal = e.target.value;
              setReportTitle(nextVal);
              try {
                localStorage.setItem(SCAN_REPORT_TITLE_KEY, nextVal);
              } catch {}
            }}
            placeholder="BARANG UNTUK TBAT KE SIBS GARUT"
            className="flex-1 min-w-0 px-3 py-1.5 bg-slate-50 border border-slate-300 rounded-lg text-xs sm:text-sm font-bold text-slate-900 uppercase focus:ring-2 focus:ring-emerald-500 focus:bg-white focus:outline-none"
          />
        </div>
      </div>

      {/* Main Table: NO BARCODE | NAMA BARANG | QTY/PC (+ Stok Master & Selisih) */}
      <div className="bg-white rounded-2xl border border-slate-200 shadow-xs overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left border-collapse text-xs">
            <thead>
              <tr className="border-b border-slate-200 bg-slate-50/90 text-slate-700 font-bold uppercase tracking-wider">
                <th className="py-3 px-3 sm:px-4 w-12">No</th>
                <th className="py-3 px-3 sm:px-4">NO BARCODE</th>
                <th className="py-3 px-3 sm:px-4">NAMA BARANG</th>
                <th className="py-3 px-3 sm:px-4 text-center">QTY/PC</th>
                <th className="py-3 px-3 sm:px-4 text-center hidden md:table-cell">
                  Stok Master ({activeStore.code})
                </th>
                <th className="py-3 px-3 sm:px-4 text-center hidden sm:table-cell">Selisih</th>
                <th className="py-3 px-3 sm:px-4 text-right">Aksi</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-100">
              {subView === 'counted' ? (
                paginatedCounts.length === 0 ? (
                  <tr>
                    <td colSpan={7} className="py-12 px-4 text-center text-slate-400">
                      {scanCounts.length === 0
                        ? 'Belum ada barcode yang discan. Arahkan scanner PDA / Kamera ke barcode produk untuk mulai menghitung Qty.'
                        : 'Tidak ada item perhitungan yang cocok dengan pencarian Anda.'}
                    </td>
                  </tr>
                ) : (
                  paginatedCounts.map((item, idx) => {
                    const rowNumber = (safePage - 1) * PAGE_SIZE + idx + 1;
                    const diff = item.countedQty - item.systemStock;
                    const matchedProd = products.find((p) => p.id === item.productId);
                    return (
                      <tr key={item.id} className="hover:bg-emerald-50/40 transition">
                        <td className="py-3 px-3 sm:px-4 font-mono text-slate-400">{rowNumber}</td>
                        <td className="py-3 px-3 sm:px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                          <div>{item.barcode}</div>
                          {item.sku && (
                            <div className="text-[10px] text-slate-400">SKU: {item.sku}</div>
                          )}
                        </td>
                        <td className="py-3 px-3 sm:px-4 min-w-[180px]">
                          <div className="font-bold text-slate-900">{item.name}</div>
                          <div className="text-[11px] text-slate-500 flex flex-wrap items-center gap-1.5 mt-0.5">
                            <span className="bg-emerald-50 text-emerald-700 font-semibold px-1.5 rounded">
                              {item.category}
                            </span>
                            <span>•</span>
                            <span className="font-semibold text-slate-600">
                              Rp {item.unitPrice.toLocaleString('id-ID')} / {item.unitLabel}
                            </span>
                            <span className="sm:hidden text-slate-400">
                              • Stok: {item.systemStock}
                            </span>
                          </div>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-center">
                          <div className="inline-flex items-center gap-1 bg-emerald-50 border border-emerald-200 rounded-xl p-1">
                            <button
                              type="button"
                              onClick={() => onSetItemQty(item.id, Math.max(0, item.countedQty - 1))}
                              className="w-6 h-6 rounded-lg bg-white hover:bg-slate-100 border border-slate-200 flex items-center justify-center text-slate-700"
                              title="Kurangi Qty"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <input
                              type="number"
                              min={0}
                              max={999999}
                              value={item.countedQty}
                              onChange={(e) => {
                                const parsed = parseInt(e.target.value, 10);
                                onSetItemQty(item.id, Number.isFinite(parsed) ? Math.max(0, parsed) : 0);
                              }}
                              className="w-14 text-center font-black text-sm text-emerald-900 bg-transparent focus:bg-white focus:outline-none rounded px-1"
                            />
                            <button
                              type="button"
                              onClick={() => onSetItemQty(item.id, item.countedQty + 1)}
                              className="w-6 h-6 rounded-lg bg-emerald-600 hover:bg-emerald-700 text-white flex items-center justify-center"
                              title="Tambah Qty"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-center font-semibold text-slate-700 hidden md:table-cell">
                          {item.systemStock.toLocaleString('id-ID')} {item.unitLabel}
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-center hidden sm:table-cell">
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full font-bold text-[11px] ${
                              diff === 0
                                ? 'bg-emerald-100 text-emerald-800'
                                : diff > 0
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {diff === 0 ? 'Pas (0)' : diff > 0 ? `+${diff}` : diff}
                          </span>
                        </td>
                        <td className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center gap-1">
                            {onAddToPrintBatch && matchedProd && (
                              <button
                                type="button"
                                onClick={() => {
                                  onAddToPrintBatch(matchedProd, Math.max(1, item.countedQty));
                                  audioService.playScanBeep();
                                }}
                                className="p-1.5 rounded-lg bg-slate-100 hover:bg-emerald-100 text-slate-600 hover:text-emerald-800 transition"
                                title="Tambahkan ke Antrean Print Label"
                              >
                                <Printer className="w-3.5 h-3.5" />
                              </button>
                            )}
                            <button
                              type="button"
                              onClick={() => onRemoveItem(item.id)}
                              className="p-1.5 rounded-lg hover:bg-red-50 text-slate-400 hover:text-red-600 transition"
                              title="Hapus baris dari hitungan"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })
                )
              ) : paginatedMaster.length === 0 ? (
                <tr>
                  <td colSpan={7} className="py-12 px-4 text-center text-slate-400">
                    {products.length === 0
                      ? 'Belum ada item master dari import Excel.'
                      : 'Tidak ada item master yang cocok dengan pencarian.'}
                  </td>
                </tr>
              ) : (
                paginatedMaster.map((prod, idx) => {
                  const rowNumber = (safePage - 1) * PAGE_SIZE + idx + 1;
                  const existingCount = countByProductId.get(prod.id);
                  const countedQty = existingCount?.countedQty ?? 0;
                  const sysStock = prod.stocks?.[activeStore.id]?.quantity ?? 0;
                  const diff = countedQty - sysStock;

                  return (
                    <tr key={prod.id} className="hover:bg-slate-50 transition">
                      <td className="py-3 px-3 sm:px-4 font-mono text-slate-400">{rowNumber}</td>
                      <td className="py-3 px-3 sm:px-4 font-mono font-semibold text-slate-800 whitespace-nowrap">
                        <div>{prod.barcode}</div>
                        <div className="text-[10px] text-slate-400">SKU: {prod.sku}</div>
                      </td>
                      <td className="py-3 px-3 sm:px-4 min-w-[180px]">
                        <div className="font-bold text-slate-900">{prod.name}</div>
                        <div className="text-[11px] text-slate-500">
                          {prod.category} • Rp {prod.pricing.unitPrice.toLocaleString('id-ID')} /{' '}
                          {prod.pricing.unitLabel}
                        </div>
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-center">
                        <span
                          className={`inline-block px-2.5 py-0.5 rounded-full font-black text-xs ${
                            countedQty > 0
                              ? 'bg-emerald-600 text-white'
                              : 'bg-slate-100 text-slate-500'
                          }`}
                        >
                          {countedQty}
                        </span>
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-center font-semibold text-slate-700 hidden md:table-cell">
                        {sysStock.toLocaleString('id-ID')} {prod.pricing.unitLabel}
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-center hidden sm:table-cell">
                        {countedQty > 0 ? (
                          <span
                            className={`inline-block px-2 py-0.5 rounded-full font-bold text-[11px] ${
                              diff === 0
                                ? 'bg-emerald-100 text-emerald-800'
                                : diff > 0
                                  ? 'bg-blue-100 text-blue-800'
                                  : 'bg-amber-100 text-amber-800'
                            }`}
                          >
                            {diff === 0 ? 'Pas (0)' : diff > 0 ? `+${diff}` : diff}
                          </span>
                        ) : (
                          <span className="text-slate-300">—</span>
                        )}
                      </td>
                      <td className="py-3 px-3 sm:px-4 text-right whitespace-nowrap">
                        <button
                          type="button"
                          onClick={() => handleBarcodeScanned(prod.barcode || prod.sku, 'Master Add')}
                          className="inline-flex items-center gap-1 px-2.5 py-1.5 bg-emerald-600 hover:bg-emerald-700 text-white rounded-lg text-[11px] font-bold transition"
                        >
                          <Plus className="w-3 h-3" />
                          <span>Hitung (+1)</span>
                        </button>
                      </td>
                    </tr>
                  );
                })
              )}
            </tbody>
          </table>
        </div>

        {/* Pagination Bar */}
        {totalPages > 1 && (
          <div className="px-4 py-3 border-t border-slate-200 bg-slate-50 flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
            <span>
              Halaman <strong>{safePage}</strong> dari <strong>{totalPages}</strong> (
              {activeListLength.toLocaleString('id-ID')} item)
            </span>
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                disabled={safePage <= 1}
                onClick={() => setCurrentPage((p) => Math.max(1, p - 1))}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold disabled:opacity-50"
              >
                Prev
              </button>
              <button
                type="button"
                disabled={safePage >= totalPages}
                onClick={() => setCurrentPage((p) => Math.min(totalPages, p + 1))}
                className="px-3 py-1.5 bg-white border border-slate-300 rounded-lg font-semibold disabled:opacity-50"
              >
                Next
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
};
