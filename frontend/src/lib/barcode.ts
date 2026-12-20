import JsBarcode from 'jsbarcode';

/** Dígito verificador EAN-13 de los primeros 12 dígitos */
export function ean13CheckDigit(first12: string): number {
  const sum = first12.split('').reduce((acc, digit, i) => acc + Number(digit) * (i % 2 === 0 ? 1 : 3), 0);
  return (10 - (sum % 10)) % 10;
}

export function isValidEan13(code: string): boolean {
  return /^\d{13}$/.test(code) && ean13CheckDigit(code.slice(0, 12)) === Number(code[12]);
}

/**
 * Código interno para productos sin código de fábrica (granel, preparados...): EAN-13 que empieza con 2,
 * el rango reservado para uso dentro de la tienda, así nunca choca con el de un producto comercial.
 */
export function generateInternalBarcode(taken: Set<string>): string {
  for (;;) {
    let body = '20';
    for (let i = 0; i < 10; i++) body += Math.floor(Math.random() * 10);
    const code = body + ean13CheckDigit(body);
    if (!taken.has(code)) return code;
  }
}

/**
 * Dibuja el código en un canvas y lo devuelve como PNG. EAN-13 válidos salen como EAN-13
 * (el formato que leen todas las básculas y lectores); cualquier otro texto, como Code 128.
 */
export function renderBarcodePng(code: string, options: { height?: number; showText?: boolean } = {}) {
  const canvas = document.createElement('canvas');
  JsBarcode(canvas, code, {
    format: isValidEan13(code) ? 'EAN13' : 'CODE128',
    width: 3,
    height: options.height ?? 90,
    displayValue: options.showText ?? true,
    fontSize: 26,
    textMargin: 2,
    margin: 6,
    background: '#ffffff',
    lineColor: '#000000',
  });
  return { dataUrl: canvas.toDataURL('image/png'), width: canvas.width, height: canvas.height };
}
