/**
 * 3D models for ground landmarks, drawn to the official dimensions of each
 * sport (FIH hockey, FIFA football, FIBA basketball, ITF tennis, FIVB volleyball…).
 *
 * Coordinates: a landmark arrives in the ground's local frame (metres, same as
 * the tracks) with a centre (x, y) and the angle of its long side. Inside a
 * landmark we draw in (u, v): u along the length, v across. three.js: x = u, z = -v.
 */
import * as THREE from 'three';

import { TRACK_SURFACE_COLORS, ribbonGeometry } from './trackGeometry';
import type { LandmarkLocal } from './types';

type Seg = [number, number, number, number];
const LINE_Y = 0.03;

const SURFACE_COLORS: Record<string, string> = {
  synthetic: '#2f7d5b',
  artificial_turf: '#2f7d5b',
  grass: '#4f9a3f',
  clay: '#b5653b',
  cement: '#9aa3ad',
  concrete: '#9aa3ad',
  asphalt: '#6b7280',
  wood: '#c79a5b',
  mat: '#d98b3a',
  dirt: '#a07a52',
  sand: '#d8c69a',
};

export function surfaceColor(lm: LandmarkLocal, fallback: string): string {
  return (lm.surface && SURFACE_COLORS[lm.surface]) || fallback;
}

/**
 * Flat ground layers are a few centimetres apart, far less than the depth buffer can
 * separate from 400 m away (they would flicker). So they don't write depth and are drawn
 * in a fixed order instead: lower renderOrder first. 3D objects (goals, buildings) still
 * use depth normally and always appear on top.
 */
export const LAYER = { satellite: -12, grass: -11, boundary: -10, track: -9, base: -8, surface: -7, detail: -6, lines: -4 } as const;

export function flat<T extends THREE.Mesh | THREE.Line>(obj: T, layer: number): T {
  const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
  mats.forEach((m) => { m.depthWrite = false; });
  obj.renderOrder = layer;
  return obj;
}

function plane(w: number, h: number, color: string, layer: number = LAYER.surface, opacity = 1): THREE.Mesh {
  const m = new THREE.Mesh(
    new THREE.PlaneGeometry(w, h),
    new THREE.MeshLambertMaterial({ color, transparent: opacity < 1, opacity }),
  );
  m.rotation.x = -Math.PI / 2;
  m.position.y = 0.01;
  return flat(m, layer);
}

function lines(segs: Seg[], color = '#ffffff', opacity = 1): THREE.LineSegments {
  const pts: THREE.Vector3[] = [];
  for (const [u1, v1, u2, v2] of segs) pts.push(new THREE.Vector3(u1, LINE_Y, -v1), new THREE.Vector3(u2, LINE_Y, -v2));
  return flat(new THREE.LineSegments(
    new THREE.BufferGeometry().setFromPoints(pts),
    new THREE.LineBasicMaterial({ color, transparent: opacity < 1, opacity }),
  ), LAYER.lines);
}

function rect(hl: number, hw: number, cu = 0, cv = 0): Seg[] {
  return [
    [cu - hl, cv - hw, cu + hl, cv - hw], [cu + hl, cv - hw, cu + hl, cv + hw],
    [cu + hl, cv + hw, cu - hl, cv + hw], [cu - hl, cv + hw, cu - hl, cv - hw],
  ];
}

function arc(cu: number, cv: number, r: number, a0: number, a1: number, n = 32): Seg[] {
  const out: Seg[] = [];
  for (let i = 0; i < n; i++) {
    const t0 = a0 + ((a1 - a0) * i) / n, t1 = a0 + ((a1 - a0) * (i + 1)) / n;
    out.push([cu + r * Math.cos(t0), cv + r * Math.sin(t0), cu + r * Math.cos(t1), cv + r * Math.sin(t1)]);
  }
  return out;
}

function box(w: number, h: number, d: number, color: string, x: number, y: number, z: number): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), new THREE.MeshLambertMaterial({ color }));
  m.position.set(x, y, z);
  return m;
}

/** Goal frame (two posts + crossbar) standing on the line u = at, facing the field. */
function goal(at: number, width: number, height: number, depth: number, color = '#ffffff'): THREE.Group {
  const g = new THREE.Group();
  const t = 0.1;
  g.add(box(t, height, t, color, at, height / 2, -width / 2));
  g.add(box(t, height, t, color, at, height / 2, width / 2));
  g.add(box(t, t, width, color, at, height, 0));
  const net = new THREE.Mesh(
    new THREE.BoxGeometry(depth, height, width),
    new THREE.MeshBasicMaterial({ color: '#ffffff', transparent: true, opacity: 0.18 }),
  );
  net.position.set(at + Math.sign(at) * depth / 2, height / 2, 0);
  g.add(net);
  return g;
}

function net(lengthAcross: number, height: number, color = '#f7fafc'): THREE.Group {
  const g = new THREE.Group();
  g.add(box(0.08, height, 0.08, '#4a5568', 0, height / 2, -lengthAcross / 2 - 0.5));
  g.add(box(0.08, height, 0.08, '#4a5568', 0, height / 2, lengthAcross / 2 + 0.5));
  const n = new THREE.Mesh(
    new THREE.BoxGeometry(0.03, height * 0.4, lengthAcross + 1),
    new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.55 }),
  );
  n.position.set(0, height * 0.8, 0);
  g.add(n);
  return g;
}

type Opts = { photo: boolean };  // photo = satellite image underneath: skip painted surfaces

function hockey(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 91.4, W = lm.width_m ?? 55, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) {
    out.push(plane(L + 8, W + 6, '#1f5f8b', LAYER.base));            // run-off
    out.push(plane(L, W, surfaceColor(lm, '#2f7d5b'), LAYER.surface));
  }
  const segs: Seg[] = [...rect(hl, hw), [0, -hw, 0, hw], [-hl + 22.9, -hw, -hl + 22.9, hw], [hl - 22.9, -hw, hl - 22.9, hw]];
  for (const side of [-1, 1]) {
    // shooting circle: 14.63 m from the goal posts (posts 1.83 m from centre)
    const gx = side * hl;
    const a0 = side < 0 ? 0 : Math.PI / 2, a1 = side < 0 ? Math.PI / 2 : Math.PI;
    segs.push(...arc(gx, 1.83, 14.63, a0, a1, 16), ...arc(gx, -1.83, 14.63, -a1, -a0, 16));
    segs.push([gx - side * 14.63, -1.83, gx - side * 14.63, 1.83]);
    out.push(goal(gx, 3.66, 2.14, 1.2));
  }
  out.push(lines(segs, '#ffffff', o.photo ? 0.8 : 1));
  return out;
}

function football(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 100, W = lm.width_m ?? 64, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) {
    const stripes = 10;
    for (let i = 0; i < stripes; i++) {
      const p = plane(L / stripes, W, i % 2 ? '#4d9a3d' : '#58a847', LAYER.surface);
      p.position.x = -hl + (L / stripes) * (i + 0.5);
      out.push(p);
    }
  }
  const segs: Seg[] = [...rect(hl, hw), [0, -hw, 0, hw], ...arc(0, 0, 9.15, 0, Math.PI * 2, 40)];
  for (const s of [-1, 1]) {
    segs.push(...rect(16.5 / 2, 40.32 / 2, s * (hl - 8.25)), ...rect(5.5 / 2, 18.32 / 2, s * (hl - 2.75)));
    out.push(goal(s * hl, 7.32, 2.44, 1.5));
  }
  out.push(lines(segs, '#ffffff', o.photo ? 0.8 : 1));
  return out;
}

function cricket(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const r = (lm.length_m ?? 130) / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) {
    const field = new THREE.Mesh(new THREE.CircleGeometry(r, 64), new THREE.MeshLambertMaterial({ color: '#5aa845' }));
    field.rotation.x = -Math.PI / 2;
    field.position.y = 0.01;
    out.push(flat(field, LAYER.base));
    out.push(plane(20.12 + 2.44, 3.05, '#c9b07a', LAYER.detail));        // pitch strip
  }
  out.push(lines([...arc(0, 0, r, 0, Math.PI * 2, 96), ...arc(0, 0, 27.4, 0, Math.PI * 2, 48)], '#ffffff', o.photo ? 0.7 : 0.9));
  for (const s of [-1, 1]) out.push(box(0.23, 0.71, 0.23, '#f5e6c8', s * 10.06, 0.36, 0));   // stumps
  return out;
}

function basketball(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 28, W = lm.width_m ?? 15, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L + 4, W + 4, surfaceColor(lm, '#9aa3ad'), LAYER.surface));
  const segs: Seg[] = [...rect(hl, hw), [0, -hw, 0, hw], ...arc(0, 0, 1.8, 0, Math.PI * 2, 24)];
  for (const s of [-1, 1]) {
    const hoop = s * (hl - 1.575);
    segs.push(...rect(5.8 / 2, 4.9 / 2, s * (hl - 2.9)));
    segs.push(...arc(hoop, 0, 6.75, s < 0 ? -Math.PI / 2 + 0.15 : Math.PI / 2 + 0.15, s < 0 ? Math.PI / 2 - 0.15 : (3 * Math.PI) / 2 - 0.15, 24));
    out.push(box(0.15, 3.3, 0.15, '#2d3748', s * (hl + 0.6), 1.65, 0));           // pole
    out.push(box(0.05, 1.05, 1.8, '#f7fafc', s * (hl - 1.2), 3.4, 0));            // backboard
    out.push(box(0.45, 0.03, 0.45, '#E4572E', hoop, 3.05, 0));                    // ring
  }
  out.push(lines(segs, '#ffffff', o.photo ? 0.85 : 1));
  return out;
}

function volleyball(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 18, W = lm.width_m ?? 9, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L + 6, W + 6, surfaceColor(lm, '#c98a52'), LAYER.surface));
  out.push(lines([...rect(hl, hw), [0, -hw, 0, hw], [-3, -hw, -3, hw], [3, -hw, 3, hw]], '#ffffff', o.photo ? 0.85 : 1));
  out.push(net(W, 2.43));
  return out;
}

function tennis(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 23.77, W = lm.width_m ?? 10.97, hl = L / 2, hw = W / 2, sw = 8.23 / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) {
    out.push(plane(36.6, 18.3, '#3a6e8f', LAYER.base));
    out.push(plane(L, W, surfaceColor(lm, '#2f5d7c'), LAYER.surface));
  }
  out.push(lines([...rect(hl, hw), [-hl, -sw, hl, -sw], [-hl, sw, hl, sw], [-6.4, -sw, -6.4, sw], [6.4, -sw, 6.4, sw], [-6.4, 0, 6.4, 0]],
    '#ffffff', o.photo ? 0.85 : 1));
  out.push(net(W, 0.914 * 1.2));
  return out;
}

function kabaddi(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 13, W = lm.width_m ?? 10, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L + 2, W + 2, surfaceColor(lm, '#d98b3a'), LAYER.surface));
  out.push(lines([...rect(hl, hw), [0, -hw, 0, hw], [-3.75, -hw, -3.75, hw], [3.75, -hw, 3.75, hw]], '#ffffff', o.photo ? 0.85 : 1));
  return out;
}

function netball(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 30.5, W = lm.width_m ?? 15.25, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L + 4, W + 4, surfaceColor(lm, '#9aa3ad'), LAYER.surface));
  const segs: Seg[] = [...rect(hl, hw), [-L / 6, -hw, -L / 6, hw], [L / 6, -hw, L / 6, hw], ...arc(0, 0, 0.45, 0, Math.PI * 2, 12)];
  segs.push(...arc(-hl, 0, 4.9, -Math.PI / 2, Math.PI / 2, 20), ...arc(hl, 0, 4.9, Math.PI / 2, (3 * Math.PI) / 2, 20));
  out.push(lines(segs, '#ffffff', o.photo ? 0.85 : 1));
  for (const s of [-1, 1]) out.push(box(0.1, 3.05, 0.1, '#2d3748', s * hl, 1.52, 0));
  return out;
}

function pool(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 50, W = lm.width_m ?? 25;
  const out: THREE.Object3D[] = [];
  out.push(plane(L + 6, W + 6, '#d6d3c4', LAYER.base));                // deck
  const water = plane(L, W, '#3aa7d9', LAYER.surface, o.photo ? 0.75 : 0.95);
  out.push(water);
  const lanes = Math.max(2, Math.round(W / 2.5));
  const segs: Seg[] = [];
  for (let i = 1; i < lanes; i++) {
    const v = -W / 2 + (W * i) / lanes;
    segs.push([-L / 2, v, L / 2, v]);
  }
  out.push(lines(segs, '#f6e05e'));
  return out;
}

function extruded(poly: [number, number][], height: number, color: string, roof: string): THREE.Object3D[] {
  const shape = new THREE.Shape(poly.map(([x, y]) => new THREE.Vector2(x, y)));
  const geo = new THREE.ExtrudeGeometry(shape, { depth: height, bevelEnabled: false });
  geo.rotateX(-Math.PI / 2);   // extrude upwards; (x, y) -> (x, ?, -y)
  const walls = new THREE.Mesh(geo, [new THREE.MeshLambertMaterial({ color: roof }), new THREE.MeshLambertMaterial({ color })]);
  return [walls];
}

function building(lm: LandmarkLocal): THREE.Object3D[] {
  const h = lm.height_m || 6;
  if (lm.polygon && lm.polygon.length >= 3) return extruded(lm.polygon, h, '#c99a6e', '#8c6a4f');   // in ground frame already
  const L = lm.length_m ?? 30, W = lm.width_m ?? 15;
  return [box(L, h, W, '#c99a6e', 0, h / 2, 0), box(L + 0.6, 0.4, W + 0.6, '#8c6a4f', 0, h + 0.2, 0)];
}

function stand(lm: LandmarkLocal): THREE.Object3D[] {
  const L = lm.length_m ?? 40, W = lm.width_m ?? 8, H = lm.height_m || 4;
  const tiers = 4, out: THREE.Object3D[] = [];
  for (let i = 0; i < tiers; i++) {
    const d = W / tiers;
    out.push(box(L, (H * (i + 1)) / tiers, d, i % 2 ? '#a0aec0' : '#cbd5e0', 0, (H * (i + 1)) / tiers / 2, -(-W / 2 + d * (i + 0.5))));
  }
  return out;
}

function gate(lm: LandmarkLocal): THREE.Object3D[] {
  const L = lm.length_m ?? 4, H = lm.height_m || 3;
  return [box(0.5, H, 0.5, '#8c6a4f', -L / 2, H / 2, 0), box(0.5, H, 0.5, '#8c6a4f', L / 2, H / 2, 0),
    box(L + 0.5, 0.35, 0.35, '#FF5B2E', 0, H, 0)];
}

function area(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  if (lm.polygon && lm.polygon.length >= 3) {
    if (!o.photo) {
      const shape = new THREE.Shape(lm.polygon.map(([x, y]) => new THREE.Vector2(x, y)));
      const geo = new THREE.ShapeGeometry(shape);
      geo.rotateX(-Math.PI / 2);
      const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: surfaceColor(lm, '#8fbf6a') }));
      m.position.y = 0.006;
      // flat areas overlap (a turf inside a stadium): smaller ones are drawn later, i.e. on top
      out.push(flat(m, LAYER.base + 0.9 * (1 - Math.min(polygonArea(lm.polygon), 50000) / 50000)));
    }
    const ring = [...lm.polygon, lm.polygon[0]];
    if (lm.wall_m) out.push(...wallAlong(ring, lm.wall_m));
    if (lm.fence_m) out.push(...fenceAlong(ring, lm.fence_m));
    return out;
  }
  if (!o.photo) out.push(plane(lm.length_m ?? 20, lm.width_m ?? 20, surfaceColor(lm, '#8fbf6a'), LAYER.base));
  return out;
}

function polygonArea(poly: [number, number][]): number {
  let a = 0;
  for (let i = 0; i < poly.length; i++) {
    const [x1, y1] = poly[i], [x2, y2] = poly[(i + 1) % poly.length];
    a += x1 * y2 - x2 * y1;
  }
  return Math.abs(a / 2);
}

// ---------------------------------------------------------------- fences, walls, paths (ground coordinates)
/** Solid wall along a line (ground coordinates). */
function wallAlong(pts: [number, number][], height: number, thick = 0.25, color = '#d9cdb5'): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const mat = new THREE.MeshLambertMaterial({ color });
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.05) continue;
    const m = new THREE.Mesh(new THREE.BoxGeometry(len + thick, height, thick), mat);
    m.position.set((x1 + x2) / 2, height / 2, -(y1 + y2) / 2);
    m.rotation.y = Math.atan2(y2 - y1, x2 - x1);
    out.push(m);
  }
  return out;
}

/** See-through fence: posts every ~3 m (one instanced mesh) + a faint mesh panel per side. */
function fenceAlong(pts: [number, number][], height: number): THREE.Object3D[] {
  const posts: [number, number][] = [];
  const panelMat = new THREE.MeshBasicMaterial({ color: '#cbd5e0', transparent: true, opacity: 0.28, side: THREE.DoubleSide, depthWrite: false });
  const out: THREE.Object3D[] = [];
  for (let i = 0; i < pts.length - 1; i++) {
    const [x1, y1] = pts[i], [x2, y2] = pts[i + 1];
    const len = Math.hypot(x2 - x1, y2 - y1);
    if (len < 0.05) continue;
    const n = Math.max(1, Math.round(len / 3));
    for (let k = 0; k < n; k++) posts.push([x1 + ((x2 - x1) * k) / n, y1 + ((y2 - y1) * k) / n]);
    const panel = new THREE.Mesh(new THREE.PlaneGeometry(len, height), panelMat);
    panel.position.set((x1 + x2) / 2, height / 2, -(y1 + y2) / 2);
    panel.rotation.y = Math.atan2(y2 - y1, x2 - x1);
    out.push(panel);
  }
  posts.push(pts[pts.length - 1]);
  const inst = new THREE.InstancedMesh(new THREE.BoxGeometry(0.08, height, 0.08), new THREE.MeshLambertMaterial({ color: '#4a5568' }), posts.length);
  const m = new THREE.Matrix4();
  posts.forEach(([x, y], i) => { m.makeTranslation(x, height / 2, -y); inst.setMatrixAt(i, m); });
  out.push(inst);
  return out;
}

function lineKind(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const pts = lm.line ?? [];
  if (pts.length < 2) return [];
  if (lm.kind === 'wall') return wallAlong(pts, lm.height_m || 2, Math.max(0.15, lm.width_m ?? 0.25));
  if (lm.kind === 'fence') return fenceAlong(pts, lm.height_m || 2);
  if (o.photo && lm.kind === 'road') return [];
  const color = lm.kind === 'road' ? '#5a5f66' : surfaceColor(lm, '#d9d2c3');
  const m = new THREE.Mesh(ribbonGeometry(pts, lm.width_m ?? 2), new THREE.MeshLambertMaterial({
    color, side: THREE.DoubleSide, transparent: o.photo, opacity: o.photo ? 0.55 : 1,
  }));
  m.position.y = 0.008;
  return [flat(m, LAYER.base)];
}

// ---------------------------------------------------------------- new sports / objects (built around 0, 0)
/** Raised boxing ring: platform, 4 corner posts, 3 ropes per side, optional roof. */
function boxing(lm: LandmarkLocal): THREE.Object3D[] {
  const L = lm.length_m ?? 6.1, W = lm.width_m ?? 6.1, H = lm.height_m || 1, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  out.push(box(L, H, W, '#2b5ea7', 0, H / 2, 0));                       // platform with canvas
  out.push(box(L - 0.4, 0.02, W - 0.4, '#e2e8f0', 0, H + 0.01, 0));     // canvas top
  const corners: [number, number][] = [[-hl + 0.2, -hw + 0.2], [hl - 0.2, -hw + 0.2], [hl - 0.2, hw - 0.2], [-hl + 0.2, hw - 0.2]];
  corners.forEach(([u, v], i) => out.push(box(0.15, 1.5, 0.15, i % 2 ? '#c53030' : '#2b6cb0', u, H + 0.75, -v)));
  for (const h of [0.45, 0.85, 1.25]) {
    for (let i = 0; i < 4; i++) {
      const [u1, v1] = corners[i], [u2, v2] = corners[(i + 1) % 4];
      const len = Math.hypot(u2 - u1, v2 - v1);
      const rope = box(len, 0.04, 0.04, '#f7fafc', (u1 + u2) / 2, H + h, -(v1 + v2) / 2);
      rope.rotation.y = Math.atan2(v2 - v1, u2 - u1);
      out.push(rope);
    }
  }
  if (lm.roof_m) {
    const R = lm.roof_m;
    for (const [u, v] of [[-hl - 0.6, -hw - 0.6], [hl + 0.6, -hw - 0.6], [hl + 0.6, hw + 0.6], [-hl - 0.6, hw + 0.6]]) {
      out.push(box(0.2, R, 0.2, '#718096', u, R / 2, -v));
    }
    out.push(box(L + 2, 0.15, W + 2, '#8c6a4f', 0, R, 0));
  }
  return out;
}

/** Rope climbing frame: two tall posts, a top beam and hanging ropes. */
function climbing(lm: LandmarkLocal): THREE.Object3D[] {
  const L = lm.length_m ?? 6, H = lm.height_m || 6, hl = L / 2;
  const out: THREE.Object3D[] = [box(0.25, H, 0.25, '#4a5568', -hl, H / 2, 0), box(0.25, H, 0.25, '#4a5568', hl, H / 2, 0),
    box(L + 0.25, 0.25, 0.25, '#4a5568', 0, H, 0)];
  const ropes = Math.max(2, Math.round(L / 1.5));
  for (let i = 0; i < ropes; i++) {
    const u = -hl + (L * (i + 0.5)) / ropes;
    out.push(box(0.05, H - 0.6, 0.05, '#c9a26b', u, (H - 0.6) / 2 + 0.6, 0));
  }
  return out;
}

function court(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 28, W = lm.width_m ?? 15, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L, W, surfaceColor(lm, '#9aa3ad'), LAYER.surface));
  out.push(lines([...rect(hl, hw), [0, -hw, 0, hw]], '#ffffff', o.photo ? 0.8 : 1));
  return out;
}

function pitch(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 20.12, W = lm.width_m ?? 3.05, hl = L / 2, hw = W / 2;
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L, W, surfaceColor(lm, '#c9a26b'), LAYER.detail));
  out.push(lines([[-hl + 1.22, -hw, -hl + 1.22, hw], [hl - 1.22, -hw, hl - 1.22, hw]], '#ffffff', 0.9));
  for (const s of [-1, 1]) out.push(box(0.23, 0.71, 0.05, '#f6e05e', s * hl, 0.36, 0));   // stumps
  return out;
}

function sprint(lm: LandmarkLocal, o: Opts): THREE.Object3D[] {
  const L = lm.length_m ?? 100, W = lm.width_m ?? 7.32, hl = L / 2, hw = W / 2;
  const lanes = lm.lanes ?? Math.max(1, Math.round(W / 1.22));
  const out: THREE.Object3D[] = [];
  if (!o.photo) out.push(plane(L, W, surfaceColor(lm, TRACK_SURFACE_COLORS.synthetic), LAYER.surface));
  const segs: Seg[] = [[-hl, -hw, -hl, hw], [hl, -hw, hl, hw]];
  for (let i = 0; i <= lanes; i++) {
    const v = -hw + (W * i) / lanes;
    segs.push([-hl, v, hl, v]);
  }
  out.push(lines(segs, '#ffffff', o.photo ? 0.8 : 1));
  return out;
}

function light(lm: LandmarkLocal): THREE.Object3D[] {
  const H = lm.height_m || 12;
  return [box(0.3, H, 0.3, '#718096', 0, H / 2, 0), box(1.6, 0.6, 0.5, '#f6e05e', 0, H, 0)];
}

/** Trees as two instanced meshes (trunks + crowns): hundreds of trees stay cheap. */
function trees(lm: LandmarkLocal): THREE.Object3D[] {
  const pts = lm.points ?? [];
  if (!pts.length) return [];
  const trunk = new THREE.InstancedMesh(new THREE.CylinderGeometry(0.2, 0.3, 3, 6), new THREE.MeshLambertMaterial({ color: '#6b4f2a' }), pts.length);
  const crown = new THREE.InstancedMesh(new THREE.SphereGeometry(2.6, 8, 6), new THREE.MeshLambertMaterial({ color: '#2f6b2f' }), pts.length);
  const m = new THREE.Matrix4();
  pts.forEach(([x, y], i) => {
    const s = 0.8 + ((i * 37) % 10) / 20;   // a little variety
    m.makeScale(s, s, s).setPosition(x, 1.5 * s, -y);
    trunk.setMatrixAt(i, m);
    m.makeScale(s, s * 1.1, s).setPosition(x, 4.2 * s, -y);
    crown.setMatrixAt(i, m);
  });
  return [trunk, crown];
}

const BUILDERS: Record<string, (lm: LandmarkLocal, o: Opts) => THREE.Object3D[]> = {
  hockey, football, cricket, basketball, volleyball, tennis, kabaddi, netball,
  swimming_pool: pool, building: (lm) => building(lm), stand: (lm) => stand(lm), gate: (lm) => gate(lm),
  area, trees: (lm) => trees(lm),
  boxing: (lm) => boxing(lm), climbing: (lm) => climbing(lm), court, pitch, sprint, light: (lm) => light(lm),
  footpath: lineKind, road: lineKind, wall: lineKind, fence: lineKind,
};

const LINE_KINDS = new Set(['footpath', 'road', 'wall', 'fence']);

/** Ready-to-add object for one landmark, placed and rotated in the ground frame. */
export function buildLandmark(lm: LandmarkLocal, opts: Opts): THREE.Object3D {
  const parts = (BUILDERS[lm.kind] ?? area)(lm, opts);
  // polygons and tree points are already in ground coordinates; everything else is built around (0, 0)
  const absolute = lm.kind === 'trees' || LINE_KINDS.has(lm.kind) ||
    ((lm.kind === 'building' || lm.kind === 'area') && !!lm.polygon?.length);
  const g = new THREE.Group();
  parts.forEach((p) => g.add(p));
  if (!absolute) {
    g.position.set(lm.x, 0, -lm.y);
    g.rotation.y = (lm.angle_deg * Math.PI) / 180;
  }
  return g;
}

/** Point above a landmark for its name tag. */
export function labelPoint(lm: LandmarkLocal): THREE.Vector3 {
  const h = lm.kind === 'building' || lm.kind === 'stand' ? (lm.height_m || 6) + 2
    : lm.kind === 'climbing' || lm.kind === 'light' ? (lm.height_m || 6) + 2
    : lm.kind === 'boxing' ? (lm.roof_m ?? (lm.height_m || 1) + 1.5) + 1.5
    : lm.wall_m || lm.fence_m ? Math.max(lm.wall_m ?? 0, lm.fence_m ?? 0) + 2 : 4;
  return new THREE.Vector3(lm.x, h, -lm.y);
}
