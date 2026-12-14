/**
 * Ground editor (admin key only): fix the ground to match what is really there today.
 * Tap a shape to select it, then drag it, bend it, reshape it, or walk it again with GPS. Save sends it to
 * everyone; every save can be undone from History.
 */
import * as Location from 'expo-location';
import * as SecureStore from 'expo-secure-store';
import { router, Stack, useNavigation } from 'expo-router';
import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ActivityIndicator, Alert, KeyboardAvoidingView, Modal, Platform, Pressable, ScrollView, StyleSheet, Text, TextInput, View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import EditorMap, { type EditorMapHandle, type Tool, isDense } from '../components/editor/EditorMap';
import Icon from '../components/ui/Icon';
import IconButton from '../components/ui/IconButton';
import { api } from '../lib/api';
import { setCachedGround } from '../lib/groundCache';
import {
  type EditDoc, type EditLandmark, type Selection, type XY, MAX_HANDLES, centroid, changeCount, circle, fromServer, geomOf,
  loopLength, newLandmark, newTrack, polyArea, projector, rectToOutline, removeSelected, rotate, selectedName, toSaveBody,
  updateLandmark, updateTrack, withGeom,
} from '../lib/groundEdit';
import { useLive } from '../lib/store';

const KEY_STORE = 'ovalo_admin_key';
const ORANGE = '#FF5B2E', NAVY = '#13233F', INK = '#1d3557', MUTED = '#718096', LINE = '#e2e8f0';
const BRUSHES = [3, 8, 20, 50];
const GROUPS: { title: string; kinds: string[] }[] = [
  { title: 'Sports', kinds: ['hockey', 'football', 'cricket', 'basketball', 'volleyball', 'tennis', 'kabaddi', 'netball', 'court', 'pitch', 'sprint', 'boxing', 'climbing', 'swimming_pool'] },
  { title: 'Buildings and areas', kinds: ['building', 'stand', 'area'] },
  { title: 'Lines', kinds: ['footpath', 'road', 'wall', 'fence'] },
  { title: 'Points', kinds: ['gate', 'light', 'trees'] },
];

type WalkTarget =
  | { t: 'sel'; sel: Selection }
  | { t: 'newTrack' }
  | { t: 'newLandmark'; kind: string };
type Walk = { target: WalkTarget; pts: XY[] };

export default function GroundEditor() {
  const insets = useSafeAreaInsets();
  const navigation = useNavigation();
  const setGround = useLive((s) => s.setGround);

  const [key, setKey] = useState<string | null>(null);
  const [keyInput, setKeyInput] = useState('');
  const [checking, setChecking] = useState(true);
  const [keyError, setKeyError] = useState<string | null>(null);

  const [doc, setDoc] = useState<EditDoc | null>(null);
  const [saved, setSaved] = useState<EditDoc | null>(null);
  const [undo, setUndo] = useState<EditDoc[]>([]);
  const [sel, setSel] = useState<Selection>(null);
  const [tool, setTool] = useState<Tool>('auto');
  const [brushR, setBrushR] = useState(8);
  const [addPoint, setAddPoint] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [gps, setGps] = useState<{ p: XY; acc: number } | null>(null);
  const [gpsNote, setGpsNote] = useState<string | null>(null);
  const [walk, setWalk] = useState<Walk | null>(null);
  const [adding, setAdding] = useState<null | 'menu' | { kind: string }>(null);
  const [history, setHistory] = useState<{ id: string; saved_at: string; change: string }[] | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const map = useRef<EditorMapHandle>(null);
  const docRef = useRef(doc);
  docRef.current = doc;
  const walkRef = useRef(walk);
  walkRef.current = walk;
  const toXY = useRef<((lat: number, lng: number) => XY) | null>(null);

  const changes = doc ? changeCount(doc, saved) : 0;
  const changesRef = useRef(changes);
  changesRef.current = changes;

  // ------------------------------------------------------------------ admin key
  const load = useCallback(async (k: string) => {
    const d = fromServer(await api.groundEditDoc(k));
    toXY.current = projector(d.origin, d.angle_deg);
    setDoc(d);
    setSaved(d);
    setUndo([]);
    setSel(null);
  }, []);

  const unlock = useCallback(async (k: string, remember: boolean) => {
    setChecking(true);
    setKeyError(null);
    try {
      await api.groundAdminCheck(k);
      if (remember) await SecureStore.setItemAsync(KEY_STORE, k);
      setKey(k);
      await load(k);
    } catch (e) {
      setKeyError(e instanceof Error && /403|admin/i.test(e.message) ? 'That admin key is wrong.' : e instanceof Error ? e.message : 'Could not check the key');
      if (!remember) await SecureStore.deleteItemAsync(KEY_STORE);
    } finally {
      setChecking(false);
    }
  }, [load]);

  useEffect(() => {
    SecureStore.getItemAsync(KEY_STORE).then((k) => (k ? unlock(k, false) : setChecking(false))).catch(() => setChecking(false));
  }, [unlock]);

  // ------------------------------------------------------------------ GPS (your position, and walks)
  useEffect(() => {
    if (!doc) return;
    let sub: Location.LocationSubscription | null = null;
    let stopped = false;
    (async () => {
      const perm = await Location.requestForegroundPermissionsAsync();
      if (perm.status !== 'granted') { setGpsNote('Allow location to see yourself on the map and to walk shapes.'); return; }
      const s = await Location.watchPositionAsync(
        { accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 },
        (loc) => {
          if (!toXY.current) return;
          const p = toXY.current(loc.coords.latitude, loc.coords.longitude);
          const acc = loc.coords.accuracy ?? 30;
          setGps({ p, acc });
          const w = walkRef.current;
          if (w && acc <= 12) {
            const last = w.pts[w.pts.length - 1];
            if (!last || Math.hypot(p[0] - last[0], p[1] - last[1]) >= 1) setWalk({ ...w, pts: [...w.pts, p] });
          }
        },
      );
      if (stopped) s.remove(); else sub = s;
    })().catch(() => setGpsNote('GPS is not available.'));
    return () => { stopped = true; sub?.remove(); };
  }, [!!doc]); // eslint-disable-line react-hooks/exhaustive-deps

  // ------------------------------------------------------------------ leaving with unsaved changes
  useEffect(() => (navigation as any).addListener('beforeRemove', (e: any) => {
    if (changesRef.current === 0) return;
    e.preventDefault();
    Alert.alert('Leave without saving?', `You have ${changesRef.current} unsaved change${changesRef.current === 1 ? '' : 's'}.`, [
      { text: 'Stay', style: 'cancel' },
      { text: 'Leave', style: 'destructive', onPress: () => navigation.dispatch(e.data.action) },
    ]);
  }), [navigation]);

  // ------------------------------------------------------------------ editing helpers
  const pushUndo = () => { const d = docRef.current; if (d) setUndo((u) => [...u.slice(-49), d]); };
  const apply = (fn: (d: EditDoc) => EditDoc) => {
    const d = docRef.current;
    if (!d) return;
    pushUndo();
    setDoc(fn(d));
  };
  const flash = (t: string) => { setToast(t); setTimeout(() => setToast(null), 2600); };

  const select = (s: Selection) => { setSel(s); setTool('auto'); setAddPoint(false); };

  const save = async (note?: string) => {
    if (!doc || !key) return;
    setBusy('Saving…');
    try {
      const r = await api.saveGroundEdit(toSaveBody(doc, note), key);
      const d = fromServer(r.edit);
      setDoc(d);
      setSaved(d);
      setUndo([]);
      // keep the selection: a new thing gets its saved id now, so find it again by name
      setSel((s) => {
        if (!s || s.type === 'boundary') return s;
        if (d.tracks.some((t) => t.key === s.key) || d.landmarks.some((l) => l.key === s.key)) return s;
        const before = docRef.current;
        const was = s.type === 'track' ? before?.tracks.find((t) => t.key === s.key) : before?.landmarks.find((l) => l.key === s.key);
        const known = new Set([...(saved?.tracks ?? []).map((t) => t.id), ...(saved?.landmarks ?? []).map((l) => l.id)]);
        const again = s.type === 'track'
          ? d.tracks.find((t) => !known.has(t.id) && t.name === was?.name)
          : d.landmarks.find((l) => !known.has(l.id) && l.name === was?.name);
        return again ? { type: s.type, key: again.key } : null;
      });
      setGround(r.ground);
      setCachedGround(r.ground);
      flash(`Saved: ${r.note}`);
    } catch (e: any) {
      if (e?.status === 409) {
        Alert.alert('Someone else changed the ground', e.message, [
          { text: 'Keep my changes for now', style: 'cancel' },
          { text: 'Reload (lose mine)', style: 'destructive', onPress: () => key && load(key) },
        ]);
      } else {
        Alert.alert('Could not save', e instanceof Error ? e.message : '');
      }
    } finally {
      setBusy(null);
    }
  };

  const openHistory = async () => {
    if (!key) return;
    setBusy('Loading history…');
    try { setHistory(await api.groundHistory(key)); } catch (e) { Alert.alert('Could not load history', e instanceof Error ? e.message : ''); }
    finally { setBusy(null); }
  };
  const undoSaved = () => {
    if (!key) return;
    const go = async () => {
      setBusy('Undoing…');
      try {
        const r = await api.groundUndo(key);
        const d = fromServer(r.edit);
        setDoc(d); setSaved(d); setUndo([]); setSel(null);
        setGround(r.ground); setCachedGround(r.ground);
        setHistory(await api.groundHistory(key).catch(() => null));
        flash(`Undone: ${r.undone}`);
      } catch (e) { Alert.alert('Could not undo', e instanceof Error ? e.message : ''); }
      finally { setBusy(null); }
    };
    if (changes > 0) {
      Alert.alert('Undo the last save?', 'Your unsaved changes will be lost too.', [{ text: 'Cancel', style: 'cancel' }, { text: 'Undo', style: 'destructive', onPress: go }]);
    } else go();
  };

  // ------------------------------------------------------------------ walking a shape with GPS
  const startWalk = (target: WalkTarget) => {
    if (!gps) {
      Alert.alert('No GPS yet', gpsNote ?? 'Wait until the blue dot shows where you are, then try again.');
      return;
    }
    setAdding(null);
    setWalk({ target, pts: [] });
  };

  const finishWalk = () => {
    const w = walkRef.current;
    const d = docRef.current;
    if (!w || !d) return;
    const tg = w.target;
    const isLine = tg.t === 'newLandmark' ? d.kinds[tg.kind]?.shape === 'line' : tg.t === 'sel' && geomOf(d, tg.sel)?.closed === false;
    const need = isLine ? 2 : 8;
    if (w.pts.length < need) {
      Alert.alert('Not enough of a walk', `Only ${w.pts.length} GPS points so far. Keep walking (points are added every metre when GPS is better than ±12 m).`);
      return;
    }
    let next = d;
    let s: Selection = null;
    if (tg.t === 'newTrack') {
      const t = newTrack(d, 'New track', w.pts, true);
      next = { ...d, tracks: [...d.tracks, t] };
      s = { type: 'track', key: t.key };
    } else if (tg.t === 'newLandmark') {
      const lm = newLandmark(d, tg.kind, centroid(w.pts));
      const shape = d.kinds[tg.kind]?.shape;
      const walked: EditLandmark = shape === 'line' ? { ...lm, line: w.pts, walked: true }
        : tg.kind === 'area' || tg.kind === 'building' ? { ...lm, shape: 'polygon', polygon: w.pts, x: null, y: null, walked: true }
        : { ...lm, polygon: w.pts, walked: true };                 // rectangle fitted to the walk when saved
      next = { ...d, landmarks: [...d.landmarks, walked] };
      s = { type: 'landmark', key: walked.key };
    } else {
      next = withGeom(d, tg.sel, w.pts, true);
      s = tg.sel;
    }
    pushUndo();
    setDoc(next);
    setSel(s);
    setWalk(null);
    Alert.alert('Walk recorded', `${w.pts.length} points, ${Math.round(loopLength(w.pts, !isLine))} m. Save now? The server smooths the GPS wobble ${isLine ? '' : 'and fits courts to a clean rectangle '}when you save; you can fine-tune it after.`, [
      { text: 'Later', style: 'cancel' },
      { text: 'Save now', onPress: () => setTimeout(() => saveRef.current?.(), 50) },
    ]);
  };
  const saveRef = useRef<() => void>(() => {});
  saveRef.current = () => { save(); };

  // ------------------------------------------------------------------ adding
  const placeAt = (): XY => (gps && map.current && Math.hypot(gps.p[0] - map.current.center()[0], gps.p[1] - map.current.center()[1]) < 30 ? gps.p : map.current?.center() ?? [0, 0]);
  const addLandmark = (kind: string, where: 'centre' | 'gps') => {
    const d = docRef.current;
    if (!d) return;
    if (where === 'gps' && !gps) { Alert.alert('No GPS yet', 'Wait for the blue dot.'); return; }
    const lm = newLandmark(d, kind, where === 'gps' ? gps!.p : map.current?.center() ?? [0, 0]);
    apply((x) => ({ ...x, landmarks: [...x.landmarks, lm] }));
    setSel({ type: 'landmark', key: lm.key });
    setTool('auto');
    setAdding(null);
  };
  const drawTrack = () => {
    const d = docRef.current;
    if (!d) return;
    const t = newTrack(d, 'New track', circle(placeAt(), 30), false);
    apply((x) => ({ ...x, tracks: [...x.tracks, t] }));
    setSel({ type: 'track', key: t.key });
    setAdding(null);
  };

  // ------------------------------------------------------------------ screens
  if (checking) return <View style={styles.center}><Stack.Screen options={{ title: 'Edit the ground' }} /><ActivityIndicator color={ORANGE} /></View>;

  if (!key || !doc) {
    return (
      <KeyboardAvoidingView style={[styles.center, { backgroundColor: '#f7f8fb' }]} behavior={Platform.OS === 'ios' ? 'padding' : undefined}>
        <Stack.Screen options={{ title: 'Edit the ground' }} />
        <View style={styles.unlock}>
          <Text style={styles.h1}>Ground editor</Text>
          <Text style={styles.p}>Fix the ground to match what’s really there: move courts, add a new wall or path, bend a track that
            changed. Only people with the admin key can do this. Every save can be undone.</Text>
          <TextInput style={styles.input} value={keyInput} onChangeText={setKeyInput} placeholder="Admin key" secureTextEntry autoCapitalize="none" autoCorrect={false} />
          {!!keyError && <Text style={styles.err}>{keyError}</Text>}
          <Pressable style={[styles.btn, !keyInput && styles.off]} disabled={!keyInput} onPress={() => unlock(keyInput.trim(), true)}>
            <Text style={styles.btnText}>Unlock</Text>
          </Pressable>
          <Text style={[styles.small, { marginTop: 12 }]}>The key is the ADMIN_KEY you set on Render. This phone remembers it until you tap “Forget key”.</Text>
        </View>
      </KeyboardAvoidingView>
    );
  }

  const dense = sel ? isDense(doc, sel) : false;
  const g = sel ? geomOf(doc, sel) : null;
  const lm = sel?.type === 'landmark' ? doc.landmarks.find((l) => l.key === sel.key) : undefined;
  const tr = sel?.type === 'track' ? doc.tracks.find((t) => t.key === sel.key) : undefined;
  const effTool: Tool = tool !== 'auto' ? tool : lm?.shape === 'rect' && !(lm.walked && lm.polygon) ? 'auto' : dense ? 'bend' : 'points';

  return (
    <View style={{ flex: 1, backgroundColor: NAVY }}>
      <Stack.Screen options={{ headerShown: false }} />
      {/* top bar */}
      <View style={[styles.bar, { paddingTop: insets.top + 6 }]}>
        <Pressable onPress={() => router.back()} hitSlop={10} accessibilityLabel="Back"><Icon name="chevron-back" size={26} color="#fff" /></Pressable>
        <Text style={styles.barTitle}>Edit ground</Text>
        <Pressable onPress={() => { const u = undo[undo.length - 1]; if (u) { setUndo(undo.slice(0, -1)); setDoc(u); } }} disabled={!undo.length} hitSlop={8}>
          <View style={[{ flexDirection: 'row', alignItems: 'center', gap: 4 }, !undo.length && styles.dim]}>
            <Icon name="arrow-undo" size={18} color="#fff" /><Text style={styles.barBtn}>Undo</Text>
          </View>
        </Pressable>
        <Pressable onPress={() => save()} disabled={!changes || !!busy} style={[styles.saveBtn, (!changes || !!busy) && styles.off]}>
          <Text style={styles.saveText}>Save{changes ? ` (${changes})` : ''}</Text>
        </Pressable>
      </View>

      <View style={{ flex: 1 }}>
        <EditorMap
          ref={map}
          doc={doc}
          sel={sel}
          tool={tool}
          brushRadius={brushR}
          addPoint={addPoint}
          gps={gps}
          walk={walk?.pts ?? null}
          onSelect={(s) => !walk && select(s)}
          onEditStart={pushUndo}
          onDoc={setDoc}
          onAddPoint={(p) => lm && apply((d) => updateLandmark(d, lm.key, { points: [...(lm.points ?? []), p] }))}
        />
        <View style={styles.fabs}>
          <IconButton icon="locate" label="Centre on me" onPress={() => (gps ? map.current?.centerOn(gps.p) : Alert.alert('No GPS yet', gpsNote ?? 'Waiting for your location…'))} />
          <IconButton icon="scan-outline" label="Show the whole ground" onPress={() => map.current?.fit()} testID="fit" />
          {!walk && <IconButton icon="add" label="Add something" active onPress={() => setAdding('menu')} testID="add" />}
        </View>
        {gps && <Text style={styles.gpsTag}>GPS ±{Math.round(gps.acc)} m</Text>}
        {!!toast && <View style={styles.toast}><Text style={styles.toastText} numberOfLines={3}>{toast}</Text></View>}
        {!!busy && <View style={styles.busy}><ActivityIndicator color="#fff" /><Text style={styles.busyText}>{busy}</Text></View>}
      </View>

      {/* bottom panel */}
      <View style={[styles.panel, { paddingBottom: insets.bottom + 10 }]}>
        {walk ? (
          <WalkPanel walk={walk} acc={gps?.acc ?? null} doc={doc} onFinish={finishWalk} onCancel={() => setWalk(null)} />
        ) : !sel ? (
          <View>
            <Text style={styles.h2}>Tap anything on the map to edit it</Text>
            <Text style={styles.small}>Drag with one finger to move around, pinch to zoom. The orange + button adds something new. The blue dot is you.</Text>
            <View style={styles.row}>
              <Chip label="Walk the boundary" onPress={() => { select({ type: 'boundary' }); startWalk({ t: 'sel', sel: { type: 'boundary' } }); }} />
              <Chip label="History" onPress={openHistory} />
              <Chip label="Forget key" onPress={async () => {
                if (changes) { Alert.alert('Save or undo your changes first'); return; }
                await SecureStore.deleteItemAsync(KEY_STORE); setKey(null); setDoc(null); setKeyInput('');
              }} />
            </View>
          </View>
        ) : (
          <ScrollView style={{ maxHeight: 290 }} keyboardShouldPersistTaps="handled">
            <View style={[styles.row, { justifyContent: 'space-between', marginTop: 0 }]}>
              <Text style={styles.h2} numberOfLines={1}>
                {selectedName(doc, sel)} <Text style={styles.kind}>{sel.type === 'boundary' ? '' : sel.type === 'track' ? 'track' : doc.kinds[lm!.kind]?.label ?? lm!.kind}</Text>
              </Text>
              <Pressable onPress={() => select(null)} hitSlop={10}><Text style={styles.done}>Done</Text></Pressable>
            </View>
            <Text style={styles.small}>{describe(doc, sel, effTool, g?.pts.length ?? 0)}</Text>

            {(sel.type !== 'boundary') && (
              <TextInput style={[styles.input, { marginTop: 8 }]} value={selectedName(doc, sel)} maxLength={sel.type === 'track' ? 40 : 60}
                onChangeText={(t) => setDoc(sel.type === 'track' ? updateTrack(doc, sel.key, { name: t }) : updateLandmark(doc, sel.key, { name: t }))}
                onFocus={pushUndo} placeholder="Name" />
            )}

            {/* how dragging works for this shape */}
            {!(lm?.shape === 'rect' && !(lm.walked && lm.polygon)) && lm?.shape !== 'points' && (
              <View style={styles.row}>
                <Chip label="Move all" on={effTool === 'move'} onPress={() => setTool('move')} />
                <Chip label="Bend" on={effTool === 'bend'} onPress={() => setTool('bend')} />
                <Chip label="Corners" on={effTool === 'points'} disabled={(g?.pts.length ?? 0) > MAX_HANDLES} onPress={() => setTool('points')} />
              </View>
            )}
            {lm?.shape === 'rect' && !(lm.walked && lm.polygon) && (
              <View style={styles.row}>
                <Chip label="Drag & handles" on={tool !== 'move'} onPress={() => setTool('auto')} />
                <Chip label="Move only" on={tool === 'move'} onPress={() => setTool('move')} />
              </View>
            )}
            {effTool === 'bend' && (
              <View style={styles.row}>
                <Text style={styles.label}>Brush</Text>
                {BRUSHES.map((b) => <Chip key={b} label={`${b} m`} on={brushR === b} onPress={() => setBrushR(b)} />)}
              </View>
            )}

            {/* rotate (rectangles rotate with the ↻ handle too) */}
            {lm?.shape !== 'points' && (
              <View style={styles.row}>
                <Text style={styles.label}>Turn</Text>
                {[-5, -1, 1, 5].map((deg) => (
                  <Chip key={deg} label={`${deg < 0 ? '⟲' : '⟳'} ${Math.abs(deg)}°`} onPress={() => apply((d) => {
                    if (lm?.shape === 'rect' && !(lm.walked && lm.polygon)) return updateLandmark(d, lm.key, { angle_deg: lm.angle_deg - deg });
                    const gg = geomOf(d, sel)!;
                    return withGeom(d, sel, rotate(gg.pts, -deg, centroid(gg.pts)));
                  })} />
                ))}
              </View>
            )}

            {lm?.shape === 'rect' && !(lm.walked && lm.polygon) && (
              <>
                <View style={styles.row}>
                  <Num label="Length m" value={lm.length_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { length_m: v }))} />
                  <Num label="Width m" value={lm.width_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { width_m: v }))} />
                  <Num label="Angle °" value={Math.round(lm.angle_deg)} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { angle_deg: v }))} allowZero />
                </View>
                <View style={styles.row}>
                  <Chip label="Make outline (drag each corner)" onPress={() => { apply((d) => rectToOutline(d, lm.key)); setTool('points'); }} />
                </View>
              </>
            )}
            {lm && (lm.shape === 'rect' || lm.shape === 'polygon') && (
              <View style={styles.row}>
                <Num label="Height m" value={lm.height_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { height_m: v }))} allowZero />
                <Num label="Fence m" value={lm.fence_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { fence_m: v || null }))} allowZero />
                <Num label="Wall m" value={lm.wall_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { wall_m: v || null }))} allowZero />
                <Num label="Roof m" value={lm.roof_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { roof_m: v || null }))} allowZero />
              </View>
            )}
            {lm?.shape === 'line' && (
              <View style={styles.row}>
                <Num label="Width m" value={lm.width_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { width_m: v }))} />
                {(lm.kind === 'wall' || lm.kind === 'fence') && <Num label="Height m" value={lm.height_m} onDone={(v) => apply((d) => updateLandmark(d, lm.key, { height_m: v }))} />}
              </View>
            )}
            {lm?.shape === 'points' && (
              <View style={styles.row}>
                <Chip label={addPoint ? 'Tapping adds trees ✓' : 'Tap map to add trees'} on={addPoint} onPress={() => setAddPoint(!addPoint)} />
                <Chip label="Tree where I stand" onPress={() => gps ? apply((d) => updateLandmark(d, lm.key, { points: [...(lm.points ?? []), gps.p] })) : Alert.alert('No GPS yet')} />
                <Text style={styles.small}>Hold a tree to delete it.</Text>
              </View>
            )}
            {tr && (
              <>
                <View style={styles.row}>
                  <Num label="Width m" value={tr.width_m} onDone={(v) => apply((d) => updateTrack(d, tr.key, { width_m: v }))} />
                  <Num label="Lanes" value={tr.lanes} onDone={(v) => apply((d) => updateTrack(d, tr.key, { lanes: Math.max(1, Math.min(10, Math.round(v))) }))} />
                  <Text style={styles.small}>{Math.round(loopLength(tr.points))} m loop</Text>
                </View>
                <View style={styles.row}>
                  {['dirt', 'grass', 'cinder', 'synthetic'].map((sf) => (
                    <Chip key={sf} label={sf} on={(tr.surface ?? 'dirt') === sf} onPress={() => apply((d) => updateTrack(d, tr.key, { surface: sf }))} />
                  ))}
                </View>
              </>
            )}

            {/* GPS */}
            <View style={styles.row}>
              {lm?.shape !== 'points' && (
                <Chip label={sel.type === 'track' ? 'Walk this track again' : sel.type === 'boundary' ? 'Walk the boundary again' : lm?.shape === 'line' ? 'Walk along it' : 'Walk around its edge'}
                  onPress={() => startWalk({ t: 'sel', sel })} />
              )}
              {lm && lm.shape === 'rect' && !(lm.walked && lm.polygon) && (
                <Chip label="Move to where I stand" onPress={() => gps ? apply((d) => updateLandmark(d, lm.key, { x: gps.p[0], y: gps.p[1] })) : Alert.alert('No GPS yet')} />
              )}
            </View>

            {sel.type !== 'boundary' && !tr?.main && (
              <Pressable style={styles.delete} onPress={() => Alert.alert(`Delete ${selectedName(doc, sel)}?`, 'You can still undo, or not save.', [
                { text: 'Cancel', style: 'cancel' },
                { text: 'Delete', style: 'destructive', onPress: () => { apply((d) => removeSelected(d, sel)); setSel(null); } },
              ])}>
                <Text style={styles.deleteText}>Delete</Text>
              </Pressable>
            )}
            {tr?.main && <Text style={styles.small}>The main oval can’t be deleted (leaderboards use it), but you can reshape it.</Text>}
          </ScrollView>
        )}
      </View>

      {/* add something */}
      <Modal visible={!!adding} transparent animationType="slide" onRequestClose={() => setAdding(null)}>
        <Pressable style={styles.backdrop} onPress={() => setAdding(null)}>
          <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 14 }]} onPress={() => {}}>
            {adding === 'menu' ? (
              <ScrollView style={{ maxHeight: 520 }}>
                <Text style={styles.h2}>Add to the ground</Text>
                <Text style={styles.label}>Track</Text>
                <View style={styles.row}>
                  <Chip label="Walk a new track" onPress={() => startWalk({ t: 'newTrack' })} />
                  <Chip label="Draw a new loop" onPress={drawTrack} />
                </View>
                {GROUPS.map((grp) => (
                  <View key={grp.title}>
                    <Text style={styles.label}>{grp.title}</Text>
                    <View style={styles.row}>
                      {grp.kinds.filter((k) => doc.kinds[k]).map((k) => <Chip key={k} label={doc.kinds[k].label} onPress={() => setAdding({ kind: k })} />)}
                    </View>
                  </View>
                ))}
              </ScrollView>
            ) : adding ? (
              <View>
                <Text style={styles.h2}>{doc.kinds[adding.kind]?.label}</Text>
                <Text style={styles.small}>How do you want to place it?</Text>
                <View style={{ gap: 8, marginTop: 12 }}>
                  <Big label="Put it in the middle of the map" hint="Then drag it into place" onPress={() => addLandmark(adding.kind, 'centre')} />
                  {doc.kinds[adding.kind]?.shape !== 'line' && (
                    <Big label="Put it where I’m standing" hint={gps ? `GPS ±${Math.round(gps.acc)} m` : 'Waiting for GPS…'} onPress={() => addLandmark(adding.kind, 'gps')} />
                  )}
                  {doc.kinds[adding.kind]?.shape !== 'points' && adding.kind !== 'gate' && adding.kind !== 'light' && (
                    <Big label={doc.kinds[adding.kind]?.shape === 'line' ? 'Walk along it' : 'Walk around its edge'}
                      hint={doc.kinds[adding.kind]?.shape === 'line' ? 'Most real' : 'Most real: size and angle come from your walk'}
                      onPress={() => startWalk({ t: 'newLandmark', kind: adding.kind })} />
                  )}
                  <Pressable onPress={() => setAdding('menu')} style={{ padding: 8 }}><Text style={styles.small}>‹ Back</Text></Pressable>
                </View>
              </View>
            ) : null}
          </Pressable>
        </Pressable>
      </Modal>

      {/* saved history */}
      <Modal visible={!!history} transparent animationType="slide" onRequestClose={() => setHistory(null)}>
        <Pressable style={styles.backdrop} onPress={() => setHistory(null)}>
          <Pressable style={[styles.sheet, { paddingBottom: insets.bottom + 14 }]} onPress={() => {}}>
            <Text style={styles.h2}>Saved changes</Text>
            <Text style={styles.small}>Newest first. Undo goes back one save at a time.</Text>
            <ScrollView style={{ maxHeight: 360, marginTop: 8 }}>
              {(history ?? []).map((h) => (
                <View key={h.id} style={styles.histRow}>
                  <Text style={styles.histChange}>{h.change}</Text>
                  <Text style={styles.small}>{new Date(h.saved_at).toLocaleString()}</Text>
                </View>
              ))}
              {history?.length === 0 && <Text style={styles.small}>Nothing saved yet.</Text>}
            </ScrollView>
            {!!history?.length && (
              <Pressable style={[styles.btn, { marginTop: 12 }]} onPress={undoSaved}><Text style={styles.btnText}>Undo the last save</Text></Pressable>
            )}
          </Pressable>
        </Pressable>
      </Modal>
    </View>
  );
}

function describe(doc: EditDoc, sel: Selection, tool: Tool, n: number): string {
  const lm = sel?.type === 'landmark' ? doc.landmarks.find((l) => l.key === sel.key) : undefined;
  if (lm?.walked) return 'Walked: it’s cleaned up when you save, then you can fine-tune it.';
  if (lm?.shape === 'rect') return 'Drag it to move. Orange dots: drag to make longer or wider. ↻: drag to turn.';
  if (lm?.shape === 'points') return 'Drag a tree to move it.';
  if (tool === 'move') return 'Drag the shape to move all of it.';
  if (tool === 'bend') return `Drag on the line: everything within the brush follows your finger smoothly (${n} points).`;
  return 'Drag a white dot to move a corner, drag a + to add one, hold a dot to delete it.';
}

function Chip({ label, on, onPress, disabled }: { label: string; on?: boolean; onPress: () => void; disabled?: boolean }) {
  return (
    <Pressable onPress={onPress} disabled={disabled} style={[styles.chip, on && styles.chipOn, disabled && styles.off]}>
      <Text style={[styles.chipText, on && styles.chipTextOn]}>{label}</Text>
    </Pressable>
  );
}

function Big({ label, hint, onPress }: { label: string; hint: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={styles.big}>
      <Text style={styles.bigLabel}>{label}</Text>
      <Text style={styles.small}>{hint}</Text>
    </Pressable>
  );
}

function Num({ label, value, onDone, allowZero }: { label: string; value: number | null; onDone: (v: number) => void; allowZero?: boolean }) {
  const [t, setT] = useState(value == null ? '' : String(Math.round(value * 10) / 10));
  useEffect(() => { setT(value == null ? '' : String(Math.round(value * 10) / 10)); }, [value]);
  return (
    <View style={styles.num}>
      <Text style={styles.numLabel}>{label}</Text>
      <TextInput
        style={styles.numInput}
        value={t}
        onChangeText={setT}
        keyboardType="decimal-pad"
        onEndEditing={() => {
          const v = Number(t.replace(',', '.'));
          if (Number.isFinite(v) && (allowZero ? v >= 0 : v > 0) && v !== value) onDone(v);
          else setT(value == null ? '' : String(Math.round(value * 10) / 10));
        }}
      />
    </View>
  );
}

function WalkPanel({ walk, acc, doc, onFinish, onCancel }: { walk: Walk; acc: number | null; doc: EditDoc; onFinish: () => void; onCancel: () => void }) {
  const tg = walk.target;
  const what = tg.t === 'newTrack' ? 'the new track: one full loop'
    : tg.t === 'newLandmark' ? `${doc.kinds[tg.kind]?.label ?? tg.kind}: ${doc.kinds[tg.kind]?.shape === 'line' ? 'from one end to the other' : 'all the way round its edge'}`
    : tg.sel?.type === 'boundary' ? 'the edge of the whole ground (where “at the ground” should end)'
    : tg.sel?.type === 'track' ? `${selectedName(doc, tg.sel)}: one full loop`
    : `${selectedName(doc, tg.sel)}: ${geomOf(doc, tg.sel)?.closed ? 'all the way round' : 'from one end to the other'}`;
  const good = acc != null && acc <= 12;
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: '#e53e3e' }} />
        <Text style={styles.h2}>Recording your walk</Text>
      </View>
      <Text style={styles.small}>Walk {what}. Keep the phone in your hand with the screen on. Your path is the yellow line.</Text>
      <View style={[styles.row, { justifyContent: 'space-between' }]}>
        <Text style={styles.walkStat}>{walk.pts.length} points · {Math.round(loopLength(walk.pts, false))} m</Text>
        <Text style={[styles.walkStat, { color: good ? '#2f855a' : '#c05621' }]}>{acc == null ? 'No GPS' : `GPS ±${Math.round(acc)} m${good ? '' : ' (waiting for better)'}`}</Text>
      </View>
      {walk.pts.length > 2 && polyArea(walk.pts) > 0 && <Text style={styles.small}>Area so far: {Math.round(polyArea(walk.pts))} m²</Text>}
      <View style={[styles.row, { marginTop: 10 }]}>
        <Pressable style={[styles.btn, { flex: 1, backgroundColor: '#fff', borderWidth: 1, borderColor: INK }]} onPress={onCancel}><Text style={[styles.btnText, { color: INK }]}>Cancel</Text></Pressable>
        <Pressable style={[styles.btn, { flex: 2 }]} onPress={onFinish}><Text style={styles.btnText}>Finish walk</Text></Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 20 },
  unlock: { backgroundColor: '#fff', borderRadius: 16, padding: 20, alignSelf: 'stretch', borderWidth: 1, borderColor: LINE },
  h1: { fontSize: 22, fontWeight: '800', color: INK },
  h2: { fontSize: 16, fontWeight: '800', color: INK, flexShrink: 1 },
  p: { color: '#4a5568', marginVertical: 10, lineHeight: 20 },
  small: { color: MUTED, fontSize: 12, marginTop: 2 },
  kind: { color: MUTED, fontWeight: '600', fontSize: 13 },
  done: { color: ORANGE, fontWeight: '800', fontSize: 15 },
  label: { color: INK, fontWeight: '700', marginRight: 2, fontSize: 13, marginTop: 6 },
  err: { color: '#e53e3e', marginTop: 8 },
  input: { backgroundColor: '#fff', borderWidth: 1, borderColor: LINE, borderRadius: 10, paddingHorizontal: 12, paddingVertical: 9, fontSize: 15, color: '#2d3748' },
  btn: { backgroundColor: ORANGE, borderRadius: 12, paddingVertical: 12, alignItems: 'center', marginTop: 12 },
  btnText: { color: '#fff', fontWeight: '800', fontSize: 15 },
  off: { opacity: 0.45 },
  bar: { flexDirection: 'row', alignItems: 'center', gap: 14, paddingHorizontal: 12, paddingBottom: 8, backgroundColor: NAVY },
  barIcon: { color: '#fff', fontSize: 30, lineHeight: 30, marginTop: -4 },
  barTitle: { color: '#fff', fontWeight: '800', fontSize: 17, flex: 1 },
  barBtn: { color: '#fff', fontWeight: '700' },
  dim: { opacity: 0.4 },
  saveBtn: { backgroundColor: ORANGE, borderRadius: 10, paddingHorizontal: 14, paddingVertical: 8 },
  saveText: { color: '#fff', fontWeight: '800' },
  fabs: { position: 'absolute', right: 12, top: 12, gap: 10 },
  fab: { width: 44, height: 44, borderRadius: 22, backgroundColor: '#fff', alignItems: 'center', justifyContent: 'center', elevation: 3 },
  fabText: { fontSize: 20, color: INK, fontWeight: '800' },
  gpsTag: { position: 'absolute', left: 12, top: 12, color: '#fff', backgroundColor: 'rgba(19,35,63,0.75)', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, fontSize: 12, fontWeight: '700' },
  toast: { position: 'absolute', left: 12, right: 70, bottom: 12, backgroundColor: 'rgba(19,35,63,0.92)', borderRadius: 10, padding: 10 },
  toastText: { color: '#fff', fontWeight: '600' },
  busy: { position: 'absolute', left: 0, right: 0, top: 0, bottom: 0, backgroundColor: 'rgba(0,0,0,0.35)', alignItems: 'center', justifyContent: 'center' },
  busyText: { color: '#fff', marginTop: 8, fontWeight: '700' },
  panel: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, paddingHorizontal: 14, paddingTop: 12 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8, marginTop: 10 },
  chip: { paddingHorizontal: 12, paddingVertical: 8, borderRadius: 16, backgroundColor: '#edf2f7' },
  chipOn: { backgroundColor: INK },
  chipText: { color: INK, fontWeight: '600', fontSize: 13 },
  chipTextOn: { color: '#fff' },
  num: { width: 76 },
  numLabel: { color: MUTED, fontSize: 11, fontWeight: '700' },
  numInput: { borderWidth: 1, borderColor: LINE, borderRadius: 8, paddingHorizontal: 8, paddingVertical: 5, fontSize: 15, color: '#2d3748', marginTop: 2 },
  delete: { marginTop: 14, marginBottom: 4, alignSelf: 'flex-start', paddingVertical: 8, paddingHorizontal: 14, borderRadius: 10, borderWidth: 1, borderColor: '#feb2b2' },
  deleteText: { color: '#e53e3e', fontWeight: '800' },
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.35)', justifyContent: 'flex-end' },
  sheet: { backgroundColor: '#fff', borderTopLeftRadius: 18, borderTopRightRadius: 18, padding: 16 },
  big: { borderWidth: 1, borderColor: LINE, borderRadius: 12, padding: 12 },
  bigLabel: { fontWeight: '800', color: INK, fontSize: 15 },
  histRow: { paddingVertical: 10, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: LINE },
  histChange: { color: '#2d3748', fontWeight: '600' },
  walkStat: { color: INK, fontWeight: '800', fontSize: 15 },
});
