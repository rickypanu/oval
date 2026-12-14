/** three.js geometry built from the same track polylines the backend uses (three.js frame: x = x, z = -y, y up). */
import * as THREE from 'three';

import { offsetLoop, ribbonEdges } from '../src/lib/geometry2d';

type P = [number, number];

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

/** Local backend metres -> three.js world position. */
export function toWorld(x: number, y: number, height = 0): THREE.Vector3 {
  return new THREE.Vector3(x, height, -y);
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
