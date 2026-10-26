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
