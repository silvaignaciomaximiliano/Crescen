# iOS Build Checklist — Crescen

## Pre-requisitos
- [ ] Apple Developer Account ($99/año) — [developer.apple.com](https://developer.apple.com)
- [ ] EAS CLI instalado: `npm install -g eas-cli && eas login`
- [ ] Configurar `eas.json` con profiles de build

## Pasos para primer build iOS

### 1. Instalar react-native-health
```bash
npm install react-native-health --legacy-peer-deps
```

### 2. Generar proyecto nativo (prebuild)
```bash
npx expo prebuild --platform ios
```
Esto genera la carpeta `ios/` con el proyecto Xcode, aplicando automáticamente:
- `NSHealthShareUsageDescription` (ya en app.json)
- Entitlement HealthKit (ya en app.json)
- `bundleIdentifier: app.crescen.ios` (ya en app.json)

### 3. Build con EAS
```bash
eas build --platform ios --profile production
```
EAS maneja certificados y provisioning automáticamente (no necesitás Mac).

### 4. Submit a App Store
```bash
eas submit --platform ios
```

## Lo que ya está implementado (código listo)

- `app.json` — NSHealthShareUsageDescription + entitlement HealthKit + bundleIdentifier
- `src/services/healthKitService.ts` — wrapper HealthKit (init, requestAuth, 6 queries)
- `src/hooks/useHealthKit.ts` — hook con estado (source, perms 3 estados, syncProgress)
- 7 pantallas del flujo Apple Health (cableadas en App.tsx)
- Entry point desde Configuración → "Fuente de datos"

## Lo que falta al hacer el build

- [ ] `npm install react-native-health` (no se instaló porque rompe web build)
- [ ] `npx expo prebuild --platform ios`
- [ ] Configurar `eas.json`:
```json
{
  "build": {
    "production": {
      "ios": { "buildConfiguration": "Release" }
    },
    "preview": {
      "ios": { "buildConfiguration": "Debug", "distribution": "internal" }
    }
  }
}
```
- [ ] Agregar ícono y splash screen nativos (los assets ya existen en `/assets/`)
- [ ] Testear flujo HealthKit en dispositivo real (no funciona en simulador sin datos)

## Nota sobre Android y Huawei
- Android: `eas build --platform android` genera AAB para Google Play
- Huawei: `eas build --platform android --profile apk` genera APK para AppGallery
- No requieren HealthKit — solo aplican las funciones web/Whoop existentes
