import React, { useState } from 'react';
import { Banknote, Check, DollarSign, Scale, Weight } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogDescription } from '@/components/ui/dialog';
import { ProductImage } from '@/components/ProductImage';
import { Product } from '../types';
import { cn, roundMoney, weightQuantityForAmount } from '@/lib/utils';
import { WEIGHT_KILO_OPTIONS, WEIGHT_MONEY_OPTIONS, formatWeight } from '../../simple/helpers';

interface BulkProductDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  product: Product | null;
  onConfirm: (product: Product, quantity: number) => void;
}

const money = (n: number) => `$${n.toFixed(2)}`;

/**
 * Venta a granel: un toque en "medio kilo" o "$20" agrega directo, con el precio ya calculado.
 * Para otra cantidad se escribe (o se usa el teclado) por dinero o por peso.
 */
export function BulkProductDialog({
  open,
  onOpenChange,
  product,
  onConfirm,
}: BulkProductDialogProps) {
  const [mode, setMode] = useState<'AMOUNT' | 'WEIGHT'>('AMOUNT');
  const [inputValue, setInputValue] = useState<string>('');

  if (!product) return null;

  const pricePerKg = product.sellPrice;
  const numInput = parseFloat(inputValue) || 0;

  // Por dinero, los kilos se guardan con 6 decimales para que el cobro sea exactamente el monto pedido
  // (con 3 decimales, $20 de jamón quedaba en $19.96). Por peso, se respetan los gramos que marca la báscula.
  const calculatedQty = mode === 'AMOUNT'
    ? weightQuantityForAmount(numInput, pricePerKg)
    : Math.round(numInput * 1000) / 1000;

  const calculatedTotal = roundMoney(calculatedQty * pricePerKg);

  const addQuantity = (quantity: number) => {
    if (quantity <= 0) return;
    onConfirm(product, quantity);
    onOpenChange(false);
  };

  const handleKeypadPress = (val: string) => {
    if (val === 'C') {
      setInputValue('');
      return;
    }
    if (val === '.') {
      if (!inputValue.includes('.')) {
        setInputValue(inputValue === '' ? '0.' : inputValue + '.');
      }
      return;
    }
    setInputValue(inputValue + val);
  };

  const changeMode = (next: 'AMOUNT' | 'WEIGHT') => {
    setMode(next);
    setInputValue('');
  };

  const quickButton =
    'rounded-xl border bg-white dark:bg-slate-900 px-2 py-2 flex flex-col items-center justify-center gap-0.5 shadow-2xs hover:shadow-md active:scale-95 transition-all cursor-pointer';

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="sm:max-w-[520px] max-h-[94vh] overflow-y-auto rounded-3xl p-5 bg-white dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800 shadow-2xl">
        <DialogHeader className="space-y-1 pb-2 border-b border-slate-100 dark:border-slate-800">
          <div className="flex items-center gap-3">
            <ProductImage
              imageUrl={product.imageUrl}
              className="h-12 w-12 shrink-0 rounded-xl border border-slate-100 dark:border-slate-800"
              iconClassName="h-5 w-5"
            />
            <div className="min-w-0">
              <DialogTitle className="font-black text-base text-slate-800 dark:text-slate-100 truncate">
                {product.name}
              </DialogTitle>
              <DialogDescription className="text-[11px] font-extrabold text-amber-600 dark:text-amber-400 mt-0.5 flex items-center gap-1">
                <Scale className="h-3.5 w-3.5" /> A granel · {money(pricePerKg)} el kilo
              </DialogDescription>
            </div>
          </div>
        </DialogHeader>

        <div className="space-y-3 py-1 text-xs">
          {/* POR KILO: UN TOQUE AGREGA */}
          <section className="space-y-1.5">
            <h3 className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-indigo-600 dark:text-indigo-400">
              <Scale className="h-3.5 w-3.5" /> Por kilo
            </h3>
            <div className="grid grid-cols-3 gap-1.5">
              {WEIGHT_KILO_OPTIONS.map(({ kg, label }) => (
                <button
                  key={kg}
                  type="button"
                  onClick={() => addQuantity(kg)}
                  className={cn(quickButton, 'border-indigo-200 dark:border-indigo-900/60 hover:border-indigo-400')}
                >
                  <span className="text-xs font-black text-slate-800 dark:text-slate-100">{label}</span>
                  <span className="text-[10px] font-bold text-slate-400">{formatWeight(kg)}</span>
                  <span className="text-base font-black tabular-nums text-emerald-600 dark:text-emerald-400 leading-none">
                    {money(roundMoney(pricePerKg * kg))}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* POR DINERO: "DEME $20" */}
          <section className="space-y-1.5">
            <h3 className="flex items-center gap-1.5 text-[10px] font-black uppercase tracking-wider text-emerald-600 dark:text-emerald-400">
              <Banknote className="h-3.5 w-3.5" /> Por dinero
            </h3>
            <div className="grid grid-cols-4 gap-1.5">
              {WEIGHT_MONEY_OPTIONS.map((amount) => (
                <button
                  key={amount}
                  type="button"
                  onClick={() => addQuantity(weightQuantityForAmount(amount, pricePerKg))}
                  className={cn(quickButton, 'border-emerald-200 dark:border-emerald-900/60 hover:border-emerald-400')}
                >
                  <span className="text-base font-black tabular-nums text-emerald-600 dark:text-emerald-400 leading-none">
                    ${amount}
                  </span>
                  <span className="text-[10px] font-bold text-slate-400">
                    {formatWeight(weightQuantityForAmount(amount, pricePerKg))}
                  </span>
                </button>
              ))}
            </div>
          </section>

          {/* OTRA CANTIDAD */}
          <section className="space-y-2 rounded-2xl border border-slate-200/80 dark:border-slate-800 p-2.5">
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-[10px] font-black uppercase tracking-wider text-slate-500">Otra cantidad</h3>
              <div className="grid grid-cols-2 gap-1 bg-slate-100 dark:bg-slate-800/80 p-0.5 rounded-xl">
                {(
                  [
                    ['AMOUNT', 'Dinero', DollarSign],
                    ['WEIGHT', 'Peso (kg)', Weight],
                  ] as const
                ).map(([value, label, Icon]) => (
                  <button
                    key={value}
                    type="button"
                    onClick={() => changeMode(value)}
                    className={cn(
                      'px-2.5 py-1 rounded-lg text-[11px] font-black transition-all cursor-pointer flex items-center justify-center gap-1',
                      mode === value
                        ? 'bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-xs'
                        : 'text-slate-500 hover:text-slate-800 dark:hover:text-slate-200'
                    )}
                  >
                    <Icon className="h-3.5 w-3.5" /> {label}
                  </button>
                ))}
              </div>
            </div>

            <div className="grid grid-cols-[1fr_auto] gap-2 items-center">
              <div className="relative">
                <span className="absolute left-3.5 top-1/2 -translate-y-1/2 font-black text-slate-400 text-base">
                  {mode === 'AMOUNT' ? '$' : 'kg'}
                </span>
                <Input
                  type="text"
                  inputMode="decimal"
                  autoFocus
                  placeholder="0.00"
                  className="h-11 pl-10 text-right font-black text-xl bg-slate-50 dark:bg-slate-950 border-slate-200 dark:border-slate-800 text-slate-900 dark:text-slate-100 rounded-xl"
                  value={inputValue}
                  onChange={(e) => setInputValue(e.target.value.replace(',', '.').replace(/[^\d.]/g, ''))}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      addQuantity(calculatedQty);
                    }
                  }}
                />
              </div>
              <div className="text-right leading-tight">
                <span className="text-[9px] font-bold text-slate-400 uppercase tracking-wider block">
                  {mode === 'AMOUNT' ? 'Peso' : 'Total'}
                </span>
                <span className="text-sm font-black tabular-nums text-amber-600 dark:text-amber-400 block">
                  {mode === 'AMOUNT' ? `${calculatedQty.toFixed(3)} kg` : money(calculatedTotal)}
                </span>
              </div>
            </div>

            {/* TECLADO NUMÉRICO TÁCTIL */}
            <div className="grid grid-cols-6 gap-1">
              {['1', '2', '3', '4', '5', '6', '7', '8', '9', '.', '0', 'C'].map((key) => (
                <Button
                  key={key}
                  type="button"
                  variant="outline"
                  className={cn(
                    'h-9 font-black text-sm rounded-lg active:scale-95 transition-all cursor-pointer',
                    key === 'C'
                      ? 'text-rose-500 hover:bg-rose-50 dark:hover:bg-rose-950/20'
                      : 'text-slate-700 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-800'
                  )}
                  onClick={() => handleKeypadPress(key)}
                >
                  {key}
                </Button>
              ))}
            </div>
          </section>
        </div>

        <div className="flex items-center gap-2 pt-2 border-t border-slate-100 dark:border-slate-800">
          <Button
            type="button"
            variant="outline"
            className="text-xs font-bold rounded-xl h-10 px-5 cursor-pointer"
            onClick={() => onOpenChange(false)}
          >
            Cancelar
          </Button>
          <Button
            type="button"
            className="flex-1 bg-amber-600 hover:bg-amber-700 text-white font-black text-xs h-10 rounded-xl shadow-md shadow-amber-600/20 active:scale-95 transition-all cursor-pointer disabled:opacity-40 flex items-center justify-center gap-1.5"
            disabled={calculatedQty <= 0}
            onClick={() => addQuantity(calculatedQty)}
          >
            <Check className="h-4 w-4" />
            <span>
              Agregar {calculatedQty > 0 ? `${calculatedQty.toFixed(3)} kg · ${money(calculatedTotal)}` : 'al carrito'}
            </span>
          </Button>
        </div>
      </DialogContent>
    </Dialog>
  );
}
