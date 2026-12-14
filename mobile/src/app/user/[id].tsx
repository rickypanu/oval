import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, View } from 'react-native';

import Avatar from '../../components/social/Avatar';
import Icon from '../../components/ui/Icon';
import PostCard from '../../components/social/PostCard';
import Sheet from '../../components/social/Sheet';
import { C, REPORT_REASONS, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { confirmBlock, sendReport } from '../../lib/moderation';
import type { Post, Profile } from '../../lib/types';

export default function UserScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [p, setP] = useState<Profile | null>(null);
  const [posts, setPosts] = useState<Post[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [menu, setMenu] = useState<null | 'main' | 'report'>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    try {
      const prof = await api.profile(id);
      setP(prof);
      if (!prof.blocked_by_me) {
        const page = await api.userPosts(id);
        setPosts(page.items);
        setNext(page.next);
      } else {
        setPosts([]);
      }
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open this profile');
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const more = async () => {
    if (!next) return;
    const page = await api.userPosts(id, next).catch(() => null);
    if (page) { setPosts((ps) => [...ps, ...page.items]); setNext(page.next); }
  };

  const follow = async () => {
    if (!p) return;
    setBusy(true);
    try {
      if (p.i_follow) await api.unfollow(p.id); else await api.follow(p.id);
      setP({ ...p, i_follow: !p.i_follow, followers: p.followers + (p.i_follow ? -1 : 1) });
    } catch (e) { setError(e instanceof Error ? e.message : ''); } finally { setBusy(false); }
  };

  if (error) return <View style={styles.center}><Text style={ui.muted}>{error}</Text></View>;
  if (!p) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;

  return (
    <>
      <Stack.Screen options={{ title: p.username ? `@${p.username}` : p.name }} />
      <FlatList
        style={{ backgroundColor: C.bg }}
        data={posts}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ padding: 12 }}
        onEndReached={more}
        ListHeaderComponent={
          <View style={[ui.card, { alignItems: 'center' }]}>
            <Avatar user={p} size={78} />
            <Text style={[ui.h1, { marginTop: 10 }]}>{p.name}</Text>
            {!!p.username && <Text style={ui.muted}>@{p.username}{p.follows_me && !p.is_me ? ' · follows you' : ''}</Text>}
            <View style={styles.counts}>
              <Count n={p.posts} label="Posts" />
              <Count n={p.runs} label="Runs" />
              <Count n={p.followers} label="Followers" onPress={() => router.push({ pathname: '/people', params: { list: 'followers', user: p.id } })} />
              <Count n={p.following} label="Following" onPress={() => router.push({ pathname: '/people', params: { list: 'following', user: p.id } })} />
            </View>
            {p.is_me ? (
              <Pressable style={[ui.btnGhost, styles.wide]} onPress={() => router.push('/compose')}><Text style={ui.btnGhostText}>New post</Text></Pressable>
            ) : p.blocked_by_me ? (
              <Pressable style={[ui.btnGhost, styles.wide]} onPress={async () => { await api.unblock(p.id).catch(() => {}); load(); }}>
                <Text style={ui.btnGhostText}>Unblock</Text>
              </Pressable>
            ) : (
              <View style={{ flexDirection: 'row', gap: 10, marginTop: 14 }}>
                <Pressable style={[p.i_follow ? ui.btnGhost : ui.btn, { flex: 1 }]} onPress={follow} disabled={busy}>
                  <Icon name={p.i_follow ? 'checkmark' : 'person-add'} size={17} color={p.i_follow ? C.ink : '#fff'} />
                  <Text style={p.i_follow ? ui.btnGhostText : ui.btnText}>{p.i_follow ? 'Following' : p.follows_me ? 'Follow back' : 'Follow'}</Text>
                </Pressable>
                <Pressable style={[ui.btnGhost, { paddingHorizontal: 16 }]} onPress={() => setMenu('main')} accessibilityLabel="More"><Icon name="ellipsis-horizontal" size={20} color={C.ink} /></Pressable>
              </View>
            )}
          </View>
        }
        renderItem={({ item }) => (
          <PostCard post={item} onChange={(np) => setPosts((ps) => ps.map((x) => (x.id === np.id ? np : x)))}
            onRemoved={(rid) => (item.is_mine ? setPosts((ps) => ps.filter((x) => x.id !== rid)) : load())} />
        )}
        ListEmptyComponent={<Text style={[ui.muted, { textAlign: 'center', margin: 20 }]}>{p.blocked_by_me ? 'You blocked this person.' : 'No posts yet.'}</Text>}
      />
      <Sheet visible={menu === 'main'} onClose={() => setMenu(null)} options={[
        { label: `Report ${p.name}`, danger: true, onPress: () => setMenu('report') },
        { label: `Block ${p.name}`, danger: true, onPress: () => confirmBlock(p.name, p.id, load) },
      ]} />
      <Sheet visible={menu === 'report'} title={`Why are you reporting ${p.name}?`} onClose={() => setMenu(null)}
        options={REPORT_REASONS.map((r) => ({ label: r.label, onPress: () => sendReport('user', p.id, r.reason) }))} />
    </>
  );
}

function Count({ n, label, onPress }: { n: number; label: string; onPress?: () => void }) {
  return (
    <Pressable style={{ alignItems: 'center', flex: 1 }} onPress={onPress} disabled={!onPress}>
      <Text style={styles.n}>{n}</Text>
      <Text style={ui.muted}>{label}</Text>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  counts: { flexDirection: 'row', marginTop: 14, alignSelf: 'stretch' },
  n: { fontSize: 18, fontWeight: '800', color: C.ink },
  wide: { alignSelf: 'stretch', marginTop: 14 },
});
