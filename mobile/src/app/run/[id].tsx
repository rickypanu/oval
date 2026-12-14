import { useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { PaceChart, RunMap, SplitBars } from '../../components/RunCharts';
import CoachCard from '../../components/CoachCard';
import VerificationBadge from '../../components/VerificationBadge';
import { api } from '../../lib/api';
import { fmtDuration, fmtKm, fmtPace } from '../../lib/format';
import { useAuth, useLive } from '../../lib/store';
import type { Run, RunSplits } from '../../lib/types';

export default function RunDetails() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const { ground, setGround } = useLive();
  const me = useAuth((s) => s.user);
  const [run, setRun] = useState<Run | null>(null);
  const [splits, setSplits] = useState<RunSplits | null>(null);
  const [splitM, setSplitM] = useState<number | undefined>(undefined);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!id) return;
    api.run(id).then(setRun).catch((e) => setError(e.message));
    if (!ground) api.ground().then(setGround).catch(() => {});
  }, [id, ground, setGround]);

  useEffect(() => {
    if (!id) return;
    api.splits(id, splitM).then(setSplits).catch((e) => setError(e.message));
  }, [id, splitM]);

  if (error) return <Text style={[styles.muted, { padding: 20 }]}>{error}</Text>;
  if (!run || !splits) return <ActivityIndicator style={{ marginTop: 40 }} />;

  const laps = run.laps ?? [];
  const bestLap = laps.length ? Math.min(...laps.map((l) => l.time_s)) : null;
  const usedTracks = ground?.tracks.filter((t) => laps.some((l) => l.track_id === t.id) || !laps.length) ?? [];

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <Text style={styles.date}>{new Date(run.started_at).toLocaleString()}</Text>
      <View style={styles.row}>
        <Stat label="Distance" value={fmtKm(run.distance_m)} />
        <Stat label="Time" value={fmtDuration(run.duration_s)} />
        <Stat label="Avg pace" value={fmtPace(run.avg_pace_s_per_km)} />
      </View>
      <View style={styles.row}>
        <Stat label="Laps" value={String(laps.length)} />
        <Stat label="Best 400 m" value={fmtDuration(run.best_400m_s)} />
        <Stat label="Best 1 km" value={fmtDuration(run.best_1k_s)} />
      </View>
      {run.verification ? (
        <VerificationBadge v={run.verification} reviewed={run.review?.decision} />
      ) : !!run.flags?.length && <Text style={styles.warn}>Not counted on leaderboards: {run.flags.join(', ')}</Text>}

      {run.status === 'done' && <CoachCard runId={run.id} mine={run.user_id === me?.id} />}

      {ground && splits.path.length > 1 && (
        <Section title="Your route">
          <RunMap tracks={usedTracks.length ? usedTracks : ground.tracks} path={splits.path} />
        </Section>
      )}

      {laps.length > 0 && (
        <Section title="Lap times">
          <SplitBars items={laps} label={(n) => `L${n}`} />
          {laps.map((l) => (
            <View key={l.n} style={styles.lapRow}>
              <Text style={styles.lapN}>Lap {l.n}</Text>
              <Text style={styles.muted}>{l.track_id === 'track400' ? '400 m track' : 'Outer track'}</Text>
              <Text style={[styles.lapT, l.time_s === bestLap && { color: '#2f855a' }]}>{fmtDuration(l.time_s)}</Text>
            </View>
          ))}
        </Section>
      )}

      <Section title="Splits">
        <View style={styles.chips}>
          {[200, 400, 1000].map((m) => (
            <Pressable key={m} onPress={() => setSplitM(m)} style={[styles.chip, splits.split_m === m && styles.chipOn]}>
              <Text style={[styles.chipText, splits.split_m === m && styles.chipTextOn]}>{m < 1000 ? `${m} m` : '1 km'}</Text>
            </Pressable>
          ))}
        </View>
        <SplitBars items={splits.splits} label={(n) => `${(n * splits.split_m) / 1000}`} />
        {splits.splits.map((s) => (
          <View key={s.n} style={styles.lapRow}>
            <Text style={styles.lapN}>{fmtKm(s.distance_m)}{s.partial ? ' (part)' : ''}</Text>
            <Text style={styles.muted}>{fmtPace(s.pace_s_per_km)}</Text>
            <Text style={styles.lapT}>{fmtDuration(s.time_s)}</Text>
          </View>
        ))}
      </Section>

      <Section title="Pace">
        <PaceChart points={splits.pace} />
      </Section>
    </ScrollView>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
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
  date: { color: '#718096' },
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  stat: { flex: 1, backgroundColor: '#fff', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#e2e8f0' },
  statLabel: { color: '#718096', fontSize: 12 },
  statValue: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginTop: 2 },
  warn: { color: '#b7791f', marginTop: 10 },
  section: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginTop: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  h2: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginBottom: 10 },
  lapRow: { flexDirection: 'row', alignItems: 'center', paddingVertical: 6, borderTopWidth: 1, borderTopColor: '#f1f5f9' },
  lapN: { width: 90, fontWeight: '600', color: '#2d3748' },
  lapT: { marginLeft: 'auto', fontWeight: '700', color: '#1d3557' },
  muted: { color: '#718096' },
  chips: { flexDirection: 'row', gap: 6, marginBottom: 8 },
  chip: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14, backgroundColor: '#edf2f7' },
  chipOn: { backgroundColor: '#1d3557' },
  chipText: { color: '#1d3557' },
  chipTextOn: { color: '#fff' },
});
