'use client';

import React, { useEffect, useRef, useState } from 'react';
import { Download, FileSpreadsheet, FileUp, Loader2, Table2 } from 'lucide-react';

interface ExcelMenuProps {
  onExport: () => Promise<void>;
  onImport: (file: File) => Promise<void>;
  onDownloadTemplate: () => Promise<void>;
  disabled?: boolean;
  className?: string;
}

/** Exportar e importar el inventario en Excel, y bajar la plantilla vacía */
export function ExcelMenu({ onExport, onImport, onDownloadTemplate, disabled, className }: ExcelMenuProps) {
  const [isOpen, setIsOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const containerRef = useRef<HTMLDivElement>(null);
  const fileRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (!isOpen) return;
    const close = (event: MouseEvent) => {
      if (!containerRef.current?.contains(event.target as Node)) setIsOpen(false);
    };
    const escape = (event: KeyboardEvent) => event.key === 'Escape' && setIsOpen(false);
    document.addEventListener('mousedown', close);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('mousedown', close);
      document.removeEventListener('keydown', escape);
    };
  }, [isOpen]);

  const run = async (action: () => Promise<void>) => {
    setIsOpen(false);
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const itemClass =
    'w-full flex items-center gap-2.5 px-3 py-2.5 text-xs font-bold text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg cursor-pointer text-left';

  return (
    <div ref={containerRef} className="relative">
      <button
        type="button"
        onClick={() => setIsOpen((v) => !v)}
        disabled={disabled || busy}
        title="Importar o exportar en Excel"
        aria-haspopup="menu"
        aria-expanded={isOpen}
        className={className}
      >
        {busy ? <Loader2 className="h-4 w-4 animate-spin" /> : <FileSpreadsheet className="h-4 w-4" />}
        <span className="hidden lg:inline">Excel</span>
      </button>

      {isOpen && (
        <div
          role="menu"
          className="absolute right-0 top-full mt-1.5 w-64 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl shadow-2xl p-1.5 z-50 animate-in fade-in slide-in-from-top-1 duration-150"
        >
          <button type="button" role="menuitem" className={itemClass} onClick={() => void run(onExport)}>
            <Download className="h-4 w-4 text-emerald-600" />
            <span className="flex-1">
              Exportar a Excel
              <span className="block text-[10px] font-semibold text-slate-400">Los productos que se ven con los filtros</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => fileRef.current?.click()}>
            <FileUp className="h-4 w-4 text-indigo-600" />
            <span className="flex-1">
              Importar desde Excel
              <span className="block text-[10px] font-semibold text-slate-400">Se cargan en la tabla; revisa y guarda</span>
            </span>
          </button>
          <button type="button" role="menuitem" className={itemClass} onClick={() => void run(onDownloadTemplate)}>
            <Table2 className="h-4 w-4 text-slate-500" />
            <span className="flex-1">Descargar plantilla</span>
          </button>
        </div>
      )}

      <input
        ref={fileRef}
        type="file"
        accept=".xlsx,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,text/csv"
        className="hidden"
        onChange={(e) => {
          const file = e.target.files?.[0];
          e.target.value = '';
          if (file) void run(() => onImport(file));
        }}
      />
    </div>
  );
}
