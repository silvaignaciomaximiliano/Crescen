/**
 * companionAppFor(brand) — fuente ÚNICA del nombre de la app complementaria que el usuario debe
 * tener sincronizando con Health Connect, derivado de la marca elegida (wearable_model / brandKey).
 *
 * Estaba duplicado en HoyScreen (×2) y HealthPrePermissionScreen. Centralizado para que los textos
 * por marca (pre-permiso, banners de HOY, datos parciales) usen el mismo mapeo.
 *
 * `brand` es la CLAVE INTERNA (la de PACKAGE_BY_BRAND / wearable_model), p. ej. 'Samsung', no el
 * label de display 'Samsung Galaxy Watch'. Devuelve el nombre de la app, o un genérico cuando la
 * marca es desconocida/null.
 */
export function companionAppFor(brand: string | null | undefined): string {
  switch (brand) {
    case 'Samsung': return 'Samsung Health';
    case 'Garmin': return 'Garmin Connect';
    case 'Fitbit': return 'Fitbit';
    case 'Polar': return 'Polar Flow';
    case 'Oura': return 'Oura';
    default: return 'la app de tu wearable';
  }
}

/**
 * deviceNameFor(brand) — nombre del DISPOSITIVO/marca para frases tipo "no llegan datos de {X}".
 * Devuelve la marca cuando se conoce, o 'tu wearable' como genérico. (Distinto de companionAppFor,
 * que devuelve la APP; acá es el dispositivo.)
 */
export function deviceNameFor(brand: string | null | undefined): string {
  if (!brand || brand === 'Otro wearable') return 'tu wearable';
  // Samsung: la CLAVE interna es 'Samsung' pero el dispositivo se nombra "Samsung Galaxy" de cara
  // al usuario (cubre reloj Galaxy Watch y banda Galaxy Fit; coincide con el label del selector).
  // Garmin/Fitbit/Oura/Polar = tal cual.
  if (brand === 'Samsung') return 'Samsung Galaxy';
  return brand;
}
