import type { CellValue } from 'exceljs';
import type { EditableColumn, EditorRow } from '../hooks/useAdvancedEditor';

/** Columnas del archivo, en el mismo orden que la tabla del inventario */
const COLUMNS: Array<{ key: EditableColumn; header: string; width: number; numeric?: boolean }> = [
  { key: 'name', header: 'Nombre', width: 40 },
  { key: 'unitType', header: 'Tipo', width: 12 },
  { key: 'barcode', header: 'Código de barras', width: 20 },
  { key: 'purchasePrice', header: 'Precio compra', width: 14, numeric: true },
  { key: 'sellPrice', header: 'Precio venta', width: 14, numeric: true },
  { key: 'stock', header: 'Existencia', width: 12, numeric: true },
  { key: 'category', header: 'Categoría', width: 20 },
  { key: 'extraBarcodes', header: 'Otros códigos', width: 30 },
];

/** Encabezados que se reconocen al importar (también los del CSV que se exportaba antes) */
const HEADER_ALIASES: Record<string, EditableColumn> = {
  nombre: 'name',
  producto: 'name',
  articulo: 'name',
  tipo: 'unitType',
  unidad: 'unitType',
  'codigo de barras': 'barcode',
  'codigo barras': 'barcode',
  codigo: 'barcode',
  barcode: 'barcode',
  'precio compra': 'purchasePrice',
  'precio de compra': 'purchasePrice',
  'p compra': 'purchasePrice',
  costo: 'purchasePrice',
  'precio venta': 'sellPrice',
  'precio de venta': 'sellPrice',
  'p venta': 'sellPrice',
  precio: 'sellPrice',
  existencia: 'stock',
  stock: 'stock',
  cantidad: 'stock',
  inventario: 'stock',
  categoria: 'category',
  'otros codigos': 'extraBarcodes',
  'codigos adicionales': 'extraBarcodes',
};

const normalizeHeader = (value: string) =>
  value
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9 ]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();

function downloadBlob(data: BlobPart, filename: string, type: string) {
  const url = URL.createObjectURL(new Blob([data], { type }));
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.click();
  URL.revokeObjectURL(url);
}

const XLSX_TYPE = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

async function buildWorkbook(rows: Array<Record<EditableColumn, string | number>>) {
  // Se carga solo al exportar o importar: la librería es pesada y no hace falta para vender
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  const sheet = workbook.addWorksheet('Inventario', { views: [{ state: 'frozen', ySplit: 1 }] });
  sheet.columns = COLUMNS.map((c) => ({ header: c.header, key: c.key, width: c.width }));
  // El código como texto: Excel no lo convierte a 7.5E+12 ni le quita ceros a la izquierda
  sheet.getColumn('barcode').numFmt = '@';
  for (const c of COLUMNS) if (c.numeric) sheet.getColumn(c.key).numFmt = c.key === 'stock' ? '0.###' : '0.00';
  rows.forEach((row) => sheet.addRow(row));
  const header = sheet.getRow(1);
  header.font = { bold: true, color: { argb: 'FFFFFFFF' } };
  header.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: 'FF4F46E5' } };
  sheet.autoFilter = { from: 'A1', to: { row: 1, column: COLUMNS.length } };
  return workbook.xlsx.writeBuffer();
}

const toNumber = (value: string) => {
  const n = Number(value.replace(/[$,\s]/g, ''));
  return value.trim() !== '' && Number.isFinite(n) ? n : value;
};

/** Descarga las filas de la tabla (tal como se ven) en un Excel */
export async function exportInventoryToExcel(rows: EditorRow[], filename = 'inventario.xlsx') {
  const data = rows.map((r) => ({
    name: r.name,
    unitType: r.unitType === 'WEIGHT' ? 'Granel' : 'Pieza',
    barcode: r.barcode,
    purchasePrice: toNumber(r.purchasePrice),
    sellPrice: toNumber(r.sellPrice),
    stock: toNumber(r.stock),
    category: r.category,
    extraBarcodes: r.extraBarcodes,
  }));
  downloadBlob(await buildWorkbook(data), filename, XLSX_TYPE);
}

/** Plantilla con las columnas y un par de ejemplos para llenar desde cero */
export async function downloadInventoryTemplate() {
  const examples = [
    { name: 'Refresco Cola 600ml', unitType: 'Pieza', barcode: '7501234567890', purchasePrice: 12.5, sellPrice: 18, stock: 24, category: 'Bebidas', extraBarcodes: '' },
    { name: 'Jamón de pierna', unitType: 'Granel', barcode: '', purchasePrice: 120, sellPrice: 189, stock: 3.5, category: 'Salchichonería', extraBarcodes: '' },
  ];
  downloadBlob(await buildWorkbook(examples), 'plantilla_inventario.xlsx', XLSX_TYPE);
}

function cellText(value: CellValue): string {
  if (value === null || value === undefined) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === 'object') {
    if ('richText' in value) return value.richText.map((t) => t.text).join('');
    if ('result' in value) return cellText(value.result as CellValue);
    if ('text' in value) return String(value.text);
    if ('error' in value) return '';
  }
  return String(value);
}

/** Divide una línea CSV respetando comillas; acepta coma, punto y coma o tabulador */
function splitDelimited(line: string, delimiter: string): string[] {
  const result: string[] = [];
  let current = '';
  let inQuotes = false;
  for (let i = 0; i < line.length; i++) {
    const char = line[i];
    if (char === '"') {
      if (inQuotes && line[i + 1] === '"') {
        current += '"';
        i++;
      } else {
        inQuotes = !inQuotes;
      }
    } else if (char === delimiter && !inQuotes) {
      result.push(current);
      current = '';
    } else {
      current += char;
    }
  }
  result.push(current);
  return result;
}

async function readTable(file: File): Promise<string[][]> {
  if (/\.(csv|txt)$/i.test(file.name)) {
    const lines = (await file.text()).replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').filter((l) => l.trim());
    const first = lines[0] ?? '';
    const delimiter = first.includes('\t') ? '\t' : first.split(';').length > first.split(',').length ? ';' : ',';
    return lines.map((l) => splitDelimited(l, delimiter).map((c) => c.trim()));
  }
  const { Workbook } = await import('exceljs');
  const workbook = new Workbook();
  await workbook.xlsx.load(await file.arrayBuffer());
  const sheet = workbook.worksheets[0];
  if (!sheet) return [];
  const table: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => {
    const cells: string[] = [];
    for (let col = 1; col <= row.cellCount; col++) cells.push(cellText(row.getCell(col).value).trim());
    table.push(cells);
  });
  return table;
}

/**
 * Lee un Excel (.xlsx) o CSV con encabezados en la primera fila. Las columnas se reconocen por su nombre,
 * no por su posición, así que pueden venir en cualquier orden o faltar algunas.
 */
export async function readInventoryFile(file: File): Promise<Array<Partial<Record<EditableColumn, string>>>> {
  const [headers, ...body] = await readTable(file);
  if (!headers || body.length === 0) throw new Error('El archivo no tiene filas con productos.');
  const columnAt = headers.map((h) => HEADER_ALIASES[normalizeHeader(h)]);
  if (!columnAt.includes('name') && !columnAt.includes('barcode')) {
    throw new Error('No se encontró la columna "Nombre" ni "Código de barras" en la primera fila.');
  }
  return body
    .map((cells) => {
      const record: Partial<Record<EditableColumn, string>> = {};
      cells.forEach((value, i) => {
        const column = columnAt[i];
        if (column && value) record[column] = value;
      });
      return record;
    })
    .filter((record) => record.name || record.barcode);
}
