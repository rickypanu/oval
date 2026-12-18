/**
 * The map: a real map of Chandigarh (OpenStreetMap, drawn by MapLibre) with the traced ground and the running
 * people (three.js) on top, all in a web page inside a WebView.
 *
 * Why not OpenGL inside the app (expo-gl)? On some phones the graphics driver crashed there, and Android closed
 * the whole app. A WebView draws in its own process: if that crashes, only the 3D view stops, the app gets
 * onRenderProcessGone, and the Ground tab switches to the 2D map by itself.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { ActivityIndicator, Pressable, StyleSheet, Text, View } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';

import { apiUrl } from '../lib/config';
import { GROUND3D_HTML } from '../lib/ground3dPage';
import type { GroundInfo, LiveRunner, SatelliteInfo } from '../lib/types';
import { colors, radius, shadow } from '../theme';
import type { MapHandle } from './map/types';
import Icon from './ui/Icon';
import IconButton from './ui/IconButton';
import Segmented from './ui/Segmented';

type CameraMode = 'orbit' | 'top' | 'follow' | 'nav';
/** your own position from this phone's GPS (smoother than the server's 1 Hz) plus speed and step rate */
export type MeLive = { x: number; y: number; speed_ms: number | null; cadence_spm: number | null; laps?: number; distance_m?: number; kind?: 'run' | 'walk' | 'cycle' };
export type Fail3D = { reason: 'renderer-gone' | 'no-webgl' | 'context-lost' | 'script' | 'timeout'; message: string; step: string; gl: string };

const READY_TIMEOUT_MS = 20_000;

type Props = {
  ground: GroundInfo;
  runners: LiveRunner[];
  meId?: string;
  /** Someone to follow with the camera (opened from a LIVE story or a "started a run" notification). */
  followId?: string | null;
  /** Changes every time the same person is asked for again, so the camera jumps back to them. */
  followKey?: string;
  onStopFollow?: () => void;
  satellite?: SatelliteInfo | null;
  /** false while another tab is open: stops drawing (saves battery and GPU, less heat). */
  active?: boolean;
  /** The 3D view can't run on this phone: the screen switches to 2D (the app stays open). */
  onFail?: (f: Fail3D) => void;
  onReady?: (gl: string) => void;
  /** space taken at the top by the screen's own bar (status bar + controls), so nothing overlaps */
  topInset?: number;
  /** 'run': opened during a run, starts in the Google-Maps-style view behind you */
  variant?: 'ground' | 'run';
  meLive?: MeLive | null;
  /** where north points on screen, degrees clockwise from up (for the compass button) */
  onCompass?: (deg: number) => void;
  /** the route you've recorded so far, as [lng, lat] pairs (drawn as an orange line) */
  route?: [number, number][];
  /** the map tiles couldn't load (no internet): the ground is still shown */
  onOffline?: () => void;
};

export default forwardRef<MapHandle, Props>(function Ground3D(
  { ground, runners, meId, satellite, active = true, followId, followKey, onStopFollow, onFail, onReady, topInset = 0, variant = 'ground', meLive, onCompass, route, onOffline },
  ref,
) {
  const web = useRef<{ injectJavaScript: (js: string) => void } | null>(null);
  const [loaded, setLoaded] = useState(false);       // the page said hello: it can take messages
  const [ready, setReady] = useState(false);         // first 3D frame drawn
  const [mode, setMode] = useState<CameraMode>(variant === 'run' ? 'nav' : 'top');
  const [labels, setLabels] = useState(true);
  const hasPhoto = !!satellite?.available;
  const [photo, setPhoto] = useState(true);
  const failed = useRef(false);
  const info = useRef({ step: 'start', gl: '' });

  const send = (m: unknown) => {
    web.current?.injectJavaScript(`window.__ovalo && window.__ovalo(${JSON.stringify(m)}); true;`);
  };
  const fail = (f: Omit<Fail3D, 'step' | 'gl'> & { step?: string }) => {
    if (failed.current) return;
    failed.current = true;
    onFail?.({ ...f, step: f.step ?? info.current.step, gl: info.current.gl });
  };

  // your own figure follows this phone's GPS when we have it
  const allRunners = useMemo(() => {
    if (!meLive || !meId) return runners;
    const mine = runners.find((r) => r.id === meId);
    const me = {
      ...(mine ?? { id: meId, run_id: '', name: 'You', lane: 1, status: 'on_track' as const, track_id: null, s: null, laps: 0, distance_m: 0, pace_s_per_km: null }),
      x: meLive.x, y: meLive.y, speed_ms: meLive.speed_ms, cadence_spm: meLive.cadence_spm, kind: meLive.kind,
      laps: meLive.laps ?? mine?.laps ?? 0, distance_m: meLive.distance_m ?? mine?.distance_m ?? 0,
    };
    return [...runners.filter((r) => r.id !== meId), me];
  }, [runners, meLive, meId]);

  // ------------------------------------------------------------------ keep the page in step with the app
  const sat = useMemo(() => (satellite?.available
    ? { url: `${apiUrl()}${satellite.url}`, x: satellite.x, y: satellite.y, width_m: satellite.width_m, height_m: satellite.height_m, angle_deg: satellite.angle_deg }
    : null), [satellite]);
  useEffect(() => {
    if (!loaded) return;
    send({ type: 'init', ground, runners: allRunners, meId, labels, satellite: sat, photo: hasPhoto && photo });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded]);
  const firstGround = useRef(true);
  useEffect(() => {
    if (!loaded) return;
    if (firstGround.current) { firstGround.current = false; return; }
    send({ type: 'ground', ground });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ground]);
  useEffect(() => { if (loaded) send({ type: 'runners', runners: allRunners }); }, [allRunners, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (loaded) send({ type: 'pause', paused: !active }); }, [active, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (loaded) send({ type: 'labels', on: labels }); }, [labels]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { if (loaded) send({ type: 'view', photo: hasPhoto && photo }); }, [photo]); // eslint-disable-line react-hooks/exhaustive-deps

  // follow someone (LIVE story, notification) or yourself
  const [watchId, setWatchId] = useState<string | null>(followId ?? null);
  useEffect(() => {
    if (followId) {
      setWatchId(followId);
      setMode('follow');
    }
  }, [followId, followKey]);
  const target = watchId ?? meId;
  const targetOnGround = !!target && allRunners.some((r) => r.id === target);
  const watched = watchId ? allRunners.find((r) => r.id === watchId) : undefined;
  useEffect(() => { if (loaded) send({ type: 'camera', mode, followId: target ?? null }); }, [mode, target, loaded]); // eslint-disable-line react-hooks/exhaustive-deps
  const stopWatching = () => {
    setWatchId(null);
    setMode('orbit');
    onStopFollow?.();
  };

  // never wait forever for the first frame
  useEffect(() => {
    if (ready) return;
    const t = setTimeout(() => fail({ reason: 'timeout', message: `The 3D view didn't start in ${READY_TIMEOUT_MS / 1000} s` }), READY_TIMEOUT_MS);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ready]);

  // the Ground tab's map buttons
  const centreOf = (ps: [number, number][]) => {
    const xs = ps.map((p) => p[0]), ys = ps.map((p) => p[1]);
    const minX = Math.min(...xs), maxX = Math.max(...xs), minY = Math.min(...ys), maxY = Math.max(...ys);
    return { x: (minX + maxX) / 2, y: (minY + maxY) / 2, size: Math.max(maxX - minX, maxY - minY, 6) };
  };
  useEffect(() => {
    if (loaded && route) send({ type: 'route', pts: route });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [route, loaded]);
  useImperativeHandle(ref, () => ({
    flyTo: (lat, lng, zoom) => send({ type: 'flyto', lat, lng, zoom }),
    pin: (pin) => send({ type: 'pin', pin }),
    basemap: (mode) => send({ type: 'basemap', mode }),
    zoomBy: (f) => send({ type: 'zoom', factor: f }),
    locate: (x, y) => send({ type: 'focus', x, y, size: 25 }),
    north: () => send({ type: 'north' }),
    fit: () => { setMode('orbit'); send({ type: 'reset' }); },
    focus: (ps) => { if (ps.length) send({ type: 'focus', ...centreOf(ps) }); },
  }));

  const onMessage = (e: WebViewMessageEvent) => {
    let m: any;
    try { m = JSON.parse(e.nativeEvent.data); } catch { return; }
    if (m.type === 'hello') { info.current.gl = m.gl ?? ''; setLoaded(true); }
    else if (m.type === 'step') info.current.step = m.step;
    else if (m.type === 'ready') { info.current.gl = m.gl ?? info.current.gl; setReady(true); onReady?.(info.current.gl); }
    else if (m.type === 'camera') setMode(m.mode);
    else if (m.type === 'compass') onCompass?.(m.deg);
    else if (m.type === 'offline') onOffline?.();
    else if (m.type === 'error') fail({ reason: m.reason ?? 'script', message: String(m.message ?? ''), step: m.step });
  };

  return (
    <View style={styles.wrap}>
      <WebView
        ref={web as never}
        source={{ html: GROUND3D_HTML, baseUrl: apiUrl() }}
        originWhitelist={['*']}
        onMessage={onMessage}
        javaScriptEnabled
        domStorageEnabled={false}
        style={styles.web}
        containerStyle={styles.web}
        overScrollMode="never"
        scrollEnabled={false}
        bounces={false}
        setBuiltInZoomControls={false}
        androidLayerType="hardware"
        mixedContentMode="never"
        cacheEnabled={false}
        // the graphics crashed: the WebView's own process died, the app is fine -> 2D map
        onRenderProcessGone={(e: { nativeEvent?: { didCrash?: boolean } }) => fail({ reason: 'renderer-gone', message: e.nativeEvent?.didCrash ? 'WebView renderer crashed' : 'WebView renderer was stopped by Android (memory)' })}
        onContentProcessDidTerminate={() => fail({ reason: 'renderer-gone', message: 'Web content process ended' })}
        onError={(e: { nativeEvent?: { description?: string } }) => fail({ reason: 'script', message: `WebView error: ${e.nativeEvent?.description ?? ''}` })}
        testID="ground-3d"
      />

      {!ready && (
        <View style={styles.loading} pointerEvents="none">
          <ActivityIndicator color={colors.white} />
          <Text style={styles.loadingText}>Loading the map…</Text>
        </View>
      )}

      {/* camera */}
      <View style={[styles.camBar, { top: topInset }]} pointerEvents="box-none">
        <Segmented
          glass
          value={mode}
          onChange={(m) => setMode(m)}
          items={variant === 'run' ? [
            { key: 'nav', label: 'Nav', icon: 'navigate' },
            { key: 'orbit', label: '3D', icon: 'cube-outline' },
            { key: 'top', label: 'Map', icon: 'map-outline' },
          ] : [
            { key: 'top', label: 'Map', icon: 'map-outline' },
            { key: 'orbit', label: '3D', icon: 'cube-outline' },
            { key: 'follow', label: watchId && watchId !== meId ? (watched?.name.split(' ')[0] ?? 'Them') : 'Me', icon: 'navigate', disabled: !targetOnGround },
            { key: 'nav', label: 'Nav', icon: 'navigate-circle-outline', disabled: !targetOnGround },
          ]}
        />
      </View>
      <View style={[styles.side, { top: topInset }]} pointerEvents="box-none">
        <IconButton icon={labels ? 'pricetags' : 'pricetags-outline'} label={labels ? 'Hide place names' : 'Show place names'} onPress={() => setLabels((v) => !v)} />
        {hasPhoto && <IconButton icon={photo ? 'earth' : 'earth-outline'} label="Ground photo" active={photo} onPress={() => setPhoto((v) => !v)} />}
        {variant === 'run' && (
          <>
            <IconButton icon="add" label="Zoom in" onPress={() => send({ type: 'zoom', factor: 1.5 })} testID="run-zoom-in" />
            <IconButton icon="remove" label="Zoom out" onPress={() => send({ type: 'zoom', factor: 1 / 1.5 })} testID="run-zoom-out" />
          </>
        )}
      </View>

      {watchId && variant !== 'run' && (
        <Pressable style={[styles.watching, shadow.md, { top: topInset + 52 }]} onPress={stopWatching} accessibilityLabel="Stop following">
          <View style={styles.liveDot} />
          <Text style={styles.watchingText} numberOfLines={1}>
            {watched
              ? `Following ${watched.id === meId ? 'you' : watched.name} · ${watched.laps} ${watched.laps === 1 ? 'lap' : 'laps'}`
              : watchId === meId ? 'You’re not on the ground right now' : 'They’ve left the ground (or finished)'}
          </Text>
          <Icon name="close" size={18} color={colors.white} />
        </Pressable>
      )}
      {hasPhoto && photo && satellite?.available && !!satellite.attribution && (
        <Text style={styles.attrib} pointerEvents="none">{satellite.attribution}</Text>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#e3ecd9', overflow: 'hidden' },
  web: { flex: 1, backgroundColor: 'transparent' },
  loading: { position: 'absolute', top: '45%', alignSelf: 'center', flexDirection: 'row', gap: 10, alignItems: 'center',
    backgroundColor: 'rgba(19,35,63,0.85)', paddingHorizontal: 16, paddingVertical: 10, borderRadius: radius.pill },
  loadingText: { color: colors.white, fontWeight: '700' },
  camBar: { position: 'absolute', left: 12, right: 72, alignItems: 'flex-start' },
  side: { position: 'absolute', right: 12, gap: 10 },
  watching: { position: 'absolute', left: 12, right: 72, flexDirection: 'row', alignItems: 'center', gap: 8,
    backgroundColor: 'rgba(19,35,63,0.94)', borderRadius: radius.pill, paddingHorizontal: 14, paddingVertical: 9 },
  liveDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.red },
  watchingText: { color: colors.white, fontWeight: '700', flex: 1 },
  attrib: { position: 'absolute', left: 8, bottom: 120, fontSize: 9, color: 'rgba(255,255,255,0.9)' },
});
