/**
 * Ovalo's 3D ground, running inside a WebView (Chrome's WebGL).
 *
 * Why a WebView: if the phone's graphics driver crashes, only this page's renderer process dies. The app
 * itself stays open and switches to the 2D map, instead of Android closing Ovalo.
 *
 * The app talks to this page with window.__ovalo(message); the page answers with ReactNativeWebView.postMessage:
 *   app -> page: init | ground | runners | camera | labels | view | pause | reset
 *   page -> app: hello | step | ready | error | tags-count
 */
import * as THREE from 'three';

import { colorFor } from '../src/lib/colors';
import { labelOrder } from '../src/lib/footprint';
import type { GroundInfo, LandmarkLocal, LiveRunner } from '../src/lib/types';
import { LAYER, flat, labelPoint } from './landmarks3d';
import { type Figure, animateFigure, buildFigure } from './runnerFigure';
import { type Tag, buildGroundObjects, declutter, disposeDeep, sceneBounds } from './scene';

type Mode = 'orbit' | 'top' | 'follow' | 'nav';
/** what the app sends for each runner (speed and step rate are optional extras) */
type Runner = LiveRunner & { speed_ms?: number | null; cadence_spm?: number | null };
type Sat = { url: string; x: number; y: number; width_m: number; height_m: number; angle_deg: number } | null;
type Msg =
  | { type: 'init'; ground: GroundInfo; runners: Runner[]; meId?: string; labels: boolean; satellite: Sat; photo: boolean }
  | { type: 'ground'; ground: GroundInfo }
  | { type: 'runners'; runners: Runner[] }
  | { type: 'camera'; mode: Mode; followId?: string | null }
  | { type: 'labels'; on: boolean }
  | { type: 'view'; photo: boolean }
  | { type: 'pause'; paused: boolean }
  | { type: 'reset' }
  | { type: 'zoom'; factor: number }
  | { type: 'focus'; x: number; y: number; size: number }
  | { type: 'north' };

const RUNNER_HEIGHT = 1.75;
const post = (m: unknown) => {
  try {
    (window as any).ReactNativeWebView?.postMessage(JSON.stringify(m));
  } catch {
    /* not inside the app (browser preview) */
  }
};
let step = 'start';
const at = (s: string) => { step = s; post({ type: 'step', step: s }); };

window.addEventListener('error', (e) => post({ type: 'error', reason: 'script', message: String(e.message ?? e), step }));
window.addEventListener('unhandledrejection', (e: PromiseRejectionEvent) => post({ type: 'error', reason: 'script', message: String(e.reason), step }));

// ------------------------------------------------------------------ renderer
const canvas = document.getElementById('c') as HTMLCanvasElement;
const tagLayer = document.getElementById('tags') as HTMLDivElement;
let renderer: THREE.WebGLRenderer;
at('webgl');
try {
  renderer = new THREE.WebGLRenderer({ canvas, antialias: true, alpha: true, powerPreference: 'default', failIfMajorPerformanceCaveat: false });
} catch (e) {
  post({ type: 'error', reason: 'no-webgl', message: String((e as Error)?.message ?? e), step });
  throw e;
}
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
renderer.setClearColor(0x000000, 0);
const glInfo = (() => {
  try {
    const gl = renderer.getContext();
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    return ext ? `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)} / ${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}` : String(gl.getParameter(gl.RENDERER));
  } catch {
    return 'unknown';
  }
})();

const scene = new THREE.Scene();
scene.fog = new THREE.Fog(0xd3e9f4, 500, 2400);           // the far plain fades into the sky
// a wide plain all around the ground, so there's no hard edge at the horizon
const plain = new THREE.Mesh(new THREE.CircleGeometry(5000, 48), new THREE.MeshLambertMaterial({ color: '#3f8f3a' }));
plain.rotateX(-Math.PI / 2);
plain.position.y = -0.05;
scene.add(flat(plain, LAYER.satellite - 1));
scene.add(new THREE.HemisphereLight(0xffffff, 0x4b7a3a, 0.9));
const sun = new THREE.DirectionalLight(0xffffff, 1.15);
sun.position.set(60, 120, 40);
scene.add(sun);
const camera = new THREE.PerspectiveCamera(50, 1, 1, 4000);

let lost = 0;
canvas.addEventListener('webglcontextlost', (e) => {
  e.preventDefault();
  lost += 1;
  post({ type: 'step', step: `context-lost-${lost}` });
  if (lost >= 3) post({ type: 'error', reason: 'context-lost', message: 'The phone took the 3D graphics away 3 times', step });
});
canvas.addEventListener('webglcontextrestored', () => { built = null; rebuild(); });

// ------------------------------------------------------------------ state
let ground: GroundInfo | null = null;
let runners: Runner[] = [];
let meId: string | undefined;
let mode: Mode = 'orbit';
let followId: string | null = null;
let showLabels = true;
let satellite: Sat = null;
let photo = false;
let paused = false;
let places: LandmarkLocal[] = [];
const orbit = { azimuth: 0.6, elevation: 0.55, distance: 150, target: new THREE.Vector3() };

// ------------------------------------------------------------------ ground objects
let built: THREE.Object3D[] | null = null;
let satMesh: THREE.Mesh | null = null;

/** Frame the whole ground for this screen: on a tall phone screen, look along the ground's long side. */
function frame() {
  if (!ground) return;
  const b = sceneBounds(ground);
  const ex = b.maxX - b.minX, ey = b.maxY - b.minY;
  const aspect = Math.max(window.innerWidth, 1) / Math.max(window.innerHeight, 1);
  const portrait = aspect < 1;
  orbit.target.set((b.minX + b.maxX) / 2, 0, -(b.minY + b.maxY) / 2);
  orbit.azimuth = portrait ? Math.PI / 2 - 0.3 : 0.6;
  orbit.elevation = portrait ? 0.75 : 0.55;
  const vt = Math.tan(((camera.fov / 2) * Math.PI) / 180), ht = vt * aspect;
  const across = portrait ? ey : Math.max(ex, ey);        // what has to fit across the screen's width
  const deep = portrait ? ex : Math.min(ex, ey);           // what runs away from the camera
  orbit.distance = Math.min(650, Math.max(across / 2 / ht, (deep * Math.sin(orbit.elevation)) / 2 / vt) * 1.15);
}

function rebuild() {
  if (!ground) return;
  at('build');
  built?.forEach((o) => { scene.remove(o); disposeDeep(o); });
  const usePhoto = photo && !!satellite && !!satMesh;
  built = buildGroundObjects(ground, usePhoto);
  built.forEach((o) => scene.add(o));
  places = labelOrder(ground.landmarks ?? []);
}

function loadSatellite() {
  if (satMesh) { scene.remove(satMesh); disposeDeep(satMesh); satMesh = null; }
  if (!satellite || !photo) { rebuild(); return; }
  const sat = satellite;
  new THREE.TextureLoader().load(sat.url, (tex) => {
    tex.colorSpace = THREE.SRGBColorSpace;
    const m = new THREE.Mesh(new THREE.PlaneGeometry(sat.width_m, sat.height_m), new THREE.MeshBasicMaterial({ map: tex }));
    m.geometry.rotateX(-Math.PI / 2);
    m.rotation.y = (-sat.angle_deg * Math.PI) / 180;
    m.position.set(sat.x, -0.03, -sat.y);
    satMesh = flat(m, LAYER.satellite);
    scene.add(satMesh);
    rebuild();
  }, undefined, () => {
    post({ type: 'step', step: 'satellite-failed' });
    photo = false;
    rebuild();
  });
}

// ------------------------------------------------------------------ runners (animated people)
const avatars = new Map<string, Figure>();

/** metres per second: what the app measured, or from the pace */
const speedOf = (r: Runner) => r.speed_ms ?? (r.pace_s_per_km && r.pace_s_per_km > 0 ? 1000 / r.pace_s_per_km : 0);

function syncRunners() {
  const ids = new Set(runners.map((r) => r.id));
  for (const [id, f] of avatars) {
    if (!ids.has(id)) { scene.remove(f.root); disposeDeep(f.root); avatars.delete(id); }
  }
  for (const r of runners) {
    if (avatars.has(r.id)) continue;
    const me = r.id === meId;
    const f = buildFigure(me ? 0xff5b2e : colorFor(r.id), me);
    f.root.position.set(r.x, 0, -r.y);
    scene.add(f.root);
    avatars.set(r.id, f);
  }
}

// ------------------------------------------------------------------ touch: 1 finger turns (pans in top view), 2 fingers zoom + move
const pointers = new Map<number, { x: number; y: number }>();
let gesture: { az: number; el: number; d0: number; dist: number; mid: { x: number; y: number }; target: THREE.Vector3 } | null = null;
let lastTap = 0;

function startGesture() {
  const ps = [...pointers.values()];
  const mid = ps.length >= 2 ? { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 } : { ...ps[0] };
  const d0 = ps.length >= 2 ? Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1 : 1;
  gesture = { az: orbit.azimuth, el: orbit.elevation, d0, dist: orbit.distance, mid, target: orbit.target.clone() };
}

/** Move the target along the ground, in the direction the camera faces. */
function panBy(dxPx: number, dyPx: number) {
  const k = (orbit.distance / Math.max(window.innerHeight, 1)) * 1.15;
  const right = new THREE.Vector3(Math.cos(orbit.azimuth), 0, -Math.sin(orbit.azimuth));
  const fwd = new THREE.Vector3(-Math.sin(orbit.azimuth), 0, -Math.cos(orbit.azimuth));
  if (mode === 'nav') return;
  orbit.target.copy(gesture!.target).addScaledVector(right, -dxPx * k).addScaledVector(fwd, dyPx * k);
  if (mode === 'follow') mode = 'orbit';
}

canvas.addEventListener('pointerdown', (e) => {
  canvas.setPointerCapture(e.pointerId);
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  startGesture();
  if (pointers.size === 1) {
    const now = Date.now();
    if (now - lastTap < 300) { frame(); mode = mode === 'top' ? 'top' : 'orbit'; post({ type: 'camera', mode }); }
    lastTap = now;
  }
});
canvas.addEventListener('pointermove', (e) => {
  if (!pointers.has(e.pointerId) || !gesture) return;
  pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  const ps = [...pointers.values()];
  if (ps.length >= 2) {
    const d = Math.hypot(ps[0].x - ps[1].x, ps[0].y - ps[1].y) || 1;
    orbit.distance = Math.min(700, Math.max(12, (gesture.dist * gesture.d0) / d));
    const mid = { x: (ps[0].x + ps[1].x) / 2, y: (ps[0].y + ps[1].y) / 2 };
    panBy(mid.x - gesture.mid.x, mid.y - gesture.mid.y);
    return;
  }
  const dx = ps[0].x - gesture.mid.x, dy = ps[0].y - gesture.mid.y;
  if (mode === 'nav') return;                       // the nav view always looks the way you run
  if (mode === 'top') { panBy(dx, dy); return; }
  orbit.azimuth = gesture.az - dx * 0.008;
  orbit.elevation = Math.min(1.5, Math.max(0.12, gesture.el + dy * 0.005));
});
const endPointer = (e: PointerEvent) => {
  pointers.delete(e.pointerId);
  if (pointers.size) startGesture(); else gesture = null;
};
canvas.addEventListener('pointerup', endPointer);
canvas.addEventListener('pointercancel', endPointer);
canvas.addEventListener('wheel', (e) => {           // desktop preview
  e.preventDefault();
  orbit.distance = Math.min(700, Math.max(12, orbit.distance * (e.deltaY > 0 ? 1.1 : 0.9)));
}, { passive: false });

// ------------------------------------------------------------------ name tags (HTML on top of the canvas)
const tagEls = new Map<string, HTMLDivElement>();
function drawTags(tags: Tag[]) {
  const keep = new Set<string>();
  for (const t of tags) {
    keep.add(t.id);
    let el = tagEls.get(t.id);
    if (!el) {
      el = document.createElement('div');
      el.className = t.place ? 'place' : t.me ? 'runner me' : 'runner';
      el.appendChild(document.createElement('b'));
      if (!t.place) el.appendChild(document.createElement('span'));
      tagLayer.appendChild(el);
      tagEls.set(t.id, el);
    }
    const nameEl = el.firstChild as HTMLElement;
    if (nameEl.textContent !== t.name) nameEl.textContent = t.name;
    const subEl = el.childNodes[1] as HTMLElement | undefined;
    if (subEl && subEl.textContent !== (t.sub ?? '')) { subEl.textContent = t.sub ?? ''; subEl.style.display = t.sub ? '' : 'none'; }
    if (!t.place) el.style.setProperty('--c', t.color);
    el.style.transform = `translate(${t.x.toFixed(1)}px, ${t.y.toFixed(1)}px) translate(-50%, -100%)`;
  }
  for (const [id, el] of tagEls) {
    if (!keep.has(id)) { el.remove(); tagEls.delete(id); }
  }
}

// ------------------------------------------------------------------ loop
let w = 0, h = 0, lastTags = 0, first = true;
const clock = new THREE.Clock();
const v = new THREE.Vector3();

function resize() {
  const nw = window.innerWidth, nh = window.innerHeight;
  if (nw === w && nh === h) return;
  w = nw; h = nh;
  renderer.setSize(w, h, false);
  camera.aspect = w / Math.max(h, 1);
  camera.updateProjectionMatrix();
}

const navCam = { pos: new THREE.Vector3(), look: new THREE.Vector3(), heading: 0, ready: false };
const camDir = new THREE.Vector3();
let lastCompass = 999, lastCompassAt = 0;
/** Tell the app where north is on screen (degrees clockwise from up), for its compass button. */
function postCompass() {
  const now = performance.now();
  if (now - lastCompassAt < 150) return;
  camera.getWorldDirection(camDir);
  let fx = camDir.x, fz = camDir.z;
  const len = Math.hypot(fx, fz);
  if (len < 1e-6) return;
  fx /= len; fz /= len;
  const a = ((ground?.angle_deg ?? 0) * Math.PI) / 180;
  const nx = Math.sin(a), nz = -Math.cos(a);                 // north on the ground, three.js x/z
  const deg = (Math.atan2(nx * -fz + nz * fx, nx * fx + nz * fz) * 180) / Math.PI;
  if (Math.abs(deg - lastCompass) > 1.5) {
    lastCompass = deg;
    lastCompassAt = now;
    post({ type: 'compass', deg });
  }
}

function tick() {
  requestAnimationFrame(tick);
  if (paused || !ground) return;
  resize();
  const dt = Math.min(clock.getDelta(), 0.1);
  // ease people toward their latest positions (smooth from 1 Hz updates), turn them the way they move, move their legs
  const k = 1 - Math.exp(-dt * 2.5);
  for (const r of runners) {
    const f = avatars.get(r.id);
    if (!f) continue;
    const tx = r.x, tz = -r.y;
    const dx = tx - f.root.position.x, dz = tz - f.root.position.z;
    if (Math.hypot(dx, dz) > 0.25) {
      const want = Math.atan2(dx, dz);
      if (!f.hasHeading) { f.heading = want; f.hasHeading = true; }
      let d = want - f.heading;
      d = Math.atan2(Math.sin(d), Math.cos(d));
      f.heading += d * Math.min(1, dt * 4);
    }
    f.root.rotation.y = f.heading;
    f.root.position.lerp(v.set(tx, 0, tz), k);
    animateFigure(f, dt, speedOf(r), r.cadence_spm);
  }

  const watched = followId ? avatars.get(followId) : undefined;
  if (mode === 'nav' && watched) {
    // like Google Maps navigation: behind and above, looking the way you run
    const back = Math.min(40, Math.max(6, orbit.distance * 0.1));
    const dir = new THREE.Vector3(Math.sin(watched.heading), 0, Math.cos(watched.heading));
    const want = watched.root.position.clone().addScaledVector(dir, -back).add(new THREE.Vector3(0, back * 0.45 + 1.5, 0));
    const look = watched.root.position.clone().addScaledVector(dir, back * 0.55).add(new THREE.Vector3(0, 1, 0));
    if (!navCam.ready) { navCam.pos.copy(want); navCam.look.copy(look); navCam.ready = true; }
    navCam.pos.lerp(want, Math.min(1, dt * 3));
    navCam.look.lerp(look, Math.min(1, dt * 4));
    camera.position.copy(navCam.pos);
    camera.lookAt(navCam.look);
  } else {
    navCam.ready = false;
    if (mode === 'follow' && watched) orbit.target.lerp(v.set(watched.root.position.x, 0, watched.root.position.z), 0.1);
    const elev = mode === 'top' ? Math.PI / 2 - 0.001 : orbit.elevation;
    const d = mode === 'follow' ? Math.min(orbit.distance, 45) : orbit.distance;
    camera.position.set(
      orbit.target.x + d * Math.cos(elev) * Math.sin(orbit.azimuth),
      orbit.target.y + d * Math.sin(elev),
      orbit.target.z + d * Math.cos(elev) * Math.cos(orbit.azimuth),
    );
    camera.lookAt(orbit.target);
  }
  // people stay visible from far away: bigger the further the camera is (real size up close)
  for (const f of avatars.values()) {
    const far = camera.position.distanceTo(f.root.position);
    f.root.scale.setScalar(mode === 'nav' ? 1 : Math.min(6, Math.max(1, far / 40)));
  }
  renderer.render(scene, camera);
  postCompass();

  if (first) {
    first = false;
    at('first-frame');
    post({ type: 'ready', gl: glInfo, webgl2: renderer.capabilities.isWebGL2 });
  }
  const now = performance.now();
  if (now - lastTags > 100) {
    lastTags = now;
    const tags: Tag[] = [];
    const project = (p: THREE.Vector3) => {
      p.project(camera);
      return { x: ((p.x + 1) / 2) * w, y: ((1 - p.y) / 2) * h, visible: p.z < 1 && Math.abs(p.x) < 1.05 && Math.abs(p.y) < 1.05 };
    };
    for (const r of runners) {
      const f = avatars.get(r.id);
      if (!f) continue;
      const s = project(f.root.position.clone().add(new THREE.Vector3(0, RUNNER_HEIGHT * f.root.scale.x + 0.3, 0)));
      const kmh = f.speed * 3.6;
      tags.push({ id: r.id, name: r.id === meId ? 'You' : r.name, color: colorFor(r.id), me: r.id === meId,
        sub: kmh >= 1 ? `${kmh.toFixed(1)} km/h` : undefined, ...s });
    }
    if (showLabels && mode !== 'nav') {
      for (const lm of places) {
        tags.push({ id: `lm-${lm.id}`, name: lm.name, color: '#4a5568', place: true, ...project(labelPoint(lm)) });
      }
    }
    drawTags(declutter(tags));
  }
}

// ------------------------------------------------------------------ messages from the app
(window as any).__ovalo = (m: Msg) => {
  try {
    switch (m.type) {
      case 'init':
        ground = m.ground; runners = m.runners; meId = m.meId; showLabels = m.labels; satellite = m.satellite; photo = m.photo;
        frame();
        rebuild();                                   // draw the model straight away...
        if (satellite && photo) loadSatellite();     // ...and swap in the satellite photo when it arrives
        syncRunners();
        at('scene');
        break;
      case 'ground':
        ground = m.ground;
        rebuild();
        break;
      case 'runners':
        runners = m.runners;
        syncRunners();
        break;
      case 'camera':
        if (m.mode === 'nav' && mode !== 'nav') orbit.distance = 140;     // ~14 m behind you
        mode = m.mode;
        followId = m.followId ?? null;
        break;
      case 'labels':
        showLabels = m.on;
        break;
      case 'view':
        photo = m.photo;
        loadSatellite();
        break;
      case 'pause':
        paused = m.paused;
        if (!paused) clock.getDelta();
        break;
      case 'reset':
        frame();
        break;
      case 'zoom':
        orbit.distance = Math.min(700, Math.max(8, orbit.distance / m.factor));
        break;
      case 'focus':                                  // fly to a place / your blue dot
        if (mode === 'nav' || mode === 'follow') mode = 'orbit';
        post({ type: 'camera', mode });
        orbit.target.set(m.x, 0, -m.y);
        {
          // fit the place across the screen's width (narrow on a phone held upright)
          const ht = Math.tan(((camera.fov / 2) * Math.PI) / 180) * Math.min(1, camera.aspect || 1);
          orbit.distance = Math.min(650, Math.max(22, (m.size / 2 / ht) * 1.25));
        }
        orbit.elevation = Math.max(orbit.elevation, 0.7);
        break;
      case 'north':                                  // face north (north = up the screen)
        if (mode === 'nav' || mode === 'follow') { mode = 'orbit'; post({ type: 'camera', mode }); }
        orbit.azimuth = -((ground?.angle_deg ?? 0) * Math.PI) / 180;
        break;
    }
  } catch (e) {
    post({ type: 'error', reason: 'script', message: String((e as Error)?.message ?? e), step });
  }
};

requestAnimationFrame(tick);
post({ type: 'hello', gl: glInfo });
