/**
 * Ovalo's map page, running inside a WebView (Chrome's WebGL).
 *
 *  - The base is a real map of Chandigarh (OpenStreetMap data from OpenFreeMap, drawn by MapLibre GL): streets,
 *    footpaths, buildings in 3D, place names. It works like Google Maps: drag, pinch, rotate, tilt.
 *  - The ground you traced (tracks, courts, gates, trees…) and the running people are three.js objects drawn on
 *    top of it, in the same WebGL context, so they sit exactly on the map.
 *
 * Why a WebView: if the phone's graphics driver crashes, only this page's renderer process dies. The app itself
 * stays open and switches to the plain 2D picture, instead of Android closing Ovalo.
 *
 * The app talks to this page with window.__ovalo(message); the page answers with ReactNativeWebView.postMessage:
 *   app -> page: init | ground | runners | camera | labels | view | pause | reset | zoom | focus | north | pin | route | flyto
 *   page -> app: hello | step | ready | error | camera | compass | offline
 */
import * as maplibregl from 'maplibre-gl';
import * as THREE from 'three';

import { colorFor } from '../src/lib/colors';
import { labelOrder } from '../src/lib/footprint';
import type { GroundInfo, LandmarkLocal, LiveRunner } from '../src/lib/types';
import { LAYER, flat, labelPoint } from './landmarks3d';
import { type Figure, type Kind, animateFigure, buildFigure } from './runnerFigure';
import { type Tag, buildGroundObjects, declutter, disposeDeep, sceneBounds } from './scene';

declare const __MAPLIBRE_WORKER__: string;

type Mode = 'orbit' | 'top' | 'follow' | 'nav';
/** what the app sends for each runner (speed, step rate and activity type are optional extras) */
type Runner = LiveRunner & { battery_pct?: number | null; charging?: boolean | null; speed_ms?: number | null; cadence_spm?: number | null; kind?: Kind };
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
  | { type: 'north' }
  | { type: 'pin'; pin: { lat: number; lng: number; name: string } | null }
  | { type: 'route'; pts: [number, number][] }
  | { type: 'flyto'; lat: number; lng: number; zoom?: number }
  | { type: 'basemap'; mode: 'map' | 'satellite' };

const STYLE_URL = 'https://tiles.openfreemap.org/styles/liberty';
const OFFLINE_STYLE: maplibregl.StyleSpecification = {
  version: 8, sources: {},
  layers: [{ id: 'offline-bg', type: 'background', paint: { 'background-color': '#e3ecd9' } }],
};
const RUNNER_HEIGHT = 1.75;
const M_PER_DEG_LAT = 110574, M_PER_DEG_LNG = 111320;     // the same flat-earth maths as the app (src/lib/groundEdit.ts)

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

// the map's background thread, from the code bundled into this page (the page works without any download)
try {
  maplibregl.setWorkerUrl(URL.createObjectURL(new Blob([__MAPLIBRE_WORKER__], { type: 'text/javascript' })));
} catch (e) {
  post({ type: 'error', reason: 'no-webgl', message: `worker: ${String((e as Error)?.message ?? e)}`, step });
}

// ------------------------------------------------------------------ state
let ground: GroundInfo | null = null;
let runners: Runner[] = [];
let meId: string | undefined;
let mode: Mode = 'top';
let followId: string | null = null;
let showLabels = true;
let satellite: Sat = null;
let photo = false;
let paused = false;
let places: LandmarkLocal[] = [];
let map: maplibregl.Map | null = null;
let glInfo = 'unknown';
let ang = 0, lat0 = 0, lng0 = 0, cosLat0 = 1;

/** the ground's local metres (x, y) -> [lng, lat] */
const toLL = (x: number, y: number): [number, number] => {
  const e = x * Math.cos(ang) - y * Math.sin(ang);
  const n = x * Math.sin(ang) + y * Math.cos(ang);
  return [lng0 + e / (M_PER_DEG_LNG * cosLat0), lat0 + n / M_PER_DEG_LAT];
};
const setOrigin = (g: GroundInfo) => {
  ang = (g.angle_deg * Math.PI) / 180;
  lat0 = g.origin.lat; lng0 = g.origin.lng;
  cosLat0 = Math.cos((lat0 * Math.PI) / 180);
};

// ------------------------------------------------------------------ three.js scene, drawn inside the map
const scene = new THREE.Scene();
scene.add(new THREE.HemisphereLight(0xffffff, 0x4b7a3a, 0.95));
const sun = new THREE.DirectionalLight(0xffffff, 1.1);
sun.position.set(60, 120, 40);
scene.add(sun);
// The map's world (east, SOUTH, up) is left-handed, three.js is right-handed. The scene is mirrored here and
// mirrored back in the model matrix: the picture is unchanged, but three.js now knows to flip its triangle
// winding and shading (otherwise people look black and flat ground disappears).
scene.scale.x = -1;
const camera = new THREE.Camera();
camera.matrixAutoUpdate = false;
let renderer: THREE.WebGLRenderer | null = null;
const modelMatrix = new THREE.Matrix4();
const mvp = new THREE.Matrix4();
let firstFrame = true;


/** three.js (x east-ish, y up, z = -y of the ground) -> map units. Built when the ground's origin is known. */
function buildModelMatrix() {
  const o = maplibregl.MercatorCoordinate.fromLngLat([lng0, lat0], 0);
  const s = o.meterInMercatorCoordinateUnits();
  const c = Math.cos(ang), sn = Math.sin(ang);
  // east = X cos a + Z sin a ; north = X sin a - Z cos a ; mercator y points south
  modelMatrix.set(
    s * c, 0, s * sn, o.x,
    -s * sn, 0, s * c, o.y,
    0, s, 0, o.z,
    0, 0, 0, 1,
  ).multiply(new THREE.Matrix4().makeScale(-1, 1, 1));
}

/** Ground layers don't write depth (see landmarks3d.flat); against the map they also must not be hidden by it. */
function onMapMaterials(root: THREE.Object3D) {
  root.traverse((o) => {
    o.frustumCulled = false;
    const mesh = o as THREE.Mesh;
    const m = mesh.material;
    if (!m) return;
    const swap = (mat: THREE.Material): THREE.Material => {
      if (mat.depthWrite !== false) {                               // a real 3D object (people, goals, buildings)
        mat.transparent = true;                                     // three.js draws see-through things last: keep these after the painted ground
        return mat;
      }
      mat.depthTest = false;
      if (!(mat instanceof THREE.MeshLambertMaterial)) { mat.side = THREE.DoubleSide; return mat; }
      // flat painted ground: unlit and two-sided (the surfaces are painted flat, lighting adds nothing)
      const basic = new THREE.MeshBasicMaterial({
        color: mat.color.clone().multiplyScalar(1.1), map: mat.map, transparent: mat.transparent, opacity: mat.opacity,
        side: THREE.DoubleSide, depthWrite: false, depthTest: false,
      });
      mat.dispose();
      return basic;
    };
    mesh.material = Array.isArray(m) ? m.map(swap) : swap(m);
  });
}

const layer: maplibregl.CustomLayerInterface = {
  id: 'ovalo-ground',
  type: 'custom',
  renderingMode: '3d',
  onAdd(m, gl) {
    at('three');
    try {
      renderer = new THREE.WebGLRenderer({ canvas: m.getCanvas(), context: gl as WebGL2RenderingContext, antialias: true });
      renderer.autoClear = false;
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      glInfo = ext ? `${gl.getParameter(ext.UNMASKED_VENDOR_WEBGL)} / ${gl.getParameter(ext.UNMASKED_RENDERER_WEBGL)}` : String(gl.getParameter(gl.RENDERER));
    } catch (e) {
      post({ type: 'error', reason: 'no-webgl', message: String((e as Error)?.message ?? e), step });
    }
  },
  render(_gl, args) {
    if (!renderer || !ground) return;

    mvp.fromArray(Array.from(args.defaultProjectionData.mainMatrix) as number[]);
    camera.projectionMatrix.multiplyMatrices(mvp, modelMatrix);
    camera.projectionMatrixInverse.copy(camera.projectionMatrix).invert();
    renderer.resetState();
    renderer.render(scene, camera);
    if (firstFrame) {
      firstFrame = false;
      at('first-frame');
      post({ type: 'ready', gl: glInfo, webgl2: renderer.capabilities.isWebGL2 });
    }
  },
};

// ------------------------------------------------------------------ ground objects
let built: THREE.Object3D[] | null = null;
let satMesh: THREE.Mesh | null = null;

function rebuild() {
  if (!ground) return;
  at('build');
  built?.forEach((o) => { scene.remove(o); disposeDeep(o); });
  const usePhoto = photo && !!satellite && !!satMesh;
  built = buildGroundObjects(ground, usePhoto, true);
  built.forEach((o) => { onMapMaterials(o); scene.add(o); });
  places = labelOrder(ground.landmarks ?? []);
  map?.triggerRepaint();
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
    onMapMaterials(satMesh);
    scene.add(satMesh);
    rebuild();
  }, undefined, () => {
    post({ type: 'step', step: 'satellite-failed' });
    photo = false;
    rebuild();
  });
}

// ------------------------------------------------------------------ people (animated runners, walkers, cyclists)
const avatars = new Map<string, Figure>();
const avatarKind = new Map<string, Kind>();

/** metres per second: what the app measured, or from the pace */
const speedOf = (r: Runner) => r.speed_ms ?? (r.pace_s_per_km && r.pace_s_per_km > 0 ? 1000 / r.pace_s_per_km : 0);

function syncRunners() {
  const ids = new Set(runners.map((r) => r.id));
  for (const [id, f] of avatars) {
    if (!ids.has(id)) { scene.remove(f.root); disposeDeep(f.root); avatars.delete(id); avatarKind.delete(id); }
  }
  for (const r of runners) {
    const kind: Kind = r.kind ?? 'run';
    const have = avatars.get(r.id);
    if (have && avatarKind.get(r.id) === kind) continue;
    if (have) { scene.remove(have.root); disposeDeep(have.root); }       // changed from running to cycling
    const me = r.id === meId;
    const f = buildFigure(me ? 0xff5b2e : colorFor(r.id), me, kind);
    f.root.position.set(r.x, 0, -r.y);
    onMapMaterials(f.root);
    scene.add(f.root);
    avatars.set(r.id, f);
    avatarKind.set(r.id, kind);
  }
}

// ------------------------------------------------------------------ camera
const FIT_PAD = { top: 120, bottom: 210, left: 40, right: 80 };
const mpp = (zoom: number, lat: number) => (78271.517 * Math.cos((lat * Math.PI) / 180)) / 2 ** zoom;   // metres per screen pixel (512 px tiles)

function groundBounds(): maplibregl.LngLatBounds | null {
  if (!ground) return null;
  const b = sceneBounds(ground);
  const bb = new maplibregl.LngLatBounds();
  for (const [x, y] of [[b.minX, b.minY], [b.maxX, b.minY], [b.minX, b.maxY], [b.maxX, b.maxY]]) bb.extend(toLL(x, y));
  return bb;
}

function fitGround(animate = true) {
  const bb = groundBounds();
  if (!map || !bb) return;
  map.fitBounds(bb, { padding: FIT_PAD, pitch: mode === 'orbit' ? 55 : 0, bearing: 0, maxZoom: 19.5, duration: animate ? 700 : 0 });
}

const navBearing = { value: 0, ready: false };

/** where follow / nav want the camera (the loop eases toward it; jumpTo each frame would cancel an easeTo) */
const goal = { zoom: 18.5, pitch: 55 };

/** pitch for each mode (Google-Maps-like: flat map, tilted 3D, tilted behind you) */
function applyMode(prev: Mode) {
  if (!map || prev === mode) return;
  if (mode === 'top') map.easeTo({ pitch: 0, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 500 });
  else if (mode === 'orbit') map.easeTo({ pitch: 58, padding: { top: 0, bottom: 0, left: 0, right: 0 }, duration: 600 });
  else if (mode === 'follow') { goal.zoom = Math.max(map.getZoom(), 18.3); goal.pitch = 50; navBearing.ready = false; }
  else if (mode === 'nav') { goal.zoom = Math.max(map.getZoom(), 19); goal.pitch = 66; navBearing.ready = false; }
}

const lastLL = new Map<string, [number, number]>();
/** compass bearing (degrees clockwise from north) of a figure's heading */
function bearingOf(f: Figure): number {
  const dxl = Math.sin(f.heading), dyl = -Math.cos(f.heading);          // heading in the ground's frame (x, y)
  const e = dxl * Math.cos(ang) - dyl * Math.sin(ang), n = dxl * Math.sin(ang) + dyl * Math.cos(ang);
  return (Math.atan2(e, n) * 180) / Math.PI;
}

let lastCompass = 999, lastCompassAt = 0;
function postCompass() {
  if (!map) return;
  const now = performance.now();
  if (now - lastCompassAt < 150) return;
  const deg = -map.getBearing();
  if (Math.abs(deg - lastCompass) > 1.5) {
    lastCompass = deg;
    lastCompassAt = now;
    post({ type: 'compass', deg });
  }
}

const userMoved = () => {
  if (mode === 'follow' || mode === 'nav') { mode = 'orbit'; post({ type: 'camera', mode }); }
};

// ------------------------------------------------------------------ name tags (HTML on top of the map)
const tagLayer = document.getElementById('tags') as HTMLDivElement;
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

// ------------------------------------------------------------------ the loop
const clock = new THREE.Clock();
const v = new THREE.Vector3();
let lastTags = 0;

function tick() {
  requestAnimationFrame(tick);
  if (paused || !ground || !map) return;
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

  const zoom = map.getZoom();
  const lat = map.getCenter().lat;
  // people stay visible from far away: bigger when the map is zoomed out (real size up close)
  const grow = Math.min(40, Math.max(1, (mpp(zoom, lat) * 22) / RUNNER_HEIGHT));
  for (const f of avatars.values()) f.root.scale.setScalar(mode === 'nav' ? Math.min(grow, 2.5) : grow);

  const watched = followId ? avatars.get(followId) : undefined;
  if (watched && (mode === 'follow' || mode === 'nav')) {
    const ll = toLL(watched.root.position.x, -watched.root.position.z);
    const c = map.getCenter();
    const kk = Math.min(1, dt * 4);
    if (mode === 'nav') {
      // like Google Maps navigation: the map turns so you run "up" the screen
      const want = bearingOf(watched);
      if (!navBearing.ready) { navBearing.value = want; navBearing.ready = true; }
      let d = want - navBearing.value;
      d = ((d + 540) % 360) - 180;
      navBearing.value += d * Math.min(1, dt * 2.5);
      map.jumpTo({
        center: [c.lng + (ll[0] - c.lng) * kk, c.lat + (ll[1] - c.lat) * kk], bearing: navBearing.value,
        pitch: map.getPitch() + (goal.pitch - map.getPitch()) * kk, zoom: map.getZoom() + (goal.zoom - map.getZoom()) * kk,
        padding: { top: Math.round(window.innerHeight * 0.38), bottom: 0, left: 0, right: 0 },     // you run in the lower part of the screen
      });
    } else {
      map.jumpTo({
        center: [c.lng + (ll[0] - c.lng) * kk, c.lat + (ll[1] - c.lat) * kk],
        pitch: map.getPitch() + (goal.pitch - map.getPitch()) * kk, zoom: map.getZoom() + (goal.zoom - map.getZoom()) * kk,
      });
    }
  }
  map.triggerRepaint();
  postCompass();

  const now = performance.now();
  if (now - lastTags > 100) {
    lastTags = now;
    const w = window.innerWidth, h = window.innerHeight;
    const tags: Tag[] = [];
    const project = (ll: [number, number], lift = 0) => {
      const p = map!.project(ll);
      return { x: p.x, y: p.y - lift, visible: p.x > -20 && p.x < w + 20 && p.y > -20 && p.y < h + 20 };
    };
    const mp = mpp(zoom, lat);
    for (const r of runners) {
      const f = avatars.get(r.id);
      if (!f) continue;
      const ll = toLL(f.root.position.x, -f.root.position.z);
      lastLL.set(r.id, ll);
      const lift = Math.min(70, Math.max(18, ((RUNNER_HEIGHT + 0.3) * f.root.scale.x) / mp)) * Math.cos((map.getPitch() * Math.PI) / 180 * 0.7);
      const kmh = f.speed * 3.6;
      tags.push({ id: r.id, name: r.id === meId ? 'You' : r.name, color: colorFor(r.id), me: r.id === meId,
        sub: [kmh >= 1 ? `${kmh.toFixed(1)} km/h` : '', r.battery_pct != null ? `${r.charging ? '⚡' : '🔋'}${r.battery_pct}%` : ''].filter(Boolean).join(' · ') || undefined,
        ...project(ll, lift) });
    }
    if (showLabels && mode !== 'nav' && zoom >= 17.2) {
      for (const lm of places) {
        const p = labelPoint(lm);
        tags.push({ id: `lm-${lm.id}`, name: lm.name, color: '#4a5568', place: true, ...project(toLL(p.x, -p.z)) });
      }
    }
    drawTags(declutter(tags));
  }
}

// ------------------------------------------------------------------ the map
let pinMarker: maplibregl.Marker | null = null;
let routePts: [number, number][] = [];
let offlinePosted = 0;
let usingOffline = false;

// Satellite photos (Esri World Imagery) sit under the place names and under your ground, over the street map
let basemap: 'map' | 'satellite' = 'map';
function applyBasemap() {
  if (!map) return;
  try {
    if (basemap === 'satellite' && !map.getSource('sat')) {
      map.addSource('sat', {
        type: 'raster', tileSize: 256, maxzoom: 19,
        tiles: ['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],
        attribution: 'Imagery © Esri, Maxar, Earthstar Geographics',
      });
    }
    if (map.getSource('sat') && !map.getLayer('sat')) {
      const firstLabel = map.getStyle().layers.find((l) => l.type === 'symbol')?.id;
      map.addLayer({ id: 'sat', type: 'raster', source: 'sat', layout: { visibility: 'none' } }, firstLabel ?? 'route-casing');
    }
    if (map.getLayer('sat')) map.setLayoutProperty('sat', 'visibility', basemap === 'satellite' ? 'visible' : 'none');
  } catch { /* style not ready: applied again when it is */ }
}

function installLayers() {
  if (!map) return;
  if (!map.getSource('route')) {
    map.addSource('route', { type: 'geojson', data: { type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: routePts.length > 1 ? routePts : [[lng0, lat0], [lng0, lat0]] } } });
    map.addLayer({ id: 'route-casing', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ffffff', 'line-width': 9, 'line-opacity': 0.9 } });
    map.addLayer({ id: 'route-line', type: 'line', source: 'route', layout: { 'line-cap': 'round', 'line-join': 'round' }, paint: { 'line-color': '#ff5b2e', 'line-width': 5 } });
  }
  if (!map.getLayer(layer.id)) map.addLayer(layer);
  applyBasemap();
}

function offline(reason: string) {
  if (!map || usingOffline) return;
  usingOffline = true;
  at('offline-style');
  map.setStyle(OFFLINE_STYLE);
  post({ type: 'offline', reason });
}

function createMap() {
  if (map || !ground) return;
  at('map');
  buildModelMatrix();
  const bb = groundBounds();
  try {
    map = new maplibregl.Map({
      container: 'map',
      style: STYLE_URL,
      center: [lng0, lat0],
      zoom: 17,
      pitch: 0,
      maxPitch: 78,
      minZoom: 9.5,
      maxZoom: 21.5,
      attributionControl: false,
      canvasContextAttributes: { antialias: true, powerPreference: 'default', failIfMajorPerformanceCaveat: false },
      renderWorldCopies: false,
    });
  } catch (e) {
    post({ type: 'error', reason: 'no-webgl', message: String((e as Error)?.message ?? e), step });
    throw e;
  }
  (window as any).__map = map;
  map.addControl(new maplibregl.AttributionControl({ compact: true }), 'bottom-left');
  map.touchZoomRotate.enable();
  map.dragRotate.enable();
  map.keyboard.disable();
  map.on('dragstart', userMoved);
  map.on('zoom', (e) => { if ((e as any).originalEvent) goal.zoom = map!.getZoom(); });
  map.on('rotatestart', (e) => { if ((e as any).originalEvent) userMoved(); });
  map.on('pitchstart', (e) => { if ((e as any).originalEvent) userMoved(); });
  map.on('style.load', () => { try { installLayers(); } catch (e) { post({ type: 'error', reason: 'script', message: String((e as Error)?.message ?? e), step }); } });
  map.on('error', (e) => {
    const err = e.error as (Error & { status?: number }) | undefined;
    const now = Date.now();
    if (!map?.isStyleLoaded() && !usingOffline) { offline(String(err?.message ?? 'style')); return; }
    if (now - offlinePosted > 30000 && (e as any).tile) { offlinePosted = now; post({ type: 'offline', reason: 'tiles' }); }
  });
  const canvas = map.getCanvas();
  let lost = 0;
  canvas.addEventListener('webglcontextlost', (e) => {
    e.preventDefault();
    lost += 1;
    post({ type: 'step', step: `context-lost-${lost}` });
    if (lost >= 3) post({ type: 'error', reason: 'context-lost', message: 'The phone took the 3D graphics away 3 times', step });
  });
  // no internet or a blocked server: still show the ground on a plain background after a few seconds
  setTimeout(() => { if (map && !map.isStyleLoaded()) offline('timeout'); }, 9000);
  if (bb) map.fitBounds(bb, { padding: FIT_PAD, maxZoom: 19.5, duration: 0 });
  map.once('load', () => fitGround(false));
}

// ------------------------------------------------------------------ messages from the app
(window as any).__ovalo = (m: Msg) => {
  try {
    switch (m.type) {
      case 'init':
        ground = m.ground; runners = m.runners; meId = m.meId; showLabels = m.labels; satellite = m.satellite; photo = m.photo;
        setOrigin(ground);
        buildModelMatrix();
        createMap();
        rebuild();                                   // draw the model straight away...
        if (satellite && photo) loadSatellite();     // ...and swap in the satellite photo when it arrives
        syncRunners();
        at('scene');
        break;
      case 'ground':
        ground = m.ground;
        setOrigin(ground);
        buildModelMatrix();
        rebuild();
        break;
      case 'runners':
        runners = m.runners;
        syncRunners();
        break;
      case 'camera': {
        const prev = mode;
        mode = m.mode;
        followId = m.followId ?? null;
        applyMode(prev);
        break;
      }
      case 'labels':
        showLabels = m.on;
        break;
      case 'basemap':
        basemap = m.mode;
        applyBasemap();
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
        if (mode === 'follow' || mode === 'nav') { mode = 'orbit'; post({ type: 'camera', mode }); }
        fitGround();
        break;
      case 'zoom':
        if (mode === 'follow' || mode === 'nav') { goal.zoom = Math.min(21.5, Math.max(15, goal.zoom + Math.log2(m.factor))); break; }
        map?.easeTo({ zoom: Math.min(21.5, Math.max(9.5, (map?.getZoom() ?? 17) + Math.log2(m.factor))), duration: 250 });
        break;
      case 'focus': {                                // fly to a place / your blue dot
        if (!map) break;
        userMoved();
        const w = Math.max(window.innerWidth, 1);
        const wantMpp = (m.size * 1.25) / w;
        const z = Math.log2((78271.517 * Math.cos((lat0 * Math.PI) / 180)) / Math.max(wantMpp, 0.01));
        map.easeTo({ center: toLL(m.x, m.y), zoom: Math.min(20.5, Math.max(15.5, z)), duration: 700 });
        break;
      }
      case 'north':                                  // north up
        if (mode === 'follow' || mode === 'nav') { mode = 'orbit'; post({ type: 'camera', mode }); }
        map?.easeTo({ bearing: 0, duration: 400 });
        break;
      case 'flyto':                                  // a search result anywhere in Chandigarh
        userMoved();
        map?.flyTo({ center: [m.lng, m.lat], zoom: m.zoom ?? 17, duration: 1200, essential: true });
        break;
      case 'pin':
        pinMarker?.remove();
        pinMarker = null;
        if (m.pin && map) {
          const el = document.createElement('div');
          el.className = 'pin';
          const label = document.createElement('span');
          label.textContent = m.pin.name;
          el.appendChild(label);
          pinMarker = new maplibregl.Marker({ element: el, anchor: 'bottom' }).setLngLat([m.pin.lng, m.pin.lat]).addTo(map);
        }
        break;
      case 'route': {
        routePts = m.pts;
        const src = map?.getSource('route') as maplibregl.GeoJSONSource | undefined;
        src?.setData({ type: 'Feature', properties: {}, geometry: { type: 'LineString', coordinates: m.pts.length > 1 ? m.pts : [[lng0, lat0], [lng0, lat0]] } });
        break;
      }
    }
  } catch (e) {
    post({ type: 'error', reason: 'script', message: String((e as Error)?.message ?? e), step });
  }
};

requestAnimationFrame(tick);
post({ type: 'hello', gl: glInfo });
