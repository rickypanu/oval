import { router, useFocusEffect, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import Avatar from '../../components/social/Avatar';
import { C, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { fmtDuration, fmtKm } from '../../lib/format';
import { useAuth } from '../../lib/store';
import { fmtWhen } from '../../lib/time';
import type { BoardRow, Challenge, Meetup } from '../../lib/types';

const METRICS = [
  { key: 'best_400m', label: '400 m', fmt: (v: number) => fmtDuration(v) },
  { key: 'best_1k', label: '1 km', fmt: (v: number) => fmtDuration(v) },
  { key: 'distance', label: 'Distance', fmt: (v: number) => fmtKm(v) },
  { key: 'pushups', label: 'Push-ups', fmt: (v: number) => `${v} reps` },
];
type Seg = 'leaders' | 'challenges' | 'meetups';
const SEGS: { key: Seg; label: string }[] = [
  { key: 'leaders', label: 'Leaders' },
  { key: 'challenges', label: 'Challenges' },
  { key: 'meetups', label: 'Meetups' },
];

/** Compete tab: weekly leaderboards, ground challenges and group-run meetups. */
export default function CompeteScreen() {
  const params = useLocalSearchParams<{ seg?: Seg }>();
  const [seg, setSeg] = useState<Seg>(params.seg ?? 'leaders');
  useEffect(() => { if (params.seg) setSeg(params.seg); }, [params.seg]);
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={styles.segs}>
        {SEGS.map((s) => (
          <Pressable key={s.key} onPress={() => setSeg(s.key)} style={[styles.seg, seg === s.key && styles.segOn]}>
            <Text style={[styles.segText, seg === s.key && styles.segTextOn]}>{s.label}</Text>
          </Pressable>
        ))}
      </View>
      {seg === 'leaders' ? <Leaders /> : seg === 'challenges' ? <Challenges /> : <Meetups />}
    </View>
  );
}

function Leaders() {
  const [metric, setMetric] = useState(METRICS[0]);
  const [rows, setRows] = useState<BoardRow[]>([]);
  const me = useAuth((s) => s.user);
  const load = useCallback(() => {
    api.leaderboard(metric.key, 7).then(setRows).catch(() => setRows([]));
  }, [metric]);
  useFocusEffect(load);

  return (
    <FlatList
      data={rows}
      keyExtractor={(r) => r.user_id}
      contentContainerStyle={{ padding: 16 }}
      ListHeaderComponent={
        <View>
          <Text style={ui.h1}>This week</Text>
          <Text style={ui.muted}>✓ = verified with the step counter. Suspicious runs are left out.</Text>
          <View style={styles.tabs}>
            {METRICS.map((m) => (
              <Pressable key={m.key} onPress={() => setMetric(m)} style={[ui.chip, metric.key === m.key && ui.chipOn]}>
                <Text style={[ui.chipText, metric.key === m.key && ui.chipTextOn]}>{m.label}</Text>
              </Pressable>
            ))}
          </View>
        </View>
      }
      renderItem={({ item }) => (
        <Pressable style={[styles.row, item.user_id === me?.id && styles.rowMe]} onPress={() => router.push(`/user/${item.user_id}`)}>
          <Text style={styles.rank}>{item.rank}</Text>
          <Text style={styles.name}>{item.name}{item.verified ? <Text style={styles.check}>  ✓</Text> : null}</Text>
          <Text style={styles.value}>{metric.fmt(item.value)}</Text>
        </Pressable>
      )}
      ListEmptyComponent={<Text style={ui.muted}>No results yet this week.</Text>}
    />
  );
}

function Challenges() {
  const [items, setItems] = useState<Challenge[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.challenges().then((c) => { setItems(c); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'))
      .finally(() => setRefreshing(false));
  }, []);
  useFocusEffect(load);

  return (
    <FlatList
      data={items}
      keyExtractor={(c) => c.id}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      ListHeaderComponent={
        <View style={{ marginBottom: 10 }}>
          <View style={ui.row}>
            <Text style={[ui.h1, { flex: 1 }]}>Ground challenges</Text>
            <Pressable style={[ui.btn, styles.small]} onPress={() => router.push('/challenge-new')}><Text style={ui.btnText}>＋ New</Text></Pressable>
          </View>
          <Text style={ui.muted}>Only runs at the PU ground count. Flagged runs never count.</Text>
          {!!error && <Text style={ui.error}>{error}</Text>}
        </View>
      }
      renderItem={({ item }) => <ChallengeCard c={item} />}
      ListEmptyComponent={<Text style={ui.muted}>No challenges right now.</Text>}
    />
  );
}

export function ChallengeCard({ c }: { c: Challenge }) {
  const stateLabel = c.state === 'live' ? `Ends ${fmtWhen(c.ends_at)}` : c.state === 'upcoming' ? `Starts ${fmtWhen(c.starts_at)}` : 'Ended';
  return (
    <Pressable style={ui.card} onPress={() => router.push(`/challenge/${c.id}`)}>
      <View style={ui.row}>
        <Text style={[styles.pill, c.state === 'live' ? styles.pillLive : c.state === 'ended' ? styles.pillEnded : null]}>
          {c.state === 'live' ? '● LIVE' : c.state === 'upcoming' ? 'SOON' : 'ENDED'}
        </Text>
        <Text style={[ui.muted, { marginLeft: 8, flex: 1 }]} numberOfLines={1}>{c.kind_label}{c.target_km ? ` ${c.target_km} km` : ''} · {c.track_name}</Text>
      </View>
      <Text style={[ui.h2, { marginTop: 6 }]}>{c.title}</Text>
      <Text style={[ui.muted, { marginTop: 2 }]}>{stateLabel} · {c.participants} {c.builtin ? 'running' : 'joined'}</Text>
      <View style={[ui.row, { marginTop: 10 }]}>
        {c.leader ? (
          <>
            <Text style={{ fontSize: 16 }}>🥇</Text>
            <Avatar user={c.leader.user} size={24} />
            <Text style={[styles.leader, { flex: 1 }]} numberOfLines={1}>{c.leader.user.name} · {c.leader.display}</Text>
          </>
        ) : <Text style={[ui.muted, { flex: 1 }]}>No one on the board yet</Text>}
        {c.me ? <Text style={styles.mine}>You: #{c.me.rank}</Text> : !c.joined ? <Text style={styles.join}>Join →</Text> : null}
      </View>
    </Pressable>
  );
}

function Meetups() {
  const [items, setItems] = useState<Meetup[]>([]);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const load = useCallback(() => {
    api.meetups().then((m) => { setItems(m); setError(null); })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load'))
      .finally(() => setRefreshing(false));
  }, []);
  useFocusEffect(load);

  return (
    <FlatList
      data={items}
      keyExtractor={(m) => m.id}
      contentContainerStyle={{ padding: 16 }}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      ListHeaderComponent={
        <View style={{ marginBottom: 10 }}>
          <View style={ui.row}>
            <Text style={[ui.h1, { flex: 1 }]}>Run together</Text>
            <Pressable style={[ui.btn, styles.small]} onPress={() => router.push('/meetup-new')}><Text style={ui.btnText}>＋ Plan</Text></Pressable>
          </View>
          <Text style={ui.muted}>Plan a group run at the ground. Everyone going gets a reminder 30 min before.</Text>
          {!!error && <Text style={ui.error}>{error}</Text>}
        </View>
      }
      renderItem={({ item }) => <MeetupCard m={item} />}
      ListEmptyComponent={<Text style={ui.muted}>No meetups planned. Plan the first one!</Text>}
    />
  );
}

function MeetupCard({ m }: { m: Meetup }) {
  return (
    <Pressable style={[ui.card, m.cancelled && { opacity: 0.55 }]} onPress={() => router.push(`/meetup/${m.id}`)}>
      <Text style={styles.when}>{m.cancelled ? 'CANCELLED · ' : ''}{fmtWhen(m.starts_at).toUpperCase()}</Text>
      <Text style={[ui.h2, { marginTop: 4 }]}>{m.title}</Text>
      <Text style={ui.muted}>
        {m.track_name ?? 'PU ground'}{m.target_laps ? ` · ${m.target_laps} laps` : ''} · by {m.is_host ? 'you' : m.host?.name ?? 'someone'}
      </Text>
      <View style={[ui.row, { marginTop: 10 }]}>
        {m.going.slice(0, 5).map((u, i) => <View key={u.id} style={{ marginLeft: i ? -8 : 0 }}><Avatar user={u} size={26} /></View>)}
        <Text style={[ui.muted, { marginLeft: 8, flex: 1 }]}>{m.going.length} going{m.maybe.length ? ` · ${m.maybe.length} maybe` : ''}</Text>
        {m.my_rsvp && <Text style={styles.mine}>{m.my_rsvp === 'going' ? '✓ Going' : 'Maybe'}</Text>}
        {m.messages > 0 && <Text style={[ui.muted, { marginLeft: 10 }]}>💬 {m.messages}</Text>}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  segs: { flexDirection: 'row', backgroundColor: '#fff', padding: 6, gap: 6, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  seg: { flex: 1, paddingVertical: 9, borderRadius: 10, alignItems: 'center' },
  segOn: { backgroundColor: C.ink },
  segText: { color: C.ink, fontWeight: '700' },
  segTextOn: { color: '#fff' },
  tabs: { flexDirection: 'row', gap: 6, marginVertical: 14 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 12, padding: 14, marginBottom: 8, borderWidth: 1, borderColor: C.line },
  rowMe: { borderColor: '#E4572E', borderWidth: 2 },
  rank: { width: 32, fontSize: 18, fontWeight: '800', color: '#E4572E' },
  name: { flex: 1, fontSize: 16, color: C.text },
  check: { color: C.green, fontWeight: '800' },
  value: { fontSize: 16, fontWeight: '700', color: C.ink },
  small: { paddingVertical: 8, paddingHorizontal: 14 },
  pill: { fontSize: 10, fontWeight: '900', color: C.ink, backgroundColor: C.soft, paddingHorizontal: 7, paddingVertical: 2, borderRadius: 8, overflow: 'hidden' },
  pillLive: { color: '#fff', backgroundColor: C.red },
  pillEnded: { color: C.muted },
  leader: { marginLeft: 6, fontWeight: '700', color: C.ink },
  mine: { color: C.orange, fontWeight: '800' },
  join: { color: C.blue, fontWeight: '800' },
  when: { color: C.orange, fontWeight: '800', fontSize: 12 },
});
