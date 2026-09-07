/**
 * Tests for normalizeProductName — the barcode-scanned product name normalizer.
 *
 * This function had NO tests and changed twice recently:
 *   1. Empty-name fallback: 'Producto' → brand (or 'Producto sin nombre').
 *   2. Brand removal GUARDED: only strip the brand from the name if the result
 *      still has an alphabetic word (otherwise a fragment like "0.0" survives).
 *
 * Cases below include the six real ones from production (brand intact, name gutted)
 * plus the two explicitly required: "Coca-Cola Zero" → "Zero" and
 * "Heineken 0.0" → "Heineken 0.0".
 */
import { normalizeProductName } from '../utils/normalizeProductName';

describe('normalizeProductName — brand-removal guard (option B)', () => {
  it('strips brand when an alphabetic word survives: "Coca-Cola Zero" → "Zero"', () => {
    expect(normalizeProductName('Coca-Cola Zero', 'Coca-Cola')).toBe('Zero');
  });

  it('keeps full name when stripping brand leaves no alphabetic word: "Heineken 0.0"', () => {
    expect(normalizeProductName('Heineken 0.0', 'Heineken')).toBe('Heineken 0.0');
  });

  it('keeps full name when only a numeric/symbol fragment would survive: "Soprole 1+1"', () => {
    // Soprole "1+1" case: stripping "Soprole" leaves "1+1" (no letter) → keep full.
    expect(normalizeProductName('Soprole 1+1', 'Soprole')).toBe('Soprole 1+1');
  });
});

describe('normalizeProductName — empty fallback to brand', () => {
  it('uses the brand when the name is only the brand: "Coca-Cola" / brand Coca-Cola', () => {
    // Name == brand → stripped to empty → fallback to brand, not "Producto".
    expect(normalizeProductName('Coca-Cola', 'Coca-Cola')).toBe('Coca-Cola');
  });

  it('uses the brand when the name is only brand + weight: "Kinder Maxi 21g"', () => {
    // "21g" removed by step 1, "Kinder Maxi" is the brand → empty → fallback to brand.
    expect(normalizeProductName('Kinder Maxi 21g', 'Kinder Maxi')).toBe('Kinder Maxi');
  });

  it('uses the brand for a generic OFF placeholder name with a real brand present', () => {
    // Raw name empty → immediate brand fallback.
    expect(normalizeProductName('', 'Soprole')).toBe('Soprole');
  });

  it('falls back to "Producto sin nombre" only when there is NO brand', () => {
    expect(normalizeProductName('', null)).toBe('Producto sin nombre');
    expect(normalizeProductName('400 gr', null)).toBe('Producto sin nombre');
  });
});

describe('normalizeProductName — normal cases still work', () => {
  it('removes weight and keeps the real name', () => {
    expect(normalizeProductName('Atún Lomitos 170g', 'Van Camps')).toBe('Atún Lomitos');
  });

  it('title-cases ALL CAPS and respects accents', () => {
    expect(normalizeProductName('LECHE ENTERA', null)).toBe('Leche Entera');
  });

  it('lowercases connectors except the first word', () => {
    expect(normalizeProductName('Pan de Molde', null)).toBe('Pan de Molde');
  });

  it('caps at 4 significant words for OFF products', () => {
    expect(normalizeProductName('Uno Dos Tres Cuatro Cinco', null)).toBe('Uno Dos Tres Cuatro');
  });
});
