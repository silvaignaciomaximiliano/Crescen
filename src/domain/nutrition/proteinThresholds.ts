/**
 * Protein adherence thresholds — legacy constants.
 *
 * NOTE: The primary classification system is now in macroThresholds.ts
 * (classifyProtein with configurable rangeMin/rangeMax).
 * These constants are kept for backward compatibility with older code paths.
 */

/** Minimum percentage of protein goal to be considered "in goal" (legacy) */
export const PROT_IN_GOAL_PCT = 80;

/** Percentage below which protein is "very low" (below this = red) */
export const PROT_LOW_PCT = 50;
