import { pickSyncProvider, shouldMarkFirstSync } from '../domain/wearable/pickSyncProvider';

describe('pickSyncProvider — A1: no disparar Whoop con source null', () => {
  test('source health_connect → health', () => {
    expect(pickSyncProvider('health_connect', 'idle')).toBe('health');
  });
  test('source apple → health', () => {
    expect(pickSyncProvider('apple', 'idle')).toBe('health');
  });
  test('source whoop → whoop', () => {
    expect(pickSyncProvider('whoop', 'idle')).toBe('whoop');
  });
  test('source null + whoopStatus connected → whoop (Whoop vivo sin source resuelto aún)', () => {
    expect(pickSyncProvider(null, 'connected')).toBe('whoop');
  });

  // EL BUG A1: antes caía en Whoop; ahora NO-OP.
  test('source null + whoopStatus idle → none (NO dispara Whoop)', () => {
    expect(pickSyncProvider(null, 'idle')).toBe('none');
  });
  test('source null + whoopStatus error → none', () => {
    expect(pickSyncProvider(null, 'error')).toBe('none');
  });
  test('source null + whoopStatus loading → none', () => {
    expect(pickSyncProvider(null, 'loading')).toBe('none');
  });
  test('source undefined → none', () => {
    expect(pickSyncProvider(undefined, undefined)).toBe('none');
  });
  // health gana sobre whoopStatus connected (un usuario HC con tokens Whoop viejos vivos)
  test('source health_connect + whoopStatus connected → health (gana el source elegido)', () => {
    expect(pickSyncProvider('health_connect', 'connected')).toBe('health');
  });
});

describe('shouldMarkFirstSync — A3: solo el provider activo que leyó marca firstSyncDone', () => {
  // El caso real del bug: syncFromWhoop corrió, source ya era health_connect → NO debe marcar.
  test('sync whoop con source health_connect → false (provider equivocado)', () => {
    expect(shouldMarkFirstSync('health_connect', 'whoop', true)).toBe(false);
  });
  test('sync whoop con source whoop y leyó → true', () => {
    expect(shouldMarkFirstSync('whoop', 'whoop', true)).toBe(true);
  });
  test('sync whoop con source whoop pero NO leyó (abortó por token) → false', () => {
    expect(shouldMarkFirstSync('whoop', 'whoop', false)).toBe(false);
  });
  test('sync health con source health_connect y leyó → true', () => {
    expect(shouldMarkFirstSync('health_connect', 'health', true)).toBe(true);
  });
  test('sync health con source apple y leyó → true', () => {
    expect(shouldMarkFirstSync('apple', 'health', true)).toBe(true);
  });
  test('sync health con source null (skip por mutex / no leyó) → false', () => {
    expect(shouldMarkFirstSync(null, 'health', false)).toBe(false);
  });
  test('sync health con source health_connect pero NO leyó (init/permiso/marca) → false', () => {
    expect(shouldMarkFirstSync('health_connect', 'health', false)).toBe(false);
  });
  test('sync health con source whoop → false (provider equivocado)', () => {
    expect(shouldMarkFirstSync('whoop', 'health', true)).toBe(false);
  });
});

import { pickSuggestedBrand } from '../domain/wearable/pickSyncProvider';

describe('pickSuggestedBrand — punto 6: sugerir otra marca habilitada que SÍ escribió', () => {
  // Mapas reales (subset) para los tests.
  const PKG: Record<string, string> = {
    Garmin: 'com.garmin.android.apps.connectmobile',
    Samsung: 'com.samsung.android.shealth',
    Fitbit: 'com.fitbit.FitbitMobile',
    Oura: 'com.oura.android',
  };
  const ENABLED = { Garmin: true, Samsung: true, Fitbit: false, Oura: false } as Record<string, boolean>;
  const ORDER = ['Garmin', 'Samsung', 'Fitbit', 'Oura', 'Polar'];

  test('elegí Garmin, escribió Samsung (habilitada) → sugiere Samsung', () => {
    const origins = { 'com.samsung.android.shealth': 1 };
    expect(pickSuggestedBrand(origins, 'Garmin', PKG, ENABLED, ORDER)).toBe('Samsung');
  });

  test('elegí Samsung, escribió Garmin (habilitada) → sugiere Garmin', () => {
    const origins = { 'com.garmin.android.apps.connectmobile': 1 };
    expect(pickSuggestedBrand(origins, 'Samsung', PKG, ENABLED, ORDER)).toBe('Garmin');
  });

  test('dos marcas habilitadas (Garmin + Samsung) → desempate por orden fijo = Garmin', () => {
    const origins = { 'com.samsung.android.shealth': 1, 'com.garmin.android.apps.connectmobile': 1 };
    expect(pickSuggestedBrand(origins, 'Fitbit', PKG, ENABLED, ORDER)).toBe('Garmin');
  });

  test('la detectada está DESHABILITADA (Fitbit) → null (sin sugerencia)', () => {
    const origins = { 'com.fitbit.FitbitMobile': 1 };
    expect(pickSuggestedBrand(origins, 'Garmin', PKG, ENABLED, ORDER)).toBeNull();
  });

  test('la detectada es DESCONOCIDA (Huawei, no mapeada) → null', () => {
    const origins = { 'com.huawei.health': 1 };
    expect(pickSuggestedBrand(origins, 'Garmin', PKG, ENABLED, ORDER)).toBeNull();
  });

  test('solo escribió la marca ELEGIDA → null (nada que sugerir)', () => {
    const origins = { 'com.garmin.android.apps.connectmobile': 1 };
    expect(pickSuggestedBrand(origins, 'Garmin', PKG, ENABLED, ORDER)).toBeNull();
  });

  test('dataOrigins vacío → null', () => {
    expect(pickSuggestedBrand({}, 'Garmin', PKG, ENABLED, ORDER)).toBeNull();
  });

  test('dataOrigins null → null', () => {
    expect(pickSuggestedBrand(null, 'Garmin', PKG, ENABLED, ORDER)).toBeNull();
  });

  test('una habilitada (Samsung) + una deshabilitada (Fitbit) → sugiere la habilitada', () => {
    const origins = { 'com.samsung.android.shealth': 1, 'com.fitbit.FitbitMobile': 1 };
    expect(pickSuggestedBrand(origins, 'Garmin', PKG, ENABLED, ORDER)).toBe('Samsung');
  });
});
