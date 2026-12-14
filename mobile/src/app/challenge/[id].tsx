import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import Avatar from '../../components/social/Avatar';
import { C, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { fmtWhen } from '../../lib/time';
import type { Challenge } from '../../lib/types';

const RULES: Record<Challenge['kind'], string> = {
  most_laps: 'Whoever runs the most laps on this track between the start and the end wins.',
  fastest_lap: 'Your single fastest lap on this track counts. Run as many times as you like.',
  first_to_distance: 'Add up your distance on runs at the ground. The first to reach the target wins.',
};

export default function ChallengeScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [c, setC] = useState<Challenge | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [refreshing, setRefreshing] = useState(false);

  const load = useCallback(() => {
    api.challenge(id).then(setC).catch((e) => setError(e instanceof Error ? e.message : 'Could not load'))
      .finally(() => setRefreshing(false));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const toggleJoin = async () => {
    if (!c) return;
    setBusy(true);
    try {
      await (c.joined ? api.leaveChallenge(c.id) : api.joinChallenge(c.id));
      load();
    } catch (e) { Alert.alert('Could not update', e instanceof Error ? e.message : ''); } finally { setBusy(false); }
  };
  const remove = () => Alert.alert('Delete this challenge?', 'Everyone who joined loses it.', [
    { text: 'Cancel', style: 'cancel' },
    { text: 'Delete', style: 'destructive', onPress: async () => {
      try { await api.deleteChallenge(id); router.back(); } catch (e) { Alert.alert('Could not delete', e instanceof Error ? e.message : ''); }
    } },
  ]);

  if (error) return <View style={styles.center}><Text style={ui.muted}>{error}</Text></View>;
  if (!c) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;
  const rows = c.standings ?? [];

  return (
    <>
      <Stack.Screen options={{ title: c.builtin ? 'Weekly challenge' : 'Challenge' }} />
      <FlatList
        style={{ backgroundColor: C.bg }}
        data={rows}
        keyExtractor={(r) => r.user.id}
        contentContainerStyle={{ padding: 16 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
        ListHeaderComponent={
          <View style={ui.card}>
            <Text style={styles.kind}>{c.kind_label.toUpperCase()}{c.target_km ? ` ${c.target_km} KM` : ''} · {c.track_name.toUpperCase()}</Text>
            <Text style={[ui.h1, { marginTop: 4 }]}>{c.title}</Text>
            <Text style={[ui.muted, { marginTop: 4 }]}>
              {c.state === 'upcoming' ? `Starts ${fmtWhen(c.starts_at)}` : `${fmtWhen(c.starts_at)} → ${fmtWhen(c.ends_at)}`}
              {c.state === 'ended' ? ' · ended' : ''}
            </Text>
            <Text style={[styles.rules]}>{RULES[c.kind]} Flagged runs don’t count.</Text>
            {!!c.creator && <Text style={ui.muted}>Made by {c.is_creator ? 'you' : c.creator.name}</Text>}
            {c.builtin ? (
              <Text style={[ui.muted, { marginTop: 8 }]}>Everyone at the ground is in this one automatically.</Text>
            ) : c.state !== 'ended' && (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
                <Pressable style={[c.joined ? ui.btnGhost : ui.btn, { flex: 1 }]} onPress={toggleJoin} disabled={busy}>
                  <Text style={c.joined ? ui.btnGhostText : ui.btnText}>{c.joined ? (c.is_creator ? 'You’re in (creator)' : 'Leave') : 'Join challenge'}</Text>
                </Pressable>
                {c.is_creator && <Pressable style={ui.btnGhost} onPress={remove}><Text style={[ui.btnGhostText, { color: C.red }]}>Delete</Text></Pressable>}
              </View>
            )}
            {c.joined && c.state === 'live' && (
              <Pressable style={[ui.btn, { marginTop: 10 }]} onPress={() => router.navigate('/run')}><Text style={ui.btnText}>Start a run</Text></Pressable>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <Pressable style={[styles.row, item.user.id === c.me?.user.id && styles.me]} onPress={() => router.push(`/user/${item.user.id}`)}>
            <Text style={styles.rank}>{item.rank <= 3 ? ['🥇', '🥈', '🥉'][item.rank - 1] : item.rank}</Text>
            <Avatar user={item.user} size={30} />
            <Text style={styles.name} numberOfLines={1}>{item.user.name}</Text>
            <Text style={styles.value}>{item.finished ? '🏁 ' : ''}{item.display}</Text>
          </Pressable>
        )}
        ListEmptyComponent={<Text style={[ui.muted, { textAlign: 'center', margin: 16 }]}>No runs counted yet. Be the first!</Text>}
      />
    </>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  kind: { color: C.orange, fontWeight: '800', fontSize: 12 },
  rules: { color: C.text, marginVertical: 8, lineHeight: 20 },
  row: { flexDirection: 'row', alignItems: 'center', backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: C.line },
  me: { borderColor: C.orange, borderWidth: 2 },
  rank: { width: 34, fontSize: 17, fontWeight: '800', color: C.orange, textAlign: 'center' },
  name: { flex: 1, marginLeft: 10, fontSize: 15, color: C.text },
  value: { fontWeight: '800', color: C.ink },
});
