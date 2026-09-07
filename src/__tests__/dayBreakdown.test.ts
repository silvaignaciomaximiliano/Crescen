/**
 * Tests for the Progreso fine-grained breakdown (domain/progreso/dayBreakdown).
 * Counting logic with easy-to-miss borders:
 *  - calories relative to the DAY'S goal (snapshot, not current profile)
 *  - protein "above" counts as compliant; carbs "above" invalidates
 *  - partial expenditure is its OWN category, out of the denominator
 *  - the adherence % must match the old collapsed logic
 */
import {
  classifyCalDay, computeCalBreakdown,
  classifyProtDay, classifyCarbDay, computeMacroBreakdown,
  type CalDayInput, type MacroDayInput,
} from '../domain/progreso/dayBreakdown';
import { RANGE_PRESETS_BY_GOAL } from '../domain/energyBalance/classifyEnergyBalance';

const deficitRanges = RANGE_PRESETS_BY_GOAL.deficit; // 70/90/110
const mantenRanges = RANGE_PRESETS_BY_GOAL.manten;   // 90/110/130

// ─── Calories: relative to the day's goal ──────────────────────────────────────

describe('classifyCalDay — relative to the day goal', () => {
  const base = { kcalBurned: 1000, goal: 'deficit', ranges: deficitRanges } as const;

  it('deficit day, intake in deficit zone → in_goal', () => {
    // 80% → deficit zone (70..90) = goal → in_goal
    expect(classifyCalDay({ ...base, kcalIng: 800 })).toBe('in_goal');
  });

  it('deficit day, intake in maintenance → above (ate more than goal)', () => {
    // 100% → maintenance, above the deficit goal
    expect(classifyCalDay({ ...base, kcalIng: 1000 })).toBe('above');
  });

  it('deficit day, intake in surplus → above', () => {
    expect(classifyCalDay({ ...base, kcalIng: 1200 })).toBe('above');
  });

  it('deficit day, intake below range → critical_low (déficit agresivo)', () => {
    // 50% → below_range, and below_range is NOT the goal → critical_low
    expect(classifyCalDay({ ...base, kcalIng: 500 })).toBe('critical_low');
  });

  it('SAME intake classifies differently under a different day goal (snapshot matters)', () => {
    // 120% intake: under a deficit goal (70/90/110) → surplus zone, above the goal → above.
    // Under a maintenance goal (90/110/130) → 120 is in the maintenance zone (111..130) → in_goal.
    expect(classifyCalDay({ kcalBurned: 1000, kcalIng: 1200, goal: 'deficit', ranges: deficitRanges })).toBe('above');
    expect(classifyCalDay({ kcalBurned: 1000, kcalIng: 1200, goal: 'manten', ranges: mantenRanges })).toBe('in_goal');
  });

  it('maintenance day, intake in deficit zone → below', () => {
    // 80% with manten ranges (90/110/130): 80 < 90 → below_range zone, target=maintenance.
    // below_range is not the goal and is the extreme low → critical_low.
    expect(classifyCalDay({ kcalBurned: 1000, kcalIng: 800, goal: 'manten', ranges: mantenRanges })).toBe('critical_low');
    // 95% → deficit zone (90..110? no: deficit is 90..110 for manten preset) → in maintenance? 95<=110 deficit
    // 95 is within deficit band (90..110) which is BELOW maintenance target → below
    expect(classifyCalDay({ kcalBurned: 1000, kcalIng: 950, goal: 'manten', ranges: mantenRanges })).toBe('below');
  });

  it('no food → nodata', () => {
    expect(classifyCalDay({ ...base, kcalIng: null })).toBe('nodata');
  });

  it('no expenditure → nodata', () => {
    expect(classifyCalDay({ ...base, kcalIng: 800, kcalBurned: 0 })).toBe('nodata');
  });

  it('partial expenditure → partial (its own category, not nodata)', () => {
    expect(classifyCalDay({ ...base, kcalIng: 800, completeness: 'partial_no_basal' })).toBe('partial');
    expect(classifyCalDay({ ...base, kcalIng: 800, completeness: 'partial_no_active' })).toBe('partial');
  });
});

describe('computeCalBreakdown — counts and denominator', () => {
  it('partial is out of the denominator; nodata too; pct = inGoal/denom', () => {
    const days: CalDayInput[] = [
      { kcalBurned: 1000, kcalIng: 800, goal: 'deficit', ranges: deficitRanges },  // in_goal
      { kcalBurned: 1000, kcalIng: 800, goal: 'deficit', ranges: deficitRanges },  // in_goal
      { kcalBurned: 1000, kcalIng: 1000, goal: 'deficit', ranges: deficitRanges }, // above
      { kcalBurned: 1000, kcalIng: 500, goal: 'deficit', ranges: deficitRanges },  // critical_low
      { kcalBurned: 1000, kcalIng: 800, goal: 'deficit', ranges: deficitRanges, completeness: 'partial_no_basal' }, // partial
      { kcalBurned: 1000, kcalIng: null, goal: 'deficit', ranges: deficitRanges }, // nodata
    ];
    const b = computeCalBreakdown(days);
    expect(b).toMatchObject({ inGoal: 2, above: 1, below: 0, criticalLow: 1, partial: 1, noData: 1 });
    expect(b.denom).toBe(4);              // 2 + 1 + 0 + 1, excludes partial & nodata
    expect(b.pct).toBe(50);               // 2/4
  });

  it('empty → pct 0, no divide-by-zero', () => {
    expect(computeCalBreakdown([]).pct).toBe(0);
  });
});

// ─── Macros: protein vs carb asymmetry ─────────────────────────────────────────

describe('macro classification', () => {
  const min = 90, max = 100, goalG = 100;

  it('protein above max → above (but compliant)', () => {
    expect(classifyProtDay({ value: 200, goalG, rangeMin: min, rangeMax: max })).toBe('above');
  });
  it('carb above max → above (invalidates)', () => {
    expect(classifyCarbDay({ value: 200, goalG, rangeMin: min, rangeMax: max })).toBe('above');
  });
  it('in range → in_goal for both', () => {
    expect(classifyProtDay({ value: 95, goalG, rangeMin: min, rangeMax: max })).toBe('in_goal');
    expect(classifyCarbDay({ value: 95, goalG, rangeMin: min, rangeMax: max })).toBe('in_goal');
  });
  it('below critical (< 50%) → critical_low', () => {
    expect(classifyProtDay({ value: 40, goalG, rangeMin: min, rangeMax: max })).toBe('critical_low');
  });
  it('between 50% and min → low', () => {
    expect(classifyProtDay({ value: 70, goalG, rangeMin: min, rangeMax: max })).toBe('low');
  });
  it('no macro value → nodata', () => {
    expect(classifyProtDay({ value: null, goalG, rangeMin: min, rangeMax: max })).toBe('nodata');
  });
});

describe('computeMacroBreakdown — asymmetry in compliance %', () => {
  const min = 90, max = 100, goalG = 100;
  const days: MacroDayInput[] = [
    { value: 95, goalG, rangeMin: min, rangeMax: max },   // in_goal
    { value: 200, goalG, rangeMin: min, rangeMax: max },  // above
    { value: 70, goalG, rangeMin: min, rangeMax: max },   // low
    { value: 40, goalG, rangeMin: min, rangeMax: max },   // critical_low
    { value: null, goalG, rangeMin: min, rangeMax: max }, // nodata
  ];

  it('protein: above counts as compliant → pct = (in_goal+above)/denom', () => {
    const b = computeMacroBreakdown(days, classifyProtDay, true);
    expect(b).toMatchObject({ inGoal: 1, above: 1, low: 1, criticalLow: 1, noData: 1 });
    expect(b.denom).toBe(4);      // excludes nodata
    expect(b.pct).toBe(50);       // (1 in_goal + 1 above) / 4
  });

  it('carb: above invalidates → pct = in_goal/denom', () => {
    const b = computeMacroBreakdown(days, classifyCarbDay, false);
    expect(b.denom).toBe(4);
    expect(b.pct).toBe(25);       // 1 in_goal / 4
  });
});
