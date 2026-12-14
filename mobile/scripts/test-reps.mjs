// Run: node scripts/test-reps.mjs   (Node 22.18+ runs the .ts directly)
import assert from 'node:assert/strict';
import { RepCounter, angle } from '../src/lib/reps/counter.ts';

const FPS = 20;
let seed = 42;
const rand = () => ((seed = (seed * 1103515245 + 12345) % 2 ** 31) / 2 ** 31 - 0.5);
const R = (deg) => (deg * Math.PI) / 180;

function blank() {
  return Array.from({ length: 33 }, () => ({ x: 0.5, y: 0.5, v: 0.95 }));
}
function set(lm, i, x, y, v = 0.95) { lm[i] = { x, y, v }; }
// two-segment limb: joint angle theta at the middle joint, segment length l, from fixed end `a`
function bend(a, theta, l, dir = 1) {
  const half = (180 - theta) / 2;
  const mid = { x: a.x + dir * l * Math.sin(R(half)), y: a.y - l * Math.cos(R(half)) };
  const end = { x: mid.x - dir * l * Math.sin(R(half)), y: mid.y - l * Math.cos(R(half)) };
  return { mid, end };
}

const poses = {
  pushups(t) { // t: 0 = top, 1 = bottom
    const elbow = 170 - t * 95;
    const lm = blank();
    const wrist = { x: 0.3, y: 0.75 }, l = 0.1;
    const d = 2 * l * Math.sin(R(elbow / 2));
    const sh = { x: 0.3, y: wrist.y - d };
    const el = { x: 0.3 + l * Math.cos(R(elbow / 2)), y: (sh.y + wrist.y) / 2 };
    const an = { x: 0.9, y: 0.74 };
    set(lm, 11, sh.x, sh.y); set(lm, 13, el.x, el.y); set(lm, 15, wrist.x, wrist.y);
    set(lm, 23, (sh.x + an.x) / 2, (sh.y + an.y) / 2); set(lm, 27, an.x, an.y);
    for (const i of [12, 14, 16, 24, 28]) lm[i].v = 0.2;   // far side hidden
    return lm;
  },
  squats(t) {
    const knee = 175 - t * 90;
    const lm = blank();
    const an = { x: 0.5, y: 0.9 };
    const { mid: kn, end: hip } = bend(an, knee, 0.2);
    set(lm, 27, an.x, an.y); set(lm, 25, kn.x, kn.y); set(lm, 23, hip.x, hip.y); set(lm, 11, hip.x + 0.05, hip.y - 0.3);
    for (const i of [12, 24, 26, 28]) lm[i].v = 0.2;
    return lm;
  },
  situps(t) {
    const phi = t * 100; // torso elevation
    const lm = blank();
    const hip = { x: 0.5, y: 0.7 };
    set(lm, 23, hip.x, hip.y); set(lm, 25, 0.65, 0.6); set(lm, 27, 0.8, 0.7);
    set(lm, 11, hip.x - 0.3 * Math.cos(R(phi)), hip.y - 0.3 * Math.sin(R(phi)));
    for (const i of [12, 24, 26]) lm[i].v = 0.2;
    return lm;
  },
  jumping_jacks(t) {
    const a = 10 + t * 150, spread = 0.1 + t * 0.15;
    const lm = blank();
    set(lm, 11, 0.43, 0.3); set(lm, 12, 0.57, 0.3); set(lm, 23, 0.45, 0.55); set(lm, 24, 0.55, 0.55);
    set(lm, 15, 0.43 - 0.25 * Math.sin(R(a)), 0.3 + 0.25 * Math.cos(R(a)));
    set(lm, 16, 0.57 + 0.25 * Math.sin(R(a)), 0.3 + 0.25 * Math.cos(R(a)));
    set(lm, 27, 0.5 - spread / 2, 0.9); set(lm, 28, 0.5 + spread / 2, 0.9);
    return lm;
  },
  lunges(t) {
    const front = 175 - t * 85, back = 175 - t * 70;
    const lm = blank();
    const f = bend({ x: 0.45, y: 0.9 }, front, 0.2);
    const b = bend({ x: 0.65, y: 0.9 }, back, 0.2, -1);
    set(lm, 27, 0.45, 0.9); set(lm, 25, f.mid.x, f.mid.y); set(lm, 23, f.end.x, f.end.y);
    set(lm, 28, 0.65, 0.9); set(lm, 26, b.mid.x, b.mid.y); set(lm, 24, b.end.x, b.end.y);
    return lm;
  },
};

function session(ex, { reps = 5, depth = 1, repSec = 1.6, noise = 0.004, aspect = 1, hideAll = false } = {}) {
  const c = new RepCounter(ex);
  let state;
  const frames = Math.round(reps * repSec * FPS) + FPS; // + 1 s standing still at the start
  for (let k = 0; k < frames; k++) {
    const tSec = k / FPS;
    const phase = tSec < 1 ? 0 : (1 - Math.cos((2 * Math.PI * (tSec - 1)) / repSec)) / 2;
    const lm = poses[ex](phase * depth).map((p) => ({
      x: (p.x + rand() * noise) / aspect, y: p.y + rand() * noise, v: hideAll ? 0.1 : p.v,
    }));
    state = c.push({ t: tSec * 1000, aspect, lm });
  }
  return state;
}

assert.equal(Math.round(angle({ x: 0, y: 1 }, { x: 0, y: 0 }, { x: 1, y: 0 })), 90);
for (const ex of Object.keys(poses)) {
  assert.equal(session(ex).reps, 5, `${ex}: 5 full reps`);
  assert.equal(session(ex, { reps: 8, repSec: 1.2, aspect: 0.75 }).reps, 8, `${ex}: 8 faster reps, portrait video`);
  assert.equal(session(ex, { hideAll: true }).reps, 0, `${ex}: nothing counted when body not visible`);
  console.log(`ok  ${ex}`);
}
// form scores: textbook reps beat reps that only just count, and rushed reps lose tempo points
for (const ex of Object.keys(poses)) {
  const deep = session(ex, { reps: 6, repSec: 2.0 });
  assert.equal(deep.repScores.length, 6, `${ex}: one score per rep`);
  assert.ok(deep.avgScore >= 85, `${ex}: full reps score high (got ${deep.avgScore})`);
  console.log(`ok  ${ex} form ${deep.avgScore}`);
}
const shallowPush = session('pushups', { reps: 6, repSec: 2.0, depth: 0.83 });   // elbows to ~91°
assert.equal(shallowPush.reps, 6, 'shallow push-ups still count');
assert.ok(shallowPush.avgScore < session('pushups', { reps: 6, repSec: 2.0 }).avgScore - 10, 'shallow reps score lower');
assert.equal(shallowPush.lastRepTip, 'Chest lower');
const shallowSquat = session('squats', { reps: 6, repSec: 2.0, depth: 0.87 });
assert.ok(shallowSquat.avgScore < 85 && shallowSquat.lastRepTip === 'Squat deeper', `shallow squats tip (${shallowSquat.avgScore})`);
const rushed = session('squats', { reps: 8, repSec: 0.8 });
assert.ok(rushed.reps === 8 && rushed.avgScore < session('squats', { reps: 8, repSec: 2.0 }).avgScore, 'rushed reps score lower');
console.log(`ok  form: shallow push-ups ${shallowPush.avgScore}, shallow squats ${shallowSquat.avgScore}, rushed squats ${rushed.avgScore}`);

const half = session('pushups', { depth: 0.5 });
assert.equal(half.reps, 0, 'half push-ups do not count');
const halfSquat = session('squats', { depth: 0.5 });
assert.equal(halfSquat.reps, 0, 'half squats do not count');
console.log('ok  partial reps rejected');
console.log('all rep-counter tests passed');
