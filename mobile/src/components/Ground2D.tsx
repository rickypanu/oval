/**
 * Flat top-down map of the ground, drawn with SVG (no OpenGL at all).
 * Same coordinates as the 3D view and the server: x along the 400 m track's long axis, y across, in metres.
 * Used when the 3D view is switched off, or when it crashed on this phone.
 */
import { forwardRef, useEffect, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Polyline, Text as SvgText } from 'react-native-svg';

import { colorFor } from '../lib/colors';
import { LINE_KINDS, footprintArea, labelOrder, rectFootprint } from '../lib/footprint';

import { TRACK_SURFACE_COLORS, bounds, offsetLoop, ribbonEdges, surfaceColor, trackEdges } from '../lib/geometry2d';
import type { GroundInfo, LandmarkLocal, LiveRunner } from '../lib/types';
import type { MapHandle } from './map/types';
import type { MyPos } from '../lib/myPosition';

type P = [number, number];

const KIND_FILL: Record<string, string> = {
  hockey: '#2f7d5b', football: '#5aa845', cricket: '#5aa845', basketball: '#9aa3ad', volleyball: '#c79a5b',
  tennis: '#2f7d5b', kabaddi: '#d98b3a', netball: '#9aa3ad', swimming_pool: '#3fa7d6', building: '#b7a58b',
  stand: '#8a8f98', gate: '#4a5568', area: '#8fbf6a',
  boxing: '#2b5ea7', climbing: '#4a5568', court: '#9aa3ad', pitch: '#c9a26b', sprint: '#c0492b', light: '#f6e05e',
};
const POINT_KINDS = new Set(['gate', 'light']);

/** local (x, y) -> SVG (x, -y): north/up on the map is +y, like the 3D top view. */
const pts = (ps: P[]) => ps.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ');
/** A ring (band) between two loops, with a real hole: whatever lies inside the loop stays visible. */
const ring = (outer: P[], inner: P[]) =>
  [outer, inner].map((loop) => `M${loop.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' L')} Z`).join(' ');

export function Landmark2D({ lm }: { lm: LandmarkLocal }) {
  const fill = surfaceColor(lm, KIND_FILL[lm.kind] ?? KIND_FILL.area);
  if (lm.kind === 'trees') {
    return (
      <G>
        {(lm.points ?? []).map(([x, y], i) => (
          <Circle key={i} cx={x} cy={-y} r={2.4} fill="#2f6b2f" opacity={0.9} />
        ))}
      </G>
    );
  }
  if (LINE_KINDS.has(lm.kind)) {
    const line = lm.line ?? [];
    if (lm.kind === 'wall' || lm.kind === 'fence') {
      return <Polyline points={pts(line)} fill="none" stroke={lm.kind === 'wall' ? '#efe6d2' : '#e2e8f0'}
        strokeWidth={lm.kind === 'wall' ? 0.8 : 0.4} strokeDasharray={lm.kind === 'fence' ? '1.5 1' : undefined} />;
    }
    const { left, right } = ribbonEdges(line, lm.width_m ?? 2);
    return <Polygon points={pts([...left, ...right.reverse()])} fill={lm.kind === 'road' ? '#5a5f66' : surfaceColor(lm, '#d9d2c3')} />;
  }
  if (lm.kind === 'gate') {
    const a = (lm.angle_deg * Math.PI) / 180, h = (lm.length_m ?? 4) / 2;
    const c = Math.cos(a), sn = Math.sin(a);
    return <Line x1={lm.x - h * c} y1={-(lm.y - h * sn)} x2={lm.x + h * c} y2={-(lm.y + h * sn)} stroke="#FF5B2E" strokeWidth={1.6} strokeLinecap="round" />;
  }
  if (lm.kind === 'light') return <Circle cx={lm.x} cy={-lm.y} r={1.2} fill={fill} stroke="#4a5568" strokeWidth={0.3} />;
  if (lm.kind === 'cricket') {
    return <Circle cx={lm.x} cy={-lm.y} r={(lm.length_m ?? 130) / 2} fill={fill} stroke="#ffffff" strokeWidth={0.4} opacity={0.9} />;
  }
  const poly = lm.polygon && lm.polygon.length >= 3 ? lm.polygon : rectFootprint(lm);
  const edge = lm.wall_m ? { stroke: '#efe6d2', strokeWidth: 0.9 } : lm.fence_m ? { stroke: '#e2e8f0', strokeWidth: 0.45, strokeDasharray: '1.5 1' }
    : { stroke: '#ffffff', strokeWidth: 0.4 };
  return <Polygon points={pts(poly)} fill={fill} opacity={0.95} {...edge} />;
}

type Cam = { vx: number; vy: number; mpp: number };      // top-left of the view (SVG units) and metres per screen point

/** local (x, y) -> SVG coordinates of the turned map (y flipped, then rotated by `rot` degrees). */
function turn(p: P, rot: number): P {
  const a = (rot * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const X = p[0], Y = -p[1];
  return [X * c - Y * s, X * s + Y * c];
}

/** The turn (in degrees) that makes the ground as big as possible on this screen. */
function bestTurn(all: P[], w: number, h: number): number {
  let best = 0, bestScale = 0;
  for (let deg = 0; deg < 180; deg += 3) {
    const b = bounds(all.map((p) => turn(p, deg)));
    const scale = Math.min(w / (b.maxX - b.minX || 1), h / (b.maxY - b.minY || 1));
    if (scale > bestScale * 1.02) { bestScale = scale; best = deg; }
  }
  return best;
}

/** Place names that don't overlap (sports and buildings first). Works in screen points, so names stay readable at any zoom. */
function placeLabels(items: { lm: LandmarkLocal; at: P }[], mpp: number, fontPt: number) {
  const shown: { lm: LandmarkLocal; x: number; y: number }[] = [];
  const order = labelOrder(items.map((i) => i.lm));
  const at = new Map(items.map((i) => [i.lm.id, i.at]));
  const half = (l: LandmarkLocal) => (l.name.length * fontPt * 0.56 * mpp) / 2 + 4 * mpp;
  const tall = fontPt * 1.5 * mpp;
  for (const l of order) {
    const p = at.get(l.id);
    if (!p) continue;
    for (const dy of [0, tall, -tall]) {
      const y = p[1] + dy;
      const clash = shown.some((o) => Math.abs(o.x - p[0]) < half(l) + half(o.lm) && Math.abs(o.y - y) < tall);
      if (!clash) { shown.push({ lm: l, x: p[0], y }); break; }
    }
  }
  return shown;
}

export default forwardRef<MapHandle, {
  ground: GroundInfo;
  runners: LiveRunner[];
  meId?: string;
  showLabels?: boolean;
  /** screen points covered by the bars on top / the card at the bottom: the ground is fitted between them */
  topInset?: number;
  bottomInset?: number;
  /** this phone's GPS (blue dot) */
  myPos?: MyPos | null;
  /** where north points on screen, degrees clockwise from up (for the compass button) */
  onCompass?: (deg: number) => void;
}>(function Ground2D({ ground, runners, meId, showLabels = true, topInset = 0, bottomInset = 0, myPos, onCompass }, ref) {
  const [size, setSize] = useState({ w: 0, h: 0 });
  const [cam, setCam] = useState<Cam | null>(null);
  const camRef = useRef(cam);
  camRef.current = cam;

  const all = useMemo(() => {
    const ps: P[] = [...ground.boundary, ...ground.tracks.flatMap((t) => t.points)];
    for (const lm of ground.landmarks ?? []) {
      if (lm.polygon) ps.push(...lm.polygon);
      else if (lm.points) ps.push(...lm.points);
      else if (lm.line) ps.push(...lm.line);
      else ps.push(...rectFootprint(lm));
    }
    return ps.length ? ps : ([[-60, -40], [60, 40]] as P[]);
  }, [ground]);

  const availH = Math.max(100, size.h - topInset - bottomInset);
  const [northUp, setNorthUp] = useState(false);
  const rot = useMemo(() => (northUp ? -(ground.angle_deg ?? 0) : size.w ? bestTurn(all, size.w, availH) : 0), [all, size.w, availH, northUp, ground.angle_deg]);
  useEffect(() => { onCompass?.((((ground.angle_deg ?? 0) + rot) % 360 + 360) % 360); }, [rot, ground.angle_deg]); // eslint-disable-line react-hooks/exhaustive-deps
  const [highlight, setHighlight] = useState<P[] | null>(null);
  useEffect(() => {
    if (!highlight) return;
    const t = setTimeout(() => setHighlight(null), 4000);
    return () => clearTimeout(t);
  }, [highlight]);

  const fit = (w = size.w, h = size.h): Cam => {
    const ah = Math.max(100, h - topInset - bottomInset);
    const b = bounds(all.map((p) => turn(p, rot)));
    const pad = 14;
    const mpp = Math.max((b.maxX - b.minX) / Math.max(w - 2 * pad, 50), (b.maxY - b.minY) / Math.max(ah - 2 * pad, 50));
    const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
    return { mpp, vx: cx - (w / 2) * mpp, vy: cy - (topInset + ah / 2) * mpp };
  };
  // re-fit when the screen size, the turn or the ground changes
  const fitKey = `${size.w}x${size.h}:${rot}:${topInset}:${bottomInset}:${ground.version ?? ''}`;
  useEffect(() => {
    if (size.w) setCam(fit());
  }, [fitKey]); // eslint-disable-line react-hooks/exhaustive-deps

  // the buttons on the Ground tab (zoom, my location, compass, whole ground, places)
  const centreY = () => topInset + availH / 2;
  useImperativeHandle(ref, () => ({
    zoomBy: (f) => setCam((c) => {
      if (!c) return c;
      const sx = size.w / 2, sy = centreY();
      const wx = c.vx + sx * c.mpp, wy = c.vy + sy * c.mpp;
      const mpp = Math.min(5, Math.max(0.02, c.mpp / f));
      return { mpp, vx: wx - sx * mpp, vy: wy - sy * mpp };
    }),
    locate: (x, y) => setCam((c) => {
      if (!c) return c;
      const [tx, ty] = turn([x, y], rot);
      const mpp = Math.min(c.mpp, 0.35);
      return { mpp, vx: tx - (size.w / 2) * mpp, vy: ty - centreY() * mpp };
    }),
    north: () => setNorthUp((v) => !v),
    fit: () => setCam(fit()),
    focus: (ps) => {
      if (!ps.length) return;
      const b = bounds(ps.map((p) => turn(p, rot)));
      const mpp = Math.min(5, Math.max(0.04, (b.maxX - b.minX) / (size.w * 0.6), (b.maxY - b.minY) / (availH * 0.55)));
      const cx = (b.minX + b.maxX) / 2, cy = (b.minY + b.maxY) / 2;
      setCam({ mpp, vx: cx - (size.w / 2) * mpp, vy: cy - centreY() * mpp });
      setHighlight(ps);
    },
  }));

  // one finger drags, two fingers zoom, double tap shows the whole ground
  const g0 = useRef<{ cam: Cam; d0?: number; mid?: P } | null>(null);
  const lastTap = useRef(0);
  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderGrant: (e) => {
      if (!camRef.current) return;
      g0.current = { cam: camRef.current };
      const now = Date.now();
      if (now - lastTap.current < 300) setCam(fit());
      lastTap.current = now;
    },
    onPanResponderMove: (e, g) => {
      const st = g0.current;
      if (!st) return;
      const t = e.nativeEvent.touches;
      if (t && t.length >= 2) {
        const [a, b] = t as unknown as { pageX: number; pageY: number; locationX: number; locationY: number }[];
        const d = Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) || 1;
        const mid: P = [(a.locationX + b.locationX) / 2, (a.locationY + b.locationY) / 2];
        if (!st.d0) { st.d0 = d; st.mid = mid; st.cam = camRef.current!; }
        const c0 = st.cam;
        const mpp = Math.min(5, Math.max(0.02, (c0.mpp * st.d0) / d));
        const wx = c0.vx + st.mid![0] * c0.mpp, wy = c0.vy + st.mid![1] * c0.mpp;   // point under the fingers stays put
        setCam({ mpp, vx: wx - mid[0] * mpp, vy: wy - mid[1] * mpp });
        return;
      }
      if (st.d0) return;                                       // second finger lifted: wait for a new gesture
      setCam({ ...st.cam, vx: st.cam.vx - g.dx * st.cam.mpp, vy: st.cam.vy - g.dy * st.cam.mpp });
    },
    onPanResponderRelease: () => { g0.current = null; },
    onPanResponderTerminate: () => { g0.current = null; },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [size.w, size.h, rot, topInset, bottomInset, all]);

  const tracks = useMemo(
    () =>
      ground.tracks.map((t) => {
        const [inner, outer] = trackEdges(t);
        const surface = t.surface ?? (t.id === 'track400' ? ground.track_surface : 'dirt') ?? 'grass';
        return { id: t.id, outer: offsetLoop(t.points, outer), inner: offsetLoop(t.points, inner),
          fill: TRACK_SURFACE_COLORS[surface] ?? TRACK_SURFACE_COLORS.dirt };
      }),
    [ground],
  );

  const m = cam?.mpp ?? 1;
  const fontPt = 11;
  const labels = useMemo(() => (showLabels && cam
    ? placeLabels((ground.landmarks ?? []).filter((l) => l.name).map((lm) => ({ lm, at: turn([lm.x, lm.y], rot) })), cam.mpp, fontPt)
    : []), [ground, rot, cam?.mpp, showLabels]); // eslint-disable-line react-hooks/exhaustive-deps

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    if (width !== size.w || height !== size.h) setSize({ w: width, h: height });
  };

  return (
    <View style={styles.wrap} onLayout={onLayout} testID="map-2d">
      {cam && size.w > 0 && (
        <View style={StyleSheet.absoluteFill} {...responder.panHandlers}>
          <Svg width={size.w} height={size.h} viewBox={`${cam.vx} ${cam.vy} ${size.w * m} ${size.h * m}`}>
            <G transform={`rotate(${rot})`}>
              {ground.boundary.length > 2 && <Polygon points={pts(ground.boundary)} fill="#4aa043" stroke="#e8f0e4" strokeWidth={Math.max(0.6, 1.2 * m)} />}
              {(ground.landmarks ?? []).filter((l) => l.kind !== 'trees' && !POINT_KINDS.has(l.kind))
                .sort((a, b) => (LINE_KINDS.has(a.kind) ? 1 : 0) - (LINE_KINDS.has(b.kind) ? 1 : 0) || footprintArea(b) - footprintArea(a))
                .map((lm) => <Landmark2D key={lm.id} lm={lm} />)}
              {tracks.map((t) => (
                <Path key={t.id} d={ring(t.outer, t.inner)} fill={t.fill} fillRule="evenodd" stroke="#f3e5c8" strokeWidth={0.3} />
              ))}
              {(ground.landmarks ?? []).filter((l) => POINT_KINDS.has(l.kind)).map((lm) => <Landmark2D key={lm.id} lm={lm} />)}
              {(ground.landmarks ?? []).filter((l) => l.kind === 'trees').map((lm) => <Landmark2D key={lm.id} lm={lm} />)}
            </G>

            {highlight && (
              <G transform={`rotate(${rot})`}>
                {highlight.length > 2
                  ? <Polygon points={pts(highlight)} fill="rgba(255,91,46,0.22)" stroke="#FF5B2E" strokeWidth={3 * m} />
                  : <Polyline points={pts(highlight)} fill="none" stroke="#FF5B2E" strokeWidth={4 * m} />}
              </G>
            )}
            {myPos && myPos.km <= 2 && !runners.some((r) => r.id === meId) && (() => {
              const [x, y] = turn([myPos.x, myPos.y], rot);
              return (
                <G>
                  <Circle cx={x} cy={y} r={Math.max(myPos.acc, 8 * m)} fill="rgba(47,111,237,0.15)" stroke="rgba(47,111,237,0.45)" strokeWidth={m} />
                  <Circle cx={x} cy={y} r={7.5 * m} fill="#2F6FED" stroke="#ffffff" strokeWidth={2.6 * m} />
                </G>
              );
            })()}
            {/* names and people are drawn upright, on top of the turned map */}
            {labels.map(({ lm, x, y }) => (
              <G key={`t-${lm.id}`}>
                <SvgText x={x} y={y + fontPt * 0.35 * m} fontSize={fontPt * m} fontWeight="700" fill="rgba(19,35,63,0.6)"
                  stroke="rgba(19,35,63,0.6)" strokeWidth={2.4 * m} textAnchor="middle">{lm.name}</SvgText>
                <SvgText x={x} y={y + fontPt * 0.35 * m} fontSize={fontPt * m} fontWeight="700" fill="#ffffff" textAnchor="middle">{lm.name}</SvgText>
              </G>
            ))}
            {runners.map((r) => {
              const me = r.id === meId;
              const [x, y] = turn([r.x, r.y], rot);
              return (
                <G key={r.id}>
                  {me && <Circle cx={x} cy={y} r={14 * m} fill="rgba(255,91,46,0.18)" />}
                  <Circle cx={x} cy={y} r={(me ? 8 : 6.5) * m} fill={me ? '#FF5B2E' : colorFor(r.id)} stroke="#ffffff" strokeWidth={2.2 * m} />
                  <SvgText x={x} y={y - 13 * m} fontSize={12 * m} fontWeight="800" fill="#13233F" stroke="#13233F" strokeWidth={2.8 * m}
                    textAnchor="middle">{me ? 'You' : r.name.split(' ')[0]}</SvgText>
                  <SvgText x={x} y={y - 13 * m} fontSize={12 * m} fontWeight="800" fill="#ffffff" textAnchor="middle">{me ? 'You' : r.name.split(' ')[0]}</SvgText>
                </G>
              );
            })}
          </Svg>
        </View>
      )}
    </View>
  );
});

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#3f8f3a' },
});
