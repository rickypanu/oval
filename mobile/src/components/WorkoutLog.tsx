import { router, useFocusEffect } from 'expo-router';
import { useCallback, useState } from 'react';
import { Alert, FlatList, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';

import Icon, { type IconName } from './ui/Icon';
import { api } from '../lib/api';
import { CAMERA_EXERCISES } from '../lib/reps/counter';
import type { Workout } from '../lib/types';
import { colors, radius, shadow, type as T } from '../theme';

const TYPES = [...CAMERA_EXERCISES, 'skipping', 'football', 'stretching'];
const CAMERA_TYPES = new Set<string>(CAMERA_EXERCISES);
const label = (t: string) => t.replace(/_/g, ' ');
const ICONS: Record<string, IconName> = {
  pushups: 'body-outline', squats: 'accessibility-outline', situps: 'fitness-outline', jumping_jacks: 'walk-outline',
  plank: 'remove-outline', lunges: 'walk-outline', burpees: 'flash-outline', pullups: 'barbell-outline',
  skipping: 'infinite-outline', football: 'football-outline', stretching: 'leaf-outline',
};

/** Log a workout (or count it with the camera) and see today's workouts. Shown inside the Run tab. */
export default function WorkoutLog({ topPad = 16 }: { topPad?: number }) {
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
      style={{ backgroundColor: colors.bg }}
      data={feed}
      keyExtractor={(w) => w.id}
      contentContainerStyle={{ padding: 16, paddingTop: topPad, paddingBottom: 40 }}
      keyboardShouldPersistTaps="handled"
      ListHeaderComponent={
        <View>
          <View style={[styles.card, shadow.sm]}>
            <Text style={T.tiny}>Exercise</Text>
            <View style={styles.chips}>
              {[...TYPES, 'other'].map((t) => {
                const on = type === t;
                return (
                  <Pressable key={t} onPress={() => setType(t)} style={[styles.chip, on && styles.chipOn]}>
                    <Icon name={ICONS[t] ?? 'ellipsis-horizontal-circle-outline'} size={16} color={on ? colors.white : colors.navy} />
                    <Text style={[styles.chipText, on && styles.chipTextOn]}>{label(t)}</Text>
                  </Pressable>
                );
              })}
            </View>
            {type === 'other' && (
              <TextInput style={styles.input} value={custom} onChangeText={setCustom} placeholder="e.g. badminton" maxLength={30} placeholderTextColor={colors.faint} />
            )}
            <View style={styles.row}>
              <Field label="Reps" value={reps} onChange={setReps} kb="number-pad" />
              <Field label="Sets" value={sets} onChange={setSets} kb="number-pad" />
              <Field label="Minutes" value={minutes} onChange={setMinutes} kb="decimal-pad" />
            </View>
            {error && <Text style={styles.error}>{error}</Text>}
            <Pressable style={[styles.btn, shadow.sm]} onPress={save}>
              <Icon name="checkmark" size={19} color={colors.white} />
              <Text style={styles.btnText}>Save workout</Text>
            </Pressable>
          </View>
          {CAMERA_TYPES.has(type) && (
            <Pressable style={[styles.cam, shadow.md]} onPress={() => router.push({ pathname: '/camera', params: { exercise: type } })}>
              <View style={styles.camIcon}><Icon name="videocam" size={22} color={colors.white} /></View>
              <View style={{ flex: 1 }}>
                <Text style={styles.camTitle}>Count {label(type)} with the camera</Text>
                <Text style={styles.camSub}>Reps and form are counted for you, and get the camera badge.</Text>
              </View>
              <Icon name="chevron-forward" size={20} color="#AFC0DC" />
            </Pressable>
          )}
          <Text style={[T.tiny, { marginTop: 24, marginBottom: 8, marginLeft: 4 }]}>On the ground today</Text>
        </View>
      }
      renderItem={({ item }) => (
        <View style={[styles.item, shadow.sm]}>
          <View style={styles.itemIcon}><Icon name={ICONS[item.type] ?? 'fitness-outline'} size={18} color={colors.orange} /></View>
          <View style={{ flex: 1 }}>
            <Text style={styles.itemTitle}>{item.name} · {label(item.type)}</Text>
            <Text style={T.small}>
              {[item.reps && `${item.reps} reps`, item.sets && `${item.sets} sets`, item.duration_min && `${item.duration_min} min`, item.form_score != null && `form ${item.form_score}%`].filter(Boolean).join(' · ')}
            </Text>
          </View>
          {item.source === 'camera' && <View style={styles.camTag}><Icon name="videocam" size={12} color={colors.green} /></View>}
        </View>
      )}
      ListEmptyComponent={
        <View style={{ alignItems: 'center', padding: 24, gap: 8 }}>
          <Icon name="barbell-outline" size={28} color={colors.faint} />
          <Text style={T.small}>No workouts yet today. Be the first!</Text>
        </View>
      }
    />
  );
}

function Field({ label: l, value, onChange, kb }: { label: string; value: string; onChange: (v: string) => void; kb: 'number-pad' | 'decimal-pad' }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={styles.fieldLabel}>{l}</Text>
      <TextInput style={styles.field} value={value} onChangeText={onChange} keyboardType={kb} placeholder="0" placeholderTextColor={colors.faint} />
    </View>
  );
}

const styles = StyleSheet.create({
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 16 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 6, paddingHorizontal: 12, paddingVertical: 8, borderRadius: radius.pill, backgroundColor: colors.soft },
  chipOn: { backgroundColor: colors.navy },
  chipText: { color: colors.navy, fontWeight: '700', textTransform: 'capitalize' },
  chipTextOn: { color: colors.white },
  row: { flexDirection: 'row', gap: 10, marginTop: 14 },
  fieldLabel: { fontSize: 12, fontWeight: '700', color: colors.muted, marginBottom: 4 },
  field: { backgroundColor: colors.soft, borderRadius: radius.sm, paddingHorizontal: 12, paddingVertical: 10, fontSize: 18, fontWeight: '800', color: colors.ink },
  input: { backgroundColor: colors.soft, borderRadius: radius.sm, padding: 12, marginTop: 10, color: colors.ink },
  error: { color: colors.red, marginTop: 10 },
  btn: { flexDirection: 'row', gap: 8, backgroundColor: colors.orange, borderRadius: radius.md, paddingVertical: 14, alignItems: 'center', justifyContent: 'center', marginTop: 16 },
  btnText: { color: colors.white, fontWeight: '800', fontSize: 16 },
  cam: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.navy, borderRadius: radius.lg, padding: 14, marginTop: 12 },
  camIcon: { width: 44, height: 44, borderRadius: 14, backgroundColor: colors.orange, alignItems: 'center', justifyContent: 'center' },
  camTitle: { color: colors.white, fontWeight: '800', fontSize: 15, textTransform: 'none' },
  camSub: { color: '#AFC0DC', fontSize: 12.5, marginTop: 2 },
  item: { flexDirection: 'row', alignItems: 'center', gap: 12, backgroundColor: colors.card, borderRadius: radius.md, padding: 12, marginBottom: 8 },
  itemIcon: { width: 38, height: 38, borderRadius: 12, backgroundColor: colors.orangeSoft, alignItems: 'center', justifyContent: 'center' },
  itemTitle: { fontWeight: '700', color: colors.ink, textTransform: 'capitalize' },
  camTag: { width: 24, height: 24, borderRadius: 12, backgroundColor: colors.greenSoft, alignItems: 'center', justifyContent: 'center' },
});
