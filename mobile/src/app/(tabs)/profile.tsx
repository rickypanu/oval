import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';

import { api } from '../../lib/api';
import { fmtDuration, fmtKm } from '../../lib/format';
import { useAuth } from '../../lib/store';
import type { Run } from '../../lib/types';

export default function ProfileScreen() {
  const { user, setUser, logout, pushIssue } = useAuth();
  const [runs, setRuns] = useState<Run[]>([]);

  useFocusEffect(useCallback(() => {
    api.myRuns().then(setRuns).catch(() => {});
  }, []));

  const toggleLive = async (v: boolean) => {
    if (!user) return;
    setUser({ ...user, privacy: { show_live: v } });
    try {
      await api.setShowLive(v);
    } catch {
      setUser(user);
    }
  };

  const toggleNotify = async (key: 'ground_activity' | 'competition' | 'social', v: boolean) => {
    if (!user) return;
    setUser({ ...user, notify: { ...user.notify, [key]: v } });
    try {
      setUser(await api.setNotify({ [key]: v }));
    } catch {
      setUser(user);
    }
  };

  return (
    <FlatList
      data={runs.filter((r) => r.status === 'done')}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      ListHeaderComponent={
        <View>
          <Text style={styles.h1}>{user?.name ?? ''}</Text>
          {!!user?.username && <Text style={styles.handle}>@{user.username}</Text>}
          <Pressable style={styles.link} onPress={() => user && router.push(`/user/${user.id}`)}>
            <Text style={styles.linkText}>My posts, followers and following ›</Text>
          </Pressable>
          <Pressable style={styles.link} onPress={() => router.push('/account')}>
            <Text style={styles.linkText}>Account: name, username, email, password ›</Text>
          </Pressable>
          <Pressable style={styles.insights} onPress={() => router.push('/insights')}>
            <Text style={styles.insightsTitle}>My insights ›</Text>
            <Text style={styles.insightsText}>Race predictions, fitness trend and exercise form</Text>
          </Pressable>
          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Show me on the live ground</Text>
              <Text style={styles.muted}>Off = ghost mode: your runs still count, others can't see you live.</Text>
            </View>
            <Switch value={user?.privacy.show_live ?? true} onValueChange={toggleLive} />
          </View>
          <Text style={styles.h2}>Notifications</Text>
          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Someone starts running</Text>
              <Text style={styles.muted}>At most one alert every 20 minutes.</Text>
            </View>
            <Switch value={user?.notify?.ground_activity ?? true} onValueChange={(v) => toggleNotify('ground_activity', v)} />
          </View>
          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Someone beats my time</Text>
              <Text style={styles.muted}>When your weekly 400 m / 1 km / 5 km best is beaten.</Text>
            </View>
            <Switch value={user?.notify?.competition ?? true} onValueChange={(v) => toggleNotify('competition', v)} />
          </View>
          <View style={styles.card}>
            <View style={{ flex: 1 }}>
              <Text style={styles.cardTitle}>Friends and meetups</Text>
              <Text style={styles.muted}>New followers, comments, replies, @mentions, meetups and challenges. Likes stay in the app.</Text>
            </View>
            <Switch value={user?.notify?.social ?? true} onValueChange={(v) => toggleNotify('social', v)} />
          </View>
          {pushIssue && <Text style={styles.warn}>{pushIssue}</Text>}
          <Pressable style={styles.link} onPress={() => router.push({ pathname: '/people', params: { list: 'blocked' } })}>
            <Text style={styles.linkText}>Blocked people ›</Text>
          </Pressable>
          <Pressable style={styles.link} onPress={() => router.push('/calibrate')}>
            <Text style={styles.linkText}>Admin: calibrate a track</Text>
          </Pressable>
          <Pressable style={styles.link} onPress={() => router.push('/landmarks')}>
            <Text style={styles.linkText}>Admin: landmarks & track surface</Text>
          </Pressable>
          <Text style={styles.h2}>My runs</Text>
        </View>
      }
      renderItem={({ item }) => (
        <Pressable style={styles.run} onPress={() => router.push({ pathname: '/run/[id]', params: { id: item.id } })}>
          <Text style={styles.runTitle}>{new Date(item.started_at).toLocaleString()}</Text>
          <Text style={styles.muted}>
            {fmtKm(item.distance_m)} · {fmtDuration(item.duration_s)} · {item.laps?.length ?? 0} laps
            {item.best_400m_s ? ` · best 400 m ${fmtDuration(item.best_400m_s)}` : ''}
          </Text>
          <Text style={styles.more}>Details ›</Text>
        </Pressable>
      )}
      ListEmptyComponent={<Text style={styles.muted}>No runs yet.</Text>}
      ListFooterComponent={
        <Pressable style={[styles.link, { marginTop: 24 }]} onPress={logout}>
          <Text style={[styles.linkText, { color: '#c0392b' }]}>Log out</Text>
        </Pressable>
      }
    />
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 26, fontWeight: '800', color: '#1d3557' },
  handle: { color: '#718096', fontSize: 15, marginTop: 2 },
  h2: { fontSize: 18, fontWeight: '700', color: '#1d3557', marginTop: 24, marginBottom: 8 },
  card: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: '#fff', borderRadius: 14, padding: 14, marginTop: 16, borderWidth: 1, borderColor: '#e2e8f0' },
  cardTitle: { fontWeight: '700', color: '#2d3748' },
  muted: { color: '#718096', marginTop: 3 },
  link: { paddingVertical: 12 },
  linkText: { color: '#2b6cb0', fontWeight: '600' },
  run: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  runTitle: { fontWeight: '600', color: '#2d3748' },
  insights: { backgroundColor: '#1d3557', borderRadius: 14, padding: 14, marginTop: 14 },
  insightsTitle: { color: '#fff', fontSize: 17, fontWeight: '800' },
  insightsText: { color: '#cbd5e0', marginTop: 2 },
  more: { color: '#2b6cb0', marginTop: 4, fontWeight: '600' },
  warn: { color: '#b7791f', marginTop: 8 },
});
