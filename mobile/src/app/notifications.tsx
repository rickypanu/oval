import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { ActivityIndicator, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';

import Avatar from '../components/social/Avatar';
import Icon, { type IconName } from '../components/ui/Icon';
import { colors } from '../theme';
import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';
import { useSocial } from '../lib/socialStore';
import { fmtAgo } from '../lib/time';
import type { AppNotification } from '../lib/types';

const ICON: Record<string, { name: IconName; color: string }> = {
  follow: { name: 'person-add', color: colors.blue }, reaction: { name: 'heart', color: colors.red },
  comment: { name: 'chatbubble', color: colors.green }, reply: { name: 'arrow-undo', color: colors.green },
  mention: { name: 'at', color: colors.orange }, meetup_new: { name: 'calendar', color: colors.navy },
  meetup_going: { name: 'checkmark-circle', color: colors.green }, meetup_reminder: { name: 'alarm', color: colors.amber },
  meetup_cancelled: { name: 'close-circle', color: colors.red }, challenge_new: { name: 'flag', color: colors.orange },
};

export function openNotification(n: Pick<AppNotification, 'post_id' | 'meetup_id' | 'challenge_id' | 'actor' | 'type'>) {
  if (n.post_id) router.push(`/post/${n.post_id}`);
  else if (n.meetup_id) router.push(`/meetup/${n.meetup_id}`);
  else if (n.challenge_id) router.push(`/challenge/${n.challenge_id}`);
  else if (n.actor) router.push(`/user/${n.actor.id}`);
}

export default function Notifications() {
  const [items, setItems] = useState<AppNotification[] | null>(null);
  const [refreshing, setRefreshing] = useState(false);
  const clear = useSocial((s) => s.clear);

  const load = useCallback(async () => {
    try {
      const r = await api.notifications();
      setItems(r.items);
      if (r.unread) {
        await api.markRead().catch(() => {});
        clear();
      }
    } catch {
      setItems((i) => i ?? []);
    } finally {
      setRefreshing(false);
    }
  }, [clear]);
  useFocusEffect(useCallback(() => { load(); }, [load]));

  if (!items) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;
  return (
    <FlatList
      style={{ backgroundColor: C.bg }}
      data={items}
      keyExtractor={(n) => n.id}
      refreshControl={<RefreshControl refreshing={refreshing} onRefresh={() => { setRefreshing(true); load(); }} />}
      renderItem={({ item }) => (
        <Pressable style={[styles.row, !item.read && styles.unread]} onPress={() => openNotification(item)}>
          <View>
            <Avatar user={item.actor} size={42} />
            <View style={[styles.icon, { backgroundColor: (ICON[item.type] ?? { color: colors.muted }).color }]}>
              <Icon name={ICON[item.type]?.name ?? 'notifications'} size={11} color="#fff" />
            </View>
          </View>
          <View style={{ flex: 1, marginLeft: 12 }}>
            <Text style={styles.text}>{item.text}</Text>
            <Text style={styles.ago}>{fmtAgo(item.created_at)}</Text>
          </View>
        </Pressable>
      )}
      ListEmptyComponent={<View style={styles.center}><Icon name="notifications-off-outline" size={30} color={colors.faint} /><Text style={[ui.muted, { marginTop: 8 }]}>No notifications yet.</Text></View>}
    />
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 30 },
  row: { flexDirection: 'row', alignItems: 'center', padding: 14, backgroundColor: '#fff', borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: C.line },
  unread: { backgroundColor: '#fff6f2' },
  icon: { position: 'absolute', right: -4, bottom: -2, width: 20, height: 20, borderRadius: 10, alignItems: 'center', justifyContent: 'center', borderWidth: 2, borderColor: '#fff' },
  text: { color: C.text, fontSize: 15, lineHeight: 20 },
  ago: { color: C.muted, fontSize: 12, marginTop: 2 },
});
