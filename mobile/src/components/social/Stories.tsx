import { router } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { Dimensions, Modal, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';

import { fmtAgo } from '../../lib/time';
import type { Story } from '../../lib/types';
import Avatar from './Avatar';
import Icon from '../ui/Icon';
import MentionText from './MentionText';
import PhotoView from './PhotoView';
import { RunBlock, WorkoutBlock } from './PostCard';
import { C } from './ui';

const { width: W } = Dimensions.get('window');
const STORY_MS = 5000;

/** Row of story rings. LIVE (red) = running at the ground now: tap to follow them on the 3D ground. */
export function StoriesBar({ stories, meId }: { stories: Story[]; meId?: string }) {
  const [open, setOpen] = useState<number | null>(null);
  if (!stories.length) return null;
  const tap = (i: number) => {
    const s = stories[i];
    if (s.live) {
      router.navigate({ pathname: '/', params: { follow: s.user.id, t: String(Date.now()) } });
    } else {
      setOpen(i);
    }
  };
  const viewable = stories.filter((s) => !s.live || s.items.length);
  return (
    <>
      <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={styles.bar}>
        {stories.map((s, i) => (
          <Pressable key={s.user.id} style={styles.item} onPress={() => tap(i)}
            onLongPress={() => s.live && s.items.length ? setOpen(i) : undefined}>
            <Avatar user={s.user} size={56} ring={s.live ? 'live' : 'new'} />
            <Text style={styles.name} numberOfLines={1}>{s.user.id === meId ? 'You' : s.user.name.split(' ')[0]}</Text>
            {s.live && s.run && <Text style={styles.live}>{s.run.laps} {s.run.laps === 1 ? 'lap' : 'laps'}</Text>}
          </Pressable>
        ))}
      </ScrollView>
      {open !== null && (
        <StoryViewer
          stories={viewable}
          start={Math.max(0, viewable.indexOf(stories[open]))}
          onClose={() => setOpen(null)}
        />
      )}
    </>
  );
}

function StoryViewer({ stories, start, onClose }: { stories: Story[]; start: number; onClose: () => void }) {
  const [si, setSi] = useState(start);
  const [ii, setIi] = useState(0);
  const [paused, setPaused] = useState(false);
  const [progress, setProgress] = useState(0);
  const t0 = useRef(Date.now());

  const story = stories[si];
  const item = story?.items[ii];

  const next = () => {
    if (!story) return onClose();
    if (ii + 1 < story.items.length) { setIi(ii + 1); return; }
    if (si + 1 < stories.length) { setSi(si + 1); setIi(0); return; }
    onClose();
  };
  const prev = () => {
    if (ii > 0) { setIi(ii - 1); return; }
    if (si > 0) { setSi(si - 1); setIi(0); }
  };

  useEffect(() => { t0.current = Date.now(); setProgress(0); }, [si, ii]);
  useEffect(() => {
    if (paused) return;
    const start = Date.now() - progress * STORY_MS;
    const id = setInterval(() => {
      const f = (Date.now() - start) / STORY_MS;
      if (f >= 1) { clearInterval(id); next(); } else setProgress(f);
    }, 80);
    return () => clearInterval(id);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [si, ii, paused]);

  if (!story || !item) return null;
  return (
    <Modal visible animationType="fade" onRequestClose={onClose}>
      <View style={styles.viewer}>
        <View style={styles.bars}>
          {story.items.map((_, k) => (
            <View key={k} style={styles.track}>
              <View style={[styles.fill, { width: `${(k < ii ? 1 : k === ii ? progress : 0) * 100}%` }]} />
            </View>
          ))}
        </View>
        <View style={styles.vHead}>
          <Pressable style={{ flexDirection: 'row', alignItems: 'center', flex: 1 }}
            onPress={() => { onClose(); router.push(`/user/${story.user.id}`); }}>
            <Avatar user={story.user} size={34} />
            <Text style={styles.vName}>{story.user.name}</Text>
            <Text style={styles.vAgo}>{fmtAgo(item.created_at)}</Text>
          </Pressable>
          {story.live && (
            <Pressable style={styles.watch} onPress={() => { onClose(); router.navigate({ pathname: '/', params: { follow: story.user.id, t: String(Date.now()) } }); }}>
              <View style={styles.liveDotW} /><Text style={styles.watchText}>Watch live</Text>
            </Pressable>
          )}
          <Pressable onPress={onClose} hitSlop={14} accessibilityLabel="Close"><Icon name="close" size={26} color="#fff" /></Pressable>
        </View>

        <View style={styles.body}>
          {item.photo_ids[0] ? <PhotoView id={item.photo_ids[0]} style={{ width: W, height: W * 1.15 }} /> : null}
          {!item.photo_ids[0] && item.kind === 'run' && item.snapshot && 'path' in item.snapshot && (
            <View style={styles.inner}><RunBlock s={item.snapshot} verified={item.verified} /></View>
          )}
          {!item.photo_ids[0] && item.kind === 'workout' && item.snapshot && 'label' in item.snapshot && (
            <View style={{ paddingHorizontal: 16 }}><WorkoutBlock s={item.snapshot} verified={item.verified} /></View>
          )}
          {!!item.caption && <MentionText text={item.caption} style={styles.vCaption} numberOfLines={5} />}
        </View>

        {/* tap zones: left = back, right = next, hold = pause */}
        <View style={styles.zones} pointerEvents="box-none">
          <Pressable style={{ flex: 1 }} onPress={prev} onPressIn={() => setPaused(true)} onPressOut={() => setPaused(false)} />
          <Pressable style={{ flex: 2 }} onPress={next} onPressIn={() => setPaused(true)} onPressOut={() => setPaused(false)} />
        </View>
        <Pressable style={styles.open} onPress={() => { onClose(); router.push(`/post/${item.id}`); }}>
          <Text style={styles.openText}>Open post · {item.total_reactions} reactions · {item.comments} comments</Text>
        </Pressable>
      </View>
    </Modal>
  );
}

const styles = StyleSheet.create({
  bar: { paddingHorizontal: 12, paddingVertical: 10, gap: 14 },
  item: { alignItems: 'center', width: 70 },
  name: { fontSize: 12, color: C.text, marginTop: 8, maxWidth: 70 },
  live: { fontSize: 10, color: C.red, fontWeight: '800' },
  viewer: { flex: 1, backgroundColor: '#0b1526', paddingTop: 36 },
  bars: { flexDirection: 'row', gap: 4, paddingHorizontal: 10 },
  track: { flex: 1, height: 3, borderRadius: 2, backgroundColor: 'rgba(255,255,255,0.3)', overflow: 'hidden' },
  fill: { height: 3, backgroundColor: '#fff' },
  vHead: { flexDirection: 'row', alignItems: 'center', padding: 12, zIndex: 3 },
  vName: { color: '#fff', fontWeight: '800', marginLeft: 10 },
  vAgo: { color: '#a0aec0', marginLeft: 8, fontSize: 12 },
  watch: { backgroundColor: C.red, borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5, marginRight: 14, flexDirection: 'row', alignItems: 'center', gap: 6 },
  liveDotW: { width: 7, height: 7, borderRadius: 4, backgroundColor: '#fff' },
  watchText: { color: '#fff', fontWeight: '800', fontSize: 12 },
  close: { color: '#fff', fontSize: 22 },
  body: { flex: 1, justifyContent: 'center' },
  inner: { backgroundColor: '#fff', marginHorizontal: 12, borderRadius: 14, padding: 12 },
  vCaption: { color: '#fff', fontSize: 16, padding: 16, lineHeight: 22 },
  zones: { position: 'absolute', left: 0, right: 0, top: 90, bottom: 70, flexDirection: 'row' },
  open: { padding: 18, alignItems: 'center' },
  openText: { color: '#cbd5e0', fontWeight: '700' },
});
