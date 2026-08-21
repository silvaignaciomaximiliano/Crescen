const { getDefaultConfig } = require('expo/metro-config');
const path = require('path');

const config = getDefaultConfig(__dirname);

// Empty shim for all Node.js built-ins that ws (used by @supabase/realtime-js) imports.
// In React Native, WebSocket is global — ws is never used at runtime.
const emptyModule = path.resolve(__dirname, 'shims/empty.js');

config.resolver.extraNodeModules = {
  // Node built-ins used by ws — only shimmed for bundling, never called at runtime
  stream: emptyModule,
  zlib: emptyModule,
  bufferutil: emptyModule,
  'utf-8-validate': emptyModule,
  net: emptyModule,
  tls: emptyModule,
  crypto: emptyModule,
  http: emptyModule,
  https: emptyModule,
  util: emptyModule,
  events: emptyModule,
  url: emptyModule,
  fs: emptyModule,
  path: emptyModule,
  os: emptyModule,
  assert: emptyModule,
  child_process: emptyModule,
  // HealthKit — iOS only
  '@kingstinct/react-native-healthkit': emptyModule,
  // IAP — native only, shimmed for web bundle
  'react-native-iap': emptyModule,
  'react-native-nitro-modules': emptyModule,
  // Google Sign-In — native only, shimmed for web bundle
  '@react-native-google-signin/google-signin': emptyModule,
};

module.exports = config;
