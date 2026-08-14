# Requirements Document

## Introduction

Daily Energy Summaries is an architectural feature that introduces a pre-aggregated daily energy summary table (`daily_energy_summaries`) to solve three interconnected problems: historical reclassification (#56-17), provider-agnostic day abstraction (#56-08), and PROGRESO performance (#56-05). Each closed day persists the INSUMOS (kcal_burned, kcal_ingested, goal, balance_min, balance_max) active at that time, so history never changes when the user modifies their current configuration. The classified zone is always derived at render time using `classifyEnergyBalance`.

## Glossary

- **Summary_Service**: The module responsible for creating, closing, and querying daily energy summary records
- **Day_Closure_Engine**: The subsystem that determines when a day should be closed and executes the closure with the correct historical configuration
- **Temporal_Window**: The time span (window_start, window_end as TIMESTAMPTZ) representing the actual measurement period for a given day, which may cross midnight for Whoop cycles
- **INSUMOS**: The set of values persisted per day: kcal_burned, kcal_ingested, goal, balance_min, balance_max — from which the zone can always be derived
- **Active_Configuration**: The user's goal and ranges (balance_min, balance_max) that were in effect during a specific day
- **Grace_Window**: A configurable delay (24-48 hours) after a calendar day ends, during which Apple Health and Health Connect data may still arrive before closure
- **Derived_Date**: A DATE column calculated from the temporal window using a documented, deterministic rule for query ordering
- **Source_Provider**: The wearable data source: whoop, apple, health_connect, or manual
- **classifyEnergyBalance**: The existing TypeScript function that classifies a percentage into a BalanceZone — the single source of truth for classification logic
- **cycleToDateKey**: The existing function that maps a Whoop cycle start timestamp to a calendar date using cycle.start + 12h — must not be modified
- **Progreso_Screen**: The tab that displays historical energy balance data across configurable time windows (Week, Month, 3M, 6M)

## Requirements

### Requirement 1: Daily Energy Summary Table Schema

**User Story:** As a developer, I want a daily_energy_summaries table with all necessary columns for energy tracking, so that each day's energy data and configuration snapshot can be persisted independently of the user's current settings.

#### Acceptance Criteria

1. THE Summary_Service SHALL store records with user_id (UUID, FK to auth.users), provider (Source_Provider), and a derived_date (DATE) column for queries and ordering
2. THE Summary_Service SHALL store a Temporal_Window per record consisting of window_start (TIMESTAMPTZ) and window_end (TIMESTAMPTZ) representing the actual measurement period
3. THE Summary_Service SHALL store the INSUMOS per record: kcal_burned (NUMERIC), kcal_ingested (NUMERIC), goal (VARCHAR), balance_min (NUMERIC), and balance_max (NUMERIC)
4. THE Summary_Service SHALL include a nullable caloric_target (NUMERIC) column for future nutritionist patient support (#56-18)
5. THE Summary_Service SHALL store closure metadata: is_closed (BOOLEAN, default FALSE) and closed_at (TIMESTAMPTZ, nullable)
6. THE Summary_Service SHALL enforce a UNIQUE constraint on (user_id, provider, derived_date)
7. THE Summary_Service SHALL NOT include a classified zone column in the table schema
8. THE Summary_Service SHALL enable Row Level Security so each user can only access their own records

### Requirement 2: Derived Date Calculation

**User Story:** As a developer, I want a deterministic rule for calculating the derived_date from the temporal window, so that queries can efficiently filter and order by date regardless of provider.

#### Acceptance Criteria

1. WHEN the Source_Provider is whoop, THE Summary_Service SHALL calculate derived_date using the same logic as cycleToDateKey (window_start + 12 hours, converted to local date)
2. WHEN the Source_Provider is apple or health_connect, THE Summary_Service SHALL set derived_date to the calendar date of window_start in the user's local timezone
3. WHEN the Source_Provider is manual, THE Summary_Service SHALL set derived_date to the calendar date explicitly provided by the user
4. THE Summary_Service SHALL document the derived_date rule as a SQL COMMENT on the column

### Requirement 3: Day Closure for Whoop Provider

**User Story:** As a Whoop user, I want my day to close immediately when my Whoop cycle ends, so that my historical data is frozen with the correct INSUMOS.

#### Acceptance Criteria

1. WHEN a Whoop cycle transitions from active to closed (cycle_ended_at becomes non-null), THE Day_Closure_Engine SHALL set is_closed to TRUE and closed_at to the current timestamp on the corresponding summary record
2. WHEN closing a Whoop day, THE Day_Closure_Engine SHALL snapshot the Active_Configuration (goal, balance_min, balance_max) that was in effect during that day into the summary record
3. WHEN a summary record has is_closed set to TRUE, THE Day_Closure_Engine SHALL NOT modify kcal_burned, kcal_ingested, goal, balance_min, or balance_max on that record
4. THE Day_Closure_Engine SHALL set window_end to the cycle's end timestamp when closing a Whoop day

### Requirement 4: Day Closure for Apple Health and Health Connect Providers

**User Story:** As an Apple Health or Health Connect user, I want my past days to close after a grace window, so that late-arriving data is captured before freezing the record.

#### Acceptance Criteria

1. WHEN the current time exceeds window_end plus the Grace_Window for an Apple Health or Health Connect day, THE Day_Closure_Engine SHALL set is_closed to TRUE and closed_at to the current timestamp
2. WHILE the Grace_Window has not elapsed for a day, THE Summary_Service SHALL allow updates to kcal_burned and kcal_ingested on that record
3. THE Day_Closure_Engine SHALL use a Grace_Window of 48 hours for Apple Health and Health Connect providers
4. WHEN data arrives after a day has been closed (past the Grace_Window), THE Summary_Service SHALL discard the late data for that closed day

### Requirement 5: Historical Configuration Integrity

**User Story:** As an athlete, I want my past days to keep the classification they had when I lived them, so that changing my goal today does not rewrite my history.

#### Acceptance Criteria

1. WHEN the user changes their goal or ranges, THE Day_Closure_Engine SHALL NOT modify any record where is_closed is TRUE
2. WHEN the user changes their goal or ranges, THE Summary_Service SHALL apply the new configuration only to the current (open) day and future days
3. WHEN the user has not opened the app for multiple days and then changes their goal, THE Day_Closure_Engine SHALL close all intermediate unclosed days using the Active_Configuration that was in effect before the change
4. WHEN rendering a closed day's classification, THE Progreso_Screen SHALL compute the zone using classifyEnergyBalance with the balance_min and balance_max stored in that summary record

### Requirement 6: Gap-Free Closure on App Resume

**User Story:** As an athlete who travels to compete, I want all intermediate days to be properly closed when I open the app after several days offline, so that no gaps appear in my history.

#### Acceptance Criteria

1. WHEN the app is opened after multiple days of inactivity, THE Day_Closure_Engine SHALL identify all unclosed days that are eligible for closure (past their provider-specific closure threshold)
2. WHEN closing intermediate days on app resume, THE Day_Closure_Engine SHALL process days in chronological order from oldest to newest
3. WHEN closing intermediate days, THE Day_Closure_Engine SHALL use the Active_Configuration that was in effect on each respective day (not the current configuration)
4. IF no wearable data exists for an intermediate day (user did not wear the device), THEN THE Day_Closure_Engine SHALL create a summary record with kcal_burned as NULL and is_closed as TRUE for that day

### Requirement 7: Progreso Performance Optimization

**User Story:** As an athlete, I want Progreso to load noticeably faster than the current ~2 second recalculation, so that I can review my history without waiting.

#### Acceptance Criteria

1. WHEN the Progreso_Screen loads, THE Summary_Service SHALL read pre-aggregated data from daily_energy_summaries instead of recalculating from raw wearable_daily_metrics and food_logs
2. THE Progreso_Screen SHALL load historical data in under 500ms for up to 180 days of records (measured from query start to render complete)
3. THE Summary_Service SHALL provide an index on (user_id, derived_date DESC) optimized for the Progreso_Screen time-window queries
4. THE Summary_Service SHALL compute the zone classification at render time using classifyEnergyBalance with the stored balance_min and balance_max from each record

### Requirement 8: Offline Cache for Summaries

**User Story:** As an athlete with intermittent connectivity, I want Progreso to show my cached history when offline, so that I can review my progress anywhere.

#### Acceptance Criteria

1. WHEN daily_energy_summaries are fetched from the server, THE Summary_Service SHALL persist the results to AsyncStorage cache keyed by user_id
2. WHEN the device is offline, THE Progreso_Screen SHALL display the most recently cached summaries
3. WHEN connectivity is restored, THE Summary_Service SHALL revalidate cached data against the server and update the local cache
4. THE Summary_Service SHALL store the cache timestamp so stale data can be identified

### Requirement 9: Current Day Real-Time Behavior

**User Story:** As an athlete, I want my current day to immediately reflect goal and range changes, so that today's classification updates in real-time as I adjust my targets.

#### Acceptance Criteria

1. WHILE a day's is_closed field is FALSE, THE Summary_Service SHALL allow updates to kcal_burned, kcal_ingested, goal, balance_min, and balance_max
2. WHEN the user modifies their goal or ranges, THE Summary_Service SHALL update the current open day's goal, balance_min, and balance_max to reflect the new configuration immediately
3. WHEN new food is logged or wearable data arrives for the current day, THE Summary_Service SHALL update kcal_ingested or kcal_burned respectively on the open record
4. THE Progreso_Screen SHALL display the current open day with its live values alongside closed historical days

### Requirement 10: Timezone and DST Safety

**User Story:** As an athlete who travels across timezones for competitions, I want my daily summaries to handle timezone changes and DST transitions correctly, so that no days are duplicated or lost.

#### Acceptance Criteria

1. THE Summary_Service SHALL store window_start and window_end as TIMESTAMPTZ (with timezone) to preserve the absolute moment regardless of timezone changes
2. THE Summary_Service SHALL derive the derived_date using the timezone in effect at the time of window_start, ensuring a deterministic mapping
3. IF a timezone change causes the same calendar date to appear twice (e.g., crossing the International Date Line), THEN THE Summary_Service SHALL use the UNIQUE constraint on (user_id, provider, derived_date) to merge data into a single record
4. WHEN DST transitions occur, THE Summary_Service SHALL use the TIMESTAMPTZ values for window boundaries so that no hours are lost or duplicated

### Requirement 11: Data Validation and Consistency

**User Story:** As a developer, I want the summary table to enforce data integrity constraints, so that invalid or inconsistent records cannot be persisted.

#### Acceptance Criteria

1. THE Summary_Service SHALL enforce that kcal_burned is NULL or greater than or equal to zero
2. THE Summary_Service SHALL enforce that kcal_ingested is NULL or greater than or equal to zero
3. THE Summary_Service SHALL enforce that balance_min is less than balance_max when both are non-null
4. THE Summary_Service SHALL enforce that provider is one of: whoop, apple, health_connect, manual
5. IF is_closed is TRUE, THEN THE Summary_Service SHALL enforce that closed_at is NOT NULL
6. THE Summary_Service SHALL validate that derived_date is not in the future at insert time

### Requirement 12: Scope Boundaries

**User Story:** As a developer, I want clear boundaries on what this feature does not modify, so that the existing system remains stable during integration.

#### Acceptance Criteria

1. THE Summary_Service SHALL NOT modify the classifyEnergyBalance function or range conventions
2. THE Summary_Service SHALL NOT modify the cycleToDateKey function
3. THE Summary_Service SHALL NOT alter the existing wearable_daily_metrics table schema
4. THE Summary_Service SHALL NOT persist a classified zone value in any storage
5. THE Summary_Service SHALL NOT implement caloric_target logic for nutritionist patients — only the nullable column is created
6. THE Summary_Service SHALL NOT implement server-side webhooks or push-based sync mechanisms
