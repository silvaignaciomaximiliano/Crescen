# Implementation Plan:

## Overview

Unificación del sistema de clasificación nutricional entre nutricionista y paciente. Con cero datos en producción, se eliminan los campos legacy sin migración de compatibilidad. 8 tareas en 4 waves.

## Tasks

- [x] 1. Migración DB: limpiar modelo legacy + crear función atómica. DROP columns nutri_range_min, nutri_range_max, nutri_goal de profiles del nutri. ADD columns nutri_caloric_ref (INT), nutri_caloric_ref_date (DATE) a profiles. DROP column calorie_goal de nutri_patients (copia de conveniencia ya no incluye kcal fijo). CONSERVAR calorie_goal en nutri_control_periods (registro histórico de lo prescrito). AGREGAR columns goal (TEXT), balance_min (INT), balance_max (INT) a nutri_control_periods (snapshot del rango prescrito). NO agregar rangos a nutri_patients (rangos viven solo en profiles). Crear función PL/pgSQL close_and_update_patient_ranges (cierre atómico con elegibilidad por provider + update rangos + update profile). GRANT a service_role y authenticated.
- [ ] 2. Edge function: nueva action update_patient_ranges en nutri-invite. Valida relación nutri-paciente activa. Valida goal, balance_min < balance_max, rangos plausibles. Llama a close_and_update_patient_ranges via supabase.rpc(). Retorna closed_count. También acepta caloric_ref y caloric_ref_date opcionales.
- [ ] 3. Edge function: eliminar clasificación paralela del dashboard. Reemplazar isInRange(actual, calorie_goal) por lectura de daily_energy_summaries del paciente con clasificación canónica (inline classifyEnergyBalance server-side). Denominador = kcal_burned. Leer rangos de cada día desde el summary (balance_min, balance_max, goal). Eliminar lectura de nutri_range_min/max del perfil del nutri. Actualizar action 'new_control' para escribir balance_min/balance_max en nutri_patients (no calorie_goal como denominador del score).
- [x] 4. DayClosureProvider: escribir caloric_target. En ensureCurrentDayRow, si el paciente tiene nutri_caloric_ref en su profile, escribirlo en caloric_target del summary. Extender upsertCurrentDay para aceptar caloricTarget. Para usuarios sin nutri, caloric_target = null.
- [x] 5. useAppStorage: revalidar profile al volver de background. Agregar AppState listener que relee profiles de Supabase al volver a 'active'. Esto sincroniza cambios que el nutri hizo desde su panel mientras el paciente tenía la app en background.
- [x] 6. NutriPatientDetail: UI de rango por paciente. Agregar segmented control (deficit/manten/super) + inputs balance_min/balance_max en la vista de detalle del paciente. Mismas validaciones que ConfigScreen. Prellenar con valores anteriores del paciente (o nutri_range defaults si es primera vez). Campo opcional de referencia calórica + date picker. Al guardar: llamar useNutriInvite.updatePatientRanges() que invoca la nueva action. Mostrar toast "X días cerrados con configuración anterior" si closed_count > 0.
- [x] 7. ConfigScreen + HoyScreen: mostrar referencia calórica al paciente vinculado. En la sección de objetivo nutricional (bloqueada para pacientes vinculados), mostrar "Referencia del plan: X kcal · definido el [fecha]" leyendo de profile.nutri_caloric_ref + nutri_caloric_ref_date. Si no hay referencia, no mostrar nada. Al desvincularse: los campos quedan en profile pero dejan de mostrarse (nutri_caloric_ref se pone a null en el unlink).
- [x] 8. Métrica de desviación en NutriPatientDetail. Crear src/utils/deviationMetric.ts con calculateDeviation(summaries). Solo se muestra si hay ≥3 días con caloric_target definido. Mostrar: desviación promedio (kcal + %), sesgo (sub/sobreestima), gráfico simple referencia vs gasto por día. Copy enfocado en ayuda: "Tu estimación vs el gasto medido". NO mostrar al paciente.

## Task Dependency Graph

```json
{
  "waves": [
    ["1"],
    ["2", "3", "4", "5"],
    ["6", "7"],
    ["8"]
  ]
}
```

**Wave 1:** Migración DB + función PL/pgSQL. Prerequisito para todo. Safe con producción (cero datos nutri).

**Wave 2:** Cambios de backend y providers en paralelo. Edge function (actions nuevas + eliminar legacy), DayClosureProvider (caloric_target), useAppStorage (revalidate).

**Wave 3:** UI del nutricionista (rangos por paciente) y UI del paciente (referencia visible). Requieren la edge function y el provider actualizados.

**Wave 4:** Métrica de desviación. Requiere que caloric_target se esté escribiendo (Wave 2) y que haya días acumulados con datos.

## Notes

- Cero datos en producción: se elimina el modelo legacy sin migración de compatibilidad.
- calorie_goal se elimina de nutri_patients y nutri_control_periods. El nutri define ZONA + RANGO, no un número fijo.
- nutri_range_min/max/goal se eliminan del perfil del nutricionista. Cada paciente tiene sus propios rangos.
- La función PL/pgSQL ejecuta en transacción implícita: si falla, revierte todo.
- Elegibilidad de cierre respeta las reglas del DayClosureProvider (Whoop 36h, Apple/HC 48h post window_end).
- maintenanceMax se deriva con deficitMax + 20 (deuda técnica conocida, no cambiar ahora).
- classifyEnergyBalance se replica inline server-side en la edge function (no hay bundling compartido con el cliente).
- La desvinculación conserva rangos en profiles y pone nutri_caloric_ref = null.
