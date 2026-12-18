/** The ground as three.js objects: grass, boundary, tracks, start line, landmarks (used by the 3D page and tests). */
import * as THREE from 'three';

import { LANE_COUNT, LANE_WIDTH, TRACK_SURFACE_COLORS, bounds, trackEdges } from '../src/lib/geometry2d';
import type { GroundInfo } from '../src/lib/types';
import { LAYER, buildLandmark, flat } from './landmarks3d';
import { bandGeometry, loopLine, polygonGeometry, toWorld } from './sceneGeometry';

export type Tag = { id: string; name: string; x: number; y: number; visible: boolean; color: string; place?: boolean; me?: boolean; sub?: string };

/** Hide place names that would overlap a runner tag or a more important place name on screen. */
export function declutter(tags: Tag[]): Tag[] {
  const shown: Tag[] = [];
  const box = (t: Tag) => (t.place ? { w: 7 * t.name.length + 22, h: 22 } : { w: 7 * t.name.length + 34, h: 28 });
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
export function startLine(pts: [number, number][], inner: number, outer: number, stadium: boolean): THREE.Object3D {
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
export function disposeDeep(obj: THREE.Object3D) {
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
export function sceneBounds(ground: GroundInfo) {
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
export function buildGroundObjects(ground: GroundInfo, photo: boolean, onMap = false): THREE.Object3D[] {
  const out: THREE.Object3D[] = [];
  const b = sceneBounds(ground);
  const pad = ground.buffer_m + 20;

  if (!photo) {
    // (on the real map only the marked ground area is painted green, not a big square around it)
    // grass base slightly bigger than everything
    const grass = new THREE.Mesh(
      new THREE.PlaneGeometry(b.maxX - b.minX + 2 * pad, b.maxY - b.minY + 2 * pad),
      new THREE.MeshLambertMaterial({ color: '#3f8f3a' }),
    );
    grass.rotateX(-Math.PI / 2);
    grass.position.set((b.minX + b.maxX) / 2, -0.02, -(b.minY + b.maxY) / 2);
    if (!onMap) out.push(flat(grass, LAYER.grass));
    if (ground.boundary.length > 2) {
      const area = new THREE.Mesh(polygonGeometry(ground.boundary), new THREE.MeshLambertMaterial({ color: '#4aa043', transparent: onMap, opacity: onMap ? 0.5 : 1 }));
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
