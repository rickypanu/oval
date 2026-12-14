import { router } from 'expo-router';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Pressable, ScrollView, StyleSheet, Text, TextInput } from 'react-native';

import Chips from '../components/social/Chips';
import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';
import { getGround } from '../lib/groundCache';
import type { Track } from '../lib/types';

/** 30-minute slots from 5:00 AM to 9:30 PM. */
const SLOTS = Array.from({ length: 34 }, (_, i) => 5 * 60 + i * 30);
const slotLabel = (min: number) => {
  const h = Math.floor(min / 60), mm = min % 60;
  return `${((h + 11) % 12) + 1}:${String(mm).padStart(2, '0')} ${h < 12 ? 'AM' : 'PM'}`;
};
const LAPS = [0, 3, 5, 10, 15, 25];

export default function NewMeetup() {
  const days = useMemo(() => Array.from({ length: 14 }, (_, i) => {
    const d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + i);
    return d;
  }), []);
  const [day, setDay] = useState(0);
  const [slot, setSlot] = useState<number | null>(null);
  const [title, setTitle] = useState('Morning run at the ground');
  const [tracks, setTracks] = useState<Track[]>([]);
  const [track, setTrack] = useState('track400');
  const [laps, setLaps] = useState(0);
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { getGround().then((g) => setTracks(g.tracks)).catch(() => {}); }, []);

  const nowMin = new Date().getHours() * 60 + new Date().getMinutes();
  const slots = day === 0 ? SLOTS.filter((s) => s > nowMin + 10) : SLOTS;
  useEffect(() => { if (slot !== null && !slots.includes(slot)) setSlot(null); }, [day]); // eslint-disable-line react-hooks/exhaustive-deps

  const create = async () => {
    if (slot === null) { setError('Pick a time'); return; }
    setBusy(true);
    setError(null);
    const start = new Date(days[day]);
    start.setMinutes(slot);
    try {
      const m = await api.createMeetup({
        title: title.trim(), starts_at: start.toISOString(), track_id: track || null,
        target_laps: laps || null, note: note.trim(),
      });
      router.replace(`/meetup/${m.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create');
      setBusy(false);
    }
  };

  return (
    <ScrollView style={{ backgroundColor: C.bg }} contentContainerStyle={{ padding: 16, paddingBottom: 40 }}>
      <Text style={styles.label}>What</Text>
      <TextInput style={ui.input} value={title} onChangeText={setTitle} maxLength={80} />

      <Text style={styles.label}>Day</Text>
      <ScrollView horizontal showsHorizontalScrollIndicator={false}>
        <Chips
          items={days.map((d, i) => ({ key: String(i), label: i === 0 ? 'Today' : i === 1 ? 'Tomorrow' : d.toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' }) }))}
          value={String(day)} onChange={(k) => setDay(Number(k))} />
      </ScrollView>

      <Text style={styles.label}>Time</Text>
      {slots.length ? (
        <Chips items={slots.map((s) => ({ key: String(s), label: slotLabel(s) }))} value={String(slot)} onChange={(k) => setSlot(Number(k))} />
      ) : <Text style={ui.muted}>No times left today. Pick another day.</Text>}

      <Text style={styles.label}>Where</Text>
      {tracks.length ? (
        <Chips items={tracks.map((t) => ({ key: t.id, label: t.name }))} value={track} onChange={setTrack} />
      ) : <ActivityIndicator color={C.orange} />}

      <Text style={styles.label}>Plan (optional)</Text>
      <Chips items={LAPS.map((l) => ({ key: String(l), label: l ? `${l} laps` : 'No target' }))} value={String(laps)} onChange={(k) => setLaps(Number(k))} />
      <TextInput style={[ui.input, { marginTop: 4, minHeight: 70, textAlignVertical: 'top' }]} value={note} onChangeText={setNote}
        maxLength={300} multiline placeholder="Easy pace, meet at the main gate…" />

      <Text style={[ui.muted, { marginTop: 10, fontSize: 12 }]}>Your followers get a notification. Everyone going gets a reminder 30 minutes before.</Text>
      {!!error && <Text style={ui.error}>{error}</Text>}
      <Pressable style={[ui.btn, { marginTop: 16 }, busy && { opacity: 0.6 }]} onPress={create} disabled={busy}>
        {busy ? <ActivityIndicator color="#fff" /> : <Text style={ui.btnText}>Plan meetup</Text>}
      </Pressable>
    </ScrollView>
  );
}

const styles = StyleSheet.create({
  label: { fontWeight: '800', color: C.ink, marginTop: 16, marginBottom: 8 },
});
