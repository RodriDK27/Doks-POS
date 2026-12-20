'use client';

import React, { useMemo, useState } from 'react';
import useSWR, { mutate } from 'swr';
import { toast } from 'sonner';
import { Check, CheckCheck, CheckCircle2, HelpCircle, ImageIcon, Loader2, PackageX, Pencil, Search, Sparkles, Truck } from 'lucide-react';
import api from '@/lib/api';
import { cn } from '@/lib/utils';
import { parseAxiosError } from '@/lib/errorMapper';
import { getProductImageSrc } from '@/lib/productImages';
import { useAuthStore } from '@/store/useAuthStore';
import { Dialog, DialogContent, DialogTitle } from '@/components/ui/dialog';
import { ListPagination, usePagination } from '@/components/ListPagination';
import { ModulePageHeader } from '../inventory/components/ModulePageHeader';
import { Product } from '../pos/types';
import { PendingPurchase, PendingPurchaseCard } from './PendingPurchases';

interface Candidate {
  id: string;
  name: string;
  sellPrice: number;
  imageUrl?: string | null;
  stock: number;
}

interface PendingItem {
  id: string;
  saleId: number;
  soldAt: string;
  productName: string;
  pendingFamily: string | null;
  price: number;
  quantity: number;
  total: number;
  candidates: Candidate[];
  suggestedProductId: string | null;
}

const money = (n: number) => `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;

function formatSoldAt(iso: string): string {
  const date = new Date(iso);
  const time = date.toLocaleTimeString('es-MX', { hour: 'numeric', minute: '2-digit' });
  const today = new Date();
  const yesterday = new Date();
  yesterday.setDate(today.getDate() - 1);
  if (date.toDateString() === today.toDateString()) return `Hoy ${time}`;
  if (date.toDateString() === yesterday.toDateString()) return `Ayer ${time}`;
  return `${date.toLocaleDateString('es-MX', { day: 'numeric', month: 'short' })} ${time}`;
}

function Thumb({ imageUrl, alt }: { imageUrl?: string | null; alt: string }) {
  const src = getProductImageSrc(imageUrl);
  if (!src) {
    return (
      <div className="h-10 w-10 rounded-lg bg-slate-100 dark:bg-slate-800 flex items-center justify-center shrink-0">
        <ImageIcon className="h-4 w-4 text-slate-400" />
      </div>
    );
  }
  // eslint-disable-next-line @next/next/no-img-element -- la foto viene del backend en otro dominio, ya optimizada
  return <img src={src} alt={alt} crossOrigin="anonymous" loading="lazy" className="h-10 w-10 rounded-lg object-contain bg-white shrink-0" />;
}

interface PendingCardProps {
  item: PendingItem;
  allProducts: Product[];
  onDone: () => void;
}

function PendingCard({ item, allProducts, onDone }: PendingCardProps) {
  const [selectedId, setSelectedId] = useState<string | null>(item.suggestedProductId);
  const [search, setSearch] = useState('');
  const [busy, setBusy] = useState<'resolve' | 'dismiss' | null>(null);

  // Sin familia ("Otro producto") o si no está entre las variantes: se busca en todo el catálogo
  const searchResults = useMemo(() => {
    const q = search.trim().toLowerCase();
    if (q.length < 2) return [];
    return allProducts
      .filter((p) => p.name.toLowerCase().includes(q) || p.barcode?.toLowerCase() === q)
      .slice(0, 8);
  }, [search, allProducts]);

  const options: Candidate[] = useMemo(() => {
    const extra = searchResults.filter((p) => !item.candidates.some((c) => c.id === p.id));
    return [...item.candidates, ...extra];
  }, [item.candidates, searchResults]);

  const selected = options.find((o) => o.id === selectedId) ?? allProducts.find((p) => p.id === selectedId);

  const resolve = async () => {
    if (!selectedId) return;
    setBusy('resolve');
    try {
      await api.post(`/sales/items/${item.id}/resolve`, { productId: selectedId });
      toast.success(`Aclarado: ${selected?.name ?? 'producto'} (se descontó del inventario)`);
      onDone();
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo aclarar el artículo.'));
    } finally {
      setBusy(null);
    }
  };

  const dismiss = async () => {
    setBusy('dismiss');
    try {
      await api.post(`/sales/items/${item.id}/dismiss`);
      toast.success('Se envió a Solicitudes para darlo de alta');
      onDone();
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo descartar el artículo.'));
    } finally {
      setBusy(null);
    }
  };

  return (
    <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4 space-y-3">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="text-sm font-black text-slate-800 dark:text-slate-100 truncate">
            {item.pendingFamily ?? item.productName}
          </p>
          <p className="text-xs font-semibold text-slate-500 dark:text-slate-400">
            {formatSoldAt(item.soldAt)} · Venta #{item.saleId}
            {!item.pendingFamily && ' · "Otro producto"'}
          </p>
        </div>
        <div className="text-right shrink-0">
          <p className="text-base font-black text-slate-800 dark:text-slate-100 tabular-nums">{money(item.price)}</p>
          {item.quantity !== 1 && (
            <p className="text-xs font-bold text-slate-500 tabular-nums">× {item.quantity} = {money(item.total)}</p>
          )}
        </div>
      </div>

      {options.length > 0 && (
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
          {options.map((option) => {
            const isSelected = option.id === selectedId;
            const isSuggested = option.id === item.suggestedProductId;
            const priceMatches = Math.abs(option.sellPrice - item.price) < 0.005;
            return (
              <button
                key={option.id}
                type="button"
                onClick={() => setSelectedId(option.id)}
                className={cn(
                  'flex items-center gap-2.5 rounded-xl border p-2 text-left transition-colors cursor-pointer',
                  isSelected
                    ? 'border-indigo-500 bg-indigo-50 dark:bg-indigo-950/40 ring-2 ring-indigo-500/20'
                    : 'border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800/60'
                )}
              >
                <Thumb imageUrl={option.imageUrl} alt={option.name} />
                <div className="min-w-0 flex-1">
                  <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{option.name}</p>
                  <p className={cn('text-[11px] font-semibold tabular-nums', priceMatches ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-500')}>
                    {money(option.sellPrice)} · {option.stock} en existencia
                  </p>
                </div>
                {isSuggested && (
                  <span className="flex items-center gap-1 rounded-full bg-emerald-100 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 px-2 py-0.5 text-[10px] font-black uppercase shrink-0">
                    <Sparkles className="h-3 w-3" /> Sugerido
                  </span>
                )}
                {isSelected && <Check className="h-4 w-4 text-indigo-600 shrink-0" />}
              </button>
            );
          })}
        </div>
      )}

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={item.pendingFamily ? 'Buscar otro producto…' : 'Buscar el producto…'}
          className="w-full h-9 rounded-xl border border-slate-200 dark:border-slate-800 bg-transparent pl-9 pr-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/30"
        />
      </div>

      <div className="flex flex-col-reverse sm:flex-row sm:justify-end gap-2">
        <button
          type="button"
          onClick={() => void dismiss()}
          disabled={busy !== null}
          className="h-9 px-3 rounded-xl text-xs font-bold text-slate-600 dark:text-slate-300 border border-slate-200 dark:border-slate-800 hover:bg-slate-50 dark:hover:bg-slate-800 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50"
          title="Se cierra sin descontar inventario y se agrega a Solicitudes"
        >
          {busy === 'dismiss' ? <Loader2 className="h-4 w-4 animate-spin" /> : <PackageX className="h-4 w-4" />}
          No está en el catálogo
        </button>
        <button
          type="button"
          onClick={() => void resolve()}
          disabled={!selectedId || busy !== null}
          className="h-9 px-4 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed"
        >
          {busy === 'resolve' ? <Loader2 className="h-4 w-4 animate-spin" /> : <Check className="h-4 w-4" />}
          {selected ? `Confirmar: ${selected.name}` : 'Elige el producto'}
        </button>
      </div>
    </div>
  );
}

const tableHead = 'px-3 py-2 text-left text-[10px] font-black uppercase tracking-wider text-slate-400 whitespace-nowrap';
const tableCell = 'px-3 py-2 text-xs font-semibold text-slate-700 dark:text-slate-200 align-middle';
const rowButton =
  'h-8 px-2.5 rounded-lg text-[11px] font-black inline-flex items-center gap-1 cursor-pointer disabled:opacity-50 disabled:cursor-not-allowed whitespace-nowrap';

/**
 * Bandeja "Por aclarar" del modo abuela, en dos tablas:
 * - Ventas cobradas sin saber el producto exacto ("No sé cuál" y "Otro producto"): cada renglón trae el
 *   producto sugerido; se aclara uno por uno o todos de una vez. "Editar" abre la búsqueda completa.
 * - Pagos a proveedores hechos sin productos: "Editar pago" abre la captura de lo que llegó (con la foto
 *   de la nota) y "Aclarar" lo da por revisado sin mover inventario.
 */
export default function ReviewPage() {
  const role = useAuthStore((s) => s.role);
  const isAdmin = role === 'ADMIN';
  const { data: items, isLoading } = useSWR<PendingItem[]>(isAdmin ? '/sales/pending-review' : null);
  const { data: products } = useSWR<Product[]>(isAdmin ? '/products' : null);
  const { data: purchases } = useSWR<PendingPurchase[]>(isAdmin ? '/purchases/pending-detail' : null);

  // Producto elegido en cada venta; sin tocarlo, el sugerido
  const [choices, setChoices] = useState<Record<string, string>>({});
  const [editingItem, setEditingItem] = useState<PendingItem | null>(null);
  const [editingPurchase, setEditingPurchase] = useState<PendingPurchase | null>(null);
  const [busyIds, setBusyIds] = useState<Set<string>>(new Set());
  const [bulk, setBulk] = useState<'sales' | 'purchases' | null>(null);

  const salesPage = usePagination(items ?? []);
  const purchasesPage = usePagination(purchases ?? []);

  const refresh = () => {
    void mutate('/sales/pending-review');
    void mutate('/sales/pending-review/count');
    void mutate('/products');
    void mutate('/requested-products');
  };

  const refreshPurchases = () => {
    void mutate('/purchases/pending-detail');
    void mutate('/purchases/pending-detail/count');
    void mutate('/products');
  };

  const setBusy = (id: string, value: boolean) =>
    setBusyIds((prev) => {
      const next = new Set(prev);
      if (value) next.add(id);
      else next.delete(id);
      return next;
    });

  const choiceFor = (item: PendingItem) => choices[item.id] ?? item.suggestedProductId ?? '';
  const productName = (id: string) => products?.find((p) => p.id === id)?.name ?? 'producto';

  const resolveItem = async (item: PendingItem, productId: string) => {
    await api.post(`/sales/items/${item.id}/resolve`, { productId });
  };

  const resolveOne = async (item: PendingItem) => {
    const productId = choiceFor(item);
    if (!productId) return;
    setBusy(item.id, true);
    try {
      await resolveItem(item, productId);
      toast.success(`Aclarado: ${productName(productId)} (se descontó del inventario)`);
      refresh();
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo aclarar el artículo.'));
    } finally {
      setBusy(item.id, false);
    }
  };

  const resolveAll = async () => {
    const ready = (items ?? []).filter((item) => choiceFor(item));
    const missing = (items ?? []).length - ready.length;
    if (!ready.length) {
      toast.warning('Ninguna venta tiene producto elegido. Usa "Editar" para buscarlo.');
      return;
    }
    const note = missing ? `\n\n${missing} venta(s) sin producto elegido se quedan pendientes.` : '';
    if (!window.confirm(`Se aclararán ${ready.length} venta(s) con el producto elegido y se descontará del inventario.${note}\n\n¿Continuar?`)) return;
    setBulk('sales');
    let done = 0;
    let failed = 0;
    for (const item of ready) {
      try {
        await resolveItem(item, choiceFor(item));
        done++;
      } catch {
        failed++;
      }
    }
    setBulk(null);
    refresh();
    if (done) toast.success(`Se aclararon ${done} venta(s).`);
    if (failed) toast.error(`${failed} venta(s) no se pudieron aclarar. Revísalas en la tabla.`);
  };

  const closePurchase = async (purchase: PendingPurchase) => {
    await api.post(`/purchases/${purchase.id}/detail`, { items: [] });
  };

  const closeOnePurchase = async (purchase: PendingPurchase) => {
    setBusy(purchase.id, true);
    try {
      await closePurchase(purchase);
      toast.success('Pago marcado como revisado');
      refreshPurchases();
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo marcar el pago como revisado.'));
    } finally {
      setBusy(purchase.id, false);
    }
  };

  const closeAllPurchases = async () => {
    const list = purchases ?? [];
    if (!list.length) return;
    if (!window.confirm(`Se darán por revisados ${list.length} pago(s) sin capturar productos (no se mueve el inventario).\n\n¿Continuar?`)) return;
    setBulk('purchases');
    let done = 0;
    let failed = 0;
    for (const purchase of list) {
      try {
        await closePurchase(purchase);
        done++;
      } catch {
        failed++;
      }
    }
    setBulk(null);
    refreshPurchases();
    if (done) toast.success(`Se aclararon ${done} pago(s).`);
    if (failed) toast.error(`${failed} pago(s) no se pudieron aclarar.`);
  };

  if (!isAdmin) {
    return (
      <div className="space-y-4 w-full pb-20">
        <ModulePageHeader title="Por aclarar" eyebrow="Ventas" />
        <p className="text-sm font-semibold text-slate-500">Ingresa como administrador para revisar esta bandeja.</p>
      </div>
    );
  }

  const sectionHeader = (icon: React.ReactNode, title: string, count: number, action: React.ReactNode) => (
    <div className="flex flex-wrap items-center justify-between gap-2">
      <h2 className="text-sm font-black text-slate-700 dark:text-slate-200 uppercase tracking-wider flex items-center gap-2">
        {icon} {title}
        <span className="bg-indigo-50 text-indigo-700 dark:bg-indigo-950/40 dark:text-indigo-400 text-[10px] font-black px-2 py-0.5 rounded-lg">{count}</span>
      </h2>
      {action}
    </div>
  );

  return (
    <div className="space-y-6 w-full pb-20">
      <ModulePageHeader title="Por aclarar" eyebrow="Ventas" />

      {/* VENTAS */}
      <section className="space-y-3">
        {sectionHeader(
          <HelpCircle className="h-4 w-4 text-indigo-600" />,
          'Ventas',
          items?.length ?? 0,
          (items?.length ?? 0) > 0 && (
            <button
              type="button"
              onClick={() => void resolveAll()}
              disabled={bulk !== null}
              className="h-9 px-4 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {bulk === 'sales' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}
              Aclarar todos
            </button>
          )
        )}

        {isLoading ? (
          <div className="flex justify-center py-12">
            <Loader2 className="h-8 w-8 animate-spin text-slate-400" />
          </div>
        ) : !items || items.length === 0 ? (
          <div className="flex items-center gap-3 rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 p-4">
            <CheckCircle2 className="h-6 w-6 text-emerald-500 shrink-0" />
            <p className="text-xs font-bold text-slate-600 dark:text-slate-300">Ventas al día: no hay ventas pendientes de revisar.</p>
          </div>
        ) : (
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[46rem]">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className={tableHead}>Fecha</th>
                    <th className={tableHead}>Se cobró como</th>
                    <th className={cn(tableHead, 'text-right')}>Importe</th>
                    <th className={tableHead}>Producto</th>
                    <th className={cn(tableHead, 'text-right')} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {salesPage.pageItems.map((item) => {
                    const choice = choiceFor(item);
                    const extra = choice && !item.candidates.some((c) => c.id === choice) ? products?.find((p) => p.id === choice) : undefined;
                    const busy = busyIds.has(item.id) || bulk !== null;
                    return (
                      <tr key={item.id}>
                        <td className={cn(tableCell, 'whitespace-nowrap text-slate-500')}>
                          {formatSoldAt(item.soldAt)}
                          <span className="block text-[10px] text-slate-400">Venta #{item.saleId}</span>
                        </td>
                        <td className={cn(tableCell, 'font-bold')}>
                          {item.pendingFamily ?? item.productName}
                          {!item.pendingFamily && <span className="block text-[10px] font-semibold text-slate-400">&quot;Otro producto&quot;</span>}
                        </td>
                        <td className={cn(tableCell, 'text-right tabular-nums whitespace-nowrap')}>
                          <span className="font-black">{money(item.total)}</span>
                          {item.quantity !== 1 && (
                            <span className="block text-[10px] text-slate-400">
                              {item.quantity} × {money(item.price)}
                            </span>
                          )}
                        </td>
                        <td className={tableCell}>
                          <select
                            value={choice}
                            onChange={(e) => setChoices((prev) => ({ ...prev, [item.id]: e.target.value }))}
                            disabled={busy}
                            className="h-8 w-full max-w-xs rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-2 text-xs font-bold cursor-pointer"
                          >
                            <option value="">Elige el producto…</option>
                            {item.candidates.map((c) => (
                              <option key={c.id} value={c.id}>
                                {c.name} · {money(c.sellPrice)}
                                {c.id === item.suggestedProductId ? ' (sugerido)' : ''}
                              </option>
                            ))}
                            {extra && <option value={extra.id}>{extra.name} · {money(extra.sellPrice)}</option>}
                          </select>
                        </td>
                        <td className={cn(tableCell, 'text-right whitespace-nowrap')}>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingItem(item)}
                              disabled={busy}
                              title="Buscar en todo el catálogo o mandarlo a Solicitudes"
                              className={cn(rowButton, 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800')}
                            >
                              <Pencil className="h-3.5 w-3.5" /> Editar
                            </button>
                            <button
                              type="button"
                              onClick={() => void resolveOne(item)}
                              disabled={!choice || busy}
                              className={cn(rowButton, 'bg-indigo-600 hover:bg-indigo-700 text-white')}
                            >
                              {busyIds.has(item.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                              Aclarar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ListPagination
              className="px-3 py-2 border-t border-slate-100 dark:border-slate-800"
              page={salesPage.page}
              totalPages={salesPage.totalPages}
              pageSize={salesPage.pageSize}
              total={salesPage.total}
              onPageChange={salesPage.setPage}
              onPageSizeChange={salesPage.setPageSize}
            />
          </div>
        )}
      </section>

      {/* PAGOS A PROVEEDORES */}
      {purchases && purchases.length > 0 && (
        <section className="space-y-3">
          {sectionHeader(
            <Truck className="h-4 w-4 text-indigo-600" />,
            'Pagos a proveedores sin productos',
            purchases.length,
            <button
              type="button"
              onClick={() => void closeAllPurchases()}
              disabled={bulk !== null}
              title="Da por revisados todos los pagos sin capturar productos"
              className="h-9 px-4 rounded-xl text-xs font-black text-white bg-indigo-600 hover:bg-indigo-700 flex items-center gap-1.5 cursor-pointer disabled:opacity-50"
            >
              {bulk === 'purchases' ? <Loader2 className="h-4 w-4 animate-spin" /> : <CheckCheck className="h-4 w-4" />}
              Aclarar todos
            </button>
          )}
          <div className="rounded-2xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem]">
                <thead className="bg-slate-50 dark:bg-slate-950 border-b border-slate-200 dark:border-slate-800">
                  <tr>
                    <th className={tableHead}>Fecha</th>
                    <th className={tableHead}>Proveedor</th>
                    <th className={cn(tableHead, 'text-right')}>Pagado</th>
                    <th className={tableHead}>Nota</th>
                    <th className={tableHead} />
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 dark:divide-slate-800">
                  {purchasesPage.pageItems.map((purchase) => {
                    const receiptSrc = getProductImageSrc(purchase.receiptImageUrl);
                    const busy = busyIds.has(purchase.id) || bulk !== null;
                    return (
                      <tr key={purchase.id}>
                        <td className={cn(tableCell, 'whitespace-nowrap text-slate-500')}>{formatSoldAt(purchase.createdAt)}</td>
                        <td className={cn(tableCell, 'font-bold')}>{purchase.supplier.name}</td>
                        <td className={cn(tableCell, 'text-right font-black tabular-nums')}>{money(purchase.total)}</td>
                        <td className={tableCell}>
                          {receiptSrc ? (
                            <a href={receiptSrc} target="_blank" rel="noreferrer" className="text-indigo-600 dark:text-indigo-400 font-bold hover:underline">
                              Ver foto
                            </a>
                          ) : (
                            <span className="text-slate-400">Sin foto</span>
                          )}
                        </td>
                        <td className={cn(tableCell, 'text-right whitespace-nowrap')}>
                          <div className="inline-flex items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => setEditingPurchase(purchase)}
                              disabled={busy}
                              title="Capturar los productos que llegaron con este pago"
                              className={cn(rowButton, 'border border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800')}
                            >
                              <Pencil className="h-3.5 w-3.5" /> Editar pago
                            </button>
                            <button
                              type="button"
                              onClick={() => void closeOnePurchase(purchase)}
                              disabled={busy}
                              title="Darlo por revisado sin capturar productos"
                              className={cn(rowButton, 'bg-indigo-600 hover:bg-indigo-700 text-white')}
                            >
                              {busyIds.has(purchase.id) ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                              Aclarar
                            </button>
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
            <ListPagination
              className="px-3 py-2 border-t border-slate-100 dark:border-slate-800"
              page={purchasesPage.page}
              totalPages={purchasesPage.totalPages}
              pageSize={purchasesPage.pageSize}
              total={purchasesPage.total}
              onPageChange={purchasesPage.setPage}
              onPageSizeChange={purchasesPage.setPageSize}
            />
          </div>
        </section>
      )}

      {/* EDITAR UNA VENTA: BUSCAR EN TODO EL CATÁLOGO */}
      <Dialog open={!!editingItem} onOpenChange={(open) => !open && setEditingItem(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-0 bg-transparent border-none shadow-none">
          <DialogTitle className="sr-only">Aclarar venta</DialogTitle>
          {editingItem && (
            <PendingCard
              key={editingItem.id}
              item={editingItem}
              allProducts={products ?? []}
              onDone={() => {
                setEditingItem(null);
                refresh();
              }}
            />
          )}
        </DialogContent>
      </Dialog>

      {/* EDITAR UN PAGO: CAPTURAR LO QUE LLEGÓ */}
      <Dialog open={!!editingPurchase} onOpenChange={(open) => !open && setEditingPurchase(null)}>
        <DialogContent className="sm:max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl p-0 bg-transparent border-none shadow-none">
          <DialogTitle className="sr-only">Capturar productos del pago</DialogTitle>
          {editingPurchase && (
            <PendingPurchaseCard
              key={editingPurchase.id}
              purchase={editingPurchase}
              allProducts={products ?? []}
              onDone={() => {
                setEditingPurchase(null);
                refreshPurchases();
              }}
            />
          )}
        </DialogContent>
      </Dialog>
    </div>
  );
}
