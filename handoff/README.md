# Crescen — Paquete de handoff para Kiro

Este paquete contiene **todo** lo necesario para que Kiro (tu IDE con LLM) implemente
la app sin que tengas que pegar nada a mano. Stack objetivo: **React Native + Expo**
(corre como web, deploy en Cloudflare Pages).

## Qué hay acá

```
handoff/
├─ README.md                  ← este archivo (instructivo maestro)
├─ design-system.md           ← tokens, colores, tipografía, componentes, reglas
├─ kiro-prompt-plantilla.md   ← el prompt por pantalla (referencia)
└─ frames/                    ← una pantalla por archivo .html (la fuente visual)
   ├─ _manifest.json          ← lista ordenada de pantallas
   ├─ 01-n-acceso.html
   ├─ 02-n-iniciar-sesion.html
   ├─ ... (25 pantallas)
   └─ 25-m-modal-email.html
```

Cada `.html` de `frames/` es **una pantalla aislada** (con las fuentes ya enlazadas, se abre
en el navegador para verla). El markup adentro es la **intención visual**: layout, jerarquía,
colores exactos y copy. NO es el código final — Kiro lo traduce a React Native.

---

## Cómo dárselo a Kiro

### Paso 1 — Cargar el design system como steering
Copiá `design-system.md` a `.kiro/steering/design-system.md` en tu repo.
Así Kiro aplica las mismas reglas en cada pantalla sin repetírselo.

### Paso 2 — Pegar este prompt inicial en Kiro
```
Sos el implementador de la app Crescen (React Native + Expo, corre como web,
deploy en Cloudflare Pages). Tu fuente de diseño está en handoff/.

Reglas globales (ver handoff/design-system.md, es la verdad):
- Nunca CSS/className. Todo con View/Text/Pressable/ScrollView + StyleSheet.create.
- Colores y medidas SOLO desde theme/ (colors, type, radius, space). No hardcodees hex.
- Iconos monoline con react-native-svg. Nunca emoji.
- Números, fechas y labels en JetBrains Mono. Resto en Inter.
- El color solo comunica estado (verde=en objetivo, ámbar=corto, rojo=alerta/marca,
  azul=dato Whoop). Siempre acompañado de número o palabra.

Plan de trabajo:
1. Primero creá la capa base: theme/ (colors.ts, type.ts, radius.ts) + componentes
   reutilizables (PrimaryButton, Card, Input, SegmentedControl, BottomNav, ListRow)
   según los contratos de design-system.md.
2. Después implementá las pantallas EN ORDEN, una por iteración, leyendo cada archivo
   de handoff/frames/ (ver handoff/frames/_manifest.json para el orden). El HTML de cada
   archivo es la intención visual; traducilo a RN, no copies CSS.
3. Por cada pantalla: dejá los datos como props tipados (no hardcodees los valores de
   ejemplo) y agregá estados loading / vacío / error.
4. Al terminar cada pantalla, validá contra handoff/design-system.md.

Empezá por el Paso 1 (theme + componentes base) y mostrame el resultado antes de seguir.
```

### Paso 3 — Iterar pantalla por pantalla
Cuando Kiro termine la base, seguí con:
```
Implementá la pantalla handoff/frames/07-hoy-fusion-a-c.html siguiendo el plan.
```
y así con cada archivo, en el orden del manifest.

---

## Orden de implementación (por valor de producto)

| # | Pantalla | Archivo |
|---|----------|---------|
| Base | theme/ + componentes reutilizables | (design-system.md) |
| 1 | **Hoy** (corazón de la app) | `07-hoy-fusion-a-c.html` |
| 2 | Registrar — HUB | `08-1-hub.html` |
| 3 | Registrar — Buscar | `09-2-buscar.html` |
| 4 | Registrar — Crear con IA | `10-3-crear-con-ia.html` |
| 5 | Registrar — Porción + Agregar | `11-4-porcion-agregar.html` |
| 6 | Registrar — Bandeja | `12-5-bandeja.html` |
| 7 | Progreso · Nutrición (Semana) | `13-f-progreso-nutricion.html` |
| 8 | Progreso · Nutrición (Mes/3M/6M) | `14`, `15`, `16` |
| 9 | Progreso · Composición | `17-g-progreso-composicion.html` |
| 10 | Editar medición | `18-g-editar-medicion.html` |
| 11 | Coach | `19-h-coach.html` |
| 12 | Configuración (1/2 y 2/2) | `20`, `21` |
| 13 | Modales (plan, feedback, contraseña, email) | `22`, `23`, `24`, `25` |
| 14 | Onboarding (acceso → listo) | `01`–`06` |

> Onboarding va al final porque es lo que menos cambia y lo más estándar; el valor
> está en Hoy + Registrar + Progreso. Si preferís el orden natural del usuario,
> arrancá por `01`.

---

## Importante — lo que el mockup NO incluye (Kiro lo tiene que cablear)

- **Datos reales**: Whoop (recovery, sueño, strain, gasto calórico), tu base de
  alimentos, y la IA de estimación de alimentos nuevos.
- **Estados ausentes**: loading, vacío, error, sin conexión. El mockup es estático.
- **Navegación real** entre pantallas y persistencia (los valores son de ejemplo).
- **Fuentes**: Inter + JetBrains Mono (Google Fonts) vía `expo-font`.

El mockup es la **verdad visual y de interacción**, no la lógica. Cualquier duda de
comportamiento se resuelve mirando el frame correspondiente.
