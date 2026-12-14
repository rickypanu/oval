import { Canvas, useFrame, useLoader, useThree } from '@react-three/fiber/native';
import { Component, type ReactNode, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { PanResponder, Pressable, StyleSheet, Text, View } from 'react-native';
import * as THREE from 'three';

import { colorFor } from '../lib/colors';
import { apiUrl } from '../lib/config';
import { labelOrder } from '../lib/footprint';
import { LAYER, buildLandmark, flat, labelPoint } from '../lib/landmarks3d';
import { LANE_COUNT, LANE_WIDTH, TRACK_SURFACE_COLORS, bandGeometry, bounds, loopLine, polygonGeometry, toWorld, trackEdges } from '../lib/trackGeometry';
import type { GroundInfo, LandmarkLocal, LiveRunner, SatelliteInfo } from '../lib/types';

type CameraMode = 'orbit' | 'top' | 'follow';

type Orbit = { azimuth: number; elevation: number; distance: number; target: THREE.Vector3 };

type Tag = { id: string; name: string; x: number; y: number; visible: boolean; color: string; place?: boolean };

const RUNNER_HEIGHT = 1.7;

// ------------------------------------------------------------------- scene
/** Hide place names that would overlap a runner tag or a more important place name on screen. */
function declutter(tags: Tag[]): Tag[] {
  const shown: Tag[] = [];
  const box = (t: Tag) => (t.place ? { w: 120, h: 22 } : { w: 84, h: 26 });
  for (const t of tags) {                 // runners come first in the list, then places by importance
    if (!t.visible) continue;
    if (t.place) {
      const b = box(t);
      const clash = shown.some((o) => {
        const ob = box(o);
        return Math.abs(o.x - t.x) < (b.w + ob.w) / 2 && Math.abs(o.y - t.y) < (b.h + ob.h) / 2;
      });
      if (clash) continue;
    }
    shown.push(t);
  }
  return shown;
}

/** Start/finish line across the main track: the end of the home straight on a standard track,
 * or where the traced loop begins (s = 0, where laps are counted) on a traced one. */
function startLine(pts: [number, number][], inner: number, outer: number, stadium: boolean): THREE.Object3D {
  let x: number, y: number, ang: number;
  if (stadium) {
    const xs = pts.map((p) => p[0]);
    x = (Math.max(...xs) + Math.min(...xs)) / 2 + 42.195;
    y = Math.min(...pts.map((p) => p[1])) - (inner + outer) / 2;
    ang = Math.PI / 2;
  } else {
    const [a, b] = [pts[0], pts[1]];
    const tx = b[0] - a[0], ty = b[1] - a[1];
    // the loop's outward normal: the band's middle sits at (inner + outer) / 2 along it
    const ccw = pts.reduce((acc, p, i) => acc + p[0] * pts[(i + 1) % pts.length][1] - pts[(i + 1) % pts.length][0] * p[1], 0) > 0;
    const len = Math.hypot(tx, ty) || 1;
    const nx = (ccw ? ty : -ty) / len, ny = (ccw ? -tx : tx) / len;
    const mid = (inner + outer) / 2;
    x = a[0] + nx * mid;
    y = a[1] + ny * mid;
    ang = Math.atan2(ny, nx);
  }
  const m = new THREE.Mesh(new THREE.BoxGeometry(outer - inner + 0.3, 0.02, 0.3), new THREE.MeshBasicMaterial({ color: '#ffffff' }));
  m.position.copy(toWorld(x, y, 0.03));
  m.rotation.y = ang;
  return flat(m, LAYER.lines);
}

/** Free the GPU memory of a scene part (geometry + materials + textures). Phones have little of it. */
function disposeDeep(obj: THREE.Object3D) {
  obj.traverse((o) => {
    const m = o as THREE.Mesh;
    m.geometry?.dispose?.();
    const mats = Array.isArray(m.material) ? m.material : m.material ? [m.material] : [];
    for (const mat of mats) {
      for (const v of Object.values(mat)) if (v instanceof THREE.Texture) v.dispose();
      mat.dispose();
    }
  });
}


/** Everything a camera should frame: tracks plus landmarks. */
function sceneBounds(ground: GroundInfo) {
  const pts: [number, number][] = ground.tracks.flatMap((t) => t.points);
  for (const lm of ground.landmarks ?? []) {
    if (lm.polygon) pts.push(...lm.polygon);
    else if (lm.points) pts.push(...lm.points);
    else {
      const r = Math.max(lm.length_m ?? 0, lm.width_m ?? 0) / 2;
      pts.push([lm.x - r, lm.y - r], [lm.x + r, lm.y + r]);
    }
  }
  return bounds(pts.length ? pts : [[-60, -40], [60, 40]]);
}

/** Every object of the ground (grass, boundary, tracks, landmarks): also used by tests and previews. */
export function buildGroundObjects(ground: GroundInfo, photo: boolean): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const b = sceneBounds(ground);
  const pad = ground.buffer_m + 20;

  if (!photo) {
    // grass base slightly bigger than everything
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(b.maxX - b.minX + 2 * pad, b.maxY - b.minY + 2 * pad),
      new THREE.MeshLambertMaterial({ color: '#3f8f3a' }),
    );
    grass.rotateX(-Math.PI / 2);
    grass.position.set((b.minX + b.maxX) / 2, -0.02, -(b.minY + b.maxY) / 2);
    out.push(flat(grass, LAYER.grass));
    if (ground.boundary.length > 2) {
      const area = new THREE.Mesh(polygonGeometry(ground.boundary), new THREE.MeshLambertMaterial({ color: '#4aa043' }));
      area.position.y = -0.01;
      out.push(flat(area, LAYER.boundary));
    }
  }

  for (const track of ground.tracks) {
    const [inner, outer] = trackEdges(track);
    const lanes = track.lanes ?? (track.kind === 'stadium' ? LANE_COUNT : 1);
    const surface = track.surface ?? (track.id === 'track400' ? ground.track_surface : 'dirt') ?? 'grass';
    if (!photo) {
      const band = new THREE.Mesh(
        bandGeometry(track.points, inner, outer),
        new THREE.MeshLambertMaterial({ color: TRACK_SURFACE_COLORS[surface] ?? TRACK_SURFACE_COLORS.dirt }),
      );
      out.push(flat(band, LAYER.track));
    }
    if (lanes > 1) {
      // athletics lanes: on a photo they're drawn faintly so the real track stays visible
      for (let k = 0; k <= lanes; k++) {
        const line = loopLine(track.points, k * LANE_WIDTH - 0.3, '#ffffff');
        if (photo) Object.assign(line.material, { transparent: true, opacity: k === 0 || k === lanes ? 0.7 : 0.35 });
        out.push(flat(line, LAYER.lines));
      }
    } else {
      // a running path: faint edges so it reads as a path on the photo too
      for (const off of [inner, outer]) {
        const edge = loopLine(track.points, off, '#f3e5c8');
        Object.assign(edge.material, { transparent: true, opacity: photo ? 0.6 : 0.45 });
        out.push(flat(edge, LAYER.lines));
      }
    }
    if (track.id === 'track400') out.push(startLine(track.points, inner, outer, track.kind === 'stadium'));
  }

  for (const lm of ground.landmarks ?? []) out.push(buildLandmark(lm, { photo }));
  return out;
}

function GroundMeshes({ ground, photo }: { ground: GroundInfo; photo: boolean }) {
  const objects = useMemo(() => buildGroundObjects(ground, photo), [ground, photo]);
  useEffect(() => () => objects.forEach(disposeDeep), [objects]);

  return (
    <>
      {objects.map((o, i) => (
        <primitive key={i} object={o} />
      ))}
    </>
  );
}

/** The real satellite photo of the ground, draped exactly where it belongs. */
function SatelliteGround({ sat }: { sat: Extract<SatelliteInfo, { available: true }> }) {
  const texture = useLoader(THREE.TextureLoader, `${apiUrl()}${sat.url}`);
  const mesh = useMemo(() => {
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sat.width_m, sat.height_m), new THREE.MeshBasicMaterial({ map: texture }));
    m.geometry.rotateX(-Math.PI / 2);                     // image north -> -z, east -> +x
    m.rotation.y = (-sat.angle_deg * Math.PI) / 180;      // local frame is turned to the 400 m track's axis
    m.position.set(sat.x, -0.03, -sat.y);
    return flat(m, LAYER.satellite);
  }, [texture, sat]);
  useEffect(() => () => {
    mesh.geometry.dispose();
    (mesh.material as THREE.Material).dispose();
  }, [mesh]);
  return <primitive object={mesh} />;
}

class TextureBoundary extends Component<{ children: ReactNode; onError: () => void }, { failed: boolean }> {
  state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  componentDidCatch() {
    this.props.onError();
  }
  render() {
    return this.state.failed ? null : this.props.children;
  }
}

function Runners({ runners, meId, posRef }: { runners: LiveRunner[]; meId?: string; posRef: React.RefObject<Map<string, THREE.Vector3>> }) {
  const meshes = useRef(new Map<string, THREE.Group>());

  useFrame((_, delta) => {
    // ease each avatar toward its latest server position: smooth 60 fps from 1 Hz updates
    const k = 1 - Math.exp(-delta * 2.5);
    for (const r of runners) {
      const g = meshes.current.get(r.id);
      if (!g) continue;
      const target = toWorld(r.x, r.y, RUNNER_HEIGHT / 2);
      if (g.position.lengthSq() === 0) g.position.copy(target);
      else g.position.lerp(target, k);
      posRef.current?.set(r.id, g.position.clone());
    }
  });

  return (
    <>
      {runners.map((r) => (
        <group key={r.id} ref={(g) => { if (g) meshes.current.set(r.id, g); else meshes.current.delete(r.id); }}>
          <mesh>
            <capsuleGeometry args={[0.45, RUNNER_HEIGHT - 0.9, 4, 12]} />
            <meshStandardMaterial color={colorFor(r.id)} emissive={r.id === meId ? '#ffffff' : '#000000'} emissiveIntensity={r.id === meId ? 0.25 : 0} />
          </mesh>
          {r.id === meId && (
            <mesh position={[0, RUNNER_HEIGHT / 2 + 0.6, 0]}>
              <coneGeometry args={[0.35, 0.6, 12]} />
              <meshBasicMaterial color="#ffffff" />
            </mesh>
          )}
        </group>
      ))}
    </>
  );
}

function CameraRig({ orbit, mode, followId, posRef, onTags, runners, places }: {
  orbit: React.RefObject<Orbit>;
  mode: CameraMode;
  followId?: string;
  posRef: React.RefObject<Map<string, THREE.Vector3>>;
  onTags: (t: Tag[]) => void;
  runners: LiveRunner[];
  places: LandmarkLocal[];
}) {
  const { camera, size } = useThree();
  const lastTags = useRef(0);

  useFrame((state) => {
    const o = orbit.current;
    if (!o) return;
    if (mode === 'follow' && followId) {
      const p = posRef.current?.get(followId);
      if (p) o.target.lerp(new THREE.Vector3(p.x, 0, p.z), 0.1);
    }
    const elev = mode === 'top' ? Math.PI / 2 - 0.001 : o.elevation;
    const d = mode === 'follow' ? Math.min(o.distance, 45) : o.distance;
    camera.position.set(
      o.target.x + d * Math.cos(elev) * Math.sin(o.azimuth),
      o.target.y + d * Math.sin(elev),
      o.target.z + d * Math.cos(elev) * Math.cos(o.azimuth),
    );
    camera.lookAt(o.target);

    // project runner positions to screen ~10 times per second for the name tags
    if (state.clock.elapsedTime - lastTags.current > 0.1) {
      lastTags.current = state.clock.elapsedTime;
      const tags: Tag[] = [];
      for (const r of runners) {
        const p = posRef.current?.get(r.id);
        if (!p) continue;
        const v = p.clone().add(new THREE.Vector3(0, RUNNER_HEIGHT, 0)).project(camera);
        tags.push({
          id: r.id,
          name: r.name,
          color: colorFor(r.id),
          x: ((v.x + 1) / 2) * size.width,
          y: ((1 - v.y) / 2) * size.height,
          visible: v.z < 1 && Math.abs(v.x) < 1.1 && Math.abs(v.y) < 1.1,
        });
      }
      for (const lm of places) {
        const v = labelPoint(lm).project(camera);
        tags.push({
          id: `lm-${lm.id}`,
          name: lm.name,
          color: '#4a5568',
          place: true,
          x: ((v.x + 1) / 2) * size.width,
          y: ((1 - v.y) / 2) * size.height,
          visible: v.z < 1 && Math.abs(v.x) < 1.05 && Math.abs(v.y) < 1.05,
        });
      }
      onTags(declutter(tags));
    }
  });
  return null;
}

// ------------------------------------------------------------------- main
export default function Ground3D({ ground, runners, meId, satellite, active = true, followId, followKey, onStopFollow }: {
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
}) {
  const [mode, setMode] = useState<CameraMode>('orbit');
  const hasPhoto = !!satellite?.available;
  const [view, setView] = useState<'photo' | 'model'>('photo');
  const [photoFailed, setPhotoFailed] = useState(false);
  const [showPlaces, setShowPlaces] = useState(true);
  const photo = hasPhoto && view === 'photo' && !photoFailed;
  const places = useMemo(() => (showPlaces ? labelOrder(ground.landmarks ?? []) : []), [ground, showPlaces]);
  const [tags, setTags] = useState<Tag[]>([]);
  const posRef = useRef(new Map<string, THREE.Vector3>());
  const orbit = useRef<Orbit>({ azimuth: 0.6, elevation: 0.55, distance: 150, target: new THREE.Vector3(0, 0, 0) });
  const gesture = useRef({ az: 0, el: 0, pinch: 0, dist: 150 });

  useEffect(() => {
    const b = sceneBounds(ground);
    orbit.current.target.set((b.minX + b.maxX) / 2, 0, -(b.minY + b.maxY) / 2);
    orbit.current.distance = Math.min(600, Math.max(b.maxX - b.minX, b.maxY - b.minY) * 1.1);
  }, [ground]);

  const pan = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: () => {
      gesture.current = { az: orbit.current.azimuth, el: orbit.current.elevation, pinch: 0, dist: orbit.current.distance };
    },
    onPanResponderMove: (evt, g) => {
      const touches = evt.nativeEvent.touches;
      if (touches.length >= 2) {
        const d = Math.hypot(touches[0].pageX - touches[1].pageX, touches[0].pageY - touches[1].pageY);
        if (!gesture.current.pinch) gesture.current.pinch = d;
        const scale = gesture.current.pinch / d;
        orbit.current.distance = Math.min(400, Math.max(15, gesture.current.dist * scale));
        return;
      }
      orbit.current.azimuth = gesture.current.az - g.dx * 0.008;
      orbit.current.elevation = Math.min(1.5, Math.max(0.12, gesture.current.el + g.dy * 0.005));
    },
  }), []);

  const [watchId, setWatchId] = useState<string | null>(followId ?? null);
  useEffect(() => {
    if (followId) {
      setWatchId(followId);
      setMode('follow');
    }
  }, [followId, followKey]);
  const target = watchId ?? meId;
  const targetOnGround = !!target && runners.some((r) => r.id === target);
  const watched = watchId ? runners.find((r) => r.id === watchId) : undefined;
  const stopWatching = () => {
    setWatchId(null);
    setMode('orbit');
    onStopFollow?.();
  };

  return (
    <View style={styles.wrap}>
      <View style={StyleSheet.absoluteFill} {...pan.panHandlers}>
        <Canvas
          frameloop={active ? 'always' : 'never'}
          gl={{ antialias: false, powerPreference: 'default' }}
          camera={{ fov: 50, near: 1, far: 4000, position: [100, 80, 100] }}
        >
          <color attach="background" args={['#bfe3f5']} />
          <ambientLight intensity={0.8} />
          <directionalLight position={[60, 120, 40]} intensity={1.2} />
          {photo && satellite?.available && (
            <TextureBoundary onError={() => setPhotoFailed(true)}>
              <Suspense fallback={null}>
                <SatelliteGround sat={satellite} />
              </Suspense>
            </TextureBoundary>
          )}
          <GroundMeshes ground={ground} photo={photo} />
          <Runners runners={runners} meId={meId} posRef={posRef} />
          <CameraRig orbit={orbit} mode={mode} followId={target} posRef={posRef} onTags={setTags} runners={runners} places={places} />
        </Canvas>
      </View>

      {tags.filter((t) => t.visible).map((t) =>
        t.place ? (
          <View key={t.id} pointerEvents="none" style={[styles.place, { left: t.x - 60, top: t.y - 12 }]}>
            <Text numberOfLines={1} style={styles.placeText}>{t.name}</Text>
          </View>
        ) : (
          <View key={t.id} pointerEvents="none" style={[styles.tag, { left: t.x - 40, top: t.y - 26, borderColor: t.color }]}>
            <Text numberOfLines={1} style={styles.tagText}>{t.name}</Text>
          </View>
        ),
      )}

      <View style={styles.viewBar}>
        {hasPhoto && !photoFailed && (
          <Pressable onPress={() => setView(view === 'photo' ? 'model' : 'photo')} style={styles.chip}>
            <Text style={styles.chipText}>{view === 'photo' ? 'Satellite' : '3D model'}</Text>
          </Pressable>
        )}
        <Pressable onPress={() => setShowPlaces((v) => !v)} style={[styles.chip, !showPlaces && { opacity: 0.6 }]}>
          <Text style={styles.chipText}>{showPlaces ? 'Labels on' : 'Labels off'}</Text>
        </Pressable>
      </View>
      {photo && satellite?.available && !!satellite.attribution && (
        <Text style={styles.attrib} pointerEvents="none">{satellite.attribution}</Text>
      )}

      {watchId && (
        <View style={styles.watching}>
          <Text style={styles.watchingDot}>●</Text>
          <Text style={styles.watchingText} numberOfLines={1}>
            {watched ? `Following ${watched.name} · ${watched.laps} ${watched.laps === 1 ? 'lap' : 'laps'}` : 'They’ve left the ground (or finished)'}
          </Text>
          <Pressable onPress={stopWatching} hitSlop={10}><Text style={styles.watchingX}>✕</Text></Pressable>
        </View>
      )}

      <View style={styles.modes}>
        {(['orbit', 'top', 'follow'] as CameraMode[]).map((m) => (
          <Pressable
            key={m}
            disabled={m === 'follow' && !targetOnGround}
            onPress={() => setMode(m)}
            style={[styles.modeBtn, mode === m && styles.modeBtnOn, m === 'follow' && !targetOnGround && { opacity: 0.4 }]}
          >
            <Text style={[styles.modeText, mode === m && styles.modeTextOn]}>
              {m === 'follow' ? (watchId ? `Follow ${watched?.name.split(' ')[0] ?? 'them'}` : 'Follow me') : m === 'top' ? 'Top view' : 'Orbit'}
            </Text>
          </Pressable>
        ))}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, overflow: 'hidden' },
  watching: { position: 'absolute', top: 100, alignSelf: 'center', flexDirection: 'row', alignItems: 'center', gap: 8, backgroundColor: 'rgba(19,35,63,0.92)', borderRadius: 18, paddingHorizontal: 14, paddingVertical: 7, maxWidth: '86%' },
  watchingDot: { color: '#e53e3e', fontSize: 12 },
  watchingText: { color: '#fff', fontWeight: '700', flexShrink: 1 },
  watchingX: { color: '#fff', fontSize: 16, marginLeft: 4 },
  tag: {
    position: 'absolute', width: 80, alignItems: 'center', paddingVertical: 2, paddingHorizontal: 4,
    backgroundColor: 'rgba(255,255,255,0.92)', borderRadius: 8, borderWidth: 2,
  },
  tagText: { fontSize: 11, fontWeight: '600', color: '#1b1b1b' },
  place: { position: 'absolute', width: 120, alignItems: 'center' },
  placeText: { fontSize: 10, fontWeight: '700', color: '#fff', backgroundColor: 'rgba(29,53,87,0.75)', paddingHorizontal: 6, paddingVertical: 2, borderRadius: 6, overflow: 'hidden' },
  viewBar: { position: 'absolute', top: 54, right: 10, gap: 6, alignItems: 'flex-end' },
  chip: { backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 14, paddingHorizontal: 10, paddingVertical: 5 },
  chipText: { fontSize: 12, fontWeight: '600', color: '#1d3557' },
  attrib: { position: 'absolute', left: 8, top: 56, fontSize: 9, color: '#fff', backgroundColor: 'rgba(0,0,0,0.35)', paddingHorizontal: 4 },
  modes: { position: 'absolute', top: 12, alignSelf: 'center', flexDirection: 'row', backgroundColor: 'rgba(255,255,255,0.9)', borderRadius: 20, padding: 3 },
  modeBtn: { paddingHorizontal: 12, paddingVertical: 6, borderRadius: 16 },
  modeBtnOn: { backgroundColor: '#1d3557' },
  modeText: { fontSize: 13, color: '#1d3557' },
  modeTextOn: { color: '#fff' },
});

// exported for tests: the scene parts inside the <Canvas>
export { CameraRig, GroundMeshes, Runners, disposeDeep };
