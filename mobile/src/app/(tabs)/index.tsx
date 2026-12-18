import { router, useIsFocused, useLocalSearchParams } from 'expo-router';
import { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';

import Ground2D from '../../components/Ground2D';
import Ground3D, { type Fail3D } from '../../components/Ground3D';
import MapControls from '../../components/map/MapControls';
import PlacesSheet from '../../components/map/PlacesSheet';
import type { MapHandle } from '../../components/map/types';
import Icon from '../../components/ui/Icon';
import { api } from '../../lib/api';
import { lastCrash, setBusy } from '../../lib/crashTrail';
import { deviceName, reportCrash } from '../../lib/diagnostics';
import { fmtKm, fmtPace } from '../../lib/format';
import { isNear, openDirections, useMyPosition } from '../../lib/myPosition';
import { useAuth, useLive } from '../../lib/store';
import type { SatelliteInfo } from '../../lib/types';
import { useLiveSocket } from '../../lib/useLiveSocket';
import { colors, radius, shadow, type } from '../../theme';

const CARD_SPACE = 118;          // the stats card at the bottom (and a gap above it)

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
  const map = useRef<MapHandle>(null);
  const [compass, setCompass] = useState(0);
  const [places, setPlaces] = useState(false);
  const myPos = useMyPosition(focused, ground);
  const [toast, setToast] = useState<string | null>(null);
  useEffect(() => {
    if (!toast) return;
    const t = setTimeout(() => setToast(null), 3500);
    return () => clearTimeout(t);
  }, [toast]);
  const locate = () => {
    if (!myPos) { setToast('Waiting for GPS… make sure location is on.'); return; }
    if (!isNear(myPos)) { setToast(`You’re ${myPos.km.toFixed(1)} km from the ground. Tap Places → Directions.`); return; }
    map.current?.locate(myPos.x, myPos.y);
  };

  // The real map (WebView) is the default. If it failed or closed the app last time, use the simple SVG map.
  const crashed3d = lastCrash() === '3d';
  const [mode, setMode] = useState<'web' | 'svg'>(crashed3d ? 'svg' : 'web');
  const [note, setNote] = useState<string | null>(crashed3d ? 'Ovalo closed while opening the map last time, so this is the simple map.' : null);
  const retryMap = () => { setNote(null); setMode('web'); };

  // The map failed but the app is fine (it runs in its own WebView process): go to the simple map, tell the server.
  const on3dFail = (f: Fail3D) => {
    setMode('svg');
    setNote(`${FAIL_TEXT[f.reason]}, so this is the simple map.`);
    setBusy('3d', false);
    reportCrash(`3d-${f.reason}`, f.message, `step=${f.step}; gl=${f.gl}`, token);
  };

  // Start the map a moment after the screen is up, never during app start or a screen change.
  const [viewReady, setViewReady] = useState(false);
  useEffect(() => {
    if (mode !== 'web' || !ground) {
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

  // Remember that the map is starting; if Android still closes the whole app, the next launch opens the simple map.
  const show3d = mode === 'web' && viewReady;
  useEffect(() => {
    if (!show3d) return;
    setBusy('3d', true);
    const ok = setTimeout(() => setBusy('3d', false), 8000);
    return () => {
      clearTimeout(ok);
      setBusy('3d', false);
    };
  }, [show3d]);

  const flyTo = (lat: number, lng: number, name: string, zoom = 17) => {
    if (!map.current?.flyTo) { setToast('Open the full map to see this place (tap “Try map again”).'); return; }
    map.current.flyTo(lat, lng, zoom);
    if (name !== 'Whole Chandigarh') map.current.pin?.({ lat, lng, name });
  };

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
  // in 3D you stand where your phone is, even before you start a run
  const meOnMap = !meLive && myPos && isNear(myPos) ? { x: myPos.x, y: myPos.y, speed_ms: myPos.speed, cadence_spm: null } : null;
  const followed = follow ? runners.find((x) => x.id === follow) : undefined;

  return (
    <View style={{ flex: 1, backgroundColor: '#e3ecd9' }}>
      <View style={{ flex: 1 }}>
        {show3d ? (
          <Ground3D ref={map} ground={ground} runners={runners} meId={me?.id} satellite={satellite} active={focused} topInset={insets.top + 64}
            meLive={meOnMap} onCompass={setCompass}
            followId={follow || null} followKey={followKey} onStopFollow={() => router.setParams({ follow: '', t: '' })}
            onFail={on3dFail}
            onOffline={() => setToast('Map tiles unavailable: check your internet. The ground still shows.')} />
        ) : mode === 'svg' ? (
          <Ground2D ref={map} ground={ground} runners={runners} meId={me?.id} topInset={insets.top + 64} bottomInset={CARD_SPACE}
            myPos={myPos} onCompass={setCompass} />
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
        <Pressable style={[styles.search, shadow.md]} onPress={() => setPlaces(true)} accessibilityLabel="Search places">
          <Icon name="search" size={17} color={colors.muted} />
          <Text style={styles.searchText} numberOfLines={1}>Search PU & Chandigarh</Text>
        </Pressable>
      </View>

      {!!note && (
        <View style={[styles.note, shadow.md, { top: insets.top + 64 }]}>
          <Icon name="information-circle" size={20} color={colors.amber} />
          <View style={{ flex: 1 }}>
            <Text style={styles.noteText}>{note} Everything else works.</Text>
            <Text style={styles.noteSmall}>
              Details sent automatically ({deviceName() || 'this phone'}). 
            </Text>
          </View>
          <Pressable onPress={retryMap} hitSlop={10}><Text style={styles.retryLink}>Try map again</Text></Pressable>
        </View>
      )}

      {mode === 'svg' && !!follow && (
        <View style={[styles.note, shadow.md, { top: insets.top + 64, backgroundColor: colors.navy, borderColor: colors.navy }]}>
          <View style={styles.liveDot} />
          <Text style={[styles.noteText, { color: colors.white, flex: 1 }]} numberOfLines={2}>
            {followed ? `${followed.name} is running: ${followed.laps} ${followed.laps === 1 ? 'lap' : 'laps'}, ${fmtKm(followed.distance_m)}. Open the full map to follow them.` : 'They’ve left the ground (or finished).'}
          </Text>
          <Pressable onPress={() => router.setParams({ follow: '', t: '' })} hitSlop={10}><Icon name="close" size={18} color={colors.white} /></Pressable>
        </View>
      )}

      {(show3d || mode === 'svg') && (
        <MapControls map={map} compassDeg={compass} onPlaces={() => setPlaces(true)} onLocate={locate} located={isNear(myPos)}
          style={{ bottom: CARD_SPACE + 12 }} />
      )}
      {!!toast && (
        <View style={[styles.toast, shadow.md, { bottom: CARD_SPACE + 14 }]}><Text style={styles.toastText}>{toast}</Text></View>
      )}
      <PlacesSheet visible={places} ground={ground} onClose={() => setPlaces(false)}
        onPick={(p) => { setPlaces(false); setTimeout(() => map.current?.focus(p.pts), 250); }}
        onPickPu={(p) => { setPlaces(false); setTimeout(() => flyTo(p.lat, p.lng, p.name), 250); }}
        onPickGeo={(g) => { setPlaces(false); setTimeout(() => flyTo(g.lat, g.lng, g.name, g.zoom ?? 16), 250); }}
        onDirections={() => { setPlaces(false); openDirections(ground); }} />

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
              {myPos && !isNear(myPos) && (
                <Pressable style={styles.dirBtn} onPress={() => openDirections(ground)} accessibilityLabel="Directions to the ground">
                  <Icon name="navigate" size={16} color={colors.white} />
                  <Text style={styles.dirText}>Go</Text>
                </Pressable>
              )}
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
  top: { position: 'absolute', top: 0, left: 12, right: 12, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 },
  search: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  searchText: { color: colors.muted, fontSize: 13.5, fontWeight: '600', flex: 1 },
  retryLink: { color: colors.blue, fontWeight: '800', fontSize: 12.5 },
  livePill: { flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(255,255,255,0.96)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  dot: { width: 8, height: 8, borderRadius: 4 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red },
  liveText: { fontWeight: '800', color: colors.ink, fontSize: 13 },
  note: { position: 'absolute', left: 12, right: 12, flexDirection: 'row', gap: 10, alignItems: 'flex-start', backgroundColor: colors.amberSoft,
    borderRadius: radius.md, padding: 12, borderWidth: 1, borderColor: '#F5D9A8' },
  noteText: { color: '#7A4B06', fontWeight: '700', fontSize: 13, lineHeight: 18 },
  noteSmall: { color: '#8D6420', fontSize: 12, marginTop: 2 },
  bottom: { position: 'absolute', left: 14, right: 14, bottom: 22 },
  card: { backgroundColor: colors.card, borderRadius: radius.lg, padding: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  cardIcon: { width: 42, height: 42, borderRadius: 21, alignItems: 'center', justifyContent: 'center' },
  statValue: { fontSize: 18, fontWeight: '800', color: colors.ink, marginTop: 1 },
  warn: { color: colors.amber, fontSize: 12, flex: 1 },
  toast: { position: 'absolute', left: 14, right: 70, backgroundColor: 'rgba(19,35,63,0.94)', borderRadius: radius.md, padding: 12 },
  toastText: { color: colors.white, fontWeight: '600' },
  dirBtn: { flexDirection: 'row', alignItems: 'center', gap: 5, backgroundColor: colors.blue, borderRadius: radius.pill, paddingHorizontal: 13, paddingVertical: 9 },
  dirText: { color: colors.white, fontWeight: '800' },
});
