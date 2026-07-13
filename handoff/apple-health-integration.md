# Crescen · Integración Apple HealthKit + pantallas

> Prompt para Kiro. Va junto a `.kiro/steering/design-system.md` (tokens, componentes, reglas).
> Stack: **React Native + Expo (bare / EAS Build) + TypeScript**. Nunca CSS/className: `View`/`Text`/`Pressable`/`ScrollView` + `StyleSheet`. SVG con `react-native-svg`. Fuentes con `expo-font`.

---

## PARTE A — Integración técnica (HealthKit)

Implementa la integración con Apple HealthKit en la app Crescen.

**Objetivo:** Leer datos de salud del usuario desde Apple Health (Apple Watch como fuente principal de esa fuente).
**Librería:** `react-native-health`.

**Datos requeridos (solo lectura):**
- Frecuencia cardíaca (`HeartRate`)
- HRV (`HeartRateVariability`)
- Sueño (`SleepAnalysis`)
- Calorías activas (`ActiveEnergyBurned`)
- Calorías basales (`BasalEnergyBurned`)
- SpO2 (`OxygenSaturation`)

**Tareas:**
1. Instalar `react-native-health` y configurar permisos en `app.json` (`NSHealthShareUsageDescription`, entitlement de HealthKit).
2. Crear un servicio `healthKitService.ts` que inicialice HealthKit y exponga funciones para obtener cada métrica por rango de fechas.
3. Implementar pantalla/componente de onboarding que solicite permisos con un mensaje explicativo **antes** del popup nativo de iOS.
4. Manejar el caso donde el usuario rechaza permisos (mensaje + opción de reintento).
5. Solo iOS — no implementar Android en esta etapa.

**Consideraciones:**
- `react-native-health` no funciona en Expo Go → usar con `expo prebuild` o EAS Build.
- No se requiere cuenta ni login en Apple Health — HealthKit es nativo del OS.
- No escribir datos, solo lectura.

---

## PARTE B — Pantallas a implementar (UI)

Apple Salud es una **segunda fuente que convive con Whoop**: el usuario elige UNA. El flujo vive en **onboarding** y se reconfigura desde **Configuración**. Diseño dark, marca `#E2231A`, iconos monoline (stroke 2), sin emoji. Tipos: Inter (UI) + JetBrains Mono (números/labels/SpO₂).

Mockup de referencia interactivo: `Apple Salud - Flujo interactivo.dc.html` (recorré los caminos ahí). Estáticas: sección "Apple Salud · integración" en `Crescen - Rediseño.dc.html`.

### Mapa de navegación

```
Fuente ──(elige Apple Salud)──▶ Pre-permiso ──(Permitir acceso)──▶ Popup nativo iOS
                                                                         │
                          ┌──────────────────────┬───────────────────────┤
                          ▼ los 6                 ▼ algunos               ▼ cancela / 0
                     Sincronizando           Sincronizando            Rechazado
                          │                       │                        │
                          ▼                       ▼                        ├─ Reintentar ▶ (vuelve a pedir)
                      Conectado              Acceso parcial                └─ Usar Whoop ▶ Fuente(Whoop)
                          │                       │
                          ▼                  ┌────┴─────┐
                      Dashboard         Activar resto  Continuar
                                        (Ajustes)      ▶ Dashboard
```

Estado a manejar: `source: 'whoop' | 'apple'`, `perms: {hr, hrv, sleep, active, basal, spo2}` (6 booleans), `syncProgress`.

---

### 1 · Fuente (`SourcePickerScreen`)
Pantalla del onboarding (reemplaza el "Apple Watch · Próximamente" actual).
- Título (Title 25/800): "¿Qué usás para medir tu recuperación?" + subtítulo `textMuted`.
- Lista de **ListRow seleccionables** (radio, selección única):
  - **Whoop** — icono rayo monoline, "Disponible".
  - **Apple Salud** — icono corazón monoline, "Apple Watch · iPhone".
  - Garmin, Oura — `textMuted`, "Próximamente", deshabilitadas (opacity 0.7).
  - Fila seleccionada: `borderWidth:1` color `brand` + radio relleno `brand`. No seleccionada: borde `borderStrong`, radio vacío.
- **PrimaryButton** abajo: label dinámico "Conectar Apple Salud →" / "Conectar Whoop →".
- Si elige Whoop → flujo Whoop existente. Si elige Apple Salud → Pre-permiso.

### 2 · Pre-permiso (`HealthPrePermissionScreen`) — CLAVE
La explicación que el popup nativo NO da. Sin esto, el usuario rechaza por reflejo.
- Tile 62×62 `radius 18` con corazón `brand` sobre `rgba(226,35,26,.1)`.
- Título "Conectá Apple Salud" + cuerpo: "Crescen lee la actividad de tu Apple Watch para cruzar tu gasto con lo que comés. **Solo lectura.**"
- Label mono "QUÉ LEEMOS" + lista de las **6 métricas** (icono monoline 36×36 + nombre 15/600 + propósito 12 `textMuted`), separadores `border`:
  - Frecuencia cardíaca · "Ritmo del día"
  - Variabilidad (HRV) · "Señal de recuperación"
  - Sueño · "Horas y calidad"
  - Calorías activas · "Gasto por movimiento"
  - Calorías basales · "Gasto en reposo"
  - Oxígeno en sangre · "SpO₂"
- Franja de privacidad (icono candado `ok`, fondo `rgba(47,191,113,.07)`): "Solo lectura · tus datos no salen de tu iPhone."
- **PrimaryButton** "Permitir acceso" → dispara `requestAuthorization` (popup nativo).

### 3 · Popup nativo iOS — NO se construye
Lo dibuja el OS (`react-native-health` lo dispara). Incluido en el mockup solo como referencia de qué ve el usuario (toggles por categoría, "Activar todo"). El resultado de los toggles decide la rama.

### 4 · Sincronizando (`HealthSyncingScreen`)
Tras conceder. Trae los últimos ~30 días.
- Spinner anular `brand` con corazón al centro.
- Título "Sincronizando tu salud…" + "Trayendo tus últimos 30 días desde Apple Watch."
- **Card** con checklist de las 6 métricas: cada una pasa de pendiente (ring vacío) → listo (✓ `ok` sobre `rgba(47,191,113,.16)`) a medida que llegan.
- Barra de progreso `brand` + caption mono "No cierres la app".
- Al terminar → Conectado (6/6) o Acceso parcial (<6).

### 5 · Conectado (`HealthConnectedScreen`)
Éxito total (los 6).
- Check `ok` 96×96 sobre `rgba(47,191,113,.12)`.
- Título "Apple Salud conectado" + "Tu Apple Watch ya alimenta a Crescen. El balance del día se calcula con tu gasto real."
- **Card**: header "Apple Watch · FUENTE ACTIVA" (icono reloj `ok`) + 6 chips verdes (✓ + nombre).
- **PrimaryButton** "Ir al dashboard →".

### 6 · Acceso parcial (`HealthPartialScreen`)
iOS deja activar tipos sueltos. Honesto sobre qué cálculo queda cojo.
- Tile ámbar (triángulo `!` `warn`).
- Título "Acceso parcial" + "Activaste **N de 6** tipos de dato. Crescen funciona, pero algunos cálculos quedan incompletos."
- Lista de las 6 métricas como **ListRow** con estado a la derecha: `ACTIVO` (✓ `ok`) / `OFF` (✕ `warn`, borde de fila `rgba(245,165,36,.32)`). El color SIEMPRE con palabra al lado.
- Nota ámbar: "Sin esos datos, parte del gasto será una estimación, no tu metabolismo real."
- **PrimaryButton** "Activar el resto en Ajustes" (abre Ajustes del sistema) + texto secundario "Continuar igual" → dashboard.

### 7 · Rechazado (`HealthDeniedScreen`)
Negó permisos (cancela o 0 tipos). Tono factual, ámbar (no alarma roja).
- Tile ámbar (triángulo `!`).
- Título "Sin acceso a Apple Salud" + "Crescen no puede leer tu actividad. El balance del día (gasto − comidas) no se va a calcular."
- **Card** "CÓMO ACTIVARLO": "iOS recuerda tu elección, así que el popup no vuelve a aparecer. Activalo en:" + ruta mono "Ajustes › Salud › Acceso de apps › Crescen".
- **PrimaryButton** "Abrir Ajustes de Salud" (`Linking.openURL('app-settings:')` o `x-apple-health://`) + secundario neutro "Usar Whoop en su lugar" → Fuente con Whoop.

### 8 · Configuración · Fuente de datos (`DataSourceSettingsScreen`)
Reconexión / cambio de fuente. Entra desde la sección WEARABLE de Configuración.
- Header con back chevron + "Fuente de datos".
- "FUENTE ACTIVA": Card Apple Salud, borde `brand`, "✓ Conectado · sync hace 3 min".
- "DATOS COMPARTIDOS · 6 DE 6": ListRows con estado `ON`/`OFF` (mono `ok`/`warn`). Caption: "Estos permisos los controla iOS. Para cambiarlos: Ajustes › Salud › Crescen."
- "ACCIONES": ListRows "Sincronizar ahora", "Cambiar a Whoop", y destructivo "Desconectar Apple Salud" (texto `brand`).

---

## PARTE C — Reglas iOS que afectan la UX (importante)

1. **iOS no re-pregunta por un tipo ya decidido.** Si el usuario apaga un tipo y da "Permitir", ese tipo queda en `sharingDenied`; volver a llamar `requestAuthorization` NO muestra la hoja para él → la única vía es **Ajustes › Salud**. Por eso "Activar el resto" (parcial) y el reintento tras bloqueo apuntan a Ajustes, no a re-disparar la hoja.
2. **Cancelar la hoja** (sin decidir) deja los tipos en `notDetermined` → ahí SÍ se puede reintentar dentro de la app (volver a `requestAuthorization`). Úsalo en "Reintentar" de la pantalla Rechazado.
3. **Privacidad de lectura:** HealthKit no informa si un tipo de lectura fue concedido o negado (devuelve vacío en ambos). Detectá "sin datos" por ausencia de muestras y mostrá los estados vacío/loading/sin-conexión que el mockup no cubre.
4. Color = solo estado (verde objetivo · ámbar corto/fuera · rojo marca/alerta · azul dato Whoop), nunca decorativo y siempre con número/palabra. Sin emoji.

---

## Orden de implementación sugerido
1. `healthKitService.ts` + permisos en `app.json` (Parte A).
2. Pantallas Pre-permiso → (popup nativo) → Sincronizando → Conectado (camino feliz).
3. Ramas Rechazado y Acceso parcial.
4. Fuente (selección Whoop/Apple) y Configuración · Fuente de datos.
