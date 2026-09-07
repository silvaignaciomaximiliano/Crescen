/**
 * dataExport — builds a user-readable JSON export of all of a user's own data.
 *
 * Design (agreed):
 * - Collection is CLIENT-SIDE. RLS (auth.uid() = user_id on every table) is what
 *   guarantees isolation — Postgres enforces it, not an `if` in our code. Every
 *   query is a plain authenticated SELECT that can only return the caller's rows.
 * - Column allow-lists are EXPLICIT (never select('*')). A new sensitive column
 *   won't leak by accident — it has to be added here by hand.
 * - EXCLUDED everywhere: encrypted columns (*_enc), credentials (whoop_client_id,
 *   API keys), external payment IDs (apple_original_transaction_id,
 *   mp_preapproval_id), and internal instrumentation payloads (raw_payload,
 *   *_source diagnostic fields).
 * - A MANIFEST is prepended so the file is understandable: export date, app
 *   version/build, and a one-line description of each section.
 *
 * Delivery is platform-specific and lives in dataExportShare.ts.
 */
import Constants from 'expo-constants';
import { Platform } from 'react-native';
import { supabase } from './supabaseClient';

export interface ExportResult {
  json: string;
  filename: string;
  /** Sections that failed to load (network/RLS). Empty on full success. */
  failedSections: string[];
}

/** Human-readable description of each section, embedded in the manifest. */
const SECTION_DESCRIPTIONS: Record<string, string> = {
  profile: 'Tu perfil: nombre, datos personales y objetivos nutricionales configurados.',
  food_logs: 'Todas las comidas que registraste, con sus calorías y macronutrientes.',
  food_favorites: 'Tus combos guardados como favoritos.',
  user_foods: 'Alimentos que creaste tú (estimados por IA o desde etiqueta).',
  body_composition: 'Tus mediciones de composición corporal (peso, grasa, músculo, agua).',
  daily_energy_summaries: 'Tu resumen diario de energía: gasto, consumo y objetivo de cada día.',
  wearable_daily_metrics: 'Métricas diarias de tu wearable (calorías, sueño, recuperación, esfuerzo).',
  wearable_connections: 'Estado de tus conexiones con wearables (sin credenciales).',
  subscription: 'Tu suscripción: plan, estado y fechas (sin identificadores de pago).',
  payments: 'Tu historial de pagos (monto, moneda, estado y fecha).',
  app_events: 'Eventos de uso de la app registrados por nuestro analytics propio.',
  feedback: 'Los mensajes de feedback que nos enviaste.',
};

async function selectOwn<T = any>(
  table: string,
  columns: string,
  userId: string,
  userColumn: 'user_id' | 'id' = 'user_id',
  order?: { column: string; ascending: boolean },
): Promise<{ rows: T[]; failed: boolean }> {
  try {
    let q = supabase.from(table).select(columns).eq(userColumn, userId);
    if (order) q = q.order(order.column, { ascending: order.ascending });
    const { data, error } = await q;
    if (error) return { rows: [], failed: true };
    return { rows: (data as T[]) ?? [], failed: false };
  } catch {
    return { rows: [], failed: true };
  }
}

/** App version + build, matching the ConfigScreen version display logic. */
function appVersion(): { version: string; build: string | number } {
  const version = Constants.expoConfig?.version ?? '?';
  const build =
    Platform.OS === 'ios'
      ? Constants.expoConfig?.ios?.buildNumber ?? '?'
      : Platform.OS === 'android'
        ? Constants.expoConfig?.android?.versionCode ?? '?'
        : 'web';
  return { version, build };
}

/**
 * Collect all exportable user data into a single JSON string with a manifest.
 * Never throws — section failures are collected into failedSections so the
 * export still produces a file with whatever loaded successfully.
 */
export async function buildUserDataExport(userId: string, userEmail: string | null): Promise<ExportResult> {
  const failed: string[] = [];
  const track = <T,>(name: string, r: { rows: T[]; failed: boolean }): T[] => { if (r.failed) failed.push(name); return r.rows; };

  // profiles: id-keyed, explicit non-credential columns only.
  const profileRes = await selectOwn(
    'profiles',
    'name, weight, height, age, goal, prot_goal, carb_goal, prot_range_min, prot_range_max, carb_range_min, carb_range_max, prot_month_threshold, carb_month_threshold, goals_customized, balance_min, balance_max, wearable_model, wearable_data_origin, active_provider, is_nutri, specialties, onboarding_completed, created_at',
    userId,
    'id',
  );
  const profileRow = track('profile', profileRes)[0] ?? null;

  const foodLogs = track('food_logs', await selectOwn(
    'food_logs',
    'date, name, kcal, prot, carb, fat, gr, servings, unit, sub_items, created_at',
    userId, 'user_id', { column: 'date', ascending: true },
  ));

  const foodFavorites = track('food_favorites', await selectOwn(
    'food_favorites', 'name, items, created_at', userId, 'user_id',
    { column: 'created_at', ascending: true },
  ));

  const userFoods = track('user_foods', await selectOwn(
    'user_foods',
    'tipo, subtipo, preparacion, marca, unidad, porcion_default_g, kcal100, prot100, carb100, fat100, origen, created_at',
    userId, 'user_id', { column: 'created_at', ascending: true },
  ));

  const bodyComposition = track('body_composition', await selectOwn(
    'body_composition',
    'date, weight, fat_pct, muscle_kg, skeletal_kg, water_pct, protein_kg',
    userId, 'user_id', { column: 'date', ascending: true },
  ));

  const summaries = track('daily_energy_summaries', await selectOwn(
    'daily_energy_summaries',
    'derived_date, provider, kcal_burned, kcal_ingested, goal, balance_min, balance_max, is_closed, closed_at',
    userId, 'user_id', { column: 'derived_date', ascending: true },
  ));

  // wearable_daily_metrics: values only. raw_payload and *_source are internal.
  const wearableMetrics = track('wearable_daily_metrics', await selectOwn(
    'wearable_daily_metrics',
    'metric_date, provider, calories_burned, calories_available, sleep_value, sleep_available, recovery_value, recovery_available, strain_value, strain_available',
    userId, 'user_id', { column: 'metric_date', ascending: true },
  ));

  // connections: status/timestamps only. tokens_enc/client_id/scopes/metadata excluded.
  const connections = track('wearable_connections', await selectOwn(
    'user_wearable_connections',
    'provider, status, connected_at, last_sync_at',
    userId, 'user_id',
  ));

  // subscription: same safe subset useSubscription reads. External IDs excluded.
  const subscription = track('subscription', await selectOwn(
    'subscriptions',
    'plan, status, expires_at, started_at, next_billing_at, last_payment_at, payment_method, payment_channel, amount, source',
    userId, 'user_id',
  ))[0] ?? null;

  const payments = track('payments', await selectOwn(
    'payments', 'amount, currency, status, payment_method, paid_at', userId, 'user_id',
    { column: 'paid_at', ascending: true },
  ));

  // app_events: analytics ON the user (right of access covers this). Internal
  // instrumentation ids are not selected — only the event, screen, metadata, date.
  const appEvents = track('app_events', await selectOwn(
    'app_events', 'event, screen, metadata, created_at', userId, 'user_id',
    { column: 'created_at', ascending: true },
  ));

  // feedback: the user wrote it. If RLS has no SELECT policy for the client this
  // returns empty (fail-safe, never a leak) and lands in failedSections.
  const feedback = track('feedback', await selectOwn(
    'feedback', 'message, category, created_at', userId, 'user_id',
    { column: 'created_at', ascending: true },
  ));

  const { version, build } = appVersion();
  const now = new Date();

  const sections: Record<string, unknown> = {
    profile: profileRow,
    food_logs: foodLogs,
    food_favorites: foodFavorites,
    user_foods: userFoods,
    body_composition: bodyComposition,
    daily_energy_summaries: summaries,
    wearable_daily_metrics: wearableMetrics,
    wearable_connections: connections,
    subscription,
    payments,
    app_events: appEvents,
    feedback,
  };

  // Manifest lists only the sections that actually loaded, with a description
  // and the count, so the person understands what the file contains.
  const manifestSections: Record<string, { descripcion: string; registros: number | 'objeto único' }> = {};
  for (const [key, value] of Object.entries(sections)) {
    if (failed.includes(key)) continue;
    manifestSections[key] = {
      descripcion: SECTION_DESCRIPTIONS[key] ?? key,
      registros: Array.isArray(value) ? value.length : value ? 'objeto único' : 0,
    };
  }

  const doc = {
    manifiesto: {
      producto: 'Crescen',
      descripcion: 'Exportación de tus datos personales almacenados en Crescen.',
      exportado_el: now.toISOString(),
      version_app: version,
      build_app: build,
      plataforma: Platform.OS,
      usuario: { id: userId, email: userEmail ?? null },
      nota: 'No se incluyen credenciales, tokens cifrados ni identificadores externos de pago.',
      secciones: manifestSections,
      secciones_no_disponibles: failed.length > 0 ? failed : undefined,
    },
    datos: sections,
  };

  const json = JSON.stringify(doc, null, 2);
  const dateStr = now.toISOString().split('T')[0];
  return { json, filename: `crescen-datos-${dateStr}.json`, failedSections: failed };
}
