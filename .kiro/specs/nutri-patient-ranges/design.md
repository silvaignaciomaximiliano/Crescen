# Technical Design

## Overview

Unificación del sistema de clasificación nutricional entre nutricionista y paciente. Se elimina la clasificación paralela del dashboard (que usaba `calorie_goal` como denominador y rangos globales), se implementan rangos individualizados por paciente escritos directamente en `profiles`, y se agrega la métrica de desviación para el nutricionista.

La lógica canónica de clasificación (`classifyEnergyBalance`) se reutiliza en todos los puntos. El cierre de días pendientes al cambiar configuración desde el servidor se ejecuta atómicamente respetando las reglas de elegibilidad de cada provider.

## Architecture

### Flujo de datos al cambiar rangos desde el nutri

```
Nutri toca "Guardar" en panel de paciente
    │
    ▼
Edge function nutri-invite (action: 'update_patient_ranges')
    │
    ▼ TRANSACCIÓN ATÓMICA (función Postgres)
    │
    ├─ 1. Cerrar días ELEGIBLES del paciente (respeta isEligibleForClosure)
    │     - Whoop: solo si window_start > 36h
    │     - Apple/HC: solo si window_end + 48h < NOW()
    │     - Agrega kcal_ingested final + kcal_burned final
    │
    ├─ 2. Actualizar día en curso (si existe y es elegible para update)
    │     - Nuevos: goal, balance_min, balance_max, caloric_target
    │
    └─ 3. Escribir en profiles del paciente
          - goal, balance_min, balance_max
          - nutri_caloric_ref, nutri_caloric_ref_date (referencia informativa)

Paciente abre la app (o vuelve de background)
    │
    ▼
useAppStorage relee profiles → nuevos rangos en memoria
DayClosureProvider recalcula currentDay con nuevos rangos
```

### Sincronización cliente-servidor

**Problema:** Si el paciente tiene la app abierta cuando el nutri cambia los rangos, `useAppStorage` tiene los valores viejos en memoria.

**Solución:** Aceptar el desfase hasta el próximo ciclo de sincronización natural. Razones:

1. `useAppStorage` relee `profiles` cada vez que la app vuelve de background (ya implementado en el `AppState` listener de App.tsx → no existe hoy, pero se puede agregar).
2. El DayClosureProvider ejecuta `runClosureSweep` al volver de background, que llama a `ensureCurrentDayRow` — este lee los rangos del profile en memoria. Si el profile se refrescó, usa los nuevos.
3. El desfase máximo es hasta que el usuario vuelva a abrir la app (típicamente minutos u horas). Dado que el día abierto se actualiza en cada upsert, el rango correcto se escribe en el próximo ciclo.
4. El edge function ya cerró los días elegibles con los rangos viejos y actualizó el día en curso — el único gap es si el paciente registra comida durante el desfase, en cuyo caso `ensureCurrentDayRow` escribirá con los rangos del profile en memoria (viejos). Al próximo foreground, se sobreescribirá con los nuevos.

**Mejora implementada:** Agregar un revalidate de `profiles` al volver de background en `useAppStorage`. El useEffect de AppState ya existe para `runClosureSweep` — se ejecuta en paralelo.

## Data Models

### Campos en profiles (paciente) — existentes, no nuevos

| Campo | Tipo | Ya existe | Quién escribe |
|-------|------|-----------|---------------|
| goal | TEXT ('deficit','manten','super') | ✓ | Paciente (si libre) o Nutri (si vinculado) |
| balance_min | INT | ✓ | Paciente o Nutri |
| balance_max | INT | ✓ | Paciente o Nutri |

### Campos nuevos en profiles (paciente)

| Campo | Tipo | Uso |
|-------|------|-----|
| nutri_caloric_ref | INT NULLABLE | Referencia calórica del nutri (kcal), informativa |
| nutri_caloric_ref_date | DATE NULLABLE | Fecha en que se definió la referencia |

### Campos existentes en daily_energy_summaries (sin cambios de schema)

| Campo | Uso actualizado |
|-------|-----------------|
| caloric_target | Se escribe con `nutri_caloric_ref` al crear/actualizar el día del paciente |
| goal | Snapshot de profiles.goal al cerrar |
| balance_min | Snapshot de profiles.balance_min al cerrar |
| balance_max | Snapshot de profiles.balance_max al cerrar |

### Campos que se DEPRECAN (no eliminar aún, dejar de usar)

| Campo | Tabla | Razón |
|-------|-------|-------|
| nutri_range_min | profiles (del nutri) | Reemplazado por rangos per-paciente |
| nutri_range_max | profiles (del nutri) | Ídem |
| nutri_goal | profiles (del nutri) | Ídem |

Se conservan como preset por defecto al crear paciente nuevo. No se usan para clasificación.

## Components and Interfaces

### Función Postgres: close_and_update_patient_ranges

```sql
CREATE OR REPLACE FUNCTION close_and_update_patient_ranges(
  p_patient_id UUID,
  p_new_goal TEXT,
  p_new_balance_min INT,
  p_new_balance_max INT,
  p_caloric_ref INT DEFAULT NULL,
  p_caloric_ref_date DATE DEFAULT NULL,
  p_today DATE DEFAULT CURRENT_DATE
)
RETURNS JSON
LANGUAGE plpgsql
SECURITY DEFINER
AS $$
DECLARE
  closed_count INT := 0;
  row RECORD;
  final_ingested INT;
  final_burned INT;
BEGIN
  -- ═══════════════════════════════════════════════════════════════════
  -- PASO 1: Cerrar días ELEGIBLES del paciente
  -- Respeta isEligibleForClosure:
  --   Whoop: window_start + 36h < NOW()
  --   Apple/HC: window_end + 48h (CLOSURE_GRACE_MS) < NOW()
  --   Manual: siempre elegible
  -- NO cierra el día en curso (derived_date >= today)
  -- ═══════════════════════════════════════════════════════════════════
  FOR row IN
    SELECT id, derived_date, provider, window_start, window_end, kcal_burned, kcal_ingested
    FROM daily_energy_summaries
    WHERE user_id = p_patient_id
      AND is_closed = false
      AND derived_date < p_today
  LOOP
    -- Check eligibility per provider
    IF row.provider = 'whoop' THEN
      -- Eligible if window_start > 36 hours old
      IF (EXTRACT(EPOCH FROM (NOW() - row.window_start)) / 3600) <= 36 THEN
        CONTINUE; -- Not yet eligible
      END IF;
    ELSIF row.provider IN ('apple', 'health_connect') THEN
      -- Eligible if window_end + 48h < NOW
      IF row.window_end IS NULL OR (NOW() < row.window_end + INTERVAL '48 hours') THEN
        CONTINUE; -- Not yet eligible
      END IF;
    ELSIF row.provider = 'manual' THEN
      NULL; -- Always eligible
    ELSE
      CONTINUE; -- Unknown provider, skip
    END IF;

    -- Get final kcal_ingested from food_logs
    SELECT COALESCE(SUM(kcal), 0) INTO final_ingested
    FROM food_logs
    WHERE user_id = p_patient_id AND date = row.derived_date;

    -- Get final kcal_burned from wearable_daily_metrics
    SELECT calories_burned INTO final_burned
    FROM wearable_daily_metrics
    WHERE user_id = p_patient_id AND metric_date = row.derived_date
    LIMIT 1;

    -- Close the day with final values
    UPDATE daily_energy_summaries
    SET
      is_closed = true,
      closed_at = NOW(),
      kcal_ingested = COALESCE(final_ingested, kcal_ingested),
      kcal_burned = COALESCE(final_burned, kcal_burned)
    WHERE id = row.id;

    closed_count := closed_count + 1;
  END LOOP;

  -- ═══════════════════════════════════════════════════════════════════
  -- PASO 2: Actualizar día en curso con nuevos rangos + caloric_target
  -- (solo si existe un día abierto para hoy)
  -- ═══════════════════════════════════════════════════════════════════
  UPDATE daily_energy_summaries
  SET
    goal = p_new_goal,
    balance_min = p_new_balance_min,
    balance_max = p_new_balance_max,
    caloric_target = p_caloric_ref
  WHERE user_id = p_patient_id
    AND is_closed = false
    AND derived_date >= p_today;

  -- ═══════════════════════════════════════════════════════════════════
  -- PASO 3: Escribir en profiles del paciente
  -- ═══════════════════════════════════════════════════════════════════
  UPDATE profiles
  SET
    goal = p_new_goal,
    balance_min = p_new_balance_min,
    balance_max = p_new_balance_max,
    nutri_caloric_ref = p_caloric_ref,
    nutri_caloric_ref_date = p_caloric_ref_date,
    updated_at = NOW()
  WHERE id = p_patient_id;

  RETURN json_build_object(
    'ok', true,
    'closed_count', closed_count
  );
END;
$$;
```

**Atomicidad:** Es una sola función PL/pgSQL — se ejecuta dentro de una transacción implícita. Si cualquier paso falla, todo se revierte. No hay estado inconsistente posible.

**Elegibilidad:** Replica exactamente las reglas de `isEligibleForClosure` del DayClosureProvider:
- Whoop: 36h desde `window_start`
- Apple/HC: `window_end` + 48h
- Manual: siempre
- Días con `derived_date >= today`: nunca se cierran (son el día en curso)

### Edge Function: update_patient_ranges (nueva action en nutri-invite)

```typescript
// En nutri-invite/index.ts, nuevo action:
if (action === 'update_patient_ranges') {
  const { patient_id, goal, balance_min, balance_max, caloric_ref, caloric_ref_date } = body;

  // Validate
  if (!patient_id || !goal || balance_min == null || balance_max == null) { ... }
  if (!['deficit', 'manten', 'super'].includes(goal)) { ... }
  if (balance_min >= balance_max) { ... }

  // Verify nutri-patient relationship
  const { data: rel } = await supabase
    .from('nutri_patients')
    .select('id')
    .eq('nutri_id', user.id)
    .eq('patient_id', patient_id)
    .eq('status', 'active')
    .maybeSingle();
  if (!rel) { ... error: no relationship ... }

  // Execute atomic function
  const { data, error } = await supabase.rpc('close_and_update_patient_ranges', {
    p_patient_id: patient_id,
    p_new_goal: goal,
    p_new_balance_min: balance_min,
    p_new_balance_max: balance_max,
    p_caloric_ref: caloric_ref || null,
    p_caloric_ref_date: caloric_ref_date || null,
  });

  if (error) { ... }

  return new Response(JSON.stringify(data), { ... });
}
```

### Dashboard: Reemplazo de isInRange por classifyEnergyBalance

```typescript
// ANTES (eliminar):
const isInRange = (actual, goal) => goal > 0 && (actual / goal) >= rangeMin && (actual / goal) <= rangeMax;

// DESPUÉS:
// Leer directamente de daily_energy_summaries del paciente
const { data: summaries } = await supabase
  .from('daily_energy_summaries')
  .select('derived_date, kcal_ingested, kcal_burned, balance_min, balance_max, goal, is_closed')
  .eq('user_id', patient_id)
  .gte('derived_date', fromDate)
  .eq('is_closed', true);

// Clasificar cada día con la función canónica
let daysOk = 0;
summaries.forEach(s => {
  if (!s.kcal_burned || !s.kcal_ingested || s.kcal_burned <= 0) return;
  const pct = (s.kcal_ingested / s.kcal_burned) * 100;
  const ranges = { deficitMin: s.balance_min, deficitMax: s.balance_max, maintenanceMax: s.balance_max + 20 };
  const result = classifyEnergyBalance(pct, ranges);
  // Check if day is in the goal zone
  if (s.goal === 'deficit' && result.zone === 'deficit') daysOk++;
  else if (s.goal === 'super' && result.zone === 'surplus') daysOk++;
  else if (s.goal === 'manten' && result.zone === 'maintenance') daysOk++;
});
```

**Nota:** `classifyEnergyBalance` es una función TypeScript del cliente. Para usarla server-side en la edge function, se puede:
1. Copiar la lógica (simple, ~20 líneas) a una utilidad compartida.
2. O inline la clasificación directamente (es solo comparar el porcentaje contra los rangos).

Opción 2 es más pragmática para la edge function dado que no hay bundling compartido.

### Métrica de Desviación

```typescript
// En la vista de detalle del paciente (panel nutri)
// Solo se muestra si hay caloric_target en los summaries

interface DeviationMetric {
  avgDeviationKcal: number;    // promedio (target - burned), positivo = subestima gasto
  avgDeviationPct: number;     // como porcentaje
  bias: 'underestimate' | 'overestimate' | 'balanced';
  highDeviationDays: { date: string; deviation: number }[]; // días con mayor desviación
  dataPoints: { date: string; target: number; burned: number }[]; // para gráfico
}

function calculateDeviation(summaries: DailyEnergySummary[]): DeviationMetric | null {
  const withTarget = summaries.filter(s => s.caloricTarget != null && s.kcalBurned != null && s.kcalBurned > 0);
  if (withTarget.length < 3) return null; // No suficientes datos

  const deviations = withTarget.map(s => ({
    date: s.derivedDate,
    target: s.caloricTarget!,
    burned: s.kcalBurned!,
    deviation: s.caloricTarget! - s.kcalBurned!,
  }));

  const avgDev = deviations.reduce((s, d) => s + d.deviation, 0) / deviations.length;
  const avgPct = deviations.reduce((s, d) => s + (d.deviation / d.burned * 100), 0) / deviations.length;

  return {
    avgDeviationKcal: Math.round(avgDev),
    avgDeviationPct: Math.round(avgPct),
    bias: avgDev > 50 ? 'underestimate' : avgDev < -50 ? 'overestimate' : 'balanced',
    highDeviationDays: deviations.sort((a, b) => Math.abs(b.deviation) - Math.abs(a.deviation)).slice(0, 3),
    dataPoints: deviations.map(d => ({ date: d.date, target: d.target, burned: d.burned })),
  };
}
```

### Persistencia de caloric_target en DayClosureProvider

```typescript
// En ensureCurrentDayRow() — agregar caloric_target al payload:
await summaryService.upsertCurrentDay({
  // ... campos existentes ...
  caloricTarget: profile.nutri_caloric_ref ?? null, // null si no tiene nutri
});
```

Requiere extender `upsertCurrentDay` para aceptar `caloricTarget` y escribirlo en el upsert.

### Revalidación de profiles al volver de background

```typescript
// En useAppStorage, agregar listener de AppState:
useEffect(() => {
  const sub = AppState.addEventListener('change', (state) => {
    if (state === 'active' && user) {
      // Revalidate profile from Supabase (picks up nutri changes)
      loadProfile(); // función existente que lee profiles y setea el state
    }
  });
  return () => sub.remove();
}, [user]);
```

Esto asegura que si el nutri cambió los rangos mientras el paciente tenía la app en background, al volver la app relee y el DayClosureProvider usa los nuevos valores.

## Migration SQL

```sql
-- Migration: nutri-patient-ranges (#56-18)

-- 1. Campos de referencia calórica en profiles del paciente
ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS nutri_caloric_ref INT;

ALTER TABLE profiles
  ADD COLUMN IF NOT EXISTS nutri_caloric_ref_date DATE;

-- 2. Función atómica de cierre + actualización
-- (ver bloque completo arriba: close_and_update_patient_ranges)

-- 3. No eliminar nutri_range_min/max/goal todavía — se deprecan en código,
-- se conservan como preset por defecto. Se eliminan en una migración futura
-- cuando se confirme que no hay dependencias.
```

## File Structure

```
Nuevos:
  scripts/migration_nutri_patient_ranges.sql  (migration + función PL/pgSQL)
  src/utils/deviationMetric.ts               (cálculo de desviación)

Modificados:
  supabase/functions/nutri-invite/index.ts   (nueva action, reemplazo de isInRange)
  src/screens/NutriPatientDetail.tsx          (UI: rango por paciente + referencia + desviación)
  src/screens/ConfigScreen.tsx               (mostrar referencia calórica al paciente vinculado)
  src/providers/DayClosureProvider.tsx        (escribir caloric_target en ensureCurrentDayRow)
  src/hooks/useSummaryService.ts             (extender upsertCurrentDay con caloricTarget)
  src/hooks/useAppStorage.tsx                (revalidate on foreground)
  src/hooks/useNutriInvite.ts               (nueva función updatePatientRanges)
```

## Testing Strategy

1. **Prueba central:** Nutri cambia rango de paciente → días cerrados del paciente conservan clasificación anterior → día en curso toma nuevos rangos.
2. **Elegibilidad:** Un ciclo Whoop activo (< 36h) NO se cierra al cambiar rangos.
3. **Desviación:** Solo aparece si hay caloric_target. Sin referencia → sección oculta.
4. **Desvinculación:** Paciente conserva rangos, puede editarlos, referencia desaparece.
5. **Consistencia:** Dashboard del nutri y ProgresoScreen del paciente muestran la misma clasificación para el mismo día.
