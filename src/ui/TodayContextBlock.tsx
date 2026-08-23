import React from 'react';
import { View, Text, StyleSheet } from 'react-native';
import Svg, { Rect } from 'react-native-svg';
import { colors, radius } from '../theme';
import { HealthSource } from '../hooks/useHealthKit';

// ─── Types ───────────────────────────────────────────────────────────────────
interface Props {
  source: HealthSource;
  whoopMetrics: { recovery: number | null; sleep: number | null; strain: number | null };
  appleSleep?: {
    todayMinutes: number | null;
    last7: (number | null)[];
    avgMinutes: number | null;
  };
  healthConnectSleep?: {
    todayMinutes: number | null;
    last7: (number | null)[];
    avgMinutes: number | null;
  };
}

// ─── Helpers ─────────────────────────────────────────────────────────────────
function formatDuration(minutes: number): { hours: string; mins: string } {
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return { hours: `${h}h`, mins: m > 0 ? ` ${String(m).padStart(2, '0')}` : '' };
}

function formatDurationShort(minutes: number | null): string {
  if (minutes === null || minutes === 0) return '—';
  const h = Math.floor(minutes / 60);
  const m = minutes % 60;
  return m > 0 ? `${h}h ${String(m).padStart(2, '0')}` : `${h}h`;
}

// ─── Sparkline (7 bars) ──────────────────────────────────────────────────────
const INDIGO = '#6B72A6';
const INDIGO_DIM = 'rgba(107,114,166,0.35)';
const BAR_WIDTH = 14;
const BAR_GAP = 6;
const SPARK_HEIGHT = 48;

function SleepSparkline({ data }: { data: (number | null)[] }) {
  const maxVal = Math.max(...data.map(d => d ?? 0), 1);
  const totalWidth = data.length * BAR_WIDTH + (data.length - 1) * BAR_GAP;

  return (
    <Svg width={totalWidth} height={SPARK_HEIGHT} viewBox={`0 0 ${totalWidth} ${SPARK_HEIGHT}`}>
      {data.map((val, i) => {
        const h = val ? (val / maxVal) * (SPARK_HEIGHT - 4) : 4;
        const x = i * (BAR_WIDTH + BAR_GAP);
        const y = SPARK_HEIGHT - h;
        const isToday = i === data.length - 1;
        return (
          <Rect
            key={i}
            x={x}
            y={y}
            width={BAR_WIDTH}
            height={h}
            rx={4}
            fill={isToday ? INDIGO : INDIGO_DIM}
          />
        );
      })}
    </Svg>
  );
}

// ─── Apple Sleep Card ────────────────────────────────────────────────────────
function AppleSleepCard({ todayMinutes, last7, avgMinutes }: {
  todayMinutes: number | null;
  last7: (number | null)[];
  avgMinutes: number | null;
}) {
  const hasData = todayMinutes !== null && todayMinutes > 0;
  const dur = hasData ? formatDuration(todayMinutes) : null;

  return (
    <View style={st.card}>
      <Text style={st.label}>SUEÑO · APPLE SALUD</Text>

      {hasData && dur ? (
        <>
          <View style={st.durationRow}>
            <Text style={st.durationNum}>{dur.hours}{dur.mins}</Text>
            <Text style={st.durationSuffix}>dormido</Text>
          </View>
          <View style={st.sparkWrap}>
            <SleepSparkline data={last7} />
          </View>
          <Text style={st.footer}>
            ÚLTIMAS 7 NOCHES · media {formatDurationShort(avgMinutes)}
          </Text>
        </>
      ) : (
        <View style={st.emptyWrap}>
          <Text style={st.emptyText}>sin datos aún</Text>
        </View>
      )}
    </View>
  );
}

// ─── Whoop Strip (extracted from HoyScreen) ──────────────────────────────────
function WhoopStrip({ metrics }: { metrics: { recovery: number | null; sleep: number | null; strain: number | null } }) {
  return (
    <View style={st.card}>
      <Text style={st.label}>WHOOP · HOY</Text>
      <View style={st.stripRow}>
        <View style={st.stripCol}>
          <Text style={[st.stripNum, metrics.recovery != null ? (metrics.recovery < 34 ? st.cAlert : metrics.recovery < 67 ? st.cMuted : st.cOk) : st.cMuted]}>
            {metrics.recovery != null && metrics.recovery > 0 ? `${metrics.recovery}%` : '—'}
          </Text>
          <Text style={st.stripLabel}>RECOVERY</Text>
        </View>
        <View style={[st.stripCol, st.stripBorder]}>
          <Text style={[st.stripNum, st.cMuted]}>
            {metrics.sleep != null && metrics.sleep > 0 ? `${metrics.sleep}%` : '—'}
          </Text>
          <Text style={st.stripLabel}>SUEÑO</Text>
        </View>
        <View style={st.stripCol}>
          <Text style={[st.stripNum, st.cMuted]}>
            {metrics.strain != null && metrics.strain > 0 ? `${metrics.strain}` : '—'}
          </Text>
          <Text style={st.stripLabel}>STRAIN</Text>
        </View>
      </View>
    </View>
  );
}

// ─── Health Connect Sleep Card ───────────────────────────────────────────────
function HealthConnectSleepCard({ todayMinutes, last7, avgMinutes }: {
  todayMinutes: number | null;
  last7: (number | null)[];
  avgMinutes: number | null;
}) {
  const hasData = todayMinutes !== null && todayMinutes > 0;
  const dur = hasData ? formatDuration(todayMinutes) : null;

  return (
    <View style={st.card}>
      <Text style={st.label}>SUEÑO · HEALTH CONNECT</Text>

      {hasData && dur ? (
        <>
          <View style={st.durationRow}>
            <Text style={st.durationNum}>{dur.hours}{dur.mins}</Text>
            <Text style={st.durationSuffix}>dormido</Text>
          </View>
          <View style={st.sparkWrap}>
            <SleepSparkline data={last7} />
          </View>
          <Text style={st.footer}>
            ÚLTIMAS 7 NOCHES · media {formatDurationShort(avgMinutes)}
          </Text>
        </>
      ) : (
        <View style={st.emptyWrap}>
          <Text style={st.emptyText}>sin datos aún</Text>
        </View>
      )}
    </View>
  );
}

// ─── Main Component ──────────────────────────────────────────────────────────
export function TodayContextBlock({ source, whoopMetrics, appleSleep, healthConnectSleep }: Props) {
  // No wearable connected → no context block
  if (source === null) return null;

  if (source === 'apple' && appleSleep) {
    return <AppleSleepCard todayMinutes={appleSleep.todayMinutes} last7={appleSleep.last7} avgMinutes={appleSleep.avgMinutes} />;
  }

  if (source === 'health_connect' && healthConnectSleep) {
    return <HealthConnectSleepCard todayMinutes={healthConnectSleep.todayMinutes} last7={healthConnectSleep.last7} avgMinutes={healthConnectSleep.avgMinutes} />;
  }

  if (source === 'whoop') {
    return <WhoopStrip metrics={whoopMetrics} />;
  }

  // Fallback (shouldn't happen): nothing
  return null;
}

// ─── Styles ──────────────────────────────────────────────────────────────────
const st = StyleSheet.create({
  card: { backgroundColor: colors.bgCard, borderWidth: 1, borderColor: colors.border, borderRadius: radius.card, padding: 13, paddingHorizontal: 16 },
  label: { fontSize: 10, letterSpacing: 0.8, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', marginBottom: 11 },

  // Apple Sleep
  durationRow: { flexDirection: 'row', alignItems: 'baseline', gap: 6, marginBottom: 14 },
  durationNum: { fontSize: 34, fontWeight: '700', fontFamily: 'JetBrains Mono', color: colors.textPrimary },
  durationSuffix: { fontSize: 14, color: colors.textMuted, fontFamily: 'Inter' },
  sparkWrap: { alignItems: 'center', marginBottom: 12 },
  footer: { fontSize: 10, letterSpacing: 0.6, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', textTransform: 'uppercase', textAlign: 'center' },
  emptyWrap: { paddingVertical: 20, alignItems: 'center' },
  emptyText: { fontSize: 13, color: colors.textMuted, fontFamily: 'Inter' },

  // Whoop Strip
  stripRow: { flexDirection: 'row' },
  stripCol: { flex: 1, alignItems: 'center' },
  stripBorder: { borderLeftWidth: 1, borderRightWidth: 1, borderColor: colors.border },
  stripNum: { fontSize: 16, fontFamily: 'JetBrains Mono', fontWeight: '700' },
  stripLabel: { fontSize: 9, color: colors.textFaint, fontFamily: 'JetBrains Mono', fontWeight: '700', letterSpacing: 0.5, marginTop: 3 },

  // Color helpers
  cOk: { color: colors.ok },
  cAlert: { color: colors.alert },
  cMuted: { color: colors.textMuted },
});
