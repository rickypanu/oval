/**
 * Builds the 3D ground from the SAME track polylines the backend uses, so a
 * runner's position from the server always lands exactly on the drawn track.
 *
 * Backend frame: x along the 400 m track's long axis, y across (metres).
 * three.js frame: x = x, z = -y, y is up.
 */
import * as THREE from 'three';

export const LANE_WIDTH = 1.22;
export const LANE_COUNT = 8;

type P = [number, number];

function isCcw(pts: P[]): boolean {
  let a = 0;
  for (let i = 0; i < pts.length; i++) {
    const [x1, y1] = pts[i];
    const [x2, y2] = pts[(i + 1) % pts.length];
    a += x1 * y2 - x2 * y1;
  }
  return a > 0;
}

/** Push every point of a closed polyline outward (+) or inward (-) by `d` metres. */
export function offsetLoop(pts: P[], d: number): P[] {
  const ccw = isCcw(pts);
  const n = pts.length;
  return pts.map((p, i) => {
    const prev = pts[(i - 1 + n) % n];
    const next = pts[(i + 1) % n];
    let tx = next[0] - prev[0];
    let ty = next[1] - prev[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len;
    ty /= len;
    const nx = ccw ? ty : -ty;
    const ny = ccw ? -tx : tx;
    return [p[0] + nx * d, p[1] + ny * d];
  });
}

/** Flat ring (band) between two offsets of a loop, lying on the ground. */
export function bandGeometry(pts: P[], inner: number, outer: number): THREE.BufferGeometry {
  const outerPts = offsetLoop(pts, outer);
  const innerPts = offsetLoop(pts, inner);
  const shape = new THREE.Shape(outerPts.map(([x, y]) => new THREE.Vector2(x, y)));
  shape.holes.push(new THREE.Path(innerPts.map(([x, y]) => new THREE.Vector2(x, y))));
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2); // (x, y, 0) -> (x, 0, -y)
  return geo;
}

export function polygonGeometry(pts: P[]): THREE.BufferGeometry {
  const shape = new THREE.Shape(pts.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ShapeGeometry(shape, 1);
  geo.rotateX(-Math.PI / 2);
  return geo;
}

export function loopLine(pts: P[], offset: number, color: string, height = 0.03): THREE.LineLoop {
  const off = offsetLoop(pts, offset);
  const geo = new THREE.BufferGeometry().setFromPoints(off.map(([x, y]) => new THREE.Vector3(x, height, -y)));
  return new THREE.LineLoop(geo, new THREE.LineBasicMaterial({ color }));
}

export function bounds(pts: P[]): { minX: number; maxX: number; minY: number; maxY: number } {
  let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
  for (const [x, y] of pts) {
    minX = Math.min(minX, x);
    maxX = Math.max(maxX, x);
    minY = Math.min(minY, y);
    maxY = Math.max(maxY, y);
  }
  return { minX, maxX, minY, maxY };
}

/** Local backend metres -> three.js world position. */
export function toWorld(x: number, y: number, height = 0): THREE.Vector3 {
  return new THREE.Vector3(x, height, -y);
}


/** Offsets (from the track's line) of the inner and outer edge of its running surface. */
export function trackEdges(t: { kind: string; lanes?: number; width_m?: number }): [number, number] {
  const lanes = t.lanes ?? (t.kind === 'stadium' ? LANE_COUNT : 1);
  if (lanes > 1) return [-0.3, lanes * LANE_WIDTH - 0.3];      // athletics: line = lane 1 measurement line
  const w = t.width_m ?? 2;
  return [-w / 2, w / 2];                                       // a path: line = its middle
}

export const TRACK_SURFACE_COLORS: Record<string, string> = {
  grass: '#7fae55', synthetic: '#c0492b', cinder: '#9c5a3c', dirt: '#a07a52',
};

/** Left/right edges of an open line (a footpath or road) of the given width. */
export function ribbonEdges(pts: P[], width: number): { left: P[]; right: P[] } {
  const left: P[] = [], right: P[] = [];
  const n = pts.length;
  for (let i = 0; i < n; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[Math.min(n - 1, i + 1)];
    let tx = b[0] - a[0], ty = b[1] - a[1];
    const len = Math.hypot(tx, ty) || 1;
    tx /= len; ty /= len;
    left.push([pts[i][0] - ty * width / 2, pts[i][1] + tx * width / 2]);
    right.push([pts[i][0] + ty * width / 2, pts[i][1] - tx * width / 2]);
  }
  return { left, right };
}

/** Flat strip along an open line (footpath, road), lying on the ground. */
export function ribbonGeometry(pts: P[], width: number): THREE.BufferGeometry {
  const { left, right } = ribbonEdges(pts, width);
  const pos: number[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const quad = [left[i], right[i], right[i + 1], left[i], right[i + 1], left[i + 1]];
    for (const [x, y] of quad) pos.push(x, 0, -y);
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.computeVertexNormals();
  return geo;
}
