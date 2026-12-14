import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import Avatar from '../components/social/Avatar';
import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';
import type { PersonRow } from '../lib/types';

/** People search. ?list=followers|following&user=ID shows a list instead; ?list=blocked shows who you blocked. */
export default function People() {
  const params = useLocalSearchParams<{ q?: string; list?: 'followers' | 'following' | 'blocked'; user?: string; title?: string }>();
  const [q, setQ] = useState(params.q ?? '');
  const [rows, setRows] = useState<PersonRow[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const list = params.list;

  useEffect(() => {
    if (!list) return;
    setLoading(true);
    const p = list === 'blocked'
      ? api.blocked().then((us) => us.map((u) => ({ ...u, i_follow: false, is_me: false })))
      : list === 'followers' ? api.followers(params.user!) : api.following(params.user!);
    p.then(setRows).catch((e) => setError(e instanceof Error ? e.message : 'Could not load')).finally(() => setLoading(false));
  }, [list, params.user]);

  useEffect(() => {
    if (list) return;
    const term = q.trim().replace(/^@/, '');
    if (term.length < 2) { setRows([]); return; }
    setLoading(true);
    const t = setTimeout(() => {
      api.searchUsers(term).then(setRows).catch(() => setRows([])).finally(() => setLoading(false));
    }, 300);
    return () => clearTimeout(t);
  }, [q, list]);

  const toggle = async (r: PersonRow) => {
    setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, i_follow: !x.i_follow } : x)));
    try {
      if (r.i_follow) await api.unfollow(r.id); else await api.follow(r.id);
    } catch {
      setRows((rs) => rs.map((x) => (x.id === r.id ? { ...x, i_follow: r.i_follow } : x)));
    }
  };
  const unblock = async (r: PersonRow) => {
    try { await api.unblock(r.id); setRows((rs) => rs.filter((x) => x.id !== r.id)); } catch (e) { setError(e instanceof Error ? e.message : ''); }
  };

  const title = list === 'blocked' ? 'Blocked people' : list ? (params.title ?? (list === 'followers' ? 'Followers' : 'Following')) : 'Find people';
  return (
    <View style={{ flex: 1, backgroundColor: C.bg }}>
      <Stack.Screen options={{ title }} />
      {!list && (
        <View style={{ padding: 12 }}>
          <TextInput style={ui.input} value={q} onChangeText={setQ} placeholder="Search by name or @username" autoFocus autoCapitalize="none" autoCorrect={false} />
        </View>
      )}
      {!!error && <Text style={[ui.error, { marginHorizontal: 14 }]}>{error}</Text>}
      <FlatList
        data={rows}
        keyExtractor={(r) => r.id}
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <Pressable style={styles.row} onPress={() => list !== 'blocked' && router.push(`/user/${item.id}`)}>
            <Avatar user={item} size={42} />
            <View style={{ flex: 1, marginLeft: 12 }}>
              <Text style={styles.name}>{item.name}{item.is_me ? ' (you)' : ''}</Text>
              {!!item.username && <Text style={ui.muted}>@{item.username}</Text>}
            </View>
            {list === 'blocked' ? (
              <Pressable style={[ui.chip]} onPress={() => unblock(item)}><Text style={ui.chipText}>Unblock</Text></Pressable>
            ) : !item.is_me ? (
              <Pressable style={[ui.chip, !item.i_follow && { backgroundColor: C.orange }]} onPress={() => toggle(item)}>
                <Text style={[ui.chipText, !item.i_follow && { color: '#fff' }]}>{item.i_follow ? 'Following' : 'Follow'}</Text>
              </Pressable>
            ) : null}
          </Pressable>
        )}
        ListEmptyComponent={loading ? <ActivityIndicator style={{ margin: 20 }} color={C.orange} /> : (
          <Text style={[ui.muted, { textAlign: 'center', margin: 24 }]}>
            {list === 'blocked' ? 'You haven’t blocked anyone.' : list ? 'Nobody here yet.' : q.trim().length < 2 ? 'Type at least 2 letters.' : 'No one found.'}
          </Text>
        )}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', paddingHorizontal: 14, paddingVertical: 10, backgroundColor: '#fff', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  name: { fontWeight: '800', color: C.ink, fontSize: 15 },
});
