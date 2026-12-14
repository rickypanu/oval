import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Ground2D from '../../components/Ground2D';
import Ground3D, { type Fail3D } from '../../components/Ground3D';
import Icon from '../../components/ui/Icon';
import Segmented from '../../components/ui/Segmented';
import { api } from '../../lib/api';
import { lastCrash, setBusy } from '../../lib/crashTrail';
import { deviceName, reportCrash } from '../../lib/diagnostics';
import { fmtKm, fmtPace } from '../../lib/format';
import { useAuth, useLive } from '../../lib/store';
import type { SatelliteInfo } from '../../lib/types';
import { useLiveSocket } from '../../lib/useLiveSocket';
import { colors, radius, shadow, type } from '../../theme';

const VIEW_KEY = 'ovalo_ground_view';

const FAIL_TEXT: Record<Fail3D['reason'], string> = {
  'renderer-gone': 'The 3D graphics stopped on this phone',
  'no-webgl': 'This phone can’t draw 3D graphics',
  'context-lost': 'This phone kept taking the 3D graphics away',
  script: 'The 3D view hit an error',
  timeout: 'The 3D view took too long to start',
};

export default function GroundScreen() {
  const focused = useIsFocused();
  const insets = useSafeAreaInsets();
  const { ground, runners, access, lockedMessage, runnersCount, connected, setGround } = useLive();
  const me = useAuth((s) => s.user);
  const token = useAuth((s) => s.token);
  // ?follow=<user id> comes from a LIVE story or a "started a run" notification
  const { follow, t: followKey } = useLocalSearchParams<{ follow?: string; t?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [satellite, setSatellite] = useState<SatelliteInfo | null>(null);

  useLiveSocket(focused);

  // 2D map or 3D view. The choice is remembered. If 3D closed the whole app last time, start in 2D.
  const crashed3d = lastCrash() === '3d';
  const [mode, setMode] = useState<'2d' | '3d' | null>(crashed3d ? '2d' : null);
  const [note, setNote] = useState<string | null>(crashed3d ? 'Ovalo closed while opening 3D last time, so this is the 2D map.' : null);
  useEffect(() => {
    if (crashed3d) return;
    SecureStore.getItemAsync(VIEW_KEY)
      .then((v) => setMode(v === '2d' ? '2d' : '3d'))
      .catch(() => setMode('3d'));
  }, [crashed3d]);
  const choose = (m: '2d' | '3d') => {
    setMode(m);
    setNote(null);
    SecureStore.setItemAsync(VIEW_KEY, m).catch(() => {});
  };

  // The 3D view failed but the app is fine (it runs in its own WebView process): go to 2D, tell the server.
  const on3dFail = (f: Fail3D) => {
    setMode('2d');
    SecureStore.setItemAsync(VIEW_KEY, '2d').catch(() => {});
    setNote(`${FAIL_TEXT[f.reason]}, so this is the 2D map.`);
    setBusy('3d', false);
    reportCrash(`3d-${f.reason}`, f.message, `step=${f.step}; gl=${f.gl}`, token);
  };

  // Start 3D a moment after the screen is up, never during app start or a screen change.
  const [viewReady, setViewReady] = useState(false);
  useEffect(() => {
    if (mode !== '3d' || !ground) {
      setViewReady(false);
      return;
    }
    let t: ReturnType<typeof setTimeout> | undefined;
    const raf = requestAnimationFrame(() => { t = setTimeout(() => setViewReady(true), 400); });
    return () => {
      cancelAnimationFrame(raf);
      if (t) clearTimeout(t);
    };
  }, [mode, !!ground]);

  // Remember that 3D is starting; if Android still closes the whole app, the next launch opens in 2D.
  const show3d = mode === '3d' && viewReady;
  useEffect(() => {
    if (!show3d) return;
    setBusy('3d', true);
    const ok = setTimeout(() => setBusy('3d', false), 8000);
    return () => {
      clearTimeout(ok);
      setBusy('3d', false);
    };
  }, [show3d]);

  const loadGround = () => {
    setError(null);
    api.ground().then(setGround).catch((e) => setError(e instanceof Error ? e.message : 'Could not load the ground'));
  };
  useEffect(loadGround, [setGround]);
  // someone may have edited the ground (in-app editor): pick it up when this tab is opened again
  useEffect(() => {
    if (!focused || !ground) return;
    api.ground().then((g) => { if (g.version !== ground.version) setGround(g); }).catch(() => {});
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focused]);
  useEffect(() => {
    api.satellite().then(setSatellite).catch(() => setSatellite({ available: false }));
  }, [ground?.calibrated, ground?.landmarks?.length]);

  if (!ground) {
    return (
      <View style={[styles.center, { paddingTop: insets.top }]}>
        {error ? (
          <>
            <View style={styles.errIcon}><Icon name="cloud-offline-outline" size={30} color={colors.muted} /></View>
            <Text style={[type.h2, { marginTop: 14 }]}>Can’t load the ground</Text>
            <Text style={[type.small, { textAlign: 'center', marginTop: 6 }]}>{error}</Text>
            <Pressable onPress={loadGround} style={styles.retry}>
              <Icon name="refresh" size={18} color={colors.white} />
              <Text style={styles.retryText}>Try again</Text>
            </Pressable>
          </>
        ) : <ActivityIndicator color={colors.orange} />}
      </View>
    );
  }

  const meLive = runners.find((r) => r.id === me?.id);
  const followed = follow ? runners.find((x) => x.id === follow) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: '#3f8f3a' }}>
      <View style={{ flex: 1, paddingTop: mode === '2d' ? insets.top + 56 : 0, paddingBottom: mode === '2d' ? 96 : 0 }}>
        {show3d ? (
          <Ground3D ground={ground} runners={runners} meId={me?.id} satellite={satellite} active={focused}
            followId={follow || null} followKey={followKey} onStopFollow={() => router.setParams({ follow: '', t: '' })}
            onFail={on3dFail} />
        ) : mode === '2d' ? (
          <Ground2D ground={ground} runners={runners} meId={me?.id} />
        ) : (
          <View style={styles.center}><ActivityIndicator color={colors.white} /></View>
        )}
      </View>

      {/* top bar */}
      <View style={[styles.top, { paddingTop: insets.top + 8 }]} pointerEvents="box-none">
        <View style={[styles.livePill, shadow.md]}>
          <View style={[styles.dot, { backgroundColor: connected ? colors.green : colors.faint }]} />
          <Text style={styles.liveText}>
            {access === 'locked' ? `${runnersCount} on the ground` : connected ? `${runners.length} on the ground` : 'Connecting…'}
          </Text>
        </View>
        <Segmented
          glass
          value={mode ?? '3d'}
          onChange={choose}
          items={[{ key: '2d', label: 'Map', icon: 'map-outline' }, { key: '3d', label: '3D', icon: 'cube-outline' }]}
        />
      </View>

      {!!note && (
        <View style={[styles.note, shadow.md, { top: insets.top + 62 }]}>
          <Icon name="information-circle" size={20} color={colors.amber} />
          <View style={{ flex: 1 }}>
            <Text style={styles.noteText}>{note} Everything else works.</Text>
            <Text style={styles.noteSmall}>
              Details sent automatically ({deviceName() || 'this phone'}). Tap 3D to try again.
            </Text>
          </View>
          <Pressable onPress={() => setNote(null)} hitSlop={10}><Icon name="close" size={18} color={colors.muted} /></Pressable>
        </View>
      )}

      {mode === '2d' && !!follow && (
        <View style={[styles.note, shadow.md, { top: insets.top + 62, backgroundColor: colors.navy, borderColor: colors.navy }]}>
          <View style={styles.liveDot} />
          <Text style={[styles.noteText, { color: colors.white, flex: 1 }]} numberOfLines={2}>
            {followed ? `${followed.name} is running: ${followed.laps} ${followed.laps === 1 ? 'lap' : 'laps'}, ${fmtKm(followed.distance_m)}. Switch to 3D to follow them.` : 'They’ve left the ground (or finished).'}
          </Text>
          <Pressable onPress={() => router.setParams({ follow: '', t: '' })} hitSlop={10}><Icon name="close" size={18} color={colors.white} /></Pressable>
        </View>
      )}

      {/* bottom card */}
      <View style={styles.bottom} pointerEvents="box-none">
        <View style={[styles.card, shadow.lg]}>
          {access === 'locked' ? (
            <View style={styles.row}>
              <View style={[styles.cardIcon, { backgroundColor: colors.soft }]}><Icon name="lock-closed" size={20} color={colors.navy} /></View>
              <View style={{ flex: 1 }}>
                <Text style={type.h2}>{runnersCount} {runnersCount === 1 ? 'person is' : 'people are'} on the ground</Text>
                <Text style={type.small}>{lockedMessage}</Text>
              </View>
            </View>
          ) : meLive ? (
            <View style={styles.row}>
              <View style={[styles.cardIcon, { backgroundColor: colors.orangeSoft }]}><Icon name="walk" size={22} color={colors.orange} /></View>
              <Stat label="Distance" value={fmtKm(meLive.distance_m)} />
              <Stat label="Laps" value={String(meLive.laps)} />
              <Stat label="Pace" value={fmtPace(meLive.pace_s_per_km)} />
            </View>
          ) : (
            <Pressable style={styles.row} onPress={() => router.navigate('/run')}>
              <View style={[styles.cardIcon, { backgroundColor: colors.orangeSoft }]}><Icon name="play" size={20} color={colors.orange} /></View>
              <View style={{ flex: 1 }}>
                <Text style={type.h2}>{runners.length ? `${runners.length} running now` : 'The ground is quiet'}</Text>
                <Text style={type.small}>{runners.length ? 'Join them: start a run' : 'Be the first today: start a run'}</Text>
              </View>
              <Icon name="chevron-forward" size={20} color={colors.faint} />
            </Pressable>
          )}
          {!ground.calibrated && (
            <View style={[styles.row, { marginTop: 10 }]}>
              <Icon name="warning-outline" size={16} color={colors.amber} />
              <Text style={styles.warn}>Ground not calibrated yet: positions are approximate.</Text>
            </View>
          )}
        </View>
      </View>
    </View>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <View style={{ flex: 1 }}>
      <Text style={type.tiny}>{label}</Text>
      <Text style={styles.statValue}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24, backgroundColor: colors.bg },
  errIcon: { width: 64, height: 64, borderRadius: 32, backgroundColor: colors.soft, alignItems: 'center', justifyContent: 'center' },
  retry: { marginTop: 18, flexDirection: 'row', gap: 8, alignItems: 'center', backgroundColor: colors.navy, borderRadius: radius.pill, paddingHorizontal: 20, paddingVertical: 12 },
  retryText: { color: colors.white, fontWeight: '700' },
  top: { position: 'absolute', top: 0, left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red },
  liveText: { fontWeight: '800', color: colors.ink, fontSize: 13 },
  note: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: colors.amberSoft,
    borderRadius: radius.md, padding: 12, borderWidth: 1, borderColor: '#F5D9A8' },
  noteText: { color: '#7A4B06', fontWeight: '700', fontSize: 13, lineHeight: 18 },
  noteSmall: { color: '#8D6420', fontSize: 12, marginTop: 2 },
  bottom: { position: 'absolute', left: 12, right: 12, bottom: 12 },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.ink, marginTop: 1 },
  warn: { color: colors.amber, fontSize: 12, flex: 1 },
});
