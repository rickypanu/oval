import { router, useLocalSearchParams } from 'expo-router';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Alert, PermissionsAndroid, Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { api } from '../lib/api';
import { EXERCISES, RepCounter, type ExerciseId, type RepState } from '../lib/reps/counter';
import { poseHtml } from '../lib/reps/poseHtml';

type WebMsg =
  | { type: 'ready' }
  | { type: 'error'; message: string }
  | { type: 'pose'; t: number; aspect: number; lm: [number, number, number][] | null };

export default function CameraCounter() {
  const params = useLocalSearchParams<{ exercise?: string }>();
  const exercise: ExerciseId = (params.exercise && params.exercise in EXERCISES ? params.exercise : 'pushups') as ExerciseId;
  const info = EXERCISES[exercise];

  const [facing, setFacing] = useState<'user' | 'environment'>('user');
  const [permission, setPermission] = useState<'checking' | 'granted' | 'denied'>(Platform.OS === 'android' ? 'checking' : 'granted');
  const [ready, setReady] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [state, setState] = useState<RepState>({
    reps: 0, phase: 'waiting', message: info.setup, metric: null, tracking: false,
    lastRepScore: null, lastRepTip: null, avgScore: null, repScores: [],
  });
  const [saving, setSaving] = useState(false);
  const counter = useRef(new RepCounter(exercise));
  const html = useMemo(() => poseHtml(facing), [facing]);

  useEffect(() => {
    if (Platform.OS !== 'android') return;
    PermissionsAndroid.request(PermissionsAndroid.PERMISSIONS.CAMERA).then((r) =>
      setPermission(r === PermissionsAndroid.RESULTS.GRANTED ? 'granted' : 'denied'),
    );
  }, []);

  const onMessage = (e: WebViewMessageEvent) => {
    let msg: WebMsg;
    try {
      msg = JSON.parse(e.nativeEvent.data);
    } catch {
      return;
    }
    if (msg.type === 'ready') setReady(true);
    else if (msg.type === 'error') setError(msg.message);
    else if (msg.type === 'pose') {
      const lm = msg.lm ? msg.lm.map(([x, y, v]) => ({ x, y, v })) : null;
      setState(counter.current.push({ t: msg.t, aspect: msg.aspect, lm }));
    }
  };

  const save = async () => {
    if (state.reps === 0) return router.back();
    setSaving(true);
    try {
      const w = await api.logWorkout({
        type: exercise, reps: state.reps, sets: 1, source: 'camera',
        form_score: state.avgScore ?? undefined,
        rep_scores: state.repScores.length === state.reps ? state.repScores : undefined,
      });
      Alert.alert('Saved', `${state.reps} reps counted. Post it to the feed?`, [
        { text: 'Not now', style: 'cancel', onPress: () => router.back() },
        { text: 'Post', onPress: () => router.replace({ pathname: '/compose', params: { workout: w.id } }) },
      ], { cancelable: false });
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Try again');
    } finally {
      setSaving(false);
    }
  };

  const reset = () => {
    counter.current.reset();
    setState((s) => ({ ...s, reps: 0, phase: 'waiting', lastRepScore: null, lastRepTip: null, avgScore: null, repScores: [] }));
  };

  if (permission === 'denied') {
    return (
      <View style={styles.center}>
        <Text style={styles.white}>Camera permission is needed to count reps. You can still log them manually.</Text>
        <Pressable style={styles.btn} onPress={() => router.back()}><Text style={styles.btnText}>Back</Text></Pressable>
      </View>
    );
  }

  return (
    <View style={styles.wrap}>
      {permission === 'granted' && (
        <WebView
          key={facing}
          source={{ html, baseUrl: 'https://localhost/' }}
          originWhitelist={['*']}
          onMessage={onMessage}
          javaScriptEnabled
          allowsInlineMediaPlayback
          mediaPlaybackRequiresUserAction={false}
          mediaCapturePermissionGrantType="grant"
          style={styles.web}
        />
      )}

      <View style={styles.top} pointerEvents="box-none">
        <Text style={styles.title}>{info.label}</Text>
        <Text style={styles.setup}>{info.setup}</Text>
      </View>

      <View style={styles.counter} pointerEvents="none">
        <Text style={styles.reps}>{state.reps}</Text>
        <Text style={[styles.msg, !state.tracking && styles.msgWarn]}>
          {error ? `Error: ${error}` : !ready ? 'Starting camera and pose model…' : state.message}
        </Text>
        {!ready && !error && <ActivityIndicator color="#fff" style={{ marginTop: 8 }} />}
        {state.lastRepScore !== null && (
          <View style={styles.form}>
            <Text style={[styles.formScore, { color: scoreColor(state.lastRepScore) }]}>Form {state.lastRepScore}</Text>
            <Text style={styles.formSub}>
              {state.lastRepTip ? state.lastRepTip : 'Great rep!'} · avg {state.avgScore}
            </Text>
          </View>
        )}
      </View>

      <View style={styles.bottom}>
        <Pressable style={[styles.btn, styles.ghost]} onPress={() => setFacing((f) => (f === 'user' ? 'environment' : 'user'))}>
          <Text style={styles.btnText}>Flip</Text>
        </Pressable>
        <Pressable style={[styles.btn, styles.ghost]} onPress={reset}>
          <Text style={styles.btnText}>Reset</Text>
        </Pressable>
        <Pressable style={[styles.btn, { flex: 1.6 }]} onPress={save} disabled={saving}>
          {saving ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>{state.reps ? `Save ${state.reps} reps` : 'Close'}</Text>}
        </Pressable>
      </View>
    </View>
  );
}

const scoreColor = (s: number) => (s >= 85 ? '#68d391' : s >= 70 ? '#f6e05e' : '#fc8181');

const styles = StyleSheet.create({
  form: { marginTop: 12, alignItems: 'center', backgroundColor: 'rgba(0,0,0,0.55)', borderRadius: 12, paddingHorizontal: 14, paddingVertical: 8 },
  formScore: { fontSize: 22, fontWeight: '900' },
  formSub: { color: '#fff', marginTop: 2 },
  wrap: { flex: 1, backgroundColor: '#000' },
  web: { flex: 1, backgroundColor: '#000' },
  center: { flex: 1, backgroundColor: '#000', alignItems: 'center', justifyContent: 'center', padding: 24 },
  white: { color: '#fff', textAlign: 'center', fontSize: 16 },
  top: { position: 'absolute', top: 48, left: 16, right: 16 },
  title: { color: '#fff', fontSize: 24, fontWeight: '800' },
  setup: { color: '#e2e8f0', marginTop: 4 },
  counter: { position: 'absolute', top: '30%', left: 0, right: 0, alignItems: 'center' },
  reps: { color: '#fff', fontSize: 110, fontWeight: '900', textShadowColor: '#000', textShadowRadius: 12 },
  msg: { color: '#fff', fontSize: 18, fontWeight: '700', backgroundColor: 'rgba(23,190,187,0.85)', paddingHorizontal: 14, paddingVertical: 6, borderRadius: 12, overflow: 'hidden' },
  msgWarn: { backgroundColor: 'rgba(228,87,46,0.9)' },
  bottom: { position: 'absolute', bottom: 28, left: 16, right: 16, flexDirection: 'row', gap: 10 },
  btn: { flex: 1, backgroundColor: '#E4572E', borderRadius: 14, padding: 15, alignItems: 'center', marginTop: 16 },
  ghost: { backgroundColor: 'rgba(255,255,255,0.2)' },
  btnText: { color: '#fff', fontWeight: '700', fontSize: 16 },
});
