/** Shapes and label order of landmarks, shared by the 2D map and the 3D view. */
import type { LandmarkLocal } from './types';

type P = [number, number];

export const LINE_KINDS = new Set(['footpath', 'road', 'wall', 'fence']);

/** Rotated rectangle around the landmark centre (same rotation as the 3D scene: counter-clockwise). */
export function rectFootprint(lm: LandmarkLocal): P[] {
  const hl = (lm.length_m ?? 20) / 2;
  const hw = (lm.width_m ?? 20) / 2;
  const a = (lm.angle_deg * Math.PI) / 180;
  const c = Math.cos(a), s = Math.sin(a);
  return ([[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]] as P[]).map(([u, v]) => [lm.x + u * c - v * s, lm.y + u * s + v * c]);
}

export function footprintArea(lm: LandmarkLocal): number {
  if (lm.kind === 'cricket') return Math.PI * ((lm.length_m ?? 130) / 2) ** 2;
  if (LINE_KINDS.has(lm.kind) || lm.kind === 'trees') return 0;
  const poly = lm.polygon && lm.polygon.length >= 3 ? lm.polygon : rectFootprint(lm);
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

const PRIORITY: Record<string, number> = {
  building: 0, hockey: 0, football: 0, cricket: 0, boxing: 0, swimming_pool: 0, gate: 1, area: 3,
};

/** Landmarks that get a name label, most important first (sports and buildings, then bigger areas). */
export function labelOrder(lms: LandmarkLocal[]): LandmarkLocal[] {
  return lms
    .filter((l) => l.kind !== 'trees' && !LINE_KINDS.has(l.kind))
    .sort((a, b) => (PRIORITY[a.kind] ?? 2) - (PRIORITY[b.kind] ?? 2) || footprintArea(b) - footprintArea(a));
}
