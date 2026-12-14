import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, KeyboardAvoidingView, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';

import PhotoView from '../components/social/PhotoView';
import Icon from '../components/ui/Icon';
import { RunBlock, WorkoutBlock } from '../components/social/PostCard';
import ShareCard from '../components/social/ShareCard';
import { C, ui } from '../components/social/ui';
import { api } from '../lib/api';
import { pickAndUploadPhotos } from '../lib/photos';
import { useAuth } from '../lib/store';
import type { PostDraft } from '../lib/types';

const MAX_PHOTOS = 6;

/** New post. With ?run=ID or ?workout=ID it starts from the auto-made draft (stats, map, verified badge). */
export default function Compose() {
  const { run, workout } = useLocalSearchParams<{ run?: string; workout?: string }>();
  const me = useAuth((s) => s.user);
  const [draft, setDraft] = useState<PostDraft | null>(null);
  const [loading, setLoading] = useState(!!(run || workout));
  const [caption, setCaption] = useState('');
  const [photos, setPhotos] = useState<string[]>([]);
  const [uploading, setUploading] = useState<string | null>(null);
  const [posting, setPosting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [share, setShare] = useState(false);

  useEffect(() => {
    if (!run && !workout) return;
    (run ? api.runDraft(run) : api.workoutDraft(workout!))
      .then((d) => {
        setDraft(d);
        setCaption(d.caption);
      })
      .catch((e) => setError(e instanceof Error ? e.message : 'Could not load the draft'))
      .finally(() => setLoading(false));
  }, [run, workout]);

  const addPhotos = async () => {
    setError(null);
    try {
      const ids = await pickAndUploadPhotos(MAX_PHOTOS - photos.length, (d, t) => setUploading(d < t ? `Uploading photo ${d + 1} of ${t}…` : null));
      setPhotos((p) => [...p, ...ids]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not add the photo');
    } finally {
      setUploading(null);
    }
  };

  const publish = async () => {
    if (!draft && !caption.trim() && !photos.length) {
      setError('Write something or add a photo');
      return;
    }
    setPosting(true);
    setError(null);
    try {
      const post = await api.createPost({
        kind: draft?.kind ?? 'text',
        run_id: draft?.run_id,
        workout_id: draft?.workout_id,
        caption: caption.trim(),
        photo_ids: photos,
      });
      router.replace(`/post/${post.id}`);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not post');
      setPosting(false);
    }
  };

  if (loading) return <View style={styles.center}><ActivityIndicator color={C.orange} /></View>;

  if (draft?.already_posted) {
    return (
      <View style={styles.center}>
        <Text style={ui.h2}>You already posted this</Text>
        <Pressable style={[ui.btn, { marginTop: 14 }]} onPress={() => router.replace(`/post/${draft.already_posted}`)}>
          <Text style={ui.btnText}>Open the post</Text>
        </Pressable>
      </View>
    );
  }

  return (
    <KeyboardAvoidingView style={{ flex: 1, backgroundColor: C.bg }} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
      <ScrollView contentContainerStyle={{ padding: 14, paddingBottom: 40 }} keyboardShouldPersistTaps="handled">
        {draft?.kind === 'run' && 'path' in draft.snapshot && (
          <View style={ui.card}><RunBlock s={draft.snapshot} verified={draft.verified} /></View>
        )}
        {draft?.kind === 'workout' && 'label' in draft.snapshot && (
          <View style={{ marginBottom: 10 }}><WorkoutBlock s={draft.snapshot} verified={draft.verified} /></View>
        )}
        {draft && !draft.verified && draft.kind === 'run' && (
          <Text style={[ui.muted, { marginBottom: 10, fontSize: 12 }]}>
            No “Verified” badge: the step counter didn’t confirm this run (GPS only). It still posts normally.
          </Text>
        )}

        <TextInput
          style={[ui.input, styles.caption]}
          value={caption}
          onChangeText={setCaption}
          placeholder={draft ? 'Say something about it… tag friends with @username' : 'What’s happening at the ground?'}
          multiline
          maxLength={1000}
          autoFocus={!draft}
        />
        <Text style={styles.counter}>{caption.length}/1000</Text>

        <View style={styles.photos}>
          {photos.map((id) => (
            <View key={id}>
              <PhotoView id={id} style={styles.thumb} />
              <Pressable style={styles.remove} onPress={() => setPhotos((p) => p.filter((x) => x !== id))} hitSlop={8}>
                <Icon name="close" size={14} color="#fff" />
              </Pressable>
            </View>
          ))}
          {photos.length < MAX_PHOTOS && (
            <Pressable style={[styles.thumb, styles.add]} onPress={addPhotos} disabled={!!uploading}>
              {uploading ? <ActivityIndicator color={C.orange} /> : <><Icon name="camera-outline" size={26} color={C.orange} /><Text style={styles.addText}>Photo</Text></>}
            </Pressable>
          )}
        </View>
        {!!uploading && <Text style={ui.muted}>{uploading}</Text>}
        {!!error && <Text style={ui.error}>{error}</Text>}

        <Pressable style={[ui.btn, { marginTop: 18 }, (posting || !!uploading) && { opacity: 0.6 }]} onPress={publish} disabled={posting || !!uploading}>
          {posting ? <ActivityIndicator color="#fff" /> : <Text style={ui.btnText}>Post</Text>}
        </Pressable>
        {draft && (
          <Pressable style={[ui.btnGhost, { marginTop: 10 }]} onPress={() => setShare(true)}>
            <Text style={ui.btnGhostText}>Share picture to Instagram / WhatsApp</Text>
          </Pressable>
        )}
        <Pressable style={{ marginTop: 14, alignItems: 'center' }} onPress={() => (caption || photos.length
          ? Alert.alert('Discard this post?', '', [{ text: 'Keep editing', style: 'cancel' }, { text: 'Discard', style: 'destructive', onPress: () => router.back() }])
          : router.back())}>
          <Text style={ui.muted}>Not now</Text>
        </Pressable>
      </ScrollView>
      {share && draft && (
        <ShareCard visible onClose={() => setShare(false)} user={me ? { id: me.id, name: me.name, username: me.username, avatar_color: me.avatar_color } : null}
          kind={draft.kind} snapshot={draft.snapshot} verified={draft.verified} caption={caption} />
      )}
    </KeyboardAvoidingView>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  caption: { minHeight: 100, textAlignVertical: 'top' },
  counter: { alignSelf: 'flex-end', color: C.muted, fontSize: 11, marginTop: 4 },
  photos: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 10 },
  thumb: { width: 96, height: 96, borderRadius: 10 },
  add: { borderWidth: 2, borderStyle: 'dashed', borderColor: '#cbd5e0', alignItems: 'center', justifyContent: 'center' },
  addPlus: { fontSize: 26, color: C.orange },
  addText: { color: C.muted, fontSize: 12 },
  remove: { position: 'absolute', top: 4, right: 4, backgroundColor: 'rgba(0,0,0,0.6)', borderRadius: 11, width: 22, height: 22, alignItems: 'center', justifyContent: 'center' },
  removeText: { color: '#fff', fontSize: 12, fontWeight: '800' },
});
