const { withAppBuildGradle } = require('expo/config-plugins');

module.exports = function withIAPPlayStore(config) {
  return withAppBuildGradle(config, (config) => {
    const contents = config.modResults.contents;
    // Add missingDimensionStrategy for react-native-iap's "store" flavor
    if (!contents.includes("missingDimensionStrategy 'store'")) {
      config.modResults.contents = contents.replace(
        /defaultConfig\s*\{/,
        `defaultConfig {\n        missingDimensionStrategy 'store', 'play'`
      );
    }
    return config;
  });
};
