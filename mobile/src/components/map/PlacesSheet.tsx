import { useMemo, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { rectFootprint } from '../../lib/footprint';
import type { GroundInfo } from '../../lib/types';
import { colors, radius, type } from '../../theme';
import Icon, { type IconName } from '../ui/Icon';
import type { P } from './types';

const ICON: Record<string, IconName> = {
  track: 'ellipse-outline', gate: 'enter-outline', building: 'business-outline', stand: 'people-outline',
  hockey: 'trophy-outline', football: 'football-outline', cricket: 'baseball-outline', basketball: 'basketball-outline',
  tennis: 'tennisball-outline', volleyball: 'trophy-outline', kabaddi: 'trophy-outline', netball: 'basketball-outline',
  boxing: 'fitness-outline', climbing: 'trending-up-outline', swimming_pool: 'water-outline', light: 'bulb-outline',
  trees: 'leaf-outline', wall: 'reorder-two-outline', fence: 'git-commit-outline', footpath: 'walk-outline', road: 'car-outline',
  area: 'square-outline', court: 'grid-outline', pitch: 'grid-outline', sprint: 'speedometer-outline',
};

export type Place = { id: string; name: string; kind: string; pts: P[] };

export function placesOf(ground: GroundInfo): Place[] {
  const tracks: Place[] = ground.tracks.map((t) => ({ id: `t-${t.id}`, name: t.name, kind: 'track', pts: t.points as P[] }));
  const lms: Place[] = (ground.landmarks ?? []).filter((l) => l.name).map((l) => ({
    id: l.id, name: l.name, kind: l.kind,
    pts: (l.polygon ?? l.line ?? l.points ?? rectFootprint(l)) as P[],
  }));
  return [...tracks, ...lms.sort((a, b) => a.name.localeCompare(b.name))];
}

/** Search the ground's places; picking one flies the map there. */
export default function PlacesSheet({ visible, ground, onClose, onPick, onDirections }: {
  visible: boolean; ground: GroundInfo; onClose: () => void; onPick: (p: Place) => void; onDirections: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const all = useMemo(() => placesOf(ground), [ground]);
  const list = q.trim() ? all.filter((p) => p.name.toLowerCase().includes(q.trim().toLowerCase())) : all;
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} onPress={() => {}}>
          <View style={styles.grab} />
          <Text style={type.h2}>Places at the ground</Text>
          <View style={styles.search}>
            <Icon name="search" size={18} color={colors.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder="Search: hockey, gate, boxing…" placeholderTextColor={colors.faint}
              style={styles.input} autoCorrect={false} />
          </View>
          <Pressable style={styles.directions} onPress={onDirections}>
            <View style={[styles.icon, { backgroundColor: colors.blue }]}><Icon name="navigate" size={18} color={colors.white} /></View>
            <View style={{ flex: 1 }}>
              <Text style={styles.name}>Directions to the ground</Text>
              <Text style={type.small}>Walking route in Google Maps</Text>
            </View>
            <Icon name="open-outline" size={18} color={colors.faint} />
          </Pressable>
          <FlatList
            data={list}
            keyExtractor={(p) => p.id}
            style={{ maxHeight: 380 }}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => (
              <Pressable style={styles.row} onPress={() => { onPick(item); setQ(''); }}>
                <View style={styles.icon}><Icon name={ICON[item.kind] ?? 'location-outline'} size={18} color={colors.navy} /></View>
                <Text style={[styles.name, { flex: 1 }]} numberOfLines={1}>{item.name}</Text>
                <Icon name="chevron-forward" size={16} color={colors.faint} />
              </Pressable>
            )}
            ListEmptyComponent={<Text style={[type.small, { padding: 12 }]}>No place called “{q}”.</Text>}
          />
        </Pressable>
      </Pressable>
    </Modal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: colors.white, borderTopLeftRadius: 22, borderTopRightRadius: 22, paddingHorizontal: 16, paddingTop: 8 },
  grab: { alignSelf: 'center', width: 40, height: 4, borderRadius: 2, backgroundColor: colors.line, marginBottom: 12 },
  search: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.soft, borderRadius: radius.md, paddingHorizontal: 12, marginTop: 12 },
  input: { flex: 1, paddingVertical: 10, fontSize: 15, color: colors.ink },
  directions: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 11 },
  icon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
});
