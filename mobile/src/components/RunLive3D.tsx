/**
 * Live 3D view during a run, like Google Maps navigation: the camera sits behind you and looks the way you run,
 * your running figure moves its legs at your real step rate, and the panel shows your speed.
 * Your position comes from this phone's GPS (every second), so it's smooth; other runners come from the server.
 */
import { activateKeepAwakeAsync, deactivateKeepAwake } from 'expo-keep-awake';
import * as Location from 'expo-location';
import { useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Modal, Pressable, StatusBar, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import { setBusy } from '../lib/crashTrail';
import { reportCrash } from '../lib/diagnostics';
import { fmtDuration, fmtKm, fmtPace } from '../lib/format';
import { projector } from '../lib/groundEdit';
import { getGround } from '../lib/groundCache';
import { useAuth, useLive } from '../lib/store';
import type { GroundInfo, RunSnapshot } from '../lib/types';
import { useLiveSocket } from '../lib/useLiveSocket';
import { colors, radius, shadow } from '../theme';
import Ground3D, { type Fail3D, type MeLive } from './Ground3D';
import Icon from './ui/Icon';

export default function RunLive3D({ visible, onClose, snapshot }: { visible: boolean; onClose: () => void; snapshot: RunSnapshot | null }) {
  const insets = useSafeAreaInsets();
  const me = useAuth((s) => s.user);
  const token = useAuth((s) => s.token);
  const liveGround = useLive((s) => s.ground);
  const runners = useLive((s) => s.runners);
  const [ground, setGround] = useState<GroundInfo | null>(liveGround);
  const [gps, setGps] = useState<{ x: number; y: number; speed: number | null; acc: number } | null>(null);

  useLiveSocket(visible);                                  // other runners
  useEffect(() => {
    if (visible && !ground) getGround().then(setGround).catch(() => {});
  }, [visible, ground]);

  // this phone's GPS while the view is open
  const toXY = useMemo(() => (ground ? projector(ground.origin, ground.angle_deg) : null), [ground]);
  useEffect(() => {
    if (!visible || !toXY) return;
    let sub: Location.LocationSubscription | null = null;
    let stop = false;
    (async () => {
      try {
        const s = await Location.watchPositionAsync({ accuracy: Location.Accuracy.BestForNavigation, timeInterval: 1000, distanceInterval: 0 }, (l) => {
          const [x, y] = toXY(l.coords.latitude, l.coords.longitude);
          const sp = l.coords.speed;
          setGps({ x, y, speed: sp != null && sp >= 0 ? sp : null, acc: l.coords.accuracy ?? 30 });
        });
        if (stop) s.remove(); else sub = s;
      } catch {
        /* no GPS: the view still shows, using the server's position for you */
      }
    })();
    return () => { stop = true; sub?.remove(); };
  }, [visible, toXY]);

  // the screen stays on while you watch yourself run
  useEffect(() => {
    if (!visible) return;
    activateKeepAwakeAsync('live3d').catch(() => {});
    return () => { deactivateKeepAwake('live3d').catch(() => {}); };
  }, [visible]);

  // if the whole app ever closes while 3D starts, the next launch opens 2D (and reports it)
  useEffect(() => {
    if (!visible) return;
    setBusy('3d', true);
    const t = setTimeout(() => setBusy('3d', false), 8000);
    return () => { clearTimeout(t); setBusy('3d', false); };
  }, [visible]);

  const speed = snapshot?.speed_ms ?? gps?.speed ?? 0;
  const meLive: MeLive | null = gps ? {
    x: gps.x, y: gps.y,
    speed_ms: gps.speed ?? snapshot?.speed_ms ?? null,
    cadence_spm: snapshot?.cadence_spm ?? null,
    laps: snapshot?.laps, distance_m: snapshot?.distance_m,
  } : null;

  const onFail = (f: Fail3D) => {
    setBusy('3d', false);
    reportCrash(`3d-${f.reason}`, `run view: ${f.message}`, `step=${f.step}; gl=${f.gl}`, token);
    onClose();
    Alert.alert('3D isn’t available right now', 'Your run is still recording. The details were sent so we can fix it.');
  };

  return (
    <Modal visible={visible} animationType="slide" onRequestClose={onClose} statusBarTranslucent>
      <StatusBar barStyle="light-content" />
      <View style={styles.wrap}>
        {ground && me ? (
          <Ground3D ground={ground} runners={runners} meId={me.id} variant="run" meLive={meLive} topInset={insets.top + 64} onFail={onFail} />
        ) : (
          <View style={styles.center}><ActivityIndicator color={colors.white} /></View>
        )}

        <View style={[styles.top, { paddingTop: insets.top + 10 }]} pointerEvents="box-none">
          <Pressable onPress={onClose} style={[styles.close, shadow.md]} accessibilityLabel="Close 3D view">
            <Icon name="chevron-down" size={24} color={colors.ink} />
          </Pressable>
          <View style={[styles.status, shadow.md]}>
            <View style={[styles.dot, { backgroundColor: snapshot?.status === 'on_track' ? colors.green : colors.amber }]} />
            <Text style={styles.statusText}>{snapshot?.status === 'on_track' ? 'On the track' : snapshot?.status === 'on_field' ? 'On the field' : 'Finding you…'}</Text>
          </View>
          {gps && <Text style={[styles.gps, shadow.sm]}>GPS ±{Math.round(gps.acc)} m</Text>}
        </View>

        <View style={[styles.hud, shadow.lg, { marginBottom: insets.bottom + 16 }]}>
          <View style={styles.speedBox}>
            <Text style={styles.speed}>{(speed * 3.6).toFixed(1)}</Text>
            <Text style={styles.speedUnit}>km/h</Text>
          </View>
          <View style={styles.sep} />
          <View style={styles.grid}>
            <Hud label="Pace" value={fmtPace(snapshot?.pace_s_per_km ?? null)} />
            <Hud label="Distance" value={fmtKm(snapshot?.distance_m ?? 0)} />
            <Hud label="Laps" value={String(snapshot?.laps ?? 0)} />
            <Hud label="Time" value={fmtDuration(snapshot?.duration_s ?? 0)} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

function Hud({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.cell}>
      <Text style={styles.cellLabel}>{label}</Text>
      <Text style={styles.cellValue} numberOfLines={1}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: colors.navy },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center' },
  top: { position: 'absolute', left: 12, right: 12, top: 0, flexDirection: 'row', alignItems: 'center', gap: 10 },
  close: { width: 44, height: 44, borderRadius: 22, backgroundColor: colors.white, alignItems: 'center', justifyContent: 'center' },
  status: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: colors.white, borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 10 },
  dot: { width: 9, height: 9, borderRadius: 5 },
  statusText: { fontWeight: '800', color: colors.ink },
  gps: { marginLeft: 'auto', color: colors.white, backgroundColor: 'rgba(19,35,63,0.8)', borderRadius: radius.pill, paddingHorizontal: 10, paddingVertical: 6, fontSize: 12, fontWeight: '700', overflow: 'hidden' },
  hud: { position: 'absolute', left: 12, right: 12, bottom: 0, flexDirection: 'row', alignItems: 'center', backgroundColor: 'rgba(19,35,63,0.95)', borderRadius: radius.xl, padding: 14 },
  speedBox: { alignItems: 'center', minWidth: 92 },
  speed: { color: colors.white, fontSize: 40, fontWeight: '900', letterSpacing: -1, fontVariant: ['tabular-nums'] },
  speedUnit: { color: colors.orange, fontWeight: '800', fontSize: 13, marginTop: -4 },
  sep: { width: StyleSheet.hairlineWidth, alignSelf: 'stretch', backgroundColor: 'rgba(255,255,255,0.2)', marginHorizontal: 12 },
  grid: { flex: 1, flexDirection: 'row', flexWrap: 'wrap' },
  cell: { width: '50%', paddingVertical: 4 },
  cellLabel: { color: '#AFC0DC', fontSize: 11, fontWeight: '700', textTransform: 'uppercase', letterSpacing: 0.5 },
  cellValue: { color: colors.white, fontSize: 18, fontWeight: '800', fontVariant: ['tabular-nums'] },
});
