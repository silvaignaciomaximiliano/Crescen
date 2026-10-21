/**
 * Expo Config Plugin for Health Connect (Android).
 *
 * RESTORED (2026) — Health Connect re-enabled (HEALTH_CONNECT_ENABLED = true). The plugin was
 * previously neutralized to pass a Google Play review that rejected permissions the app didn't
 * use. Restored with ONLY the 4 record types the code actually reads
 * (src/services/healthConnectService.ts requestHealthConnectPermissions): active + basal
 * calories + sleep, OR total calories (= active+basal) + sleep. The dead ones stay OUT:
 * READ_HEART_RATE and READ_STEPS (no reader), READ_HEART_RATE_VARIABILITY and
 * READ_OXYGEN_SATURATION (HC doesn't expose them). Declaring unused permissions was the reason
 * Google rejected the build — do NOT add any permission without a reader.
 *
 * Responsibilities:
 * 1. AndroidManifest.xml: the 4 permissions, rationale intent-filter, VIEW_PERMISSION_USAGE
 *    activity-alias, queries for the Health Connect package.
 * 2. MainActivity.kt: register HealthConnectPermissionDelegate in onCreate (required for
 *    requestPermission to work — the lateinit delegate must be set before the Activity reaches
 *    STARTED, especially on Android 15+). Without it, requestPermission crashes with
 *    "lateinit property requestPermission has not been initialized".
 *
 * NOTE: re-enabling HC also requires re-completing the Health Connect data-use declaration in
 * Play Console and triggers a NEW Google review of the HC policy. See session_log.md.
 */
const { withAndroidManifest, withMainActivity } = require('@expo/config-plugins');

function withHealthConnect(config) {
  // --- Part 1: AndroidManifest.xml ---
  config = withAndroidManifest(config, (config) => {
    const manifest = config.modResults;
    const mainApplication = manifest.manifest.application[0];
    const mainActivity = mainApplication.activity?.find(
      (a) => a.$['android:name'] === '.MainActivity'
    );

    // ONLY the 4 record types the code reads. Do NOT add HeartRate/Steps/HRV/SpO2 (no reader) —
    // declaring unused health permissions is what got the build rejected by Google.
    const permissions = [
      'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
      'android.permission.health.READ_BASAL_METABOLIC_RATE',
      'android.permission.health.READ_TOTAL_CALORIES_BURNED',
      'android.permission.health.READ_SLEEP',
    ];

    if (!manifest.manifest['uses-permission']) {
      manifest.manifest['uses-permission'] = [];
    }

    for (const perm of permissions) {
      const exists = manifest.manifest['uses-permission'].some(
        (p) => p.$['android:name'] === perm
      );
      if (!exists) {
        manifest.manifest['uses-permission'].push({
          $: { 'android:name': perm },
        });
      }
    }

    // Intent filter for permissions rationale (Android <= 13)
    if (mainActivity) {
      if (!mainActivity['intent-filter']) {
        mainActivity['intent-filter'] = [];
      }
      const hcAction = 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE';
      const exists = mainActivity['intent-filter'].some(
        (f) => f.action?.some((a) => a.$['android:name'] === hcAction)
      );
      if (!exists) {
        mainActivity['intent-filter'].push({
          $: {},
          action: [{ $: { 'android:name': hcAction } }],
        });
      }
    }

    // Activity alias for VIEW_PERMISSION_USAGE (Android 14+)
    if (!mainApplication['activity-alias']) {
      mainApplication['activity-alias'] = [];
    }
    const aliasName = 'ViewPermissionUsageActivity';
    const aliasExists = mainApplication['activity-alias'].some(
      (a) => a.$['android:name'] === aliasName
    );
    if (!aliasExists) {
      mainApplication['activity-alias'].push({
        $: {
          'android:name': aliasName,
          'android:exported': 'true',
          'android:targetActivity': '.MainActivity',
          'android:permission': 'android.permission.START_VIEW_PERMISSION_USAGE',
        },
        'intent-filter': [{
          action: [{ $: { 'android:name': 'android.intent.action.VIEW_PERMISSION_USAGE' } }],
          category: [{ $: { 'android:name': 'android.intent.category.HEALTH_PERMISSIONS' } }],
        }],
      });
    }

    // Queries for the Health Connect package
    if (!manifest.manifest.queries) {
      manifest.manifest.queries = [];
    }
    const queriesBlock = manifest.manifest.queries[0] || {};
    if (!queriesBlock.package) queriesBlock.package = [];
    const hcPackage = 'com.google.android.apps.healthdata';
    const pkgExists = queriesBlock.package.some(
      (p) => p.$['android:name'] === hcPackage
    );
    if (!pkgExists) {
      queriesBlock.package.push({ $: { 'android:name': hcPackage } });
    }
    manifest.manifest.queries = [queriesBlock];

    return config;
  });

  // --- Part 2: MainActivity.kt - register permission delegate ---
  config = withMainActivity(config, (config) => {
    let contents = config.modResults.contents;

    const importStatement = 'import dev.matinzd.healthconnect.permissions.HealthConnectPermissionDelegate';
    if (!contents.includes(importStatement)) {
      const lastImportIdx = contents.lastIndexOf('import ');
      const lineEnd = contents.indexOf('\n', lastImportIdx);
      contents = contents.slice(0, lineEnd + 1) + importStatement + '\n' + contents.slice(lineEnd + 1);
    }

    const delegateCall = 'HealthConnectPermissionDelegate.setPermissionDelegate(this)';
    if (!contents.includes(delegateCall)) {
      if (contents.includes('override fun onCreate')) {
        const superOnCreateIdx = contents.indexOf('super.onCreate(');
        const lineEnd = contents.indexOf('\n', superOnCreateIdx);
        contents = contents.slice(0, lineEnd + 1) +
          `    ${delegateCall}\n` +
          contents.slice(lineEnd + 1);
      } else {
        const classEnd = contents.lastIndexOf('}');
        contents = contents.slice(0, classEnd) +
          `  override fun onCreate(savedInstanceState: android.os.Bundle?) {\n` +
          `    super.onCreate(savedInstanceState)\n` +
          `    ${delegateCall}\n` +
          `  }\n\n` +
          contents.slice(classEnd);
      }
    }

    config.modResults.contents = contents;
    return config;
  });

  return config;
}

module.exports = withHealthConnect;
