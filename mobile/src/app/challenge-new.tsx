import { router } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import Chips from '../components/social/Chips';
import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';
import { getGround } from '../lib/groundCache';
import type { Challenge, Track } from '../lib/types';

const KINDS: { kind: Challenge['kind']; label: string; hint: string }[] = [
  { kind: 'most_laps', label: 'Most laps', hint: 'Who runs the most laps' },
  { kind: 'fastest_lap', label: 'Fastest lap', hint: 'Best single lap time' },
  { kind: 'first_to_distance', label: 'First to X km', hint: 'Race to a total distance' },
];
const LENGTHS = [
  { days: 1, label: '24 hours' },
  { days: 3, label: '3 days' },
  { days: 7, label: '1 week' },
  { days: 14, label: '2 weeks' },
  { days: 30, label: '1 month' },
];
const TARGETS = [5, 10, 21.1, 42.2, 50, 100];

export default function NewChallenge() {
  const [tracks, setTracks] = useState<Track[]>([]);
  const [kind, setKind] = useState<Challenge['kind']>('most_laps');
  const [track, setTrack] = useState('track400');
  const [days, setDays] = useState(7);
  const [startTomorrow, setStartTomorrow] = useState(false);
  const [target, setTarget] = useState(10);
  const [title, setTitle] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    getGround().then((g) => {
      setTracks(g.tracks);
      if (!g.tracks.some((t) => t.id === 'track400') && g.tracks[0]) setTrack(g.tracks[0].id);
    }).catch(() => {});
  }, []);

  const create = async () => {
    setBusy(true);
    setError(null);
    const start = new Date();
    if (startTomorrow) { start.setDate(start.getDate() + 1); start.setHours(5, 0, 0, 0); }
    const end = new Date(start.getTime() + days * 86400000);
    try {
      const c = await api.createChallenge({
        title: title.trim() || undefined, kind, track_id: track,
        starts_at: start.toISOString(), ends_at: end.toISOString(),
        target_km: kind === 'first_to_distance' ? target : undefined,
      });
      router.replace(`/challenge/${c.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create');
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Text style={styles.label}>Type</Text>
      {KINDS.map((k) => (
        <Pressable key={k.kind} onPress={() => setKind(k.kind)} style={[styles.option, kind === k.kind && styles.optionOn]}>
          <Text style={[styles.optTitle, kind === k.kind && { color: C.orange }]}>{k.label}</Text>
          <Text style={ui.muted}>{k.hint}</Text>
        </Pressable>
      ))}

      {kind === 'first_to_distance' && (
        <>
          <Text style={styles.label}>Target</Text>
          <Chips items={TARGETS.map((t) => ({ key: String(t), label: `${t} km` }))} value={String(target)} onChange={(v) => setTarget(Number(v))} />
        </>
      )}

      <Text style={styles.label}>Track</Text>
      {tracks.length ? (
        <Chips items={tracks.map((t) => ({ key: t.id, label: `${t.name} (${Math.round(t.length_m)} m)` }))} value={track} onChange={setTrack} />
      ) : <ActivityIndicator color={C.orange} />}

      <Text style={styles.label}>How long</Text>
      <Chips items={LENGTHS.map((l) => ({ key: String(l.days), label: l.label }))} value={String(days)} onChange={(v) => setDays(Number(v))} />
      <Chips items={[{ key: 'now', label: 'Start now' }, { key: 'tomorrow', label: 'Start tomorrow 5 AM' }]}
        value={startTomorrow ? 'tomorrow' : 'now'} onChange={(v) => setStartTomorrow(v === 'tomorrow')} />

      <Text style={styles.label}>Name (optional)</Text>
      <TextInput style={ui.input} value={title} onChangeText={setTitle} maxLength={80} placeholder="e.g. Hostel 4 vs everyone" />
      <Text style={[ui.muted, { marginTop: 8, fontSize: 12 }]}>Your followers get a notification. Only people who join are ranked.</Text>

      {!!error && <Text style={ui.error}>{error}</Text>}
      <Pressable style={[ui.btn, { marginTop: 18 }, busy && { opacity: 0.6 }]} onPress={create} disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={ui.btnText}>Create challenge</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '800', color: C.ink, marginTop: 16, marginBottom: 8 },
  option: { backgroundColor: '#fff', borderWidth: 1, borderColor: C.line, borderRadius: 12, padding: 12, marginBottom: 8 },
  optionOn: { borderColor: C.orange, borderWidth: 2 },
  optTitle: { fontWeight: '800', color: C.ink, fontSize: 15 },
});
