import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useMemo, useRef, useState } from 'react';
import { Alert, type LayoutChangeEvent, Pressable, ScrollView, StyleSheet, Text, TextInput, View } from 'react-native';
import Svg, { Circle, G, Image as SvgImage, Polygon } from 'react-native-svg';

import { api } from '../lib/api';
import { apiUrl } from '../lib/config';
import { makeProjector, rectCorners } from '../lib/projection';
import { useLive } from '../lib/store';
import type { GroundInfo, LandmarkLocal, SatelliteInfo } from '../lib/types';

const ADMIN_KEY = 'ovalo_admin_key';
type Kinds = Record<string, { length_m: number; width_m: number; height_m?: number; label: string }>;
type Draft = { kind: string; name: string; lat: number; lng: number; angle_deg: number; length_m: number; width_m: number; height_m: number; surface: string };

const SURFACES = ['', 'synthetic', 'grass', 'cement', 'clay', 'wood', 'mat'];

/**
 * Admin: put real landmarks on the 3D ground.
 * Best accuracy: "Walk around it" along the edge lines (the server fits the rectangle and
 * averages out GPS error), then nudge/rotate over the satellite photo if needed.
 */
export default function LandmarkEditor() {
  const { ground, setGround } = useLive();
  const [adminKey, setAdminKey] = useState('');
  const [kinds, setKinds] = useState<Kinds>({});
  const [sat, setSat] = useState<SatelliteInfo | null>(null);
  const [draft, setDraft] = useState<Draft | null>(null);
  const [kind, setKind] = useState('hockey');
  const [walking, setWalking] = useState(false);
  const [walkPts, setWalkPts] = useState<[number, number][]>([]);
  const sub = useRef<Location.LocationSubscription | null>(null);

  useEffect(() => {
    SecureStore.getItemAsync(ADMIN_KEY).then((k) => k && setAdminKey(k));
    api.landmarkKinds().then(setKinds).catch(() => {});
    api.satellite().then(setSat).catch(() => setSat({ available: false }));
    if (!ground) api.ground().then(setGround).catch(() => {});
    return () => sub.current?.remove();
  }, [ground, setGround]);

  const key = async () => {
    if (!adminKey) throw new Error('Enter the admin key first');
    await SecureStore.setItemAsync(ADMIN_KEY, adminKey);
    return adminKey;
  };

  const newDraft = (lat: number, lng: number, extra: Partial<Draft> = {}): Draft => {
    const d = kinds[kind] ?? { length_m: 20, width_m: 20, label: kind };
    return {
      kind, name: d.label, lat, lng, angle_deg: ground?.angle_deg ?? 0,
      length_m: d.length_m || 20, width_m: d.width_m || 20, height_m: d.height_m ?? 0, surface: '', ...extra,
    };
  };

  const atCentre = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return Alert.alert('Location permission needed');
    const pos = await Location.getCurrentPositionAsync({ accuracy: Location.Accuracy.BestForNavigation });
    setDraft(newDraft(pos.coords.latitude, pos.coords.longitude));
  };

  const startWalk = async () => {
    const perm = await Location.requestForegroundPermissionsAsync();
    if (perm.status !== 'granted') return Alert.alert('Location permission needed');
    setWalkPts([]);
    setWalking(true);
    sub.current = await Location.watchPositionAsync(
      { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 1 },
      (loc) => {
        if ((loc.coords.accuracy ?? 99) <= 10) setWalkPts((p) => [...p, [loc.coords.latitude, loc.coords.longitude]]);
      },
    );
  };

  const finishWalk = async () => {
    sub.current?.remove();
    sub.current = null;
    setWalking(false);
    if (walkPts.length < 8) return Alert.alert('Too few points', 'Walk all the way around the edge lines.');
    try {
      const fit = await api.fitLandmark(walkPts, await key());
      setDraft(newDraft(fit.lat, fit.lng, { angle_deg: fit.angle_deg, length_m: fit.length_m, width_m: fit.width_m }));
    } catch (e) {
      Alert.alert('Could not fit', e instanceof Error ? e.message : 'Try again');
    }
  };

  const nudge = (east: number, north: number) => {
    if (!draft || !ground) return;
    const p = makeProjector(ground.origin.lat, ground.origin.lng, 0);
    const [lat, lng] = p.offset(draft.lat, draft.lng, east, north);
    setDraft({ ...draft, lat, lng });
  };

  const save = async () => {
    if (!draft) return;
    try {
      const body: Record<string, unknown> = { ...draft, surface: draft.surface || null };
      if (!['building', 'stand', 'gate'].includes(draft.kind)) delete body.height_m;
      setGround(await api.addLandmark(body, await key()));
      setDraft(null);
    } catch (e) {
      Alert.alert('Could not save', e instanceof Error ? e.message : 'Try again');
    }
  };

  const remove = (lm: LandmarkLocal) =>
    Alert.alert(`Delete ${lm.name}?`, undefined, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Delete', style: 'destructive', onPress: async () => {
        try { setGround(await api.deleteLandmark(lm.id, await key())); } catch (e) { Alert.alert('Failed', String(e)); }
      } },
    ]);

  const setSurface = async (s: string) => {
    try { setGround(await api.setTrackSurface(s, await key())); } catch (e) { Alert.alert('Failed', String(e)); }
  };

  if (!ground) return <Text style={{ padding: 20 }}>Loading ground…</Text>;

  return (
    <ScrollView contentContainerStyle={styles.wrap}>
      <TextInput style={styles.input} value={adminKey} onChangeText={setAdminKey} placeholder="Admin key" secureTextEntry />

      <Text style={styles.h2}>400 m track surface</Text>
      <View style={styles.chips}>
        {(['dirt', 'grass', 'synthetic', 'cinder'] as const).map((s) => (
          <Chip key={s} label={s} on={ground.track_surface === s} onPress={() => setSurface(s)} />
        ))}
      </View>

      <Preview ground={ground} draft={draft} sat={sat} />
      {sat && !sat.available && (
        <Text style={styles.small}>Tip: set SATELLITE_TILE_URL on the backend to see the real satellite photo here and in 3D.</Text>
      )}

      {draft ? (
        <View style={styles.card}>
          <Text style={styles.h2}>New: {kinds[draft.kind]?.label ?? draft.kind}</Text>
          <TextInput style={styles.input} value={draft.name} onChangeText={(name) => setDraft({ ...draft, name })} placeholder="Name shown in 3D" />
          <Text style={styles.small}>Move (1 m steps)</Text>
          <View style={styles.chips}>
            <Chip label="↑ N" onPress={() => nudge(0, 1)} />
            <Chip label="↓ S" onPress={() => nudge(0, -1)} />
            <Chip label="← W" onPress={() => nudge(-1, 0)} />
            <Chip label="→ E" onPress={() => nudge(1, 0)} />
            <Chip label="⟲ 2°" onPress={() => setDraft({ ...draft, angle_deg: draft.angle_deg + 2 })} />
            <Chip label="⟳ 2°" onPress={() => setDraft({ ...draft, angle_deg: draft.angle_deg - 2 })} />
          </View>
          <View style={styles.row}>
            <Num label="Length m" value={draft.length_m} onChange={(length_m) => setDraft({ ...draft, length_m })} />
            <Num label="Width m" value={draft.width_m} onChange={(width_m) => setDraft({ ...draft, width_m })} />
            {['building', 'stand', 'gate'].includes(draft.kind) && (
              <Num label="Height m" value={draft.height_m} onChange={(height_m) => setDraft({ ...draft, height_m })} />
            )}
          </View>
          <Text style={styles.small}>Surface</Text>
          <View style={styles.chips}>
            {SURFACES.map((s) => <Chip key={s || 'default'} label={s || 'default'} on={draft.surface === s} onPress={() => setDraft({ ...draft, surface: s })} />)}
          </View>
          <View style={styles.row}>
            <Pressable style={[styles.btn, styles.flex]} onPress={save}><Text style={styles.btnText}>Save</Text></Pressable>
            <Pressable style={[styles.btn, styles.flex, styles.grey]} onPress={() => setDraft(null)}><Text style={styles.btnText}>Cancel</Text></Pressable>
          </View>
        </View>
      ) : (
        <View style={styles.card}>
          <Text style={styles.h2}>Add a landmark</Text>
          <View style={styles.chips}>
            {Object.entries(kinds).map(([k, v]) => <Chip key={k} label={v.label} on={kind === k} onPress={() => setKind(k)} />)}
          </View>
          {walking ? (
            <>
              <Text style={styles.count}>{walkPts.length} GPS points</Text>
              <Pressable style={styles.btn} onPress={finishWalk}><Text style={styles.btnText}>Finish walk & fit</Text></Pressable>
            </>
          ) : (
            <View style={styles.row}>
              <Pressable style={[styles.btn, styles.flex]} onPress={startWalk}><Text style={styles.btnText}>Walk around it</Text></Pressable>
              <Pressable style={[styles.btn, styles.flex, styles.grey]} onPress={atCentre}><Text style={styles.btnText}>I'm at its centre</Text></Pressable>
            </View>
          )}
          <Text style={styles.small}>
            Walk around it: follow the boundary lines once (most accurate). Centre: uses the standard size for that sport; then
            nudge and rotate it to match the photo.
          </Text>
        </View>
      )}

      <Text style={styles.h2}>On the ground ({ground.landmarks.length})</Text>
      {ground.landmarks.map((lm) => (
        <Pressable key={lm.id} style={styles.item} onLongPress={() => remove(lm)}>
          <Text style={styles.itemTitle}>{lm.name}</Text>
          <Text style={styles.small}>
            {lm.kind}{lm.length_m ? ` · ${lm.length_m.toFixed(1)} × ${(lm.width_m ?? 0).toFixed(1)} m` : ''}{lm.points ? ` · ${lm.points.length} trees` : ''} · long-press to delete
          </Text>
        </Pressable>
      ))}
    </ScrollView>
  );
}

/** Top-down map: satellite photo (if any), tracks, landmarks and the one being placed. */
function Preview({ ground, draft, sat }: { ground: GroundInfo; draft: Draft | null; sat: SatelliteInfo | null }) {
  const [w, setW] = useState(320);
  const proj = useMemo(() => makeProjector(ground.origin.lat, ground.origin.lng, ground.angle_deg), [ground]);
  const shapes = ground.landmarks.map((lm) => footprint(lm));
  const draftShape = draft ? (() => {
    const [x, y] = proj.toXY(draft.lat, draft.lng);
    return draft.kind === 'cricket'
      ? { circle: [x, y, draft.length_m / 2] as [number, number, number] }
      : { poly: rectCorners(x, y, draft.angle_deg - ground.angle_deg, draft.length_m, draft.width_m) };
  })() : null;

  const all: [number, number][] = [...ground.tracks.flatMap((t) => t.points), ...shapes.flatMap((s) => s.poly ?? [])];
  if (draftShape?.poly) all.push(...draftShape.poly);
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const minX = Math.min(...xs) - 15, maxX = Math.max(...xs) + 15, minY = Math.min(...ys) - 15, maxY = Math.max(...ys) + 15;
  const s = w / (maxX - minX);
  const H = (maxY - minY) * s;
  const P = (x: number, y: number) => [(x - minX) * s, (maxY - y) * s] as const;
  const pts = (poly: [number, number][]) => poly.map(([x, y]) => P(x, y).join(',')).join(' ');

  return (
    <View onLayout={(e: LayoutChangeEvent) => setW(e.nativeEvent.layout.width)} style={styles.preview}>
      <Svg width={w} height={H}>
        {sat?.available ? (
          <G transform={`translate(${P(sat.x, sat.y)[0]} ${P(sat.x, sat.y)[1]}) rotate(${sat.angle_deg})`}>
            <SvgImage href={{ uri: `${apiUrl()}${sat.url}` }} x={(-sat.width_m * s) / 2} y={(-sat.height_m * s) / 2}
              width={sat.width_m * s} height={sat.height_m * s} preserveAspectRatio="none" />
          </G>
        ) : (
          <Polygon points={`0,0 ${w},0 ${w},${H} 0,${H}`} fill="#4aa043" />
        )}
        {ground.tracks.map((t) => <Polygon key={t.id} points={pts(t.points)} fill="none" stroke="#fff" strokeWidth={1.5} />)}
        {shapes.map((sh, i) => sh.circle
          ? <Circle key={i} cx={P(sh.circle[0], sh.circle[1])[0]} cy={P(sh.circle[0], sh.circle[1])[1]} r={sh.circle[2] * s} fill="none" stroke="#FFC914" strokeWidth={1.5} />
          : sh.poly ? <Polygon key={i} points={pts(sh.poly)} fill="rgba(255,201,20,0.15)" stroke="#FFC914" strokeWidth={1.5} /> : null)}
        {shapes.flatMap((sh) => sh.dots ?? []).map(([x, y], i) => <Circle key={`t${i}`} cx={P(x, y)[0]} cy={P(x, y)[1]} r={2} fill="#2f6b2f" />)}
        {draftShape?.poly && <Polygon points={pts(draftShape.poly)} fill="rgba(228,87,46,0.25)" stroke="#E4572E" strokeWidth={2.5} />}
        {draftShape?.circle && <Circle cx={P(draftShape.circle[0], draftShape.circle[1])[0]} cy={P(draftShape.circle[0], draftShape.circle[1])[1]}
          r={draftShape.circle[2] * s} fill="rgba(228,87,46,0.2)" stroke="#E4572E" strokeWidth={2.5} />}
      </Svg>
    </View>
  );
}

function footprint(lm: LandmarkLocal): { poly?: [number, number][]; circle?: [number, number, number]; dots?: [number, number][] } {
  if (lm.points) return { dots: lm.points };
  if (lm.polygon) return { poly: lm.polygon };
  if (lm.kind === 'cricket') return { circle: [lm.x, lm.y, (lm.length_m ?? 130) / 2] };
  return { poly: rectCorners(lm.x, lm.y, lm.angle_deg, lm.length_m ?? 10, lm.width_m ?? 10) };
}

function Chip({ label, on, onPress }: { label: string; on?: boolean; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={[styles.chip, on && styles.chipOn]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Num({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [text, setText] = useState(String(value));
  useEffect(() => setText(String(value)), [value]);
  return (
    <View style={styles.flex}>
      <Text style={styles.small}>{label}</Text>
      <TextInput
        style={styles.input}
        value={text}
        keyboardType="decimal-pad"
        onChangeText={(t) => {
          setText(t);
          const v = parseFloat(t);
          if (!isNaN(v) && v > 0 && v <= 400) onChange(v);
        }}
      />
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { padding: 16, paddingBottom: 40 },
  h2: { fontSize: 17, fontWeight: '700', color: '#1d3557', marginTop: 14, marginBottom: 8 },
  small: { color: '#718096', fontSize: 12, marginTop: 4 },
  input: { backgroundColor: '#fff', borderRadius: 10, padding: 10, borderWidth: 1, borderColor: '#d9e0ea', marginTop: 6 },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: 6 },
  chip: { paddingHorizontal: 10, paddingVertical: 6, borderRadius: 14, backgroundColor: '#edf2f7' },
  chipOn: { backgroundColor: '#1d3557' },
  chipText: { color: '#1d3557', textTransform: 'capitalize' },
  chipTextOn: { color: '#fff' },
  preview: { marginTop: 14, borderRadius: 12, overflow: 'hidden', backgroundColor: '#4aa043' },
  card: { backgroundColor: '#fff', borderRadius: 14, padding: 14, marginTop: 14, borderWidth: 1, borderColor: '#e2e8f0' },
  row: { flexDirection: 'row', gap: 8, marginTop: 10 },
  flex: { flex: 1 },
  btn: { backgroundColor: '#E4572E', borderRadius: 12, padding: 13, alignItems: 'center', marginTop: 10 },
  grey: { backgroundColor: '#4a5568' },
  btnText: { color: '#fff', fontWeight: '700' },
  count: { fontSize: 20, fontWeight: '700', color: '#1d3557', textAlign: 'center', marginTop: 10 },
  item: { backgroundColor: '#fff', borderRadius: 12, padding: 12, marginBottom: 8, borderWidth: 1, borderColor: '#e2e8f0' },
  itemTitle: { fontWeight: '600', color: '#2d3748' },
});
