import { useState } from 'react';
import { type LayoutChangeEvent, StyleSheet, Text, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import { fmtDuration } from '../lib/format';
import { TRACK_SURFACE_COLORS, offsetLoop, trackEdges } from '../lib/trackGeometry';
import type { PacePoint, Split, Track } from '../lib/types';

const INK = '#1d3557';
const MUTED = '#a0aec0';
const ACCENT = '#E4572E';
const GOOD = '#2f855a';

function useWidth(initial = 320): [number, (e: LayoutChangeEvent) => void] {
  const [w, setW] = useState(initial);
  return [w, (e) => setW(e.nativeEvent.layout.width)];
}

/** One bar per split/lap; shorter time = taller bar (faster). Fastest in green. */
export function SplitBars({ items, label }: { items: { n: number; time_s: number; partial?: boolean }[]; label: (n: number) => string }) {
  const [width, onLayout] = useWidth();
  const H = 170, top = 18, bottom = 22;
  const full = items.filter((s) => !s.partial);
  if (!full.length) return <Text style={styles.empty}>Not enough distance yet.</Text>;
  const times = full.map((s) => s.time_s);
  const min = Math.min(...times), max = Math.max(...times);
  const fastest = full.find((s) => s.time_s === min)?.n;
  const gap = 6;
  const bw = Math.max(6, (width - gap * (full.length - 1)) / full.length);
  // height scaled so the slowest split still shows a stub (relative speed is what matters)
  const h = (t: number) => (H - top - bottom) * (max === min ? 0.8 : 0.25 + 0.75 * (max - t) / (max - min));
  const showLabels = full.length <= 12;
  return (
    <View onLayout={onLayout}>
      <Svg width={width} height={H}>
        {full.map((s, i) => {
          const x = i * (bw + gap);
          const bh = h(s.time_s);
          const y = H - bottom - bh;
          return (
            <G key={s.n}>
              <Rect x={x} y={y} width={bw} height={bh} rx={4} fill={s.n === fastest ? GOOD : INK} opacity={s.n === fastest ? 1 : 0.8} />
              {showLabels && (
                <SvgText x={x + bw / 2} y={y - 4} fontSize={10} fill={INK} textAnchor="middle">{fmtDuration(s.time_s)}</SvgText>
              )}
              {showLabels && (
                <SvgText x={x + bw / 2} y={H - 6} fontSize={10} fill={MUTED} textAnchor="middle">{label(s.n)}</SvgText>
              )}
            </G>
          );
        })}
      </Svg>
    </View>
  );
}

/** Pace over time; up = faster (inverted axis like running watches). */
export function PaceChart({ points }: { points: PacePoint[] }) {
  const [width, onLayout] = useWidth();
  const H = 160, left = 44, right = 8, top = 10, bottom = 22;
  const pts = points.filter((p) => p.pace_s_per_km && p.pace_s_per_km < 1200) as (PacePoint & { pace_s_per_km: number })[];
  if (pts.length < 3) return <Text style={styles.empty}>Pace appears after about 30 seconds of running.</Text>;
  const paces = pts.map((p) => p.pace_s_per_km);
  const lo = Math.min(...paces) - 10, hi = Math.max(...paces) + 10;
  const tMax = pts[pts.length - 1].t_s || 1;
  const X = (t: number) => left + ((width - left - right) * t) / tMax;
  const Y = (pace: number) => top + ((H - top - bottom) * (pace - lo)) / (hi - lo || 1);
  const avg = paces.reduce((a, b) => a + b, 0) / paces.length;
  const d = pts.map((p, i) => `${i ? 'L' : 'M'}${X(p.t_s).toFixed(1)},${Y(p.pace_s_per_km).toFixed(1)}`).join(' ');
  const ticks = [lo + 10, (lo + hi) / 2, hi - 10];
  return (
    <View onLayout={onLayout}>
      <Svg width={width} height={H}>
        {ticks.map((t) => (
          <G key={t}>
            <Line x1={left} x2={width - right} y1={Y(t)} y2={Y(t)} stroke="#edf2f7" strokeWidth={1} />
            <SvgText x={left - 6} y={Y(t) + 3} fontSize={10} fill={MUTED} textAnchor="end">{fmtDuration(t)}</SvgText>
          </G>
        ))}
        <Line x1={left} x2={width - right} y1={Y(avg)} y2={Y(avg)} stroke={ACCENT} strokeDasharray="4 4" strokeWidth={1} />
        <Path d={d} stroke={INK} strokeWidth={2} fill="none" />
        <SvgText x={left} y={H - 6} fontSize={10} fill={MUTED}>0:00</SvgText>
        <SvgText x={width - right} y={H - 6} fontSize={10} fill={MUTED} textAnchor="end">{fmtDuration(tMax)}</SvgText>
      </Svg>
      <Text style={styles.legend}>Higher = faster · dashed line = your average pace ({fmtDuration(avg)} /km)</Text>
    </View>
  );
}

/** Top-down map of the ground with the route you ran. */
export function RunMap({ tracks, path }: { tracks: Track[]; path: [number, number][] }) {
  const [width, onLayout] = useWidth();
  const all = [...tracks.flatMap((t) => t.points), ...path];
  if (!all.length) return null;
  const xs = all.map((p) => p[0]), ys = all.map((p) => p[1]);
  const minX = Math.min(...xs) - 12, maxX = Math.max(...xs) + 12;
  const minY = Math.min(...ys) - 12, maxY = Math.max(...ys) + 12;
  const scale = width / (maxX - minX);
  const H = Math.min(320, (maxY - minY) * scale);
  const s = Math.min(scale, H / (maxY - minY));
  const ox = (width - (maxX - minX) * s) / 2;
  const P = ([x, y]: [number, number]) => `${(ox + (x - minX) * s).toFixed(1)},${((maxY - y) * s).toFixed(1)}`;
  const start = path[0], end = path[path.length - 1];
  return (
    <View onLayout={onLayout} style={styles.mapWrap}>
      <Svg width={width} height={H}>
        <Rect x={0} y={0} width={width} height={H} fill="#4aa043" rx={12} />
        {tracks.map((t) => {
          const [inner, outer] = trackEdges(t);
          const color = TRACK_SURFACE_COLORS[t.surface ?? (t.kind === 'stadium' ? 'synthetic' : 'dirt')] ?? TRACK_SURFACE_COLORS.dirt;
          return (
            <Path key={t.id} fill={color} fillRule="evenodd"
              d={[offsetLoop(t.points, outer), offsetLoop(t.points, inner)].map((l) => `M${l.map(P).join(' L')} Z`).join(' ')} />
          );
        })}
        {path.length > 1 && <Polyline points={path.map(P).join(' ')} fill="none" stroke="#FFC914" strokeWidth={2.5} strokeLinejoin="round" />}
        {start && <Circle cx={P(start).split(',')[0]} cy={P(start).split(',')[1]} r={5} fill="#fff" stroke={INK} strokeWidth={2} />}
        {end && <Circle cx={P(end).split(',')[0]} cy={P(end).split(',')[1]} r={5} fill={ACCENT} stroke="#fff" strokeWidth={2} />}
      </Svg>
    </View>
  );
}

const styles = StyleSheet.create({
  empty: { color: '#718096', paddingVertical: 12 },
  legend: { color: '#718096', fontSize: 12, marginTop: 4 },
  mapWrap: { borderRadius: 12, overflow: 'hidden' },
});
