import {
  classifyProtein,
  classifyCarbs,
  MACRO_CRITICAL_LOW_PCT,
  DEFAULT_PROT_RANGE_MIN,
  DEFAULT_PROT_RANGE_MAX,
  DEFAULT_CARB_RANGE_MIN,
  DEFAULT_CARB_RANGE_MAX,
} from '../domain/nutrition/macroThresholds';

// Default ranges: min=90, max=100

// ═══════════════════════════════════════════════════════════════════════════════
// ASYMMETRY: protein max does NOT invalidate, carb max DOES
// ═══════════════════════════════════════════════════════════════════════════════

describe('Asymmetry: protein above max is compliant, carbs above max is not', () => {
  const min = 90, max = 100;

  test('protein at 150% (well above max) → above, inCompliance TRUE', () => {
    const r = classifyProtein(150, min, max);
    expect(r.status).toBe('above');
    expect(r.label).toBe('Por encima');
    expect(r.inCompliance).toBe(true);
  });

  test('protein at 101% (just above max) → above, inCompliance TRUE', () => {
    const r = classifyProtein(101, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(true);
  });

  test('carbs at 150% (well above max) → above, inCompliance FALSE', () => {
    const r = classifyCarbs(150, min, max);
    expect(r.status).toBe('above');
    expect(r.label).toBe('Por encima');
    expect(r.inCompliance).toBe(false);
  });

  test('carbs at 101% (just above max) → above, inCompliance FALSE', () => {
    const r = classifyCarbs(101, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(false);
  });

  test('both in_goal at 95% → inCompliance TRUE for both', () => {
    expect(classifyProtein(95, min, max).inCompliance).toBe(true);
    expect(classifyCarbs(95, min, max).inCompliance).toBe(true);
  });

  test('both below min at 80% → inCompliance FALSE for both', () => {
    expect(classifyProtein(80, min, max).inCompliance).toBe(false);
    expect(classifyCarbs(80, min, max).inCompliance).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// BOUNDARY TESTS — classifyProtein
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyProtein — boundaries (90/100)', () => {
  const min = 90, max = 100;

  // rangeMin boundary
  test('exactly at rangeMin (90) → in_goal', () => {
    const r = classifyProtein(90, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.inCompliance).toBe(true);
  });

  test('one below rangeMin (89) → low', () => {
    const r = classifyProtein(89, min, max);
    expect(r.status).toBe('low');
    expect(r.inCompliance).toBe(false);
  });

  // rangeMax boundary
  test('exactly at rangeMax (100) → in_goal (not above)', () => {
    const r = classifyProtein(100, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.inCompliance).toBe(true);
  });

  test('one above rangeMax (101) → above', () => {
    const r = classifyProtein(101, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(true); // protein: above is still compliant
  });

  // MACRO_CRITICAL_LOW_PCT boundary (50)
  test('exactly at critical threshold (50) → low (not critical_low)', () => {
    const r = classifyProtein(50, min, max);
    expect(r.status).toBe('low');
    expect(r.label).toBe('Bajo');
  });

  test('one below critical threshold (49) → critical_low', () => {
    const r = classifyProtein(49, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.label).toBe('Muy bajo');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// BOUNDARY TESTS — classifyCarbs
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyCarbs — boundaries (90/100)', () => {
  const min = 90, max = 100;

  // rangeMin boundary
  test('exactly at rangeMin (90) → in_goal', () => {
    const r = classifyCarbs(90, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.inCompliance).toBe(true);
  });

  test('one below rangeMin (89) → low', () => {
    const r = classifyCarbs(89, min, max);
    expect(r.status).toBe('low');
    expect(r.inCompliance).toBe(false);
  });

  // rangeMax boundary
  test('exactly at rangeMax (100) → in_goal (inclusive)', () => {
    const r = classifyCarbs(100, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.inCompliance).toBe(true);
  });

  test('one above rangeMax (101) → above', () => {
    const r = classifyCarbs(101, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(false); // carbs: above invalidates
  });

  // MACRO_CRITICAL_LOW_PCT boundary (50)
  test('exactly at critical threshold (50) → low (not critical_low)', () => {
    const r = classifyCarbs(50, min, max);
    expect(r.status).toBe('low');
    expect(r.label).toBe('Bajo');
  });

  test('one below critical threshold (49) → critical_low', () => {
    const r = classifyCarbs(49, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.label).toBe('Muy bajo');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ALL STATES — representative cases
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyProtein — all states', () => {
  const min = 90, max = 100;

  test('critical_low: 30%', () => {
    const r = classifyProtein(30, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.label).toBe('Muy bajo');
    expect(r.inCompliance).toBe(false);
  });

  test('low: 70%', () => {
    const r = classifyProtein(70, min, max);
    expect(r.status).toBe('low');
    expect(r.label).toBe('Bajo');
    expect(r.inCompliance).toBe(false);
  });

  test('in_goal: 95%', () => {
    const r = classifyProtein(95, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.label).toBe('En objetivo');
    expect(r.inCompliance).toBe(true);
  });

  test('above: 120%', () => {
    const r = classifyProtein(120, min, max);
    expect(r.status).toBe('above');
    expect(r.label).toBe('Por encima');
    expect(r.inCompliance).toBe(true);
  });
});

describe('classifyCarbs — all states', () => {
  const min = 90, max = 100;

  test('critical_low: 30%', () => {
    const r = classifyCarbs(30, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.label).toBe('Muy bajo');
    expect(r.inCompliance).toBe(false);
  });

  test('low: 70%', () => {
    const r = classifyCarbs(70, min, max);
    expect(r.status).toBe('low');
    expect(r.label).toBe('Bajo');
    expect(r.inCompliance).toBe(false);
  });

  test('in_goal: 95%', () => {
    const r = classifyCarbs(95, min, max);
    expect(r.status).toBe('in_goal');
    expect(r.label).toBe('En objetivo');
    expect(r.inCompliance).toBe(true);
  });

  test('above: 120%', () => {
    const r = classifyCarbs(120, min, max);
    expect(r.status).toBe('above');
    expect(r.label).toBe('Por encima');
    expect(r.inCompliance).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// NaN AND EDGE CASES
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyProtein — NaN and edge values', () => {
  const min = 90, max = 100;

  // NaN: pct >= rangeMin → NaN >= 90 = false → pct >= 50 → NaN >= 50 = false → critical_low
  test('NaN pct → critical_low (all comparisons false, falls to else)', () => {
    const r = classifyProtein(NaN, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.inCompliance).toBe(false);
  });

  test('0% → critical_low (below 50)', () => {
    const r = classifyProtein(0, min, max);
    expect(r.status).toBe('critical_low');
  });

  test('negative pct → critical_low', () => {
    const r = classifyProtein(-10, min, max);
    expect(r.status).toBe('critical_low');
  });

  test('Infinity pct → above (Infinity >= 90 is true, Infinity > 100 is true)', () => {
    const r = classifyProtein(Infinity, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(true);
  });

  // rangeMin = NaN: pct >= NaN = false → pct >= 50 → follows normal low/critical path
  test('rangeMin NaN, pct 95 → low (95 >= NaN = false, 95 >= 50 = true)', () => {
    const r = classifyProtein(95, NaN, max);
    expect(r.status).toBe('low');
  });

  // rangeMax = NaN: pct >= rangeMin → true, then pct > NaN → false → in_goal
  test('rangeMax NaN, pct 95 → in_goal (95 >= 90 = true, 95 > NaN = false → not above)', () => {
    const r = classifyProtein(95, min, NaN);
    expect(r.status).toBe('in_goal');
  });
});

describe('classifyCarbs — NaN and edge values', () => {
  const min = 90, max = 100;

  // NaN: pct >= rangeMin && pct <= rangeMax → NaN >= 90 = false → first condition fails
  // pct > rangeMax → NaN > 100 = false
  // pct >= 50 → NaN >= 50 = false
  // else → critical_low
  test('NaN pct → critical_low (all comparisons false)', () => {
    const r = classifyCarbs(NaN, min, max);
    expect(r.status).toBe('critical_low');
    expect(r.inCompliance).toBe(false);
  });

  test('0% → critical_low', () => {
    const r = classifyCarbs(0, min, max);
    expect(r.status).toBe('critical_low');
  });

  test('negative pct → critical_low', () => {
    const r = classifyCarbs(-10, min, max);
    expect(r.status).toBe('critical_low');
  });

  test('Infinity pct → above (Infinity >= 90 && Infinity <= 100 = false, Infinity > 100 = true)', () => {
    const r = classifyCarbs(Infinity, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// ROUNDING CASES — values near boundaries
// (caller rounds before calling, but verify behavior at integer boundaries)
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyProtein — boundary transitions are at exact integers', () => {
  const min = 90, max = 100;

  // The transition from low → in_goal happens at exactly min (90)
  test('89 → low, 90 → in_goal', () => {
    expect(classifyProtein(89, min, max).status).toBe('low');
    expect(classifyProtein(90, min, max).status).toBe('in_goal');
  });

  // The transition from in_goal → above happens at max + 1 (101)
  test('100 → in_goal, 101 → above', () => {
    expect(classifyProtein(100, min, max).status).toBe('in_goal');
    expect(classifyProtein(101, min, max).status).toBe('above');
  });

  // The transition from critical_low → low happens at exactly 50
  test('49 → critical_low, 50 → low', () => {
    expect(classifyProtein(49, min, max).status).toBe('critical_low');
    expect(classifyProtein(50, min, max).status).toBe('low');
  });
});

describe('classifyCarbs — boundary transitions are at exact integers', () => {
  const min = 90, max = 100;

  // low → in_goal at min (90)
  test('89 → low, 90 → in_goal', () => {
    expect(classifyCarbs(89, min, max).status).toBe('low');
    expect(classifyCarbs(90, min, max).status).toBe('in_goal');
  });

  // in_goal → above at max + 1 (101)
  test('100 → in_goal, 101 → above', () => {
    expect(classifyCarbs(100, min, max).status).toBe('in_goal');
    expect(classifyCarbs(101, min, max).status).toBe('above');
  });

  // critical_low → low at 50
  test('49 → critical_low, 50 → low', () => {
    expect(classifyCarbs(49, min, max).status).toBe('critical_low');
    expect(classifyCarbs(50, min, max).status).toBe('low');
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// CUSTOM RANGES — verify with different min/max
// ═══════════════════════════════════════════════════════════════════════════════

describe('classifyProtein — custom ranges (80/120)', () => {
  const min = 80, max = 120;

  test('79 → low', () => {
    expect(classifyProtein(79, min, max).status).toBe('low');
  });

  test('80 → in_goal', () => {
    expect(classifyProtein(80, min, max).status).toBe('in_goal');
  });

  test('120 → in_goal (max inclusive)', () => {
    expect(classifyProtein(120, min, max).status).toBe('in_goal');
  });

  test('121 → above (compliant)', () => {
    const r = classifyProtein(121, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(true);
  });
});

describe('classifyCarbs — custom ranges (80/120)', () => {
  const min = 80, max = 120;

  test('79 → low', () => {
    expect(classifyCarbs(79, min, max).status).toBe('low');
  });

  test('80 → in_goal', () => {
    expect(classifyCarbs(80, min, max).status).toBe('in_goal');
  });

  test('120 → in_goal (max inclusive)', () => {
    expect(classifyCarbs(120, min, max).status).toBe('in_goal');
  });

  test('121 → above (NOT compliant)', () => {
    const r = classifyCarbs(121, min, max);
    expect(r.status).toBe('above');
    expect(r.inCompliance).toBe(false);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// CRITICAL LOW THRESHOLD — hardcoded at 50
// ═══════════════════════════════════════════════════════════════════════════════

describe('MACRO_CRITICAL_LOW_PCT constant', () => {
  test('is 50', () => {
    expect(MACRO_CRITICAL_LOW_PCT).toBe(50);
  });
});

// ═══════════════════════════════════════════════════════════════════════════════
// DIVERGENCE CHECK — compare behavior with classifyEnergyBalance
// Both macro classifiers and energy balance use inclusive boundaries.
// Transitions happen at boundary + 1.
// ═══════════════════════════════════════════════════════════════════════════════

describe('Boundary consistency across classifiers', () => {
  test('protein: rangeMin inclusive (same as energyBalance deficitMin)', () => {
    // Both: value at boundary = in the zone (not below)
    expect(classifyProtein(90, 90, 100).status).toBe('in_goal');
  });

  test('protein: rangeMax inclusive (same as energyBalance deficitMax)', () => {
    // Both: value at boundary = in the zone
    expect(classifyProtein(100, 90, 100).status).toBe('in_goal');
  });

  test('carbs: rangeMin inclusive', () => {
    expect(classifyCarbs(90, 90, 100).status).toBe('in_goal');
  });

  test('carbs: rangeMax inclusive', () => {
    expect(classifyCarbs(100, 90, 100).status).toBe('in_goal');
  });

  // Divergence from classifyEnergyBalance:
  // - energyBalance NaN → 'surplus' (falls to else after all false)
  // - protein NaN → 'critical_low' (falls to else after all false)
  // - carbs NaN → 'critical_low' (falls to else after all false)
  // This is a DIVERGENCE: same input pattern, different behavior.
  test('NaN divergence: energy→surplus, macros→critical_low', () => {
    expect(classifyProtein(NaN, 90, 100).status).toBe('critical_low');
    expect(classifyCarbs(NaN, 90, 100).status).toBe('critical_low');
    // For reference: classifyEnergyBalance(NaN, ranges) → 'surplus'
  });
});
