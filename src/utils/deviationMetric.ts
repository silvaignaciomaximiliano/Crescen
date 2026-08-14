/**
 * Deviation metric — compares nutri's caloric reference against actual wearable expenditure.
 * Only for the nutritionist. NEVER shown to the patient.
 *
 * Helps the nutri calibrate their estimates: "Am I typically overestimating
 * or underestimating this patient's expenditure?"
 */

export interface DeviationDataPoint {
  date: string;
  target: number;    // nutri's caloric_target for that day
  burned: number;    // actual kcal_burned from wearable
  deviation: number; // target - burned (positive = underestimates expenditure)
}

export interface DeviationResult {
  avgDeviationKcal: number;
  avgDeviationPct: number;
  bias: 'underestimate' | 'overestimate' | 'balanced';
  dataPoints: DeviationDataPoint[];
}

/**
 * Calculate deviation metric from daily summaries.
 * Returns null if insufficient data (fewer than 3 days with caloric_target).
 * The section simply doesn't render when this returns null.
 */
export function calculateDeviation(
  summaries: { derivedDate: string; caloricTarget: number | null; kcalBurned: number | null }[]
): DeviationResult | null {
  const withTarget = summaries.filter(
    s => s.caloricTarget != null && s.kcalBurned != null && s.kcalBurned > 0
  );

  if (withTarget.length < 3) return null;

  const dataPoints: DeviationDataPoint[] = withTarget.map(s => ({
    date: s.derivedDate,
    target: s.caloricTarget!,
    burned: s.kcalBurned!,
    deviation: s.caloricTarget! - s.kcalBurned!,
  }));

  const totalDev = dataPoints.reduce((s, d) => s + d.deviation, 0);
  const avgDev = totalDev / dataPoints.length;
  const avgPct = dataPoints.reduce((s, d) => s + (d.deviation / d.burned * 100), 0) / dataPoints.length;

  let bias: DeviationResult['bias'];
  if (avgDev > 50) bias = 'underestimate';       // Target < burned → nutri underestimates expenditure
  else if (avgDev < -50) bias = 'overestimate';  // Target > burned → nutri overestimates expenditure
  else bias = 'balanced';

  return {
    avgDeviationKcal: Math.round(avgDev),
    avgDeviationPct: Math.round(avgPct),
    bias,
    dataPoints: dataPoints.sort((a, b) => a.date.localeCompare(b.date)),
  };
}
