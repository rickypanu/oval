/**
 * Ground editor: the shapes, and everything you can do to them, as plain functions (no React).
 * All coordinates are the ground's local metres (x along the main oval, y across), like the map.
 */
export type XY = [number, number];

export type KindInfo = { label: string; length_m: number; width_m: number; height_m: number; shape: 'rect' | 'line' | 'points' };

export type EditTrack = {
  key: string;
  id: string | null;            // null = new, not saved yet
  name: string;
  kind: 'stadium' | 'polyline';
  points: XY[];
  width_m: number | null;
  lanes: number | null;
  surface: string | null;
  main: boolean;
  changed: boolean;
  geomChanged: boolean;
  walked: boolean;
};

export type Shape = 'rect' | 'polygon' | 'line' | 'points';

export type EditLandmark = {
  key: string;
  id: string | null;
  kind: string;
  name: string;
  shape: Shape;
  x: number | null;
  y: number | null;
  angle_deg: number;
  length_m: number | null;
  width_m: number | null;
  height_m: number | null;
  surface: string | null;
  polygon?: XY[];
  line?: XY[];
  points?: XY[];
  fence_m: number | null;
  wall_m: number | null;
  roof_m: number | null;
  lanes: number | null;
  changed: boolean;
  walked: boolean;
};

export type EditDoc = {
  version: number;
  name: string;
  origin: { lat: number; lng: number };
  angle_deg: number;
  tracks: EditTrack[];
  boundary: XY[];
  boundaryChanged: boolean;
  boundaryWalked: boolean;
  landmarks: EditLandmark[];
  kinds: Record<string, KindInfo>;
};

export type Selection = { type: 'track' | 'landmark'; key: string } | { type: 'boundary' } | null;

let seq = 0;
const newKey = (p: string) => `${p}${Date.now().toString(36)}${(seq++).toString(36)}`;

// ------------------------------------------------------------------ from / to the server
export function fromServer(d: any): EditDoc {
  return {
    version: d.version,
    name: d.name,
    origin: d.origin,
    angle_deg: d.angle_deg,
    boundary: d.boundary,
    boundaryChanged: false,
    boundaryWalked: false,
    kinds: d.kinds,
    tracks: d.tracks.map((t: any) => ({
      key: `t_${t.id}`, id: t.id, name: t.name, kind: t.kind, points: t.points, width_m: t.width_m ?? null,
      lanes: t.lanes ?? null, surface: t.surface ?? null, main: !!t.main, changed: false, geomChanged: false, walked: false,
    })),
    landmarks: d.landmarks.map((l: any) => ({
      key: `l_${l.id}`, id: l.id, kind: l.kind, name: l.name, shape: l.shape, x: l.x ?? null, y: l.y ?? null,
      angle_deg: l.angle_deg ?? 0, length_m: l.length_m ?? null, width_m: l.width_m ?? null, height_m: l.height_m ?? null,
      surface: l.surface ?? null, polygon: l.polygon, line: l.line, points: l.points, fence_m: l.fence_m ?? null,
      wall_m: l.wall_m ?? null, roof_m: l.roof_m ?? null, lanes: l.lanes ?? null, changed: false, walked: false,
    })),
  };
}

const r2 = (v: number) => Math.round(v * 100) / 100;
const rp = (ps: XY[] | undefined) => ps?.map(([x, y]) => [r2(x), r2(y)] as XY);

export function toSaveBody(doc: EditDoc, note?: string) {
  return {
    version: doc.version,
    note,
    tracks: doc.tracks.map((t) => (t.changed || !t.id
      ? { id: t.id, name: t.name, changed: true, points: t.geomChanged || !t.id ? rp(t.points) : undefined, walked: t.walked,
          width_m: t.width_m ?? undefined, lanes: t.lanes ?? undefined, surface: t.surface ?? undefined }
      : { id: t.id, name: t.name, changed: false })),
    boundary: doc.boundaryChanged ? { points: rp(doc.boundary), walked: doc.boundaryWalked } : undefined,
    landmarks: doc.landmarks.map((l) => (l.changed || !l.id
      ? {
          id: l.id, kind: l.kind, name: l.name, changed: true, shape: l.shape, walked: l.walked,
          x: l.x != null ? r2(l.x) : undefined, y: l.y != null ? r2(l.y) : undefined, angle_deg: r2(l.angle_deg),
          length_m: l.length_m ?? undefined, width_m: l.width_m ?? undefined, height_m: l.height_m ?? undefined,
          surface: l.surface ?? undefined, polygon: rp(l.polygon), line: rp(l.line), points: rp(l.points),
          fence_m: l.fence_m ?? undefined, wall_m: l.wall_m ?? undefined, roof_m: l.roof_m ?? undefined, lanes: l.lanes ?? undefined,
        }
      : { id: l.id, kind: l.kind, changed: false })),
  };
}

export function changeCount(doc: EditDoc, saved: EditDoc | null): number {
  if (!saved) return 0;
  const ids = (xs: { id: string | null }[]) => new Set(xs.map((x) => x.id).filter(Boolean));
  const tracksNow = ids(doc.tracks), lmsNow = ids(doc.landmarks);
  const removed = saved.tracks.filter((t) => !tracksNow.has(t.id)).length + saved.landmarks.filter((l) => !lmsNow.has(l.id)).length;
  return doc.tracks.filter((t) => t.changed || !t.id).length + doc.landmarks.filter((l) => l.changed || !l.id).length
    + (doc.boundaryChanged ? 1 : 0) + removed;
}

// ------------------------------------------------------------------ GPS -> local metres (same maths as the server)
export function projector(origin: { lat: number; lng: number }, angleDeg: number) {
  const mLng = 111_320 * Math.cos((origin.lat * Math.PI) / 180);
  const a = (angleDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return (lat: number, lng: number): XY => {
    const e = (lng - origin.lng) * mLng, n = (lat - origin.lat) * 110_574;
    return [e * ca + n * sa, -e * sa + n * ca];
  };
}

// ------------------------------------------------------------------ geometry
export const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);

export function centroid(ps: XY[]): XY {
  const n = ps.length || 1;
  return [ps.reduce((s, p) => s + p[0], 0) / n, ps.reduce((s, p) => s + p[1], 0) / n];
}

export function rectCorners(l: Pick<EditLandmark, 'x' | 'y' | 'angle_deg' | 'length_m' | 'width_m'>): XY[] {
  const hl = (l.length_m ?? 20) / 2, hw = (l.width_m ?? 20) / 2;
  const a = (l.angle_deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  const x = l.x ?? 0, y = l.y ?? 0;
  return ([[-hl, -hw], [hl, -hw], [hl, hw], [-hl, hw]] as XY[]).map(([u, v]) => [x + u * c - v * s, y + u * s + v * c]);
}

export function distToSegment(p: XY, a: XY, b: XY): number {
  const dx = b[0] - a[0], dy = b[1] - a[1];
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / l2)) : 0;
  return Math.hypot(p[0] - (a[0] + t * dx), p[1] - (a[1] + t * dy));
}

export function distToPath(p: XY, ps: XY[], closed: boolean): number {
  let best = Infinity;
  const n = ps.length;
  for (let i = 0; i < n - (closed ? 0 : 1); i++) best = Math.min(best, distToSegment(p, ps[i], ps[(i + 1) % n]));
  if (n === 1) best = dist(p, ps[0]);
  return best;
}

export function inside(p: XY, poly: XY[]): boolean {
  let c = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i], [xj, yj] = poly[j];
    if (yi > p[1] !== yj > p[1] && p[0] < ((xj - xi) * (p[1] - yi)) / (yj - yi) + xi) c = !c;
  }
  return c;
}

export function polyArea(ps: XY[]): number {
  let a = 0;
  for (let i = 0; i < ps.length; i++) {
    const [x1, y1] = ps[i], [x2, y2] = ps[(i + 1) % ps.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

export function loopLength(ps: XY[], closed = true): number {
  let s = 0;
  for (let i = 0; i < ps.length - (closed ? 0 : 1); i++) s += dist(ps[i], ps[(i + 1) % ps.length]);
  return s;
}

export const translate = (ps: XY[], dx: number, dy: number): XY[] => ps.map(([x, y]) => [x + dx, y + dy]);

export function rotate(ps: XY[], deg: number, about: XY): XY[] {
  const a = (deg * Math.PI) / 180, c = Math.cos(a), s = Math.sin(a);
  return ps.map(([x, y]) => {
    const u = x - about[0], v = y - about[1];
    return [about[0] + u * c - v * s, about[1] + u * s + v * c];
  });
}

/** The brush: points near where you grabbed move with your finger, fading smoothly to nothing at `radius`.
 *  Always computed from the shape as it was when the finger went down, so it stays smooth however you drag. */
export function brush(orig: XY[], grab: XY, delta: XY, radius: number): XY[] {
  return orig.map(([x, y]) => {
    const d = Math.hypot(x - grab[0], y - grab[1]);
    if (d >= radius) return [x, y];
    const w = 0.5 * (1 + Math.cos((Math.PI * d) / radius));
    return [x + delta[0] * w, y + delta[1] * w];
  });
}

/** Shapes with this many points or fewer get a handle on every corner; more than that and they are curves: use the brush. */
export const MAX_HANDLES = 60;

// ------------------------------------------------------------------ what is selected, as points
export type Geom = { pts: XY[]; closed: boolean; min: number };

export function geomOf(doc: EditDoc, sel: Selection): Geom | null {
  if (!sel) return null;
  if (sel.type === 'boundary') return { pts: doc.boundary, closed: true, min: 3 };
  if (sel.type === 'track') {
    const t = doc.tracks.find((x) => x.key === sel.key);
    return t ? { pts: t.points, closed: true, min: 8 } : null;
  }
  const l = doc.landmarks.find((x) => x.key === sel.key);
  if (!l) return null;
  if (l.shape === 'polygon' && l.polygon) return { pts: l.polygon, closed: true, min: 3 };
  if (l.shape === 'line' && l.line) return { pts: l.line, closed: false, min: 2 };
  if (l.shape === 'points' && l.points) return { pts: l.points, closed: false, min: 1 };
  if (l.walked && l.polygon) return { pts: l.polygon, closed: true, min: 8 };      // walked, fitted on save
  return { pts: rectCorners(l), closed: true, min: 4 };
}

/** Replace the selected shape's points (rect landmarks are moved instead: their corners come from centre + size). */
export function withGeom(doc: EditDoc, sel: Selection, pts: XY[], walked = false): EditDoc {
  if (!sel) return doc;
  // a walk not saved yet stays a walk (the server smooths it), even if you nudge it first
  if (sel.type === 'boundary') return { ...doc, boundary: pts, boundaryChanged: true, boundaryWalked: walked || doc.boundaryWalked };
  if (sel.type === 'track') {
    return { ...doc, tracks: doc.tracks.map((t) => (t.key === sel.key
      ? { ...t, points: pts, changed: true, geomChanged: true, walked: walked || t.walked, kind: 'polyline' } : t)) };
  }
  return {
    ...doc,
    landmarks: doc.landmarks.map((l) => {
      if (l.key !== sel.key) return l;
      if (l.shape === 'polygon') return { ...l, polygon: pts, changed: true, walked: walked || l.walked };
      if (l.shape === 'line') return { ...l, line: pts, changed: true, walked: walked || l.walked };
      if (l.shape === 'points') return { ...l, points: pts, changed: true, walked: walked || l.walked };
      if (walked || (l.walked && l.polygon)) return { ...l, polygon: pts, changed: true, walked: true };   // walked rectangle: fitted on save
      const c = centroid(pts);                         // rect moved as a whole
      return { ...l, x: c[0], y: c[1], changed: true };
    }),
  };
}

export function updateLandmark(doc: EditDoc, key: string, patch: Partial<EditLandmark>): EditDoc {
  return { ...doc, landmarks: doc.landmarks.map((l) => (l.key === key ? { ...l, ...patch, changed: true } : l)) };
}

export function updateTrack(doc: EditDoc, key: string, patch: Partial<EditTrack>): EditDoc {
  return { ...doc, tracks: doc.tracks.map((t) => (t.key === key ? { ...t, ...patch, changed: true } : t)) };
}

export function removeSelected(doc: EditDoc, sel: Selection): EditDoc {
  if (!sel || sel.type === 'boundary') return doc;
  if (sel.type === 'track') return { ...doc, tracks: doc.tracks.filter((t) => t.key !== sel.key || t.main) };
  return { ...doc, landmarks: doc.landmarks.filter((l) => l.key !== sel.key) };
}

/** A rectangle becomes an outline with 4 corners you can drag one by one. */
export function rectToOutline(doc: EditDoc, key: string): EditDoc {
  const l = doc.landmarks.find((x) => x.key === key);
  if (!l || l.shape !== 'rect') return doc;
  return updateLandmark(doc, key, { shape: 'polygon', polygon: rectCorners(l), x: null, y: null });
}

/** Insert a corner in the middle of edge i -> i+1. */
export function insertVertex(pts: XY[], i: number, closed: boolean): XY[] {
  const j = closed ? (i + 1) % pts.length : i + 1;
  if (j >= pts.length) return pts;
  const mid: XY = [(pts[i][0] + pts[j][0]) / 2, (pts[i][1] + pts[j][1]) / 2];
  return [...pts.slice(0, i + 1), mid, ...pts.slice(i + 1)];
}

export function deleteVertex(pts: XY[], i: number, min: number): XY[] {
  return pts.length > min ? pts.filter((_, k) => k !== i) : pts;
}

// ------------------------------------------------------------------ new things
export function newLandmark(doc: EditDoc, kind: string, at: XY): EditLandmark {
  const k = doc.kinds[kind] ?? { label: kind, length_m: 20, width_m: 20, height_m: 0, shape: 'rect' as const };
  const base = {
    key: newKey('l_'), id: null, kind, name: k.label, angle_deg: 0, height_m: k.height_m || null, surface: null,
    fence_m: null, wall_m: null, roof_m: null, lanes: null, changed: true, walked: false, x: null, y: null,
  };
  if (k.shape === 'line') {
    return { ...base, shape: 'line', line: [[at[0] - 10, at[1]], [at[0] + 10, at[1]]], length_m: null, width_m: k.width_m || null };
  }
  if (k.shape === 'points') return { ...base, shape: 'points', points: [at], length_m: null, width_m: null };
  return { ...base, shape: 'rect', x: at[0], y: at[1], length_m: k.length_m || 20, width_m: k.width_m || 20 };
}

export function newTrack(doc: EditDoc, name: string, points: XY[], walked: boolean): EditTrack {
  return {
    key: newKey('t_'), id: null, name, kind: 'polyline', points, width_m: 2, lanes: 1, surface: 'dirt', main: false,
    changed: true, geomChanged: true, walked,
  };
}

/** A round loop to start a drawn track from. */
export function circle(at: XY, radius: number, n = 32): XY[] {
  return Array.from({ length: n }, (_, k) => [at[0] + radius * Math.cos((2 * Math.PI * k) / n), at[1] + radius * Math.sin((2 * Math.PI * k) / n)] as XY);
}

// ------------------------------------------------------------------ tapping the map
/** What is under the finger: small things first, so a gate on top of the boundary is still easy to pick. */
export function pick(doc: EditDoc, p: XY, tol: number): Selection {
  type Hit = { sel: Selection; score: number };
  const hits: Hit[] = [];
  for (const l of doc.landmarks) {
    const g = geomOf(doc, { type: 'landmark', key: l.key })!;
    if (l.shape === 'points') {
      const d = Math.min(...g.pts.map((q) => dist(p, q)));
      if (d <= tol * 1.2) hits.push({ sel: { type: 'landmark', key: l.key }, score: d });
    } else if (l.shape === 'line') {
      const d = distToPath(p, g.pts, false);
      if (d <= tol + (l.width_m ?? 0) / 2) hits.push({ sel: { type: 'landmark', key: l.key }, score: d + 1 });
    } else {
      const area = polyArea(g.pts);
      const edge = distToPath(p, g.pts, true);
      if (inside(p, g.pts)) hits.push({ sel: { type: 'landmark', key: l.key }, score: 1 + Math.sqrt(area) / 10 });   // smaller = easier to pick
      else if (edge <= tol) hits.push({ sel: { type: 'landmark', key: l.key }, score: edge + (area < 30 ? 0 : 3) });
    }
  }
  for (const t of doc.tracks) {
    const d = distToPath(p, t.points, true);
    if (d <= tol + (t.width_m ?? 2) / 2) hits.push({ sel: { type: 'track', key: t.key }, score: d + 2 });
  }
  const bd = distToPath(p, doc.boundary, true);
  if (bd <= tol) hits.push({ sel: { type: 'boundary' }, score: bd + 4 });
  hits.sort((a, b) => a.score - b.score);
  return hits[0]?.sel ?? null;
}

export function selectedName(doc: EditDoc, sel: Selection): string {
  if (!sel) return '';
  if (sel.type === 'boundary') return 'Ground boundary';
  if (sel.type === 'track') return doc.tracks.find((t) => t.key === sel.key)?.name ?? '';
  return doc.landmarks.find((l) => l.key === sel.key)?.name ?? '';
}

/** local metres -> GPS (inverse of projector), e.g. to open directions to a gate in Google Maps */
export function unprojector(origin: { lat: number; lng: number }, angleDeg: number) {
  const mLng = 111_320 * Math.cos((origin.lat * Math.PI) / 180);
  const a = (angleDeg * Math.PI) / 180, ca = Math.cos(a), sa = Math.sin(a);
  return (x: number, y: number): { lat: number; lng: number } => {
    const e = x * ca - y * sa, n = x * sa + y * ca;
    return { lat: origin.lat + n / 110_574, lng: origin.lng + e / mLng };
  };
}
