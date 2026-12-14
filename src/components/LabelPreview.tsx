import React, { useEffect, useRef, useState } from 'react';
import JsBarcode from 'jsbarcode';
import { Product, LabelTemplateConfig, StoreLocation } from '../types';
import { sanitizeBarcodeValue } from '../services/storageService';
import { resolveJsBarcodeFormat } from '../utils/barcodeUtils';

// Format current live date as DD/MM/YYYY (e.g. 09/11/2026)
const formatLivePrintDate = (date: Date = new Date()): string => {
  const day = String(date.getDate()).padStart(2, '0');
  const month = String(date.getMonth() + 1).padStart(2, '0');
  const year = date.getFullYear();
  return `${day}/${month}/${year}`;
};

// Adapt title font size cleanly by character count so the full product description always prints without ellipsis/truncation
const getAdaptiveFontPx = (textLength: number, basePx: number, minPx: number): number => {
  if (textLength <= 22) return basePx;
  if (textLength <= 34) return Math.max(minPx, basePx * 0.86);
  if (textLength <= 48) return Math.max(minPx, basePx * 0.76);
  if (textLength <= 64) return Math.max(minPx, basePx * 0.68);
  return minPx;
};

interface LabelPreviewProps {
  product: Product;
  template: LabelTemplateConfig;
  store?: StoreLocation;
  scale?: number; // Visual preview scaling factor (default 1)
  className?: string;
  isPrintMode?: boolean;
}

export const LabelPreview: React.FC<LabelPreviewProps> = ({
  product,
  template,
  store,
  scale = 1,
  className = '',
  isPrintMode = false,
}) => {
  const barcodeRef = useRef<SVGSVGElement | null>(null);
  const [livePrintDate, setLivePrintDate] = useState<string>(() => formatLivePrintDate());

  // Dimensions in mm converted to pixel preview for screen fidelity
  // 1 mm ≈ 3.78 px at standard 96 DPI screen
  const mmToPx = 3.78 * scale;
  const widthPx = template.widthMm * mmToPx;
  const heightPx = template.heightMm * mmToPx;
  const nameLen = (product.name || '').trim().length;
  const effectiveBarcodeHeightMm =
    template.type === 'supermarket_shelf' && nameLen > 42 && template.showBulkPrice
      ? Math.min(template.barcodeHeightMm || 13, 10.5)
      : template.barcodeHeightMm || 13;

  // Keep print date synced live with current system clock
  useEffect(() => {
    setLivePrintDate(formatLivePrintDate());
    const timer = setInterval(() => {
      setLivePrintDate(formatLivePrintDate());
    }, 30000);
    return () => clearInterval(timer);
  }, []);

  // Generate crisp dynamic barcode with JsBarcode
  useEffect(() => {
    if (!barcodeRef.current) return;
    const safeBarcode = sanitizeBarcodeValue(product.barcode, product.sku || product.name);
    const format = resolveJsBarcodeFormat(safeBarcode);

    const renderCode128Fallback = () => {
      if (!barcodeRef.current) return;
      JsBarcode(barcodeRef.current, safeBarcode, {
        format: 'CODE128',
        width: (safeBarcode.length >= 13 ? 1.3 : 1.35) * scale,
        height: effectiveBarcodeHeightMm * 2.35 * scale,
        displayValue: true,
        font: 'monospace',
        fontSize: 11 * scale,
        textMargin: 1.5 * scale,
        margin: 1 * scale,
        background: '#ffffff',
        lineColor: '#000000',
      });
    };

    try {
      let encodedValid = true;
      JsBarcode(barcodeRef.current, safeBarcode, {
        format,
        width: (format === 'CODE128' && safeBarcode.length >= 13 ? 1.3 : 1.5) * scale,
        height: effectiveBarcodeHeightMm * 2.35 * scale,
        displayValue: true,
        font: 'monospace',
        fontSize: 11.5 * scale,
        textMargin: 1.5 * scale,
        margin: 1 * scale,
        background: '#ffffff',
        lineColor: '#000000',
        valid: (isValid) => {
          encodedValid = isValid;
        },
      });
      if (!encodedValid && format !== 'CODE128') {
        renderCode128Fallback();
      }
    } catch {
      // Fallback to Code 128 if selected format fails
      try {
        renderCode128Fallback();
      } catch {
        // Silent fallback
      }
    }
  }, [product.barcode, product.sku, product.name, effectiveBarcodeHeightMm, scale]);

  // Format currency
  const formatMoney = (amount: number) => {
    return `${product.currency} ${amount.toLocaleString('id-ID')}`;
  };

  // 1. Supermarket Shelf Tag (Wider & Larger to fit physical retail price tag rail holder)
  if (template.type === 'supermarket_shelf') {
    const titleFontPx = getAdaptiveFontPx(nameLen, 12, 8) * scale;
    const unitPriceFontPx = (nameLen > 24 ? 17.5 : 19) * scale;
    return (
      <div
        className={`label-item relative bg-white border border-slate-300 shadow-sm overflow-hidden select-none font-sans text-slate-800 flex flex-col justify-between ${className}`}
        style={{
          width: isPrintMode ? `${template.widthMm}mm` : `${widthPx}px`,
          minHeight: isPrintMode ? `${template.heightMm}mm` : `${heightPx}px`,
          padding: `${4 * scale}px ${6 * scale}px`,
          boxSizing: 'border-box',
        }}
      >
        {/* Top: Full Product Name wrapped cleanly so customers see complete size & variant */}
        <div
          className="font-extrabold text-slate-800 tracking-tight uppercase whitespace-normal break-words shrink-0"
          style={{
            fontSize: `${titleFontPx}px`,
            lineHeight: 1.12,
            marginBottom: `${2 * scale}px`,
          }}
          title={product.name}
        >
          {product.name}
        </div>

        {/* Middle-Right: Bold Red Multi-Tier Price */}
        <div className="flex flex-col items-end justify-center my-0.5 shrink-0">
          {/* Unit Price */}
          <div className="flex items-baseline gap-1 leading-none">
            <span
              className="font-extrabold tracking-tight"
              style={{
                color: template.primaryPriceColor || '#dc2626',
                fontSize: `${unitPriceFontPx}px`,
              }}
            >
              {formatMoney(product.pricing.unitPrice)}
            </span>
            <span
              className="font-semibold text-slate-600 uppercase"
              style={{ fontSize: `${10.5 * scale}px` }}
            >
              / {product.pricing.unitLabel} / {product.pricing.unitQuantity}
            </span>
          </div>

          {/* Bulk/Carton Price */}
          {template.showBulkPrice && product.pricing.bulkPrice && product.pricing.bulkLabel && (
            <div className="flex items-baseline gap-1 leading-none mt-1">
              <span
                className="font-bold tracking-tight"
                style={{
                  color: template.primaryPriceColor || '#dc2626',
                  fontSize: `${13.5 * scale}px`,
                }}
              >
                {formatMoney(product.pricing.bulkPrice)}
              </span>
              <span
                className="font-semibold text-slate-600 uppercase"
                style={{ fontSize: `${9.5 * scale}px` }}
              >
                / {product.pricing.bulkLabel} / {product.pricing.bulkQuantity || 1}
              </span>
            </div>
          )}
        </div>

        {/* Bottom: Barcode on left + SKU & Effective Date on right (flex child prevents overlap with long titles) */}
        <div className="flex items-end justify-between gap-1 shrink-0 mt-auto">
          <div className="flex-shrink-0">
            <svg ref={barcodeRef} className="block -ml-1" />
          </div>

          <div
            className="flex flex-col items-end justify-end text-slate-600 font-mono text-right pb-0.5 leading-tight shrink-0"
            style={{ fontSize: `${9.5 * scale}px` }}
          >
            {template.showSku && (
              <span className="font-bold tracking-wide text-slate-800">{product.sku}</span>
            )}
            {template.showDate && (
              <span
                className="text-slate-600 font-semibold mt-0.5"
                style={{ fontSize: `${8.5 * scale}px` }}
              >
                {livePrintDate}
              </span>
            )}
          </div>
        </div>
      </div>
    );
  }

  // 2. Promotional & Clearance Tag (Yellow / Red Banner)
  if (template.type === 'promo_clearance_shelf') {
    const promo = product.promotionalDiscount;
    const promoTitleFontPx = getAdaptiveFontPx(nameLen, 10, 7.5) * scale;
    return (
      <div
        className={`label-item relative bg-white border-2 border-red-500 shadow-sm overflow-hidden select-none font-sans text-slate-800 flex flex-col justify-between ${className}`}
        style={{
          width: isPrintMode ? `${template.widthMm}mm` : `${widthPx}px`,
          minHeight: isPrintMode ? `${template.heightMm}mm` : `${heightPx}px`,
          padding: `${2 * scale}px ${4 * scale}px`,
          boxSizing: 'border-box',
        }}
      >
        {/* Yellow Promo Ribbon */}
        <div className="bg-amber-400 text-slate-900 font-black tracking-wider uppercase text-center py-0.5 text-[9px] -mx-1 -mt-1 mb-0.5 shrink-0">
          ★ {promo?.promoLabel || 'SPECIAL PROMOTION'} ★
        </div>

        <div className="flex justify-between items-start gap-1 shrink-0">
          <div
            className="font-bold text-slate-800 uppercase whitespace-normal break-words flex-1 min-w-0"
            style={{ fontSize: `${promoTitleFontPx}px`, lineHeight: 1.12 }}
            title={product.name}
          >
            {product.name}
          </div>
          {promo && (
            <span className="bg-red-600 text-white font-extrabold text-[9px] px-1 rounded shrink-0">
              -{promo.discountPercent}%
            </span>
          )}
        </div>

        <div className="flex justify-between items-center my-0.5 shrink-0">
          <div>
            {promo && (
              <div className="text-[9px] text-slate-400 line-through">
                {formatMoney(promo.originalPrice)}
              </div>
            )}
            <div className="text-[17px] font-black text-red-600 leading-none">
              {formatMoney(product.pricing.unitPrice)}
            </div>
          </div>

          <div className="text-right text-[8px] text-slate-500">
            <div>PER {product.pricing.unitLabel}</div>
            {template.showBulkPrice && product.pricing.bulkPrice && (
              <div className="font-semibold text-slate-700">
                {formatMoney(product.pricing.bulkPrice)}/{product.pricing.bulkLabel}
              </div>
            )}
          </div>
        </div>

        <div className="flex justify-between items-end mt-0.5 shrink-0">
          <svg ref={barcodeRef} className="block -ml-1" />
          <div className="text-right font-mono text-[8px] text-slate-500">
            <div>SKU: {product.sku}</div>
            <div>{livePrintDate}</div>
          </div>
        </div>
      </div>
    );
  }

  // 3. Compact Tag (40mm x 20mm) for Jewelry, Small Gadgets, Cables
  if (template.type === 'compact_tag_40x20') {
    const compactTitleFontPx = getAdaptiveFontPx(nameLen, 9, 6.5) * scale;
    return (
      <div
        className={`label-item relative bg-white border border-slate-300 shadow-sm overflow-hidden select-none font-sans text-slate-900 flex flex-col justify-between ${className}`}
        style={{
          width: isPrintMode ? `${template.widthMm}mm` : `${widthPx}px`,
          minHeight: isPrintMode ? `${template.heightMm}mm` : `${heightPx}px`,
          padding: `${2 * scale}px ${3 * scale}px`,
          boxSizing: 'border-box',
        }}
      >
        <div
          className="font-bold uppercase whitespace-normal break-words shrink-0"
          style={{ fontSize: `${compactTitleFontPx}px`, lineHeight: 1.08 }}
          title={product.name}
        >
          {product.name}
        </div>
        <div className="flex justify-between items-center my-0.5 shrink-0">
          <span className="font-black text-[12px] text-slate-900">
            {formatMoney(product.pricing.unitPrice)}
          </span>
          <span className="font-mono text-[8px] text-slate-500">#{product.sku}</span>
        </div>
        <div className="flex justify-center -mt-0.5 shrink-0">
          <svg ref={barcodeRef} className="block" />
        </div>
      </div>
    );
  }

  // 4. Warehouse Box / Bin Label (100mm x 70mm)
  if (template.type === 'warehouse_box_100x70') {
    return (
      <div
        className={`label-item relative bg-white border-2 border-slate-800 shadow-sm overflow-hidden select-none font-sans text-slate-900 flex flex-col justify-between ${className}`}
        style={{
          width: isPrintMode ? `${template.widthMm}mm` : `${widthPx}px`,
          minHeight: isPrintMode ? `${template.heightMm}mm` : `${heightPx}px`,
          padding: `${8 * scale}px`,
          boxSizing: 'border-box',
        }}
      >
        <div className="flex justify-between items-center border-b-2 border-slate-800 pb-1 mb-2 shrink-0">
          <span className="font-black text-sm uppercase tracking-wider">
            {store?.name || 'CENTRAL WAREHOUSE LOGISTICS'}
          </span>
          <span className="bg-slate-900 text-white font-bold text-xs px-2 py-0.5 rounded">
            BIN: {product.locationBin || 'A-01-01'}
          </span>
        </div>

        <div className="text-base font-black uppercase whitespace-normal break-words leading-tight mb-1 shrink-0">
          {product.name}
        </div>
        <div className="text-xs text-slate-600 mb-2 shrink-0">
          DEPT: {product.department} | BRAND: {product.brand}
        </div>

        <div className="grid grid-cols-2 gap-2 border-y border-slate-300 py-2 my-2 shrink-0">
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase">Unit Price</div>
            <div className="text-lg font-black text-slate-900">
              {formatMoney(product.pricing.unitPrice)} / {product.pricing.unitLabel}
            </div>
          </div>
          <div>
            <div className="text-[10px] text-slate-500 font-bold uppercase">Carton Master Price</div>
            <div className="text-lg font-black text-slate-900">
              {product.pricing.bulkPrice ? formatMoney(product.pricing.bulkPrice) : 'N/A'}
              <span className="text-xs font-normal text-slate-500">
                {' '}
                ({product.pricing.bulkQuantity || 1} {product.pricing.unitLabel})
              </span>
            </div>
          </div>
        </div>

        <div className="flex justify-between items-end pt-2 shrink-0">
          <svg ref={barcodeRef} className="block" />
          <div className="text-right font-mono text-xs">
            <div className="font-bold">SKU: {product.sku}</div>
            <div className="text-slate-500">DATE: {livePrintDate}</div>
          </div>
        </div>
      </div>
    );
  }

  // 5. Standard Retail Label (50mm x 30mm)
  const standardTitleFontPx = getAdaptiveFontPx(nameLen, 10, 7.5) * scale;
  return (
    <div
      className={`label-item relative bg-white border border-slate-300 shadow-sm overflow-hidden select-none font-sans text-slate-900 flex flex-col justify-between ${className}`}
      style={{
        width: isPrintMode ? `${template.widthMm}mm` : `${widthPx}px`,
        minHeight: isPrintMode ? `${template.heightMm}mm` : `${heightPx}px`,
        padding: `${3 * scale}px ${4 * scale}px`,
        boxSizing: 'border-box',
      }}
    >
      {template.showStoreName && (
        <div className="text-[8px] font-bold text-slate-500 uppercase tracking-wider text-center border-b border-slate-200 pb-0.5 mb-0.5 shrink-0">
          {store?.name || 'AMAN RETAIL STORE'}
        </div>
      )}

      <div
        className="font-bold text-slate-800 uppercase whitespace-normal break-words shrink-0"
        style={{ fontSize: `${standardTitleFontPx}px`, lineHeight: 1.12 }}
        title={product.name}
      >
        {product.name}
      </div>

      <div className="flex justify-between items-baseline mt-0.5 shrink-0">
        <span className="font-black text-[15px] text-slate-900 leading-none">
          {formatMoney(product.pricing.unitPrice)}
        </span>
        <span className="text-[9px] text-slate-500 font-medium uppercase">
          / {product.pricing.unitLabel}
        </span>
      </div>

      <div className="flex justify-between items-end mt-0.5 shrink-0">
        <svg ref={barcodeRef} className="block -ml-1" />
        <div className="text-right font-mono text-[8px] text-slate-500 pb-0.5">
          {template.showSku && <div>{product.sku}</div>}
          {template.showDate && <div>{livePrintDate}</div>}
        </div>
      </div>
    </div>
  );
};
