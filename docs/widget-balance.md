# Widget — Balance del día (post-lanzamiento)

## Diseño
Réplica exacta de la card de balance de la pantalla HOY:
- Fondo oscuro (#14181F)
- Label "EN OBJETIVO" / "FUERA DE RANGO" con color semántico (verde/ámbar)
- Número grande: −301 kcal hoy (JetBrains Mono, bold)
- Ecuación: GASTO − COMIDAS = BALANCE
- Colores: verde si en objetivo, ámbar si fuera

## Arquitectura
1. **App RN** escribe datos en shared storage cada vez que el balance cambia:
   - iOS: App Groups (`group.app.crescen`)
   - Android: SharedPreferences
   - Datos: `{ kcalBurned, kcalIngested, balance, inGoal, goal }`

2. **Widget nativo** lee el shared storage y renderiza:
   - iOS: WidgetKit + SwiftUI (target separado)
   - Android: AppWidgetProvider + RemoteViews (Kotlin)

3. **Refresh:**
   - iOS: sistema refresca cada 15-30 min (WidgetKit timeline)
   - Android: configurable (AlarmManager o WorkManager)

## Implementación requerida
- Paquete: `react-native-shared-group-preferences` o `expo-widgets` (experimental)
- Expo Config Plugin para inyectar:
  - iOS: Widget extension target + App Group entitlement
  - Android: AppWidgetProvider + widget layout XML
- Código nativo: Swift (iOS), Kotlin (Android)
- Nuevo build necesario para probar

## Estimación
~2-3 días de trabajo (incluye ambas plataformas + testing)

## Prioridad
Primera feature post-lanzamiento.
