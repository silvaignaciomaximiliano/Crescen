# Requirements Document

## Introduction

Unificación del sistema de clasificación de balance energético entre nutricionista y paciente. Hoy existen dos sistemas desconectados: el paciente ve su balance clasificado con `profiles.balance_min/max`, y el nutricionista ve un score calculado con `profiles.nutri_range_min/max` global usando `calorie_goal` como denominador. Resultado: pueden ver clasificaciones distintas del mismo día, y lo que el nutri prescribe nunca llega al paciente.

Este spec define: fuente única de rangos por paciente, eliminación de la clasificación paralela, rangos editables por paciente en el panel del nutri, calorías de referencia informativas, métrica de desviación para el nutri, y cierre de días pendientes al cambiar configuración desde el servidor.

## Glossary

- **Rango**: par balance_min / balance_max que define la zona objetivo del paciente (porcentaje del gasto real).
- **classifyEnergyBalance**: función canónica de clasificación. Única fuente de verdad para determinar si un día está en objetivo.
- **caloric_target**: columna NULLABLE en daily_energy_summaries. Referencia calórica informativa del nutri, congelada por día.
- **DayClosureProvider**: componente que gestiona el cierre de días. Ejecuta el sweep de cierre + actualización de config.
- **nutri_patients**: tabla de relación nutricionista-paciente. Contiene los goals por paciente.
- **nutri_control_periods**: tabla de períodos de control. Historial de configuraciones del nutri.

## Requirements

### Requirement 1: Fuente Única de Rangos por Paciente

**User Story:** Como sistema, quiero que exista una sola fuente de rangos para cada paciente, para que nutricionista y paciente siempre vean la misma clasificación.

#### Acceptance Criteria

1. WHEN un paciente está vinculado a un nutricionista, THE sistema SHALL leer los rangos (balance_min, balance_max, goal) desde `profiles` del paciente — escritos por el nutri al definir el plan.
2. WHEN el nutricionista define zona y rango para un paciente, THE sistema SHALL escribir balance_min, balance_max y goal en `profiles` del paciente, no en una tabla paralela.
3. THE dashboard del nutricionista SHALL usar `classifyEnergyBalance` con los rangos almacenados en `daily_energy_summaries` de cada paciente (snapshot por día), no una lógica propia.
4. WHEN un paciente no está vinculado, THE sistema SHALL permitirle editar sus propios rangos en Configuración.
5. WHEN un paciente está vinculado, THE sistema SHALL bloquear la edición de rangos en Configuración (ya implementado, mantener).

### Requirement 2: Eliminación de Rangos Globales del Nutricionista

**User Story:** Como product owner, quiero eliminar el concepto de rango global del nutricionista, para que cada paciente tenga rangos individualizados.

#### Acceptance Criteria

1. THE columnas `nutri_range_min`, `nutri_range_max`, `nutri_goal` en `profiles` del nutricionista SHALL dejar de usarse para clasificación.
2. THE dashboard del nutricionista SHALL NO usar rangos globales para evaluar adherencia. Cada paciente se evalúa con sus propios rangos (de su `daily_energy_summaries`).
3. THE valores `nutri_range_min/max` del nutricionista PUEDEN conservarse como valores por defecto al crear un nuevo paciente — el nutri puede ajustarlos por paciente después.
4. THE edge function `nutri-invite` SHALL eliminar toda lógica de `isInRange` que use el `calorie_goal` como denominador. El denominador es siempre el gasto real del wearable.

### Requirement 3: Rango Editable por Paciente desde el Panel del Nutricionista

**User Story:** Como nutricionista, quiero definir zona y rango específicos para cada paciente, para personalizar el plan según sus necesidades.

#### Acceptance Criteria

1. THE panel del nutricionista SHALL permitir elegir zona (deficit/manten/super) y ajustar balance_min/balance_max para cada paciente individualmente.
2. THE rango definido por el nutri SHALL aplicar la misma regla de partición que ConfigScreen: la zona ancla la partición y las otras zonas se derivan por contigüidad.
3. THE validaciones SHALL ser las mismas que en ConfigScreen: min < max, rangos plausibles.
4. WHEN el nutri guarda un nuevo rango, THE sistema SHALL escribir balance_min, balance_max y goal en `profiles` del paciente.
5. THE rango definido por el nutri SHALL prevalecer sobre cualquier configuración previa del paciente.

### Requirement 4: Cierre de Días Pendientes al Cambiar Rangos desde el Nutricionista

**User Story:** Como sistema, quiero cerrar los días pendientes del paciente con la configuración anterior antes de aplicar rangos nuevos, para que el histórico no se reclasifique.

#### Acceptance Criteria

1. WHEN el nutricionista cambia zona o rangos de un paciente, THE sistema SHALL cerrar todos los días abiertos de ese paciente en `daily_energy_summaries` con los valores anteriores ANTES de escribir los nuevos.
2. WHEN el cierre se ejecuta desde la edge function (servidor), THE sistema SHALL hacer el cierre directamente en la base de datos (UPDATE is_closed=true, closed_at=NOW() para filas abiertas del paciente con derived_date < hoy), sin depender del DayClosureProvider del cliente.
3. AFTER cerrar los días pendientes, THE sistema SHALL actualizar el día abierto actual (si existe) con los nuevos rangos, o dejar que el DayClosureProvider del paciente lo cree con la nueva configuración la próxima vez que abra la app.
4. THE lógica de cierre forzado desde servidor SHALL respetar la misma semántica que el sweep del cliente: agregar kcal_ingested final desde food_logs y kcal_burned desde wearable_daily_metrics.

### Requirement 5: Calorías de Referencia (Informativas, Opcionales)

**User Story:** Como nutricionista, quiero ingresar una referencia calórica aproximada para el paciente, para darle contexto sin que eso cambie cómo se evalúa su adherencia.

#### Acceptance Criteria

1. THE nutricionista PUEDE ingresar calorías de referencia para un paciente. Es OPCIONAL.
2. THE referencia calórica SHALL guardarse junto con la fecha en que se definió.
3. THE referencia SHALL NUNCA usarse como denominador del porcentaje ni para clasificar días.
4. THE paciente SHALL ver la referencia con su fecha: "Referencia del plan: X kcal · definido el [fecha]".
5. THE referencia SHALL persistirse en `daily_energy_summaries.caloric_target` al crear/actualizar el resumen diario del paciente, congelándose en días cerrados.
6. WHEN el nutri cambia la referencia, THE días cerrados SHALL conservar la referencia que tenían.
7. WHEN el paciente no tiene nutricionista, caloric_target SHALL ser null.

### Requirement 6: Métrica de Desviación (Solo para el Nutricionista)

**User Story:** Como nutricionista, quiero ver cuánto difiere mi estimación calórica del gasto real del paciente, para ajustar mejor mis planes.

#### Acceptance Criteria

1. THE métrica de desviación SHALL comparar caloric_target (referencia del nutri) contra kcal_burned (gasto real) día a día.
2. THE métrica SHALL mostrarse SOLO en la vista del paciente dentro del panel del nutricionista, NUNCA al paciente.
3. THE métrica SHALL incluir: desviación promedio (kcal y %), sesgo (sub/sobreestimación), y en qué tipo de días la desviación es mayor.
4. THE métrica SHALL calcularse solo para pacientes que tengan caloric_target definido. Si no hay referencia, la sección no aparece.
5. THE copy de la métrica SHALL enfocarse en ayuda y ajuste, no en error o reproche.

### Requirement 7: Desvinculación del Nutricionista

**User Story:** Como paciente que se desvincula, quiero conservar mis rangos actuales y recuperar la capacidad de editarlos.

#### Acceptance Criteria

1. WHEN un paciente se desvincula, THE sistema SHALL conservar los últimos balance_min, balance_max y goal en su perfil.
2. WHEN un paciente se desvincula, THE sistema SHALL permitirle editar rangos en Configuración nuevamente.
3. WHEN un paciente se desvincula, THE referencia calórica SHALL dejar de mostrarse (caloric_target de días futuros = null).
4. THE histórico (daily_energy_summaries) SHALL NO tocarse: cada día conserva los rangos y caloric_target que tenía.

### Requirement 8: Eliminación de la Clasificación Paralela del Dashboard

**User Story:** Como sistema, quiero que la adherencia del dashboard se calcule con la misma lógica que el paciente ve, para que no haya discrepancias.

#### Acceptance Criteria

1. THE dashboard del nutricionista SHALL calcular adherencia usando `classifyEnergyBalance` sobre los datos de `daily_energy_summaries` del paciente.
2. THE denominador para calcular el porcentaje de balance SHALL ser `kcal_burned` (gasto real del wearable), NUNCA `calorie_goal`.
3. WHEN un día del paciente tiene balance_min y balance_max en su summary, THE dashboard SHALL usar esos valores para clasificar.
4. THE función `isInRange(actual, goal)` actual en nutri-invite SHALL eliminarse y reemplazarse por una llamada a classifyEnergyBalance o su equivalente server-side.

### Requirement 9: No-Go Rules

**User Story:** Como product owner, quiero restricciones explícitas sobre lo que NO se debe hacer.

#### Acceptance Criteria

1. THE sistema SHALL NOT usar calorie_goal como denominador del porcentaje bajo ninguna circunstancia.
2. THE sistema SHALL NOT permitir que el paciente edite rangos mientras tenga nutricionista.
3. THE sistema SHALL NOT mostrar la métrica de desviación al paciente.
4. THE sistema SHALL NOT reclasificar días cerrados al cambiar configuración.
5. THE sistema SHALL NOT duplicar la lógica de cierre de días pendientes.
6. THE sistema SHALL NOT modificar classifyEnergyBalance ni la convención de bordes.
