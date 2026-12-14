import * as Sharing from 'expo-sharing';
import { useRef, useState } from 'react';
import { ActivityIndicator, Image, Modal, Pressable, StyleSheet, Text, View } from 'react-native';
import { captureRef } from 'react-native-view-shot';

import { fmtDuration, fmtKm, fmtPace } from '../../lib/format';
import type { RunPostSnapshot, UserCard, WorkoutSnapshot } from '../../lib/types';
import RunMap from './RunMap';
import Icon from '../ui/Icon';

const W = 270;                // preview size on screen (9:16); the saved picture is 1080 x 1920
const H = (W * 16) / 9;

/** Instagram-story picture of a run (drawn on the real PU ground) or a workout, shared with the phone's share sheet. */
export default function ShareCard({ visible, onClose, user, kind, snapshot, verified, caption }: {
  visible: boolean; onClose: () => void; user: UserCard | null; kind: 'run' | 'workout' | 'text';
  snapshot: RunPostSnapshot | WorkoutSnapshot | null; verified: boolean; caption?: string;
}) {
  const ref = useRef<any>(null); // RN 0.88 View refs are host elements; view-shot types lag behind
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const share = async () => {
    setBusy(true);
    setError(null);
    try {
      const uri = await captureRef(ref, { format: 'png', quality: 1, width: 1080, height: 1920, result: 'tmpfile' });
      if (!(await Sharing.isAvailableAsync())) throw new Error('Sharing is not available on this phone');
      await Sharing.shareAsync(uri, { mimeType: 'image/png', dialogTitle: 'Share your Ovalo picture' });
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not create the picture');
    } finally {
      setBusy(false);
    }
  };

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={styles.backdrop}>
        <View ref={ref} collapsable={false} style={styles.card}>
          <Image source={require('../../../assets/logo-wordmark-dark.png')} style={styles.logo} resizeMode="contain" />
          <Text style={styles.who}>{user?.name ?? 'Runner'}</Text>
          {kind === 'run' && snapshot && 'path' in snapshot ? (
            <RunBody s={snapshot} verified={verified} />
          ) : kind === 'workout' && snapshot && 'label' in snapshot ? (
            <WorkoutBody s={snapshot} verified={verified} />
          ) : (
            <Text style={styles.caption} numberOfLines={8}>{caption}</Text>
          )}
          <Text style={styles.foot}>Panjab University Main Sports Ground</Text>
        </View>
        {!!error && <Text style={styles.error}>{error}</Text>}
        <View style={styles.buttons}>
          <Pressable style={[styles.btn, styles.ghost]} onPress={onClose}><Text style={styles.ghostText}>Close</Text></Pressable>
          <Pressable style={styles.btn} onPress={share} disabled={busy}>
            {busy ? <ActivityIndicator color="#fff" /> : <Text style={styles.btnText}>Share picture</Text>}
          </Pressable>
        </View>
      </View>
    </Modal>
  );
}

function RunBody({ s, verified }: { s: RunPostSnapshot; verified: boolean }) {
  return (
    <>
      <View style={styles.map}><RunMap path={s.path} height={H * 0.36} dark fit="run" /></View>
      <Text style={styles.big}>{(s.distance_m / 1000).toFixed(2)}<Text style={styles.unit}> km</Text></Text>
      <View style={styles.grid}>
        <Stat label="Time" value={fmtDuration(s.duration_s)} />
        <Stat label="Pace" value={fmtPace(s.avg_pace_s_per_km)} />
        <Stat label="Laps" value={String(s.laps)} />
        <Stat label="Best lap" value={s.best_lap_s ? fmtDuration(s.best_lap_s) : '–'} />
      </View>
      {verified && <View style={styles.badgeRow}><Icon name="shield-checkmark" size={13} color="#9ae6b4" /><Text style={styles.badgeText}>Verified at PU ground</Text></View>}
    </>
  );
}

function WorkoutBody({ s, verified }: { s: WorkoutSnapshot; verified: boolean }) {
  return (
    <>
      <Text style={[styles.big, { marginTop: 40 }]}>{s.reps ?? s.duration_min ?? ''}</Text>
      <Text style={styles.label}>{s.reps ? s.label : s.duration_min ? `min of ${s.label}` : s.label}</Text>
      <View style={styles.grid}>
        {s.sets ? <Stat label="Sets" value={String(s.sets)} /> : null}
        {s.form_score != null ? <Stat label="Form" value={`${s.form_score}%`} /> : null}
      </View>
      {verified && <View style={styles.badgeRow}><Icon name="videocam" size={13} color="#9ae6b4" /><Text style={styles.badgeText}>Counted by camera</Text></View>}
    </>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.stat}>
      <Text style={styles.statLabel}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.75)', alignItems: 'center', justifyContent: 'center' },
  card: { width: W, height: H, backgroundColor: '#13233F', borderRadius: 14, padding: 16, overflow: 'hidden' },
  logo: { width: 110, height: 40 },
  who: { color: '#c9d3e3', fontWeight: '700', marginTop: 4 },
  map: { borderRadius: 10, overflow: 'hidden', marginTop: 12 },
  big: { color: '#fff', fontSize: 52, fontWeight: '900', marginTop: 10, textAlign: 'center' },
  unit: { fontSize: 22, color: '#FF5B2E' },
  label: { color: '#FF5B2E', fontSize: 22, fontWeight: '800', textAlign: 'center' },
  grid: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'center', marginTop: 10 },
  stat: { width: '50%', alignItems: 'center', paddingVertical: 6 },
  statLabel: { color: '#8fa3c4', fontSize: 11, fontWeight: '700', textTransform: 'uppercase' },
  statValue: { color: '#fff', fontSize: 20, fontWeight: '800' },
  badgeRow: { alignSelf: 'center', marginTop: 8, flexDirection: 'row', alignItems: 'center', gap: 5, borderWidth: 1, borderColor: '#9ae6b4', borderRadius: 12, paddingHorizontal: 10, paddingVertical: 3 },
  badgeText: { color: '#9ae6b4', fontWeight: '800', fontSize: 12 },
  caption: { color: '#fff', fontSize: 20, fontWeight: '700', marginTop: 60, lineHeight: 28 },
  foot: { position: 'absolute', bottom: 12, left: 16, right: 16, textAlign: 'center', color: '#5f7aa5', fontSize: 10, fontWeight: '700' },
  buttons: { flexDirection: 'row', gap: 12, marginTop: 18 },
  btn: { backgroundColor: '#FF5B2E', borderRadius: 12, paddingVertical: 13, paddingHorizontal: 22, minWidth: 130, alignItems: 'center' },
  btnText: { color: '#fff', fontWeight: '800' },
  ghost: { backgroundColor: 'transparent', borderWidth: 1, borderColor: '#fff' },
  ghostText: { color: '#fff', fontWeight: '700' },
  error: { color: '#feb2b2', marginTop: 10 },
});
