/**
 * Walk / run / cycle anywhere: GPS recorded on the phone (foreground service, keeps going with the screen off),
 * uploaded as one activity when you finish. The server re-measures the distance and checks it.
 *
 * defineTask must run at module scope, so this file is imported from the root layout like locationTask.
 */
import * as Location from 'expo-location';
import * as TaskManager from 'expo-task-manager';
import { create } from 'zustand';

import { api } from './api';
import { FREE_TASK } from './config';
import type { Activity, ActivityKind } from './types';

type Pt = { lat: number; lng: number; ts: number; accuracy: number | null; mocked: boolean };

export type FreeState = {
  active: boolean;
  kind: ActivityKind;
  startedAt: number;
  distance_m: number;
  speed_ms: number;
  route: [number, number][];       // [lng, lat], what the map draws
  saving: boolean;
  error: string | null;
};

const empty: FreeState = { active: false, kind: 'run', startedAt: 0, distance_m: 0, speed_ms: 0, route: [], saving: false, error: null };
export const useFree = create<FreeState>(() => empty);

const MAX_SPEED: Record<ActivityKind, number> = { run: 12, walk: 3.4, cycle: 17 };
let pts: Pt[] = [];
let lastCounted: Pt | null = null;

const rad = (d: number) => (d * Math.PI) / 180;
export function haversine(a: { lat: number; lng: number }, b: { lat: number; lng: number }): number {
  const dphi = rad(b.lat - a.lat), dl = rad(b.lng - a.lng);
  const h = Math.sin(dphi / 2) ** 2 + Math.cos(rad(a.lat)) * Math.cos(rad(b.lat)) * Math.sin(dl / 2) ** 2;
  return 2 * 6371008.8 * Math.asin(Math.sqrt(h));
}

/** add GPS points to the recording and update the live numbers (the server measures again when you finish) */
export function addPoints(locs: { lat: number; lng: number; ts: number; accuracy: number | null; mocked: boolean }[]) {
  const st = useFree.getState();
  if (!st.active) return;
  let dist = st.distance_m, speed = st.speed_ms;
  const route = st.route.slice();
  for (const p of locs) {
    pts.push(p);
    if (p.accuracy != null && p.accuracy > 40) continue;
    if (!lastCounted) { lastCounted = p; route.push([p.lng, p.lat]); continue; }
    const dt = (p.ts - lastCounted.ts) / 1000;
    if (dt <= 0) continue;
    const d = haversine(lastCounted, p);
    if (d < Math.max(2, 0.5 * Math.max(lastCounted.accuracy ?? 0, p.accuracy ?? 0))) continue;
    const v = d / dt;
    speed = speed * 0.6 + v * 0.4;
    if (v <= MAX_SPEED[st.kind] * 1.15) { dist += d; route.push([p.lng, p.lat]); }
    lastCounted = p;
  }
  if (route.length > 1500) route.splice(1, route.length - 1500 + 500, ...[]);   // keep the drawing light on very long outings
  useFree.setState({ distance_m: dist, speed_ms: speed, route });
}

TaskManager.defineTask<{ locations: Location.LocationObject[] }>(FREE_TASK, async ({ data, error }) => {
  if (error || !data) return;
  addPoints(data.locations.map((l) => ({
    lat: l.coords.latitude, lng: l.coords.longitude, ts: l.timestamp, accuracy: l.coords.accuracy ?? null, mocked: l.mocked === true,
  })));
});

export async function startFree(kind: ActivityKind): Promise<string | null> {
  const fg = await Location.requestForegroundPermissionsAsync();
  if (fg.status !== 'granted') return 'Location permission is needed to record your route.';
  const bg = await Location.requestBackgroundPermissionsAsync();
  if (bg.status !== 'granted') return 'Choose "Allow all the time" so your route keeps recording with the screen off.';
  pts = [];
  lastCounted = null;
  useFree.setState({ ...empty, active: true, kind, startedAt: Date.now() });
  const label = kind === 'cycle' ? 'ride' : kind;
  await Location.startLocationUpdatesAsync(FREE_TASK, {
    accuracy: Location.Accuracy.BestForNavigation,
    timeInterval: kind === 'run' ? 1000 : 2000,
    distanceInterval: 0,
    pausesUpdatesAutomatically: false,
    activityType: Location.ActivityType.Fitness,
    foregroundService: {
      notificationTitle: `Ovalo is recording your ${label}`,
      notificationBody: 'Tap to open. Finish it in the app to save.',
      notificationColor: '#E4572E',
      killServiceOnDestroy: false,
    },
  });
  return null;
}

async function stopUpdates() {
  try {
    if (await Location.hasStartedLocationUpdatesAsync(FREE_TASK)) await Location.stopLocationUpdatesAsync(FREE_TASK);
  } catch {
    /* already stopped */
  }
}

/** stop recording and upload; returns the saved activity (or throws; call again to retry, the points are kept) */
export async function finishFree(): Promise<Activity> {
  await stopUpdates();
  const kind = useFree.getState().kind;
  useFree.setState({ saving: true, error: null });
  try {
    // at most ~4000 points go up, evenly spread
    const step = Math.max(1, Math.ceil(pts.length / 4000));
    const upload = pts.filter((_, i) => i % step === 0 || i === pts.length - 1);
    const saved = await api.postActivity(kind, upload);
    pts = [];
    lastCounted = null;
    useFree.setState({ ...empty });
    return saved;
  } catch (e) {
    useFree.setState({ saving: false, error: e instanceof Error ? e.message : 'Could not save' });
    throw e;
  }
}

/** throw the recording away */
export async function discardFree() {
  await stopUpdates();
  pts = [];
  lastCounted = null;
  useFree.setState({ ...empty });
}
