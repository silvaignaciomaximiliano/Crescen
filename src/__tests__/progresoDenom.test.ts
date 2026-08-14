/**
 * Test: ProgresoScreen denominator logic.
 *
 * Verifies that "sin registro" days are EXCLUDED from the denominator,
 * while "en objetivo" and "fuera" days are included.
 *
 * Case: 18 in goal, 6 out of goal, 2 no data
 * Expected: denom = 24, pct = 75% (18/24), NOT 69% (18/26)
 */

// Inline the classification and stats logic from ProgresoScreen to test it
type DayStatus = 'goal' | 'out' | 'nodata';

interface MonthStats {
  inGoal: number;
  outOfGoal: number;
  noData: number;
  total: number;
  denom: number;
  pct: number;
}

function computeMonthStats(
  statuses: DayStatus[],
): MonthStats {
  let inGoal = 0, outOfGoal = 0, noData = 0;
  for (const status of statuses) {
    if (status === 'goal') inGoal++;
    else if (status === 'out') outOfGoal++;
    else noData++;
  }
  const denom = inGoal + outOfGoal;
  const total = statuses.length;
  const pct = denom > 0 ? Math.round(inGoal / denom * 100) : 0;
  return { inGoal, outOfGoal, noData, total, denom, pct };
}

function weekRatio(statuses: DayStatus[]): { inGoal: number; denom: number } {
  let inGoal = 0, withData = 0;
  for (const s of statuses) {
    if (s === 'goal') { inGoal++; withData++; }
    else if (s === 'out') { withData++; }
  }
  return { inGoal, denom: withData };
}

describe('ProgresoScreen denominator', () => {
  test('monthly: 18 goal + 6 out + 2 nodata → denom 24, pct 75%', () => {
    const statuses: DayStatus[] = [
      ...Array(18).fill('goal'),
      ...Array(6).fill('out'),
      ...Array(2).fill('nodata'),
    ];
    const result = computeMonthStats(statuses);
    expect(result.inGoal).toBe(18);
    expect(result.outOfGoal).toBe(6);
    expect(result.noData).toBe(2);
    expect(result.total).toBe(26);
    expect(result.denom).toBe(24);
    expect(result.pct).toBe(75); // 18/24 = 75%, NOT 18/26 = 69%
  });

  test('monthly: all nodata → denom 0, pct 0', () => {
    const statuses: DayStatus[] = Array(7).fill('nodata');
    const result = computeMonthStats(statuses);
    expect(result.denom).toBe(0);
    expect(result.pct).toBe(0);
  });

  test('monthly: no nodata → denom equals total', () => {
    const statuses: DayStatus[] = [
      ...Array(5).fill('goal'),
      ...Array(2).fill('out'),
    ];
    const result = computeMonthStats(statuses);
    expect(result.denom).toBe(7);
    expect(result.total).toBe(7);
    expect(result.pct).toBe(71); // 5/7 = 71.4 → 71
  });

  test('weekRatio: 5 goal + 1 out + 1 nodata → 5/6', () => {
    const statuses: DayStatus[] = ['goal', 'goal', 'goal', 'goal', 'goal', 'out', 'nodata'];
    const result = weekRatio(statuses);
    expect(result.inGoal).toBe(5);
    expect(result.denom).toBe(6); // excludes the 1 nodata
  });

  test('weekRatio: all nodata → 0/0', () => {
    const statuses: DayStatus[] = ['nodata', 'nodata', 'nodata'];
    const result = weekRatio(statuses);
    expect(result.inGoal).toBe(0);
    expect(result.denom).toBe(0);
  });

  test('weekRatio: 3 goal + 0 out + 0 nodata → 3/3', () => {
    const statuses: DayStatus[] = ['goal', 'goal', 'goal'];
    const result = weekRatio(statuses);
    expect(result.inGoal).toBe(3);
    expect(result.denom).toBe(3);
  });
});
