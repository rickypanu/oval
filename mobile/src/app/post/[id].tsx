import { router, useLocalSearchParams } from 'expo-router';
import { type ComponentRef, useCallback, useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Alert, FlatList, KeyboardAvoidingView, Platform, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import Avatar from '../../components/social/Avatar';
import Icon from '../../components/ui/Icon';
import MentionText from '../../components/social/MentionText';
import PostCard from '../../components/social/PostCard';
import Sheet from '../../components/social/Sheet';
import { C, REACTIONS, REPORT_REASONS, ui } from '../../components/social/ui';
import { api } from '../../lib/api';
import { sendReport } from '../../lib/moderation';
import { useAuth } from '../../lib/store';
import { fmtAgo } from '../../lib/time';
import type { Comment, Post, ReactionType, UserCard } from '../../lib/types';

export default function PostScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const [post, setPost] = useState<Post | null>(null);
  const [comments, setComments] = useState<Comment[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [text, setText] = useState('');
  const [replyTo, setReplyTo] = useState<Comment | null>(null);
  const [sending, setSending] = useState(false);
  const [menuFor, setMenuFor] = useState<Comment | null>(null);
  const [reportFor, setReportFor] = useState<Comment | null>(null);
  const [who, setWho] = useState<{ user: UserCard; type: ReactionType }[] | null>(null);
  const input = useRef<ComponentRef<typeof TextInput>>(null);
  const me = useAuth((s) => s.user);

  const load = useCallback(async () => {
    try {
      const [p, c] = await Promise.all([api.post(id), api.comments(id)]);
      setPost(p);
      setComments(c);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not open the post');
    }
  }, [id]);
  useEffect(() => { load(); }, [load]);

  const send = async () => {
    const t = text.trim();
    if (!t) return;
    setSending(true);
    try {
      await api.addComment(id, t, replyTo?.id ?? null);
      setText('');
      setReplyTo(null);
      const c = await api.comments(id);
      setComments(c);
      setPost((p) => (p ? { ...p, comments: p.comments + 1 } : p));
    } catch (e) {
      Alert.alert('Could not send', e instanceof Error ? e.message : '');
    } finally {
      setSending(false);
    }
  };

  const reply = (c: Comment) => {
    setReplyTo(c);
    const handle = c.user?.username ? `@${c.user.username} ` : '';
    if (handle && !text.startsWith(handle)) setText(handle + text);
    setTimeout(() => input.current?.focus(), 50);
  };

  const remove = (c: Comment) => {
    Alert.alert('Delete this comment?', c.replies.length ? 'Its replies go too.' : '', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try { await api.deleteComment(c.id); load(); } catch (e) { Alert.alert('Could not delete', e instanceof Error ? e.message : ''); }
      } },
    ]);
  };

  if (error) return <View style={styles.center}><Text style={ui.muted}>{error}</Text></View>;
  if (!post) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;

  const row = (c: Comment, child = false) => (
    <Pressable key={c.id} onLongPress={() => setMenuFor(c)} style={[styles.comment, child && styles.child]}>
      <Pressable onPress={() => c.user && router.push(`/user/${c.user.id}`)}><Avatar user={c.user} size={child ? 26 : 32} /></Pressable>
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text style={styles.cName}>{c.user?.name ?? 'Runner'} <Text style={styles.cAgo}>{fmtAgo(c.created_at)}</Text></Text>
        <MentionText text={c.text} style={styles.cText} />
        <View style={{ flexDirection: 'row', gap: 16, marginTop: 4 }}>
          <Pressable onPress={() => reply(c)} hitSlop={6}><Text style={styles.cAct}>Reply</Text></Pressable>
          <Pressable onPress={() => setMenuFor(c)} hitSlop={6} accessibilityLabel="More"><Icon name="ellipsis-horizontal" size={16} color={C.muted} /></Pressable>
        </View>
      </View>
    </Pressable>
  );

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : 'height'} keyboardVerticalOffset={90}>
      <FlatList
        data={comments}
        keyExtractor={(c) => c.id}
        contentContainerStyle={{ padding: 12, paddingBottom: 20 }}
        ListHeaderComponent={
          <View>
            <PostCard post={post} full onChange={setPost} onRemoved={() => router.back()} />
            {post.total_reactions > 0 && (
              <Pressable onPress={() => api.reactions(post.id).then(setWho).catch(() => {})} style={{ marginBottom: 10 }}>
                <Text style={styles.link}>See who reacted ({post.total_reactions})</Text>
              </Pressable>
            )}
            <Text style={[ui.h2, { marginBottom: 8 }]}>Comments</Text>
          </View>
        }
        renderItem={({ item }) => (
          <View>
            {row(item)}
            {item.replies.map((r) => row(r, true))}
          </View>
        )}
        ListEmptyComponent={<Text style={ui.muted}>No comments yet. Say something nice!</Text>}
      />

      {replyTo && (
        <View style={styles.replying}>
          <Text style={ui.muted} numberOfLines={1}>Replying to {replyTo.user?.name ?? 'comment'}</Text>
          <Pressable onPress={() => setReplyTo(null)} hitSlop={8} accessibilityLabel="Cancel reply"><Icon name="close" size={18} color={C.muted} /></Pressable>
        </View>
      )}
      <View style={styles.bar}>
        <TextInput
          ref={input}
          style={[ui.input, { flex: 1, maxHeight: 110 }]}
          value={text}
          onChangeText={setText}
          placeholder={replyTo ? 'Write a reply…' : 'Add a comment… @username to tag'}
          multiline
          maxLength={500}
        />
        <Pressable onPress={send} disabled={sending || !text.trim()} style={[styles.send, (!text.trim() || sending) && { opacity: 0.4 }]}>
          {sending ? <ActivityIndicator color="#fff" /> : <><Icon name="send" size={16} color="#fff" /><Text style={styles.sendText}>Send</Text></>}
        </Pressable>
      </View>

      <Sheet
        visible={!!menuFor}
        onClose={() => setMenuFor(null)}
        options={menuFor ? [
          { label: 'Reply', onPress: () => reply(menuFor) },
          ...(menuFor.can_delete ? [{ label: 'Delete comment', danger: true, onPress: () => remove(menuFor) }] : []),
          ...(menuFor.user && menuFor.user.id !== me?.id ? [{ label: 'Report comment', danger: true, onPress: () => setReportFor(menuFor) }] : []),
        ] : []}
      />
      <Sheet
        visible={!!reportFor}
        title="Why are you reporting this comment?"
        onClose={() => setReportFor(null)}
        options={REPORT_REASONS.map((r) => ({ label: r.label, onPress: () => reportFor && sendReport('comment', reportFor.id, r.reason) }))}
      />
      <Sheet
        visible={!!who}
        title="Reactions"
        onClose={() => setWho(null)}
        options={(who ?? []).slice(0, 40).map((w) => ({
          label: `${REACTIONS.find((r) => r.type === w.type)?.emoji ?? ''}  ${w.user.name}`,
          onPress: () => router.push(`/user/${w.user.id}`),
        }))}
      />
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  link: { color: C.blue, fontWeight: '700' },
  comment: { flexDirection: 'row', paddingVertical: 8 },
  child: { marginLeft: 42 },
  cName: { fontWeight: '800', color: C.ink },
  cAgo: { fontWeight: '400', color: C.muted, fontSize: 12 },
  cText: { color: C.text, marginTop: 2, lineHeight: 20 },
  cAct: { color: C.muted, fontWeight: '700', fontSize: 12 },
  replying: { flexDirection: 'row', justifyContent: 'space-between', paddingHorizontal: 14, paddingVertical: 6, backgroundColor: C.soft },
  bar: { flexDirection: 'row', alignItems: 'flex-end', gap: 8, padding: 10, backgroundColor: '#fff', borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: C.line },
  send: { backgroundColor: C.orange, borderRadius: 14, paddingHorizontal: 14, height: 44, justifyContent: 'center', alignItems: 'center', flexDirection: 'row', gap: 6 },
  sendText: { color: '#fff', fontWeight: '800' },
});
