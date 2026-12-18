/**
 * A small low-poly running person for the 3D ground. Legs and arms swing with the runner's real step rate
 * (cadence from the phone's step counter), or a rate worked out from their speed. Standing still = standing pose.
 *
 * Built feet-on-the-ground (y = 0), facing +z; turn it with group.rotation.y.
 */
import * as THREE from 'three';

const SKIN = 0xc98e66;
const SHORTS = 0x1c2c4a;
const SHOE = 0xf2f2f2;

export type Kind = 'run' | 'walk' | 'cycle';

export type Figure = {
  root: THREE.Group;
  pelvis: THREE.Group;
  torso: THREE.Group;
  hipL: THREE.Group; hipR: THREE.Group; kneeL: THREE.Group; kneeR: THREE.Group;
  shL: THREE.Group; shR: THREE.Group; elL: THREE.Group; elR: THREE.Group;
  kind: Kind;
  wheels: THREE.Mesh[];
  phase: number;
  speed: number;        // smoothed, m/s
  heading: number;      // radians, three.js y rotation (0 = facing +z)
  hasHeading: boolean;
};

const geo = {
  torso: new THREE.CapsuleGeometry(0.17, 0.32, 4, 10),
  head: new THREE.SphereGeometry(0.12, 14, 12),
  upperArm: new THREE.CapsuleGeometry(0.05, 0.2, 3, 8),
  foreArm: new THREE.CapsuleGeometry(0.045, 0.2, 3, 8),
  thigh: new THREE.CapsuleGeometry(0.075, 0.3, 3, 8),
  shin: new THREE.CapsuleGeometry(0.06, 0.32, 3, 8),
  shoe: new THREE.BoxGeometry(0.11, 0.07, 0.24),
  ring: new THREE.RingGeometry(0.42, 0.56, 28),
};

function limb(geometry: THREE.BufferGeometry, mat: THREE.Material, length: number): THREE.Mesh {
  const m = new THREE.Mesh(geometry, mat);
  m.position.y = -length / 2;          // hangs down from its joint
  return m;
}

export function buildFigure(shirt: THREE.ColorRepresentation, me: boolean, kind: Kind = 'run'): Figure {
  const shirtMat = new THREE.MeshStandardMaterial({ color: shirt, roughness: 0.55 });
  const skinMat = new THREE.MeshStandardMaterial({ color: SKIN, roughness: 0.7 });
  const shortsMat = new THREE.MeshStandardMaterial({ color: SHORTS, roughness: 0.8 });
  const shoeMat = new THREE.MeshStandardMaterial({ color: SHOE, roughness: 0.6 });

  const root = new THREE.Group();
  const pelvis = new THREE.Group();
  pelvis.position.y = 0.95;
  root.add(pelvis);

  const torso = new THREE.Group();
  pelvis.add(torso);
  const body = new THREE.Mesh(geo.torso, shirtMat);
  body.position.y = 0.3;
  body.scale.set(1.05, 1, 0.72);
  torso.add(body);
  const head = new THREE.Mesh(geo.head, skinMat);
  head.position.y = 0.72;
  torso.add(head);

  const arm = (side: 1 | -1) => {
    const sh = new THREE.Group();
    sh.position.set(0.22 * side, 0.52, 0);
    torso.add(sh);
    sh.add(limb(geo.upperArm, shirtMat, 0.3));
    const el = new THREE.Group();
    el.position.y = -0.29;
    sh.add(el);
    el.add(limb(geo.foreArm, skinMat, 0.28));
    return { sh, el };
  };
  const leg = (side: 1 | -1) => {
    const hip = new THREE.Group();
    hip.position.set(0.1 * side, 0, 0);
    pelvis.add(hip);
    hip.add(limb(geo.thigh, shortsMat, 0.44));
    const knee = new THREE.Group();
    knee.position.y = -0.45;
    hip.add(knee);
    knee.add(limb(geo.shin, skinMat, 0.44));
    const shoe = new THREE.Mesh(geo.shoe, shoeMat);
    shoe.position.set(0, -0.47, 0.05);
    knee.add(shoe);
    return { hip, knee };
  };
  const L = arm(-1), R = arm(1), LL = leg(-1), RL = leg(1);

  const wheels: THREE.Mesh[] = [];
  if (kind === 'cycle') {                       // a bicycle under the rider, who sits on the saddle and pedals
    const bike = new THREE.Group();
    const frameMat = new THREE.MeshStandardMaterial({ color: 0x2b3a55, roughness: 0.5, metalness: 0.3 });
    const tyreMat = new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.9 });
    const bar = (a: [number, number, number], b: [number, number, number], r = 0.018) => {
      const va = new THREE.Vector3(...a), vb = new THREE.Vector3(...b);
      const m = new THREE.Mesh(new THREE.CylinderGeometry(r, r, va.distanceTo(vb), 6), frameMat);
      m.position.copy(va).add(vb).multiplyScalar(0.5);
      m.quaternion.setFromUnitVectors(new THREE.Vector3(0, 1, 0), vb.clone().sub(va).normalize());
      bike.add(m);
    };
    for (const z of [0.55, -0.55]) {
      const wheel = new THREE.Mesh(new THREE.TorusGeometry(0.34, 0.03, 8, 24), tyreMat);
      wheel.rotation.y = Math.PI / 2;
      wheel.position.set(0, 0.34, z);
      const spoke = new THREE.Mesh(new THREE.BoxGeometry(0.01, 0.66, 0.012), frameMat);
      wheel.add(spoke);
      const spoke2 = spoke.clone(); spoke2.rotation.z = Math.PI / 2;
      wheel.add(spoke2);
      bike.add(wheel);
      wheels.push(wheel);
    }
    bar([0, 0.34, -0.55], [0, 0.62, -0.1]);       // seat stay
    bar([0, 0.62, -0.1], [0, 0.8, -0.18]);        // seat post
    bar([0, 0.62, -0.1], [0, 0.82, 0.4]);         // top tube
    bar([0, 0.82, 0.4], [0, 0.34, 0.55]);         // fork
    bar([0, 0.34, -0.55], [0, 0.3, -0.05]);       // chain stay
    bar([0, 0.3, -0.05], [0, 0.62, -0.1]);
    bar([-0.2, 0.9, 0.4], [0.2, 0.9, 0.4]);       // handlebar
    root.add(bike);
    pelvis.position.set(0, 0.92, -0.18);
  }

  if (me) {                                     // a ring on the ground under "you"
    const ring = new THREE.Mesh(geo.ring, new THREE.MeshBasicMaterial({ color: 0xff5b2e, transparent: true, opacity: 0.9, side: THREE.DoubleSide }));
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    root.add(ring);
  }
  return {
    root, pelvis, torso, hipL: LL.hip, hipR: RL.hip, kneeL: LL.knee, kneeR: RL.knee, shL: L.sh, shR: R.sh, elL: L.el, elR: R.el,
    kind, wheels, phase: Math.random() * Math.PI * 2, speed: 0, heading: 0, hasHeading: false,
  };
}

/** Steps per minute: the real one from the step counter if we have it, else typical for this speed. */
export function stepRate(speed: number, cadence?: number | null): number {
  if (cadence && cadence > 40) return Math.min(230, cadence);
  if (speed < 0.3) return 0;
  return Math.min(200, Math.max(100, 95 + 16 * speed));
}

/** Move the arms and legs for this frame. */
export function animateFigure(f: Figure, dt: number, speed: number, cadence?: number | null) {
  f.speed += (speed - f.speed) * Math.min(1, dt * 3);
  const v = f.speed;
  if (f.kind === 'cycle') {                                    // pedal: about one turn per 2 m/s, wheels turn with the speed
    const rev = cadence && cadence > 20 ? cadence / 60 : Math.min(2, v / 2.2);
    f.phase = (f.phase + dt * 2 * Math.PI * rev) % (Math.PI * 2);
    const p = f.phase, on = Math.min(1, v / 0.5);
    f.hipL.rotation.x = -1.05 + 0.5 * on * Math.sin(p);
    f.hipR.rotation.x = -1.05 + 0.5 * on * Math.sin(p + Math.PI);
    f.kneeL.rotation.x = 1.25 - 0.55 * on * Math.sin(p);
    f.kneeR.rotation.x = 1.25 - 0.55 * on * Math.sin(p + Math.PI);
    f.shL.rotation.x = f.shR.rotation.x = -1.15;
    f.elL.rotation.x = f.elR.rotation.x = -0.25;
    f.torso.rotation.x = 0.55;
    for (const w of f.wheels) w.rotation.x -= (v * dt) / 0.34;
    return;
  }
  const spm = stepRate(v, cadence);
  f.phase = (f.phase + dt * 2 * Math.PI * (spm / 120)) % (Math.PI * 2);     // one cycle = two steps
  const move = Math.min(1, v / 0.6);            // 0 standing ... 1 moving
  const run = Math.min(1, Math.max(0, (v - 1.6) / 1.6));   // walking ... running
  const p = f.phase;

  const swing = move * (0.42 + 0.38 * run);
  f.hipL.rotation.x = swing * Math.sin(p);
  f.hipR.rotation.x = swing * Math.sin(p + Math.PI);
  const kneeAmp = move * (0.25 + 1.05 * run);
  f.kneeL.rotation.x = kneeAmp * Math.max(0, Math.sin(p - 1.2)) + move * 0.08;
  f.kneeR.rotation.x = kneeAmp * Math.max(0, Math.sin(p + Math.PI - 1.2)) + move * 0.08;

  const armSwing = move * (0.32 + 0.45 * run);
  f.shL.rotation.x = -armSwing * Math.sin(p);
  f.shR.rotation.x = -armSwing * Math.sin(p + Math.PI);
  const elbow = -(0.15 + 1.25 * run * move);
  f.elL.rotation.x = elbow;
  f.elR.rotation.x = elbow;

  f.torso.rotation.x = 0.04 + 0.16 * run * move;                      // lean forward when running
  f.pelvis.position.y = 0.95 + move * (0.015 + 0.045 * run) * Math.abs(Math.cos(p)) - 0.03 * run * move;
  if (!move) {                                                         // standing: breathe a little
    f.torso.rotation.x = 0.02 * Math.sin(performance.now() / 900);
  }
}
