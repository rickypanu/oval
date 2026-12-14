/**
 * Step counter during runs, used by the server's anti-cheat (cadence and
 * stride length must look like running, not cycling or a vehicle).
 *
 * Android only delivers step updates while the app is in the foreground, so a
 * sample is only produced while the app is open. With the screen locked the
 * run still counts, as "GPS only" instead of "verified".
 */
import { AppState, type AppStateStatus } from 'react-native';
import { Pedometer } from 'expo-sensors';

let sub: { remove: () => void } | null = null;
let appSub: { remove: () => void } | null = null;
let steps = 0;
let active = AppState.currentState === 'active';

export type MotionSample = { ts: number; steps: number };

export async function startSteps(): Promise<'ok' | 'unavailable' | 'denied'> {
  stopSteps();
  steps = 0;
  if (!(await Pedometer.isAvailableAsync())) return 'unavailable';
  const perm = await Pedometer.requestPermissionsAsync();
  if (!perm.granted) return 'denied';
  sub = Pedometer.watchStepCount((r) => {
    steps = r.steps; // steps since this subscription started
  });
  appSub = AppState.addEventListener('change', (s: AppStateStatus) => {
    active = s === 'active';
  });
  return 'ok';
}

export function stopSteps(): void {
  sub?.remove();
  appSub?.remove();
  sub = null;
  appSub = null;
}

/** Current cumulative step count, only when it can be trusted (app open, sensor running). */
export function motionSample(): MotionSample | null {
  if (!sub || !active) return null;
  return { ts: Date.now(), steps };
}
