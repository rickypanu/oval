import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import { api } from '../../lib/api';
import { CAMERA_EXERCISES } from '../../lib/reps/counter';
import type { Workout } from '../../lib/types';

const TYPES = [...CAMERA_EXERCISES, 'skipping', 'football', 'stretching'];
const CAMERA_TYPES = new Set<string>(CAMERA_EXERCISES);
const label = (t: string) => t.replace(/_/g, ' ');

export default function LogScreen() {
  const [type, setType] = useState('pushups');
  const [custom, setCustom] = useState('');
  const [reps, setReps] = useState('');
  const [sets, setSets] = useState('');
  const [minutes, setMinutes] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [feed, setFeed] = useState<Workout[]>([]);

  const load = useCallback(() => {
    api.workoutFeed().then(setFeed).catch(() => {});
  }, []);
  useFocusEffect(load); // also refreshes after saving from the camera screen

  const finalType = type === 'other' ? custom.trim().toLowerCase() : type;

  const save = async () => {
    const r = reps ? parseInt(reps, 10) : undefined;
    const s = sets ? parseInt(sets, 10) : undefined;
    const m = minutes ? parseFloat(minutes) : undefined;
    if (finalType.length < 2) return setError('Enter the activity name');
    if (!r && !m) return setError('Enter reps or minutes');
    if ((r !== undefined && (isNaN(r) || r < 1)) || (m !== undefined && (isNaN(m) || m <= 0))) {
      return setError('Numbers must be positive');
    }
    setError(null);
    try {
      const w = await api.logWorkout({ type: finalType, reps: r, sets: s, duration_min: m, source: 'manual' });
      setReps(''); setSets(''); setMinutes('');
      load();
      Alert.alert('Workout saved', 'Post it to the feed?', [
        { text: 'Not now', style: 'cancel' },
        { text: 'Post', onPress: () => router.push({ pathname: '/compose', params: { workout: w.id } }) },
      ]);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not save');
    }
  };

  return (
    <FlatList
      data={feed}
      keyExtractor={(w) => w.id}
      contentContainerStyle={{ padding: 16, paddingBottom: 40 }}
      ListHeaderComponent={
        <View>
          <Text style={styles.h1}>Log a workout</Text>
          <View style={styles.chips}>
            {[...TYPES, 'other'].map((t) => (
              <Pressable key={t} onPress={() => setType(t)} style={[styles.chip, type === t && styles.chipOn]}>
                <Text style={[styles.chipText, type === t && styles.chipTextOn]}>{label(t)}</Text>
              </Pressable>
            ))}
          </View>
          {type === 'other' && (
            <TextInput style={styles.input} value={custom} onChangeText={setCustom} placeholder="e.g. badminton" maxLength={30} />
          )}
          <View style={styles.row}>
            <TextInput style={[styles.input, styles.flex]} value={reps} onChangeText={setReps} placeholder="Reps" keyboardType="number-pad" />
            <TextInput style={[styles.input, styles.flex]} value={sets} onChangeText={setSets} placeholder="Sets" keyboardType="number-pad" />
            <TextInput style={[styles.input, styles.flex]} value={minutes} onChangeText={setMinutes} placeholder="Minutes" keyboardType="decimal-pad" />
          </View>
          {error && <Text style={styles.error}>{error}</Text>}
          <View style={styles.row}>
            <Pressable style={[styles.btn, styles.flex]} onPress={save}>
              <Text style={styles.btnText}>Save</Text>
            </Pressable>
            {CAMERA_TYPES.has(type) && (
              <Pressable
                style={[styles.btn, styles.flex, styles.camBtn]}
                onPress={() => router.push({ pathname: '/camera', params: { exercise: type } })}
              >
                <Text style={styles.btnText}>Count with camera</Text>
              </Pressable>
            )}
          </View>
          <Text style={styles.h2}>On the ground today</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={styles.item}>
          <Text style={styles.itemTitle}>{item.name} · {label(item.type)}{item.source === 'camera' ? ' (camera counted)' : ''}{item.form_score != null ? ` · form ${item.form_score}` : ''}</Text>
          <Text style={styles.muted}>
            {[item.reps && `${item.reps} reps`, item.sets && `${item.sets} sets`, item.duration_min && `${item.duration_min} min`].filter(Boolean).join(' · ')}
          </Text>
        </View>
      )}
      ListEmptyComponent={<Text style={styles.muted}>No workouts yet. Be the first!</Text>}
    />
  );
}

const styles = StyleSheet.create({
  h1: { fontSize: 22, fontWeight: '800', color: '#1d3557' },
  h2: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginTop: 26, marginBottom: 8 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 12 },
  chip: { paddingHorizontal: 12, paddingVertical: 7, borderRadius: 16, backgroundColor: '#edf2f7' },
  chipOn: { backgroundColor: '#1d3557' },
  chipText: { color: '#1d3557' },
  chipTextOn: { color: '#fff' },
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  flex: { flex: 1 },
  input: { backgroundColor: '#fff', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: '#d9e0ea', marginTop: 10 },
  error: { color: '#c0392b', marginTop: 8 },
  btn: { backgroundColor: '#E4572E', borderRadius: 12, padding: 14, alignItems: 'center', marginTop: 4 },
  camBtn: { backgroundColor: '#17BEBB' },
  btnText: { color: '#fff', fontWeight: '700' },
  item: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  itemTitle: { fontWeight: '600', color: '#2d3748' },
  muted: { color: '#718096', marginTop: 2 },
});
