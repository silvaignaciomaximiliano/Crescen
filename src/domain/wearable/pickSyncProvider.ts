/**
 * pickSyncProvider — decisión PURA de qué sync correr en foreground / auto-refresh / reintentos,
 * dado el source activo y el estado de Whoop. Extraído de useWearableMetrics.runActiveSync (A1)
 * para poder testearlo sin render.
 *
 * REGLA (A1): el ternario viejo `source==='apple'||'health_connect' ? HC : Whoop` caía en Whoop
 * cuando source era null (cuenta nueva en onboarding, antes de que onAllow setee el source) →
 * corría el provider equivocado y bloqueaba el sync real por el mutex compartido.
 *   - apple / health_connect        → 'health' (syncFromHealthPlatform)
 *   - whoop, o whoopStatus==='connected' (aunque source aún no sea 'whoop') → 'whoop'
 *   - resto (source null sin Whoop) → 'none' (NO-OP; se espera a que source resuelva)
 */
export type SyncProviderChoice = 'health' | 'whoop' | 'none';

export function pickSyncProvider(
  source: 'whoop' | 'apple' | 'health_connect' | null | undefined,
  whoopStatus: string | null | undefined,
): SyncProviderChoice {
  if (source === 'apple' || source === 'health_connect') return 'health';
  if (source === 'whoop' || whoopStatus === 'connected') return 'whoop';
  return 'none';
}

/**
 * shouldMarkFirstSync — decisión PURA de si un sync que terminó debe marcar firstSyncDone (A3).
 * Solo cuenta si el sync fue del PROVIDER ACTIVO y EFECTIVAMENTE LEYÓ (didRead). Un sync del
 * provider equivocado (p.ej. Whoop con source null) o abortado antes de leer NO cuenta — si no,
 * un 'no_data' falso aparece por un sync que nunca tocó el provider real.
 *
 * @param activeSource   el source activo al terminar el sync (sourceRef.current)
 * @param syncProvider   qué provider corrió este sync ('whoop' | 'health')
 * @param didRead        si el sync llegó a leer datos (no abortó por token/init/permiso/marca)
 */
export function shouldMarkFirstSync(
  activeSource: 'whoop' | 'apple' | 'health_connect' | null | undefined,
  syncProvider: 'whoop' | 'health',
  didRead: boolean,
): boolean {
  if (!didRead) return false;
  if (syncProvider === 'whoop') return activeSource === 'whoop';
  // 'health' cubre apple y health_connect
  return activeSource === 'apple' || activeSource === 'health_connect';
}
