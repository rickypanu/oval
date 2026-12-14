import { useEffect, useMemo, useState } from 'react';
import { View } from 'react-native';
import Svg, { Circle, Path, Polygon, Polyline } from 'react-native-svg';

import { cachedGround, getGround } from '../../lib/groundCache';
import { TRACK_SURFACE_COLORS, bounds, offsetLoop, trackEdges } from '../../lib/trackGeometry';
import type { GroundInfo } from '../../lib/types';

type P = [number, number];
const pts = (ps: P[]) => ps.map(([x, y]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(' ');
const ring = (a: P[], b: P[]) => [a, b].map((l) => `M${l.map(([x, y]) => `${x.toFixed(1)},${(-y).toFixed(1)}`).join(' L')} Z`).join(' ');

/** The real PU ground (boundary + tracks) with a run's path drawn on top. `dark` for share pictures. */
export default function RunMap({ path, height = 260, dark = false, fit = 'run' }: {
  path: P[]; height?: number; dark?: boolean; fit?: 'run' | 'ground';
}) {
  const [ground, setGround] = useState<GroundInfo | null>(cachedGround());
  useEffect(() => {
    if (!ground) getGround().then(setGround).catch(() => {});
  }, [ground]);

  const view = useMemo(() => {
    const all: P[] = fit === 'ground' && ground ? [...ground.boundary] : [...path];
    if (fit === 'run' && ground) all.push(...(ground.tracks.find((t) => t.id === 'track400')?.points ?? []));
    const b = bounds(all.length ? all : [[-60, -40], [60, 40]]);
    const pad = Math.max(10, (b.maxX - b.minX) * 0.08);
    return { x: b.minX - pad, y: -b.maxY - pad, w: b.maxX - b.minX + 2 * pad, h: b.maxY - b.minY + 2 * pad };
  }, [ground, path, fit]);

  const stroke = Math.max(view.w, view.h) / 110;
  const bg = dark ? '#13233F' : '#3f8f3a';
  const field = dark ? '#1c3157' : '#4aa043';
  return (
    <View style={{ height, backgroundColor: bg }}>
      <Svg width="100%" height="100%" viewBox={`${view.x} ${view.y} ${view.w} ${view.h}`} preserveAspectRatio="xMidYMid meet">
        {ground && ground.boundary.length > 2 && <Polygon points={pts(ground.boundary)} fill={field} stroke={dark ? '#2d4a7a' : '#e2e8f0'} strokeWidth={stroke * 0.3} />}
        {ground?.tracks.map((t) => {
          const [i, o] = trackEdges(t);
          const col = dark ? '#3a5584' : TRACK_SURFACE_COLORS[t.surface ?? 'dirt'] ?? TRACK_SURFACE_COLORS.dirt;
          return <Path key={t.id} d={ring(offsetLoop(t.points, o), offsetLoop(t.points, i))} fill={col} fillRule="evenodd" />;
        })}
        {path.length > 1 && (
          <>
            <Polyline points={pts(path)} fill="none" stroke="#FF5B2E" strokeWidth={stroke} strokeLinejoin="round" strokeLinecap="round" />
            <Circle cx={path[0][0]} cy={-path[0][1]} r={stroke * 1.4} fill="#fff" stroke="#FF5B2E" strokeWidth={stroke * 0.5} />
            <Circle cx={path[path.length - 1][0]} cy={-path[path.length - 1][1]} r={stroke * 1.4} fill="#FF5B2E" stroke="#fff" strokeWidth={stroke * 0.5} />
          </>
        )}
      </Svg>
    </View>
  );
}
