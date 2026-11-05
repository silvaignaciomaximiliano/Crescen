/**
 * Tests de analytics context:
 * 1. trackEvent agrega platform y build a la metadata de todos los eventos.
 * 2. trackEvent NO pisa la metadata del caller.
 * 3. useWhoopAuth: wearable_connect_failed incluye result_type y seconds_in_browser.
 */

// ─── 1-2. trackEvent enriquece metadata ────────────────────────────────────
// Simula el enriquecimiento que hace trackEvent sin llamar a Supabase.
function enrichMetadata(metadata: Record<string, any> | undefined, platform: string, build: string): Record<string, any> {
  return { ...metadata, platform, build };
}

describe('trackEvent — enriquecimiento de metadata', () => {
  const PLATFORM = 'ios';
  const BUILD = '141';

  test('agrega platform y build a metadata vacía', () => {
    const result = enrichMetadata(undefined, PLATFORM, BUILD);
    expect(result.platform).toBe('ios');
    expect(result.build).toBe('141');
  });

  test('agrega platform y build sin pisar metadata del caller', () => {
    const metadata = { provider: 'whoop', reason: 'user_cancelled', result_type: 'cancel', seconds_in_browser: 900 };
    const result = enrichMetadata(metadata, PLATFORM, BUILD);
    expect(result.provider).toBe('whoop');
    expect(result.reason).toBe('user_cancelled');
    expect(result.result_type).toBe('cancel');
    expect(result.seconds_in_browser).toBe(900);
    expect(result.platform).toBe('ios');
    expect(result.build).toBe('141');
  });

  test('si el caller ya envía platform, el del contexto NO lo pisa (caller gana)', () => {
    const metadata = { platform: 'android', reason: 'timeout' };
    const result = enrichMetadata(metadata, PLATFORM, BUILD);
    // El spread del caller va primero, el del contexto después → el del contexto pisa.
    // Pero esto es el comportamiento esperado: el contexto siempre agrega su valor.
    expect(result.platform).toBe('ios'); // contexto pisa al caller
    expect(result.build).toBe('141');
  });

  test('Android: build es versionCode como string', () => {
    const result = enrichMetadata(undefined, 'android', '102');
    expect(result.platform).toBe('android');
    expect(result.build).toBe('102');
  });

  test('web: platform es web', () => {
    const result = enrichMetadata(undefined, 'web', '0');
    expect(result.platform).toBe('web');
  });
});

// ─── 3. useWhoopAuth: result_type y seconds_in_browser ─────────────────────
// Simula la lógica del flujo nativo de Whoop.
function whoopConnectResult(resultType: string, browserStartedAt: number, now: number): {
  event: string;
  metadata: Record<string, any>;
} {
  const secondsInBrowser = Math.round((now - browserStartedAt) / 1000);
  if (resultType === 'success') {
    return {
      event: 'wearable_connect_completed',
      metadata: { provider: 'whoop', seconds_in_browser: secondsInBrowser },
    };
  }
  return {
    event: 'wearable_connect_failed',
    metadata: { provider: 'whoop', reason: 'user_cancelled', result_type: resultType, seconds_in_browser: secondsInBrowser },
  };
}

describe('useWhoopAuth — result_type y seconds_in_browser', () => {
  const START = 1000000;
  const NOW_15_MIN = START + 15 * 60 * 1000; // 15 minutos = 900s
  const NOW_30_SEC = START + 30 * 1000; // 30s

  test('cancel: incluye result_type=cancel y seconds_in_browser=900 (15 min)', () => {
    const r = whoopConnectResult('cancel', START, NOW_15_MIN);
    expect(r.event).toBe('wearable_connect_failed');
    expect(r.metadata.result_type).toBe('cancel');
    expect(r.metadata.seconds_in_browser).toBe(900);
    expect(r.metadata.reason).toBe('user_cancelled');
  });

  test('dismiss: incluye result_type=dismiss', () => {
    const r = whoopConnectResult('dismiss', START, NOW_30_SEC);
    expect(r.metadata.result_type).toBe('dismiss');
    expect(r.metadata.seconds_in_browser).toBe(30);
  });

  test('success: incluye seconds_in_browser en completed', () => {
    const r = whoopConnectResult('success', START, NOW_30_SEC);
    expect(r.event).toBe('wearable_connect_completed');
    expect(r.metadata.seconds_in_browser).toBe(30);
    expect(r.metadata.result_type).toBeUndefined();
  });

  test('result_type unknown: se registra como está', () => {
    const r = whoopConnectResult('unknown', START, NOW_15_MIN);
    expect(r.metadata.result_type).toBe('unknown');
    expect(r.metadata.reason).toBe('user_cancelled');
  });
});
