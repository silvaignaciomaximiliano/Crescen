# Nomenclatura del catálogo de alimentos

Reglas de sintaxis para el campo `subtipo` en `foods-v2.json`.
Aplica al catálogo estático y a los nombres generados por la IA (#56-09).

## Reglas

1. **Cortes de carne** → `{Corte} de {Animal}`
   - Pechuga de Pollo, Chuleta de Cerdo, Filete de Vacuno, Muslo de Pollo

2. **Preparaciones de un animal** → forma natural del español
   - Pavo Molido, Pollo Apanado, Nuggets de Pollo, Pollo Broaster

3. **Sin marcas comerciales** en el subtipo, salvo que el producto sea
   identitario (ej. "Sprite / Lima Limón" porque no existe genérico).

4. **Title Case** — cada palabra inicia en mayúscula.

5. **Singular**, salvo alimentos que se consumen en plural:
   - Arándanos, Machas, Lentejas, Garbanzos, Nuggets

6. **La preparación va siempre en el campo `preparacion`**, nunca en el
   subtipo. Ejemplo: "Salmón" + preparacion "Ahumado", NO "Salmón Ahumado"
   (excepción heredada que se mantiene por retrocompatibilidad).

7. **El campo `tipo`** es la categoría del alimento (no del macronutriente).
   Vocabulario cerrado:
   ```
   Carne, Pescado y mariscos, Huevo, Lácteo, Fruta, Verdura,
   Cereal, Legumbre, Fruto seco, Grasa, Bebida, Alcohol,
   Preparación, Snack, Azúcar y dulces
   ```

8. **Criterio de categorización**: la categoría corresponde al alimento,
   no a su preparación ni formato de venta. Un plátano es siempre Fruta
   sin importar si viene congelado o deshidratado.

## Nombre visible al usuario

El nombre que ve el usuario se compone como:
```
{subtipo} · {preparacion} · {g}g
```

El campo `tipo` NO se muestra al usuario. Se usa internamente para
deduplicación (`tipo||subtipo`) y como token de búsqueda.

## Ejemplos

| subtipo | preparacion | tipo | Nombre visible |
|---------|-------------|------|----------------|
| Pechuga de Pollo | Plancha | Carne | Pechuga de Pollo · Plancha · 120g |
| Yogur Proteico | Estándar | Lácteo | Yogur Proteico · Estándar · 150g |
| Cazuela de Vacuno | Estándar | Preparación | Cazuela de Vacuno · Estándar · 350g |
| Manzana | Fresca | Fruta | Manzana · Fresca · 200g |
| Almendras | Estándar | Fruto seco | Almendras · Estándar · 28g |
