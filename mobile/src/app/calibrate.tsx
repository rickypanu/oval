import * as Location from 'expo-location';
import { useEffect, useRef, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { api } from '../lib/api';
import { useLive } from '../lib/store';

/**
 * Walk one full loop with this screen open:
 *  - 400 m track: walk along lane 1. The server fits the track's centre and angle.
 *  - Outer boundary track: walk the path itself. The server stores its exact shape.
 */
export default function CalibrateScreen() {
  const [trackId, setTrackId] = useState<'track400' | 'outer'>('track400');
  const [adminKey, setAdminKey] = useState('');
  const [points, setPoints] = useState<[number, number][]>([]);
  const [recording, setRecording] = useState(false);
  const [lastAcc, setLastAcc] = useState<number | null>(null);
  const sub = useRef<Location.LocationSubscription | null>(null);
  const setGround = useLive((s) => s.setGround);

  useEffect(() => () => sub.current?.remove(), []);

  const start = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return Alert.alert('Location permission needed');
    setPoints([]);
    setRecording(true);
    sub.current = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 1 },
      (loc) => {
        setLastAcc(loc.coords.accuracy ?? null);
        if ((loc.coords.accuracy ?? 99) <= 12) {
          setPoints((p) => [...p, [loc.coords.latitude, loc.coords.longitude]]);
        }
      },
    );
  };

  const stopAndUpload = async () => {
    sub.current?.remove();
    sub.current = null;
    setRecording(false);
    if (points.length < 30) return Alert.alert('Too few points', 'Walk the whole loop (at least 30 good GPS points).');
    if (!adminKey) return Alert.alert('Enter the admin key');
    try {
      const g = await api.calibrate(trackId, points, adminKey);
      setGround(g);
      const t = g.tracks.find((x) => x.id === trackId);
      Alert.alert('Saved', `${t?.name ?? trackId}: ${Math.round(t?.length_m ?? 0)} m loop`);
    } catch (e) {
      Alert.alert('Upload failed', e instanceof Error ? e.message : 'Try again');
    }
  };

  return (
    <View style={styles.wrap}>
      <View style={styles.row}>
        {(['track400', 'outer'] as const).map((t) => (
          <Pressable key={t} disabled={recording} onPress={() => setTrackId(t)} style={[styles.chip, trackId === t && styles.chipOn]}>
            <Text style={[styles.chipText, trackId === t && styles.chipTextOn]}>{t === 'track400' ? '400 m track' : 'Outer boundary'}</Text>
          </Pressable>
        ))}
      </View>
      <TextInput style={styles.input} value={adminKey} onChangeText={setAdminKey} placeholder="Admin key" secureTextEntry />
      <Text style={styles.info}>
        {trackId === 'track400' ? 'Walk along lane 1 for one full lap.' : 'Walk the outer path for one full loop.'} Keep the phone in
        your hand, screen on. Only points with accuracy of 12 m or better are kept.
      </Text>
      <Text style={styles.count}>{points.length} points{lastAcc != null ? ` · GPS ±${Math.round(lastAcc)} m` : ''}</Text>
      <Pressable style={[styles.btn, recording && styles.stop]} onPress={recording ? stopAndUpload : start}>
        <Text style={styles.btnText}>{recording ? 'Finish & upload' : 'Start recording'}</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, padding: 20 },
  row: { flexDirection: 'row', gap: 8 },
  chip: { paddingHorizontal: 14, paddingVertical: 8, borderRadius: 16, backgroundColor: '#edf2f7' },
  chipOn: { backgroundColor: '#1d3557' },
  chipText: { color: '#1d3557' },
  chipTextOn: { color: '#fff' },
  input: { backgroundColor: '#fff', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#d9e0ea', marginTop: 16 },
  info: { color: '#4a5568', marginTop: 16, lineHeight: 21 },
  count: { fontSize: 22, fontWeight: '700', color: '#1d3557', marginTop: 20, textAlign: 'center' },
  btn: { marginTop: 24, backgroundColor: '#E4572E', borderRadius: 14, padding: 16, alignItems: 'center' },
  stop: { backgroundColor: '#1d3557' },
  btnText: { color: '#fff', fontSize: 17, fontWeight: '700' },
});
