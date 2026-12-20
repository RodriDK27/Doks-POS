'use client';

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react';
import { toast } from 'sonner';
import useSWR, { mutate } from 'swr';
import { Html5Qrcode, Html5QrcodeSupportedFormats } from 'html5-qrcode';
import { AlertCircle, Barcode, Camera, CameraOff, Landmark, Loader2, Minus, PackagePlus, Plus, Search, Tag, Trash2, Truck, Wallet, X, Zap } from 'lucide-react';
import api from '@/lib/api';
import { parseAxiosError } from '@/lib/errorMapper';
import { cn } from '@/lib/utils';
import { useAuthStore } from '@/store/useAuthStore';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { CustomSelect } from '@/components/CustomSelect';
import { ProductImage } from '@/components/ProductImage';
import { Category, Product, Supplier } from '../types';
import type { RestockUpdate } from '../hooks/useAdvancedEditor';
import { ProductFormDialog, ProductFormValues } from './ProductFormDialog';

/** El servidor acepta hasta 250 productos por petición */
const RESTOCK_BATCH = 250;
const MAX_RESULTS = 60;
/** Lo mismo que acepta el lector de teclado del punto de venta */
const BARCODE_PATTERN = /^[\w./-]{4,}$/;
const CAMERA_VIEWPORT_ID = 'quick-restock-camera';

interface RestockItem {
  product: Product;
  quantity: string;
  /** Precio de compra y de venta: arrancan con los del catálogo y se pueden cambiar aquí mismo */
  cost: string;
  price: string;
}

interface PendingTicket {
  id: string;
  amount: number;
  notes?: string | null;
  status?: string;
  supplier: { id: string; name: string };
}

interface PurchaseResponse {
  items: Array<{ product: { id: string; stock: number; purchasePrice: number; sellPrice: number } }>;
}

type PaymentSource = 'CAJA_GRANDE' | 'CAJA_CHICA';

interface QuickRestockDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  /** Abre con el pago al proveedor activado (p. ej. con F7) */
  withPaymentOnOpen?: boolean;
  /** Existencia y precios que quedaron en el servidor (p. ej. para reflejarlos en la tabla de inventario) */
  onRestocked?: (updates: RestockUpdate[]) => void;
  onProductCreated?: (product: Product) => void;
}

const normalize = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
const formatQty = (n: number) => n.toLocaleString('es-MX', { maximumFractionDigits: 3 });

/** Número capturado (cantidad o precio): vacío o negativo no es válido; 0 sí */
function parseQuantity(value: string): number | null {
  const text = value.replace(',', '.').trim();
  if (!text) return null;
  const n = Number(text);
  return Number.isFinite(n) && n >= 0 ? n : null;
}

const roundMoney = (n: number) => Math.round(n * 100) / 100;
const money = (n: number) => `$${n.toLocaleString('es-MX', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
const PAYMENT_REFRESH_KEYS = [
  '/purchases',
  '/suppliers',
  '/suppliers/pending-tickets/active',
  '/suppliers/pending-tickets/history',
  '/register/active',
  '/register',
  '/vault',
  '/reports',
];

const ALL_CATEGORIES = '__all';
const NO_CATEGORY = '__none';
const categoryLabel = (value: string) =>
  value === ALL_CATEGORIES ? 'Todas las categorías' : value === NO_CATEGORY ? 'Sin categoría' : value;

/**
 * Filtro de categoría con buscador: al escribir van apareciendo las que coinciden (primero las que
 * empiezan igual). La lista se dibuja dentro del modal para que tocarla no lo cierre.
 */
function CategoryFilter({ value, categories, onChange }: { value: string; categories: string[]; onChange: (value: string) => void }) {
  const [query, setQuery] = useState(categoryLabel(value));
  const [isOpen, setIsOpen] = useState(false);
  const [highlight, setHighlight] = useState(0);
  const listId = useId();

  // Mientras no se escribe nada nuevo (el texto es el de la categoría elegida) se muestran todas
  const q = query === categoryLabel(value) ? '' : normalize(query.trim());
  const options = useMemo(() => {
    const base = [ALL_CATEGORIES, NO_CATEGORY];
    if (!q) return [...base, ...categories];
    const starts: string[] = [];
    const contains: string[] = [];
    for (const c of categories) {
      const n = normalize(c);
      if (n.startsWith(q)) starts.push(c);
      else if (n.includes(q)) contains.push(c);
    }
    return [...starts, ...contains];
  }, [categories, q]);

  const choose = (option: string) => {
    onChange(option);
    setQuery(categoryLabel(option));
    setIsOpen(false);
  };

  return (
    <div className="relative shrink-0">
      <Tag className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
      <input
        value={query}
        onChange={(e) => {
          setQuery(e.target.value);
          setHighlight(0);
          setIsOpen(true);
          if (!e.target.value.trim()) onChange(ALL_CATEGORIES);
        }}
        onFocus={(e) => {
          e.target.select();
          setHighlight(0);
          setIsOpen(true);
        }}
        onBlur={() => {
          setIsOpen(false);
          setQuery(categoryLabel(value));
        }}
        onKeyDown={(e) => {
          if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
            e.preventDefault();
            setIsOpen(true);
            const step = e.key === 'ArrowDown' ? 1 : -1;
            setHighlight((h) => (options.length ? (h + step + options.length) % options.length : 0));
          } else if (e.key === 'Enter') {
            e.preventDefault();
            if (isOpen && options.length) choose(options[Math.min(highlight, options.length - 1)]);
          } else if (e.key === 'Escape' && isOpen) {
            // Solo cierra la lista, no el modal
            e.preventDefault();
            e.stopPropagation();
            setIsOpen(false);
          }
        }}
        role="combobox"
        aria-expanded={isOpen}
        aria-controls={listId}
        aria-label="Categoría"
        autoComplete="off"
        enterKeyHint="done"
        placeholder="Escribe una categoría…"
        className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-9 text-sm lg:text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/30"
      />
      {value !== ALL_CATEGORIES && (
        <button
          type="button"
          // mousedown: el input no pierde el foco antes de limpiar
          onMouseDown={(e) => {
            e.preventDefault();
            choose(ALL_CATEGORIES);
          }}
          title="Quitar filtro de categoría"
          className="absolute right-2 top-1/2 -translate-y-1/2 h-6 w-6 rounded-lg text-slate-400 hover:text-slate-600 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center justify-center cursor-pointer"
        >
          <X className="h-3.5 w-3.5" />
        </button>
      )}
      {isOpen && (
        <div
          id={listId}
          role="listbox"
          className="absolute left-0 right-0 top-full mt-1 z-30 max-h-60 overflow-y-auto rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 shadow-xl py-1"
        >
          {options.length === 0 ? (
            <p className="px-3 py-2 text-xs font-bold text-slate-400">Ninguna categoría coincide.</p>
          ) : (
            options.map((option, i) => (
              <button
                key={option}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  choose(option);
                }}
                onMouseEnter={() => setHighlight(i)}
                className={cn(
                  'w-full flex items-center gap-2 px-3 py-2 text-left text-xs font-bold cursor-pointer',
                  i === highlight ? 'bg-indigo-50 dark:bg-indigo-950/40 text-indigo-700 dark:text-indigo-300' : 'text-slate-700 dark:text-slate-200',
                  option === value && 'font-black',
                  option === NO_CATEGORY && 'border-b border-slate-100 dark:border-slate-800'
                )}
              >
                <Tag className="h-3.5 w-3.5 shrink-0 text-slate-400" />
                <span className="truncate">{categoryLabel(option)}</span>
              </button>
            ))
          )}
        </div>
      )}
    </div>
  );
}

/**
 * Llegó mercancía: cuando llega un proveedor se buscan o escanean los productos, se ajusta la cantidad y,
 * si cambiaron, sus precios de compra y venta; al final se suma todo al inventario de una vez.
 * Si se activa el pago, la misma captura registra la salida de dinero al proveedor.
 * La lista se conserva al cerrar el modal, hasta que se agrega o se vacía.
 */
export function QuickRestockDialog({ open, onOpenChange, withPaymentOnOpen = false, onRestocked, onProductCreated }: QuickRestockDialogProps) {
  // El cajero puede pagar a un proveedor pero no sumar existencia sin pago ni dar de alta productos
  const canManage = useAuthStore((s) => s.role === 'ADMIN' || s.role === 'GERENTE');
  // Mismas llaves que usan Inventario y el punto de venta: SWR comparte la caché
  const { data: catalog } = useSWR<Product[]>('/products');
  const { data: categoryList } = useSWR<Category[]>('/categories');
  const products = useMemo(() => catalog ?? [], [catalog]);
  const categories = useMemo(() => {
    const names = new Set<string>();
    categoryList?.forEach((c) => names.add(c.name));
    products.forEach((p) => p.category?.trim() && names.add(p.category.trim()));
    return [...names].sort((a, b) => a.localeCompare(b, 'es'));
  }, [categoryList, products]);

  const [items, setItems] = useState<RestockItem[]>([]);
  const [lastAddedId, setLastAddedId] = useState<string | null>(null);
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState(ALL_CATEGORIES);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [newProduct, setNewProduct] = useState<Partial<Product> | null>(null);
  const searchRef = useRef<HTMLInputElement>(null);
  const barcodeInputRef = useRef<HTMLInputElement>(null);

  const focusSearch = useCallback(() => requestAnimationFrame(() => searchRef.current?.focus()), []);

  // Código principal y adicionales → producto
  const productByCode = useMemo(() => {
    const map = new Map<string, Product>();
    for (const p of products) {
      if (p.barcode) map.set(p.barcode.trim(), p);
      p.barcodes?.forEach((b) => map.set(b.barcode.trim(), p));
    }
    return map;
  }, [products]);

  const results = useMemo(() => {
    const q = normalize(search.trim());
    const matches = products.filter((p) => {
      if (category === NO_CATEGORY && p.category?.trim()) return false;
      if (category !== ALL_CATEGORIES && category !== NO_CATEGORY && (p.category ?? '').trim() !== category) return false;
      if (!q) return true;
      const codes = [p.barcode ?? '', ...(p.barcodes?.map((b) => b.barcode) ?? [])].join(' ');
      return normalize(`${p.name} ${codes}`).includes(q);
    });
    return { total: matches.length, shown: matches.slice(0, MAX_RESULTS) };
  }, [products, search, category]);

  const quantityById = useMemo(() => new Map(items.map((i) => [i.product.id, i.quantity])), [items]);
  // La lista guarda el producto como estaba al agregarlo; para mostrar la existencia se usa el catálogo al día
  const productById = useMemo(() => new Map(products.map((p) => [p.id, p])), [products]);

  // ─── Lista ───
  const addProduct = useCallback(
    (product: Product) => {
      setItems((prev) => {
        const existing = prev.find((i) => i.product.id === product.id);
        if (!existing) {
          return [
            { product, quantity: '1', cost: String(roundMoney(product.purchasePrice ?? 0)), price: String(roundMoney(product.sellPrice ?? 0)) },
            ...prev,
          ];
        }
        // Cada lectura del mismo producto suma uno y lo sube al inicio de la lista
        const next = String((parseQuantity(existing.quantity) ?? 0) + 1);
        return [{ ...existing, quantity: next }, ...prev.filter((i) => i !== existing)];
      });
      setLastAddedId(product.id);
      setSearch('');
      focusSearch();
    },
    [focusSearch]
  );

  const updateItem = (id: string, patch: Partial<Pick<RestockItem, 'quantity' | 'cost' | 'price'>>) =>
    setItems((prev) => prev.map((i) => (i.product.id === id ? { ...i, ...patch } : i)));

  // Con 0 solo se cambian los precios (no se suma existencia)
  const stepQuantity = (id: string, delta: number) =>
    setItems((prev) =>
      prev.map((i) => {
        if (i.product.id !== id) return i;
        const next = Math.max(0, (parseQuantity(i.quantity) ?? 0) + delta);
        return { ...i, quantity: String(next) };
      })
    );

  const removeItem = (id: string) => setItems((prev) => prev.filter((i) => i.product.id !== id));

  /** Código leído (lector, cámara o tecleado): si existe se agrega; si no, se registra como producto nuevo */
  const handleCode = useCallback(
    (raw: string) => {
      const code = raw.trim();
      const product = productByCode.get(code);
      if (product) {
        addProduct(product);
        return;
      }
      setSearch('');
      if (!canManage) {
        toast.error(`El código ${code} no está registrado.`);
        return;
      }
      setNewProduct({ barcode: code });
      toast.info(`El código ${code} no está registrado. Captura el producto nuevo.`);
    },
    [productByCode, addProduct, canManage]
  );

  const handleSearchEnter = () => {
    const q = search.trim();
    if (!q) return;
    if (productByCode.has(q)) return handleCode(q);
    if (results.total === 1) return addProduct(results.shown[0]);
    if (results.total === 0 && BARCODE_PATTERN.test(q) && /\d/.test(q)) return handleCode(q);
    if (results.total > 1) toast.info('Varios productos coinciden: toca el que quieres agregar.');
  };

  // ─── Cámara ───
  const [cameraOn, setCameraOn] = useState(false);
  const [cameraError, setCameraError] = useState<string | null>(null);
  const handleCodeRef = useRef(handleCode);
  useEffect(() => {
    handleCodeRef.current = handleCode;
  });

  useEffect(() => {
    if (!open || !cameraOn) return;
    let scanner: Html5Qrcode | null = null;
    let cancelled = false;
    let last: { code: string; time: number } | null = null;

    // Se espera un momento a que el modal pinte el contenedor del video
    const timer = setTimeout(async () => {
      try {
        scanner = new Html5Qrcode(CAMERA_VIEWPORT_ID, {
          formatsToSupport: [
            Html5QrcodeSupportedFormats.EAN_13,
            Html5QrcodeSupportedFormats.EAN_8,
            Html5QrcodeSupportedFormats.UPC_A,
            Html5QrcodeSupportedFormats.UPC_E,
            Html5QrcodeSupportedFormats.CODE_128,
            Html5QrcodeSupportedFormats.CODE_39,
            Html5QrcodeSupportedFormats.QR_CODE,
          ],
          verbose: false,
        });
        await scanner.start(
          { facingMode: 'environment' },
          { fps: 15, aspectRatio: 1.7777778 },
          (decoded) => {
            // La cámara lee el mismo código varias veces seguidas: se toma una vez cada 1.5 s
            const now = Date.now();
            if (last && last.code === decoded && now - last.time < 1500) return;
            last = { code: decoded, time: now };
            navigator.vibrate?.(80);
            handleCodeRef.current(decoded);
          },
          () => {}
        );
        if (cancelled) await scanner.stop().catch(() => {});
        else setCameraError(null);
      } catch {
        if (!cancelled) setCameraError('No se pudo abrir la cámara. Revisa el permiso del navegador.');
      }
    }, 150);

    return () => {
      cancelled = true;
      clearTimeout(timer);
      if (scanner?.isScanning) {
        void scanner
          .stop()
          .then(() => scanner?.clear())
          .catch(() => {});
      }
    };
  }, [open, cameraOn]);

  // ─── Producto nuevo ───
  const handleCreateProduct = async (values: ProductFormValues) => {
    try {
      const { data: created } = await api.post<Product>('/products', {
        ...values,
        barcode: values.barcode?.trim() || null,
        category: values.category?.trim() || null,
        family: values.family?.trim() || null,
        additionalBarcodes: values.additionalBarcodes || [],
      });
      onProductCreated?.(created);
      void mutate('/products');
      setNewProduct(null);
      // Si ya se capturó su existencia en el formulario no se vuelve a sumar
      if (created.stock > 0) {
        toast.success(`"${created.name}" registrado con ${formatQty(created.stock)} en existencia.`);
        focusSearch();
      } else {
        toast.success(`"${created.name}" registrado. Ajusta la cantidad en la lista.`);
        addProduct(created);
      }
    } catch (error) {
      toast.error(parseAxiosError(error, 'No se pudo registrar el producto.'));
    }
  };

  // ─── Pago al proveedor ───
  const [withPayment, setWithPayment] = useState(withPaymentOnOpen || !canManage);
  const [prevOpen, setPrevOpen] = useState(open);
  if (prevOpen !== open) {
    setPrevOpen(open);
    if (open && (withPaymentOnOpen || !canManage)) setWithPayment(true);
  }
  const [supplierId, setSupplierId] = useState('');
  const [paymentSource, setPaymentSource] = useState<PaymentSource>('CAJA_GRANDE');
  // Mientras no se escriba, el monto es lo que cuesta lo capturado
  const [amountInput, setAmountInput] = useState<string | null>(null);
  const [notes, setNotes] = useState('');
  const [settleTicketId, setSettleTicketId] = useState<string | null>(null);

  const { data: suppliers } = useSWR<Supplier[]>(open && withPayment ? '/suppliers' : null);
  const { data: pendingTickets } = useSWR<PendingTicket[]>(open && withPayment ? '/suppliers/pending-tickets/active' : null);
  const { data: vaultData } = useSWR<{ vault?: { balance: number } }>(open && withPayment ? '/vault' : null);
  const { data: registerData } = useSWR<{ status?: string } | null>(open && withPayment ? '/register/active' : null);
  const vaultBalance = vaultData?.vault?.balance ?? 0;
  const isRegisterOpen = registerData?.status === 'ABIERTO';

  const supplierOptions = useMemo(
    () => (suppliers ?? []).filter((sup) => sup.isActive !== false).map((sup) => ({ value: sup.id, label: sup.name })),
    [suppliers]
  );
  const supplierTicket = useMemo(
    () => pendingTickets?.find((t) => t.supplier.id === supplierId && (t.status === 'PENDING' || !t.status)) ?? null,
    [pendingTickets, supplierId]
  );

  const chooseSupplier = (id: string) => {
    setSupplierId(id);
    setSettleTicketId(null);
  };

  const applyTicket = (ticket: PendingTicket) => {
    setAmountInput(String(ticket.amount));
    setSettleTicketId(ticket.id);
    if (ticket.notes && !notes.trim()) setNotes(`Liquidación ticket: ${ticket.notes}`);
  };

  const resetPayment = () => {
    setSupplierId('');
    setAmountInput(null);
    setNotes('');
    setSettleTicketId(null);
    setWithPayment(withPaymentOnOpen || !canManage);
  };

  // ─── Agregar todo ───
  const parsed = items.map((item) => {
    const quantity = parseQuantity(item.quantity);
    const cost = parseQuantity(item.cost);
    const price = parseQuantity(item.price);
    const costChanged = cost !== null && Math.abs(cost - roundMoney(item.product.purchasePrice ?? 0)) >= 0.005;
    const priceChanged = price !== null && Math.abs(price - roundMoney(item.product.sellPrice ?? 0)) >= 0.005;
    // Sin el permiso de inventario, cada renglón tiene que traer mercancía (va dentro de la compra)
    const valid = quantity !== null && cost !== null && price !== null && (canManage || quantity > 0);
    return { item, quantity: quantity ?? 0, cost: cost ?? 0, price: price ?? 0, costChanged, priceChanged, valid };
  });
  const invalidCount = parsed.filter((p) => !p.valid).length;
  const arrivals = parsed.filter((p) => p.valid && p.quantity > 0);
  const priceOnly = parsed.filter((p) => p.valid && p.quantity === 0 && (p.costChanged || p.priceChanged));
  const totalUnits = arrivals.reduce((sum, p) => sum + p.quantity, 0);
  const itemsCost = roundMoney(arrivals.reduce((sum, p) => sum + p.quantity * p.cost, 0));
  const amountText = amountInput ?? (itemsCost > 0 ? String(itemsCost) : '');
  const amount = parseQuantity(amountText) ?? 0;

  const paymentError = !withPayment
    ? null
    : !supplierId
      ? 'Elige el proveedor'
      : amount <= 0
        ? 'Escribe el monto pagado'
        : paymentSource === 'CAJA_CHICA' && !isRegisterOpen
          ? 'La caja chica no tiene turno abierto'
          : paymentSource === 'CAJA_GRANDE' && vaultData && amount > vaultBalance
            ? `Saldo insuficiente en caja grande (${money(vaultBalance)})`
            : null;
  const hasWork = withPayment ? true : arrivals.length + priceOnly.length > 0;
  const canSubmit = hasWork && invalidCount === 0 && !paymentError && !isSubmitting;

  const restockLines = (lines: typeof parsed) =>
    lines.map((p) => ({
      productId: p.item.product.id,
      quantity: p.quantity,
      ...(p.costChanged ? { purchasePrice: p.cost } : {}),
      ...(p.priceChanged ? { sellPrice: p.price } : {}),
    }));

  /** Suma al inventario sin pago (agregado rápido) en tandas; devuelve lo que ya quedó guardado */
  const sendRestock = async (lines: typeof parsed, saved: RestockUpdate[]) => {
    for (let start = 0; start < lines.length; start += RESTOCK_BATCH) {
      const batch = lines.slice(start, start + RESTOCK_BATCH);
      const { data } = await api.post<{ updated: Array<{ id: string; stock: number }> }>('/products/restock', {
        items: restockLines(batch),
      });
      const sentById = new Map(batch.map((p) => [p.item.product.id, p]));
      saved.push(
        ...data.updated.map((u) => {
          const sent = sentById.get(u.id);
          return {
            ...u,
            ...(sent?.costChanged ? { purchasePrice: sent.cost } : {}),
            ...(sent?.priceChanged ? { sellPrice: sent.price } : {}),
          };
        })
      );
    }
  };

  const finish = () => {
    setItems([]);
    setLastAddedId(null);
    setCameraOn(false);
    resetPayment();
    onOpenChange(false);
  };

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setIsSubmitting(true);
    const saved: RestockUpdate[] = [];
    let paid = false;
    try {
      if (withPayment) {
        const { data } = await api.post<PurchaseResponse>('/purchases', {
          supplierId,
          paymentSource,
          payFromRegister: paymentSource === 'CAJA_CHICA',
          total: amount,
          notes: notes.trim() || undefined,
          settleTicketId: settleTicketId || undefined,
          items: arrivals.length
            ? arrivals.map((p) => ({
                productId: p.item.product.id,
                quantity: p.quantity,
                costPrice: p.cost,
                ...(p.priceChanged ? { sellPrice: p.price } : {}),
              }))
            : undefined,
        });
        paid = true;
        saved.push(
          ...(data.items ?? []).map(({ product }) => ({
            id: product.id,
            stock: product.stock,
            purchasePrice: product.purchasePrice,
            sellPrice: product.sellPrice,
          }))
        );
        if (priceOnly.length) await sendRestock(priceOnly, saved);
      } else {
        await sendRestock([...arrivals, ...priceOnly], saved);
      }

      const supplierName = supplierOptions.find((o) => o.value === supplierId)?.label ?? 'proveedor';
      if (withPayment) {
        toast.success(
          arrivals.length
            ? `Pago de ${money(amount)} a ${supplierName} y ${formatQty(totalUnits)} unidad(es) sumadas al inventario.`
            : `Pago de ${money(amount)} registrado a ${supplierName}.`
        );
      } else {
        toast.success(
          arrivals.length
            ? `Se agregaron ${formatQty(totalUnits)} unidad(es) de ${arrivals.length} producto(s) al inventario.`
            : `Se actualizaron los precios de ${priceOnly.length} producto(s).`
        );
      }
      finish();
    } catch (error) {
      if (paid) {
        // El pago y la mercancía ya entraron: solo quedan en la lista los cambios de precio que fallaron
        const savedIds = new Set(saved.map((u) => u.id));
        setItems((prev) => prev.filter((i) => !savedIds.has(i.product.id) && priceOnly.some((p) => p.item.product.id === i.product.id)));
        resetPayment();
        setWithPayment(false);
        toast.error(parseAxiosError(error, 'El pago quedó registrado, pero no se pudieron cambiar algunos precios.'));
      } else {
        // Las tandas que ya entraron se quitan de la lista para no sumarlas dos veces
        const savedIds = new Set(saved.map((u) => u.id));
        setItems((prev) => prev.filter((i) => !savedIds.has(i.product.id)));
        toast.error(parseAxiosError(error, withPayment ? 'No se pudo registrar el pago al proveedor.' : 'No se pudo agregar al inventario.'));
      }
    } finally {
      if (saved.length) onRestocked?.(saved);
      if (saved.length || paid) void mutate('/products');
      if (paid) await Promise.allSettled(PAYMENT_REFRESH_KEYS.map((key) => mutate(key)));
      setIsSubmitting(false);
    }
  };

  // F7 dentro del modal prende o apaga el pago al proveedor
  useEffect(() => {
    if (!open || !canManage) return;
    const togglePayment = (e: KeyboardEvent) => {
      if (e.key !== 'F7') return;
      e.preventDefault();
      e.stopPropagation();
      setWithPayment((v) => !v);
    };
    window.addEventListener('keydown', togglePayment, true);
    return () => window.removeEventListener('keydown', togglePayment, true);
  }, [open, canManage]);

  // Aviso del navegador si se intenta salir con productos en la lista
  useEffect(() => {
    if (items.length === 0) return;
    const warn = (e: BeforeUnloadEvent) => e.preventDefault();
    window.addEventListener('beforeunload', warn);
    return () => window.removeEventListener('beforeunload', warn);
  }, [items.length]);

  // Si el foco quedó en un botón (+, −, una categoría…), lo que se teclee o lea el lector va al buscador
  const isCreatingProduct = newProduct !== null;
  useEffect(() => {
    if (!open || isCreatingProduct) return;
    const redirect = (e: KeyboardEvent) => {
      // El espacio se deja pasar para poder activar botones con el teclado
      if (e.ctrlKey || e.metaKey || e.altKey || e.key.length !== 1 || e.key === ' ') return;
      const target = e.target as HTMLElement | null;
      if (target && (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')) return;
      // Al mover el foco durante keydown, el carácter se escribe en el buscador
      searchRef.current?.focus();
    };
    window.addEventListener('keydown', redirect, true);
    return () => window.removeEventListener('keydown', redirect, true);
  }, [open, isCreatingProduct]);

  const handleOpenChange = (next: boolean) => {
    if (isSubmitting) return;
    if (!next) setCameraOn(false);
    onOpenChange(next);
  };

  return (
    <Dialog open={open} onOpenChange={handleOpenChange}>
      <DialogContent
        initialFocus={searchRef}
        data-quick-restock=""
        className="flex flex-col gap-0 overflow-hidden p-0 max-w-[calc(100%-2.5rem)] sm:max-w-[min(64rem,calc(100%-4rem))] md:max-w-[min(64rem,calc(100%-4rem))] h-[calc(100dvh-6rem)] sm:h-[calc(100dvh-5rem)] lg:h-[min(46rem,calc(100dvh-4rem))] rounded-2xl bg-white dark:bg-slate-900"
      >
        <DialogHeader className="px-4 pt-4 pb-3 border-b border-slate-100 dark:border-slate-800">
          <DialogTitle className="font-black text-base text-slate-800 dark:text-slate-100 flex items-center gap-2">
            <Zap className="h-4 w-4 text-amber-500" /> Llegó mercancía
          </DialogTitle>
          <DialogDescription className="text-xs text-slate-400">
            Escanea o busca lo que llegó, ajusta cantidades y precios y, si lo pagaste, registra el pago al proveedor.
          </DialogDescription>
        </DialogHeader>

        <div className="flex-1 min-h-0 grid grid-rows-[minmax(0,1fr)_minmax(0,1fr)] lg:grid-rows-1 lg:grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)]">
          {/* BUSCADOR */}
          <section className="min-h-0 flex flex-col gap-2 p-3 border-b lg:border-b-0 lg:border-r border-slate-100 dark:border-slate-800">
            <div className="flex items-center gap-2">
              <div className="relative flex-1 min-w-0">
                <Search className="absolute left-3 top-1/2 -translate-y-1/2 h-4 w-4 text-slate-400" />
                <input
                  ref={searchRef}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleSearchEnter();
                    }
                  }}
                  type="search"
                  enterKeyHint="search"
                  autoComplete="off"
                  placeholder="Nombre o código (o usa el lector)…"
                  className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-9 pr-3 text-sm lg:text-xs font-semibold outline-none focus:ring-2 focus:ring-indigo-500/30"
                />
              </div>
              <button
                type="button"
                onClick={() => setCameraOn((v) => !v)}
                title={cameraOn ? 'Apagar cámara' : 'Escanear con la cámara'}
                className={cn(
                  'h-10 w-10 shrink-0 rounded-xl border flex items-center justify-center cursor-pointer',
                  cameraOn
                    ? 'bg-indigo-600 border-indigo-600 text-white'
                    : 'bg-white dark:bg-slate-900 border-slate-200 dark:border-slate-800 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                )}
              >
                {cameraOn ? <CameraOff className="h-4 w-4" /> : <Camera className="h-4 w-4" />}
              </button>
              {canManage && (
                <button
                  type="button"
                  onClick={() => setNewProduct({})}
                  title="Registrar un producto nuevo"
                  className="h-10 px-3 shrink-0 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-xs font-black text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 flex items-center gap-1.5 cursor-pointer"
                >
                  <PackagePlus className="h-4 w-4" />
                  <span className="hidden sm:inline">Nuevo</span>
                </button>
              )}
            </div>

            <CategoryFilter value={category} categories={categories} onChange={setCategory} />

            {cameraOn && (
              <div className="relative shrink-0 w-full aspect-video max-h-40 rounded-xl overflow-hidden bg-slate-950">
                <div id={CAMERA_VIEWPORT_ID} className="w-full h-full [&_video]:w-full [&_video]:h-full [&_video]:object-cover" />
                {cameraError && (
                  <p className="absolute inset-0 flex items-center justify-center p-3 text-center text-xs font-bold text-white bg-slate-900/90">
                    {cameraError}
                  </p>
                )}
              </div>
            )}

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain rounded-xl border border-slate-100 dark:border-slate-800">
              {results.total === 0 ? (
                <div className="p-6 text-center space-y-3">
                  <p className="text-xs font-bold text-slate-400">Ningún producto coincide.</p>
                  {search.trim() && canManage && (
                    <button
                      type="button"
                      onClick={() => {
                        const q = search.trim();
                        setNewProduct(BARCODE_PATTERN.test(q) && /\d/.test(q) && !/\s/.test(q) ? { barcode: q } : { name: q });
                      }}
                      className="h-9 px-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-black inline-flex items-center gap-1.5 cursor-pointer"
                    >
                      <PackagePlus className="h-4 w-4" /> Registrar «{search.trim()}» como nuevo
                    </button>
                  )}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {results.shown.map((p) => {
                    const inList = quantityById.get(p.id);
                    return (
                      <li key={p.id}>
                        <button
                          type="button"
                          onClick={() => addProduct(p)}
                          className="w-full flex items-center gap-2.5 px-3 py-2 text-left hover:bg-indigo-50 dark:hover:bg-indigo-950/30 cursor-pointer"
                        >
                          <ProductImage
                            imageUrl={p.imageUrl}
                            className="h-10 w-10 shrink-0 rounded-lg border border-slate-100 dark:border-slate-800"
                            iconClassName="h-4 w-4"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{p.name}</p>
                            <p className="text-[10px] font-semibold text-slate-400 truncate">
                              {p.barcode ? (
                                <span className="font-mono">{p.barcode}</span>
                              ) : (
                                'Sin código'
                              )}
                              {p.category ? ` · ${p.category}` : ''} · Hay {formatQty(p.stock)}
                            </p>
                          </div>
                          {inList ? (
                            <span className="shrink-0 h-6 min-w-6 px-1.5 rounded-full bg-emerald-600 text-white text-[10px] font-black flex items-center justify-center">
                              +{inList}
                            </span>
                          ) : (
                            <Plus className="h-4 w-4 shrink-0 text-indigo-500" />
                          )}
                        </button>
                      </li>
                    );
                  })}
                  {results.total > results.shown.length && (
                    <li className="px-3 py-2 text-[10px] font-semibold text-slate-400 text-center">
                      Mostrando {results.shown.length} de {results.total}. Escribe más para filtrar.
                    </li>
                  )}
                </ul>
              )}
            </div>
          </section>

          {/* LISTA POR AGREGAR */}
          <section className="min-h-0 flex flex-col">
            <div className="flex items-center justify-between gap-2 px-3 py-2 border-b border-slate-100 dark:border-slate-800">
              <p className="text-[10px] font-black uppercase tracking-wider text-slate-500">
                Por agregar · {items.length} producto(s)
              </p>
              {items.length > 0 && (
                <button
                  type="button"
                  onClick={() => window.confirm('¿Vaciar la lista?') && setItems([])}
                  disabled={isSubmitting}
                  className="text-[11px] font-bold text-slate-400 hover:text-rose-600 cursor-pointer disabled:opacity-50"
                >
                  Vaciar
                </button>
              )}
            </div>

            <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain">
              {items.length === 0 ? (
                <div className="h-full flex flex-col items-center justify-center gap-2 p-6 text-center text-slate-400">
                  <Barcode className="h-8 w-8" />
                  <p className="text-xs font-bold">Escanea o toca un producto para agregarlo a la lista.</p>
                  <p className="text-[11px] font-semibold">Leer el mismo código otra vez suma uno más.</p>
                  {withPayment && <p className="text-[11px] font-semibold">Si solo vas a pagar, deja la lista vacía y captura el pago abajo.</p>}
                </div>
              ) : (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800">
                  {parsed.map(({ item: { product, quantity, cost, price }, quantity: qtyValue, cost: costValue, price: priceValue, valid }) => {
                    const qty = parseQuantity(quantity);
                    const stock = productById.get(product.id)?.stock ?? product.stock;
                    const profit = priceValue - costValue;
                    const fieldLabel = 'block mb-1 text-[10px] font-black uppercase tracking-wider text-slate-400';
                    const handleEnter = (e: React.KeyboardEvent<HTMLInputElement>) => {
                      if (e.key === 'Enter') {
                        e.preventDefault();
                        focusSearch();
                      }
                    };
                    const priceInput = (value: string, field: 'cost' | 'price', label: string) => (
                      <label className="min-w-0">
                        <span className={fieldLabel}>{label}</span>
                        <span className="relative block">
                          <span className="absolute left-2.5 top-1/2 -translate-y-1/2 text-xs font-bold text-slate-400">$</span>
                          <input
                            value={value}
                            onChange={(e) => updateItem(product.id, { [field]: e.target.value })}
                            onFocus={(e) => e.target.select()}
                            onKeyDown={handleEnter}
                            inputMode="decimal"
                            enterKeyHint="done"
                            disabled={isSubmitting}
                            aria-label={`${label} de ${product.name}`}
                            className={cn(
                              'h-9 w-full rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 pl-6 pr-2 text-right text-sm font-black tabular-nums outline-none focus:ring-2 focus:ring-indigo-500',
                              parseQuantity(value) === null && 'bg-rose-50 dark:bg-rose-950/40 text-rose-600'
                            )}
                          />
                        </span>
                      </label>
                    );
                    return (
                      <li
                        key={product.id}
                        className={cn(
                          'px-3 py-2.5 space-y-2',
                          product.id === lastAddedId && 'bg-emerald-50/70 dark:bg-emerald-950/20',
                          !valid && 'bg-rose-50/60 dark:bg-rose-950/20'
                        )}
                      >
                        {/* PRODUCTO: FOTO, NOMBRE, EXISTENCIA Y GANANCIA */}
                        <div className="flex items-center gap-2.5">
                          <ProductImage
                            imageUrl={productById.get(product.id)?.imageUrl ?? product.imageUrl}
                            className="h-10 w-10 shrink-0 rounded-lg border border-slate-100 dark:border-slate-800"
                            iconClassName="h-4 w-4"
                          />
                          <div className="min-w-0 flex-1">
                            <p className="text-xs font-bold text-slate-800 dark:text-slate-100 truncate">{product.name}</p>
                            <p className="text-[10px] font-semibold text-slate-400 tabular-nums">
                              Hay {formatQty(stock)}
                              {qty !== null && qty > 0 && (
                                <>
                                  {' → '}
                                  <span className="text-emerald-600 dark:text-emerald-400 font-black">{formatQty(stock + qty)}</span>
                                </>
                              )}
                              {qty === 0 && <span className="text-amber-600 dark:text-amber-400 font-bold"> · solo precios</span>}
                            </p>
                          </div>
                          <span
                            className={cn(
                              'shrink-0 rounded-lg px-2 py-1 text-[10px] font-black tabular-nums',
                              profit < 0
                                ? 'bg-rose-50 text-rose-600 dark:bg-rose-950/40 dark:text-rose-400'
                                : 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/40 dark:text-emerald-400'
                            )}
                            title="Ganancia por unidad"
                          >
                            Gana {money(profit)}
                          </span>
                          <button
                            type="button"
                            onClick={() => removeItem(product.id)}
                            disabled={isSubmitting}
                            title="Quitar de la lista"
                            className="h-8 w-8 shrink-0 rounded-lg text-slate-400 hover:text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/40 flex items-center justify-center cursor-pointer disabled:opacity-50"
                          >
                            <Trash2 className="h-4 w-4" />
                          </button>
                        </div>

                        {/* CANTIDAD Y PRECIOS, ALINEADOS CON EL NOMBRE */}
                        <div className="grid grid-cols-[minmax(7.5rem,1.2fr)_minmax(0,1fr)_minmax(0,1fr)] gap-2 sm:pl-12.5">
                          <div className="min-w-0">
                            <span className={fieldLabel}>Llegaron</span>
                            <div className="flex items-center">
                              <button
                                type="button"
                                onClick={() => stepQuantity(product.id, -1)}
                                disabled={isSubmitting}
                                aria-label="Uno menos"
                                className="h-9 w-9 shrink-0 rounded-l-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                              >
                                <Minus className="h-3.5 w-3.5" />
                              </button>
                              <input
                                value={quantity}
                                onChange={(e) => updateItem(product.id, { quantity: e.target.value })}
                                onFocus={(e) => e.target.select()}
                                onKeyDown={handleEnter}
                                inputMode="decimal"
                                enterKeyHint="done"
                                aria-label={`Cantidad de ${product.name}`}
                                className={cn(
                                  'h-9 w-full min-w-0 border-y border-slate-200 dark:border-slate-700 bg-white dark:bg-slate-900 text-center text-sm font-black tabular-nums outline-none focus:ring-2 focus:ring-inset focus:ring-indigo-500',
                                  (qty === null || (!canManage && qtyValue === 0)) && 'bg-rose-50 dark:bg-rose-950/40 text-rose-600'
                                )}
                              />
                              <button
                                type="button"
                                onClick={() => stepQuantity(product.id, 1)}
                                disabled={isSubmitting}
                                aria-label="Uno más"
                                className="h-9 w-9 shrink-0 rounded-r-xl border border-slate-200 dark:border-slate-700 flex items-center justify-center text-slate-500 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
                              >
                                <Plus className="h-3.5 w-3.5" />
                              </button>
                            </div>
                          </div>
                          {priceInput(cost, 'cost', 'P. compra')}
                          {priceInput(price, 'price', 'P. venta')}
                        </div>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>

            {/* PAGO AL PROVEEDOR (OPCIONAL) */}
            <div className="shrink-0 border-t border-slate-100 dark:border-slate-800 px-3 py-2.5 space-y-2">
              <label className={cn('flex items-center gap-2', canManage ? 'cursor-pointer' : 'cursor-default')}>
                <input
                  type="checkbox"
                  checked={withPayment}
                  onChange={(e) => setWithPayment(e.target.checked)}
                  disabled={!canManage || isSubmitting}
                  className="h-4 w-4 accent-emerald-600 cursor-pointer disabled:cursor-default"
                />
                <Truck className="h-4 w-4 text-emerald-600" />
                <span className="text-xs font-black text-slate-700 dark:text-slate-200">Registrar pago al proveedor</span>
                <kbd className="ml-auto text-[9px] px-1 py-0.5 bg-slate-100 dark:bg-slate-800 rounded font-mono font-black text-slate-500">F7</kbd>
              </label>

              {withPayment && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 animate-in fade-in duration-150">
                  <CustomSelect
                    className="h-10"
                    menuPlacement="top"
                    value={supplierId}
                    onChange={chooseSupplier}
                    placeholder="Elige el proveedor…"
                    options={supplierOptions}
                  />
                  <div className="grid grid-cols-2 gap-1 rounded-xl border border-slate-200 dark:border-slate-800 p-0.5">
                    {(
                      [
                        ['CAJA_GRANDE', 'Caja grande', Landmark, `${money(vaultBalance)} disp.`],
                        ['CAJA_CHICA', 'Caja chica', Wallet, isRegisterOpen ? 'Turno abierto' : 'Sin turno'],
                      ] as const
                    ).map(([value, label, Icon, hint]) => (
                      <button
                        key={value}
                        type="button"
                        onClick={() => setPaymentSource(value)}
                        className={cn(
                          'rounded-lg px-2 py-1 flex flex-col items-center justify-center cursor-pointer leading-tight',
                          paymentSource === value
                            ? 'bg-emerald-600 text-white'
                            : 'text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                        )}
                      >
                        <span className="flex items-center gap-1 text-[11px] font-black">
                          <Icon className="h-3.5 w-3.5" /> {label}
                        </span>
                        <span className={cn('text-[9px] font-semibold', paymentSource === value ? 'text-white/80' : 'text-slate-400')}>{hint}</span>
                      </button>
                    ))}
                  </div>
                  <div className="relative">
                    <span className="absolute left-3 top-1/2 -translate-y-1/2 text-sm font-black text-emerald-600">$</span>
                    <input
                      value={amountText}
                      onChange={(e) => setAmountInput(e.target.value)}
                      onFocus={(e) => e.target.select()}
                      inputMode="decimal"
                      placeholder="Monto pagado"
                      aria-label="Monto pagado al proveedor"
                      className="w-full h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 pl-7 pr-3 text-sm font-black tabular-nums outline-none focus:ring-2 focus:ring-emerald-500/30"
                    />
                    {amountInput !== null && itemsCost > 0 && Math.abs(amount - itemsCost) >= 0.005 && (
                      <button
                        type="button"
                        onClick={() => setAmountInput(null)}
                        title="Usar lo que cuesta la mercancía capturada"
                        className="absolute right-2 top-1/2 -translate-y-1/2 text-[10px] font-black text-indigo-600 dark:text-indigo-400 cursor-pointer"
                      >
                        Usar {money(itemsCost)}
                      </button>
                    )}
                  </div>
                  <input
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Folio o nota (opcional)"
                    className="h-10 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 px-3 text-xs font-semibold outline-none focus:ring-2 focus:ring-emerald-500/30"
                  />
                  {supplierTicket && (
                    <div className="sm:col-span-2 flex items-center justify-between gap-2 rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-1.5">
                      <span className="text-[11px] font-bold text-amber-800 dark:text-amber-200 truncate">
                        Ticket pendiente de {money(supplierTicket.amount)}
                        {supplierTicket.notes ? ` · ${supplierTicket.notes}` : ''}
                      </span>
                      <button
                        type="button"
                        onClick={() => applyTicket(supplierTicket)}
                        className={cn(
                          'h-7 px-2.5 shrink-0 rounded-lg text-[11px] font-black cursor-pointer',
                          settleTicketId === supplierTicket.id
                            ? 'bg-amber-500 text-slate-950'
                            : 'bg-amber-500/20 text-amber-800 dark:text-amber-200 hover:bg-amber-500/30'
                        )}
                      >
                        {settleTicketId === supplierTicket.id ? 'Se liquida' : 'Liquidar ticket'}
                      </button>
                    </div>
                  )}
                </div>
              )}
            </div>

            <div className="flex items-center gap-2 p-3 border-t border-slate-100 dark:border-slate-800">
              <p className="flex-1 min-w-0 text-[11px] font-semibold text-slate-500">
                {invalidCount > 0 ? (
                  <span className="text-rose-600 font-bold">
                    {invalidCount} renglón(es) con datos no válidos{!canManage ? ' (la cantidad debe ser mayor a 0)' : ''}
                  </span>
                ) : paymentError && (items.length > 0 || supplierId || amountInput !== null) ? (
                  <span className="text-amber-600 font-bold flex items-center gap-1">
                    <AlertCircle className="h-3.5 w-3.5 shrink-0" /> {paymentError}
                  </span>
                ) : (
                  items.length > 0 && (
                    <>
                      {formatQty(totalUnits)} unidad(es) · costo {money(itemsCost)}
                    </>
                  )
                )}
              </p>
              <button
                type="button"
                onClick={() => handleOpenChange(false)}
                disabled={isSubmitting}
                className="h-10 px-4 rounded-xl border border-slate-200 dark:border-slate-800 text-xs font-bold text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer disabled:opacity-50"
              >
                Cerrar
              </button>
              <button
                type="button"
                onClick={() => void handleSubmit()}
                disabled={!canSubmit}
                className="h-10 px-4 rounded-xl bg-emerald-600 hover:bg-emerald-700 text-white text-xs font-black shadow-md flex items-center gap-2 cursor-pointer disabled:opacity-40 disabled:shadow-none disabled:cursor-not-allowed whitespace-nowrap"
              >
                {isSubmitting ? <Loader2 className="h-4 w-4 animate-spin" /> : withPayment ? <Truck className="h-4 w-4" /> : <PackagePlus className="h-4 w-4" />}
                {withPayment ? `Pagar ${amount > 0 ? money(amount) : ''}`.trim() : `Agregar al inventario${items.length ? ` (${items.length})` : ''}`}
              </button>
            </div>
          </section>
        </div>

        {/* Dentro del modal para que quede encima como diálogo anidado */}
        <ProductFormDialog
          open={newProduct !== null}
          onOpenChange={(next) => {
            if (!next) {
              setNewProduct(null);
              focusSearch();
            }
          }}
          editingProduct={newProduct as Product | null}
          onSubmit={handleCreateProduct}
          categories={categories}
          barcodeInputRef={barcodeInputRef}
        />
      </DialogContent>
    </Dialog>
  );
}
