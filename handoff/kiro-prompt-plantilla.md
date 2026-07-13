# Plantilla de prompt para Kiro (una pantalla a la vez)

> Si vas a dárselo TODO a Kiro de una, usá `README.md` (instructivo maestro) — ya no
> necesitás pegar HTML a mano: cada pantalla está en `frames/NN-*.html`.
> Esta plantilla queda como referencia para cuando querés re-pedir una sola pantalla.

---

## Prompt base (una pantalla)

```
Contexto: app Crescen, React Native + Expo (corre como web, deploy en Cloudflare Pages).
Seguí estrictamente el design system en .kiro/steering/design-system.md.

Implementá la pantalla del archivo handoff/frames/NN-xxxx.html como un componente RN.
El HTML es la INTENCIÓN VISUAL (layout, jerarquía, colores, copy) — NO lo copies como CSS.
Traducilo a:
- View / Text / Pressable / ScrollView + StyleSheet.create
- colores y tokens desde theme/ (no hardcodees hex sueltos)
- iconos monoline con react-native-svg (nada de emoji)
- números/labels en JetBrains Mono

Requisitos:
- Respetá spacing, radios y tamaños de fuente del design system.
- Dejá los datos como props tipados (no hardcodees los valores de ejemplo).
- Agregá estados que el mockup no muestra: loading, vacío y error.
- Accesibilidad: hit targets ≥ 44dp, accessibilityLabel en botones/iconos.
```

---

## Orden sugerido de implementación (por valor)

1. **Hoy** (`HOY · FUSIÓN A+C`) — corazón de la app.
2. **Registrar** (frames `1 HUB` → `2 BUSCAR` → `3 CREAR CON IA` → `4 PORCIÓN` → `5 BANDEJA`).
3. **Progreso · Nutrición** (`F` + variantes Mes/3M/6M).
4. **Progreso · Composición** (`G`) + **Editar medición** (`G2`).
5. **Coach** (`H`).
6. **Configuración** (`I` 1/2 y 2/2) + modales (`J` plan, `K` feedback, `L` contraseña, `M` email).
7. **Onboarding** (`N` acceso, `N` iniciar sesión, `N` bienvenida, `O` wearable, `P` perfil, `Q` listo).

## Tips
- Hacé un componente por pantalla y extraé los repetidos (PrimaryButton, Card, Input, SegmentedControl, BottomNav, ListRow) primero — están definidos en el design system.
- Pedí a Kiro que valide contra el steering al final: "revisá que esta pantalla cumpla design-system.md".
- Una pantalla por iteración. No "construí toda la app de una".
```
