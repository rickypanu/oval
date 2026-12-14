import { router, useFocusEffect } from 'expo-router';
import { useCallback, useRef, useState } from 'react';
import { ActivityIndicator, FlatList, Image, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import PostCard from '../../components/social/PostCard';
import Icon from '../../components/ui/Icon';
import { StoriesBar } from '../../components/social/Stories';
import { C, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { useSocial } from '../../lib/socialStore';
import { useAuth } from '../../lib/store';
import type { Post, Story } from '../../lib/types';

type Scope = 'following' | 'everyone';

export default function FeedScreen() {
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.user);
  const { unread, refresh: refreshUnread } = useSocial();
  const [scope, setScope] = useState<Scope>('following');
  const [posts, setPosts] = useState<Post[]>([]);
  const [stories, setStories] = useState<Story[]>([]);
  const [next, setNext] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const scopeRef = useRef(scope);
  scopeRef.current = scope;

  const load = useCallback(async (s: Scope, pull = false) => {
    if (pull) setRefreshing(true); else setLoading(true);
    setError(null);
    try {
      const [page, st] = await Promise.all([api.feed(s), api.stories().catch(() => [] as Story[])]);
      if (scopeRef.current !== s) return;
      setPosts(page.items);
      setNext(page.next);
      setStories(st);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load the feed');
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
    refreshUnread();
  }, [refreshUnread]);

  useFocusEffect(useCallback(() => { load(scopeRef.current); }, [load]));

  const more = async () => {
    if (!next || loading) return;
    setLoading(true);
    try {
      const page = await api.feed(scope, next);
      setPosts((p) => [...p, ...page.items.filter((x) => !p.some((y) => y.id === x.id))]);
      setNext(page.next);
    } catch { /* try again on next scroll */ } finally { setLoading(false); }
  };

  const switchScope = (s: Scope) => {
    if (s === scope) return;
    setScope(s);
    setPosts([]);
    setNext(null);
    load(s);
  };

  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <View style={[styles.header, { paddingTop: insets.top + 6 }]}>
        <Image source={require('../../../assets/logo-wordmark-light.png')} style={styles.logo} resizeMode="contain" />
        <View style={{ flex: 1 }} />
        <Pressable onPress={() => router.push('/people')} hitSlop={8} style={styles.icon} accessibilityLabel="Find people"><Icon name="search" size={23} color={C.ink} /></Pressable>
        <Pressable onPress={() => router.push('/notifications')} hitSlop={8} style={styles.icon} accessibilityLabel="Notifications">
          <Icon name="notifications-outline" size={24} color={C.ink} />
          {unread > 0 && <View style={styles.badge}><Text style={styles.badgeText}>{unread > 99 ? '99+' : unread}</Text></View>}
        </Pressable>
        <Pressable onPress={() => router.push('/compose')} hitSlop={8} style={[styles.icon, styles.plus]} accessibilityLabel="New post"><Icon name="add" size={22} color="#fff" /></Pressable>
      </View>
      <FlatList
        data={posts}
        keyExtractor={(p) => p.id}
        contentContainerStyle={{ paddingHorizontal: 12, paddingBottom: 24 }}
        refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => load(scope, true)} />}
        onEndReached={more}
        onEndReachedThreshold={0.6}
        ListHeaderComponent={
          <View>
            <StoriesBar stories={stories} meId={me?.id} />
            <View style={styles.scopes}>
              {(['following', 'everyone'] as Scope[]).map((s) => (
                <Pressable key={s} onPress={() => switchScope(s)} style={[ui.chip, scope === s && ui.chipOn]}>
                  <Text style={[ui.chipText, scope === s && ui.chipTextOn]}>{s === 'following' ? 'Following' : 'Everyone at PU'}</Text>
                </Pressable>
              ))}
            </View>
            {!!error && <Text style={ui.error}>{error}</Text>}
          </View>
        }
        renderItem={({ item }) => (
          <PostCard
            post={item}
            onChange={(np) => setPosts((ps) => ps.map((x) => (x.id === np.id ? np : x)))}
            onRemoved={(id) => setPosts((ps) => ps.filter((x) => x.id !== id && (x.user?.id !== item.user?.id || item.is_mine)))}
          />
        )}
        ListFooterComponent={loading && !refreshing ? <ActivityIndicator style={{ margin: 20 }} color={C.orange} /> : undefined}
        ListEmptyComponent={!loading ? (
          <View style={styles.empty}>
            <Text style={ui.h2}>{scope === 'following' ? 'Nothing here yet' : 'No posts at the ground yet'}</Text>
            <Text style={[ui.muted, { textAlign: 'center', marginTop: 6 }]}>
              {scope === 'following'
                ? 'Follow people who run at the ground, or post your own run from the Run tab after you finish.'
                : 'Be the first: finish a run and tap “Post to feed”.'}
            </Text>
            <View style={{ flexDirection: 'row', gap: 10, marginTop: 16 }}>
              <Pressable style={ui.btnGhost} onPress={() => router.push('/people')}><Text style={ui.btnGhostText}>Find people</Text></Pressable>
              {scope === 'following' && <Pressable style={ui.btn} onPress={() => switchScope('everyone')}><Text style={ui.btnText}>See everyone</Text></Pressable>}
            </View>
          </View>
        ) : undefined}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  header: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingBottom: 8, backgroundColor: '#fff', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  logo: { width: 100, height: 32 },
  icon: { marginLeft: 18 },
  plus: { width: 34, height: 34, borderRadius: 17, backgroundColor: C.orange, alignItems: 'center', justifyContent: 'center' },
  badge: { position: 'absolute', top: -5, right: -9, backgroundColor: C.red, borderRadius: 9, minWidth: 18, paddingHorizontal: 4, height: 18, alignItems: 'center', justifyContent: 'center' },
  badgeText: { color: '#fff', fontSize: 10, fontWeight: '800' },
  scopes: { flexDirection: 'row', gap: 8, marginBottom: 12 },
  empty: { alignItems: 'center', padding: 30 },
});
