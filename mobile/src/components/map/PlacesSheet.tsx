import { useEffect, useMemo, useRef, useState } from 'react';
import { FlatList, Modal, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { api } from '../../lib/api';
import { rectFootprint } from '../../lib/footprint';
import { CHANDIGARH_POPULAR, type GeoHit, searchChandigarh } from '../../lib/geoSearch';
import type { GroundInfo, PuPlace } from '../../lib/types';
import { colors, radius, type } from '../../theme';
import Icon, { type IconName } from '../ui/Icon';
import type { P } from './types';

const ICON: Record<string, IconName> = {
  track: 'ellipse-outline', gate: 'enter-outline', building: 'business-outline', stand: 'people-outline',
  hockey: 'trophy-outline', football: 'football-outline', cricket: 'baseball-outline', basketball: 'basketball-outline',
  tennis: 'tennisball-outline', volleyball: 'trophy-outline', kabaddi: 'trophy-outline', netball: 'basketball-outline',
  boxing: 'fitness-outline', climbing: 'trending-up-outline', swimming_pool: 'water-outline', light: 'bulb-outline',
  trees: 'leaf-outline', wall: 'reorder-two-outline', fence: 'git-commit-outline', footpath: 'walk-outline', road: 'car-outline',
  food: 'cafe-outline', library: 'library-outline', hostel: 'bed-outline', health: 'medkit-outline', bank: 'card-outline',
  parking: 'car-sport-outline', temple: 'flower-outline', bus: 'bus-outline', sports: 'barbell-outline', department: 'school-outline',
  shop: 'bag-outline', office: 'briefcase-outline', park: 'leaf-outline', place: 'location-outline',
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

const CHIPS: { key: string; label: string }[] = [
  { key: 'hostel', label: 'Hostels' }, { key: 'food', label: 'Food' }, { key: 'department', label: 'Departments' },
  { key: 'library', label: 'Library' }, { key: 'sports', label: 'Sports' }, { key: 'health', label: 'Health' }, { key: 'bank', label: 'ATM & bank' },
];

let puCache: PuPlace[] | null = null;
type Row =
  | { t: 'head'; id: string; text: string }
  | { t: 'ground'; id: string; place: Place }
  | { t: 'pu'; id: string; place: PuPlace }
  | { t: 'geo'; id: string; hit: GeoHit };

/** Search the ground's places, both PU campuses (Sector 14 and 25) and the whole of Chandigarh. */
export default function PlacesSheet({ visible, ground, onClose, onPick, onPickPu, onPickGeo, onDirections }: {
  visible: boolean; ground: GroundInfo; onClose: () => void; onPick: (p: Place) => void;
  onPickPu: (p: PuPlace) => void; onPickGeo: (g: GeoHit) => void; onDirections: () => void;
}) {
  const insets = useSafeAreaInsets();
  const [q, setQ] = useState('');
  const [chip, setChip] = useState<string | null>(null);
  const [pu, setPu] = useState<PuPlace[]>(puCache ?? []);
  const [puErr, setPuErr] = useState(false);
  const [geo, setGeo] = useState<GeoHit[]>([]);
  const [busy, setBusy] = useState(false);
  const all = useMemo(() => placesOf(ground), [ground]);
  const needle = q.trim().toLowerCase();

  useEffect(() => {
    if (!visible || puCache) return;
    api.puPlaces().then((r) => { puCache = r.items; setPu(r.items); setPuErr(false); }).catch(() => setPuErr(true));
  }, [visible]);

  // Chandigarh-wide search while typing (waits for a pause, drops outdated answers)
  const seq = useRef(0);
  useEffect(() => {
    if (needle.length < 3) { setGeo([]); setBusy(false); return; }
    const mine = ++seq.current;
    setBusy(true);
    const ctl = new AbortController();
    const t = setTimeout(() => {
      searchChandigarh(q.trim(), ctl.signal)
        .then((h) => { if (mine === seq.current) setGeo(h); })
        .catch(() => { if (mine === seq.current) setGeo([]); })
        .finally(() => { if (mine === seq.current) setBusy(false); });
    }, 350);
    return () => { clearTimeout(t); ctl.abort(); };
  }, [q, needle]);

  const rows = useMemo<Row[]>(() => {
    const out: Row[] = [];
    const g = needle ? all.filter((p) => p.name.toLowerCase().includes(needle)) : chip ? [] : all;
    if (g.length) { out.push({ t: 'head', id: 'h-g', text: 'At the ground' }); g.forEach((p) => out.push({ t: 'ground', id: p.id, place: p })); }
    const puMatches = pu.filter((p) => (!chip || p.kind === chip) && (!needle || p.name.toLowerCase().includes(needle)));
    if (puMatches.length && (needle || chip)) {
      out.push({ t: 'head', id: 'h-pu', text: 'Panjab University' });
      puMatches.slice(0, 80).forEach((p) => out.push({ t: 'pu', id: `pu-${p.id}`, place: p }));
    }
    if (!needle && !chip) { out.push({ t: 'head', id: 'h-pop', text: 'Popular in Chandigarh' }); CHANDIGARH_POPULAR.forEach((h) => out.push({ t: 'geo', id: `g-${h.id}`, hit: h })); }
    if (geo.length) { out.push({ t: 'head', id: 'h-c', text: 'Chandigarh' }); geo.forEach((h) => out.push({ t: 'geo', id: `g-${h.id}`, hit: h })); }
    return out;
  }, [all, pu, geo, needle, chip]);

  const done = () => { setQ(''); setChip(null); };
  return (
    <Modal visible={visible} transparent animationType="slide" onRequestClose={onClose}>
      <Pressable style={styles.backdrop} onPress={onClose}>
        <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 12 }]} onPress={() => {}}>
          <View style={styles.grab} />
          <Text style={type.h2}>Search the map</Text>
          <View style={styles.search}>
            <Icon name="search" size={18} color={colors.muted} />
            <TextInput value={q} onChangeText={setQ} placeholder="Search: hostel 7, library, café, Sector 17…" placeholderTextColor={colors.faint}
              style={styles.input} autoCorrect={false} />
            {busy ? <Text style={type.small}>…</Text> : null}
          </View>
          <View style={styles.chips}>
            {CHIPS.map((c) => (
              <Pressable key={c.key} onPress={() => setChip(chip === c.key ? null : c.key)} style={[styles.chip, chip === c.key && styles.chipOn]}
                accessibilityLabel={c.label}>
                <Icon name={ICON[c.key] ?? 'location-outline'} size={14} color={chip === c.key ? colors.white : colors.navy} />
                <Text style={[styles.chipText, chip === c.key && { color: colors.white }]}>{c.label}</Text>
              </Pressable>
            ))}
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
            data={rows}
            keyExtractor={(r) => r.id}
            style={{ maxHeight: 360 }}
            keyboardShouldPersistTaps="handled"
            renderItem={({ item }) => {
              if (item.t === 'head') return <Text style={styles.head}>{item.text}</Text>;
              const [title, sub, kind, go] =
                item.t === 'ground' ? [item.place.name, undefined, item.place.kind, () => onPick(item.place)]
                : item.t === 'pu' ? [item.place.name, item.place.area, item.place.kind, () => onPickPu(item.place)]
                : [item.hit.name, item.hit.sub, item.hit.kind, () => onPickGeo(item.hit)];
              return (
                <Pressable style={styles.row} onPress={() => { go(); done(); }}>
                  <View style={styles.icon}><Icon name={ICON[kind] ?? 'location-outline'} size={18} color={colors.navy} /></View>
                  <View style={{ flex: 1 }}>
                    <Text style={styles.name} numberOfLines={1}>{title}</Text>
                    {sub ? <Text style={type.small} numberOfLines={1}>{sub}</Text> : null}
                  </View>
                  <Icon name="chevron-forward" size={16} color={colors.faint} />
                </Pressable>
              );
            }}
            ListEmptyComponent={
              <Text style={[type.small, { padding: 12 }]}>
                {needle ? `No place called “${q}” yet.` : puErr ? 'PU places need an internet connection.' : 'Pick a type above, or start typing.'}
              </Text>
            }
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
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginTop: 10 },
  chip: { flexDirection: 'row', alignItems: 'center', gap: 5, paddingHorizontal: 10, paddingVertical: 6, borderRadius: 999, backgroundColor: colors.soft },
  chipOn: { backgroundColor: colors.navy },
  chipText: { fontSize: 12.5, fontWeight: '600', color: colors.navy },
  head: { fontSize: 12, fontWeight: '800', color: colors.muted, letterSpacing: 0.5, textTransform: 'uppercase', paddingTop: 12, paddingBottom: 2 },
  directions: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 12, marginTop: 4, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.line },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12, paddingVertical: 10 },
  icon: { width: 34, height: 34, borderRadius: 10, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  name: { fontSize: 15, fontWeight: '600', color: colors.ink },
});
