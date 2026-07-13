/**
 * Formatea número con punto como separador de miles y coma como decimal.
 * Ej: 1786 → "1.786", 1786.5 → "1.786,5"
 */
export function fmtNum(n: number, decimals = 0): string {
  if (isNaN(n)) return '—';
  const fixed = n.toFixed(decimals);
  const [int, dec] = fixed.split('.');
  const intFormatted = int.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return dec && parseInt(dec) > 0 ? `${intFormatted},${dec}` : intFormatted;
}
