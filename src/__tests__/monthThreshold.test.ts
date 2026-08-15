import { classifyMonthPct } from '../domain/nutrition/monthThreshold';

describe('classifyMonthPct — boundary behavior', () => {
  test('exactly at threshold (90) → isGoodMonth true (inclusive)', () => {
    expect(classifyMonthPct(90, 90, 30).isGoodMonth).toBe(true);
  });

  test('one below threshold (89) → isGoodMonth false', () => {
    expect(classifyMonthPct(89, 90, 30).isGoodMonth).toBe(false);
  });

  test('one above threshold (91) → isGoodMonth true', () => {
    expect(classifyMonthPct(91, 90, 30).isGoodMonth).toBe(true);
  });

  test('100% with threshold 100 → isGoodMonth true', () => {
    expect(classifyMonthPct(100, 100, 30).isGoodMonth).toBe(true);
  });

  test('99% with threshold 100 → isGoodMonth false', () => {
    expect(classifyMonthPct(99, 100, 30).isGoodMonth).toBe(false);
  });

  test('1% with threshold 1 → isGoodMonth true', () => {
    expect(classifyMonthPct(1, 1, 30).isGoodMonth).toBe(true);
  });

  test('0% with threshold 1 → isGoodMonth false', () => {
    expect(classifyMonthPct(0, 1, 30).isGoodMonth).toBe(false);
  });
});

describe('classifyMonthPct — null/unclassifiable cases', () => {
  test('threshold null → isGoodMonth null', () => {
    expect(classifyMonthPct(85, null, 30).isGoodMonth).toBeNull();
  });

  test('denom 0 (no evaluable days) → isGoodMonth null', () => {
    expect(classifyMonthPct(0, 90, 0).isGoodMonth).toBeNull();
  });

  test('denom negative → isGoodMonth null', () => {
    expect(classifyMonthPct(50, 90, -1).isGoodMonth).toBeNull();
  });

  test('pct NaN → isGoodMonth null', () => {
    expect(classifyMonthPct(NaN, 90, 30).isGoodMonth).toBeNull();
  });

  test('threshold NaN → isGoodMonth null', () => {
    expect(classifyMonthPct(85, NaN, 30).isGoodMonth).toBeNull();
  });

  test('pct Infinity → isGoodMonth null', () => {
    expect(classifyMonthPct(Infinity, 90, 30).isGoodMonth).toBeNull();
  });

  test('threshold defined but denom 0 (month with zero closed days) → isGoodMonth null', () => {
    // This is the case: user has threshold=90 but no days were closed yet this month.
    // Must NOT produce NaN or false — absence of data is not a failure.
    expect(classifyMonthPct(0, 90, 0).isGoodMonth).toBeNull();
  });
});

describe('classifyMonthPct — representative cases', () => {
  test('75% with threshold 70 → good month', () => {
    expect(classifyMonthPct(75, 70, 20).isGoodMonth).toBe(true);
  });

  test('50% with threshold 70 → not good month', () => {
    expect(classifyMonthPct(50, 70, 20).isGoodMonth).toBe(false);
  });

  test('100% with threshold 90 → good month', () => {
    expect(classifyMonthPct(100, 90, 7).isGoodMonth).toBe(true);
  });

  test('0% with threshold 90 → not good month', () => {
    expect(classifyMonthPct(0, 90, 15).isGoodMonth).toBe(false);
  });
});
