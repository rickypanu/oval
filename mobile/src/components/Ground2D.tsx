/**
 * Flat top-down map of the ground, drawn with SVG (no OpenGL at all).
 * Same coordinates as the 3D view and the server: x along the 400 m track's long axis, y across, in metres.
 * Used when the 3D view is switched off, or when it crashed on this phone.
 */
import { useMemo } from 'react';
import { StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Polyline, Text as SvgText } from 'react-native-svg';

import { colorFor } from '../lib/colors';
import { LINE_KINDS, footprintArea, labelOrder, rectFootprint } from '../lib/footprint';
import { surfaceColor } from '../lib/landmarks3d';
import { TRACK_SURFACE_COLORS, bounds, offsetLoop, ribbonEdges, trackEdges } from '../lib/trackGeometry';
import type { GroundInfo, LandmarkLocal, LiveRunner } from '../lib/types';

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

function Landmark2D({ lm }: { lm: LandmarkLocal }) {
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

/** Names that don't overlap: sports and buildings first, then bigger areas. A name that would overlap one
 * already shown is moved a little up or down, and skipped only if it still doesn't fit. */
function placeLabels(lms: LandmarkLocal[], size: number): { lm: LandmarkLocal; x: number; y: number }[] {
  const shown: { lm: LandmarkLocal; x: number; y: number }[] = [];
  const half = (l: LandmarkLocal) => (l.name.length * size * 0.55) / 2;
  for (const l of labelOrder(lms)) {
    for (const dy of [0, size * 1.3, -size * 1.3, size * 2.6, -size * 2.6]) {
      const y = l.y + dy;
      const clash = shown.some((o) => Math.abs(o.x - l.x) < half(l) + half(o.lm) && Math.abs(o.y - y) < size * 1.25);
      if (!clash) {
        shown.push({ lm: l, x: l.x, y });
        break;
      }
    }
  }
  return shown;
}

export default function Ground2D({ ground, runners, meId, showLabels = true }: {
  ground: GroundInfo;
  runners: LiveRunner[];
  meId?: string;
  showLabels?: boolean;
}) {
  const view = useMemo(() => {
    const all: P[] = [...ground.boundary, ...ground.tracks.flatMap((t) => t.points)];
    for (const lm of ground.landmarks ?? []) {
      if (lm.polygon) all.push(...lm.polygon);
      else if (lm.points) all.push(...lm.points);
      else if (lm.line) all.push(...lm.line);
      else all.push(...rectFootprint(lm));
    }
    const b = bounds(all.length ? all : [[-60, -40], [60, 40]]);
    const pad = 12;
    return { x: b.minX - pad, y: -b.maxY - pad, w: b.maxX - b.minX + 2 * pad, h: b.maxY - b.minY + 2 * pad };
  }, [ground]);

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

  const label = Math.max(4, view.w / 70);   // text size in metres, readable at any ground size

  return (
    <View style={styles.wrap}>
      <Svg width="100%" height="100%" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet">
        <Polygon points={pts([[view.x, -view.y], [view.x + view.w, -view.y], [view.x + view.w, -(view.y + view.h)], [view.x, -(view.y + view.h)]])} fill="#3f8f3a" />
        {ground.boundary.length > 2 && <Polygon points={pts(ground.boundary)} fill="#4aa043" stroke="#e2e8f0" strokeWidth={0.6} />}

        {(ground.landmarks ?? []).filter((l) => l.kind !== 'trees' && !POINT_KINDS.has(l.kind))
          .sort((a, b) => (LINE_KINDS.has(a.kind) ? 1 : 0) - (LINE_KINDS.has(b.kind) ? 1 : 0) || footprintArea(b) - footprintArea(a))
          .map((lm) => <Landmark2D key={lm.id} lm={lm} />)}

        {tracks.map((t) => (
          <Path key={t.id} d={ring(t.outer, t.inner)} fill={t.fill} fillRule="evenodd" stroke="#f3e5c8" strokeWidth={0.3} />
        ))}

        {(ground.landmarks ?? []).filter((l) => POINT_KINDS.has(l.kind)).map((lm) => <Landmark2D key={lm.id} lm={lm} />)}
        {(ground.landmarks ?? []).filter((l) => l.kind === 'trees').map((lm) => <Landmark2D key={lm.id} lm={lm} />)}

        {showLabels &&
          placeLabels(ground.landmarks ?? [], label * 0.8)
            .map(({ lm, x, y }) => (
              <SvgText key={`t-${lm.id}`} x={x} y={-y} fontSize={label * 0.8} fontWeight="700" fill="#ffffff" textAnchor="middle" opacity={0.9}>
                {lm.name}
              </SvgText>
            ))}

        {runners.map((r) => {
          const me = r.id === meId;
          return (
            <G key={r.id}>
              <Circle cx={r.x} cy={-r.y} r={me ? 3.4 : 2.6} fill={colorFor(r.id)} stroke="#ffffff" strokeWidth={me ? 1 : 0.6} />
              <SvgText x={r.x} y={-r.y - 4.5} fontSize={label} fontWeight="700" fill="#ffffff" stroke="#1d3557" strokeWidth={0.25} textAnchor="middle">
                {me ? 'You' : r.name}
              </SvgText>
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#3f8f3a', paddingTop: 56, paddingBottom: 110 },
});
