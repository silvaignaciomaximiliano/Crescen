import { sanitizeMacros } from '../utils/sanitizeMacros';

describe('sanitizeMacros', () => {
  it('passes through valid integer values unchanged', () => {
    expect(sanitizeMacros(250, 46, 10, 8, 150)).toEqual({
      kcal: 250, prot: 46, carb: 10, fat: 8, gramos: 150,
    });
  });

  it('rounds decimals to integers', () => {
    expect(sanitizeMacros(250.4, 46.6, 10.5, 8.49, 149.5)).toEqual({
      kcal: 250, prot: 47, carb: 11, fat: 8, gramos: 150,
    });
  });

  it('clamps kcal to 0..9999', () => {
    expect(sanitizeMacros(-100, 0, 0, 0, 100).kcal).toBe(0);
    expect(sanitizeMacros(12000, 0, 0, 0, 100).kcal).toBe(9999);
  });

  it('clamps prot/carb/fat to 0..999', () => {
    const hi = sanitizeMacros(0, 5000, 5000, 5000, 100);
    expect(hi.prot).toBe(999);
    expect(hi.carb).toBe(999);
    expect(hi.fat).toBe(999);
    const lo = sanitizeMacros(0, -5, -5, -5, 100);
    expect(lo.prot).toBe(0);
    expect(lo.carb).toBe(0);
    expect(lo.fat).toBe(0);
  });

  it('clamps gramos to a minimum of 1 (a 0g record is meaningless)', () => {
    expect(sanitizeMacros(100, 0, 0, 0, 0).gramos).toBe(1);
    expect(sanitizeMacros(100, 0, 0, 0, -50).gramos).toBe(1);
  });

  it('clamps gramos to a maximum of 9999', () => {
    expect(sanitizeMacros(100, 0, 0, 0, 50000).gramos).toBe(9999);
  });

  it('handles NaN by producing NaN (caller is responsible for parse validity)', () => {
    // Math.round(NaN) === NaN; Math.min/max propagate NaN. Documents current behavior:
    // onSave already parses with `|| 0` fallbacks before calling, so NaN never reaches here.
    expect(Number.isNaN(sanitizeMacros(NaN, 0, 0, 0, 100).kcal)).toBe(true);
  });
});
