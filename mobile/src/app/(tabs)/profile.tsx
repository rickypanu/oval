import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Avatar from '../../components/social/Avatar';
import Icon from '../../components/ui/Icon';
import Row, { Group } from '../../components/ui/Row';
import { api } from '../../lib/api';
import { fmtDuration, fmtKm } from '../../lib/format';
import { useAuth } from '../../lib/store';
import type { Run } from '../../lib/types';
import { colors, radius, shadow, type } from '../../theme';

export default function ProfileScreen() {
  const insets = useSafeAreaInsets();
  const { user, setUser, logout, pushIssue } = useAuth();
  const [runs, setRuns] = useState<Run[]>([]);

  useFocusEffect(useCallback(() => {
    api.myRuns().then(setRuns).catch(() => {});
  }, []));

  const toggleBattery = async (v: boolean) => {
    if (!user) return;
    setUser({ ...user, privacy: { ...user.privacy, show_battery: v } });
    try {
      await api.setShowBattery(v);
    } catch {
      setUser(user);
    }
  };
  const toggleLive = async (v: boolean) => {
    if (!user) return;
    setUser({ ...user, privacy: { ...user.privacy, show_live: v } });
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

  const done = runs.filter((r) => r.status === 'done');
  const totalM = done.reduce((s, r) => s + (r.distance_m ?? 0), 0);
  const best400 = done.reduce<number | null>((b, r) => (r.best_400m_s && (!b || r.best_400m_s < b) ? r.best_400m_s : b), null);
  const sw = (value: boolean, onChange: (v: boolean) => void) => (
    <Switch value={value} onValueChange={onChange} trackColor={{ true: colors.orange, false: '#D5DAE3' }} thumbColor={colors.white} />
  );

  return (
    <FlatList
      style={{ backgroundColor: colors.bg }}
      data={done.slice(0, 20)}
      keyExtractor={(r) => r.id}
      contentContainerStyle={{ paddingBottom: 40 }}
      ListHeaderComponent={
        <View>
          {/* profile header */}
          <View style={[styles.hero, { paddingTop: insets.top + 18 }]}>
            <View style={styles.heroRow}>
              {user && <Avatar user={{ id: user.id, name: user.name, username: user.username, avatar_color: user.avatar_color }} size={64} />}
              <View style={{ flex: 1 }}>
                <Text style={styles.name} numberOfLines={1}>{user?.name ?? ''}</Text>
                {!!user?.username && <Text style={styles.handle}>@{user.username}</Text>}
              </View>
              <Pressable style={styles.heroBtn} onPress={() => router.push('/account')} accessibilityLabel="Account settings">
                <Icon name="settings-outline" size={20} color={colors.white} />
              </Pressable>
            </View>
            <View style={[styles.stats, shadow.lg]}>
              <Stat value={String(done.length)} label="Runs" />
              <View style={styles.sep} />
              <Stat value={fmtKm(totalM)} label="Total" />
              <View style={styles.sep} />
              <Stat value={best400 ? fmtDuration(best400) : '–'} label="Best 400 m" />
            </View>
          </View>

          <View style={{ paddingHorizontal: 16 }}>
            <View style={styles.quick}>
              <Quick icon="images-outline" label="My posts" onPress={() => user && router.push(`/user/${user.id}`)} />
              <Quick icon="analytics-outline" label="Insights" onPress={() => router.push('/insights')} />
              <Quick icon="people-outline" label="Find people" onPress={() => router.push('/people')} />
            </View>

            <Group title="Privacy">
              <Row icon="eye-outline" tint={colors.blue} title="Show me on the live ground"
                subtitle="Off = ghost mode: your runs still count, others can't see you live."
                right={sw(user?.privacy.show_live ?? true, toggleLive)} />
              <Row icon="battery-half-outline" tint={colors.green} title="Show my battery"
                subtitle="While you run, people on the live ground see your battery %, like Snapchat. Off by default."
                right={sw(user?.privacy.show_battery ?? false, toggleBattery)} />
              <Row icon="hand-left-outline" tint={colors.muted} title="Blocked people" last
                onPress={() => router.push({ pathname: '/people', params: { list: 'blocked' } })} />
            </Group>

            <Group title="Notifications">
              <Row icon="walk-outline" tint={colors.orange} title="Someone starts running" subtitle="At most one alert every 20 minutes."
                right={sw(user?.notify?.ground_activity ?? true, (v) => toggleNotify('ground_activity', v))} />
              <Row icon="stopwatch-outline" tint={colors.amber} title="Someone beats my time" subtitle="Your weekly 400 m / 1 km / 5 km best."
                right={sw(user?.notify?.competition ?? true, (v) => toggleNotify('competition', v))} />
              <Row icon="chatbubbles-outline" tint={colors.green} title="Friends and meetups" last
                subtitle="Followers, comments, @mentions, meetups, challenges."
                right={sw(user?.notify?.social ?? true, (v) => toggleNotify('social', v))} />
            </Group>
            {pushIssue && (
              <View style={styles.warn}>
                <Icon name="warning-outline" size={16} color={colors.amber} />
                <Text style={styles.warnText}>{pushIssue}</Text>
              </View>
            )}

            <Group title="Account">
              <Row icon="person-outline" title="Account" subtitle="Name, username, email, password" onPress={() => router.push('/account')} />
              <Row icon="log-out-outline" title="Log out" danger last onPress={() => Alert.alert('Log out?', '', [
                { text: 'Cancel', style: 'cancel' }, { text: 'Log out', style: 'destructive', onPress: logout },
              ])} />
            </Group>

            <Group title="Ground admin">
              <Row icon="create-outline" tint={colors.orange} title="Edit the ground" subtitle="Move, reshape or walk courts, tracks, walls" onPress={() => router.push('/ground-edit')} />
              <Row icon="locate-outline" title="Calibrate a track" onPress={() => router.push('/calibrate')} />
              <Row icon="layers-outline" title="Landmarks & track surface" last onPress={() => router.push('/landmarks')} />
            </Group>

            <Text style={[type.tiny, { marginTop: 26, marginBottom: 8, marginLeft: 4 }]}>My runs</Text>
          </View>
        </View>
      }
      renderItem={({ item }) => (
        <Pressable style={[styles.run, shadow.sm]} onPress={() => router.push({ pathname: '/run/[id]', params: { id: item.id } })}>
          <View style={styles.runIcon}><Icon name="footsteps" size={18} color={colors.orange} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.runTitle}>{fmtKm(item.distance_m)} · {fmtDuration(item.duration_s)}</Text>
            <Text style={type.small}>
              {new Date(item.started_at).toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short' })}
              {' · '}{item.laps?.length ?? 0} laps{item.best_400m_s ? ` · 400 m ${fmtDuration(item.best_400m_s)}` : ''}
            </Text>
          </View>
          <Icon name="chevron-forward" size={18} color={colors.faint} />
        </Pressable>
      )}
      ListEmptyComponent={
        <View style={styles.empty}>
          <Icon name="footsteps-outline" size={28} color={colors.faint} />
          <Text style={type.small}>No runs yet. Your runs show up here.</Text>
        </View>
      }
    />
  );
}

function Stat({ value, label }: { value: string; label: string }) {
  return (
    <View style={{ flex: 1, alignItems: 'center' }}>
      <Text style={styles.statValue} numberOfLines={1}>{value}</Text>
      <Text style={type.tiny}>{label}</Text>
    </View>
  );
}

function Quick({ icon, label, onPress }: { icon: React.ComponentProps<typeof Icon>['name']; label: string; onPress: () => void }) {
  return (
    <Pressable style={[styles.quickBtn, shadow.sm]} onPress={onPress}>
      <Icon name={icon} size={22} color={colors.navy} />
      <Text style={styles.quickText}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  hero: { backgroundColor: colors.navy, paddingHorizontal: 16, paddingBottom: 46, borderBottomLeftRadius: 28, borderBottomRightRadius: 28 },
  heroRow: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  name: { fontSize: 24, fontWeight: '800', color: colors.white, letterSpacing: -0.3 },
  handle: { color: '#AFC0DC', fontSize: 14, marginTop: 2 },
  heroBtn: { width: 40, height: 40, borderRadius: 20, backgroundColor: 'rgba(255,255,255,0.12)', alignItems: 'center', justifyContent: 'center' },
  stats: { position: 'absolute', left: 16, right: 16, bottom: -34, flexDirection: 'row', alignItems: 'center', backgroundColor: colors.card,
    borderRadius: radius.lg, paddingVertical: 14 },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.ink, marginBottom: 2 },
  sep: { width: StyleSheet.hairlineWidth, height: 30, backgroundColor: colors.line },
  quick: { flexDirection: 'row', gap: 10, marginTop: 50 },
  quickBtn: { flex: 1, alignItems: 'center', gap: 6, backgroundColor: colors.card, borderRadius: radius.md, paddingVertical: 14 },
  quickText: { fontSize: 12.5, fontWeight: '700', color: colors.ink },
  warn: { flexDirection: 'row', gap: 8, alignItems: 'flex-start', marginTop: 10, backgroundColor: colors.amberSoft, borderRadius: radius.sm, padding: 10 },
  warnText: { color: '#7A4B06', flex: 1, fontSize: 12.5 },
  run: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: radius.md, padding: 12, marginHorizontal: 16, marginBottom: 8 },
  runIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.orangeSoft, alignItems: 'center', justifyContent: 'center' },
  runTitle: { fontWeight: '800', color: colors.ink, fontSize: 15 },
  empty: { alignItems: 'center', gap: 8, padding: 24 },
});
