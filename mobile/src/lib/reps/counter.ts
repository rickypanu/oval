/**
 * Rep counting from body pose landmarks (MediaPipe Pose, 33 points).
 *
 * Each exercise classifies every frame as "start" (e.g. arms straight),
 * "peak" (e.g. chest down) or in-between, from joint angles. A rep is counted
 * on start -> peak -> start. The gap between the two thresholds (hysteresis),
 * a 2-frame debounce and a minimum rep time stop jitter from double counting.
 *
 * Pure TypeScript, no React: easy to unit test with synthetic poses.
 */

export type Landmark = { x: number; y: number; v: number }; // x, y normalised 0..1 (y down), v = visibility
export type PoseFrame = { t: number; aspect: number; lm: Landmark[] | null }; // aspect = video width / height

export type ExerciseId = 'pushups' | 'squats' | 'situps' | 'jumping_jacks' | 'lunges';

export const EXERCISES: Record<ExerciseId, { label: string; setup: string; minRepMs: number }> = {
  pushups: { label: 'Push-ups', setup: 'Phone on the floor, side-on, about 2 m away. Whole body in frame.', minRepMs: 600 },
  squats: { label: 'Squats', setup: 'Phone at hip height, side-on, about 2.5 m away.', minRepMs: 700 },
  situps: { label: 'Sit-ups', setup: 'Phone on the floor, side-on. Knees bent.', minRepMs: 700 },
  jumping_jacks: { label: 'Jumping jacks', setup: 'Face the phone, about 3 m away. Arms and feet in frame.', minRepMs: 400 },
  lunges: { label: 'Lunges', setup: 'Phone at hip height, side-on, about 2.5 m away.', minRepMs: 800 },
};

export const CAMERA_EXERCISES = Object.keys(EXERCISES) as ExerciseId[];

// MediaPipe Pose landmark indices
const I = {
  lShoulder: 11, rShoulder: 12, lElbow: 13, rElbow: 14, lWrist: 15, rWrist: 16,
  lHip: 23, rHip: 24, lKnee: 25, rKnee: 26, lAnkle: 27, rAnkle: 28,
};

type P = { x: number; y: number };
type Pos = 'start' | 'peak' | null;
type Classified = { pos: Pos; metric: number | null; issue?: string; posture?: number };

const MIN_VIS = 0.5;

/** Angle at b (degrees) between b->a and b->c. */
export function angle(a: P, b: P, c: P): number {
  const v1x = a.x - b.x, v1y = a.y - b.y, v2x = c.x - b.x, v2y = c.y - b.y;
  const n = Math.hypot(v1x, v1y) * Math.hypot(v2x, v2y);
  if (n === 0) return 180;
  const cos = Math.max(-1, Math.min(1, (v1x * v2x + v1y * v2y) / n));
  return (Math.acos(cos) * 180) / Math.PI;
}

const dist = (a: P, b: P) => Math.hypot(a.x - b.x, a.y - b.y);

/** Pick the body side the camera sees better (for side-on exercises). */
function side(lm: Landmark[], joints: ('Shoulder' | 'Elbow' | 'Wrist' | 'Hip' | 'Knee' | 'Ankle')[]) {
  const vis = (s: 'l' | 'r') => Math.min(...joints.map((j) => lm[I[`${s}${j}` as keyof typeof I]].v));
  const l = vis('l'), r = vis('r');
  const s = l >= r ? 'l' : 'r';
  const get = (j: string) => lm[I[`${s}${j}` as keyof typeof I]];
  return { ok: Math.max(l, r) >= MIN_VIS, get };
}

const NOT_VISIBLE = 'Step back so your whole body is in the frame';

const classifiers: Record<ExerciseId, (lm: Landmark[]) => Classified> = {
  pushups(lm) {
    const s = side(lm, ['Shoulder', 'Elbow', 'Wrist', 'Hip', 'Ankle']);
    if (!s.ok) return { pos: null, metric: null, issue: NOT_VISIBLE };
    const sh = s.get('Shoulder'), el = s.get('Elbow'), wr = s.get('Wrist'), hip = s.get('Hip'), an = s.get('Ankle');
    const horizontal = Math.abs(sh.y - an.y) < 0.75 * Math.abs(sh.x - an.x);
    if (!horizontal) return { pos: null, metric: null, issue: 'Get into push-up position, side-on to the phone' };
    const elbow = angle(sh, el, wr);
    const line = angle(sh, hip, an);
    if (line < 145) return { pos: null, metric: elbow, issue: 'Keep your body in a straight line', posture: line };
    return { pos: elbow > 150 ? 'start' : elbow < 95 ? 'peak' : null, metric: elbow, posture: line };
  },

  squats(lm) {
    const s = side(lm, ['Shoulder', 'Hip', 'Knee', 'Ankle']);
    if (!s.ok) return { pos: null, metric: null, issue: NOT_VISIBLE };
    const sh = s.get('Shoulder'), hip = s.get('Hip'), kn = s.get('Knee'), an = s.get('Ankle');
    if (sh.y > hip.y) return { pos: null, metric: null, issue: 'Stand up facing sideways to the phone' };
    const knee = angle(hip, kn, an);
    return { pos: knee > 160 ? 'start' : knee < 100 ? 'peak' : null, metric: knee };
  },

  situps(lm) {
    const s = side(lm, ['Shoulder', 'Hip', 'Knee']);
    if (!s.ok) return { pos: null, metric: null, issue: NOT_VISIBLE };
    const sh = s.get('Shoulder'), hip = s.get('Hip'), kn = s.get('Knee');
    const hipAngle = angle(sh, hip, kn);
    if (hipAngle > 175) return { pos: null, metric: hipAngle, issue: 'Bend your knees' };
    return { pos: hipAngle > 120 ? 'start' : hipAngle < 70 ? 'peak' : null, metric: hipAngle };
  },

  jumping_jacks(lm) {
    const need = [I.lShoulder, I.rShoulder, I.lWrist, I.rWrist, I.lHip, I.rHip, I.lAnkle, I.rAnkle];
    if (need.some((i) => lm[i].v < MIN_VIS)) return { pos: null, metric: null, issue: NOT_VISIBLE };
    const arms = (angle(lm[I.lHip], lm[I.lShoulder], lm[I.lWrist]) + angle(lm[I.rHip], lm[I.rShoulder], lm[I.rWrist])) / 2;
    const hipW = dist(lm[I.lHip], lm[I.rHip]) || 1e-3;
    const spread = dist(lm[I.lAnkle], lm[I.rAnkle]) / hipW;
    if (dist(lm[I.lShoulder], lm[I.rShoulder]) < 0.03) {   // shoulders overlap = standing side-on
      return { pos: null, metric: arms, issue: 'Face the phone' };
    }
    if (arms < 50 && spread < 1.5) return { pos: 'start', metric: arms };
    if (arms > 125 && spread > 1.8) return { pos: 'peak', metric: arms };
    return { pos: null, metric: arms };
  },

  lunges(lm) {
    const need = [I.lHip, I.rHip, I.lKnee, I.rKnee, I.lAnkle, I.rAnkle];
    if (need.some((i) => lm[i].v < MIN_VIS)) return { pos: null, metric: null, issue: NOT_VISIBLE };
    const kl = angle(lm[I.lHip], lm[I.lKnee], lm[I.lAnkle]);
    const kr = angle(lm[I.rHip], lm[I.rKnee], lm[I.rAnkle]);
    const front = Math.min(kl, kr), back = Math.max(kl, kr);
    if (kl > 160 && kr > 160) return { pos: 'start', metric: front };
    if (front < 105 && back < 135) return { pos: 'peak', metric: front };
    return { pos: null, metric: front };
  },
};

const CUES: Record<ExerciseId, { toPeak: string; toStart: string; partial: string }> = {
  pushups: { toPeak: 'Lower your chest', toStart: 'Push up', partial: 'Go lower: elbows to 90°' },
  squats: { toPeak: 'Sit back and down', toStart: 'Stand up tall', partial: 'Go deeper: thighs parallel' },
  situps: { toPeak: 'Curl up', toStart: 'Lower down', partial: 'Come up higher' },
  jumping_jacks: { toPeak: 'Jump out, arms up', toStart: 'Jump in, arms down', partial: 'Arms all the way up' },
  lunges: { toPeak: 'Step and drop the back knee', toStart: 'Push back up', partial: 'Drop lower' },
};

/**
 * Form score per rep (0-100), from what the joints actually did during that rep:
 *  depth   (50%): how far past the counting threshold you went
 *  lockout (25%): full extension at the top
 *  tempo   (15%): not rushing (bouncing reps score lower)
 *  posture (10%): push-ups only, straight body line (otherwise its weight goes to depth)
 */
type FormRule = {
  depthGood: number; depthOk: number;     // metric at the bottom: "good" = textbook, "ok" = just counted
  lockGood: number; lockOk: number;       // metric at the top
  tempoGoodMs: number;                    // reps faster than this lose tempo points
  postureGood?: number; postureOk?: number;
};

const FORM: Record<ExerciseId, FormRule> = {
  pushups: { depthGood: 80, depthOk: 95, lockGood: 165, lockOk: 150, tempoGoodMs: 1200, postureGood: 165, postureOk: 145 },
  squats: { depthGood: 85, depthOk: 100, lockGood: 170, lockOk: 160, tempoGoodMs: 1400 },
  situps: { depthGood: 50, depthOk: 70, lockGood: 135, lockOk: 120, tempoGoodMs: 1200 },
  jumping_jacks: { depthGood: 160, depthOk: 125, lockGood: 25, lockOk: 50, tempoGoodMs: 600 },
  lunges: { depthGood: 92, depthOk: 105, lockGood: 170, lockOk: 160, tempoGoodMs: 1500 },
};

const FORM_TIPS: Record<'depth' | 'lockout' | 'tempo' | 'posture', Record<ExerciseId, string>> = {
  depth: { pushups: 'Chest lower', squats: 'Squat deeper', situps: 'Curl higher', jumping_jacks: 'Arms fully up', lunges: 'Back knee lower' },
  lockout: { pushups: 'Straighten arms at the top', squats: 'Stand fully up', situps: 'Lie back fully', jumping_jacks: 'Arms fully down', lunges: 'Stand tall between reps' },
  tempo: { pushups: 'Slow down', squats: 'Slow down', situps: 'Slow down', jumping_jacks: 'Steady rhythm', lunges: 'Slow down' },
  posture: { pushups: 'Keep hips in line', squats: '', situps: '', jumping_jacks: '', lunges: '' },
};

/** 100 at `good`, 50 at `ok` (the rep only just counted), linear between; works for either direction. */
function grade(v: number, good: number, ok: number): number {
  const t = (v - ok) / (good - ok);
  return Math.round(Math.max(0, Math.min(1, t)) * 50 + 50);
}

export type RepState = {
  reps: number;
  phase: 'waiting' | 'start' | 'peak';
  message: string;
  metric: number | null;
  tracking: boolean; // true when the body is visible and in position
  lastRepScore: number | null;
  lastRepTip: string | null;
  avgScore: number | null;
  repScores: number[];
};

export class RepCounter {
  readonly exercise: ExerciseId;
  reps = 0;
  private phase: 'waiting' | 'start' | 'peak' = 'waiting';
  private candidate: Pos = null;
  private candidateFrames = 0;
  private lastRepAt = -Infinity;
  private excursionMin = Infinity; // lowest metric since leaving "start" (for "go lower" hints)
  private hint = '';
  private hintUntil = 0;
  // form tracking for the rep in progress
  private repLow = Infinity;
  private repHigh = -Infinity;
  private repPosture = Infinity;
  private repStartedAt: number | null = null;
  repScores: number[] = [];
  private lastTip: string | null = null;

  constructor(exercise: ExerciseId) {
    this.exercise = exercise;
  }

  reset(): void {
    this.reps = 0;
    this.phase = 'waiting';
    this.candidate = null;
    this.candidateFrames = 0;
    this.lastRepAt = -Infinity;
    this.excursionMin = Infinity;
    this.hint = '';
    this.repScores = [];
    this.lastTip = null;
    this.resetRepForm();
  }

  private resetRepForm(): void {
    this.repLow = Infinity;
    this.repHigh = -Infinity;
    this.repPosture = Infinity;
    this.repStartedAt = null;
  }

  private scoreRep(durationMs: number): { score: number; tip: string | null } {
    const f = FORM[this.exercise];
    const highIsDeep = f.depthGood > f.depthOk;          // jumping jacks: arms UP is the "deep" end
    const bottom = highIsDeep ? this.repHigh : this.repLow;
    const top = highIsDeep ? this.repLow : this.repHigh;
    const parts: Record<'depth' | 'lockout' | 'tempo' | 'posture', number> = {
      depth: grade(bottom, f.depthGood, f.depthOk),
      lockout: grade(top, f.lockGood, f.lockOk),
      tempo: grade(durationMs, f.tempoGoodMs, EXERCISES[this.exercise].minRepMs),
      posture: f.postureGood !== undefined && isFinite(this.repPosture) ? grade(this.repPosture, f.postureGood, f.postureOk!) : -1,
    };
    const hasPosture = parts.posture >= 0;
    const score = Math.round(
      parts.depth * (hasPosture ? 0.5 : 0.6) + parts.lockout * 0.25 + parts.tempo * 0.15 + (hasPosture ? parts.posture * 0.1 : 0),
    );
    const worst = (Object.keys(parts) as (keyof typeof parts)[])
      .filter((k) => parts[k] >= 0)
      .sort((a, b) => parts[a] - parts[b])[0];
    return { score, tip: parts[worst] < 85 ? FORM_TIPS[worst][this.exercise] : null };
  }

  push(frame: PoseFrame): RepState {
    if (!frame.lm || frame.lm.length < 33) {
      return this.state(null, false, 'No one in view');
    }
    // undo the non-square normalisation so angles are real angles
    const lm = frame.lm.map((p) => ({ x: p.x * frame.aspect, y: p.y, v: p.v }));
    const c = classifiers[this.exercise](lm);
    if (c.issue) return this.state(c.metric, false, c.issue);

    if (c.metric !== null) {
      this.repLow = Math.min(this.repLow, c.metric);
      this.repHigh = Math.max(this.repHigh, c.metric);
    }
    if (c.posture !== undefined) this.repPosture = Math.min(this.repPosture, c.posture);

    // debounce: a position must hold for 2 frames
    if (c.pos === this.candidate) this.candidateFrames++;
    else {
      this.candidate = c.pos;
      this.candidateFrames = 1;
    }
    const confirmed = this.candidateFrames >= 2 ? this.candidate : null;
    const cue = CUES[this.exercise];

    if (this.phase === 'waiting') {
      if (confirmed === 'start') this.phase = 'start';
      return this.state(c.metric, true, this.phase === 'start' ? cue.toPeak : 'Get into the start position');
    }

    if (this.phase === 'start') {
      if (c.metric !== null && c.pos !== 'start') this.excursionMin = Math.min(this.excursionMin, c.metric);
      if (confirmed === 'peak') {
        this.phase = 'peak';
        if (this.repStartedAt === null) this.repStartedAt = frame.t;
      } else if (confirmed === 'start' && this.excursionMin < Infinity) {
        // went part of the way and came back without reaching the bottom
        if (this.exercise !== 'jumping_jacks' && this.excursionMin < this.partialThreshold()) {
          this.hint = cue.partial;
          this.hintUntil = frame.t + 1500;
        }
        this.excursionMin = Infinity;
      }
    } else if (this.phase === 'peak' && confirmed === 'start') {
      this.phase = 'start';
      this.excursionMin = Infinity;
      if (frame.t - this.lastRepAt >= EXERCISES[this.exercise].minRepMs) {
        const duration = isFinite(this.lastRepAt) ? frame.t - this.lastRepAt : frame.t - (this.repStartedAt ?? frame.t) + 600;
        const { score, tip } = this.scoreRep(duration);
        this.reps++;
        this.lastRepAt = frame.t;
        this.repScores.push(score);
        this.lastTip = tip;
      }
      this.resetRepForm();
      // the top of this rep is also the start of the next one
      if (c.metric !== null) { this.repLow = c.metric; this.repHigh = c.metric; }
    }

    const msg = frame.t < this.hintUntil ? this.hint : this.phase === 'peak' ? cue.toStart : cue.toPeak;
    return this.state(c.metric, true, msg);
  }

  /** Metric below this (but not at the peak) counts as a visible but too-shallow attempt. */
  private partialThreshold(): number {
    return { pushups: 135, squats: 140, situps: 105, jumping_jacks: 0, lunges: 140 }[this.exercise];
  }

  private state(metric: number | null, tracking: boolean, message: string): RepState {
    const n = this.repScores.length;
    return {
      reps: this.reps,
      phase: this.phase,
      message,
      metric: metric === null ? null : Math.round(metric),
      tracking,
      lastRepScore: n ? this.repScores[n - 1] : null,
      lastRepTip: this.lastTip,
      avgScore: n ? Math.round(this.repScores.reduce((a, b) => a + b, 0) / n) : null,
      repScores: [...this.repScores],
    };
  }
}
