import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';

import Ground2D from '../../components/Ground2D';
import Ground3D from '../../components/Ground3D';
import { api } from '../../lib/api';
import { lastCrash, setBusy } from '../../lib/crashTrail';
import { fmtKm, fmtPace } from '../../lib/format';
import { useAuth, useLive } from '../../lib/store';
import type { SatelliteInfo } from '../../lib/types';
import { useLiveSocket } from '../../lib/useLiveSocket';

const VIEW_KEY = 'ovalo_ground_view';

export default function GroundScreen() {
  const focused = useIsFocused();
  const { ground, runners, access, lockedMessage, runnersCount, connected, setGround } = useLive();
  const me = useAuth((s) => s.user);
  // ?follow=<user id> comes from a LIVE story or a "started a run" notification
  const { follow, t: followKey } = useLocalSearchParams<{ follow?: string; t?: string }>();
  const [error, setError] = useState<string | null>(null);
  const [satellite, setSatellite] = useState<SatelliteInfo | null>(null);

  useLiveSocket(focused);

  // 2D map or 3D view. The choice is remembered. If 3D closed the app last time, start in 2D.
  const crashed3d = lastCrash() === '3d';
  const [mode, setMode] = useState<'2d' | '3d' | null>(crashed3d ? '2d' : null);
  const [showCrashNote, setShowCrashNote] = useState(crashed3d);
  useEffect(() => {
    if (crashed3d) return;
    SecureStore.getItemAsync(VIEW_KEY)
      .then((v) => setMode(v === '2d' ? '2d' : '3d'))
      .catch(() => setMode('3d'));
  }, [crashed3d]);
  const choose = (m: '2d' | '3d') => {
    setMode(m);
    setShowCrashNote(false);
    SecureStore.setItemAsync(VIEW_KEY, m).catch(() => {});
  };

  // Start the 3D (OpenGL) view a moment after the screen is up, never during app start or a screen change.
  const [glReady, setGlReady] = useState(false);
  useEffect(() => {
    if (mode !== '3d' || !ground) {
      setGlReady(false);
      return;
    }
    let t: ReturnType<typeof setTimeout> | undefined;
    // wait for the first frame of this screen to be drawn, then a little more
    const raf = requestAnimationFrame(() => {
      t = setTimeout(() => setGlReady(true), 600);
    });
    return () => {
      cancelAnimationFrame(raf);
      if (t) clearTimeout(t);
    };
  }, [mode, !!ground]);

  // Remember that 3D is starting; if Android closes the app now, the next launch opens in 2D.
  const show3d = mode === '3d' && glReady;
  useEffect(() => {
    if (!show3d) return;
    setBusy('3d', true);
    const ok = setTimeout(() => setBusy('3d', false), 6000);   // survived 6 s of 3D: it works on this phone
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
  useEffect(() => {
    api.satellite().then(setSatellite).catch(() => setSatellite({ available: false }));
  }, [ground?.calibrated, ground?.landmarks?.length]);

  if (!ground) {
    return (
      <View style={styles.center}>
        {error ? (
          <>
            <Text style={styles.muted}>{error}</Text>
            <Pressable onPress={loadGround} style={styles.retry}><Text style={styles.retryText}>Retry</Text></Pressable>
          </>
        ) : <ActivityIndicator />}
      </View>
    );
  }

  const meLive = runners.find((r) => r.id === me?.id);

  return (
    <View style={{ flex: 1 }}>
      {show3d ? (
        <Ground3D ground={ground} runners={runners} meId={me?.id} satellite={satellite} active={focused}
          followId={follow || null} followKey={followKey} onStopFollow={() => router.setParams({ follow: '', t: '' })} />
      ) : (
        <Ground2D ground={ground} runners={runners} meId={me?.id} />
      )}
      {!show3d && !!follow && mode === '2d' && (
        <View style={styles.follow2d}>
          <Text style={styles.follow2dText} numberOfLines={2}>
            {(() => {
              const r = runners.find((x) => x.id === follow);
              return r ? `${r.name} is running: ${r.laps} ${r.laps === 1 ? 'lap' : 'laps'}, ${fmtKm(r.distance_m)}. Switch to 3D to follow them.` : 'They’ve left the ground (or finished).';
            })()}
          </Text>
          <Pressable onPress={() => router.setParams({ follow: '', t: '' })} hitSlop={10}><Text style={{ color: '#fff', fontWeight: '800' }}>✕</Text></Pressable>
        </View>
      )}
      {mode === '3d' && !glReady && (
        <View style={styles.loading3d} pointerEvents="none"><ActivityIndicator color="#fff" /><Text style={styles.loadingText}>Loading 3D…</Text></View>
      )}

      <View style={styles.switch}>
        {(['2d', '3d'] as const).map((m) => (
          <Pressable key={m} onPress={() => choose(m)} style={[styles.switchBtn, mode === m && styles.switchOn]}>
            <Text style={[styles.switchText, mode === m && styles.switchTextOn]}>{m === '2d' ? '2D map' : '3D'}</Text>
          </Pressable>
        ))}
      </View>

      {showCrashNote && (
        <View style={styles.crashNote}>
          <Text style={styles.crashText}>
            The 3D view closed Ovalo last time, so this is the 2D map. Everything else works. Tap 3D to try again
            (and please report your phone model if it closes again).
          </Text>
          <Pressable onPress={() => setShowCrashNote(false)} hitSlop={10}><Text style={styles.crashClose}>✕</Text></Pressable>
        </View>
      )}

      <View style={styles.bottom} pointerEvents="box-none">
        {access === 'locked' ? (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>{runnersCount} {runnersCount === 1 ? 'person is' : 'people are'} on the ground</Text>
            <Text style={styles.muted}>{lockedMessage}</Text>
          </View>
        ) : (
          <View style={styles.card}>
            <Text style={styles.cardTitle}>
              {connected ? `${runners.length} on the ground now` : 'Connecting…'}
            </Text>
            {meLive && (
              <Text style={styles.muted}>
                You: {fmtKm(meLive.distance_m)} · {meLive.laps} laps · {fmtPace(meLive.pace_s_per_km)}
              </Text>
            )}
            {!ground.calibrated && <Text style={styles.warn}>Ground not calibrated yet: positions are approximate.</Text>}
          </View>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  follow2d: { position: 'absolute', top: 60, left: 12, right: 12, flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: 'rgba(19,35,63,0.92)', borderRadius: 12, padding: 10 },
  follow2dText: { color: '#fff', flex: 1, fontWeight: '600' },
  center: { flex: 1, alignItems: 'center', justifyContent: 'center', padding: 24 },
  bottom: { position: 'absolute', left: 12, right: 12, bottom: 12 },
  card: { backgroundColor: 'rgba(255,255,255,0.95)', borderRadius: 14, padding: 14 },
  cardTitle: { fontSize: 16, fontWeight: '700', color: '#1d3557' },
  muted: { color: '#4a5568', marginTop: 4 },
  warn: { color: '#b7791f', marginTop: 6, fontSize: 12 },
  retry: { marginTop: 12, backgroundColor: '#1d3557', borderRadius: 10, paddingHorizontal: 18, paddingVertical: 10 },
  retryText: { color: '#fff', fontWeight: '600' },
  loading3d: { position: 'absolute', top: 60, alignSelf: 'center', flexDirection: 'row', gap: 8, alignItems: 'center',
    backgroundColor: 'rgba(19,35,63,0.8)', paddingHorizontal: 12, paddingVertical: 6, borderRadius: 14 },
  loadingText: { color: '#fff', fontWeight: '600' },
  switch: { position: 'absolute', top: 12, left: 10, flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 18, padding: 3 },
  switchBtn: { paddingHorizontal: 10, paddingVertical: 5, borderRadius: 15 },
  switchOn: { backgroundColor: '#13233F' },
  switchText: { fontSize: 12, fontWeight: '700', color: '#13233F' },
  switchTextOn: { color: '#fff' },
  crashNote: { position: 'absolute', top: 54, left: 10, right: 10, flexDirection: 'row', gap: 10, alignItems: 'flex-start',
    backgroundColor: '#fff8e6', borderRadius: 12, padding: 10, borderWidth: 1, borderColor: '#f6d38b' },
  crashText: { flex: 1, color: '#7c5a10', fontSize: 12, lineHeight: 17 },
  crashClose: { color: '#7c5a10', fontWeight: '800' },
});
