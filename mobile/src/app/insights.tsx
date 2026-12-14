import { useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, type LayoutChangeEvent, ScrollView, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, Line, Path, Text as SvgText } from 'react-native-svg';

import { api } from '../lib/api';
import { fmtDuration, fmtKm } from '../lib/format';
import type { Insights } from '../lib/types';

const NAMES: Record<number, string> = { 400: '400 m', 800: '800 m', 1600: '1 mile', 3000: '3 km', 5000: '5 km', 10000: '10 km', 21097: 'Half marathon' };
const TREND: Record<string, string> = {
  improving: 'Improving',
  declining: 'Dropping',
  steady: 'Steady',
  not_enough_data: 'Run a few more weeks to see your trend',
};

export default function InsightsScreen() {
  const [data, setData] = useState<Insights | null>(null);
  const [error, setError] = useState<string | null>(null);

  useFocusEffect(useCallback(() => {
    api.insights().then(setData).catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, []));

  if (error) return <Text style={[styles.muted, { padding: 20 }]}>{error}</Text>;
  if (!data) return <ActivityIndicator style={{ marginTop: 40 }} />;

  const { prediction, fitness, totals, form } = data;
  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <View style={styles.row}>
        <Stat label="This week" value={fmtKm(totals.week_m)} />
        <Stat label="30 days" value={fmtKm(totals.month_m)} />
        <Stat label="Runs (30 d)" value={String(totals.runs_month)} />
      </View>

      <Section title="Race predictions">
        {prediction.predictions.length === 0 ? (
          <Text style={styles.muted}>Run at least one full 400 m lap to get predictions.</Text>
        ) : (
          <>
            <Text style={styles.muted}>
              {prediction.method === 'personal'
                ? `Built from your own best efforts. Your fatigue factor is ${prediction.exponent} (average runner 1.06; higher = you slow down more over distance).`
                : 'Based on one distance so far, using the standard Riegel formula. Run another distance to personalise it.'}
            </Text>
            {prediction.predictions.map((p) => (
              <View key={p.distance_m} style={styles.predRow}>
                <Text style={styles.predName}>{NAMES[p.distance_m] ?? fmtKm(p.distance_m)}</Text>
                <View style={{ flex: 1 }}>
                  <Text style={styles.predTime}>{fmtDuration(p.time_s)}</Text>
                  <Text style={styles.small}>{fmtDuration(p.low_s)} to {fmtDuration(p.high_s)} · {fmtDuration(p.pace_s_per_km)} /km</Text>
                </View>
                <Text style={[styles.conf, styles[`conf_${p.confidence}`]]}>{p.confidence}</Text>
              </View>
            ))}
          </>
        )}
      </Section>

      <Section title="Fitness (VDOT)">
        <Text style={styles.big}>{fitness.current_vdot ?? '--'}</Text>
        <Text style={styles.muted}>
          {TREND[fitness.trend.direction]}
          {fitness.trend.per_month != null && fitness.trend.direction !== 'not_enough_data'
            ? ` (${fitness.trend.per_month > 0 ? '+' : ''}${fitness.trend.per_month} per month)` : ''}
        </Text>
        <Text style={styles.small}>
          VDOT estimates your aerobic fitness from runs of 1 km or more (Jack Daniels' formula). Higher is fitter.
        </Text>
        {fitness.weekly.length >= 2 && <Trend points={fitness.weekly} />}
      </Section>

      <Section title="Exercise form (camera)">
        {form.length === 0 ? (
          <Text style={styles.muted}>Count reps with the camera to see your form scores here.</Text>
        ) : (
          form.map((f) => (
            <View key={f.type} style={styles.predRow}>
              <Text style={styles.predName}>{f.type.replace(/_/g, ' ')}</Text>
              <Text style={[styles.small, { flex: 1 }]}>{f.reps} reps · {f.sessions} sessions</Text>
              <Text style={[styles.predTime, { color: f.avg_form >= 85 ? '#2f855a' : f.avg_form >= 70 ? '#b7791f' : '#c53030' }]}>{f.avg_form}</Text>
            </View>
          ))
        )}
      </Section>
    </ScrollView>
  );
}

function Trend({ points }: { points: { weeks_ago: number; vdot: number }[] }) {
  const [w, setW] = useState(300);
  const H = 120, pad = 24;
  const xs = points.map((p) => -p.weeks_ago), ys = points.map((p) => p.vdot);
  const minX = Math.min(...xs), maxX = Math.max(...xs) || minX + 1;
  const lo = Math.min(...ys) - 1, hi = Math.max(...ys) + 1;
  const X = (x: number) => pad + ((w - 2 * pad) * (x - minX)) / (maxX - minX || 1);
  const Y = (y: number) => 8 + ((H - 28) * (hi - y)) / (hi - lo);
  const d = points.map((p, i) => `${i ? 'L' : 'M'}${X(-p.weeks_ago)},${Y(p.vdot)}`).join(' ');
  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={{ marginTop: 10 }}>
      <Svg width={w} height={H}>
        <Line x1={pad} x2={w - pad} y1={H - 20} y2={H - 20} stroke="#e2e8f0" />
        <Path d={d} stroke="#1d3557" strokeWidth={2} fill="none" />
        {points.map((p) => <Circle key={p.weeks_ago} cx={X(-p.weeks_ago)} cy={Y(p.vdot)} r={3.5} fill="#E4572E" />)}
        <SvgText x={pad} y={H - 5} fontSize={10} fill="#a0aec0">{`${-minX} wk ago`}</SvgText>
        <SvgText x={w - pad} y={H - 5} fontSize={10} fill="#a0aec0" textAnchor="end">this week</SvgText>
      </Svg>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.small}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.h2}>{title}</Text>
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 40 },
  row: { flexDirection: 'row', gap: 8 },
  stat: { flex: 1, backgroundColor: '#fff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  statValue: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginTop: 2 },
  section: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginTop: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  h2: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginBottom: 8 },
  muted: { color: '#4a5568', lineHeight: 20 },
  small: { color: '#718096', fontSize: 12, marginTop: 2 },
  big: { fontSize: 40, fontWeight: '800', color: '#1d3557' },
  predRow: { flexDirection: 'row', alignItems: 'center', gap: 10, paddingVertical: 8, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  predName: { width: 96, fontWeight: '600', color: '#2d3748', textTransform: 'capitalize' },
  predTime: { fontSize: 17, fontWeight: '700', color: '#1d3557' },
  conf: { fontSize: 11, fontWeight: '700', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 10, overflow: 'hidden' },
  conf_high: { backgroundColor: '#e6f6ec', color: '#22543d' },
  conf_medium: { backgroundColor: '#fefcbf', color: '#744210' },
  conf_low: { backgroundColor: '#edf2f7', color: '#4a5568' },
});
