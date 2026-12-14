import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Alert, Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { api } from '../../lib/api';
import { fmtDuration, fmtPace } from '../../lib/format';
import { confirmBlock, sendReport } from '../../lib/moderation';
import { fmtAgo } from '../../lib/time';
import type { Post, ReactionType, RunPostSnapshot, WorkoutSnapshot } from '../../lib/types';
import Avatar from './Avatar';
import Icon from '../ui/Icon';
import { shadow } from '../../theme';
import MentionText from './MentionText';
import PhotoView from './PhotoView';
import RunMap from './RunMap';
import ShareCard from './ShareCard';
import Sheet, { type SheetOption } from './Sheet';
import { C, REACTIONS, REPORT_REASONS } from './ui';

const WIDTH = Dimensions.get('window').width;

/** One post in the feed: header, stats/map or photos, caption, reactions and comment count.
 *  Double-tap = ❤️, long-press the heart = pick 🔥 💪 👏. */
export default function PostCard({ post, onChange, onRemoved, full = false }: {
  post: Post; onChange?: (p: Post) => void; onRemoved?: (id: string) => void; full?: boolean;
}) {
  const [p, setP] = useState(post);
  const [menu, setMenu] = useState<null | 'main' | 'report'>(null);
  const [picker, setPicker] = useState(false);
  const [share, setShare] = useState(false);
  const lastTap = useRef(0);
  useEffect(() => setP(post), [post]);   // parent refreshed the feed

  const update = (np: Post) => { setP(np); onChange?.(np); };

  const react = async (type: ReactionType) => {
    const before = p;
    // optimistic
    const counts = { ...p.reactions };
    if (p.my_reaction) counts[p.my_reaction] = Math.max(0, counts[p.my_reaction] - 1);
    const mine = p.my_reaction === type ? null : type;
    if (mine) counts[mine] += 1;
    update({ ...p, reactions: counts, my_reaction: mine, total_reactions: Object.values(counts).reduce((a, b) => a + b, 0) });
    try {
      const r = await api.react(p.id, type);
      update({ ...before, ...r });
    } catch {
      update(before);
    }
  };

  const onMediaPress = () => {
    const now = Date.now();
    if (now - lastTap.current < 300) {
      if (p.my_reaction !== 'like') react('like');
      lastTap.current = 0;
    } else {
      lastTap.current = now;
      if (!full) setTimeout(() => { if (lastTap.current === now) router.push(`/post/${p.id}`); }, 320);
    }
  };

  const remove = () => {
    Alert.alert('Delete this post?', 'Its photos, reactions and comments go too.', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try { await api.deletePost(p.id); onRemoved?.(p.id); } catch (e) { Alert.alert('Could not delete', e instanceof Error ? e.message : ''); }
      } },
    ]);
  };

  const options: SheetOption[] = [
    ...(p.kind !== 'text' ? [{ label: 'Share picture', onPress: () => setShare(true) }] : []),
    ...(p.user && !p.is_mine ? [{ label: `View ${p.user.name}`, onPress: () => router.push(`/user/${p.user!.id}`) }] : []),
    ...(p.is_mine
      ? [{ label: 'Delete post', danger: true, onPress: remove }]
      : [
          { label: 'Report post', danger: true, onPress: () => setMenu('report') },
          ...(p.user ? [{ label: `Block ${p.user.name}`, danger: true, onPress: () => confirmBlock(p.user!.name, p.user!.id, () => onRemoved?.(p.id)) }] : []),
        ]),
  ];

  const top = REACTIONS.filter((r) => p.reactions[r.type] > 0).sort((a, b) => p.reactions[b.type] - p.reactions[a.type]).slice(0, 3);
  const myEmoji = REACTIONS.find((r) => r.type === p.my_reaction)?.emoji;

  return (
    <View style={styles.card}>
      <View style={styles.head}>
        <Pressable style={styles.who} onPress={() => p.user && router.push(`/user/${p.user.id}`)}>
          <Avatar user={p.user} size={38} />
          <View style={{ marginLeft: 10, flex: 1 }}>
            <Text style={styles.name} numberOfLines={1}>{p.user?.name ?? 'Runner'}</Text>
            <Text style={styles.sub}>{p.user?.username ? `@${p.user.username} · ` : ''}{fmtAgo(p.created_at)}{p.edited ? ' · edited' : ''}</Text>
          </View>
        </Pressable>
        <Pressable onPress={() => setMenu('main')} hitSlop={12} style={styles.more} accessibilityLabel="More"><Icon name="ellipsis-horizontal" size={20} color={C.muted} /></Pressable>
      </View>

      {p.hidden && <Text style={styles.hidden}>Hidden while the ground admin checks a report. Only you can see it.</Text>}

      <Pressable onPress={onMediaPress}>
        {p.kind === 'run' && p.snapshot && 'path' in p.snapshot ? <RunBlock s={p.snapshot} verified={p.verified} /> : null}
        {p.kind === 'workout' && p.snapshot && 'label' in p.snapshot ? <WorkoutBlock s={p.snapshot} verified={p.verified} /> : null}
        {p.photo_ids.length > 0 && (
          <ScrollView horizontal pagingEnabled showsHorizontalScrollIndicator={false} style={{ marginTop: p.kind === 'text' ? 0 : 8 }}>
            {p.photo_ids.map((id) => <PhotoView key={id} id={id} style={{ width: WIDTH - 24, height: WIDTH - 24 }} />)}
          </ScrollView>
        )}
        {p.photo_ids.length > 1 && <Text style={styles.count}>{p.photo_ids.length} photos · swipe</Text>}
      </Pressable>

      {!!p.caption && <MentionText text={p.caption} style={styles.caption} numberOfLines={full ? undefined : 4} />}

      <View style={styles.actions}>
        <Pressable onPress={() => react(p.my_reaction ?? 'like')} onLongPress={() => setPicker(true)} delayLongPress={250} style={styles.action} hitSlop={6}
          accessibilityLabel={p.my_reaction ? 'Remove reaction' : 'Like'} accessibilityRole="button">
          {myEmoji ? <Text style={styles.actionEmoji}>{myEmoji}</Text> : <Icon name="heart-outline" size={25} color={C.ink} />}
          <Text style={[styles.actionText, !!p.my_reaction && { color: C.orange }]}>{p.total_reactions || ''}</Text>
        </Pressable>
        <Pressable onPress={() => router.push(`/post/${p.id}`)} style={styles.action} hitSlop={6} accessibilityLabel="Comments">
          <Icon name="chatbubble-outline" size={23} color={C.ink} />
          <Text style={styles.actionText}>{p.comments || ''}</Text>
        </Pressable>
        {p.kind !== 'text' && (
          <Pressable onPress={() => setShare(true)} style={styles.action} hitSlop={6}>
            <Icon name="paper-plane-outline" size={23} color={C.ink} />
          </Pressable>
        )}
        <View style={{ flex: 1 }} />
        {top.length > 0 && <Text style={styles.top}>{top.map((r) => r.emoji).join('')}</Text>}
      </View>
      <Text style={styles.hint}>Hold the heart for 🔥 💪 👏</Text>

      <Modal visible={picker} transparent animationType="fade" onRequestClose={() => setPicker(false)}>
        <Pressable style={styles.pickerBackdrop} onPress={() => setPicker(false)}>
          <View style={styles.picker}>
            {REACTIONS.map((r) => (
              <Pressable key={r.type} onPress={() => { setPicker(false); react(r.type); }}
                style={[styles.pickItem, p.my_reaction === r.type && styles.pickOn]}>
                <Text style={styles.pickEmoji}>{r.emoji}</Text>
                <Text style={styles.pickCount}>{p.reactions[r.type] || ''}</Text>
              </Pressable>
            ))}
          </View>
        </Pressable>
      </Modal>

      <Sheet visible={menu === 'main'} options={options} onClose={() => setMenu(null)} />
      <Sheet
        visible={menu === 'report'}
        title="Why are you reporting this post?"
        options={REPORT_REASONS.map((r) => ({ label: r.label, onPress: () => sendReport('post', p.id, r.reason) }))}
        onClose={() => setMenu(null)}
      />
      {share && <ShareCard visible={share} onClose={() => setShare(false)} user={p.user} kind={p.kind} snapshot={p.snapshot} verified={p.verified} caption={p.caption} />}
    </View>
  );
}

export function RunBlock({ s, verified }: { s: RunPostSnapshot; verified: boolean }) {
  return (
    <View>
      <View style={styles.statsRow}>
        <Stat label="Distance" value={`${(s.distance_m / 1000).toFixed(2)} km`} />
        <Stat label="Time" value={fmtDuration(s.duration_s)} />
        <Stat label="Pace" value={fmtPace(s.avg_pace_s_per_km)} />
      </View>
      <View style={styles.statsRow}>
        <Stat label="Laps" value={String(s.laps)} />
        <Stat label="Best lap" value={s.best_lap_s ? fmtDuration(s.best_lap_s) : '–'} />
        <Stat label="Best 1 km" value={s.best_1k_s ? fmtDuration(s.best_1k_s) : '–'} />
      </View>
      <View style={styles.mapWrap}>
        <RunMap path={s.path} height={210} />
        {verified
          ? <View style={[styles.badge, styles.badgeOk]}><Icon name="shield-checkmark" size={13} color={C.green} /><Text style={[styles.badgeText, { color: C.green }]}>Verified at PU ground</Text></View>
          : <View style={[styles.badge, styles.badgeGps]}><Icon name="navigate-outline" size={12} color={C.muted} /><Text style={styles.badgeText}>GPS only</Text></View>}
      </View>
    </View>
  );
}

export function WorkoutBlock({ s, verified }: { s: WorkoutSnapshot; verified: boolean }) {
  const main = s.reps ? `${s.reps}` : s.duration_min ? `${s.duration_min}` : '';
  const unit = s.reps ? s.label : s.duration_min ? `min · ${s.label}` : s.label;
  return (
    <View style={styles.workout}>
      <Text style={styles.wBig}>{main}</Text>
      <Text style={styles.wUnit}>{unit}</Text>
      <View style={[styles.statsRow, { marginTop: 6 }]}>
        {s.sets ? <Stat label="Sets" value={String(s.sets)} light /> : null}
        {s.form_score != null ? <Stat label="Form" value={`${s.form_score}%`} light /> : null}
      </View>
      {verified && (
        <View style={[styles.badge, styles.badgeOk, { position: 'relative', alignSelf: 'center', marginTop: 8, top: 0, left: 0 }]}>
          <Icon name="videocam" size={13} color={C.green} /><Text style={[styles.badgeText, { color: C.green }]}>Counted by camera</Text>
        </View>
      )}
    </View>
  );
}

function Stat({ label, value, light }: { label: string; value: string; light?: boolean }) {
  return (
    <View style={styles.stat}>
      <Text style={[styles.statLabel, light && { color: '#8fa3c4' }]}>{label}</Text>
      <Text style={[styles.statValue, light && { color: '#fff' }]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: '#fff', borderRadius: 18, padding: 12, marginBottom: 12, ...shadow.sm },
  head: { flexDirection: 'row', alignItems: 'center', marginBottom: 10 },
  who: { flexDirection: 'row', alignItems: 'center', flex: 1 },
  name: { fontWeight: '800', color: C.ink, fontSize: 15 },
  sub: { color: C.muted, fontSize: 12 },
  more: { paddingHorizontal: 6 },
  moreText: { fontSize: 22, color: C.muted, fontWeight: '800' },
  hidden: { backgroundColor: '#fffaf0', color: '#9c4221', padding: 8, borderRadius: 8, marginBottom: 8, fontSize: 12 },
  statsRow: { flexDirection: 'row', marginBottom: 6 },
  stat: { flex: 1 },
  statLabel: { color: C.muted, fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  statValue: { color: C.ink, fontSize: 17, fontWeight: '800' },
  mapWrap: { borderRadius: 12, overflow: 'hidden', marginTop: 4 },
  badge: { position: 'absolute', top: 8, left: 8, flexDirection: 'row', alignItems: 'center', gap: 4, paddingHorizontal: 8, paddingVertical: 4, borderRadius: 10 },
  badgeText: { fontSize: 11, fontWeight: '800', color: C.muted },
  badgeOk: { backgroundColor: '#f0fff4', color: C.green },
  badgeGps: { backgroundColor: 'rgba(255,255,255,0.9)', color: C.muted },
  workout: { backgroundColor: C.navy, borderRadius: 12, padding: 16, alignItems: 'center' },
  wBig: { color: '#fff', fontSize: 44, fontWeight: '900' },
  wUnit: { color: C.orange, fontSize: 18, fontWeight: '800' },
  count: { color: C.muted, fontSize: 11, textAlign: 'center', marginTop: 4 },
  caption: { color: C.text, fontSize: 15, marginTop: 10, lineHeight: 21 },
  actions: { flexDirection: 'row', alignItems: 'center', marginTop: 10, gap: 18 },
  action: { flexDirection: 'row', alignItems: 'center', gap: 5 },
  actionEmoji: { fontSize: 20 },
  actionText: { color: C.muted, fontWeight: '700' },
  top: { fontSize: 15 },
  hint: { color: '#a0aec0', fontSize: 10, marginTop: 2 },
  pickerBackdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.25)', justifyContent: 'center', alignItems: 'center' },
  picker: { flexDirection: 'row', backgroundColor: '#fff', borderRadius: 30, padding: 8, gap: 6, elevation: 6 },
  pickItem: { alignItems: 'center', paddingHorizontal: 10, paddingVertical: 6, borderRadius: 20 },
  pickOn: { backgroundColor: '#fff1ec' },
  pickEmoji: { fontSize: 32 },
  pickCount: { fontSize: 11, color: C.muted, fontWeight: '700', minHeight: 14 },
});
