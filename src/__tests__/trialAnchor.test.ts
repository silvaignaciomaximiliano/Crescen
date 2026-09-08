/**
 * Tests for the trial anchor (domain/subscription/trialAnchor).
 * Date math — easy to get the day-7 boundary and the null fallback wrong.
 * Also guards the invariant that ai-coach's inline replica must match.
 */
import { TRIAL_DAYS, trialAnchorMs, trialDaysLeft, isTrialActive } from '../domain/subscription/trialAnchor';

const DAY = 86_400_000;
// Fixed "now" for deterministic tests.
const NOW = Date.parse('2026-09-10T12:00:00.000Z');
const iso = (ms: number) => new Date(ms).toISOString();

describe('trialAnchorMs — which timestamp anchors the trial', () => {
  it('uses email_confirmed_at when present', () => {
    const created = iso(NOW - 5 * DAY);
    const confirmed = iso(NOW - 2 * DAY);
    expect(trialAnchorMs(confirmed, created)).toBe(Date.parse(confirmed));
  });

  it('falls back to created_at when email_confirmed_at is null', () => {
    const created = iso(NOW - 5 * DAY);
    expect(trialAnchorMs(null, created)).toBe(Date.parse(created));
  });

  it('falls back to created_at when email_confirmed_at is undefined', () => {
    const created = iso(NOW - 5 * DAY);
    expect(trialAnchorMs(undefined, created)).toBe(Date.parse(created));
  });
});

describe('trialDaysLeft', () => {
  it('confirmation the same day as signup → full trial minus elapsed', () => {
    // Confirmed today, now is today → 7 days left.
    expect(trialDaysLeft(iso(NOW), iso(NOW), NOW)).toBe(TRIAL_DAYS);
  });

  it('confirmed 3 days ago → 4 days left', () => {
    expect(trialDaysLeft(iso(NOW - 3 * DAY), iso(NOW - 3 * DAY), NOW)).toBe(4);
  });

  it('LATE CONFIRMATION: signed up 5 days ago but confirmed today → still full trial', () => {
    // created_at is old, but the anchor is confirmation → 7 days left, not 2.
    const created = iso(NOW - 5 * DAY);
    const confirmed = iso(NOW);
    expect(trialDaysLeft(confirmed, created, NOW)).toBe(TRIAL_DAYS);
  });

  it('day-7 boundary: exactly 7 days after anchor → 0 left (trial over)', () => {
    const anchor = iso(NOW - 7 * DAY);
    expect(trialDaysLeft(anchor, anchor, NOW)).toBe(0);
  });

  it('just before day 7 (6d 23h) → 1 day left', () => {
    const anchor = NOW - (7 * DAY - 3_600_000); // 6 days 23h ago
    expect(trialDaysLeft(iso(anchor), iso(anchor), NOW)).toBe(1);
  });

  it('well past trial → clamped to 0, never negative', () => {
    const anchor = iso(NOW - 30 * DAY);
    expect(trialDaysLeft(anchor, anchor, NOW)).toBe(0);
  });

  it('null email_confirmed_at → uses created_at fallback', () => {
    // Not confirmed but created 2 days ago → 5 left via fallback.
    expect(trialDaysLeft(null, iso(NOW - 2 * DAY), NOW)).toBe(5);
  });

  it('both dates unparseable → 0 (no trial, never NaN)', () => {
    expect(trialDaysLeft(null, 'not-a-date', NOW)).toBe(0);
  });
});

describe('isTrialActive', () => {
  it('true within the window', () => {
    expect(isTrialActive(iso(NOW - 3 * DAY), iso(NOW - 3 * DAY), NOW)).toBe(true);
  });
  it('false at the day-7 boundary', () => {
    expect(isTrialActive(iso(NOW - 7 * DAY), iso(NOW - 7 * DAY), NOW)).toBe(false);
  });
  it('late confirmation keeps it active', () => {
    expect(isTrialActive(iso(NOW), iso(NOW - 5 * DAY), NOW)).toBe(true);
  });
});
