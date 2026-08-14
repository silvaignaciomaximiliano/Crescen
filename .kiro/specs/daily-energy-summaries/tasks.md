# Implementation Plan: Daily Energy Summaries

## Overview

This plan implements the daily_energy_summaries feature: a pre-aggregated daily energy summary table with a client-side Day Closure Engine, offline cache, PROGRESO integration, and backfill strategy. The implementation follows a bottom-up approach: schema first, then pure domain logic, then hooks/providers, and finally integration with existing screens.

## Tasks

- [ ] 1. Database migration and constants
  - [ ] 1.1 Create the daily_energy_summaries migration SQL
    - Create `supabase/migrations/20260729_daily_energy_summaries.sql` with full table schema, CHECK constraints, UNIQUE constraint, indexes, RLS policies, immutability trigger, and updated_at trigger as specified in design section 2.1
    - Include COMMENT ON COLUMN for derived_date, window_end, and caloric_target
    - _Requirements: 1.1, 1.2, 1.3, 1.4, 1.5, 1.6, 1.7, 1.8, 11.1, 11.2, 11.3, 11.4, 11.5_

  - [ ] 1.2 Add CLOSURE_GRACE_MS constant to src/constants/sync.ts
    - Export `CLOSURE_GRACE_MS = 48 * 60 * 60 * 1000` (48 hours) in the existing `src/constants/sync.ts` file
    - _Requirements: 4.3_

- [ ] 2. Domain types and derivedDate utility
  - [ ] 2.1 Create domain type definitions
    - Create `src/domain/energySummary/types.ts` with `ActiveDay`, `DailyEnergySummary`, and `DailyEnergySummaryRow` interfaces as specified in design section 4.1
    - _Requirements: 1.1, 1.2, 1.3, 2.1, 2.2, 2.3_

  - [ ] 2.2 Implement calculateDerivedDate utility
    - Create `src/domain/energySummary/derivedDate.ts` implementing the provider-specific derived date logic as specified in design section 4.2
    - Whoop: reuse `cycleToDateKey(windowStart + 12h → local date)`
    - Apple/Health Connect: calendar date of window_start in local TZ
    - Manual: pass-through of user-provided date
    - _Requirements: 2.1, 2.2, 2.3, 2.4_

  - [ ]* 2.3 Write property test for derived date determinism
    - **Property 5: Derived date determinism**
    - Given the same (provider, window_start), calculateDerivedDate always returns the same result
    - **Validates: Requirements 2.1, 2.2, 2.3**

- [ ] 3. Checkpoint — Verify schema and domain logic
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 4. Summary service hook (CRUD layer)
  - [ ] 4.1 Implement useSummaryService hook
    - Create `src/hooks/useSummaryService.ts` exposing the `SummaryServiceAPI` interface as specified in design section (Summary Service Hook API)
    - Implement `getSummaries`, `upsertCurrentDay`, `closeDay`, `closePendingDays`, and `updateOpenDayConfig` methods using the Supabase client with RLS
    - Use `ON CONFLICT (user_id, derived_date) DO UPDATE` for upsert idempotency
    - _Requirements: 1.6, 3.1, 3.3, 4.1, 4.2, 4.4, 5.1, 5.2, 9.1, 9.2, 9.3_

  - [ ]* 4.2 Write unit tests for useSummaryService
    - Test upsert idempotency, closePendingDays returns correct count, updateOpenDayConfig only touches open rows
    - Mock Supabase client responses
    - _Requirements: 3.3, 5.1, 9.1_

- [ ] 5. DayClosureProvider (closure engine)
  - [ ] 5.1 Implement DayClosureProvider context and closure logic
    - Create `src/providers/DayClosureProvider.tsx` with `DayClosureContext`, `DayClosureContextValue` interface, and `useDayClosure` hook as specified in design sections 3.1–3.5 and DayClosureProvider Context API
    - Implement closure sweep: fetch unclosed rows ordered by derived_date ASC, check closure eligibility per provider (Whoop: immediate on cycle end, Apple/HC: now > window_end + CLOSURE_GRACE_MS, Manual: immediate)
    - Implement triggers: AppState foreground listener, wearable sync callback, manual refresh
    - Use `useRef` mutex (`closureLock`) for concurrency safety
    - Expose `currentDay`, `isClosing`, `runClosureSweep`, `lastSweepAt` in context
    - Depends on `useSummaryService`, `useWearableMetrics`, `useFoodLog`, `useAppStorage`
    - _Requirements: 3.1, 3.2, 3.4, 4.1, 4.3, 6.1, 6.2, 6.3, 6.4, 9.3, 9.4_

  - [ ]* 5.2 Write property test for chronological closure
    - **Property 3: Chronological closure**
    - When multiple days are closed in a single sweep, they are processed from oldest derived_date to newest
    - **Validates: Requirements 6.2**

  - [ ]* 5.3 Write property test for config integrity on change
    - **Property 4: Config integrity on change**
    - When goal or ranges change, all unclosed days with derived_date < today retain their originally-stored config after closure
    - **Validates: Requirements 5.2, 5.3**

- [ ] 6. Config change integration
  - [ ] 6.1 Modify saveProfile to close pending days before applying new config
    - Integrate with the existing `useAppStorage.saveProfile()` flow: before saving new goal/ranges, call `closePendingDays(today)` with old config, then `updateOpenDayConfig(today, newConfig)`, then save new profile
    - Follow the sequence diagram from design section 6.1
    - _Requirements: 5.1, 5.2, 5.3, 9.2_

  - [ ]* 6.2 Write property test for closure completeness
    - **Property 7: Closure completeness**
    - After a config change, closePendingDays returns 0 unclosed rows with derived_date < today
    - **Validates: Requirements 5.3, 6.1**

- [ ] 7. Checkpoint — Verify closure engine and config integration
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 8. PROGRESO integration
  - [ ] 8.1 Integrate ProgresoScreen with daily_energy_summaries
    - Modify the existing ProgresoScreen to read from `daily_energy_summaries` via `useSummaryService.getSummaries()` instead of recalculating from raw metrics
    - Prepend `currentDay` from `useDayClosure()` context to historical array
    - Derive zone at render time: `classifyEnergyBalance((kcal_ingested / kcal_burned) * 100, { deficitMin: balance_min, deficitMax: balance_max, maintenanceMax: balance_max + 20 })` for each row
    - Implement stale-while-revalidate: show cache immediately, then fetch fresh data
    - _Requirements: 7.1, 7.2, 7.4, 9.4_

  - [ ]* 8.2 Write unit tests for PROGRESO zone derivation
    - Test that classifyEnergyBalance is called with stored balance_min/balance_max from each row (not current config)
    - Verify no zone field is persisted
    - **Property 6: Zone derivation at render**
    - **Validates: Requirements 1.7, 5.4, 7.4**

- [ ] 9. Offline cache extension
  - [ ] 9.1 Extend offlineCache.ts with summary cache helpers
    - Add `CachedSummaries` interface, `readCachedSummaries(userId)`, and `writeCachedSummaries(userId, data)` to existing `src/lib/offlineCache.ts` as specified in design section 5.3
    - Include `fetchedAt` timestamp for staleness detection (>1h shows "Actualizando..." indicator)
    - Wire cache into `useSummaryService.getSummaries()` for cache-first reads
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

  - [ ]* 9.2 Write unit tests for offline cache
    - Test read/write/stale detection logic
    - Test that offline mode returns cached summaries
    - _Requirements: 8.1, 8.2, 8.3, 8.4_

- [ ] 10. Checkpoint — Verify PROGRESO integration and offline cache
  - Ensure all tests pass, ask the user if questions arise.

- [ ] 11. Backfill SQL scripts
  - [ ] 11.1 Create backfill scripts (Phase A dry-run + Phase B insert)
    - Create `scripts/backfill_daily_energy_summaries.sql` containing Phase A (report), Phase B (insert), and Phase C (collision correction template) as specified in design section 7.2
    - Mark inserted rows with `origin = 'backfill'`
    - Only process dates >= '2026-07-29' and < CURRENT_DATE
    - Skip existing rows (ON CONFLICT DO NOTHING for Phase B)
    - _Requirements: 7.1, 7.3_

- [ ] 12. Performance validation
  - [ ] 12.1 Add performance measurement for PROGRESO query
    - Add timing instrumentation to `getSummaries()` to measure query-to-render time
    - Log a warning if 180-day fetch exceeds 500ms target
    - Verify index `idx_summaries_user_date` is used via EXPLAIN (document in script comments)
    - _Requirements: 7.2, 7.3_

- [ ] 13. Final checkpoint — Ensure all tests pass
  - Ensure all tests pass, ask the user if questions arise.

## Notes

- Tasks marked with `*` are optional and can be skipped for faster MVP
- Each task references specific requirements for traceability
- Checkpoints ensure incremental validation
- Property tests validate universal correctness properties from the design document
- Unit tests validate specific examples and edge cases
- The migration must be applied to Supabase before any hook/provider tasks can be tested against a real DB
- `CLOSURE_GRACE_MS` is added to the existing `src/constants/sync.ts` file (not a new file)
- The DayClosureProvider must be wired into the App.tsx component tree above ProgresoScreen (done in task 5.1)

## Task Dependency Graph

```json
{
  "waves": [
    { "id": 0, "tasks": ["1.1", "1.2", "2.1"] },
    { "id": 1, "tasks": ["2.2"] },
    { "id": 2, "tasks": ["2.3", "4.1"] },
    { "id": 3, "tasks": ["4.2", "5.1"] },
    { "id": 4, "tasks": ["5.2", "5.3", "6.1"] },
    { "id": 5, "tasks": ["6.2", "8.1", "9.1"] },
    { "id": 6, "tasks": ["8.2", "9.2", "11.1"] },
    { "id": 7, "tasks": ["12.1"] }
  ]
}
```
