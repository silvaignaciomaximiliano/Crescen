/**
 * Expo Config Plugin for Health Connect (Android).
 *
 * ⚠️ NEUTRALIZED (2026) — Health Connect is OFF (NON_WHOOP_SOURCES_ENABLED = false).
 * Google Play rejected the build for declaring Health Connect permissions/integration
 * the app does not use while HC is disabled. This plugin is now a NO-OP: it injects
 * NOTHING into the manifest and does NOT touch MainActivity, so the binary declares
 * ZERO relationship with Health Connect.
 *
 * ─── TO RE-ENABLE HEALTH CONNECT ────────────────────────────────────────────
 * When NON_WHOOP_SOURCES_ENABLED is turned back on, restore the full plugin body
 * (git history has it; the removed block is documented in .kiro/steering/session_log.md).
 * Restore, in this order:
 *
 * Part 1 — AndroidManifest.xml (withAndroidManifest):
 *   a) uses-permission — ONLY the 4 record types the code actually reads
 *      (src/services/healthConnectService.ts requestHealthConnectPermissions). The app needs
 *      active+basal calories + sleep, OR total calories (=active+basal) + sleep. Nothing else.
 *      Do NOT restore the dead ones that were removed for Google policy:
 *      READ_HEART_RATE (only the probe read it, no longer), READ_STEPS (never had a reader),
 *      READ_HEART_RATE_VARIABILITY, READ_OXYGEN_SATURATION (HC doesn't even expose them):
 *        android.permission.health.READ_ACTIVE_CALORIES_BURNED
 *        android.permission.health.READ_BASAL_METABOLIC_RATE
 *        android.permission.health.READ_TOTAL_CALORIES_BURNED
 *        android.permission.health.READ_SLEEP
 *   b) intent-filter androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE on .MainActivity
 *   c) activity-alias ViewPermissionUsageActivity (VIEW_PERMISSION_USAGE +
 *      category HEALTH_PERMISSIONS)
 *   d) queries package com.google.android.apps.healthdata
 *
 * Part 2 — MainActivity.kt (withMainActivity):
 *   - import dev.matinzd.healthconnect.permissions.HealthConnectPermissionDelegate
 *   - HealthConnectPermissionDelegate.setPermissionDelegate(this) in onCreate
 *     (required or requestPermission crashes with
 *      "lateinit property requestPermission has not been initialized").
 *
 * Also: re-complete the Health Connect data-use declaration in Play Console, and
 * expect a NEW Google review of the HC policy. See session_log.md.
 */
function withHealthConnect(config) {
  // No-op while Health Connect is disabled. See header for how to restore.
  return config;
}

module.exports = withHealthConnect;
