/**
 * The ground editor's map: draws the shapes being edited and turns touches into edits.
 *   one finger on empty map  -> pan           two fingers -> zoom
 *   tap                      -> select what is under the finger (or add a tree in "add tree" mode)
 *   drag a handle            -> move a corner / resize / rotate
 *   drag on a curve (Bend)   -> the brush: nearby points follow the finger, fading out at the brush size
 *   drag on a shape (Move)   -> move it all
 *   hold a corner            -> delete that corner
 */
import { type ComponentRef, forwardRef, memo, useImperativeHandle, useMemo, useRef, useState } from 'react';
import { type LayoutChangeEvent, PanResponder, StyleSheet, View } from 'react-native';
import Svg, { Circle, G, Line, Path, Polygon, Polyline, Rect, Text as SvgText } from 'react-native-svg';

import {
  type EditDoc, type EditLandmark, type Selection, type XY, MAX_HANDLES, brush, centroid, deleteVertex, dist, distToPath,
  geomOf, insertVertex, inside, pick, rectCorners, translate, updateLandmark, withGeom,
} from '../../lib/groundEdit';
import { TRACK_SURFACE_COLORS, bounds, offsetLoop, trackEdges } from '../../lib/geometry2d';
import type { LandmarkLocal } from '../../lib/types';
import { Landmark2D } from '../Ground2D';

export type Tool = 'auto' | 'move' | 'bend' | 'points';
export type EditorMapHandle = { centerOn: (p: XY) => void; fit: () => void; center: () => XY; mpp: () => number };

type Cam = { cx: number; cy: number; mpp: number };      // centre (local metres) and metres per screen point
type HandleKind = 'vertex' | 'mid' | 'len' | 'wid' | 'rot';
type Handle = { kind: HandleKind; i: number; pos: XY };

const HANDLE_PT = 11;          // handle radius on screen
const GRAB_PT = 26;            // how close the finger has to be to grab a handle or a line
const TAP_PT = 8;

const svgPts = (ps: XY[]) => ps.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' ');
const ringPath = (a: XY[], b: XY[]) => [a, b].map((l) => `M${l.map(([x, y]) => `${x.toFixed(2)},${(-y).toFixed(2)}`).join(' L')} Z`).join(' ');

function asLocal(l: EditLandmark): LandmarkLocal {
  const poly = l.walked && l.polygon ? l.polygon : l.polygon;
  const c = l.x != null && l.y != null && !(l.walked && l.polygon) ? ([l.x, l.y] as XY)
    : centroid(poly ?? l.line ?? l.points ?? [[0, 0]]);
  return {
    id: l.key, kind: l.kind, name: l.name, surface: l.surface, x: c[0], y: c[1], angle_deg: l.angle_deg,
    length_m: l.length_m, width_m: l.width_m, height_m: l.height_m, polygon: poly, points: l.points, line: l.line,
    fence_m: l.fence_m ?? undefined, wall_m: l.wall_m ?? undefined, roof_m: l.roof_m ?? undefined, lanes: l.lanes ?? undefined,
  };
}

/** Is this shape a curve with too many points for corner handles? */
export function isDense(doc: EditDoc, sel: Selection): boolean {
  const g = geomOf(doc, sel);
  return !!g && g.pts.length > MAX_HANDLES;
}

function handlesFor(doc: EditDoc, sel: Selection, tool: Tool, mpp: number): Handle[] {
  if (!sel) return [];
  if (sel.type === 'landmark') {
    const l = doc.landmarks.find((x) => x.key === sel.key);
    if (!l) return [];
    if (l.shape === 'rect' && !(l.walked && l.polygon)) {
      if (tool === 'move') return [];
      const a = (l.angle_deg * Math.PI) / 180, u: XY = [Math.cos(a), Math.sin(a)], v: XY = [-Math.sin(a), Math.cos(a)];
      const hl = (l.length_m ?? 20) / 2, hw = (l.width_m ?? 20) / 2, x = l.x ?? 0, y = l.y ?? 0;
      const off = hl + 34 * mpp;
      const rot: Handle = { kind: 'rot', i: 0, pos: [x + u[0] * off, y + u[1] * off] };
      if (Math.min(hl, hw) / mpp < 16) return [rot];          // too small on screen to grab its edges: zoom in to resize
      return [
        { kind: 'len', i: 0, pos: [x + u[0] * hl, y + u[1] * hl] },
        { kind: 'wid', i: 0, pos: [x + v[0] * hw, y + v[1] * hw] },
        rot,
      ];
    }
  }
  const g = geomOf(doc, sel);
  if (!g || tool === 'move' || tool === 'bend') return [];
  if (g.pts.length > MAX_HANDLES) return [];
  const hs: Handle[] = g.pts.map((p, i) => ({ kind: 'vertex' as const, i, pos: p }));
  const isTrees = sel.type === 'landmark' && doc.landmarks.find((x) => x.key === sel.key)?.shape === 'points';
  if (!isTrees) {
    const n = g.pts.length;
    for (let i = 0; i < n - (g.closed ? 0 : 1); i++) {
      const a = g.pts[i], b = g.pts[(i + 1) % n];
      if (dist(a, b) > 14 * mpp * 2) hs.push({ kind: 'mid', i, pos: [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2] });
    }
  }
  return hs;
}

// ------------------------------------------------------------------ the drawing (memoised: panning doesn't redraw shapes)
const GroundLayer = memo(function GroundLayer({ doc, mpp }: { doc: EditDoc; mpp: number }) {
  const tracks = useMemo(() => doc.tracks.filter((t) => t.points.length >= 3).map((t) => {
    const [i, o] = trackEdges({ kind: t.kind, lanes: t.lanes ?? undefined, width_m: t.width_m ?? undefined });
    return { key: t.key, d: ringPath(offsetLoop(t.points, o), offsetLoop(t.points, i)), fill: TRACK_SURFACE_COLORS[t.surface ?? 'dirt'] ?? TRACK_SURFACE_COLORS.dirt };
  }), [doc.tracks]);
  const lms = useMemo(() => doc.landmarks.map(asLocal), [doc.landmarks]);
  const fs = 11 * mpp;
  return (
    <G>
      {doc.boundary.length > 2 && <Polygon points={svgPts(doc.boundary)} fill="#4aa043" stroke="#e2e8f0" strokeWidth={1.2 * mpp} />}
      {lms.filter((l) => l.kind !== 'trees').map((l) => <Landmark2D key={l.id} lm={l} />)}
      {tracks.map((t) => <Path key={t.key} d={t.d} fill={t.fill} fillRule="evenodd" stroke="#f3e5c8" strokeWidth={0.6 * mpp} />)}
      {lms.filter((l) => l.kind === 'trees').map((l) => <Landmark2D key={l.id} lm={l} />)}
      {lms.filter((l) => l.kind !== 'trees' && l.kind !== 'wall' && l.kind !== 'fence').map((l) => (
        <SvgText key={`n${l.id}`} x={l.x} y={-l.y} fontSize={fs} fill="#fff" fontWeight="700" textAnchor="middle" opacity={0.85}>{l.name}</SvgText>
      ))}
    </G>
  );
});

export default forwardRef<EditorMapHandle, {
  doc: EditDoc;
  sel: Selection;
  tool: Tool;
  brushRadius: number;
  addPoint: boolean;
  gps: { p: XY; acc: number } | null;
  walk: XY[] | null;
  onSelect: (s: Selection) => void;
  onEditStart: () => void;            // before the first change of a gesture: the screen keeps an undo step
  onDoc: (d: EditDoc) => void;
  onAddPoint: (p: XY) => void;
}>(function EditorMap(props, ref) {
  const [size, setSize] = useState({ w: 1, h: 1 });
  const viewRef = useRef<ComponentRef<typeof View>>(null);
  const page = useRef({ x: 0, y: 0 });
  const [cam, setCam] = useState<Cam | null>(null);
  const [brushAt, setBrushAt] = useState<XY | null>(null);
  const live = useRef(props);
  live.current = props;
  const camRef = useRef(cam);
  camRef.current = cam;

  const fitCam = (w: number, h: number): Cam => {
    const d = live.current.doc;
    const all: XY[] = [...d.boundary, ...d.tracks.flatMap((t) => t.points)];
    const b = bounds(all.length ? all : [[-80, -60], [80, 60]]);
    const mpp = Math.max((b.maxX - b.minX + 30) / w, (b.maxY - b.minY + 30) / h);
    return { cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, mpp };
  };

  useImperativeHandle(ref, () => ({
    centerOn: (p) => setCam((c) => (c ? { ...c, cx: p[0], cy: p[1], mpp: Math.min(c.mpp, 0.25) } : c)),
    fit: () => setCam(fitCam(size.w, size.h)),
    center: () => (camRef.current ? [camRef.current.cx, camRef.current.cy] : [0, 0]),
    mpp: () => camRef.current?.mpp ?? 0.5,
  }));

  const onLayout = (e: LayoutChangeEvent) => {
    const { width, height } = e.nativeEvent.layout;
    setSize({ w: width, h: height });
    if (!camRef.current) setCam(fitCam(width, height));
    viewRef.current?.measureInWindow?.((x: number, y: number) => { page.current = { x, y }; });
  };

  const toWorld = (px: number, py: number): XY => {
    const c = camRef.current!;
    return [c.cx + (px - page.current.x - size.w / 2) * c.mpp, c.cy - (py - page.current.y - size.h / 2) * c.mpp];
  };

  // ------------------------------------------------------------------ gestures
  type Action =
    | { t: 'pan'; cam: Cam }
    | { t: 'pinch'; cam: Cam; d0: number; mid0: XY; world0: XY }
    | { t: 'handle'; h: Handle; orig: EditDoc; origPts: XY[]; grab: XY }
    | { t: 'move'; orig: EditDoc; origPts: XY[]; grab: XY }
    | { t: 'brush'; orig: EditDoc; origPts: XY[]; grab: XY };
  const act = useRef<Action | null>(null);
  const start = useRef({ x: 0, y: 0, time: 0, moved: false, edited: false });
  const holdTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const clearHold = () => { if (holdTimer.current) { clearTimeout(holdTimer.current); holdTimer.current = null; } };

  const beginPinch = (touches: { pageX: number; pageY: number }[]) => {
    const [a, b] = touches;
    const mid: XY = [(a.pageX + b.pageX) / 2, (a.pageY + b.pageY) / 2];
    act.current = { t: 'pinch', cam: camRef.current!, d0: Math.hypot(a.pageX - b.pageX, a.pageY - b.pageY) || 1, mid0: mid, world0: toWorld(mid[0], mid[1]) };
  };

  const decide = (px: number, py: number) => {
    const { doc, sel, tool } = live.current;
    const c = camRef.current!;
    const p = toWorld(px, py);
    const grab = GRAB_PT * c.mpp;
    if (sel) {
      const hs = handlesFor(doc, sel, tool, c.mpp);
      let best: Handle | null = null, bd = Infinity;
      for (const h of hs) {
        const d = dist(p, h.pos) - (h.kind === 'mid' ? 4 * c.mpp : 0);
        if (d < bd) { bd = d; best = h; }
      }
      const g = geomOf(doc, sel)!;
      if (best && bd <= grab) {
        let origPts = g.pts;
        let h = best;
        if (best.kind === 'mid') {             // dragging a "+" makes a new corner there
          origPts = insertVertex(g.pts, best.i, g.closed);
          h = { kind: 'vertex', i: best.i + 1, pos: best.pos };
        }
        act.current = { t: 'handle', h, orig: doc, origPts, grab: p };
        if (h.kind === 'vertex' && best.kind === 'vertex') {
          holdTimer.current = setTimeout(() => {      // hold a corner to delete it
            if (start.current.moved) return;
            const after = deleteVertex(g.pts, h.i, g.min);
            if (after.length !== g.pts.length) {
              live.current.onEditStart();
              live.current.onDoc(withGeom(doc, sel, after));
              act.current = null;
            }
          }, 650);
        }
        return;
      }
      const lm = sel.type === 'landmark' ? doc.landmarks.find((x) => x.key === sel.key) : undefined;
      const width = sel.type === 'track' ? (doc.tracks.find((t) => t.key === sel.key)?.width_m ?? 2) / 2 : (lm?.width_m ?? 0) / 2;
      const nearLine = distToPath(p, g.pts, g.closed) <= grab + (lm?.shape === 'line' || sel.type === 'track' ? width : 0);
      const onBody = lm && lm.shape !== 'line' && lm.shape !== 'points' && g.closed && inside(p, g.pts);
      const dense = g.pts.length > MAX_HANDLES;
      const curve = sel.type === 'track' || sel.type === 'boundary';
      if (tool === 'move' && (nearLine || onBody || (curve && nearLine))) {
        act.current = { t: 'move', orig: doc, origPts: g.pts, grab: p };
        return;
      }
      if (nearLine && (tool === 'bend' || (tool === 'auto' && dense))) {
        act.current = { t: 'brush', orig: doc, origPts: g.pts, grab: p };
        setBrushAt(p);
        return;
      }
      if (tool === 'auto' && (onBody || (lm && nearLine && !dense))) {
        act.current = { t: 'move', orig: doc, origPts: g.pts, grab: p };
        return;
      }
    }
    act.current = { t: 'pan', cam: c };
  };

  const editFrom = (a: Exclude<Action, { t: 'pan' } | { t: 'pinch' }>, p: XY) => {
    const { sel } = live.current;
    const dx = p[0] - a.grab[0], dy = p[1] - a.grab[1];
    if (!start.current.edited) { start.current.edited = true; live.current.onEditStart(); }
    if (a.t === 'brush') {
      live.current.onDoc(withGeom(a.orig, sel, brush(a.origPts, a.grab, [dx, dy], live.current.brushRadius)));
      setBrushAt(p);
      return;
    }
    if (a.t === 'move') {
      const lm = sel?.type === 'landmark' ? a.orig.landmarks.find((x) => x.key === sel.key) : undefined;
      if (lm && lm.shape === 'rect' && !(lm.walked && lm.polygon)) {
        live.current.onDoc(updateLandmark(a.orig, lm.key, { x: (lm.x ?? 0) + dx, y: (lm.y ?? 0) + dy }));
      } else {
        live.current.onDoc(withGeom(a.orig, sel, translate(a.origPts, dx, dy)));
      }
      return;
    }
    const h = a.h;
    if (h.kind === 'vertex') {
      const pts = a.origPts.map((q, i) => (i === h.i ? [q[0] + dx, q[1] + dy] as XY : q));
      live.current.onDoc(withGeom(a.orig, sel, pts));
      return;
    }
    const lm = a.orig.landmarks.find((x) => sel?.type === 'landmark' && x.key === sel.key)!;
    const ang = (lm.angle_deg * Math.PI) / 180, cx = lm.x ?? 0, cy = lm.y ?? 0;
    const rx = p[0] - cx, ry = p[1] - cy;
    if (h.kind === 'rot') {
      let deg = (Math.atan2(ry, rx) * 180) / Math.PI;
      deg = Math.round(deg);
      live.current.onDoc(updateLandmark(a.orig, lm.key, { angle_deg: deg }));
    } else if (h.kind === 'len') {
      const half = Math.abs(rx * Math.cos(ang) + ry * Math.sin(ang));
      live.current.onDoc(updateLandmark(a.orig, lm.key, { length_m: Math.max(0.5, Math.round(half * 20) / 10) }));
    } else {
      const half = Math.abs(-rx * Math.sin(ang) + ry * Math.cos(ang));
      live.current.onDoc(updateLandmark(a.orig, lm.key, { width_m: Math.max(0.5, Math.round(half * 20) / 10) }));
    }
  };

  const responder = useMemo(() => PanResponder.create({
    onStartShouldSetPanResponder: () => true,
    onMoveShouldSetPanResponder: () => true,
    onPanResponderTerminationRequest: () => false,
    onPanResponderGrant: (e) => {
      const t = e.nativeEvent.touches;
      start.current = { x: e.nativeEvent.pageX, y: e.nativeEvent.pageY, time: Date.now(), moved: false, edited: false };
      if (!camRef.current) return;
      if (t && t.length >= 2) beginPinch(t as any);
      else decide(e.nativeEvent.pageX, e.nativeEvent.pageY);
    },
    onPanResponderMove: (e, g) => {
      const c = camRef.current;
      if (!c) return;
      const t = e.nativeEvent.touches;
      if (Math.hypot(g.dx, g.dy) > TAP_PT) { start.current.moved = true; clearHold(); }
      if (t && t.length >= 2) {
        if (act.current?.t !== 'pinch') beginPinch(t as any);
        const a = act.current as Extract<Action, { t: 'pinch' }>;
        const [p1, p2] = t as any;
        const d = Math.hypot(p1.pageX - p2.pageX, p1.pageY - p2.pageY) || 1;
        const mpp = Math.min(5, Math.max(0.01, (a.cam.mpp * a.d0) / d));
        const mx = (p1.pageX + p2.pageX) / 2 - page.current.x - size.w / 2;
        const my = (p1.pageY + p2.pageY) / 2 - page.current.y - size.h / 2;
        setCam({ mpp, cx: a.world0[0] - mx * mpp, cy: a.world0[1] + my * mpp });
        return;
      }
      const a = act.current;
      if (!a || a.t === 'pinch') return;
      if (a.t === 'pan') {
        setCam({ ...a.cam, cx: a.cam.cx - g.dx * a.cam.mpp, cy: a.cam.cy + g.dy * a.cam.mpp });
        return;
      }
      if (!start.current.moved) return;
      editFrom(a, toWorld(e.nativeEvent.pageX, e.nativeEvent.pageY));
    },
    onPanResponderRelease: (e) => {
      clearHold();
      setBrushAt(null);
      const a = act.current;
      act.current = null;
      const quick = !start.current.moved && Date.now() - start.current.time < 450;
      if (quick && camRef.current && (!a || a.t === 'pan' || a.t === 'move')) {
        const p = toWorld(e.nativeEvent.pageX, e.nativeEvent.pageY);
        if (live.current.addPoint) live.current.onAddPoint(p);
        else {
          const s = pick(live.current.doc, p, GRAB_PT * camRef.current.mpp);
          live.current.onSelect(s);
          const gg = s ? geomOf(live.current.doc, s) : null;
          if (gg && camRef.current) {                    // something small: zoom in so it can be edited
            const b = bounds(gg.pts);
            const size = Math.max(b.maxX - b.minX, b.maxY - b.minY, 1);
            if (size / camRef.current.mpp < 70) {
              setCam({ cx: (b.minX + b.maxX) / 2, cy: (b.minY + b.maxY) / 2, mpp: Math.max(0.03, size / 180) });
            }
          }
        }
      }
    },
    onPanResponderTerminate: () => { clearHold(); setBrushAt(null); act.current = null; },
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }), [size.w, size.h]);

  // ------------------------------------------------------------------ draw
  const { doc, sel, tool, gps, walk, brushRadius } = props;
  const g = cam ? geomOf(doc, sel) : null;
  const handles = cam ? handlesFor(doc, sel, tool, cam.mpp) : [];
  const selLm = sel?.type === 'landmark' ? doc.landmarks.find((x) => x.key === sel.key) : undefined;
  const vb = cam ? `${cam.cx - (size.w * cam.mpp) / 2} ${-cam.cy - (size.h * cam.mpp) / 2} ${size.w * cam.mpp} ${size.h * cam.mpp}` : '0 0 1 1';
  const m = cam?.mpp ?? 1;

  return (
    <View ref={viewRef} style={styles.wrap} onLayout={onLayout} {...responder.panHandlers} testID="editor-map"
      nativeID={cam ? `cam:${cam.cx.toFixed(3)}:${cam.cy.toFixed(3)}:${cam.mpp.toFixed(5)}` : 'cam:none'}>
      {cam && (
        <Svg width={size.w} height={size.h} viewBox={vb}>
          <Rect x={cam.cx - size.w * m} y={-cam.cy - size.h * m} width={size.w * m * 2} height={size.h * m * 2} fill="#3f8f3a" />
          <GroundLayer doc={doc} mpp={m} />
          {g && (
            <G>
              {g.closed
                ? <Polygon points={svgPts(g.pts)} fill={selLm && selLm.shape !== 'points' ? 'rgba(255,91,46,0.18)' : 'none'} stroke="#FF5B2E" strokeWidth={2.2 * m} />
                : selLm?.shape === 'points'
                  ? g.pts.map((p, i) => <Circle key={i} cx={p[0]} cy={-p[1]} r={7 * m} fill="none" stroke="#FF5B2E" strokeWidth={2 * m} />)
                  : <Polyline points={svgPts(g.pts)} fill="none" stroke="#FF5B2E" strokeWidth={2.2 * m} />}
              {selLm?.shape === 'rect' && !(selLm.walked && selLm.polygon) && (() => {
                const rot = handles.find((h) => h.kind === 'rot');
                const end = handles.find((h) => h.kind === 'len');
                return rot && end ? <Line x1={end.pos[0]} y1={-end.pos[1]} x2={rot.pos[0]} y2={-rot.pos[1]} stroke="#FF5B2E" strokeWidth={1.5 * m} strokeDasharray={`${4 * m} ${3 * m}`} /> : null;
              })()}
              {handles.map((h, k) => (
                h.kind === 'mid'
                  ? <G key={k}>
                      <Circle cx={h.pos[0]} cy={-h.pos[1]} r={HANDLE_PT * 0.75 * m} fill="rgba(255,255,255,0.85)" stroke="#FF5B2E" strokeWidth={1.4 * m} />
                      <SvgText x={h.pos[0]} y={-h.pos[1] + 4 * m} fontSize={12 * m} fill="#FF5B2E" fontWeight="900" textAnchor="middle">+</SvgText>
                    </G>
                  : <Circle key={k} cx={h.pos[0]} cy={-h.pos[1]} r={HANDLE_PT * m}
                      fill={h.kind === 'rot' ? '#1d3557' : h.kind === 'vertex' ? '#fff' : '#FF5B2E'} stroke={h.kind === 'vertex' ? '#FF5B2E' : '#fff'} strokeWidth={2 * m} />
              ))}
              {selLm?.shape === 'rect' && handles.some((h) => h.kind === 'rot') && (() => {
                const r = handles.find((h) => h.kind === 'rot')!;
                return <SvgText x={r.pos[0]} y={-r.pos[1] + 4.5 * m} fontSize={13 * m} fill="#fff" fontWeight="900" textAnchor="middle">↻</SvgText>;
              })()}
            </G>
          )}
          {brushAt && <Circle cx={brushAt[0]} cy={-brushAt[1]} r={brushRadius} fill="rgba(255,255,255,0.12)" stroke="#fff" strokeWidth={1.2 * m} strokeDasharray={`${5 * m} ${4 * m}`} />}
          {walk && walk.length > 1 && <Polyline points={svgPts(walk)} fill="none" stroke="#ffde59" strokeWidth={3 * m} strokeLinejoin="round" />}
          {gps && (
            <G>
              <Circle cx={gps.p[0]} cy={-gps.p[1]} r={Math.max(gps.acc, 1)} fill="rgba(66,153,225,0.18)" stroke="rgba(66,153,225,0.6)" strokeWidth={1 * m} />
              <Circle cx={gps.p[0]} cy={-gps.p[1]} r={7 * m} fill="#3182ce" stroke="#fff" strokeWidth={2.5 * m} />
            </G>
          )}
        </Svg>
      )}
    </View>
  );
});

export { rectCorners };

const styles = StyleSheet.create({
  wrap: { flex: 1, backgroundColor: '#3f8f3a', overflow: 'hidden' },
});
