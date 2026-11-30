import React, { useState, useEffect, useRef } from 'react';
import { 
  Barcode as BarcodeIcon, 
  Printer, 
  Layers, 
  Building2, 
  Sparkles, 
  ArrowRight, 
  CheckCircle2, 
  WifiOff, 
  AlertTriangle,
  Plus,
  RotateCcw,
  Sliders,
  ExternalLink,
  Upload,
  Cloud,
  LayoutTemplate,
  PackageCheck
} from 'lucide-react';
import { 
  Product, 
  StoreLocation, 
  LabelTemplateConfig, 
  User, 
  PrintQueueItem, 
  ThermalPrinterSettings, 
  StockAdjustment,
  BarcodeCountItem
} from './types';
import { storageService } from './services/storageService';
import { thermalPrinterService } from './services/thermalPrinterService';
import { audioService } from './services/audioService';
import { LabelPreview } from './components/LabelPreview';
import { Navbar } from './components/Navbar';
import { ProductCatalog } from './components/ProductCatalog';
import { StockSyncMatrix } from './components/StockSyncMatrix';
import { BarcodeCountTab } from './components/BarcodeCountTab';
import { BarcodeScannerModal } from './components/BarcodeScannerModal';
import { BatchPrintModal } from './components/BatchPrintModal';
import { ThermalPrinterSettingsModal } from './components/ThermalPrinterSettingsModal';
import { TemplateEditorModal } from './components/TemplateEditorModal';
import { NotificationCenter } from './components/NotificationCenter';
import { AuthModal } from './components/AuthModal';
import { DeployGuideModal } from './components/DeployGuideModal';
import { ProductFormModal } from './components/ProductFormModal';
import { StockAdjustModal } from './components/StockAdjustModal';
import { ProductImportModal } from './components/ProductImportModal';

export default function App() {
  // Core application states
  const [products, setProducts] = useState<Product[]>(storageService.getProducts());
  const [stores, setStores] = useState<StoreLocation[]>(storageService.getStores());
  const [templates, setTemplates] = useState<LabelTemplateConfig[]>(storageService.getTemplates());
  const [activeStoreId, setActiveStoreId] = useState<string>(storageService.getActiveStoreId());
  const [currentUser, setCurrentUser] = useState<User>(storageService.getCurrentUser());
  const [printerSettings, setPrinterSettings] = useState<ThermalPrinterSettings>(
    storageService.getPrinterSettings()
  );
  const [activeTemplateId, setActiveTemplateId] = useState<string>(() =>
    storageService.getActiveTemplateId()
  );

  // Navigation tab: 'catalog' | 'sync_matrix' | 'scan_count'
  const [activeTab, setActiveTab] = useState<'catalog' | 'sync_matrix' | 'scan_count'>(
    () => storageService.getUiSessionState().activeTab
  );

  // Offline and sync state
  const [isOnline, setIsOnline] = useState<boolean>(storageService.isOnline());
  const [isSimulatedOffline, setIsSimulatedOffline] = useState<boolean>(
    storageService.isSimulatedOffline()
  );
  const [offlineQueue, setOfflineQueue] = useState(storageService.getOfflineQueue());
  const [alerts, setAlerts] = useState(storageService.getAlerts());

  // Print queue for bulk batch printing (persisted across mobile <-> desktop site reloads)
  const [batchQueue, setBatchQueue] = useState<PrintQueueItem[]>(() =>
    storageService.getBatchQueue()
  );
  const batchQueueRef = useRef<PrintQueueItem[]>(batchQueue);
  const didBatchQueueMountRef = useRef<boolean>(false);
  const hasBatchQueueMutatedRef = useRef<boolean>(false);
  batchQueueRef.current = batchQueue;

  // Barcode scan counting list (integrated with imported master items & persisted across reloads/switches)
  const [scanCounts, setScanCounts] = useState<BarcodeCountItem[]>(() =>
    storageService.getScanCounts()
  );
  const scanCountsRef = useRef<BarcodeCountItem[]>(scanCounts);
  const didScanCountsMountRef = useRef<boolean>(false);
  const hasScanCountsMutatedRef = useRef<boolean>(false);
  scanCountsRef.current = scanCounts;

  // Modals visibility (restore active scanner/print modal across mobile <-> desktop site reload)
  const [scannerOpen, setScannerOpen] = useState<boolean>(
    () => storageService.getUiSessionState().activeModal === 'scanner'
  );
  const [batchPrintOpen, setBatchPrintOpen] = useState<boolean>(
    () => storageService.getUiSessionState().activeModal === 'batch_print'
  );
  const uiSessionRef = useRef<{
    activeTab: 'catalog' | 'sync_matrix' | 'scan_count';
    activeModal: 'none' | 'scanner' | 'batch_print';
  }>({
    activeTab,
    activeModal: batchPrintOpen ? 'batch_print' : scannerOpen ? 'scanner' : 'none',
  });
  uiSessionRef.current = {
    activeTab,
    activeModal: batchPrintOpen ? 'batch_print' : scannerOpen ? 'scanner' : 'none',
  };
  const [printerSettingsOpen, setPrinterSettingsOpen] = useState<boolean>(false);
  const [templateEditorOpen, setTemplateEditorOpen] = useState<boolean>(false);
  const [notificationsOpen, setNotificationsOpen] = useState<boolean>(false);
  const [authModalOpen, setAuthModalOpen] = useState<boolean>(false);
  const [deployGuideOpen, setDeployGuideOpen] = useState<boolean>(false);
  const [productFormOpen, setProductFormOpen] = useState<boolean>(false);
  const [productImportOpen, setProductImportOpen] = useState<boolean>(false);
  const [editingProduct, setEditingProduct] = useState<Product | null>(null);
  const [stockAdjustOpen, setStockAdjustOpen] = useState<boolean>(false);
  const [adjustingProduct, setAdjustingProduct] = useState<Product | null>(null);

  // Subscribe to storage changes & multi-store sync events
  useEffect(() => {
    const unsubscribe = storageService.subscribe(() => {
      const freshProducts = [...storageService.getProducts()];
      const freshActiveStoreId = storageService.getActiveStoreId();
      setProducts(freshProducts);
      setStores([...storageService.getStores()]);
      setTemplates([...storageService.getTemplates()]);
      setCurrentUser(storageService.getCurrentUser());
      setActiveStoreId(freshActiveStoreId);
      setPrinterSettings(storageService.getPrinterSettings());
      setIsOnline(storageService.isOnline());
      setIsSimulatedOffline(storageService.isSimulatedOffline());
      setOfflineQueue([...storageService.getOfflineQueue()]);
      setAlerts([...storageService.getAlerts()]);
      setScanCounts((prev) =>
        storageService.reconcileScanCountsWithProducts(prev, freshProducts, freshActiveStoreId)
      );
    });

    const handleOnlineStatus = () => {
      setIsOnline(storageService.isOnline());
    };

    window.addEventListener('online', handleOnlineStatus);
    window.addEventListener('offline', handleOnlineStatus);

    return () => {
      unsubscribe();
      window.removeEventListener('online', handleOnlineStatus);
      window.removeEventListener('offline', handleOnlineStatus);
    };
  }, []);

  // Recover batch queue from IndexedDB if localStorage was constrained or catalog just hydrated
  useEffect(() => {
    let active = true;
    storageService
      .getBatchQueueAsync()
      .then((persisted) => {
        if (!active || hasBatchQueueMutatedRef.current) return;
        if (persisted.length > batchQueueRef.current.length) {
          setBatchQueue(persisted);
        }
      })
      .catch(() => {});

    storageService
      .getScanCountsAsync()
      .then((persistedCounts) => {
        if (!active || hasScanCountsMutatedRef.current) return;
        if (persistedCounts.length > scanCountsRef.current.length) {
          scanCountsRef.current = persistedCounts;
          setScanCounts(persistedCounts);
        }
      })
      .catch(() => {});

    const flushOnPageLeave = () => {
      if (batchQueueRef.current.length > 0 || hasBatchQueueMutatedRef.current) {
        storageService.saveBatchQueue(batchQueueRef.current);
      }
      if (scanCountsRef.current.length > 0 || hasScanCountsMutatedRef.current) {
        storageService.saveScanCounts(scanCountsRef.current);
      }
      storageService.saveUiSessionState(uiSessionRef.current);
    };
    window.addEventListener('pagehide', flushOnPageLeave);
    window.addEventListener('beforeunload', flushOnPageLeave);
    return () => {
      active = false;
      window.removeEventListener('pagehide', flushOnPageLeave);
      window.removeEventListener('beforeunload', flushOnPageLeave);
    };
  }, []);

  // Persist print queue, template & active UI view across mobile/desktop site switch reloads
  useEffect(() => {
    if (!didBatchQueueMountRef.current) {
      didBatchQueueMountRef.current = true;
      if (batchQueue.length === 0) return;
    }
    if (batchQueue.length === 0 && !hasBatchQueueMutatedRef.current) return;
    storageService.saveBatchQueue(batchQueue);
  }, [batchQueue]);

  useEffect(() => {
    if (!didScanCountsMountRef.current) {
      didScanCountsMountRef.current = true;
      if (scanCounts.length === 0) return;
    }
    if (scanCounts.length === 0 && !hasScanCountsMutatedRef.current) return;
    storageService.saveScanCounts(scanCounts);
  }, [scanCounts]);

  useEffect(() => {
    storageService.saveActiveTemplateId(activeTemplateId);
  }, [activeTemplateId]);

  useEffect(() => {
    storageService.saveUiSessionState({
      activeTab,
      activeModal: batchPrintOpen ? 'batch_print' : scannerOpen ? 'scanner' : 'none',
    });
  }, [activeTab, scannerOpen, batchPrintOpen]);

  const activeStore = stores.find((s) => s.id === activeStoreId) || stores[0];
  const activeTemplate = templates.find((t) => t.id === activeTemplateId) || templates[0];

  // Attached example products from image.png
  const attachedExample1 = products.find((p) => p.sku === '1001040') || products[0];
  const attachedExample2 = products.find((p) => p.sku === '1001041') || products[1];

  // Quick single print handler (preserves existing batch items or adds this product)
  const handleQuickPrint = (product: Product) => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev;
      }
      return [
        ...prev,
        {
          id: `print-${Date.now()}-${product.id}`,
          product,
          quantity: 1,
          templateId: activeTemplateId,
          storeId: activeStore.id,
        },
      ];
    });
    setBatchPrintOpen(true);
    audioService.playScanBeep();
  };

  // Add to batch queue
  const handleAddToBatch = (product: Product, quantity: number = 1) => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue((prev) => {
      const existing = prev.find((item) => item.product.id === product.id);
      if (existing) {
        return prev.map((item) =>
          item.product.id === product.id
            ? { ...item, quantity: item.quantity + quantity }
            : item
        );
      }
      return [
        ...prev,
        {
          id: `queue-${Date.now()}-${product.id}`,
          product,
          quantity,
          templateId: activeTemplateId,
          storeId: activeStore.id,
        },
      ];
    });
  };

  // Batch queue updates
  const handleUpdateBatchQuantity = (id: string, delta: number) => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue((prev) =>
      prev
        .map((item) =>
          item.id === id ? { ...item, quantity: Math.max(1, item.quantity + delta) } : item
        )
        .filter((item) => item.quantity > 0)
    );
  };

  const handleRemoveBatchItem = (id: string) => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue((prev) => prev.filter((item) => item.id !== id));
  };

  const handleClearBatchQueue = () => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue([]);
  };

  // Delete product and clean up from batch print queue
  const handleDeleteProduct = (productId: string) => {
    hasBatchQueueMutatedRef.current = true;
    storageService.deleteProduct(productId);
    setBatchQueue((prev) => prev.filter((item) => item.product.id !== productId));
  };

  // Save product and sync any existing item in batch print queue
  const handleSaveProduct = (savedProduct: Product) => {
    storageService.saveProduct(savedProduct);
    setBatchQueue((prev) =>
      prev.map((item) =>
        item.product.id === savedProduct.id ? { ...item, product: savedProduct } : item
      )
    );
  };

  // Toggle CRT / Bulk Price visibility on the active template without losing stored CRT prices
  const handleToggleBulkPrice = (showBulk: boolean) => {
    const targetTmpl = templates.find((t) => t.id === activeTemplateId) || templates[0];
    if (targetTmpl) {
      storageService.saveTemplate({ ...targetTmpl, showBulkPrice: showBulk });
    }
  };

  // Add multiple items to batch in a single O(N) state update (prevents UI lag on large batches)
  const handleAddBatchToQueue = (items: { product: Product; quantity: number }[]) => {
    hasBatchQueueMutatedRef.current = true;
    setBatchQueue((prev) => {
      const next = [...prev];
      const idxMap = new Map<string, number>();
      next.forEach((entry, idx) => idxMap.set(entry.product.id, idx));

      const now = Date.now();
      items.forEach(({ product, quantity }, i) => {
        const existingIdx = idxMap.get(product.id);
        if (existingIdx !== undefined) {
          next[existingIdx] = {
            ...next[existingIdx],
            quantity: next[existingIdx].quantity + quantity,
          };
        } else {
          idxMap.set(product.id, next.length);
          next.push({
            id: `queue-${now}-${i}-${product.id}`,
            product,
            quantity,
            templateId: activeTemplateId,
            storeId: activeStore.id,
          });
        }
      });

      return next;
    });
    setBatchPrintOpen(true);
    audioService.playPrintCompleteChime();
  };

  // Barcode Scan-to-Count handlers (increments Qty by +1 on each scan, synchronized with Excel master catalog)
  const handleIncrementBarcodeCount = (product: Product, scannedBarcode: string): number => {
    hasScanCountsMutatedRef.current = true;
    const nowIso = new Date().toISOString();
    const prev = scanCountsRef.current;
    const targetBarcode = (product.barcode || scannedBarcode || '').trim();
    const targetSkuLower = (product.sku || '').trim().toLowerCase();
    const targetBcLower = targetBarcode.toLowerCase();

    const existIdx = prev.findIndex(
      (item) =>
        item.productId === product.id ||
        (targetSkuLower && item.sku.trim().toLowerCase() === targetSkuLower) ||
        (targetBcLower && item.barcode.trim().toLowerCase() === targetBcLower)
    );

    const systemStock = Math.max(0, Math.round(product.stocks?.[activeStore.id]?.quantity ?? 0));
    let updatedQty = 1;
    let nextList: BarcodeCountItem[];

    if (existIdx >= 0) {
      const existing = prev[existIdx];
      updatedQty = (existing.countedQty || 0) + 1;
      const updatedItem: BarcodeCountItem = {
        ...existing,
        productId: product.id,
        barcode: product.barcode || existing.barcode || scannedBarcode,
        sku: product.sku || existing.sku,
        name: product.name || existing.name,
        category: product.category || existing.category,
        unitLabel: product.pricing?.unitLabel || existing.unitLabel || 'PCS',
        unitPrice: Math.max(0, Math.round(product.pricing?.unitPrice ?? existing.unitPrice ?? 0)),
        systemStock,
        countedQty: updatedQty,
        lastScannedAt: nowIso,
      };
      nextList = [updatedItem, ...prev.filter((_, i) => i !== existIdx)];
    } else {
      const newItem: BarcodeCountItem = {
        id: `cnt-${product.id || Date.now()}`,
        productId: product.id,
        barcode: product.barcode || scannedBarcode,
        sku: product.sku || '',
        name: product.name,
        category: product.category || 'Grocery',
        unitLabel: product.pricing?.unitLabel || 'PCS',
        unitPrice: Math.max(0, Math.round(product.pricing?.unitPrice ?? 0)),
        systemStock,
        countedQty: 1,
        lastScannedAt: nowIso,
      };
      nextList = [newItem, ...prev];
    }

    scanCountsRef.current = nextList;
    setScanCounts(nextList);
    return updatedQty;
  };

  const handleSetScanCountQty = (id: string, qty: number) => {
    hasScanCountsMutatedRef.current = true;
    const safeQty = Math.max(0, Math.round(qty));
    const nextList = scanCountsRef.current.map((item) =>
      item.id === id
        ? { ...item, countedQty: safeQty, lastScannedAt: new Date().toISOString() }
        : item
    );
    scanCountsRef.current = nextList;
    setScanCounts(nextList);
  };

  const handleRemoveScanCountItem = (id: string) => {
    hasScanCountsMutatedRef.current = true;
    const nextList = scanCountsRef.current.filter((item) => item.id !== id);
    scanCountsRef.current = nextList;
    setScanCounts(nextList);
  };

  const handleClearScanCounts = () => {
    hasScanCountsMutatedRef.current = true;
    scanCountsRef.current = [];
    setScanCounts([]);
  };

  const handleApplyScanCountsToStock = (items: BarcodeCountItem[]) => {
    const validUpdates = items
      .filter((it) => it.productId)
      .map((it) => ({ productId: it.productId, quantity: it.countedQty }));
    if (validUpdates.length > 0) {
      storageService.batchAdjustStock(
        validUpdates,
        activeStore.id,
        'AUDIT_CORRECTION',
        currentUser.name
      );
    }
  };

  // Toggle offline simulation
  const handleToggleOffline = () => {
    storageService.setSimulatedOffline(!isSimulatedOffline);
  };

  // Quick print pair helper (safe when catalog is empty)
  const handlePrintAttachedPair = () => {
    const pairItems = [attachedExample1, attachedExample2].filter((p): p is Product => Boolean(p));
    if (pairItems.length === 0) return;
    setBatchQueue(
      pairItems.map((prod, idx) => ({
        id: `pair-${idx + 1}-${Date.now()}`,
        product: prod,
        quantity: 1,
        templateId: 'tmpl-supermarket',
        storeId: activeStore.id,
      }))
    );
    setActiveTemplateId('tmpl-supermarket');
    setBatchPrintOpen(true);
    audioService.playPrintCompleteChime();
  };

  return (
    <div className="min-h-screen bg-[#f4f7f4] text-slate-900 flex flex-col font-sans selection:bg-emerald-600 selection:text-white">
      {/* Top Navbar */}
      <Navbar
        stores={stores}
        activeStore={activeStore}
        onSelectStore={(id) => storageService.setActiveStoreId(id)}
        currentUser={currentUser}
        isOnline={isOnline}
        isSimulatedOffline={isSimulatedOffline}
        onToggleOffline={handleToggleOffline}
        batchQueueCount={batchQueue.reduce((s, i) => s + i.quantity, 0)}
        unreadAlertsCount={alerts.filter((a) => !a.isRead).length}
        onOpenBatchPrint={() => setBatchPrintOpen(true)}
        onOpenPrinterSettings={() => setPrinterSettingsOpen(true)}
        onOpenTemplateEditor={() => setTemplateEditorOpen(true)}
        onOpenNotifications={() => setNotificationsOpen(true)}
        onOpenAuth={() => setAuthModalOpen(true)}
        printerSettings={printerSettings}
      />

      {/* Offline Status Warning Bar */}
      {!isOnline && (
        <div className="bg-amber-500 text-amber-950 px-4 py-2 text-xs font-bold flex items-center justify-between shadow-xs">
          <div className="flex items-center gap-2 max-w-7xl mx-auto w-full">
            <WifiOff className="w-4 h-4 text-amber-950 flex-shrink-0" />
            <span>
              Offline Mode Active (Local Database Working) —{' '}
              {offlineQueue.length > 0
                ? `${offlineQueue.length} pending transaction(s) will auto-sync when online.`
                : 'All scans and prints work offline.'}
            </span>
            {isSimulatedOffline && (
              <button
                onClick={handleToggleOffline}
                className="ml-auto underline hover:text-white text-[11px] font-extrabold"
              >
                Reconnect to Cloud
              </button>
            )}
          </div>
        </div>
      )}

      {/* Main Container */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-6">
        {/* Branch Context & Unified Scanner / Import Action Bar */}
        <div 
          className="rounded-2xl text-white shadow-xs overflow-hidden relative px-4 py-4 sm:px-6 sm:py-5 border border-emerald-800/40"
          style={{
            background: 'linear-gradient(135deg, #092c1a 0%, #0d3b23 55%, #124d2e 100%)',
          }}
        >
          {/* Subtle background ambient glow */}
          <div className="absolute -right-12 -top-12 w-56 h-56 rounded-full bg-emerald-500/10 blur-3xl pointer-events-none" />
          
          <div className="flex flex-col md:flex-row items-center justify-between gap-4 relative z-10">
            {/* Active Branch Context (single Amanmart logo remains in top header) */}
            <div className="flex flex-col sm:flex-row items-center gap-3.5 sm:gap-4 text-center sm:text-left">
              <div className="w-12 h-12 rounded-xl bg-emerald-500/20 border border-emerald-400/35 flex items-center justify-center shrink-0 shadow-inner">
                <Building2 className="w-6 h-6 text-emerald-300" />
              </div>

              <div>
                <div className="flex items-center justify-center sm:justify-start gap-2 flex-wrap">
                  <span className="bg-emerald-500/25 text-emerald-300 text-[11px] font-extrabold px-2.5 py-0.5 rounded-full border border-emerald-500/35 uppercase tracking-wide">
                    Branch {activeStore.code} • {activeStore.name}
                  </span>
                  <span className="text-xs text-emerald-200/70 font-mono">
                    {stores.length} Connected Branches
                  </span>
                </div>
                <h2 className="text-sm sm:text-base font-bold text-white mt-1">
                  Thermal Price Label Printing
                </h2>
                <p className="text-xs text-emerald-200/80 mt-0.5 max-w-xl">
                  ESC/POS &amp; TSPL thermal printing, real-time stock sync, and unified barcode scanning.
                </p>
              </div>
            </div>

            {/* Branch Unified Barcode Scanner & Import Controls */}
            <div className="flex items-center gap-2 sm:gap-2.5 z-10 flex-wrap justify-center w-full md:w-auto flex-shrink-0">
              <button
                onClick={() => setScannerOpen(true)}
                className="flex-1 sm:flex-initial justify-center flex items-center gap-2 px-4 py-2.5 bg-emerald-950/85 hover:bg-emerald-900 text-emerald-50 border border-emerald-500/45 rounded-xl text-xs font-bold shadow-sm transition active:scale-95"
                title="Unified Barcode Scanner (Camera, PDA, USB & Bluetooth)"
              >
                <BarcodeIcon className="w-4 h-4 text-[#62cb32] shrink-0" />
                <span>Scan Barcode</span>
              </button>

              <button
                onClick={() => setProductImportOpen(true)}
                className="flex-1 sm:flex-initial justify-center flex items-center gap-2 px-4 py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl text-xs font-bold shadow-md shadow-black/20 transition active:scale-95 border border-emerald-400/30"
              >
                <Upload className="w-4 h-4 shrink-0" />
                <span>Import Items</span>
              </button>
            </div>
          </div>
        </div>

        {/* Primary View Navigation Tabs in Soft Green Theme */}
        <div className="flex overflow-x-auto border-b border-emerald-200/80 bg-white px-2 sm:px-4 rounded-t-2xl shadow-xs gap-1 sm:gap-3 pt-2">
          <button
            onClick={() => setActiveTab('catalog')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-bold border-b-2 transition whitespace-nowrap shrink-0 ${
              activeTab === 'catalog'
                ? 'border-emerald-700 text-emerald-800 bg-emerald-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-emerald-800'
            }`}
          >
            <BarcodeIcon className="w-4 h-4 shrink-0" />
            <span>Product Catalog &amp; Label Printing ({products.length})</span>
          </button>

          <button
            onClick={() => setActiveTab('scan_count')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-bold border-b-2 transition whitespace-nowrap shrink-0 ${
              activeTab === 'scan_count'
                ? 'border-emerald-700 text-emerald-800 bg-emerald-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-emerald-800'
            }`}
          >
            <PackageCheck className="w-4 h-4 shrink-0" />
            <span>
              Hitung Qty Barcode ({scanCounts.reduce((sum, it) => sum + (it.countedQty || 0), 0)})
            </span>
          </button>

          <button
            onClick={() => setActiveTab('sync_matrix')}
            className={`flex items-center gap-1.5 sm:gap-2 px-3 sm:px-4 py-2.5 sm:py-3 text-xs sm:text-sm font-bold border-b-2 transition whitespace-nowrap shrink-0 ${
              activeTab === 'sync_matrix'
                ? 'border-emerald-700 text-emerald-800 bg-emerald-50/50 rounded-t-lg'
                : 'border-transparent text-slate-500 hover:text-emerald-800'
            }`}
          >
            <Building2 className="w-4 h-4 shrink-0" />
            <span>Multi-Store Real-Time Cloud Sync ({stores.length} Branches)</span>
          </button>
        </div>

        {/* Tab 1: Product Catalog & Label Printing */}
        {activeTab === 'catalog' && (
          <ProductCatalog
            products={products}
            activeStore={activeStore}
            stores={stores}
            onQuickPrint={handleQuickPrint}
            onAddToBatch={handleAddToBatch}
            onAddBatchToQueue={handleAddBatchToQueue}
            onOpenBatchPrint={() => setBatchPrintOpen(true)}
            batchQueue={batchQueue}
            onAdjustStock={(p) => {
              setAdjustingProduct(p);
              setStockAdjustOpen(true);
            }}
            onEditProduct={(p) => {
              setEditingProduct(p);
              setProductFormOpen(true);
            }}
            onAddNewProduct={() => {
              setEditingProduct(null);
              setProductFormOpen(true);
            }}
            onDeleteProduct={handleDeleteProduct}
            onOpenImport={() => setProductImportOpen(true)}
            onOpenSupabaseModal={() => setDeployGuideOpen(true)}
            userRole={currentUser.role}
            templates={templates}
            showBulkPrice={activeTemplate?.showBulkPrice ?? false}
            onToggleBulkPrice={handleToggleBulkPrice}
          />
        )}

        {/* Tab 2: Barcode Scan-to-Count (Barcode, Nama Item, Qty integrated with Excel Import) */}
        {activeTab === 'scan_count' && (
          <BarcodeCountTab
            products={products}
            activeStore={activeStore}
            scanCounts={scanCounts}
            userRole={currentUser.role}
            onIncrementBarcodeCount={handleIncrementBarcodeCount}
            onSetItemQty={handleSetScanCountQty}
            onRemoveItem={handleRemoveScanCountItem}
            onClearCounts={handleClearScanCounts}
            onOpenImport={() => setProductImportOpen(true)}
            onAddToPrintBatch={(p, qty) => {
              handleAddToBatch(p, qty);
              setBatchPrintOpen(true);
            }}
            onApplyCountsToStock={handleApplyScanCountsToStock}
          />
        )}

        {/* Tab 3: Multi-Store Cloud Stock Synchronization */}
        {activeTab === 'sync_matrix' && (
          <StockSyncMatrix
            products={products}
            stores={stores}
            activeStore={activeStore}
            userRole={currentUser.role}
            userName={currentUser.name}
          />
        )}
      </main>

      {/* Footer */}
      <footer className="bg-white border-t border-emerald-200/80 mt-12 py-5 text-xs text-slate-500">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 flex flex-col md:flex-row items-center justify-between gap-3">
          <div className="flex flex-wrap items-center justify-center md:justify-start gap-2 text-center md:text-left">
            <span className="font-bold text-slate-800">Amanmart Shelf Label &amp; Multi-Branch Inventory</span>
            <span className="hidden sm:inline">•</span>
            <span className="text-emerald-700 font-semibold">Halal Terjangkau</span>
            <span className="hidden sm:inline">•</span>
            <span>Thermal ESC/POS &amp; TSPL Ready</span>
          </div>

          <div className="flex flex-wrap items-center justify-center gap-2 sm:gap-3 text-slate-600">
            <button
              onClick={() => setDeployGuideOpen(true)}
              className="flex items-center gap-2 px-3 py-1.5 rounded-xl bg-emerald-50 hover:bg-emerald-100 text-emerald-800 border border-emerald-200 font-bold transition active:scale-95"
              title="Pengaturan Database Supabase & Sinkronisasi Cloud (10.000+ Item)"
            >
              <span
                className={`w-2 h-2 rounded-full shrink-0 ${
                  isOnline ? 'bg-emerald-500 animate-pulse' : 'bg-amber-400'
                }`}
              />
              <Cloud className="w-3.5 h-3.5 text-emerald-600 shrink-0" />
              <span>Supabase DB</span>
            </button>
            <button
              onClick={() => setPrinterSettingsOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-100 hover:text-emerald-700 font-semibold transition"
            >
              <Printer className="w-3.5 h-3.5" />
              <span>Printer Settings</span>
            </button>
            <button
              onClick={() => setTemplateEditorOpen(true)}
              className="flex items-center gap-1.5 px-3 py-1.5 rounded-xl hover:bg-slate-100 hover:text-emerald-700 font-semibold transition"
            >
              <LayoutTemplate className="w-3.5 h-3.5" />
              <span>Template Studio</span>
            </button>
          </div>
        </div>
      </footer>

      {/* Modals */}
      <BarcodeScannerModal
        isOpen={scannerOpen}
        onClose={() => setScannerOpen(false)}
        onSelectProduct={(p) => {
          handleAddToBatch(p, 1);
        }}
        onAddToBatchQueue={(p, qty) => {
          handleAddToBatch(p, qty);
        }}
        onQuickPrint={(p) => {
          handleQuickPrint(p);
        }}
        onOpenBatchPrint={() => {
          setScannerOpen(false);
          setBatchPrintOpen(true);
        }}
        onUpdateBatchQuantity={handleUpdateBatchQuantity}
        onRemoveBatchItem={handleRemoveBatchItem}
        batchQueue={batchQueue}
        templates={templates}
        activeStore={activeStore}
      />

      <BatchPrintModal
        isOpen={batchPrintOpen}
        onClose={() => setBatchPrintOpen(false)}
        queue={batchQueue}
        products={products}
        onAddProduct={handleAddToBatch}
        onReorderQueue={setBatchQueue}
        onUpdateQuantity={handleUpdateBatchQuantity}
        onRemoveItem={handleRemoveBatchItem}
        onClearQueue={handleClearBatchQueue}
        templates={templates}
        activeTemplateId={activeTemplateId}
        onSelectTemplate={setActiveTemplateId}
        onToggleBulkPrice={handleToggleBulkPrice}
        activeStore={activeStore}
        printerSettings={printerSettings}
      />

      <ThermalPrinterSettingsModal
        isOpen={printerSettingsOpen}
        onClose={() => setPrinterSettingsOpen(false)}
        settings={printerSettings}
        onSaveSettings={(st) => storageService.savePrinterSettings(st)}
      />

      <TemplateEditorModal
        isOpen={templateEditorOpen}
        onClose={() => setTemplateEditorOpen(false)}
        templates={templates}
        activeTemplateId={activeTemplateId}
        onSaveTemplate={(tmpl) => storageService.saveTemplate(tmpl)}
        activeStore={activeStore}
      />

      <NotificationCenter
        isOpen={notificationsOpen}
        onClose={() => setNotificationsOpen(false)}
        alerts={alerts}
        onMarkAsRead={(id) => storageService.markAlertAsRead(id)}
        onMarkAllAsRead={() => storageService.markAllAlertsAsRead()}
        onClearAlerts={() => storageService.clearAlerts()}
        onQuickPrintFromAlert={(sku) => {
          const p = products.find((prod) => prod.sku === sku);
          if (p) {
            handleQuickPrint(p);
            setNotificationsOpen(false);
          }
        }}
      />

      <AuthModal
        isOpen={authModalOpen}
        onClose={() => setAuthModalOpen(false)}
        currentUser={currentUser}
        onSelectUser={(u) => storageService.setCurrentUser(u)}
        stores={stores}
      />

      <DeployGuideModal
        isOpen={deployGuideOpen}
        onClose={() => setDeployGuideOpen(false)}
      />

      <ProductFormModal
        isOpen={productFormOpen}
        onClose={() => {
          setProductFormOpen(false);
          setEditingProduct(null);
        }}
        onSave={handleSaveProduct}
        onDelete={handleDeleteProduct}
        productToEdit={editingProduct}
        stores={stores}
        activeStoreId={activeStore.id}
      />

      <StockAdjustModal
        isOpen={stockAdjustOpen}
        onClose={() => {
          setStockAdjustOpen(false);
          setAdjustingProduct(null);
        }}
        product={adjustingProduct}
        activeStore={activeStore}
        onConfirmAdjust={(prodId, stId, newQty, reason) => {
          storageService.adjustStock(prodId, stId, newQty, reason, currentUser.name);
          audioService.playPrintCompleteChime();
        }}
      />

      {productImportOpen && (
        <ProductImportModal
          isOpen={productImportOpen}
          onClose={() => setProductImportOpen(false)}
          stores={stores}
          activeStoreId={activeStore.id}
          existingProducts={products}
          onImportComplete={async (imported, targetStoreId, updateExisting, replaceAllLocal, onProgress) => {
            const res = await storageService.importProductsTransactional(
              imported,
              targetStoreId,
              updateExisting,
              replaceAllLocal,
              true,
              onProgress
            );
            if (res.ok && res.products) {
              const byId = new Map<string, Product>();
              const bySku = new Map<string, Product>();
              res.products.forEach((p) => {
                byId.set(p.id, p);
                if (p.sku) bySku.set(p.sku.trim().toLowerCase(), p);
              });
              setBatchQueue((prev) =>
                prev.map((item) => {
                  const fresh =
                    byId.get(item.product.id) ||
                    (item.product.sku ? bySku.get(item.product.sku.trim().toLowerCase()) : undefined);
                  return fresh ? { ...item, product: fresh } : item;
                })
              );
              // Keep Barcode Scan-to-Count items synchronized with newly imported Excel master data
              setScanCounts((prev) => {
                const reconciled = storageService.reconcileScanCountsWithProducts(
                  prev,
                  res.products,
                  targetStoreId || activeStore.id
                );
                scanCountsRef.current = reconciled;
                return reconciled;
              });
            }
            return res;
          }}
        />
      )}
    </div>
  );
}
