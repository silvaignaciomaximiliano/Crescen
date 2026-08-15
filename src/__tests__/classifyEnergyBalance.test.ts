import { classifyEnergyBalance, parseUserRanges, getRangeCopy, UserRanges, RANGE_PRESETS_BY_GOAL } from '../domain/energyBalance/classifyEnergyBalance';

const RANGES_70_90_110: UserRanges = { deficitMin: 70, deficitMax: 90, maintenanceMax: 110 };
const RANGES_75_95_115: UserRanges = { deficitMin: 75, deficitMax: 95, maintenanceMax: 115 };

// ═══════════════════════════════════════════════════════════════════════════════
// BOUNDARY TESTS — inclusive vs strict
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — boundary behavior (70/90/110)', () => {
  // Lower boundary of deficit (deficitMin)
  test('exactly at deficitMin (70) → deficit (inclusive)', () => {
    const r = classifyEnergyBalance(70, RANGES_70_90_110);
    expect(r.zone).toBe('deficit');
    expect(r.displayPercent).toBe(70);
  });

  test('one below deficitMin (69) → below_range', () => {
    const r = classifyEnergyBalance(69, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.displayPercent).toBe(69);
  });

  // Upper boundary of deficit (deficitMax)
  test('exactly at deficitMax (90) → deficit (inclusive)', () => {
    const r = classifyEnergyBalance(90, RANGES_70_90_110);
    expect(r.zone).toBe('deficit');
    expect(r.displayPercent).toBe(90);
  });

  test('one above deficitMax (91) → maintenance', () => {
    const r = classifyEnergyBalance(91, RANGES_70_90_110);
    expect(r.zone).toBe('maintenance');
    expect(r.displayPercent).toBe(91);
  });

  // Upper boundary of maintenance (maintenanceMax)
  test('exactly at maintenanceMax (110) → maintenance (inclusive)', () => {
    const r = classifyEnergyBalance(110, RANGES_70_90_110);
    expect(r.zone).toBe('maintenance');
    expect(r.displayPercent).toBe(110);
  });

  test('one above maintenanceMax (111) → surplus', () => {
    const r = classifyEnergyBalance(111, RANGES_70_90_110);
    expect(r.zone).toBe('surplus');
    expect(r.displayPercent).toBe(111);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ROUNDING AT BOUNDARIES — values that round to the boundary
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — rounding at boundaries', () => {
  // 89.5 rounds to 90 (Math.round banker's: .5 rounds up in JS) → 90 is deficit
  test('89.5 rounds to 90 → deficit', () => {
    const r = classifyEnergyBalance(89.5, RANGES_70_90_110);
    expect(r.displayPercent).toBe(90);
    expect(r.zone).toBe('deficit');
  });

  // 90.4 rounds to 90 → deficit
  test('90.4 rounds to 90 → deficit', () => {
    const r = classifyEnergyBalance(90.4, RANGES_70_90_110);
    expect(r.displayPercent).toBe(90);
    expect(r.zone).toBe('deficit');
  });

  // 90.5 rounds to 91 (JS Math.round: .5 rounds up) → maintenance
  test('90.5 rounds to 91 → maintenance', () => {
    const r = classifyEnergyBalance(90.5, RANGES_70_90_110);
    expect(r.displayPercent).toBe(91);
    expect(r.zone).toBe('maintenance');
  });

  // 90.6 rounds to 91 → maintenance
  test('90.6 rounds to 91 → maintenance', () => {
    const r = classifyEnergyBalance(90.6, RANGES_70_90_110);
    expect(r.displayPercent).toBe(91);
    expect(r.zone).toBe('maintenance');
  });

  // 69.5 rounds to 70 → deficit (not below_range)
  test('69.5 rounds to 70 → deficit', () => {
    const r = classifyEnergyBalance(69.5, RANGES_70_90_110);
    expect(r.displayPercent).toBe(70);
    expect(r.zone).toBe('deficit');
  });

  // 69.4 rounds to 69 → below_range
  test('69.4 rounds to 69 → below_range', () => {
    const r = classifyEnergyBalance(69.4, RANGES_70_90_110);
    expect(r.displayPercent).toBe(69);
    expect(r.zone).toBe('below_range');
  });

  // 110.5 rounds to 111 → surplus (JS Math.round: .5 rounds up for positive)
  test('110.5 rounds to 111 → surplus', () => {
    const r = classifyEnergyBalance(110.5, RANGES_70_90_110);
    expect(r.displayPercent).toBe(111);
    expect(r.zone).toBe('surplus');
  });

  // 110.4 rounds to 110 → maintenance
  test('110.4 rounds to 110 → maintenance', () => {
    const r = classifyEnergyBalance(110.4, RANGES_70_90_110);
    expect(r.displayPercent).toBe(110);
    expect(r.zone).toBe('maintenance');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ALL ZONES — representative cases
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — all zones representative', () => {
  test('below_range: 50%', () => {
    const r = classifyEnergyBalance(50, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.label).toBe('Déficit agresivo');
  });

  test('deficit: 80%', () => {
    const r = classifyEnergyBalance(80, RANGES_70_90_110);
    expect(r.zone).toBe('deficit');
    expect(r.label).toBe('Déficit');
    expect(r.isValid).toBe(true);
  });

  test('maintenance: 100%', () => {
    const r = classifyEnergyBalance(100, RANGES_70_90_110);
    expect(r.zone).toBe('maintenance');
    expect(r.label).toBe('Mantención');
  });

  test('surplus: 130%', () => {
    const r = classifyEnergyBalance(130, RANGES_70_90_110);
    expect(r.zone).toBe('surplus');
    expect(r.label).toBe('Superávit');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// THREE GOAL PRESETS — verify classification matches intent
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — goal presets', () => {
  test('deficit preset (70/90/110): 85% is in deficit zone', () => {
    const r = classifyEnergyBalance(85, RANGE_PRESETS_BY_GOAL.deficit);
    expect(r.zone).toBe('deficit');
  });

  test('manten preset (90/110/130): 100% is in deficit zone (user defines this as their target range)', () => {
    const r = classifyEnergyBalance(100, RANGE_PRESETS_BY_GOAL.manten);
    expect(r.zone).toBe('deficit');
  });

  test('manten preset (90/110/130): 120% is in maintenance zone', () => {
    const r = classifyEnergyBalance(120, RANGE_PRESETS_BY_GOAL.manten);
    expect(r.zone).toBe('maintenance');
  });

  test('super preset (110/130/150): 120% is in deficit zone', () => {
    const r = classifyEnergyBalance(120, RANGE_PRESETS_BY_GOAL.super);
    expect(r.zone).toBe('deficit');
  });

  test('super preset (110/130/150): 140% is in maintenance zone', () => {
    const r = classifyEnergyBalance(140, RANGE_PRESETS_BY_GOAL.super);
    expect(r.zone).toBe('maintenance');
  });

  test('super preset (110/130/150): 160% is surplus', () => {
    const r = classifyEnergyBalance(160, RANGE_PRESETS_BY_GOAL.super);
    expect(r.zone).toBe('surplus');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// EDGE NUMERIC VALUES
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — edge numeric values', () => {
  // 0% (possible if kcalIngested = 0, kcalBurned > 0 → caller passes 0)
  test('0% → below_range', () => {
    const r = classifyEnergyBalance(0, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.displayPercent).toBe(0);
  });

  // Negative (theoretically impossible but test robustness)
  test('-5% → below_range', () => {
    const r = classifyEnergyBalance(-5, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.displayPercent).toBe(-5);
  });

  // Very high value
  test('500% → surplus', () => {
    const r = classifyEnergyBalance(500, RANGES_70_90_110);
    expect(r.zone).toBe('surplus');
    expect(r.displayPercent).toBe(500);
  });

  // NaN (what happens if caller passes bad data — division by zero upstream)
  test('NaN → below_range (guarded: non-finite input returns below_range with displayPercent 0)', () => {
    const r = classifyEnergyBalance(NaN, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.displayPercent).toBe(0);
    expect(r.isValid).toBe(false);
  });

  // Infinity (edge case if kcalBurned approaches 0)
  test('Infinity → below_range (guarded: non-finite input)', () => {
    const r = classifyEnergyBalance(Infinity, RANGES_70_90_110);
    expect(r.zone).toBe('below_range');
    expect(r.displayPercent).toBe(0);
    expect(r.isValid).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// CUSTOM RANGES — verify different range widths work
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — custom ranges 75/95/115', () => {
  test('74 → below_range', () => {
    expect(classifyEnergyBalance(74, RANGES_75_95_115).zone).toBe('below_range');
  });

  test('75 → deficit (lower bound inclusive)', () => {
    expect(classifyEnergyBalance(75, RANGES_75_95_115).zone).toBe('deficit');
  });

  test('95 → deficit (upper bound inclusive)', () => {
    expect(classifyEnergyBalance(95, RANGES_75_95_115).zone).toBe('deficit');
  });

  test('96 → maintenance', () => {
    expect(classifyEnergyBalance(96, RANGES_75_95_115).zone).toBe('maintenance');
  });

  test('115 → maintenance (upper bound inclusive)', () => {
    expect(classifyEnergyBalance(115, RANGES_75_95_115).zone).toBe('maintenance');
  });

  test('116 → surplus', () => {
    expect(classifyEnergyBalance(116, RANGES_75_95_115).zone).toBe('surplus');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// NO ZONE OVERLAP — exhaustive integer check
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — no overlapping zones', () => {
  test('every integer 0-200 maps to exactly one zone (70/90/110)', () => {
    for (let p = 0; p <= 200; p++) {
      const r = classifyEnergyBalance(p, RANGES_70_90_110);
      const zones: string[] = ['below_range', 'deficit', 'maintenance', 'surplus'];
      expect(zones).toContain(r.zone);
      expect(r.displayPercent).toBe(p);
    }
  });

  test('zone transitions happen at exactly the right points', () => {
    // below_range → deficit at deficitMin
    expect(classifyEnergyBalance(69, RANGES_70_90_110).zone).toBe('below_range');
    expect(classifyEnergyBalance(70, RANGES_70_90_110).zone).toBe('deficit');
    // deficit → maintenance at deficitMax + 1
    expect(classifyEnergyBalance(90, RANGES_70_90_110).zone).toBe('deficit');
    expect(classifyEnergyBalance(91, RANGES_70_90_110).zone).toBe('maintenance');
    // maintenance → surplus at maintenanceMax + 1
    expect(classifyEnergyBalance(110, RANGES_70_90_110).zone).toBe('maintenance');
    expect(classifyEnergyBalance(111, RANGES_70_90_110).zone).toBe('surplus');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// displayPercent — always matches the rounded value used for classification
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyEnergyBalance — displayPercent consistency', () => {
  test('displayPercent is Math.round of input', () => {
    const cases = [0, 50, 69.4, 69.5, 70, 89.5, 90, 90.4, 90.5, 90.6, 100, 110, 110.4, 110.5, 111, 150];
    for (const raw of cases) {
      const r = classifyEnergyBalance(raw, RANGES_70_90_110);
      expect(r.displayPercent).toBe(Math.round(raw));
    }
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// getRangeCopy
// ═══════════════════════════════════════════════════════════════════════════════

describe('getRangeCopy — maintenance starts at deficitMax + 1', () => {
  test('ranges 70/90/110', () => {
    const copy = getRangeCopy(RANGES_70_90_110);
    expect(copy.deficit).toBe('70 a 90');
    expect(copy.maintenance).toBe('91 a 110');
    expect(copy.surplus).toBe('sobre 110');
  });

  test('ranges 75/95/115', () => {
    const copy = getRangeCopy(RANGES_75_95_115);
    expect(copy.deficit).toBe('75 a 95');
    expect(copy.maintenance).toBe('96 a 115');
    expect(copy.surplus).toBe('sobre 115');
  });

  test('no shared number between deficit and maintenance copy', () => {
    const copy = getRangeCopy(RANGES_70_90_110);
    const deficitMax = 90;
    const maintenanceStart = parseInt(copy.maintenance.split(' ')[0]);
    expect(maintenanceStart).toBe(deficitMax + 1);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// parseUserRanges
// ═══════════════════════════════════════════════════════════════════════════════

describe('parseUserRanges', () => {
  test('valid strings return correct ranges with derived maintenanceMax', () => {
    const r = parseUserRanges('70', '90');
    expect(r).toEqual({ deficitMin: 70, deficitMax: 90, maintenanceMax: 110 });
  });

  test('explicit maintenanceMax overrides derived', () => {
    const r = parseUserRanges('70', '90', '120');
    expect(r).toEqual({ deficitMin: 70, deficitMax: 90, maintenanceMax: 120 });
  });

  test('missing balanceMin returns null', () => {
    expect(parseUserRanges(undefined, '90')).toBeNull();
  });

  test('missing balanceMax returns null', () => {
    expect(parseUserRanges('70', undefined)).toBeNull();
  });

  test('invalid string returns null', () => {
    expect(parseUserRanges('abc', '90')).toBeNull();
  });

  test('deficitMin >= deficitMax returns null', () => {
    expect(parseUserRanges('90', '90')).toBeNull();
    expect(parseUserRanges('91', '90')).toBeNull();
  });

  test('deficitMax >= maintenanceMax returns null', () => {
    expect(parseUserRanges('70', '90', '90')).toBeNull();
    expect(parseUserRanges('70', '90', '80')).toBeNull();
  });

  test('invalid maintenanceMax string returns null', () => {
    expect(parseUserRanges('70', '90', 'abc')).toBeNull();
  });
});
