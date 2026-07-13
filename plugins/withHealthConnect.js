/**
 * Expo Config Plugin for Health Connect (Android).
 * Adds required permissions and intent filters to AndroidManifest.xml.
 */
const { withAndroidManifest } = require('@expo/config-plugins');

function withHealthConnect(config) {
  return withAndroidManifest(config, (config) => {
    const manifest = config.modResults;
    const mainApplication = manifest.manifest.application[0];
    const mainActivity = mainApplication.activity?.find(
      (a) => a.$['android:name'] === '.MainActivity'
    );

    // Add Health Connect permissions to manifest
    const permissions = [
      'android.permission.health.READ_HEART_RATE',
      'android.permission.health.READ_SLEEP',
      'android.permission.health.READ_ACTIVE_CALORIES_BURNED',
      'android.permission.health.READ_BASAL_METABOLIC_RATE',
      'android.permission.health.READ_TOTAL_CALORIES_BURNED',
      'android.permission.health.READ_HEART_RATE_VARIABILITY',
      'android.permission.health.READ_OXYGEN_SATURATION',
      'android.permission.health.READ_STEPS',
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

    // Add intent filter for Health Connect permissions activity
    if (mainActivity) {
      if (!mainActivity['intent-filter']) {
        mainActivity['intent-filter'] = [];
      }

      const hcIntentFilter = {
        $: {},
        action: [{ $: { 'android:name': 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE' } }],
      };

      const exists = mainActivity['intent-filter'].some(
        (f) => f.action?.some((a) => a.$['android:name'] === 'androidx.health.ACTION_SHOW_PERMISSIONS_RATIONALE')
      );

      if (!exists) {
        mainActivity['intent-filter'].push(hcIntentFilter);
      }
    }

    // Add queries for Health Connect package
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
}

module.exports = withHealthConnect;
