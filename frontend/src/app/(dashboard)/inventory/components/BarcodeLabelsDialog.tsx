'use client';

import React, { useMemo, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { toast } from 'sonner';
import { Barcode, FileDown, Loader2, Minus, Plus, Search, Trash2, Wand2 } from 'lucide-react';
import api from '@/lib/api';
import { parseAxiosError } from '@/lib/errorMapper';
import { generateInternalBarcode, renderBarcodePng } from '@/lib/barcode';
import { cn } from '@/lib/utils';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { ProductImage } from '@/components/ProductImage';
import { Product } from '../types';

const MAX_RESULTS = 50;

/** Tamaños de etiqueta (mm): los más comunes en hojas de etiquetas adheribles */
const LABEL_SIZES = {
  small: { label: 'Chica · 50 × 25 mm', width: 50, height: 25, nameSize: 8, priceSize: 10 },
  medium: { label: 'Mediana · 63.5 × 38 mm', width: 63.5, height: 38.1, nameSize: 11, priceSize: 14 },
  large: { label: 'Grande · 100 × 50 mm', width: 100, height: 50, nameSize: 16, priceSize: 20 },
} as const;
type LabelSize = keyof typeof LABEL_SIZES;

const PAPERS = {
  letter: { label: 'Carta', format: 'letter' as const, width: 215.9, height: 279.4 },
  a4: { label: 'A4', format: 'a4' as const, width: 210, height: 297 },
};
type Paper = keyof typeof PAPERS;

const PAGE_MARGIN = 8;
const GAP = 2;

interface Selected {
  product: Product;
  copies: number;
}

interface BarcodeLabelsDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Códigos que se asignaron a productos que no tenían, para reflejarlos en la tabla */
  onBarcodesAssigned?: (updates: Array<{ id: string; barcode: string }>) => void;
}

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const money = (n: number) => `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

/**
 * Etiquetas con código de barras: se eligen los productos (p. ej. los de granel), a los que no tienen
 * código se les asigna uno interno, y se descarga un PDF con las etiquetas acomodadas en la hoja.
 */
export function BarcodeLabelsDialog({ open, onOpenChange, onBarcodesAssigned }: BarcodeLabelsDialogProps) {
  const { data: catalog } = useSWR<Product[]>(open ? '/products' : null);
  const products = useMemo(() => catalog ?? [], [catalog]);

  const [search, setSearch] = useState('');
  const [onlyWithoutCode, setOnlyWithoutCode] = useState(false);
  const [selected, setSelected] = useState<Selected[]>([]);
  const [size, setSize] = useState<LabelSize>('medium');
  const [paper, setPaper] = useState<Paper>('letter');
  const [showName, setShowName] = useState(true);
  const [showPrice, setShowPrice] = useState(true);
  const [isGenerating, setIsGenerating] = useState(false);

  const selectedIds = useMemo(() => new Set(selected.map((s) => s.product.id)), [selected]);
  // El catálogo al día (por si el código se asignó en otra pantalla)
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  const results = useMemo(() => {
    const q = normalize(search.trim());
    const matches = products.filter((p) => {
      if (selectedIds.has(p.id)) return false;
      if (onlyWithoutCode && p.barcode) return false;
      if (!q) return true;
      return normalize(`${p.name} ${p.barcode ?? ''} ${p.category ?? ''}`).includes(q);
    });
    return { total: matches.length, shown: matches.slice(0, MAX_RESULTS), all: matches };
  }, [products, search, onlyWithoutCode, selectedIds]);

  const add = (list: Product[]) => setSelected((prev) => [...prev, ...list.map((product) => ({ product, copies: 1 }))]);
  const setCopies = (id: string, copies: number) =>
    setSelected((prev) => prev.map((s) => (s.product.id === id ? { ...s, copies: Math.max(1, Math.min(500, copies || 1)) } : s)));
  const remove = (id: string) => setSelected((prev) => prev.filter((s) => s.product.id !== id));

  const current = (s: Selected) => productById.get(s.product.id) ?? s.product;
  const withoutCode = selected.filter((s) => !current(s).barcode);
  const totalLabels = selected.reduce((sum, s) => sum + s.copies, 0);

  const { width: labelW, height: labelH, nameSize, priceSize } = LABEL_SIZES[size];
  const page = PAPERS[paper];
  const columns = Math.max(1, Math.floor((page.width - 2 * PAGE_MARGIN + GAP) / (labelW + GAP)));
  const rowsPerPage = Math.max(1, Math.floor((page.height - 2 * PAGE_MARGIN + GAP) / (labelH + GAP)));
  const perPage = columns * rowsPerPage;
  const pages = Math.ceil(totalLabels / perPage) || 0;

  /** Asigna y guarda un código interno a los elegidos que no tienen; devuelve el código de cada uno */
  const assignMissingCodes = async () => {
    const taken = new Set<string>();
    products.forEach((p) => {
      if (p.barcode) taken.add(p.barcode);
      p.barcodes?.forEach((b) => taken.add(b.barcode));
    });
    const assigned: Array<{ id: string; barcode: string }> = [];
    try {
      for (const s of withoutCode) {
        const barcode = generateInternalBarcode(taken);
        await api.patch(`/products/${s.product.id}`, { barcode });
        taken.add(barcode);
        assigned.push({ id: s.product.id, barcode });
      }
    } finally {
      if (assigned.length) {
        onBarcodesAssigned?.(assigned);
        void mutate('/products');
      }
    }
    return new Map(assigned.map((a) => [a.id, a.barcode]));
  };

  const handleGenerate = async () => {
    if (!selected.length) return;
    setIsGenerating(true);
    try {
      const assigned = withoutCode.length ? await assignMissingCodes() : new Map<string, string>();
      if (assigned.size) toast.success(`Se asignó código a ${assigned.size} producto(s).`);

      const { jsPDF } = await import('jspdf');
      const doc = new jsPDF({ unit: 'mm', format: page.format, orientation: 'portrait' });
      const padding = Math.min(2.5, labelH * 0.08);
      const pt = 0.3528; // mm por punto tipográfico

      let index = 0;
      for (const s of selected) {
        const product = current(s);
        const code = product.barcode || assigned.get(product.id);
        if (!code) continue;
        const image = renderBarcodePng(code);
        for (let copy = 0; copy < s.copies; copy++) {
          if (index > 0 && index % perPage === 0) doc.addPage();
          const slot = index % perPage;
          const x = PAGE_MARGIN + (slot % columns) * (labelW + GAP);
          const y = PAGE_MARGIN + Math.floor(slot / columns) * (labelH + GAP);

          // Borde tenue como guía de corte
          doc.setDrawColor(210);
          doc.setLineDashPattern([1, 1], 0);
          doc.rect(x, y, labelW, labelH);
          doc.setLineDashPattern([], 0);

          let top = y + padding;
          let bottom = y + labelH - padding;
          if (showName) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(nameSize);
            doc.setTextColor(20);
            const lines = (doc.splitTextToSize(product.name, labelW - 2 * padding) as string[]).slice(0, 2);
            doc.text(lines, x + labelW / 2, top + nameSize * pt, { align: 'center' });
            top += lines.length * nameSize * pt * 1.15 + 0.8;
          }
          if (showPrice) {
            doc.setFont('helvetica', 'bold');
            doc.setFontSize(priceSize);
            doc.setTextColor(0);
            const unit = product.unitType === 'WEIGHT' ? ' /kg' : '';
            doc.text(`${money(product.sellPrice)}${unit}`, x + labelW / 2, bottom, { align: 'center' });
            bottom -= priceSize * pt + 0.8;
          }

          // El código ocupa lo que queda, sin deformarse
          const maxW = labelW - 2 * padding;
          const maxH = Math.max(4, bottom - top);
          const ratio = image.width / image.height;
          const imgW = Math.min(maxW, maxH * ratio);
          const imgH = imgW / ratio;
          doc.addImage(image.dataUrl, 'PNG', x + (labelW - imgW) / 2, top + (maxH - imgH) / 2, imgW, imgH);
          index++;
        }
      }

      doc.save('etiquetas.pdf');
      toast.success(`PDF listo: ${index} etiqueta(s) en ${Math.ceil(index / perPage)} hoja(s).`);
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo generar el PDF de etiquetas.'));
    } finally {
      setIsGenerating(false);
    }
  };

  const selectClass =
    'h-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold text-slate-700 dark:text-slate-200 cursor-pointer';

  return (
    <Dialog open={open} onOpenChange={(next) => !isGenerating && onOpenChange(next)}>
      <DialogContent className="flex flex-col gap-0 overflow-hidden p-0 max-w-[calc(100%-2.5rem)] sm:max-w-[min(60rem,calc(100%-4rem))] md:max-w-[min(60rem,calc(100%-4rem))] h-[calc(100dvh-6rem)] lg:h-[min(44rem,calc(100dvh-4rem))] rounded-2xl bg-white dark:bg-slate-900">
        <DialogHeader className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800">
          <DialogTitle className="font-black text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Barcode className="h-4 w-4 text-indigo-600" /> Etiquetas con código de barras
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            Elige los productos y cuántas etiquetas de cada uno. A los que no tienen código se les asigna uno
            interno (empieza con 20) y queda guardado para venderlos con el lector.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 grid grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-1 lg:grid-cols-2">
          {/* BUSCADOR */}
          <section className="min-h-0 flex flex-col gap-2 p-3 border-b lg:border-b-0 lg:border-r border-slate-100 dark:border-slate-800">
            <div className="relative">
              <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
              <input
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                type="search"
                autoComplete="off"
                placeholder="Buscar por nombre, código o categoría…"
                className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm lg:text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/30"
              />
            </div>
            <div className="flex items-center justify-between gap-2">
              <label className="flex items-center gap-2 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                <input type="checkbox" checked={onlyWithoutCode} onChange={(e) => setOnlyWithoutCode(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
                Solo sin código
              </label>
              {results.total > 0 && (
                <button
                  type="button"
                  onClick={() => add(results.all)}
                  className="text-[11px] font-black text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer"
                >
                  Agregar los {results.total}
                </button>
              )}
            </div>
            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-slate-100 dark:border-slate-800">
              {results.total === 0 ? (
                <p className="p-6 text-center text-xs font-bold text-slate-400">Ningún producto coincide.</p>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {results.shown.map((p) => (
                    <li key={p.id}>
                      <button
                        type="button"
                        onClick={() => add([p])}
                        className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-indigo-50 dark:hover:bg-indigo-950/30 cursor-pointer"
                      >
                        <ProductImage imageUrl={p.imageUrl} className="h-9 w-9 shrink-0 rounded-lg border border-slate-100 dark:border-slate-800" iconClassName="h-4 w-4" />
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{p.name}</p>
                          <p className="text-[10px] font-semibold text-slate-400 truncate">
                            {p.barcode ? <span className="font-mono">{p.barcode}</span> : <span className="text-amber-600">Sin código</span>}
                            {p.unitType === 'WEIGHT' ? ' · Granel' : ''}
                            {p.category ? ` · ${p.category}` : ''}
                          </p>
                        </div>
                        <Plus className="h-4 w-4 shrink-0 text-indigo-500" />
                      </button>
                    </li>
                  ))}
                  {results.total > results.shown.length && (
                    <li className="px-3 py-2 text-[10px] font-semibold text-slate-400 text-center">
                      Mostrando {results.shown.length} de {results.total}. Escribe más para filtrar.
                    </li>
                  )}
                </ul>
              )}
            </div>
          </section>

          {/* ELEGIDOS Y FORMATO */}
          <section className="min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-800">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                Para imprimir · {selected.length} producto(s) · {totalLabels} etiqueta(s)
              </p>
              {selected.length > 0 && (
                <button
                  type="button"
                  onClick={() => setSelected([])}
                  disabled={isGenerating}
                  className="text-[11px] font-bold text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                >
                  Vaciar
                </button>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {selected.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-400">
                  <Barcode className="h-8 w-8" />
                  <p className="text-xs font-bold">Toca un producto de la lista para agregarlo.</p>
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {selected.map((s) => {
                    const product = current(s);
                    return (
                      <li key={product.id} className="flex items-center gap-2.5 px-3 py-2">
                        <div className="min-w-0 flex-1">
                          <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{product.name}</p>
                          <p className="text-[10px] font-semibold text-slate-400 truncate">
                            {product.barcode ? (
                              <span className="font-mono">{product.barcode}</span>
                            ) : (
                              <span className="inline-flex items-center gap-1 text-amber-600 dark:text-amber-400 font-bold">
                                <Wand2 className="h-3 w-3" /> Se le asignará un código
                              </span>
                            )}
                            {' · '}
                            {money(product.sellPrice)}
                          </p>
                        </div>
                        <div className="flex items-center shrink-0">
                          <button
                            type="button"
                            onClick={() => setCopies(product.id, s.copies - 1)}
                            aria-label="Una etiqueta menos"
                            className="h-8 w-8 rounded-l-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Minus className="h-3.5 w-3.5" />
                          </button>
                          <input
                            value={s.copies}
                            onChange={(e) => setCopies(product.id, parseInt(e.target.value, 10))}
                            onFocus={(e) => e.target.select()}
                            inputMode="numeric"
                            aria-label={`Etiquetas de ${product.name}`}
                            className="h-8 w-12 border-y border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-xs font-black tabular-nums outline-none"
                          />
                          <button
                            type="button"
                            onClick={() => setCopies(product.id, s.copies + 1)}
                            aria-label="Una etiqueta más"
                            className="h-8 w-8 rounded-r-lg border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer"
                          >
                            <Plus className="h-3.5 w-3.5" />
                          </button>
                        </div>
                        <button
                          type="button"
                          onClick={() => remove(product.id)}
                          title="Quitar"
                          className="h-8 w-8 shrink-0 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer"
                        >
                          <Trash2 className="h-4 w-4" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            <div className="shrink-0 border-t border-slate-100 dark:border-slate-800 p-3 space-y-2">
              <div className="flex flex-wrap items-center gap-2">
                <select value={size} onChange={(e) => setSize(e.target.value as LabelSize)} className={selectClass} aria-label="Tamaño de etiqueta">
                  {Object.entries(LABEL_SIZES).map(([value, { label }]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
                <select value={paper} onChange={(e) => setPaper(e.target.value as Paper)} className={selectClass} aria-label="Hoja">
                  {Object.entries(PAPERS).map(([value, { label }]) => (
                    <option key={value} value={value}>
                      Hoja {label}
                    </option>
                  ))}
                </select>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={showName} onChange={(e) => setShowName(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
                  Nombre
                </label>
                <label className="flex items-center gap-1.5 text-xs font-bold text-slate-600 dark:text-slate-300 cursor-pointer">
                  <input type="checkbox" checked={showPrice} onChange={(e) => setShowPrice(e.target.checked)} className="h-4 w-4 accent-indigo-600" />
                  Precio
                </label>
              </div>
              <div className="flex items-center gap-2">
                <p className="flex-1 min-w-0 text-[11px] font-semibold text-slate-500">
                  {columns} × {rowsPerPage} = {perPage} por hoja
                  {totalLabels > 0 && ` · ${pages} hoja(s)`}
                </p>
                <button
                  type="button"
                  onClick={() => onOpenChange(false)}
                  disabled={isGenerating}
                  className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                >
                  Cerrar
                </button>
                <button
                  type="button"
                  onClick={() => void handleGenerate()}
                  disabled={!selected.length || isGenerating}
                  className={cn(
                    'h-10 px-4 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black shadow-md flex items-center gap-2 cursor-pointer whitespace-nowrap',
                    'disabled:opacity-40 disabled:shadow-none disabled:cursor-not-allowed'
                  )}
                >
                  {isGenerating ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileDown className="h-4 w-4" />}
                  Descargar PDF
                </button>
              </div>
            </div>
          </section>
        </div>
      </DialogContent>
    </Dialog>
  );
}
