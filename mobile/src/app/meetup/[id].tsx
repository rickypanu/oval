import { router, Stack, useLocalSearchParams } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import Avatar from '../../components/social/Avatar';
import Icon from '../../components/ui/Icon';
import Sheet from '../../components/social/Sheet';
import { C, REPORT_REASONS, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { sendReport } from '../../lib/moderation';
import { fmtAgo, fmtWhen } from '../../lib/time';
import type { ChatMessage, Meetup } from '../../lib/types';

/** One group run: Going / Maybe, who's coming, and the group chat (only for people who RSVP'd). */
export default function MeetupScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [m, setM] = useState<Meetup | null>(null);
  const [msgs, setMsgs] = useState<ChatMessage[]>([]);
  const [text, setText] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [report, setReport] = useState<{ type: 'meetup' | 'message'; id: string } | null>(null);
  const [msgMenu, setMsgMenu] = useState<ChatMessage | null>(null);
  const list = useRef<FlatList<ChatMessage>>(null);
  const lastId = useRef<string | null>(null);

  const load = useCallback(() => {
    api.meetup(id).then(setM).catch((e) => setError(e instanceof Error ? e.message : 'Could not load'));
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const inChat = !!m?.my_rsvp && !m.cancelled;
  const poll = useCallback(async () => {
    try {
      const fresh = await api.meetupMessages(id, lastId.current);
      if (fresh.length) {
        lastId.current = fresh[fresh.length - 1].id;
        setMsgs((ms) => [...ms, ...fresh.filter((f) => !ms.some((x) => x.id === f.id))]);
        setTimeout(() => list.current?.scrollToEnd({ animated: true }), 80);
      }
    } catch { /* next poll */ }
  }, [id]);
  useEffect(() => {
    if (!inChat) return;
    poll();
    const t = setInterval(poll, 5000);
    return () => clearInterval(t);
  }, [inChat, poll]);

  const rsvp = async (status: 'going' | 'maybe' | 'none') => {
    if (!m) return;
    setBusy(true);
    try { setM(await api.rsvp(m.id, m.my_rsvp === status ? 'none' : status)); }
    catch (e) { Alert.alert('Could not update', e instanceof Error ? e.message : ''); }
    finally { setBusy(false); }
  };
  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setText('');
    try { await api.sendMeetupMessage(id, t); poll(); }
    catch (e) { setText(t); Alert.alert('Could not send', e instanceof Error ? e.message : ''); }
  };
  const cancel = () => Alert.alert('Cancel this meetup?', 'Everyone who is going gets a notification.', [
    { text: 'Keep it', style: 'cancel' },
    { text: 'Cancel meetup', style: 'destructive', onPress: async () => {
      try { await api.cancelMeetup(id); load(); } catch (e) { Alert.alert('Could not cancel', e instanceof Error ? e.message : ''); }
    } },
  ]);

  if (error) return <View style={styles.center}><Text style={ui.muted}>{error}</Text></View>;
  if (!m) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;

  const header = (
    <View>
      <View style={ui.card}>
        <Text style={styles.when}>{m.cancelled ? 'CANCELLED · ' : ''}{fmtWhen(m.starts_at).toUpperCase()}</Text>
        <Text style={[ui.h1, { marginTop: 4 }]}>{m.title}</Text>
        <Text style={ui.muted}>{m.track_name ?? 'PU ground'}{m.target_laps ? ` · ${m.target_laps} laps` : ''} · hosted by {m.is_host ? 'you' : m.host?.name}</Text>
        {!!m.note && <Text style={styles.note}>{m.note}</Text>}
        {!m.cancelled && (
          <View style={{ flexDirection: 'row', gap: 10, marginTop: 12 }}>
            <Pressable style={[m.my_rsvp === 'going' ? ui.btn : ui.btnGhost, { flex: 1 }]} onPress={() => rsvp('going')} disabled={busy || m.is_host}>
              <Icon name={m.my_rsvp === 'going' ? 'checkmark-circle' : 'checkmark-circle-outline'} size={18} color={m.my_rsvp === 'going' ? '#fff' : C.ink} />
              <Text style={m.my_rsvp === 'going' ? ui.btnText : ui.btnGhostText}>Going</Text>
            </Pressable>
            {!m.is_host && (
              <Pressable style={[m.my_rsvp === 'maybe' ? ui.btn : ui.btnGhost, { flex: 1 }]} onPress={() => rsvp('maybe')} disabled={busy}>
                <Text style={m.my_rsvp === 'maybe' ? ui.btnText : ui.btnGhostText}>Maybe</Text>
              </Pressable>
            )}
            <Pressable style={[ui.btnGhost, { paddingHorizontal: 14 }]}
              onPress={() => (m.is_host ? cancel() : setReport({ type: 'meetup', id: m.id }))}>
              <Text style={[ui.btnGhostText, { color: C.red }]}>{m.is_host ? 'Cancel' : 'Report'}</Text>
            </Pressable>
          </View>
        )}
        {!m.cancelled && <Text style={[ui.muted, { fontSize: 12, marginTop: 8 }]}>You’ll get a reminder 30 minutes before.</Text>}
      </View>
      <View style={ui.card}>
        <Text style={ui.h2}>{m.going.length} going{m.maybe.length ? ` · ${m.maybe.length} maybe` : ''}</Text>
        <View style={styles.people}>
          {[...m.going, ...m.maybe].map((u) => (
            <Pressable key={u.id} style={styles.person} onPress={() => router.push(`/user/${u.id}`)}>
              <Avatar user={u} size={40} />
              <Text style={styles.pName} numberOfLines={1}>{u.name.split(' ')[0]}</Text>
              {m.maybe.some((x) => x.id === u.id) && <Text style={styles.maybe}>maybe</Text>}
            </Pressable>
          ))}
        </View>
      </View>
      <Text style={[ui.h2, { marginVertical: 8 }]}>Group chat</Text>
      {!inChat && <Text style={ui.muted}>{m.cancelled ? 'This meetup was cancelled.' : 'Tap Going or Maybe to join the chat.'}</Text>}
    </View>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={90}>
      <Stack.Screen options={{ title: 'Meetup' }} />
      <FlatList
        ref={list}
        data={inChat ? msgs : []}
        keyExtractor={(x) => x.id}
        contentContainerStyle={{ padding: 12 }}
        ListHeaderComponent={header}
        renderItem={({ item }) => (
          <Pressable onLongPress={() => !item.is_mine && setMsgMenu(item)} style={[styles.msg, item.is_mine && styles.msgMine]}>
            {!item.is_mine && <Avatar user={item.user} size={26} />}
            <View style={[styles.bubble, item.is_mine && styles.bubbleMine]}>
              {!item.is_mine && <Text style={styles.msgName}>{item.user?.name}</Text>}
              <Text style={[styles.msgText, item.is_mine && { color: '#fff' }]}>{item.text}</Text>
              <Text style={[styles.msgAgo, item.is_mine && { color: '#ffd9cc' }]}>{fmtAgo(item.created_at)}</Text>
            </View>
          </Pressable>
        )}
        ListEmptyComponent={inChat ? <Text style={ui.muted}>No messages yet. Say hi!</Text> : undefined}
      />
      {inChat && (
        <View style={styles.bar}>
          <TextInput style={[ui.input, { flex: 1 }]} value={text} onChangeText={setText} placeholder="Message the group…" maxLength={500} onSubmitEditing={send} returnKeyType="send" />
          <Pressable onPress={send} style={[styles.send, !text.trim() && { opacity: 0.4 }]} disabled={!text.trim()}>
            <Icon name="send" size={18} color="#fff" />
          </Pressable>
        </View>
      )}
      <Sheet visible={!!msgMenu} onClose={() => setMsgMenu(null)} options={msgMenu ? [
        { label: 'Report message', danger: true, onPress: () => setReport({ type: 'message', id: msgMenu.id }) },
      ] : []} />
      <Sheet visible={!!report} title="Why are you reporting this?" onClose={() => setReport(null)}
        options={REPORT_REASONS.map((r) => ({ label: r.label, onPress: () => report && sendReport(report.type, report.id, r.reason) }))} />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  when: { color: C.orange, fontWeight: '800', fontSize: 12 },
  note: { color: C.text, marginTop: 8, lineHeight: 20 },
  people: { flexDirection: 'row', flexWrap: 'wrap', marginTop: 10 },
  person: { width: 64, alignItems: 'center', marginBottom: 10 },
  pName: { fontSize: 12, color: C.text, marginTop: 4, maxWidth: 60 },
  maybe: { fontSize: 10, color: C.muted },
  msg: { flexDirection: 'row', alignItems: 'flex-end', marginBottom: 8, gap: 6 },
  msgMine: { justifyContent: 'flex-end' },
  bubble: { backgroundColor: '#fff', borderRadius: 14, padding: 10, maxWidth: '78%', borderWidth: 1, borderColor: C.line },
  bubbleMine: { backgroundColor: C.orange, borderColor: C.orange },
  msgName: { fontWeight: '800', color: C.ink, fontSize: 12 },
  msgText: { color: C.text, fontSize: 15 },
  msgAgo: { color: C.muted, fontSize: 10, marginTop: 2, alignSelf: 'flex-end' },
  bar: { flexDirection: 'row', gap: 8, padding: 10, backgroundColor: '#fff', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  send: { backgroundColor: C.orange, borderRadius: 12, paddingHorizontal: 16, justifyContent: 'center' },
  sendText: { color: '#fff', fontWeight: '800' },
});
